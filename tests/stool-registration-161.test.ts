// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { stageSeat } from '../src/ui/stage-art';
import { mount } from './t6-helpers';

const art = vi.hoisted(() => ({ ids: new Set<string>(), failed: new Set<string>() }));
vi.mock('../src/ui/assets', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/ui/assets')>();
  return {
    ...real,
    assetUrl: (id: string) => art.ids.has(id) && !art.failed.has(`/mock/${id}.png`)
      ? `/mock/${id}.png` : null,
    markAssetFailed: (url: string) => { art.failed.add(url); real.markAssetFailed(url); },
  };
});
beforeEach(() => setLiangPackForTests(null));
afterEach(() => { art.ids.clear(); art.failed.clear(); resetLiangPackForTests(); });
const seed = (...ids: string[]) => ids.forEach(id => art.ids.add(id));

describe('#161 registered stool consumer', () => {
  it.each(['scene', 'visit'] as const)('%s keeps one whole stool and one existing shadow', prefix => {
    seed('STOOL-REGISTERED', 'STOOL', 'STOOL-SHADOW', 'stool-correct');
    const parent = document.createElement('div');
    parent.innerHTML = stageSeat(prefix);
    expect(parent.querySelectorAll(`[data-testid=${prefix}-stool]`)).toHaveLength(1);
    const stool = parent.querySelector<HTMLImageElement>(`[data-testid=${prefix}-stool]`)!;
    expect(stool.dataset.assetId).toBe('STOOL-REGISTERED');
    expect(stool.dataset.source).toBe('STOOL-REGISTERED');
    expect(stool.parentElement).toBe(parent);
    expect(stool.classList.contains(`${prefix}-stool-art`)).toBe(true);
    expect(stool.classList.contains(`${prefix}-stool`)).toBe(true);
    expect(stool.style.width).toBe('1560px');
    expect(stool.style.height).toBe('1008px');
    expect(stool.style.transformOrigin).toBe('0 0');
    expect(stool.style.transform).toBe('matrix(1.0058475537880625,0,0,1.0035674850045455,8.497113478013695,-5.9960454147444135)');
    expect(stool.style.clipPath).toBe('');
    expect(parent.querySelectorAll('[data-asset-id=STOOL-SHADOW]')).toHaveLength(1);
    expect(parent.querySelector('[data-asset-id=STOOL]')).toBeNull();
    expect(parent.querySelector('[data-asset-id=stool-correct]')).toBeNull();
  });

  it('keeps the existing resource collection and fallback chain unchanged', () => {
    seed('STOOL', 'STOOL-SHADOW', 'stool-correct');
    const parent = document.createElement('div');
    parent.innerHTML = stageSeat('visit');
    expect(parent.querySelector('[data-testid=visit-stool]')?.getAttribute('data-source')).toBe('STOOL');
    art.ids.delete('STOOL');
    parent.innerHTML = stageSeat('visit');
    expect(parent.querySelector('[data-asset-id=stool-correct]')).not.toBeNull();
    expect(parent.querySelector('[data-testid=visit-stool]')?.getAttribute('data-missing')).toBe('STOOL');
    art.ids.delete('stool-correct');
    parent.innerHTML = stageSeat('visit');
    expect(parent.querySelector('[data-testid=visit-stool]')).toBeNull();
    expect(parent.querySelectorAll('[data-asset-id=STOOL-SHADOW]')).toHaveLength(1);
  });

  it('rerenders to the old stool after a real App image-error event, without duplicating shadow', async () => {
    seed('R18-PROD-SCENE-BG', 'STOOL-REGISTERED', 'STOOL', 'STOOL-SHADOW', 'stool-correct');
    const h = await mount();
    const before = structuredClone(h.state());
    const registered = h.root.querySelector<HTMLImageElement>('[data-asset-id=STOOL-REGISTERED]');
    expect(registered).not.toBeNull();
    registered!.dispatchEvent(new Event('error'));
    expect(art.failed.has('/mock/STOOL-REGISTERED.png')).toBe(true);
    expect(h.root.querySelector('[data-asset-id=STOOL-REGISTERED]')).toBeNull();
    expect(h.root.querySelector('[data-testid=scene-stool]')?.getAttribute('data-source')).toBe('STOOL');
    expect(h.root.querySelectorAll('[data-asset-id=STOOL-SHADOW]')).toHaveLength(1);
    expect(h.state()).toEqual(before);
  });
});
