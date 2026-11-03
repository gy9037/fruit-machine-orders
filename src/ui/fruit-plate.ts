// R54：接待赠尝/推荐购买共用的写实果盘。
// 盘面消费 R24 `R23-GIFT-PLATE`（600×400 RGBA 空盘）；四果仍用 R19 `R18-PROD-FRUIT-*` 同源图标。
// 只做展示：果实按前后两排聚在盘中，盘沿再裁一次盖住果实底缘，避免“四个图标等距悬浮”。
// 缺盘件时退回原椭圆盘 + 四果，仍不改变库存/价格/成交判断。
import { giftFruitIcon } from './assets';
import type { Ctx } from './ctx';
import { fruitName } from './format';
import { mainFruits } from './fruits';
import { pageArt } from './page-art';

export interface FruitPlateOptions {
  className: string;
  testid: string;
  /** 设计坐标内联样式（`--x` 等），由调用方传入。 */
  style?: string;
  /** 盘图透明留白的上移量；默认 -111，盘沿落在 514×200 容器下缘。 */
  plateTop?: number;
}

interface Seat {
  x: number;
  y: number;
  size: number;
  rot: number;
  z: number;
}

/** 前后两排：后排橘子/木瓜稍小、前排苹果/西瓜稍大；横向略重叠，果底落在盘面内。
 *  盘图按 514 宽时可见盘面约 0—120px 高；前排果底 ≤105，再由 60% 盘沿裁片盖住最后 10px。 */
const SEATS: readonly Seat[] = [
  { x: 33, y: 2, size: 76, rot: 4, z: 2 },
  { x: 45, y: -4, size: 83, rot: -3, z: 1 },
  { x: 18, y: 12, size: 94, rot: -6, z: 4 },
  { x: 60, y: 16, size: 92, rot: 5, z: 3 },
];

export function fruitPlate(ctx: Ctx, opts: FruitPlateOptions): string {
  const fruits = mainFruits(ctx.config);
  const plate = pageArt('R23-GIFT-PLATE', 'fruit-plate-img');
  const top = opts.plateTop ?? -111;
  const styleAttr = opts.style === undefined ? '' : ` style="${opts.style}"`;
  const fruitHtml = fruits
    .map((fruit, i) => {
      const seat = SEATS[i] ?? SEATS[SEATS.length - 1]!;
      const style = `left:${seat.x}%;top:${seat.y}%;width:${seat.size}px;height:${seat.size}px;--rot:${seat.rot}deg;z-index:${seat.z}`;
      return `<span class="fruit-plate-fruit" style="${style}">${giftFruitIcon(fruit.id, fruitName(fruit.id), seat.size)}</span>`;
    })
    .join('');
  if (plate === '') {
    return `<div class="${opts.className} fruit-plate-hero is-fallback" data-testid="${opts.testid}"${styleAttr} aria-hidden="true">
      <span class="fruit-plate-native"></span>${fruitHtml}
    </div>`;
  }
  return `<div class="${opts.className} fruit-plate-hero" data-testid="${opts.testid}"${styleAttr} aria-hidden="true">
    <span class="fruit-plate-base" style="top:${top}px">${plate}</span>
    <span class="fruit-plate-fruits">${fruitHtml}</span>
    <span class="fruit-plate-front" style="top:${top}px">${plate}</span>
  </div>`;
}
