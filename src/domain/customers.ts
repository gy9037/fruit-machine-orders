// 来访调度、偏好发现与赠送／推介转化（系统 §3.2；NS §2.5）。不生成订单，也不把转化扩成好感或熟客。
// 访客时钟 timers.visitElapsedMs 与主 RNG 分离：调度使用 customers.rng.visitor（访客流），
// 转化使用 customers.rng.conversion（转化流），因此不会移动开奖、箱子、补单的随机序列；
// 离线／搜箱／揭晓不推进访客时钟。

import type { Command } from './commands';
import { ensureNamedMember, memberInCommunity, restoreMember } from './community';
import { availableFruit } from './fruit-reserve';
import { dailyCounterCeiling } from './growth-dailies';
import type { GameConfig } from './config';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { addLedger } from './machine';
import { isSafeNonNegative } from './math';
import type { Ratio } from './math';
import { deriveRng, nextInt, pickWeighted } from './rng';
import type { RngState } from './rng';
import type { Customer, CustomerBoard, CustomerId, GameState, Visit, VisitId, VisitInteraction } from './types';

/** 派生访客流 RNG 的标签；修改会让旧档派生结果变化，须同步迁移版本。 */
export const VISITOR_RNG_LABEL = 'customers.visitor';
/** 派生转化流 RNG 的标签；同样由主 RNG 稳定派生，不推进主 RNG。 */
export const CONVERSION_RNG_LABEL = 'customers.conversion';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;
type Failure = Extract<HandlerResult, { ok: false }>;

function fail(reason: RejectReason, detail?: string): Failure {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

function stableId(prefix: 'cu' | 'vs', serial: number): string {
  return `${prefix}_${String(serial).padStart(6, '0')}`;
}

/** 新档客户板：尚未启动、无客户、无来访；visitor／conversion 流由主 RNG 派生但不推进主 RNG。 */
export function createCustomerBoard(rng: RngState): CustomerBoard {
  return {
    started: false,
    rng: { visitor: deriveRng(rng, VISITOR_RNG_LABEL), conversion: deriveRng(rng, CONVERSION_RNG_LABEL) },
    nextVisitAtMs: 0,
    byId: {},
    visits: {},
    activeVisitId: null,
  };
}

/** 在闭区间 [min, max] 内均匀抽取毫秒；配置已保证 min ≤ max 且为正。 */
function drawDelay(rng: RngState, range: { min: number; max: number }): { value: number; rng: RngState } {
  const draw = nextInt(rng, range.max - range.min + 1);
  return { value: range.min + draw.value, rng: draw.rng };
}

function drawRepeat(state: GameState, config: GameConfig): { nextVisitAtMs: number; rng: RngState } {
  const draw = drawDelay(state.customers.rng.visitor, config.customers.repeatVisitMs);
  return { nextVisitAtMs: state.timers.visitElapsedMs + draw.value, rng: draw.rng };
}

/** 启动客户流程；已启动时原样返回（幂等），不重抽首次间隔，也不消耗 RNG。 */
export function startCustomerFlow(state: GameState, config: GameConfig): HandlerResult {
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  if (state.customers.started) return { ok: true, state, events: [], ref: null };
  const delay = drawDelay(state.customers.rng.visitor, config.customers.firstVisitMs);
  return {
    ok: true,
    state: {
      ...state,
      customers: {
        ...state.customers,
        started: true,
        rng: { ...state.customers.rng, visitor: delay.rng },
        nextVisitAtMs: state.timers.visitElapsedMs + delay.value,
      },
    },
    events: [],
    ref: null,
  };
}

function activeVisit(state: GameState): Visit | null {
  const id = state.customers.activeVisitId;
  return id === null ? null : (state.customers.visits[id] ?? null);
}

/** 只有当前待接待来访可被操作；已结束的 ID 优先报告 E_VISIT_ENDED，其余不匹配报告 E_NO_VISIT。 */
function requireActive(state: GameState, visitId: unknown): Visit | HandlerResult {
  if (typeof visitId === 'string') {
    const requested = state.customers.visits[visitId];
    if (requested !== undefined && requested.status === 'ended') return fail('E_VISIT_ENDED', visitId);
  }
  const visit = activeVisit(state);
  if (visit === null || visit.status !== 'waiting') return fail('E_NO_VISIT');
  if (typeof visitId !== 'string' || visitId !== visit.id) return fail('E_NO_VISIT', String(visitId));
  return visit;
}

function isFailure(reason: NonNullable<Visit['endReason']>): boolean {
  return reason !== 'converted';
}

/**
 * 结束来访并安排下一次：写终态、清 activeVisitId、记录非转化再访冷却。
 * 同一 visitId 只结束一次；调用方须先校验其为当前 waiting 来访。
 */
function endVisit(
  state: GameState,
  visitId: VisitId,
  reason: NonNullable<Visit['endReason']>,
  config: GameConfig,
  seq: number,
  interaction: VisitInteraction | null = null,
): { state: GameState; event: Extract<DomainEvent, { type: 'VisitLeft' }> } {
  const visit = state.customers.visits[visitId];
  if (visit === undefined) throw new Error(`endVisit: 未知来访 ${visitId}`);
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`endVisit: 未知客户 ${visit.customerId}`);
  const scheduled = drawRepeat(state, config);
  const ended: Visit = { ...visit, status: 'ended', remainingMs: null, interaction: interaction ?? visit.interaction, endReason: reason };
  const cooldownUntilMs = isFailure(reason) ? state.timers.visitElapsedMs + config.customers.revisitCooldownMs : 0;
  return {
    state: {
      ...state,
      customers: {
        ...state.customers,
        rng: { ...state.customers.rng, visitor: scheduled.rng },
        nextVisitAtMs: scheduled.nextVisitAtMs,
        visits: { ...state.customers.visits, [visitId]: ended },
        byId: { ...state.customers.byId, [customer.id]: { ...customer, cooldownUntilMs } },
        activeVisitId: null,
      },
    },
    event: { type: 'VisitLeft', seq, visitId, customerId: visit.customerId, reason, nextVisitAtMs: scheduled.nextVisitAtMs },
  };
}

