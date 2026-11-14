// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectLiangPack } from '../src/ui/liang-pack';
import type { LiangPack } from '../src/ui/liang-pack';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { newState, sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';

const art = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock('../src/ui/assets', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/ui/assets')>();
  return {
    ...real,
    assetUrl: (id: string) => (art.ids.has(id) ? `/mock/${id}.png` : null),
  };
});

afterEach(() => {
  art.ids.clear();
  resetLiangPackForTests();
});

const MATRIX = [[1.2145818, -0.0019141, -175.3372], [-0.0003252, 1.2213683, -75.6817], [0, 0, 1]] as const;
const SHA = 'ab'.repeat(32);

function layer(id: string, order: number, states: string[]) {
  return {
    id, file: `assets/${id}.png`, x: 20, y: 30, width: 40, height: 50,
    scale: 1, rotation: 0, order, states, sha256: SHA,
  };
}

function pack(prefix: string): LiangPack {
  const raw = {
    canvas: [1586, 992],
    scene_coordinates: { screenshot_to_R18_matrix: MATRIX },
    person_hit_path: 'M10 20H40V70H10Z',
    layers: [
      layer('liangshu-visible', 2, ['sitting-fixed']),
      layer('sitting-occlusion-shadow-estimated', 1, ['sitting-fixed']),
      layer('stool-empty-visible', 2, ['empty-inferred']),
      layer('empty-occlusion-shadow-estimated', 1, ['empty-inferred']),
    ],
  };
  const inspected = inspectLiangPack(raw);
  if (!inspected.ok) throw new Error(inspected.message);
  return {
    ...inspected.pack,
    layers: inspected.pack.layers.map((item) => ({ ...item, url: `/liang-broken/${prefix}/${item.id}.png` })),
  };
}

function seedScene(): void {
  for (const id of ['R18-PROD-SCENE-BG', 'STOOL-REGISTERED', 'STOOL-SHADOW', 'GUEST-LIANG_SHU-BODY', 'GUEST-LIANG_SHU-FOREARM']) {
    art.ids.add(id);
  }
}

function sittingState() {
  const cfg = sampleConfig();
  cfg.features.customerFlow = true;
  cfg.customers.candidates = cfg.customers.candidates.filter((c) => c.key === 'liang_shu');
  cfg.customers.firstVisitMs = { min: 1000, max: 1000 };
  const d = driver(cfg, newState(cfg, 'liang-layer-fallback'));
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1000);
  expect(d.s().customers.activeVisitId).not.toBeNull();
  return { config: cfg, state: d.s() };
}

function expectOldDrawing(root: ParentNode, bad: string, seated: boolean): void {
  expect(root.querySelector('.liang-layer-group')).toBeNull();
  expect(root.querySelector(`[src="${bad}"]`)).toBeNull();
  expect((root as HTMLElement).innerHTML).not.toContain('data-source="liang-layers"');
  expect(root.querySelector('[data-asset-id=STOOL-REGISTERED]')).not.toBeNull();
  if (seated) expect(root.querySelector('[data-asset-id=GUEST-LIANG_SHU-BODY]')).not.toBeNull();
  expect(root.querySelector('[data-liang-hit]')).toBeNull();
  const reception = root.querySelector('[data-testid=hs-reception]');
  expect(reception).not.toBeNull();
  expect(reception?.getAttribute('aria-label') ?? '').toContain(seated ? '梁叔' : '没有街坊');
  expect(root.querySelectorAll('[data-asset-id=STOOL-SHADOW]')).toHaveLength(1);
}

async function failLayer(prefix: string, layerId: string, seated: boolean): Promise<void> {
  seedScene();
  setLiangPackForTests(pack(prefix));
  const h = await mount(seated ? sittingState() : {});
  try {
    const bad = `/liang-broken/${prefix}/${layerId}.png`;
    expect(h.root.querySelector('.liang-layer-group')).not.toBeNull();
    const img = h.root.querySelector<HTMLImageElement>(`[data-layer-id="${layerId}"]`);
    expect(img?.getAttribute('src')).toBe(bad);
    img!.dispatchEvent(new Event('error'));
    expectOldDrawing(h.root, bad, seated);
  } finally {
    h.game.close();
  }
}

describe('#221 分层图加载失败整包回到旧画法', () => {
  it('坐姿人物层加载失败后，人物、凳子、影子和点击热区一起回到旧画法', async () => {
    await failLayer('sitting', 'liangshu-visible', true);
  });

  it('空凳层加载失败后，凳子和影子回到旧画法，不再留分层热区', async () => {
    await failLayer('empty', 'stool-empty-visible', false);
  });

  it('影子层加载失败时，整包一起回到旧画法', async () => {
    await failLayer('shadow', 'sitting-occlusion-shadow-estimated', true);
  });
});
