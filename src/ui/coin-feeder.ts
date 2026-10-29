/** 投币手势与演出：每一枚动画只在真实 InsertCoins 成功后创建。
 * 长按仅逐次提交单枚，不预扣整排、不补发后台错过的节拍。 */
export const COIN_HOLD_DELAY = 500;
export const COIN_FEED_INTERVAL = 240;
const SELECTOR = '[data-action="credit-one"]';

type Gesture = { kind: 'pointer'; id: number } | { kind: 'key'; key: string };
export interface CoinFeederOptions {
  root: HTMLElement;
  allowed: () => boolean;
  insert: () => boolean;
  reducedMotion: () => boolean;
}

export class CoinFeeder {
  private gesture: Gesture | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private visualTimers = new Set<ReturnType<typeof setTimeout>>();
  private ignorePointerClick = false;
  private fed = false;
  private total = 0;
  private disposed = false;
  private cleanup: Array<() => void> = [];

  constructor(private readonly opts: CoinFeederOptions) {
    const doc = opts.root.ownerDocument;
    const listen = (target: EventTarget | null, type: string, fn: EventListener, capture = false) => {
      target?.addEventListener(type, fn, capture);
      this.cleanup.push(() => target?.removeEventListener(type, fn, capture));
    };
    listen(opts.root, 'pointerdown', e => {
      const p = e as PointerEvent;
      const button = this.buttonAt(p.target);
      if (!button || button.disabled || p.button !== 0 || p.isPrimary === false || this.gesture || !this.canInsert()) return;
      this.ignorePointerClick = false;
      this.begin({ kind: 'pointer', id: p.pointerId });
    });
    listen(doc, 'pointerup', e => {
      const p = e as PointerEvent;
      if (this.gesture?.kind === 'pointer' && this.gesture.id === p.pointerId) this.stop(false);
    });
    listen(doc, 'pointercancel', () => this.stop());
    // 捕获非冒泡离开事件，覆盖滚动/重排导致按钮移出静止指针的情况。
    listen(opts.root, 'pointerleave', e => {
      const p = e as PointerEvent;
      if (p.target === this.button() && this.gesture?.kind === 'pointer' && this.gesture.id === p.pointerId) this.stop();
    }, true);
    listen(doc, 'pointermove', e => {
      const p = e as PointerEvent;
      if (this.gesture?.kind !== 'pointer' || this.gesture.id !== p.pointerId) return;
      const b = this.button()?.getBoundingClientRect();
      if (!b || p.clientX < b.left || p.clientX > b.right || p.clientY < b.top || p.clientY > b.bottom) this.stop();
    });
    listen(opts.root, 'keydown', e => {
      const k = e as KeyboardEvent;
      if (!this.buttonAt(k.target) || ![' ', 'Enter'].includes(k.key)) return;
      k.preventDefault();
      if (k.repeat || this.gesture || !this.canInsert()) return;
      this.ignorePointerClick = false;
      this.begin({ kind: 'key', key: k.key });
    });
    listen(doc, 'keyup', e => {
      const k = e as KeyboardEvent;
      if (this.gesture?.kind !== 'key' || this.gesture.key !== k.key) return;
      k.preventDefault();
      const wasFed = this.fed;
      this.stop(false);
      if (!wasFed) this.step(false);
    });
    listen(doc, 'focusout', e => { if (this.buttonAt(e.target)) this.stop(); });
    listen(doc.defaultView, 'blur', () => this.stop());
    listen(doc, 'visibilitychange', () => { if (doc.visibilityState === 'hidden') this.stop(); });
    listen(doc.defaultView, 'pagehide', () => this.stop());
    listen(opts.root, 'contextmenu', e => {
      if (this.buttonAt(e.target)) { e.preventDefault(); this.stop(); }
    });
  }

  private button(): HTMLButtonElement | null { return this.opts.root.querySelector(SELECTOR); }
  private buttonAt(target: EventTarget | null): HTMLButtonElement | null {
    return target instanceof Element ? target.closest<HTMLButtonElement>(SELECTOR) : null;
  }
  private canInsert(): boolean {
    return !this.disposed && this.opts.root.ownerDocument.visibilityState !== 'hidden' && this.opts.allowed();
  }
  private begin(gesture: Gesture): void {
    this.gesture = gesture;
    this.fed = false;
    this.timer = setTimeout(() => this.feed(), COIN_HOLD_DELAY);
  }
  private feed(): void {
    this.timer = null;
    if (!this.gesture || !this.canInsert()) { this.stop(); return; }
    this.fed = true;
    if (this.gesture.kind === 'pointer') this.ignorePointerClick = true;
    if (!this.step(true)) { this.stop(); return; }
    if (this.gesture && this.canInsert()) this.timer = setTimeout(() => this.feed(), COIN_FEED_INTERVAL);
    else this.stop();
  }

  /** 短按由原生 click 提交，长按后的尾随 click 不重复扣币；辅助技术 click 同样可用。 */
  click(detail = 0): void {
    if (detail > 0 && this.ignorePointerClick) { this.ignorePointerClick = false; return; }
    if (this.gesture) return;
    this.step(false);
  }
  private step(stream: boolean): boolean {
    if (!this.canInsert() || !this.opts.insert()) return false;
    this.total++;
    this.sync();
    const stage = this.opts.root.querySelector<HTMLElement>('[data-coin-fx]');
    if (!stage || this.opts.reducedMotion()) return true;
    const coin = stage.ownerDocument.createElement('span');
    coin.className = `coin-token ${stream ? 'coin-token-feed' : 'coin-token-drop'}`;
    coin.textContent = '1';
    stage.append(coin);
    // 有界生命周期；删除视觉节点从不再提交交易。
    const timer = setTimeout(() => { coin.remove(); this.visualTimers.delete(timer); }, stream ? 1050 : 650);
    this.visualTimers.add(timer);
    return true;
  }
  /** 在 App 重绘后同步状态；临时动画子树用 data-keep 保留。 */
  sync(): void {
    if (this.gesture && (!this.button() || !this.canInsert())) this.stop();
    const receipt = this.opts.root.querySelector<HTMLElement>('[data-coin-receipt]');
    if (receipt) receipt.textContent = this.total > 0 ? `本次已投入 ${this.total} 币` : '点一下投 1 币 · 按住连续投币';
  }
  stop(cancelClick = true): void {
    if (cancelClick && this.gesture?.kind === 'pointer') this.ignorePointerClick = true;
    this.gesture = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  reset(): void {
    this.stop();
    this.ignorePointerClick = false;
    this.total = 0;
    for (const timer of this.visualTimers) clearTimeout(timer);
    this.visualTimers.clear();
    this.opts.root.querySelector('[data-coin-fx]')?.replaceChildren();
  }
  dispose(): void {
    this.reset();
    this.disposed = true;
    for (const fn of this.cleanup.splice(0)) fn();
  }
}
