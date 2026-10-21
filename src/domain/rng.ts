// 确定性 PRNG：sfc32（docs/plan/06-tech.md §7.2）。
// 状态是 4 个 uint32，随 GameState 一起保存；所有函数纯函数，返回新状态。

export interface RngState {
  algo: 'sfc32';
  s: [number, number, number, number];
}

export interface RngDraw {
  value: number;
  rng: RngState;
}

const UINT32_RANGE = 0x1_0000_0000;

/** 由 4 个 uint32 种子初始化，并丢弃前 15 个输出以充分混合。 */
export function createRng(seed: readonly [number, number, number, number]): RngState {
  let rng: RngState = { algo: 'sfc32', s: [seed[0] >>> 0, seed[1] >>> 0, seed[2] >>> 0, seed[3] >>> 0] };
  for (let i = 0; i < 15; i++) rng = nextUint32(rng).rng;
  return rng;
}

// 与 PractRand 原版一致：tmp = a + b + counter++（使用自增前的 counter）。
export function nextUint32(rng: RngState): RngDraw {
  let [a, b, c, d] = rng.s;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  return { value: t >>> 0, rng: { algo: 'sfc32', s: [a >>> 0, b >>> 0, c >>> 0, d >>> 0] } };
}

/** 均匀取 [0, n) 整数；拒绝采样消除取模偏差。n 为 1..2^32 的整数。 */
export function nextInt(rng: RngState, n: number): RngDraw {
  if (!Number.isSafeInteger(n) || n < 1 || n > UINT32_RANGE) {
    throw new RangeError(`nextInt: n must be an integer in [1, 2^32], got ${n}`);
  }
  const limit = UINT32_RANGE - (UINT32_RANGE % n);
  let current = rng;
  for (;;) {
    const draw = nextUint32(current);
    current = draw.rng;
    if (draw.value < limit) return { value: draw.value % n, rng: current };
  }
}

const WIDE_RANGE = 2 ** 53;

/**
 * 均匀取 [0, n) 整数，n 可到 2^53：拼接两次输出取 53 位后拒绝采样。
 * 导向组件精确整数权重的和超过 2^32 时使用（M1 配置约分后不超过，作为兜底）；n ≤ 2^32 仍走 nextInt，序列不变。
 */
export function nextIntWide(rng: RngState, n: number): RngDraw {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`nextIntWide: n must be a safe integer ≥ 1, got ${n}`);
  if (n <= UINT32_RANGE) return nextInt(rng, n);
  const limit = WIDE_RANGE - (WIDE_RANGE % n);
  let current = rng;
  for (;;) {
    const hi = nextUint32(current);
    const lo = nextUint32(hi.rng);
    current = lo.rng;
    const value = (hi.value >>> 11) * UINT32_RANGE + lo.value;
    if (value < limit) return { value: value % n, rng: current };
  }
}

/** 由任一 RNG 状态与标签派生独立流：同一输入稳定，不读取也不推进原状态。 */
export function deriveRng(rng: RngState, label: string): RngState {
  const avalanche = (value: number): number => {
    let h = value >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
  };
  const word = (index: number): number => {
    let h = 0x811c9dc5;
    const text = `${label}|${index}|${rng.s.join(',')}`;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return avalanche(h);
  };
  return createRng([word(0), word(1), word(2), word(3)]);
}

export function isRngState(value: unknown): value is RngState {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as { algo?: unknown; s?: unknown };
  return (
    r.algo === 'sfc32' &&
    Array.isArray(r.s) &&
    r.s.length === 4 &&
    r.s.every((x) => Number.isInteger(x) && x >= 0 && x < UINT32_RANGE)
  );
}

/** 按非负整数权重抽取下标（累加和 + nextInt）；权重和须为 [1, 2^53) 的安全整数，超过 2^32 时改用 nextIntWide。 */
export function pickWeighted(rng: RngState, weights: readonly number[]): RngDraw {
  let total = 0;
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) throw new RangeError(`pickWeighted: 权重必须是非负整数，实际 ${w}`);
    total += w;
  }
  if (total < 1 || !Number.isSafeInteger(total)) throw new RangeError(`pickWeighted: 权重和必须是 [1, 2^53) 的安全整数，实际 ${total}`);
  const draw = total <= UINT32_RANGE ? nextInt(rng, total) : nextIntWide(rng, total);
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i] ?? 0;
    if (draw.value < acc) return { value: i, rng: draw.rng };
  }
  throw new Error('pickWeighted: 不可达');
}
