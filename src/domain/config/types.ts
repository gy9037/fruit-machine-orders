// 配置类型骨架。T0 只保留扁平 params 与校验结果；
// T1 按 docs/plan/06-tech.md §5.7 增加 params → GameConfig 的适配器与来源检查。

/** 必须存在且为非负整数的标量参数（金额为最小单位，时长为秒，比例为万分比）。 */
export const INTEGER_PARAM_KEYS = [
  'MIN_BET',
  'MAX_BET_PER_SYMBOL',
  'BET_COIN_MINOR',
  'MONEY_SCALE',
  'START_CASH',
  'SCORE_VALUE_MINOR',
  'ORDER_POOL_CAP',
  'ORDER_INITIAL_COUNT',
  'ORDER_REFILL_SECONDS',
  'ORDER_REFILL_COUNT',
  'ORDER_ACTIVE_CAP',
  'ORDER_OFFLINE_REFILL_CAP',
  'ORDER_CANCEL_FORFEIT_BP',
  'ORDER_ACCEPT_RESERVE',
  'BOX_OPEN_SECONDS',
  'COMPONENT_SLOTS',
  'COMPONENT_INSTALL_FEE',
  'RECOVERY_THRESHOLD',
  'RECOVERY_TARGET',
  'RECOVERY_COOLDOWN_SECONDS',
  'RECOVERY_WITHHOLD_BP',
] as const;

/** 必须存在的结构化参数；T0 只校验其中的金额／权重为非负整数，完整结构校验留给 T1。 */
export const STRUCTURED_PARAM_KEYS = [
  'FRUIT_PRICES',
  'SYMBOL_FRUIT_MAP',
  'REWARD_REMAINDER_POLICY',
  'SLOT_TABLE',
  'PROFILE_TABLE',
  'DEFAULT_PROFILE',
  'SPECIAL_AWARDS_ENABLED',
  'ORDER_TIERS',
  'ORDER_TIMER_PAUSE_CONTEXTS',
  'REFILL_TIMER_PAUSE_CONTEXTS',
  'BOX_TYPES',
  'QUALITY_TABLE',
  'COMPONENTS',
  'COMPONENT_DUPLICATE_STACK',
  'COMPONENT_RTP_CAP',
  'COMPONENT_COST_BP_BOUNDS',
  'COMPONENT_YIELD_BP_BOUNDS',
  'RECOVERY_BLOCK_SPENDING',
  'RECOVERY_INCLUDE_INSTALLED',
  'NORMAL_RECYCLE_ENABLED',
  'WAREHOUSE_CAP',
] as const;

export type IntegerParamKey = (typeof INTEGER_PARAM_KEYS)[number];
export type StructuredParamKey = (typeof STRUCTURED_PARAM_KEYS)[number];

export type ConfigParams = Readonly<Record<IntegerParamKey, number> & Record<StructuredParamKey, unknown>>;

export interface GameConfig {
  /** 配置 id + 版本，写入 GameState.configId，如 "m1@m1-economy-1"。 */
  id: string;
  /** 样例配置（非正式 M1 配置）时为 true。 */
  isSample: boolean;
  params: ConfigParams;
}

export type ConfigLoadResult = { ok: true; config: GameConfig } | { ok: false; errors: string[] };
