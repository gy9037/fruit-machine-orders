// 游戏会话（应用层）：单写者锁 → 双槽加载 → Store（提交即保存）→ 计时循环、隐藏／关页保存、恢复与导入导出。
// docs/plan/06-tech.md §4.2、§6、§8；01-system.md §9。领域层不读时间／存储，本层注入单调时钟与墙钟。
//
// 模式：
// - writer：持有 fmo:writer，可提交命令与 Tick。
// - readonly：未持锁（其他标签持有／交接后／不支持 Web Locks／代次落后），只浏览，不 Tick、不提交。
// - save-failed：保存明确失败；保留旧有效状态，禁止经济写操作与计时，retrySave() 成功后恢复。
// - verify：保存结果未知或存储读取失败；只读核对，reconcile() 读双槽后恢复。
// - recovery：两槽都无法加载；保留原文，可导出原文／导入／确认后新开。
// - too-new：存档版本高于当前；拒绝加载，不覆盖。

import { createInitialState } from '../domain';
import type { Command, CommandMeta, DomainEvent, GameConfig, GameState } from '../domain';
import type { SlotName, WriterIdentity } from '../persistence/envelope';
import type { LoadNotice, SaveManager, SaveReport, SlotDiagnosis } from '../persistence/saves';
import { createStore } from './store';
import type { DispatchResult, PersistTiming, Store } from './store';
import { WriterLock } from './writer';
import type { ChannelFactory, LockManagerLike, TakeoverResult } from './writer';

export type GameMode = 'starting' | 'writer' | 'readonly' | 'save-failed' | 'verify' | 'recovery' | 'too-new';
export type ReadonlyReason = 'no-web-locks' | 'other-tab' | 'handed-over' | 'stale-writer';

export interface GameStatus {
  mode: GameMode;
  readonlyReason: ReadonlyReason | null;
  /** 加载提示：backup-slot-used 时 UI 须提示“已从备份槽恢复，可能损失最近一次保存”。 */
  notices: LoadNotice[];
  lastSave: { slot: SlotName; seq: number; savedAt: number } | null;
  /** 最近一次保存／加载失败说明（含隐藏／关页时的失败，下次显示时呈现）。 */
  lastError: string | null;
  headWarning: string | null;
  /** recovery／too-new 时两槽诊断（原文可经 exportRaw 导出）。 */
  slots: SlotDiagnosis[] | null;
  corruptBackupKey: string | null;
}

export type GameRejection = 'E_READ_ONLY' | 'E_SAVE_FAILED' | 'E_VERIFYING' | 'E_NO_GAME';
export type GameDispatchResult = DispatchResult | { ok: false; reason: GameRejection; replayed: false; recorded: false; detail?: string };

export type CommandBody = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

export type GameListener = (state: GameState | null, events: DomainEvent[], status: GameStatus) => void;

export interface GameOptions {
  config: GameConfig;
  saves: SaveManager;
  locks: LockManagerLike | null;
  channel: ChannelFactory | null;
  random: Pick<Crypto, 'getRandomValues'>;
  /** 本标签页写者 ID；默认随机。 */
  tabId?: string;
  /** Tick 推进期间的定期保存间隔（单调时钟毫秒）。 */
  saveIntervalMs?: number;
  assertInvariants?: boolean;
  takeoverTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** 立即保存的 Tick 事件：订单状态变化（补单／超时）、开箱阶段变化与整箱入库（06-tech §8.3）。 */
const SAVE_NOW_EVENTS: ReadonlySet<DomainEvent['type']> = new Set([
  'OrderExpired',
  'OrderOffered',
  'RefillTicked',
  'BoxOpened',
  'BoxItemRevealed',
  'BoxCompleted',
]);

export function tickPersistPolicy(cmd: Command, events: DomainEvent[]): PersistTiming {
  if (cmd.type !== 'Tick') return 'now';
  return events.some((e) => SAVE_NOW_EVENTS.has(e.type)) ? 'now' : 'defer';
}

const hex = (words: Uint32Array): string => [...words].map((w) => w.toString(16).padStart(8, '0')).join('');

export class Game {
  private readonly opts: GameOptions;
  private readonly saves: SaveManager;
  private readonly lock: WriterLock;
  private readonly tabId: string;
  private readonly listeners = new Set<GameListener>();
  private store: Store | null = null;
  private identity: WriterIdentity | null = null;
  private st: GameStatus = {
    mode: 'starting',
    readonlyReason: null,
    notices: [],
    lastSave: null,
    lastError: null,
    headWarning: null,
    slots: null,
    corruptBackupKey: null,
  };
  private lastReport: SaveReport | null = null;
  private lastFrameAt: number | null = null;
  private frameCarry = 0;
  private clockNow = 0;
  private lastSaveAt = 0;

