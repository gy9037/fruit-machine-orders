// 订单板与计时：生成、接取冻结、一次交齐、取消／超时罚没、补单（docs/plan/01-system.md §5、§9.3；
// 02-economy.md §4.2；06-tech.md §5.5、§6）。纯函数；序号消耗与命令表由 reducer 统一包裹。
// 订单报酬修正（order_reward）在接取时锁定到 order.reward；搜箱／揭晓的推进与暂停分段见 boxes.ts。

import type { Command } from './commands';
import { advanceBox } from './boxes';
import {
  bindReservation,
  communityPoolExtra,
  declineCommunityBasket,
  demandVisible,
  shiftHiddenDemands,
  duePending,
  dueRejections,
  fulfillCommunityBasket,
  markDemandLapsed,
  markRejectionSettled,
  noteAccepted,
  noteDelivered,
  noteFailed,
  noteRejected,
  ordinaryCandidates,
  placeOrdinary,
  reservationCandidates,
  retireOfferedOrder,
  scheduleCampaignInvites,
  syncNamedMembers,
} from './community';
import { availableFruit } from './fruit-reserve';
import { currentModifiers } from './components';
import type { GameConfig, OrderTemplate, PauseContext } from './config';
import { advanceVisitors } from './customers';
import { addBusinessMs } from './growth';
import { COMMUNITY_PILOT } from './growth-systems-pilot';
import { advanceShop } from './shop';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { addLedger } from './machine';
import { isSafeNonNegative, scaleFloor } from './math';
import { deriveRng, pickWeighted } from './rng';
import type { RngState } from './rng';
import { ORDER_HISTORY_CAP } from './types';
import type { CustomerId, GameState, ItemId, Money, Order, OrderBoard, OrderDemand, OrderId, OrderSourceKind, OrderStatus } from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** 单次 Tick 计入的有效时间上限；超出部分视为离线暂停（06-tech §6.1 技术设定）。 */
export const MAX_TICK_MS = 1000;
/** 临近到期提醒阈值（系统 §5.5 已确认 30 秒，非经济参数）。 */
export const ORDER_WARNING_MS = 30_000;

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

// ── 生成 ──────────────────────────────────────────────

