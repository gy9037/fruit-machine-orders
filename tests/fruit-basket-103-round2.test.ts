// @vitest-environment happy-dom
// #103 第二轮修复回归（round2 比对合同：P1-1 包导入未闭环＋3 项 P2）。证据分类：
// - [合法虚构前置档] 旧配置真实命令／固定落点进度降为旧程序 v5 格式；受影响客户记录为构造，须过旧配置校验；
// - [注入] MemoryStorage 按键写入／读取故障、MockLockManager；不代表真实浏览器配额或锁；
// - [happy-dom] 实际 App handler 与渲染；横幅几何由浏览器 QA 复验。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { affectedLegacyState, asV5Text, buildLegacy, seededStorage, snapshot } from './fruit-103-helpers';
import { newState, sampleConfig } from './helpers';
import { makeTab, MockLockManager, saveManager } from './t5-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();
const isBackupKey = (key: string): boolean => key.startsWith(SAVE_KEYS.backupPrefix);
const SLOT_KEYS: readonly string[] = [SAVE_KEYS.slotA, SAVE_KEYS.slotB];

/** 可正常加载的新规则档（指定保存序号与会话名）。 */
function validText(seq: number, sessionId = 'older-valid'): string {
  return JSON.stringify(buildEnvelope(newState(config, sessionId), { seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'other', writerGeneration: 1 } }));
}

type PackKind = 'fmo-raw' | 'fmo-backup' | 'fmo-corrupt';
function pack(kind: PackKind, slotA: string, slotB: string): string {
  if (kind === 'fmo-corrupt') {
    return JSON.stringify({ kind, at: 1, head: null, slots: [{ slot: 'A', failure: null, detail: null, raw: slotA }, { slot: 'B', failure: null, detail: null, raw: slotB }] });
  }
  return JSON.stringify({ kind, at: 1, slotA, slotB, head: null });
}

// ── R2-1 / P1-1 未闭环：包导入不得越过 paused 槽 ─────────────

describe('#103 第二轮 R2-1：备份／原文／损坏包内任一槽暂缓即整包拒绝 [合法虚构前置档]', () => {
  const affected9 = asV5Text(affectedLegacyState(), 9);
  const affected1 = asV5Text(affectedLegacyState(), 1);
  const cases: Array<[string, PackKind, string, string]> = [];
  for (const kind of ['fmo-raw', 'fmo-backup', 'fmo-corrupt'] as const) {
    cases.push([`${kind} 受影响较新在 A`, kind, affected9, validText(1)]);
    cases.push([`${kind} 受影响较新在 B`, kind, validText(1), affected9]);
    cases.push([`${kind} 受影响较旧在 A`, kind, affected1, validText(9)]);
    cases.push([`${kind} 受影响较旧在 B`, kind, validText(9), affected1]);
  }

  it.each(cases)('%s：validateImport 返回 paused，不回落到有效槽', (_name, kind, a, b) => {
    const decoded = saveManager(new MemoryStorage()).validateImport(pack(kind, a, b));
    expect(decoded).toMatchObject({ ok: false, failure: 'paused' });
    if (!decoded.ok) expect(decoded.detail).toContain('整包不导入');
  });

  it.each(['fmo-raw', 'fmo-backup', 'fmo-corrupt'] as const)('%s 正常会话：预检与提交一致拒绝，两槽／head／备份键零副作用', async (kind) => {
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: `n-${kind}` });
    await game.start();
    const before = snapshot(storage);
    const text = pack(kind, affected9, validText(1));
    expect(game.previewImport(text)).toMatchObject({ ok: false });
    expect(game.importSave(text)).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(snapshot(storage)).toEqual(before);
    expect(game.getState()!.sessionId).not.toBe('older-valid');
  });

  it('恢复会话（两槽损坏、持锁）：同样整包拒绝，不新写备份', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'rec' });
    await game.start();
    expect(game.status().mode).toBe('recovery');
    const before = snapshot(storage);
    const text = pack('fmo-backup', validText(1), affected9);
    expect(game.previewImport(text)).toMatchObject({ ok: false });
    expect(game.importSave(text)).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(snapshot(storage)).toEqual(before);
    expect(game.status().mode).toBe('recovery');
  });

  it('正常包（无暂缓槽）仍按现规则取最新有效槽导入', async () => {
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'ok' });
    await game.start();
    const r = game.importSave(pack('fmo-raw', validText(3, 'newer-valid'), validText(1)));
    expect(r).toMatchObject({ ok: true, outcome: 'committed' });
    expect(game.getState()!.sessionId).toBe('newer-valid');
    // 正常旧规则档包也照常迁移导入。
    expect(game.importSave(pack('fmo-backup', buildLegacy({ pending: false }).text, validText(1)))).toMatchObject({ ok: true });
    expect(game.getState()!.configId).toBe(config.key);
  });
});

