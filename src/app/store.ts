// 应用层 Store：幂等查表 → apply → 候选状态 → 持久化提交 → 发布（docs/plan/06-tech.md §4.2、§4.3）。
// apply 保持纯函数；Store 负责序号分配、同 ID 重放、规则拒绝记录与持久化。T5 接入双槽存档与 unknown 核对。

import { apply, checkInvariants, commandId, paramsHash, recordRejection } from '../domain';
import type { Command, CommandMeta, DomainEvent, GameConfig, GameState, RejectReason } from '../domain';

export type PersistOutcome = 'committed' | 'rejected' | 'unknown';

export type StoreFailure = 'E_PERSIST_REJECTED' | 'E_PERSIST_UNKNOWN' | 'E_RESULT_UNKNOWN';

export type DispatchResult =
  | {
      ok: true;
      state: GameState;
      events: DomainEvent[];
      /** true：同 ID 同参数的重放，返回当前状态，不重新执行、不发布事件。 */
      replayed: boolean;
    }
  | {
      ok: false;
      reason: RejectReason | StoreFailure;
      detail?: string;
      replayed: boolean;
      /** true：拒绝已作为命令记录提交（消耗序号）；同 ID 重试将返回同一拒绝。 */
      recorded: boolean;
    };

export type Listener = (state: GameState, events: DomainEvent[]) => void;

export interface Store {
  getState(): Readonly<GameState>;
  /** 分配下一条命令身份；连续分配不重复，跨刷新从 lastCommandSeq + 1 继续。 */
  nextMeta(): CommandMeta;
  dispatch(cmd: Command): DispatchResult;
  subscribe(fn: Listener): () => void;
}

export interface StoreOptions {
  initial: GameState;
  config: GameConfig;
  /** 默认只在内存中提交。抛错视为结果未知。 */
  persist?: (candidate: GameState) => PersistOutcome;
  /** 开发／测试：每个候选状态提交前做完整不变量断言，失败抛错。 */
  assertInvariants?: boolean;
}

function fail(
  reason: RejectReason | StoreFailure,
  extra: { detail?: string | undefined; replayed?: boolean; recorded?: boolean } = {},
): DispatchResult {
  const base = { ok: false as const, reason, replayed: extra.replayed ?? false, recorded: extra.recorded ?? false };
  return extra.detail === undefined ? base : { ...base, detail: extra.detail };
}

export function createStore({ initial, config, persist = () => 'committed', assertInvariants = false }: StoreOptions): Store {
  let state = initial;
  let allocated = initial.lastCommandSeq;
  const listeners = new Set<Listener>();

  function commit(candidate: GameState, events: DomainEvent[]): StoreFailure | null {
    if (assertInvariants) {
      const violations = checkInvariants(candidate, config);
      if (violations.length > 0) throw new Error(`不变量失败：\n${violations.join('\n')}`);
    }
    let outcome: PersistOutcome;
    try {
      outcome = persist(candidate);
    } catch {
      outcome = 'unknown';
    }
    if (outcome === 'rejected') return 'E_PERSIST_REJECTED';
    if (outcome === 'unknown') return 'E_PERSIST_UNKNOWN';
    state = candidate;
    for (const fn of listeners) fn(state, events);
    return null;
  }

  return {
    getState: () => state,
    nextMeta() {
      allocated = Math.max(allocated, state.lastCommandSeq) + 1;
      return { sessionId: state.sessionId, seq: allocated };
    },
    dispatch(cmd) {
      if (cmd.meta.sessionId !== state.sessionId) return fail('E_WRONG_SESSION');

      // 1. 幂等查表：同 ID 同参数返回原结果；同 ID 异参拒绝。均不 apply、不耗 RNG、不持久化。
      const id = commandId(cmd.meta);
      const prior = state.processedCommands.find((p) => p.commandId === id);
      if (prior !== undefined) {
        if (prior.paramsHash !== paramsHash(cmd)) return fail('E_COMMAND_ID_CONFLICT', { detail: id });
        if (prior.resultCode === 'ok') return { ok: true, state, events: [], replayed: true };
        if (prior.resultCode === 'rejected' && prior.rejectReason !== null) {
          return fail(prior.rejectReason, { replayed: true, recorded: true });
        }
        return fail('E_RESULT_UNKNOWN', { detail: id, replayed: true });
      }

      // 2. 新命令：身份拒绝（含已淘汰的旧 ID → E_EXPIRED_COMMAND）不消耗序号、不持久化。
      const result = apply(state, cmd, { config });
      if (!result.ok) {
        if (result.stage === 'identity') return fail(result.reason, { detail: result.detail });
        // 3. 规则拒绝：消耗序号并把拒绝记录与状态一起提交。
        const rejected = recordRejection(state, cmd, result.reason);
        const failure = commit(rejected.state, rejected.events);
        if (failure !== null) return fail(failure);
        return fail(result.reason, { detail: result.detail, recorded: true });
      }

      const failure = commit(result.state, result.events);
      if (failure !== null) return fail(failure);
      return { ok: true, state: result.state, events: result.events, replayed: false };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
