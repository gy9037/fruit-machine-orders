// 领域事件：只用于表现与日志，不参与状态推导（docs/plan/06-tech.md §4.4）。T2 起随玩法扩展。

import type { RejectReason } from './errors';

export type DomainEvent =
  | { type: 'NoopApplied'; seq: number }
  | { type: 'DebugNoted'; seq: number; note: string }
  | { type: 'CommandRejected'; seq: number; commandType: string; reason: RejectReason };