// ── R2-2：普通备份与迁移备份的复用／可发现一致 ──────────────

describe('#103 第二轮 R2-2：迁移备份复用资格与列出条件一致 [合法虚构前置档＋注入]', () => {
  it('生产 backupCurrent 先生成普通备份 → 迁移另写带标记备份 → 刷新可列出、导出原文 → 沿三份轮换', async () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    const plain = saveManager(storage).backupCurrent();
    expect(plain.key).not.toBeNull();
    expect(JSON.parse(plain.text)).toMatchObject({ kind: 'fmo-backup', slotA: b.text });
    expect(JSON.parse(plain.text).reason).toBeUndefined();

    const first = makeTab({ storage, locks: new MockLockManager(), tabId: 'r1' });
    await first.start();
    expect(first.status().mode).toBe('writer');
    const key = first.status().legacyBackupKey!;
    expect(key).not.toBe(plain.key);
    expect(first.status().legacyBackups.map((x) => x.key)).toEqual([key]);
    first.close();

    const again = makeTab({ storage, locks: new MockLockManager(), tabId: 'r2' });
    await again.start();
    expect(again.status().legacyBackups.map((x) => x.key)).toEqual([key]);
    const exported = JSON.parse(again.exportLegacyBackup(key)!);
    expect(exported).toMatchObject({ kind: 'fmo-backup', reason: 'fruit-rules-migration', slotA: b.text, slotB: null });
    // 普通备份仍在，两者共用三份轮换。
    expect(storage.keys().filter(isBackupKey).sort()).toEqual([plain.key!, key].sort());
    const saved = again.exportSave()!;
    for (let i = 0; i < 3; i++) expect(again.importSave(saved)).toMatchObject({ ok: true });
    expect(storage.keys().filter(isBackupKey)).toHaveLength(3);
    expect(again.status().legacyBackups).toEqual([]);
  });

  it('已带标记且原文相同的备份才复用：刷新后列出同一键、不重复写', async () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    const s1 = saveManager(storage).load();
    if (s1.kind !== 'ok') throw new Error(s1.kind);
    const writesBefore = storage.writes;
    const s2 = saveManager(storage).load();
    if (s2.kind !== 'ok') throw new Error(s2.kind);
    expect(s2.legacyBackupKey).toBe(s1.legacyBackupKey);
    expect(storage.writes).toBe(writesBefore);
  });

  it('已有同原文普通备份但带标记备份写入失败：不当成保护完成，进入 migration-backup-failed，原槽不变', async () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    saveManager(storage).backupCurrent();
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const before = snapshot(storage);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'meta-fail' });
    await game.start();
    expect(game.status().mode).toBe('migration-backup-failed');
    expect(game.status().legacyBackups).toEqual([]);
    expect(snapshot(storage)).toEqual(before);
  });

  it('带标记备份写入“成功”但回读不一致：同样不认领写入', async () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    storage.onRead = (key, stored) => (isBackupKey(key) && stored !== null ? stored.replace('fruit-rules-migration', 'x') : stored);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'readback' });
    await game.start();
    expect(game.status().mode).toBe('migration-backup-failed');
    for (const k of SLOT_KEYS) expect(storage.peek(k)).toBe(k === SAVE_KEYS.slotA ? b.text : null);
  });
});

// ── R2-3：重试结果提示按真实落盘状态 ─────────────────────