/** 主动送客：结束当前 waiting 来访为 dismissed，并进入再访冷却与下一周期。 */
export function dismissVisit(state: GameState, cmd: Cmd<'DismissVisit'>, config: GameConfig): HandlerResult {
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  const visit = requireActive(state, cmd.visitId);
  if ('ok' in visit) return visit;
  const ended = endVisit(state, visit.id, 'dismissed', config, state.seq + 1);
  return { ok: true, state: ended.state, events: [ended.event], ref: visit.id };
}

/**
 * 了解偏好，并记下这次来访已经交流过。
 * 已知偏好不再发 PreferenceDiscovered，但仍发一次 VisitConversationCompleted（按 visitId 幂等）。
 * 交流不扣果、不结束来访。
 */
export function discoverPreference(state: GameState, cmd: Cmd<'DiscoverPreference'>, config: GameConfig): HandlerResult {
  if (state.growth.visitConversations.length >= dailyCounterCeiling('revisit', config)) return fail('E_INVALID_PARAMS', 'revisit overflow');
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  const visit = requireActive(state, cmd.visitId);
  if ('ok' in visit) return visit;
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`discoverPreference: 未知客户 ${visit.customerId}`);
  const seen = state.growth.visitConversations.includes(visit.id);
  if (customer.preference.discovered && seen) return { ok: true, state, events: [], ref: visit.id };
  const preference = customer.preference.discovered ? customer.preference : { ...customer.preference, discovered: true, discoveredByVisitId: visit.id };
  const events: DomainEvent[] = [];
  if (!customer.preference.discovered) {
    events.push({ type: 'PreferenceDiscovered', seq: state.seq + 1, visitId: visit.id, customerId: customer.id, fruitId: preference.fruitId });
  }
  if (!seen) events.push({ type: 'VisitConversationCompleted', seq: state.seq + 1, visitId: visit.id, customerId: customer.id });
  return {
    ok: true,
    state: {
      ...state,
      growth: seen ? state.growth : { ...state.growth, visitConversations: [...state.growth.visitConversations, visit.id] },
      customers: {
        ...state.customers,
        byId: { ...state.customers.byId, [customer.id]: { ...customer, preference } },
      },
    },
    events,
    ref: visit.id,
  };
}

// ── 赠送／推介与转化入群（系统 §3.2；NS §2.5） ─────────

