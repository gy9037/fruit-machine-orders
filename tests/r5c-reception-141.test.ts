// #141 R5C：接待两选项 —— 请他尝果（免费）与推荐购买（付费）。
// 覆盖推荐购买的新命令／事件／账本／成交与拒绝分支、偏好加成、库存与钱包竞争、容量与已入群、
// 以及“不占订单／收购额度／不产生预定”。旧免费 Recommend 仅保留旧档重放，不参与当前 UI 成交。

import { describe, expect, it } from 'vitest';
import {
  bpRatio,
  checkInvariants,
  COMMAND_TYPES,
  CONVERSION_RNG_LABEL,
  deriveRng,
  VISITOR_RNG_LABEL,
} from '../src/domain';
import type { Customer, CustomerConfig, DomainEvent, GameConfig, GameState, Visit } from '../src/domain';
import { driver } from './t4-helpers';
import { newState, sampleConfig } from './helpers';

const base = sampleConfig();
const CANDIDATE = base.customers.candidates[0]!;
const APPLE_PRICE = base.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
const ORANGE_PRICE = base.fruits.find((fruit) => fruit.id === 'orange')!.priceMinor;

const types = (events: readonly DomainEvent[]): string[] => events.map((event) => event.type);

/** 固定一位候选（老陈，偏好苹果）；默认成交、成交后入群都成功，可按用例覆盖。 */
function flowConfig(
  opts: { purchase?: number; purchaseMatched?: number; recommend?: number; gift?: number; capacity?: number } = {},
): GameConfig {
  const customers: CustomerConfig = {
    ...base.customers,
    candidates: [CANDIDATE],
    capacity: opts.capacity ?? base.customers.capacity,
    firstVisitMs: { min: 1_000, max: 1_000 },
    repeatVisitMs: { min: 1_000, max: 1_000 },
    conversion: {
      recommend: bpRatio(opts.recommend ?? 10_000),
      purchase: bpRatio(opts.purchase ?? 10_000),
      purchaseMatched: bpRatio(opts.purchaseMatched ?? 10_000),
      gift: bpRatio(opts.gift ?? 10_000),
      giftMatched: bpRatio(opts.gift ?? 10_000),
    },
  };
  return { ...base, features: { ...base.features, customerFlow: true }, customers };
}

function stocked(config: GameConfig, fruits: Record<string, number>, remainders: Record<string, number> = {}): GameState {
  const state = newState(config, 'r5c-reception');
  state.inventory.fruits = { ...state.inventory.fruits, ...fruits };
  state.inventory.remainders = { ...state.inventory.remainders, ...remainders };
  return state;
}

function startAndArrive(d: ReturnType<typeof driver>): Visit {
  d.ok({ type: 'StartCustomerFlow' });
  const state = d.s();
  d.advance(state.customers.nextVisitAtMs - state.timers.visitElapsedMs);
  const visitId = d.s().customers.activeVisitId;
  expect(visitId).not.toBeNull();
  return d.s().customers.visits[visitId!]!;
}

function rngs(d: ReturnType<typeof driver>) {
  const state = d.s();
  return { main: state.rng, visitor: state.customers.rng.visitor, conversion: state.customers.rng.conversion };
}

function pad(n: number): string {
  return String(n).padStart(6, '0');
}

