// @vitest-environment happy-dom
// #103 四果单果／果篮、新订单／梁叔偏好与旧档无损迁移（父任务 #83 已批准第 1 项）。
// 证据分类（与浏览器验收区分，这里全部是 Node／happy-dom 自动测试）：
// - [单元／属性] 结算守恒与配置数值；
// - [合法虚构前置档] 旧配置 m1@m1-economy-1 下用真实命令（固定落点）产生的进度，降为旧程序 v5 存档格式；
//   客户人物与来访记录为构造数据（无法用固定种子指定来访者是梁叔），但同样须通过旧配置结构与不变量校验；
// - [注入] 存储写入失败、Web Locks 多标签为 MemoryStorage／MockLockManager 注入，不代表真实浏览器行为。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  bpRatio,
  checkInvariants,
  createInitialState,
  demandValue,
  migrateFruitRules,
  offerOrders,
  producedFruitIds,
  scaleFloor,
  SCHEMA_VERSION,
  settle,
  splitRewardValue,
} from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, readHeader, SAVE_KEYS } from '../src/persistence/envelope';
import { MIGRATIONS } from '../src/persistence/migrations';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { buildLegacy, FOUR, legacy, needsRetired, RETIRED, seededStorage } from './fruit-103-helpers';
import type { Body } from './fruit-103-helpers';
import { bundledLegacyConfigs, economy3Config, forceStop, sampleConfig, withOrderCustomer, withoutMachineMigration } from './helpers';
import { makeTab, MockLockManager, saveManager, settle as flush, wall } from './t5-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();
const price = (c: GameConfig, id: string): number => c.fruits.find((f) => f.id === id)!.priceMinor;

// ── 1. 价值守恒 ─────────────────────────────────────────

