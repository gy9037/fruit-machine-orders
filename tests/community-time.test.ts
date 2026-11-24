import { describe, expect, it } from 'vitest';
import { communityTime } from '../src/ui/format';

describe('社群剩余时间', () => {
  it('满 1 小时、不满 1 小时、不满 1 分钟各有一种说法', () => {
    expect(communityTime(11 * 3_600_000 + 58 * 60_000)).toBe('11 小时 58 分');
    expect(communityTime(12 * 3_600_000)).toBe('12 小时 0 分');
    expect(communityTime(58 * 60_000)).toBe('58 分');
    expect(communityTime(60_000)).toBe('1 分');
    expect(communityTime(59_000)).toBe('不到 1 分钟');
    expect(communityTime(0)).toBe('不到 1 分钟');
  });
});
