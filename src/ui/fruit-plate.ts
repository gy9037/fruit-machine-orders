// R54：接待赠尝/推荐购买共用的写实果盘。
// 盘面消费 R24 `R23-GIFT-PLATE`（600×400 RGBA 空盘）；四果仍用 R19 `R18-PROD-FRUIT-*` 同源图标。
// 只做展示：果实按前后两排聚在盘中，盘沿再裁一次盖住果实底缘，避免“四个图标等距悬浮”。
// 缺盘件时退回原椭圆盘 + 四果，仍不改变库存/价格/成交判断。
// #215/#297：业主 12 月 6 日确认「直接使用原稿预览」。有 R18 一体果盘（私有件 `R18-WHOLE-PLATE`）时
// 只显示这一张图（原稿已含四果），位置与大小见 WHOLE_PLATE；缺件仍走上面的分层盘。
import { assetUrl, giftFruitIcon } from './assets';
import type { Ctx } from './ctx';
import { esc, fruitName } from './format';
import { mainFruits } from './fruits';
import { pageArt } from './page-art';

/** R18 一体果盘：480×220 透明 PNG，SHA-256 b5811a69…ef54f；透明边界 x18—469、y5—206。
 *  私有件不进 Git：存成 Git 排除的 assets/plan-art/local-r24/R18-WHOLE-PLATE.png（文件名即资源 ID）。 */
export const WHOLE_PLATE_ID = 'R18-WHOLE-PLATE';
const WHOLE_W = 480;
const WHOLE_H = 220;
/** 两页果盘框都是 514 设计 px 宽（gift.ts / purchase.ts 的 at(948, …, 514, 200)）。 */
const FRAME_W = 514;

export interface WholePlateFit {
  /** 原稿像素 → 设计像素。 */
  scale: number;
  /** 图片上缘相对果盘框上缘（设计 px）。水平方向图片中线对准果盘框中线。 */
  top: number;
}

/**
 * 原稿预览的布局数据（1280×720、1440×900 两档一致）换算到设计坐标：
 * - 赠尝：可见盘面在身份区底 332 与四果卡顶 520 之间，上下各留 24/11；框 y=336。
 * - 推荐购买：可见盘面在身份区底 336 与四果卡顶 520 之间，上下各留 20/9；框 y=352。
 */
export const WHOLE_PLATE: Readonly<Record<'gift' | 'purchase', WholePlateFit>> = {
  gift: { scale: 10 / 11, top: -70 / 11 },
  purchase: { scale: 8 / 9, top: -164 / 9 },
};

const r3 = (n: number): string => String(Math.round(n * 1000) / 1000);

export interface FruitPlateOptions {
  className: string;
  testid: string;
  /** 设计坐标内联样式（`--x` 等），由调用方传入。 */
  style?: string;
  /** 盘图透明留白的上移量；默认 -111，盘沿落在 514×200 容器下缘。 */
  plateTop?: number;
  /** 有一体果盘时的摆放；不给则不用一体盘。 */
  whole?: WholePlateFit;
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
  const styleAttr = opts.style === undefined ? '' : ` style="${opts.style}"`;
  const wholeUrl = opts.whole === undefined ? null : assetUrl(WHOLE_PLATE_ID);
  if (opts.whole !== undefined && wholeUrl !== null) {
    const { scale, top } = opts.whole;
    const w = WHOLE_W * scale;
    const box = `left:${r3((FRAME_W - w) / 2)}px;top:${r3(top)}px;width:${r3(w)}px;height:${r3(WHOLE_H * scale)}px`;
    return `<div class="${opts.className} fruit-plate-hero is-whole" data-testid="${opts.testid}"${styleAttr} aria-hidden="true">
    <img src="${esc(wholeUrl)}" class="page-art fruit-plate-whole" style="${box}" data-asset-id="${WHOLE_PLATE_ID}" alt="" aria-hidden="true" draggable="false">
  </div>`;
  }
  const fruits = mainFruits(ctx.config);
  const plate = pageArt('R23-GIFT-PLATE', 'fruit-plate-img');
  const top = opts.plateTop ?? -111;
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
