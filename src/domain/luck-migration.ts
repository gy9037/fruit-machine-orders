// G-LUCK 特殊奖规则配置迁移（m1-economy-5 → m1-economy-6）。纯函数。
// 只换配置标识并登记对账记录：现金、库存、机台分、订单、箱子、客户、RNG、开奖快照、计时、统计与账本全部原样。
// 旧局（24 普通格、BAR25/50/100）保留原 configId 与快照，按当时规则完成、不重抽、不补发；
// 之后的新局按新配置的 22 普通格 + 2 LUCK 规则抽取。两配置除机台格位/权重/特殊奖开关外必须逐项相同，否则拒绝（不猜）。

import type { GameConfig } from './config';
import type { GameState, LuckRuleMigration } from './types';

export type LuckMigrationResult = { ok: true; state: GameState } | { ok: false; detail: string };

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** 参与状态解释且不随 LUCK 改变的配置数据（排除机台格位、权重、特殊奖开关与版本标识）。 */
function gameplay(c: GameConfig): unknown {
  return {
    currency: c.currency,
    machine: {
      symbols: c.machine.symbols,
      bet: c.machine.bet,
      scoreToFruit: c.machine.scoreToFruit,
      pointSymbols: c.machine.pointSymbols,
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

/** #217 permits exactly the approved search-time update on the bundled 5→6 hop.
 * Normalize only those seven time fields for comparison; every other rule stays strict.
 * Purchased item times remain in state and are never recalculated here. */
function comparisonTarget(legacy: GameConfig, next: GameConfig): GameConfig {
  const oldMs: Record<string, number> = {gray:3000,green:2000,blue:4000,purple:3000,gold:5000,red:6000};
  const approvedMs: Record<string, number> = {gray:1000,green:1500,blue:2000,purple:3000,gold:4000,red:5000};
  if (legacy.key !== 'm1@m1-economy-5' || next.key !== 'm1@m1-economy-6'
    || legacy.boxes.openMs !== 2000 || next.boxes.openMs !== 1000
    || legacy.qualities.length !== 6 || next.qualities.length !== 6
    || !legacy.qualities.every(q => q.revealMs === oldMs[q.id])
    || !next.qualities.every(q => q.revealMs === approvedMs[q.id])) return next;
  return {...next, boxes:{...next.boxes,openMs:legacy.boxes.openMs},
    qualities:next.qualities.map(q=>({...q,revealMs:oldMs[q.id]!}))};
}

/**
 * 旧配置存档 → 打开 G-LUCK 的下一版配置。要求：来源 24 普通格且 specialsEnabled=false，
 * 目标 specialsEnabled=true 且有赠送表；除机台格位/权重/特殊奖外游戏数据逐项相同。失败返回原因，原档保留。
 */
export function migrateLuckRules(state: GameState, legacy: GameConfig, next: GameConfig): LuckMigrationResult {
  if (state.configId !== legacy.key) return { ok: false, detail: `存档配置 ${state.configId} 不是旧配置 ${legacy.key}` };
  if (!next.migratesFrom.includes(legacy.key)) return { ok: false, detail: `当前配置 ${next.key} 未声明可从 ${legacy.key} 迁移` };
  if (legacy.upgrades === null || next.upgrades === null) return { ok: false, detail: 'G-LUCK 迁移只适用于两侧都是机台分账的配置' };
  if (legacy.shop === null || next.shop === null) return { ok: false, detail: 'G-LUCK 迁移只适用于两侧都有目录收购的配置' };
  if (state.flags.luckRuleMigration !== null) return { ok: false, detail: '存档已有 G-LUCK 迁移记录' };
  if (legacy.machine.specialsEnabled) return { ok: false, detail: '旧配置不应已开启特殊奖' };
  if (!next.machine.specialsEnabled || next.machine.luck === null) return { ok: false, detail: '目标配置没有开启 G-LUCK 赠送表' };
  if (!sameJson(gameplay(legacy), gameplay(comparisonTarget(legacy, next)))) return { ok: false, detail: '两配置除机台格位/权重/特殊奖外的游戏数据不同，无法无损迁移' };

  const record: LuckRuleMigration = {
    fromConfigId: legacy.key,
    toConfigId: next.key,
    atSeq: state.seq,
    fromSpecialsEnabled: false,
    toSpecialsEnabled: true,
  };
  return { ok: true, state: { ...state, configId: next.key, flags: { ...state.flags, luckRuleMigration: record } } };
}
