// v0.6 2b：赠送／推荐与转化入群（系统 §3.2；NS §2.5）。
// 覆盖转化事务、整果库存竞争、匹配加成、容量、RNG 隔离、刷新不重抽与 v4→v5 迁移；
// 不测试订单归属、手机社群 UI、熟客或好感／口碑／议价。
import { describe, expect, it } from 'vitest';
import { historicalInitialState as createInitialState } from './helpers';
import {
  bpRatio,
  checkInvariants,
  CONVERSION_RNG_LABEL,
  deriveRng,
  SCHEMA_VERSION,
  VISITOR_RNG_LABEL,
} from '../src/domain';
import type { Customer, CustomerConfig, DomainEvent, GameConfig, GameState, Visit } from '../src/domain';
import { migratePayload } from '../src/persistence/migrations';
import { publicOrderDriver as driver } from './t4-helpers';
import { newState, sampleConfig, SEED } from './helpers';

const base = sampleConfig();
const baseOff: GameConfig = { ...base, features: { ...base.features, customerFlow: false } };
/** 老陈，偏好苹果；只保留这一位候选，来访结果确定。 */
const CANDIDATE = base.customers.candidates[0]!;
const APPLE_PRICE = base.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;

const types = (events: readonly DomainEvent[]): string[] => events.map((event) => event.type);

/** 开启客户流程；默认转化全部成功，可按用例覆盖成功率或容量。 */
function flowConfig(
  opts: { recommend?: number; purchase?: number; purchaseMatched?: number; gift?: number; giftMatched?: number; capacity?: number } = {},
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
      giftMatched: bpRatio(opts.giftMatched ?? 10_000),
    },
  };
  return { ...base, features: { ...base.features, customerFlow: true }, customers };
}

/** 初始整果库存；尾数保持 0，账本不因库存变化而改动。 */
function stocked(config: GameConfig, fruits: Record<string, number>, remainders: Record<string, number> = {}): GameState {
  const state = newState(config, 'v06-conversion');
  state.inventory.fruits = { ...state.inventory.fruits, ...fruits };
  state.inventory.remainders = { ...state.inventory.remainders, ...remainders };
  return state;
}

/** 启动流程并推进到唯一候选到店。 */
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

/**
 * 已入群 joined 人；activeJoined=false 时第 joined+1 位未入群候选在店等待，
 * activeJoined=true 时由 cu_000001 以新来访再访（容量不应阻止已入群者）。
 */
