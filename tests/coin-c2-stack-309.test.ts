// #309：绘制顺序可以改；状态曲线、等待 x 和队列节奏对照 67fda29 的全字段基准。
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CoinQueue } from '../src/ui/coin-queue';
import { C2_TOKEN_W, C2_WAITING_ROLL_GAP, c2CoinDrawOrder, c2CoinState, c2RenderedCoinState, c2WaitingX } from '../src/ui/coin-c2';
import type { CoinState } from '../src/ui/coin-c2';

const baseline = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/coin-c2-67fda29.json.gz', import.meta.url))).toString()) as {
  commit: string;
  msStep: number;
  msEnd: number;
  positions: number[];
  slots: number[];
  fields: Array<keyof CoinState>;
  waitingX: Array<[number, number]>;
  states: Record<string, unknown[][]>;
  queue: { sampleMs: number; burst8: Array<[number, Array<[number, number, number]>]> };
};

describe('#309 67fda29 全字段基准', () => {
  it('c2CoinState 全字段仍与 67fda29 逐项相等；c2RenderedCoinState 只有等待卷 x 改用新间距', () => {
    expect(baseline.commit).toBe('67fda29dc9d738df8349eb11f00552609025d0d6');
    expect(baseline.slots).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(baseline.positions).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 6.5, 7]);
    expect(baseline.fields).toEqual(['i', 'position', 'x', 'y', 'angle', 'phase', 'fall', 'falling', 'alpha', 'release', 'fallAt']);
    expect(baseline.states['curve:0:0']).toHaveLength(128);
    const releaseAt = baseline.fields.indexOf('release');
    for (const fn of ['curve', 'rendered'] as const) {
      for (const slot of baseline.slots) {
        for (const position of baseline.positions) {
          const rows = baseline.states[`${fn}:${slot}:${position}`];
          expect(rows).toBeDefined();
          for (let ms = 0; ms <= baseline.msEnd; ms += baseline.msStep) {
            const state = fn === 'curve' ? c2CoinState(ms, slot, position) : c2RenderedCoinState(ms, slot, position);
            const row = rows![ms / baseline.msStep];
            if (state === null || row === undefined) {
              expect(row).toBeUndefined();
              expect(state).toBeNull();
              continue;
            }
            const release = row[releaseAt] as number;
            // 本单唯一有意改变的值：position > 2 且还在等待时，渲染 x 用卷间距 11。其余字段、曲线和已推进的 x 仍对照 67fda29。
            const rollX = fn === 'rendered' && position > 2 && ms < release;
            baseline.fields.forEach((field, index) => {
              expect(field === 'x' && rollX ? state.x : state[field]).toEqual(field === 'x' && rollX ? rollWaitingX(position) : row[index]);
            });
          }
        }
      }
    }
  });

  it('c2WaitingX：0..2 含其间分数仍等于 67fda29；2 以上只改成卷间距 11 的 smooth 插值', () => {
    expect(C2_WAITING_ROLL_GAP).toBe(11);
    expect(baseline.waitingX.map(([position]) => position)).toEqual(Array.from({ length: 29 }, (_, i) => i / 4));
    for (const [position, baselineX] of baseline.waitingX) {
      if (position <= 2) expect(c2WaitingX(position)).toBe(baselineX);
      else {
        // 本单唯一有意改变的值。起点仍是 1100，插值仍是原来的 smooth，只把卷间距从 22 改成 C2_WAITING_ROLL_GAP。
        expect(c2WaitingX(position)).toBe(rollWaitingX(position));
        expect(c2WaitingX(position)).not.toBe(baselineX);
      }
    }
    expect([c2WaitingX(0), c2WaitingX(1), c2WaitingX(2)]).toEqual([1000, 1022, 1100]);
  });

  it('一次入队 8 枚时，每 10ms 的 slot、position、localMs 与 67fda29 相等', () => {
    expect(baseline.queue.sampleMs).toBe(10);
    const queue = new CoinQueue();
    queue.enqueue('burst', 8, 0);
    expect(baseline.queue.burst8.length).toBeGreaterThan(200);
    for (const [now, visuals] of baseline.queue.burst8) {
      expect(queue.visuals(now).map((visual) => [visual.slot, visual.position, visual.localMs])).toEqual(visuals);
    }
    expect(queue.snapshot()).toMatchObject({ accepted: 8, completed: 8, pending: 0, visible: 0, busy: false });
  });
});

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** 等待卷 x：rank < 2 仍是 1000 + rank * 22；rank ≥ 2 是 1100 + (rank - 2) * 卷间距，中间沿用原来的 smooth。 */
function rollWaitingX(position: number): number {
  const at = (rank: number) => rank < 2 ? 1000 + rank * 22 : 1100 + (rank - 2) * C2_WAITING_ROLL_GAP;
  const rank = Math.max(0, Math.min(7, position));
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return at(low) + (at(high) - at(low)) * smooth(rank - low);
}

