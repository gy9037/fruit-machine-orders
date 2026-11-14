// 首批美术资源（assets/plan-art，04-art.md §4.2）。构建时由 Vite 产出本地文件 URL，无外部请求。
// 缺资源（第二批：梨／葡萄／桃／火龙果、品质徽记、物品缩略图）返回 null，由调用方以文字／色块回退；
// 图片加载失败由 App 统一隐藏图片，旁边的文字标签与按钮保持可用。
// 收集 SVG、PNG 与 WebP；同 ID 对应不同资源时该 ID 返回 null（见 asset-index.ts），不按枚举顺序或扩展名择一。
// 扩展名列表必须与 asset-index.ts 的正则同步：只改一处会让该格式被静默丢弃（整页回退文字／色块）。

import { buildAssetIndex } from './asset-index';
import { esc } from './format';

const files = import.meta.glob(
  ['../../assets/plan-art/**/*.svg', '../../assets/plan-art/**/*.png', '../../assets/plan-art/**/*.webp'],
  {
    query: '?url',
    import: 'default',
    eager: true,
  },
) as Record<string, string>;

const index = buildAssetIndex(files);
const byId = index.urls;
if (import.meta.env.DEV && index.ambiguous.size > 0) {
  console.warn(`[assets] 同名资源有歧义，已回退：${[...index.ambiguous.keys()].join(', ')}`);
}

/** 加载失败的资源 URL：之后渲染不再输出该图片，只保留文字。 */
const failed = new Set<string>();

export function markAssetFailed(url: string): void {
  failed.add(url);
}

/** 这张图是否已经在本页加载失败。分层包用它决定要不要整包退回旧画法。 */
export function assetFailed(url: string): boolean {
  return failed.has(url);
}

export function assetUrl(id: string): string | null {
  const url = byId.get(id) ?? null;
  return url !== null && failed.has(url) ? null : url;
}

/** 图案 ID → 资源 ID。 */
const SYMBOL_ASSET: Record<string, string> = {
  apple: 'symbol-apple',
  orange: 'symbol-orange',
  papaya: 'symbol-papaya',
  bell: 'symbol-bell',
  watermelon: 'symbol-watermelon',
  star: 'symbol-twin-star',
  seven: 'symbol-double-seven',
  bar: 'symbol-bar',
};

/** 奖励水果中与图案同形的 4 种可复用图案资源；其余 4 种待第二批，返回 null。 */
const FRUIT_ASSET: Record<string, string> = {
  apple: 'symbol-apple',
  orange: 'symbol-orange',
  papaya: 'symbol-papaya',
  watermelon: 'symbol-watermelon',
};

/** 箱型 ID → 箱子资源（箱型外观，不表示品质高低）。 */
const CRATE_ASSET: Record<string, string> = {
  scrap: 'crate-wood',
  workshop: 'crate-metal',
  premium: 'crate-tool',
};

export const symbolAsset = (symbolId: string): string | null => assetUrl(`symbol-tile-${symbolId}`) ?? assetUrl(SYMBOL_ASSET[symbolId] ?? '');

/** R18/R19 八符号生产图（同一 ID 用于灯格／计数／奖励表／规则入口）；公开构建缺件时回退旧透明符号。 */
const PROD_SYMBOL: Record<string, string> = {
  apple: 'APPLE', orange: 'ORANGE', papaya: 'PAPAYA', bell: 'BELL',
  watermelon: 'WATERMELON', star: 'STAR', seven: 'SEVEN', bar: 'BAR',
};
export const symbolDrawAsset = (symbolId: string, resolve: (id: string) => string | null = assetUrl): string | null => {
  const prod = PROD_SYMBOL[symbolId];
  const art = prod === undefined ? null : resolve(`R18-PROD-SYMBOL-${prod}-DRAW`);
  return art ?? resolve(`lamp-symbol-${symbolId}`) ?? resolve(SYMBOL_ASSET[symbolId] ?? '');
};
/** 当前实际消费的生产符号 ID；缺件时为 null（调用方回退旧件并保留旧 ID）。 */
export const symbolDrawId = (symbolId: string, resolve: (id: string) => string | null = assetUrl): string | null => {
  const prod = PROD_SYMBOL[symbolId];
  return prod !== undefined && resolve(`R18-PROD-SYMBOL-${prod}-DRAW`) !== null ? `R18-PROD-SYMBOL-${prod}-DRAW` : null;
};

