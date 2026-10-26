// #121 关联计数补修：ClaimRecovery 的 recoveryClaims／recoveryGranted／itemsSold，DeliverOrder 的客户 fulfillment.deliveredOrders。
// 前态均为 [合法前置档]：先断言 checkInvariants 通过，再经真实 SaveManager 保存与 decode／load 逐槽无诊断；
// 客户例由 regular-progress 夹具构造（来访、入群证据、归属订单、冻结与库存全部经不变量核对）。
// 越界在构造候选状态前整笔拒绝（E_INVALID_PARAMS），不改救济资格、额度、冷却，也不收紧加载约束。
import { describe, expect, it } from 'vitest';
import { checkInvariants, recoveryCheck } from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { economy2Config, legacyConfig, newState, sampleConfig } from './helpers';
import { activeCustomerOrder, cid, oid, regularConfig, world } from './regular-progress-helpers';
import type { Body } from './t4-helpers';
import { driver, withItems } from './t4-helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';

const MAX = Number.MAX_SAFE_INTEGER;
const config = sampleConfig();
const customerConfig = regularConfig();

/** 合法前置档：账本清空、期初等于现金；不变量通过，且保存后真实 decode／load 每个有原文的槽都无诊断。 */
function legal(s: GameState, cfg: GameConfig): GameState {
  const out = { ...s, ledger: [], ledgerOpeningCash: s.wallet.cash };
  expect(checkInvariants(out, cfg)).toEqual([]);
  const storage = new MemoryStorage();
  seedStorage(storage, out, undefined, cfg);
  const loaded = saveManager(storage, cfg).load({ writeBackups: false });
  expect(loaded.kind).toBe('ok');
  if (loaded.kind === 'ok') {
    const present = loaded.slots.filter((slot) => slot.raw !== null);
    expect(present.length).toBeGreaterThan(0);
    expect(present.map((slot) => [slot.failure, slot.detail])).toEqual(present.map(() => [null, null]));
  }
  return out;
}

// 规则拒绝只消耗序号并计 commandsRejected；资产、库存、订单、客户、救济冷却、账本与其余计数均不变。
const assets = (s: GameState) => {
  const { commandsRejected: _rejected, ...stats } = s.stats;
  return {
    wallet: s.wallet,
    inventory: s.inventory,
    orders: s.orders,
    customers: s.customers,
    recoveryCooldownMs: s.timers.recoveryCooldownMs,
    counters: s.counters,
    ledger: s.ledger,
    ledgerOpeningCash: s.ledgerOpeningCash,
    shop: s.shop,
    stats,
  };
};

// ── 救济 ──────────────────────────────────────────────

/** 现金 30、无订单／箱／冷却：资格成立，补足 70 到 1 币。 */
function poor(stats: Partial<GameState['stats']>, cfg: GameConfig = config, items: Array<{ defId: string }> = []): GameState {
  const s = withItems(newState(cfg), cfg, items, { cash: 30 });
  return legal({ ...s, stats: { ...s.stats, ...stats } }, cfg);
}
const GRANT = 70;

interface Case {
  name: string;
  /** over=0 恰好到合法边界；over=1 越界一个单位。 */
  build: (over: 0 | 1) => { state: GameState; body: Body; cfg: GameConfig };
  detail: string;
  success: string;
  reached: (s: GameState) => number;
  bound: (start: GameState) => number;
}

const RECOVERY: Case[] = [
  {
    name: 'ClaimRecovery recoveryClaims',
    build: (over) => ({ state: poor({ recoveryClaims: MAX - 1 + over }), body: { type: 'ClaimRecovery' }, cfg: config }),
    detail: 'recoveryClaims overflow',
    success: 'RecoveryClaimed',
    reached: (s) => s.stats.recoveryClaims,
    bound: () => MAX,
  },
  {
    name: 'ClaimRecovery recoveryGranted',
    build: (over) => ({ state: poor({ recoveryGranted: MAX - GRANT + over }), body: { type: 'ClaimRecovery' }, cfg: config }),
    detail: 'recoveryGranted overflow',
    success: 'RecoveryClaimed',
    reached: (s) => s.stats.recoveryGranted,
    bound: () => MAX,
  },
];

// ── 客户履约 ─────────────────────────────────────────

/**
 * 已入群客户 cu_000001，历史已交付 2 单（or_000101／or_000102 已裁剪），另有一张归属该客户的履约中订单。
 * deliveredOrders 设为 counters.order − 1 + over：不变量只要求 ≤ counters.order，故两者都可加载；
 * 现存的非交付订单（初始 offered 等）使“+1 后超过已生成订单总数”在合法档上可达。
 */
