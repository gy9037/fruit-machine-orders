// 会话级单写者（docs/plan/06-tech.md §8.6；01-system.md §9.4）：启动时 ifAvailable 申请 `fmo:writer`，
// 拿到即持有到页面关闭／刷新／主动交接，普通保存不释放；拿不到或不支持 Web Locks 即只读。
// 接管：只读页经 BroadcastChannel 发请求 → 写者先保存（失败则拒绝交接）、转只读、释放锁、回复 → 请求方取锁。
// 写者无响应时请求方保持只读，不强抢。LockManager 与频道均可注入，便于测试。

export const WRITER_LOCK_NAME = 'fmo:writer';
export const WRITER_CHANNEL_NAME = 'fmo:writer';

export interface LockManagerLike {
  request(name: string, options: { mode: 'exclusive'; ifAvailable: boolean }, callback: (lock: unknown) => unknown): Promise<unknown>;
}

export interface ChannelLike {
  post(message: unknown): void;
  listen(fn: (message: unknown) => void): void;
  close(): void;
}

export type ChannelFactory = (name: string) => ChannelLike;

export type TakeoverResult = 'acquired' | 'declined' | 'no-response' | 'unavailable' | 'unsupported';

type WriterMessage =
  | { type: 'takeover-request'; from: string; requestId: string }
  | { type: 'takeover-released'; from: string; to: string; requestId: string }
  | { type: 'takeover-declined'; from: string; to: string; requestId: string };

export interface WriterLockOptions {
  tabId: string;
  locks: LockManagerLike | null;
  channel: ChannelFactory | null;
  /** 写者收到接管请求：保存并停止写入，返回 true 表示可以交接；false 拒绝（如保存失败）。 */
  onHandoverRequest: () => boolean | Promise<boolean>;
  /** 交接完成、锁已释放后通知。 */
  onHandedOver?: () => void;
  /** 等待写者回复的上限（毫秒）。 */
  takeoverTimeoutMs?: number;
  /** 写者释放后重试取锁的次数与间隔（真实 Web Locks 释放是异步的）。 */
  acquireRetries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class WriterLock {
  private readonly opts: WriterLockOptions;
  private readonly channel: ChannelLike | null;
  private releaseHeld: (() => void) | null = null;
  private pending = new Map<string, (r: 'released' | 'declined') => void>();
  private requestCounter = 0;

  constructor(opts: WriterLockOptions) {
    this.opts = opts;
    this.channel = opts.channel?.(WRITER_CHANNEL_NAME) ?? null;
    this.channel?.listen((m) => void this.onMessage(m));
  }

  get supported(): boolean {
    return this.opts.locks !== null;
  }

  get held(): boolean {
    return this.releaseHeld !== null;
  }

  /** 非阻塞申请；已持有直接返回 true。 */
  acquire(): Promise<boolean> {
    const locks = this.opts.locks;
    if (locks === null) return Promise.resolve(false);
    if (this.releaseHeld !== null) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      locks
        .request(WRITER_LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, (lock) => {
          if (lock === null) {
            resolve(false);
            return undefined;
          }
          // 返回的 Promise 不结束，锁就一直持有；release() 才结束。
          return new Promise<void>((done) => {
            this.releaseHeld = () => {
              this.releaseHeld = null;
              done();
            };
            resolve(true);
          });
        })
        .catch(() => resolve(false));
    });
  }

  release(): void {
    this.releaseHeld?.();
  }

  /** 只读页请求成为写者：先直接尝试（原写者已关闭时）；否则请求交接并等待回复。 */
  async requestTakeover(): Promise<TakeoverResult> {
    if (this.opts.locks === null) return 'unsupported';
    if (await this.acquire()) return 'acquired';
    if (this.channel === null) return 'no-response';
    const requestId = `${this.opts.tabId}#${++this.requestCounter}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = new Promise<'released' | 'declined' | 'timeout'>((resolve) => {
      this.pending.set(requestId, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      timer = setTimeout(() => resolve('timeout'), this.opts.takeoverTimeoutMs ?? 3000);
    });
    this.channel.post({ type: 'takeover-request', from: this.opts.tabId, requestId } satisfies WriterMessage);
    const answer = await reply;
    this.pending.delete(requestId);
    if (answer === 'timeout') return 'no-response';
    if (answer === 'declined') return 'declined';
    const sleep = this.opts.sleep ?? defaultSleep;
    const tries = this.opts.acquireRetries ?? 10;
    for (let i = 0; i < tries; i++) {
      if (await this.acquire()) return 'acquired';
      await sleep(this.opts.retryDelayMs ?? 50);
    }
    return 'unavailable';
  }

  close(): void {
    this.release();
    this.channel?.close();
  }

  private async onMessage(raw: unknown): Promise<void> {
    if (typeof raw !== 'object' || raw === null) return;
    const m = raw as WriterMessage;
    if (m.type === 'takeover-request') {
      if (this.releaseHeld === null || m.from === this.opts.tabId) return;
      const ok = await this.opts.onHandoverRequest();
      if (!ok) {
        this.channel?.post({ type: 'takeover-declined', from: this.opts.tabId, to: m.from, requestId: m.requestId } satisfies WriterMessage);
        return;
      }
      this.release();
      this.opts.onHandedOver?.();
      this.channel?.post({ type: 'takeover-released', from: this.opts.tabId, to: m.from, requestId: m.requestId } satisfies WriterMessage);
      return;
    }
    if ((m.type === 'takeover-released' || m.type === 'takeover-declined') && m.to === this.opts.tabId) {
      this.pending.get(m.requestId)?.(m.type === 'takeover-released' ? 'released' : 'declined');
    }
  }
}
