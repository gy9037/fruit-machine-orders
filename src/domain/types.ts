// 领域状态类型（docs/plan/06-tech.md §5）。T1 定义完整结构；具体玩法在 T2—T4 按 #4／#5 填充。
// 约束：GameState 必须可 JSON 往返——不含函数、类实例、Map、Date、undefined 字段；可空字段一律用 null。

import type { RejectReason } from './errors';
import type { Ratio } from './math';
import type { RngState } from './rng';
import type { FirstRepair } from './first-repair-types';
export type { FirstRepair, RepairRole, RepairRef, RepairPart, RepairOrigin, RepairCustody, Calibration, TutorialSpin, TutorialSale } from './first-repair-types';

/** 非负安全整数，单位为资金最小单位（MONEY_SCALE 见配置）。 */
export type Money = number;
export type FruitId = string;
export type ItemId = string;
export type ItemDefId = string;
export type QualityId = string;
export type SlotId = string;
export type SymbolId = string;
export type OrderId = string;
export type BoxId = string;
export type SpinId = string;
export type CustomerId = string;
export type VisitId = string;

// ── 资金 ──────────────────────────────────────────────

export interface Wallet {
  /** 总资金（含冻结部分）。 */
  cash: Money;
  /** 冻结赔偿；available = cash - frozen。 */
  frozen: Money;
  /** R4 B 方案的未偿垫付；M1 采用 A，恒为 0。 */
  recoveryOutstanding: Money;
}

// ── 库存与物品 ────────────────────────────────────────

export type ItemLocation = 'warehouse' | 'installed' | 'box';

export interface ItemInstance {
  /** 由 counters.item 单调生成，如 "it_000123"；不复用。 */
  id: ItemId;
  defId: ItemDefId;
  /** junk：旧四杂物（只存在于旧档，不新增掉落）；component：增强件；material：目录真实物品（#115）。 */
  kind: 'junk' | 'component' | 'material';
  quality: QualityId;
  location: ItemLocation;
  /** location === 'installed' 时为所在槽，否则为 null。 */
  slot: SlotId | null;
  source: { kind: 'box'; boxId: BoxId } | { kind: 'tutorial' };
  /**
   * 强化路径与等级（#120）：升级模式下组件必填（旧节能为 efficiency_legacy 一级），其余物品与旧配置为 null。
   * 等级随实例保存，卸下保级；品质 quality 独立，不随升级改变。
   */
  upgrade: { pathId: string; level: number } | null;
}

export interface Inventory {
  /** 可堆叠水果，整数 ≥ 0。 */
  fruits: Record<FruitId, number>;
  /** 逐水果奖励尾数（最小单位），0 ≤ remainder < 该水果单价；不能交订单。 */
  remainders: Record<FruitId, Money>;
  items: Record<ItemId, ItemInstance>;
}

// ── 机台 ──────────────────────────────────────────────

/** cost：旧配置每局费用折扣；credit_cost：#120 每分成本（机台分账）。 */
export type ModifierLayer = 'cost' | 'credit_cost' | 'weight' | 'yield' | 'recycle' | 'order_reward' | 'reveal';

export interface AppliedModifier {
  itemId: ItemId;
  defId: ItemDefId;
  layer: ModifierLayer;
  ratio: Ratio;
  /** weight 层的目标图案；其他层为 null。 */
  symbolId: SymbolId | null;
}

/** 送灯结果：payout 命中已押普通图案；empty 空灯（未押）；eaten 被 LUCK 吃掉。 */
export type GiftLampResult = 'payout' | 'empty' | 'eaten';

export interface GiftLamp {
  /** 送灯落点外圈格位序号；与 stops 中主停之后的顺序一致。 */
  cellIndex: number;
  result: GiftLampResult;
}

/** LUCK 内部玩法。经典档只有吃灯和送灯；二级档另有火车。 */
export type LuckPlayId = 'eat' | 'gift1' | 'gift2' | 'gift3' | 'train';

export interface LuckOutcomeWeights {
  eat: number;
  gift1: number;
  gift2: number;
  gift3: number;
  train: number;
}

/**
 * G-LUCK 本局结果。旧档迁移时补上 playId，不补抽。
 * triggered：主停 LUCK 即 true（吃灯也算触发一次）；giftCount=0 表示吃灯。
 * 火车的 giftCount 为 3，lamps 是路线上的三格，不是再开一轮送灯。
 */
export interface LuckSpinResult {
  triggered: boolean;
  giftCount: number;
  /** 主停 LUCK 且赠送灯数为 0（吃灯）。火车为 false。 */
  ateMain: boolean;
  /** 送灯或火车路线，顺序与抽取顺序一致；不含主停。 */
  lamps: GiftLamp[];
  playId: LuckPlayId;
}

