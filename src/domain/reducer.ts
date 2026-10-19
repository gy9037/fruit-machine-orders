// 唯一写入口 apply(state, cmd, ctx)：纯函数，不读时间、随机源或存储（docs/plan/06-tech.md §4）。
// T0 只实现命令身份校验与 Noop／Debug；玩法命令自 T1 起加入。

import { commandId, paramsHash } from './commands';
import type { Command } from './commands';
import type { GameConfig } from './config';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import { PROCESSED_COMMANDS_CAP } from './types';
import type { GameState } from './types';

export interface ApplyContext {
  config: GameConfig;
}

export type ApplyResult =
  | { ok: true; state: GameState; events: DomainEvent[] }
  | { ok: false; reason: RejectReason; detail?: string };

function reject(reason: RejectReason, detail?: string): ApplyResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

/** 接受命令后的公共记账：序号、命令表、统计。 */
function accept(state: GameState, cmd: Command): GameState {
  const processed = [
    ...state.processedCommands,
    {
      commandId: commandId(cmd.meta),
      type: cmd.type,
      seq: cmd.meta.seq,
      paramsHash: paramsHash(cmd),
      resultCode: 'ok' as const,
    },
  ];
  return {
    ...state,
    seq: state.seq + 1,
    lastCommandSeq: cmd.meta.seq,
    processedCommands: processed.slice(-PROCESSED_COMMANDS_CAP),
    stats: { ...state.stats, commandsApplied: state.stats.commandsApplied + 1 },
  };
}

export function apply(state: GameState, cmd: Command, _ctx: ApplyContext): ApplyResult {
  const { meta } = cmd;
  if (meta.sessionId !== state.sessionId) return reject('E_WRONG_SESSION');
  if (!Number.isSafeInteger(meta.seq) || meta.seq < 0) return reject('E_INVALID_SEQ', String(meta.seq));
  // T1 在应用层补充同 ID 重放返回原结果；领域层对已用或更旧的序号一律拒绝。
  if (meta.seq <= state.lastCommandSeq) return reject('E_EXPIRED_COMMAND', commandId(meta));

  switch (cmd.type) {
    case 'Noop': {
      const next = accept(state, cmd);
      return { ok: true, state: next, events: [{ type: 'NoopApplied', seq: next.seq }] };
    }
    case 'Debug': {
      if (typeof cmd.note !== 'string') return reject('E_INVALID_PARAMS', 'note');
      const next = { ...accept(state, cmd), flags: { ...state.flags, debugTainted: true } };
      return { ok: true, state: next, events: [{ type: 'DebugNoted', seq: next.seq, note: cmd.note }] };
    }
    default: {
      // 来自导入或外部输入的未知命令；类型层面不可达。
      const unknownType = (cmd as { type?: unknown }).type;
      return reject('E_UNKNOWN_COMMAND', String(unknownType));
    }
  }
}
