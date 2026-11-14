// 应用层 Store：幂等查表 → apply → 候选状态 → 持久化提交 → 发布（docs/plan/06-tech.md §4.2、§4.3）。
// apply 保持纯函数；Store 负责序号分配、同 ID 重放、规则拒绝记录与持久化。双槽存档、只读与 unknown 核对由 app/game.ts 接入。
// 持久化时机（06-tech §8.3）：玩家命令与规则拒绝立即保存；persistPolicy 返回 'defer' 的命令（定期 Tick）只更新内存并标记待保存，
// 由 flush() 定期／隐藏／关页时写入。延后写入只可能回退少量计时，不涉及资产变化。
// 提交前检查由调用方传入。不传则不查，和默认只在内存里提交一样。
// 传入时，立即保存和延迟保存都在改内存、写档之前检查。读不回的状态不提交、不标记待保存，也不会留到以后 flush。

import { advanceClock, apply, checkInvariants, commandId, paramsHash, recordRejection } from '../domain';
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
  /**
   * 分配下一条命令身份；连续分配不重复，跨刷新从 lastCommandSeq + 1 继续。
   * 下一序号越出安全整数时返回 null（#121：身份耗尽，不重复、不越界分配）；已分配的合法身份仍可提交。
   */
  nextMeta(): CommandMeta | null;
  dispatch(cmd: Command): DispatchResult;
  /** 内部计时推进：不占用玩家命令序号、不写命令表；保存时机由 advancePolicy 决定。 */
  advance(deltaMs: number, online: boolean): DispatchResult;
  subscribe(fn: Listener): () => void;
  /** 内存中有尚未写入的延后提交时为 true。 */
  isDirty(): boolean;
  /** 写入延后提交；无待保存内容返回 null。失败时保持 dirty。 */
  flush(): PersistOutcome | null;
}

export type PersistTiming = 'now' | 'defer';

export interface StoreOptions {
  initial: GameState;
  today?: () => string;
  config: GameConfig;
  /** 默认只在内存中提交。抛错视为结果未知。 */
  persist?: (candidate: GameState) => PersistOutcome;
  /** 开发／测试：每个候选状态提交前做完整不变量断言，失败抛错。 */
  assertInvariants?: boolean;
  /** 成功命令的保存时机；默认全部立即保存。 */
  persistPolicy?: (cmd: Command, events: DomainEvent[]) => PersistTiming;
  /** 内部计时推进的保存时机；默认立即保存。 */
  advancePolicy?: (events: DomainEvent[]) => PersistTiming;
  /** 只影响当前waiting访客的临时选择状态，订单/搜箱使用原时域。 */
  pausedVisitId?: () => string | null;
  /**
   * 提交前检查候选状态。不传则不查。
   * 正式运行传入读档用的 checkState：不通过则拒绝这条命令，内存和存档都保持原样。
   */
  commitCheck?: (
    candidate: Record<string, unknown>,
    config: GameConfig,
    sourceSchema?: number,
  ) => { ok: true } | { ok: false; detail: string };
}

function fail(
  reason: RejectReason | StoreFailure,
  extra: { detail?: string | undefined; replayed?: boolean; recorded?: boolean } = {},
): DispatchResult {
  const base = { ok: false as const, reason, replayed: extra.replayed ?? false, recorded: extra.recorded ?? false };
  return extra.detail === undefined ? base : { ...base, detail: extra.detail };
}

export function createStore({
  initial,
  config,
  persist = () => 'committed',
  assertInvariants = false,
  persistPolicy = () => 'now',
  advancePolicy = () => 'now',
  pausedVisitId = () => null,
  today,
  commitCheck,
}: StoreOptions): Store {
  let state = initial;
  let allocated = initial.lastCommandSeq;
  let dirty = false;
  const listeners = new Set<Listener>();

  function safePersist(candidate: GameState): PersistOutcome {
    try {
      return persist(candidate);
    } catch {
      return 'unknown';
    }
  }

  function commit(candidate: GameState, events: DomainEvent[], timing: PersistTiming = 'now'): StoreFailure | null {
    if (assertInvariants) {
      const violations = checkInvariants(candidate, config);
      if (violations.length > 0) throw new Error(`不变量失败：\n${violations.join('\n')}`);
    }
    if (commitCheck !== undefined) {
      const readable = commitCheck(candidate as unknown as Record<string, unknown>, config, candidate.schemaVersion);
      if (!readable.ok) {
        if (assertInvariants) throw new Error(`不变量失败：\n${readable.detail}`);
        return 'E_PERSIST_REJECTED';
      }
    }
    if (timing === 'now') {
      const outcome = safePersist(candidate);
      if (outcome === 'rejected') return 'E_PERSIST_REJECTED';
      if (outcome === 'unknown') return 'E_PERSIST_UNKNOWN';
    }
    dirty = timing === 'defer';
    state = candidate;
    for (const fn of listeners) fn(state, events);
    return null;
  }

  return {
    getState: () => state,
    nextMeta() {
      const seq = Math.max(allocated, state.lastCommandSeq) + 1;
      if (!Number.isSafeInteger(seq)) return null;
      allocated = seq;
      return { sessionId: state.sessionId, seq };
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

      // 2. 新命令：身份拒绝（含已淘汰的旧 ID → E_EXPIRED_COMMAND）与记账容量耗尽（#121）不消耗序号、不持久化、不发布。
      const date = today?.();
      const result = apply(state, cmd, { config, pausedVisitId: pausedVisitId(), ...(date === undefined ? {} : { today: date }) });
      if (!result.ok) {
        if (result.stage !== 'rule') return fail(result.reason, { detail: result.detail });
        // 3. 规则拒绝：消耗序号并把拒绝记录与状态一起提交。
        const rejected = recordRejection(state, cmd, result.reason, date, config);
        const failure = commit(rejected.state, rejected.events);
        if (failure !== null) return fail(failure);
        return fail(result.reason, { detail: result.detail, recorded: true });
      }

      const failure = commit(result.state, result.events, persistPolicy(cmd, result.events));
      if (failure !== null) return fail(failure);
      return { ok: true, state: result.state, events: result.events, replayed: false };
    },
    advance(deltaMs, online) {
      const result = advanceClock(state, deltaMs, online, { config, pausedVisitId: pausedVisitId(), ...(today ? { today: today() } : {}) });
      if (!result.ok) return fail(result.reason, { detail: result.detail });
      const failure = commit(result.state, result.events, advancePolicy(result.events));
      if (failure !== null) return fail(failure);
      return { ok: true, state: result.state, events: result.events, replayed: false };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    isDirty: () => dirty,
    flush() {
      if (!dirty) return null;
      const outcome = safePersist(state);
      if (outcome === 'committed') dirty = false;
      return outcome;
    },
  };
}
