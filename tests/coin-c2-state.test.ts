// C2 状态曲线：中段放入 → 贴槽推进 → 入口加速下落；只测几何/阶段，不触 DOM。
import { describe, expect, it } from 'vitest';
import { c2CoinState } from '../src/ui/coin-c2';

describe('C2 硬币状态曲线', () => {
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
    expect(second.x - first.x).toBe(56);
  });

  it('#218 等待币同高度同朝向，显示次序不取决于复用槽位', () => {
    const a=c2CoinState(250,7,0)!,b=c2CoinState(250,0,1)!;
    expect(a.y).toBe(b.y);expect(a.angle).toBe(b.angle);
    expect(b.x-a.x).toBe(56);
  });
});
