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

function accept(state: GameState, cfg: GameConfig, orderId: string) {
  const order = state.orders.byId[orderId]!;
  const result = apply(state, {
    type: 'AcceptOrder',
    orderId,
    meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
  }, { config: cfg });
  if (!result.ok) throw new Error(`${orderId} 接单失败 ${result.reason} ${result.detail ?? ''}`);
  expect(checkInvariants(result.state, cfg)).toEqual([]);
  const event = result.events.find((item) => item.type === 'OrderAccepted');
  if (event?.type !== 'OrderAccepted') throw new Error(`${orderId} 没有 OrderAccepted`);
  return { order, event, state: result.state, active: result.state.orders.byId[orderId]! };
}

function pendingReservation(templateId: string) {
  const cfg = withTemplate(config, templateId);
  const template = cfg.orders.templates.find((item) => item.id === templateId)!;
  let state = join(playable(cfg), cfg);
  state = fastForward(state, cfg, cfg.orders.refillIntervalMs);
  const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'reservation' && item.status === 'pending' && !item.legacy);
  expect(opp?.orderId).toBeTruthy();
  const order = state.orders.byId[opp!.orderId!]!;
  expect(order.templateId).toBe(templateId);
  expect(order.durationMs).toBe(template.durationMs);
  return { cfg, template, state, opp: opp!, order };
}

function freshReservation(templateId: string) {
  const { cfg, template, state, order } = pendingReservation(templateId);
  return { template, ...accept(state, cfg, order.id) };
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

  // 评审第 1 轮：事件必须与写入订单的期限同源；不走试点改期的路径不得发 12 小时。
  it('旧预约（legacy 机会）接单：事件与订单都保持模板期限，不发 12 小时', () => {
    const { cfg, template, state, opp, order } = pendingReservation('small');
    const legacy = structuredClone(state);
    legacy.community.opportunities[opp.id]!.legacy = true;
    const { event, active } = accept(legacy, cfg, order.id);
    expect(active.remainingMs).toBe(template.durationMs);
    expect(event.remainingMs).toBe(active.remainingMs);
    expect(event.remainingMs).not.toBe(COMMUNITY_PILOT.acceptedFulfillMs);
  });

  it('没有社群机会的订单（非试点）接单：事件与订单都保持模板期限', () => {
    const { cfg, template, state, opp, order } = pendingReservation('medium');
    const plain = structuredClone(state);
    delete plain.community.opportunities[opp.id];
    plain.community.openIds = plain.community.openIds.filter((id) => id !== opp.id);
    const { event, active } = accept(plain, cfg, order.id);
    expect(active.remainingMs).toBe(template.durationMs);
    expect(event.remainingMs).toBe(active.remainingMs);
    expect(event.remainingMs).not.toBe(COMMUNITY_PILOT.acceptedFulfillMs);
  });

  it('同街坊已有进行中的预约时再接一张无机会的新单：事件等于该单实际剩余', () => {
    const { cfg, template, state, order } = pendingReservation('small');
    const first = accept(state, cfg, order.id);
    expect(first.event.remainingMs).toBe(first.active.remainingMs);
    expect(first.active.remainingMs).toBe(COMMUNITY_PILOT.acceptedFulfillMs);
    const next = structuredClone(first.state);
    next.counters.order += 1;
    const secondId = `or_${String(next.counters.order).padStart(6, '0')}`;
    expect(next.orders.byId[secondId]).toBeUndefined();
    next.orders.byId[secondId] = {
      ...structuredClone(order),
      id: secondId,
      status: 'offered',
      durationMs: template.durationMs,
      remainingMs: template.durationMs,
      frozenAmount: 0,
    };
    next.orders.offered = [...next.orders.offered, secondId];
    const second = accept(next, cfg, secondId);
    expect(second.active.customerId).toBe(order.customerId);
    expect(second.active.remainingMs).toBe(template.durationMs);
    expect(second.event.remainingMs).toBe(second.active.remainingMs);
    expect(second.event.remainingMs).not.toBe(COMMUNITY_PILOT.acceptedFulfillMs);
    expect(second.state.orders.byId[order.id]!.remainingMs).toBe(COMMUNITY_PILOT.acceptedFulfillMs);
  });
});
