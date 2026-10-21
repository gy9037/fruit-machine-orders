// 存档结构迁移（docs/plan/06-tech.md §8.5）。MIGRATIONS[n] 把 schemaVersion n 的 payload 迁移到 n+1，纯函数。
// 加载时在副本上顺序执行；缺少任一步骤即失败并保留原档。高于当前版本的存档拒载，不降级。
// v1→v2 只补标记，不补发钱、教程件或其他资产。历史箱来源保持原样。

import { SCHEMA_VERSION } from '../domain';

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