/** 需求基础价值 V：水果按单价，杂物按物品定义基础价（经济 §4.2；旧杂物基础价与旧回收价相同）。 */
export function demandValue(demands: readonly OrderDemand[], config: GameConfig): Money {
  let total = 0;
  for (const d of demands) {
    const unit =
      d.kind === 'fruit'
        ? config.fruits.find((f) => f.id === d.fruitId)?.priceMinor
        : config.items.find((i) => i.id === d.defId)?.basePriceMinor;
    if (unit === undefined) throw new Error(`demandValue: 需求 ${d.kind === 'fruit' ? d.fruitId : d.defId} 无基础价值`);
    total += unit * d.qty;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError(`demandValue: ${total} 超出安全整数`);
  return total;
}

/** 归属流标签：从抽完模板后的主 RNG 稳定派生，只读不推进，因此不新增存档字段。 */
const ATTRIBUTION_RNG_LABEL = 'customers.attribution';

/** 只有全部需求都是水果的模板才可能归属客户；杂物／混合模板一律公开。 */
function isFruitTemplate(template: OrderTemplate): boolean {
  return template.demands.every((demand) => demand.kind === 'fruit');
}

/**
 * 模板已抽出后决定来源（系统 §3.3；NS §2.5）：公开权重 1，每个兼容的已入群客户权重 4。
 * 兼容＝模板水果需求包含客户偏好水果；只归属 joined !== null 的客户。
 * 没有兼容客户时直接公开，不抽归属随机；feature 关闭时不读取客户。
 * 本阶段没有熟客标记，regular 权重留 v0.7。
 */
function attributeOrderWithPublicSource(
  state: GameState,
  config: GameConfig,
  template: OrderTemplate,
  afterTemplate: RngState,
): { sourceKind: OrderSourceKind; customerId: CustomerId | null } {
  const publicOrder = { sourceKind: 'public' as const, customerId: null };
  if (!config.features.customerFlow || !isFruitTemplate(template)) return publicOrder;

  const demandedFruits = new Set(
    template.demands.flatMap((demand) => (demand.kind === 'fruit' ? [demand.fruitId] : [])),
  );
  const candidates = Object.values(state.customers.byId)
    .filter(
      (customer) =>
        customer.joined !== null &&
        customer.preference.discovered &&
        demandedFruits.has(customer.preference.fruitId),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (candidates.length === 0) return publicOrder;

  const weights = [
    config.customers.attributionWeights.public,
    ...candidates.map(() => config.customers.attributionWeights.joined),
  ];
  const draw = pickWeighted(deriveRng(afterTemplate, ATTRIBUTION_RNG_LABEL), weights);
  if (draw.value === 0) return publicOrder;
  const customer = candidates[draw.value - 1];
  if (customer === undefined) throw new Error('attributeOrder: 客户下标越界');
  return { sourceKind: 'customer', customerId: customer.id };
}

/** #255: public source is preserved behind a default-off configuration switch.
 * Mixed/item templates and no matching preference fall back to joined customers only.
 * Attribution uses a derived stream and does not advance the main template RNG.
 */
function attributeOrder(
  state: GameState, config: GameConfig, template: OrderTemplate, afterTemplate: RngState,
): { sourceKind: OrderSourceKind; customerId: CustomerId | null } {
  if (config.features.publicOrders) return attributeOrderWithPublicSource(state, config, template, afterTemplate);
  const joined = Object.values(state.customers.byId).filter(c => c.joined !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
  const fruits = new Set(template.demands.flatMap(d => d.kind === 'fruit' ? [d.fruitId] : []));
  const matching = joined.filter(c => c.preference.discovered && fruits.has(c.preference.fruitId));
  const candidates = matching.length > 0 ? matching : joined;
  const draw = pickWeighted(deriveRng(afterTemplate, ATTRIBUTION_RNG_LABEL), candidates.map(() => config.customers.attributionWeights.joined));
  const customer = candidates[draw.value];
  if (customer === undefined) throw new Error('attributeOrder: no joined customer');
  return { sourceKind: 'customer', customerId: customer.id };
}

/** 按模板权重抽一张新订单并写入 offered；快照需求、报酬、冻结赔偿与期限。 */
function generateOrder(state: GameState, config: GameConfig): { state: GameState; order: Order } {
  const { templates } = config.orders;
  const draw = pickWeighted(
    state.rng,
    templates.map((t) => t.weight),
  );
  const template = templates[draw.value];
  if (template === undefined) throw new Error('generateOrder: 模板下标越界');
  const demands: OrderDemand[] = template.demands.map((d) => ({ ...d }));
  const value = demandValue(demands, config);
  const counter = state.counters.order + 1;
  // 归属只决定来源，不改模板、需求、报酬、冻结、期限或补单数量。
  const attribution = attributeOrder(state, config, template, draw.rng);
  const order: Order = {
    id: `or_${String(counter).padStart(6, '0')}`,
    templateId: template.id,
    status: 'offered',
    demands,
    sourceKind: attribution.sourceKind,
    customerId: attribution.customerId,
    reward: scaleFloor(value, template.reward),
    penalty: scaleFloor(value, template.bond),
    durationMs: template.durationMs,
    remainingMs: null,
    frozenAmount: 0,
  };
  return {
    order,
    state: {
      ...state,
      rng: draw.rng,
      counters: { ...state.counters, order: counter },
      orders: { ...state.orders, offered: [...state.orders.offered, order.id], byId: { ...state.orders.byId, [order.id]: order } },
    },
  };
}

/** Retained hidden public records never consume current customer request capacity. */
export function offeredPoolSize(state: GameState, config: GameConfig): number {
  return state.orders.offered.filter(id => config.features.publicOrders || state.orders.byId[id]?.sourceKind !== 'public').length;
}

/** 预约待接和普通小篮共用的池位。已接订单不占这 4 个位置。 */
export function poolUsed(state: GameState, config: GameConfig): number {
  return offeredPoolSize(state, config) + communityPoolExtra(state);
}

/** 正式社群路径：指定一位已入群客户，不走公开权重。 */
function generateOrderForMember(state: GameState, config: GameConfig, customerId: CustomerId): { state: GameState; order: Order } {
  const made = generateOrder(state, config);
  const order: Order = { ...made.order, sourceKind: 'customer', customerId };
  return {
    order,
    state: {
      ...made.state,
      orders: { ...made.state.orders, byId: { ...made.state.orders.byId, [order.id]: order } },
    },
  };
}

/** 补入至多 count 张，不超过池上限；每张先发 OrderOffered，归属客户时紧跟一次归属事件。 */
export function offerOrders(state: GameState, config: GameConfig, count: number, seq: number): { state: GameState; events: DomainEvent[] } {
  if (!config.features.publicOrders && (!config.features.customerFlow || !Object.values(state.customers.byId).some(c => c.joined !== null))) return { state, events: [] };
  const n = Math.max(0, Math.min(count, config.orders.poolCap - offeredPoolSize(state, config)));
  const events: DomainEvent[] = [];
  let next = state;
  for (let i = 0; i < n; i++) {
    const made = generateOrder(next, config);
    next = made.state;
    events.push({ type: 'OrderOffered', seq, orderId: made.order.id, templateId: made.order.templateId });
    if (made.order.sourceKind === 'customer' && made.order.customerId !== null) {
      events.push({ type: 'CustomerOrderAttributed', seq, orderId: made.order.id, customerId: made.order.customerId });
    }
  }
  return { state: next, events };
}

// ── 列表搬移 ──────────────────────────────────────────

/** 终态写入 history；超过 ORDER_HISTORY_CAP 时裁掉最旧记录并从 byId 删除（ID 不复用，计数器单调）。 */
function finish(board: OrderBoard, order: Order, status: OrderStatus): OrderBoard {
  const done: Order = { ...order, status, remainingMs: null, frozenAmount: 0 };
  const history = [...board.history, order.id];
  const byId = { ...board.byId, [order.id]: done };
  const dropped = history.length - ORDER_HISTORY_CAP;
  for (const id of history.slice(0, Math.max(0, dropped))) delete byId[id];
  return {
    offered: board.offered.filter((id) => id !== order.id),
    active: board.active.filter((id) => id !== order.id),
    byId,
    history: dropped > 0 ? history.slice(dropped) : history,
  };
}

/**
 * 冻结罚没：F 减 P，T 减罚没额。到期罚没全额；取消按 ORDER_CANCEL_FORFEIT_BP（M1 为 10000，与到期一致，系统 §5.4），
 * 罚没不足 P 的部分解冻回可用。
 */
function forfeit(state: GameState, order: Order, status: 'expired' | 'cancelled', config: GameConfig, seq: number): GameState {
  const lost =
    status === 'expired' ? order.frozenAmount : Math.min(order.frozenAmount, scaleFloor(order.frozenAmount, config.orders.cancelForfeit));
  let next: GameState = {
    ...state,
    wallet: { ...state.wallet, cash: state.wallet.cash - lost, frozen: state.wallet.frozen - order.frozenAmount },
    orders: finish(state.orders, order, status),
    stats: {
      ...state.stats,
      ordersExpired: state.stats.ordersExpired + (status === 'expired' ? 1 : 0),
      ordersCancelled: state.stats.ordersCancelled + (status === 'cancelled' ? 1 : 0),
    },
  };
  if (lost < order.frozenAmount) next = addLedger(next, seq, 0, 'unfreeze', order.id);
  next = addLedger(next, seq, -lost, 'order_penalty', order.id);
  return noteFailed(next, order.id, status);
}

function lookup(state: GameState, orderId: unknown): Order | null {
  if (typeof orderId !== 'string') return null;
  return Object.hasOwn(state.orders.byId, orderId) ? (state.orders.byId[orderId] ?? null) : null;
}

// ── 命令 ──────────────────────────────────────────────

/**
 * 接取时锁定的总报酬：履约账本在接取时乘合成系数并快照；赔偿、期限不变，之后拆装不追溯（系统 §7.2）。
 * 待接订单的列表与确认层以此显示“预计报酬”，与接取结果同源。active 及之后的订单返回已锁定值。
 */
export function acceptedReward(state: GameState, order: Order, config: GameConfig): Money {
  if (order.status !== 'offered') return order.reward;
  return scaleFloor(order.reward, currentModifiers(state, config).orderReward);
}

export function acceptOrder(state: GameState, cmd: Cmd<'AcceptOrder'>, config: GameConfig): HandlerResult {
  const order = lookup(state, cmd.orderId);
  if (order === null) return fail('E_ORDER_NOT_FOUND', String(cmd.orderId));
  if (order.status !== 'offered' || (!config.features.publicOrders && order.sourceKind === 'public')) return fail('E_ORDER_NOT_OFFERED', `${order.id} ${order.status}`);
  if (state.orders.active.length >= config.orders.activeCap) {
    return fail('E_ORDER_ACTIVE_CAP', `${state.orders.active.length} ≥ ${config.orders.activeCap}`);
  }
  const available = state.wallet.cash - state.wallet.frozen;
  const required = order.penalty + config.orders.acceptReserveMinor;
  if (available < required) return fail('E_INSUFFICIENT_FUNDS', `available ${available} < ${required}`);

  const seq = state.seq + 1;
  const reward = acceptedReward(state, order, config);
  const accepted = noteAccepted(state, order.id);
  const durationMs = accepted.durationMs ?? order.durationMs;
  const active: Order = { ...order, status: 'active', reward, durationMs, remainingMs: durationMs, frozenAmount: order.penalty };
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, frozen: state.wallet.frozen + order.penalty },
      orders: {
        ...accepted.state.orders,
        offered: accepted.state.orders.offered.filter((id) => id !== order.id),
        active: [...accepted.state.orders.active, order.id],
        byId: { ...accepted.state.orders.byId, [order.id]: active },
      },
      community: accepted.state.community,
    },
    seq,
    0,
    'freeze',
    order.id,
  );
  return {
    ok: true,
    state: next,
    events: [{ type: 'OrderAccepted', seq, orderId: order.id, frozen: order.penalty, remainingMs: order.durationMs }],
    ref: order.id,
  };
}

