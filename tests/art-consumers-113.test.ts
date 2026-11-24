// @vitest-environment happy-dom
// #113 B：真实App/Game消费者；虚构本地图片URL隔离私图。不是浏览器几何/视觉验收。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newState, sampleConfig } from './helpers';
import { fixedBox, withItems } from './t4-helpers';
import { mount, mountHistorical, openShopBoxes } from './t6-helpers';
import { bought118, fresh118 } from './first-repair-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { ITEM_BODY_DEF_IDS, itemBodyArt } from '../src/ui/item-art';
import { bodyPlacement, itemVisual } from '../src/ui/item-visual';
import { WORKSHOP_LAYERS, WORKSHOP_SLOTS } from '../src/ui/workshop-art';

const art = vi.hoisted(() => ({ failed: new Set<string>(), lookups: [] as string[] }));
vi.mock('../src/ui/assets', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/ui/assets')>();
  return { ...real,
    markAssetFailed: (url: string): void => { art.failed.add(url); real.markAssetFailed(url); },
    assetUrl: (id: string): string | null => {
      if (!id.startsWith('item-body-') && !['workshop-clean', 'rear-door-clean-patch', 'rear-lamp-ring-off', 'C03-L06-six-function-backs', 'C03-L06-eight-button-backs'].includes(id)) return real.assetUrl(id);
      art.lookups.push(id);
      const url = `/mock-art/${id}.png`;
      return art.failed.has(url) ? null : url;
    },
  };
});
const src = (el: Element | null): string | null => el?.querySelector('img.item-body')?.getAttribute('src') ?? null;
beforeEach(() => { art.failed.clear(); art.lookups.length = 0; });

