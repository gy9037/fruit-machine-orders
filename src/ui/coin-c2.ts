// C2 投币渲染（表现层）：托盘是本地/私有构建的静态图，canvas 只画硬币层。
// 状态曲线、入口遮罩和阴影来自 design-coin-c2-handoff-20261102/motion.js。
// 最右侧等待卷（#309）在重叠时越靠右越在上层；和后一枚拉开到一个币宽之后才换到上层。
// 队列按 coin-queue.ts 的 FIFO/连续十币后加速/8 枚上限运行，不按 count 创建大量 DOM 或图片。
import { assetUrl } from './assets';
import { CoinQueue } from './coin-queue';
import type { CoinQueueSnapshot } from './coin-queue';

export const C2_COIN_ASSET = {
  tray: 'C2-COIN-TRAY',
  token: 'C2-COIN-TOKEN',
  panel: 'C2-COIN-PANEL',
} as const;

export interface CoinC2Assets {
  tray: string;
  token: string;
}

/** 已交 C2 托盘/硬币均可用即启用；公开或缺图构建沿用旧静态槽。 */
export function c2CoinAssets(): CoinC2Assets | null {
  const tray = assetUrl(C2_COIN_ASSET.tray);
  const token = assetUrl(C2_COIN_ASSET.token);
  return tray === null || token === null ? null : { tray, token };
}

const W = 1983;
const H = 793;
const STEP = 240;
const SINGLE = 1280;
const CROP = [347, 55, 470, 1266] as const;
const CANVAS_W = 1586;
const CANVAS_H = 634;
const MOUTH_PATH = 'M247 163 C180 163 137 250 137 377 C137 503 180 600 245 603 C310 599 364 512 365 384 C367 257 322 164 247 163 Z';
// 每帧不再跑 canvas filter（软件渲染下会把 60fps 拖到个位数），改为加载时预渲染
// 带阴影的 token 亮度和接触阴影两张小图。
const TOKEN_H = 394;
/** 硬币贴图宽度。币心距小于它就是明显重叠；上下关系只允许在间距达到它之后互换。 */
export const C2_TOKEN_W = (TOKEN_H * CROP[2]) / CROP[3];
const TOKEN_W = C2_TOKEN_W;
const SPRITE_PAD = 16;
const SPRITE_SCALE = 2;
const SHADOW_PAD = 24;
const FALL_LEVELS = 4;

const clamp = (t: number): number => Math.max(0, Math.min(1, t));
const smooth = (t: number): number => t * t * (3 - 2 * t);

export interface CoinState {
  i: number;
  position: number;
  x: number;
  y: number;
  angle: number;
  phase: string;
  fall: number;
  falling: boolean;
  alpha: number;
  release: number;
  fallAt: number;
}

/** C2 原状态曲线；ms 是该槽位的本地时间，i 是可见槽位 0..7。 */
export function c2CoinState(ms: number, i = 0, position = i): CoinState | null {
  if (ms < 0 || ms >= SINGLE + i * STEP) return null;
  const release = 280 + i * STEP;
  const atMouth = release + 500;
  const fallAt = atMouth + 80;
  const x0 = 1000 + position * 110;
  const y0 = 368;
  let x = x0;
  let y = y0;
  let angle = 2;
  let phase = '叠放等待';
  let fall = 0;
  if (ms < 220) {
    const t = clamp(ms / 220);
    y = 238 + (y0 - 238) * (1 - (1 - t) ** 3);
    angle = 5 - 3 * smooth(t);
    phase = '中段放入';
  } else if (ms < release) {
    phase = i ? '叠放等待' : '放稳';
  } else if (ms < atMouth) {
    const t = smooth((ms - release) / 500);
    x = x0 + (255 - x0) * t;
    y = y0 + (368 - y0) * t;
    angle = 2 - 7 * t;
    phase = '贴槽推进';
  } else if (ms < fallAt) {
    const t = smooth((ms - atMouth) / 80);
    x = 255 - 10 * t;
    y = 368 + 12 * t;
    angle = -5;
    phase = '进入口沿';
  } else {
    fall = clamp((ms - fallAt) / 350);
    x = 245 + 8 * fall;
    y = 380 + 600 * fall * fall;
    angle = -5 - 12 * fall;
    phase = '加速下落';
  }
  return { i, position, x, y, angle, phase, fall, falling: ms >= fallAt, alpha: clamp(ms / 55), release, fallAt };
}

