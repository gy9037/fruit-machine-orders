// #141 R5A：单供电配件教程 + 真实教学首抽的领域闭包。
import { describe, expect, it } from 'vitest';
import { checkInvariants, firstRepairView, tutorialFacts, tutorialProgress, tutorialSpin, tutorialState, TUTORIAL_POWER_DEF } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { fresh118, freshV2, v2Driver, v2Inserted, v2Repaired } from './first-repair-helpers';
import { sampleConfig } from './helpers';

const config = sampleConfig();

describe('#141 R5A 修理机器单配件教程', () => {
  it('new game starts with the tutorial drive; the 12-coin box fixes a blue PSU plus a gray organizer without touching RNG', () => {
    const d = v2Driver();
    expect(d.s().firstRepair).toMatchObject({ mode: 'required', version: 2, box: null, teachingSpin: null, teachingSale: null });
    expect(d.s().inventory.items.it_000002).toMatchObject({ defId: 'brushed_dc_gearmotor', quality: 'gold', kind: 'material', location: 'warehouse', source: { kind: 'tutorial' } });
    expect(d.s().counters.item).toBe(2);
    expect(tutorialProgress(d.s())).toBe(0);
    expect(checkInvariants(d.s(), config)).toEqual([]);
    const state = d.s();
    expect(firstRepairView(state).parts.map(p => p.role)).toEqual(['drive', 'power']);
    d.ok(firstRepairView(state).parts.find(p => p.role === 'drive')!.repair!);
    expect(tutorialProgress(d.s())).toBe(0);
    expect(checkInvariants(d.s(), config)).toEqual([]);
    const rng = structuredClone(d.s().rng);
    d.ok({ type: 'BuyFirstRepairBox' });
    expect(d.s().rng).toEqual(rng);
    expect(d.s().wallet.cash).toBe(6800);
    expect(d.s().boxes!.entries).toHaveLength(2);
    expect(d.s().boxes!.pricePaid).toBe(1200);
    const [powerId, extraId] = d.s().boxes!.entries.map(e => e.itemId);
    expect(d.s().inventory.items[powerId!]).toMatchObject({ defId: TUTORIAL_POWER_DEF, quality: 'blue', kind: 'material', location: 'box' });
    expect(d.s().inventory.items[extraId!]).toMatchObject({ defId: 'compartment_organizer', quality: 'gray', kind: 'material', location: 'box' });
    expect(d.s().counters.item).toBe(4);
    expect(tutorialProgress(d.s())).toBe(1);
    expect(checkInvariants(d.s(), config)).toEqual([]);
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    expect(tutorialProgress(d.s())).toBe(2);
    expect(d.s().inventory.items[powerId!]).toMatchObject({ defId: TUTORIAL_POWER_DEF, location: 'warehouse' });
    expect(d.s().inventory.items[extraId!]).toMatchObject({ defId: 'compartment_organizer', location: 'warehouse' });
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('repair unlocks the real coin/bet/spin loop; wrong bet is rejected; first spin lands apple 20 without consuming RNG', () => {
    const d = v2Driver();
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'power')!.repair!);
    expect(tutorialProgress(d.s())).toBe(3);
    expect(d.s().flags.firstUpgradeCompleted).toBe(true);
    expect(checkInvariants(d.s(), config)).toEqual([]);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    expect(d.s().machine.credit!.value).toEqual({ num: 100, den: 1 });
    d.ok({ type: 'SetBet', symbolId: 'orange', amount: 1 });
    const rng = structuredClone(d.s().rng);
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_INVALID_BET' });
    expect(d.s().machine.pendingSpin).toBeNull();
    expect(d.s().rng).toEqual(rng);
    d.ok({ type: 'SetBet', symbolId: 'orange', amount: 0 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    expect(d.s().rng).toEqual(rng);
    expect(tutorialSpin(d.s())).toMatchObject({ bet: 1, grant: { fruitId: 'apple', qty: 20 }, complete: null });
    expect(d.s().machine.pendingSpin!.fruitGrant).toEqual({ apple: 20 });
    expect(d.s().machine.pendingSpin!.base[0]!.symbolId).toBe('apple');
    expect(checkInvariants(d.s(), config)).toEqual([]);
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    expect(d.s().inventory.fruits.apple).toBe(20);
    expect(tutorialSpin(d.s())!.complete).not.toBeNull();
    expect(tutorialFacts(d.s())).toMatchObject({ paid: true, completed: false, fruitLanded: true, grantQty: 20 });
    expect(checkInvariants(d.s(), config)).toEqual([]);
    // 教学后恢复正常 RNG：下一局会真正抽取并推进随机流（再投 1 币）。
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'StartSpin' });
    expect(d.s().rng).not.toEqual(rng);
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('selling 20 apples records the first sale, credits the wallet, and round-trips through the save envelope', () => {
    const d = v2Driver();
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'power')!.repair!);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    const cash = d.s().wallet.cash;
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(d.s().wallet.cash).toBe(cash + 500);
    expect(tutorialFacts(d.s()).completed).toBe(true);
    expect(d.s().firstRepair).toMatchObject({ mode: 'required', version: 2, teachingSale: { fruitId: 'apple', qty: 20, amountMinor: 500 } });
    expect(checkInvariants(d.s(), config)).toEqual([]);
    const env = buildEnvelope(d.s(), { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'test', writerGeneration: 1 } });
    const decoded = decodeEnvelope(JSON.stringify(env), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.firstRepair).toEqual(d.s().firstRepair);
    expect(decoded.state.wallet.cash).toBe(cash + 500);
    expect(checkInvariants(decoded.state, config)).toEqual([]);
  });

  it('v1 required and legacy saves stay readable and are not silently re-created as v2', () => {
    const old = fresh118();
    expect(tutorialState(old)).toBeNull();
    expect(checkInvariants(old, config)).toEqual([]);
    const env = buildEnvelope(old, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'test', writerGeneration: 1 } });
    const decoded = decodeEnvelope(JSON.stringify(env), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.firstRepair).toEqual(old.firstRepair);
    expect(decoded.state.firstRepair).toMatchObject({ mode: 'required', version: 1 });
    expect(v2Repaired().firstRepair).toMatchObject({ mode: 'required', version: 2 });
    expect(v2Inserted().firstRepair).toMatchObject({ mode: 'required', version: 2 });
    expect(freshV2().firstRepair).toMatchObject({ mode: 'required', version: 2 });
  });
});
