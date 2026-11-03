// 回收分拣器（recycler）的跨页统一身份：05 收购/低价与 08 改装共用同一净件、同一 alpha 外接框与同一回退。
// 私有构建把 component-recycler.png 放进 assets/plan-art/local-shop/；公开构建缺图时用原生分拣器剪影，
// 不读取 item-body-*，也不把扳手（itemThumb 的组件回退）当正式道具。其他组件仍走 item-visual 现有合同。
import { assetUrl } from './assets';
import { esc } from './format';
import type { ItemInstance } from '../domain';
import { bodyPlacement, instanceVisual, knownItemVisual } from './item-visual';
import type { ItemBodyArt } from './item-art';

/** 1586×992 RGBA 净件的 alpha>32 外接框；与 workshop/收购行/详情/槽位共用。 */
export const RECYCLER_BODY: ItemBodyArt = { px: [1586, 992], bounds: [159, 144, 1535, 893] };

const pct = (v: number): string => `${Number(v.toFixed(3))}%`;
const px = (size: number): number => Number.isFinite(size) && size > 0 ? Math.round(size) : 0;

function levelTag(level: number | undefined): string {
  if (level === undefined || !Number.isSafeInteger(level) || level < 1) return '';
  return `<span class="item-level"><span aria-hidden="true">Lv${esc(level)}</span><span class="sr">等级 ${esc(level)}</span></span>`;
}

/** 净件存在时用净件；缺图返回 null，由调用方选择原生剪影。 */
export function recyclerVisual(item: ItemInstance, size: number): string | null {
  const url = assetUrl('component-recycler');
  if (url === null) return null;
  const p = bodyPlacement(RECYCLER_BODY);
  return `<span class="item-visual recycler-visual" data-quality="${esc(item.quality)}" style="--iv-size:${px(size)}px"><span class="item-frame" aria-hidden="true"></span><img class="item-body" src="${esc(url)}" alt="" draggable="false" style="left:${pct(p.left)};top:${pct(p.top)};width:${pct(p.width)};height:${pct(p.height)}">${levelTag(item.upgrade?.level)}</span>`;
}

/** 缺净件时的原生分拣器剪影：料斗、机身、出料口与回收箭头，任何尺寸下同造型。 */
export function recyclerFallback(item: ItemInstance, size: number): string {
  return `<span class="item-visual recycler-visual recycler-fallback" data-quality="${esc(item.quality)}" style="--iv-size:${px(size)}px"><span class="item-frame" aria-hidden="true"></span><svg class="recycler-glyph" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><path d="M18 14h28l-5 10H23z"/><rect x="18" y="24" width="28" height="26" rx="3"/><path d="M24 31h16M24 37h9M24 43h12"/><path d="M46 30h7v13h-7"/><path d="M49 47l-4-4m4 4-4 4"/></svg>${levelTag(item.upgrade?.level)}</span>`;
}

/** 实例视觉：recycler 用净件/剪影，其他组件仍用原 instanceVisual。 */
export function itemVisualWithRecycler(item: ItemInstance, size = 32): string {
  if (item.defId !== 'recycler') return instanceVisual(item, size);
  return recyclerVisual(item, size) ?? recyclerFallback(item, size);
}

/** 目录视觉（无实例等级）：recycler 用净件/剪影，其他目录项仍用 knownItemVisual。 */
export function knownVisualWithRecycler(defId: string, quality: string, kind: ItemInstance['kind'], size = 32, level?: number): string {
  if (defId !== 'recycler') return knownItemVisual(defId, quality, kind, size, level);
  const item: ItemInstance = { id: 'recycler-view', defId, kind, quality, location: 'warehouse', slot: null, source: { kind: 'tutorial' }, upgrade: level === undefined ? null : { pathId: 'recycler', level } };
  return recyclerVisual(item, size) ?? recyclerFallback(item, size);
}
