// 熟客只读进度（#92）：沿用现行项目默认显示口径 C1（system-spec §11.1/11.4，PR72 已显示），
// 不是新规则批准，也不是阶段通关。只读持久 customers.byId 的 joined／fulfillment 摘要，
// 不读订单 history／账本，不写状态、存储或随机流；导入替换后自然只反映新 state。

import type { Customer, CustomerId, GameState } from '../domain';

/** 第一阶段“5 位社群熟客”目标人数（docs/story/00-world.md:72 已确认方向）；不进配置或存档。 */
export const REGULAR_GOAL = 5;

/** 现行熟客判定：已入群，且至少完成过一单归属本人的预定。 */
export const isRegular = (customer: Customer): boolean =>
  customer.joined !== null && customer.fulfillment.deliveredOrders > 0;

export interface RegularProgress {
  /** 已入群的不同客户数（群成员）。 */
  members: number;
  /** 熟客的不同客户数；同人多单只计 1。 */
  regulars: number;
  regularIds: CustomerId[];
  goal: number;
  /** 距目标尚缺人数，不为负。 */
  remaining: number;
  /** 仅指熟客子目标已达到，不代表阶段完成。 */
  reached: boolean;
}

/** 按稳定 customerId（byId 键）去重计数；同名不同 ID 分别计。 */
export function regularProgress(state: GameState): RegularProgress {
  let members = 0;
  const regularIds: CustomerId[] = [];
  for (const [id, customer] of Object.entries(state.customers.byId)) {
    if (customer.joined === null) continue;
    members += 1;
    if (isRegular(customer)) regularIds.push(id);
  }
  const regulars = regularIds.length;
  return {
    members,
    regulars,
    regularIds,
    goal: REGULAR_GOAL,
    remaining: Math.max(0, REGULAR_GOAL - regulars),
    reached: regulars >= REGULAR_GOAL,
  };
}

/** 进度文案：未达成显示 x/5 与尚缺；达成只说“熟客目标已达成”，超过 5 仍给出实际人数。 */
export function regularProgressText(p: RegularProgress): string {
  if (!p.reached) return `熟客 ${p.regulars}/${p.goal} · 还差 ${p.remaining} 位`;
  if (p.regulars === p.goal) return `熟客 ${p.regulars}/${p.goal} · 熟客目标已达成`;
  return `熟客 ${p.regulars} 位 · 目标 ${p.goal} 位 · 熟客目标已达成`;
}
