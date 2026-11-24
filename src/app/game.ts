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

import { commandId, createInitialState } from '../domain';
import type { Command, CommandMeta, DomainEvent, GameConfig, GameState } from '../domain';
import { CORRUPT_BACKUP_CAP } from '../persistence/envelope';
import type { SlotName, WriterIdentity } from '../persistence/envelope';
import type { LoadNotice, LoadResult, SaveManager, SaveReport, SlotDiagnosis } from '../persistence/saves';
import { createStore } from './store';
import { localDate } from './local-date';
import type { DispatchResult, PersistTiming, Store, StoreOptions } from './store';
import { WriterLock } from './writer';
import type { ChannelFactory, LockManagerLike, TakeoverResult } from './writer';

/**
 * migration-paused：合法旧档因规则缺口暂缓四果迁移，未加载、不写入（#103）。
 * migration-backup-failed：迁移前原档备份或坏槽原文备份（#121 S3）未确认落盘；只展示内存预览，不认领、不写入，可重试备份或导出原文。
 */
export type GameMode =
  | 'starting'
  | 'writer'
  | 'readonly'
  | 'save-failed'
  | 'verify'
  | 'recovery'
  | 'too-new'
  | 'migration-paused'
  | 'migration-backup-failed';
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
  /** 本次加载触发四果规则迁移时，迁移前两槽原文的备份键（#103）；未迁移或备份失败为 null。 */
  legacyBackupKey: string | null;
  /**
   * 内存中的状态已按规则迁移（四果 #103／目录收购 #115）、但尚未写入存档（只读预览、备份失败或认领写入失败）。
   * 字段名沿用 #103，覆盖两类迁移。
   */
  fruitMigrationUnsaved: boolean;
  /** 本机现存的迁移前原档备份（共用三份轮换）；刷新后仍可列出与导出。 */
  legacyBackups: Array<{ key: string; at: number }>;
}

/** 本机备份（导入前／迁移前共用）的轮换上限，UI 据此说明保留边界。 */
export const BACKUP_KEEP_CAP = CORRUPT_BACKUP_CAP;

export type GameRejection = 'E_READ_ONLY' | 'E_SAVE_FAILED' | 'E_VERIFYING' | 'E_NO_GAME' | 'E_MIGRATION_HELD';
export type GameDispatchResult = DispatchResult | { ok: false; reason: GameRejection; replayed: false; recorded: false; detail?: string };

export type CommandBody = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

/**
 * 替换前备份：text 总是当前两槽原文；key 为存储中的备份键，写入失败为 null（此时 text 是唯一副本，
 * 替换档之后的轮换保存会覆盖旧槽，调用方必须提供下载，不得宣称已自动备份）。
 */
export interface ReplaceBackup {
  text: string;
  key: string | null;
}

/**
 * 替换结果：committed／rejected／unknown 都携带替换前备份，调用方不得因 ok:false 丢弃。
 * backup 为 null 只表示尚未开始替换（校验失败、只读、核对中、读不到当前两槽），存储未被触碰。
 */
export type ReplaceResult =
  | { ok: true; outcome: 'committed'; backup: ReplaceBackup }
  /** rejected：目标槽未提交，最高有效槽仍是旧档。 */
  | { ok: false; outcome: 'rejected'; detail: string; backup: ReplaceBackup }
  /** unknown：写入结果未知，会话已进入 verify（或核对后已按存储恢复）；目标槽可能已是替换档，备份可能是旧档唯一副本。 */
  | { ok: false; outcome: 'unknown'; unknown: true; detail: string; backup: ReplaceBackup }
  | { ok: false; outcome: 'not-started'; detail: string; backup: null };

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
  /**
   * 单调时钟（浏览器为 performance.now，与 frame 的 nowMs 同源）。玩家命令前据此结清“上一帧 → 命令时点”的
   * 可见有效时间，使到期先于交付等操作生效。默认取最近一次 frame 的时刻（不结清帧间时间）。
   */
  now?: () => number;
  /** 新档创建日，浏览器默认本地自然日；与单调经营时钟分开。 */
  today?: () => string;
  /** 提交前检查。浏览器接线传入读档用的 checkState；测试不传则不查。 */
  commitCheck?: StoreOptions['commitCheck'];
}

/**
 * 立即保存的 Tick 事件：订单状态变化（补单／超时）、开箱阶段变化与整箱入库、来访到达／离店（06-tech §8.3）、
 * 收购换轮（#115：消耗收购 RNG、换报价与额度，须与 RNG 一起提交后才发布）。
 */
