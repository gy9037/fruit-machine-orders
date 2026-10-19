import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, nextInt } from '../src/domain';
import type { GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { newState, noop, sampleConfig } from './helpers';

describe('GameState JSON 往返', () => {
  it('初始状态与执行命令后的状态均可无损往返', () => {
    let s = newState();
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    const r = apply(s, noop(s, 1), { config: sampleConfig() });
    if (!r.ok) throw new Error(r.reason);
    s = r.state;
    const restored = JSON.parse(JSON.stringify(s)) as GameState;
    expect(restored).toEqual(s);
    expect(checkInvariants(restored)).toEqual([]);
  });

  it('经内存存储读写后，RNG 继续抽取结果一致', () => {
    const s = newState();
    const storage = new MemoryStorage();
    expect(storage.write('fmo:test', JSON.stringify(s))).toEqual({ ok: true });
    const loaded = JSON.parse(storage.read('fmo:test') ?? 'null') as GameState;
    expect(nextInt(loaded.rng, 24)).toEqual(nextInt(s.rng, 24));
  });

  it('不变量能识别不可 JSON 往返的字段', () => {
    const s = newState() as GameState & { extra?: unknown };
    s.extra = undefined;
    expect(checkInvariants(s)).toContain('GameState 不能无损 JSON 往返');
  });

  it('不变量能识别冻结超过现金', () => {
    const s = newState();
    s.wallet.frozen = s.wallet.cash + 1;
    expect(checkInvariants(s)).toContain('wallet.frozen 不得超过 wallet.cash');
  });
});

describe('MemoryStorage', () => {
  it('支持读写删与写入失败模拟', () => {
    const storage = new MemoryStorage();
    expect(storage.read('k')).toBeNull();
    storage.write('k', 'v');
    expect(storage.read('k')).toBe('v');
    expect(storage.keys()).toEqual(['k']);
    storage.remove('k');
    expect(storage.read('k')).toBeNull();
    const failing = new MemoryStorage({ failWrites: true });
    expect(failing.write('k', 'v').ok).toBe(false);
    expect(failing.read('k')).toBeNull();
  });
});
