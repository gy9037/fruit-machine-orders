// L5 存档：信封／校验和／双槽提交协议／加载选择／损坏恢复／版本与迁移／写入失败（AC-043、AC-045—AC-047；06-tech §8）。
import { describe, expect, it, vi } from 'vitest';
import { checkInvariants, SCHEMA_VERSION } from '../src/domain';
import type { GameState } from '../src/domain';
import { fnv1a32 } from '../src/persistence/checksum';
import { SAVE_KEYS, decodeEnvelope, readHeader } from '../src/persistence/envelope';
import type { SaveEnvelope } from '../src/persistence/envelope';
import { MIGRATIONS, migratePayload } from '../src/persistence/migrations';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { legacyConfig, newState, sampleConfig } from './helpers';
import { publicOrderDriver as driver } from './t4-helpers';
import { saveManager, wall } from './t5-helpers';

const config = sampleConfig();
const W1 = { writerId: 'tab-1', writerGeneration: 1 };

/** 含开奖记录、尾数、履约中订单（冻结）与揭晓中箱子的状态。 */
function richState(): GameState {
  const d = driver(config);
  d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
  // #120 机台分账：先投 2 币（基础每分 1 币）换 2 分，开奖从机台扣分。
  d.ok({ type: 'InsertCoins', amountMinor: 200 });
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
  d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
  d.advance(2500);
  return d.s();
}

function envOf(storage: MemoryStorage, key: string): SaveEnvelope {
  return JSON.parse(storage.peek(key)!) as SaveEnvelope;
}

/** 改写 payload 并重算校验和（模拟结构正确但内容异常的存档）。 */
function rewrite(storage: MemoryStorage, key: string, mutate: (payload: Record<string, unknown>, env: SaveEnvelope) => void): void {
  const env = envOf(storage, key);
  const payload = JSON.parse(env.payload) as Record<string, unknown>;
  mutate(payload, env);
  env.payload = JSON.stringify(payload);
  env.checksum = fnv1a32(env.payload);
  storage.put(key, JSON.stringify(env));
}

describe('校验和与信封', () => {
  it('FNV-1a 32 已知值', () => {
    expect(fnv1a32('')).toBe('811c9dc5');
    expect(fnv1a32('a')).toBe('e40c292c');
    expect(fnv1a32('foobar')).toBe('bf9cf968');
  });

  it('信封包含规定字段，checksum 覆盖 payload', () => {
    const storage = new MemoryStorage();
    const s = newState();
    saveManager(storage).save(s, W1);
    const env = envOf(storage, SAVE_KEYS.slotA);
    expect(Object.keys(env).sort()).toEqual(
      ['checksum', 'configId', 'format', 'gameVersion', 'payload', 'savedAt', 'schemaVersion', 'seq', 'writerGeneration', 'writerId'].sort(),
    );
    expect(env).toMatchObject({ format: 'fmo-save', schemaVersion: SCHEMA_VERSION, configId: config.key, seq: 1, savedAt: wall(), writerId: 'tab-1', writerGeneration: 1 });
    expect(env.checksum).toBe(fnv1a32(env.payload));
  });

  it('只使用 fmo:v1 键，不写旧心跳锁键', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), W1);
    sm.save(newState(), W1);
    expect(storage.keys().sort()).toEqual([SAVE_KEYS.head, SAVE_KEYS.slotA, SAVE_KEYS.slotB].sort());
  });
});

