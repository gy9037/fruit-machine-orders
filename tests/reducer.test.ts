import { describe, expect, it } from 'vitest';
import { apply, checkInvariants } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import { newState, noop, sampleConfig } from './helpers';

const config = sampleConfig();
const ctx = { config };

function run(state: GameState, cmds: Command[]): GameState {
  return cmds.reduce((s, cmd) => {
    const r = apply(s, cmd, ctx);
    if (!r.ok) throw new Error(r.reason);
    return r.state;
  }, state);
}

describe('apply', () => {
  it('初始状态满足不变量，资金来自配置 START_CASH', () => {
    const s = newState();
    expect(checkInvariants(s)).toEqual([]);
    expect(s.wallet.cash).toBe(config.startingState.cash);
    expect(s.configId).toBe('m1@m1-economy-6');
  });

  it('Noop 被接受：推进序号、记录命令表，不改原状态', () => {
    const s = newState();
    const before = structuredClone(s);
    const r = apply(s, noop(s, 1), ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.seq).toBe(1);
    expect(r.state.lastCommandSeq).toBe(1);
    expect(r.state.processedCommands).toHaveLength(1);
    expect(r.state.processedCommands[0]?.commandId).toBe('test-session:1');
    expect(r.events).toEqual([{ type: 'NoopApplied', seq: 1 }]);
    expect(checkInvariants(r.state)).toEqual([]);
    expect(s).toEqual(before);
  });

  it('Debug 标记 debugTainted', () => {
    const s = newState();
    const r = apply(s, { type: 'Debug', meta: { sessionId: s.sessionId, seq: 1 }, note: 'x' }, ctx);
    expect(r.ok && r.state.flags.debugTainted).toBe(true);
  });

  it.each<[string, (s: GameState) => Command, string]>([
    ['错误 sessionId', (s) => ({ type: 'Noop', meta: { sessionId: 'other', seq: 1 } }), 'E_WRONG_SESSION'],
    ['负序号', (s) => noop(s, -1), 'E_INVALID_SEQ'],
    ['非整数序号', (s) => noop(s, 1.5), 'E_INVALID_SEQ'],
    ['已用序号', (s) => noop(s, 0), 'E_EXPIRED_COMMAND'],
    ['未知命令', (s) => ({ type: 'Bogus', meta: { sessionId: s.sessionId, seq: 1 } }) as unknown as Command, 'E_UNKNOWN_COMMAND'],
  ])('拒绝：%s，且不修改状态', (_name, make, reason) => {
    const s = newState();
    const before = JSON.stringify(s);
    const r = apply(s, make(s), ctx);
    expect(r).toMatchObject({ ok: false, reason });
    expect(JSON.stringify(s)).toBe(before);
  });

  it('重复提交同一序号被拒绝，状态保持接受后的样子', () => {
    const s1 = run(newState(), [noop(newState(), 1)]);
    const r = apply(s1, noop(s1, 1), ctx);
    expect(r).toMatchObject({ ok: false, reason: 'E_EXPIRED_COMMAND' });
    expect(s1.seq).toBe(1);
  });

  it('固定种子 + 同命令序列 → 结果一致', () => {
    const cmds = (s: GameState): Command[] => [
      noop(s, 1),
      { type: 'Debug', meta: { sessionId: s.sessionId, seq: 2 }, note: 'a' },
      noop(s, 5),
    ];
    const a = run(newState(), cmds(newState()));
    const b = run(newState(), cmds(newState()));
    expect(a).toEqual(b);
  });

  it('processedCommands 截断到 500 条', () => {
    let s = newState();
    for (let seq = 1; seq <= 510; seq++) {
      const r = apply(s, noop(s, seq), ctx);
      if (!r.ok) throw new Error(r.reason);
      s = r.state;
    }
    expect(s.processedCommands).toHaveLength(500);
    expect(s.processedCommands[0]?.seq).toBe(11);
    expect(checkInvariants(s)).toEqual([]);
  });
});
