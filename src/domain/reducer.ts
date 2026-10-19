// 唯一写入口 apply(state, cmd, ctx)：纯函数，不读时间、随机源或存储（docs/plan/06-tech.md §4）。
// 命令身份校验在前（stage:'identity'，不消耗序号）；通过后的规则拒绝（stage:'rule'）由 Store 调用
// recordRejection 生成“消耗序号 + 记录拒绝”的候选状态并持久化。同 ID 重放由 Store 在 apply 之前处理。

import { COMMAND_TYPES, commandId, paramsHash } from './commands';
import type { Command } from './commands';
import type { GameConfig } from './config';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import { PROCESSED_COMMANDS_CAP } from './types';
import type { GameState, ProcessedCommand } from './types';

export interface ApplyContext {
  config: GameConfig;
}

export type RejectStage = 'identity' | 'rule';

export type ApplyResult =
  | { ok: true; state: GameState; events: DomainEvent[] }
  | { ok: false; reason: RejectReason; stage: RejectStage; detail?: string };

function reject(stage: RejectStage, reason: RejectReason, detail?: string): ApplyResult {
  return detail === undefined ? { ok: false, reason, stage } : { ok: false, reason, stage, detail };
}

/** 命令身份：sessionId 一致、seq 为非负安全整数且大于 lastCommandSeq。 */
export function checkCommandIdentity(state: GameState, cmd: Command): ApplyResult | null {
  const { meta } = cmd;
  if (meta.sessionId !== state.sessionId) return reject('identity', 'E_WRONG_SESSION');
  if (!Number.isSafeInteger(meta.seq) || meta.seq < 0) return reject('identity', 'E_INVALID_SEQ', String(meta.seq));
  // 已用或更旧的序号：Store 先查 processedCommands 处理重放；到这里说明已淘汰或从未执行，绝不重新执行。
  if (meta.seq <= state.lastCommandSeq) return reject('identity', 'E_EXPIRED_COMMAND', commandId(meta));
  return null;
}

/** 写入命令表并消耗序号；表按 PROCESSED_COMMANDS_CAP 截断最旧记录。 */
function consume(state: GameState, cmd: Command, record: Pick<ProcessedCommand, 'resultCode' | 'rejectReason'>): GameState {
  const entry: ProcessedCommand = {
    commandId: commandId(cmd.meta),
    type: String(cmd.type),
    seq: cmd.meta.seq,
    paramsHash: paramsHash(cmd),
    resultCode: record.resultCode,
    resultRef: null,
    rejectReason: record.rejectReason,
  };
  return {
    ...state,
    seq: state.seq + 1,
    lastCommandSeq: cmd.meta.seq,
    processedCommands: [...state.processedCommands, entry].slice(-PROCESSED_COMMANDS_CAP),
  };
}

function accept(state: GameState, cmd: Command): GameState {
  const next = consume(state, cmd, { resultCode: 'ok', rejectReason: null });
  return { ...next, stats: { ...next.stats, commandsApplied: next.stats.commandsApplied + 1 } };
}

/**
 * 规则拒绝的持久化记录：消耗序号、写入 resultCode:'rejected'，其他状态不变。
 * 纯函数；只对已通过身份校验的命令调用。
 */
export function recordRejection(state: GameState, cmd: Command, reason: RejectReason): { state: GameState; events: DomainEvent[] } {
  const next = consume(state, cmd, { resultCode: 'rejected', rejectReason: reason });
  const recorded = { ...next, stats: { ...next.stats, commandsRejected: next.stats.commandsRejected + 1 } };
  return { state: recorded, events: [{ type: 'CommandRejected', seq: recorded.seq, commandType: String(cmd.type), reason }] };
}

export function apply(state: GameState, cmd: Command, _ctx: ApplyContext): ApplyResult {
  const identity = checkCommandIdentity(state, cmd);
  if (identity !== null) return identity;

  switch (cmd.type) {
    case 'Noop': {
      const next = accept(state, cmd);
      return { ok: true, state: next, events: [{ type: 'NoopApplied', seq: next.seq }] };
    }
    case 'Debug': {
      if (typeof cmd.note !== 'string') return reject('rule', 'E_INVALID_PARAMS', 'note');
      const next = { ...accept(state, cmd), flags: { ...state.flags, debugTainted: true } };
      return { ok: true, state: next, events: [{ type: 'DebugNoted', seq: next.seq, note: cmd.note }] };
    }
    default: {
      // 来自导入或外部输入的命令类型；已定义但未实现的玩法命令与未知类型分开报告。
      const type = (cmd as { type?: unknown }).type;
      if (COMMAND_TYPES.some((t) => t === type)) return reject('rule', 'E_NOT_IMPLEMENTED', String(type));
      return reject('rule', 'E_UNKNOWN_COMMAND', String(type));
    }
  }
}
