// L2：T3 订单、冻结与计时（docs/plan/05-acceptance-playtest.md AC-015—AC-029；02-economy.md §4.2、§8 例 3）。
// 金额均为最小单位：100 = 1 币。“固定模板 X”用 forceTemplate 只保留该模板权重，不改 RNG 实现。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import type { DispatchResult, Store } from '../src/app/store';
import { apply, checkInvariants, demandValue, MAX_TICK_MS, ORDER_HISTORY_CAP, ORDER_WARNING_MS } from '../src/domain';
import type { BoxSession, Command, DomainEvent, GameConfig, GameState, ItemInstance, Order } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { newState, sampleConfig, withOrderCustomer } from './helpers';

// These original economic/history contracts explicitly exercise the restored public source.
const config = sampleConfig(); config.features.publicOrders = true;
const KEY = 'fmo:t3';
const { poolCap, refillIntervalMs, activeCap, acceptReserveMinor } = config.orders;

type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

/** 只保留指定模板权重的配置副本；configId 不变。 */
function forceTemplate(base: GameConfig, templateId: string): GameConfig {
  const forced = structuredClone(base);
  if (!forced.orders.templates.some((t) => t.id === templateId)) throw new Error(`未知模板 ${templateId}`);
  for (const t of forced.orders.templates) t.weight = t.id === templateId ? 1 : 0;
  return forced;
}

/** 构造资金与库存（同步期初现金，保持账本守恒）。 */
function prepared(cfg: GameConfig, opts: { cash?: number; fruits?: Record<string, number>; junk?: Array<[string, string]> } = {}): GameState {
  const base = newState(cfg);
  const cash = opts.cash ?? base.wallet.cash;
  const items: Record<string, ItemInstance> = {};
  let counter = 0;
  for (const [defId, location] of opts.junk ?? []) {
    counter += 1;
    const id = `it_${String(counter).padStart(6, '0')}`;
    const def = cfg.items.find((d) => d.id === defId);
    if (def === undefined) throw new Error(defId);
    items[id] = { id, defId, kind: 'junk', quality: def.qualityId, location: location as 'warehouse', slot: null, source: { kind: 'box', boxId: 'bx_test' }, upgrade: null };
  }
  return {
    ...base,
    wallet: { ...base.wallet, cash },
    ledgerOpeningCash: cash,
    inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, ...opts.fruits }, items },
    counters: { ...base.counters, item: counter },
  };
}

const SMALL_STOCK = { apple: 24, orange: 10 };

/** Store（含不变量断言与快照持久化）驱动。 */
function board(cfg: GameConfig = config, initial?: GameState) {
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, KEY);
  const start = initial ?? newState(cfg);
  persist(start);
  let store: Store = createStore({ initial: start, config: cfg, persist, assertInvariants: true });
  const d = {
    s: (): GameState => store.getState(),
    send: (body: Body): DispatchResult => store.dispatch({ ...body, meta: store.nextMeta()! } as Command),
    order: (id: string): Order => {
      const o = store.getState().orders.byId[id];
      if (o === undefined) throw new Error(`无订单 ${id}`);
      return o;
    },
    offered: (i = 0): string => {
      const id = store.getState().orders.offered[i];
      if (id === undefined) throw new Error(`offered[${i}] 为空`);
      return id;
    },
    accept: (orderId: string) => d.send({ type: 'AcceptOrder', orderId }),
    reject: (orderId: string) => d.send({ type: 'RejectOrder', orderId }),
    deliver: (orderId: string) => d.send({ type: 'DeliverOrder', orderId }),
    cancel: (orderId: string) => d.send({ type: 'CancelOrder', orderId }),
    tick: (deltaMs: number, online = true) => d.send({ type: 'Tick', deltaMs, online }),
    /** 按 MAX_TICK_MS 分段推进有效时间，返回全部事件。 */
    advance(ms: number, online = true): DomainEvent[] {
      const events: DomainEvent[] = [];
      for (let left = ms; left > 0; left -= MAX_TICK_MS) {
        const r = d.tick(Math.min(left, MAX_TICK_MS), online);
        if (!r.ok) throw new Error(`Tick 被拒：${r.reason}`);
        events.push(...r.events);
      }
      return events;
    },
    reload() {
      store = createStore({ initial: readSnapshot(storage, KEY) as GameState, config: cfg, persist, assertInvariants: true });
    },
  };
  return d;
}

