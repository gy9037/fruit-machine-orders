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

/**
 * 目录版参数（m1-economy-3 起，#115）：两者同时出现即按 #111 目录生成物品、新箱掉落与周期收购；
 * 同时缺省为旧品质表配置（只用于旧档校验与迁移）。只出现其一视为配置错误。
 */
export const CATALOG_PARAM_KEYS = ['ITEM_CATALOG', 'SHOP_BUYBACK'] as const;

/** 低价兜售参数（#117，DR-012）：只在目录版出现且必须出现，由 check 校验。 */
export const LOW_PRICE_SALE_KEY = 'LOW_PRICE_SALE';

/**
 * 特殊符号直接加机台积分（#141 R5B）：列出的图案不出水果／果篮，把本局同一奖励价值加到机台积分。
 * 可选参数：缺省或空数组为旧规则（按 SYMBOL_REWARD_MAP 铸造水果）；出现时必须有机台分账。
 */
export const POINT_REWARD_KEY = 'POINT_REWARD_SYMBOLS';

/**
 * G-LUCK 特殊奖参数（候选）：只在 SPECIAL_AWARDS_ENABLED=true 的新配置出现。
 * 旧配置缺省即 null，仍按 24 普通格与旧倍率运行。
 */
export const LUCK_AWARDS_KEY = 'LUCK_AWARDS';

/**
 * 组件效果来源，恰好其一（#120）：COMPONENTS 为旧逐件效果（m1-economy-1—3，每局 cost 折扣）；
 * COMPONENT_UPGRADES 为目录三级路径与机台分账（m1-economy-4 起，只在目录版出现）。
 */
export const COMPONENT_SOURCE_KEYS = ['COMPONENTS', 'COMPONENT_UPGRADES'] as const;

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

/** 格位档位：普通图按大／小，BAR 按 60／120；LUCK 不是押分项。 */
export type CellTier = 'big' | 'small' | 'bar60' | 'bar120' | 'luck';

export interface CellDef {
  /** 外圈格位序号 0..23，PendingSpin.stops 引用此序号。 */
  index: number;
  id: string;
  tier: CellTier;
  /** LUCK 格为 null：不可押分、无倍率、无普通派奖。 */
  symbolId: string | null;
  /** LUCK 格为 0。 */
  multiplier: number;
}

/**
 * G-LUCK 候选规则（specialsEnabled=true 的配置）：赠送灯数与送灯落点权重。
 * 规则仍是候选，最终由用户确认；数值来自 .local/luck-final-proposal/weights.json 基准档。
 */
export interface LuckAwards {
  /** 停中 LUCK 后抽赠送灯数：lamps 0—3，权重非负整数且和 > 0。 */
  giftCounts: Array<{ lamps: number; weight: number }>;
  /** 送灯落点权重，按 profile id；与 mainStop 权重是独立数组，不共享引用。 */
  giftWeights: Record<string, number[]>;
  /** 当前生效的赠送权重档位；须存在于 giftWeights 与 profiles。 */
  profileId: string;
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
  /** 该品质每件的揭晓耗时（购买时再乘扫描器修正并锁定到快照）。 */
  revealMs: number;
  /** 旧品质表字段（m1-economy-1/2）：每件占格与杂物／组件回收价；目录版为 null，价格与占格按物品定义。 */
  legacy: { cells: number; junkPriceMinor: number; componentPriceMinor: number } | null;
}

/** 旧品质表掉落（m1-economy-1/2）：只用于校验旧配置与旧档，不再用于新购买。 */
export interface QualityDrop {
  kind: 'quality';
  gridCells: number;
  qualityWeights: Array<{ qualityId: string; weight: number }>;
  /** 该品质抽到组件（而非杂物）的概率。 */
  componentChance: Record<string, Ratio>;
}

/**
 * 目录掉落（#115）：每抽一件按 37 活跃品种的整数权重抽取。权重由目录精确分数通分并约去公因子得到，
 * weight/Σweight 与目录分数逐项相等；不经显示百分比或万分比。
 */
export interface CatalogDrop {
  kind: 'catalog';
  /** 新箱最少行数；实际行数 = max(最少行数, 布局用到的最低行)。 */
  minRows: number;
  weights: Array<{ defId: string; weight: number }>;
}

export interface BoxTypeDef {
  id: string;
  label: string;
  priceMinor: number;
  countWeights: Array<{ count: number; weight: number }>;
  drop: QualityDrop | CatalogDrop;
}

/**
 * cost：旧配置的每局总注费折扣（逐件万分比 floor）。credit_cost：#120 每分成本乘数（机台分账，精确有理合成），
 * 只在升级模式出现；两者不会同时存在于同一配置。
 */
export type ComponentEffect =
  | { kind: 'cost'; ratio: Ratio }
  | { kind: 'credit_cost'; ratio: Ratio }
  | { kind: 'yield'; ratio: Ratio }
  | { kind: 'recycle'; ratio: Ratio }
  | { kind: 'order_reward'; ratio: Ratio }
  | { kind: 'reveal'; ratio: Ratio }
  | { kind: 'weight'; symbolId: string; ratio: Ratio };

/** junk：旧四杂物（目录版只作兼容定义，不新增掉落）；component：增强件；material：目录真实物品（#115）。 */
export type ItemKind = 'junk' | 'component' | 'material';