/** 开机时锁定的规则档和两层权重。播放只读这份快照。 */
export interface SpinRuleSnapshot {
  /** classic、旧二级档 m1-growth-systems-candidate-2，或正式二级档 m1-luck-baseline-1。 */
  ruleVersion: string;
  profile: 'classic' | 'mixed';
  /** 旧二级档为 true。正式二级档和经典档为 false。 */
  pilot: boolean;
  /** 普通落点权重档。旧局迁移为 legacy。 */
  weightProfileId: string;
  mainOutcome: 'normal' | 'luck';
  /** 主停层当时使用的生效权重。旧局没有记录时为空数组。 */
  mainWeights: number[];
  /** LUCK 内部玩法权重。主停普通，或旧局未记录时为 null。 */
  luckWeights: LuckOutcomeWeights | null;
  /** 送灯落点权重。火车、普通主停或旧局未记录时为 null。 */
  giftWeights: number[] | null;
  /** 火车起点权重。非火车为 null。 */
  trainStartWeights: number[] | null;
  /** 火车起点和顺时针路线。非火车为 null。 */
  train: { start: number; route: number[] } | null;
  /** 与 spinId 相同。重放不另发。 */
  settlementId: string;
}

/** 中奖次数（累计，直到擦除）：每局同一图案同一档只 +1；LUCK 触发单独列。 */
export interface AwardCounts {
  symbols: Record<SymbolId, { small: number; big: number }>;
  luck: number;
}

export interface BasePayout {
  /** 外圈格位序号。 */
  cellIndex: number;
  symbolId: SymbolId;
  bet: number;
  multiplier: number;
  /** 原玩法层得分 = bet × multiplier。 */
  rawScore: number;
}

export interface PendingSpin {
  spinId: SpinId;
  /** 从钱包实际已扣款（旧钱包扣注局）；机台分开奖（#120）不动钱包，为 0。 */
  cost: Money;
  /**
   * 机台分开奖（#120）：本局从机台扣的整数分与当局每分成本（最小单位／分，约分有理数）；
   * 旧钱包扣注局（含迁移前已定的待开奖）为 null。
   */
  credit: { bet: number; rate: Ratio } | null;
  betSnapshot: Record<SymbolId, number>;
  configId: string;
  componentSnapshot: ItemId[];
  /** 本局停留的格位序号：主停在前，送灯按抽取顺序在后。 */
  stops: number[];
  /** G-LUCK 结果；主停普通图案或旧局为 null。 */
  luck: LuckSpinResult | null;
  base: BasePayout[];
  /** 奖励价值修正后、铸造前（含旧尾数）。 */
  valueAfterModifiers: Record<FruitId, Money>;
  fruitGrant: Record<FruitId, number>;
  newRemainders: Record<FruitId, Money>;
  /**
   * 直接加机台积分的奖励价值（最小单位，#141 R5B）：特殊符号（config.machine.pointSymbols）不再铸造水果，
   * 把与旧果篮同一价值记在这里，CompleteSpin 时加到 machine.credit.value。四果局与旧档为 0。
   */
  pointGrant: Money;
  modifiersApplied: AppliedModifier[];
  /** 导向件改变落点权重时记录基础／生效权重（与 machine.cells 对应）；无导向件时为 null，即按基础权重抽取。混合档即使没有导向件也记下试跑基础权重。 */
  weights: { base: number[]; effective: number[] } | null;
  /** #267 开机锁定的规则档、两层权重、火车路线和结算身份。 */
  rule: SpinRuleSnapshot;
}

export interface SpinRecord extends PendingSpin {
  /** 完成发放时的 GameState.seq。 */
  completedSeq: number;
}

/**
 * 机台分账（#120）：机台内的金币价值（最小单位，约分有理数 num/den）。可押整数分 = floor(value／每分成本)，
 * 可退 = floor(value)，不足 0.01 币（1 最小单位）的尾数以金币价值留在机台。每分成本由当前装配决定，
 * 改变每分成本的装卸／升级／转换先按原成本结清（整分币退回钱包），不按新比例重估。
 */
export interface MachineCredit {
  value: Ratio;
}

export interface MachineState {
  machineId: string;
  /** 当前押分，每个图案一项，0 表示未押。 */
  bets: Record<SymbolId, number>;
  /** 组件槽 → 实例 ID；R2 已确认 3 个可替换槽。 */
  slots: Record<SlotId, ItemId | null>;
  pendingSpin: PendingSpin | null;
  lastSpin: SpinRecord | null;
  /** 累计中奖次数（最近一次擦除后）；同一局同一图案同一档只 +1，LUCK 触发单独计。 */
  awardCounts: AwardCounts;
  /** 升级模式（#120）的机台余额；旧配置为 null（钱包扣注），由机台迁移一次建立。 */
  credit: MachineCredit | null;
  /** #267 整机等级。1 是出厂级，2 才解锁混合 LUCK。首修和插件等级不写这里。 */
  level: 1 | 2;
  /** 当前规则档。升到二级后仍默认经典档。 */
  ruleProfile: 'classic' | 'mixed';
  /** 已经成功的整机升级事务。同一事务再提交不扣第二次。 */
  upgradeTxnId: string | null;
}