function customerDeliverable(over: 0 | 1, orderCounter?: number): { state: GameState; orderId: string } {
  const s = world([{ joined: true, delivered: 2 }], customerConfig);
  s.wallet = { ...s.wallet, cash: 100_000 };
  if (orderCounter !== undefined) s.counters = { ...s.counters, order: orderCounter - 1 };
  const orderId = activeCustomerOrder(s, cid(1));
  const customer = s.customers.byId[cid(1)]!;
  s.customers = {
    ...s.customers,
    byId: { ...s.customers.byId, [customer.id]: { ...customer, fulfillment: { ...customer.fulfillment, deliveredOrders: s.counters.order - 1 + over } } },
  };
  return { state: legal(s, customerConfig), orderId };
}

const CUSTOMER: Case[] = [
  {
    name: 'DeliverOrder 客户履约 = counters.order（现存非交付订单使其可达）',
    build: (over) => {
      const o = customerDeliverable(over);
      return { state: o.state, body: { type: 'DeliverOrder', orderId: o.orderId }, cfg: customerConfig };
    },
    detail: 'customer deliveredOrders overflow',
    success: 'OrderDelivered',
    reached: (s) => s.customers.byId[cid(1)]!.fulfillment.deliveredOrders,
    bound: (start) => start.counters.order,
  },
  {
    name: 'DeliverOrder 客户履约 counters.order = MAX（安全整数边界）',
    build: (over) => {
      const o = customerDeliverable(over, MAX);
      return { state: o.state, body: { type: 'DeliverOrder', orderId: o.orderId }, cfg: customerConfig };
    },
    detail: 'customer deliveredOrders overflow',
    success: 'OrderDelivered',
    reached: (s) => s.customers.byId[cid(1)]!.fulfillment.deliveredOrders,
    bound: () => MAX,
  },
];

const CASES = [...RECOVERY, ...CUSTOMER];

describe('#121 补修 关联计数 [单元＋合法前置档]', () => {
  it('客户例前态：订单归属、首／末履约引用与计数器均为预期形态', () => {
    const { state, orderId } = customerDeliverable(1);
    const order = state.orders.byId[orderId]!;
    expect(order).toMatchObject({ status: 'active', sourceKind: 'customer', customerId: cid(1) });
    expect(state.customers.byId[cid(1)]!.fulfillment).toEqual({
      deliveredOrders: state.counters.order,
      firstDeliveredOrderId: oid(101),
      lastDeliveredOrderId: oid(102),
    });
    expect(state.orders.byId[oid(101)]).toBeUndefined();
    expect(Object.values(state.orders.byId).some((o) => o.status !== 'delivered')).toBe(true);
    const max = customerDeliverable(1, MAX);
    expect(max.state.counters.order).toBe(MAX);
    expect(max.orderId).toBe(oid(MAX));
  });

  it.each(CASES)('$name：恰好到边界成交，不变量通过且可重载', ({ build, success, reached, bound }) => {
    const { state, body, cfg } = build(0);
    const d = driver(cfg, state);
    expect(d.ok(body).map((e) => e.type)).toEqual([success]);
    expect(reached(d.s())).toBe(bound(state));
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
    d.reload();
    expect(reached(d.s())).toBe(bound(state));
  });

  it.each(CASES)('$name：越界一个单位整笔规则拒绝，资产／冻结／订单／客户／救济冷却／账本不变', ({ build, detail }) => {
    const { state, body, cfg } = build(1);
    const d = driver(cfg, state);
    expect(d.send(body)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail, recorded: true });
    expect(assets(d.s())).toEqual(assets(state));
    expect(d.s().stats.commandsRejected).toBe(state.stats.commandsRejected + 1);
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
  });

  it('正常救济与自然客户履约不受影响：计数远离边界时照常成交', () => {
    const r = driver(config, poor({}));
    r.ok({ type: 'ClaimRecovery' });
    expect(r.s().stats).toMatchObject({ recoveryClaims: 1, recoveryGranted: GRANT });

    const s = world([{ joined: true, delivered: 2 }], customerConfig);
    s.wallet = { ...s.wallet, cash: 100_000 };
    const orderId = activeCustomerOrder(s, cid(1));
    const c = driver(customerConfig, legal(s, customerConfig));
    c.ok({ type: 'DeliverOrder', orderId });
    expect(c.s().customers.byId[cid(1)]!.fulfillment).toEqual({ deliveredOrders: 3, firstDeliveredOrderId: oid(101), lastDeliveredOrderId: orderId });
  });
});