describe('AC-043 正常存档重进', () => {
  it('复杂状态保存后加载深等，序列化往返无损、引用完整', () => {
    const storage = new MemoryStorage();
    const s = richState();
    expect(s.boxes?.status).toBe('revealing');
    expect(s.orders.active).toHaveLength(1);
    expect(saveManager(storage).save(s, W1)).toMatchObject({ outcome: 'committed', slot: 'A', seq: 1 });
    const loaded = saveManager(storage).load();
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    expect(loaded.state).toEqual(s);
    expect(loaded.notices).toEqual([]);
    expect(checkInvariants(loaded.state, config)).toEqual([]);
  });

  it('双槽交替写入，head 指向最新；加载选最大保存序号', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    const a = newState();
    const b = { ...a, seq: 1, lastCommandSeq: 1 };
    expect(sm.save(a, W1)).toMatchObject({ slot: 'A', seq: 1 });
    expect(sm.save(b, W1)).toMatchObject({ slot: 'B', seq: 2 });
    expect(JSON.parse(storage.peek(SAVE_KEYS.head)!)).toEqual({ slot: 'B', seq: 2 });
    expect(sm.save(a, W1)).toMatchObject({ slot: 'A', seq: 3 });
    const loaded = saveManager(storage).load();
    expect(loaded).toMatchObject({ kind: 'ok', slot: 'A', seq: 3 });
  });

  it('空存储 → empty', () => {
    expect(saveManager(new MemoryStorage()).load()).toEqual({ kind: 'empty' });
  });
});

describe('AC-045 单槽损坏与 head 陈旧', () => {
  function twoSaves(): { storage: MemoryStorage; older: GameState; newer: GameState } {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    const older = newState();
    const newer = richState();
    sm.save(older, W1);
    sm.save(newer, W1);
    return { storage, older, newer };
  }

  it('最新槽校验和坏：用另一槽、提示可能损失最近一次保存、原文备份且不拼接资产', () => {
    const { storage, older } = twoSaves();
    const original = storage.peek(SAVE_KEYS.slotB)!;
    const env = envOf(storage, SAVE_KEYS.slotB);
    env.payload = env.payload.replace('"cash":', '"cash":1');
    storage.put(SAVE_KEYS.slotB, JSON.stringify(env));
    const broken = storage.peek(SAVE_KEYS.slotB)!;

    const loaded = saveManager(storage).load();
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    expect(loaded.slot).toBe('A');
    expect(loaded.state).toEqual(older);
    expect(loaded.notices).toContain('backup-slot-used');
    expect(loaded.slots.find((s) => s.slot === 'B')?.failure).toBe('checksum');
    // 原文证据：坏槽未被改动，并另存 corrupt 备份。
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(broken);
    expect(broken).not.toBe(original);
    const backup = JSON.parse(storage.peek(loaded.corruptBackupKey!)!) as { slots: Array<{ slot: string; raw: string }> };
    expect(backup.slots.find((s) => s.slot === 'B')?.raw).toBe(broken);
  });

  it('最新槽被截断（JSON 不完整）同样回退', () => {
    const { storage, older } = twoSaves();
    storage.put(SAVE_KEYS.slotB, storage.peek(SAVE_KEYS.slotB)!.slice(0, 200));
    const loaded = saveManager(storage).load();
    expect(loaded).toMatchObject({ kind: 'ok', slot: 'A', notices: ['backup-slot-used'] });
    if (loaded.kind === 'ok') expect(loaded.state).toEqual(older);
  });

  it('head 陈旧：仍选最新有效槽，仅提示', () => {
    const { storage, newer } = twoSaves();
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: 1 }));
    const loaded = saveManager(storage).load();
    expect(loaded).toMatchObject({ kind: 'ok', slot: 'B', notices: ['head-stale'] });
    if (loaded.kind === 'ok') expect(loaded.state).toEqual(newer);
  });

  it('head 损坏或缺失不影响加载', () => {
    const { storage } = twoSaves();
    storage.put(SAVE_KEYS.head, '{oops');
    expect(saveManager(storage).load()).toMatchObject({ kind: 'ok', slot: 'B' });
    storage.remove(SAVE_KEYS.head);
    expect(saveManager(storage).load()).toMatchObject({ kind: 'ok', slot: 'B' });
  });

  it('回退后下一次保存写入坏槽位置，但原文已在 corrupt 备份中', () => {
    const { storage } = twoSaves();
    storage.put(SAVE_KEYS.slotB, 'garbage');
    const sm = saveManager(storage);
    const loaded = sm.load();
    expect(loaded).toMatchObject({ kind: 'ok', slot: 'A' });
    expect(sm.save(newState(), W1)).toMatchObject({ outcome: 'committed', slot: 'B' });
    const backups = storage.keys().filter((k) => k.startsWith(SAVE_KEYS.corruptPrefix));
    expect(backups).toHaveLength(1);
    expect(storage.peek(backups[0]!)).toContain('garbage');
  });
});

