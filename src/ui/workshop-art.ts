// #113 L06：已交1586×992源坐标；图层同组缩放，动态本体/热区独立，不改变槽或领域规则。
// #139 Page2：L06 整页舞台。`workshop-clean.png` 本身已是整页净底（招牌/门/灯板/电路/三槽/
// 夹板空白纸与绿色主按钮都在源坐标上），因此这里只消费净底与源坐标，不再把 C 页门背合件贴到门上。
// `WORKSHOP_LAYERS` 保留为四件覆盖层的坐标事实源（灯板/24灯背环/六功能/八押分），供复核与后续
// 单件替换；见 PC-ART-RESULT-PAGE2-WORKSHOP.md“与设计的有意偏差”：四件来自水果机页 C 的另一套门背
// 构图，压到 L06 上会把原画灯与电路板换成错位黑框，故默认不合成。
import { assetUrl, img } from './assets';

export const WORKSHOP_SIZE = [1586, 992] as const;
type Rect = readonly [number, number, number, number];
export const WORKSHOP_LAYERS: ReadonlyArray<readonly [string, Rect]> = [
  ['rear-door-clean-patch', [277, 126, 291, 393]],
  ['rear-lamp-ring-off', [300, 202, 220, 306]],
  ['C03-L06-six-function-backs', [280, 521, 270, 42]],
  ['C03-L06-eight-button-backs', [220, 579, 310, 83]],
];
export const WORKSHOP_SLOTS: Readonly<Record<string, { body: Rect; hit: Rect }>> = {
  slot_1: { body: [713, 270, 145, 115], hit: [700, 256, 187, 145] },
  slot_2: { body: [713, 462, 145, 99], hit: [700, 448, 187, 129] },
  slot_3: { body: [713, 649, 145, 92], hit: [700, 635, 187, 122] },
};

/** #147：机芯修理位（机柜顶层机架，槽 1 之上），首修原件装这里，不占三个增强槽。仅 UI 选位，ID 不进领域槽表。 */
export const REPAIR_BAY = 'repair-bay';
export const WORKSHOP_REPAIR_BAY: Rect = [650, 140, 270, 108];

/**
 * L06 版面（设计像素）：右夹板 M [1153,105,422,845]；纸面可用列 1182–1548。
 * 三段固定内部滚动：候选 193–375、预览 381–679、（预览内的）升级配方；主按钮保持在 731–804，
 * 三槽卡 825–913；底部不再追加第二个三槽卡/教程/进度块。
 */
export const WORKSHOP_LAYOUT = {
  clipboard: [1153, 105, 422, 845] as Rect,
  tabs: [1182, 146, 366, 40] as Rect,
  candidates: [1182, 193, 366, 182] as Rect,
  preview: [1182, 381, 366, 298] as Rect,
  cost: [1182, 684, 366, 26] as Rect,
  confirm: [1203, 731, 321, 73] as Rect,
  chips: [1180, 825, 368, 88] as Rect,
  chip: [1192, 834, 112, 70] as Rect,
  chipGap: 6,
  // 开台准备／教程栏目止于主按钮说明行之上，不压住 [731,804] 的绿色主按钮。
  repairPanel: [1182, 193, 366, 486] as Rect,
  tutorialPanel: [1182, 193, 366, 486] as Rect,
  // #148：旧马达装好后的克制的调校反馈；放在夹板页签上方的空白处，不挤动三栏。
  tunedBadge: [1182, 98, 366, 44] as Rect,
  navBack: [1285, 16, 208, 64] as Rect,
  navClose: [1502, 16, 70, 66] as Rect,
} as const;

/** 同组元素按设计像素绝对定位；舞台 1px = 1 设计像素（由 --ws-scale 整组缩放）。 */
export function workshopPx([x, y, w, h]: Rect): string {
  return `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

/** 兼容旧消费：百分比坐标（同一组 1586×992 基准）。 */
export function workshopRect([x, y, w, h]: Rect): string {
  return `left:${x / WORKSHOP_SIZE[0] * 100}%;top:${y / WORKSHOP_SIZE[1] * 100}%;width:${w / WORKSHOP_SIZE[0] * 100}%;height:${h / WORKSHOP_SIZE[1] * 100}%`;
}

/**
 * R29：R12 净件原位（机体、空白夹板、绿色主按钮、三槽），只把原画右上角画内返回／X
 * 用 R18 净底的同一局部补掉（`workshop-clean-r29`）。整页不铺 R18 效果图；
 * 右侧玩法面板全部由实时 DOM 承载，底图里不再有示例零件/倍率/按钮文字。
 * 缺图时不伪造机柜：返回 missing 标记，由页面在舞台左上给出可见说明，
 * 夹板、三槽命中区与全部动作仍按源坐标工作。
 */
export function workshopArt(): { html: string; missing: boolean } {
  const base = assetUrl('workshop-clean-r29') ?? assetUrl('workshop-clean');
  if (base === null) return { html: '', missing: true };
  return { html: img(base, 'ws-art-base'), missing: false };
}