const available = (s: GameState): number => s.wallet.cash - s.wallet.frozen;
const types = (events: DomainEvent[]): string[] => events.map((e) => e.type);

describe('订单生成与参数快照（系统 §5.1；经济 §4.2）', () => {
  it('新档生成 min(初始, 池上限) 张待接单，ID 由 counters.order 单调生成', () => {
    const s = newState();
    expect(s.orders.offered).toEqual(['or_000001', 'or_000002', 'or_000003', 'or_000004']);
    expect(s.counters.order).toBe(Math.min(config.orders.initialCount, poolCap));
    expect(s.orders.active).toEqual([]);
    expect(s.timers.refillElapsedMs).toBe(0);
    expect(checkInvariants(s, config)).toEqual([]);
    expect(newState()).toEqual(s);
  });

  it.each([
    // 模板 V（最小单位）／R=floor(V×reward_bp)／P=floor(V×bond_bp)／期限，见经济 §4.2 表
    ['small', 1000, 1400, 200, 180_000],
    ['medium', 2000, 3000, 400, 300_000],
    ['large', 5000, 8000, 1000, 480_000],
    ['salvage', 700, 1050, 140, 240_000],
  ])('%s：V=%i R=%i P=%i 期限 %i ms', (templateId, v, r, p, ms) => {
    const cfg = forceTemplate(config, templateId);
    const o = newState(cfg).orders.byId.or_000001!;
    expect(demandValue(o.demands, cfg)).toBe(v);
    expect(o).toMatchObject({ templateId, status: 'offered', reward: r, penalty: p, durationMs: ms, remainingMs: null, frozenAmount: 0 });
  });

  it('salvage 需求映射为 T1 生成的杂物定义，不另造货币', () => {
    const o = newState(forceTemplate(config, 'salvage')).orders.byId.or_000001!;
    expect(o.demands).toEqual([
      { kind: 'item', defId: 'junk_gray', qty: 3 },
      { kind: 'item', defId: 'junk_green', qty: 1 },
    ]);
    for (const d of o.demands) expect(config.items.find((i) => d.kind === 'item' && i.id === d.defId)?.kind).toBe('junk');
  });
});

describe('补单计时（AC-015／AC-016；技术 §6.4）', () => {
  it('AC-015 跨周期补 min(配置数量, 空位)，保留跨点余时，补满清零', () => {
    const d = board();
    for (let i = 0; i < 3; i++) d.reject(d.offered());
    expect(d.s().orders.offered).toHaveLength(1);
    d.advance(89_900);
    expect(d.s().orders.offered).toHaveLength(1);
    const r = d.tick(250);
    expect(types(r.ok ? r.events : [])).toEqual(['RefillTicked', 'OrderOffered', 'OrderOffered']);
    expect(d.s().orders.offered).toEqual(['or_000004', 'or_000005', 'or_000006']);
    expect(d.s().timers.refillElapsedMs).toBe(150);
    d.advance(refillIntervalMs - 150 - 1);
    expect(d.s().orders.offered).toHaveLength(3);
    d.tick(1);
    // 空位 1 < 补单 2：只补 1 张，池满后计时清零
    expect(d.s().orders.offered).toEqual(['or_000004', 'or_000005', 'or_000006', 'or_000007']);
    expect(d.s().timers.refillElapsedMs).toBe(0);
    expect(new Set(Object.keys(d.s().orders.byId)).size).toBe(Object.keys(d.s().orders.byId).length);
  });

  it('AC-016 池满不累计，active 不计入池；拒绝后不立即补，空位起重新等完整周期', () => {
    const d = board();
    d.accept(d.offered());
    d.advance(refillIntervalMs);
    expect(d.s().orders.offered).toHaveLength(poolCap);
    expect(d.s().orders.active).toHaveLength(1);
    d.advance(2 * refillIntervalMs - 1000);
    expect(d.s().orders.offered).toHaveLength(poolCap);
    expect(d.s().timers.refillElapsedMs).toBe(0);
    expect(d.s().counters.order).toBe(poolCap + 1);

    d.reject(d.offered());
    expect(d.s().orders.offered).toHaveLength(poolCap - 1);
    d.advance(refillIntervalMs - 1);
    expect(d.s().orders.offered).toHaveLength(poolCap - 1);
    d.tick(1);
    expect(d.s().orders.offered).toHaveLength(poolCap);
    expect(d.s().counters.order).toBe(poolCap + 2);
  });

  it('补单只用 RNG 抽模板：同种子同操作得同序列', () => {
    const run = () => {
      const d = board();
      d.reject(d.offered());
      d.reject(d.offered());
      d.advance(refillIntervalMs);
      return d.s().orders;
    };
    expect(run()).toEqual(run());
  });
});

