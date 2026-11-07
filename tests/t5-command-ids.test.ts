// T5 返工 2 回归：合法新命令先结清帧间时间（P1-01）、内部计时推进不占用玩家命令序号（P1-R01）。
import { describe, expect, it } from 'vitest';
import type { Game } from '../src/app/game';
import { checkInvariants } from '../src/domain';
import type { CommandMeta, GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';
import { publicOrderDriver as driver } from './t4-helpers';
import { MockLockManager, makeTab, saveManager, seedStorage } from './t5-helpers';

const config = sampleConfig();

function stored(storage: MemoryStorage): GameState {
  const loaded = saveManager(storage).load({ writeBackups: false });
  if (loaded.kind !== 'ok') throw new Error(loaded.kind);
  return loaded.state;
}

/** 一张剩余 100ms、可立即交付（库存够）的进行中订单。 */
function nearDeadline(): { state: GameState; orderId: string } {
  const d = driver(config);
  d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
  const s = d.s();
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
  const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'tab-1', now: () => clock.t });
  await game.start();
  expect(game.status().mode).toBe('writer');
  game.frame(0, true);
  return { game, storage, orderId, clock };
}

/** 外部按 lastCommandSeq + 1 构造的新 ID（不经 nextMeta，因此不在分配时结清）。 */
function nextSeqMeta(game: Game): CommandMeta {
  const s = game.getState()!;
  return { sessionId: s.sessionId, seq: s.lastCommandSeq + 1 };
}

const status = (game: Game, orderId: string): string => game.getState()!.orders.byId[orderId]!.status;

describe('P1-01 lastCommandSeq + 1 的新命令先结清帧间时间', () => {
  it('剩余 100ms，150ms 后交付：先到期，交付被拒并记录', async () => {
    const { game, storage, orderId, clock } = await setup();
    clock.t = 150;
    const cmd = { type: 'DeliverOrder', orderId, meta: nextSeqMeta(game) } as const;
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', recorded: true });
    expect(status(game, orderId)).toBe('expired');
    expect(stored(storage).orders.byId[orderId]!.status).toBe('expired');
    expect(game.getState()!.lastCommandSeq).toBe(cmd.meta.seq);
    // 同 ID 重放：不再结清、原样返回。
    clock.t = 400;
    const play = game.getState()!.timers.activePlayMs;
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', replayed: true });
    expect(game.getState()!.timers.activePlayMs).toBe(play);
  });

  it('恰在截止点交付失败', async () => {
    const { game, orderId, clock } = await setup();
    clock.t = 100;
    expect(game.dispatchCommand({ type: 'DeliverOrder', orderId, meta: nextSeqMeta(game) })).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE' });
    expect(status(game, orderId)).toBe('expired');
  });

  it('提前 1ms 交付成功，且结清计入 99ms', async () => {
    const { game, storage, orderId, clock } = await setup();
    const play = game.getState()!.timers.activePlayMs;
    clock.t = 99;
    expect(game.dispatchCommand({ type: 'DeliverOrder', orderId, meta: nextSeqMeta(game) }).ok).toBe(true);
    expect(status(game, orderId)).toBe('delivered');
    expect(game.getState()!.timers.activePlayMs).toBe(play + 99);
    expect(stored(storage)).toEqual(game.getState());
  });
});

