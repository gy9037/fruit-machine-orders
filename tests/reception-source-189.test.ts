// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

const group = ['R18-PROD-SCENE-BG', 'R59-TALK-COUNTER-OVERLAY', 'R59-REPAIR-COUNTER-OVERLAY'];
afterEach(() => vi.restoreAllMocks());

function fixture(waiting = false) {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1000, max: 1000 };
  const d = driver(config, newState(config, 'counter-189'));
  d.ok({ type: 'StartCustomerFlow' });
  if (waiting) d.advance(1000);
  return { config, state: d.s() };
}

const REPAIR = 'ARONG-BASE-REPAIR+ARONG-ARMS-REPAIR+ARONG-TOOL-REPAIR';
const WHOLE = 'ARONG-RECEIVE-WHOLE';

// #297：固定场景 R18 不随来客切换；阿荣按状态换层（维修三层 ↔ 接待整图），不再画 R59 整张柜台图。
describe('fixed counter scene with layered owner across reception states', () => {
  it('switches repair layers to the whole reception figure on arrival and back after dismissal', async () => {
    vi.spyOn(assets, 'assetUrl').mockImplementation(id => `/mock/${id}.png`);
    const h = await mount(fixture());
    const owner = () => h.root.querySelector('[data-testid=scene-character]');
    expect(owner()?.getAttribute('data-source')).toBe(REPAIR);
    expect(owner()?.querySelector('[data-asset-id="R18-PROD-REPAIR-MOTOR-CUT"]')).toBeNull();
    h.advance(1000);
    expect(h.state().customers.activeVisitId).not.toBeNull();
    expect(owner()?.getAttribute('data-source')).toBe(WHOLE);
    h.click('[data-testid=hs-reception]');
    const visit = () => h.root.querySelector('.visit-stage')!;
    expect(visit().querySelector('.visit-scene-art')?.getAttribute('data-asset-id')).toBe('R18-PROD-SCENE-BG');
    expect(visit().querySelector('[data-testid=visit-owner]')?.getAttribute('data-source')).toBe(WHOLE);
    expect(visit().querySelectorAll(`[data-asset-id="${WHOLE}"]`)).toHaveLength(1);
    for (const id of ['R59-TALK-COUNTER-OVERLAY', 'R59-REPAIR-COUNTER-OVERLAY', 'arong-reception', 'ARONG-BASE', 'ARONG-FACE', 'ARONG-EYES-OPEN', 'ARONG-ARMS-RECEIVE', 'R18-PROD-REPAIR-MOTOR-CUT', 'TABLE-FRONT', 'PHONE-PROP', 'QR-PLATE', 'QR-FACE', 'scene-door-patch']) {
      expect(visit().querySelector(`[data-asset-id="${id}"]`), id).toBeNull();
    }
    expect(visit().querySelector('.stage-counter-overlay')).toBeNull();
    expect(visit().querySelector('[data-testid=visit-stool]')).not.toBeNull();
    expect(visit().querySelector('[data-testid=visit-payment-qr]')?.getAttribute('aria-label')).toContain('不能真实支付');
    h.click('[data-testid=visit-dismiss]');
    expect(h.state().customers.activeVisitId).toBeNull();
    expect(owner()?.getAttribute('data-source')).toBe(REPAIR);
  });

  it('falls back to the old reception layers and marks the gap when the whole figure is missing', async () => {
    vi.spyOn(assets, 'assetUrl').mockImplementation(id => id === WHOLE ? null : `/mock/${id}.png`);
    const h = await mount(fixture(true));
    h.click('[data-testid=hs-reception]');
    const owner = h.root.querySelector('.visit-stage [data-testid=visit-owner]')!;
    expect(owner.getAttribute('data-missing-whole')).toBe(WHOLE);
    expect(owner.getAttribute('data-eye-source')).toBe('ARONG-EYES-OPEN');
    expect(owner.querySelector('[data-asset-id=ARONG-BASE]')).not.toBeNull();
  });

  it.each(group)('keeps the scene group fallback when %s is unavailable', async missing => {
    vi.spyOn(assets, 'assetUrl').mockImplementation(id => id === missing ? null : `/mock/${id}.png`);
    const h = await mount(fixture(true));
    h.click('[data-testid=hs-reception]');
    const visit = h.root.querySelector('.visit-stage')!;
    expect(visit.querySelector('.visit-scene-art')?.getAttribute('data-asset-id')).toBe('scene-counter-fanless');
    expect(visit.querySelector('.stage-counter-overlay')).toBeNull();
    expect(visit.querySelector('[data-testid=visit-owner]')?.getAttribute('data-source')).toBe(WHOLE);
    expect(visit.querySelector('[data-asset-id=TABLE-FRONT]')).not.toBeNull();
  });
});
