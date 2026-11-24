// 双槽存档（docs/plan/06-tech.md §8.1—§8.7；01-system.md §9.1）。
// 保存：写者代次检查 → 构建信封 → 写目标槽（另一槽）→ 回读校验 → committed → head best-effort。
// 加载：读双槽 → 各自校验／迁移／不变量 → 选有效且保存序号最大者；单槽恢复给出提示；双槽坏保留原文并进入恢复，不清档。

import type { GameConfig, GameState } from '../domain';
import { CORRUPT_BACKUP_CAP, SAVE_KEYS, buildEnvelope, decodeEnvelope, readHeader, slotKey } from './envelope';
import type { DecodeFailure, Decoded, SaveEnvelope, SlotName, WriterIdentity } from './envelope';
import type { MigrationTable } from './migrations';
import type { StorageAdapter } from './storage';

export type SaveReport =
  | { outcome: 'committed'; slot: SlotName; seq: number; savedAt: number; headWarning: string | null }
  /** 明确未提交：保留旧内存状态。stale-writer 表示本页已失去写者资格，须转只读。 */
  | { outcome: 'rejected'; reason: 'write-failed' | 'readback-mismatch' | 'read-failed' | 'stale-writer'; detail: string }
  /** 写入结果与回读均不确定：进入只读核对，不重试、不回滚。 */
  | { outcome: 'unknown'; detail: string };

export interface SlotDiagnosis {
  slot: SlotName;
  raw: string | null;
  failure: DecodeFailure | null;
  detail: string | null;
  seq: number | null;
}

export type LoadNotice =
  /** 只有一槽有效，另一槽存在但无效：已从备份槽恢复，可能损失最近一次保存。 */
  | 'backup-slot-used'
  /** head 指针与实际最新槽不一致（只作提示，不影响选择）。 */
  | 'head-stale'
  /** 存档经迁移升级到当前版本。 */
  | 'migrated'
  /** 旧配置存档已按四果规则迁移（#103）；迁移前两槽原文已尽力备份。 */
  | 'fruit-rules-migrated'
  /** 旧品质表配置存档已迁到目录与周期收购（#115）；与四果迁移共用迁移前原文备份。 */
  | 'catalog-rules-migrated'
  /** 旧组件配置存档已迁到机台分账与三级升级（#120）；与前两种规则迁移共用迁移前原文备份。 */
  | 'machine-rules-migrated'
  | 'point-rules-migrated'
  | 'luck-rules-migrated';

export type LoadResult =
  | { kind: 'empty' }
  | {
      kind: 'ok';
      state: GameState;
      slot: SlotName;
      seq: number;
      savedAt: number;
      /** 两槽中出现过的最大写者代次（含无效槽外层可读的），新写者取 +1。 */
      maxGeneration: number;
      notices: LoadNotice[];
      slots: SlotDiagnosis[];
      corruptBackupKey: string | null;
      /** 规则迁移（四果 #103／目录 #115）前的两槽原文备份键；未迁移、只读加载或写入失败为 null。 */
      legacyBackupKey: string | null;
    }
  /** 两槽均无法加载：原文已备份（尽力），存档未改动。 */
  | { kind: 'corrupt'; slots: SlotDiagnosis[]; corruptBackupKey: string | null }
  /** 存档版本高于当前：拒绝加载，不覆盖。 */
  | { kind: 'too-new'; slots: SlotDiagnosis[] }
  /** 任一槽是暂缓四果迁移的合法旧档（#103）：不加载、不写、不回落到另一槽，原文保持。 */
  | { kind: 'paused'; slots: SlotDiagnosis[]; detail: string }
  /** 读取存储本身抛错：结果不确定。 */
  | { kind: 'unreadable'; detail: string };

export interface SaveManagerOptions {
  storage: StorageAdapter;
  config: GameConfig;
  /** 随包旧配置（#103 四果规则迁移来源）；省略时旧配置存档按配置不一致处理。 */
  legacyConfigs?: readonly GameConfig[];
  gameVersion: string;
  /** 墙钟，仅用于 savedAt 展示与备份键。 */
  now: () => number;
  migrations?: MigrationTable;
  currentVersion?: number;
}

