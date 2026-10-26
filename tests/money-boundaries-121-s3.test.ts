// #121 S3：坏槽原文的损坏备份未确认落盘时，写者不得认领写入（写入目标正是坏槽，会覆盖唯一原文）。
// 故障注入只作用于新损坏备份键（fmo:v1:corrupt:*）；两个存档槽照常可写，以证明保护来自认领门而非存储整体失败。
// 前态：A 槽合法旧档；B 槽较新、信封完好但账本前缀越界（#121 反例，加载按 invariants 拒绝）。
import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../src/domain';
import type { GameState, LedgerEntry } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import type { WriteFault } from '../src/persistence/storage';
import { newState, sampleConfig } from './helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();
const MAX = Number.MAX_SAFE_INTEGER;
const isCorruptKey = (key: string): boolean => key.startsWith(SAVE_KEYS.corruptPrefix);

function good(): GameState {
  const s = newState();
  const out = { ...s, wallet: { ...s.wallet, cash: 500 }, ledger: [], ledgerOpeningCash: 500 };
  expect(checkInvariants(out, config)).toEqual([]);
  return out;
}

/** Issue 反例：期初 M−99，首 +100（M+1），次 −1000，其余 498 条 0；总和守恒，前缀越界。 */
function crafted(): GameState {
  const s = newState();
  const ledger: LedgerEntry[] = [
    { seq: 0, delta: 100, reason: 'sell_fruit', refId: 'h-first' },
    { seq: 0, delta: -1000, reason: 'bet', refId: 'h-second' },
    ...Array.from({ length: 498 }, (_, i): LedgerEntry => ({ seq: 0, delta: 0, reason: 'freeze', refId: `h-zero-${i}` })),
  ];
  const out = { ...s, wallet: { ...s.wallet, cash: MAX - 999 }, ledger, ledgerOpeningCash: MAX - 99 };
  expect(checkInvariants(out, config)).toEqual([expect.stringContaining('h-first 之后余额')]);
  return out;
}

/** A＝合法旧档，B＝较新反例档；返回两槽原文。 */
function seeded(): { storage: MemoryStorage; rawA: string; rawB: string } {
  const storage = new MemoryStorage();
  seedStorage(storage, good());
  const sm = saveManager(storage);
  sm.load();
  expect(sm.save(crafted(), { writerId: 'seed', writerGeneration: 1 }).outcome).toBe('committed');
  return { storage, rawA: storage.peek(SAVE_KEYS.slotA)!, rawB: storage.peek(SAVE_KEYS.slotB)! };
}

const corruptKeys = (storage: MemoryStorage): string[] => storage.keys().filter(isCorruptKey);
const slotsOf = (storage: MemoryStorage) => ({ A: storage.peek(SAVE_KEYS.slotA), B: storage.peek(SAVE_KEYS.slotB) });

/** 只让新损坏备份键出故障，槽与 head 照常写入。 */
function faultCorrupt(storage: MemoryStorage, fault: WriteFault): void {
  storage.onWrite = (key) => (isCorruptKey(key) ? fault : 'ok');
}

