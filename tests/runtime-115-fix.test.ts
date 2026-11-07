import { legacyPayloadBeforeCustomerPolicy, expectedMigratedOrders, legacyConfig } from './helpers';
// #115 首轮双审修复回归：
// - F1 m1-economy-2 下已扣款的待开奖存档迁到目录版后必须可加载，按原快照只补发一次；伪造来源仍拒绝。
// - F2 收购换轮在真实 Game 保存策略下即时提交后才发布；保存 committed／rejected／unknown 三种结果各自采纳或保持最后提交态。
// - 补测：m1-economy-1 的 v4／v2 档端到端迁移链；存活双标签 requestTakeover 下收购额度／牌堆不补不重抽。
// 证据分类：
// - [合法前置档] m1-economy-2（及 m1-economy-1 → m1-economy-2）下用真实命令与固定落点产生 pending，须过旧配置不变量，再降为 v6 存档文本；
// - [注入] MemoryStorage 写入故障／结果未知、MockLockManager；伪造来源只改测试状态。
import { describe, expect, it } from 'vitest';
import { advancePersistPolicy } from '../src/app/game';
import { createStore } from '../src/app/store';
import { advanceClock, checkInvariants, migrateCatalogRules, migrateFruitRules } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { Command, DomainEvent, GameConfig, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { asV5Text, buildLegacy, seededStorage } from './fruit-103-helpers';
import { bundledLegacyConfigs, economy2Config, economy3Config, forceStop, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { ChannelHub, makeTab, MockLockManager, saveManager, seedStorage } from './t5-helpers';
import { withItems } from './t4-helpers';

// #115 迁移以其目标配置 m1-economy-3 为当前配置回归（#120 起它是迁往 m1-economy-4 的中间一跳，续跳见 machine-migration-120）。
const config = economy3Config();
const e2 = economy2Config();
const legacyConfigs = bundledLegacyConfigs(config);
type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

const freshE2 = (): GameState => createInitialState({ sessionId: 'e2-pending-115', seed: SEED, config: e2, createdOn: '2026-10-25' });

/** 用真实命令在 cfg 下下注并开始一局（固定落在 seven_1：倍率 2），不完成。 */
function startSpin(initial: GameState, cfg: GameConfig): GameState {
  const store = createStore({ initial, config: forceStop(cfg, 'seven_1'), assertInvariants: true });
  const send = (body: Body): void => {
    const r = store.dispatch({ ...body, meta: store.nextMeta()! } as Command);
    if (!r.ok) throw new Error(`${body.type} 被拒：${r.reason}`);
  };
  send({ type: 'ClearBets' });
  send({ type: 'SetBet', symbolId: 'seven', amount: 1 });
  send({ type: 'StartSpin' });
  const s = store.getState();
  expect(s.machine.pendingSpin).not.toBeNull();
  expect(Object.keys(s.machine.pendingSpin!.fruitGrant).length).toBeGreaterThan(0);
  expect(checkInvariants(s, cfg)).toEqual([]);
  return s;
}

/** 降为旧程序 v6 存档文本：去掉 v7 字段。 */
function asV6Text(state: GameState, seq = 7): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 6;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.shop;
  delete raw.flags.catalogMigration;
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq, savedAt: 1, gameVersion: 'legacy-v6', writer: { writerId: 'old-tab', writerGeneration: 3 } }));
}

const v7Text = (state: GameState, seq = 9): string =>
  JSON.stringify(buildEnvelope(state, { seq, savedAt: 1, gameVersion: 't', writer: { writerId: 'w', writerGeneration: 1 } }));

const isSlot = (key: string): boolean => key === SAVE_KEYS.slotA || key === SAVE_KEYS.slotB;
const completes = (s: GameState): number => s.processedCommands.filter((p) => p.type === 'CompleteSpin').length;

/** 加载后按原快照只补发一次：不再扣款、水果与尾数按快照、lastSpin 即原局。 */
function expectSettledOnce(after: GameState, before: GameState): void {
  const pending = before.machine.pendingSpin!;
  expect(after.machine.pendingSpin).toBeNull();
  expect(after.machine.lastSpin).toMatchObject({ ...pending });
  expect(after.wallet.cash).toBe(before.wallet.cash);
  for (const [fruit, qty] of Object.entries(pending.fruitGrant)) expect(after.inventory.fruits[fruit]).toBe((before.inventory.fruits[fruit] ?? 0) + qty);
  expect(after.inventory.remainders).toEqual({ ...before.inventory.remainders, ...pending.newRemainders });
  expect(completes(after)).toBe(completes(before) + 1);
}

