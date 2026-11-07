// #121 共用资金与账本边界：水果／尾数／订单交付／旧配置 SellItem 到账后现金与关联计数须为安全整数，越界整笔拒绝；
// 账本每条之后的余额（期初 + 前缀 Σdelta）须为非负安全整数，否则截断并入期初后会写出重载被拒的档。
// 证据分类：[单元] Store 驱动＋不变量；[合法前置档] 只改测试状态并先断言不变量通过；[合成档] 加载器此前接受、但不对应任何逐步合法历史；
// [Game＋MemoryStorage] 真实双槽保存／重载、同 ID 重放与生产构建（关闭提交前断言）。金额为手算（100 = 1 币）：苹果 25、尾数 20。
import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../src/domain';
import type { Command, GameConfig, GameState, LedgerEntry } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { economy2Config, newState, sampleConfig } from './helpers';
import type { Body } from './t4-helpers';
import { publicOrderDriver as driver, itemId, withItems } from './t4-helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();
const MAX = Number.MAX_SAFE_INTEGER;

/** 合法上界档：账本清空、期初等于现金，先断言不变量通过。 */
function legal(s: GameState, cfg: GameConfig = config): GameState {
  const out = { ...s, ledger: [], ledgerOpeningCash: s.wallet.cash };
  expect(checkInvariants(out, cfg)).toEqual([]);
  return out;
}

function withCash(s: GameState, cash: number, patch: Partial<GameState['inventory']> = {}): GameState {
  return { ...s, wallet: { ...s.wallet, cash }, inventory: { ...s.inventory, ...patch } };
}

/** 一张履约中订单及恰好够交付的库存；现金由 reward 决定。 */
function deliverable(cashFor: (reward: number) => number, ordersDelivered = 0): { state: GameState; orderId: string; reward: number } {
  const d = driver(config);
  d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
  const s0 = d.s();
  const orderId = s0.orders.active[0]!;
  const order = s0.orders.byId[orderId]!;
  const fruits = { ...s0.inventory.fruits };
  const specs: Array<{ defId: string }> = [];
  for (const dm of order.demands) {
    if (dm.kind === 'fruit') fruits[dm.fruitId] = (fruits[dm.fruitId] ?? 0) + dm.qty;
    else for (let i = 0; i < dm.qty; i += 1) specs.push({ defId: dm.defId });
  }
  const stocked = withItems({ ...s0, inventory: { ...s0.inventory, fruits } }, config, specs);
  const s = withCash(stocked, cashFor(order.reward));
  return { state: legal({ ...s, stats: { ...s.stats, ordersDelivered } }), orderId, reward: order.reward };
}

// 规则拒绝只消耗序号并计 commandsRejected；资产、库存、订单（含冻结与客户履约）、账本与其余计数均不变。
const assets = (s: GameState) => {
  const { commandsRejected: _rejected, ...stats } = s.stats;
  return {
    wallet: s.wallet,
    inventory: s.inventory,
    orders: s.orders,
    customers: s.customers,
    ledger: s.ledger,
    ledgerOpeningCash: s.ledgerOpeningCash,
    shop: s.shop,
    stats,
  };
};

interface Case {
  name: string;
  /** 现金 = MAX − 到账额 + over 的合法前置档与对应命令。 */
  build: (over: 0 | 1) => { state: GameState; body: Body; amount: number };
  success: string;
}

const CASES: Case[] = [
  {
    name: 'SellFruit 苹果 1 个（25）',
    build: (over) => ({ state: legal(withCash(newState(), MAX - 25 + over, { fruits: { apple: 1 } })), body: { type: 'SellFruit', fruitId: 'apple', qty: 1 }, amount: 25 }),
    success: 'FruitSold',
  },
  {
    name: 'SellRemainder 苹果尾数 20',
    build: (over) => ({ state: legal(withCash(newState(), MAX - 20 + over, { remainders: { apple: 20 } })), body: { type: 'SellRemainder', fruitId: 'apple' }, amount: 20 }),
    success: 'RemainderSold',
  },
  {
    name: 'DeliverOrder 订单报酬',
    build: (over) => {
      const o = deliverable((reward) => MAX - reward + over);
      return { state: o.state, body: { type: 'DeliverOrder', orderId: o.orderId }, amount: o.reward };
    },
    success: 'OrderDelivered',
  },
];

