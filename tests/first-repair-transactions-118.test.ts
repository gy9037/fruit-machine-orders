// READY §8.2：Game + 双槽 MemoryStorage 故障注入，不是浏览器/Web Locks实操证据。
import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, firstRepairView, tutorialFacts, updateGrowth } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import type { CommandBody } from '../src/app/game';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';
import { bought118, fresh118, ready118 } from './first-repair-helpers';
import { driver } from './t4-helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();
const slots = new Set<string>([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);
const kinds = ['box', 'power', 'drive', 'dispense', 'lowprice', 'buyback', 'reclaim', 'insert', 'withdraw', 'start', 'complete'] as const;
type Kind = typeof kinds[number];
function fixture(kind: Kind): { state: GameState; body: CommandBody; cashDelta: number } {
  const d = kind === 'box' || kind === 'power' ? driver(config, fresh118()) : kind === 'start' || kind === 'complete' || kind === 'withdraw' ? ready118() : bought118();
  if (kind === 'drive' || kind === 'dispense' || kind === 'insert') d.ok(firstRepairView(d.s()).parts[0]!.repair!);
  if (kind === 'dispense' || kind === 'insert') d.ok(firstRepairView(d.s()).parts[1]!.repair!);
  let body: CommandBody;
  let cashDelta = 0;
  switch (kind) {
    case 'box': body = { type: 'BuyFirstRepairBox' }; cashDelta = -1200; break;
    case 'power': case 'drive': case 'dispense': body = firstRepairView(d.s()).parts.find(p => p.role === kind)!.repair!; break;
    case 'lowprice': body = { type: 'SellLowPrice', itemIds: ['it_000002'] }; cashDelta = 960; break;
    case 'buyback': {
      // 合法自然牌堆轮转定位原件，不改概率/报价。
      for (let i = 0; !d.s().shop!.rows.some(r => r.defId === 'enclosed_switching_psu'); i++) {
        if (i > 2000) throw new Error('shop fixture');
        d.ok({ type: 'Tick', deltaMs: 10000, online: true });
      }
      cashDelta = d.s().shop!.rows.find(r => r.defId === 'enclosed_switching_psu')!.unitPrice;
      body = { type: 'SellBuyback', itemIds: ['it_000002'], round: d.s().shop!.round }; break;
    }
    case 'reclaim': d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] }); body = firstRepairView(d.s()).parts[0]!.reclaim!; cashDelta = -960; break;
    case 'insert': body = { type: 'InsertCoins', amountMinor: 100 }; cashDelta = -100; break;
    case 'withdraw': body = { type: 'WithdrawCoins' }; cashDelta = 100; break;
    case 'start': body = { type: 'StartCalibration' }; break;
    case 'complete': body = { type: 'CompleteCalibration', calibrationId: '' }; break;
  }
  return { state: d.s(), body, cashDelta };
}
const assets = (s: GameState) => {
  const { seq, lastCommandSeq, processedCommands, ...gameplay } = s;
  return gameplay;
};

/** 独立恢复oracle：不调用Complete处理器，仅将已保存pending兑现一次；其余完整玩法字段必须相等。 */
function completedOnce(pending: GameState, actual: GameState): GameState {
  const f = pending.firstRepair, a = actual.firstRepair;
  if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending' || a.mode !== 'required' || a.version !== 1 || a.calibration.status !== 'completed') throw new Error('expected recovery');
  const expected = structuredClone(pending);
  expected.inventory.fruits.apple = (pending.inventory.fruits.apple ?? 0) + 20;
  expected.stats.commandsApplied++;
  // #240：旧v1真实校准完成即完成引导；仍不发任务奖励，原资产/重放断言全部保留。
  expected.tasks.guide = true;
  expected.firstRepair = { ...f, calibration: { ...f.calibration, status: 'completed', complete: a.calibration.complete } };
  expect(a.calibration.complete.seq).toBe(pending.seq + 1);
  expect(a.calibration.complete.commandId).toBe(`${actual.sessionId}:${actual.lastCommandSeq}`);
  expect(a.calibration.complete.ref).toBe(`calibration-grant:${a.calibration.complete.commandId}`);
  expect(actual.processedCommands.filter(c => c.type === 'CompleteCalibration' && c.resultCode === 'ok')).toHaveLength(1);
  const seq = a.calibration.complete.seq;
  return updateGrowth(pending, { ...expected, seq }, [{ type: 'CalibrationCompleted', seq, calibrationId: a.calibration.complete.ref, fruitId: 'apple', qty: 20 }], config);
}