const SLOTS: readonly SlotName[] = ['A', 'B'];

/** 规则迁移前原档备份包的 reason 标记；值沿用 #103 首次写入的标记，保证既有备份仍被列出。 */
export const LEGACY_BACKUP_REASON = 'fruit-rules-migration';

export class SaveManager {
  private readonly storage: StorageAdapter;
  private readonly config: GameConfig;
  private readonly legacyConfigs: readonly GameConfig[] | undefined;
  private readonly gameVersion: string;
  private readonly now: () => number;
  private readonly migrations: MigrationTable | undefined;
  private readonly currentVersion: number | undefined;
  /** 最近一次已提交（或加载选中）的槽；下一次写入另一槽。 */
  private currentSlot: SlotName | null = null;
  private lastSeq = 0;

  constructor(options: SaveManagerOptions) {
    this.storage = options.storage;
    this.config = options.config;
    this.legacyConfigs = options.legacyConfigs;
    this.gameVersion = options.gameVersion;
    this.now = options.now;
    this.migrations = options.migrations;
    this.currentVersion = options.currentVersion;
  }

  private decode(text: string | null): Decoded {
    const ctx = { config: this.config, ...(this.legacyConfigs ? { legacyConfigs: this.legacyConfigs } : {}), ...(this.migrations ? { migrations: this.migrations } : {}), ...(this.currentVersion ? { currentVersion: this.currentVersion } : {}) };
    return decodeEnvelope(text, ctx);
  }

  /** 校验任意文本（导入文件）；与加载走同一流程。 */
  validate(text: string): Decoded {
    return this.decode(text);
  }

  /**
   * 校验导入文本：存档信封直接校验；替换前备份包（fmo-backup）、两槽原文包（fmo-raw）与损坏槽备份（fmo-corrupt）
   * 取其中有效且保存序号最大的槽，玩家无需手工拆包。包内没有可加载的槽时返回首个槽的失败原因；
   * 任一槽是暂缓迁移的旧规则档时整包拒绝（不回落）。
   */
  validateImport(text: string): Decoded {
    const raws = packedSlots(text);
    if (raws === null) return this.decode(text);
    let best: Extract<Decoded, { ok: true }> | null = null;
    let firstFailure: Extract<Decoded, { ok: false }> | null = null;
    let paused: Extract<Decoded, { ok: false }> | null = null;
    for (const raw of raws) {
      const d = this.decode(raw);
      if (d.ok) {
        if (best === null || d.env.seq > best.env.seq) best = d;
      } else {
        if (firstFailure === null) firstFailure = d;
        if (paused === null && d.failure === 'paused') paused = d;
      }
    }
    // 与 load 同一语义（#103）：包内任一槽暂缓迁移即整包拒绝，不回落到另一个可加载槽。
    if (paused !== null) return { ...paused, detail: `备份包中有暂缓迁移的旧规则存档，整包不导入：${paused.detail}` };
    if (best !== null) return best;
    return firstFailure === null
      ? { ok: false, failure: 'empty', detail: '备份包中没有存档槽', env: null }
      : { ...firstFailure, detail: `备份包中没有可加载的存档槽：${firstFailure.detail}` };
  }

