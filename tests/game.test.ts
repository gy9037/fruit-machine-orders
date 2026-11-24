// L4／L5 应用层：会话级单写者、接管、只读降级、恢复补发、离线／隐藏计时、保存时机与失败模式
// （AC-026—AC-029、AC-043、AC-044、AC-046、AC-047、AC-051；06-tech §6、§8）。
import { describe, expect, it } from 'vitest';
import type { Game } from '../src/app/game';
import { tickPersistPolicy } from '../src/app/game';
import { checkInvariants } from '../src/domain';
import type { GameState } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import type { SaveEnvelope } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { newState, sampleConfig } from './helpers';
import { publicOrderDriver as driver, fixedBox } from './t4-helpers';
import { ChannelHub, MockLockManager, makeTab, saveManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();

function latestEnv(storage: MemoryStorage): SaveEnvelope {
  const envs = [SAVE_KEYS.slotA, SAVE_KEYS.slotB].flatMap((k) => (storage.peek(k) ? [JSON.parse(storage.peek(k)!) as SaveEnvelope] : []));
  return envs.reduce((a, b) => (b.seq > a.seq ? b : a));
}

function stored(storage: MemoryStorage): GameState {
  const loaded = saveManager(storage).load();
  if (loaded.kind !== 'ok') throw new Error(loaded.kind);
  return loaded.state;
}

/** 以 250ms 帧推进 ms（可见、单调时钟从 t0 开始）；返回结束时刻。 */
function run(game: Game, t0: number, ms: number, step = 250): number {
  let t = t0;
  game.frame(t, true);
  for (let left = ms; left > 0; left -= step) {
    t += Math.min(step, left);
    game.frame(t, true);
  }
  return t;
}

function stateWithActiveOrder(): GameState {
  const d = driver(config);
  d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
  return d.s();
}

const remainingOf = (s: GameState | null): number => {
  const id = s!.orders.active[0]!;
  return s!.orders.byId[id]!.remainingMs!;
};

async function writerTab(storage = new MemoryStorage(), locks = new MockLockManager(), hub?: ChannelHub, tabId = 'tab-1'): Promise<Game> {
  const game = makeTab({ storage, locks, ...(hub ? { hub } : {}), tabId });
  await game.start();
  expect(game.status().mode).toBe('writer');
  return game;
}

describe('启动与新档', () => {
  it('空存储：取得写者锁，新档立即写入槽 A（代次 1）', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    expect(game.writer).toEqual({ writerId: 'tab-1', writerGeneration: 1 });
    expect(latestEnv(storage)).toMatchObject({ seq: 1, writerId: 'tab-1', writerGeneration: 1 });
    expect(stored(storage)).toEqual(game.getState());
  });

  it('已有存档：加载后以新代次认领', async () => {
    const storage = new MemoryStorage();
    const s = stateWithActiveOrder();
    seedStorage(storage, s, { writerId: 'old', writerGeneration: 4 });
    const game = await writerTab(storage);
    expect(game.getState()).toEqual(s);
    expect(game.writer?.writerGeneration).toBe(5);
    expect(latestEnv(storage)).toMatchObject({ writerId: 'tab-1', writerGeneration: 5 });
  });
});

