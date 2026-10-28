// #139 Page2：商店/购箱/收购/物品回收 L04a/L04b/L04c 固定 1586×992 设计舞台的坐标事实源。
// 已确认设计图（L04a 1585×992、L04b/L04c 1586×992）整页作底；老板对白、资金、入口文案、箱价、
// 按钮、收购行、单价、数量与示例值都由不透明实时面板覆盖。干净层尚未交付，因此本页是
// “设计底 + 实时控件”中间版，不是资源替换；缺层仍见 MISSING-ART-SHOP-REQUEST.md。
//
// 坐标：[x,y,w,h] 为左上原点的设计像素。M = 设计图/manifest 实测，V = 本实现的派生版面。

export const SHOP_SIZE = [1586, 992] as const;
type Rect = readonly [number, number, number, number];

export const SHOP_LAYOUT = {
  // 三页共用顶沿：返回 / 关闭（原画牌面命中区）。
  back: [8, 12, 260, 65] as Rect,
  close: [1466, 12, 68, 65] as Rect,

  // L04a 杂货铺首页：老板、柜台、两入口与第三低价入口。
  homeFunds: [1232, 14, 224, 60] as Rect,
  // 8.2 命名：L04a 设计底烘焙“旧货铺”招牌，用同块实时牌覆盖为“杂货铺”。
  homeSign: [638, 14, 316, 86] as Rect,
  // 三块 405×143 入口牌沿用 L04a 原牌尺寸；下方木纹带盖住原两牌的样例字。
  homeEntryBand: [150, 692, 1280, 160] as Rect,
  homeEntries: [
    [160, 700, 405, 143],
    [585, 700, 405, 143],
    [1010, 700, 405, 143],
  ] as readonly Rect[],
  homeRail: [300, 844, 986, 140] as Rect,

  // L04b 购箱：三箱跨柜台；价签与购买键按原牌位覆盖。
  boxesFunds: [1208, 12, 224, 60] as Rect,
  boxesTags: [
    [240, 582, 204, 130],
    [700, 582, 204, 130],
    [1160, 582, 204, 130],
  ] as readonly Rect[],
  boxesButtons: [
    [193, 720, 299, 74],
    [655, 720, 299, 74],
    [1105, 720, 299, 74],
  ] as readonly Rect[],
  boxesReasons: [
    [193, 798, 299, 58],
    [655, 798, 299, 58],
    [1105, 798, 299, 58],
  ] as readonly Rect[],
  boxesRail: [350, 858, 880, 110] as Rect,

  // L04c 收购：左老板、右总账本、清单、详情、数量与成交。
  ledgerTitle: [870, 108, 425, 84] as Rect,
  ledgerTitleText: [890, 108, 385, 84] as Rect,
  ledgerRound: [760, 204, 450, 70] as Rect,
  ledgerList: [609, 282, 570, 605] as Rect,
  ledgerDetail: [1187, 241, 369, 653] as Rect,
  ledgerDetailPaper: [1187, 258, 369, 636] as Rect,
  ledgerBottom: [560, 892, 1010, 56] as Rect,
  // 详情纸内派生版面（相对舞台的绝对坐标）。
  detailTitle: [1216, 282, 300, 44] as Rect,
  detailArt: [1246, 330, 130, 130] as Rect,
  detailFacts: [1215, 468, 320, 92] as Rect,
  detailQtyLabel: [1215, 566, 200, 26] as Rect,
  detailQtyMinus: [1216, 594, 64, 56] as Rect,
  detailQtyValue: [1288, 594, 140, 56] as Rect,
  detailQtyPlus: [1436, 594, 64, 56] as Rect,
  detailEstimate: [1215, 660, 320, 32] as Rect,
  detailNotes: [1215, 696, 320, 64] as Rect,
  detailReason: [1215, 740, 320, 24] as Rect,
  detailSell: [1210, 767, 325, 98] as Rect,
} as const;

/** 舞台内 1px = 1 设计像素；整组由 --shop-scale 等比缩放。 */
export function shopPx([x, y, w, h]: Rect): string {
  return `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

/** 三页设计底；缺图（公开构建）时舞台回退深木色，实时控件与文字不变。 */
export const SHOP_PAGE_ART: Record<'home' | 'boxes' | 'buyback' | 'lowprice', string> = {
  home: 'L04a-page',
  boxes: 'L04b-page',
  buyback: 'L04c-page',
  lowprice: 'L04c-page',
};
