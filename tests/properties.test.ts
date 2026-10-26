// L3：随机命令序列（含重放、异参、过期、错会话、写入失败）下不变量保持；同种子同结果（docs/plan/06-tech.md §9）。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import type { DispatchResult } from '../src/app/store';
import { checkInvariants, checkTransition, COMMAND_TYPES, nextInt } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { Command, GameState } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const SESSION = 'prop-session';

/** 抽象动作：执行时再根据当前状态生成具体命令，便于覆盖重放与过期。 */
type Action =
  | { kind: 'new'; type: string; note: string; gap: number }
  | { kind: 'replay'; pick: number }
  | { kind: 'conflict'; pick: number }
  | { kind: 'stale'; back: number }
  | { kind: 'wrongSession' }
  | { kind: 'storageFail'; fail: boolean }
  | { kind: 'reload' };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('new' as const),
      type: fc.constantFrom(...COMMAND_TYPES, 'Bogus'),
      note: fc.string({ maxLength: 8 }),
      gap: fc.oneof({ weight: 5, arbitrary: fc.constant(1) }, { weight: 1, arbitrary: fc.integer({ min: 2, max: 4 }) }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('replay' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('conflict' as const), pick: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('stale' as const), back: fc.integer({ min: 0, max: 3 }) }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'wrongSession' as const }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('storageFail' as const), fail: fc.boolean() }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'reload' as const }) },
);

const seedArb = fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat());

function makeCommand(type: string, sessionId: string, seq: number, note: string): Command {
  const meta = { sessionId, seq };
  return (type === 'Debug' ? { type, meta, note } : { type, meta, orderId: note }) as unknown as Command;
}

interface RunOutput {
  final: GameState;
  results: DispatchResult[];
}

function run(seed: readonly [number, number, number, number], actions: readonly Action[]): RunOutput {
  const initial = createInitialState({ sessionId: SESSION, seed, config });
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, 'k');
  persist(initial);
  let store = createStore({ initial, config, persist, assertInvariants: true });
  const sent: Command[] = [];
  const results: DispatchResult[] = [];
  let lastSeq = 0;

  for (const action of actions) {
    const before = store.getState();
    let result: DispatchResult | null = null;
    switch (action.kind) {
      case 'new': {
        const cmd = makeCommand(action.type, SESSION, Math.max(lastSeq, before.lastCommandSeq) + action.gap, action.note);
        lastSeq = cmd.meta.seq;
        sent.push(cmd);
        result = store.dispatch(cmd);
        break;
      }
      case 'replay':
      case 'conflict': {
        const cmd = sent[action.pick % Math.max(1, sent.length)];
        if (cmd === undefined) break;
        const changed = action.kind === 'conflict' ? makeCommand('Debug', SESSION, cmd.meta.seq, `${JSON.stringify(cmd)}!`) : cmd;
        result = store.dispatch(changed);
        break;
      }
      case 'stale':
        result = store.dispatch(makeCommand('Noop', SESSION, Math.max(0, before.lastCommandSeq - action.back), ''));
        break;
      case 'wrongSession':
        result = store.dispatch(makeCommand('Noop', 'intruder', before.lastCommandSeq + 1, ''));
        break;
      case 'storageFail':
        storage.failWrites = action.fail;
        break;
      case 'reload': {
        // 模拟刷新：从最后一次成功写入的快照重建 Store。
        const restored = readSnapshot(storage, 'k') as GameState;
        expect(restored).toEqual(store.getState());
        store = createStore({ initial: restored, config, persist, assertInvariants: true });
        break;
      }
    }
    if (result !== null) results.push(result);

    const after = store.getState();
    expect(checkInvariants(after, config)).toEqual([]);
    expect(checkTransition(before, after)).toEqual([]);
    // 重放、异参、过期、错会话、写入失败都不改变状态。
    if (result !== null && (result.replayed || (!result.ok && !result.recorded))) expect(after).toEqual(before);
    // 已写入命令表的每条记录，重放都返回同一结论。
    if (result !== null && !result.replayed && (result.ok || result.recorded) && action.kind === 'new') {
      const cmd = sent[sent.length - 1];
      if (cmd !== undefined) {
        const again = store.dispatch(cmd);
        expect(again.replayed).toBe(true);
        expect(again.ok).toBe(result.ok);
        if (!again.ok && !result.ok) expect(again.reason).toBe(result.reason);
        expect(store.getState()).toBe(after);
      }
    }
  }
  return { final: store.getState(), results };
}

describe('属性测试：随机命令序列', () => {
  it('不变量、单调性与重放一致性始终成立', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { maxLength: 60 }), (seed, actions) => {
        run(seed, actions);
      }),
      { numRuns: 150 },
    );
  });

  it('同种子 + 同命令序列 → 同最终状态与同结果', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { maxLength: 40 }), (seed, actions) => {
        const a = run(seed, actions);
        const b = run(seed, actions);
        expect(a.final).toEqual(b.final);
        expect(a.results).toEqual(b.results);
      }),
      { numRuns: 60 },
    );
  });

  it('任一时刻序列化往返后继续执行，结果与不中断一致（含 RNG）', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { maxLength: 30 }), fc.array(actionArb, { maxLength: 30 }), (seed, head, tail) => {
        const straight = run(seed, [...head, ...tail]);
        const withReload = run(seed, [...head, { kind: 'reload' }, ...tail]);
        expect(withReload.final).toEqual(straight.final);
        expect(nextInt(withReload.final.rng, 24)).toEqual(nextInt(straight.final.rng, 24));
      }),
      { numRuns: 60 },
    );
  });

  it('GameState 任意时刻 JSON 往返深等', () => {
    fc.assert(
      fc.property(seedArb, fc.array(actionArb, { maxLength: 30 }), (seed, actions) => {
        const { final } = run(seed, actions);
        expect(JSON.parse(JSON.stringify(final))).toEqual(final);
      }),
      { numRuns: 50 },
    );
  });
});