describe('AC-051 会话级 Web Locks 单写者', () => {
  it('同时启动两标签：只有一个写者，另一个只读且不 Tick、不提交', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'a' });
    const b = makeTab({ storage, locks, tabId: 'b' });
    await Promise.all([a.start(), b.start()]);
    const modes = [a.status().mode, b.status().mode].sort();
    expect(modes).toEqual(['readonly', 'writer']);
    const reader = a.status().mode === 'readonly' ? a : b;
    expect(reader.status().readonlyReason).toBe('other-tab');
    const before = reader.getState();
    run(reader, 0, 5000);
    expect(reader.getState()).toBe(before);
    expect(reader.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 })).toMatchObject({ ok: false, reason: 'E_READ_ONLY' });
    expect(reader.dispatch({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_READ_ONLY' });
  });

  it('写者连续保存后仍持有锁（不是每笔保存释放）', async () => {
    const locks = new MockLockManager();
    const game = await writerTab(new MemoryStorage(), locks);
    for (let i = 1; i <= 5; i++) expect(game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: i }).ok).toBe(true);
    await settle();
    expect(locks.isHeld()).toBe(true);
    expect(locks.requests).toBe(1);
  });

  it('接管：写者保存并释放、转只读；请求方重载最新双槽、取新代次再写', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const hub = new ChannelHub();
    const a = await writerTab(storage, locks, hub, 'a');
    const b = makeTab({ storage, locks, hub, tabId: 'b' });
    await b.start();
    expect(b.status().mode).toBe('readonly');
    expect(a.dispatch({ type: 'SetBet', symbolId: 'star', amount: 7 }).ok).toBe(true);
    // 写者有未保存的计时进度，交接时先保存。
    run(a, 0, 1000);
    const aState = a.getState();

    expect(await b.requestTakeover()).toBe('acquired');
    expect(a.status()).toMatchObject({ mode: 'readonly', readonlyReason: 'handed-over' });
    expect(b.status().mode).toBe('writer');
    expect(b.getState()).toEqual(aState);
    expect(b.writer!.writerGeneration).toBeGreaterThan(1);
    expect(b.dispatch({ type: 'SetBet', symbolId: 'star', amount: 8 }).ok).toBe(true);
    expect(a.dispatch({ type: 'SetBet', symbolId: 'star', amount: 9 })).toMatchObject({ ok: false, reason: 'E_READ_ONLY' });
    expect(stored(storage).machine.bets.star).toBe(8);
  });

  it('旧页失权后恢复提交被拒：不覆盖新写者资产、不复制物品', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const a = await writerTab(storage, locks, undefined, 'a');
    // a 所在进程卡死，浏览器回收锁；b 直接取得锁并认领存档。
    locks.crash();
    const b = makeTab({ storage, locks, tabId: 'b' });
    await b.start();
    expect(b.status().mode).toBe('writer');
    b.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 3 });
    const snapshot = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    const aBefore = a.getState();
    // a 恢复后仍以为自己是写者，尝试提交：代次落后被拒并转只读。
    expect(a.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 9 })).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(a.status()).toMatchObject({ mode: 'readonly', readonlyReason: 'stale-writer' });
    expect(a.getState()).toBe(aBefore);
    expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(snapshot);
    expect(a.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 9 })).toMatchObject({ reason: 'E_READ_ONLY' });
  });

  it('写者无响应：请求方保持只读，不强抢', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const hub = new ChannelHub();
    const a = await writerTab(storage, locks, hub, 'a');
    const b = makeTab({ storage, locks, hub, tabId: 'b' });
    await b.start();
    hub.paused = true;
    expect(await b.requestTakeover()).toBe('no-response');
    expect(b.status().mode).toBe('readonly');
    expect(a.status().mode).toBe('writer');
    expect(locks.isHeld()).toBe(true);
  });

  it('写者保存失败时拒绝交接', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const hub = new ChannelHub();
    const a = await writerTab(storage, locks, hub, 'a');
    const b = makeTab({ storage, locks, hub, tabId: 'b' });
    await b.start();
    run(a, 0, 1000);
    storage.failWrites = true;
    expect(await b.requestTakeover()).toBe('declined');
    expect(b.status().mode).toBe('readonly');
    expect(a.status().mode).toBe('save-failed');
  });

  it('写者关闭后，只读页可直接取得锁并重载', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const a = await writerTab(storage, locks, undefined, 'a');
    const b = makeTab({ storage, locks, tabId: 'b' });
    await b.start();
    expect(a.dispatch({ type: 'SetBet', symbolId: 'bell', amount: 2 }).ok).toBe(true);
    a.close();
    await settle();
    expect(await b.requestTakeover()).toBe('acquired');
    expect(b.getState()?.machine.bets.bell).toBe(2);
  });

  it('不支持 Web Locks：所有标签只读，不写存储，接管返回 unsupported', async () => {
    const storage = new MemoryStorage();
    const tabs = ['a', 'b', 'c'].map((tabId) => makeTab({ storage, locks: null, tabId }));
    await Promise.all(tabs.map((t) => t.start()));
    for (const t of tabs) {
      expect(t.status()).toMatchObject({ mode: 'readonly', readonlyReason: 'no-web-locks' });
      expect(t.dispatch({ type: 'Noop' })).toMatchObject({ reason: 'E_READ_ONLY' });
      expect(await t.requestTakeover()).toBe('unsupported');
      expect(t.importSave('{}')).toMatchObject({ ok: false });
    }
    expect(storage.keys()).toEqual([]);
  });

  it('只读页 refresh 读取写者的最新进度', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const a = await writerTab(storage, locks, undefined, 'a');
    const b = makeTab({ storage, locks, tabId: 'b' });
    await b.start();
    expect(a.dispatch({ type: 'SetBet', symbolId: 'seven', amount: 5 }).ok).toBe(true);
    expect(b.getState()?.machine.bets.seven).toBe(0);
    b.refresh();
    expect(b.getState()?.machine.bets.seven).toBe(5);
    expect(b.status().mode).toBe('readonly');
  });
});

