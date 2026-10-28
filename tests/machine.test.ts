// L2：T2 水果机、下注、结算与回收（docs/plan/05-acceptance-playtest.md AC-001—AC-014；02-economy.md §8 例 1／2）。
// 金额均为最小单位：100 = 1 币。“固定停 X”用 forceStop 只保留该格权重，不改 RNG 实现。
// #120 起生产配置改为机台分账（投币→整数分，见 credit-120.test.ts）；本文件以随包旧配置 m1-economy-3 回归
// 钱包扣注路径（旧档校验与迁移前语义仍依赖它），结算管线与生产共用。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import type { DispatchResult, Store } from '../src/app/store';
import { addLedger, apply, checkInvariants, LEDGER_CAP } from '../src/domain';
import type { Command, DomainEvent, GameConfig, GameState, PendingSpin } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { economy3Config, forceStop, newState } from './helpers';

const config = economy3Config();
const KEY = 'fmo:t2';

type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

/** 以 Store（含不变量断言与快照持久化）驱动；force() 换落点时沿用当前状态与存储。 */
function table(cellId?: string, initial?: GameState) {
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, KEY);
  let cfg: GameConfig = cellId === undefined ? config : forceStop(config, cellId);
  const start = initial ?? newState(cfg);
  persist(start);
  let store: Store = createStore({ initial: start, config: cfg, persist, assertInvariants: true });
  const d = {
    storage,
    get cfg() {
      return cfg;
    },
    get store() {
      return store;
    },
    s: (): GameState => store.getState(),
    send: (body: Body): DispatchResult => store.dispatch({ ...body, meta: store.nextMeta()! } as Command),
    force(id: string | undefined) {
      cfg = id === undefined ? config : forceStop(config, id);
      store = createStore({ initial: store.getState(), config: cfg, persist, assertInvariants: true });
    },
    /** 刷新：从最后一次成功写入的快照重建 Store。 */
    reload() {
      const restored = readSnapshot(storage, KEY) as GameState;
      store = createStore({ initial: restored, config: cfg, persist, assertInvariants: true });
    },
    bet(symbolId: string, amount: number) {
      return d.send({ type: 'SetBet', symbolId, amount });
    },
    /** StartSpin + CompleteSpin，返回本局快照。 */
    spin(): PendingSpin {
      const started = d.send({ type: 'StartSpin' });
      if (!started.ok) throw new Error(`StartSpin 被拒：${started.reason}`);
      const pending = d.s().machine.pendingSpin;
      if (pending === null) throw new Error('无 pendingSpin');
      const done = d.send({ type: 'CompleteSpin', spinId: pending.spinId });
      if (!done.ok) throw new Error(`CompleteSpin 被拒：${done.reason}`);
      return pending;
    },
  };
  return d;
}

const cellIndex = (id: string): number => {
  const cell = config.machine.cells.find((c) => c.id === id);
  if (cell === undefined) throw new Error(id);
  return cell.index;
};
const price = (fruitId: string): number => config.fruits.find((f) => f.id === fruitId)?.priceMinor ?? NaN;
const START = config.startingState.cash;
const eventsOf = (r: DispatchResult): DomainEvent[] => (r.ok ? r.events : []);

/** 构造资金状态（同步期初现金，保持账本守恒）。 */
function withCash(cash: number, base = newState(config)): GameState {
  return { ...base, wallet: { ...base.wallet, cash }, ledgerOpeningCash: cash };
}

describe('配置前提（经济 §2—§3）', () => {
  it('1 注 = 1 币、1 原得分 = 1 币、特殊奖关闭、BAR 25／50／100', () => {
    expect(config.machine.bet).toEqual({ min: 1, max: 50, coinMinor: 100 });
    expect(config.machine.scoreToFruit.scoreValueMinor).toBe(100);
    expect(config.machine.specialsEnabled).toBe(false);
    expect(config.machine.cells.filter((c) => c.symbolId === 'bar').map((c) => c.multiplier)).toEqual([25, 50, 100]);
  });
});

