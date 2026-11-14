// @vitest-environment happy-dom
// v0.6 2a：来访调度、等候／送客／到期、偏好发现、RNG 隔离与容量（系统 §3.2；NS §2.5）。
// 不测试赠送／推荐／转化入群（见 v06-conversion.test.ts）、订单归属或社群 UI；这些属于 2b／2c。
import { describe, expect, it } from 'vitest';
import { checkInvariants, CONVERSION_RNG_LABEL, createRng, deriveRng, isRngState, VISITOR_RNG_LABEL, advanceVisitors } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import { migratePayload } from '../src/persistence/migrations';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import type { Customer, CustomerConfig, DomainEvent, GameConfig, GameState, Visit } from '../src/domain';
import { mountHistorical as mount } from './t6-helpers';
import { publicOrderDriver as driver } from './t4-helpers';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig, SEED } from './helpers';

const base = sampleConfig();
const baseOff: GameConfig = { ...base, features: { ...base.features, customerFlow: false } };
const candidates = base.customers.candidates;

/** 开启客户流程，并把首次／后续间隔缩短为 1 秒；可按用例覆盖。 */
function flowConfig(overrides: Partial<CustomerConfig> = {}): GameConfig {
  return {
    ...base,
    features: { ...base.features, customerFlow: true },
    customers: {
      ...base.customers,
      firstVisitMs: { min: 1_000, max: 1_000 },
      repeatVisitMs: { min: 1_000, max: 1_000 },
      ...overrides,
    },
  };
}

const eventTypes = (events: readonly DomainEvent[]): string[] => events.map((e) => e.type);

/** 启动流程并推进到下一次来访；返回该来访。 */
function startAndArrive(d: ReturnType<typeof driver>): Visit {
  d.ok({ type: 'StartCustomerFlow' });
  const s = d.s();
  const delta = s.customers.nextVisitAtMs - s.timers.visitElapsedMs;
  expect(delta).toBeGreaterThan(0);
  const events = d.advance(delta);
  expect(eventTypes(events)).toContain('VisitArrived');
  const visitId = d.s().customers.activeVisitId;
  expect(visitId).not.toBeNull();
  const visit = d.s().customers.visits[visitId!];
  expect(visit).toBeDefined();
  return visit!;
}

function pad(n: number): string {
  return String(n).padStart(6, '0');
}

/** 构造一个含 waiting 来访的 v3 形状（用于迁移校验测试）。 */
function v3VisitPayload(): Record<string, any> {
  const d = driver(flowConfig());
  d.ok({ type: 'StartCustomerFlow' });
  const s = d.s();
  d.advance(s.customers.nextVisitAtMs - s.timers.visitElapsedMs);
  const raw = JSON.parse(JSON.stringify(d.s())) as Record<string, any>;
  raw.schemaVersion = 3;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.customers.started;
  delete raw.customers.rng;
  delete raw.customers.nextVisitAtMs;
  delete raw.timers.visitElapsedMs;
  for (const customer of Object.values(raw.customers.byId) as Array<Record<string, unknown>>) {
    delete customer.name;
    delete customer.candidateKey;
    delete customer.cooldownUntilMs;
  }
  return raw;
}

/** 8 位已入群客户，每位都有转化来访证据；用于验证容量只约束入群人数、不阻止再访。 */
function joinedState(config: GameConfig): GameState {
  const state = createInitialState({ sessionId: 'joined', seed: SEED, config, createdOn: '2026-10-21' });
  const byId: Record<string, Customer> = {};
  const visits: Record<string, Visit> = {};
  config.customers.candidates.forEach((candidate, index) => {
    const customerId = `cu_${pad(index + 1)}`;
    const visitId = `vs_${pad(index + 1)}`;
    byId[customerId] = {
      id: customerId,
      candidateKey: candidate.key,
      name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: false, discoveredByVisitId: null },
      joined: { visitId, seq: 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    visits[visitId] = {
      id: visitId,
      customerId,
      status: 'ended',
      remainingMs: null,
      interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true },
      endReason: 'converted',
    };
  });
  return {
    ...state,
    seq: 8,
    customers: {
      started: true,
      rng: {
        visitor: deriveRng(state.rng, VISITOR_RNG_LABEL),
        conversion: deriveRng(state.rng, CONVERSION_RNG_LABEL),
      },
      nextVisitAtMs: 1_000,
      byId,
      visits,
      activeVisitId: null,
    },
    counters: { ...state.counters, customer: 8, visit: 8 },
    timers: { ...state.timers, visitElapsedMs: 0 },
  };
}