function capacityState(config: GameConfig, joined: number, activeJoined = false): GameState {
  const state = createInitialState({ sessionId: 'cap', seed: SEED, config, createdOn: '2026-10-21' });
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

describe('库存竞争', () => {
  it('赠送与交单竞争同一批整果：先成功者消耗，后者整笔拒绝', () => {
    const config = flowConfig();
    const small = (d: ReturnType<typeof driver>): string => {
      const state = d.s();
      const id = state.orders.offered.find((orderId) => state.orders.byId[orderId]?.templateId === 'small');
      expect(id).toBeDefined();
      return id!;
    };

    // 先赠送：吃掉 1 个苹果，24 个的小单交不齐。
    const giftFirst = driver(config, stocked(config, { apple: 24, orange: 10 }));
    const giftOrderId = small(giftFirst);
    giftFirst.ok({ type: 'AcceptOrder', orderId: giftOrderId });
    const giftVisit = startAndArrive(giftFirst);
    giftFirst.ok({ type: 'GiftTaste', visitId: giftVisit.id, fruitId: 'apple' });
    expect(giftFirst.send({ type: 'DeliverOrder', orderId: giftOrderId })).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT' });

    // 先交单：消耗 24 苹果＋10 橘子，随后赠送因无整果被拒绝，来访不结束、不抽 conversion。
    const deliverFirst = driver(config, stocked(config, { apple: 24, orange: 10 }));
    const deliverOrderId = small(deliverFirst);
    deliverFirst.ok({ type: 'AcceptOrder', orderId: deliverOrderId });
    const deliverVisit = startAndArrive(deliverFirst);
    deliverFirst.ok({ type: 'DeliverOrder', orderId: deliverOrderId });
    const before = rngs(deliverFirst);
    expect(deliverFirst.send({ type: 'GiftTaste', visitId: deliverVisit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_INSUFFICIENT_STOCK',
    });
    expect(deliverFirst.s().customers.activeVisitId).toBe(deliverVisit.id);
    expect(rngs(deliverFirst)).toEqual(before);
  });
});

describe('请他尝果', () => {
  it('成功：消耗 1 枚整果、写转化与入群证据、清在店并排下一周期；主 RNG 不动', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 2 }));
    const visit = startAndArrive(d);
    const customerId = visit.customerId;
    const before = d.s();
    expect(before.customers.byId[customerId]!.preference.fruitId).toBe('apple');

    const events = d.ok({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['GiftSettled', 'CustomerJoined', 'VisitLeft']);
    expect(events[0]).toMatchObject({ type: 'GiftSettled', visitId: visit.id, customerId, fruitId: 'apple', converted: true });

    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.inventory.remainders).toEqual(before.inventory.remainders);
    expect(after.wallet).toEqual(before.wallet);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.customers.visits[visit.id]).toMatchObject({
      status: 'ended',
      remainingMs: null,
      interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true },
      endReason: 'converted',
    });
    const customer = after.customers.byId[customerId]!;
    expect(customer.joined).toEqual({ visitId: visit.id, seq: after.seq, method: 'gift' });
    expect(customer.cooldownUntilMs).toBe(0);
    expect(customer.preference).toEqual(before.customers.byId[customerId]!.preference);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.nextVisitAtMs).toBeGreaterThan(after.timers.visitElapsedMs);

    expect(after.rng).toEqual(before.rng);
    expect(after.customers.rng.visitor).not.toEqual(before.customers.rng.visitor);
    expect(after.customers.rng.conversion).not.toEqual(before.customers.rng.conversion);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('失败：仍消耗 1 枚整果，写 declined 与 300 秒再访冷却，不写 joined', () => {
    const config = flowConfig({ gift: 0, giftMatched: 0, recommend: 0 });
    const d = driver(config, stocked(config, { apple: 2 }));
    const visit = startAndArrive(d);
    const customerId = visit.customerId;
    const before = d.s();

    const events = d.ok({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['GiftSettled', 'VisitLeft']);
    expect(events[0]).toMatchObject({ type: 'GiftSettled', converted: false });
    expect(events.some((event) => event.type === 'CustomerJoined')).toBe(false);

    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.inventory.remainders).toEqual(before.inventory.remainders);
    expect(after.customers.visits[visit.id]).toMatchObject({
      status: 'ended',
      interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: false },
      endReason: 'declined',
    });
    expect(after.customers.byId[customerId]!.joined).toBeNull();
    expect(after.customers.byId[customerId]!.cooldownUntilMs).toBe(
      after.timers.visitElapsedMs + config.customers.revisitCooldownMs,
    );
    expect(after.customers.byId[customerId]!.preference.fruitId).toBe('apple');
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.nextVisitAtMs).toBeGreaterThan(after.timers.visitElapsedMs);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('尾数不能品尝：只有尾数时拒绝且不扣果、不抽随机、不结束来访', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 0 }, { apple: APPLE_PRICE - 1 }));
    const visit = startAndArrive(d);
    const before = d.s();

    expect(d.send({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_INSUFFICIENT_STOCK',
      recorded: true,
    });
    const rejected = d.s();
    expect(rejected.inventory.fruits.apple).toBe(0);
    expect(rejected.inventory.remainders.apple).toBe(APPLE_PRICE - 1);
    expect(rejected.customers.visits[visit.id]).toMatchObject({ status: 'waiting', interaction: null, endReason: null });
    expect(rngs(d)).toEqual({
      main: before.rng,
      visitor: before.customers.rng.visitor,
      conversion: before.customers.rng.conversion,
    });

    // 同一来访仍可继续接待：推荐不依赖水果库存。
    const events = d.ok({ type: 'Recommend', visitId: visit.id });
    expect(types(events)).toContain('RecommendSettled');
    expect(d.s().inventory.fruits.apple).toBe(0);
    expect(d.s().inventory.remainders.apple).toBe(APPLE_PRICE - 1);
  });

  it('未知水果按库存不足拒绝，不消耗任何 RNG', () => {
    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 1 }));
    const visit = startAndArrive(d);
    const before = d.s();
    expect(d.send({ type: 'GiftTaste', visitId: visit.id, fruitId: 'durian' })).toMatchObject({
      ok: false,
      reason: 'E_INSUFFICIENT_STOCK',
      recorded: true,
    });
    expect(rngs(d)).toEqual({ main: before.rng, visitor: before.customers.rng.visitor, conversion: before.customers.rng.conversion });
    expect(d.s().inventory.fruits.apple).toBe(1);
  });
});