function fixtureRendered(slot: number, position: number, localMs: number): CoinState {
  const row = baseline.states[`rendered:${slot}:${position}`]?.[localMs / baseline.msStep];
  if (row === undefined) throw new Error(`fixture missing rendered:${slot}:${position} @ ${localMs}`);
  const state = {} as CoinState;
  baseline.fields.forEach((field, index) => {
    (state as unknown as Record<string, unknown>)[field] = row[index];
  });
  return state;
}

function rendered(ms: number, slot: number, position = slot): CoinState {
  const state = c2RenderedCoinState(ms, slot, position);
  if (state === null) throw new Error(`missing coin state ${ms}/${slot}/${position}`);
  return state;
}

interface TaggedCoin extends CoinState {
  key: string;
}

/** 两帧币心距都小于币宽时，绘制先后不能反。间距跨过币宽的那一步不再算明显重叠。 */
function overlappingFlips(step: number, events: ReadonlyArray<{ at: number; id: string; count: number }>): string[] {
  const queue = new CoinQueue();
  let event = 0;
  let prev: Map<string, { x: number; rank: number }> | null = null;
  const flips: string[] = [];
  for (let now = 0; now <= 8000; now += step) {
    while (event < events.length && events[event]!.at === now) {
      const next = events[event]!;
      queue.enqueue(next.id, next.count, now);
      event++;
    }
    const tagged: TaggedCoin[] = queue.visuals(now).flatMap((visual) => {
      const state = c2RenderedCoinState(visual.localMs, visual.slot, visual.position);
      return state === null ? [] : [{ ...state, key: `${visual.slot}:${visual.born}` }];
    });
    const order = c2CoinDrawOrder(tagged) as TaggedCoin[];
    const rank = new Map(order.map((state, index) => [state.key, { x: state.x, rank: index }]));
    if (prev !== null) {
      for (const [keyA, currA] of rank) {
        for (const [keyB, currB] of rank) {
          if (keyA >= keyB) continue;
          const prevA = prev.get(keyA);
          const prevB = prev.get(keyB);
          if (prevA === undefined || prevB === undefined) continue;
          const gapPrev = Math.abs(prevA.x - prevB.x);
          const gapCurr = Math.abs(currA.x - currB.x);
          if (gapPrev >= C2_TOKEN_W || gapCurr >= C2_TOKEN_W) continue;
          const before = prevA.rank - prevB.rank;
          const after = currA.rank - currB.rank;
          if (before === 0 || after === 0 || before * after > 0) continue;
          flips.push(`${now}ms ${keyA} / ${keyB} gap ${gapPrev.toFixed(2)}→${gapCurr.toFixed(2)}`);
        }
      }
    }
    prev = rank;
    if (event >= events.length && !queue.snapshot().busy) break;
  }
  return flips;
}

function queueStates(now: number, events: ReadonlyArray<{ at: number; id: string; count: number }>): TaggedCoin[] {
  const queue = new CoinQueue();
  for (const event of events) queue.enqueue(event.id, event.count, event.at);
  return queue.visuals(now).flatMap((visual) => {
    const state = c2RenderedCoinState(visual.localMs, visual.slot, visual.position);
    return state === null ? [] : [{ ...state, key: `${visual.slot}:${visual.born}` }];
  });
}

/** 重叠的未下落币必须 x 大的更靠后；下落币在所有未下落币之下，落得越深越靠前。 */
function expectOverlapStack(states: readonly CoinState[]): void {
  const order = c2CoinDrawOrder(states);
  const falling = order.filter((state) => state.falling);
  const resting = order.filter((state) => !state.falling);
  expect(order.slice(0, falling.length)).toEqual(falling);
  const falls = [...falling].sort((a, b) => b.fall - a.fall || a.x - b.x);
  expect(falling).toEqual(falls);
  for (const left of resting) {
    for (const right of resting) {
      if (left === right || left.x >= right.x) continue;
      if (right.x - left.x >= C2_TOKEN_W) continue;
      expect(order.indexOf(left)).toBeLessThan(order.indexOf(right));
    }
  }
}