  /** writeBackups=false：只读页加载，不写任何键（坏槽原文由写者备份）。 */
  load({ writeBackups = true }: { writeBackups?: boolean } = {}): LoadResult {
    let raws: Record<SlotName, string | null>;
    let headRaw: string | null;
    try {
      raws = { A: this.storage.read(SAVE_KEYS.slotA), B: this.storage.read(SAVE_KEYS.slotB) };
      headRaw = this.storage.read(SAVE_KEYS.head);
    } catch (e) {
      return { kind: 'unreadable', detail: e instanceof Error ? e.message : String(e) };
    }
    if (raws.A === null && raws.B === null) {
      this.currentSlot = null;
      this.lastSeq = 0;
      return { kind: 'empty' };
    }

    const decoded = SLOTS.map((slot) => ({ slot, result: this.decode(raws[slot]) }));
    const slots: SlotDiagnosis[] = decoded.map(({ slot, result }) => ({
      slot,
      raw: raws[slot],
      failure: result.ok ? null : result.failure,
      detail: result.ok ? null : result.detail,
      seq: result.env?.seq ?? null,
    }));
    if (decoded.some((d) => !d.result.ok && d.result.failure === 'too-new')) return { kind: 'too-new', slots };
    const paused = decoded.find((d) => !d.result.ok && d.result.failure === 'paused');
    if (paused !== undefined && !paused.result.ok) return { kind: 'paused', slots, detail: paused.result.detail };

    const valid = decoded.flatMap((d) => (d.result.ok ? [{ slot: d.slot, ...d.result }] : []));
    const seen = decoded.flatMap((d) => (d.result.env ? [d.result.env] : []));
    this.lastSeq = Math.max(0, ...seen.map((e) => e.seq));
    const maxGeneration = Math.max(0, ...seen.map((e) => e.writerGeneration));

    const broken = slots.filter((s) => s.raw !== null && s.failure !== null);
    const corruptBackupKey = broken.length > 0 && writeBackups ? this.backupCorrupt(slots, headRaw) : null;

    const best = valid.reduce<(typeof valid)[number] | null>((a, b) => (a === null || b.env.seq > a.env.seq ? b : a), null);
    if (best === null) return { kind: 'corrupt', slots, corruptBackupKey };

    const notices: LoadNotice[] = [];
    if (broken.length > 0) notices.push('backup-slot-used');
    if (best.migratedFrom !== null) notices.push('migrated');
    // 规则迁移（四果／目录）：写者认领写入前先保存两槽原文，迁移档覆盖另一槽后原规则档仍可导入恢复。
    let legacyBackupKey: string | null = null;
    if (best.configMigratedFrom !== null) {
      if (best.configSteps.includes('fruit')) notices.push('fruit-rules-migrated');
      if (best.configSteps.includes('catalog')) notices.push('catalog-rules-migrated');
      if (best.configSteps.includes('machine')) notices.push('machine-rules-migrated');
      if (best.configSteps.includes('point')) notices.push('point-rules-migrated');
      if (best.configSteps.includes('luck')) notices.push('luck-rules-migrated');
    }
    // #118 结构迁移同样需要原文备份，不能仅保护跨配置迁移。
    if (writeBackups && (best.configMigratedFrom !== null || best.migratedFrom !== null)) legacyBackupKey = this.backupLegacy(raws, headRaw);
    const head = readHead(headRaw);
    // head 指向坏槽时已由 backup-slot-used 说明，不重复提示。
    if (broken.length === 0 && head !== null && (head.slot !== best.slot || head.seq !== best.env.seq)) notices.push('head-stale');

    this.currentSlot = best.slot;
    return {
      kind: 'ok',
      state: best.state,
      slot: best.slot,
      seq: best.env.seq,
      savedAt: best.env.savedAt,
      maxGeneration,
      notices,
      slots,
      corruptBackupKey,
      legacyBackupKey,
    };
  }

  /** 两槽中可读外层的最大写者代次与保存序号；新写者据此取代次。读取失败抛错。 */
  scanHeaders(): { maxGeneration: number; maxSeq: number; envs: SaveEnvelope[] } {
    const envs: SaveEnvelope[] = [];
    for (const slot of SLOTS) {
      const h = readHeader(this.storage.read(slotKey(slot)), this.currentVersion);
      if (h.ok) envs.push(h.env);
    }
    return {
      envs,
      maxGeneration: Math.max(0, ...envs.map((e) => e.writerGeneration)),
      maxSeq: Math.max(0, ...envs.map((e) => e.seq)),
    };
  }