describe('#103 第二轮 R2-3：migration-backup-retry 提示按实际 GameStatus [实际 handler＋注入]', () => {
  const toastText = (h: Awaited<ReturnType<typeof mount>>): string => h.app.ui.toasts.at(-1)?.text ?? '';
  const peach = (s: GameState): number => s.inventory.fruits.peach ?? 0;
  const completes = (s: GameState): number => s.processedCommands.filter((p) => p.type === 'CompleteSpin').length;

  async function heldMount(pending: boolean) {
    const b = buildLegacy({ pending });
    const storage = seededStorage(b.text);
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const h = await mount({ storage });
    expect(h.game.status().mode).toBe('migration-backup-failed');
    return { b, storage, h };
  }

  it('备份仍失败：说明备份未成功、两槽未改动（属实）', async () => {
    const { b, storage, h } = await heldMount(true);
    h.app.handle('migration-backup-retry', '');
    expect(toastText(h)).toContain('迁移前原档备份仍未成功，两个存档槽未改动');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
  });

  it('备份成功、认领写入失败：说明已备份、新规则存档尚未写入；槽确未提交', async () => {
    const { b, storage, h } = await heldMount(true);
    storage.onWrite = (key) => (SLOT_KEYS.includes(key) ? 'fail' : 'ok');
    h.app.handle('migration-backup-retry', '');
    expect(h.game.status()).toMatchObject({ mode: 'save-failed', fruitMigrationUnsaved: true });
    expect(toastText(h)).toContain('迁移前原档已备份；新规则存档写入失败，尚未写入');
    expect(toastText(h)).not.toContain('备份仍未成功');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    // 恢复后重试保存：pending 只补发一次。
    storage.onWrite = null;
    expect(h.game.retrySave().mode).toBe('writer');
    expect(peach(h.state())).toBe(1);
    expect(completes(h.state())).toBe(completes(b.state) + 1);
  });

  it('迁移已写入、补发开奖保存失败：说明新规则存档已写入、后续保存失败；不称原档未改；再重试不重复补发', async () => {
    const { b, storage, h } = await heldMount(true);
    let slotWrites = 0;
    storage.onWrite = (key) => (SLOT_KEYS.includes(key) && ++slotWrites > 1 ? 'fail' : 'ok');
    h.app.handle('migration-backup-retry', '');
    const st = h.game.status();
    expect(st).toMatchObject({ mode: 'save-failed', fruitMigrationUnsaved: false });
    expect(st.legacyBackups).toHaveLength(1);
    expect(toastText(h)).toContain('新规则存档已写入，但后续保存（如补发开奖）失败');
    expect(toastText(h)).not.toContain('未改动');
    expect(JSON.parse(storage.peek(SAVE_KEYS.slotB)!).schemaVersion).toBe(SCHEMA_VERSION);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    // 原档在备份中；资产：现金不变、pending 尚未补发。
    expect(JSON.parse(storage.peek(st.legacyBackups[0]!.key)!).slotA).toBe(b.text);
    expect(h.state().wallet.cash).toBe(b.state.wallet.cash);
    storage.onWrite = null;
    expect(h.game.retrySave().mode).toBe('writer');
    expect(h.game.retrySave().mode).toBe('writer');
    expect(peach(h.state())).toBe(1);
    expect(completes(h.state())).toBe(completes(b.state) + 1);
  });

  it('无 pending、备份成功：提示已写入', async () => {
    const { storage, h } = await heldMount(false);
    storage.onWrite = null;
    h.app.handle('migration-backup-retry', '');
    expect(h.game.status().mode).toBe('writer');
    expect(toastText(h)).toBe('迁移前原档已备份，已按四果、目录收购、机台分账、特殊积分与G-LUCK 特殊奖规则写入存档');
  });
});

// ── QA2 P2：双横幅不压住快捷导航 ─────────────────────────

describe('#103 第二轮 QA2-01：场景与快捷导航从横幅下沿开始 [CSS 规则＋happy-dom，几何由浏览器复验]', () => {
  it('.scene-viewport 顶部留出 --banner-h；只读＋迁移预览双横幅状态下快捷入口仍在且可用', async () => {
    const style = readFileSync(join(process.cwd(), 'src/ui/style.css'), 'utf8');
    expect(style).toMatch(/\.scene-viewport \{[^}]*padding-top: var\(--banner-h, 0px\);/);
    expect(style).toMatch(/\.drawer \{\s*position: fixed;\s*top: var\(--banner-h, 0px\);/);
    // 写者备份失败持锁 → 第二页只读预览：两条横幅同时存在。
    const storage = seededStorage(buildLegacy().text);
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const locks = new MockLockManager();
    const writer = makeTab({ storage, locks, tabId: 'held' });
    await writer.start();
    expect(writer.status().mode).toBe('migration-backup-failed');
    const h = await mount({ storage, locks });
    expect(h.game.status().mode).toBe('readonly');
    expect(h.root.querySelector('[data-testid=banner-readonly]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=banner-fruit-rules]')).not.toBeNull();
    const recovery = h.root.querySelector<HTMLButtonElement>('[data-testid=scene-quicknav] [data-arg=recovery]');
    expect(recovery).not.toBeNull();
    recovery!.click();
    expect(h.app.ui.page).toBe('recovery');
  });
});