type Settlement = { kind: 'gift'; fruitId: string } | { kind: 'recommend' } | { kind: 'purchase'; fruitId: string; priceMinor: number };

/** 匹配加成只承认已发现且水果一致的偏好；未发现时按普通赠送。 */
function conversionRate(customer: Customer, settlement: Settlement, config: GameConfig): Ratio {
  if (settlement.kind === 'recommend') return config.customers.conversion.recommend;
  const matched = customer.preference.discovered && customer.preference.fruitId === settlement.fruitId;
  if (settlement.kind === 'purchase') {
    return matched ? config.customers.conversion.purchaseMatched : config.customers.conversion.purchase;
  }
  return matched ? config.customers.conversion.giftMatched : config.customers.conversion.gift;
}

/** 未入群客户在已入群人数达容量时不能转化；已入群者再访不受容量限制。 */
function capacityFailure(state: GameState, customer: Customer, config: GameConfig): Failure | null {
  if (customer.joined !== null && memberInCommunity(state, customer.id)) return null;
  const joined = Object.values(state.customers.byId).filter((item) => item.joined !== null && memberInCommunity(state, item.id)).length;
  return joined >= config.customers.capacity ? fail('E_CUSTOMER_CAP', `${joined}/${config.customers.capacity}`) : null;
}

/**
 * 转化事务：合法提交时从 conversion 流抽取一次；结果、库存消耗（调用方已完成）、
 * 来访终态、入群证据与下一周期在同一状态中保存。成功也走 endVisit 以复用排期，冷却为 0。
 */
function settleInteraction(
  state: GameState,
  visit: Visit,
  customer: Customer,
  settlement: { kind: 'gift'; fruitId: string } | { kind: 'recommend' },
  config: GameConfig,
  seq: number,
): HandlerResult {
  const rate = conversionRate(customer, settlement, config);
  const draw = nextInt(state.customers.rng.conversion, rate.den);
  const converted = draw.value < rate.num;
  const interaction: VisitInteraction =
    settlement.kind === 'gift'
      ? { kind: 'gift', fruitId: settlement.fruitId, qty: 1, converted }
      : { kind: 'recommend', converted };
  const drawn: GameState = {
    ...state,
    customers: { ...state.customers, rng: { ...state.customers.rng, conversion: draw.rng } },
  };
  const ended = endVisit(drawn, visit.id, converted ? 'converted' : 'declined', config, seq, interaction);

  let next = ended.state;
  const firstJoin = converted && customer.joined === null;
  if (firstJoin) {
    const after = next.customers.byId[customer.id];
    if (after === undefined) throw new Error(`settleInteraction: 未知客户 ${customer.id}`);
    // 入群证据只在首次成功转化时写入；已入群者再访成功不覆盖首次证据、不重复发 CustomerJoined。
    next = {
      ...next,
      ...(!config.features.publicOrders && !Object.values(state.customers.byId).some(c => c.joined !== null)
        ? { timers: { ...next.timers, refillElapsedMs: 0 }, community: { ...next.community, ordinaryElapsedMs: 0 } } : {}),
      customers: {
        ...next.customers,
        byId: {
          ...next.customers.byId,
          [customer.id]: { ...after, joined: { visitId: visit.id, seq, method: settlement.kind }, cooldownUntilMs: 0 },
        },
      },
    };
    next = ensureNamedMember(next, customer.id);
  } else if (converted) {
    next = restoreMember(next, customer.id);
  }

  const events: DomainEvent[] = [];
  if (settlement.kind === 'gift') {
    events.push({
      type: 'GiftSettled',
      seq,
      visitId: visit.id,
      customerId: visit.customerId,
      fruitId: settlement.fruitId,
      converted,
    });
  } else {
    events.push({ type: 'RecommendSettled', seq, visitId: visit.id, customerId: visit.customerId, converted });
  }
  if (firstJoin) {
    events.push({ type: 'CustomerJoined', seq, visitId: visit.id, customerId: visit.customerId, method: settlement.kind });
  }
  events.push(ended.event);
  return { ok: true, state: next, events, ref: visit.id };
}