  save(state: GameState, writer: WriterIdentity): SaveReport {
    // 1. 写者代次：任一槽已由更新代次（或同代次的其他写者）写入，本页失权，拒绝而不覆盖。
    let scan: ReturnType<SaveManager['scanHeaders']>;
    try {
      scan = this.scanHeaders();
    } catch (e) {
      return { outcome: 'rejected', reason: 'read-failed', detail: e instanceof Error ? e.message : String(e) };
    }
    const newer = scan.envs.find(
      (e) => e.writerGeneration > writer.writerGeneration || (e.writerGeneration === writer.writerGeneration && e.writerId !== writer.writerId),
    );
    if (newer !== undefined) {
      return { outcome: 'rejected', reason: 'stale-writer', detail: `存档已由代次 ${newer.writerGeneration}（${newer.writerId}）写入` };
    }

    // 2. 写入另一槽。
    const seq = Math.max(this.lastSeq, scan.maxSeq) + 1;
    const savedAt = this.now();
    const target: SlotName = this.currentSlot === 'A' ? 'B' : 'A';
    const key = slotKey(target);
    const text = JSON.stringify(buildEnvelope(state, { seq, savedAt, gameVersion: this.gameVersion, writer }));
    let wrote: 'ok' | 'fail' | 'throw';
    let writeError = '';
    try {
      const r = this.storage.write(key, text);
      wrote = r.ok ? 'ok' : 'fail';
      if (!r.ok) writeError = r.error;
    } catch (e) {
      wrote = 'throw';
      writeError = e instanceof Error ? e.message : String(e);
    }

    // 3. 始终回读：目标槽是完整的新信封才算提交。
    let back: string | null;
    try {
      back = this.storage.read(key);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (wrote === 'fail') return { outcome: 'rejected', reason: 'write-failed', detail: writeError };
      return { outcome: 'unknown', detail: `回读失败：${detail}` };
    }
    const h = readHeader(back, this.currentVersion);
    const committed = h.ok && h.env.seq === seq && h.env.writerId === writer.writerId && back === text;
    if (!committed) {
      if (wrote === 'ok') return { outcome: 'rejected', reason: 'readback-mismatch', detail: `${key} 回读与写入不一致` };
      return { outcome: 'rejected', reason: 'write-failed', detail: writeError };
    }

    // 4. 已提交；head 只是加速指针，失败只警告。
    this.currentSlot = target;
    this.lastSeq = seq;
    let headWarning: string | null = null;
    try {
      const r = this.storage.write(SAVE_KEYS.head, JSON.stringify({ slot: target, seq }));
      if (!r.ok) headWarning = r.error;
    } catch (e) {
      headWarning = e instanceof Error ? e.message : String(e);
    }
    return { outcome: 'committed', slot: target, seq, savedAt, headWarning };
  }

  /**
   * 替换存档提交后：另一槽存在但无法加载（损坏、截断）时删除，避免下次加载误报“已从备份槽恢复”。
   * 调用方须确保其原文已另有备份（导入前备份或损坏备份）。返回是否删除；读取／删除失败保持原样。
   */
  discardInvalidExcept(keep: SlotName): boolean {
    const key = slotKey(keep === 'A' ? 'B' : 'A');
    try {
      const raw = this.storage.read(key);
      if (raw === null) return false;
      const decoded = this.decode(raw);
      // 高版本存档与暂缓迁移的旧档不是损坏，绝不删除。
      if (decoded.ok || decoded.failure === 'too-new' || decoded.failure === 'paused') return false;
      this.storage.remove(key);
      return true;
    } catch {
      return false;
    }
  }

  /** 导出：当前内存状态的完整信封文本（不写存储，不消耗保存序号）。 */
  exportText(state: GameState, writer: WriterIdentity): string {
    return JSON.stringify(buildEnvelope(state, { seq: this.lastSeq, savedAt: this.now(), gameVersion: this.gameVersion, writer }), null, 2);
  }

  /** 两槽与 head 的原文（恢复界面导出用）。 */
  rawSlots(): { slotA: string | null; slotB: string | null; head: string | null } {
    return { slotA: this.storage.read(SAVE_KEYS.slotA), slotB: this.storage.read(SAVE_KEYS.slotB), head: this.storage.read(SAVE_KEYS.head) };
  }

  /** 读取损坏／导入前备份原文（仅限备份键前缀）；不存在或读取失败为 null。 */
  readBackup(key: string): string | null {
    if (!key.startsWith(SAVE_KEYS.corruptPrefix) && !key.startsWith(SAVE_KEYS.backupPrefix)) return null;
    try {
      return this.storage.read(key);
    } catch {
      return null;
    }
  }

