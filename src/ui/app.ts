import { readPhone } from '../app/phone-read';
import { sceneContourForTestId } from './scene-contours';
import { workbenchGeometry } from './workbench-glow';
// 界面控制器：订阅 Game，事件驱动表现（跑灯、弹出、提示），委托点击／键盘，确认层与焦点管理。
// 所有资产变化都经 Game.dispatch 提交领域命令；表现层的动画只决定“何时展示”，不决定结果。
// 跑灯：StartSpin 成功（领域已定落点、已扣款）→ 播放路径到 pendingSpin.stops → 停灯时提交 CompleteSpin。
// 动画回调绑定会话 + 动画代次：导入、新开、重新采纳状态后旧回调全部失效；离开水果机、页面隐藏、关页、
// 运行中开启减少动态时不等计时器，立即提交已定结果的 CompleteSpin。

import type { CommandBody, Game, GameDispatchResult, GameStatus, ReplaceResult } from '../app/game';
import type { PrefsStore, UiPrefs } from '../app/prefs';
import { isMusicChoice } from '../app/music';
import { localDate } from '../app/local-date';
import { assignmentPending, availableFruit, coinsNeeded, creditBalance, firstRepairCommandBlock, firstRepairView, ORDER_WARNING_MS, tutorialFacts, tutorialPhase, tutorialProgress, tutorialSale, tutorialSpin, tutorialState, upgradePlan } from '../domain';
import type { DomainEvent, GameConfig, GameState } from '../domain';
import { assetUrl, markAssetFailed } from './assets';
import { machinePageRect } from './clip-bounds';
import { GameAudio, browserGameAudioDeps } from './game-audio';
import type { GameAudioDeps, MusicAsset } from './game-audio';
import { gameMusicAssets } from './game-music-assets';
import { openingMusicManifest } from './opening-candidate';
import { advanceGuideIntro, finishGuide, fitGuideCardBeside, GUIDE_FALLBACK, guideDisabledReason, guideTargetState, markCoinIntroSeen, markMachineStartTried, placeGuideCard, renderGuide, resetGuide, skipGuide } from './guide';
import { betPresetTarget } from './bets';
import { CoinFeeder } from './coin-feeder';
import { renderGlobalChrome, renderQuickOrders } from './global-chrome';
import { pageArt } from './page-art';
import type { BetPresetKind } from './bets';
import { HOME_PAGE, isMachineView, isSystemPage, modeBlock, NAV_PAGES, PAGE_TITLES, trial, dryRun } from './ctx';
import type { Ctx, Dialog, PageId, UiState } from './ctx';
import { FOCUSABLE, patch } from './dom';
import { esc, fruitName, instanceLabel, itemName, money, parseMoney, playerDiagnostic, rejectText, signedMoney, symbolName } from './format';
import { renderSearch, renderShop } from './views/boxes';
import { renderInventory, sellFruitBody } from './views/inventory';
import { buybackQty, buybackSellBody, sellableIds } from './views/buyback';
import { lowPriceQty, lowPriceSellBody } from './views/lowprice';
import { betRuleBody, insertCoinsBody, renderMachine, renderMachineDisplaySettings, settlementDetail } from './views/machine';
import { acceptBody, cancelBody, deliverBody } from './views/orders';
import { renderPhone } from './views/phone';
import { renderMusicDock } from './views/music';
import { orderTitle, renderBanner } from './views/shell';
import { growthNextKey } from './views/growth';
import { renderScene } from './views/scene';
import { corruptHold, importSummary, isHelpTopic, migrationRetryOutcome, newGameBody, recoveryBody, renderHelp, renderRecovery, renderSessionPage, renderSettings } from './views/system';
import { convertBody, partDetailBody, renderWorkshop, repairCandidates, upgradeBody } from './views/workshop';
import { REPAIR_BAY } from './workshop-art';
import { currentVisit, defaultPurchaseFruit, renderVisit } from './views/visit';
import { preparePrologueFruit, renderPrologue, renderPrologueSound } from './views/prologue';
import type { PrologueTimer } from './views/prologue';
import { hudWallet } from './hud';
import { StoryPlayer } from './prologue-player';
import type { StoryMode } from './prologue-player';
import { browserAudioDeps, NO_FACTS, PrologueAudio, validateAudioManifest } from './prologue-audio';
import type { AudioFacts, PrologueAudioDeps } from './prologue-audio';
import { repairGoal, renderRepairGoal, renderFirstRepair } from './views/first-repair';

export type GameLike = Pick<
  Game,
  | 'getState'
  | 'status'
  | 'subscribe'
  | 'dispatch'
  | 'retrySave'
  | 'reconcile'
  | 'refresh'
  | 'requestTakeover'
  | 'exportSave'
  | 'exportRaw'
  | 'exportCorruptBackup'
  | 'exportLegacyBackup'
  | 'retryMigrationBackup'
  | 'epoch'
  | 'importSave'
  | 'previewImport'
  | 'startNewGame'
  | 'hasUnsavedProgress'
  | 'writerLock'
  | 'setVisitSelection'
>;

export interface AppOptions {
  root: HTMLElement;
  game: GameLike;
  config: GameConfig;
  prefs: PrefsStore;
  /** 合并渲染的调度；默认 requestAnimationFrame。 */
  schedule?: (fn: () => void) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  download?: (name: string, text: string) => void;
  /** 单调时钟（离线摘要计时）；默认 performance.now，与 Game 计时同源。 */
  now?: () => number;
  today?: () => string;
  /** 技术测试可关闭新手引导；生产默认开启。 */
  guide?: boolean;
  /** 技术测试可替换加载/节点，游标与事实始终由真实App提供。 */
  audio?: { manifest: unknown; deps?: Pick<PrologueAudioDeps, 'createContext' | 'load' | 'wait' | 'unlockTimeoutMs'> };
  /** #141 R5D：测试可替换曲目资源与 Web Audio；默认扫描 .local/audio-r5。 */
  music?: { assets?: readonly MusicAsset[]; deps?: Pick<GameAudioDeps, 'createContext' | 'load' | 'wait' | 'unlockTimeoutMs'> };
}

/** #287 用户要求慢→快→慢；逐格停留不低于50ms，保证图标与短音一一对应。 */
export const SPIN_FAST_STEP_MS = 50;
export const SPIN_ACCEL_STEPS = [240, 200, 160, 120, 90, 70];
export const SPIN_SLOW_STEPS = [120, 140, 160, 180, 200, 220, 240, 260, 280, 300];
export const LAND_EMPHASIS_MS = 180;
export const LAND_HOLD_MS = 700;
/**
 * #142：首次序章 05 自动播完回店铺的覆盖层淡出。跳过／返回店铺／Esc 不等这段；
 * 时长与 prologue.css 的 `[data-leaving='true']` 过渡一致。
 */
export const PROLOGUE_LEAVE_MS = 260;
const MIN_HOPS = 30;
/** 回看卡留在手机左边时的最小宽度（一张可读卡）；空处更窄才改压在任务板上。1280 私有美术下空处约 215px，要留在左侧。 */
const REVIEW_MIN_ROOM = 160;

/** 跑灯路径：从 from 顺时针走到 to，至少 MIN_HOPS 跳；返回每跳的格位与停留时长。 */
export function spinPath(from: number, to: number, cells: number): Array<{ cell: number; ms: number }> {
  const offset = (((to - from) % cells) + cells) % cells;
  let hops = offset;
  while (hops < MIN_HOPS) hops += cells;
  const slowStart = hops - SPIN_SLOW_STEPS.length;
  return Array.from({ length: hops }, (_, k) => ({
    cell: (from + k + 1) % cells,
    ms: k < SPIN_ACCEL_STEPS.length ? SPIN_ACCEL_STEPS[k]!
      : k < slowStart ? SPIN_FAST_STEP_MS : (SPIN_SLOW_STEPS[k - slowStart] ?? 300),
  }));
}

