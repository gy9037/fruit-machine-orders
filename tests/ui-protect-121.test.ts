// @vitest-environment happy-dom
// #121 保护态与容量耗尽文案（真实渲染）：坏槽原文备份失败不叫迁移、原槽未覆盖不说“可能已覆盖”，
// 迁移前原档备份已确认保留时说明去向；真实迁移的保护态文案保留。容量耗尽提示“当前操作无法提交，可导出原档”。
import { describe, expect, it } from 'vitest';
import type { GameState, LedgerEntry } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { rejectText } from '../src/ui/format';
import { asV5Text, buildLegacy, seededStorage } from './fruit-103-helpers';
import { newState } from './helpers';
import { saveManager, seedStorage } from './t5-helpers';
import { mount } from './t6-helpers';
import type { Harness } from './t6-helpers';

const M = Number.MAX_SAFE_INTEGER;
const isCorruptKey = (key: string): boolean => key.startsWith(SAVE_KEYS.corruptPrefix);
const lastToast = (h: Harness): { kind: string; text: string } | undefined => (h.app as unknown as { ui: { toasts: Array<{ kind: string; text: string }> } }).ui.toasts.at(-1);

/** A＝合法旧档；B＝较新、账本前缀越界的 #121 反例（加载按 invariants 拒绝）。 */
function corruptNewer(): { storage: MemoryStorage; rawB: string } {
  const g = newState();
  const good: GameState = { ...g, wallet: { ...g.wallet, cash: 500 }, ledger: [], ledgerOpeningCash: 500 };
  const ledger: LedgerEntry[] = [
    { seq: 0, delta: 100, reason: 'sell_fruit', refId: 'h-first' },
    { seq: 0, delta: -1000, reason: 'bet', refId: 'h-second' },
    ...Array.from({ length: 498 }, (_, i): LedgerEntry => ({ seq: 0, delta: 0, reason: 'freeze', refId: `h-zero-${i}` })),
  ];
  const bad: GameState = { ...g, wallet: { ...g.wallet, cash: M - 999 }, ledger, ledgerOpeningCash: M - 99 };
  const storage = new MemoryStorage();
  seedStorage(storage, good);
  const sm = saveManager(storage);
  sm.load();
  expect(sm.save(bad, { writerId: 'seed', writerGeneration: 1 }).outcome).toBe('committed');
  return { storage, rawB: storage.peek(SAVE_KEYS.slotB)! };
}

describe('#121 坏槽原文备份失败保护态 [真实渲染]', () => {
  it('横幅、存档页状态／情况／加载说明与重试按钮都按坏槽表述，不叫迁移、不说可能已覆盖', async () => {
    const { storage, rawB } = corruptNewer();
    storage.onWrite = (key) => (isCorruptKey(key) ? 'fail' : 'ok');
    const h = await mount({ storage });
    expect(h.game.status()).toMatchObject({ mode: 'migration-backup-failed', fruitMigrationUnsaved: false, corruptBackupKey: null });
    const banner = h.text('[data-testid=banner-migration-backup-failed]');
    expect(banner).toContain('损坏槽原文备份失败，两个存档槽未改动');
    expect(banner).toContain('重试备份');
    expect(banner).not.toContain('迁移');
    const backup = h.text('[data-testid=banner-backup]');
    expect(backup).toContain('仍在原槽、未被覆盖');
    expect(backup).not.toContain('可能已被后续保存覆盖');

    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=save-mode]')).toBe('损坏槽原文备份失败，两个存档槽未改动');
    expect(h.text('[data-testid=save-situation]')).toContain('损坏槽原文仍在原槽');
    expect(h.text('[data-testid=save-slot-backup]')).toContain('仍在原槽、未被覆盖');
    expect(h.text('[data-testid=migration-backup-retry]')).toBe('重试备份');
    expect(h.text('[data-testid=recovery-mode]')).not.toContain('迁移');
    expect(h.root.querySelector('[data-testid=legacy-backup-none]')).toBeNull();
    expect(h.text()).not.toContain('可能已被后续保存覆盖');
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(rawB);

    // 故障仍在：重试结果如实说仍未成功、两槽未改动。
    h.click('[data-testid=migration-backup-retry]');
    expect(lastToast(h)).toMatchObject({ kind: 'error', text: expect.stringContaining('损坏槽原文备份仍未成功，两个存档槽未改动') });
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(rawB);

    // 故障解除：备份去向与恢复写入。
    storage.onWrite = null;
    h.click('[data-testid=migration-backup-retry]');
    expect(h.game.status().mode).toBe('writer');
    expect(lastToast(h)).toMatchObject({ kind: 'ok', text: '损坏的槽原文已另行备份，可在“恢复”页导出；本页已恢复写入' });
    expect(h.text('[data-testid=banner-backup]')).toContain('已另行备份');
    expect(h.root.querySelector('[data-testid=banner-migration-backup-failed]')).toBeNull();
  });

  it('迁移前原档备份已确认含坏槽原文：说明去向，不说未备份／可能已覆盖', async () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(asV5Text(b.state, 9), 'torn-slot-b');
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'B', seq: 10 }));
    storage.onWrite = (key) => (isCorruptKey(key) ? 'fail' : 'ok');
    const h = await mount({ storage });
    const st = h.game.status();
    expect(st).toMatchObject({ mode: 'writer', corruptBackupKey: null });
    expect(st.legacyBackupKey).not.toBeNull();
    expect(storage.peek(st.legacyBackupKey!)).toContain(JSON.stringify('torn-slot-b'));
    const backup = h.text('[data-testid=banner-backup]');
    expect(backup).toContain('已包含在迁移前原档备份中');
    expect(backup).not.toContain('未能另行备份');
    expect(backup).not.toContain('可能已被后续保存覆盖');
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=save-slot-backup]')).toContain('已包含在迁移前原档备份中');
  });
});

describe('#121 容量耗尽提示 [真实渲染]', () => {
  it('拒绝原因文字与存档页最近错误：当前操作无法提交，可导出原档；仍可导出存档', async () => {
    expect(rejectText('E_COUNTER_EXHAUSTED')).toBe('存档计数已达上限：当前操作无法提交，可导出原档');
    const s = newState();
    const state: GameState = { ...s, lastCommandSeq: M, ledger: [], ledgerOpeningCash: s.wallet.cash };
    const h = await mount({ state });
    expect(h.game.dispatch({ type: 'Noop' })).toMatchObject({ ok: false, reason: 'E_COUNTER_EXHAUSTED', recorded: false });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text()).toContain('当前操作无法提交，可导出原档');
    expect(h.root.querySelector('[data-action=export-save]')).not.toBeNull();
  });
});