describe('AC-001 下注扣一次', () => {
  it('SetBet 不扣钱；StartSpin 只扣一笔总注费并锁定快照；跑灯中再启动／改注被拒', () => {
    const d = table('apple_1');
    expect(d.bet('apple', 2)).toMatchObject({ ok: true });
    expect(d.bet('orange', 1)).toMatchObject({ ok: true });
    expect(d.s().wallet.cash).toBe(START);
    expect(d.s().ledger).toEqual([]);

    const r = d.send({ type: 'StartSpin' });
    expect(r.ok).toBe(true);
    const s = d.s();
    expect(s.wallet.cash).toBe(START - 300);
    expect(s.wallet.frozen).toBe(0);
    expect(s.ledger).toEqual([{ seq: s.seq, delta: -300, reason: 'bet', refId: 'sp_000001' }]);
    expect(s.machine.pendingSpin).toMatchObject({ spinId: 'sp_000001', cost: 300, configId: config.key, componentSnapshot: [] });
    expect(s.machine.pendingSpin?.betSnapshot).toMatchObject({ apple: 2, orange: 1, bar: 0 });
    expect(s.stats.spins).toBe(1);
    expect(s.processedCommands.at(-1)?.resultRef).toBe('sp_000001');

    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN', recorded: true });
    expect(d.bet('apple', 5)).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    expect(d.send({ type: 'ClearBets' })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    expect(d.s().wallet.cash).toBe(START - 300);
    expect(d.s().machine.bets).toMatchObject({ apple: 2, orange: 1 });
    expect(d.s().ledger).toHaveLength(1);
  });

  it('同一 StartSpin 命令重发（连点／重复派发）只扣一次', () => {
    const d = table('apple_1');
    d.bet('apple', 1);
    const cmd: Command = { type: 'StartSpin', meta: d.store.nextMeta()! };
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: false });
    const after = d.s();
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(d.s()).toBe(after);
    expect(after.wallet.cash).toBe(START - 100);
  });
});

describe('AC-002 跑灯与派奖', () => {
  it('终点等于 stops；完成前无新增水果；CompleteSpin 一次入库，现金不变', () => {
    const d = table('apple_1');
    d.bet('apple', 2);
    const started = d.send({ type: 'StartSpin' });
    const resolved = eventsOf(started).find((e) => e.type === 'SpinResolved');
    expect(resolved).toMatchObject({ stops: [cellIndex('apple_1')], cost: 200, fruitGrant: { apple: 40 } });
    expect(d.s().inventory.fruits.apple).toBe(0);
    const pending = d.s().machine.pendingSpin as PendingSpin;
    expect(pending.stops).toEqual([cellIndex('apple_1')]);

    const done = d.send({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(eventsOf(done)).toEqual([
      { type: 'SpinCompleted', seq: d.s().seq, spinId: pending.spinId, fruitGrant: { apple: 40 }, newRemainders: { apple: 0 }, pointGrant: 0, won: true },
    ]);
    const s = d.s();
    expect(s.inventory.fruits.apple).toBe(40);
    expect(s.wallet.cash).toBe(START - 200);
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.machine.lastSpin).toEqual({ ...pending, completedSeq: s.seq });

    // 重复完成：新命令无 pendingSpin；同命令重放为 replayed。库存都不变。
    expect(d.send({ type: 'CompleteSpin', spinId: pending.spinId })).toMatchObject({ ok: false, reason: 'E_NO_PENDING_SPIN' });
    expect(d.s().inventory.fruits.apple).toBe(40);
  });

  it('spinId 不匹配被拒且不发奖', () => {
    const d = table('apple_1');
    d.bet('apple', 1);
    d.send({ type: 'StartSpin' });
    const before = d.s();
    expect(d.send({ type: 'CompleteSpin', spinId: 'sp_999999' })).toMatchObject({ ok: false, reason: 'E_SPIN_MISMATCH' });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().machine.pendingSpin).toEqual(before.machine.pendingSpin);
  });
});

