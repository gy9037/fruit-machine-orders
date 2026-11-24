import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkInvariants, firstRepairView, tutorialFacts } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { historicalInitialState, sampleConfig, SEED } from './helpers';
import { bought118, completed118, fresh118, ready118, repairDriver } from './first-repair-helpers';
import { driver } from './t4-helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();
const text = (state: GameState) => JSON.stringify(buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: '118-test', writer: { writerId: 'fixture', writerGeneration: 1 } }));
const decode = (s: GameState) => {
  const r = decodeEnvelope(text(s), { config });
  if (!r.ok) throw new Error(r.detail);
  expect(checkInvariants(r.state, config)).toEqual([]);
  return r.state;
};

describe('#118 permanent facts and schema9', () => {
  it('required and legacy exports use formal save envelope and remain independently importable', () => {
    const custody = bought118(); custody.ok({ type: 'SellLowPrice', itemIds: ['it_000002', 'it_000003', 'it_000004'] });
    const pending = ready118(); pending.ok({ type: 'StartCalibration' });
    const examples = { required: completed118().s(), 'required-new': fresh118(), custody: custody.s(), pending: pending.s(), legacy: historicalInitialState({ config, seed: SEED, sessionId: 'example-legacy', createdOn: '2026-10-26' }) };
    for (const [name, state] of Object.entries(examples)) {
      const raw = text(state);
      expect(decodeEnvelope(raw, { config })).toMatchObject({ ok: true, state });
      const dir = process.env.FIRST_REPAIR_EVIDENCE_DIR;
      if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${name}.json`), raw); }
    }
  });
  it.each(['fail', 'readback', 'quota'] as const)('schema-only migration backup %s preserves both slots before writer claim', async mode => {
    const old = historicalInitialState({ config, sessionId: 'backup118', seed: SEED });
    const raw = structuredClone(old) as unknown as Record<string, unknown>;
    raw.schemaVersion = 8; delete raw.firstRepair;
    if (raw.flags) delete (raw.flags as Record<string, unknown>).pointRuleMigration; // v11
    const original = text(raw as unknown as GameState);
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, original); storage.put(SAVE_KEYS.slotB, original);
    storage.onWrite = key => key.startsWith(SAVE_KEYS.backupPrefix) ? (mode === 'quota' ? 'throw' : mode === 'fail' ? 'fail' : 'ok') : 'ok';
    storage.onRead = (key, value) => { if (mode === 'readback' && key.startsWith(SAVE_KEYS.backupPrefix)) throw new Error('backup read'); return value; };
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: `backup-${mode}` }); await a.start();
    expect(a.status().mode).toBe('migration-backup-failed');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original); expect(storage.peek(SAVE_KEYS.slotB)).toBe(original);
    a.close();
  });
  it('every search checkpoint round-trips with exact same IDs, layout and progress', () => {
    const d = repairDriver(); decode(d.s()); d.ok({ type: 'BuyFirstRepairBox' });
    const original = structuredClone(d.s().boxes!);
    while (d.s().boxes) {
      const s = d.s(); expect(decode(s)).toEqual(s);
      expect(s.boxes!.entries).toEqual(original.entries);
      expect(s.boxes!.layout).toEqual(original.layout);
      d.ok({ type: 'Tick', deltaMs: 1000, online: true });
    }
    expect(decode(d.s())).toEqual(d.s());
    expect(d.send({ type: 'BuyFirstRepairBox' }).ok).toBe(false);
  });

  it('custody and completed grant outlive actual 500-entry ledger/command eviction', () => {
    const d = bought118();
    d.ok({ type: 'SellLowPrice', itemIds: ['it_000003', 'it_000004'] });
    expect(d.s().wallet.cash).toBe(15200);
    const receipts = firstRepairView(d.s()).parts.slice(1).map(p => p.reclaim!);
    for (let i = 0; i < 501; i++) d.ok({ type: 'GrantDailyIncome', date: `${2027 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}-01` });
    expect(d.s().ledger).toHaveLength(500); expect(d.s().processedCommands).toHaveLength(500);
    const reload = driver(config, decode(d.s()));
    const cash = reload.s().wallet.cash;
    for (const body of receipts) reload.ok(body);
    expect(reload.s().wallet.cash).toBe(cash - 8400);
    expect(reload.send({ type: 'BuyFirstRepairBox' }).ok).toBe(false);
    const done = completed118(); const ref = tutorialFacts(done.s()).calibrationRef!;
    for (let i = 0; i < 501; i++) done.ok({ type: 'GrantDailyIncome', date: `${2027 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}-01` });
    const again = driver(config, decode(done.s()));
    expect(again.send({ type: 'StartCalibration' }).ok).toBe(false);
    expect(again.send({ type: 'CompleteCalibration', calibrationId: ref }).ok).toBe(false);
    expect(again.s().inventory.fruits.apple).toBe(20);
  });

  it.each([false, true])('schema8 legacy firstUpgradeCompleted=%s preserves assets without granting or relocking', async upgraded => {
    const old = historicalInitialState({ config, sessionId: 'history', seed: SEED });
    old.flags.firstUpgradeCompleted = upgraded;
    const raw = structuredClone(old) as unknown as Record<string, unknown>;
    raw.schemaVersion = 8; delete raw.firstRepair;
    if (raw.flags) delete (raw.flags as Record<string, unknown>).pointRuleMigration; // v11
    const original = text(raw as unknown as GameState);
    const r = decodeEnvelope(original, { config });
    if (!r.ok) throw new Error(r.detail);
    expect(r.state.firstRepair).toMatchObject({ mode: 'legacy', fromSchema: 8 });
    expect(r.state.inventory).toEqual(old.inventory); expect(r.state.wallet).toEqual(old.wallet);
    expect(r.state.flags).toEqual(old.flags); expect(tutorialFacts(r.state).fruitLanded).toBe(false);
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, original);
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: 'migrate' }); await a.start();
    expect(a.status().mode).toBe('writer');
    expect(a.dispatch({ type: 'InsertCoins', amountMinor: 100 }).ok).toBe(true);
    expect(a.dispatch({ type: 'BuyFirstRepairBox' }).ok).toBe(false);
    expect(storage.keys().some(k => k.startsWith(SAVE_KEYS.backupPrefix) && JSON.parse(storage.peek(k)!).slotA === original)).toBe(true);
    a.close();
  });

  it.each(['missing', 'duplicate', 'wrong-price', 'wrong-box', 'fake-complete', 'future-ref', 'extra'] as const)('invalid required %s is rejected and original slot protected', async kind => {
    const d = bought118(); d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const s = structuredClone(d.s()); const f = s.firstRepair;
    if (f.mode !== 'required' || f.parts.power.holding.status !== 'custody') throw new Error('fixture');
    if (kind === 'missing') delete s.inventory.items.it_000003;
    if (kind === 'duplicate') s.inventory.items.it_000002 = structuredClone(f.parts.power.holding.receipt.item);
    if (kind === 'wrong-price') f.parts.power.holding.receipt.receivedMinor++;
    if (kind === 'wrong-box') f.parts.drive.origin!.source = { kind: 'box', boxId: 'bx_999999' };
    if (kind === 'fake-complete') (f as any).calibration = completed118().s().firstRepair.mode === 'required' ? (completed118().s().firstRepair as any).calibration : { status: 'not-started' };
    if (kind === 'future-ref') f.parts.power.holding.receipt.sale.seq = s.seq + 1;
    if (kind === 'extra') Object.assign(f, { bypass: true });
    const original = text(s);
    expect(decodeEnvelope(original, { config }).ok).toBe(false);
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, original);
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: `bad-${kind}` }); await a.start();
    expect(a.status().mode).not.toBe('writer'); expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);
    expect(saveManager(storage).validateImport(original).ok).toBe(false); a.close();
  });

  it('pending reload completes once, repeated import is whole snapshot recovery', async () => {
    const d = ready118(); d.ok({ type: 'StartCalibration' });
    expect(decode(d.s())).toEqual(d.s());
    const storage = new MemoryStorage(); seedStorage(storage, d.s()); const locks = new MockLockManager();
    for (let i = 0; i < 3; i++) {
      const a = makeTab({ storage, locks, tabId: `resume-${i}` }); await a.start();
      expect(a.getState()!.inventory.fruits.apple).toBe(20); expect(a.getState()!.wallet.cash).toBe(6700);
      expect(decode(a.getState()!)).toEqual(a.getState());
      a.close(); await settle();
    }
  });
});