describe('#121 收入到账后现金安全上界 [单元＋合法前置档]', () => {
  it.each(CASES)('$name：恰好到 MAX 成交，不变量通过', ({ build, success }) => {
    const { state, body, amount } = build(0);
    expect(amount).toBeGreaterThan(0);
    const d = driver(config, state);
    const events = d.ok(body);
    expect(events.map((e) => e.type)).toEqual([success]);
    expect(d.s().wallet.cash).toBe(MAX);
    expect(checkInvariants(d.s(), config)).toEqual([]);
    d.reload();
    expect(d.s().wallet.cash).toBe(MAX);
  });

  it.each(CASES)('$name：越界一个最小单位整笔规则拒绝，无成功事件，资产／库存／订单／账本不变', ({ build }) => {
    const { state, body } = build(1);
    const d = driver(config, state);
    const r = d.send(body);
    expect(r).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'cash overflow', recorded: true });
    expect(assets(d.s())).toEqual(assets(state));
    expect(d.s().stats.commandsRejected).toBe(state.stats.commandsRejected + 1);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('SellFruit 多个合计越界同样整笔拒绝，不按可容纳数量部分成交', () => {
    // MAX−49：1 个（25）可容纳，2 个（50）越界。
    const start = legal(withCash(newState(), MAX - 49, { fruits: { apple: 2 } }));
    const d = driver(config, start);
    expect(d.send({ type: 'SellFruit', fruitId: 'apple', qty: 2 })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(assets(d.s())).toEqual(assets(start));
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 1 });
    expect(d.s().wallet.cash).toBe(MAX - 24);
    expect(d.s().inventory.fruits.apple).toBe(1);
  });

  it('DeliverOrder 计数：ordersDelivered MAX−1 交付到 MAX；MAX 时整笔拒绝，冻结与订单不变', () => {
    // 现金 1000 币，足够覆盖冻结罚金（冻结不得超过现金）。
    const ok = deliverable(() => 100_000, MAX - 1);
    const a = driver(config, ok.state);
    a.ok({ type: 'DeliverOrder', orderId: ok.orderId });
    expect(a.s().stats.ordersDelivered).toBe(MAX);
    expect(a.s().wallet.cash).toBe(100_000 + ok.reward);

    const bad = deliverable(() => 100_000, MAX);
    const b = driver(config, bad.state);
    expect(b.send({ type: 'DeliverOrder', orderId: bad.orderId })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'ordersDelivered overflow' });
    expect(assets(b.s())).toEqual(assets(bad.state));
    expect(b.s().wallet.frozen).toBe(bad.state.wallet.frozen);
  });
});

describe('#121 旧配置 SellItem [单元＋合法前置档]（现行目录版首判 E_ITEM_CHANNEL_CLOSED，仅旧品质表配置可达）', () => {
  const cfg2 = economy2Config();
  const edge = (cash: number, n: number, itemsSold: number): GameState => {
    const s = withItems(newState(cfg2), cfg2, Array.from({ length: n }, () => ({ defId: 'junk_gray' })), { cash });
    return legal({ ...s, stats: { ...s.stats, itemsSold } }, cfg2);
  };
  const price = (): number => {
    const d = driver(cfg2, edge(0, 1, 0));
    const [e] = d.ok({ type: 'SellItem', itemIds: [itemId(1)] });
    return e!.type === 'ItemsSold' ? e!.amount : NaN;
  };

  it('旧配置确实开启常驻出售；现金恰好到 MAX 成交，越界一个最小单位整笔拒绝', () => {
    expect(cfg2.features.sellItemChannel).toBe(true);
    const p = price();
    expect(p).toBeGreaterThan(0);
    const ok = driver(cfg2, edge(MAX - p, 1, 0));
    ok.ok({ type: 'SellItem', itemIds: [itemId(1)] });
    expect(ok.s().wallet.cash).toBe(MAX);
    expect(checkInvariants(ok.s(), cfg2)).toEqual([]);

    const start = edge(MAX - p + 1, 1, 0);
    const d = driver(cfg2, start);
    expect(d.send({ type: 'SellItem', itemIds: [itemId(1)] })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'cash overflow' });
    expect(assets(d.s())).toEqual(assets(start));
  });

  it('itemsSold：MAX−2 卖两件到 MAX；MAX−1 卖两件整笔拒绝', () => {
    const ok = driver(cfg2, edge(0, 2, MAX - 2));
    ok.ok({ type: 'SellItem', itemIds: [itemId(1), itemId(2)] });
    expect(ok.s().stats.itemsSold).toBe(MAX);

    const start = edge(0, 2, MAX - 1);
    const d = driver(cfg2, start);
    expect(d.send({ type: 'SellItem', itemIds: [itemId(1), itemId(2)] })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'itemsSold overflow' });
    expect(assets(d.s())).toEqual(assets(start));
  });
});