describe('#309 最右侧等待卷', () => {
  it('静止后同高同角，卷间距等于 C2_WAITING_ROLL_GAP，起点和前两枚不动', () => {
    expect(C2_WAITING_ROLL_GAP).toBe(11);
    expect(c2WaitingX(0)).toBe(1000);
    expect(c2WaitingX(1)).toBe(1022);
    expect(c2WaitingX(2)).toBe(1100);
    const roll: CoinState[] = [];
    for (let position = 2; position <= 7; position++) {
      const state = rendered(250, position, position);
      expect(state.phase).toBe('叠放等待');
      expect(state.y).toBe(368);
      expect(state.angle).toBe(2);
      expect(state.x).toBe(1100 + (position - 2) * C2_WAITING_ROLL_GAP);
      roll.push(state);
    }
    for (let i = 1; i < roll.length; i++) {
      expect(roll[i]!.y).toBe(roll[0]!.y);
      expect(roll[i]!.angle).toBe(roll[0]!.angle);
      expect(roll[i]!.x - roll[i - 1]!.x).toBe(C2_WAITING_ROLL_GAP);
    }
    const reusedSlot = rendered(250, 0, 6);
    expect(reusedSlot.phase).toBe('放稳');
    expect(reusedSlot.y).toBe(368);
    expect(reusedSlot.angle).toBe(2);
    expect(reusedSlot.x).toBe(c2WaitingX(6));
  });

  it('#309 用户确认（2026-11-26）：前两枚 position 1 在 position 0 之后绘制，与 67fda29 相反', () => {
    // 67fda29 是 position 0 在上。用户确认前两枚也按改后的右压左，这是有意改变。
    // 旧顺序从基准 fixture 的 position 读出（未下落币 position 大的先画），新顺序必须等于它的反转。
    for (const now of [0, 250, 280]) {
      const frame = baseline.queue.burst8.find(([time]) => time === now);
      expect(frame).toBeDefined();
      const states = frame![1]
        .filter(([, position]) => position === 0 || position === 1)
        .map(([slot, position, localMs]) => fixtureRendered(slot, position, localMs));
      expect(states.map((state) => state.falling)).toEqual([false, false]);
      const legacy = [...states].sort((a, b) => b.position - a.position).map((state) => state.position);
      const current = c2CoinDrawOrder(states).map((state) => state.position);
      expect(legacy).toEqual([1, 0]);
      expect(current).toEqual([...legacy].reverse());
    }
    const pushing = baseline.queue.burst8.find(([time]) => time === 280)![1]
      .filter(([, position]) => position === 0 || position === 1)
      .map(([slot, position, localMs]) => fixtureRendered(slot, position, localMs));
    expect(pushing.find((state) => state.position === 0)?.phase).toBe('贴槽推进');
    expect(pushing.find((state) => state.position === 1)?.phase).toBe('叠放等待');
  });

  it('重叠时按 x 叠放：卷内和中段放入都是越靠右越在上层，下落币仍在最下面', () => {
    const drop = rendered(100, 5, 5);
    expect(drop.phase).toBe('中段放入');
    expect(drop.y).toBe(c2CoinState(100, 5, 5)!.y);
    expect(drop.angle).toBe(c2CoinState(100, 5, 5)!.angle);
    expect(drop.x).toBe(c2WaitingX(5));
    const mixed = [
      rendered(1200, 0, 0), rendered(900, 0, 0), rendered(250, 2, 2), rendered(250, 4, 4),
      rendered(250, 0, 6), drop, rendered(50, 7, 7), rendered(250, 1, 1), rendered(250, 0, 0),
      rendered(400, 0, 0), rendered(820, 0, 0),
    ];
    const before = [...mixed];
    expectOverlapStack(mixed);
    expect(c2CoinDrawOrder(mixed)).toEqual(expect.arrayContaining(mixed));
    expect(mixed).toEqual(before);
    const waiting = queueStates(250, [{ at: 0, id: 'burst', count: 8 }]);
    expect(waiting.map((state) => state.phase).every((phase) => phase === '放稳' || phase === '叠放等待')).toBe(true);
    expectOverlapStack(waiting);
    expect(c2CoinDrawOrder(waiting).map((state) => state.x)).toEqual([...waiting].map((state) => state.x).sort((a, b) => a - b));
  });

  it('一次入队 8 枚，每 1ms 走完：币心距小于币宽时绘制先后不翻转', () => {
    expect(overlappingFlips(1, [{ at: 0, id: 'burst', count: 8 }])).toEqual([]);
  });

  it('每 60ms 入队一枚共 8 枚，每 1ms 走完：币心距小于币宽时绘制先后不翻转', () => {
    expect(overlappingFlips(1, Array.from({ length: 8 }, (_, i) => ({ at: i * 60, id: `c${i}`, count: 1 })))).toEqual([]);
  });

  it('position 刚低于 2 时卷最左仍压在后一枚下面，拉开到一个币宽之后才换到上面', () => {
    const events = [{ at: 0, id: 'burst', count: 8 }];
    const ranks = (now: number): { left: number; right: number; gap: number } => {
      const states = queueStates(now, events);
      const order = c2CoinDrawOrder(states) as TaggedCoin[];
      const left = states.find((state) => state.key.startsWith('2:'));
      const right = states.find((state) => state.key.startsWith('3:'));
      if (left === undefined || right === undefined) throw new Error(`missing pair at ${now}`);
      return {
        left: order.indexOf(left),
        right: order.indexOf(right),
        gap: Math.abs(left.x - right.x),
      };
    };
    const at280 = ranks(280);
    const at281 = ranks(281);
    expect(at280.gap).toBeLessThan(C2_TOKEN_W);
    expect(at281.gap).toBeLessThan(C2_TOKEN_W);
    expect(at280.left).toBeLessThan(at280.right);
    expect(at281.left).toBeLessThan(at281.right);
    let swapped = false;
    for (let now = 282; now <= 4000; now++) {
      const pair = ranks(now);
      if (pair.gap < C2_TOKEN_W) {
        expect(pair.left).toBeLessThan(pair.right);
        continue;
      }
      expect(pair.left).toBeGreaterThan(pair.right);
      swapped = true;
      break;
    }
    expect(swapped).toBe(true);
  });
});