export function rejectOrder(state: GameState, cmd: Cmd<'RejectOrder'>, config: GameConfig): HandlerResult {
  const order = lookup(state, cmd.orderId);
  if (order === null) return fail('E_ORDER_NOT_FOUND', String(cmd.orderId));
  if (order.status !== 'offered' || (!config.features.publicOrders && order.sourceKind === 'public')) return fail('E_ORDER_NOT_OFFERED', `${order.id} ${order.status}`);
  const seq = state.seq + 1;
  const noted = noteRejected(state, order.id);
  return {
    ok: true,
    state: {
      ...noted,
      orders: finish(noted.orders, order, 'rejected'),
      stats: { ...noted.stats, ordersRejected: noted.stats.ordersRejected + 1 },
    },
    events: [{ type: 'OrderRejected', seq, orderId: order.id }],
    ref: order.id,
  };
}

/** 仓库中可交的杂物实例，按获得顺序（ID 计数）先到先用；箱内与已安装实例、组件不计。 */
export function deliverableItems(state: GameState, defId: string): ItemId[] {
  return Object.values(state.inventory.items)
    .filter((it) => it.defId === defId && it.kind === 'junk' && it.location === 'warehouse')
    .map((it) => it.id)
    .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
}

/** 一项需求当前可交数量（与 deliverOrder 校验同源）：水果按库存，杂物按可交实例。 */
export function demandAvailable(state: GameState, demand: OrderDemand): number {
  return demand.kind === 'fruit' ? availableFruit(state, demand.fruitId) : deliverableItems(state, demand.defId).length;
}

