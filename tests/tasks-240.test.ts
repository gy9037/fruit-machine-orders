import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import { TASKS, bpRatio, checkInvariants, firstRepairView, taskClaimed, taskProgress, upgradePlan } from '../src/domain';
import { offerOrders } from '../src/domain/orders';
import type { Command, GameConfig, GameState, TaskDefinition } from '../src/domain';
import { migratePayload } from '../src/persistence/migrations';
import { forceStop, newState, sampleConfig } from './helpers';
import { driver, withItems } from './t4-helpers';
import { ready118, v2Driver } from './first-repair-helpers';

type Body = Command extends infer C ? C extends Command ? Omit<C, 'meta'> : never : never;
function runner(cfg = sampleConfig(), initial = newState(cfg)) {
  let date = '2026-11-06';
  initial.tasks.daily.day = date;
  initial.wallet.cash = initial.ledgerOpeningCash = 1_000_000_000;
  initial.ledger = [];
  let saved = initial;
  const make = (s: GameState) => createStore({ initial: s, config: cfg, today: () => date, persist: candidate => { saved = candidate; return 'committed'; } });
  let store = make(initial);
  const r = {
    s: () => store.getState(),
    send: (b: Body) => store.dispatch({ ...b, meta: store.nextMeta()! } as Command),
    ok(b: Body) { const v = r.send(b); if (!v.ok) throw Error(`${b.type}: ${v.reason} ${v.detail ?? ''}`); return v; },
    reload() { store = make(structuredClone(saved)); },
    load(s: GameState) { saved = s; store = make(structuredClone(s)); },
    date(d: string) { date = d; },
    get store() { return store; },
  };
  return r;
}
function claim(r: ReturnType<typeof runner>, t: TaskDefinition, cfg: GameConfig) {
  expect(taskProgress(r.s(), t), t.id).toBe(t.target);
  const before = r.s().wallet.cash;
  const cmd = { type: 'ClaimTask' as const, taskId: t.id, meta: r.store.nextMeta()! };
  expect(r.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: false });
  expect(r.s().wallet.cash - before).toBe(t.rewardCoins * cfg.currency.moneyScale);
  expect(r.s().ledger.at(-1)).toMatchObject({ reason: 'task_reward', delta: t.rewardCoins * cfg.currency.moneyScale });
  expect(r.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true, events: [] });
  expect(r.send({ type: 'ClaimTask', taskId: t.id })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
  r.reload();
  expect(taskClaimed(r.s(), t)).toBe(true);
  expect(r.send({ type: 'ClaimTask', taskId: t.id })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
  expect(r.s().wallet.cash).toBe(before + t.rewardCoins * cfg.currency.moneyScale);
  expect(r.s().ledgerOpeningCash + r.s().ledger.reduce((n, e) => n + e.delta, 0)).toBe(r.s().wallet.cash);
}
function claimReady(r: ReturnType<typeof runner>, cfg: GameConfig, metrics: string[]) {
  for (const t of TASKS.filter(t => metrics.includes(t.metric))) if (taskProgress(r.s(), t) === t.target && !taskClaimed(r.s(), t)) claim(r, t, cfg);
}
function spin(r: ReturnType<typeof runner>) {
  r.ok({ type: 'StartSpin' });
  return r.ok({ type: 'CompleteSpin', spinId: r.s().machine.pendingSpin!.spinId });
}

describe('#240 已批任务：真实成功操作、原子领奖和存档', () => {
  it('完整任务表奖励不增减：新手24、日常68、长期415', () => {
    expect(['beginner', 'daily', 'lifetime'].map(category => TASKS.filter(t => t.category === category).reduce((a, t) => a + t.rewardCoins, 0))).toEqual([24, 68, 415]);
    expect(new Set(TASKS.map(t => t.id)).size).toBe(TASKS.length);
  });
  it('真实5000局逐次结算，抽奖次数/整果数量/有果局次数各自累计；每个阶梯真实达到后才能领', () => {
    const base = sampleConfig();
    const cfg = forceStop(base, base.machine.cells.find(c => c.symbolId === 'apple')!.id);
    const r = runner(cfg);
    r.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    r.ok({ type: 'InsertCoins', amountMinor: 1_000_000 });
    let fruitTotal = 0;
    for (let i = 1; i <= 5000; i++) {
      const cmd = { type: 'CompleteSpin' as const, spinId: 'missing', meta: r.store.nextMeta()! };
      const before = structuredClone(r.s().tasks);
      expect(r.store.dispatch(cmd).ok).toBe(false);
      expect(r.s().tasks).toEqual(before);
      const result = spin(r);
      const event = result.events.find(e => e.type === 'SpinCompleted')!;
      if (event.type !== 'SpinCompleted') throw Error('no completion');
      fruitTotal += Object.values(event.fruitGrant).reduce((a, n) => a + n, 0);
      expect(r.s().tasks.lifetime.spins).toBe(i);
      expect(r.s().tasks.lifetime.fruits).toBe(Math.min(500, fruitTotal));
      expect(r.s().tasks.lifetime.fruitSpins).toBe(Math.min(10, i));
      if (i <= 100 || i === 500 || i === 2000 || i === 5000) claimReady(r, cfg, ['spins', 'fruits', 'fruitSpins']);
    }
    expect(TASKS.filter(t => ['spins', 'fruits', 'fruitSpins'].includes(t.metric)).every(t => taskClaimed(r.s(), t))).toBe(true);
    expect(checkInvariants(r.s(), cfg)).toEqual([]);
  }, 120000);
  it('真实接单/交付300单，接单和被拒交付不计数；逐档领奖', () => {
    const cfg = sampleConfig();
    // 用已存在的一个水果模板与短补单周期制造可重复的成功操作，不改生产配置。
    cfg.orders.templates = [cfg.orders.templates.find(t => t.demands.every(d => d.kind === 'fruit'))!];
    cfg.orders.refillIntervalMs = 1;
    const initial = newState(cfg);
    for (const id of Object.keys(initial.inventory.fruits)) initial.inventory.fruits[id] = 1_000_000;
    // #255 future refills require a real joined customer; keep all delivery/reward assertions.
    cfg.customers.firstVisitMs = cfg.customers.repeatVisitMs = { min: 1000, max: 1000 };
    cfg.customers.conversion.gift = cfg.customers.conversion.giftMatched = bpRatio(10000);
    const r = runner(cfg, initial);
    r.ok({ type: 'StartCustomerFlow' }); r.ok({ type: 'Tick', deltaMs: 1000, online: true });
    const v = r.s().customers.visits[r.s().customers.activeVisitId!]!;
    r.ok({ type: 'DiscoverPreference', visitId: v.id });
    r.ok({ type: 'GiftTaste', visitId: v.id, fruitId: r.s().customers.byId[v.customerId]!.preference.fruitId });
    for (let i = 1; i <= 300; i++) {
      const visible = () => r.s().orders.offered.filter(id => r.s().orders.byId[id]!.sourceKind === 'customer');
      // #268 同一人两次需求至少隔 600 秒。这里要连续交付 300 单，下一张仍用订单生成器，不把等待算进任务计数。
      if (visible().length === 0) r.load(offerOrders(r.s(), cfg, 1, r.s().seq).state);
      const orderId = visible()[0]!;
      const before = r.s().tasks.lifetime.orders;
      expect(r.send({ type: 'DeliverOrder', orderId }).ok).toBe(false);
      r.ok({ type: 'AcceptOrder', orderId });
      expect(r.s().tasks.lifetime.orders).toBe(before);
      r.ok({ type: 'DeliverOrder', orderId });
      expect(r.s().tasks.lifetime.orders).toBe(i);
      expect(r.send({ type: 'DeliverOrder', orderId }).ok).toBe(false);
      expect(r.s().tasks.lifetime.orders).toBe(i);
      claimReady(r, cfg, ['orders']);
    }
    expect(TASKS.filter(t => t.metric === 'orders').every(t => taskClaimed(r.s(), t))).toBe(true);
    expect(checkInvariants(r.s(), cfg)).toEqual([]);
  });
  it('100个真实搜箱完成才计数；教程箱不冒充工坊箱，工坊箱新手和全部阶梯可领', () => {
    const cfg = sampleConfig();
    const r = runner(cfg);
    for (let i = 1; i <= 100; i++) {
      r.ok({ type: 'BuyBox', boxTypeId: 'workshop' });
      expect(r.s().tasks.lifetime.boxes).toBe(i - 1);
      expect(r.send({ type: 'BuyBox', boxTypeId: 'workshop' }).ok).toBe(false);
      while (r.s().boxes !== null) r.ok({ type: 'Tick', deltaMs: 1000, online: true });
      expect(r.s().tasks.lifetime.boxes).toBe(i);
      expect(r.s().tasks.lifetime.workshop).toBe(1);
      claimReady(r, cfg, ['boxes', 'workshop']);
      r.ok({ type: 'SellLowPrice', itemIds: Object.keys(r.s().inventory.items) });
    }
    expect(TASKS.filter(t => ['boxes', 'workshop'].includes(t.metric)).every(t => taskClaimed(r.s(), t))).toBe(true);
    expect(checkInvariants(r.s(), cfg)).toEqual([]);
  }, 30000);
  it('真实询问喜好与赠果入群，接待/3、5、8位入群各可领，离店到达不算接待', () => {
    const cfg = sampleConfig();
    cfg.features.customerFlow = true;
    cfg.customers.firstVisitMs = cfg.customers.repeatVisitMs = { min: 1, max: 1 };
    cfg.customers.conversion.gift = cfg.customers.conversion.giftMatched = bpRatio(10000);
    const initial = newState(cfg);
    for (const id of Object.keys(initial.inventory.fruits)) initial.inventory.fruits[id] = 10000;
    const r = runner(cfg, initial);
    r.ok({ type: 'StartCustomerFlow' });
    for (let n = 0; n < 500 && r.s().tasks.peaks.joined < 8; n++) {
      while (r.s().customers.activeVisitId === null) r.ok({ type: 'Tick', deltaMs: 1000, online: true });
      const visitId = r.s().customers.activeVisitId!;
      r.ok({ type: 'DiscoverPreference', visitId });
      const c = r.s().customers.byId[r.s().customers.visits[visitId]!.customerId]!;
      r.ok({ type: 'GiftTaste', visitId, fruitId: c.preference.fruitId });
      claimReady(r, cfg, ['joined', 'reception']);
    }
    expect(r.s().tasks.peaks.joined).toBe(8);
    expect(TASKS.filter(t => ['joined', 'reception'].includes(t.metric)).every(t => taskClaimed(r.s(), t))).toBe(true);
    expect(checkInvariants(r.s(), cfg)).toEqual([]);
  });
  it.each(['gift', 'purchase'] as const)('旧档已知喜好客人的真实%s接待仍可完成；未成交与无效操作不计', (mode) => {
    const cfg = sampleConfig(); cfg.features.customerFlow = true;
    cfg.customers.candidates = cfg.customers.candidates.slice(0, 1);
    cfg.customers.firstVisitMs = cfg.customers.repeatVisitMs = { min: 1, max: 1 };
    cfg.customers.conversion.gift = cfg.customers.conversion.giftMatched = bpRatio(10000);
    cfg.customers.conversion.purchase = cfg.customers.conversion.purchaseMatched = bpRatio(0);
    const initial = newState(cfg);
    for (const id of Object.keys(initial.inventory.fruits)) initial.inventory.fruits[id] = 1000;
    const old = runner(cfg, initial); old.ok({ type: 'StartCustomerFlow' });
    const arrive = (r: ReturnType<typeof runner>) => {
      while (r.s().customers.activeVisitId === null) r.ok({ type: 'Tick', deltaMs: 1000, online: true });
      return r.s().customers.activeVisitId!;
    };
    const first = arrive(old); old.ok({ type: 'DiscoverPreference', visitId: first });
    const fruitId = cfg.customers.candidates[0]!.preferenceFruitId;
    old.ok({ type: 'GiftTaste', visitId: first, fruitId });
    const raw = JSON.parse(JSON.stringify(old.s())); delete raw.tasks; raw.schemaVersion = 12;
    const migrated = migratePayload(raw, 12, 14); if (!migrated.ok) throw Error(migrated.detail);
    const r = runner(cfg, migrated.value as GameState);
    expect(r.s().tasks.lifetime.reception).toBe(0);
    const known = arrive(r);
    const discovered = r.ok({ type: 'DiscoverPreference', visitId: known });
    expect(discovered.events.some(e => e.type === 'PreferenceDiscovered')).toBe(false);
    expect(r.send({ type: 'GiftTaste', visitId: known, fruitId: 'unknown' }).ok).toBe(false);
    expect(r.s().tasks.lifetime.reception).toBe(0);
    const refused = r.ok({ type: 'RecommendPurchase', visitId: known, fruitId });
    expect(refused.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'PurchaseSettled', bought: false })]));
    expect(r.s().tasks.lifetime.reception).toBe(0);
    cfg.customers.conversion.purchase = cfg.customers.conversion.purchaseMatched = bpRatio(10000);
    const next = arrive(r);
    r.ok({ type: mode === 'gift' ? 'GiftTaste' : 'RecommendPurchase', visitId: next, fruitId });
    expect(r.s().tasks.lifetime.reception).toBe(1);
    claim(r, TASKS.find(t => t.id === 'beginner-visit')!, cfg);
    expect(r.send({ type: 'GiftTaste', visitId: next, fruitId }).ok).toBe(false);
    expect(r.s().tasks.lifetime.reception).toBe(1);
    expect(checkInvariants(r.s(), cfg)).toEqual([]);
  });
  it('真实升级Lv2/Lv3和安装三个不同增强槽，之后卸下不撤销已达成成就', () => {
    const cfg = sampleConfig();
    const recipes = cfg.upgrades!.edges.filter(p => p.pathId === 'ledger');
    const initial = withItems(newState(cfg), cfg, [{ defId: 'ledger' }, { defId: 'bulk' }, { defId: 'scanner' }, ...recipes.flatMap(l => l.recipe.flatMap(m => Array.from({ length: m.qty }, () => ({ defId: m.itemId }))))]);
    const r = runner(cfg, initial);
    const ids = Object.keys(initial.inventory.items);
    for (let i = 0; i < 3; i++) r.ok({ type: 'InstallComponent', itemId: ids[i]!, slotId: cfg.components.slots[i]! });
    claimReady(r, cfg, ['slots']);
    for (let i = 0; i < 2; i++) {
      const plan = upgradePlan(r.s(), cfg, ids[0]!);
      r.ok({ type: 'UpgradeComponent', itemId: ids[0]!, materialIds: plan!.materialIds! });
      claimReady(r, cfg, ['level']);
    }
    r.ok({ type: 'UninstallComponent', slotId: cfg.components.slots[0]! });
    expect(r.s().tasks.peaks.slots).toBe(3);
    expect(TASKS.filter(t => ['level', 'slots'].includes(t.metric)).every(t => taskClaimed(r.s(), t))).toBe(true);
    expect(checkInvariants(r.s(), cfg)).toEqual([]);
  });
  it('真实完成新档操作引导后才可领；跳过/提前完成不算', () => {
    const d = v2Driver();
    expect(d.send({ type: 'CompleteGuide' }).ok).toBe(false);
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', deltaMs: 1000, online: true });
    expect(d.s().tasks.lifetime.workshop).toBe(0);
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'power')!.repair!);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(d.s().tasks.guide).toBe(false);
    d.ok({ type: 'CompleteGuide' });
    const before = d.s().wallet.cash;
    d.ok({ type: 'ClaimTask', taskId: 'beginner-guide' });
    expect(d.s().wallet.cash).toBe(before + 500);
    expect(d.send({ type: 'ClaimTask', taskId: 'beginner-guide' })).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
  });
  it('本地0点过期未领档位；跨日、重开及回拨不重领；未来日从零数', () => {
    const cfg = forceStop(sampleConfig(), sampleConfig().machine.cells.find(c => c.symbolId === 'apple')!.id);
    const r = runner(cfg);
    r.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    r.ok({ type: 'InsertCoins', amountMinor: 100000 });
    for (let i = 0; i < 30; i++) spin(r);
    const ten = TASKS.find(t => t.id === 'daily-spins-10')!;
    claim(r, ten, cfg);
    r.date('2026-11-07');
    r.ok({ type: 'Tick', deltaMs: 1, online: true });
    expect(r.s().tasks.daily.counters.spins).toBe(0);
    expect(r.send({ type: 'ClaimTask', taskId: 'daily-spins-30' })).toMatchObject({ ok: false, reason: 'E_TASK_NOT_READY' });
    r.date('2026-11-06');
    r.reload();
    spin(r);
    expect(r.s().tasks.daily.counters.spins).toBe(0);
    expect(r.send({ type: 'ClaimTask', taskId: ten.id })).toMatchObject({ ok: false, reason: 'E_TASK_DATE_ROLLBACK' });
    r.date('2026-11-07');
    for (let i = 0; i < 10; i++) spin(r);
    expect(r.send({ type: 'ClaimTask', taskId: ten.id })).toMatchObject({ ok: false, reason: 'E_TASK_NOT_READY' });
    expect(r.s().tasks.dailies.legacyOpen).toBe(false);
    expect(r.s().tasks.lifetime.spins).toBe(41);
  });
  it('旧v12迁移不追认stats；引导已完成可领，当前入群/等级/槽位算进度；不补发钱', () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_1' }, { defId: 'ledger', slot: 'slot_2' }, { defId: 'scanner', slot: 'slot_3' }]);
    s.stats.spins = 5000; s.flags.firstUpgradeCompleted = true;
    const raw = JSON.parse(JSON.stringify(s)); delete raw.tasks; raw.schemaVersion = 12;
    const result = migratePayload(raw, 12, 14);
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error(result.detail);
    const migrated = result.value as GameState;
    expect(migrated.tasks.lifetime.spins).toBe(0);
    expect(migrated.tasks.guide).toBe(true);
    expect(migrated.tasks.peaks).toEqual({ joined: 0, level: 3, slots: 3 });
    expect(migrated.wallet).toEqual(s.wallet);
    expect(migrated.rng).toEqual(s.rng);
    const r = runner(cfg, migrated);
    claim(r, TASKS.find(t => t.id === 'beginner-guide')!, cfg);
    claimReady(r, cfg, ['level', 'slots']);
  });
  it('v1尚未校准的旧档迁移后完成旧校准，仍能领取引导奖励', () => {
    const raw = JSON.parse(JSON.stringify(ready118().s())); delete raw.tasks; raw.schemaVersion = 12;
    const migrated = migratePayload(raw, 12, 14); if (!migrated.ok) throw Error(migrated.detail);
    const d = driver(sampleConfig(), migrated.value as GameState);
    expect(d.s().tasks.guide).toBe(false);
    d.ok({ type: 'StartCalibration' });
    const f = d.s().firstRepair;
    if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending') throw Error('v1 pending');
    d.ok({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
    d.ok({ type: 'ClaimTask', taskId: 'beginner-guide' });
    expect(d.s().tasks.claimed).toContain('beginner-guide');
  });
  it('新日直接领取失败也立即保存高水位，重开回拨不能恢复前日未领奖励', () => {
    const cfg = forceStop(sampleConfig(), sampleConfig().machine.cells.find(c => c.symbolId === 'apple')!.id);
    const r = runner(cfg);
    r.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 }); r.ok({ type: 'InsertCoins', amountMinor: 100000 });
    for (let i = 0; i < 30; i++) spin(r);
    r.date('2026-11-07');
    expect(r.send({ type: 'ClaimTask', taskId: 'daily-spins-30' })).toMatchObject({ ok: false, reason: 'E_TASK_NOT_READY' });
    r.reload(); r.date('2026-11-06');
    expect(r.s().tasks.daily.day).toBe('2026-11-07');
    expect(r.send({ type: 'ClaimTask', taskId: 'daily-spins-30' })).toMatchObject({ ok: false, reason: 'E_TASK_DATE_ROLLBACK' });
  });
  it('余额不足、未知任务、领奖落盘失败不改变任务或钱包；同身份重试只发一次', () => {
    const cfg = sampleConfig(); const initial = newState(cfg);
    initial.tasks.guide = true;
    let allowed = false;
    const st = createStore({ initial, config: cfg, persist: () => allowed ? 'committed' : 'rejected' });
    const cmd = { type: 'ClaimTask' as const, taskId: 'beginner-guide', meta: st.nextMeta()! };
    expect(st.dispatch(cmd)).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(st.getState()).toEqual(initial);
    allowed = true;
    expect(st.dispatch(cmd).ok).toBe(true);
    expect(st.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(st.getState().wallet.cash).toBe(initial.wallet.cash + 500);
    const r = runner(cfg); const before = r.s().tasks;
    expect(r.send({ type: 'InsertCoins', amountMinor: 2_000_000_000 }).ok).toBe(false);
    expect(r.send({ type: 'ClaimTask', taskId: 'unknown' }).ok).toBe(false);
    expect(r.s().tasks).toEqual(before);
  });
});
