import { assetUrl } from './assets';
import { CoinC2Renderer, c2CoinAssets } from './coin-c2';
import type { CoinQueueSnapshot } from './coin-queue';
import { COIN_FAST_AFTER, COIN_SEQUENCE_GAP_MS } from './coin-queue';

/** 一次已确认的 InsertCoins 成功事件：id 来自本次提交，coins 只表示要播放的整币数量。 */
export interface CoinFeederSuccess {
  id: string;
  coins: number;
}

/** 单击或鼠标持续按住逐枚投币；视觉队列只播放已到账的硬币。 */
export interface CoinFeederOptions {
  root: HTMLElement;
  allowed: () => boolean;
  insert: () => boolean;
  reducedMotion: () => boolean;
  /** 测试或宿主可注入单调时钟；默认 performance.now。 */
  now?: () => number;
}

export class CoinFeeder {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private coins: HTMLElement[] = [];
  private total = 0;
  private sequenceCount = 0;
  private lastSuccessAt = -Infinity;
  private disposed = false;
  private key: string | null = null;
  private held: { id: number; button: HTMLElement } | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private suppressMouseClick = false;
  private cleanup: Array<() => void> = [];
  private c2: CoinC2Renderer | null = null;
  private c2Stage: HTMLElement | null = null;
  private c2Failed = false;