describe('匹配加成与推荐', () => {
  it('已发现且水果匹配按 85% 档；未发现或水果不同仍按普通赠送档', () => {
    const config = flowConfig({ recommend: 0, gift: 0, giftMatched: 10_000 });

    const matched = driver(config, stocked(config, { apple: 1 }));
    const matchedVisit = startAndArrive(matched);
    matched.ok({ type: 'DiscoverPreference', visitId: matchedVisit.id });
    expect(types(matched.ok({ type: 'GiftTaste', visitId: matchedVisit.id, fruitId: 'apple' }))).toContain('CustomerJoined');

    const undiscovered = driver(config, stocked(config, { apple: 1 }));
    const undiscoveredVisit = startAndArrive(undiscovered);
    const undiscoveredEvents = undiscovered.ok({ type: 'GiftTaste', visitId: undiscoveredVisit.id, fruitId: 'apple' });
    expect(undiscoveredEvents.find((event) => event.type === 'GiftSettled')).toMatchObject({ converted: false });

    const otherFruit = driver(config, stocked(config, { orange: 1 }));
    const otherVisit = startAndArrive(otherFruit);
    otherFruit.ok({ type: 'DiscoverPreference', visitId: otherVisit.id });
    const otherEvents = otherFruit.ok({ type: 'GiftTaste', visitId: otherVisit.id, fruitId: 'orange' });
    expect(otherEvents.find((event) => event.type === 'GiftSettled')).toMatchObject({ converted: false });
  });

  it('推荐成功不扣果、写 recommend 入群证据；失败写 declined 与冷却', () => {
    const success = flowConfig({ recommend: 10_000, gift: 0, giftMatched: 0 });
    const d = driver(success, stocked(success, {}));
    const visit = startAndArrive(d);
    const before = d.s();
    const events = d.ok({ type: 'Recommend', visitId: visit.id });
    expect(types(events)).toEqual(['RecommendSettled', 'CustomerJoined', 'VisitLeft']);
    expect(events[0]).toMatchObject({ type: 'RecommendSettled', converted: true });
    const after = d.s();
    expect(after.inventory).toEqual(before.inventory);
    expect(after.customers.byId[visit.customerId]!.joined).toEqual({
      visitId: visit.id,
      seq: after.seq,
      method: 'recommend',
    });
    expect(after.customers.visits[visit.id]).toMatchObject({
      interaction: { kind: 'recommend', converted: true },
      endReason: 'converted',
    });
    expect(checkInvariants(after, success)).toEqual([]);

    const failure = flowConfig({ recommend: 0, gift: 10_000, giftMatched: 10_000 });
    const f = driver(failure, stocked(failure, {}));
    const failedVisit = startAndArrive(f);
    const failedEvents = f.ok({ type: 'Recommend', visitId: failedVisit.id });
    expect(types(failedEvents)).toEqual(['RecommendSettled', 'VisitLeft']);
    expect(f.s().customers.visits[failedVisit.id]).toMatchObject({
      interaction: { kind: 'recommend', converted: false },
      endReason: 'declined',
    });
    expect(f.s().customers.byId[failedVisit.customerId]!.joined).toBeNull();
    expect(f.s().customers.byId[failedVisit.customerId]!.cooldownUntilMs).toBe(
      f.s().timers.visitElapsedMs + failure.customers.revisitCooldownMs,
    );
  });
});

