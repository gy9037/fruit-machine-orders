import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetUrl } from '../src/ui/assets';
import { checkLiangLayers } from '../scripts/liang-layers-source';
import { inspectLiangPack, personLayers } from '../src/ui/liang-pack';
import type { LiangPack } from '../src/ui/liang-pack';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { sceneGuestContour } from '../src/ui/scene-guest-contour';
import { stageGuestFigure, stageProps, stageSeat } from '../src/ui/stage-art';

const MATRIX = [[1.2145818, -0.0019141, -175.3372], [-0.0003252, 1.2213683, -75.6817], [0, 0, 1]] as const;
const CSS_MATRIX = 'matrix(1.2145818,-0.0003252,-0.0019141,1.2213683,-175.3372,-75.6817)';
const SHA = 'ab'.repeat(32);
const HIT = 'M10 20H40V70H10Z';

beforeEach(() => setLiangPackForTests(null));
afterEach(() => resetLiangPackForTests());

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** 测试现场画的纯色小图，不是任何成品美术。 */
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

function layer(id: string, order: number, states: string[], box: readonly [number, number, number, number], file = `assets/${id}.png`) {
  const [x, y, width, height] = box;
  return { id, file, x, y, width, height, scale: 1, rotation: 0, order, states, sha256: SHA };
}

function viewed(hit: string | null, layers: ReturnType<typeof layer>[]): LiangPack {
  const raw = {
    canvas: [1586, 992],
    scene_coordinates: { screenshot_to_R18_matrix: MATRIX },
    ...(hit === null ? {} : { person_hit_path: hit }),
    layers,
  };
  const inspected = inspectLiangPack(raw);
  if (!inspected.ok) throw new Error(inspected.message);
  return { ...inspected.pack, layers: inspected.pack.layers.map((item) => ({ ...item, url: `/fake/${item.id}.png` })) };
}

function samplePack(hit: string | null = HIT): LiangPack {
  return viewed(hit, [
    layer('stool-back-wood', 5, ['sitting-fixed', 'empty-inferred'], [180, 760, 220, 180]),
    layer('sitting-occlusion-shadow-estimated', 10, ['sitting-fixed'], [199, 773, 350, 102]),
    layer('stool-order-tie', 10, ['sitting-fixed'], [210, 780, 40, 20]),
    layer('stool-front-wood', 40, ['sitting-fixed'], [190, 800, 200, 140]),
    layer('liangshu-visible', 50, ['sitting-fixed', 'sitting-floor-patch-comparison'], [187, 312, 380, 542]),
    layer('empty-shadow', 8, ['empty-inferred'], [200, 790, 300, 80]),
    layer('floor-patch-comparison', 1, ['sitting-floor-patch-comparison'], [1, 1, 8, 8]),
  ]);
}

const button = '<button type="button" class="sc-hotspot art-hotspot art-guest" data-action="scene-visit" data-arg="vs_000001" data-testid="hs-visit" data-key="hs-visit" aria-label="接待梁叔"></button>';

function ids(html: string): string[] {
  return [...html.matchAll(/data-layer-id="([^"]+)"/g)].map((match) => match[1]!);
}

function roles(html: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const tag of html.match(/<img\b[^>]*>/g) ?? []) {
    const id = tag.match(/data-layer-id="([^"]+)"/)?.[1];
    const role = tag.match(/data-liang-role="([^"]+)"/)?.[1];
    if (id !== undefined && role !== undefined) found.set(id, role);
  }
  return found;
}

/** 真包的层 id。这里只有名字，图是测试现场的纯色块。 */
function realNamePack(): LiangPack {
  const states: Record<string, string[]> = {
    'contact-floor-patch': ['sitting-floor-patch-comparison'],
    'stool-contact-floor-patch': ['empty-floor-patch-comparison'],
    'stool-back-visible': ['sitting-fixed', 'sitting-floor-patch-comparison'],
    'liangshu-visible': ['sitting-fixed', 'sitting-floor-patch-comparison'],
    'stool-front-visible': ['sitting-fixed', 'sitting-floor-patch-comparison'],
    'stool-empty-post-infill': ['empty-inferred', 'empty-floor-patch-comparison'],
    'stool-empty-visible': ['empty-inferred', 'empty-floor-patch-comparison'],
    'stool-empty-seat-infill': ['empty-inferred', 'empty-floor-patch-comparison'],
    'stool-reflection-estimated': ['sitting-fixed', 'empty-inferred'],
    'sitting-occlusion-shadow-estimated': ['sitting-fixed'],
    'sitting-contact-shadow-estimated': ['sitting-fixed'],
    'empty-occlusion-shadow-estimated': ['empty-inferred'],
    'empty-contact-shadow-estimated': ['empty-inferred'],
  };
  return viewed(HIT, Object.entries(states).map(([id, layerStates], index) => layer(id, index + 1, layerStates, [20 + index, 30 + index, 40, 50])));
}