describe('#113 B geometry and disclosure contract', () => {
  it('36 bodies preserve exclusive bounds inside frame; unknown/recycler never query a body', () => {
    expect(ITEM_BODY_DEF_IDS).toHaveLength(36);
    for (const id of ITEM_BODY_DEF_IDS) {
      const a = itemBodyArt(id)!;
      const p = bodyPlacement(a);
      const [x0, y0, x1, y1] = a.bounds;
      const left = p.left + x0 / a.px[0] * p.width;
      const right = p.left + x1 / a.px[0] * p.width;
      const top = p.top + y0 / a.px[1] * p.height;
      const bottom = p.top + y1 / a.px[1] * p.height;
      expect(Math.min(left, top)).toBeGreaterThanOrEqual(6.999);
      expect(Math.max(right, bottom)).toBeLessThanOrEqual(93.001);
      expect((left + right) / 2).toBeCloseTo(50);
      expect((top + bottom) / 2).toBeCloseTo(50);
    }
    const lookup = vi.fn(() => '/not-allowed.png');
    expect(itemVisual({ kind: 'unknown', size: 32 }, lookup)).not.toContain('item-body');
    expect(itemVisual({ kind: 'item', defId: 'recycler', quality: 'green', size: 32, fallback: 'native' }, lookup)).toBe('native');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('inventory + both shop rows show known bodies without guessed levels; sale uses actual level and commands', async () => {
    const cfg = sampleConfig();
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'cable_tie' }, { defId: 'ledger', upgrade: { pathId: 'ledger', level: 3 } }]), cfg, ['ledger', 'toolbox']);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('inventory'); h.click('[data-action=inv-tab][data-arg=materials]');
    expect(src(h.root.querySelector('[data-testid=mat-cable_tie]'))).toContain('item-body-cable_tie');
    expect(h.root.querySelector('[data-testid=mat-cable_tie] .item-level')).toBeNull();
    h.click('[data-action=inv-tab][data-arg=components]');
    const ledger = Object.values(s.inventory.items).find(i => i.defId === 'ledger')!;
    expect(h.text(`[data-testid=comp-${ledger.id}] .item-level`)).toContain('Lv3');
    expect(art.lookups).not.toContain('item-body-recycler');
    h.click(`[data-testid=comp-${ledger.id}] [data-action=go-buyback]`);
    expect(src(h.root.querySelector('[data-testid=buyback-toolbox]'))).toContain('item-body-toolbox');
    expect(h.root.querySelector('[data-testid=buyback-toolbox] .item-level')).toBeNull();
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=buyback-toolbox] button')!.disabled).toBe(true);
    h.click('[data-testid=buyback-ledger] [data-action=buyback-sell]');
    expect(h.text('.sale-items')).toContain('Lv3');
    expect(src(h.root.querySelector('.sale-items'))).toContain('item-body-ledger');
    h.click('[data-testid=dialog-cancel]');
    h.click('[data-testid=back-shop-home]'); h.click('[data-testid=shop-lowprice]');
    expect(src(h.root.querySelector('[data-testid=lowprice-ledger]'))).toContain('item-body-ledger');
    expect(h.root.querySelector('[data-testid=lowprice-ledger] .item-level')).toBeNull();
    h.click('[data-testid=lowprice-ledger] [data-action=lowprice-sell]');
    expect(h.text('.sale-items')).toContain('Lv3');
    const cash = h.state().wallet.cash;
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[ledger.id]).toBeUndefined();
    expect(h.state().wallet.cash).toBeGreaterThan(cash);
    expect(h.state().ledger.at(-1)?.reason).toBe('sell_item');
    expect(h.state().ledger.at(-1)?.refId).toMatch(/^lowprice:/);
    h.game.close();
  });

  it('first repair hides box origins, then shows real originals; custody image survives sale and reclaim', async () => {
    const h = await mount({ state: fresh118() }); h.app.navigate('workshop');
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-confirm]');
    h.app.navigate('workshop'); art.lookups.length = 0; h.app.render();
    for (const role of ['drive', 'dispense']) {
      const row = h.root.querySelector(`[data-testid=repair-row-${role}]`)!;
      expect(row.querySelector('.item-body')).toBeNull();
      expect(row.querySelector('.item-visual')?.classList.contains('unknown')).toBe(true);
      expect(row.innerHTML).not.toMatch(/brushed_dc_gearmotor|rotary_solenoid|金色|红色/);
    }
    expect(art.lookups).not.toContain('item-body-brushed_dc_gearmotor');
    expect(art.lookups).not.toContain('item-body-rotary_solenoid');
    while (h.state().boxes) h.advance(1000);
    h.app.navigate('workshop');
    expect(src(h.root.querySelector('[data-testid=repair-row-drive]'))).toContain('brushed_dc_gearmotor');
    expect(h.root.querySelector('[data-testid=repair-row-drive] .item-level')).toBeNull();
    h.game.close();

    const d = bought118(); d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const a = await mount({ state: d.s() }); a.app.navigate('shop');
    // R27：首页只留老板一句；修理机器原件保管在购箱页底部纸面。
    a.click('[data-testid=shop-browse]');
    expect(src(a.root.querySelector('[data-testid=repair-custody]'))).toContain('enclosed_switching_psu');
    expect(a.state().inventory.items.it_000002).toBeUndefined();
    a.click('[data-testid=repair-custody] [data-action=repair-reclaim]');
    a.click('[data-testid=dialog-confirm]');
    expect(a.state().inventory.items.it_000002?.defId).toBe('enclosed_switching_psu');
    expect(a.state().wallet.cash).toBe(6800);
    a.game.close();
  });

  it('search unknown has no body lookup; reveal preserves real footprint and completed list uses instances', async () => {
    const cfg = fixedBox(sampleConfig(), 'scrap', { count: 2, defId: 'cable_tie' });
    const h = await mountHistorical({ config: cfg }); openShopBoxes(h);
    art.lookups.length = 0;
    h.click('[data-action=buy-box][data-arg=scrap]'); h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    const box = h.state().boxes!;
    expect(h.root.querySelector('[data-testid=box-entry-0]')!.outerHTML).not.toMatch(/cable_tie|item-body|data-quality|Lv/);
    expect(art.lookups).not.toContain('item-body-cable_tie');
    for (let n = 0; n < 200 && h.state().boxes?.revealIndex === 0; n++) h.advance(250);
    const el = h.root.querySelector<HTMLElement>('[data-testid=box-entry-0]')!;
    expect(src(el)).toContain('cable_tie');
    expect(el.style.gridColumn).toBe(`${box.entries[0]!.cells.x + 1} / span ${box.entries[0]!.cells.w}`);
    expect(el.style.gridRow).toBe(`${box.entries[0]!.cells.y + 1} / span ${box.entries[0]!.cells.h}`);
    expect(h.root.querySelector('[data-testid=box-entry-1]')!.innerHTML).not.toContain('item-body');
    while (h.state().boxes) h.advance(1000);
    expect(h.root.querySelectorAll('.box-board .box-item.done .item-body')).toHaveLength(2);
    h.game.close();
  });

  it('upgrade then install keeps real levels in the candidate, dialog, slot and cabinet body', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'ledger' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'pvc_insulating_tape' }]);
    const h = await mount({ config: cfg, state: s }); h.app.navigate('workshop');
    const id = Object.values(s.inventory.items).find(i => i.defId === 'ledger')!.id;
    h.click(`[data-action=ws-select][data-arg=${id}]`);
    h.click(`[data-testid=ws-upgrade-${id}]`);
    expect(h.text('[data-testid=dialog] .item-level')).toContain('Lv1');
    expect(src(h.root.querySelector('[data-testid=dialog]'))).toContain('ledger');
    h.click('[data-testid=dialog-confirm]');
    h.click(`[data-action=ws-part-info][data-arg=${id}]`);
    expect(h.text('[data-testid=ws-part-detail] .item-level')).toContain('Lv2');
    h.click('[data-testid=dialog-cancel]');
    h.click('[data-action=ws-install][data-arg=slot_1]'); h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots.slot_1).toBe(id);
    expect(h.text('[data-testid=slot-slot_1] .item-level')).toContain('Lv2');
    expect(h.text('.ws-mounted-body .item-level')).toContain('Lv2');
    expect(document.activeElement?.classList.contains('slot-pick')).toBe(true);
    h.game.close();
  });

  it('L06 five layers and three actual slots; late body/cabinet failure preserves uninstall node/focus', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'apple_focus' }]);
    const h = await mount({ config: cfg, state: s }); h.app.navigate('workshop');
    expect(h.root.querySelector('.ws-art-base')).not.toBeNull();
    // #139 Page2：L06 净底本身已含门背灯板/电路、三槽与夹板纸面；四件覆盖层来自水果机页 C 的另一套
    // 门背构图（[277,126] 起会换成错位黑框），只在 WORKSHOP_LAYERS 保留源坐标，不再合成到整页。
    expect(h.root.querySelectorAll('.ws-art-layer')).toHaveLength(0);
    expect(h.root.querySelectorAll('.ws-slot-hit')).toHaveLength(3);
    expect(Object.keys(WORKSHOP_SLOTS)).toEqual(cfg.components.slots);
    expect(WORKSHOP_LAYERS).toHaveLength(4);
    expect(h.root.querySelector('.machine-door')).toBeNull();
    const chosen = Object.values(s.inventory.items).find(i => i.defId === 'apple_focus')!;
    h.click(`[data-action=ws-select][data-arg=${chosen.id}]`);
    const button = h.root.querySelector<HTMLButtonElement>('[data-action=ws-uninstall][data-arg=slot_1]')!;
    button.focus();
    h.root.querySelector('.ws-mounted-body.preview img')!.dispatchEvent(new Event('error'));
    expect(h.root.querySelector('[data-action=ws-uninstall][data-arg=slot_1]')).toBe(button);
    expect(document.activeElement).toBe(button);
    h.root.querySelector('.ws-art-base')!.dispatchEvent(new Event('error'));
    expect(h.root.querySelector('.ws-art-missing')).not.toBeNull();
    expect(document.activeElement).toBe(button);
    const before = h.state().wallet.cash;
    button.click();
    expect(h.state().machine.slots.slot_1).toBeNull();
    expect(h.state().wallet.cash).toBe(before);
    expect(document.activeElement?.classList.contains('slot-pick')).toBe(true);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('slot_1');
    h.game.close();
  });
});
