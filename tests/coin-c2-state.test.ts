// C2 状态曲线：中段放入 → 贴槽推进 → 入口加速下落；只测几何/阶段，不触 DOM。
import { describe, expect, it } from 'vitest';
import { c2CoinState, c2RenderedCoinState, c2WaitingX } from '../src/ui/coin-c2';

describe('C2 硬币状态曲线', () => {
  it('#218等待币两叠并排、叠间不重叠，8枚留在托盘；队首仍在1000', () => {
    expect(c2WaitingX(0)).toBe(1000);
    const left = [1, 3, 5, 7].map(c2WaitingX), right = [2, 4, 6].map(c2WaitingX);
    expect(left).toEqual([1200, 1224, 1248, 1272]);
    expect(right).toEqual([1520, 1544, 1568]);
    const width = 394 * 470 / 1266;
    expect(Math.min(...right) - Math.max(...left)).toBeGreaterThan(width + 16);
    for (const x of [...left, ...right]) { expect(x - width / 2).toBeGreaterThan(370); expect(x + width / 2).toBeLessThan(1983); }
  });

  it('#218只改变等待层x，所有原投币动态帧/时间/下落参数保持逐点相同', () => {
    for (let slot = 0; slot < 8; slot++) for (let position = 0; position < 8; position++) {
      for (const ms of [0, 55, 219, 280 + slot * 240, 500 + slot * 240, 779 + slot * 240, 800 + slot * 240, 860 + slot * 240, 1279 + slot * 240]) {
        expect(c2RenderedCoinState(ms, slot, position)).toEqual(c2CoinState(ms, slot, position));
      }
      const original = c2CoinState(250, slot, position)!, waiting = c2RenderedCoinState(250, slot, position)!;
      expect({ ...waiting, x: original.x }).toEqual(original);
    }
  });

  it('#218放入到等待无横向跳帧，队列补位位置是连续的', () => {
    expect(c2RenderedCoinState(250, 3, 3, 220)).toEqual(c2CoinState(250, 3, 3));
    expect(c2RenderedCoinState(250, 3, 3, 320)!.x).toBe(c2WaitingX(3));
    for (let x = 0; x < 7; x += .01) expect(Math.abs(c2WaitingX(x + .01) - c2WaitingX(x))).toBeLessThan(6);
  });
  it('首帧在中段上方放入，随后落到槽内等待', () => {
    const start = c2CoinState(0, 0)!;
    expect(start.phase).toBe('中段放入');
    expect(start.x).toBe(1000);
    expect(start.y).toBe(238);
    const settled = c2CoinState(280, 0)!;
    expect(settled.phase).toBe('贴槽推进');
    expect(settled.x).toBe(1000);
    expect(settled.y).toBe(368);
  });

  it('推进到真实入口前保持在槽内，进入口沿后才下落', () => {
    const beforeMouth = c2CoinState(779, 0)!;
    expect(beforeMouth.phase).toBe('贴槽推进');
    expect(beforeMouth.falling).toBe(false);
    expect(beforeMouth.x).toBeGreaterThan(255);
    const mouth = c2CoinState(800, 0)!;
    expect(mouth.phase).toBe('进入口沿');
    expect(mouth.falling).toBe(false);
    const falling = c2CoinState(860, 0)!;
    expect(falling.phase).toBe('加速下落');
    expect(falling.falling).toBe(true);
    expect(falling.y).toBeGreaterThan(368);
  });

  it('单枚在 1280ms 结束；叠放槽位按 240ms 递进', () => {
    expect(c2CoinState(1279, 0)).not.toBeNull();
    expect(c2CoinState(1280, 0)).toBeNull();
    const first = c2CoinState(280, 0)!;
    const second = c2CoinState(280, 1)!;
    expect(second.release - first.release).toBe(240);
    expect(second.x - first.x).toBe(110);
    expect(second.y).toBe(first.y);
    expect(second.angle).toBe(first.angle);
  });

  it('#218 复用的动画槽位不决定排队位置；离开队首后的入槽曲线与单币一致', () => {
    const waiting = c2CoinState(250, 0, 4)!;
    expect(waiting.x).toBe(1440);
    expect(waiting.y).toBe(368);
    expect(waiting.angle).toBe(2);
    const reused = c2CoinState(280 + 7 * 240 + 350, 7, 0)!;
    const first = c2CoinState(280 + 350, 0, 0)!;
    expect(reused.x).toBe(first.x);
    expect(reused.y).toBe(first.y);
    expect(reused.angle).toBe(first.angle);
  });
});