/**
 * 赠送品尝：只对当前 waiting 来访；先校验容量与整果库存，再消耗 1 枚并抽取转化。
 * 库存不足整笔拒绝——不扣果、不抽随机、不结束来访；尾数不能使用。失败也消耗。
 */
export function giftTaste(state: GameState, cmd: Cmd<'GiftTaste'>, config: GameConfig): HandlerResult {
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  const visit = requireActive(state, cmd.visitId);
  if ('ok' in visit) return visit;
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`giftTaste: 未知客户 ${visit.customerId}`);
  const blocked = capacityFailure(state, customer, config);
  if (blocked !== null) return blocked;

  const fruitId = typeof cmd.fruitId === 'string' ? cmd.fruitId : '';
  const stock = fruitId === '' ? 0 : availableFruit(state, fruitId);
  if (!isSafeNonNegative(stock) || stock < 1) return fail('E_INSUFFICIENT_STOCK', String(cmd.fruitId));

  const consumed: GameState = {
    ...state,
    inventory: { ...state.inventory, fruits: { ...state.inventory.fruits, [fruitId]: (state.inventory.fruits[fruitId] ?? 0) - 1 } },
  };
  return settleInteraction(consumed, visit, customer, { kind: 'gift', fruitId }, config, state.seq + 1);
}

/** 免费推介（旧档重放）：只对当前 waiting 来访；不扣水果，合法提交时抽取一次转化。当前 UI 已改用 `RecommendPurchase`。 */
export function recommend(state: GameState, cmd: Cmd<'Recommend'>, config: GameConfig): HandlerResult {
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  const visit = requireActive(state, cmd.visitId);
  if ('ok' in visit) return visit;
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`recommend: 未知客户 ${visit.customerId}`);
  const blocked = capacityFailure(state, customer, config);
  if (blocked !== null) return blocked;
  return settleInteraction(state, visit, customer, { kind: 'recommend' }, config, state.seq + 1);
}

/**
 * 推荐购买（#141）：只对当前 waiting 来访，且必须有一枚所选整果。
 * 先从 conversion 流抽一次成交；不成交则整笔不扣库存、不入账、不入群（只结束来访并进入冷却）。
 * 成交才扣 1 枚整果、按目录基础价入钱包并记 `customer_purchase` 账本；
 * 未入群客户成交后按原免费推介转化率再抽一次是否入群（成交后才可能抽第二次）。
 * 群满不阻止交易：仍照常成交、扣果收款，只跳过入群抽签（事件 `joinSkipped:'capacity'`）。
 * 不占订单、不占收购额度、不产生预定；也不改偏好、好感或关系。
 */
