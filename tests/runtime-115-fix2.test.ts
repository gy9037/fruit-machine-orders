// #115 第二轮双审修复回归（B1／N1）：周期收购成交后的 wallet.cash 与 stats.itemsSold 必须仍是安全整数，
// 越界整笔拒绝（E_INVALID_PARAMS），不删实例、不扣额度、不记账、不发 BuybackSold。不设新经济上限。
// 范围：只覆盖 SellBuyback 自身；共享 addLedger 截断期初与其他旧入账路径另有 Issue #121，不在此证明。
// 证据分类：
// - [合法前置档] 目录版新档 + withItems／withBuybackRows 构造的边界资金／计数（过不变量，正常经营达不到）；
// - [注入] MemoryStorage + MockLockManager，Game 关闭 assertInvariants（同生产构建）。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import { Game } from '../src/app/game';
import { checkInvariants } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { Command, GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { fakeRandom, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';
import { withItems } from './t4-helpers';

const config = sampleConfig();
const MAX = Number.MAX_SAFE_INTEGER;
const DEF = 'cable_tie';

/** 持有 n 件 cable_tie 且本轮上榜的合法档；cash 与期初一致、账本为空；可选覆盖 itemsSold。 */
function boundary(n: number, cash: number, itemsSold = 0): { state: GameState; ids: string[]; price: number } {
  const base = createInitialState({ sessionId: 'fix2-115', seed: SEED, config, createdOn: '2026-10-25' });
  const listed = withBuybackRows(withItems(base, config, Array.from({ length: n }, () => ({ defId: DEF }))), config, [DEF]);
  const state: GameState = {
    ...listed,
    wallet: { ...listed.wallet, cash },
    ledger: [],
    ledgerOpeningCash: cash,
    stats: { ...listed.stats, itemsSold },
  };
  expect(checkInvariants(state, config)).toEqual([]);
  const ids = Object.values(state.inventory.items).filter((i) => i.defId === DEF).map((i) => i.id);
  const price = state.shop!.rows.find((r) => r.defId === DEF)!.unitPrice;
  return { state, ids, price };
}

const sell = (s: GameState, ids: string[]): Command => ({ type: 'SellBuyback', meta: { sessionId: s.sessionId, seq: s.lastCommandSeq + 1 }, round: s.shop!.round, itemIds: ids });

/** 资产与收购状态逐项不变；只允许拒绝记录带来的 seq／命令表／拒绝计数变化。 */
function expectUntouched(after: GameState, before: GameState): void {
  expect(after.wallet).toEqual(before.wallet);
  expect(after.inventory).toEqual(before.inventory);
  expect(after.shop).toEqual(before.shop);
  expect(after.ledger).toEqual(before.ledger);
  expect(after.ledgerOpeningCash).toBe(before.ledgerOpeningCash);
  expect(after.stats.itemsSold).toBe(before.stats.itemsSold);
}

describe('#115 修复 B1：SellBuyback 最终 cash 安全整数 [合法前置档]', () => {
  it('cash + amount 恰为 MAX_SAFE_INTEGER：成交，不变量通过', () => {
    const { state, ids, price } = boundary(1, 0);
    const s = { ...state, wallet: { ...state.wallet, cash: MAX - price }, ledgerOpeningCash: MAX - price };
    const store = createStore({ initial: s, config, assertInvariants: true });
    const r = store.dispatch(sell(s, ids));
    expect(r.ok).toBe(true);
    const after = store.getState();
    expect(after.wallet.cash).toBe(MAX);
    expect(after.stats.itemsSold).toBe(1);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('多件恰到 MAX：整笔成交', () => {
    const { state, ids, price } = boundary(3, 0);
    const s = { ...state, wallet: { ...state.wallet, cash: MAX - 3 * price }, ledgerOpeningCash: MAX - 3 * price };
    const store = createStore({ initial: s, config, assertInvariants: true });
    expect(store.dispatch(sell(s, ids)).ok).toBe(true);
    expect(store.getState().wallet.cash).toBe(MAX);
  });

  it('超出 MAX 1 个最小单位：整笔拒绝，资产／收购／账本不变，无 BuybackSold', () => {
    const { state, ids, price } = boundary(1, 0);
    const s = { ...state, wallet: { ...state.wallet, cash: MAX - price + 1 }, ledgerOpeningCash: MAX - price + 1 };
    const store = createStore({ initial: s, config, assertInvariants: true });
    const events: string[] = [];
    store.subscribe((_, evs) => events.push(...evs.map((e) => e.type)));
    expect(store.dispatch(sell(s, ids))).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'cash overflow', recorded: true });
    expectUntouched(store.getState(), s);
    expect(events).not.toContain('BuybackSold');
    expect(checkInvariants(store.getState(), config)).toEqual([]);
  });

  it('多件中前几件仍在范围、合计越界：整笔拒绝，不部分成交', () => {
    const { state, ids, price } = boundary(3, 0);
    const cash = MAX - 3 * price + 1;
    const s = { ...state, wallet: { ...state.wallet, cash }, ledgerOpeningCash: cash };
    const store = createStore({ initial: s, config, assertInvariants: true });
    expect(store.dispatch(sell(s, ids))).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expectUntouched(store.getState(), s);
  });
});

describe('#115 修复 B1：SellBuyback 最终 itemsSold 安全整数 [合法前置档]', () => {
  it('itemsSold 恰到 MAX：成交', () => {
    const { state, ids } = boundary(1, 0, MAX - 1);
    const store = createStore({ initial: state, config, assertInvariants: true });
    expect(store.dispatch(sell(state, ids)).ok).toBe(true);
    expect(store.getState().stats.itemsSold).toBe(MAX);
    expect(checkInvariants(store.getState(), config)).toEqual([]);
  });

  it('itemsSold 已为 MAX 再卖 1 件：拒绝，资产不变', () => {
    const { state, ids } = boundary(1, 0, MAX);
    const store = createStore({ initial: state, config, assertInvariants: true });
    expect(store.dispatch(sell(state, ids))).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', detail: 'itemsSold overflow' });
    expectUntouched(store.getState(), state);
  });

  it('itemsSold 为 MAX − 1 一次卖 2 件：整笔拒绝', () => {
    const { state, ids } = boundary(2, 0, MAX - 1);
    const store = createStore({ initial: state, config, assertInvariants: true });
    expect(store.dispatch(sell(state, ids))).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expectUntouched(store.getState(), state);
  });
});

describe('#115 修复 B1：生产口径（assertInvariants 关闭）保存、重载与重放 [注入：MemoryStorage＋MockLockManager]', () => {
  const prodTab = (storage: MemoryStorage, locks: MockLockManager, tabId: string): Game =>
    new Game({
      config,
      saves: saveManager(storage, config),
      locks,
      channel: null,
      random: fakeRandom(tabId),
      tabId,
      assertInvariants: false,
      takeoverTimeoutMs: 50,
      sleep: () => new Promise((resolve) => setTimeout(resolve, 0)),
    });

  for (const c of [
    { name: 'cash 越界', make: () => { const b = boundary(1, 0); const cash = MAX - b.price + 1; return { ...b, state: { ...b.state, wallet: { ...b.state.wallet, cash }, ledgerOpeningCash: cash } }; } },
    { name: 'itemsSold 越界', make: () => boundary(1, 0, MAX) },
  ]) {
    it(`${c.name}：拒绝记录提交后双槽可加载，重载资产不变；同命令重放仍拒绝且不成交`, async () => {
      const { state, ids } = c.make();
      const storage = new MemoryStorage();
      const locks = new MockLockManager();
      seedStorage(storage, state);
      const a = prodTab(storage, locks, 'fix2-a');
      await a.start();
      expect(a.status().mode).toBe('writer');
      const before = a.getState()!;
      const cmd = { type: 'SellBuyback', meta: a.nextMeta()!, round: before.shop!.round, itemIds: ids } as Command;
      expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
      expectUntouched(a.getState()!, before);
      // 同 ID 同参重放：查表返回原拒绝，不再执行。
      expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', replayed: true });
      expectUntouched(a.getState()!, before);
      a.close();
      await settle();

      const loaded = saveManager(storage, config).load();
      expect(loaded.kind).toBe('ok');
      const b = prodTab(storage, locks, 'fix2-b');
      await b.start();
      expect(b.status().mode).toBe('writer');
      const reloaded = b.getState()!;
      expectUntouched(reloaded, before);
      expect(checkInvariants(reloaded, config)).toEqual([]);
      expect(reloaded.processedCommands.at(-1)).toMatchObject({ type: 'SellBuyback', resultCode: 'rejected', rejectReason: 'E_INVALID_PARAMS' });
      // 重载后重放同一命令：仍按记录拒绝。
      expect(b.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', replayed: true });
      expectUntouched(b.getState()!, before);
      b.close();
    });
  }
});