describe('#103 价值守恒 [单元／属性]', () => {
  it('四等分边界：0／1／2／3／4／85／400，余数按苹果→橘子→木瓜→西瓜', () => {
    const shares = (v: number): number[] => splitRewardValue(v, FOUR).map((s) => s.share);
    expect(shares(0)).toEqual([0, 0, 0, 0]);
    expect(shares(1)).toEqual([1, 0, 0, 0]);
    expect(shares(2)).toEqual([1, 1, 0, 0]);
    expect(shares(3)).toEqual([1, 1, 1, 0]);
    expect(shares(4)).toEqual([1, 1, 1, 1]);
    expect(shares(85)).toEqual([22, 21, 21, 21]);
    expect(shares(400)).toEqual([100, 100, 100, 100]);
    expect(splitRewardValue(85, ['pear'])).toEqual([{ fruitId: 'pear', share: 85 }]);
  });

  it('旧果篮规则（m1-economy-3）4 币例：四份各 1 币 → 苹果 4、橘子 2＋0.20、木瓜 2、西瓜 1', () => {
    // #141 R5B 起现行配置的特殊符号改为直接加机台积分；果篮分配数学仍用于旧配置与旧档快照。
    const basket = economy3Config();
    const r = settle(basket, { bell: 2 }, {}, basket.machine.cells.findIndex((c) => c.id === 'bell_1'));
    expect(r.pointGrant).toBe(0);
    expect(r.fruitGrant).toEqual({ apple: 4, orange: 2, papaya: 2, watermelon: 1 });
    expect(r.newRemainders).toEqual({ apple: 0, orange: 20, papaya: 0, watermelon: 0 });
  });

  it('#141 R5B 现行配置：6 币价值不再出果，铃小图 ×3 的价值原样进机台积分', () => {
    const r = settle(config, { bell: 2 }, {}, config.machine.cells.findIndex((c) => c.id === 'bell_small'));
    expect(r.pointGrant).toBe(600);
    expect(r.fruitGrant).toEqual({});
    expect(r.valueAfterModifiers).toEqual({});
    expect(r.newRemainders).toEqual({});
  });

  it('非零旧尾数只在本果加一次（旧果篮规则）：新增整果价值＋新尾数－旧尾数＝本局新增价值', () => {
    const basket = economy3Config();
    const cell = basket.machine.cells.findIndex((c) => c.id === 'star_1');
    const old = { apple: 24, orange: 39, papaya: 49, watermelon: 99 };
    const r = settle(basket, { star: 1 }, old, cell);
    expect(r.pointGrant).toBe(0);
    // 本局 200 → 每果 50；苹果 74 → 2＋24；橘子 89 → 2＋9；木瓜 99 → 1＋49；西瓜 149 → 1＋49。
    expect(r.valueAfterModifiers).toEqual({ apple: 74, orange: 89, papaya: 99, watermelon: 149 });
    expect(r.fruitGrant).toEqual({ apple: 2, orange: 2, papaya: 1, watermelon: 1 });
    expect(r.newRemainders).toEqual({ apple: 24, orange: 9, papaya: 49, watermelon: 49 });
    let delta = 0;
    for (const f of FOUR) delta += r.fruitGrant[f]! * price(config, f) + r.newRemainders[f]! - old[f as keyof typeof old];
    expect(delta).toBe(200);
  });

  it('属性：任意押分／格位／现行组件系数／旧尾数，守恒且只产四果、尾数小于单价', () => {
    const yields = [bpRatio(10000), bpRatio(8500), bpRatio(11500), bpRatio(Math.round((8500 * 11500) / 10000))];
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: config.machine.cells.length - 1 }),
        fc.integer({ min: 1, max: 50 }),
        fc.constantFrom(...yields),
        fc.record({
          apple: fc.integer({ min: 0, max: 24 }),
          orange: fc.integer({ min: 0, max: 39 }),
          papaya: fc.integer({ min: 0, max: 49 }),
          watermelon: fc.integer({ min: 0, max: 99 }),
        }),
        (cellIndex, bet, yieldRatio, old) => {
          const cell = config.machine.cells[cellIndex]!;
          if (cell.symbolId === null) return;
          const symbolId = cell.symbolId;
          const r = settle(config, { [symbolId]: bet }, old, cellIndex, yieldRatio);
          const value = scaleFloor(bet * cell.multiplier * config.machine.scoreToFruit.scoreValueMinor, yieldRatio);
          if (config.machine.pointSymbols.includes(symbolId)) {
            // #141 R5B：特殊符号只加机台积分，不动水果与尾数，价值全额进积分（不去尾数损耗）。
            expect(r.pointGrant).toBe(value);
            expect(r.fruitGrant).toEqual({});
            expect(r.newRemainders).toEqual({});
            expect(r.valueAfterModifiers).toEqual({});
            return;
          }
          expect(r.pointGrant).toBe(0);
          let delta = 0;
          for (const [f, total] of Object.entries(r.valueAfterModifiers)) {
            expect(FOUR).toContain(f);
            const p = price(config, f);
            expect(r.fruitGrant[f]! * p + r.newRemainders[f]!).toBe(total);
            expect(r.newRemainders[f]!).toBeLessThan(p);
            delta += total - old[f as keyof typeof old];
          }
          expect(delta).toBe(value);
        },
      ),
      { numRuns: 400, seed: 103 },
    );
  });

  it('新配置逐格结算：22 普通格出单果或积分，2 个 LUCK 格无普通派奖', () => {
    expect(config.machine.cells.filter((c) => c.symbolId === null)).toHaveLength(2);
    for (const cell of config.machine.cells) {
      if (cell.symbolId === null) {
        expect(settle(config, {}, {}, cell.index)).toEqual({ base: [], valueAfterModifiers: {}, fruitGrant: {}, newRemainders: {}, pointGrant: 0 });
        continue;
      }
      const symbolId = cell.symbolId;
      const r = settle(config, { [symbolId]: 1 }, {}, cell.index);
      for (const f of Object.keys(r.fruitGrant)) expect(RETIRED).not.toContain(f);
      if (config.machine.pointSymbols.includes(symbolId)) {
        expect(r.pointGrant).toBe(cell.multiplier * config.machine.scoreToFruit.scoreValueMinor);
        expect(r.fruitGrant).toEqual({});
        expect(r.valueAfterModifiers).toEqual({});
        expect(r.newRemainders).toEqual({});
        continue;
      }
      expect(r.pointGrant).toBe(0);
      expect(Object.keys(r.valueAfterModifiers)).toEqual([cell.symbolId]);
    }
    expect([...producedFruitIds(config)]).toEqual(FOUR);
    expect(config.fruits.map((f) => [f.id, f.priceMinor])).toEqual(legacy.fruits.map((f) => [f.id, f.priceMinor]));
  });
});

// ── 2. 订单与偏好 ───────────────────────────────────────

