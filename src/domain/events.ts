// 领域事件：只用于表现与日志，不参与状态推导（docs/plan/06-tech.md §4.4）。

export type DomainEvent =
  | { type: 'NoopApplied'; seq: number }
  | { type: 'DebugNoted'; seq: number; note: string };
