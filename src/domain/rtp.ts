// Exact expected stop counts, including LUCK's independent weighted draws without replacement.
import type { GameConfig } from './config/types';
import type { Ratio } from './math';
import { isRatio, scaleFloor } from './math';

interface Fraction { num: bigint; den: bigint }
const gcd = (a: bigint, b: bigint): bigint => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
const fraction = (num: bigint, den: bigint): Fraction => { const g = gcd(num, den); return { num: num / g, den: den / g }; };
const add = (a: Fraction, b: Fraction): Fraction => fraction(a.num * b.den + b.num * a.den, a.den * b.den);
const subtract = (a: Fraction, b: Fraction): Fraction => add(a, { num: -b.num, den: b.den });
const multiply = (a: Fraction, num: bigint, den: bigint): Fraction => fraction(a.num * num, a.den * den);
interface GiftMass { denominator: bigint; byMain: Map<number, bigint[]> }
/** 混合 LUCK：吃／送灯沿用赠送落点权重，火车另用起点权重。主停权重由调用方传入。 */
export interface MixedLuckSpec {
  giftCounts: ReadonlyArray<{ lamps: number; weight: number }>;
  trainWeight: number;
  giftWeights: readonly number[];
  routeStartWeights: readonly number[];
  routeLamps: number;
}
// Value keys, not object identity: editor/tests can mutate a config in place.
const cache = new Map<string, GiftMass>();

