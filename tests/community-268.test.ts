// #268 第一片：普通成员、统一报价池、12 小时需求、服务和迁移。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  addOrdinaryMember,
  apply,
  applyGrowthHook,
  checkInvariants,
  COMMUNITY_PILOT,
  createInitialState,
  fastForward,
  markDemandLapsed,
  markRejectionSettled,
  noteFailed,
  SCHEMA_VERSION,
} from '../src/domain';
import { offerOrders } from '../src/domain/orders';
import type { Command, GameConfig, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, readHeader } from '../src/persistence/envelope';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { sampleConfig, SEED } from './helpers';

const HOUR = 3_600_000;
const config = sampleConfig();

function playable(): GameState {
  const state = createInitialState({ sessionId: 'c268', seed: SEED, config, createdOn: '2026-11-14' });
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
  expect(checkInvariants(result.state, cfg)).toEqual([]);
  return result.state;
}

function trySend(state: GameState, body: { type: Command['type'] } & Record<string, unknown>) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config });
}

function pendingReservation(state: GameState) {
  return Object.values(state.community.opportunities).find((opp) => opp.kind === 'reservation' && opp.status === 'pending' && !opp.legacy);
}

function ordinaryPending(state: GameState) {
  return Object.values(state.community.opportunities).find((opp) => opp.kind === 'ordinary' && opp.status === 'pending');
}

function member(state: GameState, id: string) {
  const found = state.community.members[id];
  if (found === undefined) throw new Error(`没有成员 ${id}`);
  return found;
}

describe('#268 12 小时需求计时', () => {
  it('在线 2 小时后离线 24 小时仍剩 10 小时；重载不中断、不双扣', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    let state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const opp = ordinaryPending(state);
    expect(opp).toBeDefined();
    const started = opp!.pendingExpiresAtBusinessMs - opp!.visibleAtBusinessMs;
    expect(started).toBe(COMMUNITY_PILOT.requestWaitMs);
    state = fastForward(state, config, 2 * HOUR);
    const left = opp!.pendingExpiresAtBusinessMs - state.growth.businessMs;
    expect(left).toBe(10 * HOUR);
    const clock = state.growth.businessMs;
    state = fastForward(state, config, 24 * HOUR, false);
    expect(state.growth.businessMs).toBe(clock);
    expect(state.community.opportunities[opp!.id]!.status).toBe('pending');
    expect(opp!.pendingExpiresAtBusinessMs - state.growth.businessMs).toBe(10 * HOUR);
    const env = buildEnvelope(state, { seq: state.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 } });
    const loaded = decodeEnvelope(JSON.stringify(env), { config });
    if (!loaded.ok) throw new Error(loaded.detail);
    expect(loaded.state.growth.businessMs).toBe(clock);
    const again = fastForward(loaded.state, config, 1000);
    expect(again.growth.businessMs - clock).toBe(1000);
    expect(opp!.pendingExpiresAtBusinessMs - again.growth.businessMs).toBe(10 * HOUR - 1000);
    state = send(again, { type: 'GrantDailyIncome', date: '2026-11-15' });
    expect(state.growth.businessMs).toBe(again.growth.businessMs);
  });

  it('在线满 12 小时只记一次落空', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊乙' });
    if (!added.ok) throw new Error(added.reason);
    let state = added.state;
    state.community.members[added.memberId]!.firstDemandProtectionUsed = true;
    state = fastForward(state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs + COMMUNITY_PILOT.requestWaitMs);
    const opp = Object.values(state.community.opportunities).find((item) => item.memberId === added.memberId);
    expect(opp?.status).toBe('expired');
    expect(opp?.serviceRecorded).toBe(true);
    expect(member(state, added.memberId).dissatisfaction).toBe(1);
    const after = fastForward(state, config, HOUR);
    expect(member(after, added.memberId).dissatisfaction).toBe(1);
    expect(Object.values(after.community.opportunities).filter((item) => item.memberId === added.memberId && item.serviceRecorded).length).toBe(1);
  });

  it('第 11 小时接单，第 13 小时交付合法；原 12 小时回调不记落空', () => {
    let state = join(playable());
    state = fastForward(state, config, config.orders.refillIntervalMs);
    const opp = pendingReservation(state);
    expect(opp?.orderId).toBeTruthy();
    const orderId = opp!.orderId!;
    state = fastForward(state, config, 11 * HOUR);
    expect(state.community.opportunities[opp!.id]!.status).toBe('pending');
    state = send(state, { type: 'AcceptOrder', orderId });
    expect(state.orders.byId[orderId]!.status).toBe('active');
    expect(state.orders.byId[orderId]!.durationMs).toBe(COMMUNITY_PILOT.acceptedFulfillMs);
    expect(state.community.opportunities[opp!.id]!.status).toBe('accepted');
    state = fastForward(state, config, HOUR);
    expect(member(state, 'cu_000001').dissatisfaction).toBe(0);
    expect(state.orders.byId[orderId]!.status).toBe('active');
    state = fastForward(state, config, HOUR);
    expect(state.orders.byId[orderId]!.remainingMs).toBeGreaterThan(0);
    state = send(state, { type: 'DeliverOrder', orderId });
    expect(state.orders.byId[orderId]!.status).toBe('delivered');
    expect(member(state, 'cu_000001').dissatisfaction).toBe(0);
    const late = fastForward(state, config, 12 * HOUR);
    expect(member(late, 'cu_000001').dissatisfaction).toBe(0);
  }, 120_000);
});

