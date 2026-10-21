// 领域状态类型（docs/plan/06-tech.md §5）。T1 定义完整结构；具体玩法在 T2—T4 按 #4／#5 填充。
// 约束：GameState 必须可 JSON 往返——不含函数、类实例、Map、Date、undefined 字段；可空字段一律用 null。

import type { RejectReason } from './errors';
import type { Ratio } from './math';
import type { RngState } from './rng';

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
  kind: 'junk' | 'component';
  quality: QualityId;
  location: ItemLocation;
  /** location === 'installed' 时为所在槽，否则为 null。 */
  slot: SlotId | null;
  source: { kind: 'box'; boxId: BoxId } | { kind: 'tutorial' };
}

export interface Inventory {
  /** 可堆叠水果，整数 ≥ 0。 */
  fruits: Record<FruitId, number>;
  /** 逐水果奖励尾数（最小单位），0 ≤ remainder < 该水果单价；不能交订单。 */
  remainders: Record<FruitId, Money>;
  items: Record<ItemId, ItemInstance>;
}

// ── 机台 ──────────────────────────────────────────────

export type ModifierLayer = 'cost' | 'weight' | 'yield' | 'recycle' | 'order_reward' | 'reveal';

export interface AppliedModifier {
  itemId: ItemId;
  defId: ItemDefId;
  layer: ModifierLayer;
  ratio: Ratio;
  /** weight 层的目标图案；其他层为 null。 */
  symbolId: SymbolId | null;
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
  /** 实际已扣款。 */
  cost: Money;
  betSnapshot: Record<SymbolId, number>;
  configId: string;
  componentSnapshot: ItemId[];
  /** 本局停留的格位序号。 */
  stops: number[];
  base: BasePayout[];
  /** 奖励价值修正后、铸造前（含旧尾数）。 */
  valueAfterModifiers: Record<FruitId, Money>;
  fruitGrant: Record<FruitId, number>;
  newRemainders: Record<FruitId, Money>;
  modifiersApplied: AppliedModifier[];
  /** 导向件改变落点权重时记录基础／生效权重（与 machine.cells 对应）；无导向件时为 null，即按基础权重抽取。 */
  weights: { base: number[]; effective: number[] } | null;
}

export interface SpinRecord extends PendingSpin {
  /** 完成发放时的 GameState.seq。 */
  completedSeq: number;
}

export interface MachineState {
  machineId: string;
  /** 当前押分，每个图案一项，0 表示未押。 */
  bets: Record<SymbolId, number>;
  /** 组件槽 → 实例 ID；R2 已确认 3 个可替换槽。 */
  slots: Record<SlotId, ItemId | null>;
  pendingSpin: PendingSpin | null;
  lastSpin: SpinRecord | null;
}

// ── 订单 ──────────────────────────────────────────────

export type OrderStatus = 'offered' | 'active' | 'delivered' | 'expired' | 'rejected' | 'cancelled';
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = ['delivered', 'expired', 'rejected', 'cancelled'];

export type OrderDemand =
  | { kind: 'fruit'; fruitId: FruitId; qty: number }
  | { kind: 'item'; defId: ItemDefId; qty: number };

export interface Order {
  id: OrderId;
  templateId: string;
  status: OrderStatus;
  demands: OrderDemand[];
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

// ── 计时、账本、命令表 ─────────────────────────────────

export interface TimerState {
  /** 补单计时已累计的有效毫秒。 */
  refillElapsedMs: number;
  /** 开箱入场已累计毫秒（BOX_OPEN_SECONDS）。 */
  boxOpenElapsedMs: number;
  /** R4 A 校准剩余冷却（有效经营时间）。 */
  recoveryCooldownMs: number;
  /** 累计有效经营时间，供试玩统计。 */
  activePlayMs: number;
}

export type LedgerReason =
  | 'bet'
  | 'sell_fruit'
  | 'sell_remainder'
  | 'sell_item'
  | 'order_reward'
  | 'order_penalty'
  | 'freeze'
  | 'unfreeze'
  | 'box_purchase'
  | 'recovery'
  | 'daily_income'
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
}

/** 非随机 ID 的单调计数器（物品、开奖、箱子、订单）。 */
export interface IdCounters {
  item: number;
  spin: number;
  box: number;
  order: number;
}

export interface GameState {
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
  /** 当前搜箱会话；同时最多一个。 */
  boxes: BoxSession | null;
  timers: TimerState;
  /** 账本截断后保留首条之前的 cash 快照；ledgerOpeningCash + Σdelta = wallet.cash。 */
  ledgerOpeningCash: Money;
  ledger: LedgerEntry[];
  processedCommands: ProcessedCommand[];
  counters: IdCounters;
  stats: Stats;
  flags: GameFlags;
}

export const SCHEMA_VERSION = 2;
/** 账本与命令表的保留条数（docs/plan/06-tech.md §4.3、§5.1 技术设定）。 */
export const LEDGER_CAP = 500;
export const PROCESSED_COMMANDS_CAP = 500;
export const ORDER_HISTORY_CAP = 50;