/** 选择器特异性 (a, b, c)。:not() 计入括号里的选择器，用来确认按下位移压得过全局按钮规则。 */
function specificity(selector: string): [number, number, number] {
  let rest = selector;
  let ids = 0;
  let classes = 0;
  let elements = 0;
  rest = rest.replace(/:not\(([^)]+)\)/g, (_match, inner: string) => {
    const nested = specificity(inner);
    ids += nested[0];
    classes += nested[1];
    elements += nested[2];
    return '';
  });
  ids += rest.match(/#[\w-]+/g)?.length ?? 0;
  rest = rest.replace(/#[\w-]+/g, '');
  classes += rest.match(/\.[\w-]+|\[[^\]]+\]|:(?!not)[\w-]+/g)?.length ?? 0;
  rest = rest.replace(/\.[\w-]+|\[[^\]]+\]|:(?!not)[\w-]+(\([^)]*\))?/g, '');
  elements += rest.match(/[a-zA-Z][\w-]*/g)?.length ?? 0;
  return [ids, classes, elements];
}

describe('#221 梁叔分层包', () => {
  it('插画场景的轮廓热区按下时不位移，特异性压过全局按钮下移', () => {
    const stage = readFileSync('src/ui/stage.css', 'utf8');
    const style = readFileSync('src/ui/style.css', 'utf8');
    const globalRule = style.match(/button:active:not\(:disabled\)\s*\{[^}]*\}/)?.[0] ?? '';
    expect(globalRule).toMatch(/transform:\s*translateY\(2px\)/);
    const block = stage.match(/\.scene-illustrated \[data-scene-contour\][\s\S]*?\{[^}]*\}/)?.[0] ?? '';
    expect(block).toContain('.scene-illustrated [data-scene-contour]:active:not(:disabled)');
    expect(block).toMatch(/transform:\s*none/);
    const active = specificity('.scene-illustrated [data-scene-contour]:active:not(:disabled)');
    const global = specificity('button:active:not(:disabled)');
    expect(active[0] > global[0] || (active[0] === global[0] && active[1] > global[1])).toBe(true);
  });

  it('没有包时梁叔、空凳和其他访客保持旧 HTML', () => {
    setLiangPackForTests(null);
    const sceneStool = stageSeat('scene', true, null);
    const visitStool = stageSeat('visit', true);
    const liang = stageGuestFigure('liang_shu', 'scene', 'scene-customer-art');
    const visit = stageGuestFigure('liang_shu', 'visit', 'visit-guest', 'visit-guest');
    const other = stageGuestFigure('a_fen', 'scene', 'scene-customer-art');
    const otherSeat = stageSeat('scene', true, 'a_fen') + stageProps('visit', 'a_fen');
    const contour = sceneGuestContour('liang_shu', liang?.html ?? '', button);
    const all = sceneStool + visitStool + (liang?.html ?? '') + (visit?.html ?? '') + (other?.html ?? '') + otherSeat + contour;
    expect(all).not.toContain('liang-layer-group');
    expect(all).not.toContain('data-source="liang-layers"');
    expect(liang?.source).not.toBe('liang-layers');
    expect(other?.source).not.toBe('liang-layers');
    if (assetUrl('STOOL-REGISTERED') !== null) {
      expect(sceneStool).toContain('STOOL-REGISTERED');
      expect(visitStool).toContain('STOOL-REGISTERED');
      expect(sceneStool).toContain('data-testid="scene-stool"');
      expect(visitStool).toContain('data-testid="visit-stool"');
    } else {
      expect(sceneStool).not.toContain('data-testid="scene-liang-stool"');
      expect(visitStool).not.toContain('data-testid="visit-liang-stool"');
    }
  });

  it('梁叔坐着只画 sitting-fixed，按 order 叠，并带上完整仿射矩阵', () => {
    setLiangPackForTests(samplePack());
    const seat = stageSeat('scene', true, 'liang_shu') + stageSeat('visit', true, 'liang_shu');
    const fig = stageGuestFigure('liang_shu', 'scene', 'scene-customer-art');
    const visit = stageGuestFigure('liang_shu', 'visit', 'visit-guest', 'visit-guest');
    expect(seat).toBe('');
    expect(fig?.shadow).toBe('');
    expect(fig?.foreground).toBe('');
    expect(visit?.html).toContain('data-testid="visit-guest"');
    const html = (fig?.html ?? '') + (visit?.html ?? '');
    expect(ids(fig?.html ?? '')).toEqual([
      'stool-back-wood', 'sitting-occlusion-shadow-estimated', 'stool-order-tie', 'stool-front-wood', 'liangshu-visible',
    ]);
    expect(html).toContain(`transform:${CSS_MATRIX}`);
    expect(html).toContain('transform-origin:0 0');
    expect(html).toContain('width:1586px;height:992px');
    expect(html).toContain('left:187px;top:312px;width:380px;height:542px');
    expect(html).not.toContain('STOOL-REGISTERED');
    expect(html).not.toContain('STOOL-SHADOW');
    expect(html).not.toContain('stage-guest-stool-front');
    expect(html).not.toContain('R59-GUEST-LIANG_SHU');
    expect(html).not.toContain('empty-inferred');
    expect(html).not.toContain('floor-patch-comparison');
    expect(html).not.toContain('sitting-floor-patch-comparison');
    expect(html).not.toContain('mix-blend-mode');
    expect(fig?.html).toContain('z-index:6');
  });

  it('凳上没人只画 empty-inferred，不和坐姿影子同时出现', () => {
    setLiangPackForTests(samplePack());
    const scene = stageSeat('scene', true, null);
    const visit = stageSeat('visit', true);
    expect(ids(scene)).toEqual(['stool-back-wood', 'empty-shadow']);
    expect(ids(visit)).toEqual(['stool-back-wood', 'empty-shadow']);
    expect(scene).toContain('data-liang-state="empty-inferred"');
    expect(scene).toContain(`transform:${CSS_MATRIX}`);
    expect(scene).toContain('z-index:2');
    expect(visit).toContain('z-index:4');
    expect(scene + visit).not.toContain('sitting-fixed');
    expect(scene + visit).not.toContain('liangshu-visible');
    expect(scene + visit).not.toContain('floor-patch-comparison');
    expect(scene + visit).not.toContain('STOOL-REGISTERED');
    expect(scene + visit).not.toContain('STOOL-SHADOW');
  });

  it('其他访客坐着时仍用原来的凳子和人物', () => {
    const beforeSeat = stageSeat('scene', true, 'lao_chen');
    const beforeFig = stageGuestFigure('lao_chen', 'scene', 'scene-customer-art');
    const beforeVisit = stageProps('visit', 'xiao_man') + (stageGuestFigure('xiao_man', 'visit', 'visit-guest', 'visit-guest')?.html ?? '');
    setLiangPackForTests(samplePack());
    expect(stageSeat('scene', true, 'lao_chen')).toBe(beforeSeat);
    expect(stageGuestFigure('lao_chen', 'scene', 'scene-customer-art')).toEqual(beforeFig);
    expect(stageProps('visit', 'xiao_man') + (stageGuestFigure('xiao_man', 'visit', 'visit-guest', 'visit-guest')?.html ?? '')).toBe(beforeVisit);
    expect(beforeSeat + (beforeFig?.html ?? '') + beforeVisit).not.toContain('liang-layer');
  });

  it('悬停描边只用人物层的图，命中用 person_hit_path；没给路径时用人物矩形', () => {
    setLiangPackForTests(samplePack());
    const contour = sceneGuestContour('liang_shu', '<div>ignored-stool</div>', button);
    expect(contour).toContain('data-testid="hs-visit"');
    expect(contour).toContain('data-key="hs-visit"');
    expect(contour).toContain('data-scene-contour="guest"');
    expect(contour).toContain(`clip-path:path(evenodd, '${HIT}')`);
    expect(contour).toContain(`transform:${CSS_MATRIX}`);
    const outline = contour.slice(contour.indexOf('data-liang-outline'));
    expect(outline).toContain('data-layer-id="liangshu-visible"');
    expect(outline).toContain('data-liang-role="person"');
    expect(outline).not.toContain('stool-back-wood');
    expect(outline).not.toContain('stool-front-wood');
    expect(outline).not.toContain('sitting-occlusion-shadow-estimated');
    expect(outline).not.toContain('floor-patch-comparison');
    expect(outline).not.toContain('ignored-stool');
    expect(contour).not.toContain('data-liang-state="empty-inferred"');

    setLiangPackForTests(samplePack(null));
    const rect = sceneGuestContour('liang_shu', '', button);
    expect(rect).toContain("clip-path:path(evenodd, 'M187 312H567V854H187Z')");
  });

  it('真包层名：人物层只有 liangshu-visible，空凳没有人物层', () => {
    const pack = realNamePack();
    expect(personLayers(pack).map((layer) => layer.id)).toEqual(['liangshu-visible']);
    setLiangPackForTests(pack);
    const empty = stageSeat('scene', true, null);
    expect(ids(empty).filter((id) => roles(empty).get(id) === 'person')).toEqual([]);
    expect(empty).not.toContain('liangshu-visible');
    expect(empty).not.toContain('contact-floor-patch');
    expect(empty).not.toContain('stool-contact-floor-patch');
  });

  it('真包坐姿描边只含 liangshu-visible，凳子是 stool，影子和倒影是 shadow', () => {
    setLiangPackForTests(realNamePack());
    const fig = stageGuestFigure('liang_shu', 'scene', 'scene-customer-art');
    const sitting = roles(fig?.html ?? '');
    expect(sitting.get('liangshu-visible')).toBe('person');
    expect(sitting.get('stool-back-visible')).toBe('stool');
    expect(sitting.get('stool-front-visible')).toBe('stool');
    expect(sitting.get('sitting-occlusion-shadow-estimated')).toBe('shadow');
    expect(sitting.get('sitting-contact-shadow-estimated')).toBe('shadow');
    expect(sitting.get('stool-reflection-estimated')).toBe('shadow');
    expect(ids(fig?.html ?? '')).not.toContain('contact-floor-patch');
    const outline = sceneGuestContour('liang_shu', fig?.html ?? '', button);
    const drawn = outline.slice(outline.indexOf('data-liang-outline'));
    expect(ids(drawn)).toEqual(['liangshu-visible']);
    expect(drawn).not.toContain('stool-back-visible');
    expect(drawn).not.toContain('stool-front-visible');
    const empty = roles(stageSeat('scene', true, null));
    expect(empty.get('empty-occlusion-shadow-estimated')).toBe('shadow');
    expect(empty.get('empty-contact-shadow-estimated')).toBe('shadow');
    expect(empty.get('stool-reflection-estimated')).toBe('shadow');
    expect(empty.get('stool-empty-visible')).toBe('stool');
    expect(empty.get('stool-empty-post-infill')).toBe('stool');
    expect(empty.get('stool-empty-seat-infill')).toBe('stool');
  });
});