  /** 导入前备份当前两槽原文；返回备份文本（供下载）与键（写入失败为 null）。 */
  backupCurrent(): { text: string; key: string | null } {
    const text = JSON.stringify({ kind: 'fmo-backup', at: this.now(), ...this.rawSlots() });
    return { text, key: this.writeCapped(SAVE_KEYS.backupPrefix, text) };
  }

  /**
   * 本机现存的四果迁移前原档备份（与导入前备份共用 backupPrefix 与 CORRUPT_BACKUP_CAP 份轮换），按时间先后。
   * 只列出能解析且标记 reason 的条目；读取失败返回空表，不假称存在。
   */
  legacyBackups(): Array<{ key: string; at: number }> {
    const out: Array<{ key: string; at: number }> = [];
    try {
      for (const key of this.storage.keys().filter((k) => k.startsWith(SAVE_KEYS.backupPrefix))) {
        try {
          const parsed = JSON.parse(this.storage.read(key) ?? 'null') as { reason?: unknown; at?: unknown } | null;
          if (parsed !== null && parsed.reason === LEGACY_BACKUP_REASON) out.push({ key, at: typeof parsed.at === 'number' ? parsed.at : 0 });
        } catch {
          // 无法解析的备份不列出。
        }
      }
    } catch {
      return [];
    }
    return out.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  }

  /**
   * 迁移前两槽原文（fmo-backup 包，可直接导入）。只复用已带迁移标记、且两槽原文逐字相同的备份——与
   * legacyBackups 的识别条件一致，复用的备份刷新后仍能列出与导出。普通导入前备份即使原文相同也不复用：
   * 另写一份带标记的备份；该写入失败时返回 null（保护未完成，调用方不得认领写入）。
   */
  private backupLegacy(raws: Record<SlotName, string | null>, head: string | null): string | null {
    const prefix = SAVE_KEYS.backupPrefix;
    const same = (key: string): boolean => {
      try {
        const prev = JSON.parse(this.storage.read(key) ?? 'null') as { reason?: unknown; slotA?: unknown; slotB?: unknown } | null;
        return prev !== null && prev.reason === LEGACY_BACKUP_REASON && prev.slotA === raws.A && prev.slotB === raws.B;
      } catch {
        // 读不出或无法解析：不能确认，也不删除。
        return false;
      }
    };
    let existing: string[];
    try {
      existing = this.sortedKeys(prefix);
    } catch {
      return null;
    }
    // 复用：已带标记且两槽原文逐字相同（能读出即已确认）。
    let confirmed = existing.find(same) ?? null;
    if (confirmed === null) {
      // 写新键 → 精确回读确认；确认前不删除任何旧备份（失败重试不淘汰已确认的旧恢复点），
      // 也不删除结果未知的新键。
      const text = JSON.stringify({ kind: 'fmo-backup', reason: LEGACY_BACKUP_REASON, at: this.now(), slotA: raws.A, slotB: raws.B, head });
      let key = `${prefix}${this.now()}`;
      for (let n = 1; existing.includes(key); n++) key = `${prefix}${this.now()}-${n}`;
      try {
        if (!this.storage.write(key, text).ok) return null;
        if (this.storage.read(key) !== text) return null;
      } catch {
        return null;
      }
      confirmed = key;
    }
    this.convergeLegacyBackups(prefix, confirmed, same);
    return confirmed;
  }

  /**
   * 确认之后收敛（新写与复用同一策略）：删除与已确认备份同一恢复点、可读出的重复带标记副本（多为故障期间
   * 重试留下的），再按既有三份上限从最旧淘汰；已确认的键本身不删。读不出的键不当重复删除，只参与正常轮换。
   * 尽力而为：删除失败不影响已确认的保护。
   */
  private convergeLegacyBackups(prefix: string, confirmed: string, same: (key: string) => boolean): void {
    try {
      for (const key of this.sortedKeys(prefix)) if (key !== confirmed && same(key)) this.storage.remove(key);
      const rest = this.sortedKeys(prefix);
      const excess = Math.max(0, rest.length - CORRUPT_BACKUP_CAP);
      for (const old of rest.filter((k) => k !== confirmed).slice(0, excess)) this.storage.remove(old);
    } catch {
      // 收敛失败只会多留备份，不影响原档保护。
    }
  }