  constructor(opts: GameOptions) {
    this.opts = opts;
    this.saves = opts.saves;
    this.tabId = opts.tabId ?? `t${hex(opts.random.getRandomValues(new Uint32Array(2)))}`;
    this.lock = new WriterLock({
      tabId: this.tabId,
      locks: opts.locks,
      channel: opts.channel,
      onHandoverRequest: () => this.prepareHandover(),
      takeoverTimeoutMs: opts.takeoverTimeoutMs ?? 3000,
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
    });
  }

  // ── 查询 ────────────────────────────────────────────

  get id(): string {
    return this.tabId;
  }

  getState(): GameState | null {
    return this.store?.getState() ?? null;
  }

  status(): GameStatus {
    return { ...this.st, notices: [...this.st.notices] };
  }

  get writer(): WriterIdentity | null {
    return this.identity;
  }

  subscribe(fn: GameListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ── 启动与加载 ──────────────────────────────────────

  async start(): Promise<GameStatus> {
    const acquired = await this.lock.acquire();
    this.loadFromStorage(acquired, { createIfEmpty: true });
    return this.status();
  }

  /** 读双槽建立会话；持锁时成为写者（新代次）并补发 pendingSpin。 */
  private loadFromStorage(asWriter: boolean, { createIfEmpty }: { createIfEmpty: boolean }): void {
    const loaded = this.saves.load({ writeBackups: asWriter });
    this.st = { ...this.st, notices: [], slots: null, corruptBackupKey: null };
    if (loaded.kind === 'unreadable') {
      this.setStore(null);
      this.setMode('verify', null, `存储读取失败：${loaded.detail}`);
      return;
    }
    if (loaded.kind === 'too-new') {
      this.setStore(null);
      this.st.slots = loaded.slots;
      this.setMode('too-new', null, '存档版本高于当前游戏，已拒绝加载且未改动存档');
      return;
    }
    if (loaded.kind === 'corrupt') {
      this.setStore(null);
      this.st.slots = loaded.slots;
      this.st.corruptBackupKey = loaded.corruptBackupKey;
      this.setMode('recovery', null, '两个存档槽都无法加载；原文已保留，可导出、导入或确认后新开');
      return;
    }

    let state: GameState;
    let maxGeneration = 0;
    if (loaded.kind === 'ok') {
      state = loaded.state;
      maxGeneration = loaded.maxGeneration;
      this.st.notices = loaded.notices;
      this.st.slots = loaded.slots;
      this.st.corruptBackupKey = loaded.corruptBackupKey;
      this.st.lastSave = { slot: loaded.slot, seq: loaded.seq, savedAt: loaded.savedAt };
    } else {
      if (!createIfEmpty) return;
      state = this.newGameState();
    }

    if (!asWriter) {
      this.identity = null;
      this.setStore(state);
      this.setMode('readonly', this.lock.supported ? 'other-tab' : 'no-web-locks', null);
      return;
    }
    this.identity = { writerId: this.tabId, writerGeneration: maxGeneration + 1 };
    this.setStore(state);
    this.setMode('writer', null, null);
    // 认领：立即以新代次写入（新档即首存），旧写者此后的任何提交都会因代次落后被拒。
    if (!this.saveCurrent()) return;
    this.completePendingSpin();
  }

  private newGameState(): GameState {
    const seed = this.opts.random.getRandomValues(new Uint32Array(4));
    const session = this.opts.random.getRandomValues(new Uint32Array(2));
    return createInitialState({
      sessionId: `s${hex(session)}`,
      seed: [seed[0] ?? 0, seed[1] ?? 0, seed[2] ?? 0, seed[3] ?? 0],
      config: this.opts.config,
    });
  }

  private setStore(state: GameState | null): void {
    this.store =
      state === null
        ? null
        : createStore({
            initial: state,
            config: this.opts.config,
            persist: (candidate) => this.persist(candidate),
            persistPolicy: tickPersistPolicy,
            assertInvariants: this.opts.assertInvariants ?? false,
          });
    this.store?.subscribe((s, events) => this.emit(s, events));
    this.lastFrameAt = null;
    this.emit(state, []);
  }

  private emit(state: GameState | null, events: DomainEvent[]): void {
    const status = this.status();
    for (const fn of this.listeners) fn(state, events, status);
  }

  private setMode(mode: GameMode, reason: ReadonlyReason | null, error: string | null): void {
    this.st = { ...this.st, mode, readonlyReason: reason, lastError: error ?? (mode === 'writer' ? null : this.st.lastError) };
    if (mode !== 'writer') this.lastFrameAt = null;
    this.emit(this.getState(), []);
  }

  // ── 保存 ────────────────────────────────────────────

  private persist(candidate: GameState): 'committed' | 'rejected' | 'unknown' {
    if (this.identity === null || !this.lock.held) {
      this.lastReport = { outcome: 'rejected', reason: 'stale-writer', detail: '本页不持有写者锁' };
      return 'rejected';
    }
    const report = this.saves.save(candidate, this.identity);
    this.lastReport = report;
    if (report.outcome === 'committed') {
      this.lastSaveAt = this.clockNow;
      this.st.lastSave = { slot: report.slot, seq: report.seq, savedAt: report.savedAt };
      this.st.headWarning = report.headWarning;
    }
    return report.outcome;
  }

  /** 新档等无命令的直接保存。 */
  private saveCurrent(): boolean {
    const state = this.getState();
    if (state === null) return false;
    const outcome = this.persist(state);
    if (outcome !== 'committed') this.onPersistFailure(outcome);
    return outcome === 'committed';
  }

  private onPersistFailure(outcome: 'rejected' | 'unknown'): void {
    const report = this.lastReport;
    if (outcome === 'unknown') {
      this.setMode('verify', null, `保存结果未知：${report && 'detail' in report ? report.detail : ''}`);
      this.reconcile();
      return;
    }
    if (report?.outcome === 'rejected' && report.reason === 'stale-writer') {
      // 旧页失权：立即只读，不用旧内存覆盖；释放仍持有的锁。
      this.lock.release();
      this.identity = null;
      this.setMode('readonly', 'stale-writer', report.detail);
      return;
    }
    this.setMode('save-failed', null, `保存失败：${report && 'detail' in report ? report.detail : ''}`);
  }

  // ── 命令 ────────────────────────────────────────────

  nextMeta(): CommandMeta | null {
    return this.store?.nextMeta() ?? null;
  }

  private blocked(): GameDispatchResult | null {
    const no = (reason: GameRejection): GameDispatchResult => ({ ok: false, reason, replayed: false, recorded: false });
    if (this.store === null) return no('E_NO_GAME');
    if (this.st.mode === 'save-failed') return no('E_SAVE_FAILED');
    if (this.st.mode === 'verify') return no('E_VERIFYING');
    if (this.st.mode !== 'writer') return no('E_READ_ONLY');
    return null;
  }

  /** 提交带明确身份的命令（UI 双击复用同一 meta 即为幂等重放）。 */
  dispatchCommand(cmd: Command): GameDispatchResult {
    const blocked = this.blocked();
    if (blocked !== null || this.store === null) return blocked ?? { ok: false, reason: 'E_NO_GAME', replayed: false, recorded: false };
    const result = this.store.dispatch(cmd);
    if (!result.ok && (result.reason === 'E_PERSIST_REJECTED' || result.reason === 'E_PERSIST_UNKNOWN')) {
      this.onPersistFailure(result.reason === 'E_PERSIST_REJECTED' ? 'rejected' : 'unknown');
    }
    return result;
  }

  dispatch(body: CommandBody): GameDispatchResult {
    const blocked = this.blocked();
    if (blocked !== null || this.store === null) return blocked ?? { ok: false, reason: 'E_NO_GAME', replayed: false, recorded: false };
    return this.dispatchCommand({ ...body, meta: this.store.nextMeta() } as Command);
  }

  /** 加载／接管／导入后：按已保存快照完成开奖（不重抽、不再扣款），与命令表、序号一致。 */
  private completePendingSpin(): void {
    const pending = this.getState()?.machine.pendingSpin ?? null;
    if (pending === null || this.st.mode !== 'writer') return;
    this.dispatch({ type: 'CompleteSpin', spinId: pending.spinId });
  }

  // ── 计时 ────────────────────────────────────────────

  /**
   * 每帧／定时调用：nowMs 为单调时钟（performance.now）。隐藏或非写者不推进并重建基点；
   * 恢复显示后的首帧只建立基点，不把隐藏／睡眠时长计入。单次大间隔由领域 MAX_TICK_MS 截断。
   */
  frame(nowMs: number, visible: boolean): void {
    this.clockNow = nowMs;
    if (!visible || this.st.mode !== 'writer' || this.store === null) {
      this.lastFrameAt = null;
      this.frameCarry = 0;
      return;
    }
    if (this.lastFrameAt === null) {
      this.lastFrameAt = nowMs;
      if (this.lastSaveAt === 0) this.lastSaveAt = nowMs;
      return;
    }
    const total = nowMs - this.lastFrameAt + this.frameCarry;
    this.lastFrameAt = nowMs;
    if (!(total > 0)) return;
    const deltaMs = Math.floor(total);
    this.frameCarry = total - deltaMs;
    if (deltaMs > 0) this.dispatch({ type: 'Tick', deltaMs, online: true });
    if (this.st.mode === 'writer' && this.store.isDirty() && nowMs - this.lastSaveAt >= (this.opts.saveIntervalMs ?? 5000)) this.flush();
  }

  /** 写入延后的计时进度；失败进入 save-failed／verify。返回是否已无待保存内容。 */
  flush(): boolean {
    if (this.store === null || this.st.mode !== 'writer') return false;
    const outcome = this.store.flush();
    if (outcome === null || outcome === 'committed') return true;
    this.onPersistFailure(outcome);
    return false;
  }

  /** visibilitychange：隐藏时尽力保存并停表；显示时重建基点（隐藏期间不推进）。 */
  setVisible(visible: boolean): void {
    this.lastFrameAt = null;
    this.frameCarry = 0;
    if (!visible) this.flush();
  }

  /** pagehide：尽力同步保存；失败不阻塞关闭，状态里记录失败供下次显示。 */
  pageHide(): void {
    this.flush();
    this.lastFrameAt = null;
  }

  // ── 失败恢复 ────────────────────────────────────────

  /** save-failed 时重试保存当前（旧有效或延后）状态；成功恢复写者模式。 */
  retrySave(): GameStatus {
    if (this.st.mode !== 'save-failed' || this.store === null) return this.status();
    this.st.mode = 'writer';
    const ok = this.store.isDirty() ? this.flush() : this.saveCurrent();
    if (ok) this.setMode('writer', null, null);
    return this.status();
  }

  /** 结果未知后读双槽核对：以存储中最新有效档为准替换内存（已提交则采纳，未提交则保持旧档）。 */
  reconcile(): GameStatus {
    const asWriter = this.lock.held && this.identity !== null;
    const loaded = this.saves.load();
    if (loaded.kind === 'unreadable') {
      this.setMode('verify', null, `存储读取失败：${loaded.detail}`);
      return this.status();
    }
    this.loadFromStorage(asWriter, { createIfEmpty: false });
    return this.status();
  }

  /** 只读页：重新读取存储查看最新进度。 */
  refresh(): GameStatus {
    if (this.st.mode === 'readonly') this.loadFromStorage(false, { createIfEmpty: false });
    return this.status();
  }

  // ── 多标签 ──────────────────────────────────────────

  /** 只读页请求接管；成功后重载最新双槽、取新代次再写。 */
  async requestTakeover(): Promise<TakeoverResult> {
    if (this.lock.held) return 'acquired';
    const result = await this.lock.requestTakeover();
    if (result === 'acquired') this.loadFromStorage(true, { createIfEmpty: true });
    return result;
  }

  private prepareHandover(): boolean {
    if (this.st.mode !== 'writer') return this.st.mode === 'readonly';
    if (!this.flush()) return false;
    this.identity = null;
    this.setMode('readonly', 'handed-over', null);
    return true;
  }

  close(): void {
    this.flush();
    this.lock.close();
  }

  // ── 导出／导入／新开 ────────────────────────────────

  /** 当前状态的信封文本（含配置标识与 debugTainted 标志）。 */
  exportSave(): string | null {
    const state = this.getState();
    if (state === null) return null;
    return this.saves.exportText(state, this.identity ?? { writerId: this.tabId, writerGeneration: 0 });
  }

  /** 两槽原文（恢复界面导出）。 */
  exportRaw(): string {
    return JSON.stringify({ kind: 'fmo-raw', ...this.saves.rawSlots() }, null, 2);
  }

  /** 导入：同一校验与迁移；先备份当前档；失败不覆盖、不改内存。 */
  importSave(text: string): { ok: true; backup: string } | { ok: false; detail: string } {
    if (!this.lock.held) return { ok: false, detail: '只读页不能导入' };
    if (this.st.mode === 'too-new') return { ok: false, detail: '存档版本高于当前游戏，请先更新，避免覆盖新版存档' };
    const decoded = this.saves.validate(text);
    if (!decoded.ok) return { ok: false, detail: `${decoded.failure}：${decoded.detail}` };
    return this.replaceWith(decoded.state);
  }

  /** 新开游戏（覆盖当前进度）：须明确确认；先备份当前档。 */
  startNewGame(confirm: { confirmed: true }): { ok: true; backup: string } | { ok: false; detail: string } {
    if (confirm.confirmed !== true) return { ok: false, detail: '需要确认' };
    if (!this.lock.held) return { ok: false, detail: '只读页不能新开' };
    if (this.st.mode === 'too-new') return { ok: false, detail: '存档版本高于当前游戏，请先更新，避免覆盖新版存档' };
    return this.replaceWith(this.newGameState());
  }

  private replaceWith(state: GameState): { ok: true; backup: string } | { ok: false; detail: string } {
    // 已是写者沿用本页代次；恢复模式下首次写入取存档最大代次 + 1。
    let generation = this.identity?.writerGeneration ?? 0;
    try {
      if (this.identity === null) generation = this.saves.scanHeaders().maxGeneration + 1;
    } catch (e) {
      return { ok: false, detail: `存储读取失败：${e instanceof Error ? e.message : String(e)}` };
    }
    const identity: WriterIdentity = { writerId: this.tabId, writerGeneration: Math.max(1, generation) };
    const backup = this.saves.backupCurrent();
    const report = this.saves.save(state, identity);
    this.lastReport = report;
    if (report.outcome !== 'committed') return { ok: false, detail: `写入失败，当前档未改动：${report.detail}` };
    this.identity = identity;
    this.st = { ...this.st, notices: [], slots: null, corruptBackupKey: null, lastSave: { slot: report.slot, seq: report.seq, savedAt: report.savedAt } };
    this.setStore(state);
    this.setMode('writer', null, null);
    this.completePendingSpin();
    return { ok: true, backup: backup.text };
  }
}
