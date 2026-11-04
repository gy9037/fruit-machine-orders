// C2 视觉 FIFO：只测表现层队列，不涉及投币到账、余额或机台分。
import { describe, expect, it } from 'vitest';
import { CoinQueue, COIN_C2_MAX_VISIBLE, COIN_C2_STEP_MS } from '../src/ui/coin-queue';

describe('C2 投币视觉队列', () => {
  it('按稳定事件 ID 去重，重复事件不增加计数', () => {
    const q = new CoinQueue();
    expect(q.enqueue('session:coins:1:100', 1, 0)).toBe(true);
    expect(q.enqueue('session:coins:1:100', 1, 0)).toBe(false);
    expect(q.snapshot().accepted).toBe(1);
    expect(q.snapshot().visible).toBe(1);
  });

  it('拒绝空 ID、非正数量与非有限时间', () => {
    const q = new CoinQueue();
    expect(() => q.enqueue('', 1, 0)).toThrow(TypeError);
    expect(() => q.enqueue('a', 0, 0)).toThrow(RangeError);
    expect(() => q.enqueue('a', 1.5, 0)).toThrow(RangeError);
    expect(() => q.enqueue('a', 1, Number.NaN)).toThrow(TypeError);
  });

  it('连续追加保持 FIFO，不替换已开始的批次', () => {
    const q = new CoinQueue();
    q.enqueue('a', 2, 0);
    q.enqueue('b', 1, 0);
    const visuals = q.visuals(0);
    expect(visuals.map((v) => v.id)).toEqual(['a', 'a', 'b']);
    expect(visuals.map((v) => v.slot)).toEqual([0, 1, 2]);
    expect(q.snapshot()).toMatchObject({ accepted: 3, visible: 3, pending: 0, completed: 0 });
  });

  it('同时最多绘制 8 枚，更多数量按整数排队', () => {
    const q = new CoinQueue();
    q.enqueue('burst', 20, 0);
    const snapshot = q.snapshot();
    expect(snapshot.visible).toBe(COIN_C2_MAX_VISIBLE);
    expect(snapshot.pending).toBe(12);
    expect(snapshot.accepted).toBe(20);
  });

  it('相邻释放严格错开 240ms，可见槽位不重复', () => {
    const q = new CoinQueue();
    q.enqueue('burst', 8, 0);
    const releases = q.visuals(0).map((v) => v.release).sort((a, b) => a - b);
    expect(releases).toHaveLength(8);
    for (let i = 1; i < releases.length; i++) expect(releases[i]! - releases[i - 1]!).toBe(COIN_C2_STEP_MS);
  });

  it('持续推进时数量守恒：accepted = completed + visible + pending', () => {
    const q = new CoinQueue();
    let accepted = 0;
    for (let n = 0; n < 24; n++) {
      if (q.enqueue(`e-${n}`, 1, n * 80)) accepted++;
    }
    expect(accepted).toBe(24);
    let peak = 0;
    for (let now = 0; now <= 40000; now += 40) {
      const snapshot = q.update(now);
      peak = Math.max(peak, snapshot.visible);
      expect(snapshot.accepted).toBe(snapshot.completed + snapshot.visible + snapshot.pending);
      expect(snapshot.visible).toBeLessThanOrEqual(COIN_C2_MAX_VISIBLE);
    }
    expect(peak).toBe(COIN_C2_MAX_VISIBLE);
    expect(q.snapshot()).toMatchObject({ accepted: 24, completed: 24, visible: 0, pending: 0, busy: false });
  });

  it('批量事件全部完成且没有丢失或重复', () => {
    const q = new CoinQueue();
    q.enqueue('many', 50, 0);
    for (let now = 0; now <= 60000; now += 100) q.update(now);
    expect(q.snapshot()).toMatchObject({ accepted: 50, completed: 50, visible: 0, pending: 0, busy: false });
  });

  it('clear 清空本次展示、去重表与计数，新展示可重新接收同 ID', () => {
    const q = new CoinQueue();
    q.enqueue('a', 2, 0);
    q.clear();
    expect(q.snapshot()).toEqual({ accepted: 0, completed: 0, pending: 0, visible: 0, busy: false });
    expect(q.enqueue('a', 1, 100)).toBe(true);
    expect(q.snapshot().accepted).toBe(1);
  });

  it('#218 FIFO等待位置连续，复用槽位不把新币插到最前', () => {
    const q = new CoinQueue();q.enqueue('burst', 20, 0);
    expect(q.visuals(250).map(v => v.queueIndex)).toEqual([0,1,2,3,4,5,6,7]);
    const middle=q.visuals(330);
    expect(middle[1]!.queueIndex).toBeCloseTo(.5);
    expect(middle[0]!.queueIndex).toBe(0);
    const recycled=q.visuals(1280);
    const last=recycled.at(-1)!;
    expect(last.slot).toBe(0);
    expect(last.queueIndex).toBeCloseTo(3.648);
    const waiting=recycled.filter(v=>v.release>1280);
    for(let i=1;i<waiting.length;i++)expect(waiting[i]!.queueIndex-waiting[i-1]!.queueIndex).toBeCloseTo(1);
  });

  it('#218 第11枚起缩短释放间隔，失败重置只影响新追加而不丢旧队列', () => {
    const q = new CoinQueue();q.enqueue('burst', 20, 0);
    const scheduled = new Map<number,number>();
    for(let time=0;time<8000;time+=20){
      for(const coin of q.visuals(time))scheduled.set(coin.release,coin.release);
      const s=q.snapshot();expect(s.accepted).toBe(s.pending+s.visible+s.completed);
    }
    const times=[...scheduled.keys()].sort((a,b)=>a-b);
    expect(times).toHaveLength(20);
    expect(times[9]!-times[8]!).toBe(240);
    expect(times[10]!-times[9]!).toBe(120);
    q.enqueue('new',2,9000);q.resetCadence();q.enqueue('after-failure',1,9010);
    expect(q.snapshot().accepted).toBe(23);
    const tail=q.visuals(9010);expect(tail[2]!.release-tail[1]!.release).toBe(240);
  });

  it('图片晚到时整体后移时间，首枚仍从放入阶段完整开始', () => {
    const q = new CoinQueue();
    q.enqueue('a', 1, 1000);
    expect(q.visuals(1300)[0]?.localMs).toBe(300);
    q.shift(500);
    const visual = q.visuals(1800)[0]!;
    expect(visual.localMs).toBe(300);
    expect(visual.release).toBe(1780);
  });
});
