// #121 第二轮：共用记账容量（state.seq、commandsApplied、commandsRejected、命令身份）耗尽合同。
// 反例来自第三仲裁 19 探针（.local/counter-arbitration，原证据只读保留）：业务守卫之后的共用 +1 曾把合法上界档写成拒载档。
// 合同：先查表重放；成功与记录拒绝分别核对实际增长的字段；不足时 E_COUNTER_EXHAUSTED，recorded:false、replayed:false，
// 不消耗身份、不提交、不发布、不再记一次拒绝。前态均先过 checkInvariants、JSON 往返与真实保存／decode／load 逐槽无诊断。
import { describe, expect, it } from 'vitest';
import { advanceClock, apply, checkInvariants, commandId, recoveryCheck } from '../src/domain';
import type { Command, DomainEvent, GameState } from '../src/domain';
import { createStore } from '../src/app/store';
import { MemoryStorage } from '../src/persistence/storage';
import { newState, sampleConfig } from './helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';

const M = Number.MAX_SAFE_INTEGER;
const cfg = sampleConfig();
const EXHAUSTED = { ok: false, reason: 'E_COUNTER_EXHAUSTED', recorded: false, replayed: false };

/** 现金 30、空仓、无订单冻结／箱／开奖／冷却：救济资格成立，补助 70。 */
function poor(patch: (s: GameState) => void = () => {}): GameState {
  const s = newState(cfg, 'counters-121');
  s.wallet = { ...s.wallet, cash: 30 };
  s.ledger = [];
  s.ledgerOpeningCash = 30;
  patch(s);
  return s;
}

/** 合法前置档：不变量、JSON 往返、真实首存与全新加载器逐槽无诊断。 */
function legal(s: GameState): GameState {
  expect(checkInvariants(s, cfg)).toEqual([]);
  expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  const storage = new MemoryStorage();
  seedStorage(storage, s, undefined, cfg);
  const loaded = saveManager(storage, cfg).load({ writeBackups: false });
  expect(loaded.kind).toBe('ok');
  if (loaded.kind === 'ok') {
    expect(loaded.state).toEqual(s);
    expect(loaded.slots.filter((x) => x.raw !== null).map((x) => [x.failure, x.detail])).toEqual([[null, null]]);
  }
  return s;
}

/** 每个有原文的槽都可加载（不以 load.kind==='ok' 代替逐槽）。 */
function expectSlotsValid(storage: MemoryStorage): GameState {
  const loaded = saveManager(storage, cfg).load({ writeBackups: false });
  expect(loaded.kind).toBe('ok');
  if (loaded.kind !== 'ok') throw new Error(loaded.kind);
  const present = loaded.slots.filter((s) => s.raw !== null);
  expect(present.map((s) => [s.slot, s.failure, s.detail])).toEqual(present.map((s) => [s.slot, null, null]));
  expect(loaded.notices).not.toContain('backup-slot-used');
  return loaded.state;
}

/** 生产构建（关闭断言）真实 Game；认领后为写者，内存与前态一致。 */
async function production(start: GameState, tabId: string, now?: () => number) {
  const storage = new MemoryStorage();
  seedStorage(storage, start, undefined, cfg);
  const locks = new MockLockManager();
  const game = makeTab({ storage, locks, config: cfg, tabId, assertInvariants: false, ...(now ? { now } : {}) });
  await game.start();
  expect(game.status().mode).toBe('writer');
  expect(game.getState()).toEqual(start);
  const events: DomainEvent[] = [];
  game.subscribe((_s, es) => events.push(...es));
  return { storage, locks, game, events };
}

const claim = (meta: Command['meta']): Command => ({ type: 'ClaimRecovery', meta });

