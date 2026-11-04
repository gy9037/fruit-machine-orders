// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { workshopBody, workshopBodyPlacement } from '../src/ui/workshop-body';
import { RECYCLER_BODY } from '../src/ui/recycler-art';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { mount } from './t6-helpers';

afterEach(() => vi.restoreAllMocks());
describe('#153 ordinary component placement', () => {
  it('centers visible recycler body at 275.57 × 150 without stretching source pixels', () => {
    const p = workshopBodyPlacement(RECYCLER_BODY, 320, 164, 300, 150);
    const scale = p.width / 1586;
    expect(p.height / 992).toBeCloseTo(scale);
    expect(1376 * scale).toBeCloseTo(275.5674, 3);
    expect(749 * scale).toBeCloseTo(150);
    expect(p.left + (159 + 1535) / 2 * scale).toBeCloseTo(160);
    expect(p.top + (144 + 893) / 2 * scale).toBeCloseTo(82);
  });
  it('fits a tall off-center alpha island without changing its aspect ratio', () => {
    const p = workshopBodyPlacement({ px: [1000, 1000], bounds: [10, 100, 110, 900] }, 145, 92, 136.3, 86.48);
    expect(p.width).toBeCloseTo(p.height);
    expect(p.top + 100 * p.height / 1000).toBeCloseTo(2.76);
    expect(p.left + 60 * p.width / 1000).toBeCloseTo(72.5);
  });
  it('missing private images retains native recycler identity and real level in a square fallback', () => {
    vi.spyOn(assets, 'assetUrl').mockReturnValue(null);
    const cfg = sampleConfig(), state = withItems(newState(cfg), cfg, [{ defId: 'recycler' }]);
    const item = Object.values(state.inventory.items).find(i => i.defId === 'recycler')!;
    const el = document.createElement('div');el.innerHTML = workshopBody(item);
    expect(el.querySelector('.recycler-fallback svg')).not.toBeNull();
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector<HTMLElement>('.ws-body-fallback > span')?.style.width).toBe('150px');
    expect(el.querySelector<HTMLElement>('.ws-body-fallback > span')?.style.height).toBe('150px');
    expect(el.textContent).toContain(`Lv${item.upgrade!.level}`);
  });
  it('cancel keeps preview; install and page leave remove selection; blocked gives no valid selection art', async () => {
    const cfg = sampleConfig(), s = withItems(newState(cfg), cfg, [{ defId: 'ledger' }, { defId: 'ledger' }]);
    const items = Object.values(s.inventory.items).filter(i => i.defId === 'ledger');
    const h = await mount({ state: s });h.app.navigate('workshop');
    h.click(`[data-action=ws-select][data-arg=${items[0]!.id}]`);
    expect(h.root.querySelector('.ws-clipboard .ws-component-detail-art')).toBeNull();
    expect(h.root.querySelector('[data-testid=slot-body-slot_1]')?.getAttribute('data-state')).toBe('preview');
    h.click('[data-action=ws-install]');h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector('[data-testid=slot-body-slot_1]')?.getAttribute('data-state')).toBe('preview');
    h.click('[data-action=ws-install]');h.click('[data-testid=dialog-confirm]');
    expect(h.root.querySelector('.ws-slot-selection')).toBeNull();
    expect(h.root.querySelector('.ws-preview-link')).toBeNull();
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    h.click(`[data-action=ws-select][data-arg=${items[1]!.id}]`);
    expect(h.root.querySelector('[data-testid=slot-body-slot_2]')?.getAttribute('data-state')).toBe('blocked');
    expect(h.root.querySelector('.ws-slot-selection, .preview-fallback')).toBeNull();
    h.app.navigate('scene');expect(h.root.querySelector('.ws-slot-selection, .ws-preview-link')).toBeNull();
  });
});