export function recommendPurchase(state: GameState, cmd: Cmd<'RecommendPurchase'>, config: GameConfig): HandlerResult {
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  const visit = requireActive(state, cmd.visitId);
  if ('ok' in visit) return visit;
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`recommendPurchase: 未知客户 ${visit.customerId}`);

  const fruitId = typeof cmd.fruitId === 'string' ? cmd.fruitId : '';
  const fruit = config.fruits.find((item) => item.id === fruitId);
  if (fruit === undefined) return fail('E_INVALID_PARAMS', `fruitId ${String(cmd.fruitId)}`);
  const price = fruit.priceMinor;
  if (!Number.isSafeInteger(price) || price <= 0) return fail('E_INVALID_PARAMS', `price ${String(price)}`);
  const stock = availableFruit(state, fruitId);
  if (!isSafeNonNegative(stock) || stock < 1) return fail('E_INSUFFICIENT_STOCK', fruitId);
  if (!Number.isSafeInteger(state.wallet.cash + price)) return fail('E_INVALID_PARAMS', 'cash overflow');

  const seq = state.seq + 1;
  const rate = conversionRate(customer, { kind: 'purchase', fruitId, priceMinor: price }, config);
  const sale = nextInt(state.customers.rng.conversion, rate.den);
  const bought = sale.value < rate.num;
  let conversion = sale.rng;
  let firstJoin = false;
  let converted = false;
  // 群满只阻止入群，不阻止成交与收款；满员时跳过入群抽签。
  const joined = Object.values(state.customers.byId).filter((item) => item.joined !== null).length;
  const joinRoom = joined < config.customers.capacity;
  if (bought) {
    if (customer.joined !== null) {
      // 已入群客户再成交：不重复抽入群，也不覆盖首次入群证据。
      converted = true;
    } else if (joinRoom) {
      const join = nextInt(conversion, config.customers.conversion.recommend.den);
      conversion = join.rng;
      firstJoin = join.value < config.customers.conversion.recommend.num;
      converted = firstJoin;
    }
    // 群满且未入群：成交照常，converted 保持 false，不发 CustomerJoined。
  }

  const interaction: VisitInteraction = {
    kind: 'purchase',
    fruitId,
    qty: 1,
    bought,
    priceMinor: price,
    converted,
  };
  const drawn: GameState = {
    ...state,
    customers: { ...state.customers, rng: { ...state.customers.rng, conversion } },
  };
  const ended = endVisit(drawn, visit.id, converted ? 'converted' : 'declined', config, seq, interaction);
  let next = ended.state;

  if (bought) {
    // 库存与钱包同事务变化；只有成交才扣果、收款。
    next = addLedger(
      {
        ...next,
        wallet: { ...next.wallet, cash: next.wallet.cash + price },
        inventory: { ...next.inventory, fruits: { ...next.inventory.fruits, [fruitId]: (next.inventory.fruits[fruitId] ?? 0) - 1 } },
      },
      seq,
      price,
      'customer_purchase',
      visit.id,
    );
  }
  if (firstJoin) {
    const after = next.customers.byId[customer.id];
    if (after === undefined) throw new Error(`recommendPurchase: 未知客户 ${customer.id}`);
    next = {
      ...next,
      ...(!config.features.publicOrders && !Object.values(state.customers.byId).some(c => c.joined !== null)
        ? { timers: { ...next.timers, refillElapsedMs: 0 }, community: { ...next.community, ordinaryElapsedMs: 0 } } : {}),
      customers: {
        ...next.customers,
        byId: {
          ...next.customers.byId,
          [customer.id]: { ...after, joined: { visitId: visit.id, seq, method: 'purchase' }, cooldownUntilMs: 0 },
        },
      },
    };
    next = ensureNamedMember(next, customer.id);
  } else if (bought && customer.joined !== null) {
    const occupying = Object.values(next.customers.byId).filter((item) => item.joined !== null && memberInCommunity(next, item.id)).length;
    if (occupying < config.customers.capacity) next = restoreMember(next, customer.id);
  }

  const events: DomainEvent[] = [
    {
      type: 'PurchaseSettled',
      seq,
      visitId: visit.id,
      customerId: visit.customerId,
      fruitId,
      qty: 1,
      amount: bought ? price : 0,
      bought,
      joined: firstJoin,
      joinSkipped: bought && customer.joined === null && !joinRoom ? 'capacity' : null,
    },
  ];
  if (firstJoin) {
    events.push({ type: 'CustomerJoined', seq, visitId: visit.id, customerId: visit.customerId, method: 'purchase' });
  }
  events.push(ended.event);
  return { ok: true, state: next, events, ref: visit.id };
}

function candidateCustomer(state: GameState, candidateKey: string): Customer | undefined {
  return Object.values(state.customers.byId).find((customer) => customer.candidateKey === candidateKey);
}

function newCustomer(state: GameState, config: GameConfig, candidateKey: string): { customer: Customer; serial: number } {
  const candidate = config.customers.candidates.find((item) => item.key === candidateKey);
  if (candidate === undefined) throw new Error(`newCustomer: 未知候选 ${candidateKey}`);
  const serial = state.counters.customer + 1;
  return {
    serial,
    customer: {
      id: stableId('cu', serial),
      candidateKey: candidate.key,
      name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: false, discoveredByVisitId: null },
      joined: null,
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    },
  };
}

/**
 * 到点尝试来访：只从未在冷却中的候选抽取（已入群者可再访，沿用同一 customerId）。
 * 没有候选时只推进下一次尝试时点，不造访客、不消耗主 RNG。
 */
