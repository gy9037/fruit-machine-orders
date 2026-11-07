// T5 双审返工回归：导入／新开三态（P0-01）、命令前结清帧间计时（P1-01）、pendingSpin 重试补发（P1-02）、
// 嵌套结构校验（P1-03）、核对不重入不认领（P1-1）、坏槽替换后清理（P1-3）、AC-048 伪造／重复命令（应用层）。
import { describe, expect, it } from 'vitest';
import type { Game } from '../src/app/game';
import { checkInvariants } from '../src/domain';
import type { GameState } from '../src/domain';
import { SAVE_KEYS, decodeEnvelope } from '../src/persistence/envelope';
import type { SaveEnvelope } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { newState, sampleConfig } from './helpers';
import { publicOrderDriver as driver, fixedBox } from './t4-helpers';
import { MockLockManager, makeTab, saveManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();
const SLOTS: readonly string[] = [SAVE_KEYS.slotA, SAVE_KEYS.slotB];

function stored(storage: MemoryStorage): GameState {
  const loaded = saveManager(storage).load({ writeBackups: false });
  if (loaded.kind !== 'ok') throw new Error(loaded.kind);
  return loaded.state;
}

function maxGen(storage: MemoryStorage): number {
  return Math.max(0, ...SLOTS.flatMap((k) => (storage.peek(k) ? [(JSON.parse(storage.peek(k)!) as SaveEnvelope).writerGeneration] : [])));
}

function stateWithActiveOrder(): GameState {
  const d = driver(config);
  d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
  return d.s();
}

const exportOf = (s: GameState): string => saveManager(new MemoryStorage()).exportText(s, { writerId: 'x', writerGeneration: 1 });

async function writerTab(storage: MemoryStorage, tabId = 'tab-1', now?: () => number): Promise<Game> {
  const game = makeTab({ storage, locks: new MockLockManager(), tabId, ...(now ? { now } : {}) });
  await game.start();
  expect(game.status().mode).toBe('writer');
  return game;
}

/** 写入任一存档槽后，紧随的回读抛错（结果未知）；blocked 期间所有槽读取都抛错。 */
function unknownAfterSlotWrite(storage: MemoryStorage, fault: 'ok' | 'throw' = 'ok'): { unblock: () => void } {
  let blocked = false;
  storage.onWrite = (key) => {
    if (!SLOTS.includes(key)) return 'ok';
    blocked = true;
    return fault;
  };
  storage.onRead = (key, value) => {
    if (blocked && SLOTS.includes(key)) throw new Error('read blocked');
    return value;
  };
  return {
    unblock: () => {
      blocked = false;
      storage.onWrite = null;
      storage.onRead = null;
    },
  };
}

describe('P0-01 导入／新开结果未知：进入只读核对', () => {
  it('导入：目标槽已写、回读不可用 → verify，核对前拒绝写入与计时；核对后与最高有效槽一致', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 3 });
    const gen = game.writer!.writerGeneration;
    const target = stateWithActiveOrder();
    const fault = unknownAfterSlotWrite(storage);

    const r = game.importSave(exportOf(target));
    expect(r).toMatchObject({ ok: false, unknown: true });
    if (!r.ok) expect(r.detail).not.toContain('未改动');
    expect(game.status().mode).toBe('verify');
    const frozen = game.getState();
    expect(game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 5 })).toMatchObject({ ok: false, reason: 'E_VERIFYING' });
    expect(game.dispatchCommand({ type: 'Noop', meta: { sessionId: frozen!.sessionId, seq: 999 } })).toMatchObject({ reason: 'E_VERIFYING' });
    game.frame(0, true);
    game.frame(1000, true);
    expect(game.getState()).toBe(frozen);
    expect(game.importSave(exportOf(newState()))).toMatchObject({ ok: false });
    expect(game.startNewGame({ confirmed: true })).toMatchObject({ ok: false });
    expect(game.reconcile().mode).toBe('verify');

    fault.unblock();
    expect(game.reconcile().mode).toBe('writer');
    expect(game.getState()).toEqual(target);
    expect(game.getState()).toEqual(stored(storage));
    expect(game.writer!.writerGeneration).toBe(gen);
    expect(game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 2 }).ok).toBe(true);
    expect(stored(storage)).toEqual(game.getState());
  });

  it('新开：目标槽已写、回读不可用 → verify；核对后采纳新档', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    const oldSession = game.getState()!.sessionId;
    const fault = unknownAfterSlotWrite(storage);
    expect(game.startNewGame({ confirmed: true })).toMatchObject({ ok: false, unknown: true });
    expect(game.status().mode).toBe('verify');
    expect(game.dispatch({ type: 'Noop' })).toMatchObject({ reason: 'E_VERIFYING' });
    fault.unblock();
    expect(game.reconcile().mode).toBe('writer');
    expect(game.getState()!.sessionId).not.toBe(oldSession);
    expect(game.getState()).toEqual(stored(storage));
  });

  it('目标槽未写入、回读不可用 → verify；核对后保持旧档', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 4 });
    const before = game.getState();
    const fault = unknownAfterSlotWrite(storage, 'throw');
    expect(game.importSave(exportOf(stateWithActiveOrder()))).toMatchObject({ ok: false, unknown: true });
    expect(game.status().mode).toBe('verify');
    fault.unblock();
    expect(game.reconcile().mode).toBe('writer');
    expect(game.getState()).toEqual(before);
    expect(stored(storage)).toEqual(before);
  });

  it('恢复模式新开结果未知：verify 拒绝命令，核对后为新档', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, 'broken-a');
    storage.put(SAVE_KEYS.slotB, 'broken-b');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('recovery');
    const fault = unknownAfterSlotWrite(storage);
    expect(game.startNewGame({ confirmed: true })).toMatchObject({ ok: false, unknown: true });
    expect(game.status().mode).toBe('verify');
    expect(game.dispatch({ type: 'Noop' })).toMatchObject({ reason: 'E_VERIFYING' });
    fault.unblock();
    expect(game.reconcile().mode).toBe('writer');
    expect(game.getState()).toEqual(stored(storage));
  });

  it('明确失败（rejected）：保持旧档与写者模式，提示未改动', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    const before = game.getState();
    const slots = SLOTS.map((k) => storage.peek(k));
    storage.onWrite = (key) => (SLOTS.includes(key) ? 'fail' : 'ok');
    const r = game.importSave(exportOf(stateWithActiveOrder()));
    expect(r).toMatchObject({ ok: false });
    expect(r).not.toHaveProperty('unknown');
    if (!r.ok) expect(r.detail).toContain('未改动');
    expect(game.status().mode).toBe('writer');
    expect(game.getState()).toBe(before);
    expect(SLOTS.map((k) => storage.peek(k))).toEqual(slots);
  });
});