describe('#121 补修 救济清算 itemsSold', () => {
  it('随包配置（现行、economy-2、economy-1）最低物品基础价均不低于救济阈值：带可清算物品时资格不成立，itemsSold 增长不可达', () => {
    for (const cfg of [config, economy2Config(), legacyConfig()]) {
      const priced = cfg.items.map((d) => d.basePriceMinor).filter((p) => p > 0);
      expect(Math.min(...priced)).toBeGreaterThanOrEqual(cfg.recovery.threshold);
    }
    const cheapest = [...config.items].filter((d) => d.basePriceMinor > 0).sort((a, b) => a.basePriceMinor - b.basePriceMinor)[0]!;
    const s = withItems(newState(config), config, [{ defId: cheapest.id }], { cash: 0 });
    expect(recoveryCheck(s, config)).toMatchObject({ eligible: false, reason: 'E_RECOVERY_NOT_NEEDED' });
  });

  it('防御性：非随包配置副本（gray 杂物 0.30 币，不代表可达）itemsSold MAX−1 清算到 MAX；MAX 时整笔拒绝', () => {
    const cheap = structuredClone(config);
    cheap.items.find((d) => d.id === 'junk_gray')!.basePriceMinor = 30;
    const edge = (itemsSold: number): GameState => {
      const s = withItems(newState(cheap), cheap, [{ defId: 'junk_gray' }], { cash: 10 });
      const out = { ...s, ledger: [], ledgerOpeningCash: s.wallet.cash, stats: { ...s.stats, itemsSold } };
      expect(checkInvariants(out, cheap)).toEqual([]);
      return out;
    };
    const ok = driver(cheap, edge(MAX - 1));
    ok.ok({ type: 'ClaimRecovery' });
    expect(ok.s().stats.itemsSold).toBe(MAX);

    const start = edge(MAX);
    const d = driver(cheap, start);
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'itemsSold overflow' });
    expect(assets(d.s())).toEqual(assets(start));
  });
});

describe('#121 补修 生产构建保存／重载与同 ID 重放 [Game＋MemoryStorage]', () => {
  function expectSlotsValid(storage: MemoryStorage, cfg: GameConfig): void {
    const loaded = saveManager(storage, cfg).load({ writeBackups: false });
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    const present = loaded.slots.filter((s) => s.raw !== null);
    expect(present.length).toBe(2);
    expect(present.map((s) => [s.slot, s.failure, s.detail])).toEqual(present.map((s) => [s.slot, null, null]));
    expect(loaded.notices).not.toContain('backup-slot-used');
  }

  it.each(CASES)('$name：越界被拒（关闭断言），同 ID 重放同一拒绝；重载后仍为写者、资产不变、两槽均有效', async ({ build, success, detail }) => {
    const { state, body, cfg } = build(1);
    const storage = new MemoryStorage();
    seedStorage(storage, state, undefined, cfg);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, config: cfg, tabId: 'm121f-over-a', assertInvariants: false });
    await a.start();
    const heard: string[] = [];
    a.subscribe((_s, events) => heard.push(...events.map((e) => e.type)));
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail });
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', replayed: true });
    expect(heard).not.toContain(success);
    expect(a.status().mode).toBe('writer');
    expect(assets(a.getState()!)).toEqual(assets(state));
    a.close();
    await settle();

    expectSlotsValid(storage, cfg);
    const b = makeTab({ storage, locks, config: cfg, tabId: 'm121f-over-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(assets(b.getState()!)).toEqual(assets(state));
    expect(checkInvariants(b.getState()!, cfg)).toEqual([]);
    b.close();
  });

  it.each(CASES)('$name：恰好到边界（关闭断言）成交一次，同 ID 重放不重复；重载一致且两槽均有效', async ({ build, reached, bound }) => {
    const { state, body, cfg } = build(0);
    const storage = new MemoryStorage();
    seedStorage(storage, state, undefined, cfg);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, config: cfg, tabId: 'm121f-edge-a', assertInvariants: false });
    await a.start();
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true });
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    const after = a.getState()!;
    expect(reached(after)).toBe(bound(state));
    a.close();
    await settle();

    expectSlotsValid(storage, cfg);
    const b = makeTab({ storage, locks, config: cfg, tabId: 'm121f-edge-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(assets(b.getState()!)).toEqual(assets(after));
    expect(checkInvariants(b.getState()!, cfg)).toEqual([]);
    b.close();
  });
});