  constructor(private readonly opts: CoinFeederOptions) {
    const doc = opts.root.ownerDocument;
    const listen = (target: EventTarget | null, type: string, fn: EventListener, capture = false) => {
      target?.addEventListener(type, fn, capture);
      this.cleanup.push(() => target?.removeEventListener(type, fn, capture));
    };
    listen(opts.root, 'pointerdown', e => {
      const p = e as PointerEvent;
      if (p.pointerType !== 'mouse' || p.button !== 0 || !p.isPrimary) return;
      this.cancelHold();
      this.suppressMouseClick = false;
      const button = p.target instanceof Element ? p.target.closest<HTMLElement>('[data-action="credit-one"]') : null;
      if (button === null || !opts.root.contains(button) || !this.canInsert()) return;
      this.held = { id: p.pointerId, button };
      this.holdTimer = setTimeout(() => this.repeatHeld(), 400);
    });
    // 子元素之间移动仍在同一投币键内；真正离开后必须重新按下才会续投。
    listen(opts.root, 'pointerout', e => {
      const p = e as PointerEvent;
      if (this.held?.id === p.pointerId && p.target instanceof Node && this.held.button.contains(p.target)
        && !(p.relatedTarget instanceof Node && this.held.button.contains(p.relatedTarget))) this.cancelHold();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(doc, type, e => {
      if (this.held?.id === (e as PointerEvent).pointerId) this.cancelHold();
    });
    // 长按已逐枚结算，释放合成的鼠标 click 不能再算一枚。键盘 click 不受影响。
    listen(opts.root, 'click', e => {
      const m = e as MouseEvent;
      if (!this.suppressMouseClick || m.detail === 0 || !(m.target instanceof Element)
        || !m.target.closest('[data-action="credit-one"]')) return;
      this.suppressMouseClick = false;
      m.preventDefault(); m.stopImmediatePropagation();
    }, true);
    // 屏蔽系统按键重复；Space/Enter 的一次完整按放与鼠标单击一致。
    listen(opts.root, 'keydown', e => {
      const k = e as KeyboardEvent;
      if (!(k.target instanceof Element) || !k.target.closest('[data-action="credit-one"]') || ![' ', 'Enter'].includes(k.key)) return;
      k.preventDefault();
      if (!k.repeat && this.key === null && this.canInsert()) this.key = k.key;
    });
    listen(doc, 'keyup', e => {
      const k = e as KeyboardEvent;
      if (this.key !== k.key) return;
      k.preventDefault(); this.key = null; this.click();
    });
    listen(opts.root, 'focusout', e => {
      this.key = null;
      if (this.held !== null && e.target instanceof Node && this.held.button.contains(e.target)) this.cancelHold();
    });
    listen(doc.defaultView, 'blur', () => this.stop());
    listen(doc, 'visibilitychange', () => { if (doc.visibilityState === 'hidden') this.stop(); });
    listen(doc.defaultView, 'pagehide', () => this.stop());
  }

  private now(): number {
    return this.opts.now?.() ?? this.opts.root.ownerDocument.defaultView?.performance.now() ?? Date.now();
  }

  private canInsert(): boolean {
    return !this.disposed && this.opts.root.ownerDocument.visibilityState !== 'hidden' && this.opts.allowed();
  }

  click(): void {
    this.insertOne();
  }

  private resetSequence(): void {
    this.sequenceCount = 0;
    this.lastSuccessAt = -Infinity;
    this.c2?.resetSequence();
  }

  private cancelHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.held = null;
  }

  private repeatHeld(): void {
    this.holdTimer = null;
    if (this.held === null || !this.held.button.isConnected || !this.canInsert()) { this.resetSequence(); this.cancelHold(); return; }
    this.suppressMouseClick = true;
    if (!this.insertOne()) { this.cancelHold(); return; }
    if (this.held !== null && this.canInsert()) this.holdTimer = setTimeout(() => this.repeatHeld(), this.sequenceCount >= COIN_FAST_AFTER ? 90 : 180);
    else this.cancelHold();
  }

  private insertOne(): boolean {
    if (!this.canInsert() || !this.opts.insert()) {
      this.resetSequence();
      return false;
    }
    const now = this.now();
    if (now - this.lastSuccessAt > COIN_SEQUENCE_GAP_MS) this.sequenceCount = 0;
    this.sequenceCount++;
    this.lastSuccessAt = now;
    this.total++;
    this.sync();
    if (this.opts.reducedMotion()) return true;
    // C2 由成功事件 accept() 排入视觉队列；没有 C2 时保留旧单币滑入回退。
    if (this.c2Stage !== null && !this.c2Failed) return true;
    this.addFallbackCoin();
    return true;
  }

  /** 只接成功 InsertCoins：失败、重放或关闭后的迟到回调不得进入视觉队列。 */
  accept(event: CoinFeederSuccess): void {
    if (this.disposed || event.coins <= 0 || this.opts.reducedMotion()) return;
    if (!this.ensureC2()) return;
    this.c2?.enqueue(event.id, event.coins, this.now());
  }

  /** 当前展示队列计数；仅用于测试/QA，不参与玩法结算。 */
  stats(): CoinQueueSnapshot {
    return this.c2?.stats() ?? { accepted: 0, completed: 0, pending: 0, visible: 0, busy: false };
  }

  private addFallbackCoin(): void {
    const stage = this.opts.root.querySelector<HTMLElement>('[data-coin-fx]');
    if (!stage) return;
    const coin = stage.ownerDocument.createElement('span');
    coin.className = 'coin-token-upright';
    coin.dataset.fast = this.sequenceCount > COIN_FAST_AFTER ? '1' : '0';
    const fallback = () => {
      const face = stage.ownerDocument.createElement('span');
      face.className = 'coin-token-fallback'; coin.replaceChildren(face);
    };
    const url = assetUrl('coin-token-upright');
    if (url) {
      const face = stage.ownerDocument.createElement('img');
      face.className = 'coin-token-art'; face.alt = ''; face.draggable = false; face.src = url;
      face.addEventListener('error', fallback, { once: true });
      coin.append(face);
    } else fallback();
    this.coins.push(coin);
    stage.append(coin);
    this.arrange();
    // 初枚稍停便于看清放入；后续点击紧贴前币排列，不生成预置币。R11 加快起滑与入槽节奏。
    if (this.timer === null) this.timer = setTimeout(() => this.slide(), 220);
  }

  private arrange(): void {
    this.coins.forEach((coin, i) => {
      coin.hidden = i >= 8;
      coin.style.setProperty('--coin-x', `${18 + Math.min(i, 7) * 9}%`);
      coin.style.setProperty('--coin-y', '30%');
      coin.style.zIndex = String(i + 1);
    });
  }

  private slide(): void {
    this.timer = null;
    const first = this.coins[0];
    if (!first || this.disposed) return;
    const fast = first.dataset.fast === '1';
    const duration = fast ? 180 : 360;
    first.style.setProperty('--coin-slide-ms', `${duration}ms`);
    first.classList.add('coin-sliding');
    this.timer = setTimeout(() => {
      first.remove(); this.coins.shift(); this.arrange(); this.timer = null;
      if (this.coins.length) this.timer = setTimeout(() => this.slide(), fast ? 45 : 90);
    }, duration);
  }

  sync(): void {
    if (!this.canInsert()) { this.key = null; this.cancelHold(); }
    if (this.opts.reducedMotion()) this.clearVisuals();
    if (this.c2Stage !== null && !this.c2Stage.isConnected) this.releaseC2();
    if (!this.disposed && !this.opts.reducedMotion()) this.ensureC2();
    if (this.c2Failed) this.c2Stage?.closest('.coin-chute-visual')?.classList.add('c2-failed');
    this.c2?.refresh();
    const receipt = this.opts.root.querySelector<HTMLElement>('[data-coin-receipt]');
    if (receipt) receipt.textContent = this.total > 0 ? `本次已投入 ${this.total} 币` : '每点一次放入 1 币 · 按住鼠标连续投币';
  }

  /** 停止持续输入并清演出；已成功的投币不撤销。 */
  stop(): void {
    this.key = null; this.cancelHold(); this.clearVisuals();
    this.sequenceCount = 0;
    this.lastSuccessAt = -Infinity;
  }

  private clearVisuals(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    for (const coin of this.coins) coin.remove();
    this.coins = [];
    this.c2?.clear();
  }

  private ensureC2(): boolean {
    if (this.disposed || this.opts.reducedMotion()) return false;
    const stage = this.opts.root.querySelector<HTMLElement>('[data-coin-c2]');
    if (stage === null) {
      if (this.c2Stage !== null) this.releaseC2();
      return false;
    }
    if (this.c2 !== null && this.c2Stage === stage) return !this.c2Failed;
    this.releaseC2();
    const assets = c2CoinAssets();
    if (assets === null) return false;
    this.c2Stage = stage;
    this.c2 = new CoinC2Renderer({
      stage,
      assets,
      now: () => this.now(),
      onFail: () => { this.c2Failed = true; },
    });
    return true;
  }

  private releaseC2(): void {
    this.c2?.dispose();
    this.c2 = null;
    this.c2Stage = null;
    this.c2Failed = false;
  }

  reset(): void {
    this.stop();
    this.total = 0;
    this.releaseC2();
  }

  dispose(): void {
    this.reset();
    this.disposed = true;
    for (const fn of this.cleanup.splice(0)) fn();
  }
}