export function deliverOrder(state: GameState, cmd: Cmd<'DeliverOrder'>): HandlerResult {
  const order = lookup(state, cmd.orderId);
  if (order === null) return fail('E_ORDER_NOT_FOUND', String(cmd.orderId));
  if (order.status !== 'active') return fail('E_ORDER_NOT_ACTIVE', `${order.id} ${order.status}`);
  if (order.remainingMs === null || order.remainingMs <= 0) return fail('E_ORDER_NOT_ACTIVE', `${order.id} deadline`);

  // 先全部校验，再一次扣齐；缺任一项整笔拒绝。
  const fruits = { ...state.inventory.fruits };
  const items = { ...state.inventory.items };
  const shortages: string[] = [];
  for (const d of order.demands) {
    if (d.kind === 'fruit') {
      const owned = availableFruit(state, d.fruitId);
      if (owned < d.qty) shortages.push(`${d.fruitId} ${owned}/${d.qty}`);
      else fruits[d.fruitId] = (fruits[d.fruitId] ?? 0) - d.qty;
    } else {
      const pool = deliverableItems(state, d.defId).filter((id) => items[id] !== undefined);
      if (pool.length < d.qty) shortages.push(`${d.defId} ${pool.length}/${d.qty}`);
      else for (const id of pool.slice(0, d.qty)) delete items[id];
    }
  }
  if (shortages.length > 0) return fail('E_ORDER_INSUFFICIENT', shortages.join(', '));
  // 到账后现金与交付计数须是安全整数：越界整笔拒绝，库存、冻结与订单不动（#121）。
  const cash = state.wallet.cash + order.reward;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');
  const ordersDelivered = state.stats.ordersDelivered + 1;
  if (!Number.isSafeInteger(ordersDelivered)) return fail('E_INVALID_PARAMS', 'ordersDelivered overflow');
  // 客户履约计数同口径：+1 后须是安全整数且不超过已生成订单总数，否则提交后违反不变量（#121）。
  if (order.sourceKind === 'customer' && order.customerId !== null) {
    const fulfilled = state.customers.byId[order.customerId];
    const deliveredOrders = (fulfilled?.fulfillment.deliveredOrders ?? 0) + 1;
    if (!Number.isSafeInteger(deliveredOrders) || deliveredOrders > state.counters.order) {
      return fail('E_INVALID_PARAMS', 'customer deliveredOrders overflow');
    }
  }

  const seq = state.seq + 1;
  let next: GameState = {
    ...state,
    wallet: { ...state.wallet, cash, frozen: state.wallet.frozen - order.frozenAmount },
    inventory: { ...state.inventory, fruits, items },
    orders: finish(state.orders, order, 'delivered'),
    stats: { ...state.stats, ordersDelivered },
  };
  // 客户单交付时同事务累计履约摘要；只记事实，不做熟客判定（C1 留 v0.7）。
  if (order.sourceKind === 'customer' && order.customerId !== null) {
    const customer = next.customers.byId[order.customerId];
    if (customer === undefined) throw new Error(`deliverOrder: 未知客户 ${order.customerId}`);
    const fulfillment = customer.fulfillment;
    next = {
      ...next,
      customers: {
        ...next.customers,
        byId: {
          ...next.customers.byId,
          [customer.id]: {
            ...customer,
            fulfillment: {
              deliveredOrders: fulfillment.deliveredOrders + 1,
              firstDeliveredOrderId: fulfillment.firstDeliveredOrderId ?? order.id,
              lastDeliveredOrderId: order.id,
            },
          },
        },
      },
    };
  }
  next = addLedger(next, seq, 0, 'unfreeze', order.id);
  next = addLedger(next, seq, order.reward, 'order_reward', order.id);
  const paid = noteDelivered(next, order, seq);
  return {
    ok: true,
    state: paid.state,
    events: [{ type: 'OrderDelivered', seq, orderId: order.id, reward: order.reward, unfrozen: order.frozenAmount }, ...paid.events],
    ref: order.id,
  };
}

