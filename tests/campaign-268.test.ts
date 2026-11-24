// #268 第二片：老客带新、回访券、预留苹果。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  addOrdinaryMember,
  apply,
  applyGrowthHook,
  availableFruit,
  campaignQuote,
  checkInvariants,
  COMMUNITY_PILOT,
  CAMPAIGN_PILOT,
  createInitialState,
  ensureNamedMember,
  fastForward,
  offerOrders,
  publishBlockReason,
  reservedFruit,
  revisitBlockReason,
} from '../src/domain';
import { createRng, nextInt } from '../src/domain/rng';
import type { Command, GameConfig, GameState, RngState } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { sampleConfig, SEED } from './helpers';

const config = sampleConfig();

function playable(): GameState {
  const state = createInitialState({ sessionId: 'camp268', seed: SEED, config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  return ensureNamedMember(join(state), 'cu_000001');
}

function join(state: GameState): GameState {
  const next = structuredClone(state);
  const candidate = config.customers.candidates[0]!;
  next.customers.byId.cu_000001 = {
    id: 'cu_000001',
    candidateKey: candidate.key,
    name: candidate.name,
    preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 1, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
  next.customers.visits.vs_000001 = {
    id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
    interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted',
  };
  next.counters.customer = Math.max(next.counters.customer, 1);
  next.counters.visit = Math.max(next.counters.visit, 1);
  return next;
}

function send(state: GameState, body: { type: Command['type'] } & Record<string, unknown>, cfg: GameConfig = config): GameState {
  const result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config: cfg });
  if (!result.ok) throw new Error(`${body.type} ${result.reason} ${result.detail ?? ''}`);
  expect(checkInvariants(result.state, cfg)).toEqual([]);
  return result.state;
}

function trySend(state: GameState, body: { type: Command['type'] } & Record<string, unknown>) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config });
}

function payer(): GameState {
  const state = playable();
  state.community.members.cu_000001!.paidPurchases = 1;
  return state;
}

function rngFor(want: boolean[]): RngState {
  for (let seed = 1; seed < 8000; seed++) {
    let rng = createRng([seed, 2, 3, 4]);
    let ok = true;
    for (const accept of want) {
      const draw = nextInt(rng, 10_000);
      if ((draw.value < CAMPAIGN_PILOT.joinChanceBp) !== accept) { ok = false; break; }
      rng = draw.rng;
    }
    if (ok) return createRng([seed, 2, 3, 4]);
  }
  throw new Error('找不到对应的邀请随机序列');
}

function publish(state: GameState, accepts: boolean[]): GameState {
  state.community.inviteRng = rngFor(accepts);
  return send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
}