describe('P1-01 命令前结清帧间有效时间（到期优先）', () => {
  /** 剩余 100ms 的履约订单，需求改为 1 个 apple 且库存足够。 */
  function nearDeadline(): { state: GameState; orderId: string } {
    const s = stateWithActiveOrder();
    const orderId = s.orders.active[0]!;
    const order = s.orders.byId[orderId]!;
    const state: GameState = {
      ...s,
      inventory: { ...s.inventory, fruits: { ...s.inventory.fruits, apple: 5 } },
      orders: { ...s.orders, byId: { ...s.orders.byId, [orderId]: { ...order, demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }], remainingMs: 100 } } },
    };
    expect(checkInvariants(state, config)).toEqual([]);
    return { state, orderId };
  }

  async function setup(): Promise<{ game: Game; storage: MemoryStorage; orderId: string; clock: { t: number } }> {
    const { state, orderId } = nearDeadline();
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const clock = { t: 0 };
    const game = await writerTab(storage, 'tab-1', () => clock.t);
    game.frame(0, true);
    return { game, storage, orderId, clock };
  }

  it('剩余 100ms，150ms 后在下一帧前交付：先到期，交付被拒', async () => {
    const { game, storage, orderId, clock } = await setup();
    clock.t = 150;
    expect(game.dispatch({ type: 'DeliverOrder', orderId })).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    expect(game.getState()!.orders.byId[orderId]!.status).toBe('expired');
    expect(stored(storage).orders.byId[orderId]!.status).toBe('expired');
    // 结清后基点已前移：下一帧只计 150→250 这一段，不重复计时。
    const play = game.getState()!.timers.activePlayMs;
    game.frame(250, true);
    expect(game.getState()!.timers.activePlayMs).toBe(play + 100);
  });

  it('恰在截止点交付失败', async () => {
    const { game, orderId, clock } = await setup();
    clock.t = 100;
    expect(game.dispatch({ type: 'DeliverOrder', orderId })).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    expect(game.getState()!.orders.byId[orderId]!.status).toBe('expired');
  });

  it('提前 1ms 交付成功', async () => {
    const { game, storage, orderId, clock } = await setup();
    clock.t = 99;
    expect(game.dispatch({ type: 'DeliverOrder', orderId }).ok).toBe(true);
    expect(game.getState()!.orders.byId[orderId]!.status).toBe('delivered');
    expect(stored(storage)).toEqual(game.getState());
  });

  it('nextMeta 后延迟提交（dispatchCommand）同样先结清；同 ID 重试原样返回', async () => {
    const { game, orderId, clock } = await setup();
    clock.t = 50;
    const meta = game.nextMeta()!;
    expect(game.getState()!.orders.byId[orderId]!.remainingMs).toBe(50);
    clock.t = 150;
    const cmd = { type: 'DeliverOrder', orderId, meta } as const;
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', recorded: true });
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', replayed: true });
    expect(game.getState()!.timers.activePlayMs).toBe(150);
  });

  it('隐藏期间不结清（计时未运行）', async () => {
    const { game, orderId, clock } = await setup();
    game.setVisible(false);
    clock.t = 10_000;
    expect(game.dispatch({ type: 'DeliverOrder', orderId }).ok).toBe(true);
  });
});

