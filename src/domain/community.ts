// #268 普通成员、统一报价池上的购买机会、12 小时需求和服务。
// 有效经营时间用 #209 的 growth.businessMs：离线、搜箱、揭晓都不推进，和订单暂停是同一套上下文。
// 下一片的活动邀请、券和赠果预留只留字段和调用点，本片不发、不扣。

import type { Command } from './commands';
import { producedFruitIds } from './config';
import type { GameConfig } from './config';
import type { DomainEvent } from './events';
import { payPendingGifts, releaseOpportunityHold, settleCampaignGift } from './campaign';
import { availableFruit, reservedFruit } from './fruit-reserve';
import { CAMPAIGN_PILOT, COMMUNITY_PILOT } from './growth-systems-pilot';
import type { HandlerResult } from './machine';
import { addLedger } from './machine';
import { scaleFloor } from './math';
import { ORDER_HISTORY_CAP } from './types';
import type {
  CommunityMember,
  CommunityOpportunity,
  CommunityOpportunityStatus,
  CommunityOriginKind,
  CommunityState,
  Customer,
  GameState,
  Order,
  OrderDemand,
  OrderStatus,
} from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

export function emptyCommunity(): CommunityState {
  return {
    pilotConfigId: 'm1-growth-systems-candidate-2',
    pilot: true,
    members: {},
    opportunities: {},
    openIds: [],
    ordinaryElapsedMs: 0,
    reservationBudget: 0,
    ordinaryBudget: 0,
    turn: 'reservation',
    campaign: null,
    inviteRng: null,
    opportunitySerial: 0,
    ordinarySerial: 0,
  };
}

function serial(prefix: 'po' | 'om', n: number): string {
  return `${prefix}_${String(n).padStart(6, '0')}`;
}

export function memberInCommunity(state: GameState, customerId: string): boolean {
  const member = state.community.members[customerId];
  if (member === undefined) return true;
  return member.inCommunity;
}

export function communityHeadcount(state: GameState): number {
  const ids = new Set<string>();
  for (const member of Object.values(state.community.members)) {
    if (member.inCommunity) ids.add(member.id);
  }
  for (const customer of Object.values(state.customers.byId)) {
    if (customer.joined !== null && memberInCommunity(state, customer.id)) ids.add(customer.id);
  }
  return ids.size;
}

export function recentBuyerCount(state: GameState): number {
  const ids = new Set<string>(Object.keys(state.growth.paidOpportunities));
  for (const member of Object.values(state.community.members)) {
    if (member.paidPurchases > 0) ids.add(member.id);
  }
  return ids.size;
}

export function openDemandCount(state: GameState, config?: GameConfig): number {
  let n = 0;
  for (const id of state.community.openIds) {
    const opp = state.community.opportunities[id];
    if (opp?.status !== 'pending') continue;
    if (config !== undefined && !demandVisible(config, opp)) continue;
    n += 1;
  }
  if (config !== undefined && !config.features.customerFlow) return n;
  for (const id of state.orders.offered) {
    const order = state.orders.byId[id];
    if (order?.sourceKind === 'customer' && opportunityForOrder(state, id) === null) n += 1;
  }
  return n;
}

export interface ServiceTone { label: string; detail: string }

export function serviceTone(member: CommunityMember): ServiceTone {
  if (!member.inCommunity) {
    return { label: '已离开', detail: member.leftNote === '' ? '已经离开社群。' : member.leftNote };
  }
  if (member.dissatisfaction >= 2) return { label: '在抱怨', detail: '下次需求请留意，还有机会补救。' };
  if (member.dissatisfaction === 1) {
    return { label: '上次没买到', detail: member.serviceNote === '' ? '上次的需求没满足。' : member.serviceNote };
  }
  const deal = member.paidPurchases > 0 ? `已经买过 ${member.paidPurchases} 次` : '在等下一次需求';
  return { label: '正常', detail: deal };
}

export function pendingRemainingMs(state: GameState, opp: CommunityOpportunity): number {
  return Math.max(0, opp.pendingExpiresAtBusinessMs - state.growth.businessMs);
}

export function opportunityForOrder(state: GameState, orderId: string): CommunityOpportunity | null {
  for (const opp of Object.values(state.community.opportunities)) {
    if (opp.orderId === orderId) return opp;
  }
  return null;
}

export function reservationUsesPilotTerms(state: GameState, orderId: string): boolean {
  const opp = opportunityForOrder(state, orderId);
  return opp !== null && !opp.legacy && opp.kind === 'reservation';
}

