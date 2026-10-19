// 领域事件：只用于表现与日志，不参与状态推导（docs/plan/06-tech.md §4.4）。T2 起随玩法扩展。

import type { RejectReason } from './errors';
import type { BasePayout, FruitId, Money, SpinId, SymbolId } from './types';

export type DomainEvent =
  | { type: 'NoopApplied'; seq: number }
  | { type: 'DebugNoted'; seq: number; note: string }
  | { type: 'CommandRejected'; seq: number; commandType: string; reason: RejectReason }
  // 机台（T2）。SpinResolved 供跑灯播放到已定格；发奖只由 CompleteSpin 提交，不由动画结束事件触发。
  | { type: 'BetPlaced'; seq: number; symbolId: SymbolId; amount: number; previous: number }
  | { type: 'BetsCleared'; seq: number }
  | {
      type: 'SpinResolved';
      seq: number;
      spinId: SpinId;
      cost: Money;
      stops: number[];
      base: BasePayout[];
      fruitGrant: Record<FruitId, number>;
      newRemainders: Record<FruitId, Money>;
    }
  | {
      type: 'SpinCompleted';
      seq: number;
      spinId: SpinId;
      fruitGrant: Record<FruitId, number>;
      newRemainders: Record<FruitId, Money>;
      /** false：落点图案未押（空奖）。 */
      won: boolean;
    }
  | { type: 'FruitSold'; seq: number; fruitId: FruitId; qty: number; amount: Money }
  | { type: 'RemainderSold'; seq: number; fruitId: FruitId; amount: Money };
