// 奖励展示换算（#280）。个数和积分只读 settle／settleStops、pointsFor、currentModifiers，
// 不在这里重写得分、奖励价值、果价取整或尾数。固定参考是押 1 分、无组件、无旧尾数；
// 开局前预览用当前押分、当前组件、存档旧尾数和当前机台价值。两条都不读 pendingSpin。
// 已结算的积分只读该局快照的 pointGrant 与 credit.rate，不回读当前机台余额。

import { addValue, balanceAt, currentModifiers, pointsFor, settle, settleStops, toSafeRatio } from '../domain';
import type { GameConfig, GameState, Money, Ratio } from '../domain';
import { exactMoney, fruitName, symbolName } from './format';
import { POINT_REWARD_NAME } from './fruits';

export const LUCK_TOTAL_NOTE = 'LUCK 送灯按整局合计，以入库为准';

export interface RewardAmount {
  /** 水果 id，或积分的 `points`。 */
  id: string;
  name: string;
  qty: number;
  unit: '个' | '分';
  /** 「苹果 20 个」或「机台积分 20 分」。 */
  label: string;
}

export interface CellReward {
  cellIndex: number;
  symbolId: string | null;
  multiplier: number;
  /** 押 1 分、无组件、无旧尾数。LUCK 格为空。 */
  reference: RewardAmount[];
  /** 含「每押 1 分」。 */
  referenceText: string;
  /** 按当前押分、组件、尾数和机台价值的试算。押 0 时数量为 0。 */
  live: RewardAmount[];
  /** 已押时为「下一局押 N 分得…」；未押或 LUCK 为 null。不是本局已结算的结果。 */
  liveText: string | null;
}

export interface SymbolTier {
  multiplier: number;
  cellIndex: number;
  reference: RewardAmount[];
  live: RewardAmount[];
}

export interface RoundGrant {
  fruits: Record<string, number>;
  points: number;
  labels: string[];
}

function withoutComponents(config: GameConfig, state: GameState): GameState {
  const slots = Object.fromEntries(Object.keys(state.machine.slots).map((slot) => [slot, null]));
  return { ...state, machine: { ...state.machine, slots } };
}

function zeroRemainders(config: GameConfig): GameState['inventory']['remainders'] {
  return Object.fromEntries(config.fruits.map((fruit) => [fruit.id, 0]));
}

const ZERO_VALUE: Ratio = { num: 0, den: 1 };

/** 奖励价值加到某一机台价值后，可押整分增加多少。整分只读 balanceAt，不另写除法。只用于开局前预览。 */
export function pointGain(before: Ratio, grant: Money, rate: Ratio): number {
  if (grant <= 0) return 0;
  const after = addValue(before, grant);
  if (after === null) return 0;
  return balanceAt(after, rate).whole - balanceAt(before, rate).whole;
}

export interface SnapshotPoints {
  /** pointsFor(pointGrant, 该局 rate) 的整分。 */
  points: number;
  /** 不足 1 分时为「另有零头 0.05 币存进机台」，否则空字符串。 */
  residue: string;
}

/**
 * 已结算的上局积分。只读该局 pointGrant 与 credit.rate，不读当前机台余额。
 * 整分是 pointsFor；零头是 pointGrant 减整分×每分成本，用 exactMoney 写成币。
 */
export function snapshotPoints(grant: Money, rate: Ratio, scale: number): SnapshotPoints {
  const points = pointsFor(grant, rate);
  const leftover = BigInt(grant) * BigInt(rate.den) - BigInt(points) * BigInt(rate.num);
  if (leftover <= 0n) return { points, residue: '' };
  const ratio = toSafeRatio(leftover, BigInt(rate.den));
  if (ratio === null || ratio.num === 0) return { points, residue: '' };
  return { points, residue: `另有零头 ${exactMoney(ratio, scale)} 币存进机台` };
}

function creditValue(state: GameState): Ratio {
  return state.machine.credit?.value ?? ZERO_VALUE;
}

function amountsFrom(
  result: ReturnType<typeof settle>,
  rate: ReturnType<typeof currentModifiers>['creditRate'],
  before: Ratio,
): RewardAmount[] {
  const amounts: RewardAmount[] = [];
  if (result.pointGrant > 0 && rate !== null) {
    const qty = pointGain(before, result.pointGrant, rate);
    amounts.push({
      id: 'points',
      name: POINT_REWARD_NAME,
      qty,
      unit: '分',
      label: `${POINT_REWARD_NAME} ${qty} 分`,
    });
  }
  for (const [id, qty] of Object.entries(result.fruitGrant)) {
    const name = fruitName(id);
    amounts.push({ id, name, qty, unit: '个', label: `${name} ${qty} 个` });
  }
  return amounts;
}

export function rewardJoin(amounts: readonly RewardAmount[]): string {
  return amounts.map((amount) => amount.label).join('、');
}

export function fruitQty(amounts: readonly RewardAmount[], fruitId: string): number {
  return amounts.find((amount) => amount.id === fruitId)?.qty ?? 0;
}

export function pointQty(amounts: readonly RewardAmount[]): number {
  return amounts.find((amount) => amount.id === 'points')?.qty ?? 0;
}

