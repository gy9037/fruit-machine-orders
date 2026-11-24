// #268 续 2：旧单机会、预约预算、满池跳段、坏字段导入。
import { describe, expect, it } from 'vitest';
import {
  addOrdinaryMember,
  apply,
  checkInvariants,
  COMMUNITY_PILOT,
  createInitialState,
  fastForward,
  poolUsed,
  retireOfferedOrder,
} from '../src/domain';
import { offerOrders } from '../src/domain/orders';
import type { Command, GameConfig, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { sampleConfig, SEED } from './helpers';

const HOUR = 3_600_000;
const config = sampleConfig();

function playable(): GameState {
  const state = createInitialState({ sessionId: 'c268r2', seed: SEED, config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  return state;
}

function join(state: GameState, count = 1): GameState {
  const next = structuredClone(state);
  for (let i = 0; i < count; i++) {
    const candidate = config.customers.candidates[i]!;
    const id = `cu_${String(i + 1).padStart(6, '0')}`;
    const visitId = `vs_${String(i + 1).padStart(6, '0')}`;
    next.customers.byId[id] = {
      id,
      candidateKey: candidate.key,
      name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: visitId },
      joined: { visitId, seq: i + 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    next.customers.visits[visitId] = {
      id: visitId, customerId: id, status: 'ended', remainingMs: null,
      interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted',
    };
  }
  next.counters.customer = Math.max(next.counters.customer, count);
  next.counters.visit = Math.max(next.counters.visit, count);
  next.seq = Math.max(next.seq, count);
  return next;
}

function send(state: GameState, body: { type: Command['type'] } & Record<string, unknown>, cfg: GameConfig = config): GameState {
  const result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config: cfg });
  if (!result.ok) throw new Error(`${body.type} ${result.reason} ${result.detail ?? ''}`);
  return result.state;
}

function legacyPending(): { state: GameState; orderId: string; oppId: string } {
  let state = join(playable());
  state = offerOrders(state, config, 1, state.seq).state;
  const orderId = state.orders.offered.find((id) => state.orders.byId[id]?.customerId === 'cu_000001');
  if (orderId === undefined) throw new Error('没有旧待接单');
  state.schemaVersion = 16;
  delete (state as { community?: unknown }).community;
  const decoded = decodeEnvelope(JSON.stringify(buildEnvelope(state, {
    seq: state.seq, savedAt: 1, gameVersion: 'v16', writer: { writerId: 'c268r2', writerGeneration: 1 },
  })), { config });
  if (!decoded.ok) throw new Error(`${decoded.failure} ${decoded.detail}`);
  const opp = Object.values(decoded.state.community.opportunities).find((item) => item.orderId === orderId && item.legacy);
  if (opp === undefined) throw new Error('没有旧单机会');
  return { state: decoded.state, orderId, oppId: opp.id };
}

function expectReleased(state: GameState, oppId: string, beforePoints: number): void {
  const opp = state.community.opportunities[oppId]!;
  expect(opp.status === 'pending' || opp.status === 'accepted').toBe(false);
  expect(state.community.members.cu_000001!.dissatisfaction).toBe(beforePoints);
  const later = fastForward(state, config, COMMUNITY_PILOT.repeatCooldownMs + config.orders.refillIntervalMs);
  const fresh = Object.values(later.community.opportunities).filter((item) => item.memberId === 'cu_000001' && !item.legacy);
  expect(fresh.length).toBeGreaterThan(0);
  expect(later.community.members.cu_000001!.dissatisfaction).toBe(beforePoints);
}

describe('#268 续 2 旧单、预算、跳段和导入', () => {
  it.each(['未接到期', '接单后交付', '接单后取消', '接单后超时'] as const)('v16 旧待接单走%s，机会关掉且之后还能发新机会', (path) => {
    const { state, orderId, oppId } = legacyPending();
    const points = state.community.members.cu_000001!.dissatisfaction;
    let next = state;
    if (path === '未接到期') {
      next = retireOfferedOrder(next, orderId, 'expired');
    } else {
      next = send(next, { type: 'AcceptOrder', orderId });
      expect(next.community.opportunities[oppId]!.status).toBe('accepted');
      if (path === '接单后交付') {
        for (const demand of next.orders.byId[orderId]!.demands) {
          if (demand.kind === 'fruit') next.inventory.fruits[demand.fruitId] = demand.qty;
        }
        next = send(next, { type: 'DeliverOrder', orderId });
      } else if (path === '接单后取消') {
        next = send(next, { type: 'CancelOrder', orderId });
      } else {
        next = fastForward(next, config, next.orders.byId[orderId]!.remainingMs! + 1000);
      }
    }
    expectReleased(next, oppId, points);
  });

  it('机会仍是待接或已接，但订单已经结束时，不变量要报出来', () => {
    const { state, orderId, oppId } = legacyPending();
    const stuck = send(structuredClone(state), { type: 'AcceptOrder', orderId });
    const cancelled = send(stuck, { type: 'CancelOrder', orderId });
    const live = cancelled.community.opportunities[oppId]!;
    const broken = structuredClone(cancelled);
    broken.community.opportunities[oppId] = { ...live, status: 'pending' };
    if (!broken.community.openIds.includes(oppId)) broken.community.openIds.push(oppId);
    expect(checkInvariants(broken, config).some((line) => line.includes('订单已结束'))).toBe(true);
  });

  it('预约一个 90 秒窗口给出 refillCount 个预算', () => {
    let state = join(playable(), 4);
    state = fastForward(state, config, config.orders.refillIntervalMs);
    const made = Object.values(state.community.opportunities).filter((opp) => opp.kind === 'reservation' && !opp.legacy);
    expect(made).toHaveLength(config.orders.refillCount);
  });

  it('满池时用 fastForward 隐藏 20 小时，再可见仍是原来的剩余时间', () => {
    let state = join(playable(), 4);
    state = fastForward(state, config, config.orders.refillIntervalMs * config.orders.poolCap);
    expect(poolUsed(state, config)).toBe(config.orders.poolCap);
    const opp = Object.values(state.community.opportunities).find((item) => item.status === 'pending' && !item.legacy);
    if (opp === undefined) throw new Error('没有待接需求');
    const remain = opp.pendingExpiresAtBusinessMs - state.growth.businessMs;
    const hidden = structuredClone(config);
    hidden.features.customerFlow = false;
    const away = fastForward(state, hidden, 20 * HOUR);
    const row = away.community.opportunities[opp.id]!;
    expect(row.status).toBe('pending');
    expect(row.pendingExpiresAtBusinessMs - away.growth.businessMs).toBe(remain);
    const back = fastForward(away, config, 1000);
    expect(back.community.opportunities[opp.id]!.pendingExpiresAtBusinessMs - back.growth.businessMs).toBe(remain - 1000);
  });

  it('misses 是对象、预算不是整数时拒绝整份存档', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    const badMiss = structuredClone(added.state);
    badMiss.schemaVersion = 17;
    (badMiss.community.members[added.memberId] as { misses: unknown }).misses = {};
    const missText = JSON.stringify(buildEnvelope(badMiss, {
      seq: badMiss.seq, savedAt: 2, gameVersion: 'test', writer: { writerId: 'c268r2', writerGeneration: 1 },
    }));
    expect(decodeEnvelope(missText, { config }).ok).toBe(false);
    const badBudget = structuredClone(added.state);
    badBudget.schemaVersion = 17;
    (badBudget.community as { reservationBudget: unknown }).reservationBudget = 1.5;
    const budgetText = JSON.stringify(buildEnvelope(badBudget, {
      seq: badBudget.seq, savedAt: 2, gameVersion: 'test', writer: { writerId: 'c268r2', writerGeneration: 1 },
    }));
    expect(decodeEnvelope(budgetText, { config }).ok).toBe(false);
  });
});