describe('#103 新订单与梁叔偏好 [单元]', () => {
  it('小单不变；中单西瓜 8＋木瓜 24；大单苹果 48＋橘子 30＋木瓜 28＋西瓜 12；基础 10／20／50 币，报酬／冻结 14／2、30／4、80／10', () => {
    const tiers = Object.fromEntries(config.orders.templates.map((t) => [t.id, t]));
    const needs = (id: string): Record<string, number> =>
      Object.fromEntries(tiers[id]!.demands.map((d) => [d.kind === 'fruit' ? d.fruitId : d.defId, d.qty]));
    expect(needs('small')).toEqual({ apple: 24, orange: 10 });
    expect(needs('medium')).toEqual({ watermelon: 8, papaya: 24 });
    expect(needs('large')).toEqual({ apple: 48, orange: 30, papaya: 28, watermelon: 12 });
    expect(needs('salvage')).toEqual({ junk_gray: 3, junk_green: 1 });
    const expected = { small: [1000, 1400, 200], medium: [2000, 3000, 400], large: [5000, 8000, 1000] } as const;
    for (const [id, [base, reward, bond]] of Object.entries(expected)) {
      const t = tiers[id]!;
      const v = demandValue(t.demands, config);
      expect(v).toBe(base);
      expect(scaleFloor(v, t.reward)).toBe(reward);
      expect(scaleFloor(v, t.bond)).toBe(bond);
    }
    // 系数、期限沿用旧配置；权重除 salvage 外沿用（#115 已批停止新生成 salvage，权重 0）。
    for (const t of config.orders.templates) {
      const old = legacy.orders.templates.find((o) => o.id === t.id)!;
      expect([t.reward, t.bond, t.durationMs]).toEqual([old.reward, old.bond, old.durationMs]);
      expect(t.weight).toBe(t.id === 'salvage' ? 0 : old.weight);
    }
    expect(legacy.orders.templates.find((t) => t.id === 'salvage')!.demands).toEqual(tiers.salvage!.demands);
  });

  it('固定种子生成 400 张新订单：没有任何退役水果需求', () => {
    const state = withOrderCustomer(createInitialState({ sessionId: 'gen', seed: [103, 1, 2, 3], config }), config);
    const made = offerOrders(state, { ...config, orders: { ...config.orders, poolCap: 400 } }, 400, 1).state;
    const demands = Object.values(made.orders.byId).flatMap((o) => o.demands);
    expect(demands.length).toBeGreaterThan(400);
    for (const d of demands) if (d.kind === 'fruit') expect(FOUR).toContain(d.fruitId);
  });

  it('梁叔新候选偏好为木瓜；其余候选偏好不变', () => {
    const now = Object.fromEntries(config.customers.candidates.map((c) => [c.key, c.preferenceFruitId]));
    const before = Object.fromEntries(legacy.customers.candidates.map((c) => [c.key, c.preferenceFruitId]));
    expect(now.liang_shu).toBe('papaya');
    expect(before.liang_shu).toBe('pear');
    expect({ ...now, liang_shu: 'x' }).toEqual({ ...before, liang_shu: 'x' });
  });
});

// ── 3. 合法虚构前置档（旧配置真实命令） ─────────────────────

// 前置档构造见 fruit-103-helpers.ts（buildLegacy／asV5Text／seededStorage 等）。

describe('#103 旧档前置档本身合法 [合法虚构前置档]', () => {
  it('旧程序格式 v5、旧配置下结构与不变量通过；含退役果库存／尾数、退役需求履约单与 pending 桃', () => {
    const b = buildLegacy();
    expect(JSON.parse(b.text)).toMatchObject({ schemaVersion: 5, configId: 'm1@m1-economy-1' });
    const decoded = decodeEnvelope(b.text, { config: legacy });
    expect(decoded).toMatchObject({ ok: true, migratedFrom: 5, configMigratedFrom: null });
    expect(b.state.inventory.fruits).toMatchObject({ pear: 2, grape: 1, apple: 20 });
    expect(b.state.inventory.remainders).toMatchObject({ pear: 40, grape: 75 });
    expect(b.state.machine.pendingSpin).toMatchObject({ configId: 'm1@m1-economy-1', fruitGrant: { peach: 1 }, newRemainders: { peach: 40 } });
    expect(needsRetired(b.retiredActive)).toBe(true);
    expect(b.state.wallet.frozen).toBe(b.retiredActive.frozenAmount + b.smallActive.frozenAmount);
  });
});

