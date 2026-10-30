// #139 Page2：搜箱 L05 固定 1586×992 设计舞台的坐标事实源。
// 设计图 `.local/art-l05-round6/L05.png`（1586×992）给出箱壳、内部格盘、右信息面与三枚按键；
// 净底 `search-clean-table`（1586×992，无箱桌面）只负责桌面/台灯/工具，箱壳与格盘是独立净件，
// 右信息面没有整块净纸（缺 L05-info-blank），因此侧栏用 `search-panel-material` 材质 + 原生文字，
// 不把带“已揭晓 2/4”示例的整页合成图当背景。
import { assetUrl, img } from './assets';

export const SEARCH_SIZE = [1586, 992] as const;
type Rect = readonly [number, number, number, number];

/** 源坐标 M（manifest）与派生版面 V（本实现；L05 未给完成态/无任务坐标）。 */
export const SEARCH_LAYOUT = {
  shell: [250, 0, 938, 984] as Rect,
  grid: [361, 212, 717, 643] as Rect,
  side: [1210, 0, 376, 992] as Rect,
  back: [1232, 24, 173, 65] as Rect,
  close: [1502, 23, 63, 65] as Rect,
  wallet: [1015, 24, 185, 65] as Rect,
  typeIcon: [1255, 254, 76, 61] as Rect,
  leave: [1250, 761, 309, 65] as Rect,
  // 以下为右信息面的派生版面：标题/分隔/状态/可滚动说明/动作，均落在 V [1215,110,371,835] 内。
  title: [1252, 104, 320, 92] as Rect,
  divider1: [1252, 206, 306, 2] as Rect,
  typeRow: [1252, 228, 306, 92] as Rect,
  divider2: [1252, 336, 306, 2] as Rect,
  reveal: [1252, 350, 306, 56] as Rect,
  status: [1252, 406, 306, 32] as Rect,
  size: [1252, 438, 306, 28] as Rect,
  notes: [1240, 474, 322, 270] as Rect,
  actions: [1245, 520, 316, 300] as Rect,
  // R11 完成态：结果留在原格盘，右纸说明与四个后续动作分区，互不叠压。
  doneNotes: [1240, 474, 322, 146] as Rect,
  doneActions: [1245, 636, 316, 284] as Rect,
} as const;

/** 4 列 × 4 行是 L05 格盘原尺寸；R8 起所有行都按视窗高度均分铺满（长箱不再内部滚动/半截卡片）。 */
export const SEARCH_GRID_ROWS = 4;
export const SEARCH_CELL_W = SEARCH_LAYOUT.grid[2] / 4;
export const SEARCH_CELL_H = SEARCH_LAYOUT.grid[3] / SEARCH_GRID_ROWS;

/** 同组元素按设计像素绝对定位；舞台 1px = 1 设计像素（由 --search-scale 整组缩放）。 */
export function searchPx([x, y, w, h]: Rect): string {
  return `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

/** 桌面净底：L05 原画去掉箱体后的台面（1586×992）。缺图时不伪造木料，舞台回退深色底。 */
export function searchDesk(): { html: string; missing: boolean } {
  const url = assetUrl('search-clean-table');
  if (url === null) return { html: '', missing: true };
  return { html: img(url, 'search-desk-art'), missing: false };
}
