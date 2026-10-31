// #139 Page2：商店/购箱/周期收购/低价兜售 L04a/L04b/L04c 固定 1586×992 设计舞台的坐标事实源。
// R7：首页/收购/回收改用 `.local/design-r6` 的干净层（L04a-home-clean、L04c-buyback-clean 等 9 件），
// 不再用设计整页底 + 派生清字覆盖；R8 购箱页改 `.local/design-r7b` 的 L04b-home-clean 干净整页底，
// 价签/购买键/资金牌换净件，箱型名与招牌改成实时文字。
// 老板对白、资金、入口文案、箱价、按钮、收购行、单价、数量、示例值都由不透明实时面板覆盖。
//
// 坐标：[x,y,w,h] 为左上原点的设计像素。M = 设计图/manifest 实测，V = 本实现的派生版面。

export const SHOP_SIZE = [1586, 992] as const;
type Rect = readonly [number, number, number, number];

export const SHOP_LAYOUT = {
  // 三页共用顶沿：返回 / 关闭（原画牌面命中区）。
  back: [8, 12, 260, 65] as Rect,
  close: [1466, 12, 68, 65] as Rect,

  // L04a 旧货铺首页（R27 按 R18-UI-04）：招牌、三入口与底部老板对话纸。
  // R18 三入口 D[175,717,380,125] 起，左右步长 425/470；第三块按同一行高收窄到 300，
  // 不拉伸成 380。低资金/已有箱/禁用只换文案，不移动这三块矩形。
  homeSign: [648, 12, 294, 88] as Rect,
  homeEntries: [
    [175, 717, 380, 125],
    [600, 717, 380, 125],
    [1070, 717, 300, 125],
  ] as readonly Rect[],
  // 对话纸按 R18 实测 [308,857,966,87]；左起署名、竖线、老板一句话，不承载修理/保管。
  homeRail: [308, 857, 966, 87] as Rect,

  // L04b 购箱：R8 换干净整页底（无字招牌/木箱面/价签/按钮/资金）。
  boxesFunds: [1194, 11, 260, 68] as Rect,
  // 干净层保留无字招牌与三只空箱面：实时店名与箱型名压在原位。
  boxesSign: [641, 12, 292, 88] as Rect,
  boxesNames: [
    [175, 478, 380, 82],
    [595, 478, 380, 82],
    [1015, 478, 380, 82],
  ] as readonly Rect[],
  // R21：按 R18 留档把价签收到箱脚（196×106，步长 448），购买键上移到桌面
  // （285×70，左起 201、步长 448，与 PAGE-MATRIX 06 行的 D[201,702,285,70] 一致）。
  // 价签只铺 R12 净纸，价格/件数/行数/品质全部实时；原因区固定在键下，三态不挤动邻卡。
  boxesTags: [
    [246, 584, 196, 106],
    [694, 584, 196, 106],
    [1142, 584, 196, 106],
  ] as readonly Rect[],
  boxesButtons: [
    [201, 702, 285, 70],
    [649, 702, 285, 70],
    [1097, 702, 285, 70],
  ] as readonly Rect[],
  boxesReasons: [
    [201, 778, 285, 56],
    [649, 778, 285, 56],
    [1097, 778, 285, 56],
  ] as readonly Rect[],
  boxesRail: [350, 858, 880, 110] as Rect,

  // L04c 收购：左老板、右总账本、清单、详情、数量与成交（干净层已去烘焙样例）。
  ledgerTitle: [870, 108, 425, 84] as Rect,
  ledgerTitleText: [890, 108, 385, 84] as Rect,
  ledgerRound: [770, 206, 450, 60] as Rect,
  ledgerList: [609, 282, 570, 563] as Rect,
  ledgerDetail: [1187, 241, 369, 653] as Rect,
  // 详情卡净件自带纸面（含上缘夹子），不再铺派生纸。
  ledgerDetailPaper: [1187, 241, 369, 653] as Rect,
  ledgerBottom: [570, 876, 1010, 58] as Rect,
  // 详情纸内派生版面（相对舞台的绝对坐标）。分隔线在净件 y=91（虚线）/ y=350（实线）。
  detailTitle: [1214, 282, 326, 44] as Rect,
  detailArt: [1246, 336, 130, 130] as Rect,
  detailFacts: [1215, 470, 320, 92] as Rect,
  detailQtyLabel: [1215, 564, 200, 24] as Rect,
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
  home: 'L04a-home-clean',
  boxes: 'L04b-home-clean',
  buyback: 'L04c-buyback-clean',
  lowprice: 'L04c-buyback-clean',
};
