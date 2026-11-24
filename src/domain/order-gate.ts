// 接单、交单能不能做。acceptOrder / deliverOrder 和日任务资格共用这一份，不另写条件。
import type { GameConfig } from './config';
import { currentModifiers } from './components';
import { exceedsDailyCeiling } from './daily-ceiling';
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

/** 交单会加到售果、配装售果和完成订单计数上的量。和 updateGrowth 里 OrderDelivered 的口径一致。 */
export function deliverCounterAdds(state: GameState, order: Order, config: GameConfig): { fruit: number; equipped: number; orders: number } {
  let fruit = 0;
  let equipped = 0;
  let qualified = 0;
  let itemDemand = false;
  const excluded = { ...state.growth.excludedFruit };
  const equippedBal = { ...state.growth.equippedFruit };
  for (const demand of order.demands) {
    if (demand.kind !== 'fruit') {
      itemDemand = true;
      continue;
    }
    const teaching = Math.min(excluded[demand.fruitId] ?? 0, demand.qty);
    if (teaching > 0) excluded[demand.fruitId] = (excluded[demand.fruitId] ?? 0) - teaching;
    const left = demand.qty - teaching;
    qualified += left;
    const price = config.fruits.find((item) => item.id === demand.fruitId)?.priceMinor ?? 0;
    fruit += left * price;
    const taken = Math.min(equippedBal[demand.fruitId] ?? 0, left);
    if (taken > 0) equippedBal[demand.fruitId] = (equippedBal[demand.fruitId] ?? 0) - taken;
    equipped += taken * price;
  }
  const reward = order.status === 'offered' ? payoutReward(state, order, config) : order.reward;
  return { fruit, equipped, orders: reward > 0 && (qualified > 0 || itemDemand) ? 1 : 0 };
}

/** 交单会不会把成长累计值推过读档上限。命令拒绝和发卡资格用的是同一份。 */
export function deliverExceedsDailyCeiling(state: GameState, order: Order, config: GameConfig): boolean {
  const adds = deliverCounterAdds(state, order, config);
  return exceedsDailyCeiling(state.growth.paidFruitBaseMinor + adds.fruit, 'sell_any', config)
    || exceedsDailyCeiling(state.growth.equippedSaleMinor + adds.equipped, 'equipped_sale', config)
    || exceedsDailyCeiling(state.growth.paidOrderCount + adds.orders, 'fulfil', config);
}

/** 现在就能接并交，或已经接上且交得出。和两条命令的拒绝条件是同一份。 */
export function orderCanBeFulfilled(state: GameState, order: Order, config: GameConfig): boolean {
  const reward = order.status === 'offered' ? payoutReward(state, order, config) : order.reward;
  if (!Number.isSafeInteger(reward) || reward <= 0) return false;
  if (deliverExceedsDailyCeiling(state, order, config)) return false;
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
