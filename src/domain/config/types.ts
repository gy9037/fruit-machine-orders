// 配置类型：扁平 params 经 adapter 转为嵌套 GameConfig（docs/plan/06-tech.md §5.7）。
// 持久化只用英文稳定 ID；中文 label 只用于显示。比例统一为 Ratio，时长为毫秒，金额为最小单位。

import type { Ratio } from '../math';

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

/** 必须存在的结构化参数。 */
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

export interface SymbolDef {
  id: string;
  fruitId: string;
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

export interface GameConfig {
  /** 配置 id，如 "m1"。 */
  id: string;
  version: string;
  /** `${id}@${version}`，写入 GameState.configId 与 PendingSpin.configId。 */
  key: string;
  schemaVersion: string;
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
  timerPolicy: { activeOrdersPausedIn: PauseContext[]; refillPausedIn: PauseContext[] };
  features: { sellItemChannel: boolean; warehouseCap: number | null };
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
