import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRng, nextInt, nextUint32 } from '../src/domain';
import type { RngState } from '../src/domain';

function drawInts(rng: RngState, n: number, count: number): { values: number[]; rng: RngState } {
  const values: number[] = [];
  let current = rng;
  for (let i = 0; i < count; i++) {
    const d = nextInt(current, n);
    values.push(d.value);
    current = d.rng;
  }
  return { values, rng: current };
}

describe('sfc32 RNG', () => {
  it('固定种子产生固定序列（锁定抽取结果，修改即破坏性变更）', () => {
    const rng = createRng([20261019, 1, 2, 3]);
    const out: number[] = [];
    let r = rng;
    for (let i = 0; i < 5; i++) {
      const d = nextUint32(r);
      out.push(d.value);
      r = d.rng;
    }
    expect(out).toMatchInlineSnapshot(`
      [
        3380991339,
        1640388632,
        2441207561,
        1375379378,
        3581121389,
      ]
    `);
  });

  it('同种子两次运行结果一致，且不修改输入状态', () => {
    const rng = createRng([7, 8, 9, 10]);
    const before = JSON.stringify(rng);
    const a = drawInts(rng, 24, 100);
    const b = drawInts(rng, 24, 100);
    expect(a.values).toEqual(b.values);
    expect(a.rng).toEqual(b.rng);
    expect(JSON.stringify(rng)).toBe(before);
  });

  it('序列化后的状态继续抽取与未序列化一致', () => {
    const start = drawInts(createRng([1, 2, 3, 4]), 1000, 10).rng;
    const restored = JSON.parse(JSON.stringify(start)) as RngState;
    expect(drawInts(restored, 1000, 50).values).toEqual(drawInts(start, 1000, 50).values);
  });

  it('nextInt(n) 恒在 [0, n) 内且为整数', () => {
    fc.assert(
      fc.property(
        fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat()),
        fc.integer({ min: 1, max: 2 ** 32 }),
        (seed, n) => {
          const { values } = drawInts(createRng(seed), n, 20);
          return values.every((v) => Number.isInteger(v) && v >= 0 && v < n);
        },
      ),
    );
  });

  it('nextInt(n) 在拒绝区间外会重抽', () => {
    // n = 2^31 + 1 时 limit = 2^32 - (2^32 mod n) = n，约一半原始值被拒绝。
    const n = 2 ** 31 + 1;
    let rng = createRng([11, 22, 33, 44]);
    let rejected = 0;
    for (let i = 0; i < 200; i++) {
      const raw = nextUint32(rng);
      const picked = nextInt(rng, n);
      if (raw.value >= n) {
        rejected++;
        expect(picked.rng).not.toEqual(raw.rng);
      } else {
        expect(picked.value).toBe(raw.value);
      }
      rng = picked.rng;
    }
    expect(rejected).toBeGreaterThan(0);
  });

  it('nextInt 拒绝非法 n', () => {
    const rng = createRng([1, 1, 1, 1]);
    for (const n of [0, -1, 1.5, 2 ** 32 + 1, Number.NaN]) {
      expect(() => nextInt(rng, n)).toThrow(RangeError);
    }
  });
});