describe('AC-044 pendingSpin 恢复', () => {
  it('加载带 pendingSpin 的存档：按快照补发一次，不重抽、不二次扣款；再刷新不重复', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, JSON.stringify(fixtureV1));
    const saved = stored(storage);
    const pending = saved.machine.pendingSpin!;
    expect(pending).not.toBeNull();

    const game = await writerTab(storage);
    const s = game.getState()!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.machine.lastSpin?.spinId).toBe(pending.spinId);
    expect(s.wallet).toEqual(saved.wallet);
    expect(s.rng).toEqual(saved.rng);
    for (const [fruit, qty] of Object.entries(pending.fruitGrant)) expect(s.inventory.fruits[fruit]).toBe((saved.inventory.fruits[fruit] ?? 0) + qty);
    expect(s.processedCommands.at(-1)).toMatchObject({ type: 'CompleteSpin', seq: saved.lastCommandSeq + 1, resultCode: 'ok', resultRef: pending.spinId });
    expect(stored(storage)).toEqual(s);
    expect(checkInvariants(s, config)).toEqual([]);

    game.close();
    await settle();
    const again = await writerTab(storage, new MockLockManager(), undefined, 'tab-2');
    expect(again.getState()).toEqual(s);
  });

  it('只读页不补发（等待写者）', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, JSON.stringify(fixtureV1));
    const tab = makeTab({ storage, locks: null, tabId: 'r' });
    await tab.start();
    expect(tab.getState()?.machine.pendingSpin).not.toBeNull();
  });
});

describe('搜箱会话恢复', () => {
  it('揭晓中刷新：保持阶段与进度，Tick 继续，整箱入库立即保存', async () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.advance(1500);
    const mid = d.s();
    expect(mid.boxes).toMatchObject({ status: 'revealing', revealIndex: 0, revealElapsedMs: 500 });
    const storage = new MemoryStorage();
    seedStorage(storage, mid, undefined, cfg);
    const game = makeTab({ storage, locks: new MockLockManager(), config: cfg, tabId: 'g' });
    await game.start();
    expect(game.getState()?.boxes).toEqual(mid.boxes);
    run(game, 0, 500);
    expect(game.getState()?.boxes).toMatchObject({ revealIndex: 1, revealElapsedMs: 0 });
    expect(stored(storage).boxes).toMatchObject({ revealIndex: 1 });
    run(game, 10_000, 1000);
    expect(game.getState()?.boxes).toBeNull();
    expect(stored(storage).boxes).toBeNull();
    expect(Object.values(stored(storage).inventory.items).every((it) => it.location === 'warehouse')).toBe(true);
  });

  it('入场阶段刷新同样保持', async () => {
    const d = driver(config);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.advance(500);
    const storage = new MemoryStorage();
    seedStorage(storage, d.s());
    const game = await writerTab(storage);
    expect(game.getState()?.boxes?.status).toBe('opening');
    expect(game.getState()?.timers.boxOpenElapsedMs).toBe(500);
  });
});