function namedMember(customer: Customer): CommunityMember {
  return {
    id: customer.id,
    kind: 'named',
    originKind: 'named',
    campaignId: null,
    inviteIndex: null,
    name: customer.name,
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
}

/** 玩家现在能不能看到这张需求。领域计时和手机社群用同一判断。 */
export function demandVisible(config: GameConfig, opp: CommunityOpportunity): boolean {
  if (!config.features.customerFlow) return false;
  const produced = producedFruitIds(config);
  for (const demand of opp.demands) {
    if (demand.kind === 'fruit' && !produced.has(demand.fruitId)) return false;
    if (!Number.isSafeInteger(demand.qty) || demand.qty <= 0) return false;
  }
  return true;
}

export function shiftHiddenDemands(state: GameState, config: GameConfig, delta: number): GameState {
  if (delta <= 0) return state;
  let opportunities = state.community.opportunities;
  let changed = false;
  for (const [id, opp] of Object.entries(opportunities)) {
    if (opp.legacy || demandVisible(config, opp)) continue;
    if (opp.status !== 'pending' && opp.status !== 'rejected') continue;
    changed = true;
    opportunities = {
      ...opportunities,
      [id]: {
        ...opp,
        visibleAtBusinessMs: opp.visibleAtBusinessMs + delta,
        pendingExpiresAtBusinessMs: opp.pendingExpiresAtBusinessMs + delta,
        blockedUntilBusinessMs: opp.blockedUntilBusinessMs === null ? null : opp.blockedUntilBusinessMs + delta,
      },
    };
  }
  return changed ? { ...state, community: { ...state.community, opportunities } } : state;
}

export function syncNamedMembers(state: GameState): GameState {
  let members = state.community.members;
  let changed = false;
  for (const customer of Object.values(state.customers.byId)) {
    if (customer.joined === null || members[customer.id] !== undefined) continue;
    members = { ...members, [customer.id]: namedMember(customer) };
    changed = true;
  }
  return changed ? { ...state, community: { ...state.community, members } } : state;
}

export function ensureNamedMember(state: GameState, customerId: string): GameState {
  const customer = state.customers.byId[customerId];
  if (customer === undefined || state.community.members[customerId] !== undefined) return state;
  return {
    ...state,
    community: { ...state.community, members: { ...state.community.members, [customerId]: namedMember(customer) } },
  };
}

/** 离群后再入群：保留原身份、首笔保护和奖励承诺。 */
export function restoreMember(state: GameState, customerId: string): GameState {
  const member = state.community.members[customerId];
  if (member === undefined || member.inCommunity) return state;
  const back = {
    ...state,
    community: {
      ...state.community,
      members: { ...state.community.members, [customerId]: { ...member, inCommunity: true } },
    },
  };
  return payPendingGifts(back, customerId);
}

export interface OrdinaryOrigin {
  kind: Exclude<CommunityOriginKind, 'named'>;
  campaignId?: string | null;
  inviteIndex?: number | null;
  name?: string;
}

export function addOrdinaryMember(state: GameState, origin: OrdinaryOrigin = { kind: 'fixture' }): { ok: true; state: GameState; memberId: string } | { ok: false; reason: string } {
  const count = Object.values(state.community.members).filter((member) => member.kind === 'ordinary').length;
  if (count >= COMMUNITY_PILOT.ordinaryMembersCap) return { ok: false, reason: '普通成员已满' };
  const serialNo = state.community.ordinarySerial + 1;
  const memberId = serial('om', serialNo);
  const member: CommunityMember = {
    id: memberId,
    kind: 'ordinary',
    originKind: origin.kind,
    campaignId: origin.campaignId ?? null,
    inviteIndex: origin.inviteIndex ?? null,
    name: origin.name ?? `街坊${serialNo}`,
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
  return {
    ok: true,
    memberId,
    state: {
      ...state,
      community: {
        ...state.community,
        ordinarySerial: serialNo,
        members: { ...state.community.members, [memberId]: member },
      },
    },
  };
}

function blocksMember(state: GameState, memberId: string, businessAt: number): boolean {
  for (const opp of Object.values(state.community.opportunities)) {
    if (opp.memberId !== memberId) continue;
    if (opp.status === 'pending' || opp.status === 'accepted') return true;
    if (opp.status === 'rejected' && !opp.serviceRecorded && opp.blockedUntilBusinessMs !== null && businessAt < opp.blockedUntilBusinessMs) return true;
  }
  for (const order of Object.values(state.orders.byId)) {
    if (order.customerId !== memberId) continue;
    if ((order.status === 'offered' || order.status === 'active') && opportunityForOrder(state, order.id) === null) return true;
  }
  return false;
}

function cooled(member: CommunityMember, businessAt: number): boolean {
  if (member.lastOfferedAtBusinessMs === null) return true;
  return businessAt - member.lastOfferedAtBusinessMs >= COMMUNITY_PILOT.repeatCooldownMs;
}

function byOfferThenId(a: CommunityMember, b: CommunityMember): number {
  const left = a.lastOfferedAtBusinessMs ?? -1;
  const right = b.lastOfferedAtBusinessMs ?? -1;
  if (left !== right) return left - right;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function reservationCandidates(state: GameState, businessAt: number): CommunityMember[] {
  return Object.values(state.customers.byId)
    .filter((customer) => customer.joined !== null)
    .map((customer) => state.community.members[customer.id])
    .filter((member): member is CommunityMember => member !== undefined && member.inCommunity && member.kind === 'named')
    .filter((member) => cooled(member, businessAt) && !blocksMember(state, member.id, businessAt))
    .sort(byOfferThenId);
}

export function ordinaryPendingCount(state: GameState): number {
  return state.community.openIds.filter((id) => {
    const opp = state.community.opportunities[id];
    return opp?.kind === 'ordinary' && opp.status === 'pending';
  }).length;
}

export function ordinaryCandidates(state: GameState, config: GameConfig, businessAt: number): CommunityMember[] {
  if (basketChoices(config).length === 0) return [];
  if (ordinaryPendingCount(state) >= COMMUNITY_PILOT.ordinaryPendingCap) return [];
  return Object.values(state.community.members)
    .filter((member) => member.kind === 'ordinary' && member.inCommunity && cooled(member, businessAt) && !blocksMember(state, member.id, businessAt))
    .sort(byOfferThenId);
}

function basketChoices(config: GameConfig): Array<{ fruitId: string; qty: number }> {
  const produced = producedFruitIds(config);
  return COMMUNITY_PILOT.baskets.filter((basket) => produced.has(basket.fruitId));
}

function quoteBasket(config: GameConfig, member: CommunityMember): { demands: OrderDemand[]; priceMinor: number; baseValueMinor: number } | null {
  const choices = basketChoices(config);
  const choice = choices[member.paidPurchases % Math.max(1, choices.length)];
  if (choice === undefined) return null;
  const fruit = config.fruits.find((item) => item.id === choice.fruitId);
  if (fruit === undefined) return null;
  const baseValueMinor = fruit.priceMinor * choice.qty;
  const priceMinor = scaleFloor(baseValueMinor, { num: COMMUNITY_PILOT.salePriceBp, den: 10_000 });
  return { demands: [{ kind: 'fruit', fruitId: choice.fruitId, qty: choice.qty }], priceMinor, baseValueMinor };
}

function rememberOffer(state: GameState, memberId: string, businessAt: number): GameState {
  const member = state.community.members[memberId];
  if (member === undefined) return state;
  return {
    ...state,
    community: {
      ...state.community,
      members: {
        ...state.community.members,
        [memberId]: { ...member, lastOfferedAtBusinessMs: businessAt },
      },
    },
  };
}

function pushOpportunity(state: GameState, opp: CommunityOpportunity, businessAt: number): GameState {
  const next = rememberOffer(state, opp.memberId, businessAt);
  return {
    ...next,
    community: {
      ...next.community,
      opportunitySerial: next.community.opportunitySerial + 1,
      opportunities: { ...next.community.opportunities, [opp.id]: opp },
      openIds: [...next.community.openIds, opp.id],
    },
  };
}

export function bindReservation(state: GameState, order: Order, businessAt: number): GameState {
  if (order.customerId === null) return state;
  const serialNo = state.community.opportunitySerial + 1;
  const opp: CommunityOpportunity = {
    id: serial('po', serialNo),
    memberId: order.customerId,
    kind: 'reservation',
    status: 'pending',
    orderId: order.id,
    visibleAtBusinessMs: businessAt,
    pendingExpiresAtBusinessMs: businessAt + COMMUNITY_PILOT.requestWaitMs,
    acceptedAtBusinessMs: null,
    fulfillExpiresAtBusinessMs: null,
    legacy: false,
    serviceRecorded: false,
    blockedUntilBusinessMs: null,
    demands: order.demands.map((demand) => ({ ...demand })),
    priceMinor: order.reward,
    baseValueMinor: 0,
    couponId: null,
  };
  return pushOpportunity(state, opp, businessAt);
}

export function placeOrdinary(state: GameState, config: GameConfig, member: CommunityMember, businessAt: number): GameState | null {
  const quote = quoteBasket(config, member);
  if (quote === null) return null;
  const serialNo = state.community.opportunitySerial + 1;
  const opp: CommunityOpportunity = {
    id: serial('po', serialNo),
    memberId: member.id,
    kind: 'ordinary',
    status: 'pending',
    orderId: null,
    visibleAtBusinessMs: businessAt,
    pendingExpiresAtBusinessMs: businessAt + COMMUNITY_PILOT.requestWaitMs,
    acceptedAtBusinessMs: null,
    fulfillExpiresAtBusinessMs: null,
    legacy: false,
    serviceRecorded: false,
    blockedUntilBusinessMs: null,
    demands: quote.demands,
    priceMinor: quote.priceMinor,
    baseValueMinor: quote.baseValueMinor,
    couponId: null,
  };
  return pushOpportunity(state, opp, businessAt);
}

export { scheduleCampaignInvites, publishCampaign, stopCampaign, startRevisit, claimCommunityGift, publishBlockReason, revisitBlockReason, campaignQuote } from './campaign';

function patchMember(state: GameState, memberId: string, patch: Partial<CommunityMember>): GameState {
  const member = state.community.members[memberId];
  if (member === undefined) return state;
  return {
    ...state,
    community: { ...state.community, members: { ...state.community.members, [memberId]: { ...member, ...patch } } },
  };
}

function patchOpp(state: GameState, oppId: string, patch: Partial<CommunityOpportunity>): GameState {
  const opp = state.community.opportunities[oppId];
  if (opp === undefined) return state;
  return {
    ...state,
    community: { ...state.community, opportunities: { ...state.community.opportunities, [oppId]: { ...opp, ...patch } } },
  };
}

function closeOpp(state: GameState, oppId: string, status: CommunityOpportunityStatus): GameState {
  const opp = state.community.opportunities[oppId];
  if (opp === undefined) return state;
  return {
    ...patchOpp(state, oppId, { status, demands: [], blockedUntilBusinessMs: null }),
    community: {
      ...patchOpp(state, oppId, { status, demands: [], blockedUntilBusinessMs: null }).community,
      openIds: state.community.openIds.filter((id) => id !== oppId),
    },
  };
}

function missRecord(opp: CommunityOpportunity): { fruitId: string; qty: number } | null {
  const fruit = opp.demands.find((demand) => demand.kind === 'fruit');
  if (fruit === undefined || fruit.kind !== 'fruit') return null;
  if (!Number.isSafeInteger(fruit.qty) || fruit.qty <= 0) return null;
  return { fruitId: fruit.fruitId, qty: fruit.qty };
}

/** 把未接报价移出池。不罚没、不加拒绝计数。历史裁剪和订单板同一上限。 */
export function retireOfferedOrder(state: GameState, orderId: string, status: Extract<OrderStatus, 'rejected' | 'expired'>): GameState {
  const order = state.orders.byId[orderId];
  if (order === undefined || order.status !== 'offered') return state;
  const done: Order = { ...order, status, remainingMs: null, frozenAmount: 0 };
  const history = [...state.orders.history, order.id];
  const byId = { ...state.orders.byId, [order.id]: done };
  const dropped = history.length - ORDER_HISTORY_CAP;
  for (const id of history.slice(0, Math.max(0, dropped))) delete byId[id];
  const retired: GameState = {
    ...state,
    orders: {
      offered: state.orders.offered.filter((id) => id !== order.id),
      active: state.orders.active.filter((id) => id !== order.id),
      byId,
      history: dropped > 0 ? history.slice(dropped) : history,
    },
  };
  return closeLegacyOpportunity(retired, orderId, status === 'expired' ? 'expired' : 'rejected');
}

function cancelUnaccepted(state: GameState, memberId: string, keepId: string): GameState {
  let next = state;
  for (const opp of Object.values(state.community.opportunities)) {
    if (opp.memberId !== memberId || opp.id === keepId) continue;
    if (opp.status !== 'pending' && opp.status !== 'rejected') continue;
    if (opp.orderId !== null) next = retireOfferedOrder(next, opp.orderId, 'rejected');
    next = closeOpp(next, opp.id, 'cancelled');
    next = patchOpp(next, opp.id, { serviceRecorded: true });
  }
  return next;
}

function recordService(state: GameState, oppId: string, kind: 'penalty' | 'fast' | 'ontime', note: string): GameState {
  const opp = state.community.opportunities[oppId];
  if (opp === undefined || opp.serviceRecorded || opp.legacy) return state;
  const member = state.community.members[opp.memberId];
  if (member === undefined) return patchOpp(state, oppId, { serviceRecorded: true });
  let points = member.dissatisfaction;
  let protection = member.firstDemandProtectionUsed;
  let serviceNote = member.serviceNote;
  let misses = member.misses;
  const missed = kind === 'penalty' ? missRecord(opp) : null;
  if (!protection) {
    protection = true;
    if (kind === 'penalty') {
      if (missed !== null) misses = [...misses, missed].slice(-3);
    } else points = Math.max(0, points - (kind === 'fast' ? COMMUNITY_PILOT.fastRelief : COMMUNITY_PILOT.onTimeRelief));
  } else if (kind === 'penalty') {
    points = Math.min(COMMUNITY_PILOT.leaveAt, points + 1);
    if (missed !== null) misses = [...misses, missed].slice(-3);
    serviceNote = note;
  } else {
    points = Math.max(0, points - (kind === 'fast' ? COMMUNITY_PILOT.fastRelief : COMMUNITY_PILOT.onTimeRelief));
    serviceNote = kind === 'fast' ? '及时送到，不满少了一些。' : '期限内送到了。';
  }
  let next = patchOpp(state, oppId, { serviceRecorded: true });
  next = patchMember(next, member.id, { dissatisfaction: points, firstDemandProtectionUsed: protection, serviceNote, misses });
  if (points >= COMMUNITY_PILOT.leaveAt && member.inCommunity) {
    const leftNote = '已经离开社群。已经接上的单、还没到期的券和该给的奖励会继续算。';
    next = patchMember(next, member.id, { inCommunity: false, leftNote, dissatisfaction: COMMUNITY_PILOT.leaveAt });
    next = cancelUnaccepted(next, member.id, oppId);
  }
  return next;
}

export function duePending(state: GameState, businessAt: number): CommunityOpportunity[] {
  return state.community.openIds
    .map((id) => state.community.opportunities[id])
    .filter((opp): opp is CommunityOpportunity => opp !== undefined && !opp.legacy && opp.status === 'pending' && businessAt >= opp.pendingExpiresAtBusinessMs);
}

export function dueRejections(state: GameState, businessAt: number): CommunityOpportunity[] {
  return Object.values(state.community.opportunities).filter((opp) =>
    !opp.legacy && opp.status === 'rejected' && !opp.serviceRecorded && opp.blockedUntilBusinessMs !== null && businessAt >= opp.blockedUntilBusinessMs);
}

export function markDemandLapsed(state: GameState, oppId: string): GameState {
  const opp = state.community.opportunities[oppId];
  if (opp === undefined || opp.legacy || opp.serviceRecorded || opp.status !== 'pending') return state;
  const note = '上次没买到。';
  let next = releaseOpportunityHold(state, opp);
  next = recordService(next, oppId, 'penalty', note);
  next = closeOpp(next, oppId, 'expired');
  next = patchOpp(next, oppId, { serviceRecorded: true });
  return next;
}

export function markRejectionSettled(state: GameState, oppId: string): GameState {
  const opp = state.community.opportunities[oppId];
  if (opp === undefined || opp.legacy || opp.serviceRecorded || opp.status !== 'rejected') return state;
  const note = '上次没买到。';
  let next = recordService(state, oppId, 'penalty', note);
  next = closeOpp(next, oppId, 'expired');
  next = patchOpp(next, oppId, { serviceRecorded: true });
  return next;
}

function closeLegacyOpportunity(state: GameState, orderId: string, status: CommunityOpportunityStatus): GameState {
  const opp = opportunityForOrder(state, orderId);
  if (opp === null || !opp.legacy || opp.serviceRecorded) return state;
  if (opp.status !== 'pending' && opp.status !== 'accepted') return state;
  const closed = closeOpp(state, opp.id, status);
  return patchOpp(closed, opp.id, { serviceRecorded: true });
}

export function noteAccepted(state: GameState, orderId: string): { state: GameState; durationMs: number | null } {
  const opp = opportunityForOrder(state, orderId);
  const order = state.orders.byId[orderId];
  if (opp?.legacy) {
    return {
      durationMs: null,
      state: patchOpp(state, opp.id, {
        status: 'accepted',
        acceptedAtBusinessMs: state.growth.businessMs,
        blockedUntilBusinessMs: null,
      }),
    };
  }
  if (opp === null || opp.kind !== 'reservation' || order === undefined) return { state, durationMs: null };
  const at = state.growth.businessMs;
  return {
    durationMs: COMMUNITY_PILOT.acceptedFulfillMs,
    state: patchOpp(state, opp.id, {
      status: 'accepted',
      acceptedAtBusinessMs: at,
      fulfillExpiresAtBusinessMs: at + COMMUNITY_PILOT.acceptedFulfillMs,
      blockedUntilBusinessMs: null,
    }),
  };
}

export function noteRejected(state: GameState, orderId: string): GameState {
  const opp = opportunityForOrder(state, orderId);
  if (opp === null) return state;
  if (opp.legacy) return closeOpp(patchOpp(state, opp.id, { serviceRecorded: true }), opp.id, 'rejected');
  return patchOpp(state, opp.id, {
    status: 'rejected',
    blockedUntilBusinessMs: opp.pendingExpiresAtBusinessMs,
  });
}

export function noteDelivered(state: GameState, order: Order, seq: number): { state: GameState; events: DomainEvent[] } {
  const opp = opportunityForOrder(state, order.id);
  if (opp === null || order.customerId === null) return { state, events: [] };
  return settlePaid(state, opp, order.reward, seq, order.customerId);
}

export function noteFailed(state: GameState, orderId: string, status: 'expired' | 'cancelled'): GameState {
  const opp = opportunityForOrder(state, orderId);
  if (opp === null || opp.serviceRecorded) return state;
  if (opp.legacy) return closeLegacyOpportunity(state, orderId, status === 'expired' ? 'failed' : 'cancelled');
  if (opp.status !== 'accepted') return state;
  const note = status === 'cancelled' ? '预约取消了，记一次没送到。' : '预约超时了，记一次没送到。';
  const recorded = recordService(state, opp.id, 'penalty', note);
  const closed = closeOpp(recorded, opp.id, status === 'expired' ? 'failed' : 'cancelled');
  return patchOpp(closed, opp.id, { serviceRecorded: true });
}

function settlePaid(state: GameState, opp: CommunityOpportunity, amountMinor: number, seq: number, memberId: string): { state: GameState; events: DomainEvent[] } {
  const at = state.growth.businessMs;
  const fast = at - opp.visibleAtBusinessMs <= COMMUNITY_PILOT.fastDeliveryMs;
  let next = opp.legacy ? state : recordService(state, opp.id, fast ? 'fast' : 'ontime', '');
  const member = next.community.members[memberId];
  if (member !== undefined) {
    next = patchMember(next, memberId, { paidPurchases: member.paidPurchases + 1 });
  }
  next = closeOpp(next, opp.id, 'delivered');
  next = patchOpp(next, opp.id, { serviceRecorded: true });
  if (amountMinor <= 0) return { state: next, events: [] };
  const event: DomainEvent = {
    type: 'CommunityPurchaseFulfilled',
    seq,
    eventId: `community:${opp.id}`,
    memberId,
    purchaseOpportunityId: opp.id,
    amountMinor,
  };
  return { state: next, events: [event] };
}

export function communityPoolExtra(state: GameState): number {
  return state.community.openIds.filter((id) => {
    const opp = state.community.opportunities[id];
    return opp?.status === 'pending' && opp.orderId === null;
  }).length;
}

function shortage(state: GameState, opp: CommunityOpportunity): string[] {
  const parts: string[] = [];
  for (const demand of opp.demands) {
    if (demand.kind !== 'fruit') continue;
    const owned = availableFruit(state, demand.fruitId);
    if (owned < demand.qty) parts.push(`${demand.fruitId} ${owned}/${demand.qty}`);
  }
  return parts;
}

export function fulfillCommunityBasket(state: GameState, cmd: Cmd<'FulfillCommunityBasket'>, config: GameConfig): HandlerResult {
  const id = typeof cmd.opportunityId === 'string' ? cmd.opportunityId : '';
  const opp = state.community.opportunities[id];
  if (opp === undefined) return fail('E_ORDER_NOT_FOUND', id);
  if ((opp.kind !== 'ordinary' && opp.kind !== 'campaign' && opp.kind !== 'revisit') || opp.status !== 'pending') return fail('E_ORDER_NOT_OFFERED', `${id} ${opp.status}`);
  if (!Number.isSafeInteger(opp.priceMinor) || opp.priceMinor < 0) return fail('E_INVALID_PARAMS', `price ${opp.priceMinor}`);
  if (!Number.isSafeInteger(opp.baseValueMinor) || opp.baseValueMinor < 0) return fail('E_INVALID_PARAMS', `base ${opp.baseValueMinor}`);
  for (const demand of opp.demands) {
    if (!Number.isSafeInteger(demand.qty) || demand.qty <= 0) return fail('E_INVALID_PARAMS', `qty ${demand.qty}`);
  }
  const gaps = shortage(state, opp);
  if (gaps.length > 0) return fail('E_ORDER_INSUFFICIENT', gaps.join(', '));
  const demand = opp.demands[0];
  if (demand === undefined || demand.kind !== 'fruit') return fail('E_INVALID_PARAMS', id);
  const cash = state.wallet.cash + opp.priceMinor;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');
  const seq = state.seq + 1;
  const fruits = { ...state.inventory.fruits, [demand.fruitId]: (state.inventory.fruits[demand.fruitId] ?? 0) - demand.qty };
  let next = addLedger(
    { ...state, wallet: { ...state.wallet, cash }, inventory: { ...state.inventory, fruits } },
    seq,
    opp.priceMinor,
    'community_sale',
    opp.id,
  );
  const paid = settlePaid(next, opp, opp.priceMinor, seq, opp.memberId);
  const gift = settleCampaignGift(paid.state, opp, seq);
  next = gift.state;
  const fruit = config.fruits.find((item) => item.id === demand.fruitId);
  if (fruit === undefined) return fail('E_INVALID_PARAMS', demand.fruitId);
  return {
    ok: true,
    state: next,
    events: [
      { type: 'FruitSold', seq, fruitId: demand.fruitId, qty: demand.qty, amount: opp.priceMinor },
      ...paid.events,
      ...gift.events,
    ],
    ref: opp.id,
  };
}

export function declineCommunityBasket(state: GameState, cmd: Cmd<'DeclineCommunityBasket'>): HandlerResult {
  const id = typeof cmd.opportunityId === 'string' ? cmd.opportunityId : '';
  const opp = state.community.opportunities[id];
  if (opp === undefined) return fail('E_ORDER_NOT_FOUND', id);
  if (opp.kind !== 'ordinary' || opp.status !== 'pending') return fail('E_ORDER_NOT_OFFERED', `${id} ${opp.status}`);
  const next = patchOpp(state, opp.id, { status: 'rejected', blockedUntilBusinessMs: opp.pendingExpiresAtBusinessMs });
  return {
    ok: true,
    state: { ...next, community: { ...next.community, openIds: next.community.openIds.filter((item) => item !== opp.id) } },
    events: [],
    ref: opp.id,
  };
}

export function communityErrors(state: GameState, config?: GameConfig): string[] {
  const v: string[] = [];
  const community = state.community;
  if (community === undefined) return ['community 缺失'];
  if (community.pilotConfigId !== 'm1-growth-systems-candidate-2' || community.pilot !== true) v.push('community 试跑标记无效');
  if (community.campaign !== null && community.campaign.status !== 'active' && community.campaign.status !== 'stopped' && community.campaign.status !== 'ended') {
    v.push('community.campaign 状态无效');
  }
  if (community.turn !== 'reservation' && community.turn !== 'ordinary') v.push('community.turn 无效');
  if (!Number.isSafeInteger(community.ordinaryElapsedMs) || community.ordinaryElapsedMs < 0) v.push('community.ordinaryElapsedMs 无效');
  if (!Number.isSafeInteger(community.reservationBudget) || community.reservationBudget < 0) v.push('community.reservationBudget 无效');
  if (!Number.isSafeInteger(community.ordinaryBudget) || community.ordinaryBudget < 0) v.push('community.ordinaryBudget 无效');
  const reservationCap = config ? config.orders.refillCount : 8;
  if (community.reservationBudget > reservationCap) v.push('预约预算超过一次窗口');
  if (community.ordinaryBudget > 1) v.push('普通销售预算超过一次窗口');
  const ordinary = Object.values(community.members).filter((member) => member.kind === 'ordinary');
  if (ordinary.length > COMMUNITY_PILOT.ordinaryMembersCap) v.push('普通成员超过 300');
  const open = new Set(community.openIds);
  for (const [id, member] of Object.entries(community.members)) {
    if (member.id !== id) v.push(`community.members.${id} 键不一致`);
    if (member.dissatisfaction < 0 || member.dissatisfaction > COMMUNITY_PILOT.leaveAt) v.push(`${id} 不满点数越界`);
    if (!Array.isArray(member.misses) || member.misses.length > 3 || member.misses.some((line) => typeof line.fruitId !== 'string' || !Number.isSafeInteger(line.qty) || line.qty <= 0)) v.push(`${id} 落空记录无效`);
    if (!member.inCommunity && member.dissatisfaction < COMMUNITY_PILOT.leaveAt && member.kind === 'ordinary' && member.leftNote === '' && member.dissatisfaction !== 0) {
      v.push(`${id} 离群说明缺失`);
    }
  }
  const unresolved = new Map<string, number>();
  const seenOpen = new Set<string>();
  for (const id of community.openIds) {
    if (seenOpen.has(id)) v.push(`openIds 重复 ${id}`);
    seenOpen.add(id);
    if (community.opportunities[id] === undefined) v.push(`openIds 引用了不存在的机会 ${id}`);
  }
  for (const [id, opp] of Object.entries(community.opportunities)) {
    if (opp.id !== id) v.push(`community.opportunities.${id} 键不一致`);
    if (community.members[opp.memberId] === undefined) v.push(`${id} 引用了不存在的成员`);
    if (!Number.isSafeInteger(opp.priceMinor) || opp.priceMinor < 0) v.push(`${id} 价格无效`);
    if (!Number.isSafeInteger(opp.baseValueMinor) || opp.baseValueMinor < 0) v.push(`${id} 基础价值无效`);
    for (const stamp of [opp.visibleAtBusinessMs, opp.pendingExpiresAtBusinessMs] as const) {
      if (!Number.isSafeInteger(stamp) || stamp < 0) v.push(`${id} 时点无效`);
    }
    for (const stamp of [opp.acceptedAtBusinessMs, opp.fulfillExpiresAtBusinessMs, opp.blockedUntilBusinessMs]) {
      if (stamp !== null && (!Number.isSafeInteger(stamp) || stamp < 0)) v.push(`${id} 时点无效`);
    }
    if (opp.demands.length === 0 && opp.status === 'pending') v.push(`${id} 待接需求是空的`);
    for (const demand of opp.demands) {
      if (!Number.isSafeInteger(demand.qty) || demand.qty <= 0) v.push(`${id} 需求数量无效`);
    }
    const live = opp.status === 'pending' || opp.status === 'accepted';
    if (live && opp.orderId !== null) {
      const order = state.orders.byId[opp.orderId];
      if (order === undefined || (order.status !== 'offered' && order.status !== 'active')) {
        v.push(`${id} 机会未结束，但订单已结束或不存在`);
      }
    }
    if (live && !seenOpen.has(id)) v.push(`${id} 活跃机会不在 openIds`);
    if (!live && opp.status !== 'rejected' && seenOpen.has(id)) v.push(`${id} 终态仍占着 openIds`);
    const active = opp.status === 'pending' || opp.status === 'accepted' || (opp.status === 'rejected' && !opp.serviceRecorded);
    if (active && !opp.legacy) unresolved.set(opp.memberId, (unresolved.get(opp.memberId) ?? 0) + 1);
    if (opp.status === 'pending' && !open.has(id) && opp.kind !== 'ordinary') {
      // ordinary decline drops openIds while the block remains
    }
    if ((opp.status === 'pending' || opp.status === 'accepted') && !open.has(id) && opp.status === 'pending' && opp.kind === 'ordinary' && opp.blockedUntilBusinessMs === null) {
      v.push(`${id} 待接小篮不在开放列表`);
    }
  }
  for (const [memberId, count] of unresolved) {
    if (count > 1) v.push(`${memberId} 有多个未决购买机会`);
  }
  if (config && ordinaryPendingCount(state) > COMMUNITY_PILOT.ordinaryPendingCap) v.push('普通待处理超过 2');
  if (reservedFruit(state, 'apple') > (state.inventory.fruits.apple ?? 0)) v.push('预留苹果超过库存');
  const rng = community.inviteRng;
  if (rng !== null && (rng.algo !== 'sfc32' || rng.s.length !== 4 || rng.s.some((n) => !Number.isSafeInteger(n) || n < 0 || n > 0xffff_ffff))) {
    v.push('邀请随机状态无效');
  }
  const campaign = community.campaign;
  if (campaign !== null) {
    if (community.members[campaign.referrerId] === undefined) v.push('活动推荐人不存在');
    if (campaign.targetMemberId !== null && community.members[campaign.targetMemberId] === undefined) v.push('回访对象不存在');
    if (!Number.isSafeInteger(campaign.reservedApples) || campaign.reservedApples < 0) v.push('活动预留数量无效');
    if (campaign.sentAtBusinessMs.length !== campaign.invitesSent) v.push('邀请时点和次数不一致');
    if (campaign.sentAtBusinessMs.length > 3) v.push('邀请次数超过 3');
    const offsets = campaign.sentAtBusinessMs.map((time) => time - campaign.startedAtBusinessMs);
    for (let index = 0; index < offsets.length; index++) {
      const offset = offsets[index] ?? 0;
      const previous = offsets[index - 1];
      if (offset < 0 || offset > 360_000 || offset % CAMPAIGN_PILOT.inviteIntervalMs !== 0) v.push('邀请时点不在格上');
      if (previous !== undefined && offset <= previous) v.push('邀请时点没有严格递增');
    }
  }
  for (const member of Object.values(community.members)) {
    for (const reward of member.rewards) {
      if (!Number.isSafeInteger(reward.qty) || reward.qty <= 0) v.push(`${member.id} 赠果数量无效`);
      if (reward.fruitId === '') v.push(`${member.id} 赠果缺少水果`);
    }
    for (const coupon of member.coupons) {
      if (coupon.campaignId === '') v.push(`${member.id} 券没有活动`);
      if (!Number.isSafeInteger(coupon.discountBp) || coupon.discountBp < 0) v.push(`${member.id} 券折扣无效`);
      if (coupon.opportunityId !== null && community.opportunities[coupon.opportunityId] === undefined) v.push(`${member.id} 券指向不存在的机会`);
    }
  }
  return v;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** v16→v17：补社群板。旧订单、保证金和承诺原样；并发报价标成旧单，不追罚。不造普通成员。 */
export function communityFromV16(raw: Record<string, unknown>): CommunityState {
  if (isRecord(raw.community) && raw.community.pilotConfigId === 'm1-growth-systems-candidate-2') {
    return raw.community as unknown as CommunityState;
  }
  const community = emptyCommunity();
  const customers = isRecord(raw.customers) && isRecord(raw.customers.byId) ? raw.customers.byId : {};
  for (const [id, value] of Object.entries(customers)) {
    if (!isRecord(value) || value.joined === null || value.joined === undefined) continue;
    community.members[id] = {
      ...namedMember({ id, name: typeof value.name === 'string' ? value.name : '街坊' } as Customer),
      id,
    };
  }
  const orders = isRecord(raw.orders) && isRecord(raw.orders.byId) ? raw.orders.byId : {};
  const offered = new Set(Array.isArray(raw.orders) ? [] : isRecord(raw.orders) && Array.isArray(raw.orders.offered) ? raw.orders.offered : []);
  const active = new Set(isRecord(raw.orders) && Array.isArray(raw.orders.active) ? raw.orders.active : []);
  for (const [orderId, value] of Object.entries(orders)) {
    if (!isRecord(value) || typeof value.customerId !== 'string') continue;
    if (value.status !== 'offered' && value.status !== 'active') continue;
    if (!offered.has(orderId) && !active.has(orderId)) continue;
    if (community.members[value.customerId] === undefined) continue;
    const serialNo = community.opportunitySerial + 1;
    const status: CommunityOpportunityStatus = active.has(orderId) ? 'accepted' : 'pending';
    const demands = Array.isArray(value.demands) ? value.demands as OrderDemand[] : [];
    const opp: CommunityOpportunity = {
      id: serial('po', serialNo),
      memberId: value.customerId,
      kind: 'reservation',
      status,
      orderId,
      visibleAtBusinessMs: 0,
      pendingExpiresAtBusinessMs: 0,
      acceptedAtBusinessMs: status === 'accepted' ? 0 : null,
      fulfillExpiresAtBusinessMs: null,
      legacy: true,
      serviceRecorded: false,
      blockedUntilBusinessMs: null,
      demands,
      priceMinor: typeof value.reward === 'number' ? value.reward : 0,
      baseValueMinor: 0,
      couponId: null,
    };
    community.opportunitySerial = serialNo;
    community.opportunities[opp.id] = opp;
    community.openIds.push(opp.id);
  }
  return community;
}