/** 已入群 joined 人；activeJoined=false 时下一位未入群客户在店，true 时由 cu_000001 再访。 */
function capacityState(config: GameConfig, joined: number, activeJoined = false): GameState {
  const state = newState(config, 'r5c-cap');
  const byId: Record<string, Customer> = {};
  const visits: Record<string, Visit> = {};
  for (let i = 1; i <= joined; i++) {
    const customerId = `cu_${pad(i)}`;
    const visitId = `vs_${pad(i)}`;
    byId[customerId] = {
      id: customerId,
      candidateKey: null,
      name: '街坊',
      preference: { fruitId: 'apple', discovered: false, discoveredByVisitId: null },
      joined: { visitId, seq: 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    visits[visitId] = {
      id: visitId,
      customerId,
      status: 'ended',
      remainingMs: null,
      interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true },
      endReason: 'converted',
    };
  }

  const activeVisitId = `vs_${pad(joined + 1)}`;
  if (activeJoined) {
    visits[activeVisitId] = {
      id: activeVisitId,
      customerId: 'cu_000001',
      status: 'waiting',
      remainingMs: config.customers.waitMs,
      interaction: null,
      endReason: null,
    };
  } else {
    const customerId = `cu_${pad(joined + 1)}`;
    byId[customerId] = {
      id: customerId,
      candidateKey: CANDIDATE.key,
      name: CANDIDATE.name,
      preference: { fruitId: CANDIDATE.preferenceFruitId, discovered: false, discoveredByVisitId: null },
      joined: null,
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    visits[activeVisitId] = {
      id: activeVisitId,
      customerId,
      status: 'waiting',
      remainingMs: config.customers.waitMs,
      interaction: null,
      endReason: null,
    };
  }

  return {
    ...state,
    seq: joined + 1,
    customers: {
      started: true,
      rng: {
        visitor: deriveRng(state.rng, VISITOR_RNG_LABEL),
        conversion: deriveRng(state.rng, CONVERSION_RNG_LABEL),
      },
      nextVisitAtMs: 0,
      byId,
      visits,
      activeVisitId,
    },
    counters: { ...state.counters, customer: activeJoined ? joined : joined + 1, visit: joined + 1 },
    timers: { ...state.timers, visitElapsedMs: 0 },
  };
}

describe('#141 推荐购买：成交', () => {
  it('成交才扣 1 枚整果、按目录基础价入账并写 customer_purchase 账本；成交后入群', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 2 }));
    const visit = startAndArrive(d);
    const before = d.s();

    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['PurchaseSettled', 'CustomerJoined', 'VisitLeft']);
    expect(events[0]).toMatchObject({
      type: 'PurchaseSettled',
      visitId: visit.id,
      customerId: visit.customerId,
      fruitId: 'apple',
      qty: 1,
      amount: APPLE_PRICE,
      bought: true,
      joined: true,
    });
    expect(events[1]).toMatchObject({ type: 'CustomerJoined', method: 'purchase' });

    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.wallet.cash).toBe(before.wallet.cash + APPLE_PRICE);
    expect(after.ledger.at(-1)).toEqual({
      seq: after.seq,
      delta: APPLE_PRICE,
      reason: 'customer_purchase',
      refId: visit.id,
    });
    expect(after.customers.visits[visit.id]).toMatchObject({
      status: 'ended',
      remainingMs: null,
      endReason: 'converted',
      interaction: {
        kind: 'purchase',
        fruitId: 'apple',
        qty: 1,
        bought: true,
        priceMinor: APPLE_PRICE,
        converted: true,
      },
    });
    expect(after.customers.byId[visit.customerId]!.joined).toEqual({
      visitId: visit.id,
      seq: after.seq,
      method: 'purchase',
    });
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBe(0);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.nextVisitAtMs).toBeGreaterThan(after.timers.visitElapsedMs);
    // 不推动主 RNG；访客与转化流按规则各自前进。
    expect(after.rng).toEqual(before.rng);
    expect(after.customers.rng.visitor).not.toEqual(before.customers.rng.visitor);
    expect(after.customers.rng.conversion).not.toEqual(before.customers.rng.conversion);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('成交但不入群：扣果收款、写 declined 与再访冷却，不写 joined', () => {
    const config = flowConfig({ recommend: 0 });
    const d = driver(config, stocked(config, { apple: 1 }));
    const visit = startAndArrive(d);
    const cash = d.s().wallet.cash;

    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['PurchaseSettled', 'VisitLeft']);
    expect(events[0]).toMatchObject({ bought: true, amount: APPLE_PRICE, joined: false });

    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.wallet.cash).toBe(cash + APPLE_PRICE);
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'declined',
      interaction: { kind: 'purchase', bought: true, converted: false },
    });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBe(
      after.timers.visitElapsedMs + config.customers.revisitCooldownMs,
    );
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('卖其他水果按目录基础价，不改客户偏好；订单与收购额度保持原样', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { orange: 1 }));
    const visit = startAndArrive(d);
    const before = d.s();
    const pref = before.customers.byId[visit.customerId]!.preference;

    d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'orange' });
    const after = d.s();
    expect(after.wallet.cash).toBe(before.wallet.cash + ORANGE_PRICE);
    expect(after.ledger.at(-1)).toMatchObject({ delta: ORANGE_PRICE, reason: 'customer_purchase' });
    expect(after.customers.byId[visit.customerId]!.preference).toEqual(pref);
    // 不占订单、不占收购额度、不产生预定：订单板与店铺轮次原样。
    expect(after.orders).toEqual(before.orders);
    expect(after.shop).toEqual(before.shop);
    expect(after.counters.order).toBe(before.counters.order);
    expect(after.inventory.items).toEqual(before.inventory.items);
    expect(checkInvariants(after, config)).toEqual([]);
  });
});