describe('启动与首次来访', () => {
  it('deriveRng 同输入稳定、不同标签分离，且不推进原 RNG', () => {
    const rng = createRng(SEED);
    const snapshot = structuredClone(rng);
    const a = deriveRng(rng, 'customers.visitor');
    expect(deriveRng(rng, 'customers.visitor')).toEqual(a);
    expect(deriveRng(rng, 'customers.conversion')).not.toEqual(a);
    expect(rng).toEqual(snapshot);
  });

  it('启动前不累计访客时间、不造访客，也不推进 visitor RNG', () => {
    const d = driver(flowConfig());
    const before = d.s();
    d.advance(300_000);
    const after = d.s();
    expect(after.customers.started).toBe(false);
    expect(after.timers.visitElapsedMs).toBe(0);
    expect(after.customers.rng.visitor).toEqual(before.customers.rng.visitor);
    expect(Object.keys(after.customers.visits)).toEqual([]);
    expect(Object.keys(after.customers.byId)).toEqual([]);
    expect(after.customers.nextVisitAtMs).toBe(0);
  });

  it('flag 关闭时已启动的来访时钟也暂停', () => {
    const state = createInitialState({ sessionId: 'flag-off', seed: SEED, config: baseOff, createdOn: '2026-10-21' });
    const started: GameState = {
      ...state,
      customers: { ...state.customers, started: true },
      timers: { ...state.timers, visitElapsedMs: 5_000 },
    };
    const out = advanceVisitors(started, 100_000, baseOff, 1);
    expect(out.state).toEqual(started);
    expect(out.events).toEqual([]);
  });

  it('启动保存未知时不形成无界重试', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ config: flowConfig(), storage, prologueSeen: false });
    let attempts = 0;
    let failRead = false;
    storage.onWrite = (_key, value) => {
      if (!value.includes('StartCustomerFlow')) return 'ok';
      attempts++;
      failRead = true;
      return 'throw';
    };
    storage.onRead = (_key, stored) => {
      if (failRead) {
        failRead = false;
        throw new Error('read after unknown write');
      }
      return stored;
    };
    h.click('[data-action=prologue-skip]');
    for (let i = 0; i < 100; i++) await Promise.resolve();
    // 保存未知 → 核对恢复旧档后只允许一次启动尝试；旧实现会在 writer 恢复时继续重排。
    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(attempts).toBeLessThanOrEqual(2);
    h.game.close();
  });

  it('flag 关闭时拒绝启动；开启后首次间隔 60—90 秒，重复调用幂等且不重抽', () => {
    const off = driver(baseOff);
    const rejected = off.send({ type: 'StartCustomerFlow' });
    expect(rejected).toMatchObject({ ok: false, reason: 'E_CUSTOMER_FLOW_DISABLED', recorded: true });
    expect(off.s().customers.started).toBe(false);

    const cfg = flowConfig({ firstVisitMs: base.customers.firstVisitMs });
    const d = driver(cfg);
    const mainRng = d.s().rng;
    d.ok({ type: 'StartCustomerFlow' });
    const started = d.s().customers;
    expect(started.started).toBe(true);
    expect(started.nextVisitAtMs).toBeGreaterThanOrEqual(60_000);
    expect(started.nextVisitAtMs).toBeLessThanOrEqual(90_000);
    expect(mainRng).toEqual(d.s().rng);

    d.ok({ type: 'StartCustomerFlow' });
    expect(d.s().customers).toEqual(started);
    expect(d.s().customers.rng.visitor).toEqual(started.rng.visitor);
    // 启动只安排计时，不提前创建人物或来访。
    expect(Object.keys(d.s().customers.byId)).toEqual([]);
    expect(Object.keys(d.s().customers.visits)).toEqual([]);
  });

  it('到点产生一位候选客户，首次等候为配置值，主 RNG 与访客流隔离', () => {
    const cfg = flowConfig();
    const d = driver(cfg);
    const mainRng = d.s().rng;
    d.ok({ type: 'StartCustomerFlow' });
    const visitorRng = d.s().customers.rng.visitor;
    expect(d.advance(999).some((e) => e.type === 'VisitArrived')).toBe(false);
    const events = d.advance(1);
    expect(eventTypes(events)).toContain('VisitArrived');

    const s = d.s();
    expect(s.rng).toEqual(mainRng);
    expect(s.customers.rng.visitor).not.toEqual(visitorRng);
    expect(s.timers.visitElapsedMs).toBe(1_000);
    expect(s.customers.nextVisitAtMs).toBe(0);

    const visitId = s.customers.activeVisitId!;
    const visit = s.customers.visits[visitId]!;
    expect(visit).toMatchObject({ status: 'waiting', remainingMs: cfg.customers.waitMs, interaction: null, endReason: null });
    const customer = s.customers.byId[visit.customerId]!;
    const candidate = candidates.find((item) => item.key === customer.candidateKey)!;
    expect(customer.name).toBe(candidate.name);
    expect(customer.preference).toEqual({ fruitId: candidate.preferenceFruitId, discovered: false, discoveredByVisitId: null });
    expect(customer.joined).toBeNull();
    expect(customer.cooldownUntilMs).toBe(0);
    expect(checkInvariants(s, cfg)).toEqual([]);
  });

  it('首次来访结束后按 120—180 秒安排下一次，且再访沿用同一 Customer／ID', () => {
    const cfg = flowConfig({
      candidates: [candidates[0]!],
      repeatVisitMs: base.customers.repeatVisitMs,
      revisitCooldownMs: 1_000,
    });
    const d = driver(cfg);
    d.ok({ type: 'StartCustomerFlow' });
    const first = startAndArriveWithoutStart(d);
    const endedAt = d.s().timers.visitElapsedMs;
    const customerId = first.customerId;
    const customerKey = d.s().customers.byId[customerId]!.candidateKey;
    const fruitId = d.s().customers.byId[customerId]!.preference.fruitId;

    d.ok({ type: 'DismissVisit', visitId: first.id });
    const scheduled = d.s().customers.nextVisitAtMs;
    expect(scheduled - endedAt).toBeGreaterThanOrEqual(120_000);
    expect(scheduled - endedAt).toBeLessThanOrEqual(180_000);
    d.advance(scheduled - d.s().timers.visitElapsedMs);

    const secondId = d.s().customers.activeVisitId!;
    const second = d.s().customers.visits[secondId]!;
    const sameCustomer = d.s().customers.byId[second.customerId]!;
    expect(second.customerId).toBe(customerId);
    expect(sameCustomer.candidateKey).toBe(customerKey);
    expect(sameCustomer.preference.fruitId).toBe(fruitId);
    expect(Object.keys(d.s().customers.byId)).toHaveLength(1);
  });
});