describe('#121 生产构建保存／重载与同 ID 重放 [Game＋MemoryStorage]', () => {
  /** 每个有原文的槽都必须可加载：load ok 只说明选中了一个有效槽，不代表两槽都合法。 */
  function expectSlotsValid(storage: MemoryStorage): void {
    const loaded = saveManager(storage).load({ writeBackups: false });
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    const present = loaded.slots.filter((s) => s.raw !== null);
    expect(present.length).toBe(2);
    expect(present.map((s) => [s.slot, s.failure, s.detail])).toEqual(present.map((s) => [s.slot, null, null]));
    expect(loaded.notices).not.toContain('backup-slot-used');
  }

  it.each(CASES)('$name：越界被拒（关闭断言），同 ID 重放同一拒绝；重载后仍为写者、资产不变、两槽均有效', async ({ build, success }) => {
    const { state } = build(1);
    const { body } = build(1);
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'm121-over-a', assertInvariants: false });
    await a.start();
    const heard: string[] = [];
    a.subscribe((_s, events) => heard.push(...events.map((e) => e.type)));
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', replayed: true });
    expect(heard).not.toContain(success);
    expect(a.status().mode).toBe('writer');
    expect(assets(a.getState()!)).toEqual(assets(state));
    a.close();
    await settle();

    expectSlotsValid(storage);
    const b = makeTab({ storage, locks, tabId: 'm121-over-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(assets(b.getState()!)).toEqual(assets(state));
    expect(checkInvariants(b.getState()!, config)).toEqual([]);
    b.close();
  });

  it.each(CASES)('$name：恰好到 MAX（关闭断言）成交一次，同 ID 重放不重复入账；重载一致且两槽均有效', async ({ build }) => {
    const { state, body, amount } = build(0);
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'm121-max-a', assertInvariants: false });
    await a.start();
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true });
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    const after = a.getState()!;
    expect(after.wallet.cash).toBe(MAX);
    expect(after.ledger.at(-1)).toMatchObject({ delta: amount });
    a.close();
    await settle();

    expectSlotsValid(storage);
    const b = makeTab({ storage, locks, tabId: 'm121-max-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(assets(b.getState()!)).toEqual(assets(after));
    expect(checkInvariants(b.getState()!, config)).toEqual([]);
    b.close();
  });
});