/** 加载、补发、关闭后再加载：第二次不补发。返回补发后的状态。 */
async function loadTwice(storage: MemoryStorage, before: GameState): Promise<GameState> {
  const locks = new MockLockManager();
  const a = makeTab({ storage, locks, tabId: 'f1-a' });
  await a.start();
  expect(a.status().mode).toBe('writer');
  const settled = a.getState()!;
  expectSettledOnce(settled, before);
  a.close();
  const b = makeTab({ storage, locks, tabId: 'f1-b' });
  await b.start();
  expect(b.getState()!.inventory).toEqual(settled.inventory);
  expect(b.getState()!.wallet).toEqual(settled.wallet);
  expect(completes(b.getState()!)).toBe(completes(settled));
  return settled;
}

// ── F1 ─────────────────────────────────────────────────

describe('#115 修复 F1：m1-economy-2 已扣款待开奖迁到目录版 [合法前置档＋注入]', () => {
  const e2Native = (): GameState => startSpin(freshE2(), e2);

  /** e1 档先四果迁移到 e2，再在 e2 开新一局：四果记录来源仍是 e1，pending 来源是 e2。 */
  const e1ThenE2 = (): GameState => {
    const fruitOnly = decodeEnvelope(asV5Text(buildLegacy({ pending: false }).state), { config: e2, legacyConfigs });
    if (!fruitOnly.ok) throw new Error(fruitOnly.detail);
    expect(fruitOnly.state.flags.fruitRuleMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-1', toConfigId: e2.key });
    return startSpin(fruitOnly.state, e2);
  };

  it.each([
    ['e2 新档 pending', e2Native],
    ['e1→e2 后新产生的 e2 pending', e1ThenE2],
  ])('%s：解码成功、开奖快照与扣款原样保留，只补目录字段', (_name, build) => {
    const before = build();
    const d = decodeEnvelope(asV6Text(before), { config, legacyConfigs });
    if (!d.ok) throw new Error(`${d.failure}: ${d.detail}`);
    expect(d).toMatchObject({ configMigratedFrom: e2.key, configSteps: ['catalog'] });
    expect(d.state.machine).toEqual(before.machine);
    expect(d.state.machine.pendingSpin!.configId).toBe(e2.key);
    expect(d.state.wallet).toEqual(before.wallet);
    expect(d.state.flags.catalogMigration).toMatchObject({ fromConfigId: e2.key, toConfigId: config.key });
    expect(checkInvariants(d.state, config)).toEqual([]);
  });

  it.each([
    ['e2 新档 pending', e2Native],
    ['e1→e2 后新产生的 e2 pending', e1ThenE2],
  ])('%s：写者加载按原快照补发一次，重载不补发', async (_name, build) => {
    const before = build();
    await loadTwice(seededStorage(asV6Text(before)), before);
  });

  it('双槽：较新槽为 e2 pending、较旧槽为同局下注前，加载较新槽而不回落', async () => {
    const before = e2Native();
    const older = asV6Text(freshE2(), 6);
    const settled = await loadTwice(seededStorage(older, asV6Text(before, 7)), before);
    expect(settled.machine.lastSpin!.spinId).toBe(before.machine.pendingSpin!.spinId);
  });

  it('双槽都是 e2 pending：可加载，只补发一次', async () => {
    const before = e2Native();
    await loadTwice(seededStorage(asV6Text(before, 6), asV6Text(before, 7)), before);
  });

  it('导入 e2 pending 原文：迁移后补发一次，再加载不补发', async () => {
    const before = e2Native();
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'f1-import' });
    await a.start();
    expect(a.importSave(asV6Text(before))).toMatchObject({ ok: true });
    const settled = a.getState()!;
    expectSettledOnce(settled, before);
    a.close();
    const b = makeTab({ storage, locks, tabId: 'f1-import-b' });
    await b.start();
    expect(b.getState()!.inventory).toEqual(settled.inventory);
    expect(completes(b.getState()!)).toBe(completes(settled));
  });

  it('伪造来源仍拒绝：目录版原生档 pending 指向 e2 但无目录迁移记录', () => {
    const native = startSpin(createInitialState({ sessionId: 'e3-forged', seed: SEED, config, createdOn: '2026-10-25' }), config);
    const forged = structuredClone(native);
    forged.machine.pendingSpin!.configId = e2.key;
    expect(checkInvariants(forged, config)).toContain('machine.pendingSpin.configId 与存档配置不一致');
    expect(decodeEnvelope(v7Text(forged), { config, legacyConfigs })).toMatchObject({ ok: false, failure: 'invariants' });
  });

  it('伪造来源仍拒绝：目录迁移来自 e2，pending 却指向不在迁移记录里的配置', () => {
    const migrated = decodeEnvelope(asV6Text(e2Native()), { config, legacyConfigs });
    if (!migrated.ok) throw new Error(migrated.detail);
    for (const fake of ['m1@m1-economy-1', 'm1@other']) {
      const forged = structuredClone(migrated.state);
      forged.machine.pendingSpin!.configId = fake;
      expect(checkInvariants(forged, config)).toContain('machine.pendingSpin.configId 与存档配置不一致');
      expect(decodeEnvelope(v7Text(forged), { config, legacyConfigs })).toMatchObject({ ok: false, failure: 'invariants' });
    }
  });

  it('伪造来源仍拒绝：目录迁移记录来源不是当前配置声明的可迁移配置', () => {
    const migrated = decodeEnvelope(asV6Text(e2Native()), { config, legacyConfigs });
    if (!migrated.ok) throw new Error(migrated.detail);
    const forged = structuredClone(migrated.state);
    forged.flags.catalogMigration!.fromConfigId = 'm1@other';
    forged.machine.pendingSpin!.configId = 'm1@other';
    expect(checkInvariants(forged, config)).toContain('machine.pendingSpin.configId 与存档配置不一致');
  });
});

