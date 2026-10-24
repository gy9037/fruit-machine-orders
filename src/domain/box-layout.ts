// 箱子布局 v2（#105；#115 接入目录箱购买）：#101 R3 第 2 组已批六种实物矩形、固定朝向不旋转、4 列按需加高。
// a×b 表示宽 a 列、高 b 行。纯函数；网格宽度取自叶子模块 box-grid，不反向引用 boxes。

import { BOX_GRID_WIDTH } from './box-grid';
import type { RejectReason } from './errors';
import type { BoxEntry, BoxSession } from './types';

export interface BoxItemSize {
  w: number;
  h: number;
}

/** 允许的六种尺寸：1×1、1×2、1×3、2×2、2×3、3×3（1/2/3/4/6/9 格）。不含转置，如 2×1、3×2。 */
export const BOX_ITEM_SIZES: readonly Readonly<BoxItemSize>[] = [
  { w: 1, h: 1 },
  { w: 1, h: 2 },
  { w: 1, h: 3 },
  { w: 2, h: 2 },
  { w: 2, h: 3 },
  { w: 3, h: 3 },
];

export type BoxLayoutV2Result =
  | { ok: true; layout: BoxSession['layout']; cells: Array<BoxEntry['cells']> }
  | { ok: false; reason: Extract<RejectReason, 'E_BOX_LAYOUT'>; detail: string };

function isAllowedSize(w: unknown, h: unknown): boolean {
  return BOX_ITEM_SIZES.some((s) => s.w === w && s.h === h);
}

/**
 * 按输入顺序 row-major first-fit：每件取 (y, x) 字典序最小的不重叠位置，网格向下不设上限。
 * 高度 = max(minRows, 实际用到的最低行)，因此不超过 max(minRows, Σ各件高)。
 * 空序列合法，得到 minRows 行空箱。非数组、非六种尺寸、minRows 非正安全整数时整笔拒绝，不读写网格、不修改输入。
 */
export function layoutBoxV2(sizes: readonly BoxItemSize[], minRows: number): BoxLayoutV2Result {
  if (typeof minRows !== 'number' || !Number.isSafeInteger(minRows) || minRows < 1) {
    return { ok: false, reason: 'E_BOX_LAYOUT', detail: `minRows ${String(minRows)} 不是正整数` };
  }
  if (!Array.isArray(sizes)) return { ok: false, reason: 'E_BOX_LAYOUT', detail: 'sizes 不是数组' };
  // 先取快照并全部校验，避免半途失败或 getter 前后不一致。
  const items: BoxItemSize[] = [];
  for (let i = 0; i < sizes.length; i++) {
    const s: unknown = sizes[i];
    if (typeof s !== 'object' || s === null) {
      return { ok: false, reason: 'E_BOX_LAYOUT', detail: `第 ${i} 件尺寸不是对象` };
    }
    const { w, h } = s as { w?: unknown; h?: unknown };
    if (!isAllowedSize(w, h)) {
      return { ok: false, reason: 'E_BOX_LAYOUT', detail: `第 ${i} 件尺寸 ${String(w)}×${String(h)} 不在六种允许尺寸内` };
    }
    items.push({ w: w as number, h: h as number });
  }

  const W = BOX_GRID_WIDTH;
  // 已用格按行记录，只随实际放置增长，不按 minRows 预分配。
  const rows: boolean[][] = [];
  const isFree = (x: number, y: number): boolean => !(rows[y]?.[x] ?? false);
  const cells: Array<BoxEntry['cells']> = [];
  let bottom = 0;
  for (const { w, h } of items) {
    let spot: BoxEntry['cells'] | null = null;
    // y = bottom 时整片空白且 w ≤ W，必能放下，循环一定结束。
    for (let y = 0; y <= bottom && spot === null; y++) {
      for (let x = 0; x + w <= W && spot === null; x++) {
        let free = true;
        for (let dy = 0; dy < h && free; dy++) for (let dx = 0; dx < w && free; dx++) free = isFree(x + dx, y + dy);
        if (free) spot = { x, y, w, h };
      }
    }
    if (spot === null) throw new Error('layoutBoxV2: first-fit 未找到位置');
    for (let dy = 0; dy < h; dy++) {
      const row = (rows[spot.y + dy] ??= Array.from({ length: W }, () => false));
      for (let dx = 0; dx < w; dx++) row[spot.x + dx] = true;
    }
    bottom = Math.max(bottom, spot.y + h);
    cells.push(spot);
  }
  return { ok: true, layout: { w: W, h: Math.max(minRows, bottom) }, cells };
}