describe('AC-026—AC-029 离线、隐藏与多上下文计时', () => {
  it('AC-026 关闭后重开：剩余时间等于保存快照；继续只减有效小段', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const a = await writerTab(storage);
    const t = run(a, 0, 10_000);
    a.pageHide();
    a.close();
    const savedRemaining = remainingOf(stored(storage));
    expect(savedRemaining).toBe(remainingOf(a.getState()));
    await settle();
    // 关页期间墙钟／单调钟过了很久；新页首帧只建立基点。
    const b = await writerTab(storage, new MockLockManager(), undefined, 'b');
    b.frame(t + 3_600_000, true);
    expect(remainingOf(b.getState())).toBe(savedRemaining);
    b.frame(t + 3_600_250, true);
    expect(remainingOf(b.getState())).toBe(savedRemaining - 250);
  });

  it('AC-027 隐藏期间不推进；返回后重建基点；大间隔按 MAX_TICK_MS 截断', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    let t = run(game, 0, 1000);
    const r0 = remainingOf(game.getState());
    game.setVisible(false);
    for (let i = 0; i < 100; i++) game.frame((t += 1000), false);
    expect(remainingOf(game.getState())).toBe(r0);
    game.setVisible(true);
    game.frame((t += 50_000), true);
    expect(remainingOf(game.getState())).toBe(r0);
    // 可见状态下的系统睡眠／断点：一次 30 秒间隔只计 1 秒。
    game.frame((t += 30_000), true);
    expect(remainingOf(game.getState())).toBe(r0 - 1000);
  });

  it('AC-028 搜箱／揭晓期间履约剩余不变，入库后恢复推进', async () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
    const d = driver(cfg);
    d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
    const storage = new MemoryStorage();
    seedStorage(storage, d.s(), undefined, cfg);
    const game = makeTab({ storage, locks: new MockLockManager(), config: cfg, tabId: 'g' });
    await game.start();
    const r0 = remainingOf(game.getState());
    game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' });
    let t = run(game, 0, 2_000);
    expect(game.getState()?.boxes).not.toBeNull();
    expect(remainingOf(game.getState())).toBe(r0);
    t = run(game, t, 2_000);
    expect(game.getState()?.boxes).toBeNull();
    expect(remainingOf(game.getState())).toBe(r0 - 1000);
  });

  it('AC-029 开奖动画（pendingSpin）期间订单照常推进；离线暂停', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    const r0 = remainingOf(game.getState());
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    game.dispatch({ type: 'InsertCoins', amountMinor: 100 });
    game.dispatch({ type: 'StartSpin' });
    expect(game.getState()?.machine.pendingSpin).not.toBeNull();
    const t = run(game, 0, 2000);
    expect(remainingOf(game.getState())).toBe(r0 - 2000);
    game.frame(t + 2000, false);
    expect(remainingOf(game.getState())).toBe(r0 - 2000);
  });
});

describe('保存时机', () => {
  it('Tick 推进不立即保存，每 5 秒有效时间保存一次', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    const seq0 = latestEnv(storage).seq;
    run(game, 0, 4000);
    expect(latestEnv(storage).seq).toBe(seq0);
    run(game, 4000, 1000);
    expect(latestEnv(storage).seq).toBe(seq0 + 1);
    expect(stored(storage)).toEqual(game.getState());
  });

  it('玩家命令成功后立即保存（含规则拒绝记录）', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    const seq0 = latestEnv(storage).seq;
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    expect(latestEnv(storage).seq).toBe(seq0 + 1);
    expect(game.dispatch({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' });
    expect(latestEnv(storage).seq).toBe(seq0 + 2);
    expect(stored(storage)).toEqual(game.getState());
  });

  it('订单超时、补单、开箱阶段与入库的 Tick 立即保存', () => {
    const tick = { type: 'Tick', meta: { sessionId: 's', seq: 1 }, deltaMs: 250, online: true } as const;
    expect(tickPersistPolicy(tick, [])).toBe('defer');
    for (const type of ['OrderExpired', 'OrderOffered', 'RefillTicked', 'BoxOpened', 'BoxItemRevealed', 'BoxCompleted'] as const) {
      expect(tickPersistPolicy(tick, [{ type } as never])).toBe('now');
    }
    expect(tickPersistPolicy({ type: 'Noop', meta: tick.meta }, [])).toBe('now');
  });

  it('订单超时立即落盘', async () => {
    const s = stateWithActiveOrder();
    const id = s.orders.active[0]!;
    const nearly: GameState = { ...s, orders: { ...s.orders, byId: { ...s.orders.byId, [id]: { ...s.orders.byId[id]!, remainingMs: 500 } } } };
    const storage = new MemoryStorage();
    seedStorage(storage, nearly);
    const game = await writerTab(storage);
    run(game, 0, 750);
    expect(stored(storage).orders.byId[id]?.status).toBe('expired');
  });

  it('隐藏与 pagehide 尽力保存', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    run(game, 0, 1000);
    game.setVisible(false);
    expect(stored(storage)).toEqual(game.getState());
    game.setVisible(true);
    run(game, 10_000, 1000);
    game.pageHide();
    expect(stored(storage)).toEqual(game.getState());
  });
});