describe('AC-046 双槽／版本异常', () => {
  it('两槽都坏：进入恢复，不清档、不新开，原文备份；重复加载不重复备份', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), W1);
    sm.save(newState(), W1);
    storage.put(SAVE_KEYS.slotA, 'not json');
    storage.put(SAVE_KEYS.slotB, '{"format":"fmo-save"}');
    const loaded = saveManager(storage).load();
    expect(loaded.kind).toBe('corrupt');
    if (loaded.kind !== 'corrupt') return;
    expect(loaded.slots.map((s) => s.failure)).toEqual(['parse', 'format']);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe('not json');
    expect(storage.peek(SAVE_KEYS.slotB)).toBe('{"format":"fmo-save"}');
    expect(storage.peek(loaded.corruptBackupKey!)).toContain('not json');
    saveManager(storage).load();
    saveManager(storage).load();
    expect(storage.keys().filter((k) => k.startsWith(SAVE_KEYS.corruptPrefix))).toHaveLength(1);
  });

  it('corrupt 备份最多保留 3 份（删除最旧）', () => {
    const storage = new MemoryStorage();
    let t = 1000;
    const sm = new SaveManager({ storage, config, gameVersion: 'test', now: () => t++ });
    for (let i = 0; i < 5; i++) {
      storage.put(SAVE_KEYS.slotA, `bad-${i}`);
      sm.load();
    }
    const keys = storage.keys().filter((k) => k.startsWith(SAVE_KEYS.corruptPrefix));
    expect(keys).toHaveLength(3);
    expect(keys.map((k) => storage.peek(k)).join()).not.toContain('bad-0');
    expect(keys.map((k) => storage.peek(k)).join()).toContain('bad-4');
  });

  it('高版本存档拒载且不覆盖（即使另一槽有效）', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), W1);
    sm.save(newState(), W1);
    rewrite(storage, SAVE_KEYS.slotB, (p, env) => {
      p.schemaVersion = SCHEMA_VERSION + 1;
      env.schemaVersion = SCHEMA_VERSION + 1;
    });
    const before = storage.peek(SAVE_KEYS.slotB);
    const loaded = saveManager(storage).load();
    expect(loaded.kind).toBe('too-new');
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(before);
    expect(storage.keys().some((k) => k.startsWith(SAVE_KEYS.corruptPrefix))).toBe(false);
  });

  it.each<[string, (p: Record<string, unknown>, env: SaveEnvelope) => void, string]>([
    ['缺顶层字段', (p) => delete p.timers, 'shape'],
    ['缺嵌套字段', (p) => delete (p.stats as Record<string, unknown>).recoveryClaims, 'shape'],
    ['多出未知字段', (p) => ((p.wallet as Record<string, unknown>).debt = 0), 'shape'],
    ['字段类型错误', (p) => ((p.wallet as Record<string, unknown>).cash = '8000'), 'shape'],
    ['资金不守恒', (p) => ((p.wallet as Record<string, unknown>).cash = 99999), 'invariants'],
    ['A 模式出现欠款', (p) => ((p.wallet as Record<string, unknown>).recoveryOutstanding = 100), 'invariants'],
    ['失效 defId', (p) => {
      const inv = p.inventory as { items: Record<string, unknown> };
      inv.items.it_000001 = { id: 'it_000001', defId: 'mystery', kind: 'junk', quality: 'gray', location: 'warehouse', slot: null, source: { kind: 'box', boxId: 'bx_000000' }, upgrade: null };
      (p.counters as Record<string, number>).item = 1;
    }, 'invariants'],
    ['配置不一致', (p, env) => {
      p.configId = 'm1@old';
      env.configId = 'm1@old';
    }, 'config'],
    ['payload 与信封版本不一致', (p) => (p.schemaVersion = 0), 'format'],
  ])('%s → %s，不加载', (_n, mutate, failure) => {
    const storage = new MemoryStorage();
    saveManager(storage).save(newState(), W1);
    rewrite(storage, SAVE_KEYS.slotA, mutate);
    const loaded = saveManager(storage).load();
    expect(loaded.kind).toBe('corrupt');
    if (loaded.kind === 'corrupt') expect(loaded.slots[0]?.failure).toBe(failure);
  });

  it('坏 checksum → checksum 失败', () => {
    const storage = new MemoryStorage();
    saveManager(storage).save(newState(), W1);
    const env = envOf(storage, SAVE_KEYS.slotA);
    env.checksum = '00000000';
    expect(decodeEnvelope(JSON.stringify(env), { config })).toMatchObject({ ok: false, failure: 'checksum' });
  });
});

