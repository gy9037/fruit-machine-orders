// L3：箱子／出售／组件／水果机／计时混合随机命令序列（含重放与刷新）下的位置、入库与账本不变量（docs/plan/06-tech.md §9.2）。
// #115：出售走周期收购（SellBuyback），挑选偏向本轮上榜品种；偶尔用过期轮次。
// Store 开启 assertInvariants：每个候选状态都过 checkInvariants（实例唯一位置、槽引用、库存非负、账本守恒）。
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
const BOX_TYPES = config.boxes.types.map((b) => b.id);
const SYMBOLS = config.machine.symbols.map((s) => s.id);
const FRUITS = config.fruits.map((f) => f.id);

type Action =
  | { kind: 'buy'; box: string }
  | { kind: 'tick'; ms: number; online: boolean }
  | { kind: 'sell'; picks: number[]; stale: boolean }
  | { kind: 'install'; pick: number; slot: number }
  | { kind: 'uninstall'; slot: number }
  | { kind: 'spin'; symbol: string; amount: number }
  | { kind: 'sellFruit'; fruit: string }
  | { kind: 'accept'; pick: number }
  | { kind: 'deliver'; pick: number }
  | { kind: 'collect' }
  | { kind: 'replay'; pick: number }
  | { kind: 'reload' };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('buy' as const), box: fc.constantFrom(...BOX_TYPES, 'gold') }) },
  { weight: 8, arbitrary: fc.record({ kind: fc.constant('tick' as const), ms: fc.integer({ min: 0, max: 1500 }), online: fc.oneof({ weight: 5, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('sell' as const), picks: fc.array(fc.nat(), { minLength: 0, maxLength: 3 }), stale: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('install' as const), pick: fc.nat(), slot: fc.integer({ min: 0, max: 3 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('uninstall' as const), slot: fc.integer({ min: 0, max: 3 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('spin' as const), symbol: fc.constantFrom(...SYMBOLS), amount: fc.integer({ min: 1, max: 5 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('sellFruit' as const), fruit: fc.constantFrom(...FRUITS) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('accept' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('deliver' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'collect' as const }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('replay' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'reload' as const }) },
);

const seedArb = fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat());

function run(seed: readonly [number, number, number, number], actions: readonly Action[]) {
  const base = createInitialState({ sessionId: 'box-prop', seed, config });
  const initial: GameState = { ...base, wallet: { ...base.wallet, cash: 40_000 }, ledgerOpeningCash: 40_000 };
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, 'k');
  persist(initial);
  let store = createStore({ initial, config, persist, assertInvariants: true });
  const sent: Command[] = [];
  const results: DispatchResult[] = [];
  const completed = new Set<string>();
  const bought = new Map<string, string[]>();

  const send = (body: Record<string, unknown>): DispatchResult => {
    const cmd = { ...body, meta: store.nextMeta()! } as Command;
    sent.push(cmd);
    return store.dispatch(cmd);
  };
  const warehouse = (s: GameState, kind?: 'component') =>
    Object.values(s.inventory.items)
      .filter((i) => i.location === 'warehouse' && (kind === undefined || i.kind === kind))
      .map((i) => i.id)
      .sort();

  for (const action of actions) {
    const before = store.getState();
    let result: DispatchResult | null = null;
    switch (action.kind) {
      case 'buy':
        result = send({ type: 'BuyBox', boxTypeId: action.box });
        break;
      case 'tick':
        result = send({ type: 'Tick', deltaMs: action.ms, online: action.online });
        break;
      case 'sell': {
        // 上榜品种排前，使成交与额度扣减都能被走到。
        const listed = new Set(before.shop?.rows.map((r) => r.defId));
        const all = warehouse(before);
        const pool = [...all.filter((id) => listed.has(before.inventory.items[id]!.defId)), ...all.filter((id) => !listed.has(before.inventory.items[id]!.defId))];
        const ids = [...new Set(action.picks.map((p) => pool[p % Math.max(1, Math.min(pool.length, 2))] ?? 'it_none'))];
        const round = (before.shop?.round ?? 0) - (action.stale ? 1 : 0);
        result = send({ type: 'SellBuyback', round, itemIds: ids });
        if (result.ok && !result.replayed) {
          // 一次成交：入账 = Σ 本轮单价；对应行剩余额度各减成交件数，其余行不变。
          const rows = before.shop!.rows;
          const amount = ids.reduce((a, id) => a + rows.find((r) => r.defId === before.inventory.items[id]!.defId)!.unitPrice, 0);
          expect(store.getState().wallet.cash).toBe(before.wallet.cash + amount);
          for (const r of store.getState().shop!.rows) {
            const sold = ids.filter((id) => before.inventory.items[id]!.defId === r.defId).length;
            expect(r.remaining).toBe(rows.find((x) => x.defId === r.defId)!.remaining - sold);
          }
        }
        break;
      }
      case 'install': {
        const pool = warehouse(before, 'component');
        result = send({ type: 'InstallComponent', itemId: pool[action.pick % Math.max(1, pool.length)] ?? 'it_none', slotId: config.components.slots[action.slot] ?? 'slot_x' });
        break;
      }
      case 'uninstall':
        result = send({ type: 'UninstallComponent', slotId: config.components.slots[action.slot] ?? 'slot_x' });
        break;
      case 'spin':
        if (before.machine.pendingSpin !== null) {
          result = send({ type: 'CompleteSpin', spinId: before.machine.pendingSpin.spinId });
        } else {
          send({ type: 'ClearBets' });
          send({ type: 'SetBet', symbolId: action.symbol, amount: action.amount });
          result = send({ type: 'StartSpin' });
        }
        break;
      case 'sellFruit': {
        const qty = before.inventory.fruits[action.fruit] ?? 0;
        result = send({ type: 'SellFruit', fruitId: action.fruit, qty: Math.max(1, qty) });
        break;
      }
      case 'accept':
        result = send({ type: 'AcceptOrder', orderId: before.orders.offered[action.pick % Math.max(1, before.orders.offered.length)] ?? 'or_x' });
        break;
      case 'deliver':
        result = send({ type: 'DeliverOrder', orderId: before.orders.active[action.pick % Math.max(1, before.orders.active.length)] ?? 'or_x' });
        break;
      case 'collect':
        result = send({ type: 'CollectBox', boxId: before.boxes?.boxId ?? 'bx_000001' });
        break;
      case 'replay': {
        const cmd = sent[action.pick % Math.max(1, sent.length)];
        if (cmd !== undefined) result = store.dispatch(cmd);
        break;
      }
      case 'reload':
        store = createStore({ initial: readSnapshot(storage, 'k') as GameState, config, persist, assertInvariants: true });
        break;
    }
    if (result !== null) results.push(result);
    const after = store.getState();
    const events: DomainEvent[] = result?.ok && !result.replayed ? result.events : [];
    if (result?.ok && result.replayed) expect(after).toBe(before);
    if (result !== null && !result.ok) {
      // 拒绝只消耗序号与命令表，不改资产、RNG、槽位与搜箱会话。
      expect(after.wallet).toEqual(before.wallet);
      expect(after.inventory).toEqual(before.inventory);
      expect(after.machine.slots).toEqual(before.machine.slots);
      expect(after.boxes).toEqual(before.boxes);
      expect(after.rng).toEqual(before.rng);
      expect(after.shop).toEqual(before.shop);
    }

    for (const e of events) {
      if (e.type === 'BoxBought') {
        expect(bought.has(e.boxId)).toBe(false);
        bought.set(e.boxId, after.boxes?.entries.map((x) => x.itemId) ?? []);
      }
      if (e.type === 'BoxCompleted') {
        // 每箱只入库一次，且入库的正是购买时生成的全部实例（不在入库前被售出或安装）。
        expect(completed.has(e.boxId)).toBe(false);
        completed.add(e.boxId);
        expect(e.itemIds).toEqual(bought.get(e.boxId));
        for (const id of e.itemIds) expect(after.inventory.items[id]?.location).toBe('warehouse');
      }
    }
    // 箱内实例只属于当前会话；无会话时没有箱内实例。
    const inBox = Object.values(after.inventory.items).filter((i) => i.location === 'box').map((i) => i.id);
    expect(inBox.sort()).toEqual((after.boxes?.entries.map((x) => x.itemId) ?? []).sort());
    // 无组件时 pendingSpin 不带修正；有组件时修正只来自快照内组件。
    const p = after.machine.pendingSpin;
    if (p !== null && p.componentSnapshot.length === 0) expect(p).toMatchObject({ modifiersApplied: [], weights: null });
    expect(checkInvariants(after, config)).toEqual([]);
  }
  const installs = results.filter((r) => r.ok && !r.replayed && r.events.some((e) => e.type === 'ComponentInstalled')).length;
  return { final: store.getState(), results, completed: completed.size, installs };
}

describe('属性测试：箱子、出售与组件命令序列', () => {
  it('实例唯一位置、整箱只入库一次、槽引用一致、拒绝不改资产、账本守恒', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { minLength: 30, maxLength: 120, size: 'max' }), (seed, actions) => {
        run(seed, actions);
      }),
      { numRuns: 120 },
    );
  });

  it('覆盖检查：随机序列确实走到整箱入库、安装与周期收购成交', () => {
    let completed = 0;
    let installs = 0;
    let buybacks = 0;
    for (const [seed, actions] of fc.sample(fc.tuple(seedArb, fc.array(actionArb, { minLength: 120, maxLength: 120 })), { numRuns: 30, seed: 4 })) {
      const r = run(seed, actions);
      completed += r.completed;
      installs += r.installs;
      buybacks += r.results.filter((x) => x.ok && !x.replayed && x.events.some((e) => e.type === 'BuybackSold')).length;
    }
    expect(completed).toBeGreaterThan(10);
    expect(installs).toBeGreaterThan(0);
    expect(buybacks).toBeGreaterThan(0);
  });

  it('同种子 + 同命令序列 → 同最终状态与同结果', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { minLength: 20, maxLength: 60, size: 'max' }), (seed, actions) => {
        const a = run(seed, actions);
        const b = run(seed, actions);
        expect(a.final).toEqual(b.final);
        expect(a.results).toEqual(b.results);
      }),
      { numRuns: 40 },
    );
  });
});
