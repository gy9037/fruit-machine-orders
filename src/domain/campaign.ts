// #268 老客带新与回访。发布时立刻扣 2 币，不记尚未扣款的现金义务。
// 邀请抽签用 community.inviteRng：从主随机状态派生一次，之后只推进这份并写入存档。
import type { Command } from './commands';
import { CAMPAIGN_PILOT } from './growth-systems-pilot';
import { COMMUNITY_PILOT } from './growth-systems-pilot';
import { availableFruit } from './fruit-reserve';
import type { DomainEvent } from './events';
import { addLedger } from './machine';
import type { HandlerResult } from './machine';
import { scaleFloor } from './math';
import { deriveRng, nextInt } from './rng';
import type { GameConfig } from './config';
import type {
  CommunityCampaign,
  CommunityCoupon,
  CommunityMember,
  CommunityOpportunity,
  CommunityReward,
  GameState,
} from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

export function campaignQuote(config: GameConfig): { baseMinor: number; normalMinor: number; paidMinor: number } | null {
  const fruit = config.fruits.find((item) => item.id === 'apple');
  if (fruit === undefined) return null;
  const baseMinor = fruit.priceMinor * CAMPAIGN_PILOT.firstBasketAppleQty;
  const normalMinor = scaleFloor(baseMinor, { num: CAMPAIGN_PILOT.normalPriceBp, den: 10_000 });
  const paidMinor = scaleFloor(normalMinor, { num: 10_000 - CAMPAIGN_PILOT.discountBp, den: 10_000 });
  return { baseMinor, normalMinor, paidMinor };
}

export function reservedAppleTotal(state: GameState): number {
  return availableFruit(state, 'apple') === 0 && (state.inventory.fruits.apple ?? 0) === 0
    ? 0
    : (state.inventory.fruits.apple ?? 0) - availableFruit(state, 'apple');
}

function ordinaryCount(state: GameState): number {
  return Object.values(state.community.members).filter((member) => member.kind === 'ordinary').length;
}

function poolHasRoom(state: GameState, config: GameConfig): boolean {
  const offered = state.orders.offered.filter((id) => config.features.publicOrders || state.orders.byId[id]?.sourceKind !== 'public').length;
  const baskets = state.community.openIds.filter((id) => {
    const opp = state.community.opportunities[id];
    return opp?.status === 'pending' && opp.orderId === null;
  }).length;
  return offered + baskets < config.orders.poolCap;
}

function paidReferrer(state: GameState, member: CommunityMember): boolean {
  if (!member.inCommunity) return false;
  if (member.paidPurchases > 0) return true;
  return (state.growth.paidOpportunities[member.id]?.length ?? 0) > 0;
}

export function publishBlockReason(state: GameState, config: GameConfig, referrerId: string): string | null {
  const quote = campaignQuote(config);
  if (quote === null) return '没有苹果可以做首单';
  const referrer = state.community.members[referrerId];
  if (referrer === undefined || !paidReferrer(state, referrer)) return '需要一位已经入群、并且真实付过费的推荐人';
  if (referrer.campaignReadyAtBusinessMs !== null && state.growth.businessMs < referrer.campaignReadyAtBusinessMs) return '这位推荐人还在冷却';
  if (state.wallet.cash < CAMPAIGN_PILOT.feeMinor) return '钱不够 2 币';
  const hold = CAMPAIGN_PILOT.slots * CAMPAIGN_PILOT.referrerGiftAppleQty;
  if (availableFruit(state, 'apple') < hold) return '可用苹果不够 6 个';
  if (!poolHasRoom(state, config)) return '普通报价的池位已经满了';
  if (ordinaryCount(state) >= COMMUNITY_PILOT.ordinaryMembersCap) return '普通成员已经满 300 人';
  if (state.community.campaign?.status === 'active') return '已经有活动在进行';
  return null;
}

