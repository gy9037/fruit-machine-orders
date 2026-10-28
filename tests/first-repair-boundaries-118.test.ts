import { describe, expect, it } from 'vitest';

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
import { checkInvariants, firstRepairView, tutorialFacts } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { fresh118, bought118, ready118, completed118, repairDriver } from './first-repair-helpers';
import { historicalInitialState, sampleConfig, SEED } from './helpers';
import { driver } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { makeTab, MockLockManager, saveManager, settle } from './t5-helpers';

const config = sampleConfig();
const text = (s: GameState) => JSON.stringify(buildEnvelope(s, { seq: 1, savedAt: 1, gameVersion: '118-test', writer: { writerId: 'fixture', writerGeneration: 1 } }));
const roundtrip = (s: GameState) => {
  const decoded = decodeEnvelope(text(s), { config });
  if (!decoded.ok) throw new Error(decoded.detail);
  expect(decoded.state).toEqual(s);
  return decoded.state;
};

describe('#118 permanent receipts and boundaries', () => {
  it('opening/revealing/last-entry checkpoints roundtrip without new instances or timing', () => {
    const d = repairDriver(); d.ok({ type: 'BuyFirstRepairBox' });
    const ids = d.s().boxes!.entries.map(e => e.itemId);
    roundtrip(d.s());
    while (d.s().boxes) {
      d.ok({ type: 'Tick', deltaMs: 1000, online: true });
      roundtrip(d.s()); d.reload();
    }
    expect(firstRepairView(d.s()).boxCompleted).toBe(true);
    expect(ids.every(id => d.s().inventory.items[id]?.location === 'warehouse')).toBe(true);
    expect(d.send({ type: 'BuyFirstRepairBox' }).ok).toBe(false);
  });
  it.each([{ num: 1, den: 1, value: 1600 }, { num: 11, den: 10, value: 1760 }, { num: 5, den: 4, value: 2000 }])('buyback $value locks actual price across rounds, no quota/deck reset', ratio => {
    const s = withBuybackRows(fresh118(), config, ['enclosed_switching_psu']);
    s.shop!.rows[0]!.factor = { num: ratio.num, den: ratio.den };
    s.shop!.rows[0]!.unitPrice = ratio.value;
    const d = driver(config, s);
    const item = structuredClone(s.inventory.items.it_000002);
    d.ok({ type: 'SellBuyback', itemIds: ['it_000002'], round: s.shop!.round });
    expect(d.s().wallet.cash).toBe(8000 + ratio.value);
    while (d.s().shop!.round === s.shop!.round) d.ok({ type: 'Tick', deltaMs: 10000, online: true });
    const shop = structuredClone(d.s().shop);
    roundtrip(d.s());
    d.ok(firstRepairView(d.s()).parts[0]!.reclaim!);
    expect(d.s().wallet.cash).toBe(8000);
    expect(d.s().shop).toEqual(shop);
    expect(d.s().inventory.items.it_000002).toEqual(item);
  });
  it('custody survives >500 ledger and command entries; no reissue after completed window eviction', () => {
    const d = bought118();
    d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const reclaim = firstRepairView(d.s()).parts[0]!.reclaim!;
    for (let i = 0; i < 505; i++) d.ok({ type: 'GrantDailyIncome', date: new Date(Date.UTC(2030, 0, 1 + i)).toISOString().slice(0, 10) });
    expect(d.s().ledger).toHaveLength(500);
    expect(d.s().processedCommands).toHaveLength(500);
    expect(d.s().ledger.some(e => e.refId === reclaim.saleRef)).toBe(false);
    roundtrip(d.s()); d.reload();
    const cash = d.s().wallet.cash;
    d.ok(reclaim); expect(d.s().wallet.cash).toBe(cash - 960);
    const c = completed118();
    for (let i = 0; i < 505; i++) c.ok({ type: 'GrantDailyIncome', date: new Date(Date.UTC(2030, 0, 1 + i)).toISOString().slice(0, 10) });
    roundtrip(c.s()); c.reload();
    expect(c.send({ type: 'BuyFirstRepairBox' }).ok).toBe(false);
    expect(c.send({ type: 'StartCalibration' }).ok).toBe(false);
    expect(c.send({ type: 'CompleteCalibration', calibrationId: tutorialFacts(c.s()).calibrationRef! }).ok).toBe(false);
    expect(c.s().inventory.fruits.apple).toBe(20);
  });
  it('duplicate sales, box originals, wrong order and ordinary lookalikes reject atomically', () => {
    const d = bought118();
    const before = structuredClone(d.s().inventory);
    expect(d.send({ type: 'SellLowPrice', itemIds: ['it_000002', 'it_000002'] }).ok).toBe(false);
    expect(d.send(firstRepairView(d.s()).parts[1]!.repair!).ok).toBe(false);
    expect(d.send({ type: 'RepairPart', role: 'power', itemId: 'it_000001' }).ok).toBe(false);
    expect(d.s().inventory).toEqual(before);
    d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const s = structuredClone(d.s()); s.wallet.cash = 0; s.ledgerOpeningCash = 0; s.ledger = [];
    const poor = driver(config, s);
    expect(poor.send(firstRepairView(s).parts[0]!.reclaim!).ok).toBe(false);
    expect(poor.s().inventory).toEqual(s.inventory);
  });
  it('counter/fruit capacity rejects whole transactions', () => {
    const s = fresh118(); s.counters.item = Number.MAX_SAFE_INTEGER;
    const d = driver(config, s);
    expect(d.send({ type: 'BuyFirstRepairBox' })).toMatchObject({ ok: false, reason: 'E_COUNTER_EXHAUSTED' });
    expect(d.s().wallet.cash).toBe(8000);
    const ready = structuredClone(ready118().s()); ready.inventory.fruits.apple = Number.MAX_SAFE_INTEGER - 19;
    const c = driver(config, ready);
    expect(c.send({ type: 'StartCalibration' }).ok).toBe(false);
    expect(c.s().machine.credit).toEqual(ready.machine.credit);
  });
});

