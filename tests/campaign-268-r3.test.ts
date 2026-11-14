// #268 第二片续 1：导入、邀请时点、回访、待领赠果、教学果排除。
import { describe, expect, it } from 'vitest';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { SAVE_KEYS } from '../src/persistence/envelope';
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
  reservedFruit,
  restoreMember,
} from '../src/domain';
import { createRng, nextInt } from '../src/domain/rng';
import type { Command, GameState, RngState } from '../src/domain';
import { sampleConfig, SEED } from './helpers';

const config = sampleConfig();
const META = { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'c268r3', writerGeneration: 1 } };

function playable(): GameState {
  const state = createInitialState({ sessionId: 'camp268r3', seed: SEED, config, createdOn: '2026-11-14' });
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
    let rng = createRng([seed, 2, 3, 4]);
    let ok = true;
    for (const accept of want) {
      const draw = nextInt(rng, 10_000);
      if ((draw.value < CAMPAIGN_PILOT.joinChanceBp) !== accept) { ok = false; break; }
      rng = draw.rng;
    }
    if (ok) return createRng([seed, 2, 3, 4]);
  }
  throw new Error('找不到邀请序列');
}

function publish(accepts: boolean[]): GameState {
  const state = playable();
  state.community.inviteRng = rngFor(accepts);
  return send(state, { type: 'PublishCampaign', referrerId: 'cu_000001' });
}

function envelopeText(state: GameState): string {
  return JSON.stringify(buildEnvelope(state, { ...META, seq: Math.max(1, state.seq) }));
}

function tamper(state: GameState, edit: (payload: Record<string, unknown>) => void): string {
  const parsed = JSON.parse(envelopeText(state)) as { payload: string; checksum: string };
  const payload = JSON.parse(parsed.payload) as Record<string, unknown>;
  edit(payload);
  parsed.payload = JSON.stringify(payload);
  parsed.checksum = fnv1a32(parsed.payload);
  return JSON.stringify(parsed);
}

describe('导入不能凭空领苹果', () => {
  it('待领数量、随机状态、超额预留都被拒绝，原存档不变；内存里的 -10 也领不走', () => {
    const state = playable();
    state.community.members.cu_000001!.rewards = [{ id: 'cr_bad', campaignId: 'cp_x', fruitId: 'apple', qty: 2, status: 'payable' }];
    const good = envelopeText(state);
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, good);
    const saves = new SaveManager({ storage, config, gameVersion: 'test', now: () => 2 });
    const cases = [
      tamper(state, (payload) => {
        const members = payload.community as { members: Record<string, { rewards: Array<{ qty: number }> }> };
        members.members.cu_000001!.rewards[0]!.qty = -10;
      }),
      tamper(state, (payload) => {
        (payload.community as { inviteRng: unknown }).inviteRng = { algo: 'nope', s: [1] };
      }),
      tamper(state, (payload) => {
        (payload.community as { campaign: unknown }).campaign = {
          id: 'cp_over', kind: 'bring-new', referrerId: 'cu_000001', targetMemberId: null,
          startedAtBusinessMs: 0, endsAtBusinessMs: 480_000, nextInviteAtBusinessMs: 0,
          invitesSent: 0, slots: 3, reservedApples: 81, deferredInvites: 0, sentAtBusinessMs: [], status: 'active',
        };
      }),
    ];
    for (const text of cases) {
      const imported = saves.validateImport(text);
      expect(imported.ok).toBe(false);
      expect(storage.read(SAVE_KEYS.slotA)).toBe(good);
    }
    const gifted = playable();
    gifted.inventory.fruits.apple = 7;
    gifted.community.members.cu_000001!.rewards = [{ id: 'cr_bad', campaignId: 'cp_x', fruitId: 'apple', qty: -10, status: 'payable' }];
    const claimed = trySend(gifted, { type: 'ClaimCommunityGift', rewardId: 'cr_bad' });
    expect(claimed.ok).toBe(false);
    expect(gifted.inventory.fruits.apple).toBe(7);
  });
});

function inviteOffsets(state: GameState, start: number): number[] {
  return Object.values(state.community.opportunities)
    .filter((opp) => opp.kind === 'campaign')
    .map((opp) => opp.visibleAtBusinessMs - start)
    .sort((a, b) => a - b);
}

function expectGrid(times: number[]): void {
  const grid = [0, 120_000, 240_000, 360_000];
  expect(times.length).toBeGreaterThan(0);
  for (const time of times) expect(grid).toContain(time);
  for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(120_000);
}

