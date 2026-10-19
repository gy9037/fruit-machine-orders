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
  | 'E_NOT_IMPLEMENTED'
  // 机台与回收（T2）
  /** 开奖逻辑段内（pendingSpin 存在）不允许的命令。 */
  | 'E_PENDING_SPIN'
  | 'E_NO_PENDING_SPIN'
  /** CompleteSpin 的 spinId 与当前 pendingSpin 不一致。 */
  | 'E_SPIN_MISMATCH'
  /** 未知图案、押分为负／小数／越界。 */
  | 'E_INVALID_BET'
  /** 全部未押时启动。 */
  | 'E_NO_BET'
  /** 可用资金（cash − frozen）不足本局费用。 */
  | 'E_INSUFFICIENT_FUNDS'
  | 'E_INSUFFICIENT_FRUIT'
  | 'E_NO_REMAINDER'
  /** NORMAL_RECYCLE_ENABLED 关闭。 */
  | 'E_RECYCLE_DISABLED'
  /** 存档配置版本与当前配置不一致，或配置启用了 M1 不支持的特殊奖。 */
  | 'E_CONFIG_MISMATCH'
  /** 未完成的搜箱会话期间禁止启动／编辑下注。 */
  | 'E_BOX_ACTIVE'
  // 订单（T3）
  | 'E_ORDER_NOT_FOUND'
  /** 接取／拒绝的订单不在待接池（含已接、终态）。 */
  | 'E_ORDER_NOT_OFFERED'
  /** 交付／取消的订单不在履约中（含终态、已到截止）。 */
  | 'E_ORDER_NOT_ACTIVE'
  /** 履约中订单已达 ORDER_ACTIVE_CAP。 */
  | 'E_ORDER_ACTIVE_CAP'
  /** 一次交齐校验失败：任一需求不足。 */
  | 'E_ORDER_INSUFFICIENT';
