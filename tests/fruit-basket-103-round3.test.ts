// @vitest-environment happy-dom
// #103 第三轮定点修复回归：R3-A-rotation（回读确认前淘汰旧恢复点）与 R3-C-writer-toast（瞬时 unknown 后写者未落盘）。
// 证据分类：[合法虚构前置档] 旧配置 v5 档；[注入] MemoryStorage 按键读写故障与递增墙钟、MockLockManager；
// [happy-dom] 实际 App.handle。均不代表真实浏览器配额或锁行为。
import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { migrationRetryOutcome } from '../src/ui/views/system';
import type { GameStatus } from '../src/app/game';
import { asV5Text, buildLegacy, seededStorage, snapshot } from './fruit-103-helpers';
import { newState, sampleConfig } from './helpers';
import { makeTab, MockLockManager, saveManager } from './t5-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();
const isBackupKey = (key: string): boolean => key.startsWith(SAVE_KEYS.backupPrefix);
const backupKeys = (s: MemoryStorage): string[] => s.keys().filter(isBackupKey).sort();

function validText(seq: number, sessionId: string): string {
  return JSON.stringify(buildEnvelope(newState(config, sessionId), { seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'old', writerGeneration: 1 } }));
}

/** 递增墙钟：每次读取 +1000，模拟玩家隔时重试（备份键名不同时间戳）。 */
function ticking(start = 1_000_000): () => number {
  let t = start;
  return () => (t += 1000);
}

/**
 * 三份不同进度的已确认恢复点（生产 backupCurrent 生成），随后两槽换成合法旧规则档。
 * 返回旧恢复点键与原文快照。
 */
function withThreeRestorePoints(legacyText: string, clock: () => number): { storage: MemoryStorage; old: Record<string, string> } {
  const storage = new MemoryStorage();
  const sm = saveManager(storage, config, clock);
  for (const [i, name] of ['p1', 'p2', 'p3'].entries()) {
    storage.put(SAVE_KEYS.slotA, validText(i + 1, name));
    expect(sm.backupCurrent().key).not.toBeNull();
  }
  const old = Object.fromEntries(backupKeys(storage).map((k) => [k, storage.peek(k)!]));
  expect(Object.keys(old)).toHaveLength(3);
  storage.put(SAVE_KEYS.slotA, legacyText);
  storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: 7 }));
  return { storage, old };
}

// ── R3-A-rotation ────────────────────────────────────────

