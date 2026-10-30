// @vitest-environment happy-dom
// QA-113-01: real App/Game commands; explicit focus models pointer/keyboard activation.
import { describe, expect, it } from 'vitest';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { mount } from './t6-helpers';
import type { Harness } from './t6-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';

function press(h: Harness, selector: string): void {
  const button = h.root.querySelector<HTMLButtonElement>(selector)!;
  expect(button).not.toBeNull();
  expect(button.disabled).toBe(false);
  button.focus(); button.click();
}

function focused(h: Harness, selector: string): void {
  const el = h.root.querySelector<HTMLElement>(selector)!;
  expect(el).not.toBeNull();
  expect(el.matches(':disabled')).toBe(false);
  expect(el.closest('[hidden], [inert]')).toBeNull();
  expect(document.activeElement?.tagName).toBe(el.tagName);
  expect(document.activeElement).toBe(el);
}

describe('QA-113-01 confirmation focus after committed render', () => {
  it('upgrade consumes materials and returns to the selected component when next upgrade is disabled', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'ledger' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'pvc_insulating_tape' }]);
    const id = Object.values(s.inventory.items).find(i => i.defId === 'ledger')!.id;
    const h = await mount({ config: cfg, state: s }); h.app.navigate('workshop');
    press(h, `[data-action=ws-select][data-arg=${id}]`);
    press(h, `[data-testid=ws-upgrade-${id}]`);
    press(h, '[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[id]!.upgrade?.level).toBe(2);
    expect(h.state().wallet.cash).toBe(s.wallet.cash);
    expect(Object.values(h.state().inventory.items).filter(i => i.kind === 'material')).toHaveLength(0);
    focused(h, `[data-action=ws-select][data-arg=${id}]`);
  });

  for (const channel of ['buyback', 'lowprice'] as const) {
    for (const count of [1, 2]) {
      it(`${channel} sells one of ${count}; restore row or return-to-shop when sold out`, async () => {
        const cfg = sampleConfig();
        const s = withBuybackRows(withItems(newState(cfg), cfg, Array.from({ length: count }, () => ({ defId: 'ledger' }))), cfg, ['ledger']);
        const h = await mount({ config: cfg, state: s }); h.app.navigate('shop');
        press(h, `[data-testid=shop-${channel}]`);
        const row = `[data-testid=${channel}-ledger] [data-action=${channel}-sell]`;
        press(h, row); press(h, '[data-testid=dialog-confirm]');
        expect(Object.values(h.state().inventory.items).filter(i => i.defId === 'ledger')).toHaveLength(count - 1);
        expect(h.state().wallet.cash).toBe(s.wallet.cash + (channel === 'buyback' ? 800 : 480));
        // Ledger quota is one: still-held stock can be unbuyable after the sale.
        focused(h, count > 1 && channel === 'lowprice' ? row : '[data-testid=back-shop-home]');
      });
    }
  }

  it('cycle sale with stock AND quota left returns to its current row, after rerender', async () => {
    const cfg = sampleConfig();
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'cable_tie' }, { defId: 'cable_tie' }]), cfg, ['cable_tie']);
    const h = await mount({ config: cfg, state: s }); h.app.navigate('shop');
    press(h, '[data-testid=shop-buyback]');
    const row = '[data-testid=buyback-cable_tie] [data-action=buyback-sell]';
    press(h, row); press(h, '[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(s.wallet.cash + 100);
    focused(h, row); h.app.render(); focused(h, row);
  });

  for (const channel of ['buyback', 'lowprice'] as const) {
    it(`${channel} cancel returns to opener; definite persistence failure returns to retry without selling`, async () => {
      const cfg = sampleConfig();
      const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'ledger' }]), cfg, ['ledger']);
      const h = await mount({ config: cfg, state: s }); h.app.navigate('shop');
      press(h, `[data-testid=shop-${channel}]`);
      const row = `[data-testid=${channel}-ledger] [data-action=${channel}-sell]`;
      press(h, row); const before = structuredClone(h.state());
      press(h, '[data-testid=dialog-cancel]'); focused(h, row); expect(h.state()).toEqual(before);
      press(h, row); h.storage.failWrites = true;
      press(h, '[data-testid=dialog-confirm]');
      expect(h.state()).toEqual(before); expect(h.game.status().mode).toBe('save-failed');
      focused(h, '[data-action=save-retry]');
    });
  }

  it('sale from inventory whose last row disappears returns to the current inventory tab', async () => {
    const cfg = sampleConfig(); const s = withItems(newState(cfg), cfg, [{ defId: 'cable_tie' }]);
    const h = await mount({ config: cfg, state: s }); h.app.navigate('inventory');
    press(h, '[data-action=inv-tab][data-arg=materials]');
    press(h, '[data-testid=mat-cable_tie] [data-action=lowprice-sell]'); press(h, '[data-testid=dialog-confirm]');
    expect(h.root.querySelector('[data-testid=mat-cable_tie]')).toBeNull();
    focused(h, '[data-action=inv-tab][data-arg=materials]');
  });

  it('unknown persistence keeps focus on reconciliation and never reports a committed sale', async () => {
    const cfg = sampleConfig(); const s = withItems(newState(cfg), cfg, [{ defId: 'ledger' }]);
    const h = await mount({ config: cfg, state: s }); h.app.navigate('shop');
    press(h, '[data-testid=shop-lowprice]'); press(h, '[data-action=lowprice-sell]');
    const before = structuredClone(h.state()); let broken = false;
    const slots = new Set<string>([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);
    h.storage.onRead = (k, v) => { if (broken && slots.has(k)) throw new Error('readback unavailable'); return v; };
    h.storage.onWrite = k => { if (slots.has(k)) { broken = true; return 'throw-after-write'; } return 'ok'; };
    press(h, '[data-testid=dialog-confirm]');
    expect(h.game.status().mode).toBe('verify'); expect(h.state()).toEqual(before);
    expect(h.app.ui.toasts.some(t => t.kind === 'ok' && t.text.includes('兜售'))).toBe(false);
    focused(h, '[data-action=save-reconcile]');
  });

  it('stale cycle is refused before closing; cancel after its row disappears has a heading fallback', async () => {
    const cfg = sampleConfig();
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'ledger' }]), cfg, ['ledger']);
    const h = await mount({ config: cfg, state: s }); h.app.navigate('shop'); press(h, '[data-testid=shop-buyback]');
    press(h, '[data-testid=buyback-ledger] [data-action=buyback-sell]');
    h.advance(cfg.shop!.refreshMs);
    const before = structuredClone(h.state());
    h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click();
    expect(h.state()).toEqual(before); expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    press(h, '[data-testid=dialog-cancel]');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('upgrade failure does not consume and focuses retry; available next upgrade keeps its button', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'ledger' }, ...Array.from({length: 7}, () => ({defId: 'cable_tie'})), ...Array.from({length: 4}, () => ({defId: 'pvc_insulating_tape'}))]);
    const id = Object.values(s.inventory.items).find(i => i.defId === 'ledger')!.id;
    const h = await mount({ config: cfg, state: s }); h.app.navigate('workshop');
    press(h, `[data-action=ws-select][data-arg=${id}]`); press(h, `[data-testid=ws-upgrade-${id}]`);
    press(h, '[data-testid=dialog-cancel]'); focused(h, `[data-testid=ws-upgrade-${id}]`);
    press(h, `[data-testid=ws-upgrade-${id}]`); press(h, '[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[id]!.upgrade?.level).toBe(2); focused(h, `[data-testid=ws-upgrade-${id}]`);
    press(h, `[data-testid=ws-upgrade-${id}]`); const before = structuredClone(h.state()); h.storage.failWrites = true;
    press(h, '[data-testid=dialog-confirm]'); expect(h.state()).toEqual(before); focused(h, '[data-action=save-retry]');
  });

  it('installed upgrade without more materials returns to that visible slot card', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'ledger', slot: 'slot_2' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'pvc_insulating_tape' }]);
    const id = Object.values(s.inventory.items).find(i => i.defId === 'ledger')!.id;
    const h = await mount({ config: cfg, state: s }); h.app.navigate('workshop');
    press(h, '.slot-pick[data-arg=slot_2]'); press(h, `[data-testid=ws-upgrade-${id}]`); press(h, '[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[id]!.upgrade?.level).toBe(2); focused(h, '.slot-pick[data-arg=slot_2]');
  });

  it('确认购买后留在淘货页并聚焦“继续搜箱”，再进入搜箱', async () => {
    const h = await mount({ state: newState(sampleConfig()) }); h.app.navigate('shop');
    press(h, '[data-testid=shop-browse]'); press(h, '[data-action=buy-box][data-arg=scrap]'); press(h, '[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    focused(h, '[data-testid=shop-continue-search]');
    press(h, '[data-testid=shop-continue-search]');
    focused(h, '[data-testid=page-search] h1');
    h.app.navigate('settings'); press(h, '[data-action=new-game]'); press(h, '[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=dialog]')).toContain('再次确认'); focused(h, '[data-testid=dialog-cancel]');
  });
});
