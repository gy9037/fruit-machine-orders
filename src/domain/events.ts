// 领域事件：只用于表现与日志，不参与状态推导（docs/plan/06-tech.md §4.4）。T2 起随玩法扩展。

import type { RejectReason } from './errors';
import type { Ratio } from './math';
import type { BasePayout, BoxEntry, BoxId, CustomerId, CustomerJoinEvidence, FruitId, ItemDefId, ItemId, Money, OrderId, QualityId, SlotId, SpinId, SymbolId, VisitEndReason, VisitId } from './types';

export type DomainEvent =
  | { type: 'TaskDayChanged'; seq: number; date: string }
  | { type: 'TaskRewardClaimed'; seq: number; taskId: string; amount: Money }
  | { type: 'GuideCompleted'; seq: number }
  | { type: 'GrowthStageTracked'; seq: number; stage: 'R1' | 'R2' | 'R3' | 'R4' }
  /** 阶段第一次永久达成。Tick 盖章时也发，保存策略据此立即落盘。 */
  | { type: 'GrowthStageReached'; seq: number; stage: 'R1' | 'R2' | 'R3' | 'R4' }
  | { type: 'GrowthIntroDismissed'; seq: number }
  /** 玩家确认看过该阶段的完成提示。不发奖。 */
  | { type: 'GrowthStageAcknowledged'; seq: number; stage: 'R4' }
  | { type: 'GrowthRewardClaimed'; seq: number; stage: 'R2' | 'R3' | 'R4'; family: string; amount: Money }
  /** #209 本次来访交流。按 visitId 去重，不扣果。已知偏好也会发。 */
  | { type: 'VisitConversationCompleted'; seq: number; visitId: VisitId; customerId: CustomerId }
  /** #267 整机等级。本片的现有命令不会发出。 */
  | { type: 'MachineLevelReached'; seq: number; eventId: string; level: number }
  /** #267 开局配装快照已结算。本片的现有开奖不会发出。 */
  | { type: 'QualifiedLoadoutSpinSettled'; seq: number; eventId: string; spinId: string; componentIds: string[] }
  /** #268 活动里的合格首单。 */
  | { type: 'CampaignFirstOrderPaid'; seq: number; eventId: string; buyerId: string; campaignId: string; purchaseOpportunityId: string; amountMinor: Money }
  /** #268 一次独立购买机会履约。同一次机会的多张凭据共用 purchaseOpportunityId。 */
  | { type: 'CommunityPurchaseFulfilled'; seq: number; eventId: string; memberId: string; purchaseOpportunityId: string; amountMinor: Money }
  /** #268 尚未从钱包扣除的活动现金义务，amountMinor 是当前总额。 */
  | { type: 'CampaignPaymentReserved'; seq: number; eventId: string; amountMinor: Money }
  | { type: 'RepairCompleted'; seq: number; role: import('./types').RepairRole; itemId: string }
  | { type: 'RepairItemReclaimed'; seq: number; itemId: string; amount: Money }
  | { type: 'CalibrationStarted'; seq: number; calibrationId: string }
  | { type: 'CalibrationCompleted'; seq: number; calibrationId: string; fruitId: 'apple'; qty: 20 }
  | { type: 'NoopApplied'; seq: number }
  | { type: 'DebugNoted'; seq: number; note: string }
  | { type: 'DailyIncomeGranted'; seq: number; date: string; amount: Money }
  | { type: 'CommandRejected'; seq: number; commandType: string; reason: RejectReason }
  // 机台（T2）。SpinResolved 供跑灯播放到已定格；发奖只由 CompleteSpin 提交，不由动画结束事件触发。
  | { type: 'BetPlaced'; seq: number; symbolId: SymbolId; amount: number; previous: number }
  | { type: 'BetsCleared'; seq: number }
  | {
      type: 'SpinResolved';
      seq: number;
      spinId: SpinId;
      cost: Money;
      /** 机台分开奖（#120）扣的整数分；旧钱包扣注局为 null。 */
      credits: number | null;
      stops: number[];
      /** G-LUCK 本局结果；主停普通图案或旧局为 null。 */
      luck: import('./types').LuckSpinResult | null;
      base: BasePayout[];
      fruitGrant: Record<FruitId, number>;
      newRemainders: Record<FruitId, Money>;
      /** 特殊符号直接加机台积分的奖励价值（#141 R5B）；四果局为 0。 */
      pointGrant: Money;
    }
  | {
      type: 'SpinCompleted';
      seq: number;
      spinId: SpinId;
      fruitGrant: Record<FruitId, number>;
      newRemainders: Record<FruitId, Money>;
      /** 本次加到机台积分的奖励价值（#141 R5B）；四果局为 0。 */
      pointGrant: Money;
      /** G-LUCK 本局结果；主停普通图案或旧局为 null。 */
      luck: import('./types').LuckSpinResult | null;
      /** false：落点图案未押（空奖）。 */
      won: boolean;
    }
  | { type: 'AwardCountsErased'; seq: number; luck: number; symbols: number }
  | { type: 'FruitSold'; seq: number; fruitId: FruitId; qty: number; amount: Money }
  /** 赠果离开库存。只冲教学果余额，不计合格销量。排在同一笔的卖出事件之后。 */
  | { type: 'CommunityGiftFruit'; seq: number; fruitId: FruitId; qty: number }
  | { type: 'RemainderSold'; seq: number; fruitId: FruitId; amount: Money }
  // 订单与计时（T3）
  | { type: 'OrderOffered'; seq: number; orderId: OrderId; templateId: string }
  /** 新单归属已入群客户；与 OrderOffered 同一次生成，公开单不发此事件。 */
  | { type: 'CustomerOrderAttributed'; seq: number; orderId: OrderId; customerId: CustomerId }
  | { type: 'OrderAccepted'; seq: number; orderId: OrderId; frozen: Money; remainingMs: number }
  | { type: 'OrderRejected'; seq: number; orderId: OrderId }
  | { type: 'OrderDelivered'; seq: number; orderId: OrderId; reward: Money; unfrozen: Money }
  | { type: 'OrderCancelled'; seq: number; orderId: OrderId; forfeited: Money }
  | { type: 'OrderExpired'; seq: number; orderId: OrderId; forfeited: Money }
  /** 剩余有效时间首次降到 30 秒内，只提示一次。 */
  | { type: 'OrderNearDeadline'; seq: number; orderId: OrderId; remainingMs: number }
  /** 补单周期到点；offered 为本周期实际补入张数（空位不足时少于配置）。 */
  | { type: 'RefillTicked'; seq: number; offered: number }
  // 箱子与组件（T4）。BoxBought 只给件数与占格，不含未揭晓件的名称／品质。
  | { type: 'BoxBought'; seq: number; boxId: BoxId; boxTypeId: string; price: Money; cells: Array<BoxEntry['cells']> }
  /** 入场结束，开始逐件揭晓。 */
  | { type: 'BoxOpened'; seq: number; boxId: BoxId }
  | { type: 'BoxItemRevealed'; seq: number; boxId: BoxId; index: number; itemId: ItemId; defId: ItemDefId; quality: QualityId }
  /** 整箱原子入库；每个 boxId 只发生一次。 */
  | { type: 'BoxCompleted'; seq: number; boxId: BoxId; itemIds: ItemId[] }
  | { type: 'ItemsSold'; seq: number; itemIds: ItemId[]; amount: Money }
  // 店铺周期收购（#115）
  | { type: 'BuybackRefreshed'; seq: number; round: number }
  | {
      type: 'BuybackSold';
      seq: number;
      round: number;
      itemIds: ItemId[];
      lines: Array<{ defId: ItemDefId; qty: number; unitPrice: Money }>;
      amount: Money;
    }
  /** 低价兜售（#117）：basePrice 为目录基础价，unitPrice 为其 60%。 */
  | {
      type: 'LowPriceSold';
      seq: number;
      itemIds: ItemId[];
      lines: Array<{ defId: ItemDefId; qty: number; basePrice: Money; unitPrice: Money }>;
      amount: Money;
    }
  /** replaced：被替换回仓的旧件，空槽安装为 null。 */
  | { type: 'ComponentInstalled'; seq: number; slotId: SlotId; itemId: ItemId; replaced: ItemId | null }
  | { type: 'ComponentUninstalled'; seq: number; slotId: SlotId; itemId: ItemId }
  // 机台分账与组件升级（#120）。value／residue 为机台金币价值（最小单位，约分有理数）。
  | { type: 'CoinsInserted'; seq: number; amount: Money; value: Ratio }
  /** cause：withdraw 为玩家退币；settle 为改变每分成本的装配操作按原成本结清。 */
  | { type: 'CoinsWithdrawn'; seq: number; amount: Money; residue: Ratio; cause: 'withdraw' | 'settle' }
  | { type: 'ComponentUpgraded'; seq: number; itemId: ItemId; pathId: string; from: number; to: number; consumed: ItemId[] }
  | { type: 'ComponentConverted'; seq: number; itemId: ItemId; from: { pathId: string; level: number }; to: { pathId: string; level: number } }
  // 客户来访（v0.6 2a）：到达与离店只记录调度事实，不代表入群或成为熟客。
  | {
      type: 'VisitArrived';
      seq: number;
      visitId: VisitId;
      customerId: CustomerId;
      candidateKey: string;
      name: string;
      remainingMs: number;
    }
  | {
      type: 'VisitLeft';
      seq: number;
      visitId: VisitId;
      customerId: CustomerId;
      reason: VisitEndReason;
      nextVisitAtMs: number;
    }
  | { type: 'PreferenceDiscovered'; seq: number; visitId: VisitId; customerId: CustomerId; fruitId: FruitId }
  // 客户转化（v0.6 2b）：结算事件已含转化结果；CustomerJoined 只在成功时出现。
  | {
      type: 'GiftSettled';
      seq: number;
      visitId: VisitId;
      customerId: CustomerId;
      fruitId: FruitId;
      converted: boolean;
    }
  | { type: 'RecommendSettled'; seq: number; visitId: VisitId; customerId: CustomerId; converted: boolean }
  /**
   * #141 推荐购买结算：bought=false 表示客户没买（不扣库存、不入账、不入群）；
   * 成交后是否入群由随后的 CustomerJoined 事件表示，本事件只报成交事实与金额。
   */
  | {
      type: 'PurchaseSettled';
      seq: number;
      visitId: VisitId;
      customerId: CustomerId;
      fruitId: FruitId;
      qty: number;
      amount: Money;
      bought: boolean;
      /** 成交后是否在本次来访首次入群；已入群者再成交、或群满跳过入群抽签时为 false。 */
      joined: boolean;
      /** 成交但因群满未抽入群时为 'capacity'；其余为 null。 */
      joinSkipped: 'capacity' | null;
    }
  | {
      type: 'CustomerJoined';
      seq: number;
      visitId: VisitId;
      customerId: CustomerId;
      method: CustomerJoinEvidence['method'];
    }
  // R4 A 简单校准（T5）：清算金额与补助分列；无欠款。
  | {
      type: 'RecoveryClaimed';
      seq: number;
      liquidated: Money;
      grant: Money;
      fruits: Array<{ fruitId: FruitId; qty: number }>;
      remainders: FruitId[];
      itemIds: ItemId[];
      cooldownMs: number;
    };