describe('AC-047 保存失败与结果未知（应用层）', () => {
  it('目标槽写入失败：保留旧状态、报保存失败、禁止经济操作与计时；重试成功后继续，不重复扣款', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, newState()); // 显式历史经营资格
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 2 });
    // #120：先投 2 币换 2 分；开奖只从机台扣分，钱包在投币时已扣。
    game.dispatch({ type: 'InsertCoins', amountMinor: 200 });
    const before = game.getState()!;
    expect(before.machine.credit?.value).toEqual({ num: 200, den: 1 });
    storage.failWrites = true;
    expect(game.dispatch({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(game.getState()).toBe(before);
    expect(game.status().mode).toBe('save-failed');
    expect(game.status().lastError).toContain('保存失败');
    expect(game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' })).toMatchObject({ reason: 'E_SAVE_FAILED' });
    run(game, 0, 3000);
    expect(game.getState()).toBe(before);
    expect(game.retrySave().mode).toBe('save-failed');
    storage.failWrites = false;
    expect(game.retrySave().mode).toBe('writer');
    expect(game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
    expect(game.getState()!.wallet.cash).toBe(before.wallet.cash);
    expect(game.getState()!.machine.credit?.value).toEqual({ num: 0, den: 1 });
    expect(stored(storage).machine.credit?.value).toEqual({ num: 0, den: 1 });
    expect(stored(storage).wallet.cash).toBe(before.wallet.cash);
  });

  it('head 写入失败不回滚：命令成功并给出警告', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    storage.onWrite = (key) => (key === SAVE_KEYS.head ? 'fail' : 'ok');
    expect(game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 2 }).ok).toBe(true);
    expect(game.status()).toMatchObject({ mode: 'writer' });
    expect(game.status().headWarning).toBeTruthy();
    expect(stored(storage).machine.bets.apple).toBe(2);
  });

  it('结果未知：进入只读核对；读双槽后采纳已提交结果，同 ID 重试返回原结果不重复执行', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, newState()); // 显式历史经营资格
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    game.dispatch({ type: 'InsertCoins', amountMinor: 100 });
    const cash0 = game.getState()!.wallet.cash;
    const nextSaveSeq = latestEnv(storage).seq + 1;
    let blocked = true;
    storage.onRead = (key, value) => {
      if (blocked && value !== null && key !== SAVE_KEYS.head && JSON.parse(value).seq >= nextSaveSeq) throw new Error('read blocked');
      return value;
    };
    const meta = game.nextMeta()!;
    expect(game.dispatchCommand({ type: 'StartSpin', meta })).toMatchObject({ ok: false, reason: 'E_PERSIST_UNKNOWN' });
    expect(game.status().mode).toBe('verify');
    expect(game.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 1 })).toMatchObject({ reason: 'E_VERIFYING' });
    blocked = false;
    expect(game.reconcile().mode).toBe('writer');
    // 写入实际已落盘：采纳机台扣分与 pendingSpin，并按快照完成开奖。
    const s = game.getState()!;
    expect(s.wallet.cash).toBe(cash0);
    expect(s.machine.credit?.value).toEqual({ num: 0, den: 1 });
    expect(s.machine.pendingSpin).toBeNull();
    expect(game.dispatchCommand({ type: 'StartSpin', meta })).toMatchObject({ ok: true, replayed: true });
    expect(game.getState()!.machine.credit?.value).toEqual({ num: 0, den: 1 });
    expect(game.getState()!.wallet.cash).toBe(cash0);
  });

  it('隐藏时保存失败：不阻塞，下次显示时状态里有失败', async () => {
    const storage = new MemoryStorage();
    seedStorage(storage, stateWithActiveOrder());
    const game = await writerTab(storage);
    run(game, 0, 1000);
    storage.failWrites = true;
    game.setVisible(false);
    game.setVisible(true);
    expect(game.status()).toMatchObject({ mode: 'save-failed' });
    expect(game.status().lastError).toBeTruthy();
  });
});