describe('#103 迁移对账 [合法虚构前置档]', () => {
  it('现金、冻结、每果整果／尾数、物品／组件槽、客户证据、历史与开奖快照逐项对账；受影响单无罚无奖', () => {
    const b = buildLegacy();
    const before = b.state;
    const decoded = decodeEnvelope(b.text, { config, legacyConfigs: bundledLegacyConfigs() });
    if (!decoded.ok) throw new Error(`${decoded.failure} ${decoded.detail}`);
    expect(decoded.configMigratedFrom).toBe('m1@m1-economy-1');
    const after = decoded.state;
    expect(checkInvariants(after, config)).toEqual([]);

    // 迁移链终点是现行配置：四果迁移（记录指向 m1-economy-2）后再接目录收购迁移（#115）。
    expect(after.configId).toBe(config.key);
    expect(after.schemaVersion).toBe(SCHEMA_VERSION);
    // 资金：现金不变；冻结只释放受影响履约单的实际冻结额，可用随之增加。
    const released = b.retiredActive.frozenAmount;
    expect(released).toBeGreaterThan(0);
    expect(after.wallet.cash).toBe(before.wallet.cash);
    expect(after.wallet.frozen).toBe(before.wallet.frozen - released);
    expect(after.wallet.cash - after.wallet.frozen).toBe(before.wallet.cash - before.wallet.frozen + released);
    // 每果整果与尾数、物品、组件槽、押分、开奖快照原样。
    expect(withoutMachineMigration(after)).toEqual(withoutMachineMigration(before));
    expect(before.machine.credit).toBeNull();
    // 订单：退役需求单（待接与履约）移出；小单与历史不动；计数器不回退。
    const withdrawn = new Set([...before.orders.offered, ...before.orders.active].filter((id) => needsRetired(before.orders.byId[id]!)));
    expect(withdrawn.has(b.retiredActive.id)).toBe(true);
    expect(after.orders.active).toEqual(before.orders.active.filter((id) => !withdrawn.has(id)));
    // 本轮公开来源只隐藏：四果迁移仍只撤销退役需求，其他待接合同及索引完整保留。
    const retainedOffers = before.orders.offered.filter((id) => !withdrawn.has(id));
    expect(after.orders.offered).toEqual(retainedOffers);
    for (const id of retainedOffers) expect(after.orders.byId[id]).toEqual(before.orders.byId[id]);
    expect(after.orders.history).toEqual(before.orders.history);
    expect(after.orders.byId[b.smallActive.id]).toEqual(b.smallActive);
    for (const id of withdrawn) expect(after.orders.byId[id]).toBeUndefined();
    const record = after.flags.fruitRuleMigration!;
    expect(record).toMatchObject({ fromConfigId: 'm1@m1-economy-1', toConfigId: 'm1@m1-economy-2', atSeq: before.seq, releasedFrozen: released });
    expect(record.withdrawnOrders.map((o) => o.id).sort()).toEqual([...withdrawn].sort());
    for (const o of record.withdrawnOrders) expect(o).toEqual(before.orders.byId[o.id]);
    // 无罚无奖：统计、账本现金 delta 与 RNG／序号不变；只追加 delta 0 的 unfreeze。
    expect(after.stats).toEqual(before.stats);
    expect(after.counters).toEqual(before.counters);
    expect(after.rng).toEqual(before.rng);
    expect([after.seq, after.lastCommandSeq]).toEqual([before.seq, before.lastCommandSeq]);
    expect(after.processedCommands).toEqual(before.processedCommands);
    expect(after.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
    expect(after.ledger.slice(before.ledger.length)).toEqual([{ seq: before.seq, delta: 0, reason: 'unfreeze', refId: b.retiredActive.id }]);
    // 客户：梁叔偏好同步木瓜，发现／入群／历史赠送梨原样；阿芬不变。
    expect(after.customers.byId.cu_000001!.preference).toEqual({ fruitId: 'papaya', discovered: true, discoveredByVisitId: 'vs_000001' });
    expect(after.customers.byId.cu_000001!.joined).toEqual(before.customers.byId.cu_000001!.joined);
    expect(after.customers.byId.cu_000002).toEqual(before.customers.byId.cu_000002);
    expect(after.customers.visits).toEqual(before.customers.visits);
    expect(record.preferenceUpdates).toEqual([{ customerId: 'cu_000001', candidateKey: 'liang_shu', from: 'pear', to: 'papaya', discovered: true }]);
  });

  it('纯函数幂等：同一旧档迁移两次结果相同；迁移后状态不能再按旧配置迁移', () => {
    const b = buildLegacy();
    const one = migrateFruitRules(b.state, legacy, config);
    const two = migrateFruitRules(structuredClone(b.state), legacy, config);
    expect(one).toEqual(two);
    if (!one.ok) throw new Error(one.detail);
    expect(migrateFruitRules(one.state, legacy, config)).toMatchObject({ ok: false });
    expect(b.state.configId).toBe('m1@m1-economy-1');
  });

  it('未发现偏好的梁叔：只换存档值、记录 discovered=false，不追认发现', () => {
    const b = buildLegacy({ liangDiscovered: false });
    const decoded = decodeEnvelope(b.text, { config, legacyConfigs: bundledLegacyConfigs() });
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.customers.byId.cu_000001!.preference).toEqual({ fruitId: 'papaya', discovered: false, discoveredByVisitId: null });
    expect(decoded.state.flags.fruitRuleMigration!.preferenceUpdates[0]).toMatchObject({ discovered: false });
  });

  it('不随包旧配置、或当前配置未声明迁移来源：保持“配置不一致”拒载，原档不动', () => {
    const b = buildLegacy();
    expect(decodeEnvelope(b.text, { config })).toMatchObject({ ok: false, failure: 'config' });
    expect(decodeEnvelope(b.text, { config: { ...config, migratesFrom: [] }, legacyConfigs: bundledLegacyConfigs() })).toMatchObject({ ok: false, failure: 'config' });
  });

  it('旧档在旧配置下本身无效时拒绝迁移（不先迁移再掩盖）', () => {
    const b = buildLegacy();
    const env = JSON.parse(b.text);
    const payload = JSON.parse(env.payload);
    payload.wallet.frozen += 1;
    const broken = JSON.stringify(buildEnvelope(payload, { seq: 7, savedAt: 1, gameVersion: 'legacy', writer: { writerId: 'old-tab', writerGeneration: 3 } }));
    const decoded = decodeEnvelope(broken, { config, legacyConfigs: bundledLegacyConfigs() });
    expect(decoded).toMatchObject({ ok: false, failure: 'invariants' });
    if (!decoded.ok) expect(decoded.detail).toContain('旧配置 m1@m1-economy-1 下原档无效');
  });

  it('不变量：迁移记录被篡改（释放额、撤销单仍在板上、pending 用非来源配置）被发现', () => {
    const b = buildLegacy();
    const ok = migrateFruitRules(b.state, legacy, config);
    if (!ok.ok) throw new Error(ok.detail);
    const s = ok.state;
    const rec = s.flags.fruitRuleMigration!;
    const bump: GameState = { ...s, flags: { ...s.flags, fruitRuleMigration: { ...rec, releasedFrozen: rec.releasedFrozen + 1 } } };
    expect(checkInvariants(bump, config).some((m) => m.includes('releasedFrozen'))).toBe(true);
    const back: GameState = { ...s, orders: { ...s.orders, byId: { ...s.orders.byId, [b.retiredActive.id]: b.retiredActive } } };
    expect(checkInvariants(back, config).some((m) => m.includes('仍在订单板'))).toBe(true);
    const noRecord: GameState = { ...s, flags: { ...s.flags, fruitRuleMigration: null } };
    expect(checkInvariants(noRecord, config).some((m) => m.includes('pendingSpin.configId'))).toBe(true);
  });
});