describe('#121 S3 损坏备份失败时的原文保护 [Game＋MemoryStorage 故障注入]', () => {
  it('前置：故障只作用于损坏备份键，槽键仍可写', () => {
    const { storage } = seeded();
    faultCorrupt(storage, 'fail');
    expect(storage.write(`${SAVE_KEYS.corruptPrefix}probe`, 'x')).toMatchObject({ ok: false });
    expect(storage.write('fmo:v1:probe', 'x')).toEqual({ ok: true });
    storage.remove('fmo:v1:probe');
  });

  it('损坏备份写失败：不认领、不写槽，两槽原文不变；命令／导入／新开被挡，两槽原文可导出', async () => {
    const { storage, rawA, rawB } = seeded();
    faultCorrupt(storage, 'fail');
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-fail', assertInvariants: false });
    await a.start();
    const st = a.status();
    expect(st.mode).toBe('migration-backup-failed');
    expect(st.corruptBackupKey).toBeNull();
    expect(st.notices).toContain('backup-slot-used');
    expect(st.fruitMigrationUnsaved).toBe(false);
    expect(st.lastError).toContain('损坏槽原文');
    expect(st.slots!.map((s) => [s.slot, s.failure])).toEqual([['A', null], ['B', 'invariants']]);
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });
    expect(a.getState()!.wallet.cash).toBe(500);
    expect(a.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 1 })).toMatchObject({ ok: false, reason: 'E_MIGRATION_HELD' });
    expect(a.startNewGame({ confirmed: true })).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(a.importSave(saveManager(new MemoryStorage()).exportText(good(), { writerId: 'x', writerGeneration: 1 }))).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(JSON.parse(a.exportRaw())).toMatchObject({ kind: 'fmo-raw', slotA: rawA, slotB: rawB });
    a.close();
    await settle();
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });
  });

  it('故障持续时重试仍不写槽；故障解除后重试：备份确认含坏槽原文，随后才认领写入', async () => {
    const { storage, rawA, rawB } = seeded();
    faultCorrupt(storage, 'fail');
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-retry', assertInvariants: false });
    await a.start();
    expect(a.retryMigrationBackup().mode).toBe('migration-backup-failed');
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });

    storage.onWrite = null;
    const st = a.retryMigrationBackup();
    expect(st.mode).toBe('writer');
    expect(st.corruptBackupKey).not.toBeNull();
    expect(storage.peek(st.corruptBackupKey!)).toContain(JSON.stringify(rawB));
    expect(a.exportCorruptBackup()).toContain(JSON.stringify(rawB));
    // 认领写入另一槽（原坏槽 B），原文已另有确认备份。
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(rawA);
    expect(storage.peek(SAVE_KEYS.slotB)).not.toBe(rawB);
    a.close();
  });

  it('故障解除后重新加载（新页）同样恢复为写者，不永久锁死', async () => {
    const { storage, rawB } = seeded();
    const locks = new MockLockManager();
    faultCorrupt(storage, 'fail');
    const a = makeTab({ storage, locks, tabId: 's3-reload-a', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('migration-backup-failed');
    a.close();
    await settle();
    storage.onWrite = null;
    const b = makeTab({ storage, locks, tabId: 's3-reload-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('writer');
    expect(storage.peek(b.status().corruptBackupKey!)).toContain(JSON.stringify(rawB));
    b.close();
  });

  it('只读页接管：故障中接管同样不认领；解除后重试成为写者', async () => {
    const { storage, rawA, rawB } = seeded();
    const locks = new MockLockManager();
    faultCorrupt(storage, 'fail');
    const a = makeTab({ storage, locks, tabId: 's3-take-a', assertInvariants: false });
    await a.start();
    const b = makeTab({ storage, locks, tabId: 's3-take-b', assertInvariants: false });
    await b.start();
    expect(b.status().mode).toBe('readonly');
    a.close();
    await settle();
    expect(await b.requestTakeover()).toBe('acquired');
    expect(b.status().mode).toBe('migration-backup-failed');
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });
    storage.onWrite = null;
    expect(b.retryMigrationBackup().mode).toBe('writer');
    b.close();
  });

  it('备份写入结果未知（抛错但已落盘）：本次不认领；重试时复用已落盘的同一原文备份并认领', async () => {
    const { storage, rawA, rawB } = seeded();
    faultCorrupt(storage, 'throw-after-write');
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-unknown', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('migration-backup-failed');
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });
    const landed = corruptKeys(storage);
    expect(landed).toHaveLength(1);
    // 故障仍在：不再新写，复用能读出且原文一致的备份。
    const st = a.retryMigrationBackup();
    expect(st.mode).toBe('writer');
    expect(st.corruptBackupKey).toBe(landed[0]);
    expect(storage.peek(landed[0]!)).toContain(JSON.stringify(rawB));
    a.close();
  });

  it('备份写后回读不一致：不认领，且不因未确认的新键淘汰已有损坏备份', async () => {
    const { storage, rawA, rawB } = seeded();
    // 已满 3 份无关的旧损坏备份。
    for (const n of [1, 2, 3]) storage.put(`${SAVE_KEYS.corruptPrefix}${n}`, JSON.stringify({ kind: 'fmo-corrupt', at: n, head: null, slots: [] }));
    storage.onRead = (key, stored) => (isCorruptKey(key) && !/:[123]$/.test(key) ? 'garbled' : stored);
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-readback', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('migration-backup-failed');
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });
    for (const n of [1, 2, 3]) expect(storage.peek(`${SAVE_KEYS.corruptPrefix}${n}`)).not.toBeNull();
    a.close();
  });

  it('列举备份键失败：加载不抛错，按备份未确认处理', async () => {
    const { storage, rawA, rawB } = seeded();
    storage.keys = () => {
      throw new Error('keys unavailable');
    };
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-keys', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('migration-backup-failed');
    expect(slotsOf(storage)).toEqual({ A: rawA, B: rawB });
    a.close();
  });

  it('双槽都坏且备份失败：沿用恢复模式，不认领不写槽', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{"broken":');
    storage.put(SAVE_KEYS.slotB, 'not json');
    faultCorrupt(storage, 'fail');
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-both', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('recovery');
    expect(a.status().corruptBackupKey).toBeNull();
    expect(slotsOf(storage)).toEqual({ A: '{"broken":', B: 'not json' });
    a.close();
  });

  it('没有坏槽时损坏备份键故障不影响：正常认领为写者（区分“无坏槽”与“备份失败”）', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, good());
    faultCorrupt(storage, 'fail');
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-none', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('writer');
    expect(a.status().notices).not.toContain('backup-slot-used');
    a.close();
  });

  it('备份成功：照常回落合法槽成为写者，坏槽原文在确认的损坏备份中', async () => {
    const { storage, rawB } = seeded();
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 's3-ok', assertInvariants: false });
    await a.start();
    expect(a.status().mode).toBe('writer');
    expect(a.status().notices).toContain('backup-slot-used');
    expect(storage.peek(a.status().corruptBackupKey!)).toContain(JSON.stringify(rawB));
    a.close();
  });
});