/** 木瓜统一（R11）：库存与机台灯格/下注都用机台同一套绿色整木瓜，不再混用橙色切开写实图。 */
export const fruitAsset = (fruitId: string): string | null => fruitId === 'papaya'
  ? assetUrl(SYMBOL_ASSET.papaya ?? '')
  : assetUrl(`fruit-${fruitId}`) ?? assetUrl(FRUIT_ASSET[fruitId] ?? '');
export const crateAsset = (boxTypeId: string): string | null => assetUrl(`box-${boxTypeId}`) ?? assetUrl(CRATE_ASSET[boxTypeId] ?? 'crate-wood');

/**
 * #139/#141 R22：库存页四果生产母版（R18-PROD-FRUIT-* 原 ID，只在库存页消费）。
 * 苹果/橘子/木瓜用整果 ICON，西瓜沿用同批切面 CUT（与 R18 设计卡一致）；缺图回退到旧水果/文字。
 * 不改变 machine/phone/visit 等页当前使用的 fruitAsset 映射。
 */
const INVENTORY_FRUIT_ASSET: Record<string, string> = {
  apple: 'R18-PROD-FRUIT-APPLE-ICON',
  orange: 'R18-PROD-FRUIT-ORANGE-ICON',
  papaya: 'R18-PROD-FRUIT-PAPAYA-ICON',
  watermelon: 'R18-PROD-FRUIT-WATERMELON-CUT',
};
export const inventoryFruitAsset = (fruitId: string): string | null => {
  const prod = assetUrl(INVENTORY_FRUIT_ASSET[fruitId] ?? '');
  if (prod !== null) return prod;
  // 公开构建缺生产母版时，木瓜不回退到旧切面/梨形符号，改用原生首字色块，避免身份混淆。
  return fruitId === 'papaya' ? null : fruitAsset(fruitId);
};

/** 装饰图（旁边已有文字），alt 为空；资源缺失返回空串。 */
export function img(url: string | null, cls: string, size?: number): string {
  if (url === null) return '';
  const dims = size === undefined ? '' : ` width="${size}" height="${size}"`;
  return `<img class="${esc(cls)}" src="${esc(url)}" alt=""${dims} draggable="false">`;
}

export function icon(id: string, cls = 'icon'): string {
  return img(assetUrl(`icon-${id}`), cls, 20);
}

/**
 * 物品原生图标（#115 库存与收购清单）：增强件用扳手、材料与旧杂物用库存图标。defId／quality 暂不参与，
 * #113 的本体消费者改用上层 item-visual.knownItemVisual；本函数只提供缺图回退，避免反向依赖循环。
 */
export function itemThumb(_defId: string, _quality: string, kind: 'junk' | 'component' | 'material', size = 32): string {
  return img(assetUrl(kind === 'component' ? 'icon-wrench' : 'icon-inventory'), 'thumb', size);
}

/** 水果图标：有资源用图片，否则以名称首字色块回退（不当作品质色）。 */
export function fruitIcon(fruitId: string, name: string, size = 32): string {
  const url = fruitAsset(fruitId);
  if (url !== null) return img(url, 'fruit-img', size);
  return `<span class="fruit-chip" data-fruit="${esc(fruitId)}" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
}

/** 库存页四果图标：优先 R18 生产母版，缺图回退旧水果图/首字色块。 */
export function inventoryFruitIcon(fruitId: string, name: string, size = 32): string {
  const url = inventoryFruitAsset(fruitId);
  if (url !== null) return img(url, 'fruit-img inv-fruit-img', size);
  return `<span class="fruit-chip" data-fruit="${esc(fruitId)}" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
}

/**
 * #139/#141 R25：赠尝页四果同样消费 R18-PROD-FRUIT 生产母版（同 ID、同整果/切面身份）。
 * 只在赠尝页使用；公开构建缺件时回退旧水果图，木瓜仍不回退成梨形切面。
 */
export function giftFruitIcon(fruitId: string, name: string, size = 64): string {
  const url = inventoryFruitAsset(fruitId);
  if (url !== null) return img(url, 'fruit-img gift-fruit-img', size);
  if (fruitId === 'papaya') {
    return `<span class="fruit-chip gift-fruit-chip" data-fruit="${esc(fruitId)}" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
  }
  const legacy = fruitAsset(fruitId);
  if (legacy !== null) return img(legacy, 'fruit-img gift-fruit-img', size);
  return `<span class="fruit-chip gift-fruit-chip" data-fruit="${esc(fruitId)}" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
}
