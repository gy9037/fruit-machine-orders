// #268 第二片续 3：首单先冲卖出、活动结束时刻、搜箱和揭晓暂停。
import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_PILOT,
  apply,
  checkInvariants,
  createInitialState,
  ensureNamedMember,
  fastForward,
} from '../src/domain';
import { createRng, nextInt } from '../src/domain/rng';
import type { Command, GameState, RngState } from '../src/domain';
import { sampleConfig, SEED } from './helpers';

const config = sampleConfig();

function playable(): GameState {
  const state = createInitialState({ sessionId: 'camp268r5', seed: SEED, config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
  state.inventory.fruits.apple = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  const candidate = config.customers.candidates[0]!;
  state.customers.byId.cu_000001 = {
    id: 'cu_000001',
    candidateKey: candidate.key,
    name: candidate.name,
    preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 1, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
  state.customers.visits.vs_000001 = {
    id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
    interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted',
  };
  state.counters.customer = Math.max(state.counters.customer, 1);
  state.counters.visit = Math.max(state.counters.visit, 1);
  state.seq = 2;
  state.lastCommandSeq = 2;
  const next = ensureNamedMember(state, 'cu_000001');
  next.community.members.cu_000001!.paidPurchases = 1;
  return next;
}

function send(state: GameState, body: { type: Command['type'] } & Record<string, unknown>): GameState {
  const result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config });
  if (!result.ok) throw new Error(`${body.type} ${result.reason} ${result.detail ?? ''}`);
  expect(checkInvariants(result.state, config)).toEqual([]);
  return result.state;
}

function rngFor(want: boolean[]): RngState {
  for (let seed = 1; seed < 8000; seed++) {
    let rng = createRng([seed, 8, 8, 8]);
    let ok = true;
    for (const accept of want) {
      const draw = nextInt(rng, 10_000);
      if ((draw.value < CAMPAIGN_PILOT.joinChanceBp) !== accept) { ok = false; break; }
      rng = draw.rng;
    }
    if (ok) return createRng([seed, 8, 8, 8]);
  }
  throw new Error('找不到邀请序列');
}

function published(): GameState {
  const state = playable();
  state.community.inviteRng = rngFor([true, false, false]);
  return send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
}

describe('首单先冲卖出的教学果', () => {
  it('库存 20、其中 8 个教学果，首单卖 8 再赠 2，合格销量增加 0', () => {
    let state = published();
    state.inventory.fruits.apple = 20;
    state.growth.excludedFruit = { apple: 8 };
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign')!;
    const before = state.growth.paidFruitBaseMinor;
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(state.growth.paidFruitBaseMinor - before).toBe(0);
    expect(state.growth.excludedFruit.apple).toBeUndefined();
  });
});

function readyAt(state: GameState, start: number): number {
  return (state.community.members.cu_000001?.campaignReadyAtBusinessMs ?? 0) - start;
}

describe('活动结束时刻不随步长变', () => {
  it('1 秒、90 秒和一次跳 500 秒，冷却都到第 1080 秒；第 200 秒停止则到第 800 秒', () => {
    const untilEnded = (step: number) => {
      let state = published();
      const start = state.growth.businessMs;
      let guard = 0;
      while (state.community.campaign?.status === 'active' && guard < 600) {
        state = fastForward(state, config, step);
        guard += 1;
      }
      return readyAt(state, start);
    };
    expect(untilEnded(1_000)).toBe(480_000 + 600_000);
    expect(untilEnded(90_000)).toBe(480_000 + 600_000);
    let jumped = published();
    const start = jumped.growth.businessMs;
    jumped = fastForward(jumped, config, 500_000);
    expect(readyAt(jumped, start)).toBe(480_000 + 600_000);
    let stopped = published();
    const began = stopped.growth.businessMs;
    stopped = fastForward(stopped, config, 200_000);
    stopped = send(stopped, { type: 'StopCampaign' });
    expect(readyAt(stopped, began)).toBe(200_000 + 600_000);
  });
});

describe('搜箱和揭晓暂停社群计时', () => {
  it('搜箱、揭晓都不推进需求、券、履约、邀请和冷却；回到正常上下文后继续', () => {
    let state = published();
    state = fastForward(state, config, config.orders.refillIntervalMs);
    const offered = state.orders.offered[0];
    if (offered !== undefined) state = send(state, { type: 'AcceptOrder', orderId: offered });
    const coupon = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign');
    const ordinary = Object.values(state.community.opportunities).find((item) => item.kind === 'ordinary' && item.status === 'pending');
    const orderId = state.orders.active[0];
    state = send(state, { type: 'BuyBox', boxTypeId: config.boxes.types[0]!.id });
    const before = snapshot(state, coupon?.id, ordinary?.id, orderId);
    const searchStep = Math.max(1, Math.floor(config.boxes.openMs / 2));
    state = send(state, { type: 'Tick', deltaMs: searchStep, online: true });
    expect(state.boxes?.status).toBe('opening');
    expect(snapshot(state, coupon?.id, ordinary?.id, orderId)).toEqual(before);
    const rest = config.boxes.openMs - state.timers.boxOpenElapsedMs;
    state = send(state, { type: 'Tick', deltaMs: rest, online: true });
    expect(state.boxes?.status).toBe('revealing');
    const revealBefore = snapshot(state, coupon?.id, ordinary?.id, orderId);
    const revealStep = Math.max(1, Math.floor((state.boxes?.entries[0]?.revealMs ?? 2) / 2));
    state = send(state, { type: 'Tick', deltaMs: revealStep, online: true });
    expect(state.boxes?.status).toBe('revealing');
    expect(snapshot(state, coupon?.id, ordinary?.id, orderId)).toEqual(revealBefore);
    const boxed = new Set(state.boxes?.entries.map((entry) => entry.itemId) ?? []);
    for (const item of Object.values(state.inventory.items)) {
      if (boxed.has(item.id)) item.location = 'warehouse';
    }
    state.boxes = null;
    state.timers.boxOpenElapsedMs = 0;
    const resumed = send(state, { type: 'Tick', deltaMs: 1_000, online: true });
    expect(resumed.growth.businessMs - revealBefore.businessMs).toBe(1_000);
    if (coupon !== undefined) {
      expect(resumed.community.opportunities[coupon.id]?.pendingExpiresAtBusinessMs).toBe(revealBefore.couponExpires);
    }
    if (orderId !== undefined) expect(resumed.orders.byId[orderId]?.remainingMs).toBe((revealBefore.fulfill ?? 0) - 1_000);
    expect((resumed.community.campaign?.nextInviteAtBusinessMs ?? 0) - resumed.growth.businessMs)
      .toBe((revealBefore.nextInvite ?? 0) - revealBefore.businessMs - 1_000);
  });
});

function snapshot(state: GameState, couponId: string | undefined, ordinaryId: string | undefined, orderId: string | undefined) {
  return {
    businessMs: state.growth.businessMs,
    nextInvite: state.community.campaign?.nextInviteAtBusinessMs ?? null,
    cooldown: state.community.members.cu_000001?.campaignReadyAtBusinessMs ?? null,
    couponExpires: couponId === undefined ? null : state.community.opportunities[couponId]?.pendingExpiresAtBusinessMs ?? null,
    ordinaryExpires: ordinaryId === undefined ? null : state.community.opportunities[ordinaryId]?.pendingExpiresAtBusinessMs ?? null,
    fulfill: orderId === undefined ? null : state.orders.byId[orderId]?.remainingMs ?? null,
  };
}