describe('P1-R01 nextMeta 预分配的命令跨帧仍有效', () => {
  it('t=0 nextMeta，t=50 正常帧，t=75 交付成功；同 ID 重试原样返回', async () => {
    const { game, storage, orderId, clock } = await setup();
    const meta = game.nextMeta()!;
    clock.t = 50;
    game.frame(50, true);
    expect(game.getState()!.orders.byId[orderId]!.remainingMs).toBe(50);
    clock.t = 75;
    const cmd = { type: 'DeliverOrder', orderId, meta } as const;
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: false });
    expect(status(game, orderId)).toBe('delivered');
    const after = game.getState();
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(game.getState()).toBe(after);
    expect(stored(storage)).toEqual(after);
  });

  it('跨多帧后截止前提交成功', async () => {
    const { game, orderId, clock } = await setup();
    const meta = game.nextMeta()!;
    for (const t of [20, 40, 60, 80]) {
      clock.t = t;
      game.frame(t, true);
    }
    clock.t = 99;
    expect(game.dispatchCommand({ type: 'DeliverOrder', orderId, meta })).toMatchObject({ ok: true });
    expect(status(game, orderId)).toBe('delivered');
  });

  it('跨多帧后恰在截止点提交：到期优先，按规则拒绝并记录；重试返回同一拒绝', async () => {
    const { game, orderId, clock } = await setup();
    const meta = game.nextMeta()!;
    for (const t of [30, 60, 90]) {
      clock.t = t;
      game.frame(t, true);
    }
    clock.t = 100;
    const cmd = { type: 'DeliverOrder', orderId, meta } as const;
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', recorded: true });
    expect(status(game, orderId)).toBe('expired');
    expect(game.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', replayed: true });
  });

  it('帧已越过截止点后提交：订单已到期，拒绝并记录（不是 E_EXPIRED_COMMAND）', async () => {
    const { game, orderId, clock } = await setup();
    const meta = game.nextMeta()!;
    for (const t of [50, 150]) {
      clock.t = t;
      game.frame(t, true);
    }
    expect(status(game, orderId)).toBe('expired');
    clock.t = 160;
    expect(game.dispatchCommand({ type: 'DeliverOrder', orderId, meta })).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_ACTIVE', recorded: true });
  });

  it('多个预分配身份跨帧按序提交均有效', async () => {
    const { game, orderId, clock } = await setup();
    const first = game.nextMeta()!;
    const second = game.nextMeta()!;
    expect(second.seq).toBe(first.seq + 1);
    clock.t = 40;
    game.frame(40, true);
    expect(game.dispatchCommand({ type: 'Noop', meta: first })).toMatchObject({ ok: true, replayed: false });
    clock.t = 80;
    game.frame(80, true);
    expect(game.dispatchCommand({ type: 'DeliverOrder', orderId, meta: second })).toMatchObject({ ok: true, replayed: false });
    expect(game.getState()!.lastCommandSeq).toBe(second.seq);
  });
});

describe('内部计时推进不占用玩家命令序号', () => {
  it('连续帧推进：lastCommandSeq、命令表与 commandsApplied 不变，计时与 seq 前进，保存后亦然', async () => {
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'tab-1' });
    await game.start();
    game.frame(0, true);
    const before = game.getState()!;
    for (let t = 250; t <= 20_000; t += 250) game.frame(t, true);
    const after = game.getState()!;
    expect(after.lastCommandSeq).toBe(before.lastCommandSeq);
    expect(after.processedCommands).toEqual(before.processedCommands);
    expect(after.stats.commandsApplied).toBe(before.stats.commandsApplied);
    expect(after.timers.activePlayMs).toBe(before.timers.activePlayMs + 20_000);
    expect(after.seq).toBeGreaterThan(before.seq);
    expect(checkInvariants(after, config)).toEqual([]);
    expect(game.flush()).toBe(true);
    expect(stored(storage).lastCommandSeq).toBe(before.lastCommandSeq);
    // 帧推进前分配的身份仍是下一个序号。
    expect(game.nextMeta()!.seq).toBe(before.lastCommandSeq + 1);
  });

  it('命令前结清不占用序号：dispatch 自动分配的序号连续', async () => {
    const { game, clock } = await setup();
    const start = game.getState()!.lastCommandSeq;
    for (let i = 1; i <= 3; i++) {
      clock.t = i * 30;
      expect(game.dispatch({ type: 'Noop' }).ok).toBe(true);
      expect(game.getState()!.lastCommandSeq).toBe(start + i);
    }
  });
});
