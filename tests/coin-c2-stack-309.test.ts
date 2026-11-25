// #309：67fda29 上的投币口轨迹与等待 x 是改叠放之前的基准。位置 0 每 10ms 的采样见 fixture。
import { describe, expect, it } from 'vitest';
import { C2_WAITING_ROLL_GAP, c2CoinDrawOrder, c2CoinState, c2RenderedCoinState, c2WaitingX } from '../src/ui/coin-c2';
import type { CoinState } from '../src/ui/coin-c2';
import baseline from './fixtures/coin-c2-position0-67fda29.json';

describe('#309 改动前基准', () => {
  it('位置 0 在 0–2000ms 每 10ms 的 x/y/angle/phase/fall 与 67fda29 逐项相等', () => {
    expect(baseline.commit).toBe('67fda29dc9d738df8349eb11f00552609025d0d6');
    expect(baseline.rows.map((row) => row.ms)).toEqual(Array.from({ length: 201 }, (_, i) => i * 10));
    for (const row of baseline.rows) {
      const curve = c2CoinState(row.ms, 0, 0);
      const rendered = c2RenderedCoinState(row.ms, 0, 0);
      if (row.state === null || curve === null || rendered === null) {
        expect(row.state).toBeNull();
        expect(curve).toBeNull();
        expect(rendered).toBeNull();
        continue;
      }
      expect(rendered).toEqual(curve);
      expect({ x: curve.x, y: curve.y, angle: curve.angle, phase: curve.phase, fall: curve.fall }).toEqual(row.state);
    }
  });

  it('c2WaitingX(0..7) 与 67fda29 相等', () => {
    expect(baseline.waitingX).toEqual([1000, 1022, 1100, 1122, 1144, 1166, 1188, 1210]);
    expect(Array.from({ length: 8 }, (_, position) => c2WaitingX(position))).toEqual(baseline.waitingX);
  });
});

function rendered(ms: number, slot: number, position = slot): CoinState {
  const state = c2RenderedCoinState(ms, slot, position);
  if (state === null) throw new Error(`missing coin state ${ms}/${slot}/${position}`);
  return state;
}

/** 改前的绘制顺序：下落在下、落得越深越靠下；其余 position 大的先画。 */
function legacyDrawOrder(states: readonly CoinState[]): CoinState[] {
  return [...states].sort((a, b) => (a.falling !== b.falling ? (a.falling ? -1 : 1) : a.falling ? b.fall - a.fall : b.position - a.position));
}

describe('#309 最右侧等待卷', () => {
  it('静止后同高同角，卷间距等于 C2_WAITING_ROLL_GAP，起点和前两枚不动', () => {
    expect(C2_WAITING_ROLL_GAP).toBe(22);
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

  it('卷内越靠右越在上层，中段放入盖在整卷上；下落、队首、推进、口沿仍按原层次', () => {
    const fallDeep = rendered(1200, 0, 0);
    const fallShallow = rendered(900, 0, 0);
    const roll2 = rendered(250, 2, 2);
    const roll4 = rendered(250, 4, 4);
    const roll6 = rendered(250, 0, 6);
    const drop5 = rendered(100, 5, 5);
    const drop7 = rendered(50, 7, 7);
    const pos1 = rendered(250, 1, 1);
    const mouth = rendered(250, 0, 0);
    const push = rendered(400, 0, 0);
    const rim = rendered(820, 0, 0);
    expect(fallDeep.falling).toBe(true);
    expect(fallShallow.falling).toBe(true);
    expect(fallDeep.fall).toBeGreaterThan(fallShallow.fall);
    expect(roll2.phase).toBe('叠放等待');
    expect(roll6.phase).toBe('放稳');
    expect(roll6.position).toBe(6);
    expect(drop5.phase).toBe('中段放入');
    expect(drop5.y).toBe(c2CoinState(100, 5, 5)!.y);
    expect(drop5.angle).toBe(c2CoinState(100, 5, 5)!.angle);
    expect(drop5.x).toBe(c2WaitingX(5));
    expect(drop7.phase).toBe('中段放入');
    expect(pos1.position).toBe(1);
    expect(mouth.phase).toBe('放稳');
    expect(mouth.position).toBe(0);
    expect(push.phase).toBe('贴槽推进');
    expect(rim.phase).toBe('进入口沿');

    const names = new Map<CoinState, string>([
      [fallDeep, 'fallDeep'],
      [fallShallow, 'fallShallow'],
      [roll2, 'roll2'],
      [roll4, 'roll4'],
      [roll6, 'roll6'],
      [drop5, 'drop5'],
      [drop7, 'drop7'],
      [pos1, 'pos1'],
      [mouth, 'mouth'],
      [push, 'push'],
      [rim, 'rim'],
    ]);
    const input = [roll6, mouth, fallShallow, drop5, push, roll2, pos1, rim, drop7, fallDeep, roll4];
    const before = [...input];
    const order = c2CoinDrawOrder(input);
    expect(input).toEqual(before);
    expect(order.map((state) => names.get(state))).toEqual([
      'fallDeep', 'fallShallow', 'roll2', 'roll4', 'roll6', 'drop5', 'drop7', 'pos1', 'mouth', 'push', 'rim',
    ]);
  });

  it('没有等待卷时，下落、推进、口沿和队首的绘制顺序与改前相同', () => {
    const states = [
      rendered(250, 0, 0),
      rendered(400, 0, 0),
      rendered(820, 0, 0),
      rendered(250, 1, 1),
      rendered(100, 1, 1),
      rendered(1200, 0, 0),
      rendered(900, 0, 0),
    ];
    expect(states.map((state) => state.phase)).toEqual(['放稳', '贴槽推进', '进入口沿', '叠放等待', '中段放入', '加速下落', '加速下落']);
    expect(c2CoinDrawOrder(states)).toEqual(legacyDrawOrder(states));
  });
});
