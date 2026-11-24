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
  const hit = clippedSceneButton(button, t.hitD ?? t.d, contourOccluders(t), id);
  return `<div class="scene-contour-target" data-contour-target="${esc(id)}">${hit}${feedback}<svg class="scene-contour-measure" aria-hidden="true"><path data-contour-bounds d="${shape}"/></svg></div>`;
}
export function clippedSceneButton(button: string, hitD: string, groups: readonly (readonly string[])[], id: string): string {
  const shape = esc(hitD);
  let hit = button.replace(/ style="[^"]*"/, '').replace('<button ', `<button data-scene-contour="${esc(id)}" style="left:0;top:0;width:1586px;height:992px;clip-path:path(evenodd, '${shape}')" `);
  for (const group of groups) {
    hit = `<div class="scene-contour-clip" style="clip-path:path(evenodd, '${esc(`M0 0H1586V992H0Z ${group.join(' ')}`)}')">${hit}</div>`;
  }
  return hit;
}
