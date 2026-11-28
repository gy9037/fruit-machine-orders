// #147 #148 #184：首抽结束（以及试启动之后）的回店卡片要贴着画外「返回店铺」。
// 旧落位把卡片夹进机台舞台安全区，1280×720 最短距离 117.17px，1440×900 为 54.56px。
import { describe, expect, it } from 'vitest';
import { fitGuideCardBeside } from '../src/ui/guide';
import type { GuideRect } from '../src/ui/guide';

const edge = (a: GuideRect, b: GuideRect): number => {
  const dx = Math.max(0, Math.max(a.left - (b.left + b.width), b.left - (a.left + a.width)));
  const dy = Math.max(0, Math.max(a.top - (b.top + b.height), b.top - (a.top + a.height)));
  return Math.hypot(dx, dy);
};

const overlaps = (a: GuideRect, b: GuideRect): boolean =>
  Math.min(a.left + a.width, b.left + b.width) > Math.max(a.left, b.left) &&
  Math.min(a.top + a.height, b.top + b.height) > Math.max(a.top, b.top);

/** 复现时量到的画外返回键与被舞台安全区夹住的卡片。 */
const back: GuideRect = { left: 12, top: 5.5, width: 78, height: 44 };

describe('#184 回店引导贴着顶部返回店铺', () => {
  it('舞台安全区旧落位：1280×720 为 117.17px，1440×900 为 54.56px', () => {
    const card720: GuideRect = { left: 206, top: 66, width: 352, height: 143.984375 };
    const card900: GuideRect = { left: 142, top: 66, width: 396, height: 143.984375 };
    expect(edge(card720, back)).toBeCloseTo(117.17, 1);
    expect(edge(card900, back)).toBeCloseTo(54.56, 1);
    expect(edge(card720, back)).toBeGreaterThan(16);
    expect(edge(card900, back)).toBeGreaterThan(16);
  });

  it('贴在返回键下沿，两种窗口的最短距离不超过 16，且不压按钮和右侧热点', () => {
    const toggle720: GuideRect = { left: 400, top: 72, width: 124, height: 10 };
    const fit720 = fitGuideCardBeside({
      cardW: 352,
      cardH: 144,
      viewport: { width: 1280, height: 720 },
      target: back,
      blockers: [toggle720, { left: 1168, top: 76, width: 100, height: 44 }],
    });
    const box720: GuideRect = { left: fit720.left, top: fit720.top, width: fit720.width, height: fit720.height };
    expect(fit720.ok).toBe(true);
    expect(fit720.distance).toBeLessThanOrEqual(16);
    expect(fit720.distance).toBeCloseTo(8, 5);
    expect(overlaps(box720, back)).toBe(false);
    expect(overlaps(box720, toggle720)).toBe(false);

    const toggle900: GuideRect = { left: 403, top: 77, width: 164, height: 13 };
    const fit900 = fitGuideCardBeside({
      cardW: 396,
      cardH: 144,
      viewport: { width: 1440, height: 900 },
      target: back,
      blockers: [toggle900],
    });
    const box900: GuideRect = { left: fit900.left, top: fit900.top, width: fit900.width, height: fit900.height };
    expect(fit900.ok).toBe(true);
    expect(fit900.distance).toBeLessThanOrEqual(16);
    expect(fit900.distance).toBeCloseTo(8, 5);
    expect(overlaps(box900, back)).toBe(false);
    expect(overlaps(box900, toggle900)).toBe(false);
    expect(box900.left + box900.width).toBeLessThanOrEqual(toggle900.left - 8 + 0.01);
  });
});