// ── F2 ─────────────────────────────────────────────────

describe('#115 修复 F2：收购换轮在真实 Game 保存策略下先提交后发布 [注入：MemoryStorage 故障]', () => {
  const refreshMs = config.shop!.refreshMs;

  /** 距换轮 100ms 的已保存状态；先证明推进 200ms 只产生换轮事件（订单、来访等都不同帧触发）。 */
  function nearRefresh(): GameState {
    const base = createInitialState({ sessionId: 'f2-115', seed: SEED, config, createdOn: '2026-10-25' });
    const s: GameState = { ...base, shop: { ...base.shop!, elapsedMs: refreshMs - 100 } };
    expect(checkInvariants(s, config)).toEqual([]);
    const probe = advanceClock(s, 200, true, { config });
    if (!probe.ok) throw new Error(probe.reason);
    expect(probe.events.map((e) => e.type)).toEqual(['BuybackRefreshed']);
    return s;
  }

  it('分类：只有换轮事件的推进立即保存', () => {
    expect(advancePersistPolicy([{ type: 'BuybackRefreshed', seq: 1, round: 2 }])).toBe('now');
  });

  async function mounted(storage: MemoryStorage, initial: GameState) {
    seedStorage(storage, initial);
    const locks = new MockLockManager();
    // 本测试只跨收购轮，墙钟固定在夹具创建日，不混入#240跨日刷新事件。
    const game = makeTab({ storage, locks, tabId: 'f2-a', today: () => initial.tasks.daily.day! });
    await game.start();
    expect(game.status().mode).toBe('writer');
    const published: Array<{ round: number; storedRound: number | null; events: DomainEvent['type'][] }> = [];
    const storedRound = (): number | null => {
      const loaded = saveManager(storage).load({ writeBackups: false });
      return loaded.kind === 'ok' ? loaded.state.shop!.round : null;
    };
    game.subscribe((state, events) => {
      if (events.length === 0) return;
      let stored: number | null;
      try {
        stored = storedRound();
      } catch {
        stored = null;
      }
      published.push({ round: state!.shop!.round, storedRound: stored, events: events.map((e) => e.type) });
    });
    // 首帧只建立基点；第二帧推进 200ms，跨过换轮点。保存间隔 5 秒未到。
    game.frame(1000, true);
    return { game, locks, published, storedRound };
  }

  it('committed：发布新一轮时双槽已是新一轮；强关重载仍是新一轮', async () => {
    const s = nearRefresh();
    const storage = new MemoryStorage();
    const { game, locks, published, storedRound } = await mounted(storage, s);
    game.frame(1200, true);
    expect(game.getState()!.shop!.round).toBe(s.shop!.round + 1);
    expect(published).toEqual([{ round: s.shop!.round + 1, storedRound: s.shop!.round + 1, events: ['BuybackRefreshed'] }]);
    expect(storedRound()).toBe(s.shop!.round + 1);
    const shown = game.getState()!.shop;
    // 强关：不调用 pagehide／flush，锁随标签回收。
    locks.crash();
    const b = makeTab({ storage, locks, tabId: 'f2-b' });
    await b.start();
    expect(b.getState()!.shop).toEqual(shown);
  });

  it('rejected：不发布新一轮，报价／牌堆／RNG／额度保持最后提交态；重载仍是旧一轮，同一 RNG 再推进得同一新一轮', async () => {
    const s = nearRefresh();
    const storage = new MemoryStorage();
    const { game, locks, published, storedRound } = await mounted(storage, s);
    const committed = game.getState()!.shop;
    storage.onWrite = (key) => (isSlot(key) ? 'fail' : 'ok');
    game.frame(1200, true);
    expect(published.filter((p) => p.events.includes('BuybackRefreshed'))).toEqual([]);
    expect(game.getState()!.shop).toEqual(committed);
    expect(game.status().mode).toBe('save-failed');
    expect(storedRound()).toBe(s.shop!.round);
    storage.onWrite = null;
    locks.crash();
    const b = makeTab({ storage, locks, tabId: 'f2-b' });
    await b.start();
    expect(b.getState()!.shop).toEqual(committed);
    const again = advanceClock(b.getState()!, 200, true, { config });
    const direct = advanceClock(s, 200, true, { config });
    if (!again.ok || !direct.ok) throw new Error('advance');
    expect(again.state.shop).toEqual(direct.state.shop);
  });

  it.each([
    ['未落盘', 'throw' as const, 0],
    ['已落盘', 'throw-after-write' as const, 1],
  ])('unknown（%s）：写入抛错且回读失败 → 不发布、停在核对；恢复读取后按双槽采纳', async (_name, fault, landed) => {
    const s = nearRefresh();
    const storage = new MemoryStorage();
    const { game, locks, published, storedRound } = await mounted(storage, s);
    const committed = game.getState()!.shop;
    let armed = false;
    storage.onWrite = (key) => {
      if (!isSlot(key)) return 'ok';
      armed = true;
      return fault;
    };
    storage.onRead = (key, stored) => {
      if (armed && isSlot(key)) throw new Error('注入：回读失败');
      return stored;
    };
    game.frame(1200, true);
    expect(published.filter((p) => p.events.includes('BuybackRefreshed'))).toEqual([]);
    expect(game.status().mode).toBe('verify');
    expect(game.getState()!.shop).toEqual(committed);
    storage.onWrite = null;
    storage.onRead = null;
    expect(storedRound()).toBe(s.shop!.round + landed);
    expect(game.reconcile().mode).toBe('writer');
    expect(game.getState()!.shop!.round).toBe(s.shop!.round + landed);
    if (landed === 0) expect(game.getState()!.shop).toEqual(committed);
    const shown = game.getState()!.shop;
    locks.crash();
    const b = makeTab({ storage, locks, tabId: 'f2-b' });
    await b.start();
    expect(b.getState()!.shop).toEqual(shown);
  });
});

