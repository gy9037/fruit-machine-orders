// 特殊符号积分规则配置迁移（#141 R5B）：m1-economy-4 → m1-economy-5。纯函数。
// 只换配置标识并登记对账记录：资产、订单、箱子、客户、RNG、开奖快照、计时、统计与账本全部原样。
// 旧局（含铃／星／77／BAR 四果篮的 pendingSpin／lastSpin）保留原 configId 与快照，按当时规则完成、不补发、不重算；
// 之后的新局按新配置 machine.pointSymbols 直接加机台积分。两配置除身份与积分符号外必须逐项相同，否则拒绝（不猜）。

import type { GameConfig } from './config';
import type { GameState, PointRuleMigration } from './types';

export type PointMigrationResult = { ok: true; state: GameState } | { ok: false; detail: string };

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** 参与状态解释的配置数据（排除版本／标识、来源说明与积分符号本身）。 */
function gameplay(c: GameConfig): unknown {
  return {
    currency: c.currency,
    machine: {
      symbols: c.machine.symbols,
      cells: c.machine.cells,
      bet: c.machine.bet,
      profiles: c.machine.profiles,
      stopWeights: c.machine.stopWeights,
      specialsEnabled: c.machine.specialsEnabled,
      scoreToFruit: c.machine.scoreToFruit,
    },
    fruits: c.fruits,
    orders: c.orders,
    boxes: c.boxes,
    qualities: c.qualities,
    items: c.items,
    catalogId: c.catalogId,
    shop: c.shop,
    lowPriceSale: c.lowPriceSale,
    upgrades: c.upgrades,
    components: c.components,
    customers: c.customers,
    timerPolicy: c.timerPolicy,
    features: c.features,
    recovery: c.recovery,
    startingState: c.startingState,
  };
}

/**
 * 旧配置存档 → 只改变特殊符号奖励方式的下一版配置。要求：来源与目标都是机台分账＋目录收购，
 * 除积分符号外游戏数据逐项相同，且目标确实把某些图案改为积分。失败返回原因，原档保留。
 */
export function migratePointRules(state: GameState, legacy: GameConfig, next: GameConfig): PointMigrationResult {
  if (state.configId !== legacy.key) return { ok: false, detail: `存档配置 ${state.configId} 不是旧配置 ${legacy.key}` };
  if (!next.migratesFrom.includes(legacy.key)) return { ok: false, detail: `当前配置 ${next.key} 未声明可从 ${legacy.key} 迁移` };
  if (legacy.upgrades === null || next.upgrades === null) return { ok: false, detail: '特殊符号积分迁移只适用于两侧都是机台分账的配置' };
  if (legacy.shop === null || next.shop === null) return { ok: false, detail: '特殊符号积分迁移只适用于两侧都有目录收购的配置' };
  if (state.flags.pointRuleMigration !== null) return { ok: false, detail: '存档已有特殊符号积分迁移记录' };
  if (next.machine.pointSymbols.length === 0) return { ok: false, detail: '目标配置没有直接加机台积分的符号' };
  if (sameJson(legacy.machine.pointSymbols, next.machine.pointSymbols)) return { ok: false, detail: '两侧的特殊符号积分清单相同，不需要迁移' };
  if (!sameJson(gameplay(legacy), gameplay(next))) return { ok: false, detail: '两配置除积分符号外的游戏数据不同，无法无损迁移' };

  const record: PointRuleMigration = {
    fromConfigId: legacy.key,
    toConfigId: next.key,
    atSeq: state.seq,
    fromPointSymbols: [...legacy.machine.pointSymbols],
    toPointSymbols: [...next.machine.pointSymbols],
  };
  return { ok: true, state: { ...state, configId: next.key, flags: { ...state.flags, pointRuleMigration: record } } };
}