describe('#121 共用记账容量 [领域 apply／advanceClock]', () => {
  it('成功需 seq 与 commandsApplied、记录拒绝需 seq 与 commandsRejected；容量不足为 capacity 阶段', () => {
    const meta = (s: GameState) => ({ sessionId: s.sessionId, seq: s.lastCommandSeq + 1 });
    const okApplied = poor((s) => (s.stats.commandsApplied = M));
    expect(apply(okApplied, claim(meta(okApplied)), { config: cfg })).toMatchObject({ ok: false, reason: 'E_COUNTER_EXHAUSTED', stage: 'capacity', detail: 'commandsApplied' });
    const rejected = poor((s) => ((s.stats.recoveryClaims = M), (s.stats.commandsRejected = M)));
    expect(apply(rejected, claim(meta(rejected)), { config: cfg })).toMatchObject({ ok: false, stage: 'capacity', detail: 'commandsRejected' });
    const seq = poor((s) => (s.seq = M));
    expect(apply(seq, claim(meta(seq)), { config: cfg })).toMatchObject({ ok: false, stage: 'capacity', detail: 'seq' });
    expect(advanceClock(seq, 1000, true, { config: cfg })).toMatchObject({ ok: false, stage: 'capacity', detail: 'seq' });
    // 无关计数到上界不挡另一条路径：拒绝计数满时成功照常；成功计数满时拒绝照常记录。
    expect(apply(poor((s) => (s.stats.commandsRejected = M)), claim(meta(newState(cfg, 'counters-121'))), { config: cfg })).toMatchObject({ ok: true });
    expect(apply(poor((s) => ((s.stats.commandsApplied = M), (s.stats.recoveryClaims = M))), claim(meta(newState(cfg, 'counters-121'))), { config: cfg })).toMatchObject({ ok: false, stage: 'rule', reason: 'E_INVALID_PARAMS' });
  });
});

describe('#121 共用记账容量 [Store]', () => {
  it('耗尽时不调用持久化、不发布、不消耗身份；同 ID 再试仍是新的容量检查', () => {
    const start = legal(poor((s) => (s.stats.commandsApplied = M)));
    let persisted = 0;
    const store = createStore({ initial: start, config: cfg, persist: () => (persisted++, 'committed') });
    const heard: DomainEvent[] = [];
    store.subscribe((_s, es) => heard.push(...es));
    const meta = store.nextMeta()!;
    expect(store.dispatch(claim(meta))).toEqual(EXHAUSTED_WITH('commandsApplied'));
    expect(store.dispatch(claim(meta))).toEqual(EXHAUSTED_WITH('commandsApplied'));
    expect(persisted).toBe(0);
    expect(heard).toEqual([]);
    expect(store.getState()).toBe(start);
    expect(store.getState().processedCommands.some((p) => p.commandId === commandId(meta))).toBe(false);
  });

  it('内部推进 seq 耗尽：不采纳候选、不置 dirty', () => {
    const start = legal(poor((s) => (s.seq = M)));
    let persisted = 0;
    const store = createStore({ initial: start, config: cfg, persist: () => (persisted++, 'committed'), advancePolicy: () => 'defer' });
    expect(store.advance(1000, true)).toEqual(EXHAUSTED_WITH('seq'));
    expect(store.isDirty()).toBe(false);
    expect(store.flush()).toBeNull();
    expect(persisted).toBe(0);
    expect(store.getState()).toBe(start);
  });

  it('身份分配：lastCommandSeq M−1 恰好分配 M，之后无身份；lastCommandSeq M 直接无身份', () => {
    const edge = createStore({ initial: legal(poor((s) => (s.lastCommandSeq = M - 1))), config: cfg });
    expect(edge.nextMeta()).toEqual({ sessionId: 'counters-121', seq: M });
    expect(edge.nextMeta()).toBeNull();
    expect(edge.nextMeta()).toBeNull();
    const full = createStore({ initial: legal(poor((s) => (s.lastCommandSeq = M))), config: cfg });
    expect(full.nextMeta()).toBeNull();
  });
});

function EXHAUSTED_WITH(detail: string) {
  return { ...EXHAUSTED, detail };
}

interface Case {
  name: string;
  /** over=0：恰到 M 的对照；over=1：计数已在 M。 */
  build: (over: 0 | 1) => GameState;
  rejects: boolean;
  detail: string;
  reached: (s: GameState) => number;
}

const CASES: Case[] = [
  {
    name: 'commandsApplied（成功救济）',
    build: (over) => poor((s) => (s.stats.commandsApplied = M - 1 + over)),
    rejects: false,
    detail: 'commandsApplied',
    reached: (s) => s.stats.commandsApplied,
  },
  {
    name: 'commandsRejected（救济业务越界的规则拒绝）',
    build: (over) => poor((s) => ((s.stats.recoveryClaims = M), (s.stats.commandsRejected = M - 1 + over))),
    rejects: true,
    detail: 'commandsRejected',
    reached: (s) => s.stats.commandsRejected,
  },
  {
    name: 'state.seq（成功救济）',
    build: (over) => poor((s) => (s.seq = M - 1 + over)),
    rejects: false,
    detail: 'seq',
    reached: (s) => s.seq,
  },
  {
    name: 'state.seq（规则拒绝）',
    build: (over) => poor((s) => ((s.stats.recoveryClaims = M), (s.seq = M - 1 + over))),
    rejects: true,
    detail: 'seq',
    reached: (s) => s.seq,
  },
];