// ── 订单 ──────────────────────────────────────────────

export type OrderStatus = 'offered' | 'active' | 'delivered' | 'expired' | 'rejected' | 'cancelled';
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = ['delivered', 'expired', 'rejected', 'cancelled'];

export type OrderDemand =
  | { kind: 'fruit'; fruitId: FruitId; qty: number }
  | { kind: 'item'; defId: ItemDefId; qty: number };

export type OrderSourceKind = 'public' | 'customer';

export interface Order {
  id: OrderId;
  templateId: string;
  status: OrderStatus;
  demands: OrderDemand[];
  /** 来源在生成时锁定；旧档与现有公开单均为 public。 */
  sourceKind: OrderSourceKind;
  /** sourceKind === 'customer' 时为已入群客户；public 为 null。 */
  customerId: CustomerId | null;
  /** 已含货款的总报酬；接取时快照（含履约账本修正）。 */
  reward: Money;
  /** 冻结赔偿；失败或取消时扣一次。 */
  penalty: Money;
  durationMs: number;
  /** active 时为剩余毫秒，其他状态为 null。 */
  remainingMs: number | null;
  /** active 时 = penalty（R3 冻结），其他状态为 0。 */
  frozenAmount: Money;
}

export interface OrderBoard {
  offered: OrderId[];
  active: OrderId[];
  byId: Record<OrderId, Order>;
  /** 终态订单，保留最近 ORDER_HISTORY_CAP 条。 */
  history: OrderId[];
}

// ── 客户与来访（系统 §3、§8.1；v0.6 2a 调度与偏好发现，2b 赠送／推介与转化入群） ──

export interface CustomerPreference {
  /** 主偏好水果；建立后稳定，不随刷新重抽。 */
  fruitId: FruitId;
  /** 玩家是否已发现该偏好；发现后保持 true。 */
  discovered: boolean;
  /** 发现该偏好的来访；未发现为 null。本阶段只证明归属关联，具体“了解偏好”事务在第二阶段校验。 */
  discoveredByVisitId: VisitId | null;
}

/** 入群证据：只由已结算成功的赠送／推荐购买产生（recommend 为旧免费推介，仅旧档重放保留）。 */
export interface CustomerJoinEvidence {
  visitId: VisitId;
  /** 提交时的 GameState.seq。 */
  seq: number;
  method: 'gift' | 'recommend' | 'purchase';
}

/** 履约摘要；熟客判定在 v0.7，不在此写布尔。 */
export interface CustomerFulfillment {
  /** 归属该客户且已 delivered 的订单数（持久摘要，不依赖被裁剪的订单历史）。 */
  deliveredOrders: number;
  /** 首次成功履约的订单；无则 null。 */
  firstDeliveredOrderId: OrderId | null;
  /** 最近一次成功履约的订单；无则 null。 */
  lastDeliveredOrderId: OrderId | null;
}

/** 稳定人物记录：首次来访即建立，未入群也保留；离店不删除。 */
export interface Customer {
  id: CustomerId;
  /** 配置候选的稳定键；v3 迁移的旧客户为 null，不追认到候选。 */
  candidateKey: string | null;
  /** 展示名；候选客户沿用配置名，旧档补为“街坊”。 */
  name: string;
  preference: CustomerPreference;
  /** 未入群为 null。 */
  joined: CustomerJoinEvidence | null;
  fulfillment: CustomerFulfillment;
  /** 非转化来访结束后的再访冷却终点（访客时钟，见 timers.visitElapsedMs）；0 表示无冷却。 */
  cooldownUntilMs: number;
}

export type VisitStatus = 'waiting' | 'ended';
export type VisitEndReason = 'converted' | 'declined' | 'dismissed' | 'expired';

/** 已结算互动；未结算为 null。赠送在提交时消耗，失败不返还；推荐购买只在成交时扣果并收款。 */
export type VisitInteraction =
  | { kind: 'gift'; fruitId: FruitId; qty: number; converted: boolean }
  /** 旧版免费推介（只用于旧档重放；当前 UI 不再发出）。 */
  | { kind: 'recommend'; converted: boolean }
  | {
      kind: 'purchase';
      fruitId: FruitId;
      qty: number;
      /** 客户是否按目录基础价买下 1 枚；false 时不扣库存、不入账、不入群。 */
      bought: boolean;
      /** 成交单价（最小单位）；未成交也记录当时报价，便于核对。 */
      priceMinor: number;
      /** 本次是否形成入群结果；未成交必为 false，成交但未入群也为 false；已入群客户再成交记为 true（不重复记入群证据）。 */
      converted: boolean;
    };

export interface Visit {
  id: VisitId;
  /** 同一人物再访沿用 customerId，新建 visitId。 */
  customerId: CustomerId;
  status: VisitStatus;
  /** waiting 时为剩余等候毫秒；ended 为 null。 */
  remainingMs: number | null;
  /** 已结算互动；未结算为 null。 */
  interaction: VisitInteraction | null;
  /** ended 时为结束原因；waiting 为 null。 */
  endReason: VisitEndReason | null;
}

