// #209 首片：R1 自主承接、成长事实、迁移和 R2–R4 未接入条件。
import { describe, expect, it } from 'vitest';
import { advancePersistPolicy } from '../src/app/game';
import { createStore } from '../src/app/store';
import {
  advanceClock,
  applyGrowthHook,
  availableFundsMinor,
  checkInvariants,
  createInitialState,
  evaluateGrowthWindow,
  firstRepairView,
  GROWTH_PILOT,
  growthChrome,
  guideFactsComplete,
  SCHEMA_VERSION,
  updateGrowth,
} from '../src/domain';
import type { GameState } from '../src/domain';
import { renderGrowthSummary } from '../src/ui/views/growth';
import type { Ctx } from '../src/ui/ctx';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MIGRATIONS, migratePayload } from '../src/persistence/migrations';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { driver } from './t4-helpers';
import { v2Driver } from './first-repair-helpers';
import { forceStop, newState, sampleConfig, SEED } from './helpers';
import { localDate } from '../src/app/local-date';

const config = sampleConfig();

function finishTutorial(d: ReturnType<typeof v2Driver>) {
  d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'drive')!.repair!);
  d.ok({ type: 'BuyFirstRepairBox' });
  while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
  d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'power')!.repair!);
  d.ok({ type: 'InsertCoins', amountMinor: 100 });
  d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
}

function spinOnce(d: ReturnType<typeof v2Driver>) {
  d.fund();
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
}

function taught() {
  const d = v2Driver();
  finishTutorial(d);
  return d;
}

