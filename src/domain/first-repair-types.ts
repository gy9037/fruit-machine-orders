import type { ItemInstance } from './types';
import type { Ratio } from './math';

export type RepairRole = 'power' | 'drive' | 'dispense';
/** 永久引用不依赖命令/账本的 500 条窗口。seq 是状态提交序号。 */
export interface RepairRef { commandId: string; ref: string; seq: number }
export interface RepairOrigin { itemId: string; defId: string; quality: string; source: ItemInstance['source'] }
export interface RepairCustody {
  item: ItemInstance;
  sale: RepairRef;
  channel: 'lowprice' | 'buyback';
  round: number | null;
  receivedMinor: number;
  cycle: number;
}
export interface RepairPart {
  origin: RepairOrigin | null;
  holding: { status: 'unissued' } | { status: 'owned' } | { status: 'custody'; receipt: RepairCustody } | { status: 'consumed'; repair: RepairRef };
  sales: number;
  reclaims: number;
  soldMinor: number;
  reclaimedMinor: number;
  lastReclaim: RepairRef | null;
}
export interface CalibrationSnapshot {
  id: string;
  start: RepairRef;
  paidValue: Ratio;
  bet: 1;
  rate: Ratio;
  grant: { fruitId: 'apple'; qty: 20 };
}
export type Calibration = { status: 'not-started' }
  | { status: 'pending'; snapshot: CalibrationSnapshot }
  | { status: 'completed'; snapshot: CalibrationSnapshot; complete: RepairRef };
export type FirstRepair =
  | { mode: 'legacy'; version: 1; fromSchema: number; fromConfigId: string; atSeq: number }
  | {
    mode: 'required'; version: 1;
    parts: Record<RepairRole, RepairPart>;
    box: null | { boxId: string; purchase: RepairRef; paidMinor: 1200; itemIds: [string, string]; completedSeq: number | null };
    teachingInsert: null | { transaction: RepairRef; amountMinor: number };
    calibration: Calibration;
    selfTaste: 'not-enabled';
  };
