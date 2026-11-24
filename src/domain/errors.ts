// 命令拒绝原因。拒绝不修改状态（docs/plan/06-tech.md §4.1 第 5 条）。

export type RejectReason =
  | 'E_TASK_NOT_READY'
  | 'E_TASK_ALREADY_CLAIMED'
  | 'E_TASK_DATE_ROLLBACK'
  | 'E_FIRST_REPAIR_REQUIRED'
  | 'E_REPAIR_UNAVAILABLE'
  | 'E_REPAIR_RECEIPT_CHANGED'
  | 'E_PENDING_CALIBRATION'
  | 'E_WRONG_SESSION'
  | 'E_INVALID_SEQ'
  | 'E_EXPIRED_COMMAND'
  /** 同一 commandId 换了参数。 */
  | 'E_COMMAND_ID_CONFLICT'
  | 'E_UNKNOWN_COMMAND'
  /**
   * 共用记账容量耗尽（#121）：state.seq、commandsApplied／commandsRejected 或命令身份再 +1 将越出安全整数。
   * 不记录、不消耗身份、不提交任何状态；同 ID 再试仍是一次新的容量检查。
   */
  | 'E_COUNTER_EXHAUSTED'
  | 'E_INVALID_PARAMS'
  | 'E_DAILY_INCOME_ALREADY_GRANTED'
  | 'E_DAILY_INCOME_DATE_PASSED'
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
  | 'E_ORDER_INSUFFICIENT'
  // 箱子、出售与组件（T4）
  /** 没有对应的搜箱会话（CollectBox 无箱或 boxId 不符）。 */
  | 'E_NO_BOX'
  /** 抽出的内容无法按确定排列放入箱格（配置错误）；不扣钱、不重抽。 */
  | 'E_BOX_LAYOUT'
  | 'E_ITEM_NOT_FOUND'
  /** 实例在箱内，须等整箱入库。 */
  | 'E_ITEM_IN_BOX'
  /** 实例已安装，须先卸下。 */
  | 'E_ITEM_INSTALLED'
  | 'E_NOT_COMPONENT'
  | 'E_INVALID_SLOT'
  | 'E_SLOT_EMPTY'
  /** 同一组件定义已装在其他槽（COMPONENT_DUPLICATE_STACK=false）。 */
  | 'E_COMPONENT_DUPLICATE'
  /** 合成费用／奖励系数超出 COMPONENT_COST_BP_BOUNDS／COMPONENT_YIELD_BP_BOUNDS。 */
  | 'E_COMPONENT_BOUNDS'
  /** 最终组合下某图案某档单押 RTP 超过 COMPONENT_RTP_CAP。 */
  | 'E_RTP_CAP'
  // 机台分账与组件升级（#120）
  /** 机台可押整数分不足本局押分合计；先投币。 */
  | 'E_INSUFFICIENT_CREDITS'
  /** 机台没有可退的整分币（只剩不足 0.01 币尾数或为空）。 */
  | 'E_CREDIT_EMPTY'
  /** 同一互斥族已装一件（如旧版与新版节能）。 */
  | 'E_COMPONENT_FAMILY'
  /** 该组件没有下一条升级边（已到最高级，或旧版组件只能转换）。 */
  | 'E_UPGRADE_UNAVAILABLE'
  /** 选中的材料实例与配方不符（种类、数量、重复、不在仓库）。 */
  | 'E_UPGRADE_MATERIALS'
  /** 该组件不是可转换的旧版组件。 */
  | 'E_NOT_LEGACY'
  // 店铺周期收购（#115）
  /** 目录版关闭旧 100% 常驻出售（SellItem）；物品经本轮收购清单或低价兜售（#117）出售。 */
  | 'E_ITEM_CHANNEL_CLOSED'
  /** 确认时的收购轮次已刷新；报价与额度以新清单为准，须重新确认。 */
  | 'E_BUYBACK_ROUND_CHANGED'
  /** 该品种不在本轮收购清单。 */
  | 'E_BUYBACK_NOT_LISTED'
  /** 超过本轮该品种剩余额度。 */
  | 'E_BUYBACK_QUOTA'
  // R4 A 简单校准（T5）
  /** 有履约中订单或冻结未结，须先交付／取消／到期。 */
  | 'E_RECOVERY_BLOCKED'
  /** 冷却未结束（有效经营时间）。 */
  | 'E_RECOVERY_COOLDOWN'
  /** 可用资金 + 可清算资产已达阈值；先普通回收或继续经营。 */
  | 'E_RECOVERY_NOT_NEEDED'
  // 客户来访（v0.6 2a）
  /** 配置未开启 features.customerFlow。 */
  | 'E_CUSTOMER_FLOW_DISABLED'
  /** 当前没有待接待来访。 */
  | 'E_NO_VISIT'
  /** 引用的来访已结束，不能继续了解偏好、赠送、推介或送客。 */
  | 'E_VISIT_ENDED'
  // 客户转化（v0.6 2b）
  /** 赠送需要 1 枚实际整果；水果数量不足。尾数不能用于品尝。 */
  | 'E_INSUFFICIENT_STOCK'
  /** 未入群客户转化前，已入群人数已达 config.customers.capacity。 */
  | 'E_CUSTOMER_CAP';