describe('#121 共用记账容量 [生产 Game＋MemoryStorage，关闭断言]', () => {
  it.each(CASES)('$name：前态合法且救济资格成立', ({ build }) => {
    for (const over of [0, 1] as const) {
      const s = legal(build(over));
      expect(recoveryCheck(s, cfg)).toMatchObject({ eligible: true, grant: 70 });
    }
  });

  it.each(CASES)('$name：M−1 恰到 M 照常提交（成功或已记录拒绝），两槽有效、同 ID 重放', async ({ build, rejects, reached }) => {
    const start = legal(build(0));
    const { storage, locks, game, events } = await production(start, 'ctr-edge');
    const cmd = claim(game.nextMeta()!);
    const first = game.dispatchCommand(cmd);
    if (rejects) expect(first).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', recorded: true, replayed: false });
    else expect(first).toMatchObject({ ok: true, replayed: false });
    expect(reached(game.getState()!)).toBe(M);
    expect(events.map((e) => e.type)).toEqual([rejects ? 'CommandRejected' : 'RecoveryClaimed']);
    const writes = storage.writes;
    expect(game.dispatchCommand(cmd)).toMatchObject({ replayed: true });
    expect(storage.writes).toBe(writes);
    const after = game.getState()!;
    game.close();
    await settle();
    expect(expectSlotsValid(storage)).toEqual(after);
    const b = makeTab({ storage, locks, config: cfg, tabId: 'ctr-edge-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(b.dispatchCommand(cmd)).toMatchObject({ replayed: true });
    b.close();
  });

  it.each(CASES)('$name：计数在 M 时容量失败，未记录、未写、未发布，状态逐字不变；重载两槽有效', async ({ build, detail }) => {
    const start = legal(build(1));
    const { storage, locks, game, events } = await production(start, 'ctr-max');
    const writes = storage.writes;
    const cmd = claim(game.nextMeta()!);
    expect(game.dispatchCommand(cmd)).toEqual(EXHAUSTED_WITH(detail));
    // 未记录：同 ID 再试是新的容量检查，不冒称重放。
    expect(game.dispatchCommand(cmd)).toEqual(EXHAUSTED_WITH(detail));
    expect(game.getState()).toEqual(start);
    expect(events).toEqual([]);
    expect(storage.writes).toBe(writes);
    expect(game.status()).toMatchObject({ mode: 'writer', lastError: expect.stringContaining('当前操作无法提交，可导出原档') });
    expect(game.exportSave()).not.toBeNull();
    game.close();
    await settle();
    expect(expectSlotsValid(storage)).toEqual(start);
    const b = makeTab({ storage, locks, config: cfg, tabId: 'ctr-max-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(b.getState()).toEqual(start);
    b.close();
  });

  it('无关计数到 M 不挡安全路径：commandsRejected=M 时成功救济；commandsApplied=M 时规则拒绝照常记录', async () => {
    const a = await production(legal(poor((s) => (s.stats.commandsRejected = M))), 'ctr-unrelated-a');
    expect(a.game.dispatch({ type: 'ClaimRecovery' })).toMatchObject({ ok: true });
    expect(a.game.getState()!.stats.commandsRejected).toBe(M);
    a.game.close();
    await settle();
    expectSlotsValid(a.storage);

    const b = await production(legal(poor((s) => ((s.stats.commandsApplied = M), (s.stats.recoveryClaims = M)))), 'ctr-unrelated-b');
    expect(b.game.dispatch({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS', recorded: true });
    expect(b.game.getState()!.stats.commandsApplied).toBe(M);
    b.game.close();
    await settle();
    expectSlotsValid(b.storage);
  });
});

describe('#121 内部时钟与命令前结清 [生产 Game]', () => {
  it('seq=M：帧推进原子失败（不采纳、不保存），结清失败时新命令与新身份都不给；导出仍可用', async () => {
    let clock = 0;
    const start = legal(poor((s) => (s.seq = M)));
    const { storage, game, events } = await production(start, 'ctr-clock', () => clock);
    const writes = storage.writes;
    game.frame(0, true);
    clock = 1000;
    game.frame(1000, true);
    expect(game.getState()).toEqual(start);
    expect(game.flush()).toBe(true);
    expect(storage.writes).toBe(writes);
    expect(events).toEqual([]);
    expect(game.status().lastError).toContain('当前操作无法提交，可导出原档');
    clock = 2000;
    expect(game.nextMeta()).toBeNull();
    clock = 3000;
    expect(game.dispatch({ type: 'Noop' })).toMatchObject({ ok: false, reason: 'E_COUNTER_EXHAUSTED', recorded: false, replayed: false });
    expect(game.getState()).toEqual(start);
    expect(storage.writes).toBe(writes);
    expect(game.exportSave()).not.toBeNull();
    game.close();
    await settle();
    expect(expectSlotsValid(storage)).toEqual(start);
  });

  it('seq=M−1：帧推进恰到 M 并保存，两槽有效', async () => {
    let clock = 0;
    const { storage, game } = await production(legal(poor((s) => (s.seq = M - 1))), 'ctr-clock-edge', () => clock);
    game.frame(0, true);
    clock = 1000;
    game.frame(1000, true);
    expect(game.getState()!.seq).toBe(M);
    expect(game.flush()).toBe(true);
    game.close();
    await settle();
    expect(expectSlotsValid(storage).seq).toBe(M);
  });
});

describe('#121 身份分配耗尽 [生产 Game]', () => {
  it('lastCommandSeq=M−1：预分配的 M 可提交；之后不给身份，dispatch 返回未记录的容量失败', async () => {
    const { storage, game } = await production(legal(poor((s) => (s.lastCommandSeq = M - 1))), 'ctr-alloc');
    const meta = game.nextMeta()!;
    expect(meta.seq).toBe(M);
    expect(game.nextMeta()).toBeNull();
    expect(game.dispatchCommand(claim(meta))).toMatchObject({ ok: true });
    expect(game.getState()!.lastCommandSeq).toBe(M);
    const writes = storage.writes;
    const before = game.getState();
    expect(game.dispatch({ type: 'Noop' })).toEqual({ ok: false, reason: 'E_COUNTER_EXHAUSTED', recorded: false, replayed: false });
    expect(game.getState()).toBe(before);
    expect(storage.writes).toBe(writes);
    expect(game.dispatchCommand(claim(meta))).toMatchObject({ ok: true, replayed: true });
    game.close();
    await settle();
    expectSlotsValid(storage);
  });
});

describe('#121 耗尽后历史重放仍可读取 [生产 Game]', () => {
  it('seq／lastCommandSeq／commandsApplied／commandsRejected 全为 M：已记录成功与拒绝照常重放，不写不发布；帧推进后重放顺序不变', async () => {
    const store = createStore({ initial: newState(cfg, 'counters-121'), config: cfg });
    const okCmd: Command = { type: 'Noop', meta: store.nextMeta()! };
    const badCmd: Command = { type: 'SellFruit', fruitId: 'apple', qty: 9999, meta: store.nextMeta()! };
    expect(store.dispatch(okCmd)).toMatchObject({ ok: true });
    expect(store.dispatch(badCmd)).toMatchObject({ ok: false, recorded: true });
    const s = structuredClone(store.getState()) as GameState;
    s.seq = M;
    s.lastCommandSeq = M;
    s.stats = { ...s.stats, commandsApplied: M, commandsRejected: M };
    const start = legal(s);

    let clock = 0;
    const { storage, game, events } = await production(start, 'ctr-history', () => clock);
    const writes = storage.writes;
    game.frame(0, true);
    clock = 500;
    game.frame(500, true);
    clock = 900;
    expect(game.dispatchCommand(okCmd)).toEqual({ ok: true, state: start, events: [], replayed: true });
    expect(game.dispatchCommand(badCmd)).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT', replayed: true, recorded: true });
    expect(storage.writes).toBe(writes);
    expect(events).toEqual([]);
    expect(game.getState()).toEqual(start);
    // 新操作：结清先失败，不执行。
    expect(game.dispatch({ type: 'Noop' })).toMatchObject({ ok: false, reason: 'E_COUNTER_EXHAUSTED', recorded: false });
    game.close();
    await settle();
    expect(expectSlotsValid(storage)).toEqual(start);
  });
});