export function revisitBlockReason(state: GameState, config: GameConfig, memberId: string): string | null {
  const member = state.community.members[memberId];
  if (member === undefined || member.kind !== 'ordinary' || member.inCommunity) return '只能回访已经离开的普通成员';
  if (member.campaignReadyAtBusinessMs !== null && state.growth.businessMs < member.campaignReadyAtBusinessMs) return '这位成员还在冷却';
  if (state.wallet.cash < CAMPAIGN_PILOT.feeMinor) return '钱不够 2 币';
  if (!poolHasRoom(state, config)) return '普通报价的池位已经满了';
  if (state.community.campaign?.status === 'active') return '已经有活动在进行';
  return null;
}

function patchCampaign(state: GameState, campaign: CommunityCampaign | null): GameState {
  return { ...state, community: { ...state.community, campaign } };
}

function patchMember(state: GameState, memberId: string, patch: Partial<CommunityMember>): GameState {
  const member = state.community.members[memberId];
  if (member === undefined) return state;
  return {
    ...state,
    community: { ...state.community, members: { ...state.community.members, [memberId]: { ...member, ...patch } } },
  };
}

function ensureRng(state: GameState): GameState {
  if (state.community.inviteRng !== null) return state;
  return { ...state, community: { ...state.community, inviteRng: deriveRng(state.rng, 'community.campaign') } };
}

function chargeFee(state: GameState, seq: number, ref: string): GameState {
  return addLedger(
    { ...state, wallet: { ...state.wallet, cash: state.wallet.cash - CAMPAIGN_PILOT.feeMinor } },
    seq,
    -CAMPAIGN_PILOT.feeMinor,
    'campaign_fee',
    ref,
  );
}

export function publishCampaign(state: GameState, cmd: Cmd<'PublishCampaign'>, config: GameConfig): HandlerResult {
  const referrerId = typeof cmd.referrerId === 'string' ? cmd.referrerId : '';
  const reason = publishBlockReason(state, config, referrerId);
  if (reason !== null) return fail('E_INVALID_PARAMS', reason);
  const seq = state.seq + 1;
  const now = state.growth.businessMs;
  const id = `cp_${String(seq).padStart(6, '0')}`;
  const campaign: CommunityCampaign = {
    id,
    kind: 'bring-new',
    referrerId,
    targetMemberId: null,
    startedAtBusinessMs: now,
    endsAtBusinessMs: now + CAMPAIGN_PILOT.durationMs,
    nextInviteAtBusinessMs: now,
    invitesSent: 0,
    slots: CAMPAIGN_PILOT.slots,
    reservedApples: CAMPAIGN_PILOT.slots * CAMPAIGN_PILOT.referrerGiftAppleQty,
    deferredInvites: 0,
    status: 'active',
  };
  const next = patchCampaign(chargeFee(ensureRng(state), seq, id), campaign);
  return { ok: true, state: next, events: [], ref: id };
}

function closeCampaign(state: GameState, status: 'stopped' | 'ended'): GameState {
  const campaign = state.community.campaign;
  if (campaign === null || campaign.status !== 'active') return state;
  const now = state.growth.businessMs;
  const readyAt = now + CAMPAIGN_PILOT.cooldownMs;
  let next = patchCampaign(state, { ...campaign, status, reservedApples: 0 });
  const cooled = campaign.kind === 'revisit' ? campaign.targetMemberId : campaign.referrerId;
  if (cooled !== null) next = patchMember(next, cooled, { campaignReadyAtBusinessMs: readyAt });
  return next;
}

export function stopCampaign(state: GameState, _cmd: Cmd<'StopCampaign'>): HandlerResult {
  if (state.community.campaign?.status !== 'active') return fail('E_INVALID_PARAMS', '没有正在进行的活动');
  return { ok: true, state: closeCampaign(state, 'stopped'), events: [], ref: state.community.campaign.id };
}

