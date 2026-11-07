// #117 物品回收（DR-012）：仓库物品按目录基础价 × 3/5 即时成交；周期收购、救济资格与清算口径不变。
// 期望金额为手算（100 = 1 币）：基础价 1／3／8 币 → 60／180／480，不从实现反推。
// 证据分类：[单元] Store 驱动＋不变量；[合法前置档] withItems／withBuybackRows 只改测试状态；[注入] MemoryStorage 写入故障与结果未知。
import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, liquidationQuote, lowPriceQuote, recoveryCheck, RECOVERY_A, validateConfig } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { economy2Config, newState, rawSampleConfig, sampleConfig } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { publicOrderDriver as driver, itemId, withItems } from './t4-helpers';
import { makeTab, MockLockManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();

const ids = (s: GameState, defId: string): string[] =>
  Object.values(s.inventory.items)
    .filter((i) => i.defId === defId && i.location === 'warehouse')
    .map((i) => i.id)
    .sort();

describe('#117 配置 [单元]', () => {
  it('现行配置固定 3/5；旧品质表配置没有兜售', () => {
    expect(config.lowPriceSale).toEqual({ ratio: { num: 3, den: 5 } });
    expect(config.provenance['shop.lowPriceSale']).toContain('DR-012');
    expect(economy2Config().lowPriceSale).toBeNull();
    expect(config.features.sellItemChannel).toBe(false);
  });

  it('目录 37 项与旧四杂物逐项整除：基础价 × 60% 无取整', () => {
    expect(config.items).toHaveLength(41);
    for (const def of config.items) {
      const q = lowPriceQuote(config, def.id)!;
      expect(q.unitPrice * 5).toBe(def.basePriceMinor * 3);
    }
  });

  it.each([
    ['比例不是 60%', (p: Record<string, any>) => (p.LOW_PRICE_SALE = { ...p.LOW_PRICE_SALE, num: 1, den: 2 }), 'params.LOW_PRICE_SALE'],
    ['目录版缺兜售', (p: Record<string, any>) => delete p.LOW_PRICE_SALE, 'params.LOW_PRICE_SALE'],
    ['未知字段', (p: Record<string, any>) => (p.LOW_PRICE_SALE = { ...p.LOW_PRICE_SALE, bonus: 1 }), 'params.LOW_PRICE_SALE.bonus'],
  ])('%s → 配置校验失败', (_n, mutate, path) => {
    const raw = rawSampleConfig();
    mutate(raw.params as Record<string, any>);
    const r = validateConfig(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.startsWith(path))).toBe(true);
  });

  it('6/10 约分后等同 3/5', () => {
    const raw = rawSampleConfig();
    (raw.params as Record<string, any>).LOW_PRICE_SALE = { ...(raw.params as Record<string, any>).LOW_PRICE_SALE, num: 6, den: 10 };
    const r = validateConfig(raw);
    expect(r.ok && r.config.lowPriceSale).toEqual({ ratio: { num: 3, den: 5 } });
  });
});