export interface CustomerBoard {
  /** 客户流程是否已由 StartCustomerFlow 启动；未启动时不累计访客时间、不产生来访。 */
  started: boolean;
  /** 客户域随机流；visitor（来访调度）与 conversion（转化抽取）均与开奖／箱子／补单的主 RNG 隔离。 */
  rng: { visitor: RngState; conversion: RngState };
  /** 下一次来访尝试的访客时钟时点；无待接待来访且已启动时为正，其余为 0。 */
  nextVisitAtMs: number;
  byId: Record<CustomerId, Customer>;
  /** 来访记录（含已结束）；不按终态删除，保证入群与偏好证据可核对。 */
  visits: Record<VisitId, Visit>;
  /** 当前在店来访；至多一个。 */
  activeVisitId: VisitId | null;
}

// ── 箱子 ──────────────────────────────────────────────

export interface BoxEntry {
  itemId: ItemId;
  cells: { x: number; y: number; w: number; h: number };
  /** 购买时锁定的揭晓耗时（含扫描器修正）。 */
  revealMs: number;
}

export interface BoxSession {
  boxId: BoxId;
  boxTypeId: string;
  pricePaid: Money;
  layout: { w: number; h: number };
  entries: BoxEntry[];
  /** 下一件待揭晓的序号；entries[0..revealIndex) 已揭晓，之后的不得向表现层泄露。 */
  revealIndex: number;
  /** 当前件已累计的揭晓时间。 */
  revealElapsedMs: number;
  /** opening：入场（计 search）；revealing：逐件揭晓（计 reveal）。全部揭晓即整箱入库并清空会话，不保存 done。 */
  status: 'opening' | 'revealing' | 'done';
}

// ── 店铺周期收购（#115） ─────────────────────────────

/** 收购清单一行：上榜时锁定系数、成交单价与额度；本轮内只减少剩余额度。 */
export interface BuybackRow {
  defId: ItemDefId;
  /** 本轮系数（约分后的精确分数）。 */
  factor: Ratio;
  /** 成交单价 = 基础价 × 系数，整数最小单位。 */
  unitPrice: Money;
  /** 上榜时的额度（每品种每轮）。 */
  quota: number;
  /** 本轮剩余额度；下一轮按新行重设，不结转、不累加。 */
  remaining: number;
}

export interface ShopState {
  /** active：37 活跃品种；compat：活跃 37 + 旧四杂物（41 池）。迁移或开档时一次判定，之后不变。 */
  pool: 'active' | 'compat';
  /** 收购独立随机流（牌堆洗牌与系数）；与开奖／箱子／补单的主 RNG 隔离。 */
  rng: RngState;
  /** 当前牌堆余牌，按抽取顺序；用完或不足一轮时补洗完整新牌。 */
  deck: ItemDefId[];
  /** 当前轮次，从 1 开始；重载、导入、接管都不重抽。 */
  round: number;
  rows: BuybackRow[];
  /** 本轮已累计的有效经营毫秒；离线、搜箱入场与逐件揭晓暂停。 */
  elapsedMs: number;
}

// ── 计时、账本、命令表 ─────────────────────────────────

export interface TimerState {
  /** 补单计时已累计的有效毫秒。 */
  refillElapsedMs: number;
  /** 来访调度已累计的有效经营毫秒（访客时钟）；启动前与离线／搜箱／揭晓暂停。 */
  visitElapsedMs: number;
  /** 开箱入场已累计毫秒（BOX_OPEN_SECONDS）。 */
  boxOpenElapsedMs: number;
  /** R4 A 校准剩余冷却（有效经营时间）。 */
  recoveryCooldownMs: number;
  /** 累计有效经营时间，供试玩统计。 */
  activePlayMs: number;
}

export type LedgerReason =
  | 'repair_reclaim'
  | 'bet'
  | 'sell_fruit'
  | 'sell_remainder'
  | 'sell_item'
  /** 店铺周期收购成交（#115）。 */
  | 'shop_buyback'
  | 'order_reward'
  | 'order_penalty'
  | 'freeze'
  | 'unfreeze'
  | 'box_purchase'
  | 'recovery'
  | 'daily_income'
  | 'task_reward'
  /** 钱包投币进机台（#120）：delta 为负。 */
  | 'machine_insert'
  /** 机台退币或换装按原成本结清退回钱包（#120）：delta 为正，只退整分币。 */
  | 'machine_withdraw'
  /** 街坊推荐购买成交（#141）：按目录基础价卖 1 枚整果，delta 为正；不占订单或收购额度。 */
  | 'customer_purchase'
  /** #268 普通社群小篮：确认即收款交货，无保证金。 */
  | 'community_sale'
  /** #268 老客带新或回访的宣传费，发布时立刻扣除。 */
  | 'campaign_fee'
  /** #267 整机升到二级：只扣钱包可用金币，不耗材料、不退机台分。 */
  | 'machine_upgrade'
  | 'debug';

