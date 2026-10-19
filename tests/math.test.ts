import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bpRatio, createRng, pickWeighted, ratioLe, scaleFloor } from '../src/domain';

describe('整数工具', () => {
  it('scaleFloor 向下取整，等价于 floor(v×num/den)', () => {
    expect(scaleFloor(1000, bpRatio(8500))).toBe(850);
    expect(scaleFloor(333, bpRatio(11500))).toBe(382);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), fc.integer({ min: 0, max: 20000 }), (v, bp) => {
        const r = scaleFloor(v, bpRatio(bp));
        return Number.isSafeInteger(r) && r * 10000 <= v * bp && (r + 1) * 10000 > v * bp;
      }),
    );
  });

  it('scaleFloor 拒绝非整数与溢出', () => {
    expect(() => scaleFloor(1.5, bpRatio(1))).toThrow(RangeError);
    expect(() => scaleFloor(Number.MAX_SAFE_INTEGER, bpRatio(2))).toThrow(RangeError);
  });

  it('ratioLe 精确比较分数', () => {
    expect(ratioLe(bpRatio(9900), { num: 99, den: 100 })).toBe(true);
    expect(ratioLe(bpRatio(9901), { num: 99, den: 100 })).toBe(false);
  });
});

describe('pickWeighted', () => {
  it('只返回正权重下标；同种子同结果', () => {
    const weights = [0, 3, 0, 7];
    let rng = createRng([1, 2, 3, 4]);
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 10_000; i++) {
      const d = pickWeighted(rng, weights);
      counts[d.value]! += 1;
      rng = d.rng;
    }
    expect(counts[0]).toBe(0);
    expect(counts[2]).toBe(0);
    // 频率容差：3/10 ± 2%（固定种子，验证“按配置抽取”，不验证配置合理性）。
    expect(Math.abs(counts[1]! / 10_000 - 0.3)).toBeLessThan(0.02);
    expect(pickWeighted(createRng([5, 6, 7, 8]), weights)).toEqual(pickWeighted(createRng([5, 6, 7, 8]), weights));
  });

  it('拒绝负权重与零和', () => {
    const rng = createRng([1, 1, 1, 1]);
    expect(() => pickWeighted(rng, [1, -1])).toThrow(RangeError);
    expect(() => pickWeighted(rng, [0, 0])).toThrow(RangeError);
  });
});