function attemptArrival(state: GameState, config: GameConfig, seq: number): { state: GameState; event: Extract<DomainEvent, { type: 'VisitArrived' }> | null } {
  const now = state.timers.visitElapsedMs;
  const eligible = config.customers.candidates.filter((candidate) => {
    const existing = candidateCustomer(state, candidate.key);
    return existing === undefined || existing.cooldownUntilMs <= now;
  });
  if (eligible.length === 0) {
    const scheduled = drawRepeat(state, config);
    return {
      state: {
        ...state,
        customers: { ...state.customers, rng: { ...state.customers.rng, visitor: scheduled.rng }, nextVisitAtMs: scheduled.nextVisitAtMs },
      },
      event: null,
    };
  }

  const draw = pickWeighted(
    state.customers.rng.visitor,
    eligible.map(() => 1),
  );
  const candidate = eligible[draw.value];
  if (candidate === undefined) throw new Error('attemptArrival: 候选下标越界');
  const existing = candidateCustomer(state, candidate.key);
  const created = existing === undefined ? newCustomer(state, config, candidate.key) : null;
  const customer = existing ?? created!.customer;
  const visitSerial = state.counters.visit + 1;
  const visit: Visit = {
    id: stableId('vs', visitSerial),
    customerId: customer.id,
    status: 'waiting',
    remainingMs: config.customers.waitMs,
    interaction: null,
    endReason: null,
  };
  return {
    state: {
      ...state,
      customers: {
        ...state.customers,
        rng: { ...state.customers.rng, visitor: draw.rng },
        // 待接待期间不安排下一次；结束来访时再抽后续间隔。
        nextVisitAtMs: 0,
        byId: created === null ? state.customers.byId : { ...state.customers.byId, [customer.id]: customer },
        visits: { ...state.customers.visits, [visit.id]: visit },
        activeVisitId: visit.id,
      },
      counters: {
        ...state.counters,
        customer: created === null ? state.counters.customer : created.serial,
        visit: visitSerial,
      },
    },
    event: {
      type: 'VisitArrived',
      seq,
      visitId: visit.id,
      customerId: customer.id,
      candidateKey: candidate.key,
      name: customer.name,
      remainingMs: config.customers.waitMs,
    },
  };
}

/**
 * 推进一段正常经营时间：访客时钟只在此处累计；待接待倒计时归零即 expired，
 * 到期后按后续间隔安排下一位。每段至多产生一个来访。
 */
export function advanceVisitors(state: GameState, deltaMs: number, config: GameConfig, seq: number): { state: GameState; events: DomainEvent[] } {
  if (!config.features.customerFlow || !state.customers.started) return { state, events: [] };
  if (deltaMs <= 0) return { state, events: [] };
  let next = state;
  let remaining = deltaMs;
  const events: DomainEvent[] = [];

  // 按段内事件边界推进：到达/到期发生在真实访客时钟上，余时继续推进，
  // 保证 1000ms 与 1+999ms 等不同切分得到同一状态。
  while (remaining > 0) {
    const visit = activeVisit(next);
    if (visit !== null && visit.status === 'waiting') {
      const wait = visit.remainingMs ?? 0;
      if (remaining < wait) {
        next = {
          ...next,
          timers: { ...next.timers, visitElapsedMs: next.timers.visitElapsedMs + remaining },
          customers: {
            ...next.customers,
            visits: { ...next.customers.visits, [visit.id]: { ...visit, remainingMs: wait - remaining } },
          },
        };
        remaining = 0;
        break;
      }
      // 先推进到等候真正到期的时点，再按该时点结束并排下一周期。
      next = { ...next, timers: { ...next.timers, visitElapsedMs: next.timers.visitElapsedMs + wait } };
      const ended = endVisit(next, visit.id, 'expired', config, seq);
      next = ended.state;
      events.push(ended.event);
      remaining -= wait;
      continue;
    }

    const until = Math.max(0, next.customers.nextVisitAtMs - next.timers.visitElapsedMs);
    if (until > remaining) {
      next = { ...next, timers: { ...next.timers, visitElapsedMs: next.timers.visitElapsedMs + remaining } };
      remaining = 0;
      break;
    }
    if (until > 0) {
      next = { ...next, timers: { ...next.timers, visitElapsedMs: next.timers.visitElapsedMs + until } };
      remaining -= until;
    }
    // 到达时点（或已过时点但无 waiting）：尝试一次；无候选会排下一周期，不会伪造。
    const arrival = attemptArrival(next, config, seq);
    next = arrival.state;
    if (arrival.event !== null) events.push(arrival.event);
  }
  return { state: next, events };
}
