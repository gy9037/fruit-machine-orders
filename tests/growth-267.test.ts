// #267 整机二级、混合 LUCK 和重放。经典档的吃送灯仍由 r35b-luck 覆盖。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  apply,
  applyGrowthHook,
  checkInvariants,
  checkLoadout,
  completeSpin,
  createInitialState,
  createRng,
  firstRepairView,
  installedComponents,
  LEGACY_MIXED_RULE_VERSION,
  MIXED_RULE_VERSION,
  ruleFor,
  settleStops,
  startSpin,
  SYSTEMS_PILOT,
  SYSTEMS_PILOT_ID,
  trainRoute,
} from '../src/domain';
import type { GameConfig, GameState, PendingSpin } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { migratePayload } from '../src/persistence/migrations';
import { newState, sampleConfig } from './helpers';
import { driver, withItems } from './t4-helpers';

const config = sampleConfig();

function legacy(cfg: GameConfig = config): GameState {
  const state = newState(cfg);
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: cfg.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  return state;
}

function upgraded(sales = 4000, cash = 8000): GameState {
  const state = legacy();
  state.growth.paidFruitBaseMinor = sales;
  state.wallet = { ...state.wallet, cash };
  state.ledgerOpeningCash = cash;
  state.ledger = [];
  return state;
}

function arm(state: GameState): GameState {
  return {
    ...state,
    machine: {
      ...state.machine,
      level: 2,
      upgradeTxnId: 'armed',
      ruleProfile: 'mixed',
      credit: { value: { num: 5_000_000, den: 1 } },
      bets: { ...state.machine.bets, apple: 1 },
    },
    growth: { ...state.growth, machineLevelPeak: 2 },
  };
}

function until(base: GameState, pred: (pending: PendingSpin) => boolean): GameState {
  for (let seed = 1; seed <= 6000; seed++) {
    const rng = createRng([seed, 267, 3, 1]);
    const drawn = startSpin({ ...base, rng }, config);
    if (!drawn.ok || drawn.state.machine.pendingSpin === null || !pred(drawn.state.machine.pendingSpin)) continue;
    const applied = apply({ ...base, rng }, { type: 'StartSpin', meta: { sessionId: base.sessionId, seq: base.lastCommandSeq + 1 } }, { config });
    if (!applied.ok) throw new Error(applied.reason);
    return applied.state;
  }
  throw new Error('6000 个种子里没有需要的开奖');
}