describe('AC-003 多押命中（经济 §8 例 1）', () => {
  it('80 → 押苹果 2／橘子 1 扣 3 → 77；中苹果 5 倍发 40 枚、尾数 0；回收 40 枚 → 87，不另返 3', () => {
    const d = table('apple_1');
    expect(d.s().wallet.cash).toBe(8000);
    d.bet('apple', 2);
    d.bet('orange', 1);
    const spin = d.spin();
    expect(spin.base).toEqual([{ cellIndex: cellIndex('apple_1'), symbolId: 'apple', bet: 2, multiplier: 5, rawScore: 10 }]);
    expect(spin.valueAfterModifiers).toEqual({ apple: 1000 });
    expect(spin.fruitGrant).toEqual({ apple: 40 });
    expect(spin.newRemainders).toEqual({ apple: 0 });
    expect(d.s().wallet.cash).toBe(7700);
    expect(d.s().inventory.fruits).toMatchObject({ apple: 40, orange: 0 });

    expect(d.send({ type: 'SellFruit', fruitId: 'apple', qty: 40 })).toMatchObject({ ok: true });
    expect(d.s().wallet.cash).toBe(8700);
    expect(d.s().wallet.cash - 8000).toBe(700);
    expect(d.s().ledger.map((e) => [e.reason, e.delta])).toEqual([
      ['bet', -300],
      ['sell_fruit', 1000],
    ]);
  });
});