describe('发布活动', () => {
  it('钱不够、苹果不够、没有付费推荐人、池满、满员、已有活动、冷却中都不扣钱', () => {
    const broke = payer();
    broke.wallet.cash = 100;
    expect(trySend(broke, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    expect(broke.wallet.cash).toBe(100);
    const short = payer();
    short.inventory.fruits.apple = 5;
    expect(trySend(short, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    expect(short.inventory.fruits.apple).toBe(5);
    const held = payer();
    held.community.members.cu_000001!.rewards = [{ id: 'cr_hold', campaignId: 'x', fruitId: 'apple', qty: 76, status: 'reserved' }];
    expect(availableFruit(held, 'apple')).toBe(4);
    expect(trySend(held, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    const unpaid = playable();
    expect(publishBlockReason(unpaid, config, 'cu_000001')).toContain('付过费');
    expect(trySend(unpaid, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    expect(unpaid.wallet.cash).toBe(100_000);
    let full = payer();
    full = offerOrders(full, config, config.orders.poolCap, full.seq).state;
    expect(trySend(full, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    let crowd = payer();
    for (let i = 0; i < 300; i++) {
      const added = addOrdinaryMember(crowd, { kind: 'fixture' });
      if (!added.ok) throw new Error(added.reason);
      crowd = added.state;
    }
    expect(trySend(crowd, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    const once = publish(payer(), [false, false, false]);
    expect(trySend(once, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    expect(once.wallet.cash).toBe(100_000 - CAMPAIGN_PILOT.feeMinor);
    const cooling = payer();
    cooling.community.members.cu_000001!.campaignReadyAtBusinessMs = cooling.growth.businessMs + 1000;
    expect(trySend(cooling, { type: 'PublishCampaign', referrerId: 'cu_000001' }).ok).toBe(false);
    expect(cooling.wallet.cash).toBe(100_000);
  });

  it('通过时 2 币和 6 个苹果在同一事务里扣和留；保存失败两者都不变', () => {
    const state = payer();
    const next = publish(state, [true, true, true]);
    expect(next.wallet.cash).toBe(state.wallet.cash - 200);
    expect(next.inventory.fruits.apple).toBe(80);
    expect(reservedFruit(next, 'apple')).toBe(6);
    expect(next.community.campaign?.status).toBe('active');
    const store = createStore({ initial: structuredClone(state), config, persist: () => 'rejected', assertInvariants: true });
    store.getState().community.inviteRng = rngFor([true]);
    const saved = store.dispatch({ type: 'PublishCampaign', referrerId: 'cu_000001', meta: store.nextMeta()! });
    expect(saved.ok).toBe(false);
    expect(store.getState().wallet.cash).toBe(state.wallet.cash);
    expect(store.getState().inventory.fruits.apple).toBe(80);
    expect(store.getState().community.campaign).toBeNull();
  });
});

function runInvites(state: GameState): GameState {
  return fastForward(state, config, CAMPAIGN_PILOT.durationMs);
}

function buyers(state: GameState): string[] {
  return state.growth.campaignBuyerIds;
}

describe('成交核账', () => {
  it('0、1、3 人成交的现金、库存、预留、券和老客带新计数', () => {
    const quote = campaignQuote(config)!;
    expect(quote.paidMinor).toBe(252);
    expect(quote.normalMinor).toBe(280);
    const none = runInvites(publish(payer(), [false, false, false]));
    expect(none.wallet.cash).toBe(100_000 - 200);
    expect(none.inventory.fruits.apple).toBe(80);
    expect(reservedFruit(none, 'apple')).toBe(0);
    expect(buyers(none)).toEqual([]);
    const one = fulfillAll(runInvites(publish(payer(), [true, false, false])));
    expect(one.wallet.cash).toBe(100_000 - 200 + 252);
    expect(one.inventory.fruits.apple).toBe(70);
    expect(reservedFruit(one, 'apple')).toBe(0);
    expect(buyers(one)).toHaveLength(1);
    expect(Object.keys(one.growth.paidOpportunities)).toHaveLength(1);
    const all = fulfillAll(runInvites(publish(payer(), [true, true, true])));
    expect(all.wallet.cash - 100_000).toBe(556);
    expect(80 - (all.inventory.fruits.apple ?? 0)).toBe(30);
    expect(reservedFruit(all, 'apple')).toBe(0);
    expect(buyers(all)).toHaveLength(3);
    expect(Object.values(all.community.members).filter((member) => member.rewards.some((reward) => reward.status === 'paid'))).toHaveLength(1);
  });
});

function fulfillAll(state: GameState): GameState {
  let next = state;
  for (const opp of Object.values(state.community.opportunities)) {
    if ((opp.kind === 'campaign' || opp.kind === 'revisit') && opp.status === 'pending') {
      next = send(next, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    }
  }
  return next;
}

describe('邀请、券、停止和预留', () => {
  it('池满时这次邀请等下一个 120 秒，不消耗次数；480 秒到期优先结束', () => {
    let state = publish(payer(), [false, false, false]);
    expect(state.community.campaign?.invitesSent).toBe(1);
    expect(state.community.campaign?.sentAtBusinessMs).toEqual([state.community.campaign?.startedAtBusinessMs]);
    state = offerOrders(state, config, config.orders.poolCap, state.seq).state;
    const waited = fastForward(state, config, CAMPAIGN_PILOT.inviteIntervalMs);
    expect(waited.community.campaign?.invitesSent).toBe(1);
    expect(waited.community.campaign?.deferredInvites).toBeGreaterThan(0);
    const ended = fastForward(state, config, CAMPAIGN_PILOT.durationMs);
    expect(ended.community.campaign?.status).toBe('ended');
    expect(ended.community.campaign?.invitesSent).toBe(1);
    expect(ended.community.campaign?.reservedApples).toBe(0);
  });

  it('重载不重抽邀请结果', () => {
    const state = publish(payer(), [true, false, true]);
    const once = fastForward(state, config, CAMPAIGN_PILOT.inviteIntervalMs);
    const text = JSON.stringify(buildEnvelope(once, { seq: once.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'camp', writerGeneration: 1 } }));
    const loaded = decodeEnvelope(text, { config });
    if (!loaded.ok) throw new Error(loaded.detail);
    const again = fastForward(loaded.state, config, CAMPAIGN_PILOT.durationMs);
    const twin = fastForward(once, config, CAMPAIGN_PILOT.durationMs - CAMPAIGN_PILOT.inviteIntervalMs);
    expect(Object.keys(again.community.members).sort()).toEqual(Object.keys(twin.community.members).sort());
    expect(again.community.campaign?.invitesSent).toBe(twin.community.campaign?.invitesSent);
  });

  it('第 11 个有效小时仍可兑现；满 12 小时只记一次并释放预留', () => {
    let state = runInvites(publish(payer(), [true, false, false]));
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign' && item.status === 'pending');
    if (opp === undefined) throw new Error('没有首单');
    state = fastForward(state, config, 11 * 3_600_000);
    expect(state.community.opportunities[opp.id]!.status).toBe('pending');
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(state.community.opportunities[opp.id]!.status).toBe('delivered');
    let expired = runInvites(publish(payer(), [true, false, false]));
    const waiting = Object.values(expired.community.opportunities).find((item) => item.kind === 'campaign')!;
    const points = expired.community.members[waiting.memberId]!.dissatisfaction;
    expired = fastForward(expired, config, CAMPAIGN_PILOT.couponDurationMs);
    expect(expired.community.opportunities[waiting.id]!.status).toBe('expired');
    expect(expired.community.members[waiting.memberId]!.dissatisfaction).toBe(points);
    expect(reservedFruit(expired, 'apple')).toBe(0);
    const later = fastForward(expired, config, 3_600_000);
    expect(later.community.members[waiting.memberId]!.dissatisfaction).toBe(expired.community.members[waiting.memberId]!.dissatisfaction);
  });

  it('提前停止不退费，已发券照常，未发名额的预留立即释放', () => {
    let state = publish(payer(), [true, false, false]);
    state = fastForward(state, config, CAMPAIGN_PILOT.inviteIntervalMs);
    const sent = state.community.campaign?.invitesSent ?? 0;
    expect(sent).toBeGreaterThan(0);
    const reservedBefore = reservedFruit(state, 'apple');
    state = send(state, { type: 'StopCampaign' });
    expect(state.wallet.cash).toBe(100_000 - 200);
    expect(state.community.campaign?.status).toBe('stopped');
    expect(reservedFruit(state, 'apple')).toBeLessThan(reservedBefore);
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign' && item.status === 'pending');
    expect(opp).toBeDefined();
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp!.id });
    expect(state.community.opportunities[opp!.id]!.status).toBe('delivered');
  });

  it('预留苹果不能卖出、送出或拿去交单', () => {
    const state = publish(payer(), [true, true, true]);
    expect(availableFruit(state, 'apple')).toBe(74);
    expect(trySend(state, { type: 'SellFruit', fruitId: 'apple', qty: 75 }).ok).toBe(false);
    expect(state.inventory.fruits.apple).toBe(80);
    expect(trySend(state, { type: 'SellFruit', fruitId: 'apple', qty: 74 }).ok).toBe(true);
  });
});

describe('离群、回访和重复点击', () => {
  it('新成员离群后券还在；推荐人先离群时赠果留在待领，不重复扣库存', () => {
    let state = runInvites(publish(payer(), [true, false, false]));
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign' && item.status === 'pending')!;
    const coupons = state.community.members[opp.memberId]!.coupons.length;
    state.community.members[opp.memberId]!.inCommunity = false;
    expect(state.community.members[opp.memberId]!.coupons).toHaveLength(coupons);
    state.community.members[opp.memberId]!.inCommunity = true;
    expect(state.community.members[opp.memberId]!.coupons).toHaveLength(coupons);
    state.community.members.cu_000001!.inCommunity = false;
    const apples = state.inventory.fruits.apple;
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(state.inventory.fruits.apple).toBe((apples ?? 0) - 8);
    const reward = state.community.members.cu_000001!.rewards.find((item) => item.status === 'payable');
    expect(reward).toBeDefined();
    expect(reservedFruit(state, 'apple')).toBe(2);
    state = send(state, { type: 'ClaimCommunityGift', rewardId: reward!.id });
    expect(state.inventory.fruits.apple).toBe((apples ?? 0) - 10);
    expect(trySend(state, { type: 'ClaimCommunityGift', rewardId: reward!.id }).ok).toBe(false);
  });

  it('回访只给离群普通成员，占 2 币和名额，不算新客，不重置首笔保护', () => {
    const added = addOrdinaryMember(payer(), { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    let state = added.state;
    state.community.members[added.memberId]!.inCommunity = false;
    state.community.members[added.memberId]!.firstDemandProtectionUsed = true;
    state.community.members[added.memberId]!.dissatisfaction = 3;
    expect(revisitBlockReason(state, config, 'cu_000001')).toContain('普通成员');
    const revisited = send(state, { type: 'StartRevisit', memberId: added.memberId });
    expect(revisited.wallet.cash).toBe(state.wallet.cash - 200);
    expect(revisited.community.members[added.memberId]!.inCommunity).toBe(true);
    expect(revisited.community.members[added.memberId]!.firstDemandProtectionUsed).toBe(true);
    expect(revisited.community.campaign?.status).toBe('ended');
    const opp = Object.values(revisited.community.opportunities).find((item) => item.kind === 'revisit')!;
    const paid = send(revisited, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(paid.growth.campaignBuyerIds).toEqual([]);
    expect(paid.growth.paidOpportunities[added.memberId]).toEqual([opp.id]);
    expect(trySend(paid, { type: 'FulfillCommunityBasket', opportunityId: opp.id }).ok).toBe(false);
    const replay = applyGrowthHook(paid, paid.growth.seenHookIds.length === 0 ? {
      type: 'CommunityPurchaseFulfilled', eventId: `community:${opp.id}`, memberId: added.memberId, purchaseOpportunityId: opp.id, amountMinor: opp.priceMinor,
    } : { type: 'CommunityPurchaseFulfilled', eventId: `community:${opp.id}`, memberId: added.memberId, purchaseOpportunityId: opp.id, amountMinor: opp.priceMinor }, config);
    expect(replay.growth.paidOpportunities[added.memberId]).toEqual([opp.id]);
  });
});

describe('v16 出现 community 字段', () => {
  it.each([
    ['null', null],
    ['[]', []],
    ['false', false],
    ['bad', 'bad'],
    ['42', 42],
  ])('community 是 %s 时拒绝整份存档', (_label, value) => {
    const state = playable();
    state.schemaVersion = 16;
    (state as { community: unknown }).community = value;
    const text = JSON.stringify(buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'v16', writer: { writerId: 'c', writerGeneration: 1 } }));
    expect(decodeEnvelope(text, { config }).ok).toBe(false);
  });
});