/** startAndArrive 的“已启动”版本：只负责推进到下一次来访。 */
function startAndArriveWithoutStart(d: ReturnType<typeof driver>): Visit {
  const delta = d.s().customers.nextVisitAtMs - d.s().timers.visitElapsedMs;
  expect(delta).toBeGreaterThan(0);
  d.advance(delta);
  const visitId = d.s().customers.activeVisitId!;
  return d.s().customers.visits[visitId]!;
}

describe('暂停、等候与送客', () => {
  it('离线、搜箱入场与逐件揭晓暂停访客时钟；恢复后才可能到点', () => {
    const cfg = flowConfig();
    const d = driver(cfg);
    d.ok({ type: 'StartCustomerFlow' });
    d.advance(500);
    expect(d.s().timers.visitElapsedMs).toBe(500);

    d.advance(5_000, false);
    expect(d.s().timers.visitElapsedMs).toBe(500);
    expect(d.s().customers.activeVisitId).toBeNull();

    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.advance(500);
    expect(d.s().boxes?.status).toBe('opening');
    expect(d.s().timers.visitElapsedMs).toBe(500);
    d.advance(1_000);
    expect(d.s().boxes?.status).toBe('revealing');
    expect(d.s().timers.visitElapsedMs).toBe(500);
    expect(d.s().customers.activeVisitId).toBeNull();
  });

  it('等候到期结束为 expired，写终态、清在店并安排下一次', () => {
    const cfg = flowConfig({ waitMs: 5_000, repeatVisitMs: { min: 1_000, max: 1_000 } });
    const d = driver(cfg);
    const visit = startAndArrive(d);
    const customerId = visit.customerId;

    const stillWaiting = d.advance(4_999);
    expect(eventTypes(stillWaiting)).not.toContain('VisitLeft');
    expect(d.s().customers.visits[visit.id]).toMatchObject({ status: 'waiting', remainingMs: 1 });
    const left = d.advance(1);
    expect(eventTypes(left)).toContain('VisitLeft');
    expect(left.find((e) => e.type === 'VisitLeft')).toMatchObject({ reason: 'expired', customerId });

    const s = d.s();
    expect(s.customers.visits[visit.id]).toMatchObject({ status: 'ended', remainingMs: null, endReason: 'expired', interaction: null });
    expect(s.customers.activeVisitId).toBeNull();
    expect(s.customers.nextVisitAtMs).toBe(s.timers.visitElapsedMs + 1_000);
    expect(s.customers.byId[customerId]!.cooldownUntilMs).toBe(s.timers.visitElapsedMs + cfg.customers.revisitCooldownMs);
    expect(checkInvariants(s, cfg)).toEqual([]);
  });

  it('主动送客结束为 dismissed；已结束 ID 拒绝为 E_VISIT_ENDED，未知 ID 为 E_NO_VISIT', () => {
    const cfg = flowConfig();
    const d = driver(cfg);
    const visit = startAndArrive(d);
    const events = d.ok({ type: 'DismissVisit', visitId: visit.id });
    expect(events).toEqual([
      expect.objectContaining({ type: 'VisitLeft', visitId: visit.id, customerId: visit.customerId, reason: 'dismissed' }),
    ]);
    const after = d.s();
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'ended', remainingMs: null, endReason: 'dismissed', interaction: null });
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.nextVisitAtMs).toBeGreaterThan(after.timers.visitElapsedMs);

    expect(d.send({ type: 'DismissVisit', visitId: visit.id })).toMatchObject({ ok: false, reason: 'E_VISIT_ENDED', recorded: true });
    expect(d.send({ type: 'DismissVisit', visitId: 'vs_999999' })).toMatchObject({ ok: false, reason: 'E_NO_VISIT', recorded: true });
  });
});

