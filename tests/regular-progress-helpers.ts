// #92 熟客进度测试专用夹具：合法合成测试状态（先过现有不变量），不代表自然 5 熟客可达性。
// 不含私人资料；客户名取正式配置候选或 v3 迁移旧客户的“街坊”。

import { CONVERSION_RNG_LABEL, deriveRng, VISITOR_RNG_LABEL } from '../src/domain';
import type { Customer, GameConfig, GameState, Order, Visit } from '../src/domain';
import { newState, sampleConfig } from './helpers';

export function regularConfig(customerFlow = true): GameConfig {
  const c = structuredClone(sampleConfig());
  c.features.customerFlow = customerFlow;
  return c;
}

export const oid = (n: number): string => `or_${String(n).padStart(6, '0')}`;
export const cid = (n: number): string => `cu_${String(n).padStart(6, '0')}`;
export const vid = (n: number): string => `vs_${String(n).padStart(6, '0')}`;

export interface Spec {
  /** 是否已入群（经一次成功赠送来访）。 */
  joined: boolean;
  /** 已累计的归属履约单数；订单本身视为已被 history 裁剪。 */
  delivered?: number;
  /** 覆盖候选序号；null 表示 v3 迁移旧客户（candidateKey=null、名“街坊”）。 */
  candidate?: number | null;
}

/** 每位客户一条来访；入群者为首次成功赠送；履约引用的订单序号在 counters 内但已裁剪。 */
export function world(specs: Spec[], config: GameConfig = regularConfig(), sessionId = 'regular-progress'): GameState {
  const s = newState(config, sessionId);
  const byId: Record<string, Customer> = {};
  const visits: Record<string, Visit> = {};
  let nextOrder = 100;
  specs.forEach((spec, i) => {
    const id = cid(i + 1);
    const visitId = vid(i + 1);
    const candidate = spec.candidate === null ? null : config.customers.candidates[spec.candidate ?? i]!;
    const fruitId = candidate?.preferenceFruitId ?? 'apple';
    const delivered = spec.delivered ?? 0;
    const first = delivered > 0 ? oid(++nextOrder) : null;
    if (delivered > 1) nextOrder += delivered - 1;
    const last = delivered > 0 ? oid(nextOrder) : null;
    byId[id] = {
      id,
      candidateKey: candidate?.key ?? null,
      name: candidate?.name ?? '街坊',
      preference: { fruitId, discovered: true, discoveredByVisitId: visitId },
      joined: spec.joined ? { visitId, seq: i + 1, method: 'gift' } : null,
      fulfillment: { deliveredOrders: delivered, firstDeliveredOrderId: first, lastDeliveredOrderId: last },
      cooldownUntilMs: 0,
    };
    visits[visitId] = spec.joined
      ? { id: visitId, customerId: id, status: 'ended', remainingMs: null, interaction: { kind: 'gift', fruitId, qty: 1, converted: true }, endReason: 'converted' }
      : { id: visitId, customerId: id, status: 'ended', remainingMs: null, interaction: null, endReason: 'dismissed' };
  });
  s.seq = specs.length + 1;
  s.customers = {
    started: config.features.customerFlow,
    rng: { visitor: deriveRng(s.rng, VISITOR_RNG_LABEL), conversion: deriveRng(s.rng, CONVERSION_RNG_LABEL) },
    nextVisitAtMs: config.features.customerFlow ? 3_600_000 : 0,
    byId,
    visits,
    activeVisitId: null,
  };
  s.counters = { ...s.counters, customer: specs.length, visit: specs.length, order: Math.max(s.counters.order, nextOrder + 10) };
  return s;
}

/** 给客户加一张已接取的归属单（需求 1 苹果）；同步冻结与库存，保持不变量。 */
export function activeCustomerOrder(s: GameState, customerId: string): string {
  const id = oid(s.counters.order + 1);
  const order: Order = {
    id,
    templateId: 'small',
    status: 'active',
    sourceKind: 'customer',
    customerId,
    demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
    reward: 300,
    penalty: 100,
    durationMs: 180_000,
    remainingMs: 180_000,
    frozenAmount: 100,
  };
  s.orders = { ...s.orders, active: [...s.orders.active, id], byId: { ...s.orders.byId, [id]: order } };
  s.counters = { ...s.counters, order: s.counters.order + 1 };
  s.wallet = { ...s.wallet, frozen: s.wallet.frozen + 100 };
  s.inventory = { ...s.inventory, fruits: { ...s.inventory.fruits, apple: (s.inventory.fruits.apple ?? 0) + 1 } };
  return id;
}