describe('#221 梁叔分层包构建校验', () => {
  function rootWith(layers: Array<Record<string, unknown>>, files: Record<string, Buffer> = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'fmo-liang-'));
    const dir = join(root, 'assets/plan-art/local-r25/liang-layers');
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'placement.json'), JSON.stringify({
      canvas: [1586, 992],
      scene_coordinates: { screenshot_to_R18_matrix: MATRIX },
      layers,
    }));
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, 'assets', name), bytes);
    return root;
  }

  const baseLayer = (id: string, states: string[], patch: Record<string, unknown> = {}) => ({
    id, file: `assets/${id}.png`, x: 1, y: 2, width: 3, height: 4, scale: 1, rotation: 0, order: 1, states, sha256: SHA, ...patch,
  });

  it('目录不存在时放行，合格的合成包也放行', () => {
    const absent = mkdtempSync(join(tmpdir(), 'fmo-liang-absent-'));
    expect(() => checkLiangLayers(absent)).not.toThrow();
    rmSync(absent, { recursive: true, force: true });
    const png = solidPng(2, 2, [20, 90, 40, 255]);
    const sha = createHash('sha256').update(png).digest('hex');
    const root = rootWith([
      baseLayer('sit', ['sitting-fixed'], { sha256: sha }),
      baseLayer('empty', ['empty-inferred'], { sha256: sha, file: 'assets/empty.png' }),
    ], { 'sit.png': png, 'empty.png': png });
    try {
      expect(() => checkLiangLayers(root)).not.toThrow();
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('文件缺失、SHA 不符、scale 不为 1 时构建失败并指出层', () => {
    const png = solidPng(2, 2, [200, 30, 30, 128]);
    const sha = createHash('sha256').update(png).digest('hex');
    const missing = rootWith([
      baseLayer('gone', ['sitting-fixed'], { sha256: sha }),
      baseLayer('empty', ['empty-inferred'], { sha256: sha }),
    ], { 'empty.png': png });
    const mismatch = rootWith([
      baseLayer('bad-hash', ['sitting-fixed'], { sha256: sha }),
      baseLayer('empty', ['empty-inferred'], { sha256: sha }),
    ], { 'bad-hash.png': solidPng(2, 2, [1, 2, 3, 4]), 'empty.png': png });
    const scaled = rootWith([
      baseLayer('bad-scale', ['sitting-fixed'], { scale: 2, sha256: sha }),
      baseLayer('empty', ['empty-inferred'], { sha256: sha }),
    ]);
    try {
      expect(() => checkLiangLayers(missing)).toThrow(/层 gone 的文件缺失/);
      expect(() => checkLiangLayers(mismatch)).toThrow(/层 bad-hash 的 sha256 与文件不符/);
      expect(() => checkLiangLayers(scaled)).toThrow(/层 bad-scale：scale 必须为 1/);
    } finally {
      rmSync(missing, { recursive: true, force: true });
      rmSync(mismatch, { recursive: true, force: true });
      rmSync(scaled, { recursive: true, force: true });
    }
  });
});
