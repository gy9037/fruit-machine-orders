// 存档结构迁移（docs/plan/06-tech.md §8.5）。MIGRATIONS[n] 把 schemaVersion n 的 payload 迁移到 n+1，纯函数。
// 加载时在副本上顺序执行；缺少任一步骤即失败并保留原档。高于当前版本的存档拒载，不降级。
// v1→v2 只补标记，不补发钱、教程件或其他资产。历史箱来源保持原样。
// v2→v3 只补客户空板、客户／来访计数器与订单来源 public/null；不追认客户或熟客、不补发资源、不重抽 RNG。
// v3→v4 补客户流程启动标记、派生访客流 RNG、来访调度计时与候选身份；旧待接待来访结束为 dismissed，不追认。

import { deriveRng, isRngState, SCHEMA_VERSION, VISITOR_RNG_LABEL } from '../domain';

export type Migration = (raw: unknown) => unknown;
export type MigrationTable = Readonly<Record<number, Migration>>;

const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

export const MIGRATIONS: MigrationTable = {
  1: (raw) => {
    if (!isObject(raw) || !isObject(raw.flags)) throw new Error('v1 flags 缺失或无效');
    const slots = isObject(raw.machine) && isObject(raw.machine.slots) ? raw.machine.slots : {};
    return {
      ...raw,
      schemaVersion: 2,
      flags: { ...raw.flags, dailyIncomeDate: null, tutorialItemId: null, firstUpgradeCompleted: Object.values(slots).some((id) => typeof id === 'string') },
    };
  },
  2: (raw) => {
    if (!isObject(raw) || !isObject(raw.orders) || !isObject(raw.orders.byId)) throw new Error('v2 orders 缺失或无效');
    if (!isObject(raw.counters)) throw new Error('v2 counters 缺失或无效');
    const byId: Record<string, unknown> = {};
    for (const [id, order] of Object.entries(raw.orders.byId)) {
      if (!isObject(order)) throw new Error(`v2 订单 ${id} 缺失或无效`);
      // 旧合同保持需求、金额与终态；来源一律视为公开，不随机重新归属。
      byId[id] = { ...order, sourceKind: 'public', customerId: null };
    }
    return {
      ...raw,
      schemaVersion: 3,
      orders: { ...raw.orders, byId },
      customers: { byId: {}, visits: {}, activeVisitId: null },
      counters: { ...raw.counters, customer: 0, visit: 0 },
    };
  },
  3: (raw) => {
    if (!isObject(raw) || !isObject(raw.customers)) throw new Error('v3 customers 缺失或无效');
    if (!isObject(raw.customers.byId) || !isObject(raw.customers.visits)) throw new Error('v3 客户板缺失或无效');
    if (!isObject(raw.timers)) throw new Error('v3 timers 缺失或无效');
    if (!isRngState(raw.rng)) throw new Error('v3 rng 缺失或无效');
    const byId: Record<string, unknown> = {};
    for (const [id, customer] of Object.entries(raw.customers.byId)) {
      if (!isObject(customer)) throw new Error(`v3 客户 ${id} 缺失或无效`);
      // 旧档没有候选身份，不追认到 8 位候选；保持记录但不参与来访调度。
      byId[id] = { ...customer, name: '街坊', candidateKey: null, cooldownUntilMs: 0 };
    }
    const visits: Record<string, unknown> = {};
    for (const [id, visit] of Object.entries(raw.customers.visits)) {
      if (!isObject(visit)) throw new Error(`v3 来访 ${id} 缺失或无效`);
      // v3 的待接待来访不追认：结束为 dismissed，保留历史但需要重新启动流程。
      visits[id] = visit.status === 'waiting' ? { ...visit, status: 'ended', remainingMs: null, endReason: 'dismissed' } : visit;
    }
    return {
      ...raw,
      schemaVersion: 4,
      customers: {
        ...raw.customers,
        started: false,
        rng: { visitor: deriveRng(raw.rng, VISITOR_RNG_LABEL) },
        nextVisitAtMs: 0,
        byId,
        visits,
        activeVisitId: null,
      },
      timers: { ...raw.timers, visitElapsedMs: 0 },
    };
  },
};

export const CURRENT_SCHEMA_VERSION = SCHEMA_VERSION;

export type MigrationResult = { ok: true; value: unknown; steps: number } | { ok: false; detail: string };

export function migratePayload(raw: unknown, from: number, to: number, table: MigrationTable = MIGRATIONS): MigrationResult {
  if (!Number.isSafeInteger(from) || from < 1) return { ok: false, detail: `schemaVersion ${String(from)} 无效` };
  if (from > to) return { ok: false, detail: `schemaVersion ${from} 高于当前 ${to}` };
  let value: unknown = structuredClone(raw);
  for (let v = from; v < to; v++) {
    const step = table[v];
    if (step === undefined) return { ok: false, detail: `缺少 v${v}→v${v + 1} 迁移` };
    try {
      value = step(value);
    } catch (e) {
      return { ok: false, detail: `v${v}→v${v + 1} 迁移失败：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  return { ok: true, value, steps: to - from };
}
