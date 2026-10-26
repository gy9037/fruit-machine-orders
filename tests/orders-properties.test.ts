// L3：订单命令与 Tick 随机序列（含重放、刷新、写入失败）下的冻结守恒、库存非负、不重复结算与 Tick 不跳变
// （docs/plan/06-tech.md §9；01-system.md §5、§10）。为在短序列内覆盖到期与补单，缩短期限与补单周期。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import type { DispatchResult } from '../src/app/store';
import { checkInvariants, MAX_TICK_MS, TERMINAL_ORDER_STATUSES } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { Command, DomainEvent, GameConfig, GameState, ItemInstance } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';

const config: GameConfig = (() => {
  const c = structuredClone(sampleConfig());
  c.orders.refillIntervalMs = 3000;
  c.orders.templates.forEach((t, i) => (t.durationMs = 4000 + 3000 * i));
  return c;
})();
const SESSION = 'orders-prop';
const FRUITS = config.fruits.map((f) => f.id);

type Action =
  | { kind: 'accept' | 'reject' | 'deliver' | 'cancel'; pick: number }
  | { kind: 'tick'; deltaMs: number; online: boolean }
  | { kind: 'sell'; fruit: string; qty: number }
  | { kind: 'replay'; pick: number }
  | { kind: 'storageFail'; fail: boolean }
  | { kind: 'reload' };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('accept' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('reject' as const), pick: fc.nat() }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('deliver' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('cancel' as const), pick: fc.nat() }) },
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('tick' as const),
      deltaMs: fc.oneof({ weight: 5, arbitrary: fc.integer({ min: 0, max: 1500 }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 100_000 }) }),
      online: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('sell' as const), fruit: fc.constantFrom(...FRUITS), qty: fc.integer({ min: 1, max: 20 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('replay' as const), pick: fc.nat() }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('storageFail' as const), fail: fc.oneof({ weight: 1, arbitrary: fc.constant(true) }, { weight: 3, arbitrary: fc.constant(false) }) }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'reload' as const }) },
);

const seedArb = fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat());

function initialState(seed: readonly [number, number, number, number], cash: number, stock: number): GameState {
  const base = createInitialState({ sessionId: SESSION, seed, config });
  const items: Record<string, ItemInstance> = {};
  const defs = ['junk_gray', 'junk_gray', 'junk_gray', 'junk_green', 'junk_gray', 'junk_gray', 'junk_gray', 'junk_green'];
  defs.slice(0, stock % (defs.length + 1)).forEach((defId, i) => {
    const id = `it_${String(i + 1).padStart(6, '0')}`;
    const quality = defId === 'junk_gray' ? 'gray' : 'green';
    items[id] = { id, defId, kind: 'junk', quality, location: 'warehouse', slot: null, source: { kind: 'box', boxId: 'bx_p' }, upgrade: null };
  });
  return {
    ...base,
    wallet: { ...base.wallet, cash },
    ledgerOpeningCash: cash,
    inventory: { ...base.inventory, fruits: Object.fromEntries(FRUITS.map((f) => [f, stock])), items },
    counters: { ...base.counters, item: Object.keys(items).length },
  };
}

