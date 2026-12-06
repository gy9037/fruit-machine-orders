import { assetUrl } from './assets';
import { esc } from './format';

// 完整设计几何仅在 gitignored 本地候选中，公开构建沿用可操作的矩形回退。
const files = import.meta.glob('../../assets/plan-art/local-r25/h5/*.json', { import: 'default', eager: true }) as Record<string, unknown>;
export interface SceneContour {
  id: string; assetId: string; d: string; hitD?: string; spotD?: string;
  anchor: [number, number]; occlusionD?: string; occlusionComponents?: string[][];
}
const ids: Record<string, string> = { machine: 'hs-machine', door: 'hs-door', warehouse: 'hs-warehouse', phone: 'scene-order-note', reception: 'hs-reception' };
const source = Object.entries(files).find(([p]) => p.endsWith('/contours-h5.json'))?.[1] as { targets?: SceneContour[] } | undefined;
const warehouse = Object.entries(files).find(([p]) => p.endsWith('/warehouse-input-occluders.json'))?.[1] as { components?: string[][] } | undefined;
export function sceneContour(id: string): SceneContour | null {
  if (!(id in ids)) return null;
  const t = source?.targets?.find(t => t.id === id);
  return t && typeof t.d === 'string' && typeof t.assetId === 'string' && Array.isArray(t.anchor)
    && assetUrl(t.assetId) !== null ? t : null;
}
export function sceneContourForTestId(testid: string | undefined): SceneContour | null {
  const id = Object.keys(ids).find(id => ids[id] === testid);
  return id ? sceneContour(id) : null;
}
export function contourOccluders(t: SceneContour): string[][] {
  return t.id === 'warehouse' ? warehouse?.components ?? [] : t.occlusionComponents ?? (t.occlusionD ? [[t.occlusionD]] : []);
}
/** Native button stays the sole action owner; nested clips intersect complements,
 * so occluder groups union while each group's deliberate holes remain evenodd. */
export function sceneContourButton(id: string, button: string): string {
  const t = sceneContour(id);
  if (!t) return button;
  return sceneContourMarkup(t, button, assetUrl(t.assetId)!);
}

/** Geometry and action ownership stay intact when decorative stool feedback is removed. */
export function sceneContourMarkup(t: SceneContour, button: string, outlineUrl: string): string {
  const id = t.id;
  const shape = esc(t.hitD ?? t.d);
  const feedback = id === 'reception'
    ? '<span class="scene-reception-focus" aria-hidden="true">接待区</span>'
    : `<img class="scene-contour-outline" src="${esc(outlineUrl)}" alt="" draggable="false" aria-hidden="true">`;
  const hit = boxedSceneButton(button, t.hitD ?? t.d, contourOccluders(t), id);
  return `<div class="scene-contour-target" data-contour-target="${esc(id)}">${hit}${feedback}<svg class="scene-contour-measure" aria-hidden="true"><path data-contour-bounds d="${shape}"/></svg></div>`;
}
/**
 * #190：场景热点的按钮只占命中路径的外接框（场景坐标），路径裁切放在不接点击的外层。
 * 这样按钮的 DOM 框、中心点和自动化点击都落在物体自身，而不是整张场景的中心（那里是仓库）。
 * 路径解析失败时退回整画布裁切（clippedSceneButton），行为与改前一致。
 */
export function boxedSceneButton(button: string, hitD: string, groups: readonly (readonly string[])[], id: string): string {
  const b = pathBounds(hitD);
  if (b === null) return clippedSceneButton(button, hitD, groups, id);
  const l = Math.max(0, Math.floor(b.x)), t = Math.max(0, Math.floor(b.y));
  const r = Math.min(1586, Math.ceil(b.x + b.w)), btm = Math.min(992, Math.ceil(b.y + b.h));
  if (r <= l || btm <= t) return clippedSceneButton(button, hitD, groups, id);
  let hit = button.replace(/ style="[^"]*"/, '').replace('<button ', `<button data-scene-contour="${esc(id)}" style="left:${l}px;top:${t}px;width:${r - l}px;height:${btm - t}px" `);
  hit = `<div class="scene-contour-clip" style="clip-path:path(evenodd, '${esc(hitD)}')">${hit}</div>`;
  for (const group of groups) {
    hit = `<div class="scene-contour-clip" style="clip-path:path(evenodd, '${esc(`M0 0H1586V992H0Z ${group.join(' ')}`)}')">${hit}</div>`;
  }
  return hit;
}