function issueCoupon(
  state: GameState,
  config: GameConfig,
  member: CommunityMember,
  kind: 'campaign' | 'revisit',
  couponKind: 'first-order' | 'revisit',
  businessAt: number,
): GameState | null {
  const quote = campaignQuote(config);
  if (quote === null || !poolHasRoom(state, config)) return null;
  const serialNo = state.community.opportunitySerial + 1;
  const oppId = `po_${String(serialNo).padStart(6, '0')}`;
  const couponId = `cc_${String(serialNo).padStart(6, '0')}`;
  const coupon: CommunityCoupon = {
    id: couponId,
    kind: couponKind,
    campaignId: state.community.campaign?.id ?? '',
    discountBp: CAMPAIGN_PILOT.discountBp,
    expiresAtBusinessMs: businessAt + CAMPAIGN_PILOT.couponDurationMs,
    status: 'open',
    opportunityId: oppId,
  };
  const opp: CommunityOpportunity = {
    id: oppId,
    memberId: member.id,
    kind,
    status: 'pending',
    orderId: null,
    visibleAtBusinessMs: businessAt,
    pendingExpiresAtBusinessMs: businessAt + CAMPAIGN_PILOT.couponDurationMs,
    acceptedAtBusinessMs: null,
    fulfillExpiresAtBusinessMs: null,
    legacy: false,
    serviceRecorded: false,
    blockedUntilBusinessMs: null,
    demands: [{ kind: 'fruit', fruitId: 'apple', qty: CAMPAIGN_PILOT.firstBasketAppleQty }],
    priceMinor: quote.paidMinor,
    baseValueMinor: quote.baseMinor,
    couponId,
  };
  const withMember = patchMember(state, member.id, {
    coupons: [...member.coupons, coupon],
    lastOfferedAtBusinessMs: businessAt,
    inCommunity: true,
  });
  return {
    ...withMember,
    community: {
      ...withMember.community,
      opportunitySerial: serialNo,
      opportunities: { ...withMember.community.opportunities, [oppId]: opp },
      openIds: [...withMember.community.openIds, oppId],
    },
  };
}

export function startRevisit(state: GameState, cmd: Cmd<'StartRevisit'>, config: GameConfig): HandlerResult {
  const memberId = typeof cmd.memberId === 'string' ? cmd.memberId : '';
  const reason = revisitBlockReason(state, config, memberId);
  if (reason !== null) return fail('E_INVALID_PARAMS', reason);
  const member = state.community.members[memberId]!;
  const seq = state.seq + 1;
  const now = state.growth.businessMs;
  const id = `cp_${String(seq).padStart(6, '0')}`;
  const campaign: CommunityCampaign = {
    id,
    kind: 'revisit',
    referrerId: memberId,
    targetMemberId: memberId,
    startedAtBusinessMs: now,
    endsAtBusinessMs: now + CAMPAIGN_PILOT.couponDurationMs,
    nextInviteAtBusinessMs: now + CAMPAIGN_PILOT.couponDurationMs,
    invitesSent: 1,
    slots: 1,
    reservedApples: 0,
    deferredInvites: 0,
    status: 'active',
  };
  const charged = patchCampaign(chargeFee(ensureRng(state), seq, id), campaign);
  const issued = issueCoupon(charged, config, { ...member, inCommunity: true }, 'revisit', 'revisit', now);
  if (issued === null) return fail('E_INVALID_PARAMS', '普通报价的池位已经满了');
  return { ok: true, state: issued, events: [], ref: id };
}

