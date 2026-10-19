// 命令拒绝原因。拒绝不修改状态（docs/plan/06-tech.md §4.1 第 5 条）。

export type RejectReason =
  | 'E_WRONG_SESSION'
  | 'E_INVALID_SEQ'
  | 'E_EXPIRED_COMMAND'
  | 'E_UNKNOWN_COMMAND'
  | 'E_INVALID_PARAMS';
