// #113 A 显示合同：品质底框 / 等比本体 / 真实等级分别呈现。未知项在资源查询前返回。
// 依赖保持 item-visual → assets，assets 不反向引用此模块。
import { assetUrl, itemThumb } from './assets';
import { esc } from './format';
import { itemBodyArt, itemBodyId } from './item-art';
import type { ItemBodyArt } from './item-art';
import type { ItemInstance } from '../domain';

export type ItemVisual =
  | { kind: 'item'; defId: string; quality: string; level?: number; size: number; fallback: string }
  | { kind: 'unknown'; size: number };
export const BODY_FILL = 0.86;
export interface BodyPlacement { left: number; top: number; width: number; height: number }

export function bodyPlacement(art: ItemBodyArt, fill = BODY_FILL): BodyPlacement {
  const [pw, ph] = art.px;
  const [x0, y0, x1, y1] = art.bounds;
  const bw = x1 - x0;
  const bh = y1 - y0;
  const k = fill / Math.max(bw, bh);
  return { left: (0.5 - (x0 + bw / 2) * k) * 100, top: (0.5 - (y0 + bh / 2) * k) * 100, width: pw * k * 100, height: ph * k * 100 };
}

const pct = (v: number): string => `${Number(v.toFixed(3))}%`;
const px = (size: number): number => Number.isFinite(size) && size > 0 ? Math.round(size) : 0;
function levelTag(level: number | undefined): string {
  if (level === undefined || !Number.isSafeInteger(level) || level < 1) return '';
  return `<span class="item-level"><span aria-hidden="true">Lv${esc(level)}</span><span class="sr">等级 ${esc(level)}</span></span>`;
}

export function itemVisual(v: ItemVisual, lookup: (id: string) => string | null = assetUrl): string {
  if (v.kind === 'unknown') return `<span class="item-visual unknown" style="--iv-size:${px(v.size)}px" aria-hidden="true"><span class="item-frame"></span></span>`;
  const art = itemBodyArt(v.defId);
  const url = art === null ? null : lookup(itemBodyId(v.defId));
  if (art === null || url === null) return `${v.fallback}${levelTag(v.level)}`;
  const p = bodyPlacement(art);
  return `<span class="item-visual" data-quality="${esc(v.quality)}" style="--iv-size:${px(v.size)}px"><span class="item-frame" aria-hidden="true"></span>`
    + `<img class="item-body" src="${esc(url)}" alt="" draggable="false" style="left:${pct(p.left)};top:${pct(p.top)};width:${pct(p.width)};height:${pct(p.height)}">${levelTag(v.level)}</span>`;
}

/** 已知目录/分组没有实例等级；只有实例消费者传入 upgrade.level。 */
export function knownItemVisual(defId: string, quality: string, kind: ItemInstance['kind'], size = 32, level?: number): string {
  return itemVisual({ kind: 'item', defId, quality, size, ...(level === undefined ? {} : { level }), fallback: itemThumb(defId, quality, kind, size) });
}
export function instanceVisual(item: ItemInstance, size = 32): string {
  return knownItemVisual(item.defId, item.quality, item.kind, size, item.upgrade?.level);
}
