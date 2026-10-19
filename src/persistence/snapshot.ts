// T1 最小快照持久化：整份 GameState JSON 写入单键。信封、校验和、双槽与迁移在 T5（docs/plan/06-tech.md §8）。

import type { GameState } from '../domain';
import type { StorageAdapter } from './storage';

export type SnapshotPersistOutcome = 'committed' | 'rejected';

/** 生成 Store 的 persist 回调：写入成功才算 committed；adapter 抛错由 Store 视为 unknown。 */
export function snapshotPersister(storage: StorageAdapter, key: string): (candidate: GameState) => SnapshotPersistOutcome {
  return (candidate) => (storage.write(key, JSON.stringify(candidate)).ok ? 'committed' : 'rejected');
}

/** 读取原始快照；未写入时为 null。调用方负责结构校验（T5 加入信封与迁移）。 */
export function readSnapshot(storage: StorageAdapter, key: string): unknown {
  const text = storage.read(key);
  return text === null ? null : (JSON.parse(text) as unknown);
}