describe('#121 账本历史余额 [合成档＋单元＋Game]', () => {
  /** 500 条：首 +first、次 second、余 498 条 0；期初 opening，现金按守恒推出。 */
  function history(opening: number, first: number, second: number): GameState {
    const base = withCash(newState(), 0, { fruits: { apple: 4 } });
    const ledger: LedgerEntry[] = [
      { seq: 0, delta: first, reason: 'sell_fruit', refId: 'h-first' },
      { seq: 0, delta: second, reason: 'bet', refId: 'h-second' },
      ...Array.from({ length: 498 }, (_, i): LedgerEntry => ({ seq: 0, delta: 0, reason: 'freeze', refId: `h-zero-${i}` })),
    ];
    return { ...base, wallet: { ...base.wallet, cash: opening + first + second }, ledger, ledgerOpeningCash: opening };
  }
  // Issue 反例：期初 M−99，首条后余额 M+1（超出安全整数），最终 M−999。总和守恒，但不对应任何逐步合法历史。
  const crafted = (): GameState => history(MAX - 99, 100, -1000);
  // 同形的逐步合法历史：首条后恰好 MAX。
  const boundary = (): GameState => history(MAX - 100, 100, -1000);

  it('每条余额须为非负安全整数：反例与负余额前缀被不变量拒绝；恰到 MAX 的合法历史通过', () => {
    expect(crafted().wallet.cash).toBe(MAX - 999);
    expect(checkInvariants(crafted(), config)).toEqual([expect.stringContaining('h-first 之后余额')]);
    expect(checkInvariants(history(50, -100, 100), config)).toEqual([expect.stringContaining('h-first 之后余额')]);
    expect(checkInvariants(boundary(), config)).toEqual([]);
  });

  it('合法边界历史：满账本截断后期初恰为 MAX，守恒且可重载', () => {
    const d = driver(config, boundary());
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 1 });
    expect(d.s().ledger).toHaveLength(500);
    expect(d.s().ledgerOpeningCash).toBe(MAX);
    expect(d.s().wallet.cash).toBe(MAX - 1000 + 25);
    expect(checkInvariants(d.s(), config)).toEqual([]);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 1 });
    expect(d.s().ledgerOpeningCash).toBe(MAX - 1000);
    d.reload();
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('自然满账本：520 次逐笔收入后仍为 500 条，期初等于被截前缀之后的真实现金', () => {
    const start = legal(withCash(newState(), 0, { fruits: { apple: 520 } }));
    const d = driver(config, start);
    for (let i = 0; i < 520; i += 1) d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 1 });
    expect(d.s().ledger).toHaveLength(500);
    expect(d.s().ledgerOpeningCash).toBe(20 * 25);
    expect(d.s().wallet.cash).toBe(520 * 25);
    d.reload();
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('反例档单槽：加载拒绝并进入恢复，原文保留在槽与损坏备份中，不新写、不改动资产', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, crafted());
    const raw = storage.peek(SAVE_KEYS.slotA)!;
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 'm121-ledger-a', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('recovery');
    expect(a.getState()).toBeNull();
    const slotA = a.status().slots!.find((s) => s.slot === 'A')!;
    expect(slotA).toMatchObject({ failure: 'invariants', raw });
    expect(slotA.detail).toContain('h-first 之后余额');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(raw);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    const backupKey = a.status().corruptBackupKey!;
    expect(storage.peek(backupKey)).toContain(JSON.stringify(raw));
    expect(a.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 1 })).toMatchObject({ ok: false });
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(raw);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    a.close();
  });

  it('合法旧槽＋反例新槽：回落到合法槽并提示，诊断明确新槽无效（load ok 不等于两槽合法）', async () => {
    const storage = new MemoryStorage();
    const good = legal(withCash(newState(), 500, { fruits: { apple: 4 } }));
    seedStorage(storage, good);
    const sm = saveManager(storage);
    sm.load();
    expect(sm.save(crafted(), { writerId: 'seed', writerGeneration: 1 }).outcome).toBe('committed');
    const rawB = storage.peek(SAVE_KEYS.slotB)!;

    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 'm121-ledger-b', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('writer');
    expect(a.status().notices).toContain('backup-slot-used');
    expect(a.status().slots!.map((s) => [s.slot, s.failure])).toEqual([['A', null], ['B', 'invariants']]);
    expect(assets(a.getState()!)).toEqual(assets(good));
    expect(storage.peek(a.status().corruptBackupKey!)).toContain(JSON.stringify(rawB));
    a.close();
  });

  it('导入反例档：明确拒绝，当前存档与内存不变', async () => {
    const storage = new MemoryStorage();
    const good = legal(withCash(newState(), 500, { fruits: { apple: 4 } }));
    seedStorage(storage, good);
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 'm121-ledger-c', assertInvariants: false });
    await a.start();
    const before = { A: storage.peek(SAVE_KEYS.slotA), B: storage.peek(SAVE_KEYS.slotB) };
    const text = saveManager(new MemoryStorage()).exportText(crafted(), { writerId: 'x', writerGeneration: 1 });
    expect(a.previewImport(text)).toMatchObject({ ok: false });
    const r = a.importSave(text);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.detail).toContain('h-first 之后余额');
    expect({ A: storage.peek(SAVE_KEYS.slotA), B: storage.peek(SAVE_KEYS.slotB) }).toEqual(before);
    expect(assets(a.getState()!)).toEqual(assets(good));
    a.close();
  });
});
