import { expectedMigratedOrders } from './helpers';
import { describe, expect, it } from 'vitest';
import { commandId, checkInvariants } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { ready118, completed118 } from './first-repair-helpers';
import { sampleConfig, historicalInitialState, SEED } from './helpers';
import { makeTab, MockLockManager, saveManager } from './t5-helpers';
import { publicOrderDriver as driver } from './t4-helpers';
import { localDate } from '../src/app/local-date';

const config = sampleConfig();
const encode = (state: GameState) => JSON.stringify(buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'test', writerGeneration: 1 } }));

describe('#118 R1 retained evidence', () => {
  it('rejects pending + real Noop forged as completed through strict import and protects raw slots', async () => {
    const d = ready118(); d.ok({ type: 'StartCalibration' });
    d.ok({ type: 'Noop' });
    const state = structuredClone(d.s());
    const f = state.firstRepair;
    if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending') throw new Error('fixture');
    expect(decodeEnvelope(JSON.stringify(buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'test', writerGeneration: 1 } })), { config: sampleConfig() }).ok).toBe(true);
    const id = commandId({ sessionId: state.sessionId, seq: state.lastCommandSeq });
    f.calibration = { ...f.calibration, status: 'completed', complete: { commandId: id, ref: `calibration-grant:${id}`, seq: state.seq } };
    const raw = JSON.stringify(buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'test', writerGeneration: 1 } }));
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, raw);
    expect(saveManager(storage).validateImport(raw).ok).toBe(false);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'forged118' }); await game.start();
    expect(game.status().mode).not.toBe('writer');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(raw); game.close();
  });
  it.each(['type', 'result', 'ref', 'ledger-reason', 'ledger-ref', 'ledger-seq', 'ledger-amount'] as const)('rejects retained evidence mismatch: %s', kind => {
    const s = structuredClone(completed118().s());
    if (s.firstRepair.mode !== 'required') throw new Error('fixture');
    const r = s.firstRepair.box!.purchase;
    const c = s.processedCommands.find(c => c.commandId === r.commandId)!;
    const e = s.ledger.find(e => e.refId === r.ref)!;
    if (kind === 'type') c.type = 'Noop';
    if (kind === 'result') c.resultCode = 'unknown';
    if (kind === 'ref') c.resultRef = null;
    if (kind === 'ledger-reason') e.reason = 'sell_item';
    if (kind === 'ledger-ref') e.refId = 'unrelated';
    if (kind === 'ledger-seq') e.seq++;
    if (kind === 'ledger-amount') { e.delta++; s.ledgerOpeningCash--; } // 总账仍平，隔离跨引用检查。
    expect(saveManager(new MemoryStorage()).validateImport(encode(s)).ok).toBe(false);
  });
  it('accepts legal sold-out completed before and after real command/ledger eviction', () => {
    const d = completed118(); d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    const saves = saveManager(new MemoryStorage());
    expect(saves.validateImport(encode(d.s())).ok).toBe(true);
    for (let i = 0; i < 505; i++) d.ok({ type: 'GrantDailyIncome', date: new Date(Date.UTC(2030, 0, 1 + i)).toISOString().slice(0, 10) });
    expect(d.s().ledger).toHaveLength(500); expect(d.s().processedCommands).toHaveLength(500);
    expect(d.s().processedCommands.some(c => c.type === 'CompleteCalibration')).toBe(false);
    expect(d.s().inventory.fruits.apple).toBe(0);
    expect(saves.validateImport(encode(d.s())).ok).toBe(true);
  });
  it('schema8 pending plus frozen order and waiting customer migrate intact and settle original spin once', async () => {
    const today = '2026-11-06';
    const d = driver(config, historicalInitialState({ config, seed: SEED, sessionId: 'old-round1', createdOn: today }));
    d.ok({ type: 'StartCustomerFlow' });
    d.advance(d.s().customers.nextVisitAtMs - d.s().timers.visitElapsedMs);
    expect(d.s().customers.activeVisitId).not.toBeNull();
    d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
    expect(d.s().wallet.frozen).toBeGreaterThan(0);
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 }); d.fundAndSpin();
    const pending = structuredClone(d.s());
    const { firstRepair, ...old } = pending;
    // v10 前的存档没有 pointGrant：显式投影掉，再编码为 v8 历史文本。
    const spins = structuredClone(old.machine) as Record<string, any>;
    for (const spin of [spins.pendingSpin, spins.lastSpin]) if (spin) delete spin.pointGrant;
    const flags = { ...(old.flags as unknown as Record<string, unknown>) };
    delete flags.pointRuleMigration; // v11
    const raw = encode({ ...old, flags, machine: spins as GameState['machine'], schemaVersion: 8 } as unknown as GameState);
    const decoded = decodeEnvelope(raw, { config });
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state).toEqual({ ...pending, orders: expectedMigratedOrders(pending.orders), firstRepair: { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: pending.seq } });
    d.ok({ type: 'CompleteSpin', spinId: pending.machine.pendingSpin!.spinId });
    const storage = new MemoryStorage(); storage.put(SAVE_KEYS.slotA, raw); const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'old-migration', today: () => today }); await a.start();
    // 真实Game注入本地日期，加载后完成历史pending也属于今天；纯Store oracle未注入墙钟。
    const fruits = Object.values(pending.machine.pendingSpin!.fruitGrant).reduce((n, qty) => n + qty, 0);
    expect(pending.tasks.daily.counters.spins).toBe(0);
    const expected = { ...d.s(), orders: expectedMigratedOrders(d.s().orders), firstRepair: decoded.state.firstRepair, tasks: { ...d.s().tasks, daily: { ...d.s().tasks.daily, counters: { ...d.s().tasks.daily.counters, spins: 1, fruits: Math.min(500, fruits), fruitSpins: fruits > 0 ? 1 : 0 } } } };
    expect(a.getState()).toEqual(expected);
    expect(a.getState()!.wallet).toEqual(pending.wallet);
    expect(a.getState()!.orders).toEqual(expectedMigratedOrders(pending.orders)); expect(a.getState()!.customers).toEqual(pending.customers);
    expect(checkInvariants(a.getState()!, config)).toEqual([]);
    a.close();
    const b = makeTab({ storage, locks, tabId: 'old-reload', today: () => today }); await b.start();
    expect(b.getState()).toEqual(expected); b.close();
  });
});