export interface LedgerEntry {
  seq: number;
  /** 对 wallet.cash 的变化；freeze／unfreeze 只搬移冻结，delta 为 0。 */
  delta: Money;
  reason: LedgerReason;
  refId: string;
}

export interface ProcessedCommand {
  commandId: string;
  type: string;
  seq: number;
  paramsHash: string;
  resultCode: 'ok' | 'rejected' | 'unknown';
  /** 账本／交易记录引用；无引用时为 null。 */
  resultRef: string | null;
  /** resultCode === 'rejected' 时的原拒绝原因，重试原样返回。 */
  rejectReason: RejectReason | null;
}

export interface Stats {
  commandsApplied: number;
  commandsRejected: number;
  spins: number;
  ordersDelivered: number;
  ordersExpired: number;
  ordersCancelled: number;
  ordersRejected: number;
  boxesOpened: number;
  itemsSold: number;
  recoveryClaims: number;
  recoveryGranted: Money;
}

export interface GameFlags {
  debugTainted: boolean;
  /** 最近已处理的本地自然日；新档创建日登记但不发钱，旧档迁移为 null。 */
  dailyIncomeDate: string | null;
  /** 保留已发教程件的身份，出售后仍可显示状态；旧档为 null，不补发。 */
  tutorialItemId: ItemId | null;
  firstUpgradeCompleted: boolean;
  /** 四果规则迁移记录（#103）；新档与未迁移旧档为 null。只由加载迁移写入一次。 */
  fruitRuleMigration: FruitRuleMigration | null;
  /** 目录与周期收购迁移记录（#115）；新档与未迁移旧档为 null。只由加载迁移写入一次。 */
  catalogMigration: CatalogMigration | null;
  /** 机台分账与组件升级迁移记录（#120）；新档与未迁移旧档为 null。只由加载迁移写入一次。 */
  machineMigration: MachineMigration | null;
  /** 特殊符号积分规则迁移记录（#141 R5B，m1-economy-4 → m1-economy-5）；新档与未迁移旧档为 null。 */
  pointRuleMigration: PointRuleMigration | null;
  /** G-LUCK 特殊奖规则迁移记录（m1-economy-5 → m1-economy-6）；新档与未迁移旧档为 null。 */
  luckRuleMigration: LuckRuleMigration | null;
}

/**
 * 旧配置存档迁到机台分账与三级升级（#120）的对账记录：只给组件实例定路径／等级（效果与迁移前逐项相同）、
 * 建立零余额机台账并换配置标识；现金、冻结、库存、已装、订单、箱快照与待开奖原样。
 */
export interface MachineMigration {
  fromConfigId: string;
  toConfigId: string;
  /** 迁移时的 GameState.seq；迁移不消耗序号。 */
  atSeq: number;
  /** 定路径的组件实例数（仓库、已装、箱内）。 */
  components: number;
  /** 其中标为旧版路径（如旧节能 efficiency_legacy）的实例数。 */
  legacyComponents: number;
}

/**
 * 旧品质表配置存档迁到目录版时的对账记录（#115）：只补店铺收购状态与配置标识，资产、订单、箱快照、
 * 组件与 RNG 原样。pool 依据迁移时存档中的旧杂物实例（任意位置）与引用旧杂物的已存订单（含终态历史与四果撤销快照）。
 */
export interface CatalogMigration {
  fromConfigId: string;
  toConfigId: string;
  /** 迁移时的 GameState.seq；迁移不消耗序号。 */
  atSeq: number;
  pool: ShopState['pool'];
  /** 迁移时存档中的旧杂物实例数（仓库＋箱内）。 */
  legacyJunkItems: number;
  /** 迁移时需要旧杂物的已存订单数（含终态历史与四果撤销快照）。 */
  legacyJunkOrders: number;
}

/**
 * 特殊符号积分规则迁移记录（#141 R5B；配置 m1-economy-4 → m1-economy-5）：只换配置标识，不改资产、订单、箱子、
 * 客户、RNG、开奖快照与账本。旧局（含铃／星／77／BAR 四果篮的 pendingSpin／lastSpin）保留原 configId 与快照，
 * 按当时规则完成且不补发；之后的新局按新配置的 pointSymbols 直接加机台积分。
 */
export interface PointRuleMigration {
  fromConfigId: string;
  toConfigId: string;
  /** 迁移时的 GameState.seq；迁移不消耗序号。 */
  atSeq: number;
  /** 迁移前的直接积分符号（旧配置为空数组：特殊符号出四果篮）。 */
  fromPointSymbols: SymbolId[];
  /** 迁移后的直接积分符号。 */
  toPointSymbols: SymbolId[];
}

/**
 * G-LUCK 规则迁移记录（m1-economy-5 → m1-economy-6）：只换配置标识。旧档的待开奖／最近一局保留原配置与快照，
 * 按当时 24 普通格规则完成；之后的新局才使用 22 普通格 + 2 LUCK。资产、订单、箱子、客户、RNG 均原样。
 */
