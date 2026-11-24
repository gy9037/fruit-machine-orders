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

/** R5A：教程首抽的真实投币开奖快照。start 是 StartSpin 的永久引用；complete 是整局入库的永久引用。 */
export interface TutorialSpin {
  start: RepairRef;
  spinId: string;
  bet: 1;
  rate: Ratio;
  grant: { fruitId: 'apple'; qty: 20 };
  complete: RepairRef | null;
}

/** R5A：第一笔生意（真实 SellFruit 成交）的永久证据，用于引导收尾与存档核对。 */
export interface TutorialSale {
  sale: RepairRef;
  fruitId: 'apple';
  qty: number;
  amountMinor: number;
}

/**
 * 首修状态：
 * - legacy：历史资格，不要求本次教程。
 * - version 1：旧的三部位 + 校准流程，只用于读取既存存档；新档不再创建。
 * - version 2（R5A + 教程旧马达）：先装教学旧马达 → 买 12 币旧货箱（供电 + 可分隔零件盒）→ 搜箱 → 真实修理供电
 *   → 真实投币押苹果1分 → 固定苹果20 → 散卖 20。旧 v2 存档没有旧马达时仍按原单供电路径读取。
 */
export type FirstRepair =
  | { mode: 'legacy'; version: 1; fromSchema: number; fromConfigId: string; atSeq: number }
  | {
    mode: 'required'; version: 1;
    parts: Record<RepairRole, RepairPart>;
    box: null | { boxId: string; purchase: RepairRef; paidMinor: 1200; itemIds: string[]; completedSeq: number | null };
    teachingInsert: null | { transaction: RepairRef; amountMinor: number };
    calibration: Calibration;
    selfTaste: 'not-enabled';
  }
  | {
    mode: 'required'; version: 2;
    /** power 为首修供电件；drive 为新档教学旧马达（旧 v2 存档可为未生成）；dispense 恒未生成。 */
    parts: Record<RepairRole, RepairPart>;
    box: null | { boxId: string; purchase: RepairRef; paidMinor: 1200; itemIds: string[]; completedSeq: number | null };
    teachingInsert: null | { transaction: RepairRef; amountMinor: number };
    teachingSpin: TutorialSpin | null;
    teachingSale: TutorialSale | null;
    selfTaste: 'not-enabled';
  };
