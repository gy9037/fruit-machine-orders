// 整数工具：非整数系数以分数 {num, den} 表示，集中在 scaleFloor 取整（docs/plan/06-tech.md §7.1）。

export interface Ratio {
  num: number;
  den: number;
}

export const BP_DEN = 10000;

/** 万分比 → 分数，如 9000 → {9000/10000}。不约分，保留配置原值便于逐字段比对。 */
export function bpRatio(bp: number): Ratio {
  return { num: bp, den: BP_DEN };
}

export function isSafeNonNegative(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

export function isRatio(value: unknown): value is Ratio {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as { num?: unknown; den?: unknown };
  return isSafeNonNegative(r.num) && isSafeNonNegative(r.den) && r.den > 0;
}

/** floor(value × num / den)；中间乘积超出安全整数时抛错，不静默丢精度。 */
export function scaleFloor(value: number, ratio: Ratio): number {
  if (!Number.isSafeInteger(value)) throw new RangeError(`scaleFloor: value ${value} 不是安全整数`);
  const product = value * ratio.num;
  if (!Number.isSafeInteger(product)) throw new RangeError(`scaleFloor: ${value}×${ratio.num} 超出安全整数`);
  return Math.floor(product / ratio.den);
}

/** a/b ≤ c/d（分母为正）；用于 RTP、概率上限比较，避免浮点。 */
export function ratioLe(a: Ratio, b: Ratio): boolean {
  return a.num * b.den <= b.num * a.den;
}
