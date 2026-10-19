import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../src/app/store';
import { newState, noop, sampleConfig } from './helpers';

describe('Store 骨架', () => {
  it('提交成功才发布新状态', () => {
    const initial = newState();
    const store = createStore({ initial, config: sampleConfig() });
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.dispatch(noop(initial, 1)).ok).toBe(true);
    expect(store.getState().seq).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['rejected', 'E_PERSIST_REJECTED'],
    ['unknown', 'E_PERSIST_UNKNOWN'],
  ] as const)('持久化 %s 时保留旧状态且不通知', (outcome, reason) => {
    const initial = newState();
    const store = createStore({ initial, config: sampleConfig(), persist: () => outcome });
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.dispatch(noop(initial, 1))).toMatchObject({ ok: false, reason });
    expect(store.getState()).toBe(initial);
    expect(listener).not.toHaveBeenCalled();
  });

  it('领域拒绝不调用持久化', () => {
    const initial = newState();
    const persist = vi.fn(() => 'committed' as const);
    const store = createStore({ initial, config: sampleConfig(), persist });
    expect(store.dispatch(noop(initial, 0)).ok).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });

  it('延后保存：defer 命令只更新内存并标记待保存，flush 写入；失败保持 dirty', () => {
    const initial = newState();
    let outcome: 'committed' | 'rejected' = 'committed';
    const persist = vi.fn(() => outcome);
    const store = createStore({ initial, config: sampleConfig(), persist, persistPolicy: (cmd) => (cmd.type === 'Noop' ? 'defer' : 'now') });
    expect(store.flush()).toBeNull();
    expect(store.dispatch(noop(initial, 1)).ok).toBe(true);
    expect(persist).not.toHaveBeenCalled();
    expect(store.isDirty()).toBe(true);
    outcome = 'rejected';
    expect(store.flush()).toBe('rejected');
    expect(store.isDirty()).toBe(true);
    outcome = 'committed';
    expect(store.flush()).toBe('committed');
    expect(store.isDirty()).toBe(false);
    expect(persist).toHaveBeenLastCalledWith(store.getState());
  });

  it('立即保存的命令一并写入此前延后的进度并清除 dirty', () => {
    const initial = newState();
    const persist = vi.fn(() => 'committed' as const);
    const store = createStore({ initial, config: sampleConfig(), persist, persistPolicy: (cmd) => (cmd.type === 'Noop' ? 'defer' : 'now') });
    store.dispatch(noop(initial, 1));
    store.dispatch({ type: 'Debug', meta: { sessionId: initial.sessionId, seq: 2 }, note: 'x' });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(store.isDirty()).toBe(false);
  });
});
