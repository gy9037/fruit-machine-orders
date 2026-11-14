import { expectedMigratedOrders } from './helpers';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import { localDate } from '../src/app/local-date';
import { apply, checkInvariants, CONVERSION_RNG_LABEL, createInitialState, deriveRng, firstRepairView, SCHEMA_VERSION, VISITOR_RNG_LABEL } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { fnv1a32 } from '../src/persistence/checksum';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { legacyConfig, sampleConfig, SEED } from './helpers';
import { driver } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { historicalInitialState } from './helpers';

const config = sampleConfig();
const fresh = () => createInitialState({ config, seed: SEED, sessionId: 'r5', createdOn: '2026-10-21' });
const envelope = (state = fresh()) => buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'test', writerGeneration: 1 } });

describe('R5 自然日修理收入', () => {
  it('新档创建当天不发，跨日 +20；同日新命令/原命令重放均不重复发', () => {
    const d = driver(config, fresh());
    expect(d.send({ type: 'GrantDailyIncome', date: '2026-10-21' })).toMatchObject({ ok: false, reason: 'E_DAILY_INCOME_ALREADY_GRANTED' });
    expect(d.s().wallet.cash).toBe(8000);
    const cmd = { type: 'GrantDailyIncome' as const, date: '2026-10-22', meta: d.store.nextMeta()! };
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, events: [{ type: 'DailyIncomeGranted', date: '2026-10-22', amount: 2000 }] });
    expect(d.s().wallet.cash).toBe(10000);
    expect(d.s().ledger).toMatchObject([{ reason: 'daily_income', delta: 2000, refId: 'daily:2026-10-22' }]);
    expect(d.s().flags.dailyIncomeDate).toBe('2026-10-22');
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true, events: [] });
    expect(d.send({ type: 'GrantDailyIncome', date: '2026-10-22' })).toMatchObject({ ok: false, reason: 'E_DAILY_INCOME_ALREADY_GRANTED' });
    d.reload();
    expect(d.s().wallet.cash).toBe(10000);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('隔多日只发一次；日期回拨不重复领取，资金尺度由配置决定', () => {
    const scaled = { ...config, currency: { ...config.currency, moneyScale: 1000 } };
    const d = driver(scaled, fresh());
    d.ok({ type: 'GrantDailyIncome', date: '2026-11-05' });
    expect(d.s().wallet.cash).toBe(28000);
    expect(d.s().ledger).toHaveLength(1);
    expect(d.send({ type: 'GrantDailyIncome', date: '2026-11-04' })).toMatchObject({ reason: 'E_DAILY_INCOME_DATE_PASSED' });
  });

  it.each(['2026-1-02', '2026-02-29', '2024-02-30', '2026-04-31', '2026-00-01', '2026-13-01', '0000-01-01', '2026-10-22T00:00:00Z', '', null])('拒绝无效日期 %s，无资产变化', (date) => {
    const state = fresh();
    const r = apply(state, { type: 'GrantDailyIncome', date: date as string, meta: { sessionId: state.sessionId, seq: 1 } }, { config });
    expect(r).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(state).toEqual(fresh());
  });

  it('支持闰日；资金溢出或存储拒绝时不改钱、账本和日期', () => {
    const s = fresh();
    s.flags.dailyIncomeDate = null;
    const d = driver(config, s);
    d.ok({ type: 'GrantDailyIncome', date: '2024-02-29' });
    const huge = { ...s, wallet: { ...s.wallet, cash: Number.MAX_SAFE_INTEGER } };
    expect(apply(huge, { type: 'GrantDailyIncome', date: '2026-10-22', meta: { sessionId: s.sessionId, seq: 1 } }, { config })).toMatchObject({ ok: false });
    const store = createStore({ initial: s, config, persist: () => 'rejected' });
    expect(store.dispatch({ type: 'GrantDailyIncome', date: '2026-10-22', meta: store.nextMeta()! })).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(store.getState()).toEqual(s);
  });

  it('本地日期读取年月日而不是 UTC 截断', () => {
    const d = new Date(2026, 9, 21, 0, 5);
    expect(localDate(d)).toBe('2026-10-21');
  });
});