describe('AC-004 未押落点', () => {
  it('只押苹果、停 bar_1：仅扣注费，水果与尾数不变，完成记录 won=false', () => {
    const d = table('bar_1');
    d.bet('apple', 3);
    const before = d.s().inventory;
    const started = d.send({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin as PendingSpin;
    expect(pending.base).toEqual([{ cellIndex: cellIndex('bar_1'), symbolId: 'bar', bet: 0, multiplier: 25, rawScore: 0 }]);
    expect(pending).toMatchObject({ valueAfterModifiers: {}, fruitGrant: {}, newRemainders: {} });
    expect(eventsOf(started)[0]).toMatchObject({ type: 'SpinResolved', fruitGrant: {} });
    const done = d.send({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(eventsOf(done)[0]).toMatchObject({ type: 'SpinCompleted', won: false });
    expect(d.s().inventory).toEqual(before);
    expect(d.s().wallet.cash).toBe(START - 300);
    expect(d.s().machine.lastSpin?.spinId).toBe(pending.spinId);
  });
});

describe('AC-005 BAR 三倍率（#103 四果篮）', () => {
  // 押 1：原得分 25／50／100 → 价值 2500／5000／10000，四等分 625／1250／2500 给苹果 0.25／橘子 0.40／木瓜 0.50／西瓜 1。
  it.each([
    ['bar_1', 25, { apple: 25, orange: 15, papaya: 12, watermelon: 6 }, { apple: 0, orange: 25, papaya: 25, watermelon: 25 }],
    ['bar_2', 50, { apple: 50, orange: 31, papaya: 25, watermelon: 12 }, { apple: 0, orange: 10, papaya: 0, watermelon: 50 }],
    ['bar_3', 100, { apple: 100, orange: 62, papaya: 50, watermelon: 25 }, { apple: 0, orange: 20, papaya: 0, watermelon: 0 }],
  ])('%s：原得分 = 押分 × %i，四果篮整果＋尾数守恒', (cell, multiplier, grant, rems) => {
    const d = table(cell);
    d.bet('bar', 1);
    const spin = d.spin();
    expect(spin.base[0]).toMatchObject({ symbolId: 'bar', bet: 1, multiplier, rawScore: multiplier });
    expect(spin.fruitGrant).toEqual(grant);
    expect(spin.newRemainders).toEqual(rems);
    const minted = Object.entries(grant).reduce((a, [f, q]) => a + q * price(f) + (rems as Record<string, number>)[f]!, 0);
    expect(minted).toBe(multiplier * 100);
    expect(d.s().inventory.fruits).toMatchObject(grant);
    expect(d.s().inventory.remainders).toMatchObject(rems);
    expect(d.s().inventory.fruits.dragonfruit).toBe(0);
  });
});

describe('AC-006 非水果图案 → 四果篮（#103）', () => {
  // 押 1 中 ×2 小图：价值 200 → 每果 50：苹果 2＋0、橘子 1＋10、木瓜 1＋0、西瓜 0＋50。不再产出梨／葡萄／桃／火龙果。
  it.each([
    ['bell', 'bell_1'],
    ['star', 'star_1'],
    ['seven', 'seven_1'],
  ])('%s（%s）→ 四果篮，图案名保留', (symbol, cell) => {
    const d = table(cell);
    d.bet(symbol, 1);
    const spin = d.spin();
    expect(spin.base[0]?.symbolId).toBe(symbol);
    expect(spin.valueAfterModifiers).toEqual({ apple: 50, orange: 50, papaya: 50, watermelon: 50 });
    expect(spin.fruitGrant).toEqual({ apple: 2, orange: 1, papaya: 1, watermelon: 0 });
    expect(spin.newRemainders).toEqual({ apple: 0, orange: 10, papaya: 0, watermelon: 50 });
    expect(d.s().inventory.fruits).toMatchObject({ apple: 2, orange: 1, papaya: 1, watermelon: 0, pear: 0, grape: 0, peach: 0, dragonfruit: 0 });
    expect(d.s().inventory.fruits[symbol]).toBeUndefined();
  });

  it('单果图案仍只给对应水果（价值全额，与旧实现逐位一致）', () => {
    const d = table('orange_1');
    d.bet('orange', 1);
    const spin = d.spin();
    expect(spin.valueAfterModifiers).toEqual({ orange: 200 });
    expect(spin.fruitGrant).toEqual({ orange: 5 });
    expect(spin.newRemainders).toEqual({ orange: 0 });
  });
});

describe('AC-007 尾数累计（经济 §8 例 2，#103 改为四果篮）', () => {
  it('双子星押 1 连中 ×2：各果尾数分别累计；全回收得 4 币，净赚 2 币；现金不自动加', () => {
    const d = table('star_1');
    d.bet('star', 1);
    const first = d.spin();
    expect(first.valueAfterModifiers).toEqual({ apple: 50, orange: 50, papaya: 50, watermelon: 50 });
    expect(first.newRemainders).toEqual({ apple: 0, orange: 10, papaya: 0, watermelon: 50 });
    expect(d.s().wallet.cash).toBe(7900);

    // 第二局每果份额 50 只加该果旧尾数一次：橘子 50＋10 = 60 → 1＋20；西瓜 50＋50 = 100 → 1＋0。
    const second = d.spin();
    expect(second.valueAfterModifiers).toEqual({ apple: 50, orange: 60, papaya: 50, watermelon: 100 });
    expect(second.fruitGrant).toEqual({ apple: 2, orange: 1, papaya: 1, watermelon: 1 });
    expect(second.newRemainders).toEqual({ apple: 0, orange: 20, papaya: 0, watermelon: 0 });
    expect(d.s().inventory.fruits).toMatchObject({ apple: 4, orange: 2, papaya: 2, watermelon: 1 });
    expect(d.s().inventory.remainders).toMatchObject({ apple: 0, orange: 20, papaya: 0, watermelon: 0 });
    expect(d.s().wallet.cash).toBe(7800);
    // 两次新增价值 400 = 整果价值＋尾数
    expect(4 * price('apple') + 2 * price('orange') + 2 * price('papaya') + 1 * price('watermelon') + 20).toBe(400);

    for (const fruitId of ['apple', 'orange', 'papaya', 'watermelon']) {
      const qty = d.s().inventory.fruits[fruitId] ?? 0;
      if (qty > 0) d.send({ type: 'SellFruit', fruitId, qty });
    }
    d.send({ type: 'SellRemainder', fruitId: 'orange' });
    expect(d.s().wallet.cash).toBe(8200);
    expect(d.s().wallet.cash - 8000).toBe(200);
  });
});

describe('AC-008 尾数隔离', () => {
  it('两种水果各有尾数：再中一种只累积该种；回收该种尾数只清该种且只入账一次', () => {
    const d = table('star_1');
    d.bet('star', 1);
    d.bet('orange', 1);
    d.spin(); // 四果篮：橘子 1＋10、西瓜 0＋50
    expect(d.s().inventory.remainders).toMatchObject({ orange: 10, watermelon: 50 });

    d.force('orange_1');
    d.spin(); // 橘子单果 200＋10 = 210 → 5＋10；西瓜尾数不动
    expect(d.s().inventory.remainders).toMatchObject({ orange: 10, watermelon: 50 });
    expect(d.s().inventory.fruits).toMatchObject({ orange: 6, watermelon: 0 });

    const cash = d.s().wallet.cash;
    const sell: Command = { type: 'SellRemainder', meta: d.store.nextMeta()!, fruitId: 'watermelon' };
    const r = d.store.dispatch(sell);
    expect(eventsOf(r)).toEqual([{ type: 'RemainderSold', seq: d.s().seq, fruitId: 'watermelon', amount: 50 }]);
    expect(d.s().wallet.cash).toBe(cash + 50);
    expect(d.s().inventory.remainders).toMatchObject({ orange: 10, watermelon: 0 });
    expect(d.s().inventory.fruits).toMatchObject({ orange: 6, watermelon: 0 });
    // 同事务重放与新事务都不再入账
    expect(d.store.dispatch(sell)).toMatchObject({ ok: true, replayed: true });
    expect(d.send({ type: 'SellRemainder', fruitId: 'watermelon' })).toMatchObject({ ok: false, reason: 'E_NO_REMAINDER' });
    expect(d.s().wallet.cash).toBe(cash + 50);
  });

  it('尾数不是水果：不计入 fruits（订单交付 T3 只读 fruits）', () => {
    const d = table('star_1');
    d.bet('star', 1);
    d.spin();
    expect(d.s().inventory.fruits.watermelon).toBe(0);
    expect(d.s().inventory.remainders.watermelon).toBe(50);
    expect(d.send({ type: 'SellFruit', fruitId: 'watermelon', qty: 1 })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT' });
  });
});

describe('AC-009 不足注费', () => {
  it('可用资金比费用少 1 最小单位：拒绝并记录；现金、库存、RNG 不变', () => {
    const d = table(undefined, withCash(299));
    d.bet('apple', 2);
    d.bet('orange', 1);
    const before = d.s();
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS', recorded: true });
    const after = d.s();
    expect(after.wallet).toEqual(before.wallet);
    expect(after.rng).toEqual(before.rng);
    expect(after.inventory).toEqual(before.inventory);
    expect(after.machine).toEqual(before.machine);
    expect(after.counters.spin).toBe(0);
    // 恰好够时可以启动
    const ok = table(undefined, withCash(300));
    ok.bet('apple', 2);
    ok.bet('orange', 1);
    expect(ok.send({ type: 'StartSpin' })).toMatchObject({ ok: true });
    expect(ok.s().wallet.cash).toBe(0);
  });

  it('冻结资金不能支付（available = cash − frozen）', () => {
    const base = withCash(300);
    const s: GameState = { ...base, wallet: { ...base.wallet, frozen: 1 }, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 3 } } };
    const r = apply(s, { type: 'StartSpin', meta: { sessionId: s.sessionId, seq: 1 } }, { config });
    expect(r).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS', stage: 'rule' });
  });
});

describe('AC-010 非法押分', () => {
  it.each<[string, unknown, unknown]>([
    ['负数', 'apple', -1],
    ['小数', 'apple', 1.5],
    ['超上限', 'apple', 51],
    ['NaN', 'apple', Number.NaN],
    ['字符串', 'apple', '3'],
    ['超安全整数', 'apple', 2 ** 53],
    ['未知图案', 'cherry', 1],
    ['水果 ID 不是图案', 'pear', 1],
  ])('%s 被拒，原押分保留', (_name, symbolId, amount) => {
    const d = table();
    d.bet('apple', 7);
    const r = d.send({ type: 'SetBet', symbolId, amount } as unknown as Body);
    expect(r).toMatchObject({ ok: false, reason: 'E_INVALID_BET', recorded: true });
    expect(d.s().machine.bets.apple).toBe(7);
    expect(d.s().wallet.cash).toBe(START);
  });

  it('边界 0／1／50 合法；全 0 启动被拒，不扣款不耗 RNG', () => {
    const d = table();
    expect(d.bet('bar', 50)).toMatchObject({ ok: true });
    expect(d.bet('bar', 1)).toMatchObject({ ok: true });
    expect(d.bet('bar', 0)).toMatchObject({ ok: true });
    const before = d.s();
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_NO_BET' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().rng).toEqual(before.rng);
  });

  it('ClearBets 清零全部押分、不扣款；旧账单 lastSpin 保留', () => {
    const d = table('apple_1');
    d.bet('apple', 2);
    d.spin();
    const last = d.s().machine.lastSpin;
    d.bet('bar', 9);
    expect(eventsOf(d.send({ type: 'ClearBets' }))).toEqual([{ type: 'BetsCleared', seq: d.s().seq }]);
    expect(Object.values(d.s().machine.bets).every((b) => b === 0)).toBe(true);
    expect(d.s().machine.lastSpin).toEqual(last);
  });

  it('存档中的押分越界（导入／篡改）时 StartSpin 拒绝', () => {
    const base = newState(config);
    const s: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 99 } } };
    expect(apply(s, { type: 'StartSpin', meta: { sessionId: s.sessionId, seq: 1 } }, { config })).toMatchObject({
      ok: false,
      reason: 'E_INVALID_BET',
    });
  });
});