export interface ItemDef {
  id: string;
  kind: ItemKind;
  label: string;
  qualityId: string;
  /**
   * 基础价（最小单位）：订单需求价值与校准清算按此计价，周期收购报价 = 基础价 × 本轮系数。
   * 旧品质表配置为该品质的杂物／组件回收价；目录版为目录基础价（旧四杂物、增强件与旧价相同）。
   */
  basePriceMinor: number;
  /** 旧配置的组件效果；杂物与材料为空数组。升级模式（#120）组件效果按实例路径／等级取自 GameConfig.upgrades，此处为空。 */
  effects: ComponentEffect[];
  /** 新箱占格（宽×高，固定朝向）；旧品质表配置与旧杂物兼容定义为 null（旧实例占格沿箱快照）。 */
  footprint: { w: number; h: number } | null;
  /** 周期收购上榜时的每轮额度；旧品质表配置为 null。 */
  purchaseQuota: number | null;
}

/** 周期收购系数及抽取权重。 */
export interface BuybackFactor {
  ratio: Ratio;
  weight: number;
}

/** 店铺周期收购（#115）：每轮从持久牌堆取 rows 个不同品种，逐行抽系数；只在正常经营时间计时。 */
export interface ShopBuybackConfig {
  refreshMs: number;
  rows: number;
  factors: BuybackFactor[];
  /** 新档与无旧杂物数据的旧档：37 活跃品种，按目录顺序。 */
  activePool: string[];
  /** 有旧杂物库存／订单／箱快照的旧档：37 活跃品种 + 旧四杂物（41 池）。 */
  compatPool: string[];
}

/** 一级效果表（完整效果，不是相对上一级的增量）。 */
export interface UpgradeLevelRule {
  level: number;
  effects: ComponentEffect[];
}

/**
 * 一条强化路径（#120）：稳定路径 ID 写入实例 upgrade.pathId，发布后不改义。itemDefId 为本体物品；
 * familyId 为互斥族（同族不同时安装）；legacy 路径只有一级、无升级边，convertTo 为单向转换目标。
 */
export interface UpgradePathRule {
  id: string;
  familyId: string;
  itemDefId: string;
  legacy: boolean;
  convertTo: { pathId: string; level: number } | null;
  levels: UpgradeLevelRule[];
}

export interface UpgradeEdgeRule {
  pathId: string;
  from: number;
  to: number;
  recipe: Array<{ itemId: string; qty: number }>;
}

/** 升级模式（#120）：路径、相邻升级边与新实例默认路径。由 adapter 从目录显式适配，check 交升级底座编译校验。 */
export interface UpgradeRules {
  catalogId: string;
  paths: UpgradePathRule[];
  edges: UpgradeEdgeRule[];
  /** 新掉落／教程组件实例的路径（一级）：defId → pathId；旧版路径不在此。 */
  dropPath: Record<string, string>;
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
    /** 旧版免费推介成功率；#141 起同时作为推荐购买成交后的入群率（40%），旧档重放仍用它。 */
    recommend: Ratio;
    /** 推荐购买的成交率（客户买下 1 枚）。 */
    purchase: Ratio;
    /** 已发现偏好且所售水果匹配时的成交率。 */
    purchaseMatched: Ratio;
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
    /** 特殊奖开启时的 LUCK 赠送表；旧配置（specialsEnabled=false）为 null。 */
    luck: LuckAwards | null;
    scoreToFruit: { scoreValueMinor: number; remainderPolicy: 'per_fruit_minor_carry_redeemable' };
    /**
     * 直接加机台积分的图案（#141 R5B）：这些图案的奖励价值不铸造水果／果篮，CompleteSpin 时按同一价值加到机台积分；
     * 奖励水果列表仍保留在符号定义里（旧档与旧配置的快照解释、规则说明用），但不再参与结算。
     */
    pointSymbols: string[];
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
  /** 目录版（m1-economy-3 起）为目录标识；旧品质表配置为 null。 */
  catalogId: string | null;
  /** 店铺周期收购；旧品质表配置为 null（旧档在旧配置下不校验收购状态）。 */
  shop: ShopBuybackConfig | null;
  /**
   * 低价兜售（#117，DR-012）：仓库物品按基础价 × ratio 即时成交，固定 3/5，不看收购清单与额度、不叠加回收修正。
   * 目录版必有；旧品质表配置为 null。
   */
  lowPriceSale: { ratio: Ratio } | null;
  /**
   * 升级模式（#120，m1-economy-4 起）：组件效果按实例路径／等级、机台按每分成本分账、材料升级与旧件转换。
   * 旧配置为 null（每局 cost 折扣与钱包扣注，只用于旧档校验与迁移）。
   */
  upgrades: UpgradeRules | null;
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
  /**
   * normalRecycle：水果与尾数普通回收（NORMAL_RECYCLE_ENABLED）。sellItemChannel：物品常驻出售（SellItem）；
   * 目录版关闭（不设 100% 常驻道具收购，物品经周期收购或低价兜售出售），旧配置随 normalRecycle。
   */
  features: { normalRecycle: boolean; sellItemChannel: boolean; warehouseCap: number | null; customerFlow: boolean; publicOrders: boolean };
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