describe('P1-02 pendingSpin 补发保存失败后，重试恢复写者再补发', () => {
  function expectCompletedOnce(game: Game, saved: GameState, storage: MemoryStorage): void {
    const s = game.getState()!;
    const pending = saved.machine.pendingSpin!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.machine.lastSpin?.spinId).toBe(pending.spinId);
    expect(s.wallet).toEqual(saved.wallet);
    expect(s.rng).toEqual(saved.rng);
    for (const [fruit, qty] of Object.entries(pending.fruitGrant)) expect(s.inventory.fruits[fruit]).toBe((saved.inventory.fruits[fruit] ?? 0) + qty);
    expect(s.processedCommands.filter((p) => p.type === 'CompleteSpin' && p.resultRef === pending.spinId)).toHaveLength(1);
    expect(s.ledger.filter((e) => e.reason === 'bet')).toEqual(saved.ledger.filter((e) => e.reason === 'bet'));
    expect(stored(storage)).toEqual(s);
  }

  function fixtureStorage(): { storage: MemoryStorage; saved: GameState } {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, JSON.stringify(fixtureV1));
    const saved = stored(storage);
    expect(saved.machine.pendingSpin).not.toBeNull();
    expect(saved.processedCommands.some((p) => p.type === 'CompleteSpin' && p.resultRef === saved.machine.pendingSpin!.spinId)).toBe(false);
    return { storage, saved };
  }

  it('首次认领失败：save-failed 不补发；重试失败仍不补发；重试成功后补发一次', async () => {
    const { storage, saved } = fixtureStorage();
    // v1 样本是旧规则档：迁移前原档备份须先成功（#103），这里只让槽位写入失败，保持“认领写入失败”的原意。
    // 全部写入失败（备份也失败）的分支见 fruit-basket-103-fixes.test.ts。
    storage.onWrite = (key) => (SLOTS.includes(key) ? 'fail' : 'ok');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('save-failed');
    expect(game.getState()!.machine.pendingSpin).not.toBeNull();
    expect(game.retrySave().mode).toBe('save-failed');
    expect(game.getState()!.machine.pendingSpin).not.toBeNull();
    storage.onWrite = null;
    expect(game.retrySave().mode).toBe('writer');
    expectCompletedOnce(game, saved, storage);
    expect(game.retrySave().mode).toBe('writer');
    expectCompletedOnce(game, saved, storage);
  });

  it('认领成功、CompleteSpin 保存失败：重试成功后补发一次', async () => {
    const { storage, saved } = fixtureStorage();
    let slotWrites = 0;
    storage.onWrite = (key) => (SLOTS.includes(key) && ++slotWrites > 1 ? 'fail' : 'ok');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('save-failed');
    expect(game.getState()!.machine.pendingSpin).not.toBeNull();
    expect(stored(storage).machine.pendingSpin).not.toBeNull();
    storage.onWrite = null;
    expect(game.retrySave().mode).toBe('writer');
    expectCompletedOnce(game, saved, storage);
  });
});

