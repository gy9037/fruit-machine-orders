// 接单、交单能不能做。acceptOrder / deliverOrder 和日任务资格共用这一份，不另写条件。
import type { GameConfig } from './config';
import { currentModifiers } from './components';
import type { RejectReason } from './errors';
import { availableFruit } from './fruit-reserve';
import { scaleFloor } from './math';
import type { GameState, ItemId, Money, Order, OrderDemand } from './types';

/** 接单时锁进订单的实际到账。待接单乘上当前插件的订单报酬；已经接上的用锁定值。 */
export function payoutReward(state: GameState, order: Order, config: GameConfig): Money {
  if (order.status !== 'offered') return order.reward;
  return scaleFloor(order.reward, currentModifiers(state, config).orderReward);
}

export function deliverableItems(state: GameState, defId: string): ItemId[] {
  return Object.values(state.inventory.items)
    .filter((item) => item.defId === defId && item.kind === 'junk' && item.location === 'warehouse')
    .map((item) => item.id)
    .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
}

export function demandAvailable(state: GameState, demand: OrderDemand): number {
  return demand.kind === 'fruit' ? availableFruit(state, demand.fruitId) : deliverableItems(state, demand.defId).length;
}

export function acceptRefusal(state: GameState, order: Order, config: GameConfig): { reason: RejectReason; detail: string } | null {
  if (order.status !== 'offered' || (!config.features.publicOrders && order.sourceKind === 'public')) {
    return { reason: 'E_ORDER_NOT_OFFERED', detail: `${order.id} ${order.status}` };
  }
  if (state.orders.active.length >= config.orders.activeCap) {
    return { reason: 'E_ORDER_ACTIVE_CAP', detail: `${state.orders.active.length} ≥ ${config.orders.activeCap}` };
  }
  const available = state.wallet.cash - state.wallet.frozen;
  const required = order.penalty + config.orders.acceptReserveMinor;
  if (available < required) return { reason: 'E_INSUFFICIENT_FUNDS', detail: `available ${available} < ${required}` };
  return null;
}

export function deliverRefusal(state: GameState, order: Order): { reason: RejectReason; detail: string } | null {
  if (order.status !== 'active') return { reason: 'E_ORDER_NOT_ACTIVE', detail: `${order.id} ${order.status}` };
  if (order.remainingMs === null || order.remainingMs <= 0) return { reason: 'E_ORDER_NOT_ACTIVE', detail: `${order.id} deadline` };
  const shortages: string[] = [];
  const items = { ...state.inventory.items };
  for (const demand of order.demands) {
    if (demand.kind === 'fruit') {
      const owned = availableFruit(state, demand.fruitId);
      if (owned < demand.qty) shortages.push(`${demand.fruitId} ${owned}/${demand.qty}`);
    } else {
      const pool = deliverableItems(state, demand.defId).filter((id) => items[id] !== undefined);
      if (pool.length < demand.qty) shortages.push(`${demand.defId} ${pool.length}/${demand.qty}`);
      else for (const id of pool.slice(0, demand.qty)) delete items[id];
    }
  }
  if (shortages.length > 0) return { reason: 'E_ORDER_INSUFFICIENT', detail: shortages.join(', ') };
  if (!Number.isSafeInteger(state.wallet.cash + order.reward)) return { reason: 'E_INVALID_PARAMS', detail: 'cash overflow' };
  if (!Number.isSafeInteger(state.stats.ordersDelivered + 1)) return { reason: 'E_INVALID_PARAMS', detail: 'ordersDelivered overflow' };
  if (order.sourceKind === 'customer' && order.customerId !== null) {
    const fulfilled = state.customers.byId[order.customerId];
    const deliveredOrders = (fulfilled?.fulfillment.deliveredOrders ?? 0) + 1;
    if (!Number.isSafeInteger(deliveredOrders) || deliveredOrders > state.counters.order) {
      return { reason: 'E_INVALID_PARAMS', detail: 'customer deliveredOrders overflow' };
    }
  }
  return null;
}

/** 现在就能接并交，或已经接上且交得出。和两条命令的拒绝条件是同一份。 */
export function orderCanBeFulfilled(state: GameState, order: Order, config: GameConfig): boolean {
  const reward = order.status === 'offered' ? payoutReward(state, order, config) : order.reward;
  if (!Number.isSafeInteger(reward) || reward <= 0) return false;
  if (order.status === 'offered') {
    if (acceptRefusal(state, order, config) !== null) return false;
    const active: Order = { ...order, status: 'active', reward, remainingMs: order.durationMs, frozenAmount: order.penalty };
    const preview: GameState = {
      ...state,
      wallet: { ...state.wallet, frozen: state.wallet.frozen + order.penalty },
      orders: { ...state.orders, active: [...state.orders.active, order.id] },
    };
    return deliverRefusal(preview, active) === null;
  }
  return order.status === 'active' && deliverRefusal(state, order) === null;
}
