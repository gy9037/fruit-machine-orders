import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, firstRepairView, tutorialFacts } from '../src/domain';
import type { CommandBody } from '../src/app/game';
import { sampleConfig } from './helpers';
import { fresh118, repairDriver, bought118, ready118 } from './first-repair-helpers';

const config = sampleConfig();

describe('#118 natural first repair', () => {
  it('8000→6800→6700 / value0→100→0 / apple0→20; no random spin or second grant', () => {
    const d = repairDriver();
    expect(checkInvariants(d.s(), config)).toEqual([]);
    expect(d.s().wallet.cash).toBe(8000);
    d.ok(firstRepairView(d.s()).parts[0]!.repair!);
    const rng = structuredClone(d.s().rng);
    d.ok({ type: 'BuyFirstRepairBox' });
    expect(d.s().rng).toEqual(rng);
    expect(d.s().wallet.cash).toBe(6800);
    expect(d.s().boxes!.entries.map(e => [e.cells.w, e.cells.h, e.revealMs])).toEqual([
      [config.items.find(d => d.id === 'brushed_dc_gearmotor')!.footprint!.w, config.items.find(d => d.id === 'brushed_dc_gearmotor')!.footprint!.h, config.qualities.find(q => q.id === 'gold')!.revealMs],
      [config.items.find(d => d.id === 'rotary_solenoid')!.footprint!.w, config.items.find(d => d.id === 'rotary_solenoid')!.footprint!.h, config.qualities.find(q => q.id === 'red')!.revealMs],
    ]);
    expect(firstRepairView(d.s()).parts[1]!.origin).toBeNull();
    while (d.s().boxes) d.ok({ type: 'Tick', deltaMs: 1000, online: true });
    d.ok(firstRepairView(d.s()).parts[1]!.repair!);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    expect(d.s().wallet.cash).toBe(6700);
    expect(d.s().machine.credit!.value).toEqual({ num: 100, den: 1 });
    d.ok(firstRepairView(d.s()).parts[2]!.repair!);
    expect(d.s().inventory.fruits.apple).toBe(0);
    expect(d.s().flags.firstUpgradeCompleted).toBe(true);
    const before = structuredClone(d.s());
    d.ok({ type: 'StartCalibration' });
    expect(d.s().machine.credit!.value).toEqual({ num: 0, den: 1 });
    expect(d.s().inventory.fruits.apple).toBe(0);
    const id = tutorialFacts(d.s()).calibrationRef!;
    d.ok({ type: 'CompleteCalibration', calibrationId: id });
    expect(d.s().inventory.fruits.apple).toBe(20);
    expect(d.s().inventory.remainders).toEqual(before.inventory.remainders);
    expect(d.s().rng).toEqual(before.rng);
    expect(d.s().stats.spins).toBe(0);
    expect(d.s().stats.recoveryClaims).toBe(0);
    expect(d.s().wallet.cash).toBe(6700);
    expect(d.send({ type: 'StartCalibration' }).ok).toBe(false);
    expect(d.send({ type: 'CompleteCalibration', calibrationId: id }).ok).toBe(false);
    expect(d.send({ type: 'BuyFirstRepairBox' }).ok).toBe(false);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(tutorialFacts(d.s())).toMatchObject({ completed: true, fruitLanded: false, selfTasted: false, availableWhole: 0 });
  });
  it('all three original objects can sell together; actual received round trip, old receipt cannot reclaim a new sale', () => {
    const d = bought118();
    const ids = firstRepairView(d.s()).parts.map(p => p.origin!.itemId);
    const originals = ids.map(id => structuredClone(d.s().inventory.items[id]));
    const shop = structuredClone(d.s().shop);
    d.ok({ type: 'SellLowPrice', itemIds: [...ids, 'it_000001'] });
    expect(d.s().wallet.cash).toBe(6800 + 960 + 3600 + 4800 + 180);
    const old = firstRepairView(d.s()).parts[0]!.reclaim!;
    for (const p of firstRepairView(d.s()).parts) d.ok(p.reclaim!);
    expect(d.s().wallet.cash).toBe(6980);
    expect(ids.map(id => d.s().inventory.items[id])).toEqual(originals);
    expect(d.s().shop).toEqual(shop);
    d.ok({ type: 'SellLowPrice', itemIds: [ids[0]!] });
    expect(d.send(old)).toMatchObject({ ok: false, reason: 'E_REPAIR_RECEIPT_CHANGED' });
    d.ok(firstRepairView(d.s()).parts[0]!.reclaim!);
    expect(d.s().wallet.cash).toBe(6980);
  });
  it('rejects optional spending and wrong originals directly; refund retains teaching but calibration still needs balance', () => {
    const d = ready118();
    const bodies: CommandBody[] = [{ type: 'BuyBox', boxTypeId: config.boxes.types[0]!.id }, { type: 'StartSpin' }, { type: 'InstallComponent', itemId: 'it_000001', slotId: 'slot_1' }, { type: 'UpgradeComponent', itemId: 'it_000001', materialIds: [] }, { type: 'AcceptOrder', orderId: d.s().orders.offered[0]! }];
    for (const body of bodies) expect(d.send(body)).toMatchObject({ ok: false, reason: 'E_FIRST_REPAIR_REQUIRED' });
    d.ok({ type: 'WithdrawCoins' });
    expect(d.send({ type: 'StartCalibration' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_CREDITS' });
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'StartCalibration' });
    expect(d.send({ type: 'WithdrawCoins' })).toMatchObject({ ok: false, reason: 'E_PENDING_CALIBRATION' });
    const wrong = apply(fresh118(), { type: 'RepairPart', role: 'power', itemId: 'it_000001', meta: { sessionId: 'repair-test', seq: 1 } }, { config });
    expect(wrong).toMatchObject({ ok: false, reason: 'E_REPAIR_UNAVAILABLE' });
  });
});
