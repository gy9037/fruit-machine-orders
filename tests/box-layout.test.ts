// #105 箱子布局 v2 纯函数：六矩形固定朝向、4 列按需加高（预备模块，未接入购买流程）。
// 穷举六种尺寸长度 1—5 的全部 9330 条有序序列 × 最低行数 3/4/5，并用独立的逐位置检查核对 first-fit。
import { describe, expect, it } from 'vitest';
import { BOX_ITEM_SIZES, layoutBoxV2 } from '../src/domain/box-layout';
import type { BoxItemSize } from '../src/domain/box-layout';

type Spot = { x: number; y: number; w: number; h: number };

const S = (w: number, h: number): BoxItemSize => ({ w, h });

function ok(sizes: readonly BoxItemSize[], minRows: number) {
  const r = layoutBoxV2(sizes, minRows);
  if (!r.ok) throw new Error(`意外拒绝：${r.detail}`);
  return r;
}

/** 渲染为字符图，每件用其序号字母标记，空格为 '.'。 */
function render(h: number, cells: readonly Spot[]): string[] {
  const g = Array.from({ length: h }, () => Array.from({ length: 4 }, () => '.'));
  cells.forEach((c, i) => {
    for (let dy = 0; dy < c.h; dy++) for (let dx = 0; dx < c.w; dx++) g[c.y + dy]![c.x + dx] = String.fromCharCode(65 + i);
  });
  return g.map((row) => row.join(''));
}

const overlap = (a: Spot, b: Spot): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function deepFreeze<T>(sizes: T[]): readonly T[] {
  for (const s of sizes) Object.freeze(s);
  return Object.freeze(sizes);
}

describe('layoutBoxV2 输入校验', () => {
  const invalidSizes: Array<[string, unknown]> = [
    ['0×0', S(0, 0)],
    ['负数', S(-1, 1)],
    ['转置 2×1', S(2, 1)],
    ['转置 3×1', S(3, 1)],
    ['转置 3×2', S(3, 2)],
    ['4×1 超宽', S(4, 1)],
    ['1×4 不在六种内', S(1, 4)],
    ['4×4', S(4, 4)],
    ['小数', S(1.5, 1)],
    ['NaN', S(Number.NaN, 1)],
    ['Infinity', S(1, Number.POSITIVE_INFINITY)],
    ['字符串数值', { w: '1', h: '1' }],
    ['缺 h', { w: 1 }],
    ['null', null],
    ['undefined', undefined],
    ['数字', 1],
    ['数组', [1, 1]],
  ];

  it.each(invalidSizes)('拒绝尺寸：%s', (_name, bad) => {
    const r = layoutBoxV2([bad as BoxItemSize], 3);
    expect(r).toMatchObject({ ok: false, reason: 'E_BOX_LAYOUT' });
  });

  it('非法件在序列后部时整笔拒绝，不部分放置、不修改输入', () => {
    const input = [S(3, 3), S(1, 1), S(2, 1), S(1, 2)];
    const before = structuredClone(input);
    const r = layoutBoxV2(deepFreeze(input), 3);
    expect(r).toEqual({ ok: false, reason: 'E_BOX_LAYOUT', detail: expect.stringContaining('第 2 件') });
    expect(r).not.toHaveProperty('cells');
    expect(input).toEqual(before);
  });

  it('sizes 不是数组时拒绝', () => {
    for (const bad of [null, undefined, 'abc', { length: 1, 0: S(1, 1) }]) {
      expect(layoutBoxV2(bad as unknown as BoxItemSize[], 3)).toMatchObject({ ok: false, reason: 'E_BOX_LAYOUT' });
    }
  });

  const invalidMinRows: unknown[] = [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '3', undefined, null];
  it.each(invalidMinRows.map((v) => [String(v), v]))('拒绝最低行数：%s', (_name, bad) => {
    const input = [S(1, 1)];
    const r = layoutBoxV2(deepFreeze(input), bad as number);
    expect(r).toMatchObject({ ok: false, reason: 'E_BOX_LAYOUT' });
    expect(input).toEqual([S(1, 1)]);
  });

  it('空序列合法：得到最低行数的空箱', () => {
    for (const minRows of [1, 3, 4, 5]) {
      expect(layoutBoxV2([], minRows)).toEqual({ ok: true, layout: { w: 4, h: minRows }, cells: [] });
    }
  });

  it('最低行数极大时不按行数预分配', () => {
    expect(ok([S(3, 3)], Number.MAX_SAFE_INTEGER).layout).toEqual({ w: 4, h: Number.MAX_SAFE_INTEGER });
  });

  it('多余字段忽略，输出为新对象，修改输出不影响输入', () => {
    const input = [{ w: 2, h: 2, id: 'x' }];
    const r = ok(input, 3);
    expect(r.cells).toEqual([{ x: 0, y: 0, w: 2, h: 2 }]);
    r.cells[0]!.w = 9;
    expect(input[0]).toEqual({ w: 2, h: 2, id: 'x' });
  });
});