describe('AC-046 恢复界面、导出与导入', () => {
  it('两槽坏：恢复模式，不自动新开；可导出原文；确认后新开且原文备份仍在', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, 'broken-a');
    storage.put(SAVE_KEYS.slotB, 'broken-b');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('recovery');
    expect(game.getState()).toBeNull();
    expect(game.dispatch({ type: 'Noop' })).toMatchObject({ reason: 'E_NO_GAME' });
    expect(storage.peek(SAVE_KEYS.slotA)).toBe('broken-a');
    expect(game.exportRaw()).toContain('broken-b');
    const corruptKey = game.status().corruptBackupKey!;
    expect(storage.peek(corruptKey)).toContain('broken-a');
    expect(game.startNewGame({ confirmed: false } as unknown as { confirmed: true })).toMatchObject({ ok: false });
    const r = game.startNewGame({ confirmed: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.backup.text).toContain('broken-a');
    expect(game.status().mode).toBe('writer');
    expect(storage.peek(corruptKey)).toContain('broken-a');
  });

  it('恢复模式可导入有效存档', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, 'broken');
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    const s = stateWithActiveOrder();
    const text = saveManager(new MemoryStorage()).exportText(s, { writerId: 'x', writerGeneration: 1 });
    expect(game.importSave(text)).toMatchObject({ ok: true });
    expect(game.getState()).toEqual(s);
    expect(stored(storage)).toEqual(s);
  });

  it('高版本存档：拒载、不覆盖、不允许导入／新开', async () => {
    const storage = new MemoryStorage();
    const env = { ...fixtureV1, schemaVersion: 99 };
    storage.put(SAVE_KEYS.slotA, JSON.stringify(env));
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('too-new');
    expect(game.importSave(JSON.stringify(fixtureV1))).toMatchObject({ ok: false });
    expect(game.startNewGame({ confirmed: true })).toMatchObject({ ok: false });
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(JSON.stringify(env));
  });

  it('单槽恢复：状态提示可能损失最近一次保存', async () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), { writerId: 'x', writerGeneration: 1 });
    sm.save(stateWithActiveOrder(), { writerId: 'x', writerGeneration: 1 });
    storage.put(SAVE_KEYS.slotB, 'torn');
    const game = await writerTab(storage);
    expect(game.status().notices).toContain('backup-slot-used');
    expect(game.getState()?.orders.active).toEqual([]);
  });

  it('导出→继续游玩→导入：回到导出时状态；导入前备份当前档', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 3 });
    const exported = game.exportSave()!;
    const atExport = game.getState();
    expect(JSON.parse(exported)).toMatchObject({ format: 'fmo-save', configId: config.key });
    expect(JSON.parse(JSON.parse(exported).payload).flags).toEqual(atExport!.flags);
    game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 9 });
    const current = storage.peek(SAVE_KEYS.slotA)! + storage.peek(SAVE_KEYS.slotB)!;
    const r = game.importSave(exported);
    expect(r.ok).toBe(true);
    if (r.ok) expect(current).toContain(JSON.parse(r.backup.text).slotA ?? '');
    expect(game.getState()).toEqual(atExport);
    expect(stored(storage)).toEqual(atExport);
    expect(storage.keys().some((k) => k.startsWith(SAVE_KEYS.backupPrefix))).toBe(true);
  });

  it('导入失败（坏校验和／错误配置）不覆盖、不改内存', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    const before = game.getState();
    const slots = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    const bad = { ...fixtureV1, checksum: 'deadbeef' };
    expect(game.importSave(JSON.stringify(bad))).toMatchObject({ ok: false });
    expect(game.importSave('not json')).toMatchObject({ ok: false });
    expect(game.importSave(JSON.stringify({ ...fixtureV1, configId: 'other@1' }))).toMatchObject({ ok: false });
    expect(game.getState()).toBe(before);
    expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(slots);
  });

  it('导入含 pendingSpin 的存档：补发一次，不当作新奖励重复发', async () => {
    const storage = new MemoryStorage();
    const game = await writerTab(storage);
    const r = game.importSave(JSON.stringify(fixtureV1));
    expect(r.ok).toBe(true);
    const s = game.getState()!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.sessionId).toBe('fixture-session');
    const spins = s.processedCommands.filter((p) => p.type === 'CompleteSpin');
    expect(spins.at(-1)?.resultRef).toBe(s.machine.lastSpin?.spinId);
  });
});

describe('只读页不写存储', () => {
  it('只读页加载坏槽时不写 corrupt 备份；写者才备份', async () => {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    sm.save(newState(), { writerId: 'x', writerGeneration: 1 });
    sm.save(newState(), { writerId: 'x', writerGeneration: 1 });
    storage.put(SAVE_KEYS.slotB, 'torn');
    const writes = storage.writes;
    const reader = makeTab({ storage, locks: null, tabId: 'r' });
    await reader.start();
    expect(reader.status()).toMatchObject({ mode: 'readonly', notices: ['backup-slot-used'], corruptBackupKey: null });
    expect(storage.writes).toBe(writes);
    const writer = await writerTab(storage);
    expect(writer.status().corruptBackupKey).toMatch(/^fmo:v1:corrupt:/);
  });

  it('存储不可读：进入 verify，不新开、不写', async () => {
    const storage = new MemoryStorage();
    storage.onRead = () => {
      throw new Error('SecurityError');
    };
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'g' });
    await game.start();
    expect(game.status().mode).toBe('verify');
    expect(game.getState()).toBeNull();
    expect(storage.writes).toBe(0);
  });
});