function acceptProspect(state: GameState, config: GameConfig, campaign: CommunityCampaign, businessAt: number, inviteIndex: number): GameState | null {
  if (ordinaryCount(state) >= COMMUNITY_PILOT.ordinaryMembersCap) return null;
  const serialNo = state.community.ordinarySerial + 1;
  const memberId = `om_${String(serialNo).padStart(6, '0')}`;
  const member: CommunityMember = {
    id: memberId,
    kind: 'ordinary',
    originKind: 'campaign',
    campaignId: campaign.id,
    inviteIndex,
    name: `新客${inviteIndex}`,
    inCommunity: true,
    paidPurchases: 0,
    lastOfferedAtBusinessMs: null,
    dissatisfaction: 0,
    firstDemandProtectionUsed: false,
    serviceNote: '',
    leftNote: '',
    campaignReadyAtBusinessMs: null,
    misses: [],
    coupons: [],
    rewards: [],
  };
  const withMember: GameState = {
    ...state,
    community: {
      ...state.community,
      ordinarySerial: serialNo,
      members: { ...state.community.members, [memberId]: member },
    },
  };
  const issued = issueCoupon(withMember, config, member, 'campaign', 'first-order', businessAt);
  if (issued === null) return null;
  const reward: CommunityReward = {
    id: `cr_${memberId}`,
    campaignId: campaign.id,
    fruitId: 'apple',
    qty: CAMPAIGN_PILOT.referrerGiftAppleQty,
    status: 'reserved',
  };
  const referrer = issued.community.members[campaign.referrerId];
  if (referrer === undefined) return null;
  return patchMember(issued, referrer.id, { rewards: [...referrer.rewards, reward] });
}

function skippedInviteSlots(campaign: CommunityCampaign, until: number): number {
  let count = 0;
  let cursor = campaign.nextInviteAtBusinessMs;
  while (cursor < until && campaign.invitesSent + count < campaign.slots) {
    count += 1;
    cursor += CAMPAIGN_PILOT.inviteIntervalMs;
  }
  return count;
}

export function scheduleCampaignInvites(state: GameState, config: GameConfig, businessAt: number, _seq: number): { state: GameState; events: DomainEvent[] } {
  const campaign = state.community.campaign;
  if (campaign === null || campaign.status !== 'active') return { state, events: [] };
  if (campaign.kind === 'revisit') return { state, events: [] };
  if (businessAt >= campaign.endsAtBusinessMs) {
    const skipped = skippedInviteSlots(campaign, campaign.endsAtBusinessMs);
    const noted = patchCampaign(state, { ...campaign, deferredInvites: campaign.deferredInvites + skipped });
    return { state: closeCampaign(noted, 'ended'), events: [] };
  }
  if (campaign.invitesSent >= campaign.slots || businessAt < campaign.nextInviteAtBusinessMs) return { state, events: [] };
  if (!poolHasRoom(state, config)) {
    const interval = CAMPAIGN_PILOT.inviteIntervalMs;
    const steps = Math.floor((businessAt - campaign.nextInviteAtBusinessMs) / interval) + 1;
    const nextAt = campaign.nextInviteAtBusinessMs + steps * interval;
    const deferred = { ...campaign, deferredInvites: campaign.deferredInvites + steps };
    if (nextAt >= campaign.endsAtBusinessMs) return { state: closeCampaign(patchCampaign(state, deferred), 'ended'), events: [] };
    return { state: patchCampaign(state, { ...deferred, nextInviteAtBusinessMs: nextAt }), events: [] };
  }
  const ready = ensureRng(state);
  const draw = nextInt(ready.community.inviteRng!, 10_000);
  const inviteIndex = campaign.invitesSent + 1;
  let next: GameState = { ...ready, community: { ...ready.community, inviteRng: draw.rng } };
  const accepted = draw.value < CAMPAIGN_PILOT.joinChanceBp;
  if (accepted) {
    const joined = acceptProspect(next, config, campaign, businessAt, inviteIndex);
    if (joined === null) {
      const pushed = campaign.nextInviteAtBusinessMs + CAMPAIGN_PILOT.inviteIntervalMs;
      return { state: patchCampaign(next, { ...campaign, nextInviteAtBusinessMs: pushed, deferredInvites: campaign.deferredInvites + 1 }), events: [] };
    }
    next = joined;
  }
  const current = next.community.campaign ?? campaign;
  const reservedApples = Math.max(0, current.reservedApples - CAMPAIGN_PILOT.referrerGiftAppleQty);
  const updated: CommunityCampaign = {
    ...current,
    invitesSent: inviteIndex,
    reservedApples,
    nextInviteAtBusinessMs: campaign.nextInviteAtBusinessMs + CAMPAIGN_PILOT.inviteIntervalMs,
  };
  next = patchCampaign(next, updated.invitesSent >= updated.slots ? updated : updated);
  if (updated.nextInviteAtBusinessMs >= updated.endsAtBusinessMs && updated.invitesSent >= updated.slots) {
    // 次数用完后仍保留到结束时间，已发券继续有效；未发名额的预留已经在上面减掉。
  }
  return { state: next, events: [] };
}