describe('迁移框架与 v1 样本', () => {
  // v1 样本属于旧配置 m1@m1-economy-1：这里只验证结构迁移链，按旧配置解码；跨配置四果迁移见 fruit-basket-103.test.ts。
  it('v1 样本存档可加载并通过不变量', () => {
    const legacy = legacyConfig();
    const decoded = decodeEnvelope(JSON.stringify(fixtureV1), { config: legacy });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.migratedFrom).toBe(1);
    expect(decoded.configMigratedFrom).toBeNull();
    expect(checkInvariants(decoded.state, legacy)).toEqual([]);
    expect(decoded.state.machine.pendingSpin).not.toBeNull();
    expect(decoded.state.boxes).toBeNull();
  });

  it('按版本顺序在副本上执行迁移，标记 migrated', () => {
    const storage = new MemoryStorage();
    saveManager(storage).save(newState(), W1);
    storage.put(SAVE_KEYS.slotA, JSON.stringify(fixtureV1));
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: fixtureV1.seq }));
    const step1 = vi.fn(MIGRATIONS[1]!);
    const step2 = vi.fn(MIGRATIONS[2]!);
    const step3 = vi.fn(MIGRATIONS[3]!);
    const step4 = vi.fn(MIGRATIONS[4]!);
    const step5 = vi.fn(MIGRATIONS[5]!);
    const step6 = vi.fn(MIGRATIONS[6]!);
    const step7 = vi.fn(MIGRATIONS[7]!);
    const step8 = vi.fn(MIGRATIONS[8]!);
    const step9 = vi.fn(MIGRATIONS[9]!);
    const step14 = vi.fn(MIGRATIONS[14]!);
    const step15 = vi.fn(MIGRATIONS[15]!);
    const step16 = vi.fn(MIGRATIONS[16]!);
    const step17 = vi.fn(MIGRATIONS[17]!);
    const sm = new SaveManager({ storage, config: legacyConfig(), gameVersion: 'test', now: wall, currentVersion: 18, migrations: { 1: step1, 2: step2, 3: step3, 4: step4, 5: step5, 6: step6, 7: step7, 8: step8, 9: step9, 10: vi.fn(MIGRATIONS[10]!), 11: vi.fn(MIGRATIONS[11]!), 12: vi.fn(MIGRATIONS[12]!), 13: vi.fn(MIGRATIONS[13]!), 14: step14, 15: step15, 16: step16, 17: step17 } });
    const loaded = sm.load();
    expect(step1).toHaveBeenCalledTimes(1);
    expect(step2).toHaveBeenCalledTimes(1);
    expect(step3).toHaveBeenCalledTimes(1);
    expect(step4).toHaveBeenCalledTimes(1);
    expect(step5).toHaveBeenCalledTimes(1);
    expect(step6).toHaveBeenCalledTimes(1);
    expect(loaded).toMatchObject({ kind: 'ok', notices: ['migrated'] });
    expect(step7).toHaveBeenCalledTimes(1);
    expect(step8).toHaveBeenCalledTimes(1);
    expect(step9).toHaveBeenCalledTimes(1);
    expect(step14).toHaveBeenCalledTimes(1);
    expect(step15).toHaveBeenCalledTimes(1);
    expect(step16).toHaveBeenCalledTimes(1);
    expect(step17).toHaveBeenCalledTimes(1);
    if (loaded.kind === 'ok') expect(loaded.state.schemaVersion).toBe(18);
  });

  it('缺少迁移步骤或迁移抛错：失败并保留原档', () => {
    const storage = new MemoryStorage();
    saveManager(storage).save(newState(), W1);
    storage.put(SAVE_KEYS.slotA, JSON.stringify(fixtureV1));
    const before = storage.peek(SAVE_KEYS.slotA);
    const missing = new SaveManager({ storage, config, gameVersion: 'test', now: wall, currentVersion: 3, migrations: { 1: (r) => ({ ...(r as object), schemaVersion: 2 }) } });
    expect(missing.load()).toMatchObject({ kind: 'corrupt', slots: [{ failure: 'migration' }, { failure: 'empty' }] });
    const throwing = new SaveManager({ storage, config, gameVersion: 'test', now: wall, currentVersion: 2, migrations: { 1: () => { throw new Error('boom'); } } });
    expect(throwing.load()).toMatchObject({ kind: 'corrupt', slots: [{ failure: 'migration' }, { failure: 'empty' }] });
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(before);
  });

  it('migratePayload 不修改输入；拒绝降级与非法版本', () => {
    const raw = { schemaVersion: 1, x: 1 };
    const r = migratePayload(raw, 1, 2, { 1: (v) => Object.assign(v as object, { schemaVersion: 2, x: 2 }) });
    expect(r).toMatchObject({ ok: true, value: { schemaVersion: 2, x: 2 }, steps: 1 });
    expect(raw).toEqual({ schemaVersion: 1, x: 1 });
    expect(migratePayload(raw, 3, 2)).toMatchObject({ ok: false });
    expect(migratePayload(raw, 0, 1)).toMatchObject({ ok: false });
  });

  it('readHeader 先于校验和识别高版本', () => {
    expect(readHeader(JSON.stringify({ format: 'fmo-save', schemaVersion: 19 }))).toMatchObject({ ok: false, failure: 'too-new' });
  });
});