export function cancelOrder(state: GameState, cmd: Cmd<'CancelOrder'>, config: GameConfig): HandlerResult {
  const order = lookup(state, cmd.orderId);
  if (order === null) return fail('E_ORDER_NOT_FOUND', String(cmd.orderId));
  if (order.status !== 'active') return fail('E_ORDER_NOT_ACTIVE', `${order.id} ${order.status}`);
  const seq = state.seq + 1;
  const before = state.wallet.cash;
  const next = forfeit(state, order, 'cancelled', config, seq);
  return {
    ok: true,
    state: next,
    events: [{ type: 'OrderCancelled', seq, orderId: order.id, forfeited: before - next.wallet.cash }],
    ref: order.id,
  };
}

// ── 计时 ──────────────────────────────────────────────

/** 当前计时上下文：离线优先，其次未入库搜箱（opening→search，revealing→reveal），否则正常（系统 §9.3）。 */
export function timerContext(state: GameState, online: boolean): PauseContext | null {
  if (!online) return 'offline';
  if (state.boxes !== null && state.boxes.status === 'opening') return 'search';
  if (state.boxes !== null && state.boxes.status === 'revealing') return 'reveal';
  return null;
}

/**
 * 推进有效时间：先推进搜箱（入场 search → 逐件揭晓 reveal → 整箱入库），再按分段上下文推进订单与补单。
 * 一个 Tick 内整箱完成时，完成前的时长按 search／reveal 计（默认暂停订单、补单），完成后的余时按正常上下文推进。
 * 开奖动画不暂停；离线时搜箱与经营计时均按 timerPolicy 暂停。deltaMs 超过 MAX_TICK_MS 的部分视为离线，不计入。
 * R4 A 冷却只在正常上下文段递减。
 */
export function tick(state: GameState, cmd: Cmd<'Tick'>, config: GameConfig, pausedVisitId: string | null = null): HandlerResult {
  if (!isSafeNonNegative(cmd.deltaMs)) return fail('E_INVALID_PARAMS', `deltaMs ${String(cmd.deltaMs)}`);
  if (typeof cmd.online !== 'boolean') return fail('E_INVALID_PARAMS', `online ${String(cmd.online)}`);
  // 玩家 Tick 超过 1 秒的部分视为没发生。快进辅助自己分段，不从这里放大。
  return runTick(state, Math.min(cmd.deltaMs, MAX_TICK_MS), cmd.online, config, pausedVisitId);
}

/**
 * 按真实 Tick 推进。在线每步最多 1 秒，避免把满池期间积成一次补发。
 * 离线整段暂停，和连续的 1 秒离线 Tick 一样不推进经营时钟。
 */
export function fastForward(state: GameState, config: GameConfig, ms: number, online = true): GameState {
  const whole = Math.max(0, Math.floor(ms));
  if (!online || whole === 0) {
    const result = runTick(state, whole, online, config, null);
    if (!result.ok) throw new Error(result.reason);
    return result.state;
  }
  // 满池时只推进经营时钟，不把这段时间记进补单。到期的那一步才重新开始计。
  let next = state;
  let left = whole;
  while (left > 0) {
    if (nextPendingWait(next) <= 0) {
      const result = runTick(next, 1, true, config, null);
      if (!result.ok) throw new Error(result.reason);
      next = result.state;
      left -= 1;
      continue;
    }
    if (poolUsed(next, config) >= config.orders.poolCap) {
      const wait = nextPendingWait(next);
      const jump = Math.min(left, Math.floor(wait - 1));
      if (jump >= 1) {
        const result = runTick(next, jump, true, config, null);
        if (!result.ok) throw new Error(result.reason);
        next = result.state;
        left -= jump;
        continue;
      }
    }
    const step = onlineStep(next, config, left);
    const result = runTick(next, step, true, config, null);
    if (!result.ok) throw new Error(result.reason);
    next = result.state;
    left -= step;
  }
  return next;
}

function nextPendingWait(state: GameState): number {
  let wait = Number.POSITIVE_INFINITY;
  const business = state.growth.businessMs;
  for (const id of state.community.openIds) {
    const opp = state.community.opportunities[id];
    if (opp?.status !== 'pending' || opp.legacy) continue;
    wait = Math.min(wait, opp.pendingExpiresAtBusinessMs - business);
  }
  return wait;
}

function hasCommunityDemand(state: GameState): boolean {
  return Object.values(state.customers.byId).some((customer) => customer.joined !== null)
    || Object.values(state.community.members).some((member) => member.kind === 'ordinary' && member.inCommunity);
}

function absorbClock(elapsed: number, interval: number, delta: number, budget: number, grant: number): { elapsed: number; budget: number } {
  if (budget > 0 || delta <= 0) return { elapsed, budget };
  const sum = elapsed + delta;
  if (sum < interval) return { elapsed: sum, budget: 0 };
  return { elapsed: 0, budget: grant };
}

export interface CommunityOfferMark {
  at: number;
  kind: 'reservation' | 'ordinary';
  memberId: string;
  reservationBudget: number;
  ordinaryBudget: number;
  reservationReady: boolean;
  ordinaryReady: boolean;
}

