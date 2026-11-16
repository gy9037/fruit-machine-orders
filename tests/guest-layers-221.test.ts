// @vitest-environment happy-dom
// #221 续 5：七位客人按各自的 key 分包。合成包由测试注入；磁盘包在默认测试里不参与画面。
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../src/domain';
import { sceneGuestContour } from '../src/ui/scene-guest-contour';
import { stageGuestFigure, stageSeat } from '../src/ui/stage-art';
import { activeGuestPack, resetGuestPacksForTests, setGuestPackForTests } from '../src/ui/guest-layers';
import { inspectLiangPack, isPersonLayer, layerRole } from '../src/ui/liang-pack';
import type { LiangLayer, LiangPack } from '../src/ui/liang-pack';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { checkGuestLayers } from '../scripts/guest-layers-source';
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
  resetGuestPacksForTests();
  resetLiangPackForTests();
});

const MATRIX = [[1.2145818, -0.0019141, -175.3372], [-0.0003252, 1.2213683, -75.6817], [0, 0, 1]] as const;
const SHA = 'ab'.repeat(32);
const GUESTS = ['a_fen', 'lao_chen', 'wan_li', 'a_hai', 'a_qin', 'xiao_man', 'zhou_bo'] as const;
const STEMS: Record<(typeof GUESTS)[number], string> = {
  a_fen: 'afen', lao_chen: 'laochen', wan_li: 'wanli',
  a_hai: 'ahai', a_qin: 'aqin', xiao_man: 'xiaoman', zhou_bo: 'zhoubo',
};
const HITS: Record<(typeof GUESTS)[number], string> = {
  a_fen: 'M300 330H560V850H300Z',
  lao_chen: 'M280 340H540V860H280Z',
  wan_li: 'M310 320H570V840H310Z',
  a_hai: 'M290 325H550V845H290Z',
  a_qin: 'M305 335H565V855H305Z',
  xiao_man: 'M270 320H530V840H270Z',
  zhou_bo: 'M320 345H580V865H320Z',
};

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function solidPng(width: number, height: number, rgba: readonly [number, number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      raw[row + 1 + x * 4] = rgba[0];
      raw[row + 2 + x * 4] = rgba[1];
      raw[row + 3 + x * 4] = rgba[2];
      raw[row + 4 + x * 4] = rgba[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunk = (type: string, data: Buffer): Buffer => {
    const name = Buffer.from(type);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
    return Buffer.concat([len, name, data, crc]);
  };
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

let packNonce = 0;

function guestPack(key: (typeof GUESTS)[number]): LiangPack {
  const stem = STEMS[key];
  const raw = {
    canvas: [1586, 992],
    character: key,
    scene_coordinates: { screenshot_to_R18_matrix: MATRIX },
    person_hit_path: HITS[key],
    layers: [
      { id: 'stool-empty-visible', file: 'assets/stool-empty-visible.png', x: 201, y: 836, width: 200, height: 60, order: 30, states: ['sitting-fixed'], sha256: SHA },
      { id: `${stem}-contact-shadow-estimated`, file: `assets/${stem}-contact-shadow-estimated.png`, x: 363, y: 769, width: 211, height: 100, order: 16, states: ['sitting-fixed'], sha256: SHA },
      { id: `${stem}-visible`, file: `assets/${stem}-visible.png`, x: 220, y: 317, width: 349, height: 531, order: 50, states: ['sitting-fixed'], sha256: SHA },
    ],
  };
  const inspected = inspectLiangPack(raw, {
    label: `客人 ${key} 的分层资源包`,
    requiredStates: ['sitting-fixed'],
    allowOmittedPose: true,
    character: key,
  });
  if (!inspected.ok) throw new Error(inspected.message);
  return {
    ...inspected.pack,
    layers: inspected.pack.layers.map((layer) => ({ ...layer, url: `/guest-broken/${packNonce}/${key}/${layer.id}.png` })),
  };
}

function liangEmptyPack(): LiangPack {
  const raw = {
    canvas: [1586, 992],
    scene_coordinates: { screenshot_to_R18_matrix: MATRIX },
    layers: [
      { id: 'liangshu-visible', file: 'assets/liangshu-visible.png', x: 20, y: 30, width: 40, height: 50, scale: 1, rotation: 0, order: 50, states: ['sitting-fixed'], sha256: SHA },
      { id: 'empty-stool-marker', file: 'assets/empty-stool-marker.png', x: 20, y: 30, width: 40, height: 50, scale: 1, rotation: 0, order: 30, states: ['empty-inferred'], sha256: SHA },
    ],
  };
  const inspected = inspectLiangPack(raw);
  if (!inspected.ok) throw new Error(inspected.message);
  return {
    ...inspected.pack,
    layers: inspected.pack.layers.map((layer) => ({ ...layer, url: `/liang-broken/${layer.id}.png` })),
  };
}

function layerOf(id: string, file: string, states: string[]): LiangLayer {
  return { id, file, x: 10, y: 20, width: 30, height: 40, order: 1, index: 0, states };
}

function seedScene(): void {
  for (const id of ['R18-PROD-SCENE-BG', 'STOOL-REGISTERED', 'STOOL-SHADOW']) art.ids.add(id);
  for (const key of GUESTS) {
    const id = key.toUpperCase();
    art.ids.add(`GUEST-${id}-BODY`);
    art.ids.add(`GUEST-${id}-FOREARM`);
  }
}

function nextGuest(key: (typeof GUESTS)[number]): (typeof GUESTS)[number] {
  return GUESTS[(GUESTS.indexOf(key) + 1) % GUESTS.length]!;
}

function installPacks(): void {
  packNonce += 1;
  setLiangPackForTests(null);
  for (const key of GUESTS) setGuestPackForTests(key, guestPack(key));
}

function seatedKey(state: GameState): string {
  const id = state.customers.activeVisitId;
  if (id === null) return '';
  const visit = state.customers.visits[id];
  if (visit === undefined) return '';
  return state.customers.byId[visit.customerId]?.candidateKey ?? '';
}

function sittingState(key: string, keys: readonly string[] = [key]) {
  const cfg = sampleConfig();
  cfg.features.customerFlow = true;
  const pool = cfg.customers.candidates.filter((c) => keys.includes(c.key));
  const target = pool.find((c) => c.key === key);
  if (target === undefined) throw new Error(`候选里没有 ${key}`);
  // 固定种子下两位候选时抽中的是下标 1。把要先坐的人放在最后，送走后只剩另一位可来。
  cfg.customers.candidates = [...pool.filter((c) => c.key !== key), target];
  cfg.customers.firstVisitMs = { min: 1000, max: 1000 };
  cfg.customers.repeatVisitMs = { min: 1000, max: 1000 };
  for (let salt = 0; salt < 24; salt += 1) {
    const d = driver(cfg, newState(cfg, `guest-layers-${key}-${salt}`));
    d.ok({ type: 'StartCustomerFlow' });
    d.advance(1000);
    if (seatedKey(d.s()) === key) return { config: cfg, state: d.s() };
  }
  throw new Error(`没有抽到先入座的 ${key}`);
}

function srcOf(key: string, layerId: string): string {
  return `/guest-broken/${packNonce}/${key}/${layerId}.png#${key}`;
}

describe('#221 客人分层的认层', () => {
  it('人物层认七位的 visible，凳子和鞋影不认成人物', () => {
    for (const stem of Object.values(STEMS)) {
      expect(isPersonLayer(layerOf(`${stem}-visible`, `assets/${stem}-visible.png`, ['sitting-fixed']))).toBe(true);
      expect(layerRole(layerOf(`${stem}-contact-shadow-estimated`, `assets/${stem}-contact-shadow-estimated.png`, ['sitting-fixed']))).toBe('shadow');
    }
    expect(isPersonLayer(layerOf('stool-empty-visible', 'assets/stool-empty-visible.png', ['sitting-fixed']))).toBe(false);
    expect(layerRole(layerOf('stool-empty-visible', 'assets/stool-empty-visible.png', ['sitting-fixed']))).toBe('stool');
  });

  it('测试模式不读磁盘上的客人包', () => {
    expect(activeGuestPack('a_fen')).toBeNull();
    expect(activeGuestPack('liang_shu')).toBeNull();
  });
});

describe('#221 七位客人在真实 App 里坐下、离开、换人', () => {
  it.each(GUESTS)('%s 坐下时用自己的层和热区，旧凳子和旧人物都不画', async (key) => {
    seedScene();
    installPacks();
    const cfg = sampleConfig();
    const name = cfg.customers.candidates.find((c) => c.key === key)!.name;
    const stem = STEMS[key];
    const h = await mount(sittingState(key));
    try {
      const group = h.root.querySelector(`[data-customer-key="${key}"][data-source="guest-layers"]`);
      expect(group).not.toBeNull();
      expect(group?.getAttribute('data-liang-state')).toBe('sitting-fixed');
      expect(group?.querySelector(`[data-layer-id="${stem}-visible"]`)?.getAttribute('src')).toBe(srcOf(key, `${stem}-visible`));
      expect(group?.querySelector(`[data-layer-id="${stem}-contact-shadow-estimated"]`)).not.toBeNull();
      expect(group?.querySelector('[data-layer-id="stool-empty-visible"]')).not.toBeNull();
      expect(group?.querySelector('[data-liang-state="empty-inferred"]')).toBeNull();
      expect(h.root.querySelector('[data-asset-id=STOOL-REGISTERED]')).toBeNull();
      expect(h.root.querySelector(`[data-asset-id=GUEST-${key.toUpperCase()}-BODY]`)).toBeNull();
      const hit = h.root.querySelector('[data-liang-hit] button');
      expect(hit?.getAttribute('style') ?? '').toContain(HITS[key]);
      const outline = h.root.querySelector('[data-liang-outline]');
      expect(outline?.querySelector(`[data-layer-id="${stem}-visible"]`)).not.toBeNull();
      expect(outline?.querySelector('[data-layer-id="stool-empty-visible"]')).toBeNull();
      h.click('[data-liang-hit] button');
      const visit = h.root.querySelector('[data-testid=page-visit]');
      expect(visit?.textContent ?? '').toContain(name);
      expect(visit?.querySelector(`[data-customer-key="${key}"][data-liang-state="sitting-fixed"]`)).not.toBeNull();
      expect(visit?.querySelector('[data-asset-id=STOOL-REGISTERED]')).toBeNull();
      expect(visit?.querySelector(`[data-asset-id=GUEST-${key.toUpperCase()}-BODY]`)).toBeNull();
    } finally {
      h.game.close();
    }
  });

  it.each(GUESTS)('%s 离开后，有梁叔包就画 empty-inferred，不再留这位客人的层', async (key) => {
    seedScene();
    installPacks();
    setLiangPackForTests(liangEmptyPack());
    const stem = STEMS[key];
    const h = await mount(sittingState(key));
    try {
      h.click('[data-liang-hit] button');
      h.click('[data-testid=visit-dismiss]');
      expect(h.state().customers.activeVisitId).toBeNull();
      expect(h.root.querySelector(`[data-customer-key="${key}"]`)).toBeNull();
      expect(h.root.querySelector(`[data-layer-id="${stem}-visible"]`)).toBeNull();
      expect(h.root.querySelector(`[data-layer-id="${stem}-contact-shadow-estimated"]`)).toBeNull();
      expect(h.root.querySelector('[data-liang-state="sitting-fixed"]')).toBeNull();
      expect(h.root.querySelector('[data-liang-state="empty-inferred"] [data-layer-id="empty-stool-marker"]')).not.toBeNull();
      expect(h.root.querySelector('[data-asset-id=STOOL-REGISTERED]')).toBeNull();
    } finally {
      h.game.close();
    }
  });

  it.each(GUESTS)('梁叔包不在时，%s 离开后回到旧凳子', async (key) => {
    seedScene();
    installPacks();
    const h = await mount(sittingState(key));
    try {
      h.click('[data-liang-hit] button');
      h.click('[data-testid=visit-dismiss]');
      expect(h.root.querySelector(`[data-customer-key="${key}"]`)).toBeNull();
      expect(h.root.querySelector(`[data-layer-id="${STEMS[key]}-visible"]`)).toBeNull();
      expect(h.root.querySelector('[data-liang-state="empty-inferred"]')).toBeNull();
      expect(h.root.querySelector('[data-asset-id=STOOL-REGISTERED]')).not.toBeNull();
      expect(h.root.querySelectorAll('[data-asset-id=STOOL-SHADOW]')).toHaveLength(1);
    } finally {
      h.game.close();
    }
  });

  it.each(GUESTS)('%s 离开、下一位入座后，页面上没有这位客人的层', async (key) => {
    seedScene();
    installPacks();
    const nextKey = nextGuest(key);
    const stem = STEMS[key];
    const h = await mount(sittingState(key, [key, nextKey]));
    try {
      expect(h.root.querySelector(`[data-layer-id="${stem}-visible"]`)).not.toBeNull();
      h.click('[data-liang-hit] button');
      h.click('[data-testid=visit-dismiss]');
      expect(h.state().customers.activeVisitId).toBeNull();
      h.advance(2000);
      expect(seatedKey(h.state())).toBe(nextKey);
      expect(h.root.querySelector(`[data-customer-key="${key}"]`)).toBeNull();
      expect(h.root.querySelector(`[data-layer-id="${stem}-visible"]`)).toBeNull();
      expect(h.root.querySelector(`[data-layer-id="${stem}-contact-shadow-estimated"]`)).toBeNull();
      const next = h.root.querySelector(`[data-customer-key="${nextKey}"][data-source="guest-layers"]`);
      expect(next?.querySelector(`[data-layer-id="${STEMS[nextKey]}-visible"]`)).not.toBeNull();
      expect(next?.querySelector('[data-layer-id="stool-empty-visible"]')).not.toBeNull();
    } finally {
      h.game.close();
    }
  });
});

describe('#221 某一位的图层加载失败只关掉这一位', () => {
  const broken = GUESTS.map((key, index) => {
    const stem = STEMS[key];
    const layerId = [`${stem}-visible`, `${stem}-contact-shadow-estimated`, 'stool-empty-visible'][index % 3]!;
    return [key, layerId] as const;
  });

  it.each(broken)('%s 的 %s 触发 img error 后整包回到旧画法', async (key, layerId) => {
    seedScene();
    installPacks();
    const h = await mount(sittingState(key));
    try {
      const bad = srcOf(key, layerId);
      const img = h.root.querySelector<HTMLImageElement>(`[data-customer-key="${key}"] [data-layer-id="${layerId}"]`);
      expect(img?.getAttribute('src')).toBe(bad);
      img!.dispatchEvent(new Event('error'));
      expect(h.root.querySelector(`[data-customer-key="${key}"][data-source="guest-layers"]`)).toBeNull();
      expect(h.root.innerHTML).not.toContain(bad);
      expect(h.root.querySelector(`[data-asset-id=GUEST-${key.toUpperCase()}-BODY]`)).not.toBeNull();
      expect(h.root.querySelector('[data-asset-id=STOOL-REGISTERED]')).not.toBeNull();
      expect(h.root.querySelector('[data-liang-hit]')).toBeNull();
      for (const other of GUESTS) {
        if (other === key) {
          expect(activeGuestPack(other)).toBeNull();
          expect(stageGuestFigure(other, 'scene', 'scene-customer-art')?.source).not.toBe('guest-layers');
        } else {
          expect(activeGuestPack(other)).not.toBeNull();
          expect(stageGuestFigure(other, 'scene', 'scene-customer-art')?.html ?? '').toContain(`${STEMS[other]}-visible`);
        }
      }
      expect(sceneGuestContour(key, '', '<button type="button">接待</button>')).not.toContain('data-liang-hit');
    } finally {
      h.game.close();
    }
  });
});

describe('#221 客人分层包构建校验', () => {
  function rootWith(key: string, layers: Array<Record<string, unknown>>, files: Record<string, Buffer> = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'fmo-guest-'));
    const dir = join(root, 'assets/plan-art/local-r25/guest-layers', key);
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'placement.json'), JSON.stringify({
      canvas: [1586, 992],
      character: key,
      scene_coordinates: { screenshot_to_R18_matrix: MATRIX },
      person_hit_path: 'M1 1H2V2H1Z',
      layers,
    }));
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, 'assets', name), bytes);
    return root;
  }

  const baseLayer = (id: string, patch: Record<string, unknown> = {}) => ({
    id, file: `assets/${id}.png`, x: 1, y: 2, width: 3, height: 4, order: 1, states: ['sitting-fixed'], sha256: SHA, ...patch,
  });

  it('目录不存在时放行；只有 sitting-fixed 的合格包也放行', () => {
    const absent = mkdtempSync(join(tmpdir(), 'fmo-guest-absent-'));
    expect(() => checkGuestLayers(absent)).not.toThrow();
    rmSync(absent, { recursive: true, force: true });
    const png = solidPng(2, 2, [20, 90, 40, 255]);
    const sha = createHash('sha256').update(png).digest('hex');
    const root = rootWith('a_fen', [baseLayer('afen-visible', { sha256: sha })], { 'afen-visible.png': png });
    try {
      expect(() => checkGuestLayers(root)).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('不合格的包报出客人名和层 id，梁叔目录不在这里检查', () => {
    const png = solidPng(2, 2, [200, 30, 30, 128]);
    const sha = createHash('sha256').update(png).digest('hex');
    const missing = rootWith('a_fen', [baseLayer('gone', { sha256: sha })]);
    const scaled = rootWith('lao_chen', [baseLayer('bad-scale', { scale: 2, sha256: sha })], { 'bad-scale.png': png });
    const ignored = rootWith('liang_shu', [baseLayer('ignored', { file: 'assets/missing.png' })]);
    try {
      expect(() => checkGuestLayers(missing)).toThrow(/客人 a_fen 的分层资源包不合格：层 gone 的文件缺失/);
      expect(() => checkGuestLayers(scaled)).toThrow(/客人 lao_chen 的分层资源包不合格：层 bad-scale：scale 必须为 1/);
      expect(() => checkGuestLayers(ignored)).not.toThrow();
    } finally {
      rmSync(missing, { recursive: true, force: true });
      rmSync(scaled, { recursive: true, force: true });
      rmSync(ignored, { recursive: true, force: true });
    }
  });

  it('空凳不在客人包里时仍合格；旧凳子在客人包未启用时照旧', () => {
    setLiangPackForTests(null);
    setGuestPackForTests('wan_li', null);
    seedScene();
    const fig = stageGuestFigure('wan_li', 'scene', 'scene-customer-art');
    expect(fig?.html ?? '').toContain('GUEST-WAN_LI-BODY');
    expect(fig?.html ?? '').not.toContain('data-source="guest-layers"');
    expect(stageSeat('scene', true, null)).toContain('STOOL-REGISTERED');
  });
});