describe('AC-047 保存失败', () => {
  function seeded(): { storage: MemoryStorage; sm: SaveManager; first: GameState } {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    const first = newState();
    expect(sm.save(first, W1).outcome).toBe('committed');
    return { storage, sm, first };
  }
  const next = (s: GameState): GameState => ({ ...s, seq: s.seq + 1, lastCommandSeq: s.lastCommandSeq + 1 });

  it('目标槽写入失败：rejected，旧档仍是最新', () => {
    const { storage, sm, first } = seeded();
    storage.onWrite = (key) => (key === SAVE_KEYS.slotB ? 'fail' : 'ok');
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'rejected', reason: 'write-failed' });
    storage.onWrite = null;
    const loaded = saveManager(storage).load();
    if (loaded.kind === 'ok') expect(loaded.state).toEqual(first);
    // 失败不推进槽位：重试仍写 B。
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'committed', slot: 'B' });
  });

  it('目标槽成功、head 失败：committed，不回滚，只警告', () => {
    const { storage, sm, first } = seeded();
    storage.onWrite = (key) => (key === SAVE_KEYS.head ? 'throw' : 'ok');
    const r = sm.save(next(first), W1);
    expect(r).toMatchObject({ outcome: 'committed', slot: 'B' });
    if (r.outcome === 'committed') expect(r.headWarning).toBeTruthy();
    storage.onWrite = null;
    expect(saveManager(storage).load()).toMatchObject({ kind: 'ok', slot: 'B', notices: ['head-stale'] });
  });

  it('写入抛错但回读到完整新信封：视为已提交', () => {
    const { storage, sm, first } = seeded();
    storage.onWrite = (key) => (key === SAVE_KEYS.slotB ? 'throw-after-write' : 'ok');
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'committed', slot: 'B' });
  });

  it('写入抛错且回读仍是旧内容：rejected', () => {
    const { storage, sm, first } = seeded();
    storage.onWrite = (key) => (key === SAVE_KEYS.slotB ? 'throw' : 'ok');
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'rejected', reason: 'write-failed' });
  });

  it('写入后回读失败：unknown（只读核对，不回滚、不重试）', () => {
    const { storage, sm, first } = seeded();
    storage.onRead = (key, stored) => {
      if (key === SAVE_KEYS.slotB && stored !== null) throw new Error('read blocked');
      return stored;
    };
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'unknown' });
  });

  it('回读内容与写入不一致：rejected readback-mismatch', () => {
    const { storage, sm, first } = seeded();
    storage.onRead = (key, stored) => (key === SAVE_KEYS.slotB && stored !== null ? stored.slice(0, -5) : stored);
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'rejected', reason: 'readback-mismatch' });
  });

  it('保存前读取失败：rejected read-failed，未写任何键', () => {
    const { storage, sm, first } = seeded();
    const writes = storage.writes;
    storage.onRead = () => {
      throw new Error('storage gone');
    };
    expect(sm.save(next(first), W1)).toMatchObject({ outcome: 'rejected', reason: 'read-failed' });
    expect(storage.writes).toBe(writes);
  });

  it('加载时读取抛错：unreadable', () => {
    const { storage } = seeded();
    storage.onRead = () => {
      throw new Error('denied');
    };
    expect(saveManager(storage).load()).toMatchObject({ kind: 'unreadable' });
  });
});

