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

describe('registered counter group across reception states', () => {
  it('switches repair to talk on real arrival and back after dismissal without duplicate props', async () => {
    vi.spyOn(assets, 'assetUrl').mockImplementation(id => `/mock/${id}.png`);
    const h = await mount(fixture());
    const source = () => h.root.querySelector('[data-testid=scene-character]')?.getAttribute('data-source');
    expect(source()).toBe('R59-REPAIR-COUNTER-OVERLAY');
    h.advance(1000);
    expect(h.state().customers.activeVisitId).not.toBeNull();
    expect(source()).toBe('R59-TALK-COUNTER-OVERLAY');
    h.click('[data-testid=hs-reception]');
    const visit = () => h.root.querySelector('.visit-stage')!;
    expect(visit().querySelector('.visit-scene-art')?.getAttribute('data-asset-id')).toBe('R18-PROD-SCENE-BG');
    expect(visit().querySelectorAll('[data-asset-id="R59-TALK-COUNTER-OVERLAY"]')).toHaveLength(1);
    expect(visit().querySelector('[data-asset-id="R59-REPAIR-COUNTER-OVERLAY"]')).toBeNull();
    for (const id of ['ARONG-BASE', 'ARONG-FACE', 'ARONG-EYES-OPEN', 'ARONG-ARMS-RECEIVE', 'R18-PROD-REPAIR-MOTOR-CUT', 'TABLE-FRONT', 'PHONE-PROP', 'QR-PLATE', 'QR-FACE', 'scene-door-patch']) {
      expect(visit().querySelector(`[data-asset-id="${id}"]`)).toBeNull();
    }
    expect(visit().querySelector('[data-testid=visit-stool]')).not.toBeNull();
    expect(visit().querySelector('[data-testid=visit-payment-qr]')?.getAttribute('aria-label')).toContain('不能真实支付');
    h.click('[data-testid=visit-dismiss]');
    expect(h.state().customers.activeVisitId).toBeNull();
    expect(source()).toBe('R59-REPAIR-COUNTER-OVERLAY');
  });

  it.each(group)('falls back as a complete group when %s is unavailable', async missing => {
    vi.spyOn(assets, 'assetUrl').mockImplementation(id => id === missing ? null : `/mock/${id}.png`);
    const h = await mount(fixture(true));
    h.click('[data-testid=hs-reception]');
    const visit = h.root.querySelector('.visit-stage')!;
    expect(visit.querySelector('.visit-scene-art')?.getAttribute('data-asset-id')).toBe('scene-counter-fanless');
    expect(visit.querySelector('.stage-counter-overlay')).toBeNull();
    expect(visit.querySelector('[data-testid=visit-owner]')?.getAttribute('data-counter-missing')).toContain(missing);
    expect(visit.querySelector('[data-asset-id=ARONG-BASE]')).not.toBeNull();
    expect(visit.querySelector('[data-asset-id=TABLE-FRONT]')).not.toBeNull();
  });
});
