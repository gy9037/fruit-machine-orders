// 配置类型：扁平 params 经 adapter 转为嵌套 GameConfig（docs/plan/06-tech.md §5.7）。
// 持久化只用英文稳定 ID；中文 label 只用于显示。比例统一为 Ratio，时长为毫秒，金额为最小单位。

import type { Ratio } from '../math';
import type { FruitId } from '../types';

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

/** 图案奖励映射：旧配置为 SYMBOL_FRUIT_MAP（单果），m1-economy-2 起为 SYMBOL_REWARD_MAP（有序水果列表），二者恰好其一。 */
export const SYMBOL_MAP_KEYS = ['SYMBOL_FRUIT_MAP', 'SYMBOL_REWARD_MAP'] as const;

/** 必须存在的结构化参数。 */
export const STRUCTURED_PARAM_KEYS = [
  'FRUIT_PRICES',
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
  'CUSTOMER_FLOW_ENABLED',
  'CUSTOMERS',
] as const;

export type IntegerParamKey = (typeof INTEGER_PARAM_KEYS)[number];
export type StructuredParamKey = (typeof STRUCTURED_PARAM_KEYS)[number];

export interface SymbolDef {
  id: string;
  /**
   * 奖励水果，按余数分配顺序排列。单果图案为一项；果篮把本局新增价值等分给各项，
   * 不能整除时余数按此顺序各补 1 个最小单位（#103）。
   */
  fruits: string[];
}

export interface CellDef {
  /** 外圈格位序号 0..23，PendingSpin.stops 引用此序号。 */
  index: number;
  id: string;
  symbolId: string;
  multiplier: number;
}

export interface StopProfile {
  id: string;
  label: string;
  /** 模拟目标 RTP，仅作说明；实际上限由校验器按权重计算。 */
  targetRtp: Ratio;
  /** 与 machine.cells 一一对应的整数权重。 */
  weights: number[];
}

export interface FruitDef {
  id: string;
  priceMinor: number;
}

export type Demand = { kind: 'fruit'; fruitId: string; qty: number } | { kind: 'item'; defId: string; qty: number };

export interface OrderTemplate {
  id: string;
  weight: number;
  demands: Demand[];
  /** 报酬系数（作用口径由 T3 按 #4 实现）。 */
  reward: Ratio;
  /** 冻结赔偿系数。 */
  bond: Ratio;
  durationMs: number;
}

export interface QualityDef {
  id: string;
  cells: number;
  revealMs: number;
  junkPriceMinor: number;
  componentPriceMinor: number;
}

export interface BoxTypeDef {
  id: string;
  label: string;
  priceMinor: number;
  countWeights: Array<{ count: number; weight: number }>;
  gridCells: number;
  qualityWeights: Array<{ qualityId: string; weight: number }>;
  /** 该品质抽到组件（而非杂物）的概率。 */
  componentChance: Record<string, Ratio>;
}

export type ComponentEffect =
  | { kind: 'cost'; ratio: Ratio }
  | { kind: 'yield'; ratio: Ratio }
  | { kind: 'recycle'; ratio: Ratio }
  | { kind: 'order_reward'; ratio: Ratio }
  | { kind: 'reveal'; ratio: Ratio }
  | { kind: 'weight'; symbolId: string; ratio: Ratio };

export interface ItemDef {
  id: string;
  kind: 'junk' | 'component';
  label: string;
  qualityId: string;
  sellPriceMinor: number;
  /** 组件效果；杂物为空数组。 */
  effects: ComponentEffect[];
}

export type PauseContext = 'offline' | 'search' | 'reveal';
export const PAUSE_CONTEXTS: readonly PauseContext[] = ['offline', 'search', 'reveal'];

/**
 * 客户域参数（NS §2.5）。当前全部为项目默认候选，不是用户已确认的平衡值；
 * 本阶段只校验与保存，不用于调度、转化或归属。
 */
export interface CustomerCandidate {
  /** 稳定候选键；同一人物再访与客户记录都以此对齐。 */
  key: string;
  name: string;
  /** 主偏好水果；建立客户后固定，不随刷新重抽。 */
  preferenceFruitId: FruitId;
}

export interface CustomerConfig {
  /** 已入群客户上限。 */
  capacity: number;
  /** 项目默认候选；不是用户已确认的角色名单。 */
  candidates: CustomerCandidate[];
  /** 六拍后首次自然来访间隔（有效经营时间）。 */
  firstVisitMs: { min: number; max: number };
  /** 上次来访结束后的后续来访间隔。 */
  repeatVisitMs: { min: number; max: number };
  /** 在店等候上限。 */
  waitMs: number;
  /** 同一失败来访者的再访冷却（有效经营时间）。 */
  revisitCooldownMs: number;
  conversion: {
    /** 免费推介成功率。 */
    recommend: Ratio;
    /** 普通赠送成功率。 */
    gift: Ratio;
    /** 已发现偏好匹配时的赠送成功率。 */
    giftMatched: Ratio;
  };
  /** 每张兼容水果模板的归属权重：公开／已入群未熟客／熟客。 */
  attributionWeights: { public: number; joined: number; regular: number };
}

export interface GameConfig {
  /** 配置 id，如 "m1"。 */
  id: string;
  version: string;
  /** `${id}@${version}`，写入 GameState.configId 与 PendingSpin.configId。 */
  key: string;
  schemaVersion: string;
  /** 可迁移到本配置的旧配置 key（如 "m1@m1-economy-1"）；旧档加载时按 fruit-migration 规则迁移。 */
  migratesFrom: string[];
  /** 样例配置（非正式 M1 配置）时为 true。 */
  isSample: boolean;
  currency: { moneyScale: number };
  machine: {
    symbols: SymbolDef[];
    cells: CellDef[];
    bet: { min: number; max: number; coinMinor: number };
    profiles: Record<string, StopProfile>;
    /** 当前生效的停格权重（默认 profile）。 */
    stopWeights: { profileId: string; weights: number[] };
    specialsEnabled: boolean;
    scoreToFruit: { scoreValueMinor: number; remainderPolicy: 'per_fruit_minor_carry_redeemable' };
  };
  fruits: FruitDef[];
  orders: {
    poolCap: number;
    initialCount: number;
    refillIntervalMs: number;
    refillCount: number;
    activeCap: number;
    offlineRefillCap: number;
    cancelForfeit: Ratio;
    acceptReserveMinor: number;
    templates: OrderTemplate[];
  };
  boxes: { openMs: number; types: BoxTypeDef[] };
  qualities: QualityDef[];
  items: ItemDef[];
  components: {
    slots: string[];
    stacking: 'unique_by_def' | 'stack';
    installFeeMinor: number;
    rtpCap: Ratio;
    costBounds: { min: Ratio; max: Ratio };
    yieldBounds: { min: Ratio; max: Ratio };
  };
  customers: CustomerConfig;
  timerPolicy: { activeOrdersPausedIn: PauseContext[]; refillPausedIn: PauseContext[] };
  features: { sellItemChannel: boolean; warehouseCap: number | null; customerFlow: boolean };
  recovery: {
    mode: 'A';
    threshold: number;
    target: number;
    cooldownMs: number;
    withholdBp: number;
    blockSpending: string[];
    includeInstalled: boolean;
  };
  startingState: { cash: number };
  /** 字段路径 → 来源标签与说明。 */
  provenance: Record<string, string>;
}

export type ConfigLoadResult = { ok: true; config: GameConfig } | { ok: false; errors: string[] };
