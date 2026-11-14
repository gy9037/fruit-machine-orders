// #268 第二片续 2：可用钱、邀请时点切开、赠果冲教学果、邀请时点导入。
import { describe, expect, it } from 'vitest';
import { fnv1a32 } from '../src/persistence/checksum';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import {
  CAMPAIGN_PILOT,
  addOrdinaryMember,
  apply,
  checkInvariants,
  createInitialState,
  ensureNamedMember,
  fastForward,
  publishBlockReason,
  restoreMember,
  revisitBlockReason,
} from '../src/domain';
import { createRng, nextInt } from '../src/domain/rng';
import type { Command, GameState, RngState } from '../src/domain';
import { sampleConfig, SEED } from './helpers';

const config = sampleConfig();

function playable(): GameState {
  const state = createInitialState({ sessionId: 'camp268r4', seed: SEED, config, createdOn: '2026-11-14' });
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

function trySend(state: GameState, body: { type: Command['type'] } & Record<string, unknown>) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config });
}

function rngFor(want: boolean[]): RngState {
  for (let seed = 1; seed < 8000; seed++) {
    let rng = createRng([seed, 7, 7, 7]);
    let ok = true;
    for (const accept of want) {
      const draw = nextInt(rng, 10_000);
      if ((draw.value < CAMPAIGN_PILOT.joinChanceBp) !== accept) { ok = false; break; }
      rng = draw.rng;
    }
    if (ok) return createRng([seed, 7, 7, 7]);
  }
  throw new Error('找不到邀请序列');
}

function frozen(state: GameState): GameState {
  state.wallet.cash = 300;
  state.wallet.frozen = 200;
  state.ledgerOpeningCash = 300;
  state.ledger = [];
  return state;
}

describe('可用钱要扣掉冻结', () => {
  it('现金 3 币、冻结 2 币时，发布和回访都不扣', () => {
    const state = frozen(playable());
    expect(publishBlockReason(state, config, 'cu_000001')).toBe('可用钱不够 2 币');
    const published = trySend(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
    expect(published.ok).toBe(false);
    expect(state.wallet.cash).toBe(300);
    expect(state.wallet.frozen).toBe(200);
    expect(state.inventory.fruits.apple).toBe(80);
    expect(state.community.campaign).toBeNull();
    const added = addOrdinaryMember(state, { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    added.state.community.members[added.memberId]!.inCommunity = false;
    expect(revisitBlockReason(added.state, config, added.memberId)).toBe('可用钱不够 2 币');
    const revisited = trySend(added.state, { type: 'StartRevisit', memberId: added.memberId });
    expect(revisited.ok).toBe(false);
    expect(added.state.wallet.cash).toBe(300);
    expect(added.state.community.campaign).toBeNull();
  });
});

function quoteTimes(state: GameState, start: number): number[] {
  return Object.values(state.community.opportunities)
    .filter((opp) => opp.kind === 'campaign')
    .map((opp) => opp.visibleAtBusinessMs - start)
    .sort((a, b) => a - b);
}

function stepUntil(step: number): number[] {
  let state = playable();
  state.community.inviteRng = rngFor([true, true, true]);
  state = send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
  const start = state.growth.businessMs;
  let guard = 0;
  while (quoteTimes(state, start).length < 3 && guard < 800) {
    state = send(state, { type: 'Tick', deltaMs: step, online: true });
    guard += 1;
  }
  return quoteTimes(state, start);
}

describe('邀请时点切开', () => {
  it('700 毫秒、1 秒、30 秒、90 秒和一次 500 秒，报价开始时间正好落在 120 秒格上', () => {
    for (const step of [700, 1_000, 30_000, 90_000]) {
      const times = stepUntil(step);
      expect(times).toEqual([0, 120_000, 240_000]);
    }
    let state = playable();
    state.community.inviteRng = rngFor([true, true, true]);
    state = send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
    const start = state.growth.businessMs;
    state = fastForward(state, config, 500_000);
    expect(quoteTimes(state, start)).toEqual([0, 120_000, 240_000]);
  });
});

describe('赠果先冲教学果', () => {
  it('回群兑现 2 个赠果后，再卖 2 个苹果，合格销量增加 50', () => {
    const state = playable();
    state.inventory.fruits.apple = 10;
    state.growth.excludedFruit = { apple: 2 };
    state.community.members.cu_000001!.inCommunity = false;
    state.community.members.cu_000001!.rewards = [{ id: 'cr_back', campaignId: 'cp_x', fruitId: 'apple', qty: 2, status: 'payable' }];
    const back = restoreMember(state, 'cu_000001');
    expect(back.growth.excludedFruit.apple).toBeUndefined();
    const sold = send(back, { type: 'SellFruit', fruitId: 'apple', qty: 2 });
    expect(sold.growth.paidFruitBaseMinor - back.growth.paidFruitBaseMinor).toBe(50);
  });

  it('首单当场给赠果也先冲教学果，之后卖 2 个苹果增加 50', () => {
    let state = playable();
    state.inventory.fruits.apple = 20;
    state.growth.excludedFruit = { apple: 10 };
    state.community.inviteRng = rngFor([true, false, false]);
    state = send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign')!;
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(state.growth.excludedFruit.apple).toBeUndefined();
    const before = state.growth.paidFruitBaseMinor;
    const sold = send(state, { type: 'SellFruit', fruitId: 'apple', qty: 2 });
    expect(sold.growth.paidFruitBaseMinor - before).toBe(50);
  });
});

function tamperTimes(times: number[], invitesSent: number): boolean {
  let state = playable();
  state.community.inviteRng = rngFor([true]);
  state = send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
  const campaign = state.community.campaign!;
  campaign.sentAtBusinessMs = times;
  campaign.invitesSent = invitesSent;
  const text = JSON.stringify(buildEnvelope(state, { seq: state.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'r4', writerGeneration: 1 } }));
  const parsed = JSON.parse(text) as { payload: string; checksum: string };
  parsed.checksum = fnv1a32(parsed.payload);
  return decodeEnvelope(JSON.stringify(parsed), { config }).ok;
}

describe('邀请时点导入', () => {
  it('乱序、重复、不在格上、超过 3 个都拒绝', () => {
    expect(tamperTimes([120_000, 0], 2)).toBe(false);
    expect(tamperTimes([0, 0], 2)).toBe(false);
    expect(tamperTimes([1_000], 1)).toBe(false);
    expect(tamperTimes([0, 120_000, 240_000, 360_000], 4)).toBe(false);
  });
});
