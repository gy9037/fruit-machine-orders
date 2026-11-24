// T6 UI 测试共用：真实 Game（内存双槽 + 模拟 Web Locks）挂载 App；表现计时器入队手动执行，下载与时钟可观测。
import { afterEach } from 'vitest';
import { createPrefs } from '../src/app/prefs';
import type { Game } from '../src/app/game';
import { MAX_TICK_MS } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { App } from '../src/ui/app';
import type { AppOptions } from '../src/ui/app';
import type { Ctx } from '../src/ui/ctx';
import { historicalInitialState, newState, sampleConfig, SEED } from './helpers';
import { localDate } from '../src/app/local-date';
import { makeTab, MockLockManager, seedStorage } from './t5-helpers';

export interface Harness {
  app: App;
  game: Game;
  root: HTMLElement;
  storage: MemoryStorage;
  config: GameConfig;
  /** 已排队、尚未执行的表现计时器（跑灯、停灯、提示消失）。 */
  queue: Array<() => void>;
  /** 触发下载的文件（名称与文本）。 */
  downloads: Array<{ name: string; text: string }>;
  /** 执行所有已排队的表现计时器。 */
  runTimers(): void;
  advance(ms: number): void;
  /** 只推进单调时钟（不跑帧）。 */
  tick(ms: number): void;
  click(sel: string): void;
  state(): GameState;
  text(sel?: string): string;
  ctx(): Ctx;
}

export interface MountOptions {
  config?: GameConfig;
  state?: GameState;
  reducedMotion?: boolean;
  storage?: MemoryStorage;
  /** null 模拟浏览器不支持 Web Locks（只读打开、无接管）。 */
  locks?: MockLockManager | null;
  /** 不注入 App 时钟（验证默认使用 performance.now）。 */
  defaultNow?: boolean;
  prologueSeen?: boolean;
  today?: () => string;
  guide?: boolean;
  audio?: AppOptions['audio'];
  music?: AppOptions['music'];
}

let mounted: HTMLElement[] = [];
let apps: App[] = [];
afterEach(() => {
  for (const app of apps) app.dispose();
  apps = [];
  for (const r of mounted) r.remove();
  mounted = [];
});

export async function mount(opts: MountOptions = {}): Promise<Harness> {
  const config = opts.config ?? sampleConfig();
  const storage = opts.storage ?? new MemoryStorage();
  if (opts.state) seedStorage(storage, opts.state, { writerId: 'seed', writerGeneration: 1 }, config);
  let clock = 1000;
  const game = makeTab({ storage, locks: opts.locks === undefined ? new MockLockManager() : opts.locks, config, tabId: `ui-${mounted.length}`, now: () => clock, ...(opts.today ? { today: opts.today } : {}) });
  await game.start();
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(root);
  const queue: Array<() => void> = [];
  const downloads: Array<{ name: string; text: string }> = [];
  const prefs = createPrefs(storage, opts.reducedMotion ?? false);
  if (opts.prologueSeen !== false) prefs.set({ prologueSeen: true });
  const app = new App({
    root,
    game,
    config,
    prefs,
    schedule: (fn) => fn(),
    setTimer: (fn) => queue.push(fn),
    download: (name, text) => downloads.push({ name, text }),
    guide: opts.guide ?? false,
    ...(opts.defaultNow ? {} : { now: () => clock }),
    ...(opts.today ? { today: opts.today } : {}),
    ...(opts.audio ? { audio: opts.audio } : {}),
    ...(opts.music ? { music: opts.music } : {}),
  });
  apps.push(app);
  return {
    app,
    game,
    root,
    storage,
    config,
    queue,
    downloads,
    runTimers() {
      for (let i = 0; i < 2000 && queue.length > 0; i++) queue.shift()!();
    },
    advance(ms) {
      game.frame(clock, true);
      for (let left = ms; left > 0; left -= MAX_TICK_MS) {
        clock += Math.min(left, MAX_TICK_MS);
        game.frame(clock, true);
      }
    },
    tick(ms) {
      clock += ms;
    },
    click(sel) {
      const el = root.querySelector<HTMLElement>(sel);
      if (el === null) throw new Error(`找不到 ${sel}`);
      el.click();
    },
    state: () => game.getState()!,
    text: (sel) => (sel ? (root.querySelector(sel)?.textContent ?? '') : (root.textContent ?? '')).replace(/\s+/g, ' '),
    ctx: () => (app as unknown as { ctx(): Ctx }).ctx(),
  };
}

/** 既有经营界面回归的显式历史教程前态；有storage/state时按原样加载。 */
export function mountHistorical(opts: MountOptions = {}): Promise<Harness> {
  if (opts.state || opts.storage?.peek(SAVE_KEYS.slotA) || opts.storage?.peek(SAVE_KEYS.slotB)) return mount(opts);
  const config = opts.config ?? sampleConfig();
  return mount({ ...opts, state: historicalInitialState({ config, sessionId: 'ui-history', seed: SEED, createdOn: opts.today?.() ?? localDate() }) });
}

export const key = (init: KeyboardEventInit): void => {
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
};

/** R1：主画面是场景；水果机操作在抽屉里。 */
export function openMachine(h: Harness): void {
  h.click('[data-action=nav][data-arg=machine]');
}

/** UI-01：场景大门 → 目的地遮罩 → 杂货铺老板。 */
export function openShop(h: Harness): void {
  h.click('[data-testid=hs-door]');
  h.click('[data-testid=door-destination-shop]');
}

/** UI-01：进入杂货铺后再打开“淘货”选箱页。 */
export function openShopBoxes(h: Harness): void {
  openShop(h);
  h.click('[data-testid=shop-browse]');
}

/** #147 改装页真实安装修理件：待装零件候选 → 机芯修理位 → 确认安装 → 确认层。 */
export function installRepairPart(h: Pick<Harness, 'click'>, role: 'drive' | 'power'): void {
  h.click(`[data-testid=ws-repair-cand-${role}]`);
  h.click('[data-testid=ws-repair-bay]');
  h.click('[data-testid=ws-confirm]');
  h.click('[data-testid=dialog-confirm]');
}

/** 模拟页面隐藏／显示（visibilityState + visibilitychange）。 */
export function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}

export { newState };

/**
 * #120 机台分账：开奖前按真实界面“投 X 币补够本次押分”按钮把水果机补到够押（真实 InsertCoins 命令）；
 * 已够或旧配置时没有该按钮，不操作。只用于“需要一局开奖”的既有界面用例；投退币界面另测。
 */
export function fillCredits(h: Pick<Harness, 'root' | 'click'>): void {
  if (h.root.querySelector('[data-testid=credit-fill]') !== null) h.click('[data-testid=credit-fill]');
}

/** Explicit historical public-contract UI; default mount() remains current/default-off. */
export function mountPublicContract(opts: MountOptions = {}) {
  const config = opts.config ?? sampleConfig();
  return mount({ ...opts, config: { ...config, features: { ...config.features, publicOrders: true } } });
}
