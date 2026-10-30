import { assetUrl } from './assets';

/** 每次点击保存一枚投币；队列只播放已到账的竖币滑入，不自动发起交易。 */
export interface CoinFeederOptions {
  root: HTMLElement;
  allowed: () => boolean;
  insert: () => boolean;
  reducedMotion: () => boolean;
}
export class CoinFeeder {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private coins: HTMLElement[] = [];
  private total = 0;
  private disposed = false;
  private key: string | null = null;
  private cleanup: Array<() => void> = [];

  constructor(private readonly opts: CoinFeederOptions) {
    const doc = opts.root.ownerDocument;
    const listen = (target: EventTarget | null, type: string, fn: EventListener) => {
      target?.addEventListener(type, fn);
      this.cleanup.push(() => target?.removeEventListener(type, fn));
    };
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
    listen(opts.root, 'focusout', () => { this.key = null; });
    listen(doc.defaultView, 'blur', () => this.stop());
    listen(doc, 'visibilitychange', () => { if (doc.visibilityState === 'hidden') this.stop(); });
    listen(doc.defaultView, 'pagehide', () => this.stop());
  }

  private canInsert(): boolean {
    return !this.disposed && this.opts.root.ownerDocument.visibilityState !== 'hidden' && this.opts.allowed();
  }
  click(): void {
    if (!this.canInsert() || !this.opts.insert()) return;
    this.total++;
    this.sync();
    const stage = this.opts.root.querySelector<HTMLElement>('[data-coin-fx]');
    if (!stage || this.opts.reducedMotion()) return;
    const coin = stage.ownerDocument.createElement('span');
    coin.className = 'coin-token-upright';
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
      coin.style.setProperty('--coin-x', `${18 + i * 1.4}%`);
      coin.style.setProperty('--coin-y', '30%');
      coin.style.zIndex = String(i + 1);
    });
  }
  private slide(): void {
    this.timer = null;
    const first = this.coins[0];
    if (!first || this.disposed) return;
    first.classList.add('coin-sliding');
    this.timer = setTimeout(() => {
      first.remove(); this.coins.shift(); this.arrange(); this.timer = null;
      if (this.coins.length) this.timer = setTimeout(() => this.slide(), 90);
    }, 360);
  }
  sync(): void {
    if (!this.canInsert()) this.key = null;
    if (this.opts.reducedMotion()) this.clearVisuals();
    const receipt = this.opts.root.querySelector<HTMLElement>('[data-coin-receipt]');
    if (receipt) receipt.textContent = this.total > 0 ? `本次已投入 ${this.total} 币` : '每点一次放入 1 币 · 可连续点击';
  }
  /** 仅清演出和待释放按键；绝无未结算的自动扣款。 */
  stop(): void {
    this.key = null; this.clearVisuals();
  }
  private clearVisuals(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    for (const coin of this.coins) coin.remove();
    this.coins = [];
  }
  reset(): void { this.stop(); this.total = 0; }
  dispose(): void {
    this.reset(); this.disposed = true;
    for (const fn of this.cleanup.splice(0)) fn();
  }
}