describe('整机二级', () => {
  it('营业不足、余额不足和零金币都拒绝，不扣款', () => {
    const poor = driver(config, upgraded(3999, 8000));
    expect(poor.send({ type: 'UpgradeMachine', txnId: 'low-sales' })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(poor.s().machine.level).toBe(1);
    expect(poor.s().wallet.cash).toBe(8000);
    const short = driver(config, upgraded(4000, 1000));
    const rejected = short.send({ type: 'UpgradeMachine', txnId: 'short' });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) throw new Error('余额不足不应成功');
    expect(rejected.reason).toBe('E_INSUFFICIENT_FUNDS');
    expect(rejected.detail).toContain('还差');
    expect(short.s().wallet.cash).toBe(1000);
    const zero = driver(config, upgraded(4000, 0));
    expect(zero.send({ type: 'UpgradeMachine', txnId: 'zero' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS' });
    expect(zero.s().machine.level).toBe(1);
    expect(zero.s().growth.machineLevelPeak).toBe(1);
  });

  it('重复事务只扣一次；保存失败不扣款；成功后仍是经典档', () => {
    const run = driver(config, upgraded());
    const before = run.s().wallet.cash;
    const events = run.ok({ type: 'UpgradeMachine', txnId: 'txn-once' });
    expect(events).toEqual([expect.objectContaining({ type: 'MachineLevelReached', eventId: 'machine-level:txn-once', level: 2 })]);
    expect(run.s().wallet.cash).toBe(before - 3600);
    expect(run.s().machine.level).toBe(2);
    expect(run.s().machine.ruleProfile).toBe('classic');
    expect(run.s().growth.machineLevelPeak).toBe(2);
    expect(run.s().machine.credit?.value).toEqual(upgraded().machine.credit?.value);
    run.ok({ type: 'UpgradeMachine', txnId: 'txn-once' });
    expect(run.s().wallet.cash).toBe(before - 3600);
    expect(run.send({ type: 'UpgradeMachine', txnId: 'txn-other' })).toMatchObject({ ok: false });
    expect(run.s().wallet.cash).toBe(before - 3600);

    let reject = true;
    let kept = upgraded();
    const store = createStore({
      initial: kept,
      config,
      assertInvariants: true,
      persist: (candidate) => {
        if (reject) return 'rejected';
        kept = candidate;
        return 'committed';
      },
    });
    expect(store.dispatch({ type: 'UpgradeMachine', meta: store.nextMeta()!, txnId: 'txn-save' }).ok).toBe(false);
    expect(store.getState().wallet.cash).toBe(8000);
    expect(store.getState().machine.level).toBe(1);
    reject = false;
    expect(store.dispatch({ type: 'UpgradeMachine', meta: store.nextMeta()!, txnId: 'txn-save' }).ok).toBe(true);
    expect(store.getState().wallet.cash).toBe(4400);
    expect(store.getState().machine.level).toBe(2);
  });

  it('首修不算整机二级', () => {
    const fresh = createInitialState({ sessionId: 'repair-267', seed: [267, 2, 2, 2], config, createdOn: '2026-11-14' });
    const run = driver(config, fresh);
    const drive = firstRepairView(run.s()).parts.find((part) => part.role === 'drive')?.repair;
    if (drive === undefined || drive === null) throw new Error('没有传动修理');
    run.ok(drive);
    expect(run.s().machine.level).toBe(1);
    run.ok({ type: 'BuyFirstRepairBox' });
    while (run.s().boxes !== null) run.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    const power = firstRepairView(run.s()).parts.find((part) => part.role === 'power')?.repair;
    if (power === undefined || power === null) throw new Error('没有电源修理');
    run.ok(power);
    expect(run.s().flags.firstUpgradeCompleted).toBe(true);
    expect(run.s().machine.level).toBe(1);
    expect(run.s().growth.machineLevelPeak).toBe(1);
  });

  it('教学库存和物品兜售不进累计，之后的付费卖果才累计', () => {
    const state = legacy();
    state.inventory = { ...state.inventory, fruits: { ...state.inventory.fruits, apple: 20 } };
    state.growth = { ...state.growth, excludedFruit: { apple: 20 } };
    const run = driver(config, state);
    run.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(run.s().growth.paidFruitBaseMinor).toBe(0);
    run.s().inventory.fruits.apple = 4;
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    const sold = driver(config, run.s());
    sold.ok({ type: 'SellFruit', fruitId: 'apple', qty: 4 });
    expect(sold.s().growth.paidFruitBaseMinor).toBe(4 * price);
    const junked = withItems(sold.s(), config, [{ defId: 'stranded_hookup_wire' }]);
    const afterJunk = driver(config, junked);
    const before = afterJunk.s().growth.paidFruitBaseMinor;
    const junkId = Object.values(afterJunk.s().inventory.items).find((item) => item.defId === 'stranded_hookup_wire')!.id;
    afterJunk.ok({ type: 'SellLowPrice', itemIds: [junkId] });
    expect(afterJunk.s().growth.paidFruitBaseMinor).toBe(before);
    afterJunk.s().inventory.fruits.apple = 1;
    afterJunk.ok({ type: 'StartCustomerFlow' });
    const arrived = afterJunk.s();
    afterJunk.advance(arrived.customers.nextVisitAtMs - arrived.timers.visitElapsedMs);
    const visitId = afterJunk.s().customers.activeVisitId;
    expect(visitId).not.toBeNull();
    afterJunk.ok({ type: 'GiftTaste', visitId: visitId!, fruitId: 'apple' });
    expect(afterJunk.s().growth.paidFruitBaseMinor).toBe(before);
    expect(afterJunk.s().inventory.fruits.apple).toBe(0);
  });
});

describe('混合 LUCK', () => {
  const base = arm(legacy());

  it('吃灯、送1灯、送2灯、送3灯和火车各有一局真实结算，两层频率不混', () => {
    const plays = ['eat', 'gift1', 'gift2', 'gift3', 'train'] as const;
    for (const play of plays) {
      const state = until(base, (pending) => pending.luck?.playId === play);
      const pending = state.machine.pendingSpin!;
      expect(pending.rule.pilot).toBe(false);
      expect(pending.rule.ruleVersion).toBe('m1-luck-baseline-1');
      expect(pending.rule.ruleVersion).toBe(MIXED_RULE_VERSION);
      expect(MIXED_RULE_VERSION).not.toBe(SYSTEMS_PILOT_ID);
      expect(LEGACY_MIXED_RULE_VERSION).toBe(SYSTEMS_PILOT_ID);
      expect(pending.rule.weightProfileId).toBe('baseline');
      expect(pending.rule.mainWeights).toEqual([...SYSTEMS_PILOT.profiles.baseline.weights]);
      expect(pending.rule.mainOutcome).toBe('luck');
      expect(pending.rule.luckWeights).toEqual(SYSTEMS_PILOT.outcomes);
      expect(pending.rule.mainWeights.reduce((sum, weight) => sum + weight, 0)).toBeGreaterThan(0);
      expect(pending.rule.settlementId).toBe(pending.spinId);
      const done = completeSpin(state, { type: 'CompleteSpin', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 }, spinId: pending.spinId });
      expect(done.ok).toBe(true);
    }
    const counts = { eat: 0, gift1: 0, gift2: 0, gift3: 0, train: 0 };
    let luck = 0;
    let rng = createRng([267, 11, 3, 9]);
    const spins = 8000;
    for (let i = 0; i < spins; i++) {
      const drawn = startSpin({ ...base, rng }, config);
      if (!drawn.ok || drawn.state.machine.pendingSpin === null) throw new Error('抽样失败');
      const pending = drawn.state.machine.pendingSpin;
      if (pending.luck !== null) {
        luck += 1;
        counts[pending.luck.playId] += 1;
        expect(pending.rule.luckWeights).toEqual(SYSTEMS_PILOT.outcomes);
      } else {
        expect(pending.rule.luckWeights).toBeNull();
        expect(pending.rule.mainOutcome).toBe('normal');
      }
      rng = drawn.state.rng;
    }
    expect(luck / spins).toBeGreaterThan(0.045);
    expect(luck / spins).toBeLessThan(0.075);
    expect(counts.eat / luck).toBeGreaterThan(0.14);
    expect(counts.eat / luck).toBeLessThan(0.29);
    expect(counts.gift1 / luck).toBeGreaterThan(0.14);
    expect(counts.gift1 / luck).toBeLessThan(0.29);
    expect(counts.gift2 / luck).toBeGreaterThan(0.06);
    expect(counts.gift2 / luck).toBeLessThan(0.2);
    expect(counts.gift3 / luck).toBeGreaterThan(0.02);
    expect(counts.gift3 / luck).toBeLessThan(0.12);
    expect(counts.train / luck).toBeGreaterThan(0.3);
    expect(counts.train / luck).toBeLessThan(0.5);
    expect(counts.train / spins).toBeLessThan(0.045);
  });

  it('火车起点 4 和起点 8 按合同分格结算，并覆盖零奖、同图、多押、吃灯和环绕', () => {
    const apples = until({ ...base, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 1, papaya: 1, orange: 0, watermelon: 0, bar: 0 } } }, (pending) => pending.rule.train?.start === 4);
    const pending = apples.machine.pendingSpin!;
    expect(pending.rule.train?.route).toEqual([4, 5, 6]);
    expect(pending.stops.slice(1)).toEqual([4, 5, 6]);
    expect(pending.base.map((row) => [row.cellIndex, row.symbolId, row.multiplier, row.rawScore])).toEqual([
      [4, 'apple', 5, 5],
      [5, 'apple', 3, 3],
      [6, 'papaya', 15, 15],
    ]);
    expect(pending.fruitGrant).toEqual({ apple: 32, papaya: 30 });
    expect(pending.newRemainders).toEqual({ apple: 0, papaya: 0 });
    const finished = apply(apples, { type: 'CompleteSpin', meta: { sessionId: apples.sessionId, seq: apples.lastCommandSeq + 1 }, spinId: pending.spinId }, { config });
    expect(finished.ok).toBe(true);
    if (!finished.ok) throw new Error(finished.reason);
    expect(finished.state.inventory.fruits.apple).toBe(32);
    expect(finished.state.inventory.fruits.papaya).toBe(30);
    expect(checkInvariants(finished.state, config)).toEqual([]);

    const mixed = until({ ...base, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 1, watermelon: 1 } } }, (row) => row.rule.train?.start === 8);
    const luck = mixed.machine.pendingSpin!;
    expect(luck.rule.train?.route).toEqual([8, 9, 10]);
    expect(luck.luck?.lamps.map((lamp) => [lamp.cellIndex, lamp.result])).toEqual([
      [8, 'payout'],
      [9, 'eaten'],
      [10, 'payout'],
    ]);
    expect(luck.stops).toHaveLength(4);
    expect(luck.fruitGrant).toEqual({ watermelon: 3, apple: 20 });

    const empty = until({ ...base, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 0, bar: 1 } } }, (row) => row.luck?.playId === 'train' && (row.rule.train?.route.every((cell) => config.machine.cells[cell]?.symbolId !== 'bar') ?? false));
    expect(empty.machine.pendingSpin?.fruitGrant).toEqual({});
    expect(empty.machine.pendingSpin?.pointGrant).toBe(0);

    const wrapped = until(base, (row) => row.rule.train?.start === 23);
    expect(wrapped.machine.pendingSpin?.rule.train?.route).toEqual(trainRoute(23, 24));
    expect(wrapped.machine.pendingSpin?.rule.train?.route).toEqual([23, 0, 1]);

    const remainder = until({ ...base, machine: { ...base.machine, bets: { ...base.machine.bets, apple: 0, orange: 1 } } }, (row) => (row.rule.train?.route.includes(11) ?? false) && (row.luck?.lamps.some((lamp) => lamp.cellIndex === 11 && lamp.result === 'payout') ?? false));
    expect(remainder.machine.pendingSpin?.newRemainders.orange).toBe(20);

    const split = settleStops(config, { apple: 1, papaya: 1 }, {}, [9, 4, 5, 6], { num: 1, den: 7 });
    expect(split.valueAfterModifiers.apple).toBe(113);
    expect(split.fruitGrant.apple).toBe(4);
    expect(split.newRemainders.apple).toBe(13);
  });
});