function defaultDownload(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 可接收焦点的可见控件：仍在文档中、未禁用、未被 display:none 等隐藏（无 checkVisibility 的环境视为可见）。 */
const shown = (el: HTMLElement): boolean =>
  el.isConnected && !(el as HTMLButtonElement).disabled && el.closest('[inert]') === null && (typeof el.checkVisibility !== 'function' || el.checkVisibility());

const stamp = (): string =>new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/**
 * #141 R5B：整幅 contain（1586×992 全可见，不裁任何控件），左右余量用原画模糊边带填满。
 * 返回缩放、纵向位移恒 0 与单侧边带宽度（屏幕像素，供 --board-band）。
 */
export function containFit(width: number, height: number): { scale: number; shift: number; band: number } {
  const W = 1586;
  const H = 992;
  const scale = Math.min(Math.max(1, width) / W, Math.max(1, height) / H);
  const band = Math.max(0, (width - W * scale) / 2);
  return { scale, shift: 0, band: Math.round(band * 100) / 100 };
}

export class App {
  readonly ui: UiState = {
    page: HOME_PAGE,
    orderTab: 'active',
    phoneTab: 'orders',
    taskTab: 'beginner',
    phoneStockExpanded: false,
    visitView: 'home',
    selectedGift: null,
    giftResult: null,
    selectedPurchase: null,
    purchaseResult: null,
    invTab: 'fruits',
    invSold: null,
    rongPose: 'reception',
    customerPreview: false,
    shopView: 'home',
    shopSelected: null,
    shopQty: 1,
    searchReturn: 'scene',
    dialog: null,
    toasts: [],
    spin: null,
    pop: null,
    coin: null,
    revealed: null,
    installed: null,
    lastBox: null,
    selectedComponent: null,
    selectedSlot: null,
    workshopDetails: false,
    workshopTab: 'parts',
    betNote: null,
    machineGrowthOpen: false,
    creditAmount: 0,
    creditManualOpen: false,
    offline: null,
    replaceBackup: null,
    fruitNoticeDismissed: false,
    catalogNoticeDismissed: false,
    machineNoticeDismissed: false,
    pointNoticeDismissed: false,
    qty: 1,
    helpTopic: 'machine',
    importPanel: { open: false, error: null, reading: false },
    audioPanel: false,
  };
  private readonly opts: AppOptions;
  private readonly game: GameLike;
  private readonly config: GameConfig;
  private readonly guideEnabled: boolean;
  private readonly regions: Record<'scene' | 'banner' | 'drawer' | 'dialog' | 'status' | 'alert' | 'prologue' | 'quicknav' | 'session' | 'sceneblur' | 'guide' | 'music' | 'quickorders', HTMLElement>;
  /** 序章演出（纯呈现）：null 表示未显示。演出时钟与 Game 计时、订单计时无关。 */
  private story: StoryPlayer | null = null;
  /** Pending music belongs to this presentation only; it never changes business progress. */
  /** #142：淡出中的退出意图。gen 作废旧定时器；target 供页面隐藏时按原意图立即收尾。 */
  private leave: { story: StoryPlayer; target: 'exit' | 'machine'; gen: number } | null = null;
  private leaveSeq = 0;
  private audio: PrologueAudio | null = null;
  /** 游戏过程 BGM／机台音效；切页和重绘都不重建。 */
  private readonly music: GameAudio;
  private musicExpanded = false;
  private afterHopRender: (() => void) | null = null;
  private audioError: string | null = null;
  private audioNotice: string | null = null;
  private fruitResume: { session: string; ref: string } | null = null;
  private soundExpanded = false;
  private readonly presentedFruit = new Set<string>();
  private fruitPresentation: { session: string; ref: string } | null = null;
  private disposed = false;
  private readonly cleanup: Array<() => void> = [];
  private focusPrologue = true;
  private incomeAttempt: string | null = null;
  private incomeAttempts = 0;
  private incomeQueued = false;
  private customerFlowQueued = false;
  /** 每个 App 会话最多自动启动一次客户流程；保存未知时等待显式恢复/重载，不进入微任务重试。 */
  private customerFlowAttempted = false;
  private pendingIncomeNotice: string | null = null;
  private prefs: UiPrefs;
  private prev: GameState | null;
  private scheduled = false;
  private seq = 0;
  private lastCell = 0;
  /** 试启动的临时 toast；离开机台/进入下一步时清掉，避免带到改装页。 */
  private tutorialToastId: number | null = null;
  private teachingSaleToastId: number | null = null;
  private activeToastId: number | null = null;
  private toastGeneration = 0;
  private toastAwaitingBlur: number | null = null;
  /** 搜箱完成提示；离开搜箱/进改装时清掉，避免跨页残留。 */
  private boxToastId: number | null = null;
  /** 动画代次：每次开始／作废跑灯加一，计时回调只在代次与会话都未变时生效。 */
  private animGen = 0;
  private epoch: number;
  private readonly coinFeeder: CoinFeeder;
  private quickOrdersOpen = false;
  private quickOrdersReturn: HTMLElement | null = null;
  private quickOrdersPreviousTab: UiState['orderTab'] = 'active';
  private chromeHtml = '';
  private sceneDirty = true;
  private dialogReturn: HTMLElement | null = null;
  /**
   * 赠尝确认提交期间的一次性凭据。领域发布结束来访时，onGame 用它把同一页切到结果，
   * 而不是立刻回场景；没有凭据的正常到期／送客仍回场景。
   */
  private pendingGift: { visitId: string; customerId: string; fruitId: string; before: number } | null = null;
  /**
   * 推荐购买确认提交期间的一次性凭据。成交/拒绝都会结束来访；领域发布结束后
   * onGame 用它把同一页切到一次真实结果，而不是立刻回场景。
   */
  private pendingPurchase: { visitId: string; customerId: string; fruitId: string; before: number } | null = null;
  /** 回焦后备：触发按钮被重绘替换时，按同一标识重新查找（如导入错误消失后操作行重建）。 */
  private dialogReturnSel: string | null = null;
  /** 打开抽屉的场景热点；关闭时把焦点还回去。 */
  private drawerReturn: HTMLElement | null = null;
  private focusDialog = false;
  /** 一次确认动作正在执行：同一时刻只允许提交一次，防止重复点击/重复回车再执行一遍。 */
  private confirming = false;
  private focusHeading = false;
  private focusPhoneTab = false;
  private focusNextTaskClaim = false;
  private hiddenAt: number | null = null;
  /** 文件读取代次：收起面板、换文件或离页后，较早的异步读取结果作废，不回填文本框。 */
  private importReadSeq = 0;

  constructor(opts: AppOptions) {
    this.opts = opts;
    this.game = opts.game;
    this.config = opts.config;
    this.guideEnabled = opts.guide !== false;
    this.prefs = opts.prefs.get();
    this.prev = this.game.getState();
    this.epoch = this.game.epoch();
    this.lastCell = this.prev?.machine.lastSpin?.stops[0] ?? 0;
    const root = opts.root;
    root.innerHTML = `<div class="app" data-testid="app">
      <div class="game-content">
      <a class="skip" href="#scene-main">跳到主内容</a>
      <div class="banners" data-region="banner"></div>
      <nav class="global-chrome-host" data-region="quicknav" data-testid="scene-quicknav" aria-label="全局入口"></nav>
      <div class="scene-viewport">
        <div class="scene-blur" data-region="sceneblur" aria-hidden="true"></div>
        <div class="scene-shell" data-testid="page-scene">
          <div class="scene-scale" data-region="scene"></div>
        </div>
      </div>
      <div class="session-region" data-region="session" data-testid="session-region"></div>
      <div data-region="music"></div>
      <div data-region="drawer" tabindex="-1"></div>
      <div class="toast-stack">
        <div class="toasts alerts" role="alert" data-region="alert"></div>
        <div class="toasts" role="status" aria-live="polite" data-region="status"></div>
      </div>
      <div data-region="quickorders"></div>
      <div data-region="dialog"></div>
      <div data-region="guide"></div>
      </div>
      <div data-region="prologue"></div>
    </div>`;
    const region = (name: string): HTMLElement => root.querySelector<HTMLElement>(`[data-region="${name}"]`)!;
    this.regions = {
      scene: region('scene'),
      banner: region('banner'),
      drawer: region('drawer'),
      dialog: region('dialog'),
      status: region('status'),
      alert: region('alert'),
      prologue: region('prologue'),
      quicknav: region('quicknav'),
      session: region('session'),
      sceneblur: region('sceneblur'),
      guide: region('guide'),
      music: region('music'),
      quickorders: region('quickorders'),
    };
    // 音频引擎在首次可信手势时创建 Context；无音乐资源时仍保留合成音效，只是不显示音乐控件。
    this.music = new GameAudio(opts.music?.assets ?? gameMusicAssets(), this.prefs, {
      ...browserGameAudioDeps(),
      ...opts.music?.deps,
    });
    this.music.onChange = () => this.updateMusic();
    this.coinFeeder = new CoinFeeder({
      root,
      allowed: () => !this.disposed && this.ui.dialog?.id === 'credit-insert' && this.reason({ type: 'InsertCoins', amountMinor: this.config.currency.moneyScale }) === null,
      insert: () => {
        const ok = this.act({ type: 'InsertCoins', amountMinor: this.config.currency.moneyScale });
        if (ok) this.noteTutorialCoinInserted();
        return ok;
      },
      reducedMotion: () => this.prefs.reducedMotion,
    });
    if (!this.prefs.prologueSeen && !(this.prev && tutorialFacts(this.prev).completed)) {
      this.story = this.newStory('first');
      this.tryOpeningMusic();
    }
    if (this.story !== null) this.music.suspend('prologue');
    // 首次可信点击/按键补开当前页面的音频；序章和经营音乐各自持有生命周期。
    const wake = (): void => {
      if (this.disposed) return;
      if (this.story === null) void this.music.unlock();
      else void this.audio?.unlock();
    };
    this.listen(root.ownerDocument, 'pointerdown', (e) => { if (e.isTrusted) wake(); }, true);
    this.listen(root.ownerDocument, 'keydown', (e) => {
      if ((e as KeyboardEvent).isTrusted) wake();
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes((e as KeyboardEvent).key)) root.setAttribute('data-contour-input', 'keyboard');
    }, true);
    root.setAttribute('data-contour-input', 'pointer');
    let contourPointer: { x: number; y: number } | null = null;
    this.listen(root, 'pointercancel', () => root.setAttribute('data-contour-inactive', ''));
    this.listen(root.ownerDocument.defaultView, 'blur', () => root.setAttribute('data-contour-inactive', ''));
    this.listen(root, 'pointerdown', (e) => {
      const pointer = e as PointerEvent;
      contourPointer = { x: pointer.clientX, y: pointer.clientY };
      root.removeAttribute('data-contour-inactive');
      root.setAttribute('data-contour-input', 'pointer');
    });
    this.listen(root, 'pointermove', (e) => {
      const pointer = e as PointerEvent;
      // Layout changes can retain :hover and emit a stationary pointer event.
      // Only actual movement takes visual ownership back from the keyboard.
      if (contourPointer?.x === pointer.clientX && contourPointer.y === pointer.clientY) return;
      contourPointer = { x: pointer.clientX, y: pointer.clientY };
      root.removeAttribute('data-contour-inactive');
      root.setAttribute('data-contour-input', 'pointer');
    });
    this.listen(root, 'focusin', (e) => {
      root.removeAttribute('data-contour-inactive');
      if ((e.target as Element | null)?.matches(':focus-visible')) root.setAttribute('data-contour-input', 'keyboard');
    });
    this.listen(root, 'focusout', (e) => {
      const id = this.toastAwaitingBlur;
      if (id === null || !(e.target as Element | null)?.closest(`[data-key="t${id}"]`)) return;
      this.toastAwaitingBlur = null;
      const generation = this.toastGeneration;
      // Let the browser finish transferring focus before expiring the protected
      // message. Repeated renders/focusout events cannot enqueue another retry.
      this.timer(() => this.expireToast(id, generation), 0);
    });
    this.listen(root, 'click', (e) => this.onClick(e as MouseEvent));
    this.listen(root, 'change', (e) => this.onChange(e));
    // details 的 toggle 不冒泡，用捕获阶段记录展开态；重绘后仍保持手动投币区打开。
    this.listen(root, 'toggle', (e) => this.onToggle(e), true);
    this.listen(root, 'error', (e) => this.onAssetError(e), true);
    this.listen(root.ownerDocument, 'keydown', (e) => this.onKey(e as KeyboardEvent));
    this.listen(root.ownerDocument, 'visibilitychange', () => this.onVisibility());
    this.listen(root.ownerDocument.defaultView, 'pagehide', (e) => {
      this.story?.pause('hidden');
      this.audio?.sync();
      this.music.suspend('hidden');
      this.completePendingNow();
      // BFCache保留冻结实例供pageshow续播；真正卸载关闭Context并释放UI订阅。
      if (!(e as PageTransitionEvent).persisted) this.dispose();
    });
    this.listen(root.ownerDocument.defaultView, 'pageshow', () => {
      this.music.resume('hidden');
      this.onVisibility();
    });
    this.listen(root.ownerDocument.defaultView, 'resize', () => {
      this.fitScene();
      this.measureOverlays();
      this.syncGuide();
      this.syncWorkshopLink();
    });
    void root.ownerDocument.fonts?.ready.then(() => { if (!this.disposed) this.fitScene(); });
    this.listen(root.ownerDocument.defaultView, 'scroll', () => { this.syncGuide(); this.syncWorkshopLink(); }, true);
    const RO = root.ownerDocument.defaultView?.ResizeObserver;
    if (typeof RO === 'function') {
      const ro = new RO(() => { this.measureOverlays(); this.fitScene(); });
      ro.observe(this.regions.banner);
      const sceneShell = root.querySelector('.scene-shell');
      if (sceneShell) ro.observe(sceneShell);
      const stack = root.querySelector<HTMLElement>('.toast-stack');
      if (stack !== null) ro.observe(stack);
      this.cleanup.push(() => ro.disconnect());
    }
    this.cleanup.push(this.game.subscribe((state, events, status) => this.onGame(state, events, status)));
    this.applyPrefs();
    this.fitScene();
    this.resumePendingSpin();
    this.grantDailyIncome();
    this.render();
    this.queueStartCustomerFlow();
  }

  private listen(target: EventTarget | null, name: string, fn: EventListener, capture = false): void {
    target?.addEventListener(name, fn, capture);
    this.cleanup.push(() => target?.removeEventListener(name, fn, capture));
  }

  /** 挂载者释放UI；Game的所有权仍在浏览器会话。迟到回调、监听和音频全部失效。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ui.page === 'visit' && this.ui.visitView !== 'home') this.game.setVisitSelection(null);
    this.cancelLeave();
    this.coinFeeder.dispose();
    this.animGen++;
    this.importReadSeq++;
    this.story?.dispose();
    this.story = null;
    this.audio?.dispose();
    this.audio = null;
    this.music.dispose();
    for (const fn of this.cleanup.splice(0)) fn();
  }

  /**
   * 当前页 1586×992 舞台的可视矩形（视口坐标）。通用确认弹窗按它定位与缩放，
   * 切页时坐标系只跟当前舞台；同页残留的隐藏舞台宽度为 0，不参与。
   */
  private pageStageRect(): DOMRect | null {
    if (this.ui.page === 'scene') {
      const r = this.regions.scene.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    }
    const stages = this.regions.drawer.querySelectorAll<HTMLElement>(
      '.sys-stage, .ws-stage, .search-stage, .shop-stage, .visit-stage, .phone-stage, .mc-board, .inv-stage',
    );
    for (const el of stages) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return r;
    }
    return null;
  }

  /**
   * R4 回看卡默认放在任务手机左边的空处（左右各留 8px），宽度不超过空处。
   * 空处放不下 REVIEW_MIN_ROOM 宽的卡（390–600 这类窄屏）时才改压在右侧任务板上，不挡手机。
   * 每次重绘和 resize 后都经 fitScene 重算。
   */
  private placeStageReview(taskPhone: HTMLElement | null): void {
    const card = this.regions.quickorders.querySelector<HTMLElement>('.growth-stage-notice.is-review');
    const board = this.regions.quickorders.querySelector<HTMLElement>('.task-panel-body');
    if (card === null) {
      board?.removeAttribute('inert');
      return;
    }
    const room = taskPhone === null ? 0 : Math.floor(taskPhone.getBoundingClientRect().left - 16);
    const overBoard = room < REVIEW_MIN_ROOM;
    // 覆板时让回看和旁边仍可用的手机共享焦点环，关闭或移到宽屏就恢复任务板。
    if (overBoard && board?.contains(card.ownerDocument.activeElement)) {
      card.querySelector<HTMLElement>('h4')?.focus();
    }
    board?.toggleAttribute('inert', overBoard);
    card.classList.toggle('is-over-board', overBoard);
    if (overBoard) {
      card.style.removeProperty('--review-room');
      const dialog = this.regions.quickorders.querySelector<HTMLElement>('.quick-orders');
      const dialogRect = dialog?.getBoundingClientRect();
      const boardRect = board?.getBoundingClientRect();
      const overTop = boardRect && boardRect.height > 0 && dialogRect && dialogRect.height > 0
        ? Math.max(8, Math.ceil(boardRect.top - dialogRect.top) + 8)
        : Math.max(8, (board?.offsetTop ?? 0) + 8);
      card.style.setProperty('--review-over-top', `${overTop}px`);
    } else {
      card.style.removeProperty('--review-over-top');
      card.style.setProperty('--review-room', `${room}px`);
    }
  }

  /** 画面与热区共享变换；导航留在未缩放的布局行。 */
  private fitScene(): void {
    const taskPhone = this.regions.quickorders.querySelector<HTMLElement>('[data-testid="task-phone"]');
    if (taskPhone !== null) taskPhone.style.setProperty('--task-phone-scale', String((taskPhone.getBoundingClientRect().width || 543) / 543));
    this.placeStageReview(taskPhone);
    const doc = this.opts.root.ownerDocument;
    const el = this.opts.root.querySelector<HTMLElement>('.app');
    const shell = this.opts.root.querySelector<HTMLElement>('.scene-shell');
    const width = shell?.clientWidth || this.opts.root.clientWidth || doc.documentElement.clientWidth || doc.defaultView?.innerWidth || 0;
    const height = shell?.clientHeight || doc.defaultView?.innerHeight || 800;
    if (el === null || width <= 0) return;
    // #139／R32：插画场景是 1586×992 设计舞台，上下画外栏各 56 屏幕像素（壳高已是视口减 112）。
    // 舞台按 contain 等比缩放（s=min(W/1586,(H-112)/992)）整幅可见，不再按宽度铺满裁掉天花/地面。灰盒仍是 1280×800。
    const art = this.regions.scene.querySelector('.scene-illustrated') !== null;
    if (art) {
      const fit = containFit(width, height);
      el.style.setProperty('--scene-scale', String(fit.scale));
      el.style.setProperty('--scene-shift', '0px');
    } else {
      const cover = width / Math.max(1, height) >= 1.3;
      const raw = cover ? Math.max(width / 1280, height / 800) : Math.min(width / 1280, height / 800);
      // 大屏把画布放大到 1.25 即止：再大在 Chromium 合成层上会出现纹理平铺伪影，周边由模糊场景填满。
      el.style.setProperty('--scene-scale', String(Math.min(1.25, raw)));
      el.style.setProperty('--scene-shift', '0px');
    }
    const vw = doc.defaultView?.innerWidth || width;
    const toastH = this.opts.root.querySelector<HTMLElement>('.toast-stack')?.offsetHeight ?? 0;
    const vh = Math.max(1, (doc.defaultView?.innerHeight || height) - this.regions.banner.offsetHeight - toastH);
    // 大门 L02 与其他弹窗不同：它是 1586×992 舞台上的原位层，随场景一起缩放/平移，
    // 不按视口固定居中。设计坐标（532,249,706,475）来自 R18/L02 原图，弹窗中心因此比舞台中心右 91、上 20 设计像素。
    const sceneRect = this.regions.scene.getBoundingClientRect();
    if (sceneRect.width > 0) {
      el.style.setProperty('--door-scale', String(sceneRect.width / 1586));
      el.style.setProperty('--door-left', `${sceneRect.left}px`);
      el.style.setProperty('--door-top', `${sceneRect.top}px`);
    }
    // R30 通用确认弹窗：固定 1586×992 设计舞台（设计框 D[430,260,740,≥400]）。弹窗尺寸与系统页一致，
    // 不随各页 contain 规则改变；遮罩另按当前页舞台铺满 77% 黑。
    const dlgScale = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--dlg-scale', String(dlgScale));
    el.style.setProperty('--dlg-left', `${(vw - 1586 * dlgScale) / 2}px`);
    el.style.setProperty('--dlg-top', `${56 + (vh - 112 - 992 * dlgScale) / 2}px`);
    const dlgStage = this.pageStageRect();
    if (dlgStage !== null) {
      el.style.setProperty('--shade-scale', String(dlgStage.width / 1586));
      el.style.setProperty('--shade-left', `${dlgStage.left}px`);
      el.style.setProperty('--shade-top', `${dlgStage.top}px`);
    } else {
      el.style.setProperty('--shade-scale', String(dlgScale));
      el.style.setProperty('--shade-left', `${(vw - 1586 * dlgScale) / 2}px`);
      el.style.setProperty('--shade-top', `${56 + (vh - 112 - 992 * dlgScale) / 2}px`);
    }
    // 水果机页同为 1586×992 舞台：整幅 contain（1280×720 与 1440×900 都不裁控件），左右余量交给 .mc-band。
    const board = containFit(vw, Math.max(1, vh - 112));
    el.style.setProperty('--board-scale', String(board.scale));
    el.style.setProperty('--board-shift', `${board.shift}px`);
    el.style.setProperty('--board-band', `${board.band}px`);
    // #139 库存 L03：整页 1586×992 舞台按视口等比 contain，左右余量由原画木料填满（不裁主要纸面/按钮）。
    const inv = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--inv-scale', String(inv));
    // #139 手机 L07/L09：四页签共用同一 1586×992 舞台，切签不跳框。
    // R54：与 R18 系统/改装页一致，上下各留 56 屏幕像素画外栏，屏体回到 D[706,90,478,777] 的参考尺度。
    const phone = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--phone-scale', String(phone));
    // #139 系统 L11：三页共用同一 1586×992 舞台；R19 起上下各留 56 屏幕像素画外栏，舞台在中间 contain，切页不跳框。
    const sys = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--sys-scale', String(sys));
    // #139 接待 L08：三视图共用同一 1586×992 舞台，切视图不重排左景/人物/右板。
    // R54：恢复 R18 上下各 56 屏幕像素画外栏，舞台在中间 contain；右板不再被 1440 视口切边。
    const visit = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--visit-scale', String(visit));
    // #139 R29 改装 L06：R18 上下各 56 屏幕像素画外栏，舞台在中间 1586×992 等比 contain。
    const ws = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--ws-scale', String(ws));
    // #141 R31 开场序章：与改装同构，上下 56 屏幕像素画外栏，1586×992 舞台 contain。
    el.style.setProperty('--prologue-scale', String(Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992)));
    // #139 R24 搜箱 L05：活动/完成/无任务共用同一 1586×992 桌面与箱壳；R18 起上下各留 56 屏幕像素画外栏。
    const search = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--search-scale', String(search));
    // #139 商店 L04a/b/c：四页共用同一 1586×992 舞台，切页不跳框。
    const shop = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--shop-scale', String(shop));
    // R27 旧货铺首页：R18 上下各 56 屏幕像素画外栏，中间舞台 content 等比 contain。
    const shopHome = Math.min(Math.max(1, vw) / 1586, Math.max(1, vh - 112) / 992);
    el.style.setProperty('--shop-home-scale', String(shopHome));
    // HUD/账单等实时面复用原画木料与纸面（353 库 material-wood / material-paper）。
    for (const [name, id] of [['--mat-wood', 'material-wood'], ['--mat-paper', 'material-paper']] as const) {
      const url = assetUrl(id);
      el.style.setProperty(name, url === null ? 'none' : `url("${url}")`);
    }
    this.placeGrowthBubble();
  }

  /**
   * 气泡宽 300px（空档不够时收到不少于 260px），放在水果机右缘 + 8px 和视口右缘 − 8px 之间。
   * 箭头始终落在气泡上沿以内；按钮中心到不了这个范围时，平移整块气泡。
   */
  private placeGrowthBubble(): void {
    const bubble = this.opts.root.querySelector<HTMLElement>('[data-testid=growth-summary]');
    const button = this.opts.root.querySelector<HTMLElement>('[data-testid=quick-order-overlay]');
    const arrow = this.opts.root.querySelector<HTMLElement>('[data-testid=growth-bubble-arrow]');
    const view = this.opts.root.ownerDocument.defaultView;
    if (bubble === null || button === null || arrow === null || view === null) return;
    const buttonRect = button.getBoundingClientRect();
    if (buttonRect.width < 2) return;
    const margin = 8;
    const preferred = 300;
    const minWidth = 260;
    const inset = 16;
    const arrowSize = 20;
    const viewportRight = view.innerWidth - margin;
    const machine = machinePageRect(this.opts.root);
    const slotLeft = machine === null ? margin : Math.max(margin, machine.rect.right + margin);
    const slotWidth = viewportRight - slotLeft;
    const width = slotWidth >= preferred ? preferred : Math.max(minWidth, slotWidth);
    const center = buttonRect.left + buttonRect.width / 2;
    const tipPad = inset + arrowSize / 2;
    const minLeftForArrow = center - (width - tipPad);
    const maxLeftForArrow = center - tipPad;
    const minLeftInSlot = slotLeft;
    const maxLeftInSlot = viewportRight - width;
    let left: number;
    const slotLo = Math.max(minLeftInSlot, minLeftForArrow);
    const slotHi = Math.min(maxLeftInSlot, maxLeftForArrow);
    if (minLeftInSlot <= maxLeftInSlot && slotLo <= slotHi) {
      left = Math.max(slotLo, Math.min(slotHi, center - width / 2));
    } else {
      const viewLo = Math.max(margin, minLeftForArrow);
      const viewHi = Math.min(viewportRight - width, maxLeftForArrow);
      if (viewLo <= viewHi) left = Math.max(viewLo, Math.min(viewHi, maxLeftInSlot));
      else left = Math.max(margin, Math.min(viewportRight - width, center - width / 2));
    }
    const anchor = bubble.parentElement;
    const anchorRect = anchor?.getBoundingClientRect() ?? buttonRect;
    const top = buttonRect.bottom + 12;
    bubble.style.width = `${width}px`;
    bubble.style.maxWidth = 'none';
    bubble.style.minWidth = '0px';
    bubble.style.left = `${left - anchorRect.left}px`;
    bubble.style.top = `${top - anchorRect.top}px`;
    bubble.style.right = 'auto';
    const minArrow = left + inset;
    const maxArrow = left + width - inset - arrowSize;
    const arrowLeft = Math.max(minArrow, Math.min(maxArrow, center - arrowSize / 2));
    arrow.style.left = `${arrowLeft - anchorRect.left}px`;
    arrow.style.top = `${top - 10 - anchorRect.top}px`;
  }

  // ── 渲染 ────────────────────────────────────────────

  private ctx(): Ctx {
    const state = this.game.getState();
    const status = this.game.status();
    return {
      config: this.config,
      today: (this.opts.today ?? localDate)(),
      state,
      status,
      ui: this.ui,
      prefs: this.prefs,
      block: modeBlock(status, state !== null),
      unsaved: this.game.hasUnsavedProgress(),
      lock: this.game.writerLock(),
      scale: this.config.currency.moneyScale,
    };
  }

  invalidate(): void {
    if (this.disposed || this.scheduled) return;
    this.scheduled = true;
    const run = (): void => {
      this.scheduled = false;
      this.render();
    };
    if (this.opts.schedule) this.opts.schedule(run);
    else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  render(): void {
    if (this.disposed) return;
    const toastHadFocus = !!this.opts.root.ownerDocument.activeElement?.closest('.toast [data-action=toast-dismiss]');
    this.maybeAutoFinishOpening();
    this.maybePresentFruit();
    this.audio?.sync();
    const phoneState = this.game.getState();
    if (phoneState !== null) {
      const visible = this.story === null && this.ui.dialog === null && (this.quickOrdersOpen || this.ui.page === 'orders') && this.ui.phoneTab !== 'prices'
        ? this.ui.phoneTab : undefined;
      const read = readPhone(phoneState, this.prefs.phoneRead, visible);
      if (JSON.stringify(read) !== JSON.stringify(this.prefs.phoneRead)) {
        this.opts.prefs.set({ phoneRead: read });
        this.prefs = this.opts.prefs.get();
      }
    }
    const ctx = this.ctx();
    const content = this.opts.root.querySelector<HTMLElement>('.game-content');
    content?.toggleAttribute('inert', this.story !== null);
    content?.setAttribute('aria-hidden', String(this.story !== null));
    const shell = this.opts.root.querySelector<HTMLElement>('.scene-shell');
    const drawerOpen = this.ui.page !== 'scene';
    this.opts.root.querySelector<HTMLElement>('.skip')?.toggleAttribute('hidden', drawerOpen || this.quickOrdersOpen);
    shell?.setAttribute('aria-hidden', drawerOpen ? 'true' : 'false');
    shell?.toggleAttribute('inert', drawerOpen || this.quickOrdersOpen);
    shell?.setAttribute('aria-hidden', String(drawerOpen || this.quickOrdersOpen));
    const sceneArt = assetUrl('scene-counter-fanless');
    this.regions.sceneblur.style.backgroundImage = sceneArt === null ? '' : `url("${sceneArt}")`;
    // 近景页的背景舞台不可交互；返回时再按最新领域状态绘制，避免后台反复重排。
    if (!drawerOpen || this.sceneDirty) { patch(this.regions.scene, renderScene(ctx)); this.sceneDirty = false; }
    const chrome = renderGlobalChrome(ctx, { settings: this.ui.page === 'machine' ? renderMachineDisplaySettings(ctx) : '' });
    if (chrome !== this.chromeHtml) { patch(this.regions.quicknav, chrome); this.chromeHtml = chrome; }
    this.regions.quicknav.toggleAttribute('inert', this.quickOrdersOpen || this.ui.dialog !== null);
    this.regions.quicknav.setAttribute('aria-hidden', String(this.quickOrdersOpen || this.ui.dialog !== null));
    // 无进度会话页：窄屏时场景画布按比例缩小，按钮会低于 44px；在画布外以原尺寸再呈现一份（CSS 只显示其一）。
    patch(this.regions.session, ctx.state === null ? renderSessionPage(ctx) : '');
    this.regions.session.toggleAttribute('inert', drawerOpen || this.quickOrdersOpen);
    patch(this.regions.banner, renderBanner(ctx) + (this.ui.page === 'scene' ? renderRepairGoal(ctx) : ''));
    const phoneScroll = [...this.regions.drawer.querySelectorAll<HTMLElement>('[data-scroll-keep]')]
      .map((el) => [el.getAttribute('data-scroll-keep') ?? '', el.scrollTop] as const);
    patch(this.regions.drawer, this.renderDrawer(ctx));
    for (const [key, top] of phoneScroll) {
      const el = key === '' ? null : this.regions.drawer.querySelector<HTMLElement>(`[data-scroll-keep="${key}"]`);
      if (el !== null && el.scrollTop !== top) el.scrollTop = top;
    }
    for (const legacy of this.regions.drawer.querySelectorAll<HTMLElement>('.sys-chrome,.visit-chrome,.ws-chrome,.search-chrome,.shop-chrome,.drawer-bar,.mc-back,.mc-settings,.mc-funds,.inv-back,.inv-close,[data-testid="inventory-wallet"]')) {
      legacy.hidden = true;
      legacy.setAttribute('inert', '');
      legacy.setAttribute('aria-hidden', 'true');
    }
    this.regions.drawer.toggleAttribute('inert', this.quickOrdersOpen);
    this.regions.drawer.setAttribute('aria-hidden', String(this.quickOrdersOpen));
    patch(this.regions.quickorders, this.quickOrdersOpen ? renderQuickOrders(ctx) : '');
    this.regions.quickorders.toggleAttribute('inert', this.ui.dialog !== null);
    this.regions.quickorders.setAttribute('aria-hidden', String(this.ui.dialog !== null));
    patch(this.regions.dialog, this.renderDialog(ctx));
    patch(this.regions.guide, this.story === null && !this.quickOrdersOpen && this.guideEnabled ? renderGuide(ctx, this.musicReady()) : '');
    const notice = this.currentToast();
    patch(this.regions.status, notice && notice.kind !== 'error' ? this.toastHtml(notice) : '');
    patch(this.regions.alert, notice?.kind === 'error' ? this.toastHtml(notice) : '');
    patch(this.regions.prologue, renderPrologue(this.story?.view() ?? null, this.prologueTimer(ctx.status, ctx.state), ctx.state !== null, this.soundView(), ctx.state ? tutorialFacts(ctx.state).availableWhole : undefined, ctx.state ? tutorialFacts(ctx.state).completed : false, ctx.block, hudWallet(ctx, { cls: 'pg-wallet', testid: 'prologue-wallet', compact: true }), this.prefs.reducedMotion));
    preparePrologueFruit(this.regions.prologue);
    // #142：淡出态由 App 持有，重绘时补回属性，不让经营刷新打断过渡。
    this.markLeaving(this.leave !== null);
    patch(this.regions.music, this.story === null ? this.musicView() : '');
    this.regions.music.toggleAttribute('inert', this.quickOrdersOpen || this.ui.dialog !== null);
    this.measureOverlays();
    this.fitScene();
    this.syncGuide();
    this.afterRender();
    if (toastHadFocus && !this.opts.root.ownerDocument.activeElement?.closest('[data-testid=dialog], [data-testid=prologue]')) {
      this.opts.root.querySelector<HTMLElement>('.toast [data-action=toast-dismiss]')?.focus();
    }
    // 在本帧DOM已写入后发声并计时，慢帧不会略过未显示的图标、提前播放下一格声音。
    const afterHop = this.afterHopRender;
    this.afterHopRender = null;
    afterHop?.();
  }

  /**
   * R34：聚光引导按 1586×992 舞台安全区落位。卡片先避开目标、跳过、音乐和本步读数，
   * 再从零交叠候选里取离目标最近的一处；目标缺失/禁用时把真实原因写进卡片，不伪造进度。
   * #184：目标是画外「返回店铺」时，卡片改贴按钮下沿，不跟舞台安全区一起被推远。
   */
  private syncGuide(): void {
    if (!this.guideEnabled) return;
    const layer = this.regions.guide.querySelector<HTMLElement>('[data-testid=guide]');
    this.opts.root.toggleAttribute('data-guide-workbench', layer?.dataset.guideTarget?.includes('hs-workshop') ?? false);
    this.opts.root.removeAttribute('data-guide-contour');
    if (layer === null) return;
    const spot = layer.querySelector<HTMLElement>('[data-guide-spot]');
    const art = layer.querySelector<HTMLElement>('[data-guide-outline]');
    const card = layer.querySelector<HTMLElement>('[data-guide-card]');
    const reason = layer.querySelector<HTMLElement>('[data-guide-reason]');
    if (layer.dataset.guideStep === 'finish-welcome' && card !== null) {
      const vw = this.opts.root.ownerDocument.defaultView?.innerWidth ?? 1280;
      const vh = this.opts.root.ownerDocument.defaultView?.innerHeight ?? 720;
      card.style.left = `${Math.max(12, (vw - (card.offsetWidth || 380)) / 2)}px`;
      card.style.top = `${Math.max(68, (vh - (card.offsetHeight || 200)) / 2)}px`;
      card.style.visibility = 'visible';
      layer.dataset.guideClean = 'true';
      return;
    }
    if (spot === null || card === null) return;
    // 目标按优先级回退：设备热点不可见、或缩得太小不好点时，改指后面的等价控件（最后一项只要可见即可）。
    const candidates = (layer.dataset.guideTarget ?? '').split(GUIDE_FALLBACK).filter((sel) => sel !== '');
    let target: HTMLElement | null = null;
    outer: for (const [i, sel] of candidates.entries()) {
      for (const el of this.opts.root.querySelectorAll<HTMLElement>(sel)) {
        if (el.getClientRects().length === 0) continue;
        // 抽屉打开时场景热点仍在 DOM（aria-hidden/inert）；引导只指当前可见页的控件。
        if (el.closest('[inert], [aria-hidden="true"]') !== null) continue;
        const box = el.getBoundingClientRect();
        if (i < candidates.length - 1 && Math.min(box.width, box.height) < 20) continue;
        target = el;
        break outer;
      }
    }
    const doc = this.opts.root.ownerDocument;
    const vw = doc.defaultView?.innerWidth ?? 0;
    const vh = doc.defaultView?.innerHeight ?? 0;
    // 目标缺失/禁用：卡片仍给说明与真实原因；试启动步骤在点击前隐藏禁用原因，保留发现感。
    const state = guideTargetState(target);
    const missingText = layer.dataset.guideMissing ?? '这一步的目标现在不在页面上；按提示回到上一页。';
    const disabledText = state === 'disabled' && target !== null ? guideDisabledReason(target) : '';
    const reasonText = state === 'missing' ? missingText : layer.dataset.guideMuteReason === 'true' ? '' : disabledText;
    layer.dataset.guideState = state;
    layer.dataset.guideReason = reasonText;
    if (reason !== null) {
      reason.hidden = reasonText === '';
      reason.textContent = reasonText === '' ? '' : state === 'disabled' ? `暂时不可用：${reasonText}` : reasonText;
    }
    // 安全区/设计光效只跟当前页舞台：场景取 .scene-scale；抽屉只看当前抽屉里宽度非 0 的舞台。
    // 不能 root.querySelector 全页第一个 .scene-scale，否则后台场景会抢到购箱/改装等页的坐标。
    const stage = this.ui.page === 'scene'
      ? this.opts.root.querySelector<HTMLElement>('.scene-scale')
      : [...this.regions.drawer.querySelectorAll<HTMLElement>('.sys-stage, .ws-stage, .search-stage, .shop-stage, .visit-stage, .phone-stage, .mc-board, .inv-stage')]
        .find((el) => el.getBoundingClientRect().width > 0) ?? null;
    let safe = { left: 12, top: 12, width: Math.max(0, vw - 24), height: Math.max(0, vh - 24) };
    if (stage !== null) {
      const s = stage.getBoundingClientRect();
      const left = Math.max(12, s.left + 10);
      const top = Math.max(12, s.top + 10);
      const right = Math.min(vw - 12, s.right - 10);
      const bottom = Math.min(vh - 12, s.bottom - 10);
      if (right - left >= 320 && bottom - top >= 180) safe = { left, top, width: right - left, height: bottom - top };
    }
    // 原因行先落 DOM，再量卡片，避免“禁用/缺目标”时卡片高度变了却按旧高度避让。
    // 上一步若为返回键收过宽度，先清掉再量自然宽度。
    card.style.width = '';
    card.style.maxWidth = '';
    const cardW = card.offsetWidth || 380;
    const cardH = card.offsetHeight || 180;
    let targetRect: { left: number; top: number; width: number; height: number } | null = null;
    if (target !== null) {
      // Selecting a repair part now uses a button inside its information card.
      // Light and avoid the whole card while keeping the real button as the action/focus target.
      const partPicking = layer.dataset.guideStep === 'drive-pick' || layer.dataset.guideStep === 'power-pick';
      const visualTarget = partPicking ? target.closest<HTMLElement>('.ws-part-card') ?? target : target;
      const r = visualTarget.getBoundingClientRect();
      targetRect = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    const contour = target?.dataset.sceneContour ? sceneContourForTestId(target.dataset.testid) : null;
    if (contour) this.opts.root.dataset.guideContour = contour.id;
    // 按真实路径边界定位卡片，不能拿全画布 button 的 DOM 框当物体框。
    if (contour && stage) {
      const bounds = target?.closest('[data-contour-target]')?.querySelector<SVGPathElement>('[data-contour-bounds]')?.getBBox();
      const r = stage.getBoundingClientRect();
      if (bounds) targetRect = { left:r.left+bounds.x*r.width/1586, top:r.top+bounds.y*r.height/992,
        width:bounds.width*r.width/1586, height:bounds.height*r.height/992 };
    }
    // 开口与描边分别消费设计路径，保持工作台 #150 契约。

    const dim = layer.querySelector<SVGElement>('[data-guide-dim]');
    const hole = layer.querySelector<SVGPathElement>('[data-guide-dim-path]');
    if (dim !== null && hole !== null) {
      dim.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      const geometry = contour ? { spotD: contour.spotD ?? contour.d } : target?.dataset.testid === 'hs-workshop' ? workbenchGeometry() : null;
      if (geometry !== null && stage !== null) {
        const r = stage.getBoundingClientRect();
        hole.setAttribute('d', geometry.spotD);
        hole.setAttribute('transform', `translate(${r.left} ${r.top}) scale(${r.width / 1586} ${r.height / 992})`);
        // 全画布裁切热点的 DOM 框不能用作卡片定位框，改用桌沿的可见中心。
        if (!contour) targetRect = { left: r.left + 1260 * r.width / 1586, top: r.top + 437 * r.height / 992, width: 326 * r.width / 1586, height: 300 * r.height / 992 };
      } else {
        hole.removeAttribute('transform');
        const r = targetRect;
        const pad = 9;
        hole.setAttribute('d', r === null ? '' : `M${r.left - pad},${r.top - pad}h${r.width + pad * 2}v${r.height + pad * 2}h${-r.width - pad * 2}Z`);
      }
    }
    // R25：有设计轮廓件时按 1586×992 舞台整页贴图；没有设计件才退回细金线 focus ring。
    const outlineMode = art?.dataset.guideOutlineMode ?? 'canvas';
    const outlineBbox = (art?.dataset.guideOutlineBbox ?? '').split(',').map(Number);
    const targetBbox = outlineBbox.length === 4 && outlineBbox.every((n) => Number.isFinite(n) && n >= 0)
      ? outlineBbox as [number, number, number, number]
      : null;
    const targetSize = targetBbox === null ? null : [targetBbox[2] - targetBbox[0], targetBbox[3] - targetBbox[1]] as const;
    const useOutline = targetRect !== null && art !== null
      && (outlineMode === 'canvas' ? stage !== null : targetSize !== null && targetSize[0] > 0 && targetSize[1] > 0);
    if (art !== null) {
      const img = art.querySelector<HTMLImageElement>('img');
      if (useOutline) {
        if (outlineMode === 'target' && targetBbox !== null && targetSize !== null) {
          const [bx, by] = targetBbox;
          const [bw, bh] = targetSize;
          const sx = targetRect!.width / bw;
          const sy = targetRect!.height / bh;
          art.style.display = 'block';
          art.style.left = `${targetRect!.left}px`;
          art.style.top = `${targetRect!.top}px`;
          art.style.width = `${targetRect!.width}px`;
          art.style.height = `${targetRect!.height}px`;
          if (img !== null) {
            img.style.position = 'absolute';
            img.style.left = `${-bx * sx}px`;
            img.style.top = `${-by * sy}px`;
            img.style.width = `${1586 * sx}px`;
            img.style.height = `${992 * sy}px`;
          }
        } else {
          const s = stage!.getBoundingClientRect();
          art.style.display = 'block';
          art.style.left = `${s.left}px`;
          art.style.top = `${s.top}px`;
          art.style.width = `${s.width}px`;
          art.style.height = `${s.height}px`;
          if (img !== null) {
            img.style.position = 'absolute';
            img.style.left = '0';
            img.style.top = '0';
            img.style.width = '100%';
            img.style.height = '100%';
          }
        }
      } else {
        art.style.display = 'none';
      }
    }
    if (targetRect !== null && !useOutline) {
      // 5px 余量 + 3px 金线全部画在框内；框只贴目标本身，不把相邻热点一起圈进来。
      const pad = 5;
      spot.style.display = 'block';
      spot.style.left = `${Math.max(0, targetRect.left - pad)}px`;
      spot.style.top = `${Math.max(0, targetRect.top - pad)}px`;
      spot.style.width = `${Math.max(4, targetRect.width + pad * 2)}px`;
      spot.style.height = `${Math.max(4, targetRect.height + pad * 2)}px`;
    } else {
      spot.style.display = 'none';
    }
    // “先按一下启动”的透明命中区与聚光贴同一真实 bbox；缺目标时不铺一块隐形可点区。
    const hit = layer.querySelector<HTMLElement>('[data-guide-hit]');
    if (hit !== null) {
      if (targetRect === null) {
        hit.style.display = 'none';
      } else {
        hit.style.display = 'block';
        hit.style.left = `${targetRect.left}px`;
        hit.style.top = `${targetRect.top}px`;
        hit.style.width = `${targetRect.width}px`;
        hit.style.height = `${targetRect.height}px`;
      }
    }
    const blockers: Array<{ left: number; top: number; width: number; height: number }> = [];
    const addBlocker = (el: Element | null | undefined): void => {
      if (el === null || el === undefined) return;
      if (target !== null && (el === target || el.contains(target) || target.contains(el))) return;
      if (el.getClientRects().length === 0) return;
      if (el.closest('[inert], [aria-hidden="true"]') !== null) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      blockers.push({ left: r.left, top: r.top, width: r.width, height: r.height });
    };
    // R11：跳过键、开声入口与右下音乐在引导之上可见可点；卡片与它们保持间距。
    addBlocker(layer.querySelector<HTMLElement>('.guide-skip-fixed'));
    addBlocker(layer.querySelector<HTMLElement>('.guide-audio'));
    addBlocker(this.regions.music.querySelector<HTMLElement>('.music-dock'));
    const keep = layer.dataset.guideKeep;
    if (keep !== undefined && keep !== '') {
      for (const el of this.opts.root.querySelectorAll<HTMLElement>(keep)) addBlocker(el);
    }
    // 返回键在舞台上方的画外栏里。安全区从舞台顶再往下收，卡片会被夹在舞台左上角
    // （1280×720 离按钮 117.17px，1440×900 离 54.56px）。改贴按钮下沿，并躲开同一高度带上的真实控件。
    const besideTarget = targetRect !== null && targetRect.width >= 8 && targetRect.height >= 8
      && targetRect.top + targetRect.height <= safe.top + 0.5;
    let beside: ReturnType<typeof fitGuideCardBeside> | null = null;
    if (besideTarget && targetRect !== null) {
      const hotspots: Array<{ left: number; top: number; width: number; height: number }> = [];
      for (const el of this.opts.root.querySelectorAll<HTMLElement>('button, a[href], summary, input, select, textarea, [role="button"]')) {
        if (el.closest('[data-guide-card]') !== null) continue;
        if (target !== null && (el === target || el.contains(target) || target.contains(el))) continue;
        if (el.getClientRects().length === 0) continue;
        if (el.closest('[inert], [aria-hidden="true"]') !== null) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        hotspots.push({ left: r.left, top: r.top, width: r.width, height: r.height });
      }
      let height = cardH;
      beside = fitGuideCardBeside({ cardW, cardH: height, viewport: { width: vw, height: vh }, target: targetRect, blockers: [...blockers, ...hotspots] });
      for (let pass = 0; pass < 3 && beside.ok; pass += 1) {
        card.style.width = `${beside.width}px`;
        card.style.maxWidth = `${beside.width}px`;
        const measured = card.offsetHeight || height;
        if (Math.abs(measured - height) < 1) break;
        height = measured;
        beside = fitGuideCardBeside({ cardW, cardH: height, viewport: { width: vw, height: vh }, target: targetRect, blockers: [...blockers, ...hotspots] });
      }
    }
    if (beside?.ok === true) {
      card.style.left = `${beside.left}px`;
      card.style.top = `${beside.top}px`;
      card.style.visibility = 'visible';
      layer.dataset.guideClean = 'true';
      return;
    }
    card.style.width = '';
    card.style.maxWidth = '';
    const p = placeGuideCard({ cardW, cardH, safe, target: targetRect, blockers });
    card.style.left = `${p.left}px`;
    card.style.top = `${p.top}px`;
    // 找不到零交叠位置时宁可只保留聚光与“跳过”，也不让纸卡压住真实按钮。
    card.style.visibility = p.clean ? 'visible' : 'hidden';
    layer.dataset.guideClean = String(p.clean);
  }

  /** 把焦点送到当前引导的真实目标；老板最后一步“继续”后应落在“淘货”，不是跳过。 */
  private focusGuideTarget(): boolean {
    const layer = this.regions.guide.querySelector<HTMLElement>('[data-testid=guide]');
    if (layer === null) return false;
    for (const selector of (layer.dataset.guideTarget ?? '').split(GUIDE_FALLBACK).filter((sel) => sel !== '')) {
      for (const el of this.opts.root.querySelectorAll<HTMLElement>(selector)) {
        if (!shown(el) || el.closest('[inert], [aria-hidden="true"]') !== null) continue;
        el.focus();
        return true;
      }
    }
    return false;
  }

  /**
   * 系统资料夹夹在异常横幅与提示栈之间：横幅、提示不遮挡标题、“返回店铺”与底部动作。
   * 渲染后、窗口尺寸变化及横幅／提示自身尺寸变化（换行变高）时重测；只写 CSS 变量，不重绘、不提交。
   */
  private measureOverlays(): void {
    const app = this.opts.root.querySelector<HTMLElement>('.app');
    if (app === null) return;
    const toastH = this.opts.root.querySelector<HTMLElement>('.toast-stack')?.offsetHeight ?? 0;
    const banner = `${this.regions.banner.offsetHeight}px`;
    const toast = `${toastH}px`;
    if (app.style.getPropertyValue('--banner-h') !== banner) app.style.setProperty('--banner-h', banner);
    if (app.style.getPropertyValue('--toast-h') !== toast) app.style.setProperty('--toast-h', toast);
  }

  private renderDrawer(ctx: Ctx): string {
    const page = this.ui.page;
    if (page === 'scene') return '';
    const coin = ctx.ui.coin;
    const coinFx =
      coin === null
        ? ''
        : `<span class="drawer-coin ${coin.delta > 0 ? 'gain' : 'loss'}" data-key="drawer-coin-${coin.key}" aria-hidden="true">${esc(signedMoney(coin.delta, ctx.scale))}</span>`;
    const barHidden = isSystemPage(page) || page === 'machine' || page === 'inventory' || page === 'visit' || page === 'workshop' || page === 'search' || page === 'shop';
    return `<div class="drawer-backdrop" data-action="drawer-close" aria-hidden="true"></div>
      <section class="drawer${page === 'machine' ? ' drawer-wide' : page === 'inventory' ? ' drawer-inventory' : page === 'orders' ? ' drawer-phone' : page === 'visit' ? ' drawer-visit' : page === 'workshop' ? ' drawer-workshop' : page === 'search' ? ' drawer-search' : page === 'shop' ? ' drawer-shop' : isSystemPage(page) ? ' drawer-system' : ''}" role="region" aria-label="${esc(PAGE_TITLES[page])}" data-testid="drawer">
        <div class="drawer-bar"${barHidden ? ' hidden' : ''}><span class="drawer-kicker">${esc(PAGE_TITLES[page])}</span>${coinFx}
          <button type="button" class="drawer-close" data-action="drawer-close"${page === 'workshop' ? '' : ' data-testid="drawer-close"'}>返回场景 <kbd>Esc</kbd></button></div>
        <div class="drawer-body drawer-body-${page}">${isSystemPage(page) || page === 'inventory' || page === 'workshop' || page === 'shop' ? '' : renderRepairGoal(ctx)}<div class="page page-${page}" data-testid="page-${page}">${this.renderPage(ctx)}</div></div>
      </section>`;
  }

  private toastHtml(t: UiState['toasts'][number]): string {
    const remaining = this.ui.toasts.length - 1;
    return `<div class="toast ${t.kind}" data-key="t${t.id}"><span class="toast-text">${esc(playerDiagnostic(t.text))}</span>${remaining > 0 ? `<span class="toast-remaining">还有 ${remaining} 条</span>` : ''}<button type="button" class="link" data-action="toast-dismiss" data-arg="${t.id}" aria-label="关闭提示">×</button></div>`;
  }

  private renderPage(ctx: Ctx): string {
    const page = this.ui.page;
    if (page === 'scene') return '';
    if (ctx.state === null && !isSystemPage(page)) return renderSessionPage(ctx);
    switch (page) {
      case 'machine':
        return renderMachine(ctx);
      case 'orders':
        return renderPhone(ctx);
      case 'inventory':
        return renderInventory(ctx);
      case 'shop':
        return renderShop(ctx);
      case 'search':
        return renderSearch(ctx);
      case 'workshop':
        return renderWorkshop(ctx);
      case 'visit':
        return renderVisit(ctx);
      case 'recovery':
        return renderRecovery(ctx);
      case 'settings':
        return renderSettings(ctx);
      case 'help':
        return renderHelp(ctx);
    }
  }

  private renderDialog(ctx: Ctx): string {
    const d = this.ui.dialog;
    if (d === null) return '';
    const blocked = d.blocked?.() ?? null;
    void ctx;
    // 大门 L02：真实目的地弹层。R20 按 R18 设计去掉画内 X（R18-DOOR-CLEAN 的净底身份），
    // 只保留目的地卡与“留在店里”；标题/店名/副标题仍为实时文字。框架、缩略图、留店键取 R12 原位层，
    // 目的地只做导航，不新增旅行或费用；关闭走留店、遮罩与 Esc。
    const doorSkin = d.id === 'door' ? (assetUrl('door-modal-clean') ?? assetUrl('door-modal-live')) : null;
    if (doorSkin !== null) {
      return `<div class="backdrop door-backdrop" data-action="dialog-backdrop"></div>
      <div class="dialog door-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" data-testid="dialog" data-key="dlg-${esc(d.id)}">
        <img class="door-skin" src="${esc(doorSkin)}" alt="" aria-hidden="true">
        <h2 id="dialog-title" tabindex="-1" class="door-title">${esc(d.title)}</h2>
        <div class="dialog-body door-body">${d.body()}</div>
        <div class="dialog-actions door-actions"><button type="button" class="door-stay" data-action="dialog-cancel" data-testid="dialog-cancel" aria-label="${esc(d.cancelLabel ?? '留在店里')}">${pageArt('door-stay', 'door-stay-art')}</button></div>
      </div>`;
    }
    // 投币面板保持硬币净件与金额输入的原语义，不并入通用确认纸框。
    if (d.id === 'credit-insert') {
      return this.renderCoinDialog(d, blocked);
    }
    // 通用确认弹窗（R18-UI-22）：1586×992 舞台坐标 D[430,260,740,≥400] 的原生纸本框。
    // 标题 42 / 正文 29 / 按钮 30 设计像素；长文在正文区滚动，按钮固定在框底。
    // R18-SYSTEM-CLEAN 只取局部纸纹净件（R18-CONFIRM-PAPER），缺图回退同色纸面。
    const busy = d.pending === true;
    const paper = assetUrl('R18-CONFIRM-PAPER');
    const state = busy ? 'busy' : blocked === null ? 'default' : 'blocked';
    const cancelLabel = d.cancelLabel ?? (d.confirmLabel === null ? '关闭' : '取消');
    const cancel = `<button type="button" class="paper-btn secondary" data-action="dialog-cancel" data-testid="dialog-cancel"${busy ? ' disabled' : ''}>${esc(cancelLabel)}</button>`;
    const confirm =
      d.confirmLabel === null
        ? ''
        : `<button type="button" class="paper-btn ${d.danger ? 'danger' : 'primary'}" data-action="dialog-confirm" data-testid="dialog-confirm"${blocked === null && !busy ? '' : ' disabled'}>${esc(d.confirmLabel)}</button>`;
    const note = busy
      ? '<p class="reason is-busy" role="status">正在执行，请稍候…</p>'
      : blocked === null
        ? ''
        : `<p class="reason" role="status">${esc(blocked)}</p>`;
    return `<div class="dialog-blocker" data-action="dialog-backdrop"></div>
      <div class="dialog-shade" aria-hidden="true"></div>
      <div class="dialog confirm-dialog${d.id.startsWith('part-') ? ' part-detail-dialog' : ''}${d.id === 'repair-history' ? ' repair-history-dialog' : ''}${d.danger ? ' is-danger' : ''}${d.confirmLabel === null ? ' is-single' : ' is-double'}" role="dialog" aria-modal="true" aria-labelledby="dialog-title" aria-describedby="dialog-body" data-testid="dialog" data-state="${state}" data-key="dlg-${esc(d.id)}"${busy ? ' aria-busy="true"' : ''}>
        ${paper === null ? '' : `<img class="dialog-paper" src="${esc(paper)}" alt="" aria-hidden="true">`}
        <h2 id="dialog-title" tabindex="-1">${esc(d.title)}</h2>
        <div class="dialog-body" id="dialog-body">${d.body()}</div>
        ${note}
        <div class="dialog-actions">${cancel}${confirm}</div>
      </div>`;
  }

  /** 投币面板：保留硬币净件、金额输入与“完成”语义；不套通用确认纸框。 */
  private renderCoinDialog(d: Dialog, blocked: string | null): string {
    const coinSkin = assetUrl('coin-panel-skin');
    const confirm =
      d.confirmLabel === null
        ? ''
        : `<button type="button" class="${d.danger ? 'danger' : 'primary'}" data-action="dialog-confirm" data-testid="dialog-confirm"${blocked === null ? '' : ' disabled'}>${esc(d.confirmLabel)}</button>`;
    return `<div class="backdrop" data-action="dialog-backdrop"></div>
      <div class="dialog coin-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" data-testid="dialog" data-key="dlg-${esc(d.id)}">
        ${coinSkin === null ? '' : `<img class="coin-dialog-skin" src="${esc(coinSkin)}" alt="" aria-hidden="true">`}
        <h2 id="dialog-title" tabindex="-1">${esc(d.title)}</h2>
        <div class="dialog-body">${d.body()}</div>
        <div class="dialog-actions"><button type="button" data-action="dialog-cancel" data-testid="dialog-cancel">${esc(d.cancelLabel ?? '取消')}</button>${confirm}</div>
      </div>`;
  }

  /** 改装预览连线：只认当前选中候选与目标槽的 DOM 矩形，列表滚动/舞台缩放后仍从行边连到槽沿。 */
  private syncWorkshopLink(): void {
    const stage = this.regions.drawer.querySelector<HTMLElement>('.ws-stage');
    const svg = stage?.querySelector<SVGSVGElement>('.ws-preview-link');
    if (stage === null || stage === undefined || svg === null || svg === undefined) return;
    const cand = stage.querySelector<HTMLElement>('.cand[aria-pressed=true]');
    const body = stage.querySelector<HTMLElement>('.ws-mounted-body.preview');
    if (cand === null || body === null) return;
    const sr = stage.getBoundingClientRect();
    if (sr.width <= 0) return;
    const cr = (cand.closest('.ws-part-card') ?? cand).getBoundingClientRect();
    const tray = stage.querySelector('.cand-list')?.getBoundingClientRect();
    svg.style.visibility = tray && (cr.right <= tray.left || cr.left >= tray.right) ? 'hidden' : 'visible';
    const br = body.getBoundingClientRect();
    const k = sr.width / 1586;
    const sx = (Math.max(tray?.left ?? cr.left, Math.min(tray?.right ?? cr.right, cr.left + cr.width / 2)) - sr.left) / k;
    const sy = (cr.top - sr.top) / k;
    const ex = (br.right - sr.left) / k - 10;
    const ey = (br.top - sr.top + br.height / 2) / k;
    const path = svg.querySelector<SVGPathElement>('.ws-preview-path');
    const dot = svg.querySelector<SVGCircleElement>('.ws-preview-dot');
    path?.setAttribute('d', `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${sx.toFixed(1)} ${(sy - 90).toFixed(1)}, ${(ex + 105).toFixed(1)} ${ey.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`);
    dot?.setAttribute('cx', ex.toFixed(1));
    dot?.setAttribute('cy', ey.toFixed(1));
  }

  private pageHeading(): HTMLElement | null {
    const region = this.ui.page === 'scene' ? this.regions.scene : this.regions.drawer;
    return [...region.querySelectorAll<HTMLElement>('h1')].find(h => h.closest('[hidden], [inert], [aria-hidden="true"]') === null && shown(h))
      ?? this.regions.quicknav.querySelector<HTMLElement>('[data-testid=global-title]');
  }

  private afterRender(): void {
    for (const details of this.opts.root.querySelectorAll<HTMLDetailsElement>('[data-testid=campaign-entry]')) {
      details.addEventListener('toggle', () => { this.ui.campaignDetailsOpen = details.open; });
    }
    const currentStage = this.regions.quickorders.querySelector<HTMLElement>('[data-testid=growth-stage][data-current=true]');
    const stageList = currentStage?.closest<HTMLElement>('[data-testid=task-list]');
    if (currentStage !== null && currentStage !== undefined && stageList !== null && stageList !== undefined) {
      const listBox = stageList.getBoundingClientRect();
      const stageBox = currentStage.getBoundingClientRect();
      if (stageBox.top < listBox.top || stageBox.bottom > listBox.bottom) stageList.scrollTop = currentStage.offsetTop - stageList.offsetTop;
    }
    this.coinFeeder.sync();
    // 收购/低价清单：选中行可能不在首屏（默认选第一行有货的品种），滚到可见，详情与选中行不脱节。
    const shopList = this.regions.drawer.querySelector<HTMLElement>('.shop-list-scroll');
    const shopSelected = shopList?.querySelector<HTMLElement>('.buyback-row.is-selected');
    if (shopList !== null && shopList !== undefined && shopSelected !== null && shopSelected !== undefined) {
      const list = shopList.getBoundingClientRect();
      const row = shopSelected.getBoundingClientRect();
      if (row.top < list.top || row.bottom > list.bottom) {
        shopList.scrollTop = shopSelected.offsetTop - shopList.offsetTop - 3;
      }
    }
    if (this.story !== null) {
      // 翻镜、到停点时被替换的控件或标题会丢焦点：退回本镜标题，焦点不漏到 inert 的经营层。
      const doc = this.opts.root.ownerDocument;
      const active = doc.activeElement;
      const lost = active === null || active === doc.body || (this.opts.root.contains(active) && !this.regions.prologue.contains(active));
      if (this.focusPrologue || lost) this.regions.prologue.querySelector<HTMLElement>('#prologue-title')?.focus();
      this.focusPrologue = false;
      return;
    }
    if (this.focusDialog) {
      this.focusDialog = false;
      const dlg = this.regions.dialog.querySelector<HTMLElement>('.dialog');
      // 通用确认层（R18-UI-22）：取消优先——覆盖、替换、罚没与普通确认都先落在“取消”，
      // 回车不会直接执行不可撤销操作。投币面板保留金额输入的首焦点；大门是导航层，焦点落在标题。
      const id = this.ui.dialog?.id ?? '';
      const first = id === 'credit-insert'
        // R55：手动输入默认折叠，不再把焦点送进不可见内容；投 1 币不可用时落在折叠摘要。
        ? '[data-action="credit-one"]:not([disabled]), [data-testid="coin-manual"] > summary'
        : id === 'door'
          ? '#dialog-title'
          : '[data-action="dialog-cancel"]';
      (dlg?.querySelector<HTMLElement>(first) ?? dlg?.querySelector<HTMLElement>('#dialog-title'))?.focus();
    }
    if (this.focusHeading) {
      this.focusHeading = false;
      const h = this.pageHeading();
      if (h) {
        h.tabIndex = -1;
        h.focus();
      } else this.regions.drawer.focus();
    }
    if (this.focusNextTaskClaim) {
      this.focusNextTaskClaim = false;
      (this.regions.quickorders.querySelector<HTMLElement>('[data-action=task-claim]:not([disabled])') ?? this.regions.quickorders.querySelector<HTMLElement>('[data-testid=task-list]'))?.focus();
    }
    if (this.focusPhoneTab) {
      this.focusPhoneTab = false;
      this.orderRegion().querySelector<HTMLElement>('.phone-tabs [role=tab][aria-selected=true]')?.focus();
    }
    this.syncWorkshopLink();
  }

  private applyPrefs(): void {
    this.audio?.setPrefs(this.prefs);
    this.music.setPrefs({ muted: this.prefs.muted, volume: this.prefs.volume });
    if (this.music.status().choice !== this.prefs.music) this.music.setChoice(this.prefs.music);
    const el = this.opts.root.querySelector('.app');
    el?.classList.toggle('reduce-motion', this.prefs.reducedMotion);
    el?.classList.toggle('high-contrast', this.prefs.highContrast);
    // 搜箱放大镜随页面隐藏冻结、恢复续播；只影响表现循环，不动领域计时。
    el?.classList.toggle('is-page-hidden', this.opts.root.ownerDocument.visibilityState === 'hidden');
  }

  /** 音乐控件只读引擎状态；无资源时返回空串（公开构建）。 */
  private musicView(): string {
    return renderMusicDock({ status: this.music.status(), expanded: this.musicExpanded });
  }

  /** 引导只在真的已经在播时隐藏开声入口；ready 但仍在加载/未播放时必须保留入口。 */
  private musicReady(): boolean {
    const status = this.music.status();
    return !status.available || status.choice === 'off' || status.muted || status.state === 'unavailable' || status.playing === true;
  }

  /** 音频状态变化只局部更新控件，不触发整页 render；但引导入口会随 playing/loading 变化，需同步刷新。 */
  private updateMusic(): void {
    if (this.disposed) return;
    patch(this.regions.music, this.story === null ? this.musicView() : '');
    this.regions.music.toggleAttribute('inert', this.quickOrdersOpen || this.ui.dialog !== null);
    if (this.story === null && !this.quickOrdersOpen && this.guideEnabled) {
      patch(this.regions.guide, renderGuide(this.ctx(), this.musicReady()));
      this.syncGuide();
    }
  }

  private setMusic(arg: string): void {
    if (!isMusicChoice(arg)) return;
    const previous = this.prefs.music;
    const saved = this.opts.prefs.set({ music: arg });
    this.prefs = this.opts.prefs.get();
    // 05 may retain its unlocked audio while the player repairs the machine. A later
    // music-only 06 must use the current choice, not that cached track (including Off).
    const opening = validateAudioManifest(this.opts.audio?.manifest);
    if (this.story === null && previous !== this.prefs.music && opening.ok
      && opening.manifest.cues.length > 0 && opening.manifest.cues.every(cue => cue.layer === 'mus')) {
      this.audio?.dispose();
      this.audio = null;
    }
    this.music.setChoice(this.prefs.music);
    if (arg !== 'off' && this.story === null) void this.music.unlock();
    if (!saved) this.toast('info', '背景音乐选择无法写入本地存储，仅本页有效');
    this.render();
  }

  // ── 游戏事件 → 表现 ─────────────────────────────────

  private onGame(state: GameState | null, events: DomainEvent[], _status: GameStatus): void {
    if (events.length > 0) this.sceneDirty = true;
    if (this.disposed) return;
    // 撤层后的意图属于原会话；换档后即失效，即使之后重新导入旧档也不复活。
    if (this.fruitResume && state?.sessionId !== this.fruitResume.session) this.fruitResume = null;
    if (this.fruitPresentation && state?.sessionId !== this.fruitPresentation.session) {
      this.story?.dispose();
      this.story = null;
      this.audio?.sync();
      this.music.resume('prologue');
    }
    this.story?.syncFacts();
    this.audio?.sync();
    this.audio?.refreshFacts();
    if (this.fruitPresentation && (state?.sessionId !== this.fruitPresentation.session || _status.mode !== 'writer' || !state || !tutorialFacts(state).fruitLanded)) {
      this.fruitResume = state?.sessionId === this.fruitPresentation.session ? this.fruitPresentation : null;
      this.story?.dispose();
      this.story = null;
      this.audio?.sync();
      this.music.resume('prologue');
      this.presentedFruit.delete(JSON.stringify([this.fruitPresentation.session, this.fruitPresentation.ref]));
      this.fruitPresentation = null;
      this.focusHeading = this.ui.dialog === null;
    }
    const prev = this.prev;
    this.prev = state;
    if (state !== null && prev !== null && prev.sessionId === state.sessionId && prev.wallet.cash !== state.wallet.cash) {
      this.flash('coin', { delta: state.wallet.cash - prev.wallet.cash, key: ++this.seq }, 900);
    }
    const epoch = this.game.epoch();
    const replaced = epoch !== this.epoch;
    if (replaced || _status.mode !== 'writer') this.coinFeeder.stop();
    if (replaced) {
      this.quickOrdersOpen = false;
      this.quickOrdersReturn = null;
      this.ui.orderTab = this.quickOrdersPreviousTab;
    }
    this.epoch = epoch;
    if (replaced || (state !== null && prev !== null && prev.sessionId !== state.sessionId)) {
      this.ui.lastBox = null;
      this.ui.selectedComponent = null;
      this.ui.visitView = 'home';
      this.ui.selectedGift = null;
      this.ui.giftResult = null;
      this.ui.selectedPurchase = null;
      this.ui.purchaseResult = null;
      // 旧状态上的选择确认也随临时暂停一起撤销，避免对新采纳状态沿用旧意图。
      if (this.ui.dialog?.id.startsWith('gift-') || this.ui.dialog?.id.startsWith('purchase-')) {
        this.ui.dialog = null;
        this.dialogReturn = null;
        this.dialogReturnSel = null;
        this.focusDialog = false;
        this.focusHeading = true;
      }
      this.pendingGift = null;
      this.pendingPurchase = null;
    }
    // 重新采纳状态（导入、新开、核对、接管、刷新）：旧局跑灯回调全部作废，必要时按新状态补播。
    if (replaced || state === null || (prev !== null && prev.sessionId !== state.sessionId)) this.cancelSpinAnim();
    for (const e of events) this.onEvent(e, prev);
    this.retireDeadlineToasts(state);
    if (this.teachingSaleToastId !== null && (state === null || tutorialPhase(state) !== 'sell' || state.sessionId !== prev?.sessionId)) {
      this.ui.toasts = this.ui.toasts.filter(t => t.id !== this.teachingSaleToastId);
      this.teachingSaleToastId = null;
    }
    // 来访在抽屉打开期间结束（赠送／推荐／送客／到期）时立即回场景，避免停留在空的接待页。
    // R25 赠尝、R26 推荐购买例外：刚提交的一次动作在结果页保留真实结果，直到玩家自己返回；
    // 重复点击／后续状态发布都不会再写一次，也不会把结果页替成空接待。
    if (this.ui.page === 'visit' && currentVisit(this.ctx()) === null) {
      const pendingGift = this.pendingGift;
      const pendingPurchase = this.pendingPurchase;
      this.pendingGift = null;
      this.pendingPurchase = null;
      const visit = state?.customers.visits[(pendingGift ?? pendingPurchase)?.visitId ?? ''] ?? null;
      const customer = state?.customers.byId[(pendingGift ?? pendingPurchase)?.customerId ?? ''] ?? null;
      const interaction = visit?.interaction ?? null;
      if (pendingGift !== null && state !== null && customer != null && visit?.status === 'ended' && interaction?.kind === 'gift') {
        if (this.ui.dialog?.id.startsWith('gift-')) this.closeDialog();
        this.ui.giftResult = {
          visitId: pendingGift.visitId,
          customerId: pendingGift.customerId,
          fruitId: pendingGift.fruitId,
          before: pendingGift.before,
          after: state.inventory.fruits[pendingGift.fruitId] ?? 0,
          joined: customer.joined !== null,
          converted: interaction.converted,
        };
        this.ui.visitView = 'gift';
        this.ui.selectedGift = pendingGift.fruitId;
        this.focusHeading = true;
      } else if (pendingPurchase !== null && state !== null && customer != null && visit?.status === 'ended' && interaction?.kind === 'purchase') {
        if (this.ui.dialog?.id.startsWith('purchase-')) this.closeDialog();
        const joinedTotal = Object.values(state.customers.byId).filter((item) => item.joined !== null).length;
        this.ui.purchaseResult = {
          visitId: pendingPurchase.visitId,
          customerId: pendingPurchase.customerId,
          fruitId: pendingPurchase.fruitId,
          before: pendingPurchase.before,
          after: state.inventory.fruits[pendingPurchase.fruitId] ?? 0,
          bought: interaction.bought,
          priceMinor: interaction.priceMinor,
          joined: customer.joined !== null,
          joinSkipped: interaction.bought && customer.joined === null && joinedTotal >= this.config.customers.capacity ? 'capacity' : null,
        };
        this.ui.visitView = 'recommend';
        this.ui.selectedPurchase = pendingPurchase.fruitId;
        this.focusHeading = true;
      } else if (this.ui.giftResult === null && this.ui.purchaseResult === null) {
        // 来访已结束的确认层立即失效；先关闭它，再把焦点送回仍存在的接待入口。
        if (this.ui.dialog?.id.startsWith('gift-') || this.ui.dialog?.id.startsWith('purchase-')) this.closeDialog();
        this.closeDrawer();
      }
    }
    this.resumePendingSpin();
    // 避免在 Store 发布事件途中重入提交；加载、接管与在线跨日均在安全点检查。
    if (!this.incomeQueued) {
      this.incomeQueued = true;
      queueMicrotask(() => { this.incomeQueued = false; this.grantDailyIncome(); this.maybeStartCustomerFlow(); });
    }
    this.queueStartCustomerFlow();
    this.invalidate();
  }

  /** 序章结束／跳过或已看过序章加载时启动客户流程；flag 关闭或仍在序章时不提交，也不显示入口。 */
  private maybeStartCustomerFlow(): void {
    if (this.disposed) return;
    this.maybePresentFruit();
    if (this.customerFlowAttempted) return;
    if (this.story !== null) return;
    if (!this.config.features.customerFlow) return;
    const state = this.game.getState();
    if (state === null || this.game.status().mode !== 'writer' || state.customers.started) return;
    // 教程（含出售阶段）不启动客户流；教学完成后再交一次 StartCustomerFlow。
    const phase = tutorialPhase(state);
    if (phase !== null && phase !== 'done') return;
    if (firstRepairCommandBlock(state, { type: 'StartCustomerFlow' }) !== null) return;
    // 一次会话只尝试一次：保存未知时 Game 会核对，但旧档仍可能 started=false；
    // 自动重试会形成微任务循环，改为等待显式恢复或重载后重试。
    this.customerFlowAttempted = true;
    this.game.dispatch({ type: 'StartCustomerFlow' });
  }

  /** 安全点排队：避免在 Store 发布事件途中重入提交；重复排队合并为一次。 */
  private queueStartCustomerFlow(): void {
    if (this.customerFlowQueued) return;
    this.customerFlowQueued = true;
    queueMicrotask(() => {
      this.customerFlowQueued = false;
      this.maybeStartCustomerFlow();
    });
  }

  /** 序章计时提示：只转述实际计时条件（写者、搜箱暂停、会话模式），不改变订单暂停规则。 */
  private prologueTimer(status: GameStatus, state: GameState | null): PrologueTimer {
    if ((state?.orders.active.length ?? 0) === 0) return 'none';
    switch (status.mode) {
      case 'writer':
        return state?.boxes !== null ? 'search' : 'running';
      case 'readonly':
        return 'readonly';
      case 'save-failed':
        return 'save';
      case 'verify':
        return 'verify';
      default:
        return 'unavailable';
    }
  }

  /** 当天还没分配日任务时记一笔空操作。已经分配、旧任务还占着今天、或教学没完成时什么都不做。 */
  private ensureDailies(): void {
    if (this.disposed) return;
    const state = this.game.getState();
    if (state === null || this.game.status().mode !== 'writer' || state.machine.pendingSpin !== null || state.boxes !== null) return;
    const date = (this.opts.today ?? localDate)();
    if (!assignmentPending(state, date, this.config)) return;
    this.game.dispatch({ type: 'Noop' });
  }

  private grantDailyIncome(): void {
    if (this.disposed) return;
    const state = this.game.getState();
    if (state === null || this.game.status().mode !== 'writer' || state.machine.pendingSpin !== null) return;
    // 安全点：开奖或搜箱事务未完成时不结算日收入（R5 系统规格 §6.1）。
    // 箱结束、开奖完成等状态发布后会经 onGame 的微任务重新尝试，届时按当时自然日只结算一次。
    if (state.boxes !== null) return;
    const date = (this.opts.today ?? localDate)();
    if (state.flags.dailyIncomeDate !== null && state.flags.dailyIncomeDate >= date) return;
    const key = `${state.sessionId}:${date}`;
    if (this.incomeAttempt === key && this.incomeAttempts >= 2) return;
    if (this.incomeAttempt !== key) this.incomeAttempts = 0;
    this.incomeAttempt = key;
    this.incomeAttempts++;
    // 失败不弹确认层，不阻塞开场；存储故障继续由原有保存横幅与核对机制处理。
    // unknown 未落盘后自动核对可重试一次；持续故障不形成微任务循环。
    const result = this.game.dispatch({ type: 'GrantDailyIncome', date });
    if (result.ok) { this.incomeAttempt = null; this.incomeAttempts = 0; }
  }

  private onEvent(e: DomainEvent, prev: GameState | null): void {
    const s = this.game.getState();
    const sc = this.config.currency.moneyScale;
    // 教程（含出售）期间不弹来客/接待提示；领域事件仍照常记录，教学完成后恢复。
    if (s !== null && ['VisitArrived', 'PreferenceDiscovered', 'GiftSettled', 'RecommendSettled', 'PurchaseSettled', 'CustomerJoined', 'VisitLeft'].includes(e.type)) {
      const phase = tutorialPhase(s);
      if (phase !== null && phase !== 'done') return;
    }
    switch (e.type) {
      case 'DailyIncomeGranted':
        if (this.story !== null) this.pendingIncomeNotice = `修理铺收入 +${money(e.amount, sc)} 币`;
        else this.toast('ok', `修理铺收入 +${money(e.amount, sc)} 币`);
        break;
      case 'CoinsInserted':
        this.music.playOnce(`coin:${e.seq}`, 'coin');
        break;
      case 'BetPlaced':
        this.music.playOnce(`bet:${e.seq}`, e.amount > e.previous ? 'bet-up' : 'bet-down');
        break;
      case 'BetsCleared':
        this.music.playOnce(`bets-clear:${e.seq}`, 'bet-down');
        break;
      case 'SpinResolved':
        this.music.playOnce(`spin-start:${e.spinId}`, 'start');
        this.startSpin(e.spinId, e.stops[0] ?? 0);
        break;
      case 'SpinCompleted': {
        const fruit = Object.keys(e.fruitGrant)[0];
        if (e.pointGrant > 0) this.music.playOnce(`spin-result:${e.spinId}`, 'point-win');
        else if (e.won && fruit !== undefined) this.music.playOnce(`spin-result:${e.spinId}`, 'fruit-win');
        if (e.won && fruit !== undefined && (e.fruitGrant[fruit] ?? 0) > 0) this.flash('pop', { spinId: e.spinId, key: ++this.seq }, 600);
        if (s !== null && tutorialSpin(s)?.spinId === e.spinId && (e.fruitGrant.apple ?? 0) === 20) this.teachingSaleToastId = this.toast('ok', '教学首抽：苹果 +20 已入库；接着去库存出售 20 个');
        break;
      }
      case 'OrderNearDeadline': {
        const o = s?.orders.byId[e.orderId];
        if (s !== null) this.toast('warn', `${o ? orderTitle(o, s) : e.orderId} 即将超时 · 剩余 ${ORDER_WARNING_MS / 1000} 秒内`, true, { sessionId: s.sessionId, orderId: e.orderId });
        break;
      }
      case 'OrderExpired': {
        const o = s?.orders.byId[e.orderId];
        this.toast('error', `${o ? orderTitle(o, s) : e.orderId} 已超时，罚没冻结赔偿 ${money(e.forfeited, sc)} 币`);
        break;
      }
      case 'RefillTicked':
        if (e.offered > 0) this.toast('info', `街坊预定补入 ${e.offered} 单`);
        break;
      case 'OrderDelivered':
        this.toast('ok', `预定交付：获得 ${money(e.reward, sc)} 币，解冻 ${money(e.unfrozen, sc)} 币`);
        break;
      case 'OrderCancelled':
        this.toast('warn', `预定已取消，罚没 ${money(e.forfeited, sc)} 币`);
        break;
      case 'BoxItemRevealed':
        this.flash('revealed', { boxId: e.boxId, index: e.index, key: ++this.seq }, 700);
        break;
      case 'BoxCompleted': {
        // 完成前保留箱内 layout/cells 快照，供搜箱页在同一格盘展示结果；没有快照就不重建原格位。
        const b = prev?.boxes ?? null;
        this.ui.lastBox = {
          boxId: e.boxId,
          boxTypeId: b?.boxTypeId ?? '',
          itemIds: e.itemIds,
          ...(b === null ? {} : { layout: b.layout, cells: b.entries.map((entry) => entry.cells) }),
        };
        this.clearBoxToast();
        // 只在搜箱页提示；离开后在淘货/库存的“查看上一箱结果”里看，不把 toast 带到别的页。
        if (this.ui.page === 'search') this.boxToastId = this.toast('ok', `整箱 ${e.itemIds.length} 件已揭晓并入库`);
        break;
      }
      case 'ComponentInstalled':
        this.flash('installed', { slotId: e.slotId, key: ++this.seq }, 700);
        this.toast('ok', `已安装${s?.inventory.items[e.itemId] ? `：${itemName(this.config, s.inventory.items[e.itemId]!.defId)}` : ''}${e.replaced ? '，旧件已回仓库' : ''}`);
        if (!prev?.flags.firstUpgradeCompleted) this.toast('ok', '完成一次升级 · 这回，是照我的想法改的');
        break;
      case 'ComponentUninstalled':
        this.toast('ok', '组件已卸下并回到仓库');
        break;
      case 'FruitSold':
        this.ui.invSold = { fruitId: e.fruitId, qty: e.qty, amount: e.amount };
        this.toast('ok', `出售 ${fruitName(e.fruitId)} ${e.qty} 个，获得 ${money(e.amount, sc)} 币`);
        break;
      case 'RemainderSold':
        this.ui.invSold = { fruitId: e.fruitId, qty: 0, amount: e.amount };
        this.toast('ok', `结算${fruitName(e.fruitId)}尾数，获得 ${money(e.amount, sc)} 币`);
        break;
      case 'ItemsSold':
        this.toast('ok', `出售 ${e.itemIds.length} 件，获得 ${money(e.amount, sc)} 币`);
        break;
      case 'LowPriceSold':
        this.toast('ok', `物品回收 ${e.itemIds.length} 件，获得 ${money(e.amount, sc)} 币`);
        break;
      case 'RecoveryClaimed':
        this.toast('ok', `校准完成：清算 ${money(e.liquidated, sc)} 币 + 补助 ${money(e.grant, sc)} 币`);
        break;
      // 客户来访（v0.6）：只转述领域事件与当前状态，不伪造人数、入群或订单。
      case 'VisitArrived':
        // 8.2：到店只提醒 + 场景门边徽标，不自动打开接待；来访结束由 currentVisit 清除。
        this.toast('ok', `街坊来了 · 去接待（${e.name}）`);
        break;
      case 'PreferenceDiscovered':
        this.toast('ok', `聊了几句，${this.customerName(e.customerId)}喜欢${fruitName(e.fruitId)}。`);
        break;
      case 'GiftSettled': {
        const name = this.customerName(e.customerId);
        this.toast(
          e.converted ? 'ok' : 'warn',
          e.converted ? `${name}尝了${fruitName(e.fruitId)}，聊得不错。` : `${name}尝了${fruitName(e.fruitId)}，这次没多聊。`,
        );
        break;
      }
      case 'RecommendSettled': {
        const name = this.customerName(e.customerId);
        this.toast(e.converted ? 'ok' : 'warn', e.converted ? `${name}听了推荐，聊得不错。` : `${name}听了推荐，这次没多聊。`);
        break;
      }
      case 'PurchaseSettled': {
        const name = this.customerName(e.customerId);
        if (!e.bought) {
          this.toast('warn', `${name}没买${fruitName(e.fruitId)}，这次没成交。库存与钱都没动。`);
          break;
        }
        const customer = s?.customers.byId[e.customerId];
        const alreadyJoined = customer !== undefined && customer.joined !== null && !e.joined;
        this.toast(
          'ok',
          `${name}买了 1 枚${fruitName(e.fruitId)}，付 ${money(e.amount, sc)} 币。${
            e.joined
              ? '也加入了街坊群。'
              : e.joinSkipped === 'capacity'
                ? '群满，本次未入群。'
                : alreadyJoined
                  ? '已经是群里街坊。'
                  : '这次没有加入街坊群。'
          }`,
        );
        break;
      }
      case 'CustomerJoined': {
        const name = this.customerName(e.customerId);
        const joined = s === null ? 0 : Object.values(s.customers.byId).filter((customer) => customer.joined !== null).length;
        this.toast('ok', `${name}加入了街坊群（${joined}/${this.config.customers.capacity}）。`);
        break;
      }
      case 'VisitLeft':
        if (e.reason === 'dismissed') this.toast('info', `${this.customerName(e.customerId)}离开了柜台。`);
        else if (e.reason === 'expired') this.toast('warn', `${this.customerName(e.customerId)}等不到招呼，先走了。`);
        break;
      case 'CommandRejected':
        this.music.playOnce(`reject:${e.seq}`, 'reject');
        this.toast('error', `操作未生效：${rejectText(e.reason)}`);
        break;
      default:
        break;
    }
  }

  private flash<K extends 'coin' | 'pop' | 'revealed' | 'installed'>(key: K, value: NonNullable<UiState[K]>, ms: number): void {
    this.sceneDirty = true;
    (this.ui as unknown as Record<string, unknown>)[key] = value;
    const token = (value as { key: number }).key;
    this.timer(() => {
      const cur = this.ui[key] as { key: number } | null;
      if (cur !== null && cur.key === token) {
        this.sceneDirty = true;
        (this.ui as unknown as Record<string, unknown>)[key] = null;
        this.invalidate();
      }
    }, this.prefs.reducedMotion ? Math.min(ms, 300) : ms);
  }

  private timer(fn: () => void, ms: number): void {
    (this.opts.setTimer ?? ((f, t) => setTimeout(f, t)))(() => { if (!this.disposed) fn(); }, ms);
  }

  toast(kind: UiState['toasts'][number]['kind'], text: string, urgent = false, deadline?: UiState['toasts'][number]['deadline']): number {
    const id = ++this.seq;
    // Feedback is queued, never dropped by a fixed-length slice. Errors and warnings preempt
    // ordinary messages; interrupted messages retain their turn and reading time.
    this.ui.toasts = [...this.ui.toasts, { id, kind, text, urgent, ...(deadline ? { deadline } : {}) }];
    this.invalidate();
    return id;
  }

  private currentToast(): UiState['toasts'][number] | null {
    this.retireDeadlineToasts(this.game.getState());
    const next = this.ui.toasts.find(t => t.kind === 'error') ?? this.ui.toasts.find(t => t.urgent) ?? this.ui.toasts.find(t => t.kind === 'warn') ?? this.ui.toasts[0] ?? null;
    if ((next?.id ?? null) === this.activeToastId) return next;
    this.activeToastId = next?.id ?? null;
    this.toastAwaitingBlur = null;
    const generation = ++this.toastGeneration;
    if (next) {
      const ms = Math.max(next.kind === 'error' ? 9000 : 5000, Math.min(20000, next.text.length * 70));
      this.timer(() => this.expireToast(next.id, generation), ms);
    }
    return next;
  }

  private expireToast(id: number, generation: number): void {
    if (generation !== this.toastGeneration || this.activeToastId !== id) return;
    if (this.opts.root.ownerDocument.activeElement?.closest(`[data-key="t${id}"]`)) {
      this.toastAwaitingBlur = id;
      return;
    }
    this.toastAwaitingBlur = null;
    this.ui.toasts = this.ui.toasts.filter(t => t.id !== id);
    if (this.tutorialToastId === id) this.tutorialToastId = null;
    if (this.teachingSaleToastId === id) this.teachingSaleToastId = null;
    if (this.boxToastId === id) this.boxToastId = null;
    this.invalidate();
  }

  private retireDeadlineToasts(state: GameState | null): void {
    this.ui.toasts = this.ui.toasts.filter(t => {
      if (!t.deadline) return true;
      if (state?.sessionId !== t.deadline.sessionId) return false;
      const order = state.orders.byId[t.deadline.orderId];
      return order?.status === 'active' && order.remainingMs !== null && order.remainingMs > 0 && order.remainingMs <= ORDER_WARNING_MS;
    });
  }

  /** 只清搜箱完成提示，不影响其它页面的普通 toast。 */
  private clearBoxToast(): void {
    if (this.boxToastId === null) return;
    const id = this.boxToastId;
    this.boxToastId = null;
    this.ui.toasts = this.ui.toasts.filter((t) => t.id !== id);
  }

  /** 只清试启动提示，不影响其它页面的普通 toast。 */
  private clearTutorialToast(): void {
    if (this.tutorialToastId === null) return;
    const id = this.tutorialToastId;
    this.tutorialToastId = null;
    this.ui.toasts = this.ui.toasts.filter((t) => t.id !== id);
  }

  // ── 跑灯 ────────────────────────────────────────────

  /** 作废当前跑灯表现：已排队的步进／停灯／保持回调因代次变化不再生效。 */
  private cancelSpinAnim(): void {
    this.animGen++;
    this.afterHopRender = null;
    this.ui.spin = null;
  }

  /** 回调是否仍属于发起它的那次跑灯（同代次、同会话、同 spinId）。 */
  private animLive(gen: number, sessionId: string, spinId: string): boolean {
    return gen === this.animGen && this.ui.spin?.spinId === spinId && this.game.getState()?.sessionId === sessionId;
  }

  /** 有 pendingSpin 而无表现（刷新后补发失败、恢复写者等）时，按已定结果补播或直接完成。 */
  private resumePendingSpin(): void {
    const s = this.game.getState();
    const pending = s?.machine.pendingSpin ?? null;
    if (pending === null) return;
    if (this.ui.spin?.spinId === pending.spinId) return;
    if (this.game.status().mode !== 'writer') return;
    if (pending.luck?.playId === 'train' && this.ui.page === 'scene') {
      // 火车演出留到打开水果机再走，避免在场景上放完。
      this.ui.spin = { spinId: pending.spinId, cell: pending.stops[0] ?? 0, phase: 'static', trainLabel: 'LUCK · 火车' };
      this.invalidate();
      return;
    }
    if (!isMachineView(this.ui.page) || this.opts.root.ownerDocument.visibilityState === 'hidden') {
      // 不在水果机或页面不可见：不播放，下一轮立即完成（不在游戏通知回调内重入提交）。
      const gen = this.animGen;
      this.timer(() => {
        if (gen === this.animGen) this.completePendingNow();
      }, 0);
      return;
    }
    this.startSpin(pending.spinId, pending.stops[0] ?? 0);
  }

  /**
   * 立即完成已定结果的开奖（离开水果机、页面隐藏、关页、运行中开启减少动态）：旧动画作废，
   * 按 pendingSpin 快照提交 CompleteSpin（不重抽、不再扣款）。保存失败等如实提示，不伪装成已入库。
   */
  private completePendingNow(): void {
    const pending = this.game.getState()?.machine.pendingSpin ?? null;
    if (pending === null) {
      if (this.ui.spin !== null) this.cancelSpinAnim();
      return;
    }
    this.music.stopSfx();
    this.cancelSpinAnim();
    this.lastCell = pending.stops[0] ?? this.lastCell;
    if (this.game.status().mode !== 'writer') return;
    const r = this.game.dispatch({ type: 'CompleteSpin', spinId: pending.spinId });
    if (!r.ok) this.reportFailure(r);
    this.invalidate();
  }

  private startSpin(spinId: string, stop: number): void {
    if (this.ui.spin?.spinId === spinId && this.ui.spin.phase !== 'static') return;
    const sessionId = this.game.getState()?.sessionId ?? '';
    const gen = ++this.animGen;
    if (this.prefs.reducedMotion) {
      // 减少动态：不跑灯，静态“开奖中”后直接提交完成（仍由 CompleteSpin 入库）。
      this.ui.spin = { spinId, cell: stop, phase: 'static' };
      this.timer(() => this.land(gen, sessionId, spinId, stop), 0);
      this.invalidate();
      return;
    }
    const path = spinPath(this.lastCell, stop, this.config.machine.cells.length);
    this.ui.spin = { spinId, cell: this.lastCell, phase: 'run' };
    const step = (k: number): void => {
      if (!this.animLive(gen, sessionId, spinId)) return;
      const hop = path[k];
      if (hop === undefined) {
        this.land(gen, sessionId, spinId, stop);
        return;
      }
      this.ui.spin = { spinId, cell: hop.cell, phase: 'run' };
      this.afterHopRender = () => {
        if (!this.animLive(gen, sessionId, spinId)) return;
        if (this.prefs.reducedMotion || !isMachineView(this.ui.page) || this.opts.root.ownerDocument.visibilityState === 'hidden') {
          // Resolve the saved spin after the current store notification, even when no lamp can be shown.
          this.timer(() => {
            if (this.animLive(gen, sessionId, spinId) && this.game.getState()?.machine.pendingSpin?.spinId === spinId) this.completePendingNow();
          }, 0);
          return;
        }
        if (!this.quickOrdersOpen && this.ui.dialog === null && this.story === null) {
          this.music.playOnce(`spin-tick:${spinId}:${k}`, 'tick');
        }
        this.timer(() => step(k + 1), hop.ms);
      };
      this.invalidate();
    };
    step(0);
  }

  private land(gen: number, sessionId: string, spinId: string, stop: number): void {
    if (!this.animLive(gen, sessionId, spinId)) return;
    this.lastCell = stop;
    const pending = this.game.getState()?.machine.pendingSpin ?? null;
    const train = pending?.spinId === spinId && pending.luck?.playId === 'train' ? pending.rule?.train ?? null : null;
    if (!this.prefs.reducedMotion && train !== null && train.route.length > 0) {
      this.ui.spin = { spinId, cell: stop, phase: 'land', trainLabel: 'LUCK · 火车' };
      this.music.playOnce(`spin-stop:${spinId}`, 'stop');
      this.invalidate();
      this.timer(() => this.walkTrain(gen, sessionId, spinId, train.route, 0), LAND_EMPHASIS_MS);
      return;
    }
    this.ui.spin = { spinId, cell: stop, phase: this.prefs.reducedMotion ? 'static' : 'land', ...(train ? { trainLit: train.route, trainLabel: 'LUCK · 火车' } : {}) };
    this.music.playOnce(`spin-stop:${spinId}`, 'stop');
    this.invalidate();
    const hold = this.prefs.reducedMotion ? 0 : LAND_EMPHASIS_MS;
    this.timer(() => this.finishSpin(gen, sessionId, spinId), hold);
  }

  /** 车头沿已锁定的路线逐格点亮。跳过或减少动态都不改结果。 */
  private walkTrain(gen: number, sessionId: string, spinId: string, route: readonly number[], index: number): void {
    if (!this.animLive(gen, sessionId, spinId)) return;
    const cell = route[index];
    if (cell === undefined) {
      this.finishSpin(gen, sessionId, spinId);
      return;
    }
    this.ui.spin = { spinId, cell, phase: 'train', trainLit: route.slice(0, index + 1), trainLabel: 'LUCK · 火车' };
    this.invalidate();
    this.timer(() => this.walkTrain(gen, sessionId, spinId, route, index + 1), 700);
  }

  private finishSpin(gen: number, sessionId: string, spinId: string): void {
    if (!this.animLive(gen, sessionId, spinId)) return;
    const pending = this.game.getState()?.machine.pendingSpin ?? null;
    if (pending !== null && pending.spinId === spinId) {
      const r = this.game.dispatch({ type: 'CompleteSpin', spinId });
      if (!r.ok) this.reportFailure(r);
    }
    this.timer(() => {
      if (this.animLive(gen, sessionId, spinId)) {
        this.ui.spin = null;
        this.invalidate();
      }
    }, this.prefs.reducedMotion ? 0 : LAND_HOLD_MS);
  }

  // ── 命令 ────────────────────────────────────────────

  private reportFailure(r: Extract<GameDispatchResult, { ok: false }>): void {
    // 规则拒绝已由 CommandRejected 事件提示；会话层拒绝（只读、保存失败等）在此提示。
    if (r.recorded) return;
    this.toast('error', `操作未生效：${rejectText(r.reason)}`);
  }

  /** 先试算（与按钮可用性同源），通过才提交；防止双击在重绘前重复提交被记录为拒绝。 */
  act(body: CommandBody): boolean {
    // 用户重新操作是新的安全重试机会；不由收入自己的核对事件重置预算。
    if (body.type !== 'GrantDailyIncome') this.incomeAttempt = null;
    const t = trial(this.ctx(), body);
    if (!t.ok) {
      this.music.sfx('reject');
      this.toast('error', t.reason);
      return false;
    }
    const r = this.game.dispatch(body);
    if (!r.ok) {
      if (!r.recorded) this.music.sfx('reject');
      this.reportFailure(r);
      return false;
    }
    // C2 只消费本次真实提交成功的 CoinsInserted；失败/重放没有事件，不会排入视觉队列。
    if (body.type === 'InsertCoins') this.acceptInsertedCoins(r);
    this.invalidate();
    return true;
  }

  /** 用本次成功事件的稳定身份（sessionId + 账本序号 + 金额）驱动投币视觉；不参与结算。 */
  private acceptInsertedCoins(r: Extract<GameDispatchResult, { ok: true }>): void {
    const event = r.events.find((e): e is Extract<DomainEvent, { type: 'CoinsInserted' }> => e.type === 'CoinsInserted');
    if (event === undefined) return;
    const unit = this.config.currency.moneyScale;
    // 物理硬币只表达整币；不足 1 币的手动金额仍正常到账，但不伪造半枚/多枚硬币。
    if (!Number.isSafeInteger(event.amount) || event.amount <= 0 || event.amount % unit !== 0) return;
    try {
      this.coinFeeder.accept({
        id: `${r.state.sessionId}:coins:${event.seq}:${event.amount}`,
        coins: event.amount / unit,
      });
    } catch {
      // 表现层失败不能影响已提交的投币；下一次重绘会重新同步静态槽。
    }
  }

  /** 第一枚教学币真正到账后，弹窗内的“先投 1 币”说明不再重复。只写本地引导状态。 */
  private noteTutorialCoinInserted(): void {
    const s = this.game.getState();
    if (s !== null && tutorialPhase(s) === 'spin') markCoinIntroSeen(s.sessionId);
  }

  /**
   * 固定投注策略：只设置押分，不启动、不扣款、不改规则。
   * 先对整组 SetBet 试算，全部通过后再逐个提交；中途失败会如实提示并保留已生效的部分。
   */
  private applyBetPreset(kind: string): void {
    const s = this.game.getState();
    if (s === null) return;
    if (this.ctx().block !== null) {
      this.toast('error', this.ctx().block ?? '当前不能操作');
      return;
    }
    if (s.machine.pendingSpin !== null || this.ui.spin !== null) {
      this.toast('warn', '正在开奖，停灯后再设置押分');
      return;
    }
    const ids = this.config.machine.symbols.map((x) => x.id);
    const target = betPresetTarget(this.config, s, kind as BetPresetKind);
    if (target === null) {
      this.toast('warn', '还没有可重复的开奖记录');
      return;
    }

    let projected: GameState = s;
    for (const id of ids) {
      const amount = target[id] ?? 0;
      if ((projected.machine.bets[id] ?? 0) === amount) continue;
      const t = dryRun(projected, this.config, { type: 'SetBet', symbolId: id, amount });
      if (!t.ok) {
        this.toast('error', t.reason);
        return;
      }
      projected = t.state;
    }
    for (const id of ids) {
      const amount = target[id] ?? 0;
      if ((this.game.getState()?.machine.bets[id] ?? 0) === amount) continue;
      const r = this.game.dispatch({ type: 'SetBet', symbolId: id, amount });
      if (!r.ok) {
        const current = this.game.getState();
        const doneIds = ids.filter((x) => current !== null && (current.machine.bets[x] ?? 0) === (target[x] ?? 0));
        const done = doneIds.length === 0 ? '没有押分生效' : `已生效 ${doneIds.map((x) => symbolName(x)).join('、')}`;
        const uncertain = r.reason === 'E_PERSIST_UNKNOWN' || r.reason === 'E_VERIFYING' || this.game.status().mode === 'verify';
        const why = uncertain
          ? `策略保存结果待核对：${done}；${symbolName(id)} 及后续项可能已写入。请在横幅核对存档后再操作。`
          : `策略未全部生效：${done}；${symbolName(id)} 未写入。请重试或清空押分。`;
        this.ui.betNote = why;
        this.toast('error', why);
        this.invalidate();
        return;
      }
    }
    this.ui.betNote = null;
    this.invalidate();
  }

  // ── 确认层 ──────────────────────────────────────────

  openDialog(d: Dialog, trigger: HTMLElement | null = null): void {
    this.coinFeeder.reset();
    // R55：每次打开投币弹窗都从收起态开始，首屏优先 C2 铜槽与“投入 1 币”。
    if (d.id === 'credit-insert') this.ui.creditManualOpen = false;
    const doc = this.opts.root.ownerDocument;
    this.dialogReturn = trigger ?? (doc.activeElement instanceof HTMLElement ? doc.activeElement : null);
    const ret = this.dialogReturn;
    const testid = ret?.getAttribute('data-testid');
    const action = ret?.getAttribute('data-action');
    const arg = ret?.getAttribute('data-arg');
    this.dialogReturnSel = testid ? `[data-testid="${testid}"]` : action ? `[data-action="${action}"]${arg ? `[data-arg="${arg}"]` : ''}` : null;
    this.ui.dialog = d;
    this.focusDialog = true;
    this.render();
  }

  closeDialog(): void {
    if (this.ui.dialog === null) return;
    this.coinFeeder.reset();
    this.ui.dialog = null;
    this.render();
    let back = this.dialogReturn;
    const sel = this.dialogReturnSel;
    this.dialogReturn = null;
    this.dialogReturnSel = null;
    if ((back === null || !back.isConnected) && sel !== null) {
      back = this.regions.quickorders.querySelector<HTMLElement>(sel) ?? this.regions.drawer.querySelector<HTMLElement>(sel) ?? (this.ui.page === 'scene' ? this.regions.scene.querySelector<HTMLElement>(sel) : null);
    }
    if (back !== null && back.isConnected && !(back as HTMLButtonElement).disabled) back.focus();
    else (this.pageHeading())?.focus();
  }

  private confirmDialog(): void {
    const d = this.ui.dialog;
    if (d === null || this.confirming || (d.blocked?.() ?? null) !== null) return;
    // R30：确认提交只有一次。动作期间即使收到第二次点击/回车（或动作内部再次进入），也不会重复执行。
    this.confirming = true;
    try {
      this.runConfirm(d);
    } finally {
      this.confirming = false;
    }
  }

  private runConfirm(d: Dialog): void {
    const run = d.onConfirm;
    const page = this.ui.page;
    const shopView = this.ui.shopView;
    const epoch = this.game.epoch();
    this.closeDialog();
    run?.();
    // 确认动作可能切换页签／页面；以动作后的界面状态重绘。
    this.render();
    // 交易/升级可能禁用或删除原按钮；只为显式接入的原地动作在最终DOM上回焦。
    // 新确认层、剧情、换页/页签、进度替换有自己的焦点，不用旧上下文覆盖。
    if (d.focusAfterConfirm && this.ui.dialog === null && this.story === null
      && this.ui.page === page && this.ui.shopView === shopView && this.game.epoch() === epoch) {
      const mode = this.game.status().mode;
      const recovery = mode === 'verify' ? '[data-action=save-reconcile]' : mode === 'save-failed' ? '[data-action=save-retry]' : null;
      const selectors = recovery === null ? d.focusAfterConfirm : [recovery];
      const region = recovery === null ? this.regions.drawer : this.regions.banner;
      const target = selectors.flatMap(sel => [...region.querySelectorAll<HTMLElement>(sel)])
        .find(el => el.closest('[hidden], [aria-hidden="true"]') === null && shown(el));
      const heading = this.pageHeading();
      if (target) target.focus();
      else if (heading && shown(heading)) { heading.tabIndex = -1; heading.focus(); }
    }
    if ((this.quickOrdersOpen || this.ui.page === 'orders') && /^(accept|reject|deliver|cancel)-/.test(d.id)) {
      const region = this.orderRegion();
      const selector = this.ui.phoneTab === 'orders' ? '.order-tabs [aria-selected=true]' : '.phone-tabs [aria-selected=true]';
      const target = [...region.querySelectorAll<HTMLElement>(selector)].find(el => el.closest('[hidden], [aria-hidden=\"true\"]') === null && shown(el));
      (target ?? region.querySelector<HTMLElement>('#quick-orders-title'))?.focus();
    }
  }

  // #220：订单弹层不调用 navigate，不强制结算当前机台，也不改来访/搜箱计时。
  private openQuickOrders(trigger: HTMLElement | null): void {
    if (this.quickOrdersOpen || this.ui.dialog !== null || this.story !== null) return;
    this.ensureDailies();
    this.quickOrdersPreviousTab = this.ui.orderTab;
    this.quickOrdersReturn = trigger;
    this.ui.orderTab = this.game.getState()?.orders.active.length ? 'active' : 'offered';
    this.quickOrdersOpen = true;
    this.render();
    this.regions.quickorders.querySelector<HTMLElement>('#quick-orders-title')?.focus();
  }

  private closeQuickOrders(focus = true): void {
    if (!this.quickOrdersOpen) return;
    this.quickOrdersOpen = false;
    this.ui.growthStageReview = false;
    this.ui.orderTab = this.quickOrdersPreviousTab;
    const back = this.quickOrdersReturn;
    this.quickOrdersReturn = null;
    this.render();
    if (focus) (back?.isConnected ? back : this.regions.quicknav.querySelector<HTMLElement>('[data-action=orders-quick]'))?.focus();
  }

  private orderRegion(): HTMLElement { return this.quickOrdersOpen ? this.regions.quickorders : this.regions.drawer; }

  // ── 导航 ────────────────────────────────────────────

  /** 切页后焦点移到新页主标题；离开场景／水果机时立即完成已定结果的开奖。 */
  navigate(page: PageId, focus = true, opener: HTMLElement | null = null, fromShortcut = false): void {
    this.sceneDirty = true;
    if (this.ui.page === 'visit' && page !== 'visit') this.game.setVisitSelection(null);
    if (this.quickOrdersOpen) this.closeQuickOrders(false);
    if (page === 'visit' && currentVisit(this.ctx()) === null) {
      this.ui.rongPose = 'reception';
      this.ui.giftResult = null;
      this.ui.purchaseResult = null;
      this.toast('info', '门前没有正在等候的街坊。');
      this.render();
      return;
    }
    // 试启动 toast 不跨越机台页；搜箱完成 toast 不跨越搜箱页。
    if (isMachineView(this.ui.page) && (page === 'scene' || !isMachineView(page))) this.clearTutorialToast();
    if (this.ui.page === 'search' && page !== 'search') this.clearBoxToast();
    if (page === 'scene') {
      this.closeDrawer(focus);
      return;
    }
    const from = this.ui.page;
    if (isMachineView(from) && !isMachineView(page)) {
      this.completePendingNow();
      this.music.stopSfx();
    }
    if (from === 'scene') {
      const active = this.opts.root.ownerDocument.activeElement;
      this.drawerReturn = opener ?? (active instanceof HTMLElement && active !== this.opts.root.ownerDocument.body ? active : null);
    }
    // 从场景热点或快捷键打开手机时先回到“预定”；手机内切页不重置。
    if (page === 'orders' && (from === 'scene' || fromShortcut)) this.ui.phoneTab = 'orders';
    // 杂货铺是店外独立页：从场景／快捷键进入先看老板，从搜箱返回则回到淘货。
    if (page === 'shop') {
      if (from === 'scene' || fromShortcut) this.ui.shopView = 'home';
      else if (from === 'search') this.ui.shopView = 'boxes';
    }
    // 搜箱返回目标是会话级导航，不写存档；只有从杂货铺正常进入才显示“返回杂货铺”，快捷键只回场景。
    this.ui.searchReturn = page === 'search' && from === 'shop' && !fromShortcut ? 'shop' : 'scene';
    if (page === 'visit' && from !== 'visit') { this.ui.visitView = 'home'; this.ui.selectedGift = null; this.ui.giftResult = null; this.ui.selectedPurchase = null; this.ui.purchaseResult = null; }
    if (page === 'machine') {
      this.ui.rongPose = 'machine';
      const pendingTrain = this.game.getState()?.machine.pendingSpin ?? null;
      if (pendingTrain?.luck?.playId === 'train' && this.ui.spin?.phase !== 'run' && this.ui.spin?.phase !== 'train' && this.ui.spin?.phase !== 'land') {
        this.startSpin(pendingTrain.spinId, pendingTrain.stops[0] ?? 0);
      }
    }
    // 教学出售：进库存先把页签和选中项拉回水果，避免停在材料/增强件后引导目标缺失。
    if (page === 'inventory') {
      const s = this.game.getState();
      if (s !== null && tutorialPhase(s) === 'sell') {
        this.ui.invTab = 'fruits';
        delete this.ui.invSelected;
      }
    }
    // R5A：教程未完成时先看“修理机器”夹板；玩家仍可手动切其它栏。
    if (page === 'workshop') {
      const s = this.game.getState();
      // #147：有可装修理件时直接停在“待装零件”（真实安装路径），否则看“修理机器”说明。
      if (s !== null && tutorialState(s) !== null && tutorialProgress(s) < 4) this.ui.workshopTab = repairCandidates(s).length > 0 ? 'parts' : 'repair';
    }
    // 导入面板与声音面板只属于“显示”页本次打开；离开即收起。
    if (page !== 'settings') {
      this.resetImportPanel();
      this.ui.audioPanel = false;
    }
    this.ui.page = page;
    this.ui.betNote = null;
    this.focusHeading = focus;
    this.render();
  }

  /** 收起导入面板并作废未完成的文件读取。 */
  private resetImportPanel(): void {
    this.importReadSeq++;
    this.ui.importPanel = { open: false, error: null, reading: false };
  }

  /** 关闭抽屉回到场景；焦点回到打开它的场景热点。 */
  closeDrawer(focus = true): void {
    if (this.ui.page === 'scene') return;
    if (this.ui.page === 'visit') this.game.setVisitSelection(null);
    if (isMachineView(this.ui.page)) this.clearTutorialToast();
    if (this.ui.page === 'search') this.clearBoxToast();
    this.ui.page = 'scene';
    this.resetImportPanel();
    this.ui.audioPanel = false;
    this.ui.visitView = 'home';
    this.ui.selectedGift = null;
    this.ui.giftResult = null;
    this.ui.selectedPurchase = null;
    this.ui.purchaseResult = null;
    this.ui.searchReturn = 'scene';
    this.ui.shopView = 'home';
    this.ui.betNote = null;
    this.render();
    const back = this.drawerReturn;
    this.drawerReturn = null;
    if (!focus) return;
    // 打开期间跨过 1280 断点时，原入口可能仍在 DOM 但已隐藏（画布内/外会话页、热点/快捷导航切换）：改回当前可见的同一入口。
    const target = back !== null && shown(back) ? back : back === null ? null : this.visibleTwin(back);
    if (target !== null) target.focus();
    else {
      // 访客热点可能随来访结束被移除；退回仍存在的接待热点，再退回可见的快捷导航，最后场景标题。
      const reception = this.regions.scene.querySelector<HTMLElement>('[data-testid=hs-reception]');
      const quick = [...this.regions.quicknav.querySelectorAll<HTMLElement>('button')].find(shown) ?? null;
      (reception !== null && shown(reception) ? reception : quick ?? this.regions.scene.querySelector<HTMLElement>('h1'))?.focus();
    }
  }

  /** 与 el 同一动作的当前可见控件（同 data-testid，或同 data-action + data-arg）；抽屉与确认层之外查找。 */
  private visibleTwin(el: HTMLElement): HTMLElement | null {
    const testid = el.getAttribute('data-testid');
    const action = el.getAttribute('data-action');
    const arg = el.getAttribute('data-arg');
    const sel = testid ? `[data-testid="${testid}"]` : action ? `[data-action="${action}"]${arg ? `[data-arg="${arg}"]` : ':not([data-arg])'}` : null;
    if (sel === null) return null;
    return [...this.opts.root.querySelectorAll<HTMLElement>(sel)].find((c) => !this.regions.drawer.contains(c) && !this.regions.dialog.contains(c) && shown(c)) ?? null;
  }

  // ── 输入 ────────────────────────────────────────────

  private onAssetError(e: Event): void {
    const t = e.target;
    if (t instanceof HTMLImageElement) {
      markAssetFailed(t.getAttribute('src') ?? '');
      t.remove();
      this.invalidate();
    }
  }

  private onKey(e: KeyboardEvent): void {
    const audioButton = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-action=prologue-audio-unlock]') : null;
    if (this.story !== null && audioButton && this.regions.prologue.contains(audioButton) && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (e.isTrusted && !e.repeat) void this.audio?.unlock();
      return;
    }
    if (this.story !== null) {
      if (e.key === 'Tab') this.trapFocus(e, this.regions.prologue);
      if (e.key === 'Escape' && this.soundExpanded) {
        e.preventDefault();
        this.soundExpanded = false;
        this.render();
        this.regions.prologue.querySelector<HTMLElement>('[data-action=prologue-sound-settings]')?.focus();
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); this.skipOpening(); this.finishPrologue('exit'); }
      return;
    }
    const target = e.target as HTMLElement | null;
    if (e.repeat && target?.closest('.mc-memory') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return;
    }
    const typing = target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (this.ui.dialog !== null) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeDialog();
        return;
      }
      if (e.key === 'Tab') this.trapFocus(e, this.regions.dialog);
      return;
    }
    if (this.quickOrdersOpen && (e.key === 'Escape' || e.key === 'Tab')) {
      if (e.key === 'Escape') { e.preventDefault(); this.closeQuickOrders(); }
      else this.trapFocus(e, this.regions.quickorders);
      return;
    }
    if (this.musicExpanded && e.key === 'Escape') {
      e.preventDefault();
      this.musicExpanded = false;
      this.render();
      return;
    }
    // 06 购箱的“修理机器 / 保管”浮层：Esc 只收起浮层，不关闭整个抽屉。
    const openShopMore = this.regions.drawer.querySelector<HTMLDetailsElement>('.shop-rail-boxes .shop-more[open]');
    if (openShopMore !== null && e.key === 'Escape') {
      e.preventDefault();
      openShopMore.open = false;
      openShopMore.querySelector<HTMLElement>('summary')?.focus();
      return;
    }
    // 显示开关是原生复选框（Space 切换）；按 role=switch 约定补 Enter。
    if (e.key === 'Enter' && target instanceof HTMLInputElement && target.getAttribute('role') === 'switch' && this.regions.drawer.contains(target)) {
      e.preventDefault();
      target.click();
      return;
    }
    if (this.ui.page === 'help' && target instanceof HTMLElement && target.matches('.sys-toc [role=tab]') && this.regions.drawer.contains(target) &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const tabs = [...this.regions.drawer.querySelectorAll<HTMLElement>('.sys-toc [role=tab]')];
      const index = tabs.indexOf(target);
      const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
      const nextIndex = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (index + (forward ? 1 : -1) + tabs.length) % tabs.length;
      e.preventDefault();
      this.handle('help-topic', tabs[nextIndex]?.getAttribute('data-arg') ?? '');
      return;
    }
    if ((this.quickOrdersOpen || this.ui.page === 'orders' || this.ui.page === 'workshop') && target instanceof HTMLElement) {
      const tab = target.closest<HTMLElement>('[role=tab]');
      const list = tab?.closest<HTMLElement>('[role=tablist]');
      if (tab && list && (list.classList.contains('task-tabs') || list.classList.contains('phone-tabs') || list.classList.contains('order-tabs') || list.classList.contains('ws-clip-tabs')) &&
          ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        const tabs = [...list.querySelectorAll<HTMLElement>('[role=tab]')];
        const index = tabs.indexOf(tab);
        const nextIndex = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        const next = tabs[nextIndex];
        if (next) {
          e.preventDefault();
          const action = list.classList.contains('task-tabs') ? 'task-tab' : list.classList.contains('phone-tabs') ? 'phone-tab' : list.classList.contains('ws-clip-tabs') ? 'ws-tab' : 'order-tab';
          this.handle(action, next.getAttribute('data-arg') ?? '', next);
        }
        return;
      }
    }
    if (this.quickOrdersOpen) return;
    if (this.ui.page !== 'scene') {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.ui.page === 'visit' && this.ui.visitView !== 'home') this.handle('visit-view', 'home');
        else this.closeDrawer();
        return;
      }
      if (e.key === 'Tab') {
        this.trapFocus(e, this.opts.root.querySelector<HTMLElement>('.game-content')!);
        return;
      }
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !typing) {
      const m = /^Digit([0-6])$/.exec(e.code) ?? /^([0-6])$/.exec(e.key);
      const n = m ? Number(m[1]) : -1;
      const page: PageId | undefined = n === 0 ? 'scene' : NAV_PAGES[n - 1]?.id;
      if (page !== undefined) {
        e.preventDefault();
        this.navigate(page, true, null, true);
      }
      return;
    }
    if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      this.navigate('help');
    }
  }

  private trapFocus(e: KeyboardEvent, root: HTMLElement): void {
    const dlg = root.classList.contains('game-content') ? root : root.querySelector<HTMLElement>('.dialog, .drawer') ?? root;
    // 新手引导卡在抽屉外；把它可见的按钮并入当前焦点环，纯键盘也能跳过/完成引导。
    // 8.2：跳过按钮固定在右上角、在卡片外；焦点环收整个引导层的可见控件。
    const guideLayer = this.regions.guide.querySelector<HTMLElement>('[data-testid=guide]');
    const guideItems = guideLayer === null || root.contains(guideLayer) ? [] : [...guideLayer.querySelectorAll<HTMLElement>(FOCUSABLE)];
    // CSS 隐藏的控件（如宽屏 display:none 的手机库存按钮）浏览器 Tab 会跳过，不能当首尾，否则焦点漏到 BODY。
    const toastItems = root === this.regions.drawer ? [...this.opts.root.querySelectorAll<HTMLElement>('.toast [data-action=toast-dismiss]')] : [];
    const items = [...dlg.querySelectorAll<HTMLElement>(FOCUSABLE), ...toastItems, ...guideItems].filter(
      (el) => el.closest('[hidden]') === null && el.tabIndex >= 0 && shown(el),
    );
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = this.opts.root.ownerDocument.activeElement;
    // Chrome 会让无可聚焦子项的滚动容器（如果品全禁用的接待水果栅格）可 Tab 聚焦；它不在列表里，
    // 按文档顺序移到该方向最近的一项，避免跳过相邻项或在它与末项之间来回。
    // 回看卡标题（tabindex=-1，打开时拿焦点）在对话框中段，Tab 同样接着走到卡里的「关闭」，不跳回对话框开头。
    const flowOn = active instanceof HTMLElement && (!active.hasAttribute('tabindex') || active.closest('.growth-stage-notice.is-review') !== null);
    if (active instanceof HTMLElement && dlg.contains(active) && !items.includes(active) && flowOn) {
      const ahead = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      const near = items.filter((el) => (active.compareDocumentPosition(el) & ahead) !== 0);
      e.preventDefault();
      (e.shiftKey ? near.at(-1) ?? last : near[0] ?? first).focus();
      return;
    }
    // 焦点落在 h1（tabindex=-1）或区域容器上时也要拦截，避免 Shift+Tab 漏到 inert 场景。
    if (!(active instanceof HTMLElement) || !items.includes(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  private onVisibility(): void {
    const doc = this.opts.root.ownerDocument;
    const now = this.opts.now?.() ?? performance.now();
    doc.querySelector('.app')?.classList.toggle('is-page-hidden', doc.visibilityState === 'hidden');
    // 序章随页面隐藏暂停、可见后续播，只影响演出；经营计时照旧由 Game 按既有规则处理。
    if (doc.visibilityState === 'hidden') {
      this.hiddenAt = now;
      // #142：淡出中页面隐藏，过渡已不可见；按原意图立即收尾，避免留下半透明覆盖层或等到回来才导航。
      if (this.leave !== null) {
        const target = this.leave.target;
        this.cancelLeave();
        this.commitPrologueLeave(target);
      }
      this.story?.pause('hidden');
      this.audio?.sync();
      this.music.suspend('hidden');
      this.completePendingNow();
      this.invalidate();
      return;
    }
    this.music.resume('hidden');
    if (this.story !== null) {
      this.story.resumeFromHidden();
      this.audio?.sync();
      this.invalidate();
    }
    this.invalidate(); // 后台提交的首果只在可见后呈现。
    this.incomeAttempt = null;
    this.grantDailyIncome();
    if (this.hiddenAt === null) return;
    const hiddenMs = now - this.hiddenAt;
    this.hiddenAt = null;
    const s = this.game.getState();
    if (hiddenMs < 2000 || s === null) return;
    const lines = s.orders.active.flatMap((id) => {
      const o = s.orders.byId[id];
      return o ? [`${orderTitle(o, s)} 仍剩 ${Math.ceil((o.remainingMs ?? 0) / 1000)} 秒`] : [];
    });
    if (s.boxes !== null) lines.push(`搜箱已揭晓 ${s.boxes.revealIndex}/${s.boxes.entries.length}，返回后继续`);
    lines.push('离线期间不补单');
    this.ui.offline = { hiddenMs, lines };
    this.invalidate();
  }

  /** R55：只记录投币弹窗手动输入区的展开态；不提交领域状态，也不触发重绘。 */
  private onToggle(e: Event): void {
    const el = e.target;
    if (el instanceof HTMLDetailsElement && el.getAttribute('data-testid') === 'coin-manual') {
      this.ui.creditManualOpen = el.open;
      // R55：1280 下摘要贴近正文区底缘，展开后把整块手动输入滚进视口，避免“展开了却看不到输入”。
      if (el.open && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    }
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLElement;
    const action = el.getAttribute('data-action');
    const arg = el.getAttribute('data-arg') ?? '';
    if (action === 'pref-volume' && el instanceof HTMLInputElement) {
      return this.setPref({ volume: Number(el.value) }, '音量已更新');
    }
    if (action === 'pref-muted' && el instanceof HTMLInputElement) return this.setPref({ muted: el.checked }, el.checked ? '已静音' : '已取消静音');
    if (action === 'bet-set' && el instanceof HTMLInputElement) {
      const s = this.game.getState();
      const prevBet = s?.machine.bets[arg] ?? 0;
      const raw = el.value.trim();
      const amount = Number(raw);
      const { min, max } = this.config.machine.bet;
      if (raw === '' || !Number.isInteger(amount) || (amount !== 0 && (amount < min || amount > max))) {
        this.ui.betNote = `押分须为 0 或 ${min}—${max} 的整数，已保留原值 ${prevBet}`;
        el.value = String(prevBet);
        this.invalidate();
        return;
      }
      this.ui.betNote = null;
      if (amount !== prevBet) this.act({ type: 'SetBet', symbolId: arg, amount });
      return;
    }
    if (action === 'credit-amount' && el instanceof HTMLInputElement) {
      // 投币金额（#120）：按币输入，最多两位小数；无效时记 0，确认层给出原因，不猜测、不四舍五入。
      this.ui.creditAmount = parseMoney(el.value, this.config.currency.moneyScale) ?? 0;
      this.invalidate();
      return;
    }
    if (action === 'pref-reduced' && el instanceof HTMLInputElement) {
      this.setPref({ reducedMotion: el.checked }, el.checked ? '减少动态已开启' : '减少动态已关闭');
      if (el.checked && this.ui.spin !== null) this.completePendingNow();
      return;
    }
    if (action === 'pref-contrast' && el instanceof HTMLInputElement) return this.setPref({ highContrast: el.checked }, el.checked ? '高对比已开启' : '高对比已关闭');
    if (action === 'import-file' && el instanceof HTMLInputElement) {
      // 候选只认文本框里可见的内容：文件读完回填文本框；取消选择不改文本框；读取期间“校验并导入”禁用。
      const file = el.files?.[0];
      const seq = ++this.importReadSeq;
      if (!file) {
        this.ui.importPanel = { ...this.ui.importPanel, reading: false };
        return this.render();
      }
      this.ui.importPanel = { ...this.ui.importPanel, reading: true, error: null };
      this.render();
      file.text().then(
        (text) => {
          if (seq !== this.importReadSeq || !this.ui.importPanel.open) return;
          const area = this.regions.drawer.querySelector<HTMLTextAreaElement>('#import-text');
          if (area) area.value = text;
          this.ui.importPanel = { ...this.ui.importPanel, reading: false, error: null };
          this.render();
        },
        (err: unknown) => {
          if (seq !== this.importReadSeq || !this.ui.importPanel.open) return;
          this.ui.importPanel = { ...this.ui.importPanel, reading: false, error: `读取文件失败，文本框未改动：${err instanceof Error ? err.message : String(err)}` };
          this.render();
        },
      );
    }
  }

  private setPref(next: Partial<UiPrefs>, message: string, notify = true): void {
    const saved = this.opts.prefs.set(next);
    this.prefs = this.opts.prefs.get();
    this.audioNotice = saved ? null : '声音与显示偏好无法写入本地存储，仅本页有效';
    this.applyPrefs();
    if (!saved || notify) this.toast('info', saved ? message : `${message}（无法写入本地存储，仅本页有效）`);
    else this.render();
  }

  private onClick(e: MouseEvent): void {
    // 06 购箱浮层：点浮层外空白收起，不影响随后交给按钮的购买/修理动作。
    const openShopMore = this.regions.drawer.querySelector<HTMLDetailsElement>('.shop-rail-boxes .shop-more[open]');
    if (openShopMore !== null && !(e.target instanceof Node && openShopMore.contains(e.target))) openShopMore.open = false;
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
    if (!el || (el as HTMLButtonElement).disabled) return;
    if (el.tagName === 'INPUT') return;
    // 共用键一次双击只执行当前动作，避免第二次click反向恢复；投币连点不受影响。
    if (el.classList.contains('mc-memory') && e.detail > 1) return;
    const action = el.getAttribute('data-action') ?? '';
    if (action === 'credit-one') { this.coinFeeder.click(); return; }
    if (action === 'prologue-audio-unlock') {
      // 在可信输入处理栈内创建/恢复Context，不能先await资源，也不从handle或合成click解锁。
      if (e.isTrusted && this.story !== null && this.regions.prologue.contains(el)) void this.audio?.unlock();
      return;
    }
    const arg = el.getAttribute('data-arg') ?? '';
    if (action === 'growth-stage-review') e.preventDefault();
    this.handle(action, arg, el);
  }

  /** 动作分派（点击委托与测试共用）。 */
  handle(action: string, arg: string, trigger: HTMLElement | null = null): void {
    this.sceneDirty = true;
    if (this.disposed) return;
    if (this.story !== null) {
      // 序章显示期间只响应演出控制；任何经营动作都不穿透覆盖层。
      const story = this.story;
      switch (action) {
        case 'prologue-music-choice':
          if (!isMusicChoice(arg)) return;
          this.setMusic(arg);
          this.resetOpeningMusic();
          if (arg !== 'off') void this.audio?.unlock();
          return this.render();
        case 'prologue-audio-mute':
          return this.setPref({ muted: !this.prefs.muted }, this.prefs.muted ? '已取消静音' : '已静音');
        case 'prologue-sound-settings':
          this.soundExpanded = !this.soundExpanded;
          return this.render();
        case 'prologue-skip': {
          const mode = this.story.view().mode;
          this.skipOpening();
          // 首次开场跳过直接进水果机，不再留 06 的序章音频；主动“去水果机”仍保留 Context。
          if (mode === 'first' && this.fruitPresentation === null) { this.audio?.dispose(); this.audio = null; }
          return this.finishPrologue('exit');
        }
        case 'prologue-exit':
          return this.finishPrologue('exit');
        case 'prologue-to-machine':
          return this.finishPrologue('machine');
        case 'prologue-toggle':
          story.toggle();
          this.audio?.sync();
          return this.render();
        case 'prologue-next':
          if (story.view().mode === 'first') return;
          story.next();
          return;
        case 'prologue-prev':
          if (story.view().mode === 'first') return;
          story.prev();
          return;
        case 'prologue-more':
          story.more();
          return;
        case 'prologue-motion': {
          const saved = this.opts.prefs.set({ reducedMotion: !this.prefs.reducedMotion });
          this.prefs = this.opts.prefs.get();
          this.applyPrefs();
          if (!saved) this.audioNotice = '显示偏好无法写入本地存储，仅本页有效';
          return this.render();
        }
        case 'prologue-leave': {
          // 画外底栏是真实导航：离开即结束演出（等同跳过，不写经营数据），再前往目标页。
          if (story.view().mode === 'first') this.skipOpening();
          this.finishPrologue('exit');
          if (arg !== '' && arg !== 'scene') this.handle('nav', arg);
          return;
        }
        default:
          return;
      }
    }
    const s = this.game.getState();
    const sc = this.config.currency.moneyScale;
    switch (action) {
      case 'lamp-multipliers-toggle':
        // 实时开/关状态由按钮直接显示，不排队播报过时的成功提示。
        return this.setPref({ showLampMultipliers: !this.prefs.showLampMultipliers }, this.prefs.showLampMultipliers ? '已隐藏图标倍率' : '已显示图标倍率', false);
      case 'music-toggle':
        if (this.music.available) {
          if (this.music.status().choice !== 'off' && this.music.status().state !== 'ready') void this.music.unlock();
          this.musicExpanded = !this.musicExpanded;
          this.render();
        }
        return;
      case 'music-close':
        this.musicExpanded = false;
        return this.render();
      case 'music-play':
        void this.music.unlock().then(() => this.render());
        return;
      case 'music-choice':
        this.musicExpanded = true;
        return this.setMusic(arg);
      case 'guide-skip':
        skipGuide();
        this.render();
        (this.pageHeading())?.focus();
        return;
      case 'guide-next': {
        const cur = this.game.getState();
        if (cur === null) return;
        if (arg === 'finish' && this.ui.page === 'scene' && tutorialSale(cur) !== null) {
          if (!cur.tasks.guide && !this.game.dispatch({ type: 'CompleteGuide' }).ok) return;
          finishGuide();
          this.render();
          (this.regions.scene.querySelector<HTMLElement>('[data-testid=hs-machine]') ?? this.regions.scene.querySelector<HTMLElement>('h1'))?.focus();
          return;
        }
        else if (arg === 'shop-intro') advanceGuideIntro(cur.sessionId);
        else if (arg === 'coin-intro') markCoinIntroSeen(cur.sessionId);
        this.render();
        // 换步后旧按钮被替换；有下一条继续时留在“继续”，最后一步落到真实目标（如“淘货”）。
        const next = this.regions.guide.querySelector<HTMLElement>('[data-action=guide-next]');
        if (next !== null) next.focus();
        else if (!this.focusGuideTarget()) this.regions.guide.querySelector<HTMLElement>('[data-action=guide-skip]')?.focus();
        return;
      }
      case 'guide-try-start': {
        const cur = this.game.getState();
        if (cur === null) return;
        // 只记录“玩家试过启动”，不提交 StartSpin、不扣机台分、不改变开奖结果。
        markMachineStartTried(cur.sessionId);
        this.tutorialToastId = this.toast('warn', '启动不了。还有些问题，需要再拆开看看。');
        this.render();
        return;
      }
      case 'guide-done':
        finishGuide();
        this.render();
        (this.pageHeading())?.focus();
        return;
      case 'machine-calibration': {
        if (s && tutorialFacts(s).completed) {
          return this.openDialog({id:'repair-history',title:'修理与开台记录',
            body:()=>renderFirstRepair(this.ctx(),{openHistory:true,allowRepair:false}),
            confirmLabel:null,cancelLabel:'关闭记录'},trigger);
        }

        // 未完成仍展开当前修理详情；完成后仅由玩家主动打开独立记录，不在顶部常驻。
        const repair = this.regions.drawer.querySelector<HTMLElement>('[data-testid=first-repair]');
        const details = repair === null ? null : repair instanceof HTMLDetailsElement ? repair : repair.querySelector<HTMLDetailsElement>('details.repair-history');
        if (details === null) {
          this.toast('info', '历史水果机存档没有修理机器与教学首抽记录；资金不足时可在“恢复与存档”申请机器校准。');
          return;
        }
        details.open = true;
        details.querySelector<HTMLElement>('summary')?.focus();
        return;
      }
      case 'guide-replay':
        // 只清引导标记、回店里；引导仍只读当前进度，老档开台准备已完成时从“自己开一局”起。
        resetGuide();
        return this.navigate('scene', true, trigger);
      case 'guide-go':
        finishGuide();
        return this.navigate(arg as PageId, true, trigger);
      case 'repair-goal':
        return this.focusRepairGoal();
      case 'prologue-experience':
        this.story = this.newStory('first');
      this.tryOpeningMusic();
        this.focusPrologue = true;
        return this.render();
      case 'prologue-replay':
        this.completePendingNow();
        this.story = this.newStory('replay');
        this.tryOpeningMusic();
        this.focusPrologue = true;
        this.render();
        return;
      case 'repair-part': {
        const body = s ? firstRepairView(s).parts.find(p => p.role === arg)?.repair : null;
        const page = this.ui.page;
        const epoch = this.game.epoch();
        const active = this.opts.root.ownerDocument.activeElement;
        if (body) this.act(body);
        // 原生默认render经rAF排队；在明确动作后的最终DOM回焦，不依赖测试的同步schedule。
        this.render();
        if (active === trigger && trigger && (!trigger.isConnected || (trigger as HTMLButtonElement).disabled)
          && this.ui.page === page && this.game.epoch() === epoch && !this.story && !this.ui.dialog) this.focusRepairTarget();
        return;
      }
      case 'repair-reclaim': {
        const p = s ? firstRepairView(s).parts.find(p => p.role === arg) : null;
        const body = p?.reclaim;
        if (!body) return;
        return this.openDialog({ id: 'repair-reclaim', title: '按实际实收价取回原件',
          body: () => `<p>扣钱包 ${money(p!.reclaimMinor!, sc)} 币，取回同一件${esc(itemName(this.config, p!.origin!.defId))}。不补收购额度。</p>`,
          confirmLabel: '确认取回', blocked: () => this.reason(body), onConfirm: () => this.act(body) }, trigger);
      }
      case 'repair-box': {
        const v2 = s !== null && s.firstRepair.mode === 'required' && s.firstRepair.version === 2;
        return this.openDialog({ id: 'repair-box', title: '旧货箱（教学） · 12币',
          focusAfterConfirm: ['[data-testid=shop-continue-search]'],
          body: () => {
            const cur = this.game.getState();
            const currentV2 = cur !== null && cur.firstRepair.mode === 'required' && cur.firstRepair.version === 2;
            return currentV2
              ? '<p>买下教学旧货箱，钱包扣 <b>12 币</b>。箱内固定 2 件：一件供电配件，一件可分隔零件盒；确认后直接进入搜箱页，整箱揭晓后自动入库。</p><p>这是教程唯一一次旧货箱；正常经营的箱子随机产出。</p>'
              : '<p>教学旧货箱只保底这次修理所需的一件供电配件。购买时一次定下箱内件数、品质与分类，内容随机，不预告具体物品；按真实尺寸与品质耗时搜箱，整箱揭晓后自动入库。教程只可购买一次。</p>';
          },
          confirmLabel: v2 ? '确认购买并搜箱' : '确认购买', blocked: () => this.reason({ type: 'BuyFirstRepairBox' }),
          onConfirm: () => {
            if (!this.act({ type: 'BuyFirstRepairBox' })) return;
            this.ui.shopView = 'boxes';
            // 教学箱买下即进搜箱，不把总结绑在玩家是否及时点“继续搜箱”上；普通箱路径不变。
            if (v2) this.navigate('search', true, trigger);
          } }, trigger);
      }
      case 'repair-insert': this.act({ type: 'InsertCoins', amountMinor: 100 }); return;
      case 'repair-withdraw': this.act({ type: 'WithdrawCoins' }); return;
      case 'repair-calibrate':
        return this.openDialog({ id: 'repair-calibrate', title: '首次校准 · 1币换20苹果',
          body: () => '<p>从水果机扣1分（基础1:1，价值1币），钱包不再扣款。确认后保存固定20苹果待结算，不受增强件或随机落点影响。取消不扣。</p>',
          confirmLabel: '确认扣水果机1币校准', blocked: () => this.reason({ type: 'StartCalibration' }),
          onConfirm: () => this.act({ type: 'StartCalibration' }) }, trigger);
      case 'repair-complete': {
        const f = s?.firstRepair;
        if (f?.mode === 'required' && f.version === 1 && f.calibration.status === 'pending') this.act({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
        return;
      }
      case 'repair-story':
        if (!s || this.game.status().mode !== 'writer' || !tutorialFacts(s).fruitLanded) return;
        // A retained history modal would block automatic 06 recovery after a save/session pause.
        if (this.ui.dialog?.id === 'repair-history') this.closeDialog();
        this.presentFruit(s.sessionId, tutorialFacts(s).calibrationRef!);
        return this.render();
      case 'orders-quick': this.openQuickOrders(trigger); return;
      case 'orders-quick-close': this.closeQuickOrders(); return;
      case 'chrome-back':
        if (this.ui.page === 'search' && this.ui.searchReturn === 'shop') this.navigate('shop');
        else this.closeDrawer();
        return;
      case 'nav':
        this.navigate(arg as PageId, true, trigger);
        return;
      case 'help-topic': {
        if (this.ui.page !== 'help' || !isHelpTopic(arg)) return;
        this.ui.helpTopic = arg;
        this.render();
        this.regions.drawer.querySelector<HTMLElement>(`#help-tab-${arg}`)?.focus();
        const panel = this.regions.drawer.querySelector<HTMLElement>('#help-panel');
        if (panel) panel.scrollTop = 0;
        return;
      }
      case 'import-open': {
        // 只展开文件／粘贴入口，不读取存储、不校验；“存档”页的入口切到“显示”页再展开。
        const toggle = this.ui.page === 'settings' && this.ui.importPanel.open;
        if (this.ui.page !== 'settings') this.navigate('settings', false, trigger);
        this.importReadSeq++;
        this.ui.audioPanel = false;
        this.ui.importPanel = { open: !toggle, error: null, reading: false };
        this.render();
        if (toggle) this.regions.drawer.querySelector<HTMLElement>('[data-testid=import-open]')?.focus();
        else (this.regions.drawer.querySelector<HTMLElement>('#import-file') ?? this.regions.drawer.querySelector<HTMLElement>('h1'))?.focus();
        return;
      }
      case 'import-close':
        this.resetImportPanel();
        this.render();
        this.regions.drawer.querySelector<HTMLElement>('[data-testid=import-open]')?.focus();
        return;
      case 'audio-open': {
        // 声音设置是显示区的次级面板：与导入面板互斥，收起后回到原位入口。
        if (this.ui.page !== 'settings') return;
        const toggle = this.ui.audioPanel;
        this.resetImportPanel();
        this.ui.audioPanel = !toggle;
        this.render();
        (this.ui.audioPanel
          ? this.regions.drawer.querySelector<HTMLElement>('#audio-h')
          : this.regions.drawer.querySelector<HTMLElement>('[data-testid=audio-open]'))?.focus();
        return;
      }
      case 'audio-close':
        this.ui.audioPanel = false;
        this.render();
        this.regions.drawer.querySelector<HTMLElement>('[data-testid=audio-open]')?.focus();
        return;
      case 'door-open':
        return this.openDialog(
          {
            id: 'door',
            title: '出门去哪里',
            body: () =>
              `<button type="button" class="door-destination" data-action="door-go" data-arg="shop" data-testid="door-destination-shop" aria-label="出门去街口杂货铺：淘旧货箱、看周期收购清单、物品回收">
                  ${pageArt('door-thumbnail-clean', 'door-thumb-art') || pageArt('door-thumbnail', 'door-thumb-art')}
                  <span class="door-dest-text"><b>街口杂货铺</b><span>淘货·杂货收购·物品回收</span></span>
                </button>`,
            confirmLabel: null,
            cancelLabel: '留在店里',
          },
          trigger,
        );
      case 'door-go': {
        if (arg !== 'shop') return;
        const door = this.dialogReturn;
        this.closeDialog();
        this.navigate('shop', true, door);
        return;
      }
      case 'shop-view': {
        if (this.ui.page !== 'shop') return;
        this.ui.shopView = arg === 'boxes' || arg === 'buyback' || arg === 'lowprice' ? arg : 'home';
        this.ui.shopSelected = null;
        this.ui.shopQty = 1;
        this.focusHeading = true;
        this.render();
        return;
      }
      case 'shop-select': {
        if (this.ui.page !== 'shop' || arg === '') return;
        this.ui.shopSelected = arg;
        this.ui.shopQty = 1;
        this.render();
        this.regions.drawer.querySelector<HTMLElement>(`[data-action=shop-select][data-arg="${arg}"]`)?.focus();
        return;
      }
      case 'shop-qty': {
        if (this.ui.page !== 'shop' || s === null) return;
        const defId = trigger?.getAttribute('data-def') ?? '';
        if (defId === '') return;
        const want = this.ui.shopQty + (arg === 'inc' ? 1 : -1);
        const next = this.ui.shopView === 'buyback' ? buybackQty(s, defId, want) : lowPriceQty(s, defId, want);
        this.ui.shopQty = next;
        this.render();
        this.regions.drawer.querySelector<HTMLElement>(`[data-testid=shop-qty-${arg === 'inc' ? 'inc' : 'dec'}]`)?.focus();
        return;
      }
      case 'scene-reception': {
        // 无访客只回到坐姿并如实说明；不打开空接待抽屉、不生成订单或人数。
        this.ui.rongPose = 'reception';
        if (currentVisit(this.ctx()) === null) {
          this.toast('info', '门口现在没有街坊在等。');
          this.render();
          return;
        }
        this.navigate('visit', true, trigger);
        return;
      }
      case 'scene-visit': {
        this.ui.rongPose = 'reception';
        const view = currentVisit(this.ctx());
        if (view === null || (arg !== '' && arg !== view.visit.id)) {
          this.toast('warn', '这位街坊已经离开。');
          this.render();
          return;
        }
        this.navigate('visit', true, trigger);
        return;
      }
      case 'visit-view': {
        if (this.ui.page !== 'visit') return;
        if (currentVisit(this.ctx()) === null) {
          // 赠尝／推荐购买结果页的返回只结束本次结果，不再提示街坊离开。
          if (this.ui.giftResult !== null || this.ui.purchaseResult !== null) { this.closeDrawer(); return; }
          return this.visitGone();
        }
        const previous = this.ui.visitView;
        const next = arg === 'gift' || arg === 'recommend' ? arg : 'home';
        const visitId = currentVisit(this.ctx())!.visit.id;
        if (!this.game.setVisitSelection(next === 'home' ? null : visitId)) return this.visitGone();
        this.ui.visitView = next;
        this.ui.selectedGift = null;
        this.ui.giftResult = null;
        this.ui.selectedPurchase = null;
        this.ui.purchaseResult = null;
        this.focusHeading = this.ui.visitView !== 'home';
        this.render();
        if (this.ui.visitView === 'home') this.regions.drawer.querySelector<HTMLElement>(`[data-action="visit-view"][data-arg="${previous}"]`)?.focus();
        return;
      }
      case 'visit-select':
        if (this.ui.giftResult !== null) return;
        if (this.ui.page !== 'visit' || this.ui.visitView !== 'gift' || !this.config.fruits.some(f => f.id === arg)) return;
        this.ui.selectedGift = arg;
        return this.render();
      case 'visit-purchase-select':
        // 结果页只读一次；重复选果不会回到选择态或再次提交。
        if (this.ui.purchaseResult !== null) return;
        if (this.ui.page !== 'visit' || this.ui.visitView !== 'recommend' || !this.config.fruits.some(f => f.id === arg)) return;
        this.ui.selectedPurchase = arg;
        return this.render();
      case 'visit-discover': {
        const view = currentVisit(this.ctx());
        if (view === null) return this.visitGone();
        this.act({ type: 'DiscoverPreference', visitId: view.visit.id });
        return;
      }
      case 'visit-gift': {
        // 同一来访的结果页只读一次；重复触发不再进入确认层或再次扣果。
        if (this.ui.giftResult !== null) return;
        if (this.ui.visitView !== 'gift' || this.ui.selectedGift !== arg) return;
        const view = currentVisit(this.ctx());
        if (view === null) return this.visitGone();
        const fruit = this.config.fruits.find((item) => item.id === arg);
        if (fruit === undefined) return;
        const name = fruitName(fruit.id);
        // 赠送会不可逆消耗库存并结束来访，和接单／安装一样先过确认层。
        return this.openDialog(
          {
            id: `gift-${view.visit.id}-${fruit.id}`,
            title: `请${view.customer.name}尝${name}？`,
            body: () =>
              `<p>将消耗 1 枚存库整果，赠尝不收费；这次接待会结束，即使没有入群，水果也不会返还。尾数不能直接用于品尝。</p>`,
            confirmLabel: '请他尝 1 枚',
            blocked: () => this.reason({ type: 'GiftTaste', visitId: view.visit.id, fruitId: fruit.id }),
            onConfirm: () => {
              if (currentVisit(this.ctx())?.visit.id !== view.visit.id) return;
              const before = this.game.getState()?.inventory.fruits[fruit.id] ?? 0;
              this.pendingGift = { visitId: view.visit.id, customerId: view.visit.customerId, fruitId: fruit.id, before };
              if (!this.act({ type: 'GiftTaste', visitId: view.visit.id, fruitId: fruit.id })) this.pendingGift = null;
            },
          },
          trigger,
        );
      }
      case 'visit-purchase': {
        // 同一来访的结果页只读一次；重复触发不再进入确认层、不再扣果或收款。
        if (this.ui.purchaseResult !== null) return;
        if (this.ui.visitView !== 'recommend') return;
        const view = currentVisit(this.ctx());
        if (view === null) return this.visitGone();
        const effective = this.ui.selectedPurchase ?? defaultPurchaseFruit(this.ctx(), view.customer);
        if (effective !== arg) return;
        const fruit = this.config.fruits.find((item) => item.id === arg);
        if (fruit === undefined) return;
        const name = fruitName(fruit.id);
        const price = money(fruit.priceMinor, this.config.currency.moneyScale);
        // 成交会扣库存并收款，和赠尝一样先过确认层；不成交不会扣果或加钱。
        return this.openDialog(
          {
            id: `purchase-${view.visit.id}-${fruit.id}`,
            title: `向${view.customer.name}推荐${name}？`,
            body: () =>
              `<p>对方可能按目录基础价 ${price} 币买下 1 枚${name}。成交才会扣 1 枚存库整果并把 ${price} 币记入钱包；不买则不扣库存、不加钱、不入群。</p><p>成交后是否加入街坊群以对方回应为准，不保证入群，也不产生预定或占用收购额度。</p>`,
            confirmLabel: '确认卖出 1 枚',
            blocked: () => this.reason({ type: 'RecommendPurchase', visitId: view.visit.id, fruitId: fruit.id }),
            onConfirm: () => {
              if (currentVisit(this.ctx())?.visit.id !== view.visit.id) return;
              const before = this.game.getState()?.inventory.fruits[fruit.id] ?? 0;
              this.pendingPurchase = { visitId: view.visit.id, customerId: view.visit.customerId, fruitId: fruit.id, before };
              if (!this.act({ type: 'RecommendPurchase', visitId: view.visit.id, fruitId: fruit.id })) this.pendingPurchase = null;
            },
          },
          trigger,
        );
      }
      case 'visit-dismiss': {
        const view = currentVisit(this.ctx());
        if (view === null) return this.visitGone();
        if (this.act({ type: 'DismissVisit', visitId: view.visit.id }) && this.ui.page === 'visit') this.closeDrawer();
        return;
      }
      case 'drawer-close':
        this.closeDrawer();
        return;
      case 'task-tab':
        this.ui.taskTab = arg === 'daily' || arg === 'lifetime' || arg === 'growth' ? arg : 'beginner';
        this.render();
        this.regions.quickorders.querySelector<HTMLElement>('[data-action=task-tab][aria-selected=true]')?.focus();
        return;
      case 'growth-dismiss':
        this.ui.growthOpen = false;
        delete this.ui.growthCollapsedStep;
        this.act({ type: 'DismissGrowthIntro' });
        return;
      case 'growth-stage-ack':
        if (trigger?.getAttribute('data-stage') === 'R4') {
          this.act({ type: 'AcknowledgeGrowthStage', stage: 'R4' });
        }
        return;
      case 'growth-stage-review':
        this.ui.growthStageReview = !this.ui.growthStageReview;
        this.render();
        // 打开时焦点进回看卡标题，读屏先读到卡片；关闭后回到「回看」。
        this.regions.quickorders.querySelector<HTMLElement>(this.ui.growthStageReview
          ? '[data-testid=growth-stage-notice-review-title]'
          : '[data-testid=growth-stage-review]')?.focus();
        return;
      case 'growth-expand':
        this.ui.growthOpen = true;
        delete this.ui.growthCollapsedStep;
        this.render();
        return;
      case 'growth-stage-toggle':
        if (this.ui.growthStageOpen === arg) delete this.ui.growthStageOpen;
        else this.ui.growthStageOpen = arg;
        this.render();
        this.regions.quickorders.querySelector<HTMLElement>(`[data-testid=growth-stage][data-stage=${arg}] h3`)?.focus();
        return;
      case 'growth-track':
        if (arg === 'R1' || arg === 'R2' || arg === 'R3' || arg === 'R4') {
          this.ui.taskTab = 'growth';
          this.act({ type: 'TrackGrowthStage', stage: arg });
        }
        return;
      case 'growth-claim':
        if ((arg === 'R2' || arg === 'R3' || arg === 'R4') && this.act({ type: 'ClaimGrowthReward', stage: arg })) {
          this.toast('info', '阶段奖励已放入钱包');
        }
        return;
      case 'growth-go':
        if (arg === 'growth') {
          this.ui.taskTab = 'growth';
          this.openQuickOrders(trigger);
          return;
        }
        if (arg === 'reception') {
          const visit = currentVisit(this.ctx());
          if (visit === null) return this.handle('scene-reception', '', trigger);
          return this.handle('scene-visit', visit.visit.id, trigger);
        }
        if (arg === 'machine-upgrade') {
          this.ui.machineGrowthOpen = true;
          this.handle('nav', 'machine', trigger);
          this.regions.drawer.querySelector<HTMLElement>('[data-testid=upgrade-machine], [data-testid=machine-growth-toggle]')?.focus();
          return;
        }
        if (arg === 'phone-campaign' || arg === 'phone-community') {
          this.handle('nav', 'orders', trigger);
          this.ui.phoneTab = 'chat';
          this.ui.campaignDetailsOpen = arg === 'phone-campaign';
          this.render();
          this.regions.drawer.querySelector<HTMLElement>('[data-testid=campaign-summary], [data-action=publish-campaign]:not([disabled])')?.focus();
          return;
        }
        if (arg === 'machine' || arg === 'inventory' || arg === 'workshop' || arg === 'orders') {
          // #297：只有右上角气泡里的「去机台」收起当前这一条。记下阶段和下一步；下一步换成别的再展开。
          // 任务列表里的同名按钮不收。不动玩家手动开合（growthOpen），也不改任务是否记下。
          if (arg === 'machine' && trigger?.getAttribute('data-testid') === 'growth-next') {
            const step = growthNextKey(this.ctx());
            if (step !== null) this.ui.growthCollapsedStep = step;
          }
          return this.handle('nav', arg, trigger);
        }
        if (arg === 'phone') return this.handle('nav', 'orders', trigger);
        return;
      case 'task-claim':
        if (this.act({ type: 'ClaimTask', taskId: arg })) {
          this.focusNextTaskClaim = true;
          this.toast('info', '任务奖励已放入钱包');
          this.render();
        }
        return;
      case 'phone-stock':
        this.ui.phoneStockExpanded = !this.ui.phoneStockExpanded;
        return this.render();
      case 'phone-tab':
        this.ui.phoneTab = arg === 'chat' || arg === 'customers' || arg === 'prices' ? arg : 'orders';
        this.focusPhoneTab = true;
        return this.render();
      case 'order-tab':
        this.ui.orderTab = arg === 'history' ? 'history' : 'active';
        this.render();
        this.orderRegion().querySelector<HTMLElement>('.order-tabs [aria-selected=true]')?.focus();
        return;
      case 'inv-tab':
        delete this.ui.invSelected;
        this.ui.qty = 1;
        this.ui.invTab = arg as UiState['invTab'];
        this.render();
        const list = this.regions.drawer.querySelector<HTMLElement>('.inv-list');
        if (list !== null) list.scrollTop = 0;
        this.regions.drawer.querySelector<HTMLElement>('[data-action=inv-tab][aria-selected=true]')?.focus();
        return;
      case 'inv-select':
        this.ui.invSelected = arg;
        this.ui.qty = s !== null && arg === 'apple' && tutorialSpin(s)?.complete != null && tutorialSale(s) === null
          ? Math.min(20, Math.max(1, s.inventory.fruits.apple ?? 0))
          : 1;
        this.render();
        this.regions.drawer.querySelector<HTMLElement>('[data-action=inv-select][aria-pressed=true]')?.focus();
        return;
      case 'inv-qty-inc':
      case 'inv-qty-dec': {
        const owned = s === null || this.ui.invTab !== 'fruits' || this.ui.invSelected === undefined ? 0 : availableFruit(s, this.ui.invSelected);
        this.ui.qty = action === 'inv-qty-inc' ? Math.min(Math.max(1, owned), this.ui.qty + 1) : Math.max(1, this.ui.qty - 1);
        this.render();
        const same = this.regions.drawer.querySelector<HTMLElement>(`[data-action=${action}]:not([disabled])`);
        (same ?? this.regions.drawer.querySelector<HTMLElement>('[data-action=sell-fruit]:not([disabled])') ?? this.regions.drawer.querySelector<HTMLElement>('[data-action=inv-qty-dec]:not([disabled])'))?.focus();
        return;
      }
      case 'toast-dismiss': {
        const focused = !!this.opts.root.ownerDocument.activeElement?.closest(`[data-key="t${arg}"]`);
        this.ui.toasts = this.ui.toasts.filter((t) => String(t.id) !== arg);
        if (focused && this.ui.toasts.length === 0) this.focusHeading = true;
        this.render();
        if (focused) this.opts.root.querySelector<HTMLElement>('.toast [data-action=toast-dismiss]')?.focus();
        return;
      }
      case 'offline-dismiss':
        this.ui.offline = null;
        return this.render();
      case 'backup-download':
        if (this.ui.replaceBackup === null) return;
        this.download(this.ui.replaceBackup.fileName, this.ui.replaceBackup.text);
        this.toast('ok', '已下载原存档备份');
        return;
      case 'backup-dismiss':
        this.ui.replaceBackup = null;
        return this.render();
      case 'fruit-notice-dismiss':
        this.ui.fruitNoticeDismissed = true;
        return this.render();
      case 'catalog-notice-dismiss':
        this.ui.catalogNoticeDismissed = true;
        return this.render();
      case 'machine-notice-dismiss':
        this.ui.machineNoticeDismissed = true;
        return this.render();
      case 'point-notice-dismiss':
        this.ui.pointNoticeDismissed = true;
        return this.render();
      case 'dialog-cancel':
      case 'dialog-backdrop':
        return this.closeDialog();
      case 'dialog-confirm':
        return this.confirmDialog();
      case 'qty-inc':
        this.ui.qty += 1;
        return this.render();
      case 'qty-dec':
        this.ui.qty = Math.max(1, this.ui.qty - 1);
        return this.render();
      case 'sell-qty-10':
      case 'sell-qty-all': {
        const sellable = s === null ? 0 : availableFruit(s, arg);
        const next = action === 'sell-qty-10' ? Math.min(10, sellable) : sellable;
        if (next >= 1) this.ui.qty = next;
        this.render();
        const sel = `[data-action="${action}"][data-arg="${arg}"]`;
        (this.regions.dialog.querySelector<HTMLElement>(sel) ?? this.regions.drawer.querySelector<HTMLElement>(sel))?.focus();
        return;
      }

      // 水果机
      case 'bet-inc':
      case 'bet-dec': {
        const bet = s?.machine.bets[arg] ?? 0;
        const { min, max } = this.config.machine.bet;
        const amount = action === 'bet-inc' ? (bet === 0 ? min : Math.min(max, bet + 1)) : bet <= min ? 0 : bet - 1;
        this.ui.betNote = null;
        this.act({ type: 'SetBet', symbolId: arg, amount });
        return;
      }
      case 'bets-clear':
        this.act({ type: 'ClearBets' });
        return;
      case 'bets-preset':
        this.applyBetPreset(arg);
        return;
      case 'spin':
        if (this.ui.spin !== null) return;
        this.act({ type: 'StartSpin' });
        return;
      case 'spin-skip':
        this.completePendingNow();
        return;
      case 'machine-growth-toggle':
        this.ui.machineGrowthOpen = this.ui.machineGrowthOpen !== true;
        return this.render();
      case 'upgrade-machine': {
        const cur = this.game.getState();
        if (cur === null) return;
        const txnId = `machine:${cur.sessionId}:${cur.lastCommandSeq + 1}`;
        if (this.act({ type: 'UpgradeMachine', txnId })) this.toast('ok', '整机升到二级。仍是经典档，可以换到二级档。');
        return;
      }
      case 'rule-profile': {
        if (arg !== 'classic' && arg !== 'mixed') return;
        const switched = this.act({ type: 'SetRuleProfile', profile: arg });
        if (switched) this.toast('ok', arg === 'mixed' ? '已换到二级档。' : '已换回经典档。');
        return;
      }
      case 'machine-erase-counts':
        this.act({ type: 'EraseAwardCounts' });
        return;
      case 'bet-rule':
        return this.openDialog({ id: `rule-${arg}`, title: '下注规则', body: () => betRuleBody(this.ctx(), arg), confirmLabel: null, cancelLabel: '关闭' }, trigger);
      // 机台分账（#120）：投币确认层预填“补够本次押分”的整分币；补够与退币直接提交（可随时互逆，钱包与水果机价值守恒）。
      case 'credit-insert': {
        if (s === null) return;
        const bal = creditBalance(s, this.config);
        const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
        const need = bal === null ? 0 : coinsNeeded(bal.value, bal.rate, units);
        this.ui.creditAmount = need > 0 ? need : this.config.machine.bet.coinMinor;
        return this.openDialog(
          {
            id: 'credit-insert',
            title: '机台投币',
            body: () => insertCoinsBody(this.ctx(), this.ui.creditAmount),
            confirmLabel: null,
            cancelLabel: '完成',
            blocked: () => (this.ui.creditAmount > 0 ? this.reason({ type: 'InsertCoins', amountMinor: this.ui.creditAmount }) : '请输入大于 0 的金额'),
            onConfirm: () => {
              if (this.act({ type: 'InsertCoins', amountMinor: this.ui.creditAmount })) {
                this.noteTutorialCoinInserted();
                this.toast('ok', `已投入 ${money(this.ui.creditAmount, sc)} 币`);
              }
            },
          },
          trigger,
        );
      }
      case 'credit-one': {
        if (this.ui.dialog?.id !== 'credit-insert') return;
        this.coinFeeder.click();
        return;
      }
      case 'credit-fill': {
        if (s === null) return;
        const bal = creditBalance(s, this.config);
        const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
        const need = bal === null ? 0 : coinsNeeded(bal.value, bal.rate, units);
        if (need <= 0) return;
        if (this.act({ type: 'InsertCoins', amountMinor: need })) {
          this.noteTutorialCoinInserted();
          this.toast('ok', `已投入 ${money(need, sc)} 币，够押 ${units} 分`);
        }
        return;
      }
      case 'credit-withdraw': {
        const bal = s === null ? null : creditBalance(s, this.config);
        if (bal === null) return;
        if (this.act({ type: 'WithdrawCoins' })) this.toast('ok', `已退回 ${money(bal.refundable, sc)} 币`);
        return;
      }
      case 'machine-detail': {
        // L01-C：短卡“查看明细”复用既有确认层与 settlementDetail；只读最近一局，不新增历史。
        const last = s?.machine.lastSpin ?? null;
        if (last === null || s?.machine.pendingSpin !== null) return;
        return this.openDialog(
          {
            id: `detail-${last.spinId}`,
            title: '最近一局 · 完整结算',
            body: () => {
              const cur = this.game.getState();
              const curLast = cur?.machine.lastSpin ?? null;
              if (cur === null || curLast === null || curLast.spinId !== last.spinId) {
                return '<p class="muted">最近一局已更新，关闭后重新查看。</p>';
              }
              return settlementDetail(this.ctx(), cur, curLast);
            },
            confirmLabel: null,
            cancelLabel: '关闭明细',
          },
          trigger,
        );
      }

      // 订单
      case 'community-fulfill': {
        const opp = s?.community.opportunities[arg];
        if (opp === undefined) return;
        return this.openDialog(
          {
            id: `basket-${arg}`,
            title: '卖出这一小篮',
            body: () => '<p>确认后马上交货并收款，不收保证金，也没有第二段倒计时。库存不够就只显示缺口。</p>',
            confirmLabel: '确认卖出',
            blocked: () => this.reason({ type: 'FulfillCommunityBasket', opportunityId: arg }),
            onConfirm: () => this.act({ type: 'FulfillCommunityBasket', opportunityId: arg }),
          },
          trigger,
        );
      }
      case 'publish-campaign': {
        return this.openDialog(
          {
            id: `campaign-${arg}`,
            title: '发布老客带新',
            body: () => '<p>发布时立刻扣 2 币，并预留 6 个苹果。查看和校验失败都不扣。</p>',
            confirmLabel: '发布活动',
            blocked: () => this.reason({ type: 'PublishCampaign', referrerId: arg }),
            onConfirm: () => this.act({ type: 'PublishCampaign', referrerId: arg }),
          },
          trigger,
        );
      }
      case 'stop-campaign': {
        return this.openDialog(
          {
            id: 'campaign-stop',
            title: '停止新邀请',
            body: () => '<p>2 币不退。已经发出的券继续有效，还没发出的名额会放开预留的苹果。</p>',
            confirmLabel: '停止新邀请',
            blocked: () => this.reason({ type: 'StopCampaign' }),
            onConfirm: () => this.act({ type: 'StopCampaign' }),
          },
          trigger,
        );
      }
      case 'claim-community-gift': {
        return this.openDialog(
          {
            id: `gift-${arg}`,
            title: '领取赠果',
            body: () => '<p>推荐人已经在群里，点领取就把预留的苹果给出去。人还没回群时，回群会自动给，不用点。</p>',
            confirmLabel: '领取',
            blocked: () => this.reason({ type: 'ClaimCommunityGift', rewardId: arg }),
            onConfirm: () => this.act({ type: 'ClaimCommunityGift', rewardId: arg }),
          },
          trigger,
        );
      }
      case 'start-revisit': {
        return this.openDialog(
          {
            id: `revisit-${arg}`,
            title: '回访这位街坊',
            body: () => '<p>扣 2 币，发一张九折券。不算新客，也不重新送首笔保护。</p>',
            confirmLabel: '发出回访',
            blocked: () => this.reason({ type: 'StartRevisit', memberId: arg }),
            onConfirm: () => this.act({ type: 'StartRevisit', memberId: arg }),
          },
          trigger,
        );
      }
      case 'community-decline': {
        return this.openDialog(
          {
            id: `basket-no-${arg}`,
            title: '先不卖',
            body: () => '<p>这张需求先收起。到原来的时限如果还没满足，才会记一次没买到。在那之前这位街坊不会再提新需求。</p>',
            confirmLabel: '先不卖',
            blocked: () => this.reason({ type: 'DeclineCommunityBasket', opportunityId: arg }),
            onConfirm: () => this.act({ type: 'DeclineCommunityBasket', opportunityId: arg }),
          },
          trigger,
        );
      }
      case 'order-accept': {
        const o = s?.orders.byId[arg];
        if (!o) return;
        return this.openDialog(
          {
            id: `accept-${arg}`,
            title: `接取${orderTitle(o, s)}`,
            body: () => acceptBody(this.ctx(), arg),
            confirmLabel: '确认接取',
            blocked: () => this.reason({ type: 'AcceptOrder', orderId: arg }),
            onConfirm: () => {
              if (this.act({ type: 'AcceptOrder', orderId: arg })) this.ui.orderTab = 'active';
            },
          },
          trigger,
        );
      }
      case 'order-reject': {
        const o = s?.orders.byId[arg];
        if (!o) return;
        return this.openDialog(
          {
            id: `reject-${arg}`,
            title: `拒绝${orderTitle(o, s)}`,
            body: () => {
              const cur = this.game.getState();
              const fresh = Object.values(cur?.community.opportunities ?? {}).some((opp) => opp.orderId === arg && !opp.legacy);
              return fresh
                ? '<p>这张需求先收起。到原来的 12 小时时点如果还没满足，才会记一次没买到。在那之前这位街坊不会再提新需求。</p>'
                : '<p>拒绝未接订单不受惩罚，订单将移出待接池。</p>';
            },
            confirmLabel: '确认拒绝',
            blocked: () => this.reason({ type: 'RejectOrder', orderId: arg }),
            onConfirm: () => this.act({ type: 'RejectOrder', orderId: arg }),
          },
          trigger,
        );
      }
      case 'order-deliver': {
        const o = s?.orders.byId[arg];
        if (!o) return;
        return this.openDialog(
          {
            id: `deliver-${arg}`,
            title: `交付${orderTitle(o, s)}`,
            body: () => deliverBody(this.ctx(), arg),
            confirmLabel: '确认交单',
            blocked: () => this.reason({ type: 'DeliverOrder', orderId: arg }),
            onConfirm: () => {
              if (this.act({ type: 'DeliverOrder', orderId: arg })) this.ui.orderTab = 'history';
            },
          },
          trigger,
        );
      }
      case 'order-cancel': {
        const o = s?.orders.byId[arg];
        if (!o) return;
        return this.openDialog(
          {
            id: `cancel-${arg}`,
            title: `取消${orderTitle(o, s)}`,
            body: () => cancelBody(this.ctx(), arg),
            confirmLabel: '确认取消并罚没',
            danger: true,
            blocked: () => this.reason({ type: 'CancelOrder', orderId: arg }),
            onConfirm: () => this.act({ type: 'CancelOrder', orderId: arg }),
          },
          trigger,
        );
      }

      // 库存
      case 'sell-fruit':
        // 保留详情内已选数量；仍走既有确认/试算层，确认时再按当时的库存钳制。
        this.ui.qty = this.fruitQty(arg);
        return this.openDialog(
          {
            id: `sell-${arg}`,
            title: `出售${fruitName(arg)}`,
            body: () => sellFruitBody(this.ctx(), arg),
            confirmLabel: '确认出售',
            blocked: () => this.reason({ type: 'SellFruit', fruitId: arg, qty: this.fruitQty(arg) }),
            onConfirm: () => this.act({ type: 'SellFruit', fruitId: arg, qty: this.fruitQty(arg) }),
          },
          trigger,
        );
      case 'sell-remainder': {
        const rem = s?.inventory.remainders[arg] ?? 0;
        const t = trial(this.ctx(), { type: 'SellRemainder', fruitId: arg });
        const amount = t.ok ? (t.events.find((ev) => ev.type === 'RemainderSold')?.amount ?? 0) : 0;
        return this.openDialog(
          {
            id: `rem-${arg}`,
            title: `结算${fruitName(arg)}尾数`,
            body: () => `<p>${esc(fruitName(arg))}尾数 <b class="num">${money(rem, sc)}</b> 币清零 → 获得 <b class="num">${money(amount, sc)}</b> 币。尾数不能交订单，也不会凑成整枚。</p>`,
            confirmLabel: '确认结算尾数',
            blocked: () => this.reason({ type: 'SellRemainder', fruitId: arg }),
            onConfirm: () => this.act({ type: 'SellRemainder', fruitId: arg }),
          },
          trigger,
        );
      }
      case 'go-buyback':
        // 先进入杂货铺（从场景进入会重置为老板页），再切到收购清单。
        this.navigate('shop');
        if (this.ui.page !== 'shop') return;
        this.ui.shopView = 'buyback';
        this.focusHeading = true;
        return this.render();
      case 'shop-detail-sell':
        return this.handle(this.ui.shopView === 'lowprice' ? 'lowprice-sell' : 'buyback-sell', arg, trigger);
      case 'buyback-sell': {
        const round = s?.shop?.round;
        if (s === null || round === undefined) return;
        this.ui.qty = buybackQty(s, arg, trigger?.getAttribute('data-action') === 'shop-detail-sell' ? this.ui.shopQty : 1);
        // 以打开时的轮次确认；期间清单刷新则试算拒绝，须按新报价重新确认。
        const ids = (): string[] => {
          const cur = this.game.getState();
          return cur === null ? [] : sellableIds(cur, arg).slice(0, buybackQty(cur, arg, this.ui.qty));
        };
        return this.openDialog(
          {
            id: `buyback-${arg}`,
            focusAfterConfirm: [`[data-action="buyback-sell"][data-arg="${arg}"]`, '[data-testid=back-shop-home]'],
            title: `卖给老板：${itemName(this.config, arg)}`,
            body: () => buybackSellBody(this.ctx(), arg, round),
            confirmLabel: '确认卖出',
            blocked: () => this.reason({ type: 'SellBuyback', round, itemIds: ids() }),
            onConfirm: () => this.act({ type: 'SellBuyback', round, itemIds: ids() }),
          },
          trigger,
        );
      }

      case 'lowprice-sell': {
        if (s === null) return;
        this.ui.qty = lowPriceQty(s, arg, trigger?.getAttribute('data-action') === 'shop-detail-sell' ? this.ui.shopQty : 1);
        // 确认时按当前仓库重新取实例：不看收购轮次，期间实例被别处消耗则试算给出拒绝原因。
        const ids = (): string[] => {
          const cur = this.game.getState();
          return cur === null ? [] : sellableIds(cur, arg).slice(0, lowPriceQty(cur, arg, this.ui.qty));
        };
        return this.openDialog(
          {
            id: `lowprice-${arg}`,
            focusAfterConfirm: [`[data-action="lowprice-sell"][data-arg="${arg}"]`, '[data-testid=back-shop-home]', '[data-action=inv-tab][aria-selected=true]'],
            title: `物品回收：${itemName(this.config, arg)}`,
            body: () => lowPriceSellBody(this.ctx(), arg),
            confirmLabel: '确认回收',
            blocked: () => this.reason({ type: 'SellLowPrice', itemIds: ids() }),
            onConfirm: () => this.act({ type: 'SellLowPrice', itemIds: ids() }),
          },
          trigger,
        );
      }

      // 商店
      case 'buy-box': {
        const box = this.config.boxes.types.find((b) => b.id === arg);
        if (!box || s === null) return;
        return this.openDialog(
          {
            id: `buy-${arg}`,
            title: `购买${box.label}`,
            focusAfterConfirm: ['[data-testid=shop-continue-search]'],
            body: () => {
              const cur = this.game.getState();
              const avail = cur ? cur.wallet.cash - cur.wallet.frozen : 0;
              return `<p>价格 <b class="num">${money(box.priceMinor, sc)}</b> 币；可用资金 ${money(avail, sc)} → <b class="num">${money(avail - box.priceMinor, sc)}</b> 币。</p>
                <p>购买时一次定下箱内件数、品质与分类，内容随机，不预告具体物品；可能获得工具、材料、零件或增强件，不保证获得升级物品或有用物品；大件会让箱子加高。整箱揭晓后自动入库。购买和搜箱分开：买好后回淘货页点“继续搜箱”。</p>`;
            },
            confirmLabel: '确认购买',
            blocked: () => this.reason({ type: 'BuyBox', boxTypeId: arg }),
            onConfirm: () => {
              if (this.act({ type: 'BuyBox', boxTypeId: arg })) this.ui.shopView = 'boxes';
            },
          },
          trigger,
        );
      }

      // 工作台
      case 'ws-part-info':
        if (s?.inventory.items[arg] === undefined) return;
        return this.openDialog({ id: `part-${arg}`, title: '零件详情', body: () => partDetailBody(this.ctx(), arg), confirmLabel: null, cancelLabel: '关闭详情' }, trigger);
      case 'ws-pick':
        // 教程备件选中后回到“待装零件”栏，主按钮直接是安装，不用再切栏。
        this.ui.selectedComponent = arg;
        this.ui.workshopTab = 'parts';
        return this.navigate('workshop');
      case 'ws-details':
        this.ui.workshopDetails = !this.ui.workshopDetails;
        return this.render();
      case 'ws-repair-bay':
        // #147：机芯修理位只是 UI 选位；真正修理在“确认安装”确认层里提交 RepairPart。
        this.ui.selectedSlot = REPAIR_BAY;
        this.ui.workshopTab = 'parts';
        return this.render();
      case 'ws-repair-install': {
        const cur = this.game.getState();
        const cand = cur === null ? undefined : repairCandidates(cur).find((r) => r.role === arg);
        if (cand === undefined || this.ui.selectedSlot !== REPAIR_BAY) return;
        const body = { type: 'RepairPart' as const, role: cand.role, itemId: cand.item.id };
        return this.openDialog(
          {
            id: `repair-install-${arg}`,
            title: '安装修理件',
            body: () => `<p>把 <b>${esc(itemName(this.config, cand.item.defId))}</b> 装进机芯修理位（${esc(cand.label)}）。修理免费；修理件装进机芯后不能卸下或出售，不占三个增强槽，不改变奖励。</p>`,
            confirmLabel: '确认安装',
            blocked: () => this.reason(body),
            onConfirm: () => {
              if (this.act(body)) {
                this.ui.selectedComponent = null;
                this.ui.selectedSlot = null;
                this.render();
                this.regions.drawer.querySelector<HTMLElement>('[data-testid=ws-repair-bay], .ws-nav-back')?.focus();
              }
            },
          },
          trigger,
        );
      }
      case 'ws-slot':
        if (!this.config.components.slots.includes(arg)) return;
        this.ui.selectedSlot = arg;
        return this.render();
      case 'ws-tab':
        if (arg !== 'parts' && arg !== 'repair' && arg !== 'tutorial') return;
        this.ui.workshopTab = arg;
        this.render();
        this.regions.drawer.querySelector<HTMLElement>(`[data-action=ws-tab][data-arg="${arg}"]`)?.focus();
        return;
      case 'ws-select':
        // 首次进入改装时上游可能已留下一个未显示预览的选中态；这里始终选中被点的件，
        // 同时切到“待装零件”，避免第一次点击先取消、第二次才出现预览。
        this.ui.workshopTab = 'parts';
        this.ui.selectedComponent = arg;
        // 普通组件只装三个增强槽：从修理位切回时回到槽 1；修理件则保留玩家已选的修理位。
        if (this.ui.selectedSlot === REPAIR_BAY && s !== null && !repairCandidates(s).some((r) => r.item.id === arg)) this.ui.selectedSlot = null;
        return this.render();
      case 'ws-install': {
        const itemId = this.ui.selectedComponent;
        const it = itemId ? s?.inventory.items[itemId] : undefined;
        if (!itemId || !it || s === null) return;
        const replacedId = s.machine.slots[arg] ?? null;
        const replaced = replacedId ? s.inventory.items[replacedId] : undefined;
        return this.openDialog(
          {
            id: `install-${arg}`,
            title: replaced ? '替换组件' : '安装组件',
            body: () =>
              `<p>把 <b>${esc(itemName(this.config, it.defId))}</b> 装入槽 ${this.config.components.slots.indexOf(arg) + 1}。${replaced ? `原有 <b>${esc(itemName(this.config, replaced.defId))}</b> 将回到仓库。` : ''}安装免费；效果对比见改装。</p>`,
            confirmLabel: replaced ? '确认替换' : '确认安装',
            blocked: () => this.reason({ type: 'InstallComponent', itemId, slotId: arg }),
            onConfirm: () => {
              if (this.act({ type: 'InstallComponent', itemId, slotId: arg })) {
                this.ui.selectedComponent = null;
                this.render();
                this.regions.drawer.querySelector<HTMLElement>(`.slot-pick[data-action="ws-slot"][data-arg="${arg}"]`)?.focus();
              }
            },
          },
          trigger,
        );
      }
      case 'ws-uninstall':
        if (this.act({ type: 'UninstallComponent', slotId: arg })) {
          this.regions.drawer.querySelector<HTMLElement>(`.slot-pick[data-action="ws-slot"][data-arg="${arg}"]`)?.focus();
        }
        return;
      // 材料升级与旧件转换（#120）：确认层写明消耗、效果变化与结清；材料实例在确认时按当前仓库重取。
      case 'ws-upgrade': {
        const it = s?.inventory.items[arg];
        if (s === null || it === undefined) return;
        const ids = (): string[] => {
          const cur = this.game.getState();
          return cur === null ? [] : (upgradePlan(cur, this.config, arg)?.materialIds ?? []);
        };
        return this.openDialog(
          {
            id: `upgrade-${arg}`,
            focusAfterConfirm: [`[data-testid="ws-upgrade-${arg}"]`, `[data-action="ws-select"][data-arg="${arg}"]`, `.slot-pick[data-arg="${it.slot ?? this.ui.selectedSlot}"]`],
            title: `升级 ${instanceLabel(this.config, it)}`,
            body: () => upgradeBody(this.ctx(), arg),
            confirmLabel: '确认升级',
            blocked: () => this.reason({ type: 'UpgradeComponent', itemId: arg, materialIds: ids() }),
            onConfirm: () => {
              const cur = this.game.getState()?.inventory.items[arg];
              if (this.act({ type: 'UpgradeComponent', itemId: arg, materialIds: ids() }) && cur !== undefined) {
                const now = this.game.getState()?.inventory.items[arg];
                if (now !== undefined) this.toast('ok', `已升级为 ${instanceLabel(this.config, now)}`);
              }
            },
          },
          trigger,
        );
      }
      case 'ws-convert': {
        const it = s?.inventory.items[arg];
        if (s === null || it === undefined) return;
        return this.openDialog(
          {
            id: `convert-${arg}`,
            title: `转换 ${instanceLabel(this.config, it)}`,
            body: () => convertBody(this.ctx(), arg),
            confirmLabel: '确认单向转换',
            danger: true,
            blocked: () => this.reason({ type: 'ConvertLegacyComponent', itemId: arg }),
            onConfirm: () => {
              if (this.act({ type: 'ConvertLegacyComponent', itemId: arg })) this.toast('ok', '已转为新版一级');
            },
          },
          trigger,
        );
      }

      // 恢复与存档
      case 'recovery-claim':
        return this.openDialog(
          {
            id: 'recovery',
            title: '申请机器校准',
            body: () => recoveryBody(this.ctx()),
            confirmLabel: '确认清算并校准',
            blocked: () => this.reason({ type: 'ClaimRecovery' }),
            onConfirm: () => this.act({ type: 'ClaimRecovery' }),
          },
          trigger,
        );
      case 'save-retry': {
        this.incomeAttempt = null;
        const st = this.game.retrySave();
        // #172: repeating a long error in the toast would shrink the recovery page again.
        // The complete error remains in the focusable recovery facts, not in this transient notice.
        const detail = st.lastError ?? '';
        const failedText = Array.from(detail).length > 60 ? '仍未保存，经营操作继续暂停。完整错误请查看恢复页。' : `仍未保存：${detail}`;
        this.toast(st.mode === 'writer' ? 'ok' : 'error', st.mode === 'writer' ? '已重新保存' : failedText);
        return this.render();
      }
      case 'save-reconcile': {
        this.incomeAttempt = null;
        const st = this.game.reconcile();
        this.toast(st.mode === 'writer' ? 'ok' : 'warn', st.mode === 'writer' ? '核对完成，已按存储中的最新有效进度继续' : `核对未完成：${st.lastError ?? st.mode}`);
        return this.render();
      }
      case 'refresh':
        this.game.refresh();
        return this.render();
      case 'takeover':
        void this.game.requestTakeover().then((r) => {
          this.toast(r === 'acquired' ? 'ok' : 'warn', r === 'acquired' ? '已在本页继续经营' : '另一页面未交出经营权，本页仍为只读');
          this.render();
        });
        return;
      case 'export-save': {
        const text = this.game.exportSave();
        if (text === null) { this.toast('error', '没有可导出的进度'); return; }
        this.download(`fruit-machine-save-${stamp()}.json`, text);
        this.toast('ok', '已导出存档文件');
        return;
      }
      case 'export-raw':
        this.download('fruit-machine-raw-slots.json', this.game.exportRaw());
        this.toast('ok', '已导出两槽原文');
        return;
      case 'export-legacy-backup': {
        const text = this.game.exportLegacyBackup(arg);
        if (text === null) { this.toast('error', '本机已找不到这份迁移前原档备份'); return; }
        this.download(`fruit-machine-before-four-fruit-${stamp()}.json`, text);
        this.toast('ok', '已导出迁移前原档（可在“设置”中导入恢复）');
        return;
      }
      case 'migration-backup-retry': {
        const corrupt = corruptHold(this.game.status());
        const outcome = migrationRetryOutcome(this.game.retryMigrationBackup(), corrupt);
        this.toast(outcome.kind, outcome.text);
        return this.render();
      }
      case 'export-corrupt': {
        const text = this.game.exportCorruptBackup();
        if (text === null) { this.toast('error', '找不到损坏槽原文备份'); return; }
        this.download(`fruit-machine-corrupt-${stamp()}.json`, text);
        this.toast('ok', '已导出损坏槽原文');
        return;
      }
      case 'import-save': {
        if (this.ui.importPanel.reading) return;
        // 只用可见文本框的内容作候选；不回退到任何缓存。
        const area = this.regions.drawer.querySelector<HTMLTextAreaElement>('#import-text');
        const text = (area?.value ?? '').trim();
        if (text === '') {
          this.ui.importPanel = { ...this.ui.importPanel, error: '请先选择存档文件或粘贴存档文本' };
          return this.render();
        }
        // 先只读校验：失败只在面板内说明，不打开确认层、不触碰存储；确认时 importSave 仍会再次校验。
        const preview = this.game.previewImport(text);
        if (!preview.ok) {
          this.ui.importPanel = { ...this.ui.importPanel, error: playerDiagnostic(preview.detail) };
          return this.render();
        }
        this.ui.importPanel = { ...this.ui.importPanel, error: null };
        const candidate = preview.state;
        return this.openDialog(
          {
            id: 'import',
            title: '导入存档并替换当前进度？',
            body: () => importSummary(this.ctx(), candidate),
            confirmLabel: '确认导入',
            danger: true,
            onConfirm: () => this.afterReplace(this.game.importSave(text), '导入'),
          },
          trigger,
        );
      }
      case 'new-game':
        return this.openDialog(
          {
            id: 'new-1',
            title: '开始新游戏？',
            body: () => newGameBody(this.ctx(), 1),
            confirmLabel: '确认开始新游戏',
            danger: true,
            onConfirm: () =>
              this.openDialog({
                id: 'new-2',
                title: '再次确认：覆盖当前进度',
                body: () => newGameBody(this.ctx(), 2),
                confirmLabel: '确认覆盖并新开',
                danger: true,
                onConfirm: () => this.afterReplace(this.game.startNewGame({ confirmed: true }), '新开'),
              }, trigger),
          },
          trigger,
        );
      default:
        return;
    }
  }

  private download(name: string, text: string): void {
    (this.opts.download ?? defaultDownload)(name, text);
  }

  /**
   * 演出时钟走 App 注入的定时器与单调时钟；每次进入都是新的播放器，旧播放器的迟到回调随 dispose 失效。
   * 创建时按当刻可见性初始化：页面已隐藏则以“隐藏暂停”开始，不依赖之后才会到来的 visibilitychange。
   */
  private newStory(mode: StoryMode, reuseAudio = false): StoryPlayer {
    // 新的主动／自动呈现替代旧呈现，不能继承一次已经撤层的恢复意图。
    this.fruitResume = null;
    this.fruitPresentation = null;
    // 新一轮演出作废尚未提交的淡出，旧定时器只按代次失效，不会补写偏好或导航。
    this.cancelLeave();
    this.musicExpanded = false;
    this.music.suspend('prologue');
    this.story?.dispose();
    if (!reuseAudio) { this.audio?.dispose(); this.audio = null; }
    this.audioError = null;
    const checked = this.openingAudioManifest();
    if (checked?.ok && this.audio === null) {
      const deps = browserAudioDeps(() => this.story?.audioCursor() ?? null, () => this.audioFacts(), () => { this.updateSound(); });
      this.audio = new PrologueAudio(checked.manifest, this.prefs, { ...deps, ...this.opts.audio?.deps });
    } else if (checked && !checked.ok) this.audioError = '声音清单不可用，字幕照常';
    // #240 11-06: animation runs independently of blocked/loading music; trusted input retries audio.
    const hidden = this.opts.root.ownerDocument.visibilityState === 'hidden';
    const story = new StoryPlayer(mode, {
      now: () => this.opts.now?.() ?? performance.now(),
      timer: (fn, ms) => this.timer(fn, ms),
      onChange: () => {
        const view = this.story?.view();
        const state = this.game.getState();
        if (view?.mode === 'first' && view.shot === 5 && !this.fruitPresentation && state && this.game.status().mode === 'writer') {
          const facts = tutorialFacts(state);
          if (facts.fruitLanded && facts.calibrationRef) this.fruitPresentation = { session: state.sessionId, ref: facts.calibrationRef };
        }
        this.audio?.sync();
        if (this.story?.view().mode === 'first' && this.story.view().phase === 'end') {
          this.finishPrologue('exit');
        } else this.invalidate();
      },
      facts: () => { const s = this.game.getState(); return s === null || this.game.status().mode !== 'writer' ? null : tutorialFacts(s); },
    }, hidden);
    return story;
  }

  private audioFacts(): AudioFacts {
    const state = this.game.getState();
    if (state === null || this.game.status().mode !== 'writer') return { ...NO_FACTS };
    const facts = tutorialFacts(state);
    return { fruitLanded: facts.fruitLanded, fruit: facts.fruit, selfTasted: false, visitOpen: facts.visitOpen };
  }

  /** Music-only openings follow the same saved choice as the game; other audio manifests remain unchanged. */
  private openingAudioManifest() {
    const checked = this.opts.audio ? validateAudioManifest(this.opts.audio.manifest) : null;
    if (!checked?.ok || !checked.manifest.cues.length || !checked.manifest.cues.every(c => c.layer === 'mus')) return checked;
    if (this.prefs.music === 'off') return null;
    const selected = (this.opts.music?.assets ?? gameMusicAssets()).find(a => a.id === this.prefs.music);
    if (selected) return validateAudioManifest(openingMusicManifest(selected.url, this.prefs.music !== 'vaporware'));
    return this.prefs.music === 'vaporware' ? checked : null;
  }

  private resetOpeningMusic(): void {
    this.audio?.dispose();
    this.audio = null;
    const checked = this.openingAudioManifest();
    if (!checked?.ok) return;
    const deps = browserAudioDeps(() => this.story?.audioCursor() ?? null, () => this.audioFacts(), () => { this.updateSound(); });
    this.audio = new PrologueAudio(checked.manifest, this.prefs, { ...deps, ...this.opts.audio?.deps });
    this.audio.sync();
  }

  /** 音乐版开场可尝试自动开声；浏览器阻止时仍由可信手势恢复，不改用户静音偏好。 */
  private tryOpeningMusic(): void {
    const manifest = this.opts.audio?.manifest;
    const checked = validateAudioManifest(manifest);
    if (!this.prefs.muted && checked.ok && checked.manifest.cues.length > 0
      && checked.manifest.cues.every((cue) => cue.layer === 'mus')) void this.audio?.unlock();
  }

  private soundView() {
    // 显示分类也必须走校验，不能在无声回退时重新解引用原始unknown结构。
    const checked = validateAudioManifest(this.opts.audio?.manifest);
    const manifest = checked.ok ? checked.manifest : undefined;
    const musicOnly = !!manifest?.cues?.length && manifest.cues.every(c => c.layer === 'mus');
    return { status: this.audio?.status() ?? null, error: this.audioError, notice: this.audioNotice,
      candidate: manifest?.status === 'candidate', musicOnly, musicChoice: this.prefs.music, diagnostics: this.story?.view().mode === 'replay', expanded: this.soundExpanded };
  }

  /**
   * R5A：05 播完自动回店铺并交给聚光引导；06—09 只在回看/首果后播放。
   * #142：自动交接先让覆盖层淡出再切场景；定时器代次与 story 身份双重校验，重复触发不二次收尾。
   */
  private maybeAutoFinishOpening(): void {
    const story = this.story;
    if (story === null || this.fruitPresentation !== null || this.leave !== null) return;
    const v = story.view();
    if (v.mode !== 'first' || v.phase !== 'gate') return;
    // 走 App 定时器而不是微任务：不在游戏通知回调里重入提交，也让“过渡态→场景”在测试时钟下可核对。
    this.timer(() => {
      if (this.disposed || this.story !== story || this.leave !== null) return;
      const now = story.view();
      if (now.mode === 'first' && now.phase === 'gate') this.finishPrologue('exit', 'auto');
    }, 0);
  }

  /**
   * #142：淡出标记只写覆盖层属性，不改布局、字幕和焦点；重绘后由 render 补回。
   * 内容层单独标记：画外栏与舞台先快速撤掉，只留下不透明底，避免双顶栏/双底栏和 gate 卡在半透明层里闪现。
   */
  private markLeaving(leaving: boolean): void {
    const el = this.regions.prologue.querySelector<HTMLElement>('[data-testid=prologue]');
    if (el === null) return;
    if (leaving) el.setAttribute('data-leaving', 'true');
    else el.removeAttribute('data-leaving');
    for (const node of el.querySelectorAll<HTMLElement>('.prologue-chrome, .prologue-stage-wrap')) {
      if (leaving) node.setAttribute('data-leaving-content', 'true');
      else node.removeAttribute('data-leaving-content');
    }
  }

  /** 作废尚未提交的淡出；排队中的定时器靠代次失效，不需要 clearTimeout。 */
  private cancelLeave(): void {
    if (this.leave === null) return;
    this.leave = null;
    this.leaveSeq++;
    this.markLeaving(false);
  }

  private skipOpening(): void {
    this.fruitResume = null;
    const state = this.game.getState();
    if (this.story?.view().mode !== 'first' || !state) return;
    this.saveOpening({ session: state.sessionId, skipped: true, fruitRef: this.prefs.opening?.session === state.sessionId ? this.prefs.opening.fruitRef : null });
  }

  private saveOpening(opening: NonNullable<UiPrefs['opening']>): void {
    const saved = this.opts.prefs.set({ opening });
    this.prefs = this.opts.prefs.get();
    if (!saved) this.audioNotice = '显示进度仅本页有效；游戏进度仍按存档状态保存';
  }

  /** 仅消费已发布事实；render/帧/恢复均可触发，不依赖校准按钮。 */
  private maybePresentFruit(): void {
    if (this.disposed || this.story || this.ui.dialog || this.opts.root.ownerDocument.visibilityState === 'hidden') return;
    const state = this.game.getState();
    if (!state || this.game.status().mode !== 'writer' || this.game.hasUnsavedProgress()) return;
    // R5A：新教程的首果演出不自动打断 4/4 出售闭环；玩家可在修理机器详情/经营手册主动回看 06。
    if (tutorialState(state) !== null) return;
    const facts = tutorialFacts(state);
    if (!facts.fruitLanded || !facts.calibrationRef) return;
    const pref = this.prefs.opening?.session === state.sessionId ? this.prefs.opening : undefined;
    const key = JSON.stringify([state.sessionId, facts.calibrationRef]);
    const resume = this.fruitResume?.session === state.sessionId && this.fruitResume.ref === facts.calibrationRef;
    if (!resume && (pref?.skipped || pref?.fruitRef === facts.calibrationRef || this.presentedFruit.has(key))) return;
    this.presentFruit(state.sessionId, facts.calibrationRef);
  }

  private presentFruit(session: string, ref: string): void {
    const key = JSON.stringify([session, ref]);
    this.fruitResume = null;
    this.presentedFruit.add(key);
    this.story = this.newStory('first', true);
    this.fruitPresentation = { session, ref };
    this.focusPrologue = true;
    this.story.resumeFruit();
    this.tryOpeningMusic();
  }

  private focusRepairGoal(): void {
    const goal = repairGoal(this.ctx());
    if (!goal) return;
    this.navigate(goal.page, true);
    this.render();
    this.focusRepairTarget();
  }

  private focusRepairTarget(): void {
    const goal = repairGoal(this.ctx());
    const candidate = goal ? this.regions.drawer.querySelector<HTMLElement>(goal.selector) : null;
    for (let parent = candidate?.parentElement; parent; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    }
    const target = candidate && !(candidate as HTMLButtonElement).disabled && candidate.closest('[hidden], [inert]') === null && shown(candidate)
      ? candidate : this.regions.drawer.querySelector<HTMLElement>('.first-repair h2, h1');
    if (target) { if (!target.matches('button,input')) target.tabIndex = -1; target.focus(); target.scrollIntoView?.({ block: 'nearest' }); }
  }

  private updateSound(): void {
    if (this.disposed || this.story === null) return;
    const region = this.regions.prologue.querySelector<HTMLElement>('[data-prologue-audio]');
    // 音频sync会发状态；只局部更新，不能递归render → sync。
    if (region) patch(region, renderPrologueSound(this.soundView()));
  }

  /**
   * 退出序章：只写“已看过”界面偏好（不是试机、试吃或任何教学完成凭证），不提交领域命令。
   * 首次开场退出回店铺，或经“去水果机”打开既有水果机（不代押分、不开奖）；手册回看退回手册并回焦“重看序章”，不写偏好。
   * #142：只有 05 播完的自动交接（mode='auto'）先做短淡出；跳过、返回店铺、Esc 和显式按钮都立即切换。
   * 淡出期间再次退出由新的意图接管并立即收尾；重复的自动回调不再二次提交。
   */
  private finishPrologue(target: 'exit' | 'machine', mode: 'now' | 'auto' = 'now'): void {
    this.fruitResume = null;
    const story = this.story;
    if (story === null) return;
    if (this.leave !== null) {
      if (mode === 'auto') return;
      this.cancelLeave();
      this.commitPrologueLeave(target);
      return;
    }
    if (mode !== 'auto' || this.prefs.reducedMotion || this.opts.root.ownerDocument.visibilityState === 'hidden') {
      this.commitPrologueLeave(target);
      return;
    }
    const gen = ++this.leaveSeq;
    this.leave = { story, target, gen };
    this.markLeaving(true);
    this.timer(() => {
      if (this.disposed || this.leave?.gen !== gen || this.leave.story !== story || this.story !== story) return;
      this.leave = null;
      this.markLeaving(false);
      this.commitPrologueLeave(target);
    }, PROLOGUE_LEAVE_MS);
  }

  /** 真正撤层、写偏好与导航；只由 finishPrologue（或页面隐藏时的立即收尾）调用一次。 */
  private commitPrologueLeave(target: 'exit' | 'machine'): void {
    this.fruitResume = null;
    const story = this.story;
    if (story === null) return;
    const mode = story.view().mode;
    if (mode === 'first' && this.fruitPresentation) {
      const p = this.fruitPresentation;
      if (this.game.getState()?.sessionId === p.session && this.game.status().mode === 'writer' && tutorialFacts(this.game.getState()!).fruitLanded) {
        this.saveOpening({ session: p.session, skipped: this.prefs.opening?.session === p.session && this.prefs.opening.skipped, fruitRef: p.ref });
      }
      this.fruitPresentation = null;
    }
    story.dispose();
    this.story = null;
    this.audio?.sync();
    this.music.resume('prologue');
    // 若“结束序章”本身来自可信点击，就地补开游戏 BGM；自动结束被浏览器拒绝时只显示“点 ♪ 播放”。
    if (this.music.status().choice !== 'off') void this.music.unlock();
    // 05操作期间保留已解锁Context；游标为null时撤声。06不用第二次解锁。
    if (target !== 'machine') { this.audio?.dispose(); this.audio = null; }
    let saved = true;
    if (mode === 'first') {
      saved = this.opts.prefs.set({ prologueSeen: true });
      this.prefs = this.opts.prefs.get();
    }
    if (mode === 'replay' && this.ui.page === 'help') {
      this.render();
      const replay = this.regions.drawer.querySelector<HTMLElement>('[data-testid=prologue-replay]');
      if (replay !== null && shown(replay)) replay.focus();
      else this.regions.drawer.querySelector<HTMLElement>('h1')?.focus();
    } else {
      this.navigate(HOME_PAGE);
      this.render();
      this.regions.scene.querySelector<HTMLElement>('h1')?.focus();
    }
    this.maybeStartCustomerFlow();
    if (target === 'machine' && this.game.getState() !== null) {
      // 关闭水果机后回到当前可见的水果机入口（场景热点或窄屏快捷导航）。
      const entry = [...this.opts.root.querySelectorAll<HTMLElement>('[data-action=nav][data-arg=machine]')].find(shown) ?? null;
      this.navigate('machine', true, entry);
      this.focusRepairGoal();
    }
    if (this.pendingIncomeNotice !== null) {
      this.toast('ok', this.pendingIncomeNotice);
      this.pendingIncomeNotice = null;
    }
    if (!saved) this.toast('info', '序章已关闭；本地偏好无法保存，本页内不会再次自动弹出');
  }

  /**
   * 导入／新开结果（共用）：只有提交且备份键写入成功才宣称“已自动备份”。结果未知时目标槽可能已是替换档，
   * 备份键写入失败时替换档之后的轮换保存会覆盖旧槽：两种情况都立即下载备份并保留下载入口（核对后仍在）。
   */
  private afterReplace(r: ReplaceResult, label: '导入' | '新开'): void {
    if (r.outcome === 'not-started' || r.outcome === 'rejected') {
      this.toast('error', `${label}未完成：${r.detail}`);
      return;
    }
    // 新开档是新玩家起点：清掉本浏览器的引导跳过/完成标记，开台准备引导从第 1 步重来。
    if (label === '新开') resetGuide();
    const done = label === '导入' ? '已导入存档' : '已开始新游戏';
    // 新开/导入是新的会话起点：允许新档重新自动启动客户流程。
    this.customerFlowAttempted = false;
    if (r.outcome === 'committed' && r.backup.key !== null) {
      // 之前待保存的原存档备份不因本次替换成功而清除，只由玩家关闭。
      this.toast('ok', `${done}，原存档已自动备份到本地存储`);
      this.navigate(HOME_PAGE);
      this.maybeStartCustomerFlow();
      return;
    }
    const reason = r.outcome === 'unknown' ? 'unknown' : 'no-key';
    const fileName = `fruit-machine-backup-${stamp()}.json`;
    this.ui.replaceBackup = { text: r.backup.text, fileName, label, reason };
    this.download(fileName, r.backup.text);
    if (r.outcome === 'unknown') {
      // 详情已在核对横幅中，提示只说明备份去向，避免长文遮挡横幅按钮。
      this.toast('error', `${label}写入结果未知：已下载${label}前的原存档备份，请妥善保存`);
    } else {
      this.toast('error', `${done}，但原存档未能写入本地备份：已下载备份文件，请妥善保存`);
    }
    this.navigate(HOME_PAGE);
    this.maybeStartCustomerFlow();
  }

  private reason(body: CommandBody): string | null {
    const t = trial(this.ctx(), body);
    return t.ok ? null : t.reason;
  }

  private customerName(customerId: string): string {
    return this.game.getState()?.customers.byId[customerId]?.name ?? '街坊';
  }

  private visitGone(): void {
    this.ui.giftResult = null;
    this.ui.purchaseResult = null;
    this.toast('warn', '这位街坊已经离开。');
    this.closeDrawer();
  }

  private fruitQty(fruitId: string): number {
    const owned = this.game.getState()?.inventory.fruits[fruitId] ?? 0;
    return Math.min(Math.max(1, this.ui.qty), Math.max(1, owned));
  }
}