const communityOfferLog: CommunityOfferMark[] = [];
let recordingCommunityOffers = false;

/** 满池脚本用来记下每次发单时两边的预算。平时不记录。 */
export function recordCommunityOffers(on: boolean): void {
  recordingCommunityOffers = on;
  communityOfferLog.length = 0;
}

export function communityOfferMarks(): readonly CommunityOfferMark[] {
  return communityOfferLog;
}

function noteCommunityOffer(
  before: GameState,
  after: GameState,
  config: GameConfig,
  kind: 'reservation' | 'ordinary',
  businessAt: number,
  reservationBudget: number,
  ordinaryBudget: number,
): void {
  if (!recordingCommunityOffers) return;
  const created = Object.values(after.community.opportunities).find((opp) => before.community.opportunities[opp.id] === undefined);
  if (created === undefined) return;
  communityOfferLog.push({
    at: created.visibleAtBusinessMs,
    kind,
    memberId: created.memberId,
    reservationBudget,
    ordinaryBudget,
    reservationReady: reservationBudget > 0 && reservationCandidates(before, businessAt).length > 0,
    ordinaryReady: ordinaryBudget > 0 && ordinaryCandidates(before, config, businessAt).length > 0,
  });
}

function bankOfferClocks(state: GameState, config: GameConfig, delta: number): GameState {
  // 预约一个窗口是 refillCount，普通销售一个窗口是 1。已经攒着时不再累加，满池的长时间不会变成下一批。
  const reservation = absorbClock(state.timers.refillElapsedMs, config.orders.refillIntervalMs, delta, state.community.reservationBudget, config.orders.refillCount);
  const ordinary = absorbClock(state.community.ordinaryElapsedMs, COMMUNITY_PILOT.ordinaryDemandIntervalMs, delta, state.community.ordinaryBudget, 1);
  return {
    ...state,
    timers: { ...state.timers, refillElapsedMs: reservation.elapsed },
    community: {
      ...state.community,
      ordinaryElapsedMs: ordinary.elapsed,
      reservationBudget: reservation.budget,
      ordinaryBudget: ordinary.budget,
    },
  };
}

function onlineStep(state: GameState, config: GameConfig, left: number): number {
  if (!config.features.customerFlow) return left;
  const community = hasCommunityDemand(state);
  if (community && (state.community.reservationBudget > 0 || state.community.ordinaryBudget > 0) && poolUsed(state, config) < config.orders.poolCap) return 1;
  if (state.timers.refillElapsedMs >= config.orders.refillIntervalMs) return 1;
  if (state.community.ordinaryElapsedMs >= COMMUNITY_PILOT.ordinaryDemandIntervalMs) return 1;
  const business = state.growth.businessMs;
  let untilExpiry = left;
  for (const id of state.community.openIds) {
    const opp = state.community.opportunities[id];
    if (opp?.status !== 'pending' || opp.legacy) continue;
    const wait = opp.pendingExpiresAtBusinessMs - business;
    if (wait > 0 && wait < untilExpiry) untilExpiry = wait;
  }
  for (const id of state.orders.active) {
    const order = state.orders.byId[id];
    if (order !== undefined && order.remainingMs !== null && order.remainingMs > 0 && order.remainingMs < untilExpiry) {
      untilExpiry = order.remainingMs;
    }
  }
  if (poolUsed(state, config) >= config.orders.poolCap) return Math.max(1, untilExpiry);
  const resLeft = Math.max(0, config.orders.refillIntervalMs - state.timers.refillElapsedMs);
  const ordLeft = Math.max(0, COMMUNITY_PILOT.ordinaryDemandIntervalMs - state.community.ordinaryElapsedMs);
  const untilClock = Math.max(1, Math.min(resLeft === 0 ? config.orders.refillIntervalMs : resLeft, ordLeft === 0 ? COMMUNITY_PILOT.ordinaryDemandIntervalMs : ordLeft));
  return Math.max(1, Math.min(left, untilExpiry, untilClock));
}

function runTick(state: GameState, delta: number, online: boolean, config: GameConfig, pausedVisitId: string | null): HandlerResult {
  const seq = state.seq + 1;
  const events: DomainEvent[] = [];
  let next: GameState = state;
  const segments: Array<{ context: PauseContext | null; ms: number }> = [];
  if (!online) {
    segments.push({ context: 'offline', ms: delta });
  } else {
    next = { ...next, timers: { ...next.timers, activePlayMs: next.timers.activePlayMs + delta } };
    const box = advanceBox(next, delta, config, seq);
    next = box.state;
    events.push(...box.events);
    if (box.searchMs > 0) segments.push({ context: 'search', ms: box.searchMs });
    if (box.revealMs > 0) segments.push({ context: 'reveal', ms: box.revealMs });
    if (next.boxes === null) segments.push({ context: null, ms: box.leftoverMs });
    else if (segments.length === 0) segments.push({ context: timerContext(next, true), ms: 0 });
  }
  let business = state.growth.businessMs;
  for (const segment of segments) {
    next = advanceOrderTimers(next, segment.ms, segment.context, config, seq, events, business);
    if (segment.context === null) business += segment.ms;
    const selectionPaused = pausedVisitId !== null && next.customers.activeVisitId === pausedVisitId
      && next.customers.visits[pausedVisitId]?.status === 'waiting';
    if (segment.context === null && segment.ms > 0 && !selectionPaused) {
      const visitors = advanceVisitors(next, segment.ms, config, seq);
      next = visitors.state;
      events.push(...visitors.events);
    }
    if (segment.context === null && segment.ms > 0) {
      const shop = advanceShop(next, segment.ms, config, seq);
      next = shop.state;
      events.push(...shop.events);
    }
    if (segment.context === null && segment.ms > 0 && next.timers.recoveryCooldownMs > 0) {
      next = { ...next, timers: { ...next.timers, recoveryCooldownMs: Math.max(0, next.timers.recoveryCooldownMs - segment.ms) } };
    }
  }
  return { ok: true, state: addBusinessMs(next, business - state.growth.businessMs), events, ref: null };
}

