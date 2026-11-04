// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { freshV2 } from './first-repair-helpers';
import { repairCandidates } from '../src/ui/views/workshop';
import { mount } from './t6-helpers';

describe('#191 零件只读详情', () => {
  it('教程修理件详情不推进步骤；关闭后仍须选件、选机芯位及明确确认', async () => {
    const state = freshV2(), h = await mount({ state });
    h.app.navigate('workshop');
    const item = repairCandidates(h.state()).find(r => r.role === 'drive')!.item;
    const before = structuredClone(h.state());
    const selected = h.ctx().ui.selectedComponent, slot = h.ctx().ui.selectedSlot;
    h.click(`[data-action=ws-part-info][data-arg=${item.id}]`);
    expect(h.text('[data-testid=ws-part-detail]')).toContain('不占增强槽');
    expect(h.root.querySelector('[data-testid=guide]')).toBeNull();
    expect(h.ctx().ui.selectedComponent).toBe(selected);
    expect(h.ctx().ui.selectedSlot).toBe(slot);
    expect(h.state()).toEqual(before);
    h.click('[data-testid=dialog-cancel]');
    h.click('[data-testid=ws-repair-cand-drive]');
    h.click('[data-testid=ws-repair-bay]');
    h.click('[data-testid=ws-confirm]');
    expect(h.state()).toEqual(before);
    h.click('[data-testid=dialog-confirm]');
    expect(repairCandidates(h.state()).some(r => r.role === 'drive')).toBe(false);
    expect(h.state().wallet.cash).toBe(before.wallet.cash);
    h.game.close();
  });
  it('读另一件详情不改已选零件、槽、业务或存档；关闭与 ESC 归还原零件焦点', async () => {
    const config = sampleConfig();
    const state = withItems(newState(config), config, [{ defId: 'ledger' }, { defId: 'recycler' }]);
    const [a, b] = Object.keys(state.inventory.items);
    const h = await mount({ config, state });
    h.app.navigate('workshop');
    h.click(`[data-action=ws-select][data-arg=${a}]`);
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    const before = structuredClone(h.state());
    for (const escape of [false, true]) {
      h.click(`[data-action=ws-part-info][data-arg=${b}]`);
      expect(h.root.querySelectorAll('[data-testid=dialog]')).toHaveLength(1);
      expect(h.text('[data-testid=dialog]')).toContain('只读详情');
      expect(h.root.querySelector('[data-testid=dialog-confirm]')).toBeNull();
      expect(h.ctx().ui.selectedComponent).toBe(a);
      expect(h.ctx().ui.selectedSlot).toBe('slot_2');
      expect(h.state()).toEqual(before);
      if (escape) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      else h.click('[data-testid=dialog-cancel]');
      expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
      expect(document.activeElement?.getAttribute('data-action')).toBe('ws-part-info');
      expect(document.activeElement?.getAttribute('data-arg')).toBe(b);
      expect(h.state()).toEqual(before);
    }
    expect(h.root.querySelector('.ws-clipboard .cand-list')).toBeNull();
    expect(h.root.querySelector('.ws-clipboard .ws-component-detail-art')).toBeNull();
    expect(h.text('[data-testid=ws-overview]')).toContain('机台总览');
    h.click('[data-action=ws-install]');
    expect(h.state()).toEqual(before);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots.slot_2).toBe(a);
    h.game.close();
  });
});