describe('偏好发现', () => {
  it('只对当前 waiting 来访生效，写发现证据，不改资产；重复调用幂等', () => {
    const cfg = flowConfig();
    const d = driver(cfg);
    expect(d.send({ type: 'DiscoverPreference', visitId: 'vs_000001' })).toMatchObject({ ok: false, reason: 'E_NO_VISIT' });

    const visit = startAndArrive(d);
    const customerId = visit.customerId;
    const before = d.s();
    const events = d.ok({ type: 'DiscoverPreference', visitId: visit.id });
    expect(events).toEqual([
      expect.objectContaining({ type: 'PreferenceDiscovered', visitId: visit.id, customerId }),
      expect.objectContaining({ type: 'VisitConversationCompleted', visitId: visit.id, customerId }),
    ]);
    const after = d.s();
    expect(after.customers.byId[customerId]!.preference).toMatchObject({ discovered: true, discoveredByVisitId: visit.id });
    expect(after.wallet).toEqual(before.wallet);
    expect(after.inventory).toEqual(before.inventory);
    expect(after.customers.visits[visit.id]!.status).toBe('waiting');

    expect(d.ok({ type: 'DiscoverPreference', visitId: visit.id })).toEqual([]);
    expect(d.s().customers.byId[customerId]!.preference).toEqual(after.customers.byId[customerId]!.preference);
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
  });

  it('刷新后偏好与发现证据不变；已结束来访不能再发现', () => {
    const cfg = flowConfig();
    const d = driver(cfg);
    const visit = startAndArrive(d);
    const customerId = visit.customerId;
    const fruitId = d.s().customers.byId[customerId]!.preference.fruitId;
    d.ok({ type: 'DiscoverPreference', visitId: visit.id });
    d.reload();
    expect(d.s().customers.byId[customerId]!.preference).toEqual({
      fruitId,
      discovered: true,
      discoveredByVisitId: visit.id,
    });
    d.ok({ type: 'DismissVisit', visitId: visit.id });
    expect(d.send({ type: 'DiscoverPreference', visitId: visit.id })).toMatchObject({ ok: false, reason: 'E_VISIT_ENDED', recorded: true });
  });
});