describe('#268 履约失败、旧单和调度边界', () => {
  it('已接后取消或超时只记一次，旧回调不再记', () => {
    let state = join(playable());
    state.community.members = {};
    state = fastForward(state, config, config.orders.refillIntervalMs);
    const opp = pendingReservation(state)!;
    state.community.members[opp.memberId]!.firstDemandProtectionUsed = true;
    state = send(state, { type: 'AcceptOrder', orderId: opp.orderId! });
    state = send(state, { type: 'CancelOrder', orderId: opp.orderId! });
    expect(member(state, opp.memberId).dissatisfaction).toBe(1);
    const later = fastForward(state, config, HOUR);
    expect(member(later, opp.memberId).dissatisfaction).toBe(1);
    expect(later.community.opportunities[opp.id]!.serviceRecorded).toBe(true);
  }, 120_000);

  it('新接预约给 12 小时履约，旧单保持原来的锁定时间', () => {
    let state = join(playable());
    state = fastForward(state, config, config.orders.refillIntervalMs);
    const fresh = pendingReservation(state)!;
    const templateMs = state.orders.byId[fresh.orderId!]!.durationMs;
    expect(templateMs).toBeLessThan(COMMUNITY_PILOT.acceptedFulfillMs);
    state = send(state, { type: 'AcceptOrder', orderId: fresh.orderId! });
    expect(state.orders.byId[fresh.orderId!]!.remainingMs).toBe(COMMUNITY_PILOT.acceptedFulfillMs);

    let legacy = join(playable());
    legacy = offerOrders(legacy, config, 1, legacy.seq).state;
    const oldId = legacy.orders.offered.find((id) => legacy.orders.byId[id]?.customerId === 'cu_000001')!;
    const locked = legacy.orders.byId[oldId]!.durationMs;
    legacy = send(legacy, { type: 'AcceptOrder', orderId: oldId });
    expect(legacy.orders.byId[oldId]!.durationMs).toBe(locked);
    const migrated = decodeEnvelope(JSON.stringify(buildEnvelope(asV16(legacy), {
      seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 },
    })), { config });
    if (!migrated.ok) throw new Error(migrated.detail);
    const old = Object.values(migrated.state.community.opportunities).find((opp) => opp.orderId === oldId);
    expect(old?.legacy).toBe(true);
    expect(migrated.state.orders.byId[oldId]!.durationMs).toBe(locked);
    expect(locked).toBeLessThan(COMMUNITY_PILOT.acceptedFulfillMs);
  });

  it('只有一位具名成员时不会多次补单；两次机会至少隔 600 秒', () => {
    let state = join(playable());
    state = fastForward(state, config, config.orders.refillIntervalMs * 4);
    const open = Object.values(state.orders.byId).filter((order) => order.status === 'offered' || order.status === 'active');
    expect(open).toHaveLength(1);
    const orderId = open[0]!.id;
    state = send(state, { type: 'AcceptOrder', orderId });
    state = send(state, { type: 'DeliverOrder', orderId });
    const offeredAt = member(state, 'cu_000001').lastOfferedAtBusinessMs ?? 0;
    const remain = COMMUNITY_PILOT.repeatCooldownMs - (state.growth.businessMs - offeredAt);
    const early = fastForward(state, config, Math.max(0, remain - 1000));
    expect(Object.values(early.orders.byId).filter((order) => order.status === 'offered')).toHaveLength(0);
    const later = fastForward(early, config, config.orders.refillIntervalMs + 2000);
    const again = Object.values(later.community.opportunities).filter((opp) => opp.memberId === 'cu_000001' && !opp.legacy);
    expect(again.length).toBeGreaterThanOrEqual(2);
    const times = again.map((opp) => opp.visibleAtBusinessMs).sort((a, b) => a - b);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(COMMUNITY_PILOT.repeatCooldownMs);
    expect(offeredAt).toBe(times[0]);
  });

  it('多张旧并发订单迁移后原样保留且不追罚', () => {
    let state = join(playable());
    state = offerOrders(state, config, 2, state.seq).state;
    const ids = state.orders.offered.filter((id) => state.orders.byId[id]?.customerId === 'cu_000001');
    expect(ids.length).toBeGreaterThanOrEqual(2);
    const migrated = decodeEnvelope(JSON.stringify(buildEnvelope(asV16(state), {
      seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 },
    })), { config });
    if (!migrated.ok) throw new Error(migrated.detail);
    for (const id of ids) expect(migrated.state.orders.byId[id]).toEqual(state.orders.byId[id]);
    const legacy = Object.values(migrated.state.community.opportunities).filter((opp) => opp.legacy && opp.memberId === 'cu_000001');
    expect(legacy.length).toBe(ids.length);
    const later = fastForward(migrated.state, config, 13 * HOUR);
    expect(member(later, 'cu_000001').dissatisfaction).toBe(0);
    expect(member(later, 'cu_000001').firstDemandProtectionUsed).toBe(false);
    for (const id of ids) expect(later.orders.byId[id]?.status).toBe('offered');
  }, 120_000);

  it('满池不积欠，恢复后不补发一大批；成员数不等于需求数；300 人封顶', () => {
    let state = join(playable(), 4);
    state = fastForward(state, config, config.orders.refillIntervalMs * config.orders.poolCap);
    const openBefore = state.orders.offered.length;
    expect(openBefore).toBe(config.orders.poolCap);
    const held = fastForward(state, config, 5 * HOUR);
    expect(held.orders.offered.length).toBe(openBefore);
    expect(held.counters.order).toBe(state.counters.order);
    const orderId = held.orders.offered[0]!;
    const freed = send(held, { type: 'RejectOrder', orderId });
    const recovered = fastForward(freed, config, config.orders.refillIntervalMs);
    expect(recovered.counters.order - freed.counters.order).toBeLessThanOrEqual(1);

    let crowd = playable();
    for (let i = 0; i < 300; i++) {
      const added = addOrdinaryMember(crowd, { kind: 'fixture' });
      if (!added.ok) throw new Error(added.reason);
      crowd = added.state;
    }
    expect(addOrdinaryMember(crowd, { kind: 'fixture' }).ok).toBe(false);
    crowd = fastForward(crowd, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs * 3);
    const demands = Object.values(crowd.community.opportunities).filter((opp) => opp.status === 'pending').length;
    expect(demands).toBeLessThanOrEqual(COMMUNITY_PILOT.ordinaryPendingCap);
    expect(demands).not.toBe(300);
    expect(checkInvariants(crowd, config)).toEqual([]);
  }, 120_000);
});