/** SVG 路径的外接框（含控制点与圆弧采样，只会偏大不会偏小）；无法解析时返回 null。 */
export function pathBounds(d: string): { x: number; y: number; w: number; h: number } | null {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (tokens === null || !/^[Mm]$/.test(tokens[0] ?? '')) return null;
  const xs: number[] = [], ys: number[] = [];
  const add = (x: number, y: number) => { xs.push(x); ys.push(y); };
  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0;
  const num = (): number => {
    const v = Number(tokens[i++]);
    if (!Number.isFinite(v)) throw new Error('bad path');
    return v;
  };
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  try {
    while (i < tokens.length) {
      if (/^[A-Za-z]$/.test(tokens[i]!)) cmd = tokens[i++]!;
      else if (cmd === '' || /[Zz]/.test(cmd)) return null;
      const up = cmd.toUpperCase();
      const rel = cmd !== up;
      if (up === 'Z') { cx = sx; cy = sy; continue; }
      const n = arity[up];
      if (n === undefined) return null;
      if (i + n > tokens.length) return null;
      const ox = rel ? cx : 0, oy = rel ? cy : 0;
      if (up === 'H') { cx = num() + (rel ? cx : 0); add(cx, cy); continue; }
      if (up === 'V') { cy = num() + (rel ? cy : 0); add(cx, cy); continue; }
      if (up === 'A') {
        const rx = Math.abs(num()), ry = Math.abs(num()), rot = num(), large = num() !== 0, sweep = num() !== 0;
        const x = num() + ox, y = num() + oy;
        for (const [px, py] of arcPoints(cx, cy, rx, ry, rot, large, sweep, x, y)) add(px, py);
        cx = x; cy = y;
        continue;
      }
      const pts: [number, number][] = [];
      for (let k = 0; k < n / 2; k += 1) pts.push([num() + ox, num() + oy]);
      for (const [px, py] of pts) add(px, py);
      [cx, cy] = pts[pts.length - 1]!;
      if (up === 'M') { sx = cx; sy = cy; cmd = rel ? 'l' : 'L'; }
    }
  } catch {
    return null;
  }
  if (xs.length === 0) return null;
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** 端点式圆弧转中心式（SVG 1.1 F.6.5）后按 64 段采样；半径为 0 时退化为直线。 */
function arcPoints(x1: number, y1: number, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, x2: number, y2: number): [number, number][] {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2, y2]];
  const phi = (rotDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const ccx = cos * cxp - sin * cyp + (x1 + x2) / 2, ccy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const out: [number, number][] = [];
  for (let k = 0; k <= 64; k += 1) {
    const a = t1 + (dt * k) / 64;
    out.push([ccx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, ccy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos]);
  }
  return out;
}

export function clippedSceneButton(button: string, hitD: string, groups: readonly (readonly string[])[], id: string): string {
  const shape = esc(hitD);
  let hit = button.replace(/ style="[^"]*"/, '').replace('<button ', `<button data-scene-contour="${esc(id)}" style="left:0;top:0;width:1586px;height:992px;clip-path:path(evenodd, '${shape}')" `);
  for (const group of groups) {
    hit = `<div class="scene-contour-clip" style="clip-path:path(evenodd, '${esc(`M0 0H1586V992H0Z ${group.join(' ')}`)}')">${hit}</div>`;
  }
  return hit;
}