describe('P1-03 加载／导入嵌套结构校验', () => {
  function boxState(): GameState {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.advance(1500);
    return d.s();
  }

  type Mutate = (s: Record<string, any>) => void;
  const firstOrder = (s: Record<string, any>): Record<string, any> => s.orders.byId[Object.keys(s.orders.byId)[0]!];
  const CASES: Array<[string, () => GameState, Mutate, RegExp]> = [
    ['非法箱状态', boxState, (s) => (s.boxes.status = 'paused'), /boxes\.status/],
    ['箱条目缺字段', boxState, (s) => delete s.boxes.entries[0].revealMs, /revealMs 缺失/],
    ['未知订单模板', stateWithActiveOrder, (s) => (firstOrder(s).templateId = 'tpl_ghost'), /订单模板/],
    ['订单缺字段', stateWithActiveOrder, (s) => delete firstOrder(s).penalty, /penalty 缺失/],
    ['非法订单状态', stateWithActiveOrder, (s) => (firstOrder(s).status = 'lost'), /status/],
    ['需求判别字段非法', stateWithActiveOrder, (s) => (firstOrder(s).demands = [{ kind: 'gem', qty: 1 }]), /kind/],
    ['物品位置非法', boxState, (s) => (Object.values<Record<string, unknown>>(s.inventory.items)[0]!.location = 'void'), /location/],
    ['账本原因非法', stateWithActiveOrder, (s) => (s.ledger[0].reason = 'gift'), /reason/],
    ['命令表结果码非法', stateWithActiveOrder, (s) => (s.processedCommands[0].resultCode = 'maybe'), /resultCode/],
    ['水果数量类型错误', stateWithActiveOrder, (s) => (s.inventory.fruits.apple = '3'), /fruits\.apple/],
  ];

  const boxCfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
  const cfgFor = (make: () => GameState) => (make === boxState ? boxCfg : config);
  const mutated = (make: () => GameState, mutate: Mutate): GameState => {
    const raw = JSON.parse(JSON.stringify(make())) as Record<string, any>;
    mutate(raw);
    return raw as GameState;
  };

  for (const [label, make, mutate, pattern] of CASES) {
    it(`${label}：decode 拒绝（加载与导入共用）`, () => {
      const cfg = cfgFor(make);
      const text = saveManager(new MemoryStorage(), cfg).exportText(mutated(make, mutate), { writerId: 'x', writerGeneration: 1 });
      const r = decodeEnvelope(text, { config: cfg });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(`${r.failure} ${r.detail}`).toMatch(pattern);
    });
  }

  it('较新槽非法：加载使用另一有效槽并提示，不认领非法档', async () => {
    for (const [, make, mutate] of CASES) {
      const cfg = cfgFor(make);
      const storage = new MemoryStorage();
      const good = make();
      seedStorage(storage, good, undefined, cfg);
      // 较新的槽 B 写入非法内容（校验和正确）。
      const bad = saveManager(new MemoryStorage(), cfg).exportText(mutated(make, mutate), { writerId: 'seed', writerGeneration: 1 });
      storage.put(SAVE_KEYS.slotB, JSON.stringify({ ...JSON.parse(bad), seq: 99 }));
      const game = makeTab({ storage, locks: new MockLockManager(), config: cfg, tabId: 'g' });
      await game.start();
      expect(game.status().mode).toBe('writer');
      expect(game.status().notices).toContain('backup-slot-used');
      expect(game.getState()).toEqual(good);
    }
  });

  it('两槽均非法（嵌套错误／坏校验和）：进入恢复模式；导入同样被拒', async () => {
    const storage = new MemoryStorage();
    const make = stateWithActiveOrder;
    const bad = exportOf(mutated(make, (s) => (firstOrder(s).templateId = 'tpl_ghost')));
    storage.put(SAVE_KEYS.slotA, bad);
    storage.put(SAVE_KEYS.slotB, JSON.stringify({ ...JSON.parse(exportOf(make())), checksum: 'deadbeef' }));
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('recovery');
    expect(game.getState()).toBeNull();
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(bad);
    expect(game.importSave(bad)).toMatchObject({ ok: false });
    expect(game.status().mode).toBe('recovery');
  });
});