describe('#209 成长事实与 R1', () => {
  it('教学之后，同一种行动做两次仍是 1/2；两种不同行动是 2/2，R1 永久达成', () => {
    const d = taught();
    expect(guideFactsComplete(d.s())).toBe(true);
    expect(d.s().growth.r1Spin).toBeNull();
    expect(d.s().growth.r1Sale).toBeNull();
    expect([d.s().growth.r1Spin, d.s().growth.r1Sale, d.s().growth.r1Visit, d.s().growth.r1Goal].filter(Boolean)).toHaveLength(0);
    spinOnce(d);
    spinOnce(d);
    expect(d.s().growth.r1Spin).not.toBeNull();
    expect([d.s().growth.r1Spin, d.s().growth.r1Sale, d.s().growth.r1Visit, d.s().growth.r1Goal].filter(Boolean)).toHaveLength(1);
    expect(d.s().growth.stageR1).toBeNull();
    d.ok({ type: 'TrackGrowthStage', stage: 'R3' });
    expect(d.s().growth.r1Goal).not.toBeNull();
    expect(d.s().growth.stageR1).not.toBeNull();
    expect(d.s().growth.stageR1).toMatchObject({ eventId: 'stage:R1' });
    const marked = d.s().growth.stageR1;
    d.ok({ type: 'TrackGrowthStage', stage: 'R2' });
    expect(d.s().growth.stageR1).toEqual(marked);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('教学本身、关闭提示、只打开页面都不计数', () => {
    const d = v2Driver();
    const before = d.s().growth;
    finishTutorial(d);
    expect(d.s().growth.r1Spin).toBeNull();
    expect(d.s().growth.r1Sale).toBeNull();
    expect(d.s().growth.stageR1).toBeNull();
    d.ok({ type: 'CompleteGuide' });
    d.ok({ type: 'DismissGrowthIntro' });
    expect(d.s().growth.introDismissed).toBe(true);
    expect(d.s().growth.r1Goal).toBeNull();
    expect(d.s().growth.r1Visit).toBeNull();
    expect(d.s().tasks.guide).toBe(true);
    expect(before.r1Spin).toBeNull();
    const viewed = d.s();
    expect(d.s()).toBe(viewed);
    expect(d.s().growth.stageR1).toBeNull();
  });

  it('只走无支出路径：交流（visit）＋追踪目标（goal），就能完成 R1', () => {
    const d = taught();
    const cash = d.s().wallet.cash;
    const fruits = { ...d.s().inventory.fruits };
    d.ok({ type: 'StartCustomerFlow' });
    while (d.s().customers.activeVisitId === null) d.ok({ type: 'Tick', deltaMs: 1000, online: true });
    const visitId = d.s().customers.activeVisitId!;
    d.ok({ type: 'DiscoverPreference', visitId });
    d.ok({ type: 'TrackGrowthStage', stage: 'R3' });
    expect(d.s().growth.r1Visit?.eventId).toBe(`visit:${visitId}`);
    expect(d.s().growth.r1Goal).not.toBeNull();
    expect(d.s().growth.r1Spin).toBeNull();
    expect(d.s().growth.r1Sale).toBeNull();
    expect(d.s().growth.stageR1).not.toBeNull();
    expect(d.s().wallet.cash).toBe(cash);
    expect(d.s().inventory.fruits).toEqual(fruits);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('已知全部偏好的旧档，本次来访交流仍能完成 r1-visit；同一个 visitId 只计一次', () => {
    const cfg = sampleConfig();
    cfg.features.customerFlow = true;
    const initial = newState(cfg);
    initial.flags.firstUpgradeCompleted = true;
    const arrived = driver(cfg, initial);
    arrived.ok({ type: 'StartCustomerFlow' });
    while (arrived.s().customers.activeVisitId === null) arrived.ok({ type: 'Tick', deltaMs: 1000, online: true });
    const visitId = arrived.s().customers.activeVisitId!;
    const customerId = arrived.s().customers.visits[visitId]!.customerId;
    const seeded = structuredClone(arrived.s());
    seeded.customers.byId[customerId]!.preference.discovered = true;
    seeded.customers.byId[customerId]!.preference.discoveredByVisitId = visitId;
    seeded.growth.visitConversations = [];
    seeded.growth.r1Visit = null;
    const d = driver(cfg, seeded);
    const first = d.ok({ type: 'DiscoverPreference', visitId });
    expect(first.some((event) => event.type === 'PreferenceDiscovered')).toBe(false);
    expect(first).toEqual([expect.objectContaining({ type: 'VisitConversationCompleted', visitId })]);
    expect(d.s().growth.r1Visit?.eventId).toBe(`visit:${visitId}`);
    expect(d.ok({ type: 'DiscoverPreference', visitId })).toEqual([]);
    expect(d.s().growth.r1Visit?.eventId).toBe(`visit:${visitId}`);
    expect(d.s().growth.visitConversations.filter((id) => id === visitId)).toHaveLength(1);
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
  });

  it('保存失败时不显示达成；刷新、重载、导入同一份档后不重复记录、不重复发奖', () => {
    const done = taught();
    spinOnce(done);
    const ready = done.s();
    expect(ready.growth.stageR1).toBeNull();
    let saved = ready;
    let reject = true;
    const store = createStore({
      initial: ready,
      config,
      assertInvariants: true,
      persist: (candidate) => {
        if (reject) return 'rejected';
        saved = candidate;
        return 'committed';
      },
    });
    const meta = store.nextMeta()!;
    const failed = store.dispatch({ type: 'TrackGrowthStage', stage: 'R3', meta });
    expect(failed.ok).toBe(false);
    expect(store.getState().growth.stageR1).toBeNull();
    expect(store.getState().growth.r1Goal).toBeNull();
    expect(store.getState().wallet.cash).toBe(ready.wallet.cash);
    reject = false;
    expect(store.dispatch({ type: 'TrackGrowthStage', stage: 'R3', meta })).toMatchObject({ ok: true, replayed: false });
    expect(store.getState().growth.stageR1).not.toBeNull();
    const cash = store.getState().wallet.cash;
    expect(store.dispatch({ type: 'TrackGrowthStage', stage: 'R3', meta })).toMatchObject({ ok: true, replayed: true, events: [] });
    expect(store.getState().wallet.cash).toBe(cash);
    expect(store.getState().growth.stageR1).toEqual(saved.growth.stageR1);
    const reloaded = createStore({ initial: structuredClone(saved), config, assertInvariants: true, persist: (candidate) => { saved = candidate; return 'committed'; } });
    expect(reloaded.getState().growth.stageR1).toEqual(saved.growth.stageR1);
    expect(reloaded.getState().wallet.cash).toBe(cash);
    const env = buildEnvelope(reloaded.getState(), { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 't', writerGeneration: 1 } });
    const decoded = decodeEnvelope(JSON.stringify(env), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.growth.stageR1).toEqual(reloaded.getState().growth.stageR1);
    expect(decoded.state.wallet.cash).toBe(cash);
    let rewarded = decoded.state;
    rewarded = applyGrowthHook(rewarded, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 }, config);
    rewarded = applyGrowthHook(rewarded, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'other', campaignId: 'camp', purchaseOpportunityId: 'p9', amountMinor: 100 }, config);
    rewarded = applyGrowthHook(rewarded, { type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 }, config);
    for (let i = 0; i < 5; i += 1) {
      rewarded = applyGrowthHook(rewarded, { type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 }, config);
    }
    rewarded = applyGrowthHook(rewarded, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 }, config);
    rewarded = applyGrowthHook(rewarded, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 }, config);
    expect(rewarded.growth.stageR2).not.toBeNull();
    expect(rewarded.growth.campaignBuyerIds).toEqual(['a', 'b']);
    let paid = rewarded;
    reject = true;
    const payer = createStore({
      initial: rewarded,
      config,
      assertInvariants: true,
      persist: (candidate) => {
        if (reject) return 'rejected';
        paid = candidate;
        return 'committed';
      },
    });
    const claim = payer.nextMeta()!;
    expect(payer.dispatch({ type: 'ClaimGrowthReward', stage: 'R2', meta: claim }).ok).toBe(false);
    expect(payer.getState().wallet.cash).toBe(rewarded.wallet.cash);
    expect(payer.getState().growth.claimedFamilies).toEqual([]);
    reject = false;
    expect(payer.dispatch({ type: 'ClaimGrowthReward', stage: 'R2', meta: claim })).toMatchObject({ ok: true });
    expect(payer.getState().wallet.cash - rewarded.wallet.cash).toBe(GROWTH_PILOT.rewards.R2 * config.currency.moneyScale);
    expect(payer.dispatch({ type: 'ClaimGrowthReward', stage: 'R2', meta: claim })).toMatchObject({ ok: true, replayed: true });
    expect(payer.dispatch({ type: 'ClaimGrowthReward', stage: 'R2', meta: payer.nextMeta()! })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    expect(payer.getState().wallet.cash).toBe(paid.wallet.cash);
    const again = decodeEnvelope(JSON.stringify(buildEnvelope(payer.getState(), { seq: 2, savedAt: 2, gameVersion: 'test', writer: { writerId: 't', writerGeneration: 1 } })), { config });
    expect(again.ok).toBe(true);
    if (!again.ok) throw new Error(again.detail);
    expect(again.state.wallet.cash).toBe(payer.getState().wallet.cash);
    expect(again.state.growth.claimedFamilies).toEqual(['retail-v1:R2']);
  });

  it('旧档迁移：旧任务的 claimed ID 仍然合法，未领权益仍能领，订单保留，不清档，不重复发钱。旧档教学库存按排除余额处理，不进合格销量', () => {
    const fresh = createInitialState({ sessionId: 'new-209', seed: SEED, config, createdOn: localDate() });
    fresh.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    expect(fresh.growth.legacyLifetime).toBe(false);
    expect(driver(config, fresh).send({ type: 'ClaimTask', taskId: 'lifetime-spins-500' })).toMatchObject({ ok: false, reason: 'E_TASK_NOT_READY' });
    const old = newState(config);
    old.tasks.guide = true;
    old.tasks.claimed = ['beginner-fruit-spins'];
    old.inventory.fruits.apple = 20;
    const cash = old.wallet.cash;
    const orders = structuredClone(old.orders);
    const draft = structuredClone(old);
    draft.schemaVersion = 14;
    delete (draft as { growth?: unknown }).growth;
    const migrated = migratePayload(draft, 14, SCHEMA_VERSION);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.detail);
    const state = migrated.value as GameState;
    expect(state.schemaVersion).toBe(15);
    expect(state.growth.legacyLifetime).toBe(true);
    expect(state.orders).toEqual(orders);
    expect(state.wallet.cash).toBe(cash);
    expect(state.tasks.claimed).toEqual(['beginner-fruit-spins']);
    expect(state.growth.r1Spin).toBeNull();
    expect(state.growth.excludedFruit.apple).toBe(20);
    expect(state.growth.samples).toEqual([]);
    const storage = new MemoryStorage();
    const env = buildEnvelope(draft, { seq: Math.max(1, draft.seq), savedAt: 40, gameVersion: 'test', writer: { writerId: 'old', writerGeneration: 1 } });
    storage.put(SAVE_KEYS.slotA, JSON.stringify(env));
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: env.seq }));
    const loaded = new SaveManager({ storage, config, gameVersion: 'test', now: () => 50 }).load();
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') throw new Error(loaded.kind);
    expect(loaded.legacyBackupKey).not.toBeNull();
    const backup = JSON.parse(storage.peek(loaded.legacyBackupKey!)!);
    const backedSlot = JSON.parse(backup.slotA as string);
    expect(backedSlot.schemaVersion).toBe(14);
    expect(JSON.parse(backedSlot.payload).growth).toBeUndefined();
    expect(loaded.state.orders).toEqual(orders);
    const d = driver(config, loaded.state);
    expect(d.send({ type: 'ClaimTask', taskId: 'beginner-fruit-spins' })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    const before = d.s().wallet.cash;
    d.ok({ type: 'ClaimTask', taskId: 'beginner-guide' });
    expect(d.s().wallet.cash - before).toBe(5 * config.currency.moneyScale);
    expect(d.send({ type: 'ClaimTask', taskId: 'beginner-guide' })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    expect(d.s().wallet.cash - before).toBe(5 * config.currency.moneyScale);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(d.s().growth.samples.filter((row) => row.kind === 'sell')).toEqual([]);
    expect(d.s().growth.r1Sale).toBeNull();
    expect(d.s().growth.excludedFruit.apple).toBeUndefined();
    expect(d.s().orders.byId).toEqual(orders.byId);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('旧版本读到新 schema 档时不会把它写坏', () => {
    const storage = new MemoryStorage();
    const now = () => 7;
    const current = new SaveManager({ storage, config, gameVersion: 'test', now });
    expect(current.save(newState(config), { writerId: 'v15', writerGeneration: 1 }).outcome).toBe('committed');
    const slot = storage.peek(SAVE_KEYS.slotA) ?? storage.peek(SAVE_KEYS.slotB);
    const head = storage.peek(SAVE_KEYS.head);
    expect(slot).toContain(`"schemaVersion":${SCHEMA_VERSION}`);
    const oldSteps = { ...MIGRATIONS };
    delete oldSteps[14];
    const oldGame = new SaveManager({ storage, config, gameVersion: 'test', now, currentVersion: 14, migrations: oldSteps });
    expect(oldGame.load().kind).toBe('too-new');
    expect(storage.peek(SAVE_KEYS.slotA) ?? storage.peek(SAVE_KEYS.slotB)).toBe(slot);
    expect(storage.peek(SAVE_KEYS.head)).toBe(head);
    const again = new SaveManager({ storage, config, gameVersion: 'test', now }).load();
    expect(again.kind).toBe('ok');
    if (again.kind !== 'ok') throw new Error(again.kind);
    expect(again.state.schemaVersion).toBe(15);
    expect(again.state.growth.pilotConfigId).toBe('m1-goals-proposal-1');
  });

  it('R2／R3／R4 中依赖 #267／#268 的条件，用现有数据都无法完成。R4 的四项在不同时刻分别达标时，不算达成', () => {
    const cell = config.machine.cells.find((item) => item.symbolId === 'apple' && item.multiplier === 5);
    if (cell === undefined) throw new Error('没有苹果五倍格');
    const cfg = forceStop(config, cell.id);
    const d = driver(cfg, createInitialState({ sessionId: 'r4-209', seed: SEED, config: cfg, createdOn: localDate() }));
    finishTutorial(d);
    d.s().tasks.peaks.level = 3;
    d.s().flags.firstUpgradeCompleted = true;
    const installed = d.s().inventory.items.it_000001!;
    installed.upgrade = { pathId: installed.upgrade?.pathId ?? 'recycler', level: 2 };
    d.ok({ type: 'Noop' });
    expect(d.s().growth.machineLevelPeak).toBe(1);
    expect(d.s().growth.componentLevelPeak).toBe(0);
    expect(d.s().growth.loadoutSpinIds).toEqual([]);
    expect(d.s().growth.campaignBuyerIds).toEqual([]);
    expect(d.s().growth.paidOpportunities).toEqual({});
    expect(d.s().growth.stageR2).toBeNull();
    expect(d.s().growth.stageR3).toBeNull();
    expect(d.s().growth.stageR4).toBeNull();
    d.advance(1000, true);
    let guard = 0;
    while ((d.s().growth.live?.producedMinor ?? 0) < GROWTH_PILOT.r4ProducedValueMinor && guard < 40) {
      spinOnce(d);
      guard += 1;
    }
    const apples = d.s().inventory.fruits.apple ?? 0;
    const price = cfg.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    const sellQty = Math.min(apples, Math.ceil(GROWTH_PILOT.r4SoldValueMinor / price));
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: sellQty });
    // 产销记在当前时点。再走满窗长会把这一时点刚好推到开区间外，所以少走 1 秒，让它们留在（现在－W，现在]里。
    d.advance(GROWTH_PILOT.r4WindowActiveMs - 1000, true);
    let windowed = d.s();
    const reserve = availableFundsMinor(windowed, cfg) + 1;
    windowed = applyGrowthHook(windowed, { type: 'CampaignPaymentReserved', eventId: 'fee-1', amountMinor: reserve }, cfg);
    expect(windowed.growth.live?.full).toBe(true);
    expect(windowed.growth.live?.produceMet).toBe(true);
    expect(windowed.growth.live?.sellMet).toBe(true);
    expect(windowed.growth.live?.flowMet).toBe(true);
    expect(windowed.growth.live?.fundsMet).toBe(false);
    expect(windowed.growth.live?.allMet).toBe(false);
    const later = driver(cfg, windowed);
    later.advance(GROWTH_PILOT.r4WindowActiveMs, true);
    const released = applyGrowthHook(later.s(), { type: 'CampaignPaymentReserved', eventId: 'fee-2', amountMinor: 0 }, cfg);
    expect(released.growth.live?.fundsMet).toBe(true);
    expect(released.growth.live?.produceMet).toBe(false);
    expect(released.growth.live?.sellMet).toBe(false);
    expect(released.growth.live?.allMet).toBe(false);
    expect(released.growth.stageR4).toBeNull();
    expect(released.growth.machineLevelPeak).toBe(1);
    expect(released.growth.loadoutSpinIds).toEqual([]);
    expect(checkInvariants(released, cfg)).toEqual([]);
    const sample = evaluateGrowthWindow({
      businessMs: GROWTH_PILOT.r4WindowActiveMs,
      samples: [
        { kind: 'produce', valueMinor: 12_000, businessMs: 1_000, eventId: 'p', qtyByFruit: { apple: 480 } },
        { kind: 'sell', valueMinor: 10_000, businessMs: GROWTH_PILOT.r4WindowActiveMs, eventId: 's', qtyByFruit: { apple: 400 } },
      ],
    }, 12_000);
    expect(sample.allMet).toBe(true);
    expect(evaluateGrowthWindow({
      businessMs: GROWTH_PILOT.r4WindowActiveMs - 1,
      samples: [
        { kind: 'produce', valueMinor: 12_000, businessMs: 1_000, eventId: 'p', qtyByFruit: { apple: 480 } },
        { kind: 'sell', valueMinor: 10_000, businessMs: 1_000, eventId: 's', qtyByFruit: { apple: 400 } },
      ],
    }, 12_000).allMet).toBe(false);
  });

  it('达成之后花钱或卸件，里程碑仍在，奖励不重发', () => {
    const d = taught();
    spinOnce(d);
    d.ok({ type: 'TrackGrowthStage', stage: 'R3' });
    expect(d.s().growth.stageR1).not.toBeNull();
    const milestone = d.s().growth.stageR1;
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'InstallComponent', itemId: 'it_000001', slotId: 'slot_1' });
    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
    expect(d.s().growth.stageR1).toEqual(milestone);
    expect(d.s().machine.slots.slot_1).toBeNull();
    let rewarded = d.s();
    rewarded = applyGrowthHook(rewarded, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 }, config);
    rewarded = applyGrowthHook(rewarded, { type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 }, config);
    for (let i = 0; i < 5; i += 1) rewarded = applyGrowthHook(rewarded, { type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 }, config);
    rewarded = applyGrowthHook(rewarded, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 }, config);
    rewarded = applyGrowthHook(rewarded, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 }, config);
    const payer = driver(config, rewarded);
    const before = payer.s().wallet.cash;
    payer.ok({ type: 'ClaimGrowthReward', stage: 'R2' });
    const once = payer.s().wallet.cash;
    expect(once - before).toBe(12 * config.currency.moneyScale);
    payer.ok({ type: 'InsertCoins', amountMinor: 100 });
    expect(payer.send({ type: 'ClaimGrowthReward', stage: 'R2' })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    expect(payer.s().growth.stageR1).toEqual(milestone);
    expect(payer.s().growth.stageR2).not.toBeNull();
    expect(payer.s().growth.claimedFamilies).toEqual(['retail-v1:R2']);
    payer.reload();
    expect(payer.s().wallet.cash).toBe(once - 100);
    expect(payer.send({ type: 'ClaimGrowthReward', stage: 'R2' })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    expect(checkInvariants(payer.s(), config)).toEqual([]);
  });

  it('v14 的插件历史峰值迁进 componentLevelPeak，R3 仍不完成', () => {
    const old = newState(config);
    old.tasks.peaks.level = 3;
    old.inventory.items = {};
    const draft = structuredClone(old);
    draft.schemaVersion = 14;
    delete (draft as { growth?: unknown }).growth;
    const migrated = migratePayload(draft, 14, SCHEMA_VERSION);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.detail);
    const state = migrated.value as GameState;
    expect(state.growth.componentLevelPeak).toBeGreaterThanOrEqual(2);
    expect(state.growth.componentLevelPeak).toBe(3);
    expect(state.growth.machineLevelPeak).toBe(1);
    expect(state.growth.loadoutSpinIds).toEqual([]);
    expect(state.growth.stageR3).toBeNull();
    const currentOnly = createInitialState({ sessionId: 'peak-now-209', seed: SEED, config, createdOn: localDate() });
    const held = currentOnly.inventory.items.it_000001;
    if (held?.upgrade === null || held?.upgrade === undefined) throw new Error('没有起始插件');
    held.upgrade = { ...held.upgrade, level: 5 };
    currentOnly.tasks.peaks.level = 0;
    const raw = structuredClone(currentOnly);
    raw.schemaVersion = 14;
    delete (raw as { growth?: unknown }).growth;
    const ignored = migratePayload(raw, 14, SCHEMA_VERSION);
    expect(ignored.ok).toBe(true);
    if (!ignored.ok) throw new Error(ignored.detail);
    expect((ignored.value as GameState).growth.componentLevelPeak).toBe(0);
  });

  it('教学首抽之后的普通开奖是合格来源，教学完成后卖掉才计 r1-sale', () => {
    const cell = config.machine.cells.find((item) => item.symbolId === 'apple' && item.multiplier === 5);
    if (cell === undefined) throw new Error('没有苹果五倍格');
    const cfg = forceStop(config, cell.id);
    const d = driver(cfg, createInitialState({ sessionId: 'teach-gap-209', seed: SEED, config: cfg, createdOn: localDate() }));
    d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'power')!.repair!);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    expect(d.s().growth.excludedFruit.apple).toBe(20);
    expect(d.s().inventory.fruits.apple).toBe(20);
    spinOnce(d);
    const extra = (d.s().inventory.fruits.apple ?? 0) - 20;
    expect(extra).toBeGreaterThan(0);
    expect(d.s().growth.excludedFruit.apple).toBe(20);
    expect(d.s().growth.r1Spin).toBeNull();
    const price = cfg.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    expect(d.s().growth.samples.filter((row) => row.kind === 'produce').reduce((sum, row) => sum + row.valueMinor, 0)).toBe(extra * price);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(guideFactsComplete(d.s())).toBe(true);
    expect(d.s().growth.r1Sale).toBeNull();
    expect(d.s().growth.excludedFruit.apple).toBeUndefined();
    expect(d.s().inventory.fruits.apple).toBe(extra);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: extra });
    expect(d.s().growth.r1Sale).not.toBeNull();
    expect(d.s().growth.samples.filter((row) => row.kind === 'sell').reduce((sum, row) => sum + row.valueMinor, 0)).toBe(extra * price);
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
  });

  it('时钟走到的阶段达成立即保存；保存失败则不显示达成', () => {
    let ready = newState(config);
    ready.flags.firstUpgradeCompleted = true;
    ready.growth.r1Spin = { eventId: 'spin:ready', seq: ready.seq, businessMs: 0 };
    ready.growth.r1Goal = { eventId: 'goal:ready', seq: ready.seq, businessMs: 0 };
    ready.growth.componentLevelPeak = 2;
    ready = applyGrowthHook(ready, { type: 'MachineLevelReached', eventId: 'machine', level: 2 }, config);
    ready = applyGrowthHook(ready, { type: 'QualifiedLoadoutSpinSettled', eventId: 'loadout', spinId: 'sp_000099', componentIds: ['it_000001'] }, config);
    ready = applyGrowthHook(ready, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 }, config);
    ready = applyGrowthHook(ready, { type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 }, config);
    for (let i = 0; i < 5; i += 1) ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 }, config);
    ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 }, config);
    ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 }, config);
    expect(ready.growth.stageR1).not.toBeNull();
    expect(ready.growth.stageR2).not.toBeNull();
    expect(ready.growth.stageR3).not.toBeNull();
    ready.growth.businessMs = GROWTH_PILOT.r4WindowActiveMs - 1;
    ready.growth.samples = [
      { kind: 'produce', valueMinor: 12_000, businessMs: 1, eventId: 'produce:ready', qtyByFruit: { apple: 480 } },
      { kind: 'sell', valueMinor: 10_000, businessMs: 1, eventId: 'sell:ready', qtyByFruit: { apple: 400 } },
    ];
    ready.wallet = { ...ready.wallet, cash: 20_000 };
    ready.ledgerOpeningCash = 20_000;
    ready.ledger = [];
    ready = updateGrowth(ready, ready, [], config);
    expect(ready.growth.stageR4).toBeNull();
    expect(ready.growth.live?.full).toBe(false);
    let saved = ready;
    let reject = false;
    let writes = 0;
    const store = createStore({
      initial: ready,
      config,
      assertInvariants: true,
      advancePolicy: advancePersistPolicy,
      persist: (candidate) => {
        writes += 1;
        if (reject) return 'rejected';
        saved = candidate;
        return 'committed';
      },
    });
    const reached = store.advance(1, true);
    expect(reached.ok).toBe(true);
    if (!reached.ok) throw new Error(reached.reason);
    expect(reached.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'GrowthStageReached', stage: 'R4' })]));
    expect(writes).toBe(1);
    expect(store.getState().growth.stageR4).not.toBeNull();
    expect(renderGrowthSummary({ state: store.getState(), config } as Ctx)).toContain('已达成');
    const reloaded = createStore({ initial: structuredClone(saved), config, advancePolicy: advancePersistPolicy, persist: () => 'committed' });
    expect(reloaded.getState().growth.stageR4).toEqual(store.getState().growth.stageR4);
    reject = true;
    const failed = createStore({
      initial: ready,
      config,
      assertInvariants: true,
      advancePolicy: advancePersistPolicy,
      persist: () => 'rejected',
    });
    expect(failed.advance(1, true).ok).toBe(false);
    expect(failed.getState().growth.stageR4).toBeNull();
    expect(growthChrome(failed.getState(), config).achieved).toBe(false);
    expect(renderGrowthSummary({ state: failed.getState(), config } as Ctx)).not.toContain('已达成');
    const refreshed = createStore({ initial: structuredClone(ready), config, persist: () => 'committed' });
    expect(refreshed.getState().growth.stageR4).toBeNull();
    expect(renderGrowthSummary({ state: refreshed.getState(), config } as Ctx)).not.toContain('已达成');
  });

  it('有效经营时钟推进 24 小时并重新载入，事实和窗口都保持正确', () => {
    const cell = config.machine.cells.find((item) => item.symbolId === 'apple' && item.multiplier === 5);
    if (cell === undefined) throw new Error('没有苹果五倍格');
    const cfg = forceStop(config, cell.id);
    const d = driver(cfg, createInitialState({ sessionId: 'clock-209', seed: SEED, config: cfg, createdOn: localDate() }));
    d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'power')!.repair!);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    spinOnce(d);
    d.ok({ type: 'TrackGrowthStage', stage: 'R2' });
    let state = d.s();
    const fact = state.growth.stageR1;
    const clock = state.growth.businessMs;
    expect(fact).not.toBeNull();
    expect(state.growth.live?.producedMinor ?? 0).toBeGreaterThan(0);
    for (let i = 0; i < 86_400; i += 1) {
      const step = advanceClock(state, 1000, false, { config: cfg });
      if (!step.ok) throw new Error(step.reason);
      state = step.state;
    }
    expect(state.growth.businessMs).toBe(clock);
    for (let i = 0; i < 86_400; i += 1) {
      const step = advanceClock(state, 1000, true, { config: cfg });
      if (!step.ok) throw new Error(step.reason);
      state = step.state;
    }
    expect(state.growth.businessMs - clock).toBe(24 * 60 * 60 * 1000);
    expect(state.growth.live?.producedMinor ?? 0).toBe(0);
    expect(state.growth.stageR1).toEqual(fact);
    const decoded = decodeEnvelope(JSON.stringify(buildEnvelope(state, { seq: Math.max(1, state.seq), savedAt: 1, gameVersion: 'test', writer: { writerId: 't', writerGeneration: 1 } })), { config: cfg });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.growth.stageR1).toEqual(fact);
    expect(decoded.state.growth.businessMs).toBe(state.growth.businessMs);
    expect(decoded.state.growth.live?.producedMinor ?? 0).toBe(0);
    expect(checkInvariants(decoded.state, cfg)).toEqual([]);
  });
});