describe('#103 第三轮 R3-A：迁移备份写入→精确回读确认→再轮换 [合法虚构前置档＋注入]', () => {
  it.each([
    ['回读抛错', 'throw'],
    ['回读不一致', 'mismatch'],
  ] as const)('已有三份不同恢复点，新备份%s：首次与两次递增时钟重试均不淘汰旧恢复点、不删未确认新键；两槽／head 不变', async (_name, fault) => {
    const b = buildLegacy({ pending: false });
    const clock = ticking();
    const { storage, old } = withThreeRestorePoints(b.text, clock);
    const slots = { a: storage.peek(SAVE_KEYS.slotA), b: storage.peek(SAVE_KEYS.slotB), head: storage.peek(SAVE_KEYS.head) };
    storage.onRead = (key, stored) => {
      if (!isBackupKey(key) || key in old || stored === null) return stored;
      if (fault === 'throw') throw new Error('backup readback failed');
      return stored.replace('fruit-rules-migration', 'garbled');
    };
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: `rot-${fault}`, wallClock: clock });
    await game.start();
    expect(game.status().mode).toBe('migration-backup-failed');
    for (let i = 0; i < 2; i++) expect(game.retryMigrationBackup().mode).toBe('migration-backup-failed');
    // 旧三份恢复点逐字仍在。
    for (const [k, text] of Object.entries(old)) expect(storage.peek(k)).toBe(text);
    // 三次尝试各留一份未确认的新键，不被删除（结果未知的证据保留）。
    const fresh = backupKeys(storage).filter((k) => !(k in old));
    expect(fresh).toHaveLength(3);
    expect({ a: storage.peek(SAVE_KEYS.slotA), b: storage.peek(SAVE_KEYS.slotB), head: storage.peek(SAVE_KEYS.head) }).toEqual(slots);

    // 故障解除：复用已可读出的带标记备份确认，去掉同一恢复点的重复副本，再按三份上限淘汰最旧。
    storage.onRead = null;
    expect(game.retryMigrationBackup().mode).toBe('writer');
    const keys = backupKeys(storage);
    expect(keys).toHaveLength(3);
    const oldKeys = Object.keys(old).sort();
    expect(keys).toContain(oldKeys[1]);
    expect(keys).toContain(oldKeys[2]);
    expect(keys).not.toContain(oldKeys[0]);
    expect(storage.peek(oldKeys[1]!)).toBe(old[oldKeys[1]!]);
    expect(storage.peek(oldKeys[2]!)).toBe(old[oldKeys[2]!]);
    const listed = game.status().legacyBackups;
    expect(listed).toHaveLength(1);
    expect(fresh).toContain(listed[0]!.key);
    expect(JSON.parse(storage.peek(listed[0]!.key)!)).toMatchObject({ reason: 'fruit-rules-migration', slotA: b.text, slotB: null });
    // 认领写入另一槽；原旧档槽仍在。
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    expect(JSON.parse(storage.peek(SAVE_KEYS.slotB)!).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it('无故障时（已有三份）：新备份确认后才轮换，结果与故障恢复后一致——最旧一份被替换，共三份', async () => {
    const b = buildLegacy({ pending: false });
    const clock = ticking();
    const { storage, old } = withThreeRestorePoints(b.text, clock);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'rot-ok', wallClock: clock });
    await game.start();
    expect(game.status().mode).toBe('writer');
    const oldKeys = Object.keys(old).sort();
    const keys = backupKeys(storage);
    expect(keys).toHaveLength(3);
    expect(keys).toEqual(expect.arrayContaining([oldKeys[1], oldKeys[2], game.status().legacyBackupKey]));
  });

  it('复用路径也收敛：同一恢复点的多份可读带标记副本只留确认的一份，再按三份上限', async () => {
    const b = buildLegacy({ pending: false });
    const clock = ticking();
    const { storage, old } = withThreeRestorePoints(b.text, clock);
    // 预置两份同一恢复点的带标记副本（模拟故障期间留下、现已可读）。
    for (const at of [1, 2]) storage.put(`${SAVE_KEYS.backupPrefix}${clock()}`, JSON.stringify({ kind: 'fmo-backup', reason: 'fruit-rules-migration', at, slotA: b.text, slotB: null, head: null }));
    expect(backupKeys(storage)).toHaveLength(5);
    const sm = saveManager(storage, config, clock);
    const loaded = sm.load();
    if (loaded.kind !== 'ok') throw new Error(loaded.kind);
    const keys = backupKeys(storage);
    expect(keys).toHaveLength(3);
    expect(keys).toContain(loaded.legacyBackupKey);
    expect(sm.legacyBackups().map((x) => x.key)).toEqual([loaded.legacyBackupKey]);
    const oldKeys = Object.keys(old).sort();
    expect(keys.filter((k) => k in old)).toEqual(oldKeys.slice(1));
  });

  it('只有空备份队列时回读失败：仍不认领、不写槽（上一轮保护不回退）', async () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    storage.onRead = (key, stored) => {
      if (isBackupKey(key) && stored !== null) throw new Error('readback');
      return stored;
    };
    const before = { a: storage.peek(SAVE_KEYS.slotA), b: storage.peek(SAVE_KEYS.slotB) };
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'empty-q' });
    await game.start();
    expect(game.status().mode).toBe('migration-backup-failed');
    expect({ a: storage.peek(SAVE_KEYS.slotA), b: storage.peek(SAVE_KEYS.slotB) }).toEqual(before);
  });
});

// ── R3-C-writer-toast ────────────────────────────────────

