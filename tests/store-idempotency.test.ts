// L1／L5：命令身份与 Store 层幂等（docs/plan/06-tech.md §4.3；01-system §8.4）。
import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../src/app/store';
import type { Store } from '../src/app/store';
import { checkInvariants, paramsHash, PROCESSED_COMMANDS_CAP } from '../src/domain';
import type { Command, CommandMeta, GameState } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { newState, noop, sampleConfig } from './helpers';

const config = sampleConfig();
const KEY = 'fmo:test';

function setup(initial: GameState = newState()) {
  const storage = new MemoryStorage();
  const store = createStore({ initial, config, persist: snapshotPersister(storage, KEY), assertInvariants: true });
  return { storage, store };
}

const meta = (store: Store, seq: number): CommandMeta => ({ sessionId: store.getState().sessionId, seq });
const debug = (m: CommandMeta, note: string): Command => ({ type: 'Debug', meta: m, note });
const sellFruit = (m: CommandMeta, qty: number): Command => ({ type: 'SellFruit', meta: m, fruitId: 'apple', qty });

describe('paramsHash', () => {
  it('覆盖类型与规范化参数，与 meta 和键顺序无关', () => {
    const a = sellFruit({ sessionId: 's', seq: 1 }, 3);
    const b = { qty: 3, fruitId: 'apple', type: 'SellFruit', meta: { sessionId: 'x', seq: 9 } } as Command;
    expect(paramsHash(a)).toBe(paramsHash(b));
    expect(paramsHash(a)).not.toBe(paramsHash(sellFruit({ sessionId: 's', seq: 1 }, 4)));
    expect(paramsHash({ type: 'Noop', meta: a.meta })).not.toBe(paramsHash({ type: 'ClearBets', meta: a.meta }));
  });
});