describe('#118 every asset transaction, all-old/all-new', () => {
  it.each(kinds.flatMap(kind => ['fail', 'unknown-unwritten', 'unknown-written'].map(mode => ({ kind, mode }))))('$kind $mode', async ({ kind, mode }) => {
    const { state, body: initialBody, cashDelta } = fixture(kind);
    expect(checkInvariants(state, config)).toEqual([]);
    const storage = new MemoryStorage(); seedStorage(storage, state);
    const saves = saveManager(storage);
    expect(saves.validateImport(saves.exportText(state, { writerId: 'fixture', writerGeneration: 0 })).ok).toBe(true);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `${kind}-${mode}` }); await a.start();
    let body = initialBody;
    if (kind === 'complete') {
      expect(a.dispatch({ type: 'StartCalibration' }).ok).toBe(true);
      body = { type: 'CompleteCalibration', calibrationId: tutorialFacts(a.getState()!).calibrationRef! };
    }
    const before = a.getState()!;
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    const expected = apply(before, cmd, { config });
    if (!expected.ok) throw new Error(expected.reason);
    expect(expected.state.wallet.cash - before.wallet.cash).toBe(cashDelta);
    if (kind === 'start') expect(expected.state.machine.credit!.value).toEqual({ num: 0, den: 1 });
    if (kind === 'complete') expect(expected.state.inventory.fruits.apple).toBe(20);
    const oldRaw = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    const events: string[] = []; a.subscribe((_s, es) => events.push(...es.map(e => e.type)));
    let broken = false;
    storage.onRead = (key, text) => { if (broken && slots.has(key)) throw new Error('118 readback'); return text; };
    storage.onWrite = key => {
      if (!slots.has(key)) return 'ok';
      if (mode === 'fail') return 'fail';
      broken = true; return mode === 'unknown-written' ? 'throw-after-write' : 'throw';
    };
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: mode === 'fail' ? 'E_PERSIST_REJECTED' : 'E_PERSIST_UNKNOWN' });
    expect(a.getState()).toEqual(before); expect(events).toEqual([]);
    if (mode === 'fail') expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(oldRaw);
    else expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_VERIFYING' });
    storage.onWrite = null; storage.onRead = null;
    // 核对时 Start 的已保存pending按Game合同自动补发；Complete未落盘时也会按旧pending补发。
    if (mode !== 'fail') a.reconcile();
    else a.retrySave();
    const autoCompleted = kind === 'complete' || (kind === 'start' && mode === 'unknown-written');
    if (!autoCompleted) expect(assets(a.getState()!)).toEqual(assets(mode === 'unknown-written' ? expected.state : before));
    else {
      const pending = kind === 'start' ? expected.state : before;
      expect(assets(a.getState()!)).toEqual(assets(completedOnce(pending, a.getState()!)));
    }
    const expiredAfterRecovery = kind === 'complete' && mode === 'fail';
    expect(a.dispatchCommand(cmd)).toMatchObject(expiredAfterRecovery ? { ok: false, reason: 'E_EXPIRED_COMMAND' } : { ok: true, replayed: mode === 'unknown-written' || kind === 'complete' });
    const after = a.getState()!;
    expect(checkInvariants(after, config)).toEqual([]);
    expect(a.dispatchCommand(cmd)).toMatchObject(expiredAfterRecovery ? { ok: false, reason: 'E_EXPIRED_COMMAND' } : { ok: true, replayed: true });
    expect(a.getState()).toEqual(after);
    expect(a.dispatchCommand({ type: 'Debug', note: 'different-body', meta: cmd.meta })).toMatchObject({ ok: false, reason: expiredAfterRecovery ? 'E_EXPIRED_COMMAND' : 'E_COMMAND_ID_CONFLICT' });
    if (kind !== 'insert') expect(a.dispatch(body).ok).toBe(false);
    else { expect(a.dispatch(body).ok).toBe(true); expect(a.getState()!.wallet.cash).toBe(after.wallet.cash - 100); }
    const persisted = a.getState()!;
    a.close(); await settle();
    const b = makeTab({ storage, locks, tabId: `reload-${kind}-${mode}` }); await b.start();
    if (kind === 'start') {
      const f = persisted.firstRepair;
      expect(assets(b.getState()!)).toEqual(assets(f.mode === 'required' && f.version === 1 && f.calibration.status === 'pending' ? completedOnce(persisted, b.getState()!) : persisted));
    } else expect(assets(b.getState()!)).toEqual(assets(persisted));
    b.close();
  });

  it.each(kinds)('%s no lock, stale writer and takeover', async kind => {
    const { state, body: initialBody, cashDelta } = fixture(kind);
    const storage = new MemoryStorage(); seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `owner-${kind}` }); await a.start();
    let body = initialBody;
    if (kind === 'complete') { a.dispatch({ type: 'StartCalibration' }); body = { type: 'CompleteCalibration', calibrationId: tutorialFacts(a.getState()!).calibrationRef! }; }
    const beforeTakeover = structuredClone(a.getState()!);
    const b = makeTab({ storage, locks, tabId: `reader-${kind}` }); await b.start();
    const raw = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    expect(b.dispatch(body)).toMatchObject({ ok: false, reason: 'E_READ_ONLY' });
    expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(raw);
    locks.crash(); await b.requestTakeover();
    const taken = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    expect(a.dispatch(body).ok).toBe(false);
    expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(taken);
    expect(checkInvariants(b.getState()!, config)).toEqual([]);
    if (kind === 'complete') {
      expect(assets(b.getState()!)).toEqual(assets(completedOnce(beforeTakeover, b.getState()!)));
      expect(b.dispatch(body).ok).toBe(false);
    } else {
      expect(assets(b.getState()!)).toEqual(assets(beforeTakeover));
      const cmd = { ...body, meta: b.nextMeta()! } as Command;
      // apply仅作持久化原子性oracle；金额另按fixture独立核对。
      const expected = apply(b.getState()!, cmd, { config });
      if (!expected.ok) throw new Error(expected.reason);
      expect(b.dispatchCommand(cmd).ok).toBe(true);
      expect(assets(b.getState()!)).toEqual(assets(expected.state));
      expect(b.getState()!.wallet.cash - beforeTakeover.wallet.cash).toBe(cashDelta);
    }
    const committed = structuredClone(b.getState()!);
    const c = makeTab({ storage, locks, tabId: `second-takeover-${kind}` }); await c.start();
    expect(c.status().mode).toBe('readonly');
    a.close(); b.close(); await settle();
    expect(await c.requestTakeover()).toBe('acquired');
    const f = committed.firstRepair;
    const recovered = f.mode === 'required' && f.version === 1 && f.calibration.status === 'pending' ? completedOnce(committed, c.getState()!) : committed;
    expect(assets(c.getState()!)).toEqual(assets(recovered));
    c.close(); await settle();
    const d = makeTab({ storage, locks, tabId: `last-reload-${kind}` }); await d.start();
    expect(assets(d.getState()!)).toEqual(assets(recovered)); d.close();
  });
});