describe('容量与拒绝边界', () => {
  it('已入群人数达容量时，未入群客户赠送／推荐整笔拒绝，不扣果不抽随机', () => {
    const config = flowConfig();
    const state = capacityState(config, config.customers.capacity);
    state.inventory.fruits.apple = 1;
    expect(checkInvariants(state, config)).toEqual([]);
    const d = driver(config, state);
    const visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    const before = d.s();

    expect(d.send({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_CUSTOMER_CAP',
      recorded: true,
    });
    expect(d.send({ type: 'Recommend', visitId: visit.id })).toMatchObject({
      ok: false,
      reason: 'E_CUSTOMER_CAP',
      recorded: true,
    });
    const after = d.s();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'waiting', interaction: null, endReason: null });
    expect(rngs(d)).toEqual({ main: before.rng, visitor: before.customers.rng.visitor, conversion: before.customers.rng.conversion });
  });

  it('已入群客户再访不受容量限制，成功互动不覆盖首次入群证据', () => {
    const config = flowConfig();
    const state = capacityState(config, config.customers.capacity, true);
    state.inventory.fruits.apple = 1;
    expect(checkInvariants(state, config)).toEqual([]);
    const d = driver(config, state);
    const visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    const originalJoined = d.s().customers.byId[visit.customerId]!.joined;
    expect(originalJoined).not.toBeNull();

    const events = d.ok({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' });
    expect(types(events)).toEqual(['GiftSettled', 'VisitLeft']);
    expect(types(events)).not.toContain('CustomerJoined');
    expect(d.s().customers.byId[visit.customerId]!.joined).toEqual(originalJoined);
    expect(d.s().customers.byId[visit.customerId]!.cooldownUntilMs).toBe(0);
    expect(d.s().customers.visits[visit.id]).toMatchObject({ endReason: 'converted', interaction: { kind: 'gift', converted: true } });
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('flag 关闭、无来访、已结束或 ID 不符时拒绝，且不消耗任何 RNG', () => {
    const off = driver(baseOff);
    const offBefore = rngs(off);
    expect(off.send({ type: 'GiftTaste', visitId: 'vs_000001', fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_CUSTOMER_FLOW_DISABLED',
      recorded: true,
    });
    expect(off.send({ type: 'Recommend', visitId: 'vs_000001' })).toMatchObject({
      ok: false,
      reason: 'E_CUSTOMER_FLOW_DISABLED',
      recorded: true,
    });
    expect(rngs(off)).toEqual(offBefore);

    const config = flowConfig();
    const d = driver(config, stocked(config, { apple: 1 }));
    const noVisitBefore = rngs(d);
    expect(d.send({ type: 'GiftTaste', visitId: 'vs_000001', fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_NO_VISIT',
      recorded: true,
    });
    expect(d.send({ type: 'Recommend', visitId: 'vs_000001' })).toMatchObject({ ok: false, reason: 'E_NO_VISIT', recorded: true });
    expect(rngs(d)).toEqual(noVisitBefore);

    const visit = startAndArrive(d);
    const waitingBefore = rngs(d);
    expect(d.send({ type: 'GiftTaste', visitId: 'vs_999999', fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_NO_VISIT',
      recorded: true,
    });
    expect(d.send({ type: 'Recommend', visitId: 'vs_999999' })).toMatchObject({ ok: false, reason: 'E_NO_VISIT', recorded: true });
    expect(rngs(d)).toEqual(waitingBefore);
    expect(d.s().customers.visits[visit.id]!.status).toBe('waiting');

    d.ok({ type: 'DismissVisit', visitId: visit.id });
    const endedBefore = rngs(d);
    expect(d.send({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_VISIT_ENDED',
      recorded: true,
    });
    expect(d.send({ type: 'Recommend', visitId: visit.id })).toMatchObject({ ok: false, reason: 'E_VISIT_ENDED', recorded: true });
    expect(rngs(d)).toEqual(endedBefore);
  });
});

describe('刷新与迁移', () => {
  it('刷新后不重抽：已结束来访保持原结果，库存与入群证据不再变化', () => {
    const config = flowConfig({ gift: 0, giftMatched: 0 });
    const d = driver(config, stocked(config, { apple: 1 }));
    const visit = startAndArrive(d);
    d.ok({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' });
    const settled = d.s();
    d.reload();
    expect(d.s()).toEqual(settled);

    expect(d.send({ type: 'GiftTaste', visitId: visit.id, fruitId: 'apple' })).toMatchObject({
      ok: false,
      reason: 'E_VISIT_ENDED',
      recorded: true,
    });
    expect(d.send({ type: 'Recommend', visitId: visit.id })).toMatchObject({ ok: false, reason: 'E_VISIT_ENDED', recorded: true });
    const after = d.s();
    expect(after.customers.rng.conversion).toEqual(settled.customers.rng.conversion);
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.customers.visits[visit.id]).toEqual(settled.customers.visits[visit.id]);
    expect(after.customers.byId[visit.customerId]!.joined).toEqual(settled.customers.byId[visit.customerId]!.joined);
  });

  it('v4→v5 只补 conversion 流；主 RNG、资产、订单、visitor 与计数器保持原值', () => {
    const config = flowConfig();
    const fresh = createInitialState({ sessionId: 'migrate', seed: SEED, config, createdOn: '2026-10-21' });
    const raw = JSON.parse(JSON.stringify(fresh)) as Record<string, any>;
    delete raw.customers.rng.conversion;
    raw.schemaVersion = 4;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair;
    const before = structuredClone(raw);

    const result = migratePayload(raw, 4, 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = result.value as Record<string, any>;
    expect(after.schemaVersion).toBe(5);
    expect(after.rng).toEqual(before.rng);
    expect(after.customers.rng.visitor).toEqual(before.customers.rng.visitor);
    expect(after.customers.rng.conversion).toEqual(deriveRng(before.rng, CONVERSION_RNG_LABEL));
    for (const key of ['sessionId', 'configId', 'wallet', 'inventory', 'machine', 'orders', 'timers', 'ledger', 'processedCommands', 'counters', 'stats', 'flags'] as const) {
      expect(after[key]).toEqual(before[key]);
    }
    const { rng: _rawRng, ...rawCustomers } = before.customers;
    const { rng: _migratedRng, ...migratedCustomers } = after.customers;
    expect(migratedCustomers).toEqual(rawCustomers);
    // 单步v5投影尚无v9资格；补历史资格后使用当前不变量检查其余保留字段。
    expect(checkInvariants({ ...after, firstRepair: fresh.firstRepair } as GameState, config)).toEqual([]);
  });

  it('v4 客户板或 RNG 损坏时迁移失败', () => {
    const config = flowConfig();
    const raw = JSON.parse(
      JSON.stringify(createInitialState({ sessionId: 'migrate-bad', seed: SEED, config, createdOn: '2026-10-21' })),
    ) as Record<string, any>;
    delete raw.customers.rng.conversion;
    raw.schemaVersion = 4;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair;

    const noCustomers = structuredClone(raw);
    delete noCustomers.customers;
    expect(migratePayload(noCustomers, 4, 5)).toMatchObject({ ok: false });

    const noRng = structuredClone(raw);
    delete noRng.customers.rng;
    expect(migratePayload(noRng, 4, 5)).toMatchObject({ ok: false });

    const badVisitor = structuredClone(raw);
    badVisitor.customers.rng.visitor = { algo: 'sfc32', s: [1, 2, 3] };
    expect(migratePayload(badVisitor, 4, 5)).toMatchObject({ ok: false });

    const badMain = structuredClone(raw);
    badMain.rng = { algo: 'sfc32', s: [1, 2, 3] };
    expect(migratePayload(badMain, 4, 5)).toMatchObject({ ok: false });
  });

  it('SCHEMA_VERSION 与新档均包含 conversion 流，且不推进主 RNG', () => {
    expect(SCHEMA_VERSION).toBe(18);
    const config = flowConfig();
    const state = createInitialState({ sessionId: 'schema', seed: SEED, config, createdOn: '2026-10-21' });
    expect(state.customers.rng.conversion).toEqual(deriveRng(state.rng, CONVERSION_RNG_LABEL));
    expect(state.customers.rng.visitor).toEqual(deriveRng(state.rng, VISITOR_RNG_LABEL));
    expect(checkInvariants(state, config)).toEqual([]);
  });
});

describe('flag 关闭时不回归 R5', () => {
  it('R5 命令序列在 flag 关闭与开启但未启动时一致，客户板保持空', () => {
    const run = (config: GameConfig): GameState => {
      const d = driver(config);
      d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
      d.fundAndSpin();
      d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
      d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
      d.advance(1_000);
      return d.s();
    };
    const off = run(baseOff);
    const on = run(base);
    expect(on).toEqual(off);
    expect(on.customers).toMatchObject({ started: false, byId: {}, visits: {}, activeVisitId: null });
    expect(on.customers.rng.conversion).toBeDefined();
  });
});