export interface LuckRuleMigration {
  fromConfigId: string;
  toConfigId: string;
  atSeq: number;
  /** 迁移前后 SPECIAL_AWARDS_ENABLED，用于核对不是误迁移。 */
  fromSpecialsEnabled: false;
  toSpecialsEnabled: true;
}

/** 已有客户的偏好按新候选同步；discovered 为迁移时是否已发现，决定能否向玩家说明具体水果。 */
export interface PreferenceUpdate {
  customerId: CustomerId;
  candidateKey: string;
  from: FruitId;
  to: FruitId;
  discovered: boolean;
}

/**
 * 旧配置存档迁到四果规则时的对账记录（#103）：含退役水果需求的待接／履约单免罚撤销，
 * 履约单按实际冻结额释放一次；不加现金、不发奖励。撤销单的迁移前原样快照保存在此，不进入订单历史。
 */
export interface FruitRuleMigration {
  fromConfigId: string;
  toConfigId: string;
  /** 迁移时的 GameState.seq；迁移不消耗序号。 */
  atSeq: number;
  /** 释放的冻结合计 = Σ 撤销履约单的 frozenAmount。 */
  releasedFrozen: Money;
  withdrawnOrders: Order[];
  preferenceUpdates: PreferenceUpdate[];
}

/** 非随机 ID 的单调计数器（物品、开奖、箱子、订单、客户、来访）。 */
export interface IdCounters {
  item: number;
  spin: number;
  box: number;
  order: number;
  customer: number;
  visit: number;
}

export interface TaskCounters {
  spins: number; fruits: number; fruitSpins: number; orders: number; boxes: number; workshop: number; reception: number;
}

/** #269 当天的阶段随机日任务。抽完就固定，同一天不重抽。 */
export interface DailyCard {
  id: string;
  template: 'sell_any' | 'fulfil' | 'revisit' | 'repeat_sale' | 'equipped_sale' | 'clear_surplus' | 'independent_spin';
  /** 提案里的目标：售果是币，其余是次数或件数。 */
  target: number;
  rewardCoins: number;
  /** 分配时该卡进度起点。同一种卡的第二张从前一张的终点接着算。 */
  baseline: number;
  /** 达到这个累计值才算完成。单位和 dailyMetric 一致。 */
  goal: number;
}
export interface DailyBoard {
  ruleVersion: 'dailies-v1';
  day: string | null;
  stage: 'R1' | 'R2' | 'R3' | 'R4' | null;
  seed: RngState | null;
  cards: DailyCard[];
  recentDays: { day: string; templates: DailyCard['template'][] }[];
  /** 旧固定日任务还占着 tasks.daily 这一天，日切前不发新卡。 */
  legacyOpen: boolean;
  claimed: string[];
}
/** 旧固定日任务已经完成、日切时还没领的奖励。 */
export interface LegacyDailyEntitlement {
  day: string;
  taskId: string;
  rewardCoins: number;
}
/** 日切时完成还没领的新日任务。奖励按分配日计入当天上限。 */
export interface CarriedDaily {
  day: string;
  id: string;
  template: DailyCard['template'];
  rewardCoins: number;
  stage: 'R1' | 'R2' | 'R3' | 'R4';
}
export interface TaskState {
  lifetime: TaskCounters;
  daily: { day: string | null; counters: TaskCounters; claimed: string[] };
  claimed: string[];
  guide: boolean;
  peaks: { joined: number; level: number; slots: number };
  /** #269 阶段随机日任务。旧档迁移当天 legacyOpen，新档为 false。 */
  dailies: DailyBoard;
  legacyDailyPending: LegacyDailyEntitlement[];
  /** `${day}:${taskId}`，领过的旧日任务权益。 */
  legacyDailyClaimed: string[];
  /** #269 日切后仍可领的新卡。 */
  carriedDailies: CarriedDaily[];
  carriedClaimed: string[];
}