describe('AC-011 水果回收', () => {
  it('只扣所选数量、按基础价入账一次；余量与尾数保留', () => {
    const d = table('apple_1');
    d.bet('apple', 2);
    d.spin(); // 40 苹果
    const cash = d.s().wallet.cash;
    const r = d.send({ type: 'SellFruit', fruitId: 'apple', qty: 15 });
    expect(eventsOf(r)).toEqual([{ type: 'FruitSold', seq: d.s().seq, fruitId: 'apple', qty: 15, amount: 375 }]);
    expect(d.s().wallet.cash).toBe(cash + 375);
    expect(d.s().inventory.fruits.apple).toBe(25);
    expect(d.s().inventory.remainders.apple).toBe(0);
    expect(d.s().ledger.at(-1)).toMatchObject({ delta: 375, reason: 'sell_fruit', refId: `sell:${d.s().sessionId}:${d.s().lastCommandSeq}` });
  });
});

describe('AC-012 回收不足', () => {
  it('旧报价数量在库存减少后二次校验被拒，无负库存、无额外入账', () => {
    const d = table('apple_1');
    d.bet('apple', 2);
    d.spin();
    d.send({ type: 'SellFruit', fruitId: 'apple', qty: 30 });
    const before = d.s();
    expect(d.send({ type: 'SellFruit', fruitId: 'apple', qty: 40 })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().inventory).toEqual(before.inventory);
  });

  it.each<[string, unknown, unknown]>([
    ['数量 0', 'apple', 0],
    ['负数', 'apple', -1],
    ['小数', 'apple', 0.5],
    ['未知水果', 'kiwi', 1],
  ])('%s → E_INVALID_PARAMS', (_n, fruitId, qty) => {
    const d = table();
    expect(d.send({ type: 'SellFruit', fruitId, qty } as unknown as Body)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
  });
});

describe('AC-013 普通出售（T2 部分）', () => {
  it('回收渠道关闭时水果与尾数出售被拒；目录版物品常驻出售始终关闭（#115）', () => {
    const closed = structuredClone(config);
    closed.features.normalRecycle = false;
    const base = newState(config);
    const s: GameState = { ...base, inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, apple: 4 } } };
    const meta = { sessionId: s.sessionId, seq: 1 };
    expect(apply(s, { type: 'SellFruit', meta, fruitId: 'apple', qty: 1 }, { config: closed })).toMatchObject({ reason: 'E_RECYCLE_DISABLED' });
    expect(apply(s, { type: 'SellRemainder', meta, fruitId: 'apple' }, { config: closed })).toMatchObject({ reason: 'E_RECYCLE_DISABLED' });
    expect(apply(s, { type: 'SellItem', meta, itemIds: ['it_000001'] }, { config: closed })).toMatchObject({ reason: 'E_ITEM_CHANNEL_CLOSED' });
    expect(apply(s, { type: 'SellItem', meta, itemIds: ['it_000001'] }, { config })).toMatchObject({ reason: 'E_ITEM_CHANNEL_CLOSED' });
  });
});