describe('邀请时点', () => {
  it('1 秒、30 秒、90 秒和一次 500 秒，邀请都落在 0／120／240／360，间隔不少于 120 秒', () => {
    const startOf = (state: GameState) => state.growth.businessMs;
    const bySteps = (step: number, jumps: number) => {
      let state = publish([true, true, true]);
      const start = startOf(state);
      for (let i = 0; i < jumps; i++) state = fastForward(state, config, step);
      return inviteOffsets(state, start);
    };
    expectGrid(bySteps(1_000, 500));
    expectGrid(bySteps(30_000, 17));
    expectGrid(bySteps(90_000, 6));
    let jumped = publish([true, true, true]);
    const start = startOf(jumped);
    jumped = fastForward(jumped, config, 500_000);
    expectGrid(inviteOffsets(jumped, start));
  });
});

describe('回访不锁带新', () => {
  it('发券的同一事务里活动结束，马上可以再发布；券成交和到期都不留下进行中的活动', () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    let state = added.state;
    state.community.members[added.memberId]!.inCommunity = false;
    state.community.members[added.memberId]!.dissatisfaction = 3;
    state.community.members[added.memberId]!.firstDemandProtectionUsed = true;
    state = send(state, { type: 'StartRevisit', memberId: added.memberId });
    expect(state.community.campaign?.status).not.toBe('active');
    expect(state.community.members[added.memberId]!.dissatisfaction).toBe(2);
    expect(state.community.members[added.memberId]!.firstDemandProtectionUsed).toBe(true);
    state.community.members.cu_000001!.campaignReadyAtBusinessMs = null;
    expect(publishBlockReason(state, config, 'cu_000001')).toBeNull();
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'revisit')!;
    const paid = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
    expect(paid.community.campaign?.status === 'active').toBe(false);
    const again = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊乙' });
    if (!again.ok) throw new Error(again.reason);
    again.state.community.members[again.memberId]!.inCommunity = false;
    let expired = send(again.state, { type: 'StartRevisit', memberId: again.memberId });
    const waiting = Object.values(expired.community.opportunities).find((item) => item.kind === 'revisit')!;
    expired = fastForward(expired, config, CAMPAIGN_PILOT.couponDurationMs);
    expect(expired.community.opportunities[waiting.id]!.status).toBe('expired');
    expect(expired.community.campaign?.status === 'active').toBe(false);
  });
});

describe('推荐人回群兑现赠果', () => {
  it('离群期间首单成交后，回群自动给一次，预留解除，库存只减 2', () => {
    let state = publish([true, false, false]);
    state = fastForward(state, config, CAMPAIGN_PILOT.durationMs);
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'campaign' && item.status === 'pending');
    expect(opp).toBeDefined();
    state.community.members.cu_000001!.inCommunity = false;
    const apples = state.inventory.fruits.apple ?? 0;
    state = send(state, { type: 'FulfillCommunityBasket', opportunityId: opp!.id });
    expect(state.inventory.fruits.apple).toBe(apples - 8);
    expect(reservedFruit(state, 'apple')).toBe(2);
    state = restoreMember(state, 'cu_000001');
    expect(state.inventory.fruits.apple).toBe(apples - 10);
    expect(reservedFruit(state, 'apple')).toBe(0);
    expect(state.community.members.cu_000001!.rewards.filter((reward) => reward.status === 'paid')).toHaveLength(1);
  });
});

describe('清算只冲掉卖掉的教学果', () => {
  it('7 个教学苹果预留 6 个，清算 1 个后再卖掉剩下的，合格销量增加 0', () => {
    const state = playable();
    state.inventory.fruits.apple = 7;
    state.growth.excludedFruit = { apple: 7 };
    state.wallet.cash = state.ledgerOpeningCash = 0;
    state.ledger = [];
    state.inventory.items = {};
    state.inventory.remainders = {};
    if (state.machine.credit !== null) state.machine.credit = { ...state.machine.credit, value: { num: 0, den: 1 } };
    state.community.campaign = {
      id: 'cp_hold',
      kind: 'bring-new',
      referrerId: 'cu_000001',
      targetMemberId: null,
      startedAtBusinessMs: state.growth.businessMs,
      endsAtBusinessMs: state.growth.businessMs + CAMPAIGN_PILOT.durationMs,
      nextInviteAtBusinessMs: state.growth.businessMs + CAMPAIGN_PILOT.inviteIntervalMs,
      invitesSent: 0,
      slots: 3,
      reservedApples: 6,
      deferredInvites: 1,
      sentAtBusinessMs: [],
      status: 'active',
    };
    const sold = send(state, { type: 'ClaimRecovery' });
    const stopped = send(sold, { type: 'StopCampaign' });
    expect(reservedFruit(stopped, 'apple')).toBe(0);
    const before = stopped.growth.paidFruitBaseMinor;
    const after = send(stopped, { type: 'SellFruit', fruitId: 'apple', qty: stopped.inventory.fruits.apple ?? 0 });
    expect(after.growth.paidFruitBaseMinor - before).toBe(0);
  });
});

describe('v16 带 community 就拒绝', () => {
  it('完整对象也拒绝', () => {
    const state = playable();
    state.schemaVersion = 16;
    const text = envelopeText(state);
    const decoded = decodeEnvelope(text, { config });
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.detail).toContain('community');
  });
});