describe('接取与拒绝（AC-017—AC-019；系统 §5.2）', () => {
  it('AC-017 接取进入 active，冻结 P，remaining 从期限按有效时间减少', () => {
    const d = board(forceTemplate(config, 'small'));
    const id = d.offered();
    const before = d.s();
    const r = d.accept(id);
    expect(r.ok && types(r.events)).toEqual(['OrderAccepted']);
    const s = d.s();
    expect(s.orders.offered).not.toContain(id);
    expect(s.orders.active).toEqual([id]);
    expect(d.order(id)).toMatchObject({ status: 'active', remainingMs: 180_000, frozenAmount: 200 });
    expect(s.wallet).toEqual({ ...before.wallet, frozen: 200 });
    expect(s.ledger.at(-1)).toMatchObject({ delta: 0, reason: 'freeze', refId: id });
    d.advance(2500);
    expect(d.order(id).remainingMs).toBe(177_500);
    expect(d.accept(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_OFFERED' });
  });

  it('AC-018 拒绝免罚：rejected 入记录，资产与已有履约单不变，重复拒绝被拒', () => {
    const d = board();
    const kept = d.offered(0);
    d.accept(kept);
    const keptBefore = d.order(kept);
    const id = d.offered(0);
    const before = d.s();
    expect(d.reject(id)).toMatchObject({ ok: true });
    const s = d.s();
    expect(s.wallet).toEqual(before.wallet);
    expect(s.inventory).toEqual(before.inventory);
    expect(s.orders.byId[id]?.status).toBe('rejected');
    expect(s.orders.history).toEqual([id]);
    expect(d.order(kept)).toEqual(keptBefore);
    expect(s.stats.ordersRejected).toBe(1);
    expect(d.reject(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_OFFERED', recorded: true });
    expect(d.reject('or_404')).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_FOUND' });
  });

  it('AC-019 履约容量已满：E_ORDER_ACTIVE_CAP，不冻结、不改变 offered', () => {
    const d = board();
    for (let i = 0; i < activeCap; i++) d.accept(d.offered());
    const before = d.s();
    expect(d.accept(d.offered())).toMatchObject({ ok: false, reason: 'E_ORDER_ACTIVE_CAP' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().orders.offered).toEqual(before.orders.offered);
  });

  it('AC-019 可用资金 < P + 保留额：E_INSUFFICIENT_FUNDS；恰好相等可接', () => {
    const cfg = forceTemplate(config, 'small');
    const short = board(cfg, prepared(cfg, { cash: 200 + acceptReserveMinor - 1 }));
    const before = short.s();
    expect(short.accept(short.offered())).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS', recorded: true });
    expect(short.s().wallet).toEqual(before.wallet);
    expect(short.s().orders.offered).toEqual(before.orders.offered);

    const exact = board(cfg, prepared(cfg, { cash: 200 + acceptReserveMinor }));
    expect(exact.accept(exact.offered())).toMatchObject({ ok: true });
    expect(available(exact.s())).toBe(acceptReserveMinor);
  });

  it('冻结资金计入后续接单门槛（可用 = cash − frozen）', () => {
    const cfg = forceTemplate(config, 'small');
    const d = board(cfg, prepared(cfg, { cash: 2 * 200 + acceptReserveMinor - 1 }));
    expect(d.accept(d.offered())).toMatchObject({ ok: true });
    expect(d.accept(d.offered())).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS' });
  });
});

describe('一次交齐（AC-020—AC-023；系统 §5.3；经济 §8 例 3）', () => {
  const cfg = forceTemplate(config, 'small');

  it('AC-020／AC-022 接前已有库存，不开奖直接交齐；重复交付不二次扣发', () => {
    const d = board(cfg, prepared(cfg, { fruits: { apple: 30, orange: 10 } }));
    const id = d.offered();
    d.accept(id);
    const before = d.s();
    const r = d.deliver(id);
    expect(r.ok && r.events).toEqual([{ type: 'OrderDelivered', seq: before.seq + 1, orderId: id, reward: 1400, unfrozen: 200 }]);
    const s = d.s();
    expect(s.inventory.fruits).toMatchObject({ apple: 6, orange: 0 });
    expect(s.wallet).toMatchObject({ cash: before.wallet.cash + 1400, frozen: 0 });
    expect(d.order(id)).toMatchObject({ status: 'delivered', remainingMs: null, frozenAmount: 0 });
    expect(s.orders.history).toEqual([id]);
    expect(s.stats.ordersDelivered).toBe(1);
    expect(s.ledger.slice(-2)).toEqual([
      { seq: s.seq, delta: 0, reason: 'unfreeze', refId: id },
      { seq: s.seq, delta: 1400, reason: 'order_reward', refId: id },
    ]);
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', recorded: true });
    expect(d.s().wallet).toEqual(s.wallet);
    expect(d.s().inventory).toEqual(s.inventory);
  });

  it('AC-021 缺一件：整单拒绝，齐货项也不扣', () => {
    const d = board(cfg, prepared(cfg, { fruits: { apple: 23, orange: 10 } }));
    const id = d.offered();
    d.accept(id);
    const before = d.s();
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT', detail: 'apple 23/24' });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.order(id).status).toBe('active');
  });

  it('未接的订单不能交付', () => {
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    expect(d.deliver(d.offered())).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
  });

  it('AC-023 经济 §8 例 3 成功分支：现金 50、V10/F2/R14 → 可用 64、冻结 0，库存扣一次', () => {
    const d = board(cfg, prepared(cfg, { cash: 5000, fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    expect([available(d.s()), d.s().wallet.frozen]).toEqual([4800, 200]);
    d.deliver(id);
    expect([available(d.s()), d.s().wallet.frozen, d.s().wallet.cash]).toEqual([6400, 0, 6400]);
    expect(d.s().inventory.fruits).toMatchObject({ apple: 0, orange: 0 });
    // 对照：同库存直接回收只有 50 + 10 = 60 币，订单增量 4 币
    const sell = board(cfg, prepared(cfg, { cash: 5000, fruits: SMALL_STOCK }));
    sell.send({ type: 'SellFruit', fruitId: 'apple', qty: 24 });
    sell.send({ type: 'SellFruit', fruitId: 'orange', qty: 10 });
    expect(sell.s().wallet.cash).toBe(6000);
    expect(d.s().wallet.cash - sell.s().wallet.cash).toBe(400);
  });

  it('经济 §8 例 3 失败分支：到期后可用 48、冻结 0、库存保留，再判不再扣', () => {
    const d = board(cfg, prepared(cfg, { cash: 5000, fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    d.advance(180_000);
    expect(d.order(id).status).toBe('expired');
    expect([available(d.s()), d.s().wallet.frozen, d.s().wallet.cash]).toEqual([4800, 0, 4800]);
    expect(d.s().inventory.fruits).toMatchObject(SMALL_STOCK);
    d.advance(5000);
    expect(d.cancel(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    expect(d.s().wallet.cash).toBe(4800);
  });

  it('同一库存两单：先交者扣货成功，后一单复核缺货仍为 active（例 H）', () => {
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    const [a, b] = [d.offered(0), d.offered(1)];
    d.accept(a);
    d.accept(b);
    expect(d.deliver(a)).toMatchObject({ ok: true });
    const before = d.s();
    expect(d.deliver(b)).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT' });
    expect(d.order(b)).toMatchObject({ status: 'active', frozenAmount: 200 });
    expect(d.s().wallet).toEqual(before.wallet);
  });

  it('接单不锁库存：接后卖出导致交付缺货', () => {
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    expect(d.send({ type: 'SellFruit', fruitId: 'orange', qty: 1 })).toMatchObject({ ok: true });
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT', detail: 'orange 9/10' });
  });

  it('尾数不能交订单', () => {
    const base = prepared(cfg, { fruits: { apple: 24, orange: 9 } });
    const d = board(cfg, { ...base, inventory: { ...base.inventory, remainders: { ...base.inventory.remainders, orange: 39 } } });
    const id = d.offered();
    d.accept(id);
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT' });
  });
});

describe('杂物单（salvage）', () => {
  const cfg = forceTemplate(config, 'salvage');

  it('只收 warehouse 杂物，按获得顺序先到先用，交付后实例移除', () => {
    const junk: Array<[string, string]> = [
      ['junk_gray', 'warehouse'],
      ['junk_green', 'warehouse'],
      ['junk_gray', 'warehouse'],
      ['junk_gray', 'warehouse'],
      ['junk_gray', 'warehouse'],
      ['junk_green', 'warehouse'],
    ];
    const d = board(cfg, prepared(cfg, { junk }));
    const id = d.offered();
    d.accept(id);
    const cash = d.s().wallet.cash;
    expect(d.deliver(id)).toMatchObject({ ok: true });
    expect(Object.keys(d.s().inventory.items).sort()).toEqual(['it_000005', 'it_000006']);
    expect(d.s().wallet.cash).toBe(cash + 1050);
  });

  it('杂物不足 → 整单拒绝，水果与其他杂物均不扣', () => {
    const d = board(cfg, prepared(cfg, { junk: [['junk_gray', 'warehouse'], ['junk_gray', 'warehouse'], ['junk_green', 'warehouse']] }));
    const id = d.offered();
    d.accept(id);
    const before = d.s().inventory;
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT', detail: 'junk_gray 2/3' });
    expect(d.s().inventory).toEqual(before);
  });
});

describe('取消与超时（AC-024／AC-025；系统 §5.4）', () => {
  const cfg = forceTemplate(config, 'small');

  it('取消：cash 与 frozen 同减 P、可用不变，库存保留，只罚一次', () => {
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    const before = d.s();
    const r = d.cancel(id);
    expect(r.ok && r.events).toEqual([{ type: 'OrderCancelled', seq: before.seq + 1, orderId: id, forfeited: 200 }]);
    const s = d.s();
    expect(s.wallet).toMatchObject({ cash: before.wallet.cash - 200, frozen: 0 });
    expect(available(s)).toBe(available(before));
    expect(s.inventory).toEqual(before.inventory);
    expect(d.order(id).status).toBe('cancelled');
    expect(s.stats.ordersCancelled).toBe(1);
    expect(s.ledger.at(-1)).toEqual({ seq: s.seq, delta: -200, reason: 'order_penalty', refId: id });
    expect(d.cancel(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    d.advance(200_000);
    expect(d.s().wallet.cash).toBe(s.wallet.cash);
    expect(d.s().stats.ordersExpired).toBe(0);
    expect(d.cancel(d.offered())).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
  });

  it('AC-024 超时一次：expired，扣冻结一次，库存保留；再 Tick／交付／刷新不再扣', () => {
    const d = board(cfg, prepared(cfg, { fruits: { apple: 24 } }));
    const id = d.offered();
    d.accept(id);
    const cash = d.s().wallet.cash;
    const events = d.advance(180_000);
    expect(events.filter((e) => e.type === 'OrderExpired')).toEqual([expect.objectContaining({ orderId: id, forfeited: 200 })]);
    expect(events.filter((e) => e.type === 'OrderNearDeadline')).toEqual([
      expect.objectContaining({ orderId: id, remainingMs: ORDER_WARNING_MS }),
    ]);
    const s = d.s();
    expect(d.order(id)).toMatchObject({ status: 'expired', remainingMs: null, frozenAmount: 0 });
    expect(s.wallet).toMatchObject({ cash: cash - 200, frozen: 0 });
    expect(s.inventory.fruits.apple).toBe(24);
    expect(s.stats.ordersExpired).toBe(1);
    d.advance(3000);
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    d.reload();
    d.advance(3000);
    expect(d.s().wallet.cash).toBe(cash - 200);
    expect(d.s().ledger.filter((e) => e.reason === 'order_penalty')).toHaveLength(1);
  });

  it('AC-025 同帧：Tick 先结到期，恰在截止点的交付失败，货保留、无报酬', () => {
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    d.advance(180_000 - 1);
    expect(d.order(id).remainingMs).toBe(1);
    const cash = d.s().wallet.cash;
    d.tick(1);
    expect(d.deliver(id)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    expect(d.order(id).status).toBe('expired');
    expect(d.s().wallet.cash).toBe(cash - 200);
    expect(d.s().inventory.fruits).toMatchObject(SMALL_STOCK);
  });

  it('AC-025 截止前 1ms 交付成功，之后 Tick 不再结算', () => {
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    d.advance(180_000 - 1);
    const cash = d.s().wallet.cash;
    expect(d.deliver(id)).toMatchObject({ ok: true });
    d.tick(1);
    d.advance(5000);
    expect(d.order(id).status).toBe('delivered');
    expect(d.s().wallet.cash).toBe(cash + 1400);
    expect(d.s().stats.ordersExpired).toBe(0);
  });

  it('同一 Tick 内多单到期各罚一次', () => {
    const d = board(cfg);
    const [a, b] = [d.offered(0), d.offered(1)];
    d.accept(a);
    d.accept(b);
    const cash = d.s().wallet.cash;
    d.advance(180_000);
    expect([d.order(a).status, d.order(b).status]).toEqual(['expired', 'expired']);
    expect(d.s().wallet).toMatchObject({ cash: cash - 400, frozen: 0 });
  });
});

describe('计时上下文（AC-026—AC-029；系统 §9.3；技术 §6）', () => {
  const cfg = forceTemplate(config, 'small');

  function withActive() {
    const d = board(cfg);
    const id = d.offered();
    d.accept(id);
    d.reject(d.offered());
    d.advance(10_000);
    return { d, id };
  }

  it('AC-026 关闭后计时：刷新恢复原剩余，离线不追扣，只减有效小段', () => {
    const { d, id } = withActive();
    const remaining = d.order(id).remainingMs;
    const refill = d.s().timers.refillElapsedMs;
    d.reload();
    expect(d.order(id).remainingMs).toBe(remaining);
    expect(d.s().timers.refillElapsedMs).toBe(refill);
    d.advance(600_000, false);
    expect(d.order(id).remainingMs).toBe(remaining);
    d.tick(500);
    expect(d.order(id).remainingMs).toBe(remaining! - 500);
    expect(d.s().timers.refillElapsedMs).toBe(refill + 500);
  });

  it('AC-027 隐藏（online=false）不推进订单、补单与有效时间；大 delta 截断为 MAX_TICK_MS', () => {
    const { d, id } = withActive();
    const before = d.s();
    d.tick(MAX_TICK_MS, false);
    expect(d.order(id)).toEqual(before.orders.byId[id]);
    expect(d.s().timers).toEqual(before.timers);
    d.tick(3_600_000);
    expect(d.order(id).remainingMs).toBe(before.orders.byId[id]!.remainingMs! - MAX_TICK_MS);
    expect(d.s().timers.activePlayMs).toBe(before.timers.activePlayMs + MAX_TICK_MS);
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2, '10'])('Tick deltaMs=%s → E_INVALID_PARAMS', (deltaMs) => {
    const { d } = withActive();
    const before = d.s();
    expect(d.send({ type: 'Tick', deltaMs: deltaMs as number, online: true })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(d.s().orders).toEqual(before.orders);
    expect(d.s().timers).toEqual(before.timers);
  });

  it('Tick 走命令身份与幂等：同 ID 重放不重复推进', () => {
    const { d, id } = withActive();
    const s = d.s();
    const cmd: Command = { type: 'Tick', deltaMs: 1000, online: true, meta: { sessionId: s.sessionId, seq: s.lastCommandSeq + 1 } };
    const store = createStore({ initial: s, config: cfg, assertInvariants: true });
    store.dispatch(cmd);
    expect(store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(store.getState().orders.byId[id]?.remainingMs).toBe(s.orders.byId[id]!.remainingMs! - 1000);
  });

  it('AC-029 idle／spinning／otherScreen 推进，searching（搜箱／揭晓）／offline 暂停', () => {
    const { d, id } = withActive();
    const ctx = { config: cfg };
    const step = (state: GameState, online: boolean): GameState => {
      const r = apply(state, { type: 'Tick', deltaMs: 1000, online, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, ctx);
      if (!r.ok) throw new Error(r.reason);
      expect(checkInvariants(r.state, cfg)).toEqual([]);
      return r.state;
    };
    const progress = (a: GameState, b: GameState) => [
      a.orders.byId[id]!.remainingMs! - b.orders.byId[id]!.remainingMs!,
      b.timers.refillElapsedMs - a.timers.refillElapsedMs,
    ];
    const idle = d.s();
    // idle 与 otherScreen 在领域层同为“在线、无搜箱会话”
    expect(progress(idle, step(idle, true))).toEqual([1000, 1000]);
    // spinning：开奖逻辑段允许 Tick，且不暂停
    d.send({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.send({ type: 'InsertCoins', amountMinor: 100 });
    d.send({ type: 'StartSpin' });
    const spinning = d.s();
    expect(spinning.machine.pendingSpin).not.toBeNull();
    expect(d.tick(1000)).toMatchObject({ ok: true });
    expect(progress(spinning, d.s())).toEqual([1000, 1000]);
    // searching：手工搜箱会话（当前件未到揭晓阈值）验证 timerPolicy 接入点；真实买箱见 tests/boxes.test.ts
    for (const status of ['opening', 'revealing'] as const) {
      const entries = [{ itemId: 'it_t', cells: { x: 0, y: 0, w: 1, h: 1 }, revealMs: 60_000 }];
      const box: BoxSession = { boxId: 'bx_t', boxTypeId: 'scrap', pricePaid: 0, layout: { w: 4, h: 3 }, entries, revealIndex: 0, revealElapsedMs: 0, status };
      const boxed: ItemInstance = { id: 'it_t', defId: 'junk_gray', kind: 'junk', quality: 'gray', location: 'box', slot: null, source: { kind: 'box', boxId: 'bx_t' }, upgrade: null };
      const searching = { ...idle, boxes: box, inventory: { ...idle.inventory, items: { ...idle.inventory.items, it_t: boxed } } };
      expect(progress(searching, step(searching, true))).toEqual([0, 0]);
    }
    // offline
    expect(progress(idle, step(idle, false))).toEqual([0, 0]);
  });
});

describe('记录与上限', () => {
  it(`终态历史保留最近 ${ORDER_HISTORY_CAP} 条，裁掉的订单从 byId 删除，ID 不复用`, () => {
    const cfg = structuredClone(config);
    cfg.orders.refillIntervalMs = 1000;
    cfg.orders.refillCount = poolCap;
    const d = board(cfg);
    for (let round = 0; round < 16; round++) {
      while (d.s().orders.offered.length > 0) d.reject(d.offered());
      d.tick(1000);
    }
    const s = d.s();
    expect(s.stats.ordersRejected).toBe(16 * poolCap);
    expect(s.orders.history).toHaveLength(ORDER_HISTORY_CAP);
    expect(Object.keys(s.orders.byId)).toHaveLength(ORDER_HISTORY_CAP + poolCap);
    expect(s.orders.history[0]).toBe(`or_${String(16 * poolCap - ORDER_HISTORY_CAP + 1).padStart(6, '0')}`);
    expect(d.reject('or_000001')).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_FOUND' });
  });

  it('pendingSpin 期间订单写命令被白名单拒绝', () => {
    const cfg = forceTemplate(config, 'small');
    const d = board(cfg, prepared(cfg, { fruits: SMALL_STOCK }));
    const id = d.offered();
    d.accept(id);
    d.send({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.send({ type: 'InsertCoins', amountMinor: 100 });
    d.send({ type: 'StartSpin' });
    for (const body of [
      { type: 'DeliverOrder', orderId: id },
      { type: 'CancelOrder', orderId: id },
      { type: 'AcceptOrder', orderId: d.offered() },
      { type: 'RejectOrder', orderId: d.offered() },
    ] as Body[]) {
      expect(d.send(body)).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    }
  });
});