const SAVE_NOW_EVENTS: ReadonlySet<DomainEvent['type']> = new Set([
  'GrowthStageReached',
  'TaskDayChanged',
  'OrderExpired',
  'OrderOffered',
  'RefillTicked',
  'BoxOpened',
  'BoxItemRevealed',
  'BoxCompleted',
  'VisitArrived',
  'VisitLeft',
  'BuybackRefreshed',
]);

/** 计时推进（内部推进或 Tick 命令）的保存时机：含 SAVE_NOW_EVENTS 立即保存，否则延后。 */
export function advancePersistPolicy(events: DomainEvent[]): PersistTiming {
  return events.some((e) => SAVE_NOW_EVENTS.has(e.type)) ? 'now' : 'defer';
}

export function tickPersistPolicy(cmd: Command, events: DomainEvent[]): PersistTiming {
  return cmd.type === 'Tick' ? advancePersistPolicy(events) : 'now';
}

/** 规则迁移（四果 #103、目录 #115、机台 #120）：写者认领前须先保存迁移前两槽原文。 */
const RULE_MIGRATION_NOTICES: readonly LoadNotice[] = ['fruit-rules-migrated', 'catalog-rules-migrated', 'machine-rules-migrated', 'point-rules-migrated', 'luck-rules-migrated'];

/** 一次 reconcile 内最多核对轮数（防止持续结果未知时无界重试）。 */
const MAX_RECONCILE_ROUNDS = 3;
/** 记账容量耗尽的说明：只说本次受影响的操作无法提交（无关路径可能仍可用），可导出原档；不承诺恢复经营。 */
const EXHAUSTED_TEXT = '存档计数已达上限：当前操作无法提交，可导出原档';

const hex = (words: Uint32Array): string => [...words].map((w) => w.toString(16).padStart(8, '0')).join('');