describe('#103 第三轮 R3-C：瞬时 unknown 后核对回到写者，必须真正落盘再说已写入 [实际 handler＋注入]', () => {
  /** A=旧档 seq9、B=旧档 seq8；先让备份键失败进入 migration-backup-failed。 */
  async function heldTwoSlots(pending: boolean) {
    const b = buildLegacy({ pending });
    const textA = asV5Text(b.state, 9);
    const textB = asV5Text(b.state, 8);
    const storage = seededStorage(textA, textB);
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: 9 }));
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const h = await mount({ storage });
    expect(h.game.status().mode).toBe('migration-backup-failed');
    return { b, h, storage, textA, textB };
  }

  /** 首次写目标槽 B 抛错且不落盘，紧随其后的 B 回读抛错一次；之后读写全部恢复。 */
  function transientUnknown(storage: MemoryStorage, opts: { secondWrite?: 'ok' | 'fail' } = {}): { slotWrites: () => number } {
    let writes = 0;
    let readFault = false;
    storage.onWrite = (key) => {
      if (key !== SAVE_KEYS.slotB) return 'ok';
      writes++;
      if (writes === 1) {
        readFault = true;
        return 'throw';
      }
      return opts.secondWrite ?? 'ok';
    };
    storage.onRead = (key, stored) => {
      if (readFault && key === SAVE_KEYS.slotB) {
        readFault = false;
        throw new Error('transient readback');
      }
      return stored;
    };
    return { slotWrites: () => writes };
  }

  const toast = (h: Awaited<ReturnType<typeof mount>>): { kind: string; text: string } => {
    const t = h.app.ui.toasts.at(-1)!;
    return { kind: t.kind, text: t.text };
  };
  const completes = (s: GameState): number => s.processedCommands.filter((p) => p.type === 'CompleteSpin').length;

  it('无 pending：同步核对读到旧档后以同一代次补写认领，确实落盘后才提示已写入', async () => {
    const { b, h, storage, textA } = await heldTwoSlots(false);
    const fault = transientUnknown(storage);
    h.app.handle('migration-backup-retry', '');
    const st = h.game.status();
    expect(st).toMatchObject({ mode: 'writer', fruitMigrationUnsaved: false });
    expect(fault.slotWrites()).toBe(2);
    const slotB = JSON.parse(storage.peek(SAVE_KEYS.slotB)!);
    expect(slotB).toMatchObject({ schemaVersion: SCHEMA_VERSION, configId: config.key });
    expect(slotB.writerGeneration).toBe(h.game.writer!.writerGeneration);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(textA);
    expect(st.lastSave).toMatchObject({ slot: 'B', seq: 10 });
    expect(toast(h)).toEqual({ kind: 'ok', text: '迁移前原档已备份，已按四果、目录收购、机台分账、特殊积分与G-LUCK 特殊奖规则写入存档' });
    // 刷新：已是新规则档，不再迁移；资产与迁移记录一致。
    storage.onWrite = null;
    storage.onRead = null;
    const reloaded = saveManager(storage).load({ writeBackups: false });
    if (reloaded.kind !== 'ok') throw new Error(reloaded.kind);
    expect(reloaded.notices).not.toContain('fruit-rules-migrated');
    expect(reloaded.state.wallet).toEqual(h.state().wallet);
    expect(reloaded.state.flags.fruitRuleMigration).toEqual(h.state().flags.fruitRuleMigration);
    expect(reloaded.state.wallet.cash).toBe(b.state.wallet.cash);
  });

  it('有 pending：补写认领后补发一次；再次 retrySave／reconcile 不重复', async () => {
    const { b, h, storage } = await heldTwoSlots(true);
    transientUnknown(storage);
    h.app.handle('migration-backup-retry', '');
    expect(h.game.status()).toMatchObject({ mode: 'writer', fruitMigrationUnsaved: false });
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.state().inventory.fruits.peach).toBe(1);
    expect(completes(h.state())).toBe(completes(b.state) + 1);
    storage.onWrite = null;
    storage.onRead = null;
    h.game.retrySave();
    h.game.reconcile();
    expect(h.state().inventory.fruits.peach).toBe(1);
    expect(completes(h.state())).toBe(completes(b.state) + 1);
  });

  it('补写认领又被明确拒绝：save-failed 且仍未写入，提示尚未写入；重试保存后落盘', async () => {
    const { h, storage, textA, textB } = await heldTwoSlots(false);
    transientUnknown(storage, { secondWrite: 'fail' });
    h.app.handle('migration-backup-retry', '');
    expect(h.game.status()).toMatchObject({ mode: 'save-failed', fruitMigrationUnsaved: true });
    expect(toast(h).text).toContain('新规则存档写入失败，尚未写入');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(textA);
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(textB);
    storage.onWrite = null;
    expect(h.game.retrySave().mode).toBe('writer');
    expect(h.game.status().fruitMigrationUnsaved).toBe(false);
    expect(JSON.parse(storage.peek(SAVE_KEYS.slotB)!).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it('提示函数：writer 但迁移未写入时不说已写入，也不编造失败原因', () => {
    const base: GameStatus = {
      mode: 'writer',
      readonlyReason: null,
      notices: [],
      lastSave: null,
      lastError: null,
      headWarning: null,
      slots: null,
      corruptBackupKey: null,
      legacyBackupKey: 'k',
      fruitMigrationUnsaved: true,
      legacyBackups: [{ key: 'k', at: 1 }],
    };
    const unsaved = migrationRetryOutcome(base);
    expect(unsaved.kind).toBe('warn');
    expect(unsaved.text).toBe('迁移前原档已备份；四果规则迁移目前只在本页内存中，尚未写入存档');
    expect(migrationRetryOutcome({ ...base, fruitMigrationUnsaved: false })).toEqual({ kind: 'ok', text: '迁移前原档已备份，已按四果规则写入存档' });
  });

  it('无故障的正常重试路径不变（零额外写）', async () => {
    const { h, storage } = await heldTwoSlots(false);
    storage.onWrite = null;
    const before = snapshot(storage);
    h.app.handle('migration-backup-retry', '');
    expect(h.game.status()).toMatchObject({ mode: 'writer', fruitMigrationUnsaved: false });
    const after = snapshot(storage);
    expect(Object.keys(after).filter((k) => !(k in before)).filter(isBackupKey)).toHaveLength(1);
  });
});
