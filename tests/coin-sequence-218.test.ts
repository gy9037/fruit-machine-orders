// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoinFeeder } from '../src/ui/coin-feeder';
import { c2RenderedCoinState } from '../src/ui/coin-c2';
import { CoinQueue, COIN_C2_FAST_STEP_MS, COIN_C2_MAX_VISIBLE, COIN_C2_STEP_MS, COIN_SEQUENCE_GAP_MS } from '../src/ui/coin-queue';

describe('#218 成功事件 FIFO 与连续序列', () => {
  it('混合12/6ms组、槽复用及补位中途入列：真实等待图相邻始终紧叠', () => {
    const q = new CoinQueue(); q.enqueue('burst', 40, 0);
    let recycled = false;
    for (let now = 0; now < 14000; now += 20) {
      if (now === 1320) q.enqueue('during-reflow', 2, now);
      const waiting = q.visuals(now).filter(c => now >= c.born + 220 && now < c.release);
      const xs=waiting.map(c=>c2RenderedCoinState(c.localMs,c.slot,c.position)!.x).sort((a,b)=>a-b);
      for (let n=1;n<xs.length;n++) expect(xs[n]!-xs[n-1]!).toBeLessThan(80);
      recycled ||= q.visuals(now).some(c => c.born > 0 && c.slot === 0);
    }
    expect(recycled).toBe(true); expect(q.snapshot().completed).toBe(42);
  });

  it('失败复位不清已成功队列，同组第11枚按12ms原速追加', () => {
    const q = new CoinQueue(); q.enqueue('first-ten', 10, 0); q.resetSequence(); q.enqueue('after-failure', 1, 1);
    expect(q.snapshot().accepted).toBe(11);
    const releases = new Set<number>();
    for (let now = 1; now < 10000; now += 20) for (const c of q.visuals(now)) releases.add(c.release);
    const times = [...releases].sort((a,b) => a-b);
    expect(times).toHaveLength(11); expect(times[10]! - times[9]!).toBe(COIN_C2_STEP_MS); expect(q.snapshot().completed).toBe(11);
  });
  it('批量与快点逐枚前10币组内12ms、第11币6ms；组间等待完整收尾，计数守恒', () => {
    for (const batch of [true, false]) {
      const q = new CoinQueue();
      if (batch) q.enqueue('batch', 30, 0);
      else for (let n = 0; n < 30; n++) q.enqueue(`click-${n}`, 1, n * 10);
      const releases = new Set<number>();
      const ids: string[] = [];
      const slots: number[] = [];
      for (let now = 300; now <= 20000; now += 20) {
        for (const coin of q.visuals(now)) {
          if (!releases.has(coin.release)) { ids.push(coin.id); slots.push(coin.slot); }
          releases.add(coin.release);
          expect(coin.position).toBeGreaterThanOrEqual(0);
          expect(coin.position).toBeLessThan(COIN_C2_MAX_VISIBLE);
        }
        const s = q.snapshot();
        expect(s.accepted).toBe(s.completed + s.pending + s.visible);
      }
      const times = [...releases].sort((a, b) => a - b);
      expect(times).toHaveLength(30);
      for (let n=1;n<times.length;n++) {
        if (slots[n]!==0) expect(times[n]!-times[n-1]!).toBe(n>=10?COIN_C2_FAST_STEP_MS:COIN_C2_STEP_MS);
        else expect(times[n]!).toBeGreaterThanOrEqual(times[n-1]!+1280);
      }
      expect(times[10]!-times[9]!).toBe(COIN_C2_FAST_STEP_MS);
      if (!batch) expect(ids).toEqual(Array.from({ length: 30 }, (_, n) => `click-${n}`));
      expect(q.snapshot()).toMatchObject({ accepted: 30, completed: 30, pending: 0, visible: 0 });
    }
  });

  it('第9枚必须等整组结束后复用低编号槽；不会在旧组入槽时冒出新散币', () => {
    const q=new CoinQueue(); q.enqueue('first',8,0); q.enqueue('next',1,100);
    expect(q.snapshot()).toMatchObject({visible:8,pending:1});
    expect(q.visuals(1280).map(c=>c.id)).not.toContain('next');
    expect(q.visuals(1363).map(c=>c.id)).not.toContain('next');
    const next=q.visuals(1364); expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({id:'next',slot:0,position:0,born:1364,release:1644,localMs:0});
    expect(q.snapshot()).toMatchObject({completed:8,visible:1,pending:0});
  });

  it('重复事件不会突破十币阈值，停顿超过800ms后恢复原速', () => {
    const q = new CoinQueue();
    q.enqueue('first', 9, 0);
    expect(q.enqueue('first', 9, 10)).toBe(false);
    q.enqueue('tenth', 1, 20);
    const observed = new Map<string, number>();
    for (let now = 0; now < 10000; now += 20) {
      for (const c of q.visuals(now)) observed.set(`${c.id}:${c.release}`, c.release);
    }
    const times = [...observed.values()].sort((a, b) => a - b);
    expect(times).toHaveLength(10);
    expect(times[9]! - times[8]!).toBe(COIN_C2_STEP_MS);
    q.enqueue('new-1', 1, 11000);
    q.enqueue('new-2', 1, 11001);
    const fresh = q.visuals(11001);
    expect(fresh[1]!.release - fresh[0]!.release).toBe(COIN_C2_STEP_MS);
  });
});