describe('#117 成交 [单元＋合法前置档]', () => {
  it('基础价 1／3／8 币 → 0.60／1.80／4.80 币；材料、增强件、旧杂物同一口径', () => {
    const start = withItems(newState(), config, [{ defId: 'cable_tie' }, { defId: 'braided_sleeve' }, { defId: 'automatic_wire_stripper' }, { defId: 'bulk' }, { defId: 'apple_focus' }, { defId: 'junk_gray' }], { cash: 0 });
    const d = driver(config, start);
    const cases: Array<[string, number]> = [
      ['cable_tie', 60],
      ['braided_sleeve', 180],
      ['automatic_wire_stripper', 480],
      ['bulk', 180],
      ['apple_focus', 480],
      ['junk_gray', 60],
    ];
    let cash = 0;
    for (const [defId, unit] of cases) {
      const [id] = ids(d.s(), defId);
      const events = d.ok({ type: 'SellLowPrice', itemIds: [id!] });
      cash += unit;
      expect(events).toEqual([expect.objectContaining({ type: 'LowPriceSold', itemIds: [id], amount: unit, lines: [expect.objectContaining({ defId, qty: 1, unitPrice: unit })] })]);
      expect(d.s().wallet.cash).toBe(cash);
      expect(d.s().inventory.items[id!]).toBeUndefined();
      expect(d.s().ledger.at(-1)).toMatchObject({ delta: unit, reason: 'sell_item', refId: expect.stringMatching(/^lowprice:/) });
    }
    expect(cash).toBe(60 + 180 + 480 + 180 + 480 + 60);
    expect(d.s().stats.itemsSold).toBe(6);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('同品种多件与混合品种一次成交：逐行数量与合计', () => {
    const start = withItems(newState(), config, [{ defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'automatic_wire_stripper' }], { cash: 500 });
    const d = driver(config, start);
    const ties = ids(start, 'cable_tie');
    const [stripper] = ids(start, 'automatic_wire_stripper');
    const events = d.ok({ type: 'SellLowPrice', itemIds: [...ties, stripper!] });
    expect(events[0]).toMatchObject({
      amount: 3 * 60 + 480,
      lines: [
        { defId: 'cable_tie', qty: 3, basePrice: 100, unitPrice: 60 },
        { defId: 'automatic_wire_stripper', qty: 1, basePrice: 800, unitPrice: 480 },
      ],
    });
    expect(d.s().wallet.cash).toBe(500 + 660);
    expect(Object.keys(d.s().inventory.items)).toEqual([]);
  });

  it('未上榜、上榜、本轮额度已收满时都能兜售；收购清单、牌堆、轮次、计时与额度不变', () => {
    // cable_tie 上榜（×1 单价 100，额度 12），toolbox 不上榜。
    const items = [...Array.from({ length: 14 }, () => ({ defId: 'cable_tie' })), { defId: 'toolbox' }];
    const start = withBuybackRows(withItems(newState(), config, items, { cash: 0 }), config, ['cable_tie']);
    const d = driver(config, start);
    d.advance(30_000);
    const shopBefore = d.s().shop!;
    const ties = ids(d.s(), 'cable_tie');
    const [toolbox] = ids(d.s(), 'toolbox');
    expect(shopBefore.rows.some((r) => r.defId === 'toolbox')).toBe(false);

    d.ok({ type: 'SellLowPrice', itemIds: [toolbox!] }); // 未上榜：36 币 × 60%
    expect(d.s().wallet.cash).toBe(2160);
    d.ok({ type: 'SellLowPrice', itemIds: [ties[0]!] }); // 上榜也可选兜售
    expect(d.s().shop).toEqual(shopBefore);

    d.ok({ type: 'SellBuyback', round: shopBefore.round, itemIds: ties.slice(1, 13) }); // 收满 12 件额度
    const exhausted = d.s().shop!;
    expect(exhausted.rows.find((r) => r.defId === 'cable_tie')!.remaining).toBe(0);
    const cash = d.s().wallet.cash;
    expect(cash).toBe(2160 + 60 + 1200);
    d.ok({ type: 'SellLowPrice', itemIds: [ties[13]!] }); // 额度用完后兜售
    expect(d.s().wallet.cash).toBe(cash + 60);
    expect(d.s().shop).toEqual(exhausted);
    expect(d.s().shop!.elapsedMs).toBe(30_000);
  });

  it('回收分拣器已装时兜售价不加成（固定 60%，周期收购同样不受影响）', () => {
    const start = withItems(newState(), config, [{ defId: 'recycler', slot: 'slot_1' }, { defId: 'cable_tie' }, { defId: 'apple_focus' }], { cash: 0 });
    const d = driver(config, start);
    d.ok({ type: 'SellLowPrice', itemIds: [itemId(2), itemId(3)] });
    expect(d.s().wallet.cash).toBe(60 + 480);
    expect(d.s().inventory.items[itemId(1)]).toMatchObject({ location: 'installed' });
  });
});

describe('#117 拒绝与幂等 [单元]', () => {
  function setup() {
    const start = withItems(newState(), config, [{ defId: 'cable_tie' }, { defId: 'bulk', slot: 'slot_1' }, { defId: 'cable_tie' }], { cash: 4000 });
    const d = driver(config, start);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    return { d, boxed: d.s().boxes!.entries[0]!.itemId };
  }

  it.each([
    ['空列表', () => [] as string[], 'E_INVALID_PARAMS'],
    ['重复实例', () => [itemId(1), itemId(1)], 'E_INVALID_PARAMS'],
    ['缺失实例', () => [itemId(1), 'it_999999'], 'E_ITEM_NOT_FOUND'],
    ['已装增强件', () => [itemId(1), itemId(2)], 'E_ITEM_INSTALLED'],
  ])('%s → 整笔拒绝，资产与收购状态不变', (_n, pick, reason) => {
    const { d } = setup();
    const before = d.s();
    expect(d.send({ type: 'SellLowPrice', itemIds: pick() })).toMatchObject({ ok: false, reason, recorded: true });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().shop).toEqual(before.shop);
    expect(d.s().ledger).toEqual(before.ledger);
  });

  it('箱内物品 → E_ITEM_IN_BOX 整笔拒绝；非数组、非字符串实例拒绝', () => {
    const { d, boxed } = setup();
    const before = d.s();
    expect(d.send({ type: 'SellLowPrice', itemIds: [itemId(1), boxed] })).toMatchObject({ ok: false, reason: 'E_ITEM_IN_BOX' });
    expect(d.send({ type: 'SellLowPrice', itemIds: 'it_000001' as unknown as string[] })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(d.send({ type: 'SellLowPrice', itemIds: [7 as unknown as string] })).toMatchObject({ ok: false, reason: 'E_ITEM_NOT_FOUND' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().inventory).toEqual(before.inventory);
  });

  it('同一命令重放不二次收款；已卖实例再卖为 E_ITEM_NOT_FOUND', () => {
    const { d } = setup();
    const cash = d.s().wallet.cash;
    const cmd = { type: 'SellLowPrice' as const, itemIds: [itemId(1)], meta: d.store.nextMeta()! };
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true });
    const after = d.s();
    expect(after.wallet.cash).toBe(cash + 60);
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(d.s()).toBe(after);
    expect(d.send({ type: 'SellLowPrice', itemIds: [itemId(1)] })).toMatchObject({ ok: false, reason: 'E_ITEM_NOT_FOUND' });
    expect(d.s().wallet.cash).toBe(cash + 60);
  });

  it('旧 100% 常驻 SellItem 仍拒绝，不成为旁路；开奖中拒绝；旧配置下兜售拒绝', () => {
    const { d } = setup();
    expect(d.send({ type: 'SellItem', itemIds: [itemId(1)] })).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
    expect(d.s().inventory.items[itemId(1)]).toBeDefined();
    // 开奖中（无箱子的另一档）：白名单外命令拒绝。
    const spin = driver(config, withItems(newState(), config, [{ defId: 'cable_tie' }], { cash: 500 }));
    spin.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    spin.fundAndSpin();
    expect(spin.send({ type: 'SellLowPrice', itemIds: [itemId(1)] })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });

    const e2 = economy2Config();
    const old = withItems(newState(e2), e2, [{ defId: 'junk_gray' }]);
    const r = apply(old, { type: 'SellLowPrice', itemIds: [itemId(1)], meta: { sessionId: old.sessionId, seq: 1 } }, { config: e2 });
    expect(r).toMatchObject({ ok: false, reason: 'E_CONFIG_MISMATCH' });
  });

  it('写入失败整笔回滚，恢复写入后重载按存档 [注入：MemoryStorage 写入故障]', async () => {
    const storage = new MemoryStorage();
    const start = withItems(newState(), config, [{ defId: 'cable_tie' }, { defId: 'cable_tie' }], { cash: 0 });
    seedStorage(storage, start);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'lp-a' });
    await a.start();
    storage.failWrites = true;
    expect(a.dispatch({ type: 'SellLowPrice', itemIds: [itemId(1)] }).ok).toBe(false);
    expect(a.getState()!.wallet.cash).toBe(0);
    expect(a.getState()!.inventory.items[itemId(1)]).toBeDefined();
    storage.failWrites = false;
    a.retrySave();
    expect(a.dispatch({ type: 'SellLowPrice', itemIds: [itemId(1), itemId(2)] }).ok).toBe(true);
    a.close();
    const b = makeTab({ storage, locks, tabId: 'lp-b' });
    await b.start();
    expect(b.getState()!.wallet.cash).toBe(120);
    expect(b.getState()!.inventory.items).toEqual({});
    b.close();
  });
});