describe('Store 幂等', () => {
  it('同 ID 同参数重放：返回当前状态、无事件、replayed，不重新执行也不持久化', () => {
    const { store, storage } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    const cmd = debug(meta(store, 1), 'a');
    expect(store.dispatch(cmd)).toMatchObject({ ok: true, replayed: false });
    const after = store.getState();
    const writes = storage.writes;

    const replay = store.dispatch(cmd);
    expect(replay).toEqual({ ok: true, state: after, events: [], replayed: true });
    expect(store.getState()).toBe(after);
    expect(storage.writes).toBe(writes);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('同 ID 异参拒绝，不改状态', () => {
    const { store } = setup();
    store.dispatch(debug(meta(store, 1), 'a'));
    const before = store.getState();
    expect(store.dispatch(debug(meta(store, 1), 'b'))).toMatchObject({
      ok: false,
      reason: 'E_COMMAND_ID_CONFLICT',
      recorded: false,
    });
    expect(store.dispatch({ type: 'Noop', meta: meta(store, 1) })).toMatchObject({ reason: 'E_COMMAND_ID_CONFLICT' });
    expect(store.getState()).toBe(before);
  });

  it('领域拒绝消耗序号并持久化记录；重试同 ID 返回同一拒绝，不重新校验', () => {
    const { store, storage } = setup();
    const cmd = sellFruit(meta(store, 1), 3);
    const first = store.dispatch(cmd);
    expect(first).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT', recorded: true, replayed: false });

    const s = store.getState();
    expect(s.lastCommandSeq).toBe(1);
    expect(s.seq).toBe(1);
    expect(s.stats).toMatchObject({ commandsApplied: 0, commandsRejected: 1 });
    expect(s.processedCommands).toEqual([
      {
        commandId: `${s.sessionId}:1`,
        type: 'SellFruit',
        seq: 1,
        paramsHash: paramsHash(cmd),
        resultCode: 'rejected',
        resultRef: null,
        rejectReason: 'E_INSUFFICIENT_FRUIT',
      },
    ]);
    expect(readSnapshot(storage, KEY)).toEqual(s);

    expect(store.dispatch(cmd)).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT', replayed: true, recorded: true });
    expect(store.getState()).toBe(s);
  });

  it('领域拒绝后用新 ID 合法再交易', () => {
    const { store } = setup();
    store.dispatch(sellFruit(meta(store, 1), 3));
    const r = store.dispatch(debug(meta(store, 2), 'ok'));
    expect(r).toMatchObject({ ok: true, replayed: false });
    expect(store.getState().lastCommandSeq).toBe(2);
    expect(store.getState().processedCommands.map((p) => p.resultCode)).toEqual(['rejected', 'ok']);
  });

  it('未定义的命令类型也作为规则拒绝记录', () => {
    const { store } = setup();
    const bogus = { type: 'Bogus', meta: meta(store, 1) } as unknown as Command;
    expect(store.dispatch(bogus)).toMatchObject({ reason: 'E_UNKNOWN_COMMAND', recorded: true });
    expect(store.getState().lastCommandSeq).toBe(1);
  });

  it.each<[string, Command['type']]>([
    ['DeliverOrder', 'DeliverOrder'],
    ['SellItem', 'SellItem'],
    ['AcceptOrder', 'AcceptOrder'],
    ['BuyBox', 'BuyBox'],
    ['InstallComponent', 'InstallComponent'],
    ['ClaimRecovery', 'ClaimRecovery'],
    ['Tick', 'Tick'],
  ])('T3—T5 未实现的 %s 返回 E_NOT_IMPLEMENTED', (_n, type) => {
    const { store } = setup();
    expect(store.dispatch({ type, meta: meta(store, 1) } as unknown as Command)).toMatchObject({ reason: 'E_NOT_IMPLEMENTED' });
  });

  it('跨 500 条淘汰后旧 ID 返回 E_EXPIRED_COMMAND，绝不重新执行', () => {
    const { store } = setup();
    const first = debug(meta(store, 1), 'first');
    store.dispatch(first);
    for (let seq = 2; seq <= PROCESSED_COMMANDS_CAP + 1; seq++) store.dispatch({ type: 'Noop', meta: meta(store, seq) });
    const s = store.getState();
    expect(s.processedCommands).toHaveLength(PROCESSED_COMMANDS_CAP);
    expect(s.processedCommands[0]?.seq).toBe(2);

    expect(store.dispatch(first)).toMatchObject({ ok: false, reason: 'E_EXPIRED_COMMAND', recorded: false });
    expect(store.dispatch(debug(meta(store, 1), 'changed'))).toMatchObject({ reason: 'E_EXPIRED_COMMAND' });
    expect(store.getState()).toBe(s);
    // 仍在表内的最旧一条可正常重放。
    expect(store.dispatch({ type: 'Noop', meta: meta(store, 2) })).toMatchObject({ ok: true, replayed: true });
  });

  it('从未执行过但 seq ≤ lastCommandSeq（跳号）也视为过期', () => {
    const { store } = setup();
    store.dispatch({ type: 'Noop', meta: meta(store, 5) });
    expect(store.dispatch({ type: 'Noop', meta: meta(store, 3) })).toMatchObject({ reason: 'E_EXPIRED_COMMAND' });
  });

  it('刷新后（从存储恢复）重试：成功与拒绝都返回原结果，新 ID 从 lastCommandSeq + 1 继续', () => {
    const { store, storage } = setup();
    const ok = debug(store.nextMeta(), 'saved');
    const bad = sellFruit(store.nextMeta(), 1);
    store.dispatch(ok);
    store.dispatch(bad);

    const restored = readSnapshot(storage, KEY) as GameState;
    expect(checkInvariants(restored, config)).toEqual([]);
    const reloaded = createStore({ initial: restored, config, persist: snapshotPersister(storage, KEY) });
    expect(reloaded.dispatch(ok)).toMatchObject({ ok: true, replayed: true, events: [] });
    expect(reloaded.dispatch(bad)).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FRUIT', replayed: true });
    expect(reloaded.getState()).toEqual(restored);

    const next = reloaded.nextMeta();
    expect(next).toEqual({ sessionId: restored.sessionId, seq: 3 });
    expect(reloaded.dispatch({ type: 'Noop', meta: next })).toMatchObject({ ok: true, replayed: false });
  });

  it('nextMeta 连续分配不重复', () => {
    const { store } = setup();
    expect([store.nextMeta().seq, store.nextMeta().seq]).toEqual([1, 2]);
  });

  it('sessionId 不匹配拒绝，不消耗序号', () => {
    const { store } = setup();
    expect(store.dispatch({ type: 'Noop', meta: { sessionId: 'other', seq: 1 } })).toMatchObject({
      reason: 'E_WRONG_SESSION',
      recorded: false,
    });
    expect(store.getState().lastCommandSeq).toBe(0);
  });
});

describe('Store 持久化提交点', () => {
  it('写入失败：成功命令与拒绝记录都不发布、不消耗序号；恢复后同 ID 可正常执行', () => {
    const initial = newState();
    const storage = new MemoryStorage({ failWrites: true });
    const store = createStore({ initial, config, persist: snapshotPersister(storage, KEY) });
    const listener = vi.fn();
    store.subscribe(listener);

    expect(store.dispatch(noop(initial, 1))).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(store.dispatch(sellFruit(meta(store, 1), 1))).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(store.getState()).toBe(initial);
    expect(listener).not.toHaveBeenCalled();
    expect(readSnapshot(storage, KEY)).toBeNull();

    storage.failWrites = false;
    expect(store.dispatch(noop(initial, 1))).toMatchObject({ ok: true, replayed: false });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('写入抛错视为结果未知，保留旧状态', () => {
    const initial = newState();
    const storage = new MemoryStorage({ throwOnWrite: true });
    const store = createStore({ initial, config, persist: snapshotPersister(storage, KEY) });
    expect(store.dispatch(noop(initial, 1))).toMatchObject({ ok: false, reason: 'E_PERSIST_UNKNOWN' });
    expect(store.getState()).toBe(initial);
  });

  it('身份拒绝不调用持久化', () => {
    const initial = newState();
    const persist = vi.fn(() => 'committed' as const);
    const store = createStore({ initial, config, persist });
    store.dispatch({ type: 'Noop', meta: { sessionId: initial.sessionId, seq: -1 } });
    store.dispatch({ type: 'Noop', meta: { sessionId: 'other', seq: 1 } });
    expect(persist).not.toHaveBeenCalled();
  });

  it('resultCode:unknown 的记录不当作成功或拒绝', () => {
    const s = newState();
    const cmd = noop(s, 1);
    const initial: GameState = {
      ...s,
      lastCommandSeq: 1,
      processedCommands: [
        {
          commandId: `${s.sessionId}:1`,
          type: 'Noop',
          seq: 1,
          paramsHash: paramsHash(cmd),
          resultCode: 'unknown',
          resultRef: null,
          rejectReason: null,
        },
      ],
    };
    const store = createStore({ initial, config });
    expect(store.dispatch(cmd)).toMatchObject({ ok: false, reason: 'E_RESULT_UNKNOWN', replayed: true });
  });
});
