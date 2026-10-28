// L3：水果机随机命令序列（含重放、刷新、写入失败）下的资金／价值守恒与不重复发奖（docs/plan/06-tech.md §9）。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import type { DispatchResult } from '../src/app/store';
import { checkInvariants } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { Command, DomainEvent, GameState } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const SESSION = 'machine-prop';
const SYMBOLS = config.machine.symbols.map((s) => s.id);
const FRUITS = config.fruits.map((f) => f.id);
const PRICE = new Map(config.fruits.map((f) => [f.id, f.priceMinor]));

type Action =
  | { kind: 'bet'; symbol: string; amount: number }
  | { kind: 'clear' }
  | { kind: 'start' }
  | { kind: 'complete'; wrong: boolean }
  | { kind: 'sell'; fruit: string; qty: number }
  | { kind: 'sellRem'; fruit: string }
  | { kind: 'replay'; pick: number }
  | { kind: 'storageFail'; fail: boolean }
  | { kind: 'reload' };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('bet' as const),
      symbol: fc.constantFrom(...SYMBOLS, 'bogus'),
      amount: fc.oneof(
        { weight: 6, arbitrary: fc.integer({ min: 1, max: 10 }) },
        { weight: 2, arbitrary: fc.integer({ min: -2, max: 55 }) },
        { weight: 1, arbitrary: fc.constantFrom(0, 1.5) },
      ),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'clear' as const }) },
  { weight: 4, arbitrary: fc.constant({ kind: 'start' as const }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('complete' as const), wrong: fc.oneof({ weight: 1, arbitrary: fc.constant(true) }, { weight: 4, arbitrary: fc.constant(false) }) }) },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant('sell' as const), fruit: fc.constantFrom(...FRUITS), qty: fc.oneof({ weight: 4, arbitrary: fc.integer({ min: 1, max: 5 }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 60 }) }) }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('sellRem' as const), fruit: fc.constantFrom(...FRUITS) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('replay' as const), pick: fc.nat() }) },
  // 写入失败持续到下一次 storageFail:false；低权重以免整段序列都无法提交。
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('storageFail' as const), fail: fc.oneof({ weight: 1, arbitrary: fc.constant(true) }, { weight: 3, arbitrary: fc.constant(false) }) }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'reload' as const }) },
);

const seedArb = fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat());

interface Tally {
  cost: number;
  sales: number;
  /** 已完成局的铸造前奖励价值（不含旧尾数）。 */
  minted: number;
  remainderSold: number;
  granted: Record<string, number>;
  sold: Record<string, number>;
  completed: Set<string>;
}