describe('#117 资金与计数安全上界 [单元＋合法前置档]（首轮审查 S-1）', () => {
  // 合法上界档：现金为安全整数、期初与账本守恒（ledger 空、ledgerOpeningCash = cash）、无冻结与欠款、无开奖。
  const MAX = Number.MAX_SAFE_INTEGER;
  const edge = (cash: number, defs = ['cable_tie'], itemsSold = 0): GameState => {
    const s = withItems(newState(), config, defs.map((defId) => ({ defId })), { cash });
    const legal = { ...s, ledger: [], ledgerOpeningCash: cash, stats: { ...s.stats, itemsSold } };
    expect(checkInvariants(legal, config)).toEqual([]);
    return legal;
  };
  // 规则拒绝记录只消耗序号并计 commandsRejected；其余资产、库存、账本、清单与计数均不变。
  const assets = (s: GameState) => {
    const { commandsRejected: _rejected, ...stats } = s.stats;
    return { wallet: s.wallet, inventory: s.inventory, ledger: s.ledger, ledgerOpeningCash: s.ledgerOpeningCash, shop: s.shop, stats };
  };

  it('恰好可成交：现金 MAX−60 卖一件 0.60 币 → 现金正好 MAX，不变量通过', () => {
    const d = driver(config, edge(MAX - 60));
    const events = d.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(events).toEqual([expect.objectContaining({ type: 'LowPriceSold', amount: 60 })]);
    expect(d.s().wallet.cash).toBe(MAX);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('越界一个最小单位：现金 MAX−59 卖一件 → 整笔规则拒绝，无成功事件，资产／库存／账本／清单不变', () => {
    const start = edge(MAX - 59);
    const d = driver(config, start);
    const r = d.send({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(r).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', recorded: true });
    expect(assets(d.s())).toEqual(assets(start));
    expect(d.s().stats.commandsRejected).toBe(start.stats.commandsRejected + 1);
    expect(d.s().wallet.cash).toBe(MAX - 59);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('多件合计越界同样整笔拒绝，不按可容纳件数部分成交', () => {
    // MAX−119：一件（60）可容纳，两件（120）越界 → 两件一起卖整笔拒绝。
    const start = edge(MAX - 119, ['cable_tie', 'cable_tie']);
    const d = driver(config, start);
    expect(d.send({ type: 'SellLowPrice', itemIds: [itemId(1), itemId(2)] })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(assets(d.s())).toEqual(assets(start));
    d.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(d.s().wallet.cash).toBe(MAX - 59);
  });

  it('itemsSold 计数：MAX−2 卖两件正好到 MAX；MAX−1 卖两件整笔拒绝', () => {
    const ok = driver(config, edge(0, ['cable_tie', 'cable_tie'], MAX - 2));
    ok.ok({ type: 'SellLowPrice', itemIds: [itemId(1), itemId(2)] });
    expect(ok.s().stats.itemsSold).toBe(MAX);
    expect(ok.s().wallet.cash).toBe(120);

    const start = edge(0, ['cable_tie', 'cable_tie'], MAX - 1);
    const d = driver(config, start);
    expect(d.send({ type: 'SellLowPrice', itemIds: [itemId(1), itemId(2)] })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(assets(d.s())).toEqual(assets(start));
  });

  it('生产构建（关闭不变量断言）：越界被拒、不报成功，存档仍可重载且资产不变 [Game＋MemoryStorage]', async () => {
    const storage = new MemoryStorage();
    const start = edge(MAX - 59);
    seedStorage(storage, start);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'lp-max-a', assertInvariants: false });
    await a.start();
    const r = a.dispatch({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(r).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(a.status().mode).toBe('writer');
    expect(assets(a.getState()!)).toEqual(assets(start));
    a.close();
    await settle();
    const b = makeTab({ storage, locks, tabId: 'lp-max-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(assets(b.getState()!)).toEqual(assets(start));
    expect(checkInvariants(b.getState()!, config)).toEqual([]);
    b.close();
  });
});

describe('#117 保存结果未知 [Game＋MemoryStorage 注入]', () => {
  // 故障注入契约（真实 unknown，不是把 rejected 改名）：MemoryStorage.onWrite 对存档槽返回
  // 'throw-after-write'（已落盘后抛错）或 'throw'（未落盘即抛错），同时让随后的槽回读抛错；
  // SaveManager.save 只有在“写入非明确失败＋回读抛错”时才报 outcome 'unknown'（src/persistence/saves.ts 回读段），
  // Store 映射为 E_PERSIST_UNKNOWN，不发布候选与事件；Game 进入 verify 并按双槽核对采纳存储中的最新有效档。
  const SLOTS: ReadonlySet<string> = new Set([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);
  function inject(storage: MemoryStorage, write: 'throw-after-write' | 'throw') {
    let broken = false;
    storage.onRead = (k, stored) => {
      if (broken && SLOTS.has(k)) throw new Error('slot readback failed');
      return stored;
    };
    storage.onWrite = (k) => {
      if (!SLOTS.has(k)) return 'ok';
      broken = true;
      return write;
    };
    return () => {
      storage.onWrite = null;
      storage.onRead = null;
    };
  }

  it.each([
    ['已落盘', 'throw-after-write', 60, false],
    ['未落盘', 'throw', 0, true],
  ] as const)('%s：命令不报成功、核对前停在 verify；核对按存储恢复，同 commandId 只收款一次', async (_n, write, cashAfterVerify, itemKept) => {
    const storage = new MemoryStorage();
    seedStorage(storage, withItems(newState(), config, [{ defId: 'cable_tie' }], { cash: 0 }));
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: `lp-unknown-${write}` });
    await a.start();
    const heard: string[] = [];
    a.subscribe((_s, events) => heard.push(...events.map((e) => e.type)));
    const meta = a.nextMeta()!;
    const cmd: Command = { type: 'SellLowPrice', itemIds: [itemId(1)], meta };
    const heal = inject(storage, write);

    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_PERSIST_UNKNOWN' });
    expect(heard).not.toContain('LowPriceSold');
    // 回读仍坏：核对读不到存储，停在 verify，内存仍是提交前状态，命令被挡。
    expect(a.status().mode).toBe('verify');
    expect(a.getState()!.wallet.cash).toBe(0);
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_VERIFYING' });

    heal();
    a.reconcile();
    expect(a.status().mode).toBe('writer');
    expect(a.getState()!.wallet.cash).toBe(cashAfterVerify);
    expect(a.getState()!.inventory.items[itemId(1)] !== undefined).toBe(itemKept);
    expect(heard).not.toContain('LowPriceSold');

    // 同一 commandId 再提交：已落盘 → 重放不收款；未落盘 → 首次真正成交。两种情况最终都只收一次 60。
    const again = a.dispatchCommand(cmd);
    expect(again).toMatchObject({ ok: true, replayed: write === 'throw-after-write' });
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(a.getState()!.wallet.cash).toBe(60);
    expect(a.getState()!.ledger.filter((e) => e.refId.startsWith('lowprice:'))).toHaveLength(1);
    a.close();
    await settle();

    const b = makeTab({ storage, locks: new MockLockManager(), tabId: `lp-unknown-${write}-b` });
    await b.start();
    expect(b.getState()!.wallet.cash).toBe(60);
    expect(b.getState()!.inventory.items[itemId(1)]).toBeUndefined();
    b.close();
  });
});

describe('#117 救济连续链 [单元＋合法前置档]', () => {
  it('资金 0＋一件 1 币未上榜物品：拒绝校准 → 兜售到 0.60 → 校准补足到 1 币，无欠款', () => {
    const start = withItems(newState(), config, [{ defId: 'cable_tie' }], { cash: 0 });
    const d = driver(config, start);
    expect(d.s().shop!.rows.some((r) => r.defId === 'cable_tie')).toBe(false);
    // 清算按基础价 100：0 + 100 ≥ 阈值 100。
    expect(liquidationQuote(d.s(), config).total).toBe(100);
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' });
    d.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(d.s().wallet.cash).toBe(60);
    const check = recoveryCheck(d.s(), config);
    expect(check).toMatchObject({ eligible: true, available: 60, grant: 40 });
    d.ok({ type: 'ClaimRecovery' });
    const s = d.s();
    expect(s.wallet).toEqual({ cash: 100, frozen: 0, recoveryOutstanding: 0 });
    expect(s.timers.recoveryCooldownMs).toBe(RECOVERY_A.cooldownMs);
    expect(s.ledger.slice(-2)).toEqual([
      expect.objectContaining({ delta: 60, reason: 'sell_item', refId: expect.stringMatching(/^lowprice:/) }),
      expect.objectContaining({ delta: 40, reason: 'recovery' }),
    ]);
    expect(checkInvariants(s, config)).toEqual([]);
  });

  it('兜售后校准一次清算剩余资产（尾数）再补足；已装件保留', () => {
    const start = withItems(newState(), config, [{ defId: 'cable_tie' }, { defId: 'recycler', slot: 'slot_1' }], { cash: 0 });
    const d = driver(config, { ...start, inventory: { ...start.inventory, remainders: { ...start.inventory.remainders, apple: 10 } } });
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' }); // 0 + 100 + 10
    d.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    // 60 + 尾数 floor(10 × 1.03) = 10 → 70 < 100，补 30。
    const events = d.ok({ type: 'ClaimRecovery' });
    expect(events).toEqual([expect.objectContaining({ type: 'RecoveryClaimed', liquidated: 10, grant: 30 })]);
    expect(d.s().wallet.cash).toBe(100);
    expect(d.s().inventory.remainders.apple).toBe(0);
    expect(d.s().inventory.items[itemId(2)]).toMatchObject({ location: 'installed' });
  });

  it('冷却中或有履约中订单：兜售照常成交，校准照旧拒绝', () => {
    const cooling = withItems(newState(), config, [{ defId: 'cable_tie' }], { cash: 0 });
    const d = driver(config, { ...cooling, timers: { ...cooling.timers, recoveryCooldownMs: 30_000 } });
    d.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_COOLDOWN' });

    const d2 = driver(config, withItems(newState(), config, [{ defId: 'cable_tie' }], { cash: 400 }));
    d2.ok({ type: 'AcceptOrder', orderId: d2.s().orders.offered.find((id) => d2.s().orders.byId[id]!.penalty <= 300)! });
    d2.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    expect(d2.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_BLOCKED' });
  });

  it('清算口径不变：仓库物品仍按基础价 100%，不是兜售价', () => {
    const s = withItems(newState(), config, [{ defId: 'cable_tie' }, { defId: 'apple_focus' }], { cash: 0 });
    expect(liquidationQuote(s, config).items.map((i) => i.amount)).toEqual([100, 800]);
  });
});