/** 某一格的固定参考和本局预览。LUCK 格不派奖。 */
export function cellReward(config: GameConfig, state: GameState, cellIndex: number): CellReward {
  const cell = config.machine.cells[cellIndex];
  if (cell === undefined) throw new RangeError(`cellReward: 格位 ${cellIndex} 不存在`);
  if (cell.symbolId === null) {
    return {
      cellIndex,
      symbolId: null,
      multiplier: 0,
      reference: [],
      referenceText: `每押 1 分也不在 LUCK 格派奖。${LUCK_TOTAL_NOTE}`,
      live: [],
      liveText: null,
    };
  }
  const bare = currentModifiers(withoutComponents(config, state), config);
  const referenceResult = settle(config, { [cell.symbolId]: 1 }, zeroRemainders(config), cellIndex, bare.yield);
  const reference = amountsFrom(referenceResult, bare.creditRate, ZERO_VALUE);
  const referenceText = `每押 1 分（不含组件和尾数）得${rewardJoin(reference) || '0'}`;
  const bet = state.machine.bets[cell.symbolId] ?? 0;
  const mods = currentModifiers(state, config);
  const liveResult = settle(config, state.machine.bets, state.inventory.remainders, cellIndex, mods.yield);
  const live = amountsFrom(liveResult, mods.creditRate, creditValue(state));
  const liveText = bet > 0 ? `下一局押 ${bet} 分得${rewardJoin(live) || '0'}` : null;
  return { cellIndex, symbolId: cell.symbolId, multiplier: cell.multiplier, reference, referenceText, live, liveText };
}

/** 同一图案每个不同倍率留一格，高倍率在前。 */
export function symbolTiers(config: GameConfig, state: GameState, symbolId: string): SymbolTier[] {
  const seen = new Set<number>();
  const tiers: SymbolTier[] = [];
  for (const cell of config.machine.cells) {
    if (cell.symbolId !== symbolId || seen.has(cell.multiplier)) continue;
    seen.add(cell.multiplier);
    const view = cellReward(config, state, cell.index);
    tiers.push({ multiplier: cell.multiplier, cellIndex: cell.index, reference: view.reference, live: view.live });
  }
  tiers.sort((a, b) => b.multiplier - a.multiplier);
  return tiers;
}

function qtyPhrase(amounts: readonly RewardAmount[]): string {
  if (amounts.length === 0) return '0';
  if (amounts.length === 1) {
    const amount = amounts[0]!;
    return `${amount.qty} ${amount.unit}`;
  }
  return amounts.map((amount) => `${amount.name} ${amount.qty} ${amount.unit}`).join('、');
}

/** 奖品一览：每押 1 分的大格／小格。单档只写数量。 */
export function referenceTierLine(tiers: readonly SymbolTier[]): string {
  if (tiers.length === 0) return '';
  if (tiers.length === 1) return qtyPhrase(tiers[0]!.reference);
  return `大 ${qtyPhrase(tiers[0]!.reference)} · 小 ${qtyPhrase(tiers[tiers.length - 1]!.reference)}`;
}

/** 奖品一览的读屏说明，倍率只作次级。 */
export function referenceTierLabel(config: GameConfig, state: GameState, symbolId: string): string {
  const tiers = symbolTiers(config, state, symbolId);
  const parts = tiers.map((tier) => `×${tier.multiplier} 得${rewardJoin(tier.reference) || '0'}`);
  return `${symbolName(symbolId)} 每押 1 分（不含组件和尾数）：${referenceTierLine(tiers)}（${parts.join('，')}）`;
}

/** 已押图案若命中一格的所得。未押不出现。不读 pendingSpin。 */
export function betHitLines(
  config: GameConfig,
  state: GameState,
  symbolIds: readonly string[],
): Array<{ symbolId: string; text: string }> {
  const lines: Array<{ symbolId: string; text: string }> = [];
  for (const symbolId of symbolIds) {
    if ((state.machine.bets[symbolId] ?? 0) <= 0) continue;
    const tiers = symbolTiers(config, state, symbolId);
    const samples = tiers.map((tier) => tier.live);
    const ids = [...new Set(samples.flat().map((amount) => amount.id))];
    const name = symbolName(symbolId);
    const parts = ids.length === 0
      ? ['0']
      : ids.map((id) => {
        const rows = samples.map((list) => list.find((amount) => amount.id === id));
        const sample = rows.find((amount) => amount !== undefined);
        if (sample === undefined) return '0';
        const quantities = rows.map((amount) => amount?.qty ?? 0);
        const min = Math.min(...quantities);
        const max = Math.max(...quantities);
        const span = min === max ? `${min} ${sample.unit}` : `${min}～${max} ${sample.unit}`;
        return sample.name === name ? span : `${sample.name} ${span}`;
      });
    lines.push({ symbolId, text: `${name} 命中可得 ${parts.join('、')}` });
  }
  return lines;
}

/**
 * 若干格一起结算的合计，供多灯对照真实入库。界面预览不用它充当单格文案。
 * stops 由调用方给定，函数本身不读 pendingSpin。
 */
export function roundGrant(config: GameConfig, state: GameState, stops: readonly number[]): RoundGrant {
  const mods = currentModifiers(state, config);
  const result = settleStops(config, state.machine.bets, state.inventory.remainders, stops, mods.yield);
  const amounts = amountsFrom(result, mods.creditRate, creditValue(state));
  return { fruits: { ...result.fruitGrant }, points: pointQty(amounts), labels: amounts.map((amount) => amount.label) };
}
