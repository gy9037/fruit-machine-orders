// C2 投币视觉 FIFO（纯表现层）：只接收已到账的成功事件，不发起交易、不改余额。
// 参考 design-coin-c2-handoff-20261102/queue.js：相邻 240ms 释放、同时最多 8 枚、其余按数量排队。
// 队列只保存计数与时间，不按数量创建 DOM/图片；draw 端再把可见槽位映射到 C2 状态曲线。

export const COIN_C2_STEP_MS = 240;
export const COIN_C2_MAX_VISIBLE = 8;
export const COIN_C2_RELEASE_DELAY_MS = 280;
export const COIN_C2_VISIBLE_MS = 1000;

export interface CoinQueueSnapshot {
  accepted: number;
  completed: number;
  pending: number;
  visible: number;
  busy: boolean;
}

export interface CoinQueueVisual {
  /** 可见槽位 0..7；同一时刻不重复，槽位释放后可复用。 */
  slot: number;
  /** 映射到 C2 state(ms, slot) 的本地时间。 */
  localMs: number;
  id: string;
  born: number;
  release: number;
}

interface Batch {
  id: string;
  left: number;
}

interface Active {
  id: string;
  slot: number;
  born: number;
  release: number;
}

function validNow(now: number): boolean {
  return Number.isFinite(now);
}

export class CoinQueue {
  private batches: Batch[] = [];
  private seen = new Set<string>();
  private active: Active[] = [];
  private accepted = 0;
  private completed = 0;
  private pending = 0;
  private lastRelease = -Infinity;

  /**
   * 追加一笔已确认的成功事件。同一稳定 ID 只接收一次；count 是本次事件的整币数量。
   * 返回 false 表示重复事件，不改任何计数。
   */
  enqueue(id: string, count: number, now: number): boolean {
    if (typeof id !== 'string' || id === '') throw new TypeError('稳定成功事件 ID 不能为空');
    if (!Number.isSafeInteger(count) || count <= 0) throw new RangeError('投币数量必须是正安全整数');
    if (!validNow(now)) throw new TypeError('需要单调时间戳');
    if (!Number.isSafeInteger(this.accepted + count)) throw new RangeError('投币计数溢出');
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.batches.push({ id, left: count });
    this.pending += count;
    this.accepted += count;
    this.update(now);
    return true;
  }

  /** 推进完成判定并按 FIFO 补入可见槽位；可安全重复调用。 */
  update(now: number): CoinQueueSnapshot {
    if (!validNow(now)) throw new TypeError('需要单调时间戳');
    const before = this.active.length;
    this.active = this.active.filter((coin) => now < coin.release + COIN_C2_VISIBLE_MS);
    this.completed += before - this.active.length;
    while (this.pending > 0 && this.active.length < COIN_C2_MAX_VISIBLE) {
      const used = new Set(this.active.map((coin) => coin.slot));
      let slot = 0;
      while (used.has(slot)) slot++;
      const batch = this.batches[0];
      if (batch === undefined) break;
      const release = Math.max(now + COIN_C2_RELEASE_DELAY_MS, this.lastRelease + COIN_C2_STEP_MS);
      this.lastRelease = release;
      this.active.push({ id: batch.id, slot, born: now, release });
      batch.left--;
      this.pending--;
      if (batch.left === 0) this.batches.shift();
    }
    return this.snapshot();
  }

  /** 当前可绘制状态；先推进完成/补位，再计算每个可见槽位的本地动画时间。 */
  visuals(now: number): CoinQueueVisual[] {
    this.update(now);
    return this.active.map((coin) => {
      const age = now - coin.born;
      const localMs = age < 220 ? age : now < coin.release ? 250 : now - coin.release + 280 + coin.slot * COIN_C2_STEP_MS;
      return { slot: coin.slot, localMs, id: coin.id, born: coin.born, release: coin.release };
    });
  }

  snapshot(): CoinQueueSnapshot {
    return {
      accepted: this.accepted,
      completed: this.completed,
      pending: this.pending,
      visible: this.active.length,
      busy: this.pending > 0 || this.active.length > 0,
    };
  }

  /** 清空本次展示：关闭弹窗、切页、隐藏、减少动态时使用；业务到账不受影响。 */
  clear(): void {
    this.batches = [];
    this.seen.clear();
    this.active = [];
    this.accepted = 0;
    this.completed = 0;
    this.pending = 0;
    this.lastRelease = -Infinity;
  }

  /** 图片就绪晚于入队时，把已经生成的出生/释放时间整体后移，保证从可见首帧完整播放。 */
  shift(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    for (const coin of this.active) {
      coin.born += ms;
      coin.release += ms;
    }
    if (this.lastRelease !== -Infinity) this.lastRelease += ms;
  }
}
