// #139 Page2：搜箱 L05 固定 1586×992 设计舞台的坐标事实源。
// R54：优先 R24 `R23-SEARCH-DESK`（1586×992 私有净件）作为整张舞台：桌面、打开的箱壳、
// 箱内深色衬布与右栏暗部都在源坐标上；此时不再叠加旧 `search-shell` / `search-empty-grid`，
// 格盘对齐 R24 实测衬布 [357,208,718,626]。缺该件时仍走 R12 分离净件回退。
// 右信息面没有整块净纸（缺 L05-info-blank），R24 底图自带暗部；旧回退才用材质片 + 原生文字。
import { assetUrl, img } from './assets';

export const SEARCH_SIZE = [1586, 992] as const;
export const SEARCH_DESK_ID = 'R23-SEARCH-DESK';
type Rect = readonly [number, number, number, number];

/** 源坐标 M（manifest）与派生版面 V（本实现；L05 未给完成态/无任务坐标）。 */
export const SEARCH_LAYOUT = {
  shell: [250, 0, 938, 984] as Rect,
  // R24 箱内衬布实测 x352—1077 / y207—839；四周各留 5px 衬布，避免格线压到箱壁。
  grid: [357, 208, 718, 626] as Rect,
  side: [1210, 0, 376, 992] as Rect,
  // 以下为右信息面的派生版面：按 R18 07 行把标题/类型/已揭晓整体上移，说明留在下方，
  // 离开键固定在页脚；均落在 V [1215,110,371,835] 内，不压箱口。
  title: [1252, 88, 320, 84] as Rect,
  divider1: [1252, 178, 306, 2] as Rect,
  typeRow: [1252, 194, 306, 84] as Rect,
  divider2: [1252, 286, 306, 2] as Rect,
  reveal: [1252, 302, 306, 52] as Rect,
  status: [1252, 358, 306, 30] as Rect,
  size: [1252, 390, 306, 26] as Rect,
  notes: [1240, 548, 322, 168] as Rect,
  actions: [1245, 520, 316, 300] as Rect,
  // R54 完成态：说明留在上段；四个后续动作收成 2×2 紧凑次键 + 一个主键，
  // 不占满整张右纸，保留 R18 的中段留白。
  doneNotes: [1240, 474, 322, 250] as Rect,
  doneActions: [1245, 790, 316, 128] as Rect,
  leave: [1250, 730, 309, 66] as Rect,
} as const;

/** 4 列 × 4 行是 L05 格盘原尺寸；R8 起所有行都按视窗高度均分铺满（长箱不再内部滚动/半截卡片）。 */
export const SEARCH_GRID_ROWS = 4;
export const SEARCH_CELL_W = SEARCH_LAYOUT.grid[2] / 4;
export const SEARCH_CELL_H = SEARCH_LAYOUT.grid[3] / SEARCH_GRID_ROWS;

/** 同组元素按设计像素绝对定位；舞台 1px = 1 设计像素（由 --search-scale 整组缩放）。 */
export function searchPx([x, y, w, h]: Rect): string {
  return `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

/**
 * 桌面净底：优先 R24 整张舞台（桌面 + 打开的箱壳 + 箱内衬布 + 右栏暗部，1586×992）。
 * 此时箱壳和格盘已经烘焙在同一张净件里，调用方不再叠 `search-shell` / `search-empty-grid`。
 * 缺 R24 时退回旧链路：L05 去箱桌面，或用 R12 箱壳同源图裁出左右台面；
 * 不铺 R18 效果整页，也不伪造格子里的物品。
 */
export function searchDesk(): { html: string; missing: boolean; usesStage: boolean } {
  const stage = assetUrl(SEARCH_DESK_ID);
  if (stage !== null) return { html: img(stage, 'search-desk-art search-desk-stage'), missing: false, usesStage: true };
  const full = assetUrl('search-clean-table');
  if (full !== null) return { html: img(full, 'search-desk-art'), missing: false, usesStage: false };
  const left = assetUrl('search-desk-left');
  const right = assetUrl('search-desk-right');
  const html = `${left === null ? '' : img(left, 'search-desk-left-art')}${right === null ? '' : img(right, 'search-desk-right-art')}`;
  return { html, missing: left === null && right === null, usesStage: false };
}

/**
 * R14 搜箱放大镜净件（128×128 透明 SVG，显示 119×119 设计像素）。
 * 只做表现：锚定当前件中心后绕半径 7px、自转 ±8° 循环 1600ms；隐藏/暂停/恢复由页面状态和
 * `animation-play-state` 控制，不改搜箱时长、揭晓顺序、结算或履约暂停。
 */
export const SEARCH_LENS_SVG =
  '<svg viewBox="0 0 128 128" aria-hidden="true" focusable="false"><g fill="none" stroke="#fff5dc" stroke-width="6" stroke-linecap="round"><circle cx="52" cy="50" r="34"/><path d="M77 76L110 110" stroke-width="12"/><path d="M52 25a25 25 0 0 1 25 25" stroke-width="3" opacity=".55"/></g></svg>';

/** 搜箱画外底栏四入口：与 R18 系统页同一组线条图标，只导航，不新增功能。 */
export const SEARCH_NAV_ICON = {
  shop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"/></svg>',
  machine: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 15 9l5.5 3L15 15l-3 5.5L9 15l-5.5-3L9 9z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10.5 18.5h3"/></svg>',
  inventory: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5 12 4l8 4.5V19l-8 1.5L4 19z"/><path d="M4 8.5 12 10l8-1.5M12 10v10"/></svg>',
} as const;
