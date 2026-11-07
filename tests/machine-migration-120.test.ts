import { expectedMigratedOrders } from './helpers';
// #120 迁移验收：m1-economy-3（及更早链）旧档 → m1-economy-4 机台分账与三级升级。
// 证据分类：[合法前置档] 在旧配置下用真实命令（买箱、开奖）构造并先过旧配置不变量，再降为旧程序 v7 存档文本；
// [注入] 改写旧配置副本或存储写失败（只改测试副本）。迁移矩阵：仓库／已装／未揭晓箱内旧节能 → efficiency_legacy 一级，
// 其余 7 种 → 同名新版一级；现金、冻结、库存、订单、箱快照与已扣款待开奖原样；机台余额 0；不自动转换。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import { checkInvariants, createInitialState, creditBalance, currentModifiers, legacyConversion, migrateMachineRules } from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { affectedLegacyState, asV3Text, asV5Text, buildLegacy } from './fruit-103-helpers';
import { bundledLegacyConfigs, economy2Config, economy3Config, economy4Config, forceStop, seedNextStop, newState, sampleConfig, SEED, withoutMachineMigration } from './helpers';
import { makeTab, MockLockManager, saveManager } from './t5-helpers';
import { publicOrderDriver as driver, fixedBox, itemId, withItems } from './t4-helpers';

const config = sampleConfig();
const e3 = economy3Config();
const legacyConfigs = bundledLegacyConfigs(config);
type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

/** 降为旧程序 v7 存档文本：去掉 v8 字段（水果机账、实例路径、开奖机台扣分与水果机迁移记录）。 */
function asV7Text(state: GameState, seq = 9): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 7;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.machine.credit;
  delete raw.flags.machineMigration;
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  for (const it of Object.values(raw.inventory.items) as Array<Record<string, unknown>>) delete it.upgrade;
  if (raw.machine.pendingSpin) delete raw.machine.pendingSpin.credit;
  if (raw.machine.lastSpin) delete raw.machine.lastSpin.credit;
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq, savedAt: 1, gameVersion: 'legacy-v7', writer: { writerId: 'old-tab', writerGeneration: 4 } }));
}

function decode(text: string, cfg: GameConfig = config) {
  const d = decodeEnvelope(text, { config: cfg, legacyConfigs: bundledLegacyConfigs(cfg) });
  if (!d.ok) throw new Error(`${d.failure}: ${d.detail}`);
  return d;
}

/** e3 合法前置档：旧节能已装＋仓库一件、增产已装、教程回收分拣器，履约中订单冻结；再买一只只出节能的工坊箱（入场中）。 */
function e3WithBox(): GameState {
  const base = withItems(newState(e3), e3, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'efficiency' }, { defId: 'bulk', slot: 'slot_2' }, { defId: 'recycler' }]);
  const boxCfg = fixedBox(e3, 'workshop', { count: 3, defId: 'efficiency' });
  const d = driver(boxCfg, base);
  d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
  d.ok({ type: 'BuyBox', boxTypeId: 'workshop' });
  expect(checkInvariants(d.s(), e3)).toEqual([]);
  return d.s();
}

/** e3 合法前置档：旧节能已装时押苹果 4 注、已从钱包扣 4 × 0.90 币，待开奖未完成（落点固定 apple_1）。 */
function e3WithPending(): GameState {
  const base = withItems(newState(e3), e3, [{ defId: 'efficiency', slot: 'slot_1' }]);
  const store = createStore({ initial: base, config: forceStop(e3, 'apple_1'), assertInvariants: true });
  const send = (body: Body) => store.dispatch({ ...body, meta: store.nextMeta()! } as Command);
  send({ type: 'SetBet', symbolId: 'apple', amount: 4 });
  expect(send({ type: 'StartSpin' }).ok).toBe(true);
  const s = store.getState();
  expect(s.machine.pendingSpin).toMatchObject({ cost: 360, valueAfterModifiers: { apple: 1700 } });
  expect(checkInvariants(s, e3)).toEqual([]);
  return s;
}

