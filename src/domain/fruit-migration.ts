// 旧配置存档 → 四果规则（#103；父任务 #83 已批准第 1 项）。纯函数：输入必须是已按旧配置通过结构与不变量校验的状态。
// 只做合同列明的三件事：含退役水果需求的待接／履约单免罚撤销（履约单释放实际冻结一次）、已有候选客户偏好同步、
// configId 换到新配置。现金、整果、尾数、物品、组件槽、开奖快照（含 pendingSpin）、订单历史、客户证据、
// 统计、RNG 与序号全部原样；不重抽、不重算、不补发。

import { producedFruitIds } from './config';
import type { GameConfig } from './config';
import { addLedger } from './machine';
import type { FruitRuleMigration, GameState, Order, PreferenceUpdate } from './types';

export type FruitMigrationResult = { ok: true; state: GameState } | { ok: false; detail: string };

/** 订单是否需要新配置不再产出的水果（只保留兼容定义的历史水果）。 */
export function needsRetiredFruit(order: Order, config: GameConfig): boolean {
  const produced = producedFruitIds(config);
  return order.demands.some((d) => d.kind === 'fruit' && !produced.has(d.fruitId));
}

export function migrateFruitRules(state: GameState, legacy: GameConfig, next: GameConfig): FruitMigrationResult {
  if (state.configId !== legacy.key) return { ok: false, detail: `存档配置 ${state.configId} 不是旧配置 ${legacy.key}` };
  if (!next.migratesFrom.includes(legacy.key)) return { ok: false, detail: `当前配置 ${next.key} 未声明可从 ${legacy.key} 迁移` };
  if (state.flags.fruitRuleMigration !== null) return { ok: false, detail: '存档已有四果迁移记录却仍是旧配置' };
  // 兼容前提：旧档引用的水果、物品、模板与图案在新配置中仍有定义（价格不变），否则不能无损保留。
  for (const f of legacy.fruits) {
    const kept = next.fruits.find((n) => n.id === f.id);
    if (kept === undefined || kept.priceMinor !== f.priceMinor) return { ok: false, detail: `水果 ${f.id} 未以原价保留` };
  }

  const withdrawnOrders: Order[] = [];
  const byId = { ...state.orders.byId };
  let releasedFrozen = 0;
  let ledgered: GameState = state;
  for (const list of ['offered', 'active'] as const) {
    for (const id of state.orders[list]) {
      const order = state.orders.byId[id];
      if (order === undefined || !needsRetiredFruit(order, next)) continue;
      withdrawnOrders.push(order);
      delete byId[id];
      if (list === 'active') {
        releasedFrozen += order.frozenAmount;
        // 只搬移冻结：delta 0，与正常交付／部分罚没的 unfreeze 口径一致。
        ledgered = addLedger(ledgered, state.seq, 0, 'unfreeze', order.id);
      }
    }
  }
  const withdrawn = new Set(withdrawnOrders.map((o) => o.id));

  const preferenceUpdates: PreferenceUpdate[] = [];
  const customers = { ...state.customers.byId };
  for (const customer of Object.values(state.customers.byId)) {
    if (customer.candidateKey === null) continue;
    const candidate = next.customers.candidates.find((c) => c.key === customer.candidateKey);
    if (candidate === undefined) return { ok: false, detail: `客户 ${customer.id} 的候选 ${customer.candidateKey} 不在新配置中` };
    if (candidate.preferenceFruitId === customer.preference.fruitId) continue;
    preferenceUpdates.push({
      customerId: customer.id,
      candidateKey: customer.candidateKey,
      from: customer.preference.fruitId,
      to: candidate.preferenceFruitId,
      discovered: customer.preference.discovered,
    });
    // 只换水果；发现状态与发现来访、入群、履约证据不动。
    customers[customer.id] = { ...customer, preference: { ...customer.preference, fruitId: candidate.preferenceFruitId } };
  }

  const record: FruitRuleMigration = {
    fromConfigId: legacy.key,
    toConfigId: next.key,
    atSeq: state.seq,
    releasedFrozen,
    withdrawnOrders,
    preferenceUpdates,
  };
  return {
    ok: true,
    state: {
      ...ledgered,
      configId: next.key,
      wallet: { ...state.wallet, frozen: state.wallet.frozen - releasedFrozen },
      orders: {
        ...state.orders,
        offered: state.orders.offered.filter((id) => !withdrawn.has(id)),
        active: state.orders.active.filter((id) => !withdrawn.has(id)),
        byId,
      },
      customers: { ...state.customers, byId: customers },
      flags: { ...state.flags, fruitRuleMigration: record },
    },
  };
}
