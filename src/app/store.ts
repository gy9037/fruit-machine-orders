// 应用层 Store 骨架：apply → 候选状态 → 持久化提交 → 发布（docs/plan/06-tech.md §4.2）。
// T5 接入双槽存档与 unknown 核对；T1 补命令序号分配与同 ID 重放。

import { apply } from '../domain';
import type { ApplyResult, Command, DomainEvent, GameConfig, GameState } from '../domain';

export type PersistOutcome = 'committed' | 'rejected' | 'unknown';

export type DispatchResult =
  | ApplyResult
  | { ok: false; reason: 'E_PERSIST_REJECTED' | 'E_PERSIST_UNKNOWN'; detail?: string };

export type Listener = (state: GameState, events: DomainEvent[]) => void;

export interface Store {
  getState(): Readonly<GameState>;
  dispatch(cmd: Command): DispatchResult;
  subscribe(fn: Listener): () => void;
}

export interface StoreOptions {
  initial: GameState;
  config: GameConfig;
  /** 默认只在内存中提交。 */
  persist?: (candidate: GameState) => PersistOutcome;
}

export function createStore({ initial, config, persist = () => 'committed' }: StoreOptions): Store {
  let state = initial;
  const listeners = new Set<Listener>();

  return {
    getState: () => state,
    dispatch(cmd) {
      const result = apply(state, cmd, { config });
      if (!result.ok) return result;
      const outcome = persist(result.state);
      if (outcome === 'rejected') return { ok: false, reason: 'E_PERSIST_REJECTED' };
      if (outcome === 'unknown') return { ok: false, reason: 'E_PERSIST_UNKNOWN' };
      state = result.state;
      for (const fn of listeners) fn(state, result.events);
      return result;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
