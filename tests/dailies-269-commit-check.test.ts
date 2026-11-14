// #269 续 5：提交前用读档校验拦住读不回的状态。在 bc634d0 上应当失败。
import { describe, expect, it } from 'vitest';
import { apply, createInitialState, dailyCounterCeiling } from '../src/domain';
import type { GameState } from '../src/domain';
import { createStore } from '../src/app/store';
import { createBrowserGame } from '../src/app/browser';
import { buildEnvelope, checkState, decodeEnvelope } from '../src/persistence/envelope';
import { fakeRandom, MockLockManager } from './t5-helpers';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const NEXT = '2026-11-15';

function fresh(): GameState {
  const state = createInitialState({ sessionId: 'rev269e', seed: [269, 7, 5, 1], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.tasks.guide = false;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.inventory.items = {};
  state.counters.item = 0;
  state.wallet = { cash: 5_000, frozen: 0, recoveryOutstanding: 0 };
  state.ledgerOpeningCash = 5_000;
  state.ledger = [];
  return state;
}

function textOf(state: GameState) {
  return JSON.stringify(buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: 1, gameVersion: 'test',
    writer: { writerId: 'rev269e', writerGeneration: 1 },
  }));
}

function clearedDays(state: GameState) {
  state.tasks.daily.day = null;
  state.tasks.dailies.day = null;
  state.tasks.dailies.stage = null;
  state.tasks.dailies.seed = null;
  state.tasks.dailies.cards = [];
  state.tasks.dailies.claimed = [];
  state.tasks.dailies.recentDays = [];
}

function play(initial: GameState, today: string, timing: 'now' | 'defer' = 'now') {
  const saves = new SaveManager({ storage: new MemoryStorage(), config, gameVersion: 'test', now: () => 1 });
  const writer = { writerId: 'rev269e', writerGeneration: 1 };
  expect(saves.save(initial, writer).outcome).toBe('committed');
  const before = saves.load();
  expect(before.kind).toBe('ok');
  const store = createStore({
    initial,
    config,
    today: () => today,
    assertInvariants: false,
    persistPolicy: () => timing,
    advancePolicy: () => timing,
    persist: (candidate) => (saves.save(candidate, writer).outcome === 'committed' ? 'committed' : 'rejected'),
    commitCheck: checkState,
  });
  const slots = saves.rawSlots();
  const first = store.dispatch({ type: 'Noop', meta: store.nextMeta()! });
  const second = store.dispatch({ type: 'Noop', meta: store.nextMeta()! });
  const loaded = saves.load();
  return { first, second, loaded, state: store.getState(), dirty: store.isDirty(), slots, slotsAfter: saves.rawSlots() };
}