/** 这一段经营时间里，下一个邀请时点还要多久。已经到点是 0，没有则 null。 */
function inviteWait(state: GameState, cursor: number): number | null {
  const campaign = state.community.campaign;
  if (campaign === null || campaign.status !== 'active' || campaign.kind !== 'bring-new') return null;
  if (campaign.invitesSent >= campaign.slots || campaign.nextInviteAtBusinessMs >= campaign.endsAtBusinessMs) return null;
  return Math.max(0, campaign.nextInviteAtBusinessMs - cursor);
}

/** 单一上下文的一段有效时间：先结到期，再推进补单；上下文在 timerPolicy 暂停列表中则整段不推进。
 * 经营时间跨过邀请时点时先停在时点上发邀请，再推进剩下的时间。 */
function advanceOrderTimers(
  state: GameState,
  delta: number,
  context: PauseContext | null,
  config: GameConfig,
  seq: number,
  events: DomainEvent[],
  businessCursor: number,
): GameState {
  if (context !== null || delta <= 0) return advanceOrderSlice(state, delta, context, config, seq, events, businessCursor);
  let next = state;
  let left = delta;
  let cursor = businessCursor;
  for (let guard = 0; guard < 8 && left > 0; guard++) {
    const wait = inviteWait(next, cursor);
    const step = wait === null || wait > left ? left : wait;
    next = advanceOrderSlice(next, step, context, config, seq, events, cursor);
    if (step === 0) {
      if (inviteWait(next, cursor) === 0) return advanceOrderSlice(next, left, context, config, seq, events, cursor);
      continue;
    }
    left -= step;
    cursor += step;
  }
  if (left > 0) next = advanceOrderSlice(next, left, context, config, seq, events, cursor);
  return next;
}

function advanceOrderSlice(
  state: GameState,
  delta: number,
  context: PauseContext | null,
  config: GameConfig,
  seq: number,
  events: DomainEvent[],
  businessCursor: number,
): GameState {
  let next = state;

  // 1. 履约倒计时：归零即 expired，冻结罚没一次。
  if (delta > 0 && (context === null || !config.timerPolicy.activeOrdersPausedIn.includes(context))) {
    for (const id of next.orders.active) {
      const order = next.orders.byId[id];
      if (order === undefined || order.remainingMs === null) continue;
      const remaining = Math.max(0, order.remainingMs - delta);
      if (remaining === 0) {
        const lost = next.wallet.cash;
        next = forfeit(next, order, 'expired', config, seq);
        events.push({ type: 'OrderExpired', seq, orderId: id, forfeited: lost - next.wallet.cash });
        continue;
      }
      if (order.remainingMs > ORDER_WARNING_MS && remaining <= ORDER_WARNING_MS) {
        events.push({ type: 'OrderNearDeadline', seq, orderId: id, remainingMs: remaining });
      }
      next = { ...next, orders: { ...next.orders, byId: { ...next.orders.byId, [id]: { ...order, remainingMs: remaining } } } };
    }
  }

  // 2. 统一报价。隐藏的需求先把到期点往后推，剩余时间不减、不记服务、不发新单。
  // 有社群成员时，满池只把每边时钟停在「已到点」一次，空位按指针轮流给。
  // 没有成员、又打开了公开单开关时，仍按原来的批量补公开单，避免两套逻辑同时补。
  if (context === null || !config.timerPolicy.refillPausedIn.includes(context)) {
    const businessAt = businessCursor + (context === null ? delta : 0);
    next = shiftHiddenDemands(next, config, context === null ? delta : 0);
    next = syncNamedMembers(next);
    if (config.features.customerFlow) {
      for (const opp of duePending(next, businessAt)) {
        if (!demandVisible(config, opp)) continue;
        if (opp.orderId !== null) next = retireOfferedOrder(next, opp.orderId, 'expired');
        next = markDemandLapsed(next, opp.id);
      }
      for (const opp of dueRejections(next, businessAt)) {
        if (!demandVisible(config, next.community.opportunities[opp.id] ?? opp)) continue;
        next = markRejectionSettled(next, opp.id);
      }
    }
    const campaign = scheduleCampaignInvites(next, config, businessAt, seq);
    next = campaign.state;
    events.push(...campaign.events);

    const { poolCap, refillIntervalMs, refillCount } = config.orders;
    const community = hasCommunityDemand(next);
    const idleClocks = {
      ...next,
      timers: { ...next.timers, refillElapsedMs: 0 },
      community: { ...next.community, ordinaryElapsedMs: 0, reservationBudget: 0, ordinaryBudget: 0 },
    };
    if (!community && config.features.publicOrders) {
      // 没有社群成员时，公开单仍走原来的批量补单，避免和逐成员调度各补一套。
      next = poolUsed(next, config) >= poolCap
        ? idleClocks
        : fillPublicWindows(next, config, seq, events, delta, refillIntervalMs, refillCount, poolCap);
    } else if (!config.features.customerFlow || !community) {
      // 入口关着，或已经没有可发对象：不攒预算，避免「已到点」却发不出去时每毫秒空转。
      next = idleClocks;
    } else if (poolUsed(next, config) >= poolCap) {
      next = bankOfferClocks(next, config, delta);
    } else {
      next = bankOfferClocks(next, config, delta);
      next = spendBudgets(next, config, seq, events, businessAt, poolCap);
    }
  }

  return next;
}