export function releaseOpportunityHold(state: GameState, opp: CommunityOpportunity): GameState {
  if (opp.kind !== 'campaign' && opp.kind !== 'revisit') return state;
  let next = state;
  for (const member of Object.values(state.community.members)) {
    const reward = member.rewards.find((item) => item.id === `cr_${opp.memberId}` && item.status === 'reserved');
    if (reward === undefined) continue;
    next = patchMember(next, member.id, {
      rewards: member.rewards.map((item) => item.id === reward.id ? { ...item, status: 'released' } : item),
    });
  }
  const buyer = next.community.members[opp.memberId];
  if (buyer !== undefined && opp.couponId !== null) {
    next = patchMember(next, buyer.id, {
      coupons: buyer.coupons.map((coupon) => coupon.id === opp.couponId ? { ...coupon, status: 'expired' } : coupon),
    });
  }
  return next;
}

export function settleCampaignGift(state: GameState, opp: CommunityOpportunity, seq: number): { state: GameState; events: DomainEvent[] } {
  if (opp.kind !== 'campaign' && opp.kind !== 'revisit') return { state, events: [] };
  const events: DomainEvent[] = [];
  let next = state;
  const buyer = next.community.members[opp.memberId];
  if (buyer !== undefined && opp.couponId !== null) {
    next = patchMember(next, buyer.id, {
      coupons: buyer.coupons.map((coupon) => coupon.id === opp.couponId ? { ...coupon, status: 'used' } : coupon),
    });
  }
  if (opp.kind === 'campaign') {
    events.push({
      type: 'CampaignFirstOrderPaid',
      seq,
      eventId: `campaign-first:${opp.id}`,
      buyerId: opp.memberId,
      campaignId: buyer?.campaignId ?? '',
      purchaseOpportunityId: opp.id,
      amountMinor: opp.priceMinor,
    });
    for (const member of Object.values(next.community.members)) {
      const reward = member.rewards.find((item) => item.id === `cr_${opp.memberId}` && item.status === 'reserved');
      if (reward === undefined) continue;
      if (member.inCommunity) {
        const owned = next.inventory.fruits.apple ?? 0;
        next = {
          ...next,
          inventory: { ...next.inventory, fruits: { ...next.inventory.fruits, apple: owned - reward.qty } },
        };
        next = patchMember(next, member.id, {
          rewards: member.rewards.map((item) => item.id === reward.id ? { ...item, status: 'paid' } : item),
        });
      } else {
        next = patchMember(next, member.id, {
          rewards: member.rewards.map((item) => item.id === reward.id ? { ...item, status: 'payable' } : item),
        });
      }
    }
  }
  return { state: next, events };
}

export function claimCommunityGift(state: GameState, cmd: Cmd<'ClaimCommunityGift'>): HandlerResult {
  const rewardId = typeof cmd.rewardId === 'string' ? cmd.rewardId : '';
  for (const member of Object.values(state.community.members)) {
    const reward = member.rewards.find((item) => item.id === rewardId);
    if (reward === undefined || reward.status !== 'payable') continue;
    const owned = state.inventory.fruits[reward.fruitId] ?? 0;
    if (owned < reward.qty) return fail('E_INSUFFICIENT_FRUIT', reward.fruitId);
    const next = patchMember(
      { ...state, inventory: { ...state.inventory, fruits: { ...state.inventory.fruits, [reward.fruitId]: owned - reward.qty } } },
      member.id,
      { rewards: member.rewards.map((item) => item.id === reward.id ? { ...item, status: 'paid' } : item) },
    );
    return { ok: true, state: next, events: [], ref: reward.id };
  }
  return fail('E_INVALID_PARAMS', rewardId);
}