/** #209 成长事实。R1–R3 用累计事实；R4 的 live 是当前窗口的同一次评估，best 只供展示。 */
export type GrowthStageId = 'R1' | 'R2' | 'R3' | 'R4';
/** 会弹出完成提示的阶段。现在只有 R4，类型留着以后加。 */
export type GrowthNoticeStage = 'R4';
export interface GrowthFact { eventId: string; seq: number; businessMs: number }
export interface GrowthWindowEntry {
  kind: 'produce' | 'sell';
  valueMinor: number;
  businessMs: number;
  eventId: string;
  qtyByFruit: Record<string, number>;
}
export interface GrowthWindowEval {
  businessMs: number;
  full: boolean;
  producedMinor: number;
  soldMinor: number;
  flowBp: number | null;
  fundsMinor: number;
  produceMet: boolean;
  sellMet: boolean;
  flowMet: boolean;
  fundsMet: boolean;
  allMet: boolean;
}
export interface GrowthState {
  ruleVersion: 'retail-v1';
  pilotConfigId: 'm1-goals-proposal-1';
  /** 界面必须能读到：这是试跑配置，不是正式配置。 */
  pilot: true;
  /** 教学领域事实完成后的序号。不从余额倒推，迁移不补历史行动。 */
  anchorSeq: number | null;
  r1Spin: GrowthFact | null;
  r1Sale: GrowthFact | null;
  r1Visit: GrowthFact | null;
  r1Goal: GrowthFact | null;
  stageR1: GrowthFact | null;
  stageR2: GrowthFact | null;
  stageR3: GrowthFact | null;
  stageR4: GrowthFact | null;
  claimedFamilies: string[];
  tracked: GrowthStageId | null;
  introDismissed: boolean;
  /**
   * 完成提示已经向玩家展示过的阶段。目前只记 R4。
   * 旧档迁移为空数组，所以已经永久达成的会补弹一次，不补发奖励。
   */
  stageNoticesSeen: GrowthNoticeStage[];
  /** 旧档保留旧长期任务。新档为 false，不再提供 500/2000/5000 转占位。 */
  legacyLifetime: boolean;
  /** 教学或来源不明的整果。扣果先冲这里，不进合格产销。 */
  excludedFruit: Record<string, number>;
  /** 有效经营时钟：离线、搜箱、揭晓不推进。不用含搜箱的 activePlayMs。 */
  businessMs: number;
  samples: GrowthWindowEntry[];
  live: GrowthWindowEval | null;
  best: GrowthWindowEval | null;
  visitConversations: string[];
  /** #267 MachineLevelReached 之前保持 1。不用插件等级或 firstUpgradeCompleted。 */
  machineLevelPeak: number;
  /** 只由之后的 ComponentUpgraded 抬高，不从当前物品等级倒推。 */
  componentLevelPeak: number;
  /** #267 QualifiedLoadoutSpinSettled 的 spinId。现有开奖不写入。 */
  loadoutSpinIds: string[];
  /** #268 活动首单买家。现有订单/到店成交不写入。 */
  campaignBuyerIds: string[];
  /** #268 成员 id → 已履约的 purchaseOpportunityId。 */
  paidOpportunities: Record<string, string[]>;
  /** #268 尚未从钱包扣除的活动现金支付义务。 */
  campaignPaymentReservedMinor: number;
  seenHookIds: string[];
  /**
   * #267 非教学付费水果的累计基础价值（最小单位）。
   * 与卖果窗口同一套排除口径。旧档迁移从 0 起算，不按余额倒推。
   */
  paidFruitBaseMinor: number;
  /**
   * #269 开机时快照里有合法插件的非教学整果，还没被付费卖出冲掉的数量。
   * 扣果先冲教学排除，再冲这里。不超过「持有 − 教学排除」。
   */
  equippedFruit: Record<string, number>;
  /** #269 分配之后才累加。旧档迁移从 0 起，不按历史倒推。 */
  paidOrderCount: number;
  existingBuyerPurchases: number;
  equippedSaleMinor: number;
  surplusSoldQty: number;
  nonTeachingSpins: number;
}

// ── #268 社群成员与购买机会 ───────────────────────────

export type CommunityOriginKind = 'named' | 'campaign' | 'revisit' | 'fixture';
export type CommunityCouponKind = 'first-order' | 'revisit';
export type CommunityCouponStatus = 'open' | 'locked' | 'used' | 'expired';
export type CommunityRewardStatus = 'reserved' | 'payable' | 'released' | 'paid';
export type CommunityOpportunityKind = 'reservation' | 'ordinary' | 'campaign' | 'revisit';
export type CommunityOpportunityStatus = 'pending' | 'accepted' | 'delivered' | 'failed' | 'cancelled' | 'expired' | 'rejected';

/** 下一片老客带新／回访券。本片只留位置，不发券。 */
export interface CommunityCoupon {
  id: string;
  kind: CommunityCouponKind;
  campaignId: string;
  discountBp: number;
  expiresAtBusinessMs: number;
  status: CommunityCouponStatus;
  opportunityId: string | null;
}

/** 一次没买到的水果和数量。界面用游戏显示名拼成句子。 */
export interface CommunityMiss {
  fruitId: string;
  qty: number;
}

/** 赠果或推荐奖励承诺。预留不是现金扣款。 */
export interface CommunityReward {
  id: string;
  campaignId: string;
  fruitId: string;
  qty: number;
  status: CommunityRewardStatus;
}