describe('#120 迁移矩阵 m1-economy-3 → m1-economy-4 [合法前置档]', () => {
  it('仓库／已装／箱内旧节能都标为旧版 0.90／0.85，其余组件为同名一级；现金、冻结、库存、订单、箱快照原样，机台余额 0', () => {
    const before = e3WithBox();
    const decoded = decode(asV7Text(before));
    expect(decoded).toMatchObject({ migratedFrom: 7, configMigratedFrom: e3.key, configSteps: ['machine', 'point', 'luck'] });
    const after = decoded.state;
    expect(checkInvariants(after, config)).toEqual([]);
    expect(after.configId).toBe(config.key);
    expect(after.wallet).toEqual(before.wallet);
    expect(after.orders).toEqual(expectedMigratedOrders(before.orders));
    expect(after.boxes).toEqual(before.boxes);
    expect(after.shop).toEqual(before.shop);
    expect(after.ledger).toEqual(before.ledger);
    expect(withoutMachineMigration(after)).toEqual(withoutMachineMigration(before));
    const byPath = Object.values(after.inventory.items).map((it) => [it.id, it.defId, it.location, it.upgrade]);
    expect(byPath).toEqual([
      [itemId(1), 'efficiency', 'installed', { pathId: 'efficiency_legacy', level: 1 }],
      [itemId(2), 'efficiency', 'warehouse', { pathId: 'efficiency_legacy', level: 1 }],
      [itemId(3), 'bulk', 'installed', { pathId: 'bulk', level: 1 }],
      [itemId(4), 'recycler', 'warehouse', { pathId: 'recycler', level: 1 }],
      [itemId(5), 'efficiency', 'box', { pathId: 'efficiency_legacy', level: 1 }],
      [itemId(6), 'efficiency', 'box', { pathId: 'efficiency_legacy', level: 1 }],
      [itemId(7), 'efficiency', 'box', { pathId: 'efficiency_legacy', level: 1 }],
    ]);
    expect(after.machine.credit).toEqual({ value: { num: 0, den: 1 } });
    // #141 R5B：机台迁移仍以 m1-economy-4 为目标，再由积分规则步迁到当前 e5。
    expect(after.flags.machineMigration).toEqual({ fromConfigId: e3.key, toConfigId: 'm1@m1-economy-4', atSeq: before.seq, components: 7, legacyComponents: 5 });
    expect(after.flags.pointRuleMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-4', toConfigId: 'm1@m1-economy-5' });
    expect(after.flags.luckRuleMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-5', toConfigId: config.key });
    // 旧节能＋增产：每分成本 0.90 × 1.20 = 1.08 币，奖励 0.85 × 1.15 逐件取整 = 0.9775（与迁移前每局 cost／yield 相同）。
    const mods = currentModifiers(after, config);
    expect(mods.creditRate).toEqual({ num: 108, den: 1 });
    expect(mods.yield).toEqual({ num: 9775, den: 10000 });
    expect(currentModifiers(before, e3)).toMatchObject({ cost: { num: 10800, den: 10000 }, yield: { num: 9775, den: 10000 } });
    // 不自动转换：可转换但需玩家确认。
    expect(legacyConversion(after, config, itemId(2))).toEqual({ from: { pathId: 'efficiency_legacy', level: 1 }, to: { pathId: 'efficiency', level: 1 } });
  });

  it('旧箱揭晓入库后仍是旧版身份；新买的箱子掉的节能是新版一级（同 defId 不误改）', () => {
    const after = decode(asV7Text(e3WithBox())).state;
    const d = driver(fixedBox(config, 'workshop', { count: 3, defId: 'efficiency' }), after);
    d.advance(60_000);
    expect(d.s().boxes).toBeNull();
    for (const id of [itemId(5), itemId(6), itemId(7)]) expect(d.s().inventory.items[id]).toMatchObject({ location: 'warehouse', upgrade: { pathId: 'efficiency_legacy', level: 1 } });
    d.ok({ type: 'BuyBox', boxTypeId: 'workshop' });
    for (const e of d.s().boxes!.entries) expect(d.s().inventory.items[e.itemId]!.upgrade).toEqual({ pathId: 'efficiency', level: 1 });
  });

  it('已从钱包扣款的旧待开奖：按快照补发一次，不再扣水果机；之后开奖改为机台分账', () => {
    const before = e3WithPending();
    const decoded = decode(asV7Text(before));
    const after = decoded.state;
    expect(after.machine.pendingSpin).toEqual({ ...before.machine.pendingSpin, credit: null });
    expect(after.machine.credit).toEqual({ value: { num: 0, den: 1 } });
    const store = createStore({ initial: seedNextStop(after, config, 'apple_big_1'), config, assertInvariants: true });
    const send = (body: Body) => store.dispatch({ ...body, meta: store.nextMeta()! } as Command);
    expect(send({ type: 'CompleteSpin', spinId: after.machine.pendingSpin!.spinId }).ok).toBe(true);
    const done = store.getState();
    expect(done.inventory.fruits.apple).toBe(68);
    expect(done.wallet.cash).toBe(before.wallet.cash);
    expect(done.machine.credit).toEqual({ value: { num: 0, den: 1 } });
    // 迁移后同样押 4 注：需先投 4 × 0.90 = 3.60 币，奖励同为 1700（0.85）。
    expect(send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_CREDITS' });
    send({ type: 'InsertCoins', amountMinor: 360 });
    expect(send({ type: 'StartSpin' }).ok).toBe(true);
    expect(store.getState().machine.pendingSpin).toMatchObject({ cost: 0, credit: { bet: 4, rate: { num: 90, den: 1 } }, valueAfterModifiers: { apple: 1700 } });
  });

  it('m1-economy-2、m1-economy-1 旧档逐跳迁到 m1-economy-4，节能同样落旧版', () => {
    const e2 = economy2Config();
    // 新档自带教程回收分拣器一件，另加已装节能：共 2 件组件，1 件旧版。
    const e2State = withItems(createInitialState({ sessionId: 'e2-120', seed: SEED, config: e2, createdOn: '2026-10-25' }), e2, [{ defId: 'efficiency', slot: 'slot_1' }]);
    const raw = structuredClone(e2State) as unknown as Record<string, any>;
    raw.schemaVersion = 6;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair;
    delete raw.shop;
    delete raw.flags.catalogMigration;
    delete raw.machine.credit;
    delete raw.flags.machineMigration;
    for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
    for (const it of Object.values(raw.inventory.items) as Array<Record<string, unknown>>) delete it.upgrade;
    const text = JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 3, savedAt: 1, gameVersion: 'legacy-v6', writer: { writerId: 'old', writerGeneration: 2 } }));
    const fromE2 = decode(text);
    expect(fromE2).toMatchObject({ configMigratedFrom: e2.key, configSteps: ['catalog', 'machine', 'point', 'luck'] });
    expect(fromE2.state.flags.catalogMigration).toMatchObject({ fromConfigId: e2.key, toConfigId: e3.key });
    expect(fromE2.state.flags.machineMigration).toMatchObject({ fromConfigId: e3.key, toConfigId: 'm1@m1-economy-4', components: 2, legacyComponents: 1 });
    expect(Object.values(fromE2.state.inventory.items).find((it) => it.defId === 'efficiency')!.upgrade).toEqual({ pathId: 'efficiency_legacy', level: 1 });

    const b = buildLegacy();
    const fromE1 = decode(asV5Text(b.state));
    expect(fromE1).toMatchObject({ configMigratedFrom: 'm1@m1-economy-1', configSteps: ['fruit', 'catalog', 'machine', 'point', 'luck'] });
    expect(checkInvariants(fromE1.state, config)).toEqual([]);
  });

  it('幂等：迁移结果保存后再加载不再迁移；同一旧档重复解码结果一致', () => {
    const text = asV7Text(e3WithBox());
    const a = decode(text).state;
    const b = decode(text).state;
    expect(b).toEqual(a);
    const resaved = decodeEnvelope(JSON.stringify(buildEnvelope(a, { seq: 20, savedAt: 2, gameVersion: 'test', writer: { writerId: 'w', writerGeneration: 5 } })), { config, legacyConfigs });
    expect(resaved).toMatchObject({ ok: true, configMigratedFrom: null, configSteps: [] });
  });

  it('e1/v3 合法无受影响偏好档逐跳至 e4；已发现退役偏好但无候选的旧档仍暂停且两槽原文保持', () => {
    const safe = decode(asV3Text(buildLegacy({ liangDiscovered: false }).state));
    expect(safe).toMatchObject({ migratedFrom: 3, configSteps: ['fruit', 'catalog', 'machine', 'point', 'luck'] });
    expect(checkInvariants(safe.state, config)).toEqual([]);
    const text = asV5Text(affectedLegacyState());
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text);
    const loaded = saveManager(storage).load({ writeBackups: true });
    expect(loaded.kind).toBe('paused');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(text);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    const result = decodeEnvelope(text, { config, legacyConfigs });
    expect(result).toMatchObject({ ok: false, failure: 'paused' });
    if (!result.ok) expect(result.detail).toContain('续接方案未定；原存档未改动，可导出原文');
  });

  it('旧组件效果在新配置中找不到一级效果相同的路径：迁移失败、原档不动（不按新效果重估）', () => {
    const tweaked = structuredClone(e3);
    tweaked.items.find((d) => d.id === 'efficiency')!.effects = [{ kind: 'cost', ratio: { num: 9100, den: 10000 } }, { kind: 'yield', ratio: { num: 8500, den: 10000 } }];
    const state = { ...e3WithBox(), configId: tweaked.key };
    const e4 = economy4Config();
    expect(migrateMachineRules(state, tweaked, e4)).toMatchObject({ ok: false, detail: '组件 efficiency 的现行效果在新配置中没有一级效果相同的路径' });
    expect(migrateMachineRules({ ...state, machine: { ...state.machine, credit: { value: { num: 0, den: 1 } } } }, e3, e4)).toMatchObject({ ok: false });
  });

  it('v7 结构迁移拒绝已带非空 v8 字段的篡改旧档', () => {
    const raw = JSON.parse(JSON.parse(asV7Text(e3WithBox())).payload);
    raw.machine.credit = { value: { num: 5, den: 1 } };
    const text = JSON.stringify(buildEnvelope(raw, { seq: 9, savedAt: 1, gameVersion: 'x', writer: { writerId: 'w', writerGeneration: 1 } }));
    expect(decodeEnvelope(text, { config, legacyConfigs })).toMatchObject({ ok: false, failure: 'migration' });
  });
});

