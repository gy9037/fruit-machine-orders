// #268 返工：两种新预约（3 分钟小单、5 分钟中单）接单后，
// OrderAccepted.remainingMs 必须是实际剩余毫秒（12 小时），不能再发旧模板期限。
import { describe, expect, it } from 'vitest';
import {
  apply,
  checkInvariants,
  COMMUNITY_PILOT,
  createInitialState,
  fastForward,
} from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';
import { sampleConfig, SEED } from './helpers';

const config = sampleConfig();

function withTemplate(base: GameConfig, templateId: string): GameConfig {
  const next = structuredClone(base);
  if (!next.orders.templates.some((template) => template.id === templateId)) throw new Error(`未知模板 ${templateId}`);
  for (const template of next.orders.templates) template.weight = template.id === templateId ? 1 : 0;
  return next;
}

function playable(cfg: GameConfig): GameState {
  const state = createInitialState({ sessionId: 'rw268', seed: SEED, config: cfg, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: cfg.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  return state;
}

function join(state: GameState, cfg: GameConfig): GameState {
  const next = structuredClone(state);
  const candidate = cfg.customers.candidates[0]!;
  const id = 'cu_000001';
  const visitId = 'vs_000001';
  next.customers.byId[id] = {
    id,
    candidateKey: candidate.key,
    name: candidate.name,
    preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: visitId },
    joined: { visitId, seq: 1, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
  next.customers.visits[visitId] = {
    id: visitId, customerId: id, status: 'ended', remainingMs: null,
    interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted',
  };
  next.counters.customer = Math.max(next.counters.customer, 1);
  next.counters.visit = Math.max(next.counters.visit, 1);
  next.seq = Math.max(next.seq, 1);
  return next;
}

function freshReservation(templateId: string) {
  const cfg = withTemplate(config, templateId);
  const template = cfg.orders.templates.find((item) => item.id === templateId)!;
  let state = join(playable(cfg), cfg);
  state = fastForward(state, cfg, cfg.orders.refillIntervalMs);
  const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'reservation' && item.status === 'pending' && !item.legacy);
  expect(opp?.orderId).toBeTruthy();
  const order = state.orders.byId[opp!.orderId!]!;
  expect(order.templateId).toBe(templateId);
  expect(order.durationMs).toBe(template.durationMs);
  const result = apply(state, {
    type: 'AcceptOrder',
    orderId: order.id,
    meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
  }, { config: cfg });
  if (!result.ok) throw new Error(`${templateId} 接单失败 ${result.reason} ${result.detail ?? ''}`);
  expect(checkInvariants(result.state, cfg)).toEqual([]);
  const event = result.events.find((item) => item.type === 'OrderAccepted');
  if (event?.type !== 'OrderAccepted') throw new Error(`${templateId} 没有 OrderAccepted`);
  return { template, order, event, active: result.state.orders.byId[order.id]! };
}

describe('#268 新预约接单事件的实际剩余', () => {
  it('契约：3 分钟小单新预约的 OrderAccepted.remainingMs 是 12 小时', () => {
    const { template, event, active } = freshReservation('small');
    expect(template.durationMs).toBe(180_000);
    expect(active.remainingMs).toBe(COMMUNITY_PILOT.acceptedFulfillMs);
    expect(event.remainingMs).toBe(active.remainingMs);
    expect(event.remainingMs).toBe(43_200_000);
  });

  it('契约：5 分钟中单新预约的 OrderAccepted.remainingMs 是 12 小时', () => {
    const { template, event, active } = freshReservation('medium');
    expect(template.durationMs).toBe(300_000);
    expect(active.remainingMs).toBe(COMMUNITY_PILOT.acceptedFulfillMs);
    expect(event.remainingMs).toBe(active.remainingMs);
    expect(event.remainingMs).toBe(43_200_000);
  });
});