let feeders: CoinFeeder[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => {
  for (const feeder of feeders) feeder.dispose();
  feeders = [];
  document.body.replaceChildren();
  vi.useRealTimers();
});

function fixture(reducedMotion = false, limit = Infinity) {
  const root = document.createElement('div');
  root.innerHTML = '<button data-action="credit-one">投币</button><div data-coin-fx></div><p data-coin-receipt></p>';
  document.body.append(root);
  let successful = 0;
  let reject = false;
  const feeder = new CoinFeeder({
    root, now: () => Date.now(), reducedMotion: () => reducedMotion,
    allowed: () => successful < limit,
    insert: () => { if (reject) { reject = false; return false; } successful++; return true; },
  });
  feeders.push(feeder);
  root.addEventListener('click', () => feeder.click());
  const button = root.querySelector('button')!;
  const pointer = (type: string) => button.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse' }));
  return { root, feeder, pointer, rejectNext: () => { reject = true; }, successful: () => successful, release: () => {
    pointer('pointerup');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  } };
}

describe('#218 长按与缺图回退', () => {
  it('10次成功→拒绝一次→短间隔再投，从原速重新开始，旧币仍完整收尾', () => {
    const h = fixture();
    for (let n = 0; n < 10; n++) h.feeder.click();
    h.rejectNext(); h.feeder.click(); expect(h.successful()).toBe(10);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(10);
    h.pointer('pointerdown'); vi.advanceTimersByTime(400); expect(h.successful()).toBe(11);
    vi.advanceTimersByTime(179); expect(h.successful()).toBe(11);
    vi.advanceTimersByTime(1); expect(h.successful()).toBe(12); h.release();
    vi.advanceTimersByTime(10000); expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
  });
  it('第10次成功后，下一枚等待90ms；松开合成click不多投，停顿后恢复180ms', () => {
    const h = fixture();
    h.pointer('pointerdown');
    vi.advanceTimersByTime(2019); expect(h.successful()).toBe(9);
    vi.advanceTimersByTime(1); expect(h.successful()).toBe(10);
    vi.advanceTimersByTime(89); expect(h.successful()).toBe(10);
    vi.advanceTimersByTime(1); expect(h.successful()).toBe(11);
    h.release();
    vi.advanceTimersByTime(COIN_SEQUENCE_GAP_MS + 1); expect(h.successful()).toBe(11);
    h.pointer('pointerdown');
    vi.advanceTimersByTime(400); expect(h.successful()).toBe(12);
    vi.advanceTimersByTime(179); expect(h.successful()).toBe(12);
    vi.advanceTimersByTime(1); expect(h.successful()).toBe(13);
    h.release();
  });

  it('快点和长按共用成功序列；额度不足后停止，动画不生成交易', () => {
    const h = fixture(false, 12);
    for (let n = 0; n < 10; n++) { h.feeder.click(); vi.advanceTimersByTime(20); }
    h.pointer('pointerdown');
    vi.advanceTimersByTime(400); expect(h.successful()).toBe(11);
    vi.advanceTimersByTime(90); expect(h.successful()).toBe(12);
    vi.advanceTimersByTime(10000); expect(h.successful()).toBe(12);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
  });

  it('回退币在同一行，最多8枚可见，其余FIFO等待；前10币不提前加速', () => {
    const h = fixture();
    for (let n = 0; n < 12; n++) h.feeder.click();
    const coins = [...h.root.querySelectorAll<HTMLElement>('.coin-token-upright')];
    expect(coins.filter(c => !c.hidden)).toHaveLength(8);
    expect(coins.slice(0, 8).map(c => c.style.getPropertyValue('--coin-x'))).toEqual(['18%', '27%', '36%', '45%', '54%', '63%', '72%', '81%']);
    expect(new Set(coins.map(c => c.style.getPropertyValue('--coin-y')))).toEqual(new Set(['30%']));
    vi.advanceTimersByTime(220);
    expect(coins[0]!.style.getPropertyValue('--coin-slide-ms')).toBe('360ms');
    vi.advanceTimersByTime(10 * 450);
    expect(coins[10]!.style.getPropertyValue('--coin-slide-ms')).toBe('180ms');
    vi.advanceTimersByTime(1000);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    expect(h.successful()).toBe(12);
  });

  it('减少动态时仍按同一节奏到账，停止后无动画或自动续投', () => {
    const h = fixture(true);
    h.pointer('pointerdown'); vi.advanceTimersByTime(2110); h.release();
    expect(h.successful()).toBe(11);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    expect(h.root.querySelector('[data-coin-receipt]')!.textContent).toBe('本次已投入 11 币');
    h.feeder.stop(); vi.advanceTimersByTime(5000);
    expect(h.successful()).toBe(11);
  });
});
