// #267 混合 LUCK 的两层抽样和规则档上下文。结算仍走 machine.settleStops。
// 经典档不经过这里的权重。概率插件只改主停；火车起点权重保持二级档的表。

import type { LoadoutRule } from './components';
import type { GameConfig } from './config';
import { SYSTEMS_PILOT, SYSTEMS_PLAY_PROFILE } from './growth-systems-pilot';
import type { SystemsProfileId } from './growth-systems-pilot';
import { pickWeighted } from './rng';
import type { RngState } from './rng';
import type { MixedLuckSpec } from './rtp';
import type { GiftLamp, GiftLampResult, LuckOutcomeWeights, LuckPlayId } from './types';

const PLAYS: readonly LuckPlayId[] = ['eat', 'gift1', 'gift2', 'gift3', 'train'];

export function outcomeWeights(): LuckOutcomeWeights {
  return {
    eat: SYSTEMS_PILOT.outcomes.eat,
    gift1: SYSTEMS_PILOT.outcomes.gift1,
    gift2: SYSTEMS_PILOT.outcomes.gift2,
    gift3: SYSTEMS_PILOT.outcomes.gift3,
    train: SYSTEMS_PILOT.outcomes.train,
  };
}

export function mixedSpec(config: GameConfig): MixedLuckSpec {
  const luck = config.machine.luck;
  const giftWeights = luck === null ? config.machine.stopWeights.weights : (luck.giftWeights[luck.profileId] ?? config.machine.stopWeights.weights);
  const outcomes = SYSTEMS_PILOT.outcomes;
  return {
    giftCounts: [
      { lamps: 0, weight: outcomes.eat },
      { lamps: 1, weight: outcomes.gift1 },
      { lamps: 2, weight: outcomes.gift2 },
      { lamps: 3, weight: outcomes.gift3 },
    ],
    trainWeight: outcomes.train,
    giftWeights: [...giftWeights],
    routeStartWeights: [...SYSTEMS_PILOT.routeStartWeights],
    routeLamps: SYSTEMS_PILOT.routeLamps,
  };
}

/** 经典档用配置里的权重。混合档用指定的三套权重之一，玩家档是基准；保守和宽松只给审计。 */
export function ruleFor(config: GameConfig, profile: 'classic' | 'mixed', weightProfile: SystemsProfileId = SYSTEMS_PLAY_PROFILE): LoadoutRule {
  if (profile !== 'mixed') return {};
  return { baseWeights: [...SYSTEMS_PILOT.profiles[weightProfile].weights], mixed: mixedSpec(config) };
}

export function playBaseWeights(profile: SystemsProfileId = SYSTEMS_PLAY_PROFILE): number[] {
  return [...SYSTEMS_PILOT.profiles[profile].weights];
}

export function trainRoute(start: number, cells: number, lamps: number = 3): number[] {
  return Array.from({ length: lamps }, (_, step) => (start + step) % cells);
}

export function lampResult(symbolId: string | null, bet: number): GiftLampResult {
  if (symbolId === null) return 'eaten';
  return bet > 0 ? 'payout' : 'empty';
}

export interface LayeredDraw {
  rng: RngState;
  playId: LuckPlayId;
  /** 不含主停。 */
  stops: number[];
  lamps: GiftLamp[];
  luckWeights: LuckOutcomeWeights;
  giftWeights: number[] | null;
  trainStartWeights: number[] | null;
  train: { start: number; route: number[] } | null;
}

/** 主停已经是 LUCK 之后，单独抽内部玩法，再单独抽送灯或火车起点。 */
export function drawLayeredLuck(
  rng: RngState,
  config: GameConfig,
  mainCell: number,
  bets: Readonly<Record<string, number>>,
): LayeredDraw {
  const spec = mixedSpec(config);
  const luckWeights = outcomeWeights();
  const picked = pickWeighted(rng, [luckWeights.eat, luckWeights.gift1, luckWeights.gift2, luckWeights.gift3, luckWeights.train]);
  rng = picked.rng;
  const playId = PLAYS[picked.value] ?? 'eat';
  if (playId === 'train') {
    const startDraw = pickWeighted(rng, spec.routeStartWeights);
    const route = trainRoute(startDraw.value, config.machine.cells.length, spec.routeLamps);
    const lamps = route.map((cellIndex) => {
      const cell = config.machine.cells[cellIndex];
      const symbolId = cell?.symbolId ?? null;
      const bet = symbolId === null ? 0 : (bets[symbolId] ?? 0);
      return { cellIndex, result: lampResult(symbolId, bet) };
    });
    return {
      rng: startDraw.rng,
      playId,
      stops: route,
      lamps,
      luckWeights,
      giftWeights: null,
      trainStartWeights: [...spec.routeStartWeights],
      train: { start: startDraw.value, route },
    };
  }
  const count = playId === 'gift1' ? 1 : playId === 'gift2' ? 2 : playId === 'gift3' ? 3 : 0;
  const used = new Set<number>([mainCell]);
  const lamps: GiftLamp[] = [];
  const stops: number[] = [];
  for (let i = 0; i < count; i++) {
    const pool = spec.giftWeights.map((weight, index) => (used.has(index) ? 0 : weight));
    const draw = pickWeighted(rng, pool);
    rng = draw.rng;
    const cell = config.machine.cells[draw.value];
    if (cell === undefined) throw new Error('drawLayeredLuck: 落点格位无效');
    used.add(draw.value);
    stops.push(draw.value);
    const bet = cell.symbolId === null ? 0 : (bets[cell.symbolId] ?? 0);
    lamps.push({ cellIndex: draw.value, result: lampResult(cell.symbolId, bet) });
  }
  return { rng, playId, stops, lamps, luckWeights, giftWeights: [...spec.giftWeights], trainStartWeights: null, train: null };
}

export function classicPlayId(lamps: number): LuckPlayId {
  if (lamps <= 0) return 'eat';
  if (lamps === 1) return 'gift1';
  if (lamps === 2) return 'gift2';
  return 'gift3';
}

export function upgradeCostMinor(scale: number): number {
  return SYSTEMS_PILOT.upgrade.coinCost * scale;
}

export function upgradeSalesNeedMinor(scale: number): number {
  return SYSTEMS_PILOT.upgrade.paidFruitBaseValueCoins * scale;
}

/** 新局二级档。与社群、每日任务仍用的 SYSTEMS_PILOT_ID 分开，数值相同的权重表不改。 */
export const MIXED_RULE_VERSION = 'm1-luck-baseline-1';
/** 旧档二级档。只用于读档：必须配 pilot true。新局不再写入。 */
export const LEGACY_MIXED_RULE_VERSION = 'm1-growth-systems-candidate-2';
export const MIXED_PROFILE_LABEL = '二级档';
export const CLASSIC_PROFILE_LABEL = '经典档';