// ── 迁移链 v2／v4 补测（Claude P2-3） ───────────────────

describe('#115 迁移链：m1-economy-1 的 v4／v2 档逐跳四果 → 目录收购 [合法前置档]', () => {
  /** v4：去掉 v5 起的 conversion 流与四果记录字段。 */
  function asV4Text(state: GameState): string {
    const raw = structuredClone(state) as unknown as Record<string, any>;
    raw.schemaVersion = 4;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair;
    delete raw.flags.fruitRuleMigration;
    for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
    delete raw.customers.rng.conversion;
    return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 7, savedAt: 1, gameVersion: 'legacy-v4', writer: { writerId: 'old-tab', writerGeneration: 3 } }));
  }

  /** v2：再去掉 v3 起的客户板、客户／来访计数、来访计时与订单来源字段。 */
  function asV2Text(state: GameState): string {
    const raw = structuredClone(state) as unknown as Record<string, any>;
    raw.schemaVersion = 2;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair;
    delete raw.flags.fruitRuleMigration;
    for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
    delete raw.customers;
    delete raw.counters.customer;
    delete raw.counters.visit;
    delete raw.timers.visitElapsedMs;
    for (const order of Object.values(raw.orders.byId) as Array<Record<string, unknown>>) {
      delete order.sourceKind;
      delete order.customerId;
    }
    return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 7, savedAt: 1, gameVersion: 'legacy-v2', writer: { writerId: 'old-tab', writerGeneration: 2 } }));
  }

  it.each([
    ['v4', 4, asV4Text],
    ['v2', 2, asV2Text],
  ])('%s：结果等于先四果迁移再目录迁移；e1 待开奖原样保留并在加载时补发一次', async (_name, version, toText) => {
    const built = buildLegacy({ liangDiscovered: false, pending: true });
    const text = toText(built.state);
    const chain = decodeEnvelope(text, { config, legacyConfigs });
    if (!chain.ok) throw new Error(`${chain.failure}: ${chain.detail}`);
    expect(chain).toMatchObject({ migratedFrom: version, configMigratedFrom: 'm1@m1-economy-1', configSteps: ['fruit', 'catalog'] });
    expect(chain.state.flags.catalogMigration).toMatchObject({ fromConfigId: e2.key, toConfigId: config.key });
    const fruitOnly = migrateFruitRules(legacyPayloadBeforeCustomerPolicy(text, legacyConfig()), legacyConfig(), e2);
    if (!fruitOnly.ok) throw new Error(fruitOnly.detail);
    const stepwise = migrateCatalogRules(fruitOnly.state, e2, config);
    if (!stepwise.ok) throw new Error(stepwise.detail);
    expect(chain.state).toEqual({ ...stepwise.state, orders: expectedMigratedOrders(stepwise.state.orders), timers: { ...stepwise.state.timers, refillElapsedMs: Object.values(stepwise.state.customers.byId).some(c => c.joined !== null) ? stepwise.state.timers.refillElapsedMs : 0 } });
    expect(chain.state.machine.pendingSpin).toEqual(built.state.machine.pendingSpin);
    expect(chain.state.wallet.cash).toBe(built.state.wallet.cash);
    expect(checkInvariants(chain.state, config)).toEqual([]);
    const storage = seededStorage(text);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: `chain-${version}` });
    await game.start();
    expect(game.status().mode).toBe('writer');
    const s = game.getState()!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.inventory.fruits.peach).toBe((chain.state.inventory.fruits.peach ?? 0) + 1);
    expect(completes(s)).toBe(completes(chain.state) + 1);
  });
});

