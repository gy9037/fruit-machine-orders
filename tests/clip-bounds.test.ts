import { describe, expect, it } from 'vitest';
import { pathNumberBounds, scaledPathRect } from '../src/ui/clip-bounds';

describe('clip-path 外接矩形', () => {
  it('按成对数字取机台 path 的右缘', () => {
    const bounds = pathNumberBounds('M 983 87 L 1204 75 L 1273 105 L 1268 651 Z');
    expect(bounds).toEqual({ minX: 983, minY: 75, maxX: 1273, maxY: 651 });
  });

  it('用按钮可视宽度除以布局宽度换到页面坐标', () => {
    const bounds = pathNumberBounds('M 0 0 L 1273 651');
    const rect = scaledPathRect({ left: 218, top: 84, width: 844 }, 1586, bounds!);
    expect(rect).not.toBeNull();
    expect(rect!.right).toBeCloseTo(218 + 1273 * (844 / 1586), 5);
    expect(rect!.top).toBeCloseTo(84, 5);
  });
});