function giftMass(cellCount: number, mains: readonly number[], weights: readonly number[], giftCounts: ReadonlyArray<{ lamps: number; weight: number }>): GiftMass | null {
  if (weights.length !== cellCount || weights.some(w => !Number.isSafeInteger(w) || w < 0)
    || giftCounts.length === 0 || giftCounts.some(c => !Number.isInteger(c.lamps) || c.lamps < 0 || c.lamps > 3 || !Number.isSafeInteger(c.weight) || c.weight <= 0)) return null;
  const key = JSON.stringify([weights, giftCounts, mains]);
  const cached = cache.get(key);
  if (cached) return cached;
  const countTotal = giftCounts.reduce((a, c) => a + BigInt(c.weight), 0n);
  const max = Math.max(...giftCounts.map(c => c.lamps));
  const survival = Array.from({ length: max }, (_, k) => giftCounts.reduce((a, c) => a + (c.lamps > k ? BigInt(c.weight) : 0n), 0n));
  const rows = new Map<number, Fraction[]>();
  for (const main of mains) {
    const row = weights.map(() => ({ num: 0n, den: 1n }));
    // Equal-weight cells are exchangeable. Aggregate first/second/third draw paths
    // by weight classes; unordered pairs include both orders exactly.
    const groups = new Map<number, number>();
    weights.forEach((w, i) => { if (w > 0 && i !== main) groups.set(w, (groups.get(w) ?? 0) + 1); });
    const available = [...groups.values()].reduce((a, n) => a + n, 0);
    if (available < max) return null;
    const total = [...groups].reduce((a, [w, n]) => a + BigInt(w) * BigInt(n), 0n);
    const entries = [...groups].map(([w, n]) => [BigInt(w), BigInt(n)] as const);
    let allSecond = { num: 0n, den: 1n }, allThird = { num: 0n, den: 1n };
    const pairTerms = new Map<string, Fraction>();
    if (max >= 2) for (const [w, n] of entries) allSecond = add(allSecond, fraction(n * w, total - w));
    if (max >= 3) entries.forEach(([w, n], j) => {
      for (let k = j; k < entries.length; k++) {
        const [v, m] = entries[k]!;
        const pairs = j === k ? n * (n - 1n) / 2n : n * m;
        // With at least three available cells, any existing pair leaves positive weight.
        if (pairs === 0n) continue;
        const orders = add(fraction(1n, total - w), fraction(1n, total - v));
        const term = multiply(orders, w * v, total - w - v);
        pairTerms.set(`${w}:${v}`, term); pairTerms.set(`${v}:${w}`, term);
        allThird = add(allThird, multiply(term, pairs, 1n));
      }
    });
    if (max > 0) for (const target of groups.keys()) {
      const w = BigInt(target), first = fraction(w, total);
      let expectation = multiply(first, survival[0]!, countTotal);
      if (max >= 2) {
        const second = subtract(allSecond, fraction(w, total - w));
        expectation = add(expectation, multiply(multiply(first, second.num, second.den), survival[1]!, countTotal));
      }
      if (max >= 3) {
        let removed = { num: 0n, den: 1n };
        for (const [v, n] of entries) {
          const count = n - (v === w ? 1n : 0n);
          if (count > 0n) removed = add(removed, multiply(pairTerms.get(`${w}:${v}`)!, count, 1n));
        }
        const third = subtract(allThird, removed);
        expectation = add(expectation, multiply(multiply(first, third.num, third.den), survival[2]!, countTotal));
      }
      weights.forEach((w, i) => { if (i !== main && w === target) row[i] = expectation; });
    }
    rows.set(main, row);
  }
  let denominator = 1n;
  for (const row of rows.values()) for (const f of row) denominator = denominator / gcd(denominator, f.den) * f.den;
  const value = { denominator, byMain: new Map([...rows].map(([main, row]) => [main, row.map(f => f.num * (denominator / f.den))])) };
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

function gifts(config: GameConfig): GiftMass | null {
  const luck = config.machine.luck;
  if (luck === null) return { denominator: 1n, byMain: new Map() };
  const weights = luck.giftWeights[luck.profileId] ?? [];
  const mains = config.machine.cells.flatMap((c, i) => c.symbolId === null ? [i] : []);
  return giftMass(config.machine.cells.length, mains, weights, luck.giftCounts);
}

/** Expected payout value before fruit rounding (remainders preserve value).
 * Fruit uses the ordinary recycle ratio; direct machine-point rewards do not.
 * Main weights may be modified by components; gift weights never are.
 */
export function singleBetExpectedValue(config: GameConfig, weights: readonly number[], symbol: string, bet: number,
  yieldRatio: Ratio = { num: 1, den: 1 }, recycle: Ratio = { num: 1, den: 1 }, mixed: MixedLuckSpec | null = null): Fraction | null {
  if (!Number.isSafeInteger(bet) || bet < 0 || !Number.isSafeInteger(config.machine.scoreToFruit.scoreValueMinor) || config.machine.scoreToFruit.scoreValueMinor <= 0 || !isRatio(yieldRatio) || !isRatio(recycle)) return null;
  if (weights.length !== config.machine.cells.length || weights.some(w => !Number.isSafeInteger(w) || w < 0)) return null;
  const total = weights.reduce((a, w) => a + BigInt(w), 0n);
  if (total === 0n) return null;
  if (mixed === null) {
    const gift = gifts(config);
    if (!gift) return null;
    let numerator = 0n;
    for (const [i, cell] of config.machine.cells.entries()) {
      if (cell.symbolId !== symbol) continue;
      const priced = cellValue(config, cell.multiplier, bet, yieldRatio);
      if (priced === null) return null;
      let mass = BigInt(weights[i]!) * gift.denominator;
      for (const [main, row] of gift.byMain) mass += BigInt(weights[main]!) * row[i]!;
      const direct = config.machine.pointSymbols.includes(symbol);
      numerator += mass * priced * BigInt(direct ? recycle.den : recycle.num);
    }
    return { num: numerator, den: total * gift.denominator * BigInt(recycle.den) };
  }
  return mixedExpectation(config, weights, total, symbol, bet, yieldRatio, recycle, mixed);
}

function cellValue(config: GameConfig, multiplier: number, bet: number, yieldRatio: Ratio): bigint | null {
  if (!Number.isSafeInteger(multiplier) || multiplier < 0) return null;
  const raw = BigInt(bet) * BigInt(multiplier) * BigInt(config.machine.scoreToFruit.scoreValueMinor);
  if (raw > BigInt(Number.MAX_SAFE_INTEGER) || raw * BigInt(yieldRatio.num) > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return BigInt(scaleFloor(Number(raw), yieldRatio));
}

/**
 * 普通主停 + P(LUCK)×[P(火车|LUCK)×火车 + 其余吃送灯]。
 * 吃送灯期望沿用赠送表的不放回次数；火车按起点权重逐格计，经过 LUCK 的格不加奖。
 * 概率插件只改传入的主停权重。火车起点权重不跟主停一起缩放。
 */
function mixedExpectation(config: GameConfig, weights: readonly number[], total: bigint, symbol: string, bet: number,
  yieldRatio: Ratio, recycle: Ratio, mixed: MixedLuckSpec): Fraction | null {
  const cells = config.machine.cells;
  const mains = cells.flatMap((c, i) => c.symbolId === null ? [i] : []);
  if (!Number.isSafeInteger(mixed.trainWeight) || mixed.trainWeight < 0 || !Number.isSafeInteger(mixed.routeLamps) || mixed.routeLamps < 1) return null;
  if (mixed.routeStartWeights.length !== cells.length || mixed.routeStartWeights.some(w => !Number.isSafeInteger(w) || w < 0)) return null;
  const gift = giftMass(cells.length, mains, mixed.giftWeights, mixed.giftCounts);
  if (!gift) return null;
  const giftTotal = mixed.giftCounts.reduce((a, c) => a + BigInt(c.weight), 0n);
  const trainWeight = BigInt(mixed.trainWeight);
  const layerTotal = giftTotal + trainWeight;
  const startTotal = mixed.routeStartWeights.reduce((a, w) => a + BigInt(w), 0n);
  if (layerTotal === 0n || startTotal === 0n) return null;
  const hit = cells.map(() => 0n);
  mixed.routeStartWeights.forEach((w, start) => {
    const weight = BigInt(w);
    for (let step = 0; step < mixed.routeLamps; step++) hit[(start + step) % cells.length] = (hit[(start + step) % cells.length] ?? 0n) + weight;
  });
  let luckWeight = 0n;
  for (const main of mains) luckWeight += BigInt(weights[main] ?? 0);
  const direct = config.machine.pointSymbols.includes(symbol);
  const recycleNum = BigInt(direct ? recycle.den : recycle.num);
  let ordinary = 0n;
  let giftNum = 0n;
  let trainNum = 0n;
  for (const [i, cell] of cells.entries()) {
    if (cell.symbolId !== symbol) continue;
    const priced = cellValue(config, cell.multiplier, bet, yieldRatio);
    if (priced === null) return null;
    ordinary += BigInt(weights[i]!) * gift.denominator * priced * recycleNum;
    let fromGifts = 0n;
    for (const [main, row] of gift.byMain) fromGifts += BigInt(weights[main]!) * (row[i] ?? 0n);
    giftNum += fromGifts * priced * recycleNum;
    trainNum += (hit[i] ?? 0n) * luckWeight * trainWeight * gift.denominator * priced * recycleNum;
  }
  return {
    num: ordinary * layerTotal * startTotal + giftNum * giftTotal * startTotal + trainNum,
    den: total * gift.denominator * layerTotal * startTotal * BigInt(recycle.den),
  };
}