describe('候选池、冷却与容量', () => {
  it('唯一候选在失败冷却内不被重选，不伪造访客；冷却到点后才再访', () => {
    const cfg = flowConfig({
      candidates: [candidates[0]!],
      repeatVisitMs: { min: 1_000, max: 1_000 },
      revisitCooldownMs: 300_000,
    });
    const d = driver(cfg);
    const visit = startAndArrive(d);
    const customerId = visit.customerId;
    d.ok({ type: 'DismissVisit', visitId: visit.id });

    const cooling = d.advance(1_000);
    expect(eventTypes(cooling)).not.toContain('VisitArrived');
    expect(d.s().customers.activeVisitId).toBeNull();
    expect(Object.keys(d.s().customers.byId)).toEqual(['cu_000001']);
    expect(d.s().customers.nextVisitAtMs).toBeGreaterThan(d.s().timers.visitElapsedMs);

    // 冷却到点后同一候选再访，沿用同一客户与偏好。
    const untilCooldown = d.s().customers.byId[customerId]!.cooldownUntilMs - d.s().timers.visitElapsedMs;
    const events = d.advance(untilCooldown);
    expect(eventTypes(events)).toContain('VisitArrived');
    const revisit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
    expect(revisit.customerId).toBe(customerId);
    expect(d.s().customers.byId[customerId]!.candidateKey).toBe(candidates[0]!.key);
    expect(d.s().customers.byId[customerId]!.preference.fruitId).toBe(candidates[0]!.preferenceFruitId);
    expect(Object.keys(d.s().customers.byId)).toHaveLength(1);
  });

  it('反复再访复用同一 Customer／ID 与偏好，不按刷新或来访重抽', () => {
    const cfg = flowConfig({
      candidates: [candidates[3]!],
      revisitCooldownMs: 1_000,
      repeatVisitMs: { min: 1_000, max: 1_000 },
    });
    const d = driver(cfg);
    d.ok({ type: 'StartCustomerFlow' });
    const first = startAndArriveWithoutStart(d);
    const visitIds: string[] = [];
    let visit = first;
    for (let round = 0; round < 3; round++) {
      visitIds.push(visit.id);
      expect(visit.customerId).toBe(first.customerId);
      expect(d.s().customers.byId[first.customerId]!.candidateKey).toBe(candidates[3]!.key);
      expect(d.s().customers.byId[first.customerId]!.preference.fruitId).toBe(candidates[3]!.preferenceFruitId);
      if (round < 2) {
        d.ok({ type: 'DismissVisit', visitId: visit.id });
        d.advance(d.s().customers.nextVisitAtMs - d.s().timers.visitElapsedMs);
        visit = d.s().customers.visits[d.s().customers.activeVisitId!]!;
      }
    }
    expect(new Set(visitIds).size).toBe(3);
    expect(Object.keys(d.s().customers.byId)).toEqual([first.customerId]);
    expect(d.s().counters.customer).toBe(1);
    expect(d.s().counters.visit).toBe(3);
  });

  it('容量只约束入群客户：8 位已入群者仍可再访，超过容量由不变量报告', () => {
    const cfg = flowConfig();
    const state = joinedState(cfg);
    expect(checkInvariants(state, cfg)).toEqual([]);
    const d = driver(cfg, state);
    expect(d.advance(1_000).some((e) => e.type === 'VisitArrived')).toBe(true);
    expect(d.s().customers.activeVisitId).not.toBeNull();
    expect(Object.values(d.s().customers.byId).filter((c) => c.joined !== null)).toHaveLength(8);
    expect(checkInvariants(d.s(), cfg)).toEqual([]);

    const tooMany = joinedState(cfg);
    const extraCandidate = candidates[0]!;
    tooMany.customers.byId.cu_000009 = {
      ...tooMany.customers.byId.cu_000001!,
      id: 'cu_000009',
      candidateKey: extraCandidate.key,
    };
    tooMany.counters.customer = 9;
    expect(checkInvariants(tooMany, cfg).some((msg) => msg.includes('超过容量'))).toBe(true);
  });
});