describe('#269 提交前读档校验', () => {
  it('H1 日键已有、日薪日被改晚时，导入可以通过，随后会写坏档的命令被拒绝，内存和两个槽保持原档', () => {
    const start = fresh();
    const assigned = apply(start, { type: 'Noop', meta: { sessionId: start.sessionId, seq: 1 } }, { config, today: DAY });
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    assigned.state.flags.dailyIncomeDate = '2026-11-16';
    assigned.state.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    const decoded = decodeEnvelope(textOf(assigned.state), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const cards = decoded.state.tasks.dailies.cards.map((card) => card.id);
    const now = play(decoded.state, NEXT, 'now');
    expect(now.first.ok).toBe(false);
    if (!now.first.ok) expect(now.first.reason).toBe('E_PERSIST_REJECTED');
    expect(now.second.ok).toBe(false);
    expect(now.loaded.kind).toBe('ok');
    expect(now.slotsAfter).toEqual(now.slots);
    expect(now.state.tasks.dailies.cards.map((card) => card.id)).toEqual(cards);
    expect(now.dirty).toBe(false);
    const deferred = play(decoded.state, NEXT, 'defer');
    expect(deferred.first.ok).toBe(false);
    if (!deferred.first.ok) expect(deferred.first.reason).toBe('E_PERSIST_REJECTED');
    expect(deferred.dirty).toBe(false);
    expect(deferred.state.tasks.dailies.cards.map((card) => card.id)).toEqual(cards);
    expect(deferred.loaded.kind).toBe('ok');
    expect(deferred.slotsAfter).toEqual(deferred.slots);
  });

  it('H1 日薪日被改晚后，会写出读不回状态的命令被拒绝，内存和两个槽保持原档', () => {
    const state = fresh();
    clearedDays(state);
    state.flags.dailyIncomeDate = '2026-11-16';
    state.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    const decoded = decodeEnvelope(textOf(state), { config });
    if (!decoded.ok) {
      expect(decoded.ok).toBe(false);
      return;
    }
    const now = play(decoded.state, NEXT, 'now');
    expect(now.first.ok).toBe(false);
    if (!now.first.ok) expect(now.first.reason).toBe('E_PERSIST_REJECTED');
    expect(now.second.ok).toBe(false);
    expect(now.loaded.kind).toBe('ok');
    expect(now.slotsAfter).toEqual(now.slots);
    expect(now.state.tasks.dailies.cards).toEqual([]);
    expect(now.dirty).toBe(false);
    const deferred = play(decoded.state, NEXT, 'defer');
    expect(deferred.first.ok).toBe(false);
    expect(deferred.dirty).toBe(false);
    expect(deferred.state.tasks.dailies.cards).toEqual([]);
    expect(deferred.loaded.kind).toBe('ok');
    expect(deferred.slotsAfter).toEqual(deferred.slots);
  });

  it('正式接线创建的 store 提交前用读档校验', async () => {
    const start = fresh();
    const assigned = apply(start, { type: 'Noop', meta: { sessionId: start.sessionId, seq: 1 } }, { config, today: DAY });
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    assigned.state.flags.dailyIncomeDate = '2026-11-16';
    assigned.state.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    const decoded = decodeEnvelope(textOf(assigned.state), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const storage = new MemoryStorage();
    const seeded = new SaveManager({ storage, config, gameVersion: 'test', now: () => 1 });
    expect(seeded.save(decoded.state, { writerId: 'rev269e', writerGeneration: 1 }).outcome).toBe('committed');
    const game = createBrowserGame({
      config,
      storage,
      locks: new MockLockManager(),
      channel: null,
      random: fakeRandom('wire269'),
      now: () => 0,
      today: () => NEXT,
      assertInvariants: false,
    });
    await game.start();
    expect(game.status().mode).toBe('writer');
    const cards = game.getState()!.tasks.dailies.cards.map((card) => card.id);
    const result = game.dispatch({ type: 'Noop' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('E_PERSIST_REJECTED');
    expect(game.getState()!.tasks.dailies.cards.map((card) => card.id)).toEqual(cards);
  });

  it('H2 最近任务日晚于任务日，或没有任务日却带着最近任务日时，整份拒绝', () => {
    const recent = fresh();
    clearedDays(recent);
    recent.flags.dailyIncomeDate = null;
    recent.tasks.dailies.recentDays = [{ day: '2026-11-16', templates: ['sell_any'] }];
    recent.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    expect(decodeEnvelope(textOf(recent), { config }).ok).toBe(false);
    const ahead = fresh();
    ahead.tasks.dailies.recentDays = [{ day: '2026-11-16', templates: ['sell_any'] }];
    expect(decodeEnvelope(textOf(ahead), { config }).ok).toBe(false);
    const reversed = fresh();
    reversed.tasks.daily.day = '2026-11-16';
    reversed.tasks.dailies.recentDays = [
      { day: '2026-11-15', templates: ['sell_any'] },
      { day: '2026-11-14', templates: ['fulfil'] },
    ];
    expect(decodeEnvelope(textOf(reversed), { config }).ok).toBe(false);
  });

  it('前四轮的极端导入要么被拒，要么后续命令不会把坏状态写进槽', () => {
    const cases: GameState[] = [];
    const overflow = fresh();
    overflow.growth.paidFruitBaseMinor = Number.MAX_SAFE_INTEGER;
    cases.push(overflow);
    const both = fresh();
    both.tasks.daily.day = DAY;
    both.tasks.dailies.legacyOpen = true;
    both.tasks.dailies.day = DAY;
    both.tasks.dailies.stage = 'R1';
    both.tasks.dailies.seed = both.rng;
    both.tasks.dailies.cards = [{ id: `dy:${DAY}:1`, template: 'sell_any', target: 2, rewardCoins: 1, baseline: 0, goal: 2 * config.currency.moneyScale }];
    cases.push(both);
    const future = fresh();
    clearedDays(future);
    future.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    cases.push(future);
    const atCap = fresh();
    atCap.inventory.fruits.apple = 1;
    atCap.growth.paidFruitBaseMinor = dailyCounterCeiling('sell_any', config);
    cases.push(atCap);
    for (const state of cases) {
      const decoded = decodeEnvelope(textOf(state), { config });
      if (!decoded.ok) continue;
      const played = play(decoded.state, NEXT);
      expect(played.loaded.kind).toBe('ok');
      if (!played.first.ok) {
        expect(played.first.reason).toBe('E_PERSIST_REJECTED');
        expect(played.slotsAfter).toEqual(played.slots);
      }
    }
  });
});