describe('P1-1 reconcile 不重入、不认领', () => {
  /** 每次写存档槽后紧随的那次回读抛错；普通加载正常。 */
  function flakyReadback(storage: MemoryStorage): void {
    let armed: string | null = null;
    storage.onWrite = (key) => {
      if (SLOTS.includes(key)) armed = key;
      return 'ok';
    };
    storage.onRead = (key, value) => {
      if (armed === key) {
        armed = null;
        throw new Error('readback failed');
      }
      return value;
    };
  }

  it('加载成功、回读抛错：不栈溢出，代次不随核对增长', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder(), { writerId: 'old', writerGeneration: 3 });
    flakyReadback(storage);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('writer');
    expect(game.writer).toEqual({ writerId: 'g', writerGeneration: 4 });
    for (let i = 1; i <= 20; i++) {
      expect(game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: i })).toMatchObject({ ok: false, reason: 'E_PERSIST_UNKNOWN' });
      expect(game.status().mode).toBe('writer');
      expect(game.getState()!.machine.bets.apple).toBe(i);
    }
    expect(game.writer!.writerGeneration).toBe(4);
    expect(maxGen(storage)).toBe(4);
    storage.onRead = null;
    expect(game.getState()).toEqual(stored(storage));
  });

  it('pendingSpin 补发回读抛错：核对后补发完成，只发一次', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, JSON.stringify(fixtureV1));
    const saved = stored(storage);
    flakyReadback(storage);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('writer');
    const s = game.getState()!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.rng).toEqual(saved.rng);
    expect(s.processedCommands.filter((p) => p.type === 'CompleteSpin' && p.resultRef === saved.machine.pendingSpin!.spinId)).toHaveLength(1);
    expect(game.writer!.writerGeneration).toBe(2);
  });

  it('核对时发现更高代次：转只读，不覆盖', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    seedStorage(storage, newState(), { writerId: 'other', writerGeneration: 9 });
    const slots = SLOTS.map((k) => storage.peek(k));
    game.reconcile();
    expect(game.status()).toMatchObject({ mode: 'readonly', readonlyReason: 'stale-writer' });
    expect(SLOTS.map((k) => storage.peek(k))).toEqual(slots);
  });
});

describe('P1-3 坏槽下新开／导入后清理另一槽', () => {
  async function reloadNotices(storage: MemoryStorage, game: Game): Promise<string[]> {
    game.close();
    await settle();
    const again = makeTab({ storage, locks: new MockLockManager(), tabId: 'again' });
    await again.start();
    expect(again.status().mode).toBe('writer');
    return again.status().notices;
  }

  it('两槽坏后新开：重载不误报备份槽恢复；损坏原文证据仍在', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, 'broken-a');
    storage.put(SAVE_KEYS.slotB, 'broken-b');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    const corruptKey = game.status().corruptBackupKey!;
    const r = game.startNewGame({ confirmed: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.backup.text).toContain('broken-b');
    expect(storage.peek(corruptKey)).toContain('broken-b');
    expect(await reloadNotices(storage, game)).not.toContain('backup-slot-used');
  });

  it('两槽坏后导入：重载不误报', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, 'broken-a');
    storage.put(SAVE_KEYS.slotB, 'broken-b');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    const s = stateWithActiveOrder();
    expect(game.importSave(exportOf(s)).ok).toBe(true);
    expect(await reloadNotices(storage, game)).not.toContain('backup-slot-used');
    expect(stored(storage)).toEqual(s);
  });

  it('单槽坏后导入：重载不误报；有效旧槽不受影响', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, newState());
    storage.put(SAVE_KEYS.slotB, 'torn');
    const game = await writerTab(storage);
    expect(game.status().notices).toContain('backup-slot-used');
    expect(game.importSave(exportOf(stateWithActiveOrder())).ok).toBe(true);
    expect(await reloadNotices(storage, game)).not.toContain('backup-slot-used');
  });

  it('原文无任何备份时不删除坏槽', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, 'broken-a');
    storage.put(SAVE_KEYS.slotB, 'broken-b');
    storage.onWrite = (key) => (key.startsWith(SAVE_KEYS.corruptPrefix) || key.startsWith(SAVE_KEYS.backupPrefix) ? 'fail' : 'ok');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().corruptBackupKey).toBeNull();
    expect(game.startNewGame({ confirmed: true }).ok).toBe(true);
    expect(storage.peek(SAVE_KEYS.slotB)).toBe('broken-b');
  });
});