// ── 4. 加载、pending、刷新、导入导出、多标签与写入失败 ─────────

describe('#103 加载与恢复 [合法虚构前置档＋注入]', () => {
  it('写者加载：迁移前两槽原文备份 → 认领写入 → 旧 pending 按快照补发一次（桃，不重抽成果篮）；刷新不重复', async () => {
    const b = buildLegacy();
    const storage = seededStorage(b.text);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'w1' });
    await game.start();
    const status = game.status();
    expect(status.mode).toBe('writer');
    expect(status.notices).toContain('fruit-rules-migrated');
    expect(status.legacyBackupKey).not.toBeNull();
    const backup = JSON.parse(storage.peek(status.legacyBackupKey!)!);
    expect(backup).toMatchObject({ kind: 'fmo-backup', reason: 'fruit-rules-migration', slotA: b.text, slotB: null });

    const s = game.getState()!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.machine.lastSpin).toMatchObject({ configId: 'm1@m1-economy-1', fruitGrant: { peach: 1 }, newRemainders: { peach: 40 } });
    expect(s.inventory.fruits).toMatchObject({ peach: 1, pear: 2, grape: 1, apple: 20, orange: 0 });
    expect(s.inventory.remainders).toMatchObject({ peach: 40, pear: 40, grape: 75 });
    expect(s.wallet.cash).toBe(b.state.wallet.cash);
    expect(s.wallet.frozen).toBe(b.smallActive.frozenAmount);

    // 刷新：已是新配置，不再迁移、不再释放、不再补发。
    const reloaded = saveManager(storage).load({ writeBackups: false });
    if (reloaded.kind !== 'ok') throw new Error(reloaded.kind);
    expect(reloaded.notices).not.toContain('fruit-rules-migrated');
    expect(reloaded.state.wallet).toEqual(s.wallet);
    expect(reloaded.state.inventory).toEqual(s.inventory);
    expect(reloaded.state.flags.fruitRuleMigration).toEqual(s.flags.fruitRuleMigration);
    game.close();
  });

  it('只读标签（锁被占）：内存迁移展示，不写任何键、不备份 [注入：MockLockManager]', async () => {
    const b = buildLegacy();
    const storage = seededStorage(b.text);
    const locks = new MockLockManager();
    // 另一标签持锁但尚未写入（存储仍是旧档）：直接请求锁而不启动 Game。
    let release!: () => void;
    void locks.request('fmo:writer', { mode: 'exclusive', ifAvailable: true }, () => new Promise<void>((r) => (release = r)));
    await flush();
    const writesBefore = storage.writes;
    const reader = makeTab({ storage, locks, tabId: 'reader' });
    await reader.start();
    expect(reader.status().mode).toBe('readonly');
    expect(reader.getState()!.configId).toBe(config.key);
    expect(reader.status().legacyBackupKey).toBeNull();
    expect(storage.writes).toBe(writesBefore);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    release();
  });

  it('认领写入失败：原槽不变、不补发；下次加载从同一旧档重新迁移，结果一致 [注入：存储写失败]', async () => {
    const b = buildLegacy();
    const storage = seededStorage(b.text);
    storage.onWrite = (key) => (key === SAVE_KEYS.slotB ? 'fail' : 'ok');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'w-fail' });
    await game.start();
    expect(game.status().mode).toBe('save-failed');
    expect(game.getState()!.machine.pendingSpin).not.toBeNull();
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    const firstBackup = game.status().legacyBackupKey;

    storage.onWrite = null;
    const again = makeTab({ storage, locks: new MockLockManager(), tabId: 'w-ok' });
    await again.start();
    expect(again.status().mode).toBe('writer');
    // 同一原文备份不重复写入。
    expect(again.status().legacyBackupKey).toBe(firstBackup);
    expect(storage.keys().filter((k) => k.startsWith(SAVE_KEYS.backupPrefix))).toHaveLength(1);
    const s = again.getState()!;
    expect(s.wallet.frozen).toBe(b.smallActive.frozenAmount);
    expect(s.inventory.fruits.peach).toBe(1);
  });

  it('导出→导入新档不再迁移；同一旧档重复导入两次只释放一次（每次都以文件原值为准）', async () => {
    const b = buildLegacy();
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'imp' });
    await game.start();
    expect(game.importSave(b.text)).toMatchObject({ ok: true });
    const first = game.getState()!;
    expect(first.wallet.frozen).toBe(b.smallActive.frozenAmount);
    expect(game.importSave(b.text)).toMatchObject({ ok: true });
    const second = game.getState()!;
    expect(second.wallet).toEqual(first.wallet);
    expect(second.flags.fruitRuleMigration).toEqual(first.flags.fruitRuleMigration);

    const exported = game.exportSave()!;
    const preview = game.previewImport(exported);
    expect(preview.ok).toBe(true);
    const roundTrip = saveManager(new MemoryStorage()).validate(exported);
    expect(roundTrip).toMatchObject({ ok: true, configMigratedFrom: null });
    if (roundTrip.ok) expect(roundTrip.state.wallet).toEqual(second.wallet);
  });

  it('迁移备份包可直接导入恢复，得到同样的迁移结果', () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    const sm = saveManager(storage);
    const loaded = sm.load();
    if (loaded.kind !== 'ok') throw new Error(loaded.kind);
    const pack = sm.readBackup(loaded.legacyBackupKey!)!;
    const restored = sm.validateImport(pack);
    expect(restored).toMatchObject({ ok: true, configMigratedFrom: 'm1@m1-economy-1' });
    if (restored.ok) expect(restored.state).toEqual(loaded.state);
  });

  it('回退：旧程序（v5 上限）读到迁移后的 v6 档 → too-new 拒载、不覆盖、不删除 [模拟旧程序版本上限]', () => {
    const b = buildLegacy({ pending: false });
    const storage = seededStorage(b.text);
    const sm = saveManager(storage);
    const loaded = sm.load();
    if (loaded.kind !== 'ok') throw new Error(loaded.kind);
    expect(sm.save(loaded.state, { writerId: 'new', writerGeneration: 9 })).toMatchObject({ outcome: 'committed' });
    const newText = storage.peek(SAVE_KEYS.slotB)!;
    expect(readHeader(newText, 5)).toMatchObject({ ok: false, failure: 'too-new' });
    const old = new SaveManager({ storage, config: legacy, gameVersion: 'old', now: wall, currentVersion: 5, migrations: { 1: MIGRATIONS[1]!, 2: MIGRATIONS[2]!, 3: MIGRATIONS[3]!, 4: MIGRATIONS[4]! } });
    const snapshot = (): Record<string, string | null> => Object.fromEntries(storage.keys().sort().map((k) => [k, storage.peek(k)]));
    const before = snapshot();
    expect(old.load()).toMatchObject({ kind: 'too-new' });
    expect(old.discardInvalidExcept('A')).toBe(false);
    expect(snapshot()).toEqual(before);
  });
});

