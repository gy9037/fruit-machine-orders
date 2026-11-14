import { legacyPayloadBeforeCustomerPolicy } from './helpers';
import { expectedMigratedOrders } from './helpers';
// G1：真实历史 v1 样本 + 按各版字段投影的合法 e1/v2/v4 合成档；随包完整配置链与 Game 重载。
import { describe, expect, it } from 'vitest';
import { checkInvariants, needsRetiredFruit } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { buildLegacy } from './fruit-103-helpers';
import { bundledLegacyConfigs, legacyConfig, sampleConfig } from './helpers';
import { makeTab, MockLockManager, saveManager, settle } from './t5-helpers';

const config = sampleConfig();
const legacy = legacyConfig();
const legacyConfigs = bundledLegacyConfigs(config);

/** 历史格式投影：显式去掉该版尚不存在的字段，不仅改版本号；v1直接复用既有历史样本。 */
function historicalText(version: 1 | 2 | 4): string {
  if (version === 1) return JSON.stringify(fixtureV1);
  const raw = structuredClone(buildLegacy({ liangDiscovered: false }).state) as unknown as Record<string, any>;
  raw.schemaVersion = version;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair; // v9
  delete raw.flags.fruitRuleMigration; // v6
  delete raw.flags.catalogMigration; // v7
  delete raw.shop;
  delete raw.flags.machineMigration; // v8
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  delete raw.machine.credit;
  for (const item of Object.values(raw.inventory.items) as Array<Record<string, unknown>>) delete item.upgrade;
  for (const spin of [raw.machine.pendingSpin, raw.machine.lastSpin]) if (spin) delete spin.credit;
  if (version === 4) {
    delete raw.customers.rng.conversion; // v5
  } else {
    delete raw.customers; // v3 客户板及订单来源；v4 来访计时
    delete raw.counters.customer;
    delete raw.counters.visit;
    delete raw.timers.visitElapsedMs;
    for (const order of Object.values(raw.orders.byId) as Array<Record<string, unknown>>) {
      delete order.sourceKind;
      delete order.customerId;
    }
  }
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 7, savedAt: 1, gameVersion: `legacy-v${version}`, writer: { writerId: 'history', writerGeneration: 2 } }));
}

function decode(text: string, cfg = config) {
  const result = decodeEnvelope(text, { config: cfg, legacyConfigs });
  if (!result.ok) throw new Error(`${result.failure}: ${result.detail}`);
  return result;
}

