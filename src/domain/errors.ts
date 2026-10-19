// 命令拒绝原因。拒绝不修改状态（docs/plan/06-tech.md §4.1 第 5 条）。

export type RejectReason =
  | 'E_WRONG_SESSION'
  | 'E_INVALID_SEQ'
  | 'E_EXPIRED_COMMAND'
  /** 同一 commandId 换了参数。 */
  | 'E_COMMAND_ID_CONFLICT'
  | 'E_UNKNOWN_COMMAND'
  | 'E_INVALID_PARAMS'
  /** 命令类型已定义，玩法在后续任务（T2—T5）实现。 */
  | 'E_NOT_IMPLEMENTED';