describe('#268 服务、离群、缺口和买家事实', () => {
  it('首笔保护只一次，离群再回来不重置；正常到离群，及时交付减点', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊丙' });
    if (!added.ok) throw new Error(added.reason);
    let state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs + COMMUNITY_PILOT.requestWaitMs);
    expect(member(state, added.memberId).firstDemandProtectionUsed).toBe(true);
    expect(member(state, added.memberId).dissatisfaction).toBe(0);
    state = fastForward(state, config, COMMUNITY_PILOT.requestWaitMs + COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    expect(member(state, added.memberId).dissatisfaction).toBe(1);
    expect(serviceText(state, added.memberId)).toContain('上次没买到');
    state = fastForward(state, config, COMMUNITY_PILOT.requestWaitMs + COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    expect(member(state, added.memberId).dissatisfaction).toBe(2);
    state = fastForward(state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const relieved = deliverCurrent(state, added.memberId);
    expect(member(relieved, added.memberId).dissatisfaction).toBe(0);
    let harsh = relieved;
    harsh.community.members[added.memberId]!.dissatisfaction = 2;
    harsh = fastForward(harsh, config, COMMUNITY_PILOT.requestWaitMs * 3);
    expect(member(harsh, added.memberId).inCommunity).toBe(false);
    expect(member(harsh, added.memberId).misses.some((miss) => miss.fruitId === 'apple' && miss.qty > 0)).toBe(true);
    const protectedOnce = member(harsh, added.memberId).firstDemandProtectionUsed;
    const rewards = member(harsh, added.memberId).rewards;
    const restored = {
      ...harsh,
      community: {
        ...harsh.community,
        members: { ...harsh.community.members, [added.memberId]: { ...member(harsh, added.memberId), inCommunity: true } },
      },
    };
    expect(member(restored, added.memberId).firstDemandProtectionUsed).toBe(protectedOnce);
    expect(member(restored, added.memberId).rewards).toEqual(rewards);
    expect(member(restored, added.memberId).paidPurchases).toBe(member(harsh, added.memberId).paidPurchases);
  }, 180_000);

  it('离群后已接订单继续兑现', () => {
    let state = join(playable());
    state = fastForward(state, config, config.orders.refillIntervalMs);
    const orderId = pendingReservation(state)!.orderId!;
    state = send(state, { type: 'AcceptOrder', orderId });
    state.community.members.cu_000001!.dissatisfaction = 3;
    state.community.members.cu_000001!.inCommunity = false;
    state.community.members.cu_000001!.firstDemandProtectionUsed = true;
    state.community.members.cu_000001!.leftNote = '因为苹果连续没在有效时间内买到，离开了社群。';
    state = send(state, { type: 'DeliverOrder', orderId });
    expect(state.orders.byId[orderId]!.status).toBe('delivered');
    expect(state.wallet.cash).toBeGreaterThan(100_000);
  });

  it('低资金、缺果、取消和保存失败都不留下半笔成交；同一需求点两次只成交一次', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊丁' });
    if (!added.ok) throw new Error(added.reason);
    let state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const opp = ordinaryPending(state)!;
    expect(opp.priceMinor).toBe(280);
    state.inventory.fruits.apple = 0;
    state.inventory.fruits.orange = 0;
    state.inventory.fruits.papaya = 0;
    state.inventory.fruits.watermelon = 0;
    const short = trySend(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.reason).toBe('E_ORDER_INSUFFICIENT');
    expect(state.community.opportunities[opp.id]!.status).toBe('pending');
    for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
    const store = createStore({ initial: structuredClone(state), config, persist: () => 'rejected', assertInvariants: true });
    const saved = store.dispatch({ type: 'FulfillCommunityBasket', opportunityId: opp.id, meta: store.nextMeta()! });
    expect(saved.ok).toBe(false);
    expect(store.getState().wallet.cash).toBe(state.wallet.cash);
    expect(store.getState().community.opportunities[opp.id]!.status).toBe('pending');

    const once = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    const twice = trySend(once, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(twice.ok).toBe(false);
    expect(once.wallet.cash - state.wallet.cash).toBe(280);
    expect(once.growth.paidOpportunities[opp.memberId]).toEqual([opp.id]);

    let named = join(playable());
    named.wallet.cash = named.ledgerOpeningCash = 10;
    named = fastForward(named, config, config.orders.refillIntervalMs);
    const orderId = pendingReservation(named)!.orderId!;
    const poor = trySend(named, { type: 'AcceptOrder', orderId });
    expect(poor.ok).toBe(false);
    if (!poor.ok) expect(poor.reason).toBe('E_INSUFFICIENT_FUNDS');
    expect(named.orders.byId[orderId]!.status).toBe('offered');
  });

  it('CommunityPurchaseFulfilled 让买家和复购买家各计一次，同一 eventId 不重复', () => {
    const first = addOrdinaryMember(playable(), { kind: 'fixture', name: '甲' });
    const second = first.ok ? addOrdinaryMember(first.state, { kind: 'fixture', name: '乙' }) : first;
    if (!first.ok || !second.ok) throw new Error('成员没加上');
    let state = fastForward(second.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs * 2);
    const open = Object.values(state.community.opportunities).filter((opp) => opp.status === 'pending');
    expect(open.length).toBeGreaterThanOrEqual(1);
    for (const opp of open) state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    const buyers = Object.keys(state.growth.paidOpportunities);
    expect(buyers.length).toBe(open.length);
    const repeatTarget = open[0]!;
    state = fastForward(state, config, COMMUNITY_PILOT.repeatCooldownMs + COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const next = Object.values(state.community.opportunities).find((opp) => opp.memberId === repeatTarget.memberId && opp.status === 'pending');
    expect(next).toBeDefined();
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: next!.id });
    expect(state.growth.paidOpportunities[repeatTarget.memberId]!.length).toBe(2);
    const eventId = `community:${next!.id}`;
    const replayed = applyGrowthHook(state, {
      type: 'CommunityPurchaseFulfilled', eventId, memberId: next!.memberId, purchaseOpportunityId: next!.id, amountMinor: 280,
    }, config);
    expect(replayed.growth.paidOpportunities).toEqual(state.growth.paidOpportunities);
    expect(replayed.growth.seenHookIds.filter((id) => id === eventId).length).toBe(1);
  });
});