describe('切换、旧局和重放', () => {
  it('合法配装可以换到二级档再换回经典档；超限配装被拒且原状态不变', () => {
    const run = driver(config, upgraded());
    run.ok({ type: 'UpgradeMachine', txnId: 'switch' });
    const mild = withItems(run.s(), config, [{ defId: 'scanner', upgrade: { pathId: 'scanner', level: 1 }, slot: 'slot_1' }]);
    expect(checkLoadout(installedComponents(mild.machine.slots, mild.inventory.items, config), config, ruleFor(config, 'mixed'))).toBeNull();
    const switched = driver(config, mild);
    switched.ok({ type: 'SetRuleProfile', profile: 'mixed' });
    expect(switched.s().machine.ruleProfile).toBe('mixed');
    switched.ok({ type: 'SetRuleProfile', profile: 'classic' });
    expect(switched.s().machine.ruleProfile).toBe('classic');
    const notAudited = apply(switched.s(), { type: 'SetRuleProfile', profile: 'generous' as 'mixed', meta: { sessionId: switched.s().sessionId, seq: switched.s().lastCommandSeq + 1 } }, { config });
    expect(notAudited.ok).toBe(false);
    expect(switched.s().machine.ruleProfile).toBe('classic');

    const armed = driver(config, upgraded());
    armed.ok({ type: 'UpgradeMachine', txnId: 'cross' });
    const crossed = withItems(armed.s(), config, [
      { defId: 'bar_focus', upgrade: { pathId: 'bar_focus', level: 3 }, slot: 'slot_1' },
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_2' },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 1 }, slot: 'slot_3' },
    ]);
    const cross = driver(config, crossed);
    const crossCash = cross.s().wallet.cash;
    const crossSlots = { ...cross.s().machine.slots };
    const crossRefused = cross.send({ type: 'SetRuleProfile', profile: 'mixed' });
    expect(crossRefused.ok).toBe(false);
    if (crossRefused.ok) throw new Error('交叉配装不应换档');
    expect(crossRefused.reason).toBe('E_RTP_CAP');
    expect(crossRefused.detail).toContain('期望');
    expect(cross.s().machine.ruleProfile).toBe('classic');
    expect(cross.s().machine.slots).toEqual(crossSlots);
    expect(cross.s().wallet.cash).toBe(crossCash);

    const over = withItems(switched.s(), config, [
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 3 } },
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 } },
      { defId: 'recycler', upgrade: { pathId: 'recycler', level: 3 } },
    ]);
    const blocked = driver(config, over);
    blocked.ok({ type: 'SetRuleProfile', profile: 'mixed' });
    const ids = ['efficiency', 'bulk', 'recycler'].map((defId) => Object.values(blocked.s().inventory.items).find((item) => item.defId === defId && item.location === 'warehouse')!.id);
    let refused = false;
    for (const [index, itemId] of ids.entries()) {
      const before = structuredClone(blocked.s().machine.slots);
      const cash = blocked.s().wallet.cash;
      const result = blocked.send({ type: 'InstallComponent', itemId, slotId: `slot_${index + 1}` });
      if (!result.ok) {
        expect(result.reason).toBe('E_RTP_CAP');
        expect(result.detail).toContain('×');
        expect(blocked.s().machine.slots).toEqual(before);
        expect(blocked.s().machine.ruleProfile).toBe('mixed');
        expect(blocked.s().wallet.cash).toBe(cash);
        refused = true;
        break;
      }
    }
    expect(refused, '三级节能、增产和回收一起装应被二级档拒绝').toBe(true);
    blocked.ok({ type: 'SetRuleProfile', profile: 'classic' });
    expect(blocked.s().machine.ruleProfile).toBe('classic');
  });

  function v15(state: GameState, samples: GameState['growth']['samples'], cash: number): GameState {
    const raw = structuredClone(state) as unknown as Record<string, any>;
    raw.schemaVersion = 15;
    raw.wallet = { ...raw.wallet, cash };
    raw.ledgerOpeningCash = cash;
    raw.ledger = [];
    delete raw.machine.level;
    delete raw.machine.ruleProfile;
    delete raw.machine.upgradeTxnId;
    delete raw.growth.paidFruitBaseMinor;
    raw.growth.samples = samples;
    const migrated = migratePayload(raw, 15, 16);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.detail);
    return migrated.value as GameState;
  }

  const sell = (valueMinor: number, eventId: string) => ({ kind: 'sell' as const, valueMinor, businessMs: 1, eventId, qtyByFruit: { apple: 1 } });

  it('v15 仍留着的卖果记录在迁移后计入累计，够钱就只扣一次 36 币', () => {
    const state = v15(legacy(), [sell(2500, 'sell:a'), sell(1500, 'sell:b'), { kind: 'produce', valueMinor: 9999, businessMs: 1, eventId: 'produce:x', qtyByFruit: { apple: 1 } }], 8000);
    expect(state.growth.paidFruitBaseMinor).toBe(4000);
    const run = driver(config, state);
    const before = run.s().wallet.cash;
    run.ok({ type: 'UpgradeMachine', txnId: 'from-samples' });
    expect(run.s().wallet.cash).toBe(before - 3600);
    expect(run.s().machine.level).toBe(2);
    run.ok({ type: 'UpgradeMachine', txnId: 'from-samples' });
    expect(run.s().wallet.cash).toBe(before - 3600);
  });

  it('v15 没有卖出记录时累计是 0，升级被拒并显示缺口', () => {
    const empty = v15(legacy(), [], 8000);
    expect(empty.growth.paidFruitBaseMinor).toBe(0);
    const produceOnly = v15(legacy(), [{ kind: 'produce', valueMinor: 4000, businessMs: 1, eventId: 'produce:only', qtyByFruit: { apple: 160 } }], 8000);
    expect(produceOnly.growth.paidFruitBaseMinor).toBe(0);
    const run = driver(config, produceOnly);
    const rejected = run.send({ type: 'UpgradeMachine', txnId: 'no-sales' });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) throw new Error('没有卖果不应升级');
    expect(rejected.detail).toContain('0/4000');
    expect(run.s().machine.level).toBe(1);
    expect(run.s().wallet.cash).toBe(8000);
  });

  it('v15 余额很高但没有卖出记录时不从余额倒推', () => {
    const state = v15(legacy(), [], 500_000);
    expect(state.growth.paidFruitBaseMinor).toBe(0);
    expect(state.wallet.cash).toBe(500_000);
    const run = driver(config, state);
    expect(run.send({ type: 'UpgradeMachine', txnId: 'rich' }).ok).toBe(false);
    expect(run.s().growth.paidFruitBaseMinor).toBe(0);
    expect(run.s().wallet.cash).toBe(500_000);
  });

  it('旧档 pending 按原快照兑现', () => {
    const run = driver(config, legacy());
    run.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    run.fundAndSpin();
    const pending = structuredClone(run.s().machine.pendingSpin!);
    const raw = structuredClone(run.s()) as unknown as Record<string, any>;
    raw.schemaVersion = 15;
    delete raw.machine.level;
    delete raw.machine.ruleProfile;
    delete raw.machine.upgradeTxnId;
    delete raw.growth.paidFruitBaseMinor;
    delete raw.machine.pendingSpin.rule;
    delete raw.machine.pendingSpin.luck?.playId;
    const migrated = migratePayload(raw, 15, 16);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.detail);
    const state = migrated.value as GameState;
    expect(state.machine.pendingSpin?.fruitGrant).toEqual(pending.fruitGrant);
    expect(state.machine.pendingSpin?.stops).toEqual(pending.stops);
    expect(state.machine.pendingSpin?.rule.profile).toBe('classic');
    expect(state.machine.level).toBe(1);
    expect(state.growth.paidFruitBaseMinor).toBe(0);
    const done = apply(state, { type: 'CompleteSpin', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 }, spinId: pending.spinId }, { config });
    expect(done.ok).toBe(true);
    if (!done.ok) throw new Error(done.reason);
    for (const [fruit, qty] of Object.entries(pending.fruitGrant)) expect(done.state.inventory.fruits[fruit]).toBe((run.s().inventory.fruits[fruit] ?? 0) + qty);
  });

  it('旧二级档 pending 读档后按原快照兑现，不重抽、不重发', () => {
    const drawn = until(arm(legacy()), (pending) => pending.luck?.playId === 'gift1');
    const pending = drawn.machine.pendingSpin!;
    const snapshot = structuredClone(pending);
    const legacyState: GameState = {
      ...drawn,
      machine: {
        ...drawn.machine,
        pendingSpin: {
          ...pending,
          rule: { ...pending.rule, ruleVersion: LEGACY_MIXED_RULE_VERSION, pilot: true },
        },
      },
    };
    expect(checkInvariants(legacyState, config)).toEqual([]);
    const env = buildEnvelope(legacyState, { seq: legacyState.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'w', writerGeneration: 1 } });
    const decoded = decodeEnvelope(JSON.stringify(env), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    const loaded = decoded.state;
    const loadedPending = loaded.machine.pendingSpin;
    expect(loadedPending?.rule.ruleVersion).toBe('m1-growth-systems-candidate-2');
    expect(loadedPending?.rule.pilot).toBe(true);
    expect(loadedPending?.stops).toEqual(snapshot.stops);
    expect(loadedPending?.luck).toEqual(snapshot.luck);
    expect(loadedPending?.fruitGrant).toEqual(snapshot.fruitGrant);
    expect(loadedPending?.pointGrant).toBe(snapshot.pointGrant);
    expect(loadedPending?.rule.mainWeights).toEqual(snapshot.rule.mainWeights);
    expect(loadedPending?.rule.luckWeights).toEqual(snapshot.rule.luckWeights);
    expect(loaded.rng).toEqual(legacyState.rng);
    const done = apply(loaded, { type: 'CompleteSpin', meta: { sessionId: loaded.sessionId, seq: loaded.lastCommandSeq + 1 }, spinId: snapshot.spinId }, { config });
    expect(done.ok).toBe(true);
    if (!done.ok) throw new Error(done.reason);
    expect(done.state.rng).toEqual(loaded.rng);
    expect(done.state.machine.lastSpin?.stops).toEqual(snapshot.stops);
    expect(done.state.machine.lastSpin?.fruitGrant).toEqual(snapshot.fruitGrant);
    expect(done.state.machine.lastSpin?.luck).toEqual(snapshot.luck);
    expect(done.state.machine.lastSpin?.rule.ruleVersion).toBe(LEGACY_MIXED_RULE_VERSION);
    expect(done.state.machine.lastSpin?.rule.pilot).toBe(true);
    expect(done.state.machine.pendingSpin).toBeNull();
    for (const [fruit, qty] of Object.entries(snapshot.fruitGrant)) {
      expect(done.state.inventory.fruits[fruit]).toBe((loaded.inventory.fruits[fruit] ?? 0) + qty);
    }
    const fruits = { ...done.state.inventory.fruits };
    const again = apply(done.state, { type: 'CompleteSpin', meta: { sessionId: done.state.sessionId, seq: done.state.lastCommandSeq + 1 }, spinId: snapshot.spinId }, { config });
    expect(again.ok).toBe(false);
    expect(done.state.inventory.fruits).toEqual(fruits);
    expect(checkInvariants(done.state, config)).toEqual([]);
  });

  it('新标识配 pilot true、旧标识配 pilot false 都会被不变式拒绝', () => {
    const drawn = until(arm(legacy()), (pending) => pending.luck !== null);
    const pending = drawn.machine.pendingSpin!;
    const withRule = (ruleVersion: string, pilot: boolean): GameState => ({
      ...drawn,
      machine: { ...drawn.machine, pendingSpin: { ...pending, rule: { ...pending.rule, ruleVersion, pilot } } },
    });
    const officialOn = checkInvariants(withRule(MIXED_RULE_VERSION, true), config);
    const legacyOff = checkInvariants(withRule(LEGACY_MIXED_RULE_VERSION, false), config);
    expect(officialOn.some((line) => line.includes('混合档必须是旧标识且 pilot 为 true，或正式标识且 pilot 为 false'))).toBe(true);
    expect(legacyOff.some((line) => line.includes('混合档必须是旧标识且 pilot 为 true，或正式标识且 pilot 为 false'))).toBe(true);
    expect(checkInvariants(withRule(MIXED_RULE_VERSION, false), config)).toEqual([]);
    expect(checkInvariants(withRule(LEGACY_MIXED_RULE_VERSION, true), config)).toEqual([]);
    const classic = withRule('classic', false);
    if (classic.machine.pendingSpin) {
      classic.machine.pendingSpin = { ...classic.machine.pendingSpin, rule: { ...classic.machine.pendingSpin.rule, profile: 'classic', ruleVersion: 'classic', pilot: false } };
    }
    expect(checkInvariants(classic, config).some((line) => line.includes('经典档不能标成试跑'))).toBe(false);
  });

  it('刷新、再完成和重放不重发', () => {
    const run = driver(config, arm(legacy()));
    run.fundAndSpin();
    const pending = run.s().machine.pendingSpin!;
    const grant = { ...pending.fruitGrant };
    run.reload();
    expect(run.s().machine.pendingSpin?.spinId).toBe(pending.spinId);
    expect(run.s().machine.pendingSpin?.fruitGrant).toEqual(grant);
    run.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const fruits = { ...run.s().inventory.fruits };
    expect(run.send({ type: 'CompleteSpin', spinId: pending.spinId }).ok).toBe(false);
    expect(run.s().inventory.fruits).toEqual(fruits);
    run.reload();
    expect(run.s().inventory.fruits).toEqual(fruits);
    expect(run.s().machine.lastSpin?.rule.settlementId).toBe(pending.spinId);
  });

  it('MachineLevelReached 和 QualifiedLoadoutSpinSettled 各按 eventId 只计一次', () => {
    const run = driver(config, withItems(upgraded(), config, [{ defId: 'scanner', upgrade: { pathId: 'scanner', level: 2 }, slot: 'slot_1' }]));
    run.ok({ type: 'UpgradeMachine', txnId: 'level-once' });
    expect(run.s().growth.machineLevelPeak).toBe(2);
    run.ok({ type: 'SetRuleProfile', profile: 'mixed' });
    run.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    run.fundAndSpin();
    const spinId = run.s().machine.pendingSpin!.spinId;
    const events = run.ok({ type: 'CompleteSpin', spinId });
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'QualifiedLoadoutSpinSettled', eventId: `loadout:${spinId}`, spinId })]));
    expect(run.s().growth.loadoutSpinIds).toEqual([spinId]);
    const once = applyGrowthHook(run.s(), { type: 'QualifiedLoadoutSpinSettled', eventId: `loadout:${spinId}`, spinId, componentIds: ['it_000002'] }, config);
    expect(once.growth.loadoutSpinIds).toEqual([spinId]);
    const level = applyGrowthHook(once, { type: 'MachineLevelReached', eventId: 'machine-level:level-once', level: 2 }, config);
    expect(level.growth.machineLevelPeak).toBe(2);
    expect(level.growth.seenHookIds.filter((id) => id === 'machine-level:level-once')).toHaveLength(1);
  });
});
