// 共享物品图示（#113）。已识别物品：品质底框（原生色块）＋本体图（item-body-<defId>）＋可选等级字层，三层分开；
// 本体按外接框等比缩放并居中，外接框完整落在显示框内，不裁本体。无映射、无资源或加载失败（assets.ts markAssetFailed
// 后 assetUrl 返回 null）时原样输出调用方的原生回退。未知物品在任何查询前返回中性占位，不带 defId／品质／等级。
// 品质只决定底框颜色，与箱内占格无关；等级只显示调用方给出的真实值，不缺省为 Lv1。

import { assetUrl } from './assets';
import { esc } from './format';
import { itemBodyArt, itemBodyId } from './item-art';
import type { ItemBodyArt } from './item-art';

export type ItemVisual =
  | {
      kind: 'item';
      defId: string;
      quality: string;
      /** 实例真实等级；没有等级字段的物品不传。 */
      level?: number;
      /** 正方形显示边长（px）。 */
      size: number;
      /** 无图时的原生回退（现有图标或空串）。 */
      fallback: string;
    }
  | { kind: 'unknown'; size: number };

/** 本体外接框占显示框边长的比例，四周留出底框边。 */
export const BODY_FILL = 0.86;

/** 本体图相对正方形显示框的位置与尺寸（百分比）。 */
export interface BodyPlacement {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function bodyPlacement(art: ItemBodyArt, fill = BODY_FILL): BodyPlacement {
  const [pw, ph] = art.px;
  const [x0, y0, x1, y1] = art.bounds;
  // 外接框半开区间（x1/y1 不含），见 item-art.ts。
  const bw = x1 - x0;
  const bh = y1 - y0;
  // k：每个原图像素占显示框边长的比例；长边外接框恰好占 fill。
  const k = fill / Math.max(bw, bh);
  return {
    left: (0.5 - (x0 + bw / 2) * k) * 100,
    top: (0.5 - (y0 + bh / 2) * k) * 100,
    width: pw * k * 100,
    height: ph * k * 100,
  };
}

const pct = (v: number): string => `${Number(v.toFixed(3))}%`;
const px = (size: number): number => (Number.isFinite(size) && size > 0 ? Math.round(size) : 0);

function levelTag(level: number | undefined): string {
  if (level === undefined || !Number.isSafeInteger(level) || level < 1) return '';
  return `<span class="item-level"><span aria-hidden="true">Lv${esc(level)}</span><span class="sr">等级 ${esc(level)}</span></span>`;
}

export function itemVisual(v: ItemVisual, lookup: (id: string) => string | null = assetUrl): string {
  if (v.kind === 'unknown') {
    return `<span class="item-visual unknown" style="--iv-size:${px(v.size)}px" aria-hidden="true"><span class="item-frame"></span></span>`;
  }
  const art = itemBodyArt(v.defId);
  const url = art === null ? null : lookup(itemBodyId(v.defId));
  if (art === null || url === null) return `${v.fallback}${levelTag(v.level)}`;
  const p = bodyPlacement(art);
  return `<span class="item-visual" data-quality="${esc(v.quality)}" style="--iv-size:${px(v.size)}px">`
    + '<span class="item-frame" aria-hidden="true"></span>'
    + `<img class="item-body" src="${esc(url)}" alt="" draggable="false" style="left:${pct(p.left)};top:${pct(p.top)};width:${pct(p.width)};height:${pct(p.height)}">`
    + `${levelTag(v.level)}</span>`;
}