describe('访客时钟边界', () => {
  it('跨到达边界的不同 Tick 切分得到同一状态', () => {
    const cfg = flowConfig({ firstVisitMs: { min: 60_001, max: 60_001 }, repeatVisitMs: { min: 60_001, max: 60_001 } });
    const baseState = createInitialState({ sessionId: 'split-arrival', seed: SEED, config: cfg, createdOn: '2026-10-21' });
    const started: GameState = {
      ...baseState,
      customers: { ...baseState.customers, started: true, nextVisitAtMs: 60_001 },
      timers: { ...baseState.timers, visitElapsedMs: 60_000 },
    };
    const whole = advanceVisitors(started, 1_000, cfg, 1).state;
    const split = advanceVisitors(advanceVisitors(started, 1, cfg, 1).state, 999, cfg, 1).state;
    expect(whole.customers).toEqual(split.customers);
    expect(whole.timers).toEqual(split.timers);
  });

  it('跨等候到期的不同 Tick 切分得到同一状态', () => {
    const cfg = flowConfig({ waitMs: 90_000, repeatVisitMs: { min: 1_000, max: 1_000 } });
    const d = driver(cfg);
    const visit = startAndArrive(d);
    const state = structuredClone(d.s());
    state.customers.visits[visit.id] = { ...state.customers.visits[visit.id]!, remainingMs: 1 };
    const whole = advanceVisitors(state, 1_000, cfg, 1).state;
    const split = advanceVisitors(advanceVisitors(state, 1, cfg, 1).state, 999, cfg, 1).state;
    expect(whole.customers).toEqual(split.customers);
    expect(whole.timers).toEqual(split.timers);
  });
});