describe('AC-048 伪造与重复命令（应用层）', () => {
  const assets = (s: GameState) => ({ wallet: s.wallet, inventory: s.inventory, rng: s.rng, machine: s.machine, orders: s.orders, boxes: s.boxes });

  it('开奖逻辑段（pendingSpin）伪造命令被拒：原因可见并记录，资产与 RNG 不变', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    game.dispatch({ type: 'InsertCoins', amountMinor: 200 });
    expect(game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
    const before = assets(game.getState()!);
    const orderId = game.getState()!.orders.active[0]!;
    const forged = [
      { type: 'StartSpin' },
      // #120 投退币与升级同样在开奖逻辑段被白名单拒绝。
      { type: 'InsertCoins', amountMinor: 100 },
      { type: 'WithdrawCoins' },
      { type: 'SetBet', symbolId: 'apple', amount: 9 },
      { type: 'SellFruit', fruitId: 'apple', qty: 1 },
      { type: 'BuyBox', boxTypeId: 'scrap' },
      { type: 'DeliverOrder', orderId },
      { type: 'CancelOrder', orderId },
      { type: 'ClaimRecovery' },
    ] as const;
    for (const body of forged) {
      const r = game.dispatch(body);
      expect(r).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN', recorded: true });
      expect(game.getState()!.processedCommands.at(-1)).toMatchObject({ type: body.type, resultCode: 'rejected', rejectReason: 'E_PENDING_SPIN' });
    }
    expect(assets(game.getState()!)).toEqual(before);
    expect(stored(storage)).toEqual(game.getState());
  });

  it('搜箱期伪造命令被拒：E_BOX_ACTIVE，资产不变；伪造入库不重复入库', async () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
    const storage = new MemoryStorage();
    seedStorage(storage, newState(cfg)); // 显式历史经营资格；新档开台准备另验。
    const game = makeTab({ storage, locks: new MockLockManager(), config: cfg, tabId: 'g' });
    await game.start();
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    expect(game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' }).ok).toBe(true);
    const before = assets(game.getState()!);
    const boxId = game.getState()!.boxes!.boxId;
    for (const body of [{ type: 'StartSpin' }, { type: 'BuyBox', boxTypeId: 'scrap' }, { type: 'ClaimRecovery' }, { type: 'CollectBox', boxId }] as const) {
      expect(game.dispatch(body)).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE', recorded: true });
      expect(game.getState()!.processedCommands.at(-1)).toMatchObject({ rejectReason: 'E_BOX_ACTIVE' });
    }
    expect(assets(game.getState()!)).toEqual(before);
  });

  it('同 ID 同参重放、同 ID 异参、旧序号：均不重新执行；刷新后重放仍返回原结果', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, newState()); // 显式历史经营资格
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    game.dispatch({ type: 'InsertCoins', amountMinor: 100 });
    const meta = game.nextMeta()!;
    const spin = { type: 'StartSpin', meta } as const;
    expect(game.dispatchCommand(spin).ok).toBe(true);
    const after = game.getState()!;
    expect(game.dispatchCommand(spin)).toMatchObject({ ok: true, replayed: true });
    expect(game.dispatchCommand({ type: 'SetBet', symbolId: 'apple', amount: 2, meta } as never)).toMatchObject({ ok: false, reason: 'E_COMMAND_ID_CONFLICT' });
    expect(game.dispatchCommand({ type: 'Noop', meta: { ...meta, seq: 1 } })).toMatchObject({ ok: false });
    expect(game.getState()).toBe(after);
    game.close();
    await settle();
    const again = await writerTab(storage, 'tab-2');
    const s = again.getState()!;
    expect(again.dispatchCommand(spin)).toMatchObject({ ok: true, replayed: true });
    expect(again.getState()!.wallet).toEqual(s.wallet);
    expect(again.getState()!.rng).toEqual(s.rng);
  });
});