describe('AC-014 重复出货（T2 部分：出售与发奖不复制资产）', () => {
  it('同一出售重放不二次入账；已卖出的水果不能再卖', () => {
    const d = table('apple_1');
    d.bet('apple', 1);
    d.spin(); // 20 苹果
    const sell: Command = { type: 'SellFruit', meta: d.store.nextMeta()!, fruitId: 'apple', qty: 20 };
    d.store.dispatch(sell);
    const after = d.s();
    expect(d.store.dispatch(sell)).toMatchObject({ ok: true, replayed: true });
    expect(d.s()).toBe(after);
    expect(d.send({ type: 'SellFruit', fruitId: 'apple', qty: 1 })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT' });
    expect(d.s().wallet.cash).toBe(START - 100 + 500);
  });

  it('同一 CompleteSpin 重放不二次发奖', () => {
    const d = table('apple_1');
    d.bet('apple', 1);
    d.send({ type: 'StartSpin' });
    const spinId = d.s().machine.pendingSpin?.spinId as string;
    const complete: Command = { type: 'CompleteSpin', meta: d.store.nextMeta()!, spinId };
    d.store.dispatch(complete);
    expect(d.store.dispatch(complete)).toMatchObject({ ok: true, replayed: true });
    expect(d.s().inventory.fruits.apple).toBe(20);
  });
});

describe('开奖逻辑段命令白名单（系统 §2.3）', () => {
  it.each<[string, Body]>([
    ['SellFruit', { type: 'SellFruit', fruitId: 'apple', qty: 1 }],
    ['SellRemainder', { type: 'SellRemainder', fruitId: 'apple' }],
    ['ClearBets', { type: 'ClearBets' }],
    ['AcceptOrder', { type: 'AcceptOrder', orderId: 'o1' }],
    ['BuyBox', { type: 'BuyBox', boxTypeId: 'b' }],
    ['InstallComponent', { type: 'InstallComponent', itemId: 'i', slotId: 's' }],
    ['ClaimRecovery', { type: 'ClaimRecovery' }],
  ])('pendingSpin 存在时 %s → E_PENDING_SPIN', (_n, body) => {
    const d = table('apple_1');
    d.bet('apple', 4);
    d.spin();
    d.send({ type: 'StartSpin' });
    const before = d.s();
    expect(d.send(body)).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN', recorded: true });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().wallet).toEqual(before.wallet);
  });

  it('Noop 仍可提交；CompleteSpin 后恢复常规命令', () => {
    const d = table('apple_1');
    d.bet('apple', 1);
    d.send({ type: 'StartSpin' });
    expect(d.send({ type: 'Noop' })).toMatchObject({ ok: true });
    d.send({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin?.spinId as string });
    expect(d.send({ type: 'SellFruit', fruitId: 'apple', qty: 1 })).toMatchObject({ ok: true });
  });
});

describe('刷新／重放不重抽（AC-S10）', () => {
  it('StartSpin 已保存未完成时刷新：恢复同一 pendingSpin，CompleteSpin 补发一次，不扣费、不耗 RNG', () => {
    const d = table();
    d.bet('apple', 5);
    d.bet('orange', 5);
    const start: Command = { type: 'StartSpin', meta: d.store.nextMeta()! };
    d.store.dispatch(start);
    const saved = d.s();

    d.reload();
    expect(d.s()).toEqual(saved);
    expect(d.store.dispatch(start)).toMatchObject({ ok: true, replayed: true });
    expect(d.s().wallet.cash).toBe(START - 1000);

    const pending = saved.machine.pendingSpin as PendingSpin;
    d.send({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(d.s().rng).toEqual(saved.rng);
    expect(d.s().machine.lastSpin).toMatchObject({ spinId: pending.spinId, stops: pending.stops, fruitGrant: pending.fruitGrant });
    expect(d.s().wallet.cash).toBe(START - 1000);
  });

  it('CompleteSpin 写入失败时奖励不发，重试后只发一次', () => {
    const d = table('apple_1');
    d.bet('apple', 1);
    d.send({ type: 'StartSpin' });
    const spinId = d.s().machine.pendingSpin?.spinId as string;
    d.storage.failWrites = true;
    const complete: Command = { type: 'CompleteSpin', meta: d.store.nextMeta()!, spinId };
    expect(d.store.dispatch(complete)).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(d.s().inventory.fruits.apple).toBe(0);
    d.storage.failWrites = false;
    expect(d.store.dispatch(complete)).toMatchObject({ ok: true, replayed: false });
    expect(d.store.dispatch(complete)).toMatchObject({ ok: true, replayed: true });
    expect(d.s().inventory.fruits.apple).toBe(20);
  });
});

describe('固定种子与抽取顺序', () => {
  function play(): GameState {
    const d = table(undefined, withCash(100_000));
    for (const s of config.machine.symbols) d.bet(s.id, 1);
    for (let i = 0; i < 20; i++) d.spin();
    return d.s();
  }

  it('同种子同命令序列 → 同结果', () => {
    expect(play()).toEqual(play());
  });

  // T3 起新档先用 state.rng 抽首批订单模板，开局后的落点序列随之整体后移（已知且有意的变更）。
  it('基准配置下前 8 局落点锁定（修改抽取顺序视为破坏性变更）', () => {
    const d = table();
    d.bet('apple', 1);
    const stops: string[] = [];
    for (let i = 0; i < 8; i++) stops.push(config.machine.cells[d.spin().stops[0] as number]?.id ?? '?');
    expect(stops).toMatchInlineSnapshot(`
      [
        "apple_2",
        "apple_2",
        "orange_1",
        "bell_1",
        "seven_1",
        "papaya_3",
        "orange_3",
        "seven_2",
      ]
    `);
  });

  it('拒绝的 StartSpin 不消耗随机数', () => {
    const a = table();
    a.send({ type: 'StartSpin' }); // E_NO_BET
    a.bet('apple', 1);
    const b = table();
    b.bet('apple', 1);
    expect(a.spin().stops).toEqual(b.spin().stops);
  });

  it('八项等额全押必然命中（无空格）', () => {
    const d = table(undefined, withCash(100_000));
    for (const s of config.machine.symbols) d.bet(s.id, 1);
    for (let i = 0; i < 30; i++) expect(d.spin().base[0]?.rawScore).toBeGreaterThan(0);
  });
});

describe('配置与账本边界', () => {
  it('存档配置版本与当前配置不一致时 StartSpin 拒绝', () => {
    const base = newState(config);
    const s: GameState = { ...base, configId: 'm1@old', machine: { ...base.machine, bets: { ...base.machine.bets, apple: 1 } } };
    expect(apply(s, { type: 'StartSpin', meta: { sessionId: s.sessionId, seq: 1 } }, { config })).toMatchObject({
      reason: 'E_CONFIG_MISMATCH',
    });
  });

  it('特殊奖被打开的配置拒绝开局，不以普通格代替', () => {
    const special = structuredClone(config);
    special.machine.specialsEnabled = true;
    const base = newState(config);
    const s: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 1 } } };
    expect(apply(s, { type: 'StartSpin', meta: { sessionId: s.sessionId, seq: 1 } }, { config: special })).toMatchObject({
      reason: 'E_CONFIG_MISMATCH',
    });
  });

  it('账本超过 LEDGER_CAP 时截断最旧条目并并入期初现金，守恒不变', () => {
    let s = newState(config);
    for (let i = 1; i <= LEDGER_CAP + 7; i++) {
      s = addLedger({ ...s, seq: i, wallet: { ...s.wallet, cash: s.wallet.cash + i } }, i, i, 'debug', `r${i}`);
    }
    expect(s.ledger).toHaveLength(LEDGER_CAP);
    expect(s.ledger[0]?.refId).toBe('r8');
    expect(s.ledgerOpeningCash).toBe(START + (7 * 8) / 2);
    expect(checkInvariants(s, config)).toEqual([]);
  });

  it('不变量能发现被篡改的开奖快照（枚数×单价＋尾数 ≠ 价值）', () => {
    const d = table('star_1');
    d.bet('star', 1);
    d.send({ type: 'StartSpin' });
    const s = d.s();
    const pending = s.machine.pendingSpin as PendingSpin;
    // 四果篮：橘子份额 50 → 1 枚＋10；篡改为 2 枚即不守恒。
    const bad: GameState = { ...s, machine: { ...s.machine, pendingSpin: { ...pending, fruitGrant: { ...pending.fruitGrant, orange: 2 } } } };
    expect(checkInvariants(bad, config).some((m) => m.includes('铸造前价值'))).toBe(true);
  });
});