describe('#141 推荐购买：拒绝与偏好', () => {
  it('客户不买：不扣库存、不加钱、不写账本、不入群，来访结束并进入冷却', () => {
    const config = flowConfig({ purchase: 0, recommend: 10_000 });
    const d = driver(config, stocked(config, { apple: 2 }));
    const visit = startAndArrive(d);
    const before = d.s();
    const conversionBefore = before.customers.rng.conversion;

    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['PurchaseSettled', 'VisitLeft']);
    expect(events[0]).toMatchObject({ bought: false, amount: 0, joined: false });

    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(2);
    expect(after.wallet).toEqual(before.wallet);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'declined',
      interaction: { kind: 'purchase', bought: false, converted: false },
    });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBeGreaterThan(0);
    // 拒绝只抽一次成交，不抽入群。
    expect(after.customers.rng.conversion).not.toEqual(conversionBefore);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('已发现且水果匹配才用 purchase_matched 档：基础 0% 时只卖出偏好果', () => {
    const config = flowConfig({ purchase: 0, purchaseMatched: 10_000, recommend: 0 });

    const matched = driver(config, stocked(config, { apple: 1 }));
    const matchedVisit = startAndArrive(matched);
    matched.ok({ type: 'DiscoverPreference', visitId: matchedVisit.id });
    expect(types(matched.ok({ type: 'RecommendPurchase', visitId: matchedVisit.id, fruitId: 'apple' }))).toContain('PurchaseSettled');
    expect(matched.s().customers.visits[matchedVisit.id]!.interaction).toMatchObject({ bought: true });

    const undiscovered = driver(config, stocked(config, { apple: 1 }));
    const undiscoveredVisit = startAndArrive(undiscovered);
    const undiscoveredEvents = undiscovered.ok({ type: 'RecommendPurchase', visitId: undiscoveredVisit.id, fruitId: 'apple' });
    expect(undiscoveredEvents.find((event) => event.type === 'PurchaseSettled')).toMatchObject({ bought: false });

    const otherFruit = driver(config, stocked(config, { orange: 1 }));
    const otherVisit = startAndArrive(otherFruit);
    const otherCash = otherFruit.s().wallet.cash;
    otherFruit.ok({ type: 'DiscoverPreference', visitId: otherVisit.id });
    const otherEvents = otherFruit.ok({ type: 'RecommendPurchase', visitId: otherVisit.id, fruitId: 'orange' });
    expect(otherEvents.find((event) => event.type === 'PurchaseSettled')).toMatchObject({ bought: false });
    expect(otherFruit.s().wallet.cash).toBe(otherCash);
    expect(otherFruit.s().inventory.fruits.orange).toBe(1);
  });

  it('项目默认成交率 60%，匹配 80%；旧免费推介 40% 只作成交后入群沿用', () => {
    expect(base.customers.conversion.purchase).toEqual(bpRatio(6_000));
    expect(base.customers.conversion.purchaseMatched).toEqual(bpRatio(8_000));
    expect(base.customers.conversion.recommend).toEqual(bpRatio(4_000));
  });
});

