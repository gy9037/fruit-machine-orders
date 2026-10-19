// 领域状态类型。字段为 T0 最小骨架，T1 起按 docs/plan/06-tech.md §5 扩展。
// 约束：GameState 必须可 JSON 往返——不含函数、类实例、Map、Date、undefined 字段。

import type { RngState } from './rng';

/** 非负安全整数，单位为资金最小单位（MONEY_SCALE 见配置）。 */
export type Money = number;
export type FruitId = string;
export type ItemId = string;
export type SlotId = string;
export type SymbolId = string;

export interface Wallet {
  cash: Money;
  frozen: Money;
  recoveryOutstanding: Money;
}

export interface Inventory {
  fruits: Record<FruitId, number>;
  remainders: Record<FruitId, Money>;
  /** 物品实例；T1 定义 ItemInstance。 */
  items: Record<ItemId, never>;
}

export interface MachineState {
  machineId: string;
  bets: Record<SymbolId, number>;
  slots: Record<SlotId, ItemId | null>;
  /** T2 定义 PendingSpin／SpinRecord。 */
  pendingSpin: null;
  lastSpin: null;
}

export interface OrderBoard {
  offered: string[];
  active: string[];
  /** T3 定义 Order。 */
  byId: Record<string, never>;
  history: string[];
}

export interface TimerState {
  refillElapsedMs: number;
}

export type LedgerReason = 'debug';

export interface LedgerEntry {
  seq: number;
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
  resultRef?: string;
}

export interface Stats {
  commandsApplied: number;
}

export interface GameFlags {
  debugTainted: boolean;
}

export interface GameState {
  schemaVersion: number;
  sessionId: string;
  configId: string;
  rng: RngState;
  seq: number;
  lastCommandSeq: number;
  wallet: Wallet;
  inventory: Inventory;
  machine: MachineState;
  orders: OrderBoard;
  /** T4 定义 BoxSession；同时最多一个搜箱会话。 */
  boxes: null;
  timers: TimerState;
  ledger: LedgerEntry[];
  processedCommands: ProcessedCommand[];
  stats: Stats;
  flags: GameFlags;
}

export const SCHEMA_VERSION = 1;
/** 账本与命令表的保留条数（docs/plan/06-tech.md §4.3、§5.1 技术设定）。 */
export const LEDGER_CAP = 500;
export const PROCESSED_COMMANDS_CAP = 500;