function run(seed: readonly [number, number, number, number], cash: number, stock: number, actions: readonly Action[]) {
  const initial = initialState(seed, cash, stock);
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, 'k');
  persist(initial);
  let store = createStore({ initial, config, persist, assertInvariants: true });
  const sent: Command[] = [];
  const results: DispatchResult[] = [];
  const settled = new Set<string>();
  let rewards = 0;
  let penalties = 0;
  let sales = 0;

  const send = (body: Record<string, unknown>): DispatchResult => {
    const cmd = { ...body, meta: store.nextMeta()! } as Command;
    sent.push(cmd);
    return store.dispatch(cmd);
  };
  const pickFrom = (ids: readonly string[], all: readonly string[], pick: number): string =>
    ids.length > 0 && pick % 4 !== 0 ? (ids[pick % ids.length] as string) : (all[pick % Math.max(1, all.length)] ?? 'or_404');

  for (const action of actions) {
    const before = store.getState();
    const all = Object.keys(before.orders.byId);
    let result: DispatchResult | null = null;
    switch (action.kind) {
      case 'accept':
      case 'reject':
        result = send({ type: action.kind === 'accept' ? 'AcceptOrder' : 'RejectOrder', orderId: pickFrom(before.orders.offered, all, action.pick) });
        break;
      case 'deliver':
      case 'cancel':
        result = send({ type: action.kind === 'deliver' ? 'DeliverOrder' : 'CancelOrder', orderId: pickFrom(before.orders.active, all, action.pick) });
        break;
      case 'tick':
        result = send({ type: 'Tick', deltaMs: action.deltaMs, online: action.online });
        break;
      case 'sell':
        result = send({ type: 'SellFruit', fruitId: action.fruit, qty: action.qty });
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
    if (result !== null && !result.ok) {
      // 规则拒绝只消耗序号：资产、订单、计时不变
      expect(after.wallet).toEqual(before.wallet);
      expect(after.orders).toEqual(before.orders);
      expect(after.inventory).toEqual(before.inventory);
      expect(after.timers).toEqual(before.timers);
    }

    for (const e of events) {
      if (e.type === 'OrderDelivered' || e.type === 'OrderExpired' || e.type === 'OrderCancelled') {
        // 每张订单只结算一次
        expect(settled.has(e.orderId)).toBe(false);
        settled.add(e.orderId);
        // 结算前必为 active，冻结额 = 赔偿
        expect(before.orders.byId[e.orderId]).toMatchObject({ status: 'active' });
      }
      if (e.type === 'OrderDelivered') rewards += e.reward;
      if (e.type === 'OrderExpired' || e.type === 'OrderCancelled') {
        penalties += e.forfeited;
        expect(e.forfeited).toBe(before.orders.byId[e.orderId]?.penalty);
      }
      if (e.type === 'FruitSold') sales += e.amount;
    }

    // Tick 不跳变：剩余时间最多减少 min(delta, MAX_TICK_MS)；每次最多一个补单周期
    if (result?.ok && !result.replayed && action.kind === 'tick') {
      const step = action.online ? Math.min(action.deltaMs, MAX_TICK_MS) : 0;
      for (const id of before.orders.active) {
        const o = after.orders.byId[id];
        const prev = before.orders.byId[id]?.remainingMs ?? 0;
        if (o?.status === 'active') expect(o.remainingMs).toBe(prev - step);
        else expect(prev).toBeLessThanOrEqual(step);
      }
      expect(events.filter((e) => e.type === 'RefillTicked').length).toBeLessThanOrEqual(1);
      expect(after.timers.activePlayMs - before.timers.activePlayMs).toBe(step);
    }

    // 终态不可重入：终态订单状态保持不变
    for (const [id, o] of Object.entries(before.orders.byId)) {
      if (TERMINAL_ORDER_STATUSES.includes(o.status) && after.orders.byId[id] !== undefined) expect(after.orders.byId[id]).toEqual(o);
    }

    expect(checkInvariants(after, config)).toEqual([]);
    // 资金守恒：期初 + 报酬 − 罚没 + 出售 = cash；冻结 = Σ active 冻结；库存非负
    expect(after.wallet.cash).toBe(cash + rewards - penalties + sales);
    const frozen = after.orders.active.reduce((a, id) => a + (after.orders.byId[id]?.frozenAmount ?? 0), 0);
    expect(after.wallet.frozen).toBe(frozen);
    expect(after.wallet.frozen).toBeLessThanOrEqual(after.wallet.cash);
    for (const f of FRUITS) expect(after.inventory.fruits[f]).toBeGreaterThanOrEqual(0);
    expect(after.orders.offered.length).toBeLessThanOrEqual(config.orders.poolCap);
    expect(after.orders.active.length).toBeLessThanOrEqual(config.orders.activeCap);
  }
  return { final: store.getState(), results };
}

describe('属性测试：订单与计时命令序列', () => {
  it('冻结守恒、库存非负、每单只结算一次、终态幂等、Tick 不跳变', () => {
    fc.assert(
      fc.property(
        seedArb,
        fc.oneof({ weight: 1, arbitrary: fc.integer({ min: 0, max: 1500 }) }, { weight: 4, arbitrary: fc.integer({ min: 1500, max: 20_000 }) }),
        fc.integer({ min: 0, max: 40 }),
        fc.array(actionArb, { minLength: 20, maxLength: 100, size: 'max' }),
        (seed, cash, stock, actions) => {
          run(seed, cash, stock, actions);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('同种子 + 同命令序列 → 同最终状态与同结果', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { minLength: 10, maxLength: 60, size: 'max' }), (seed, actions) => {
        const a = run(seed, 10_000, 30, actions);
        const b = run(seed, 10_000, 30, actions);
        expect(a.final).toEqual(b.final);
        expect(a.results).toEqual(b.results);
      }),
      { numRuns: 60 },
    );
  });
});