describe('#268 存档', () => {
  it('schema 17；旧版本读到 v17 是 too-new 且不写槽；迁移前有备份；坏导入被拒绝', () => {
    expect(SCHEMA_VERSION).toBe(18);
    const state = playable();
    const text = JSON.stringify(buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 } }));
    const header = readHeader(text, 16);
    expect(header.ok).toBe(false);
    if (!header.ok) expect(header.failure).toBe('too-new');

    const old = join(playable());
    old.schemaVersion = 16;
    delete (old as { community?: unknown }).community;
    const legacyText = JSON.stringify(buildEnvelope(old, { seq: old.seq, savedAt: 1, gameVersion: 'v16', writer: { writerId: 'c268', writerGeneration: 1 } }));
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, legacyText);
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: old.seq }));
    const saves = new SaveManager({ storage, config, gameVersion: 'test', now: () => 2 });
    const loaded = saves.load();
    expect(loaded.kind).toBe('ok');
    if (loaded.kind === 'ok') expect(loaded.state.schemaVersion).toBe(18);
    expect(storage.keys().some((key) => key.startsWith(SAVE_KEYS.backupPrefix))).toBe(true);
    const newer = new MemoryStorage();
    newer.put(SAVE_KEYS.slotA, text);
    newer.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: state.seq }));
    const oldGame = new SaveManager({ storage: newer, config, gameVersion: 'test', now: () => 3, currentVersion: 16 });
    expect(oldGame.load().kind).toBe('too-new');
    expect(newer.peek(SAVE_KEYS.slotA)).toBe(text);

    const broken = structuredClone(state);
    broken.community.members.bad = { ...Object.values(broken.community.members)[0], id: 'bad', dissatisfaction: 9 } as GameState['community']['members'][string];
    if (Object.keys(broken.community.members).length === 1) {
      const added = addOrdinaryMember(state, { kind: 'fixture' });
      if (!added.ok) throw new Error(added.reason);
      broken.community = structuredClone(added.state.community);
      broken.community.members[added.memberId]!.dissatisfaction = 9;
    }
    const badText = JSON.stringify(buildEnvelope(broken, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 } }));
    expect(decodeEnvelope(badText, { config }).ok).toBe(false);
  });

  it('数量为 -8、0、2.5 或价格为负的导入被拒绝，原档不变；确认命令也拒绝 -8', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    let state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const opp = ordinaryPending(state)!;
    const storage = new MemoryStorage();
    const original = JSON.stringify(buildEnvelope(state, { seq: state.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 } }));
    storage.put(SAVE_KEYS.slotA, original);
    const asV17 = (value: GameState): string => {
      value.schemaVersion = 17;
      return JSON.stringify(buildEnvelope(value, { seq: value.seq, savedAt: 2, gameVersion: 'test', writer: { writerId: 'c268', writerGeneration: 1 } }));
    };
    for (const qty of [-8, 0, 2.5]) {
      const tampered = structuredClone(state);
      tampered.community.opportunities[opp.id]!.demands = [{ kind: 'fruit', fruitId: 'apple', qty }];
      expect(decodeEnvelope(asV17(tampered), { config }).ok, `qty ${qty}`).toBe(false);
    }
    const priced = structuredClone(state);
    priced.community.opportunities[opp.id]!.priceMinor = -280;
    expect(decodeEnvelope(asV17(priced), { config }).ok).toBe(false);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);
    const bad = structuredClone(state);
    bad.community.opportunities[opp.id]!.demands = [{ kind: 'fruit', fruitId: 'apple', qty: -8 }];
    expect(checkInvariants(bad, config).some((line) => line.includes('需求数量'))).toBe(true);
    const sold = trySend(bad, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(sold.ok).toBe(false);
    expect(bad.inventory.fruits.apple).toBe(80);
    expect(bad.wallet.cash).toBe(state.wallet.cash);
  });
});