function run(seed: readonly [number, number, number, number], cash: number, actions: readonly Action[]) {
  const base = createInitialState({ sessionId: SESSION, seed, config });
  const initial: GameState = { ...base, wallet: { ...base.wallet, cash }, ledgerOpeningCash: cash };
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, 'k');
  persist(initial);
  let store = createStore({ initial, config, persist, assertInvariants: true });
  const sent: Command[] = [];
  const results: DispatchResult[] = [];
  const t: Tally = { cost: 0, sales: 0, minted: 0, remainderSold: 0, granted: {}, sold: {}, completed: new Set() };
  const add = (rec: Record<string, number>, k: string, n: number) => (rec[k] = (rec[k] ?? 0) + n);

  const send = (body: Record<string, unknown>): DispatchResult => {
    const cmd = { ...body, meta: store.nextMeta()! } as Command;
    sent.push(cmd);
    return store.dispatch(cmd);
  };

  for (const action of actions) {
    const before = store.getState();
    let result: DispatchResult | null = null;
    switch (action.kind) {
      case 'bet':
        result = send({ type: 'SetBet', symbolId: action.symbol, amount: action.amount });
        break;
      case 'clear':
        result = send({ type: 'ClearBets' });
        break;
      case 'start':
        result = send({ type: 'StartSpin' });
        break;
      case 'complete': {
        const id = before.machine.pendingSpin?.spinId ?? before.machine.lastSpin?.spinId ?? 'sp_000000';
        result = send({ type: 'CompleteSpin', spinId: action.wrong ? `${id}x` : id });
        break;
      }
      case 'sell':
        result = send({ type: 'SellFruit', fruitId: action.fruit, qty: action.qty });
        break;
      case 'sellRem':
        result = send({ type: 'SellRemainder', fruitId: action.fruit });
        break;
      case 'replay': {
        const cmd = sent[action.pick % Math.max(1, sent.length)];
        if (cmd !== undefined) result = store.dispatch(cmd);
        break;
      }
      case 'storageFail':
        storage.failWrites = action.fail;
        break;
      case 'reload':
        store = createStore({ initial: readSnapshot(storage, 'k') as GameState, config, persist, assertInvariants: true });
        break;
    }
    if (result !== null) results.push(result);
    const after = store.getState();
    const events: DomainEvent[] = result?.ok ? result.events : [];
    if (result?.ok && result.replayed) expect(after).toBe(before);

    for (const e of events) {
      if (e.type === 'SpinResolved') t.cost += e.cost;
      if (e.type === 'FruitSold') {
        t.sales += e.amount;
        add(t.sold, e.fruitId, e.qty);
      }
      if (e.type === 'RemainderSold') {
        t.sales += e.amount;
        t.remainderSold += e.amount;
      }
      if (e.type === 'SpinCompleted') {
        // 每局只发一次
        expect(t.completed.has(e.spinId)).toBe(false);
        t.completed.add(e.spinId);
        for (const [f, q] of Object.entries(e.fruitGrant)) add(t.granted, f, q);
        const spin = before.machine.pendingSpin;
        expect(spin?.spinId).toBe(e.spinId);
        for (const b of spin?.base ?? []) t.minted += b.rawScore * config.machine.scoreToFruit.scoreValueMinor;
        // 空奖不改变库存
        if (!e.won) expect(after.inventory).toEqual(before.inventory);
        // 完成不改变现金与 RNG
        expect(after.wallet).toEqual(before.wallet);
        expect(after.rng).toEqual(before.rng);
      }
    }

    expect(checkInvariants(after, config)).toEqual([]);
    // 资金守恒：期初 − 注费 + 出售 = cash
    expect(after.wallet.cash).toBe(cash - t.cost + t.sales);
    for (const f of FRUITS) {
      expect(after.inventory.fruits[f]).toBe((t.granted[f] ?? 0) - (t.sold[f] ?? 0));
    }
    // 价值守恒：已完成局的奖励价值 = 发出整枚价值 + 现存尾数 + 已售尾数
    const grantedValue = FRUITS.reduce((a, f) => a + (t.granted[f] ?? 0) * (PRICE.get(f) ?? 0), 0);
    const remainders = FRUITS.reduce((a, f) => a + (after.inventory.remainders[f] ?? 0), 0);
    expect(grantedValue + remainders + t.remainderSold).toBe(t.minted);
  }
  return { final: store.getState(), results };
}

describe('属性测试：水果机命令序列', () => {
  it('资金／库存／价值守恒，pendingSpin 只发奖一次，空奖不改库存', () => {
    fc.assert(
      fc.property(seedArb, fc.oneof({ weight: 1, arbitrary: fc.integer({ min: 0, max: 300 }) }, { weight: 4, arbitrary: fc.integer({ min: 2_000, max: 20_000 }) }), fc.array(actionArb, { minLength: 20, maxLength: 80, size: 'max' }), (seed, cash, actions) => {
        run(seed, cash, actions);
      }),
      { numRuns: 200 },
    );
  });

  it('同种子 + 同命令序列 → 同最终状态与同结果', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { minLength: 10, maxLength: 50, size: 'max' }), (seed, actions) => {
        const a = run(seed, 10_000, actions);
        const b = run(seed, 10_000, actions);
        expect(a.final).toEqual(b.final);
        expect(a.results).toEqual(b.results);
      }),
      { numRuns: 60 },
    );
  });
});
