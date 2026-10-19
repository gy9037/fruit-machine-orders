// 存档结构迁移（docs/plan/06-tech.md §8.5）。MIGRATIONS[n] 把 schemaVersion n 的 payload 迁移到 n+1，纯函数。
// 加载时在副本上顺序执行；缺少任一步骤即失败并保留原档。高于当前版本的存档拒载，不降级。
// v1 为首个持久化版本，暂无迁移步骤；新增结构变更时在此登记并在 tests/fixtures/saves/ 保留样本。

import { SCHEMA_VERSION } from '../domain';

export type Migration = (raw: unknown) => unknown;
export type MigrationTable = Readonly<Record<number, Migration>>;

export const MIGRATIONS: MigrationTable = {};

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