describe('R5 教程件与旧档迁移', () => {
  it('新档保留绿色 recycler；教学旧马达与蓝色供电配件各自占用单调实例 ID，旧货箱固定开两件', () => {
    const d = driver(config, fresh());
    expect(d.s().inventory.items.it_000001).toEqual({ id: 'it_000001', defId: 'recycler', kind: 'component', quality: 'green', location: 'warehouse', slot: null, source: { kind: 'tutorial' }, upgrade: { pathId: 'recycler', level: 1 } });
    expect(d.s().inventory.items.it_000002).toMatchObject({ defId: 'brushed_dc_gearmotor', quality: 'gold', kind: 'material', location: 'warehouse', source: { kind: 'tutorial' } });
    expect(d.s().counters.item).toBe(2);
    expect(d.s().inventory.items.it_000003).toBeUndefined();
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    expect(d.s().boxes!.entries.map((e) => e.itemId)).toEqual(['it_000003', 'it_000004']);
    expect(d.s().boxes!.entries.every((e) => e.itemId !== 'it_000001' && e.itemId !== 'it_000002')).toBe(true);
    expect(d.s().inventory.items.it_000001?.source).toEqual({ kind: 'tutorial' });
  });

  it('首次安装免费且有实际回收效果，卸下/重载仍保留完成一次升级', () => {
    const s = historicalInitialState({ config, seed: SEED, sessionId: 'r5', createdOn: '2026-10-21' });
    s.inventory.fruits.apple = 20;
    const d = driver(config, s);
    d.ok({ type: 'InstallComponent', itemId: 'it_000001', slotId: 'slot_1' });
    expect(d.s().wallet.cash).toBe(8000);
    expect(d.s().flags.firstUpgradeCompleted).toBe(true);
    expect(d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 })).toContainEqual(expect.objectContaining({ type: 'FruitSold', amount: 515 }));
    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
    d.reload();
    expect(d.s().flags.firstUpgradeCompleted).toBe(true);
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('未安装时可按本轮收购清单出售（×1 即原价），重载/信封往返后不补发，也不算升级', () => {
    const d = driver(config, withBuybackRows(fresh(), config, ['recycler']));
    expect(d.send({ type: 'SellItem', itemIds: ['it_000001'] })).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
    d.ok({ type: 'SellBuyback', round: d.s().shop!.round, itemIds: ['it_000001'] });
    expect(d.s().wallet.cash).toBe(8300);
    d.reload();
    const decoded = decodeEnvelope(JSON.stringify(envelope(d.s())), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.inventory.items.it_000001).toBeUndefined();
    expect(decoded.state.inventory.items.it_000002).toMatchObject({ defId: 'brushed_dc_gearmotor', source: { kind: 'tutorial' } });
    expect(decoded.state.firstRepair).toMatchObject({ mode: 'required', version: 2 });
    expect(decoded.state.flags).toMatchObject({ tutorialItemId: 'it_000001', firstUpgradeCompleted: false });
  });

  it('真实 v1 样本结构迁移到 v8：只补 flags、客户空板、订单来源与来访调度默认值，原资产/计数器/RNG 完全保留且不补教程件', () => {
    // 结构迁移链按样本自身的旧配置解码；跨配置的四果规则迁移另见 fruit-basket-103.test.ts。
    const legacy = legacyConfig();
    const decoded = decodeEnvelope(JSON.stringify(fixtureV1), { config: legacy });
    expect(decoded).toMatchObject({ ok: true, migratedFrom: 1, configMigratedFrom: null });
    if (!decoded.ok) throw new Error(decoded.detail);
    const before = JSON.parse(fixtureV1.payload) as Record<string, any>;
    const after = decoded.state as Record<string, any>;
    expect(after.schemaVersion).toBe(SCHEMA_VERSION);
    // v6→v7（#115）只补空收购状态与空目录迁移记录；按样本自身旧配置解码不建收购状态。
    expect(after.shop).toBeNull();
    expect(after.flags.catalogMigration).toBeNull();
    for (const key of ['sessionId', 'configId', 'rng', 'seq', 'lastCommandSeq', 'wallet', 'ledgerOpeningCash', 'ledger', 'processedCommands', 'stats'] as const) {
      expect(after[key]).toEqual(before[key]);
    }
    // v7→v8（#120）只补空水果机账、物品与开奖快照的空路径／空机台扣分；旧配置下不建水果机账。
    expect(after.inventory).toEqual({
      ...before.inventory,
      items: Object.fromEntries(Object.entries(before.inventory.items as Record<string, object>).map(([id, it]) => [id, { ...it, upgrade: null }])),
    });
    const legacyRule = (spinId: string) => ({ ruleVersion: 'classic', profile: 'classic', pilot: false, weightProfileId: 'legacy', mainOutcome: 'normal', mainWeights: [], luckWeights: null, giftWeights: null, trainStartWeights: null, train: null, settlementId: spinId });
    const spin = (x: { spinId: string } | null): object | null => (x === null ? null : { ...x, credit: null, pointGrant: 0, luck: null, rule: legacyRule(x.spinId) });
    const awardCounts = { symbols: Object.fromEntries(Object.keys(before.machine.bets as Record<string, number>).map((id) => [id, { small: 0, big: 0 }])), luck: 0 };
    expect(after.machine).toEqual({ ...before.machine, pendingSpin: spin(before.machine.pendingSpin), lastSpin: spin(before.machine.lastSpin), awardCounts, credit: null, level: 1, ruleProfile: 'classic', upgradeTxnId: null });
    expect(after.timers).toEqual({ ...before.timers, visitElapsedMs: 0 });
    expect(after.flags).toEqual({ ...before.flags, dailyIncomeDate: null, tutorialItemId: null, firstUpgradeCompleted: false, fruitRuleMigration: null, catalogMigration: null, machineMigration: null, pointRuleMigration: null, luckRuleMigration: null });
    expect(after.customers).toMatchObject({ started: false, nextVisitAtMs: 0, byId: {}, visits: {}, activeVisitId: null });
    expect(after.customers.rng.visitor).toEqual(deriveRng(before.rng, VISITOR_RNG_LABEL));
    expect(after.customers.rng.conversion).toEqual(deriveRng(before.rng, CONVERSION_RNG_LABEL));
    expect(after.counters).toEqual({ ...before.counters, customer: 0, visit: 0 });
    expect(after.orders.offered).toEqual(before.orders.offered);
    expect(after.orders.active).toEqual(before.orders.active);
    expect(after.orders.history).toEqual(before.orders.history);
    expect(Object.keys(after.orders.byId).sort()).toEqual(Object.keys(before.orders.byId).sort());
    for (const [id, order] of Object.entries(before.orders.byId as Record<string, object>)) {
      expect(after.orders.byId[id]).toEqual({ ...order, sourceKind: 'public', customerId: null });
    }
    expect(checkInvariants(decoded.state, legacy)).toEqual([]);
    expect(SCHEMA_VERSION).toBe(17);
  });

  it.each(['missing-date', 'bad-date', 'bad-source', 'extra-source'])('信封拒绝损坏的新字段：%s', (kind) => {
    const env = envelope();
    const raw = JSON.parse(env.payload);
    if (kind === 'missing-date') delete raw.flags.dailyIncomeDate;
    if (kind === 'bad-date') raw.flags.dailyIncomeDate = '2026-02-30';
    if (kind === 'bad-source') raw.inventory.items.it_000001.source = { kind: 'unknown' };
    if (kind === 'extra-source') raw.inventory.items.it_000001.source.boxId = 'bx_1';
    env.payload = JSON.stringify(raw);
    env.checksum = fnv1a32(env.payload);
    expect(decodeEnvelope(JSON.stringify(env), { config })).toMatchObject({ ok: false, failure: 'shape' });
  });
});