describe('#120 Round 1 G1 历史 schema1/2/4 实际全链 [合法历史结构＋MemoryStorage]', () => {
  it.each([1, 2, 4] as const)('schema%s：资产/旧 pending/冻结权益/三迁移记录、备份、补发与重载幂等', async version => {
    const text = historicalText(version);
    const raw = JSON.parse(JSON.parse(text).payload);
    expect(raw.schemaVersion).toBe(version);
    expect(raw).not.toHaveProperty('shop');
    expect(raw.machine).not.toHaveProperty('credit');
    expect(raw.machine.pendingSpin).not.toHaveProperty('credit');
    for (const flag of ['fruitRuleMigration', 'catalogMigration', 'machineMigration']) expect(raw.flags).not.toHaveProperty(flag);
    if (version <= 2) {
      expect(raw).not.toHaveProperty('customers');
      expect(raw.counters).not.toHaveProperty('customer');
      expect(raw.timers).not.toHaveProperty('visitElapsedMs');
      for (const order of Object.values(raw.orders.byId)) expect(order).not.toHaveProperty('sourceKind');
    } else {
      expect(raw.customers.rng).toHaveProperty('visitor');
      expect(raw.customers.rng).not.toHaveProperty('conversion');
    }
    if (version === 1) for (const flag of ['tutorialItemId', 'firstUpgradeCompleted', 'dailyIncomeDate']) expect(raw.flags).not.toHaveProperty(flag);

    // 先按原 e1 校验，确认历史结构本身合法；再独立经过生产随包链到 e4。
    expect(decode(text, legacy).state.schemaVersion).toBe(18);
    const before = legacyPayloadBeforeCustomerPolicy(text, legacy);
    expect(checkInvariants(before, legacy)).toEqual([]);
    const chain = decode(text);
    expect(chain).toMatchObject({ migratedFrom: version, configMigratedFrom: legacy.key, configSteps: ['fruit', 'catalog', 'machine', 'point', 'luck'] });
    const after = chain.state;
    expect(checkInvariants(after, config)).toEqual([]);
    const legacyRule = (spinId: string) => ({ ruleVersion: 'classic', profile: 'classic', pilot: false, weightProfileId: 'legacy', mainOutcome: 'normal', mainWeights: [], luckWeights: null, giftWeights: null, trainStartWeights: null, train: null, settlementId: spinId });
    const migratedSpin = (spin: { spinId: string; rule?: unknown } | null) => spin === null ? null : { ...spin, credit: null, pointGrant: 0, luck: null, rule: spin.rule ?? legacyRule(spin.spinId) };
    expect(after.machine.pendingSpin).toEqual(migratedSpin(raw.machine.pendingSpin));
    expect(after.machine.lastSpin).toEqual(migratedSpin(raw.machine.lastSpin));
    expect(after.inventory).toEqual({
      ...before.inventory,
      items: Object.fromEntries(Object.entries(before.inventory.items).map(([id, item]) => [id, { ...item, upgrade: { pathId: 'recycler', level: 1 } }])),
    }); // v1无组件；v2/v4保留唯一教程recycler及其来源，并补同效Lv1。
    expect(Object.values(before.inventory.items).map(item => item.defId)).toEqual(version === 1 ? [] : ['recycler']);
    expect(after.machine.credit).toEqual({ value: { num: 0, den: 1 } });
    for (const key of ['rng', 'seq', 'lastCommandSeq', 'processedCommands', 'ledgerOpeningCash', 'stats', 'counters', 'boxes'] as const) expect(after[key]).toEqual(before[key]);
    expect(after.timers).toEqual(before.timers);
    const withdrawn = [...before.orders.offered, ...before.orders.active].map(id => before.orders.byId[id]!).filter(o => needsRetiredFruit(o, config));
    const released = withdrawn.filter(o => o.status === 'active').reduce((sum, o) => sum + o.frozenAmount, 0);
    expect(after.wallet).toEqual({ ...before.wallet, frozen: before.wallet.frozen - released });
    expect(after.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
    expect(after.ledger.slice(before.ledger.length)).toEqual(withdrawn.filter(o => o.status === 'active').map(o => expect.objectContaining({ delta: 0, reason: 'unfreeze', refId: o.id })));
    const removed = new Set(withdrawn.map(o => o.id));
    expect(after.orders).toEqual({ ...before.orders, offered: before.orders.offered.filter(id => !removed.has(id)), active: before.orders.active.filter(id => !removed.has(id)), byId: Object.fromEntries(Object.entries(before.orders.byId).filter(([id]) => !removed.has(id))) });
    expect(after.flags.fruitRuleMigration).toMatchObject({ fromConfigId: legacy.key, toConfigId: 'm1@m1-economy-2', atSeq: before.seq, releasedFrozen: released, withdrawnOrders: withdrawn });
    expect(after.flags.catalogMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-2', toConfigId: 'm1@m1-economy-3', atSeq: before.seq });
    expect(after.flags.machineMigration).toEqual({ fromConfigId: 'm1@m1-economy-3', toConfigId: 'm1@m1-economy-4', atSeq: before.seq, components: version === 1 ? 0 : 1, legacyComponents: 0 });
    expect(after.flags.pointRuleMigration).toEqual({ fromConfigId: 'm1@m1-economy-4', toConfigId: 'm1@m1-economy-5', atSeq: before.seq, fromPointSymbols: [], toPointSymbols: [...config.machine.pointSymbols] });
    expect(after.flags.luckRuleMigration).toEqual({ fromConfigId: 'm1@m1-economy-5', toConfigId: config.key, atSeq: before.seq, fromSpecialsEnabled: false, toSpecialsEnabled: true });
    expect(after.flags.tutorialItemId).toBe(before.flags.tutorialItemId);
    expect(after.flags.dailyIncomeDate).toBe(before.flags.dailyIncomeDate);
    expect(after.customers.rng).toEqual(before.customers.rng);
    expect(after.customers.visits).toEqual(before.customers.visits);
    if (version === 4) {
      expect(after.customers.byId.cu_000001).toEqual({ ...before.customers.byId.cu_000001, preference: { ...before.customers.byId.cu_000001!.preference, fruitId: 'papaya' } });
      expect(after.customers.byId.cu_000002).toEqual(before.customers.byId.cu_000002);
    } else expect(after.customers.byId).toEqual({});
    expect(decode(text).state).toEqual(after);
    const resaved = JSON.stringify(buildEnvelope(after, { seq: 20, savedAt: 2, gameVersion: 'round1', writer: { writerId: 'new', writerGeneration: 3 } }));
    expect(decode(resaved)).toMatchObject({ migratedFrom: null, configMigratedFrom: null, configSteps: [], state: after });

    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text);
    const loaded = saveManager(storage).load({ writeBackups: true });
    expect(loaded).toMatchObject({ kind: 'ok', state: after });
    if (loaded.kind !== 'ok') throw new Error(loaded.kind);
    expect(JSON.parse(storage.peek(loaded.legacyBackupKey!)!)).toMatchObject({ slotA: text, slotB: null });
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(text);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `history-${version}`, today: () => '2026-10-25' });
    await a.start();
    expect(a.status().mode).toBe('writer');
    const completed = a.getState()!;
    expect(completed.machine.pendingSpin).toBeNull();
    expect(completed.machine.lastSpin!.spinId).toBe(after.machine.pendingSpin!.spinId);
    expect(completed.wallet).toEqual(after.wallet);
    expect(completed.machine.credit).toEqual(after.machine.credit);
    for (const [fruit, qty] of Object.entries(after.machine.pendingSpin!.fruitGrant)) expect(completed.inventory.fruits[fruit]).toBe(after.inventory.fruits[fruit]! + qty);
    for (const [fruit, residue] of Object.entries(after.machine.pendingSpin!.newRemainders)) expect(completed.inventory.remainders[fruit]).toBe(residue);
    expect(completed.flags).toEqual(after.flags);
    a.close();
    await settle();
    const b = makeTab({ storage, locks, tabId: `history-reload-${version}` });
    await b.start();
    expect(b.getState()).toEqual(completed); // 已扣旧局只补发一次，迁移及冻结释放均不再执行。
    expect(b.status().mode).toBe('writer');
    b.close();
  });
});