describe('#268 隐藏、公开单开关和终态防护', () => {
  it('可见 2 小时后隐藏 20 小时，再可见仍剩 10 小时，隐藏期间不记落空', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊乙' });
    if (!added.ok) throw new Error(added.reason);
    let state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const opp = ordinaryPending(state)!;
    state = fastForward(state, config, 2 * HOUR);
    expect(opp.pendingExpiresAtBusinessMs - state.growth.businessMs).toBe(10 * HOUR);
    state.community.members[added.memberId]!.firstDemandProtectionUsed = true;
    const hidden = structuredClone(config);
    hidden.features.customerFlow = false;
    const away = fastForward(state, hidden, 20 * HOUR);
    const row = away.community.opportunities[opp.id]!;
    expect(row.status).toBe('pending');
    expect(row.pendingExpiresAtBusinessMs - away.growth.businessMs).toBe(10 * HOUR);
    expect(away.community.members[added.memberId]!.dissatisfaction).toBe(0);
    const back = fastForward(away, config, 1000);
    expect(back.community.opportunities[opp.id]!.pendingExpiresAtBusinessMs - back.growth.businessMs).toBe(10 * HOUR - 1000);
    expect(back.community.members[added.memberId]!.dissatisfaction).toBe(0);
  });

  it('公开单开关打开时，一位具名成员 360 秒内最多 1 张报价，第二张至少隔 600 秒', () => {
    const cfg = structuredClone(config);
    cfg.features.publicOrders = true;
    let state = join(playable());
    state = fastForward(state, cfg, 360_000);
    const quotes = Object.values(state.orders.byId).filter((order) => order.status === 'offered' || order.status === 'active');
    expect(quotes).toHaveLength(1);
    expect(quotes[0]!.customerId).toBe('cu_000001');
    expect(Object.values(state.community.opportunities).filter((opp) => !opp.legacy)).toHaveLength(1);
    const firstAt = member(state, 'cu_000001').lastOfferedAtBusinessMs ?? 0;
    state = send(state, { type: 'AcceptOrder', orderId: quotes[0]!.id });
    state = send(state, { type: 'DeliverOrder', orderId: quotes[0]!.id });
    const remain = COMMUNITY_PILOT.repeatCooldownMs - (state.growth.businessMs - firstAt);
    const early = fastForward(state, cfg, Math.max(0, remain - 1000));
    expect(Object.values(early.orders.byId).filter((order) => order.status === 'offered')).toHaveLength(0);
    const later = fastForward(early, cfg, cfg.orders.refillIntervalMs + 2000);
    const second = Object.values(later.community.opportunities).filter((opp) => opp.memberId === 'cu_000001' && opp.visibleAtBusinessMs > firstAt);
    expect(second.length).toBeGreaterThan(0);
    expect(Math.min(...second.map((opp) => opp.visibleAtBusinessMs)) - firstAt).toBeGreaterThanOrEqual(COMMUNITY_PILOT.repeatCooldownMs);
  });

  it('已接、已交付、已过期的机会不能再被落空或拒绝结算改写', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊丙' });
    if (!added.ok) throw new Error(added.reason);
    let state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const id = ordinaryPending(state)!.id;
    state.community.members[added.memberId]!.firstDemandProtectionUsed = true;
    for (const status of ['accepted', 'delivered', 'expired'] as const) {
      const sample = structuredClone(state);
      sample.community.opportunities[id] = { ...sample.community.opportunities[id]!, status };
      const lapsed = markDemandLapsed(sample, id);
      const settled = markRejectionSettled(sample, id);
      expect(lapsed.community.opportunities[id]!.status).toBe(status);
      expect(settled.community.opportunities[id]!.status).toBe(status);
      expect(lapsed.community.members[added.memberId]!.dissatisfaction).toBe(0);
      expect(settled.community.members[added.memberId]!.dissatisfaction).toBe(0);
      if (status !== 'accepted') {
        const failed = noteFailed(sample, 'missing-order', 'cancelled');
        expect(failed.community.opportunities[id]!.status).toBe(status);
        expect(failed.community.members[added.memberId]!.dissatisfaction).toBe(0);
      }
    }
    const accepted = structuredClone(state);
    accepted.community.opportunities[id] = { ...accepted.community.opportunities[id]!, status: 'accepted', orderId: 'or_009999' };
    const again = noteFailed(accepted, 'or_009999', 'cancelled');
    expect(again.community.opportunities[id]!.status).toBe('cancelled');
    const twice = noteFailed(again, 'or_009999', 'cancelled');
    expect(twice.community.members[added.memberId]!.dissatisfaction).toBe(again.community.members[added.memberId]!.dissatisfaction);
    expect(twice.community.opportunities[id]!.status).toBe('cancelled');
  });
});

function asV16(state: GameState): GameState {
  const copy = structuredClone(state);
  copy.schemaVersion = 16;
  delete (copy as { community?: unknown }).community;
  return copy;
}

function serviceText(state: GameState, id: string): string {
  const row = member(state, id);
  return `${row.serviceNote} ${row.leftNote}`;
}

function deliverCurrent(state: GameState, memberId: string): GameState {
  const opp = Object.values(state.community.opportunities).find((item) => item.memberId === memberId && item.status === 'pending' && item.kind === 'ordinary');
  if (opp === undefined) throw new Error('没有可卖的小篮');
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  return send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
}