describe('写者代次', () => {
  it('更新代次写入后，旧代次提交被拒且不覆盖', () => {
    const storage = new MemoryStorage();
    const old = saveManager(storage);
    old.save(newState(), W1);
    const fresh = saveManager(storage);
    fresh.load();
    const W2 = { writerId: 'tab-2', writerGeneration: 2 };
    expect(fresh.save(richState(), W2).outcome).toBe('committed');
    const snapshot = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    expect(old.save(newState(), W1)).toMatchObject({ outcome: 'rejected', reason: 'stale-writer' });
    expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(snapshot);
  });

  it('同代次的其他写者也被拒', () => {
    const storage = new MemoryStorage();
    saveManager(storage).save(newState(), W1);
    expect(saveManager(storage).save(newState(), { writerId: 'other', writerGeneration: 1 })).toMatchObject({ reason: 'stale-writer' });
  });

  it('load 返回两槽最大代次', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), { writerId: 'a', writerGeneration: 3 });
    sm.save(newState(), { writerId: 'b', writerGeneration: 7 });
    expect(saveManager(storage).load()).toMatchObject({ kind: 'ok', maxGeneration: 7 });
  });
});

describe('导出／导入校验', () => {
  it('导出文本经同一校验得到相同状态', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    const s = richState();
    const text = sm.exportText(s, W1);
    const decoded = sm.validate(text);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.state).toEqual(s);
    expect(storage.keys()).toEqual([]);
  });

  it('导入前备份包含当前两槽原文', () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), W1);
    const backup = sm.backupCurrent();
    expect(backup.key).toMatch(/^fmo:v1:backup:/);
    expect(JSON.parse(backup.text)).toMatchObject({ kind: 'fmo-backup', slotA: storage.peek(SAVE_KEYS.slotA), slotB: null });
  });
});

describe('设置与存档分键', () => {
  it('settings 独立读写；缺失或无效字段回落默认值', async () => {
    const { DEFAULT_SETTINGS, loadSettings, saveSettings } = await import('../src/persistence/settings');
    const storage = new MemoryStorage();
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(storage, { volume: 30, muted: true, reducedMotion: true })).toBe(true);
    expect(loadSettings(storage)).toEqual({ volume: 30, muted: true, reducedMotion: true });
    storage.put(SAVE_KEYS.settings, JSON.stringify({ volume: 500, muted: 'yes' }));
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    storage.put(SAVE_KEYS.settings, '{bad');
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(saveManager(storage).load()).toEqual({ kind: 'empty' });
  });
});
