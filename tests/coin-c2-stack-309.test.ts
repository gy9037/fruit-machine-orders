// #309：67fda29 上的投币口轨迹与等待 x 是改叠放之前的基准。位置 0 每 10ms 的采样见 fixture。
import { describe, expect, it } from 'vitest';
import { c2CoinState, c2RenderedCoinState, c2WaitingX } from '../src/ui/coin-c2';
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