// ── 存活双标签接管（审查：原用例标题含接管但正文只有关闭重开） ─────

describe('#115 收购额度／牌堆：存活双标签 requestTakeover 不补额度、不重抽 [注入：MockLockManager＋ChannelHub]', () => {
  it('写者卖出后被接管：新写者读到卖后额度、同一牌堆与 RNG；旧页只读，新写者继续卖按剩余额度', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const hub = new ChannelHub();
    const base = createInitialState({ sessionId: 'takeover-115', seed: SEED, config, createdOn: '2026-10-25' });
    const s = withBuybackRows(withItems(base, config, Array.from({ length: 6 }, () => ({ defId: 'cable_tie' }))), config, ['cable_tie']);
    seedStorage(storage, s);
    const a = makeTab({ storage, locks, hub, tabId: 'tk-a' });
    await a.start();
    expect(a.status().mode).toBe('writer');
    const b = makeTab({ storage, locks, hub, tabId: 'tk-b' });
    await b.start();
    expect(b.status().mode).toBe('readonly');
    const ids = Object.values(s.inventory.items).filter((i) => i.defId === 'cable_tie').map((i) => i.id);
    expect(a.dispatch({ type: 'SellBuyback', round: s.shop!.round, itemIds: ids.slice(0, 4) }).ok).toBe(true);
    const sold = a.getState()!.shop!;
    expect(sold.rows.find((r) => r.defId === 'cable_tie')!.remaining).toBe(8);

    expect(await b.requestTakeover()).toBe('acquired');
    expect(a.status()).toMatchObject({ mode: 'readonly', readonlyReason: 'handed-over' });
    expect(b.status().mode).toBe('writer');
    expect(b.getState()!.shop).toEqual(sold);
    expect(a.dispatch({ type: 'SellBuyback', round: s.shop!.round, itemIds: ids.slice(4, 5) })).toMatchObject({ ok: false, reason: 'E_READ_ONLY' });
    expect(b.dispatch({ type: 'SellBuyback', round: s.shop!.round, itemIds: ids.slice(4, 6) }).ok).toBe(true);
    expect(b.getState()!.shop!.rows.find((r) => r.defId === 'cable_tie')!.remaining).toBe(6);
    expect(b.getState()!.shop!.deck).toEqual(sold.deck);
    expect(b.getState()!.shop!.rng).toEqual(sold.rng);
  });
});