  /** 前缀下的键按写入时间（键名时间戳、同时间后缀）从旧到新排序。 */
  private sortedKeys(prefix: string): string[] {
    return this.storage
      .keys()
      .filter((k) => k.startsWith(prefix))
      .sort((a, b) => Number(a.slice(prefix.length).split('-')[0]) - Number(b.slice(prefix.length).split('-')[0]) || (a < b ? -1 : 1));
  }

  /**
   * 坏槽原文备份；返回已确认（能读出且逐字一致）的键，未确认为 null——调用方据此不得认领写入覆盖坏槽（#121 S3）。
   * 写入结果未知或回读不一致都不算确认；确认前不淘汰旧备份。
   */
  private backupCorrupt(slots: SlotDiagnosis[], head: string | null): string | null {
    const prefix = SAVE_KEYS.corruptPrefix;
    const entries = slots.map((s) => ({ slot: s.slot, failure: s.failure, detail: s.detail, raw: s.raw }));
    const text = JSON.stringify({ kind: 'fmo-corrupt', at: this.now(), head, slots: entries });
    let existing: string[];
    try {
      existing = this.sortedKeys(prefix);
    } catch {
      return null;
    }
    // 同一份原文已有备份时不重复写，避免反复刷新挤掉更早的证据。
    for (const key of existing) {
      try {
        const prev = JSON.parse(this.storage.read(key) ?? 'null') as { head?: unknown; slots?: unknown } | null;
        if (prev !== null && JSON.stringify(prev.slots) === JSON.stringify(entries) && prev.head === head) return key;
      } catch {
        // 无法解析的旧备份保留不动。
      }
    }
    let key = `${prefix}${this.now()}`;
    for (let n = 1; existing.includes(key); n++) key = `${prefix}${this.now()}-${n}`;
    try {
      if (!this.storage.write(key, text).ok) return null;
      if (this.storage.read(key) !== text) return null;
    } catch {
      return null;
    }
    try {
      const all = [...existing, key];
      for (const old of all.slice(0, Math.max(0, all.length - CORRUPT_BACKUP_CAP))) this.storage.remove(old);
    } catch {
      // 收敛失败只会多留备份，不影响原文保护。
    }
    return key;
  }

  /** 写入带时间戳的备份键，超过 CORRUPT_BACKUP_CAP 份时删除最旧；尽力而为，失败返回 null。 */
  private writeCapped(prefix: string, text: string): string | null {
    try {
      const existing = this.storage
        .keys()
        .filter((k) => k.startsWith(prefix))
        .sort((a, b) => Number(a.slice(prefix.length).split('-')[0]) - Number(b.slice(prefix.length).split('-')[0]) || (a < b ? -1 : 1));
      let key = `${prefix}${this.now()}`;
      for (let n = 1; existing.includes(key); n++) key = `${prefix}${this.now()}-${n}`;
      if (!this.storage.write(key, text).ok) return null;
      const all = [...existing, key];
      for (const old of all.slice(0, Math.max(0, all.length - CORRUPT_BACKUP_CAP))) this.storage.remove(old);
      return key;
    } catch {
      return null;
    }
  }
}

const PACK_KINDS: ReadonlySet<unknown> = new Set(['fmo-backup', 'fmo-raw', 'fmo-corrupt']);

/** 备份／原文包中的槽原文；不是此类包时为 null。 */
function packedSlots(text: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || !PACK_KINDS.has((parsed as { kind?: unknown }).kind)) return null;
  const p = parsed as { slotA?: unknown; slotB?: unknown; slots?: unknown };
  const out: string[] = [];
  for (const raw of [p.slotA, p.slotB]) if (typeof raw === 'string') out.push(raw);
  if (Array.isArray(p.slots)) for (const s of p.slots) if (typeof (s as { raw?: unknown })?.raw === 'string') out.push((s as { raw: string }).raw);
  return out;
}

function readHead(raw: string | null): { slot: SlotName; seq: number } | null {
  if (raw === null) return null;
  try {
    const h = JSON.parse(raw) as { slot?: unknown; seq?: unknown };
    return (h.slot === 'A' || h.slot === 'B') && typeof h.seq === 'number' ? { slot: h.slot, seq: h.seq } : null;
  } catch {
    return null;
  }
}