describe('v3→v5 迁移校验（经 v4）', () => {
  it('合法 v3 waiting 来访迁移为 dismissed，不追认', () => {
    const raw = v3VisitPayload();
    const visitId = raw.customers.activeVisitId as string;
    const result = migratePayload(raw, 3, 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = result.value as Record<string, any>;
    expect(after.schemaVersion).toBe(5);
    expect(after.customers.started).toBe(false);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.visits[visitId]).toMatchObject({ status: 'ended', remainingMs: null, endReason: 'dismissed' });
    expect(after.timers.visitElapsedMs).toBe(0);
    expect(after.customers.rng.visitor).toEqual(deriveRng(after.rng, VISITOR_RNG_LABEL));
    expect(after.customers.rng.conversion).toEqual(deriveRng(after.rng, CONVERSION_RNG_LABEL));
  });

  it('拒绝缺失/悬空 activeVisitId 与损坏 waiting 字段', () => {
    const missing = v3VisitPayload();
    delete missing.customers.activeVisitId;
    expect(migratePayload(missing, 3, 5)).toMatchObject({ ok: false });

    const dangling = v3VisitPayload();
    dangling.customers.activeVisitId = 'vs_999999';
    expect(migratePayload(dangling, 3, 5)).toMatchObject({ ok: false });

    const nullWithWaiting = v3VisitPayload();
    nullWithWaiting.customers.activeVisitId = null;
    expect(migratePayload(nullWithWaiting, 3, 5)).toMatchObject({ ok: false });

    const badRemaining = v3VisitPayload();
    badRemaining.customers.visits[badRemaining.customers.activeVisitId].remainingMs = 'BROKEN';
    expect(migratePayload(badRemaining, 3, 5)).toMatchObject({ ok: false });

    const decimalRemaining = v3VisitPayload();
    decimalRemaining.customers.visits[decimalRemaining.customers.activeVisitId].remainingMs = 1_000.5;
    expect(migratePayload(decimalRemaining, 3, 5)).toMatchObject({ ok: false });

    const missingEnd = v3VisitPayload();
    delete missingEnd.customers.visits[missingEnd.customers.activeVisitId].endReason;
    expect(migratePayload(missingEnd, 3, 5)).toMatchObject({ ok: false });
  });

  it('decodeEnvelope 按当前配置上限拒绝 v3 超长等候', () => {
    const raw = v3VisitPayload();
    raw.customers.visits[raw.customers.activeVisitId].remainingMs = base.customers.waitMs + 1;
    const env = buildEnvelope(raw as GameState, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'w', writerGeneration: 1 } });
    expect(decodeEnvelope(JSON.stringify(env), { config: base })).toMatchObject({ ok: false, failure: 'migration' });
  });
});

describe('App 启动接线', () => {
  it('已看过序章的加载提交一次 StartCustomerFlow；flag 关闭不提交', async () => {
    const h = await mount({ config: flowConfig(), prologueSeen: true });
    await Promise.resolve();
    expect(h.state().customers.started).toBe(true);
    expect(h.state().customers.nextVisitAtMs).toBeGreaterThan(0);
    const started = h.state().customers;
    await Promise.resolve();
    expect(h.state().customers).toEqual(started);

    const off = await mount({ config: baseOff, prologueSeen: true });
    await Promise.resolve();
    expect(off.state().customers.started).toBe(false);
  });

  it('序章进行中不造访客；跳过或看完后启动一次', async () => {
    const h = await mount({ config: flowConfig(), prologueSeen: false });
    await Promise.resolve();
    expect(h.state().customers.started).toBe(false);
    expect(h.state().customers.nextVisitAtMs).toBe(0);
    h.click('[data-action=prologue-skip]');
    await Promise.resolve();
    expect(h.state().customers.started).toBe(true);
    expect(h.state().customers.nextVisitAtMs).toBeGreaterThan(0);
  });

  it('同种子两次独立调度得到相同来访序列', () => {
    const run = (): unknown => {
      const d = driver(flowConfig());
      d.ok({ type: 'StartCustomerFlow' });
      d.advance(180_000);
      return d.s().customers;
    };
    expect(run()).toEqual(run());
  });

  it('R5 命令序列在 flag 开启但未启动时与关闭时一致', () => {
    const run = (cfg: GameConfig): GameState => {
      const d = driver(cfg);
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
    expect(isRngState(on.customers.rng.visitor)).toBe(true);
    expect(isRngState(on.customers.rng.conversion)).toBe(true);
    expect(on.customers.started).toBe(false);
  });
});
