// 来访调度与偏好发现（系统 §3.2；NS §2.5）。只消费已确认的客户状态，不生成订单、不结算转化。
// 访客时钟 timers.visitElapsedMs 与主 RNG 分离：调度使用 customers.rng.visitor（访客流），
// 因此来访抽取不会移动开奖、箱子、补单的随机序列；离线／搜箱／揭晓不推进访客时钟。

import type { Command } from './commands';
import type { GameConfig } from './config';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { deriveRng, nextInt, pickWeighted } from './rng';
import type { RngState } from './rng';
import type { Customer, CustomerBoard, CustomerId, GameState, Visit, VisitId } from './types';

/** 派生访客流 RNG 的标签；修改会让旧档派生结果变化，须同步迁移版本。 */
export const VISITOR_RNG_LABEL = 'customers.visitor';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

function fail(reason: RejectReason, detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

function stableId(prefix: 'cu' | 'vs', serial: number): string {
  return `${prefix}_${String(serial).padStart(6, '0')}`;
}

/** 新档客户板：尚未启动、无客户、无来访；visitor 流由主 RNG 派生但不推进主 RNG。 */
export function createCustomerBoard(rng: RngState): CustomerBoard {
  return {
    started: false,
    rng: { visitor: deriveRng(rng, VISITOR_RNG_LABEL) },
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
): { state: GameState; event: Extract<DomainEvent, { type: 'VisitLeft' }> } {
  const visit = state.customers.visits[visitId];
  if (visit === undefined) throw new Error(`endVisit: 未知来访 ${visitId}`);
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`endVisit: 未知客户 ${visit.customerId}`);
  const scheduled = drawRepeat(state, config);
  const ended: Visit = { ...visit, status: 'ended', remainingMs: null, endReason: reason };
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

/** 了解偏好：只记录当前 waiting 来访的发现证据，不改资产；重复调用原样返回（幂等）。 */
export function discoverPreference(state: GameState, cmd: Cmd<'DiscoverPreference'>, config: GameConfig): HandlerResult {
  if (!config.features.customerFlow) return fail('E_CUSTOMER_FLOW_DISABLED');
  const visit = requireActive(state, cmd.visitId);
  if ('ok' in visit) return visit;
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) throw new Error(`discoverPreference: 未知客户 ${visit.customerId}`);
  if (customer.preference.discovered) return { ok: true, state, events: [], ref: visit.id };
  const preference = { ...customer.preference, discovered: true, discoveredByVisitId: visit.id };
  return {
    ok: true,
    state: {
      ...state,
      customers: {
        ...state.customers,
        byId: { ...state.customers.byId, [customer.id]: { ...customer, preference } },
      },
    },
    events: [{ type: 'PreferenceDiscovered', seq: state.seq + 1, visitId: visit.id, customerId: customer.id, fruitId: preference.fruitId }],
    ref: visit.id,
  };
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