// ── 5. 界面（happy-dom 渲染，非浏览器验收） ─────────────────

describe('#103 界面 [happy-dom 渲染，不等于浏览器验收]', () => {
  it('迁移档：横幅说明撤单与释放；历史水果可出售／结算尾数；主面板四果在前', async () => {
    const b = buildLegacy();
    const h = await mount({ storage: seededStorage(b.text) });
    expect(h.text('[data-testid=banner-fruit-rules]')).toContain('水果规则已更新为四果');
    expect(h.text('[data-testid=banner-fruit-rules]')).toContain(`释放冻结 ${b.retiredActive.frozenAmount / 100} 币`);
    h.click('[data-action=fruit-notice-dismiss]');
    expect(h.root.querySelector('[data-testid=banner-fruit-rules]')).toBeNull();

    h.click('[data-action=nav][data-arg=machine]');
    const ids = [...h.root.querySelectorAll('.mc-fruits li')].map((li) => li.getAttribute('data-testid'));
    expect(ids.slice(0, 4)).toEqual(FOUR.map((f) => `mc-fruit-${f}`));
    expect(ids.slice(4)).toEqual(['mc-fruit-pear', 'mc-fruit-grape', 'mc-fruit-peach']);

    h.click('[data-action=nav][data-arg=inventory]');
    const legacyBox = h.root.querySelector('[data-testid=inv-legacy-fruits]')!;
    expect(legacyBox.textContent).toContain('梨、葡萄、桃、火龙果已不再由开奖产出');
    h.click('[data-action=inv-select][data-arg=pear]');
    const pearSell = h.root.querySelector<HTMLButtonElement>('[data-testid=fruit-pear] [data-action=sell-fruit]')!;
    const pearRem = h.root.querySelector<HTMLButtonElement>('[data-testid=fruit-pear] [data-action=sell-remainder]')!;
    expect(pearSell.disabled).toBe(false);
    expect(pearRem.disabled).toBe(false);
    expect(h.root.querySelector('[data-testid=fruit-dragonfruit]')).toBeNull();
    const cash = h.state().wallet.cash;
    const r = h.game.dispatch({ type: 'SellRemainder', fruitId: 'pear' });
    expect(r.ok).toBe(true);
    expect(h.state().wallet.cash).toBe(cash + 40);
  });

  it('旧局明细按快照：桃（迁移前规则）；新局 BAR 直接加机台积分、不出果', async () => {
    const b = buildLegacy();
    const h = await mount({ storage: seededStorage(b.text) });
    h.click('[data-action=nav][data-arg=machine]');
    h.click('[data-testid=machine-detail]');
    const oldDetail = h.text('.settle');
    expect(oldDetail).toContain('双七 → 桃（迁移前规则，按当时结果）');
    expect(oldDetail).not.toContain('四果篮');
    h.click('[data-action=dialog-cancel]');

    const forced = forceStop(config, 'bar_60');
    const s = h.state();
    expect(s.machine.pendingSpin).toBeNull();
    // 真实命令：押 BAR 1 注并按 bar_60 结算（落点由测试配置固定，RNG 不变）。
    const store = createStore({ initial: s, config: forced, assertInvariants: true });
    const send = (body: Body) => store.dispatch({ ...body, meta: store.nextMeta()! } as Command);
    send({ type: 'ClearBets' });
    send({ type: 'SetBet', symbolId: 'bar', amount: 1 });
    send({ type: 'InsertCoins', amountMinor: 100 });
    send({ type: 'StartSpin' });
    send({ type: 'CompleteSpin', spinId: store.getState().machine.pendingSpin!.spinId });
    const h2 = await mount({ state: store.getState() });
    h2.click('[data-action=nav][data-arg=machine]');
    // #141 R5B：BAR ×60 押 1 注 → 60 币价值直接加机台积分；上局水果为 0，上局得分为 +60 分。
    expect(h2.text('[data-testid=mc-result-summary]')).toBe('机台积分 +60 分');
    expect(h2.text('[data-testid=mc-result-point-value]')).toBe('机台积分 +60 分');
    h2.click('[data-testid=machine-detail]');
    const detail = h2.text('.settle');
    expect(detail).toContain('BAR → 机台积分（不出水果、不结转尾数）');
    expect(detail).toContain('机台积分 +60 分（机台金币 +60 币）');
    for (const f of ['apple', 'orange', 'papaya', 'watermelon']) expect(h2.root.querySelector(`[data-testid=settle-value-${f}]`)).toBeNull();
  });

  it('已发现偏好的梁叔显示一次调整说明；未发现者不泄露任何具体水果', async () => {
    const known = await mount({ storage: seededStorage(buildLegacy().text) });
    known.click('[data-testid=scene-order-note]');
    known.app.handle('phone-tab', 'customers');
    const card = known.text('[data-testid=phone-customer-cu_000001]');
    expect(card).toContain('木瓜');
    expect(known.text('[data-testid=pref-update-cu_000001]')).toBe('规则更新：原偏好梨，现为木瓜');

    const unknown = await mount({ storage: seededStorage(buildLegacy({ liangDiscovered: false }).text) });
    unknown.click('[data-testid=scene-order-note]');
    unknown.app.handle('phone-tab', 'customers');
    const hidden = unknown.text('[data-testid=phone-customer-cu_000001]');
    expect(hidden).toContain('还没了解');
    expect(hidden).not.toMatch(/木瓜|梨/);
    expect(unknown.root.querySelector('[data-testid=pref-update-cu_000001]')).toBeNull();
  });

  it('存档页常驻迁移记录，并列出可导出的迁移前原档（说明三份轮换边界）', async () => {
    const h = await mount({ storage: seededStorage(buildLegacy().text) });
    h.app.handle('nav', 'recovery');
    const text = h.text('[data-testid=save-fruit-migration]');
    expect(text).toContain('已按四果规则更新');
    expect(text).not.toContain('m1@');
    expect(h.state().flags.fruitRuleMigration).toMatchObject({fromConfigId:'m1@m1-economy-1',toConfigId:'m1@m1-economy-2'});
    expect(text).toContain('现金不变、不发报酬');
    const list = h.text('[data-testid=legacy-backups]');
    expect(list).toContain('最多 3 份备份');
    const btn = h.root.querySelector<HTMLButtonElement>('[data-action=export-legacy-backup]')!;
    btn.click();
    expect(h.downloads.at(-1)!.text).toContain('fruit-rules-migration');
  });
});