function fillPublicWindows(
  state: GameState,
  config: GameConfig,
  seq: number,
  events: DomainEvent[],
  delta: number,
  refillIntervalMs: number,
  refillCount: number,
  poolCap: number,
): GameState {
  let next = state;
  let elapsed = state.timers.refillElapsedMs + delta;
  while (elapsed >= refillIntervalMs) {
    elapsed -= refillIntervalMs;
    const offered = offerOrders(next, config, refillCount, seq);
    next = offered.state;
    const added = offered.events.filter((event) => event.type === 'OrderOffered').length;
    events.push({ type: 'RefillTicked', seq, offered: added }, ...offered.events);
    if (poolUsed(next, config) >= poolCap) {
      elapsed = 0;
      break;
    }
  }
  return { ...next, timers: { ...next.timers, refillElapsedMs: elapsed } };
}

function spendBudgets(
  state: GameState,
  config: GameConfig,
  seq: number,
  events: DomainEvent[],
  businessAt: number,
  poolCap: number,
): GameState {
  let next = state;
  let reservationBudget = next.community.reservationBudget;
  let ordinaryBudget = next.community.ordinaryBudget;
  let turn = next.community.turn;
  const orderEvents: DomainEvent[] = [];
  let placedReservation = 0;
  let guard = 0;
  while (guard++ < 8 && (reservationBudget > 0 || ordinaryBudget > 0) && poolUsed(next, config) < poolCap) {
    const wantReservation = turn === 'reservation' ? reservationBudget > 0 : ordinaryBudget <= 0;
    if (wantReservation && reservationBudget > 0) {
      const placed = placeOneReservation(next, config, seq, businessAt, orderEvents);
      if (placed.state !== next) {
        noteCommunityOffer(next, placed.state, config, 'reservation', businessAt, reservationBudget, ordinaryBudget);
        next = placed.state;
        placedReservation += 1;
        reservationBudget -= 1;
        turn = 'ordinary';
        continue;
      }
      reservationBudget = 0;
      if (ordinaryBudget > 0) {
        turn = 'ordinary';
        continue;
      }
      break;
    }
    if (ordinaryBudget > 0) {
      const member = ordinaryCandidates(next, config, businessAt)[0];
      if (member !== undefined) {
        const placed = placeOrdinary(next, config, member, businessAt);
        if (placed !== null) {
          noteCommunityOffer(next, placed, config, 'ordinary', businessAt, reservationBudget, ordinaryBudget);
          next = placed;
          ordinaryBudget -= 1;
          turn = 'reservation';
          continue;
        }
      }
      ordinaryBudget = 0;
      if (reservationBudget > 0) {
        turn = 'reservation';
        continue;
      }
      break;
    }
    break;
  }
  if (placedReservation > 0) events.push({ type: 'RefillTicked', seq, offered: placedReservation }, ...orderEvents);
  return {
    ...next,
    community: { ...next.community, reservationBudget, ordinaryBudget, turn },
  };
}

function placeOneReservation(
  state: GameState,
  config: GameConfig,
  seq: number,
  businessAt: number,
  orderEvents: DomainEvent[],
): { state: GameState } {
  if (poolUsed(state, config) >= config.orders.poolCap) return { state };
  const member = reservationCandidates(state, businessAt)[0];
  if (member === undefined) return { state };
  const made = generateOrderForMember(state, config, member.id);
  const bound = bindReservation(made.state, made.order, businessAt);
  orderEvents.push(
    { type: 'OrderOffered', seq, orderId: made.order.id, templateId: made.order.templateId },
    { type: 'CustomerOrderAttributed', seq, orderId: made.order.id, customerId: member.id },
  );
  return { state: bound };
}