describe('#118 strict migration and original text protection', () => {
  it.each([false, true])('schema8 keeps old rights=%s and assets; never awards calibration', async upgraded => {
    const old = historicalInitialState({ config, seed: SEED, sessionId: 'old118' });
    old.flags.firstUpgradeCompleted = upgraded;
    const raw = structuredClone(old) as unknown as Record<string, unknown>;
    delete raw.firstRepair; raw.schemaVersion = 8;
    if (isObj(raw.flags)) delete (raw.flags as Record<string, unknown>).pointRuleMigration; // v11
    const original = text(raw as unknown as GameState);
    const decoded = decodeEnvelope(original, { config });
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.firstRepair).toMatchObject({ mode: 'legacy', fromSchema: 8 });
    expect(decoded.state.inventory).toEqual(old.inventory);
    expect(decoded.state.flags).toEqual(old.flags);
    expect(tutorialFacts(decoded.state)).toMatchObject({ completed: false, fruitLanded: false });
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, original);
    const locks = new MockLockManager(); const a = makeTab({ storage, locks, tabId: 'old118' }); await a.start();
    expect(a.status().mode).toBe('writer'); expect(a.getState()!.inventory).toEqual(old.inventory);
    expect(storage.keys().some(k => k.startsWith(SAVE_KEYS.backupPrefix) && JSON.parse(storage.peek(k)!).slotA === original)).toBe(true);
    a.close(); await settle();
  });
  it.each(['missing', 'duplicate', 'price', 'fake-completed', 'extra', 'box'] as const)('malformed required %s rejected, raw source remains', async kind => {
    const d = bought118(); d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const s = structuredClone(d.s()) as any;
    if (kind === 'missing') delete s.firstRepair.parts.drive.origin;
    if (kind === 'duplicate') s.inventory.items.it_000002 = s.firstRepair.parts.power.holding.receipt.item;
    if (kind === 'price') s.firstRepair.parts.power.holding.receipt.receivedMinor = 1;
    if (kind === 'fake-completed') s.firstRepair.calibration = completed118().s().firstRepair.mode === 'required' ? (completed118().s().firstRepair as any).calibration : null;
    if (kind === 'extra') s.firstRepair.freeReplacement = true;
    if (kind === 'box') s.firstRepair.box.boxId = 'bx_999999';
    const original = text(s);
    expect(decodeEnvelope(original, { config }).ok).toBe(false);
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, original);
    expect(saveManager(storage).validateImport(original).ok).toBe(false);
    const a = makeTab({ storage, locks: new MockLockManager(), tabId: `bad-${kind}` }); await a.start();
    expect(a.status().mode).not.toBe('writer');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);
    a.close();
  });
  it('required checkpoints formally decode; completed import never grants twice', async () => {
    for (const state of [fresh118(), bought118().s(), ready118().s(), completed118().s()]) {
      expect(checkInvariants(roundtrip(state), config)).toEqual([]);
    }
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, text(completed118().s()));
    const locks = new MockLockManager();
    for (let i = 0; i < 3; i++) {
      const a = makeTab({ storage, locks, tabId: `repeat-${i}` }); await a.start();
      expect(a.getState()!.inventory.fruits.apple).toBe(20); a.close(); await settle();
    }
  });
});