/** 最右侧等待卷（position ≥ 2）的相邻间距。卷的起点仍是 1100；前两枚不读这个值。 */
export const C2_WAITING_ROLL_GAP = 11;

/** Queue order follows x: two front coins, then a tightly overlapping roll.
 * Every gap is smaller than a token width; removing any predecessor only moves left.
 * Roll pitch is C2_WAITING_ROLL_GAP; the first two coins stay at 1000 and 1022. */
export function c2WaitingX(position: number): number {
  // 前两枚的 22 与卷间距分开，微调 C2_WAITING_ROLL_GAP 不会挪动 1000 / 1022。
  const at = (rank: number) => rank < 2 ? 1000 + rank * 22 : 1100 + (rank - 2) * C2_WAITING_ROLL_GAP;
  const rank = Math.max(0, Math.min(7, position));
  const low = Math.floor(rank), high = Math.ceil(rank);
  return at(low) + (at(high) - at(low)) * smooth(rank - low);
}

/** Only queued coins use the compact x, including their placement into the waiting roll.
 * The head/single coin and every active push/rim/fall frame keep the original C2 curve. */
export function c2RenderedCoinState(ms: number, i = 0, position = i): CoinState | null {
  const state = c2CoinState(ms, i, position);
  if (state === null || position <= 0 || ms >= state.release) return state;
  return { ...state, x: c2WaitingX(position) };
}

/**
 * 绘制顺序，数组前者在下层。
 * 未下落的币按 x 分成重叠链：相邻币心距小于一个币宽就留在同一条链里，链内 x 大的后画，所以卷里越靠右越在上层。
 * #309 用户确认（2026-11-26）：前两枚也改成右压左，position 1 画在 position 0 之后；67fda29 是 position 0 在上。
 * 链和链之间是左边那条后画。队首要盖住后面那枚，得等推进把币心距拉开到一个币宽；
 * position 刚掉到 2 以下时，它和后一枚仍只隔一个卷间距，这时不换层。和卷起点拉开到 78 也不够：那时还叠着大约半个币宽。
 * 下落币仍在最下层，落得越深越靠下。
 */
export function c2CoinDrawOrder(states: readonly CoinState[]): CoinState[] {
  const falling = states.filter((state) => state.falling).sort((a, b) => b.fall - a.fall || a.x - b.x || a.position - b.position);
  const resting = states.filter((state) => !state.falling).sort((a, b) => a.x - b.x || a.position - b.position);
  const chains: CoinState[][] = [];
  for (const coin of resting) {
    const chain = chains[chains.length - 1];
    const prev = chain?.[chain.length - 1];
    if (chain === undefined || prev === undefined || coin.x - prev.x >= C2_TOKEN_W) chains.push([coin]);
    else chain.push(coin);
  }
  const stacked: CoinState[] = [];
  for (let index = chains.length - 1; index >= 0; index--) stacked.push(...chains[index]!);
  return [...falling, ...stacked];
}

interface CoinC2Options {
  stage: HTMLElement;
  assets: CoinC2Assets;
  now: () => number;
  onFail?: () => void;
}

function loadImage(doc: Document, url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = doc.createElement('img');
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`C2 image failed: ${url}`));
    img.src = url;
  });
}

function makeTokenSprite(doc: Document, token: HTMLImageElement, brightness: number): HTMLCanvasElement {
  const w = TOKEN_W + SPRITE_PAD * 2;
  const h = TOKEN_H + SPRITE_PAD * 2;
  const canvas = doc.createElement('canvas');
  canvas.width = Math.ceil(w * SPRITE_SCALE);
  canvas.height = Math.ceil(h * SPRITE_SCALE);
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('C2 token sprite canvas unavailable');
  ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
  ctx.filter = `brightness(${brightness}) drop-shadow(3px 2px 2px #160c0599)`;
  ctx.drawImage(token, CROP[0], CROP[1], CROP[2], CROP[3], SPRITE_PAD, SPRITE_PAD, TOKEN_W, TOKEN_H);
  return canvas;
}