export interface CommunityMember {
  id: string;
  kind: 'named' | 'ordinary';
  originKind: CommunityOriginKind;
  /** 来源为活动或回访时填写。具名和夹具为 null。 */
  campaignId: string | null;
  /** 活动邀请序号，从 1 起。没有为 null。 */
  inviteIndex: number | null;
  name: string;
  inCommunity: boolean;
  paidPurchases: number;
  /** 最近一次新购买机会的有效经营时点。没有为 null。 */
  lastOfferedAtBusinessMs: number | null;
  /** 0 正常，1 等待不满，2 抱怨，3 离群。 */
  dissatisfaction: number;
  firstDemandProtectionUsed: boolean;
  serviceNote: string;
  leftNote: string;
  /** 这位成员下次可以再当推荐人或被回访的经营时点。没有限制时为 null。 */
  campaignReadyAtBusinessMs: number | null;
  /** 最近几次没买到的水果和数量，最多 3 条。显示名由界面拼。 */
  misses: CommunityMiss[];
  coupons: CommunityCoupon[];
  rewards: CommunityReward[];
}

export interface CommunityOpportunity {
  id: string;
  memberId: string;
  kind: CommunityOpportunityKind;
  status: CommunityOpportunityStatus;
  /** 预约单的订单 ID。普通小篮为 null。 */
  orderId: string | null;
  visibleAtBusinessMs: number;
  pendingExpiresAtBusinessMs: number;
  acceptedAtBusinessMs: number | null;
  fulfillExpiresAtBusinessMs: number | null;
  /** 迁移来的并发报价：不接入新服务惩罚，沿旧锁定条款。 */
  legacy: boolean;
  serviceRecorded: boolean;
  /** 主动拒绝后，服务结果仍要等到这个经营时点。此前不产生新需求。 */
  blockedUntilBusinessMs: number | null;
  demands: OrderDemand[];
  priceMinor: number;
  baseValueMinor: number;
  /** 下一片券。本片为 null。 */
  couponId: string | null;
}

export interface CommunityState {
  pilotConfigId: 'm1-growth-systems-candidate-2';
  pilot: true;
  members: Record<string, CommunityMember>;
  opportunities: Record<string, CommunityOpportunity>;
  /** 还没压缩的活跃报价。终态移出，计数留在成员上。 */
  openIds: string[];
  ordinaryElapsedMs: number;
  /** 已经到点、还没发出的预约预算。满池时最多留这一次，不继续累加。 */
  reservationBudget: number;
  /** 已经到点、还没发出的普通销售预算。 */
  ordinaryBudget: number;
  /** 下一个空位先给预约还是普通销售。 */
  turn: 'reservation' | 'ordinary';
  /** 正在进行的老客带新或回访。没有时为 null。 */
  campaign: CommunityCampaign | null;
  /** 邀请接受抽签。第一次活动时从主随机状态派生，之后只推进这份，重载不重抽。 */
  inviteRng: RngState | null;
  opportunitySerial: number;
  ordinarySerial: number;
}

export interface CommunityCampaign {
  id: string;
  kind: 'bring-new' | 'revisit';
  referrerId: string;
  targetMemberId: string | null;
  startedAtBusinessMs: number;
  endsAtBusinessMs: number;
  nextInviteAtBusinessMs: number;
  invitesSent: number;
  slots: number;
  /** 还没发给具体推荐人的预留苹果。拒绝或活动结束时释放，不从库存扣。 */
  reservedApples: number;
  /** 因满池推迟、没有消耗次数的邀请次数。 */
  deferredInvites: number;
  /** 每次真正发出邀请的经营时点。只落在发布后的 0、120、240、360 秒。 */
  sentAtBusinessMs: number[];
  status: 'active' | 'stopped' | 'ended';
}

export interface GameState {
  tasks: TaskState;
  firstRepair: FirstRepair;
  schemaVersion: number;
  sessionId: string;
  configId: string;
  rng: RngState;
  /** 已提交命令计数（含领域拒绝记录），单调递增。 */
  seq: number;
  /** 本 sessionId 已消耗的最大命令序号。 */
  lastCommandSeq: number;
  wallet: Wallet;
  inventory: Inventory;
  machine: MachineState;
  orders: OrderBoard;
  /** 客户与来访（v0.6 数据模型；关闭 feature 时保持空板）。 */
  customers: CustomerBoard;
  /** 当前搜箱会话；同时最多一个。 */
  boxes: BoxSession | null;
  /** 店铺周期收购（#115）；旧品质表配置下的旧档为 null，由目录迁移一次建立。 */
  shop: ShopState | null;
  timers: TimerState;
  /** 账本截断后保留首条之前的 cash 快照；ledgerOpeningCash + Σdelta = wallet.cash。 */
  ledgerOpeningCash: Money;
  ledger: LedgerEntry[];
  processedCommands: ProcessedCommand[];
  counters: IdCounters;
  stats: Stats;
  flags: GameFlags;
  /** #209 成长事实。与任务、订单同一事务提交。 */
  growth: GrowthState;
  /** #268 普通成员、购买机会和服务。有效时间沿 growth.businessMs。 */
  community: CommunityState;
}

export const SCHEMA_VERSION = 19;
/** 账本与命令表的保留条数（docs/plan/06-tech.md §4.3、§5.1 技术设定）。 */
export const LEDGER_CAP = 500;
export const PROCESSED_COMMANDS_CAP = 500;
export const ORDER_HISTORY_CAP = 50;