describe('#141 推荐购买：库存、容量与旧档', () => {
  it('无整果（只有尾数）整笔拒绝：不扣尾数、不抽随机、不结束来访', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 0 }, { apple: APPLE_PRICE - 1 }));
    const visit = startAndArrive(d);
    const before = rngs(d);

    expect(d.send({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_INSUFFICIENT_STOCK',
      recorded: true,
    });
    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.inventory.remainders.apple).toBe(APPLE_PRICE - 1);
    expect(after.wallet).toEqual(d.s().wallet);
    expect(after.ledger).toEqual([]);
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'waiting', interaction: null, endReason: null });
    expect(rngs(d)).toEqual(before);
  });

  it('未知水果拒绝，不消耗 RNG', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 1 }));
    const visit = startAndArrive(d);
    const before = rngs(d);
    expect(d.send({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'durian' })).toMatchObject({
      ok: false,
      reason: 'E_INVALID_PARAMS',
      recorded: true,
    });
    expect(rngs(d)).toEqual(before);
    expect(d.s().customers.visits[visit.id]).toMatchObject({ status: 'waiting', interaction: null });
  });

  it('群满仍可成交：扣 1 整果、按目录基础价入账、账本守恒；跳过入群并明确 joinSkipped', () => {
    const config = flowConfig();
    const cap = capacityState(config, config.customers.capacity);
    cap.inventory.fruits.apple = 1;
    expect(checkInvariants(cap, config)).toEqual([]);
    const d = driver(config, cap);
    const visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    const before = d.s();

    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['PurchaseSettled', 'VisitLeft']);
    expect(events[0]).toMatchObject({
      type: 'PurchaseSettled',
      bought: true,
      amount: APPLE_PRICE,
      joined: false,
      joinSkipped: 'capacity',
    });
    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.wallet.cash).toBe(before.wallet.cash + APPLE_PRICE);
    expect(after.ledger.at(-1)).toEqual({
      seq: after.seq,
      delta: APPLE_PRICE,
      reason: 'customer_purchase',
      refId: visit.id,
    });
    // 资金守恒：期初 + Σdelta = 当前现金。
    expect(after.ledgerOpeningCash + after.ledger.reduce((sum, entry) => sum + entry.delta, 0)).toBe(after.wallet.cash);
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'declined',
      interaction: { kind: 'purchase', bought: true, converted: false },
    });
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBeGreaterThan(0);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('群满购买被拒：不扣库存、不加钱、不入账本、不入群', () => {
    const config = flowConfig({ purchase: 0 });
    const cap = capacityState(config, config.customers.capacity);
    cap.inventory.fruits.apple = 1;
    const d = driver(config, cap);
    const visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    const before = d.s();

    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['PurchaseSettled', 'VisitLeft']);
    expect(events[0]).toMatchObject({ bought: false, amount: 0, joined: false, joinSkipped: null });
    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.wallet).toEqual(before.wallet);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({ endReason: 'declined' });
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('群满仍拦截请他尝果：不扣果、不抽随机、来访保持 waiting', () => {
    const config = flowConfig();
    const cap = capacityState(config, config.customers.capacity);
    cap.inventory.fruits.apple = 1;
    const d = driver(config, cap);
    const visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    const before = rngs(d);

    expect(d.send({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_CUSTOMER_CAP',
      recorded: true,
    });
    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'waiting', interaction: null });
    expect(rngs(d)).toEqual(before);
  });

  it('已入群客户再访可成交，不受容量限制、不重复入群、不覆盖首次证据', () => {
    const config = flowConfig();
    const state = capacityState(config, config.customers.capacity, true);
    state.inventory.fruits.apple = 1;
    expect(checkInvariants(state, config)).toEqual([]);
    const d = driver(config, state);
    const visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    const originalJoined = d.s().customers.byId[visit.customerId]!.joined;
    const cash = d.s().wallet.cash;

    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['PurchaseSettled', 'VisitLeft']);
    expect(events[0]).toMatchObject({ bought: true, joined: false });
    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.wallet.cash).toBe(cash + APPLE_PRICE);
    expect(after.customers.byId[visit.customerId]!.joined).toEqual(originalJoined);
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'converted',
      interaction: { kind: 'purchase', bought: true, converted: true },
    });
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('新命令已注册，旧 Recommend 仍可重放但不再由购买流程冒出', () => {
    expect(COMMAND_TYPES).toContain('RecommendPurchase');
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 1 }));
    const visit = startAndArrive(d);
    const events = d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).not.toContain('RecommendSettled');
  });

  it('保存并重载后购买互动、账本与入群证据原样保留（旧档可解码）', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 2 }));
    const visit = startAndArrive(d);
    d.ok({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' });
    const settled = d.s();
    d.reload();
    expect(d.s()).toEqual(settled);
    expect(d.s().customers.visits[visit.id]!.interaction).toMatchObject({ kind: 'purchase', bought: true });
    expect(d.send({ type: 'RecommendPurchase', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_VISIT_ENDED',
      recorded: true,
    });
  });
});