function makeShadowSprite(doc: Document): HTMLCanvasElement {
  const w = (83 + SHADOW_PAD) * 2;
  const h = (12 + SHADOW_PAD) * 2;
  const canvas = doc.createElement('canvas');
  canvas.width = Math.ceil(w * SPRITE_SCALE);
  canvas.height = Math.ceil(h * SPRITE_SCALE);
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('C2 shadow sprite canvas unavailable');
  ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
  ctx.filter = 'blur(8px)';
  ctx.fillStyle = '#0a0502';
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, 83, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

/**
 * 单次演出实例：绑定当前弹窗里的 C2 stage。关闭弹窗/切页时销毁，不保留历史。
 * 只读队列状态；所有计数变化只影响 dataset 调试值与画面，不写回业务状态。
 */
export class CoinC2Renderer {
  private readonly queue = new CoinQueue();
  private readonly stage: HTMLElement;
  private readonly assets: CoinC2Assets;
  private readonly now: () => number;
  private readonly onFail: (() => void) | undefined;
  private readonly doc: Document;
  private readonly win: Window | null;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly raf: ((cb: FrameRequestCallback) => number) | null;
  private readonly caf: ((id: number) => void) | null;
  private tokenSprites: HTMLCanvasElement[] = [];
  private shadowSprite: HTMLCanvasElement | null = null;
  private ready = false;
  private failed = false;
  private frameId: number | null = null;
  private firstQueuedAt: number | null = null;
  private mouth: Path2D | null = null;

  constructor(opts: CoinC2Options) {
    this.stage = opts.stage;
    this.assets = opts.assets;
    this.now = opts.now;
    this.onFail = opts.onFail;
    this.doc = opts.stage.ownerDocument;
    this.win = this.doc.defaultView;
    this.canvas = this.doc.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.canvas.className = 'coin-c2-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d');
    this.raf = typeof this.win?.requestAnimationFrame === 'function' ? this.win.requestAnimationFrame.bind(this.win) : null;
    this.caf = typeof this.win?.cancelAnimationFrame === 'function' ? this.win.cancelAnimationFrame.bind(this.win) : null;
    this.stage.replaceChildren(this.canvas);
    if (this.ctx === null || this.raf === null) {
      this.fail();
      return;
    }
    void Promise.all([loadImage(this.doc, this.assets.tray), loadImage(this.doc, this.assets.token)])
      .then(([, token]) => {
        if (this.failed) return;
        this.tokenSprites = Array.from({ length: FALL_LEVELS }, (_, i) =>
          makeTokenSprite(this.doc, token, 1 - (0.32 * i) / (FALL_LEVELS - 1)),
        );
        this.shadowSprite = makeShadowSprite(this.doc);
        this.ready = true;
        this.stage.dataset.c2Ready = '1';
        const readyAt = this.now();
        if (this.firstQueuedAt !== null) {
          this.queue.shift(Math.max(0, readyAt - this.firstQueuedAt));
          this.firstQueuedAt = null;
        }
        this.kick();
      })
      .catch(() => this.fail());
    this.publish(this.queue.snapshot());
  }

  enqueue(id: string, count: number, now: number): boolean {
    if (this.failed) return false;
    const wasEmpty = this.queue.snapshot().accepted === 0;
    const visualNow = this.ready ? now : this.firstQueuedAt ?? now;
    const added = this.queue.enqueue(id, count, now, visualNow);
    if (!added) return false;
    if (wasEmpty && this.firstQueuedAt === null) this.firstQueuedAt = now;
    this.publish(this.queue.snapshot());
    this.kick();
    return true;
  }

  stats(): CoinQueueSnapshot {
    return this.ready ? this.queue.update(this.now()) : this.queue.snapshot();
  }

  /** 重绘会把静态 HTML 里没有的调试属性清掉；每次 render 后补回当前计数。 */
  refresh(): void {
    this.publish(this.ready ? this.queue.update(this.now()) : this.queue.snapshot());
  }

  clear(): void {
    this.queue.clear();
    this.firstQueuedAt = null;
    this.cancelFrame();
    this.clearCanvas();
    this.publish(this.queue.snapshot());
  }

  resetSequence(): void { this.queue.resetSequence(); }

  dispose(): void {
    this.clear();
    this.cancelFrame();
    if (this.canvas.parentNode === this.stage) this.stage.removeChild(this.canvas);
  }

  private fail(): void {
    if (this.failed) return;
    this.failed = true;
    this.cancelFrame();
    this.queue.clear();
    this.firstQueuedAt = null;
    this.clearCanvas();
    this.publish(this.queue.snapshot());
    this.stage.dataset.c2Failed = '1';
    this.stage.closest('.coin-chute-visual')?.classList.add('c2-failed');
    this.onFail?.();
  }

  private kick(): void {
    if (!this.ready || this.failed || this.frameId !== null) return;
    const stats = this.frame(this.now());
    if (!stats.busy) return;
    this.frameId = this.raf?.(this.tick) ?? null;
    if (this.frameId === null) this.fail();
  }

  private readonly tick = (now: number): void => {
    this.frameId = null;
    if (!this.ready || this.failed) return;
    const stats = this.frame(now);
    if (stats.busy) {
      this.frameId = this.raf?.(this.tick) ?? null;
      if (this.frameId === null) this.fail();
    }
  };

  private frame(now: number): CoinQueueSnapshot {
    const stats = this.queue.update(now);
    this.draw(now);
    this.publish(stats);
    return stats;
  }

  private cancelFrame(): void {
    if (this.frameId !== null) {
      this.caf?.(this.frameId);
      this.frameId = null;
    }
  }

  private publish(stats: CoinQueueSnapshot): void {
    this.stage.dataset.c2Accepted = String(stats.accepted);
    this.stage.dataset.c2Completed = String(stats.completed);
    this.stage.dataset.c2Pending = String(stats.pending);
    this.stage.dataset.c2Visible = String(stats.visible);
    this.stage.dataset.c2Busy = stats.busy ? '1' : '0';
    this.stage.dataset.c2Ready = this.ready ? '1' : '0';
    this.stage.dataset.c2Failed = this.failed ? '1' : '0';
  }

  private clearCanvas(): void {
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const states = this.queue
      .visuals(now)
      .map((visual) => c2RenderedCoinState(visual.localMs, visual.slot, visual.position))
      .filter((state): state is CoinState => state !== null);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (states.length === 0 || this.tokenSprites.length === 0 || this.shadowSprite === null) return;
    ctx.save();
    ctx.scale(this.canvas.width / W, this.canvas.height / H);
    // 先画所有接触阴影，再画币，避免后币阴影压到先币。阴影图在加载时预模糊。
    for (const s of states) {
      if (s.falling || s.x < 370) continue;
      const lift = Math.max(0, 368 - s.y);
      const rx = 83 + lift * 0.15;
      const ry = 12 + lift * 0.05;
      ctx.globalAlpha = 0.57 * s.alpha * (1 - lift / 300);
      ctx.drawImage(
        this.shadowSprite,
        s.x + 4 - (rx + SHADOW_PAD),
        575 - (ry + SHADOW_PAD),
        (rx + SHADOW_PAD) * 2,
        (ry + SHADOW_PAD) * 2,
      );
    }
    ctx.globalAlpha = 1;
    // 重叠的币按 x 叠，右边在上；拉开到一个币宽之后，左边那枚才画到上层。下落币仍在最下面。
    const sorted = c2CoinDrawOrder(states);
    for (const s of sorted) {
      ctx.save();
      if (s.falling) {
        this.mouth ??= typeof Path2D === 'undefined' ? null : new Path2D(MOUTH_PATH);
        if (this.mouth !== null) ctx.clip(this.mouth);
      }
      ctx.translate(s.x, s.y);
      ctx.rotate((s.angle * Math.PI) / 180);
      ctx.globalAlpha = s.alpha;
      const sprite = this.tokenSprites[Math.round(s.falling ? s.fall * (FALL_LEVELS - 1) : 0)]!;
      ctx.drawImage(sprite, -TOKEN_W / 2 - SPRITE_PAD, -TOKEN_H / 2 - SPRITE_PAD, TOKEN_W + SPRITE_PAD * 2, TOKEN_H + SPRITE_PAD * 2);
      ctx.restore();
    }
    ctx.restore();
  }
}