describe('#120 迁移加载：备份先于认领、只读不写 [合法前置档＋注入]', () => {
  it('写者加载：notice 与迁移前两槽原文备份 → 认领写入新档；刷新不再迁移', async () => {
    const storage = new MemoryStorage();
    const text = asV7Text(e3WithBox());
    storage.put(SAVE_KEYS.slotA, text);
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: 9 }));
    const loaded = saveManager(storage).load({ writeBackups: true });
    expect(loaded).toMatchObject({ kind: 'ok', notices: expect.arrayContaining(['migrated', 'machine-rules-migrated']) });
    if (loaded.kind !== 'ok') return;
    expect(loaded.legacyBackupKey).not.toBeNull();
    expect(storage.peek(loaded.legacyBackupKey!)).toContain('legacy-v7');

    const storage2 = new MemoryStorage();
    storage2.put(SAVE_KEYS.slotA, text);
    const game = makeTab({ storage: storage2, locks: new MockLockManager(), tabId: 'm120' });
    await game.start();
    expect(game.status().mode).toBe('writer');
    expect(game.getState()!.configId).toBe(config.key);
    const env = JSON.parse(storage2.peek(SAVE_KEYS.slotB) ?? storage2.peek(SAVE_KEYS.slotA)!);
    expect(env.configId).toBe(config.key);
    expect(game.status().legacyBackups.length).toBeGreaterThan(0);
  });

  it('迁移前备份写入失败：不认领、两槽不改，进入保护态', async () => {
    const storage = new MemoryStorage();
    const text = asV7Text(e3WithBox());
    storage.put(SAVE_KEYS.slotA, text);
    storage.onWrite = (key) => (key.startsWith('fmo:v1:backup:') ? 'fail' : 'ok');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'm120b' });
    await game.start();
    expect(game.status().mode).toBe('migration-backup-failed');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(text);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    expect(creditBalance(game.getState()!, config)).toMatchObject({ value: { num: 0, den: 1 } });
  });
});