describe('layoutBoxV2 黄金用例', () => {
  it('五件 3×3 得到 15 行，逐件向下堆叠', () => {
    const r = ok(Array.from({ length: 5 }, () => S(3, 3)), 3);
    expect(r.layout).toEqual({ w: 4, h: 15 });
    expect(r.cells).toEqual([0, 3, 6, 9, 12].map((y) => ({ x: 0, y, w: 3, h: 3 })));
  });

  it('三个 1×1、最低 3 行得到 3 行', () => {
    const r = ok([S(1, 1), S(1, 1), S(1, 1)], 3);
    expect(r.layout).toEqual({ w: 4, h: 3 });
    expect(r.cells).toEqual([
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 1, y: 0, w: 1, h: 1 },
      { x: 2, y: 0, w: 1, h: 1 },
    ]);
  });

  it('混合序列：大件下沉后，后续小件回填上方内部空隙', () => {
    // 2×3 占左上；3×3 在前三行放不下而落到第 3 行；1×3、1×1、1×1 回填右上空隙；1×2 跨入 3×3 右侧。
    const r = ok([S(2, 3), S(3, 3), S(1, 3), S(1, 1), S(1, 1), S(1, 2)], 3);
    expect(r.cells).toEqual([
      { x: 0, y: 0, w: 2, h: 3 },
      { x: 0, y: 3, w: 3, h: 3 },
      { x: 2, y: 0, w: 1, h: 3 },
      { x: 3, y: 0, w: 1, h: 1 },
      { x: 3, y: 1, w: 1, h: 1 },
      { x: 3, y: 2, w: 1, h: 2 },
    ]);
    expect(r.layout).toEqual({ w: 4, h: 6 });
    expect(render(r.layout.h, r.cells)).toEqual(['AACD', 'AACE', 'AACF', 'BBBF', 'BBB.', 'BBB.']);
  });

  it('混合序列：竖条不旋转，最低行数高于实际用量时保留空行', () => {
    const r = ok([S(1, 3), S(2, 2), S(1, 1), S(1, 2)], 5);
    expect(r.cells).toEqual([
      { x: 0, y: 0, w: 1, h: 3 },
      { x: 1, y: 0, w: 2, h: 2 },
      { x: 3, y: 0, w: 1, h: 1 },
      { x: 3, y: 1, w: 1, h: 2 },
    ]);
    expect(render(r.layout.h, r.cells)).toEqual(['ABBC', 'ABBD', 'A..D', '....', '....']);
  });
});

describe('layoutBoxV2 穷举：六种尺寸长度 1—5 × 最低行数 3/4/5', () => {
  const sequences: BoxItemSize[][] = [];
  let frontier: BoxItemSize[][] = [[]];
  for (let len = 1; len <= 5; len++) {
    frontier = frontier.flatMap((seq) => BOX_ITEM_SIZES.map((s) => [...seq, { w: s.w, h: s.h }]));
    sequences.push(...frontier);
  }

  it('序列总数为 6+36+216+1296+7776 = 9330', () => {
    expect(sequences.length).toBe(9330);
  });

  it.each([3, 4, 5])('最低 %i 行：全部放下且满足布局不变量与 first-fit', (minRows) => {
    let checked = 0;
    let maxH = 0;
    for (const seq of sequences) {
      const input = deepFreeze(seq.map((s) => ({ ...s })));
      const r = ok(input, minRows);
      // 确定性
      expect(layoutBoxV2(input, minRows)).toEqual(r);
      // 保留顺序与尺寸，输入不变
      expect(r.cells.map((c) => ({ w: c.w, h: c.h }))).toEqual(seq);
      expect(input).toEqual(seq);
      expect(r.layout.w).toBe(4);

      const sumH = seq.reduce((a, s) => a + s.h, 0);
      let bottom = 0;
      r.cells.forEach((c, i) => {
        expect(Number.isSafeInteger(c.x) && Number.isSafeInteger(c.y)).toBe(true);
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.x + c.w).toBeLessThanOrEqual(4);
        for (let j = 0; j < i; j++) expect(overlap(c, r.cells[j]!)).toBe(false);
        // first-fit：字典序 (y, x) 更早的每个合法位置都与先放的件重叠。
        for (let y = 0; y <= c.y; y++) {
          for (let x = 0; x + c.w <= 4 && (y < c.y || x < c.x); x++) {
            const probe = { x, y, w: c.w, h: c.h };
            expect(r.cells.slice(0, i).some((p) => overlap(probe, p))).toBe(true);
          }
        }
        bottom = Math.max(bottom, c.y + c.h);
      });
      expect(r.layout.h).toBe(Math.max(minRows, bottom));
      expect(r.layout.h).toBeLessThanOrEqual(Math.max(minRows, sumH));
      maxH = Math.max(maxH, r.layout.h);
      checked++;
    }
    expect(checked).toBe(9330);
    expect(maxH).toBe(15);
  });
});