export class Game {
  private readonly opts: GameOptions;
  private readonly saves: SaveManager;
  private readonly lock: WriterLock;
  private readonly tabId: string;
  private readonly listeners = new Set<GameListener>();
  private store: Store | null = null;
  /** 每次建立／替换 Store（加载、核对、接管、导入、新开）加一；表现层据此作废旧动画。 */
  private storeEpoch = 0;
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
    legacyBackupKey: null,
    fruitMigrationUnsaved: false,
    legacyBackups: [],
  };
  private lastReport: SaveReport | null = null;
  private lastFrameAt: number | null = null;
  private visitSelectionId: string | null = null;
  private frameCarry = 0;
  private clockNow = 0;
  private lastSaveAt = 0;
  /** 核对进行中：期间再出现结果未知只停在 verify，不递归核对。 */
  private reconciling = false;
  private unknownDuringReconcile = false;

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

  /** 当前 Store 代次：重新采纳状态（含同一 sessionId）后递增。 */
  epoch(): number {
    return this.storeEpoch;
  }

  status(): GameStatus {
    return { ...this.st, notices: [...this.st.notices] };
  }

  /** 计时进度已在内存推进、尚未写入存档（资产变化总是立即保存）；UI 据此不把“待写入”显示成“已保存”。 */
  hasUnsavedProgress(): boolean {
    return this.store?.isDirty() ?? false;
  }

  /** 只读：本页写者锁能力与持有情况（UI 前置说明用；导入／新开仍由 importSave／startNewGame 最终判定）。 */
  writerLock(): { supported: boolean; held: boolean } {
    return { supported: this.lock.supported, held: this.lock.held };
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

  private loadFromStorage(asWriter: boolean, opts: { createIfEmpty: boolean; keepIdentity?: boolean }): void {
    this.adopt(this.saves.load({ writeBackups: asWriter }), asWriter, opts);
  }

  /**
   * 按读到的双槽建立会话。持锁时成为写者并补发 pendingSpin：
   * - 无身份（启动／接管／恢复后首次）：取存档最大代次 + 1，并立即写入认领；
   * - keepIdentity 且已有身份（核对）：沿用本页代次、不认领；存档已出现更高代次则本页失权转只读。
   */
  private adopt(loaded: LoadResult, asWriter: boolean, { createIfEmpty, keepIdentity = false }: { createIfEmpty: boolean; keepIdentity?: boolean }): void {
    this.st = { ...this.st, notices: [], slots: null, corruptBackupKey: null, legacyBackupKey: null, fruitMigrationUnsaved: false, legacyBackups: this.saves.legacyBackups() };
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
    if (loaded.kind === 'paused') {
      // 不回落到另一槽、不新建档：写者也不认领，原文保持，待续接方案。
      this.setStore(null);
      this.identity = null;
      this.st.slots = loaded.slots;
      this.setMode('migration-paused', null, loaded.detail);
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
      this.st.legacyBackupKey = loaded.legacyBackupKey;
      this.st.fruitMigrationUnsaved = loaded.notices.includes('migrated') || RULE_MIGRATION_NOTICES.some((n) => loaded.notices.includes(n));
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
    // 迁移前原档备份必须先落盘，才可认领写入新档（#103 修复 P1-2）；否则保留两槽原文，只给内存预览。
    if (loaded.kind === 'ok' && this.st.fruitMigrationUnsaved && loaded.legacyBackupKey === null) {
      this.identity = null;
      this.setStore(state);
      this.setMode('migration-backup-failed', null, '迁移前原档备份未能写入本机存储：两个存档槽未改动；可重试备份，或先导出两槽原文');
      return;
    }
    // 坏槽原文未确认另存时同样不认领（#121 S3）：认领写入的目标正是坏槽，会覆盖唯一原文。
    // 沿用备份失败保护态（不写、可重试、可导出两槽原文）；迁移前备份已含两槽原文时视为已保护。
    if (loaded.kind === 'ok' && unbackedCorruptSlot(loaded)) {
      this.identity = null;
      this.setStore(state);
      this.setMode('migration-backup-failed', null, '损坏槽原文备份未能写入本机存储：两个存档槽未改动；可重试备份，或先导出两槽原文');
      return;
    }
    if (keepIdentity && this.identity !== null) {
      if (maxGeneration > this.identity.writerGeneration) {
        this.lock.release();
        this.identity = null;
        this.setStore(state);
        this.setMode('readonly', 'stale-writer', `存档已由代次 ${maxGeneration} 写入`);
        return;
      }
      this.setStore(state);
      this.setMode('writer', null, null);
      // 核对时存储为空（新档首存未落盘）：以本页代次补写新档，不另取代次。
      // 核对读到的仍是旧规则档（四果迁移只在内存、备份已确认）：认领写入未落盘，同样以本页代次补写，
      // 不能把未 dirty 的 Store 当成已持久化（#103 第三轮）。
      if ((loaded.kind === 'empty' || this.st.fruitMigrationUnsaved) && !this.saveCurrent()) return;
      this.completePendingSpin();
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
      createdOn: (this.opts.today ?? localDate)(),
    });
  }

  private setStore(state: GameState | null): void {
    this.visitSelectionId = null;
    this.storeEpoch++;
    this.store =
      state === null
        ? null
        : createStore({
            initial: state,
            today: this.opts.today ?? localDate,
            config: this.opts.config,
            persist: (candidate) => this.persist(candidate),
            persistPolicy: tickPersistPolicy,
            advancePolicy: advancePersistPolicy,
            pausedVisitId: () => this.visitSelectionId,
            assertInvariants: this.opts.assertInvariants ?? false,
            ...(this.opts.commitCheck === undefined ? {} : { commitCheck: this.opts.commitCheck }),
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
      this.st.fruitMigrationUnsaved = false;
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

  /**
   * 分配命令身份（命令时点）：先结清帧间有效时间，再分配下一个玩家命令序号。
   * 内部计时推进不占用玩家序号，预分配的身份跨一帧／多帧提交仍有效。
   * 结清失败或身份耗尽（#121）时不给身份，返回 null。
   */
  nextMeta(): CommandMeta | null {
    if (this.blocked() === null && this.settle(null) !== null) return null;
    if (this.store === null) return null;
    const meta = this.store.nextMeta();
    if (meta === null) this.noteExhausted();
    return meta;
  }

  private blocked(): GameDispatchResult | null {
    const no = (reason: GameRejection): GameDispatchResult => ({ ok: false, reason, replayed: false, recorded: false });
    if (this.st.mode === 'verify') return no('E_VERIFYING');
    if (this.st.mode === 'save-failed') return no('E_SAVE_FAILED');
    if (this.st.mode === 'migration-backup-failed') return no('E_MIGRATION_HELD');
    if (this.store === null) return no('E_NO_GAME');
    if (this.st.mode !== 'writer') return no('E_READ_ONLY');
    return null;
  }

  /** 提交带明确身份的命令（UI 双击复用同一 meta 即为幂等重放）。 */
  dispatchCommand(cmd: Command): GameDispatchResult {
    const blocked = this.blocked();
    if (blocked !== null) return blocked;
    if (cmd.type !== 'Tick') {
      const settled = this.settle(cmd.meta);
      if (settled !== null) return settled;
    }
    return this.execute(cmd);
  }

  dispatch(body: CommandBody): GameDispatchResult {
    const blocked = this.blocked();
    if (blocked !== null) return blocked;
    if (body.type !== 'Tick') {
      const settled = this.settle(null);
      if (settled !== null) return settled;
    }
    const meta = this.store!.nextMeta();
    if (meta === null) {
      this.noteExhausted();
      return { ok: false, reason: 'E_COUNTER_EXHAUSTED', replayed: false, recorded: false };
    }
    return this.execute({ ...body, meta } as Command);
  }

  private execute(cmd: Command): GameDispatchResult {
    const blocked = this.blocked();
    if (blocked !== null || this.store === null) return blocked ?? { ok: false, reason: 'E_NO_GAME', replayed: false, recorded: false };
    return this.checked(this.store.dispatch(cmd));
  }

  private checked(result: DispatchResult): GameDispatchResult {
    if (!result.ok && (result.reason === 'E_PERSIST_REJECTED' || result.reason === 'E_PERSIST_UNKNOWN')) {
      this.onPersistFailure(result.reason === 'E_PERSIST_REJECTED' ? 'rejected' : 'unknown');
    }
    if (!result.ok && result.reason === 'E_COUNTER_EXHAUSTED') this.noteExhausted();
    return result;
  }

  /** 记账容量耗尽（#121）：未提交任何状态；记入 lastError 供存档页显示，不切换模式、不承诺可继续经营。 */
  private noteExhausted(): void {
    if (this.st.lastError === EXHAUSTED_TEXT) return;
    this.st = { ...this.st, lastError: EXHAUSTED_TEXT };
    this.emit(this.getState(), []);
  }

  /**
   * 命令前结清：把上一帧到当前单调时钟的可见有效时间先作为内部推进提交（到期先于本次命令生效），
   * 不占用玩家命令序号。target 为已处理的同 ID（重放）或他局身份时不结清，保持重放原样返回。
   * 返回结清的失败结果；无需结清或成功时为 null。计时未运行（隐藏、非写者、尚无基点）时不结清。
   */
  private settle(target: CommandMeta | null): GameDispatchResult | null {
    if (this.lastFrameAt === null || this.st.mode !== 'writer' || this.store === null) return null;
    if (target !== null) {
      const s = this.store.getState();
      if (target.sessionId !== s.sessionId) return null;
      const id = commandId(target);
      if (s.processedCommands.some((p) => p.commandId === id)) return null;
    }
    const result = this.advanceTo(this.opts.now?.() ?? this.clockNow);
    if (result === null || result.ok) return null;
    return result;
  }

  /** 推进计时基点到 nowMs，整毫秒部分作为一次内部推进提交（小数留作下一次）。基点不回退。 */
  private advanceTo(nowMs: number): GameDispatchResult | null {
    if (this.lastFrameAt === null || this.store === null) return null;
    this.clockNow = Math.max(this.clockNow, nowMs);
    const total = nowMs - this.lastFrameAt + this.frameCarry;
    if (!(total > 0)) return null;
    this.lastFrameAt = nowMs;
    const deltaMs = Math.floor(total);
    this.frameCarry = total - deltaMs;
    if (deltaMs === 0) return null;
    if (this.blocked() !== null) return null;
    return this.checked(this.store.advance(deltaMs, true));
  }

  /** 加载／接管／导入后：按已保存快照完成开奖（不重抽、不再扣款），与命令表、序号一致。 */
  private completePendingSpin(): void {
    const repair = this.getState()?.firstRepair;
    if (repair?.mode === 'required' && repair.version === 1 && repair.calibration.status === 'pending' && this.st.mode === 'writer') {
      this.dispatch({ type: 'CompleteCalibration', calibrationId: repair.calibration.snapshot.id });
      return;
    }
    const pending = this.getState()?.machine.pendingSpin ?? null;
    if (pending === null || this.st.mode !== 'writer') return;
    this.dispatch({ type: 'CompleteSpin', spinId: pending.spinId });
  }

  /**
   * #221：先结清旧上下文，再切换选择状态；只认仍在等候的同一来访。
   * UI关闭/换页清除，换档/接管由setStore清除，不进入存档或刷新后续用。
   */
  setVisitSelection(visitId: string | null): boolean {
    const settled = this.settle(null);
    if (visitId === null) { this.visitSelectionId = null; return true; }
    if (settled !== null && !settled.ok) return false;
    const state = this.getState();
    const visit = state?.customers.visits[visitId];
    const valid = state?.customers.activeVisitId === visitId && visit?.status === 'waiting';
    this.visitSelectionId = valid ? visitId : null;
    return valid;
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
    this.advanceTo(nowMs);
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
    if (!ok) return this.status();
    this.setMode('writer', null, null);
    // 认领或补发开奖曾因保存失败中断：恢复写者后按快照补发（不重抽、不再扣款）。
    this.completePendingSpin();
    return this.status();
  }

  /**
   * 结果未知后读双槽核对：以存储中最新有效档为准替换内存（已提交则采纳，未提交则保持旧档）。
   * 已有写者身份时沿用本页代次、不再认领写入；核对中途再出现结果未知只停在 verify，不重入。
   */
  reconcile(): GameStatus {
    if (this.reconciling) {
      this.unknownDuringReconcile = true;
      return this.status();
    }
    this.reconciling = true;
    try {
      // 采纳后的补发（pendingSpin）再遇结果未知：有限轮次重新核对，仍未知则停在 verify 等待手动核对。
      for (let round = 0; round < MAX_RECONCILE_ROUNDS; round++) {
        this.unknownDuringReconcile = false;
        const asWriter = this.lock.held;
        const loaded = this.saves.load({ writeBackups: asWriter });
        if (loaded.kind === 'unreadable') {
          this.setMode('verify', null, `存储读取失败：${loaded.detail}`);
          break;
        }
        this.adopt(loaded, asWriter, { createIfEmpty: asWriter, keepIdentity: true });
        if (!this.unknownDuringReconcile) break;
      }
    } finally {
      this.reconciling = false;
    }
    return this.status();
  }

  /** 迁移前原档／坏槽原文备份失败后重试：重新读取两槽、再次迁移并备份；备份确认后才认领写入。 */
  retryMigrationBackup(): GameStatus {
    if (this.st.mode !== 'migration-backup-failed' || !this.lock.held) return this.status();
    this.loadFromStorage(true, { createIfEmpty: false });
    return this.status();
  }

  /** 迁移前原档备份原文（仅限现存键）；不存在返回 null。 */
  exportLegacyBackup(key: string): string | null {
    if (!this.st.legacyBackups.some((b) => b.key === key)) return null;
    return this.saves.readBackup(key);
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

  /** 加载时损坏槽原文的备份（corruptBackupKey）；正常已加载状态下供“恢复”页导出。无备份为 null。 */
  exportCorruptBackup(): string | null {
    const key = this.st.corruptBackupKey;
    return key === null ? null : this.saves.readBackup(key);
  }

  /** 导入前只读校验（与 importSave 同一校验与迁移）：不读写存储、不改会话；确认层据此先拒绝无效文件并展示候选摘要。 */
  previewImport(text: string): { ok: true; state: GameState } | { ok: false; detail: string } {
    const decoded = this.saves.validateImport(text);
    return decoded.ok ? { ok: true, state: decoded.state } : { ok: false, detail: `${decoded.failure}：${decoded.detail}` };
  }

  /** 导入：同一校验与迁移（也接受替换前备份包、两槽原文包，取其中最新有效槽）；先备份当前档；明确失败不覆盖、不改内存；结果未知进入核对。 */
  importSave(text: string): ReplaceResult {
    if (!this.lock.held) return notStarted('只读页不能导入');
    if (this.st.mode === 'verify') return notStarted('正在核对存档，完成前不能导入');
    if (this.st.mode === 'too-new') return notStarted('存档版本高于当前游戏，请先更新，避免覆盖新版存档');
    const held = migrationHeld(this.st.mode, this.st.fruitMigrationUnsaved);
    if (held !== null) return notStarted(held);
    const decoded = this.saves.validateImport(text);
    if (!decoded.ok) return notStarted(`${decoded.failure}：${decoded.detail}`);
    return this.replaceWith(decoded.state);
  }

  /** 新开游戏（覆盖当前进度）：须明确确认；先备份当前档。 */
  startNewGame(confirm: { confirmed: true }): ReplaceResult {
    if (confirm.confirmed !== true) return notStarted('需要确认');
    if (!this.lock.held) return notStarted('只读页不能新开');
    if (this.st.mode === 'verify') return notStarted('正在核对存档，完成前不能新开');
    if (this.st.mode === 'too-new') return notStarted('存档版本高于当前游戏，请先更新，避免覆盖新版存档');
    const held = migrationHeld(this.st.mode, this.st.fruitMigrationUnsaved);
    if (held !== null) return notStarted(held);
    return this.replaceWith(this.newGameState());
  }

  /**
   * 以新状态替换存档（三态）：
   * - committed：采纳为当前会话；另一槽无法加载且原文已有备份时清除，避免下次加载误报“已从备份槽恢复”。
   * - rejected：目标槽未提交，内存与最高有效槽仍是旧档；失权（stale-writer）转只读。
   * - unknown：目标槽可能已写入替换档，立即停止命令与计时，进入 verify 并读双槽核对，不宣称未改动。
   */
  private replaceWith(state: GameState): ReplaceResult {
    // 已是写者沿用本页代次；恢复模式下首次写入取存档最大代次 + 1。
    let generation = this.identity?.writerGeneration ?? 0;
    try {
      if (this.identity === null) generation = this.saves.scanHeaders().maxGeneration + 1;
    } catch (e) {
      return notStarted(`存储读取失败：${e instanceof Error ? e.message : String(e)}`);
    }
    const identity: WriterIdentity = { writerId: this.tabId, writerGeneration: Math.max(1, generation) };
    // 读不到当前两槽就无法备份，不覆盖。
    let backup: ReplaceBackup;
    try {
      backup = this.saves.backupCurrent();
    } catch (e) {
      return notStarted(`存储读取失败，无法备份当前档：${e instanceof Error ? e.message : String(e)}`);
    }
    const evidenceKept = backup.key !== null || this.st.corruptBackupKey !== null;
    const report = this.saves.save(state, identity);
    this.lastReport = report;
    if (report.outcome === 'unknown') {
      // 本页仍持锁；替换档若已落盘即是本代次写入，核对时沿用此身份而不再认领。
      this.identity = identity;
      this.lastFrameAt = null;
      this.onPersistFailure('unknown');
      const detail =
        this.st.mode === 'verify'
          ? `写入结果未知，目标槽可能已写入替换档；已进入只读核对，完成前不能继续操作：${report.detail}`
          : `写入结果未知，已按双槽核对结果恢复（以存储中最新有效档为准）：${report.detail}`;
      return { ok: false, outcome: 'unknown', unknown: true, detail, backup };
    }
    if (report.outcome === 'rejected') {
      if (report.reason === 'stale-writer' && this.identity !== null) this.onPersistFailure('rejected');
      return { ok: false, outcome: 'rejected', detail: `写入失败，当前档未改动：${report.detail}`, backup };
    }
    this.identity = identity;
    if (evidenceKept) this.saves.discardInvalidExcept(report.slot);
    this.st = {
      ...this.st,
      notices: [],
      slots: null,
      corruptBackupKey: null,
      legacyBackupKey: null,
      fruitMigrationUnsaved: false,
      legacyBackups: this.saves.legacyBackups(),
      lastSave: { slot: report.slot, seq: report.seq, savedAt: report.savedAt },
    };
    this.setStore(state);
    this.setMode('writer', null, null);
    this.completePendingSpin();
    return { ok: true, outcome: 'committed', backup };
  }
}

/** 暂缓迁移／备份失败时不导入、不新开，避免覆盖唯一的旧规则原档。 */
function migrationHeld(mode: GameMode, migrationUnsaved: boolean): string | null {
  if (mode === 'migration-paused') return '旧存档的四果规则迁移暂缓中：为保护原档，本页不导入、不新开；可先导出两槽原文';
  if (mode === 'migration-backup-failed') {
    return migrationUnsaved
      ? '迁移前原档备份尚未成功：为保护原档，本页不导入、不新开；请先重试备份或导出两槽原文'
      : '损坏槽原文备份尚未成功：为保护原文，本页不导入、不新开；请先重试备份或导出两槽原文';
  }
  return null;
}

/** 加载回落有效槽时，另一槽有无法加载的原文却没有已确认的损坏备份（迁移前备份含两槽原文时也算保留）。 */
function unbackedCorruptSlot(loaded: Extract<LoadResult, { kind: 'ok' }>): boolean {
  if (loaded.corruptBackupKey !== null || loaded.legacyBackupKey !== null) return false;
  return loaded.slots.some((s) => s.raw !== null && s.failure !== null);
}

function notStarted(detail: string): ReplaceResult {
  return { ok: false, outcome: 'not-started', detail, backup: null };
}
