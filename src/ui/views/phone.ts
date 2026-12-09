import { redDot, unreadPhone } from '../notifications';
// 手机社群：四页签共用同一部手机与左库存板，只读当前 GameState。
// #139 Page2 L07/L09 / R23：群聊气泡只由真实入群、归属预定与来访生成；接单/拒绝直接走既有
// AcceptOrder／RejectOrder，成功后才出现主角回应，按钮随状态消失，不重复处理。客户累计收入只汇
// 总该客户已入账的 order_reward 与 customer_purchase，不写好感、关系或利润；账本/订单历史截断时
// 显示下限或“暂无记录”，不伪造金额。价目只列四果与 R18 六个道具，未入本轮收购用破折号。

import { acceptedReward, campaignQuote, communityHeadcount, COMMUNITY_PILOT, CAMPAIGN_PILOT, demandVisible, LEDGER_CAP, lowPriceQuote, openDemandCount, opportunityForOrder, pendingRemainingMs, publishBlockReason, recentBuyerCount, reservedFruit, revisitBlockReason } from '../../domain';
import type { CommunityMember, CommunityOpportunity, Customer, GameState, Order, OrderDemand } from '../../domain';
import { inventoryFruitIcon } from '../assets';
import { available, trial } from '../ctx';
import type { Ctx, PhoneTab } from '../ctx';
import { communityTime, duration, esc, fruitName, hms, itemName, money } from '../format';
import { preferenceUpdateNote, visibleFruits } from '../fruits';
import { isRegular, regularProgress, regularProgressText } from '../regular-progress';
import { customerArt, pageArt, selfAvatarArt } from '../page-art';
import { hudWallet } from '../hud';
import { demandLabel, demandOwned, orderCustomer, orderTitle } from './shell';
import { orderAcceptNote, orderBoard } from './orders';
import { systemNav } from './system';
import { currentVisit, joinedCount, preferenceText, preferenceValue } from './visit';

const TABS: ReadonlyArray<{ id: PhoneTab; label: string; art: string }> = [
  { id: 'chat', label: '群聊', art: 'phone-tab-icon-chat' },
  { id: 'orders', label: '订单', art: 'phone-tab-icon-orders' },
  { id: 'customers', label: '客户', art: 'phone-tab-icon-customers' },
  { id: 'prices', label: '价目', art: 'phone-tab-icon-prices' },
];

const TITLES: Record<PhoneTab, string> = {
  chat: '街坊水果群',
  orders: '订单',
  customers: '客户',
  prices: '价目',
};

/** 画外栏页名沿用 R18“手机 · 群聊”口径；屏内 h1 仍是完整页名。 */
const PAGE_NAMES: Record<PhoneTab, string> = {
  chat: '群聊',
  orders: '订单',
  customers: '客户',
  prices: '价目',
};

const JOIN_METHOD: Record<'gift' | 'recommend' | 'purchase', string> = {
  gift: '请他尝果',
  recommend: '推荐购买',
  purchase: '推荐购买',
};

/** R18 价目六个道具：名称、低价兜售与当前收购轮都从真实目录/收购状态读取。 */
const PRICE_ITEMS = [
  'phillips_screwdriver',
  'no_clean_flux',
  'digital_multimeter',
  'ferrule_crimper',
  'slotted_optical_sensor',
  'incremental_rotary_encoder',
] as const;

const at = (x: number, y: number, w: number, h: number): string => `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;

/** 价目/收入固定两位小数：0 → 0.00，1 → 1.00；不改变 money() 在其他页面的整数省略。 */
const fixed2 = (minor: number, scale: number): string => (minor / scale).toFixed(2);

function tabButton(id: PhoneTab, label: string, art: string, active: PhoneTab, unread = false): string {
  const selected = active === id;
  return `<button type="button" role="tab" id="phone-tab-${id}" aria-controls="phone-panel-${id}" aria-selected="${selected}" tabindex="${selected ? '0' : '-1'}" class="phone-tab" data-action="phone-tab" data-arg="${id}">${pageArt(art, 'phone-tab-icon')}<span class="phone-tab-label">${esc(label)}</span>${unread ? redDot(`phone-${id}-dot`, '有未读内容') : ''}</button>`;
}

/** 群聊与客户页共用的只读熟客进度行；与成员数分开，不加焦点或播报。 */
function progressLine(s: GameState, where: 'chat' | 'customers'): string {
  return `<p class="phone-note phone-progress" data-testid="phone-regular-progress-${where}">${esc(regularProgressText(regularProgress(s)))}</p>`;
}

function memberStrip(joined: Customer[]): string {
  if (joined.length === 0) return '';
  const rows = joined
    .map(
      (c) =>
        `<span class="phone-member"><i aria-hidden="true">${customerArt(c.candidateKey, true) || esc(c.name.slice(0, 1))}</i><span class="phone-member-name">${esc(c.name)}</span>${isRegular(c) ? '<small>熟客</small>' : ''}</span>`,
    )
    .join('');
  return `<div class="phone-members" data-testid="phone-chat-members">${rows}</div>`;
}

function demandUnit(d: OrderDemand): string {
  return d.kind === 'fruit' ? '个' : '件';
}

/** 群聊请求正文：只把真实订单需求转成一句自然语言，不补客户私聊或示例消息。 */
function requestText(ctx: Ctx, order: Order): string {
  return `想订${order.demands.map((d) => `${demandLabel(ctx, d)}${d.qty}${demandUnit(d)}`).join('、')}。`;
}

function acceptedText(ctx: Ctx, order: Order): string {
  const reward = acceptedReward(ctx.state!, order, ctx.config);
  return `<span class="pay">报酬 <b class="num">${money(reward, ctx.scale)}</b> 币</span>`;
}

/** 群聊里一张订单的计时。时长和剩余都写成时:分:秒。 */
export function chatOrderClock(s: GameState, order: Order): string {
  const opp = opportunityForOrder(s, order.id);
  if (opp !== null && !opp.legacy && order.status === 'offered') {
    return `需求还剩 ${hms(pendingRemainingMs(s, opp))}。接单后 ${hms(COMMUNITY_PILOT.acceptedFulfillMs)} 内交货。`;
  }
  if (opp?.legacy && order.status === 'offered') return `这是旧单，接单后仍按原来的期限：${hms(order.durationMs)}。`;
  if (order.status === 'active') {
    const label = opp?.legacy ? '旧单剩余时间' : '还剩';
    return `${label} ${hms(order.remainingMs ?? 0)}。`;
  }
  if (order.status === 'offered') return `接单后 ${hms(order.durationMs)} 内交货（离线／搜箱暂停）。`;
  return '';
}

function offerTiming(s: GameState, order: Order): string {
  const text = chatOrderClock(s, order);
  if (text === '') return '';
  const opp = opportunityForOrder(s, order.id);
  const testid = opp !== null && !opp.legacy && order.status === 'offered'
    ? `demand-remaining-${order.id}`
    : opp?.legacy && order.status === 'offered'
      ? `legacy-offer-${order.id}`
      : opp?.legacy && order.status === 'active'
        ? `legacy-remaining-${order.id}`
        : order.status === 'active'
          ? `active-remaining-${order.id}`
          : `offer-duration-${order.id}`;
  return `<p class="demand-time" data-testid="${esc(testid)}">${esc(text)}</p>`;
}

function basketShortage(s: GameState, opp: CommunityOpportunity): string {
  const parts = opp.demands.flatMap((demand) => {
    if (demand.kind !== 'fruit') return [];
    const short = demand.qty - (s.inventory.fruits[demand.fruitId] ?? 0);
    return short > 0 ? [`${fruitName(demand.fruitId)}还缺 ${short} 个`] : [];
  });
  return parts.join('，');
}

function basketCard(ctx: Ctx, s: GameState, opp: CommunityOpportunity): string {
  const gap = basketShortage(s, opp);
  const fulfill = trial(ctx, { type: 'FulfillCommunityBasket', opportunityId: opp.id });
  const decline = trial(ctx, { type: 'DeclineCommunityBasket', opportunityId: opp.id });
  const member = s.community.members[opp.memberId];
  const who = member?.name ?? '街坊';
  const goods = opp.demands.map((demand) => demand.kind === 'fruit' ? `${fruitName(demand.fruitId)} ${demand.qty} 个` : '').filter(Boolean).join('、');
  return `<div class="message community-basket" data-testid="community-basket-${esc(opp.id)}"><span class="avatar" aria-hidden="true">${esc(who.slice(0, 1))}</span><div class="msg"><p class="name">${esc(who)}</p><div class="bubble"><p>想买${esc(goods)}。确认后马上交货，不收保证金。</p><div class="inline-request">` +
    `<button type="button" class="decline" data-action="community-decline" data-arg="${esc(opp.id)}"${decline.ok ? '' : ' disabled'}>先不卖</button>` +
    `<button type="button" class="accept" data-action="community-fulfill" data-arg="${esc(opp.id)}" data-testid="basket-fulfill-${esc(opp.id)}"${fulfill.ok ? '' : ' disabled'}>卖出</button>` +
    `<span class="pay">报酬 <b class="num">${money(opp.priceMinor, ctx.scale)}</b> 币</span>` +
    `<p class="demand-time" data-testid="basket-remaining-${esc(opp.id)}">需求还剩 ${communityTime(pendingRemainingMs(s, opp))}。</p>` +
    `${gap === '' ? '' : `<p class="basket-shortage" data-testid="basket-shortage-${esc(opp.id)}">${esc(gap)}。先备货，不会自动接单。</p>`}` +
    `</div></div></div></div>`;
}

function missPhrase(member: CommunityMember): string {
  return member.misses.map((miss) => `${fruitName(miss.fruitId)} ${miss.qty} 个`).join('、');
}

function memberNotice(member: CommunityMember): string {
  if (!member.inCommunity) {
    const phrase = missPhrase(member);
    const record = phrase === '' ? '' : `${member.misses.length} 次没买到：${phrase}。`;
    const tail = member.leftNote === '' ? '已经离开社群。已经接上的单、还没到期的券和该给的奖励会继续算。' : member.leftNote;
    return `${member.name}：${record}${tail}`;
  }
  if (member.dissatisfaction >= 2) {
    const last = member.misses[member.misses.length - 1];
    const missed = last === undefined ? '' : `上次没买到${fruitName(last.fruitId)} ${last.qty} 个。`;
    return `${member.name}在抱怨：${missed}下次需求请留意，还有机会补救。`;
  }
  return '';
}

function communitySummary(ctx: Ctx, s: GameState): string {
  const tones = { normal: 0, waiting: 0, complaint: 0, left: 0 };
  const notes: string[] = [];
  for (const member of Object.values(s.community.members)) {
    const waiting = member.rewards.filter((reward) => reward.status === 'payable');
    if (waiting.length > 0) {
      const qty = waiting.reduce((sum, reward) => sum + reward.qty, 0);
      const fruit = '苹果';
      notes.push(member.inCommunity
        ? `<p data-testid="pending-gifts"><button type="button" class="accept" data-action="claim-community-gift" data-arg="${esc(waiting[0]!.id)}">领取 ${esc(member.name)} 的 ${qty} 个${fruit}</button> 人在群里时可以点。</p>`
        : `<p data-testid="pending-gifts">待领赠果：${esc(member.name)} ${qty} 个${fruit}，回群后自动给</p>`);
    }
    if (!member.inCommunity) {
      tones.left += 1;
      notes.push(`<p class="community-left" data-testid="community-left">${esc(memberNotice(member))}</p>`);
    } else if (member.dissatisfaction >= 2) {
      tones.complaint += 1;
      notes.push(`<p class="community-complaint" data-testid="community-complaint">${esc(memberNotice(member))}</p>`);
    } else if (member.dissatisfaction === 1) tones.waiting += 1;
    else tones.normal += 1;
  }
  const serviceLine = `服务：正常 ${tones.normal}，上次没买到 ${tones.waiting}，在抱怨 ${tones.complaint}，已离开 ${tones.left}`;
  return `<section class="community-summary" data-testid="community-summary">
    <p class="community-pilot" data-testid="community-pilot">${esc(COMMUNITY_PILOT.notice)}</p>
    <ul class="community-stats">
      <li data-testid="community-headcount">总人数 <b class="num">${communityHeadcount(s)}</b></li>
      <li data-testid="community-buyers">买过果的 <b class="num">${recentBuyerCount(s)}</b></li>
      <li data-testid="community-demands">可接需求 <b class="num">${openDemandCount(s, ctx.config)}</b></li>
      <li data-testid="community-service">${serviceLine}</li>
    </ul>
    ${notes.join('')}
  </section>`;
}

function chatInline(ctx: Ctx, order: Order): string {
  const scale = ctx.scale;
  if (order.status === 'offered') {
    const accept = trial(ctx, { type: 'AcceptOrder', orderId: order.id });
    const reject = trial(ctx, { type: 'RejectOrder', orderId: order.id });
    const reward = acceptedReward(ctx.state!, order, ctx.config);
    const modified = reward === order.reward ? '' : ' <small class="reward-mod">含组件修正</small>';
    const note = orderAcceptNote(ctx, order, accept);
    const noteId = `chat-accept-note-${order.id}`;
    return `<div class="inline-request" data-testid="chat-request-${esc(order.id)}">` +
      `<button type="button" class="decline" data-action="order-reject" data-arg="${esc(order.id)}"${reject.ok ? '' : ' disabled'} title="${esc(reject.ok ? '拒绝不建单，也不罚没' : reject.reason)}">拒绝</button>` +
      `<button type="button" class="accept" data-action="order-accept" data-arg="${esc(order.id)}" aria-describedby="${esc(noteId)}"${accept.ok ? '' : ' disabled'} title="${esc(accept.ok ? '接单后开始计时' : note)}">接单</button>` +
      `<span class="pay">报酬 <b class="num">${money(reward, scale)}</b> 币${modified}</span>` +
      `<p class="order-accept-note${accept.ok ? '' : ' is-blocked'}" id="${esc(noteId)}" data-testid="${esc(noteId)}">${esc(note)}</p>${offerTiming(ctx.state!, order)}</div>`;
  }
  const label =
    order.status === 'active' ? '已接单' :
    order.status === 'rejected' ? '已婉拒' :
    order.status === 'delivered' ? '已交付' :
    order.status === 'expired' ? '已超时' :
    order.status === 'cancelled' ? '已取消' : '';
  return `<div class="inline-request" data-testid="chat-request-${esc(order.id)}"><small class="request-status status-${order.status}">${label}</small><span class="pay">报酬 <b class="num">${money(order.reward, scale)}</b> 币</span>${offerTiming(ctx.state!, order)}</div>`;
}

function customerMessage(customer: Customer, order: Order | null, body: string): string {
  const avatar = customerArt(customer.candidateKey, true) || esc(customer.name.slice(0, 1));
  const testid = order === null ? '' : ` data-testid="chat-message-${esc(order.id)}"`;
  return `<div class="message"${testid}><span class="avatar" aria-hidden="true">${avatar}</span><div class="msg"><p class="name">${esc(customer.name)}</p><div class="bubble">${body}</div></div></div>`;
}

function selfMessage(text: string, testid = ''): string {
  const art = selfAvatarArt();
  return `<div class="message self"${testid === '' ? '' : ` data-testid="${esc(testid)}"`}><span class="self-avatar" aria-hidden="true">${art || '荣'}</span><div class="msg"><div class="bubble">${esc(text)}</div></div></div>`;
}

function systemLine(text: string, extra = ''): string {
  return `<p class="chat-system">${text}${extra}</p>`;
}

function campaignPanel(ctx: Ctx, s: GameState): string {
  const quote = campaignQuote(ctx.config);
  const campaign = s.community.campaign;
  const active = campaign?.status === 'active' ? campaign : null;
  const reserved = reservedFruit(s, 'apple');
  const summary = active === null
    ? '推广活动 · 老客带新 ›'
    : `老客带新进行中 · 已邀请 ${active.invitesSent}/${active.slots} · 预留 ${reserved} 个苹果 ›`;
  const referrers = Object.values(s.community.members)
    .filter((member) => member.inCommunity && (member.paidPurchases > 0 || (s.growth.paidOpportunities[member.id]?.length ?? 0) > 0))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const example = quote === null ? '' : `首单 ${CAMPAIGN_PILOT.firstBasketAppleQty} 个苹果，平常 ${money(quote.normalMinor, ctx.scale)} 币，首单九折实收 ${money(quote.paidMinor, ctx.scale)} 币，推荐人得 ${CAMPAIGN_PILOT.referrerGiftAppleQty} 个苹果。`;
  const referrerName = active === null ? '' : s.community.members[active.referrerId]?.name ?? '';
  const progress = active === null ? '' : `<p data-testid="campaign-progress">推荐人：${esc(referrerName)}。已邀请 ${active.invitesSent}/${active.slots}，因满池等待 ${active.deferredInvites} 次。还预留 ${reserved} 个苹果。发布时已扣 ${money(CAMPAIGN_PILOT.feeMinor, ctx.scale)} 币，不退。</p><button type="button" class="decline" data-action="stop-campaign">停止新邀请</button>`;
  const publish = active !== null ? '' : referrers.length === 0
    ? '<p data-testid="campaign-block">需要一位已经入群、并且真实付过费的推荐人</p>'
    : referrers.map((member) => {
      const why = publishBlockReason(s, ctx.config, member.id);
      return `<button type="button" class="accept" data-action="publish-campaign" data-arg="${esc(member.id)}"${why === null ? '' : ' disabled'}>用${esc(member.name)}发布</button>${why === null ? '' : `<p data-testid="campaign-block">${esc(why)}</p>`}`;
    }).join('');
  const left = Object.values(s.community.members).filter((member) => member.kind === 'ordinary' && !member.inCommunity);
  const revisit = left.map((member) => {
    const why = revisitBlockReason(s, ctx.config, member.id);
    return `<p>回访${esc(member.name)}：扣 ${money(CAMPAIGN_PILOT.feeMinor, ctx.scale)} 币，发一张苹果篮九折券，12 小时内有效。</p><button type="button" class="accept" data-testid="revisit-${esc(member.id)}" data-action="start-revisit" data-arg="${esc(member.id)}"${why === null ? '' : ' disabled'}>回访${esc(member.name)}</button>${why === null ? '' : `<p data-testid="revisit-block">${esc(why)}</p>`}`;
  }).join('');
  const available = s.wallet.cash - s.wallet.frozen;
  const frozenNote = s.wallet.frozen > 0 ? `另有 ${money(s.wallet.frozen, ctx.scale)} 币是订单保证金。` : '';
  const intro = active !== null ? '' : `<p>可用 ${money(available, ctx.scale)} 币。${frozenNote}需要预留 ${CAMPAIGN_PILOT.slots * CAMPAIGN_PILOT.referrerGiftAppleQty} 个苹果，名额 ${CAMPAIGN_PILOT.slots}。发布要扣 ${money(CAMPAIGN_PILOT.feeMinor, ctx.scale)} 币。</p><p>${example}</p>`;
  return `<details class="community-summary" data-testid="campaign-entry"${ctx.ui.campaignDetailsOpen ? ' open' : ''}>
    <summary data-testid="campaign-summary">${summary}</summary>
    ${revisit === '' ? '' : `<div class="inline-request" data-testid="revisit-entry">${revisit}</div>`}
    ${intro}
    <div class="inline-request">${publish}${progress}</div>
  </details>`;
}

function chatTab(ctx: Ctx, s: GameState): string {
  if (!ctx.config.features.customerFlow) {
    return `<section class="phone-card phone-chat" data-testid="phone-chat">
      <p class="phone-empty" data-testid="phone-chat-empty">客户来访还没开始。先接待门口来客；街坊入群后，群聊才会收到订单。</p>
    </section>`;
  }
  const people = communityHeadcount(s);
  const joined = Object.values(s.customers.byId)
    .filter((c) => c.joined !== null && (s.community.members[c.id]?.inCommunity ?? true))
    .sort((a, b) => (a.joined!.seq - b.joined!.seq) || a.name.localeCompare(b.name, 'zh'));
  const active = currentVisit(ctx);
  const joinedIds = new Set(joined.map((c) => c.id));

  // 只用真实记录：入群证据、归属预定、当前来访。没有事件时间戳，不补“今天/昨天”或聊天时间。
  // R54：入群记录与成员/熟客进度一起收进折叠区，聊天主区只保留订单与当前来访等实时动作。
  const joinRows = joined
    .map((customer) => {
      const method = customer.joined === null ? '' : JOIN_METHOD[customer.joined.method];
      return systemLine(`<b>${esc(customer.name)}</b> 加入了街坊群${method === '' ? '' : `<small>${method}</small>`}`);
    })
    .join('');
  const blocks: string[] = [];

  // 当前可处理/履约中的请求先出现，已完成的历史留在后面；没有事件时间戳，不编造“今天/昨天”。
  const orderRank = (o: Order): number =>
    o.status === 'offered' ? 0 : o.status === 'active' ? 1 : o.status === 'rejected' ? 2 : 3;
  const orders = Object.values(s.orders.byId)
    .filter((o) => o.customerId !== null && joinedIds.has(o.customerId))
    .filter((o) => {
      const opp = opportunityForOrder(s, o.id);
      return opp === null || demandVisible(ctx.config, opp);
    })
    .sort((a, b) => {
      const ra = orderRank(a), rb = orderRank(b);
      if (ra !== rb) return ra - rb;
      const na = Number(a.id.replace(/\D/g, ''));
      const nb = Number(b.id.replace(/\D/g, ''));
      return (Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a.id.localeCompare(b.id));
    });
  for (const order of orders) {
    const customer = order.customerId === null ? undefined : s.customers.byId[order.customerId];
    if (customer === undefined) continue;
    blocks.push(customerMessage(customer, order, `<p class="chat-order-title" data-testid="chat-order-title-${esc(order.id)}">${esc(orderTitle(order, s))}</p>${esc(requestText(ctx, order))}${chatInline(ctx, order)}`));
    if (order.status === 'active') {
      blocks.push(selfMessage('好嘞，这单我接了，备齐就送来。', `chat-reply-accepted-${order.id}`));
    } else if (order.status === 'rejected') {
      blocks.push(selfMessage('不好意思，这单暂时接不了，您先问问其他街坊。', `chat-reply-declined-${order.id}`));
    }
  }

  if (active !== null) {
    const cta = `<button type="button" class="chat-visit-link" data-action="nav" data-arg="visit">去门口接待</button>`;
    blocks.push(systemLine(`<b>${esc(active.customer.name)}</b> 正在门口等候<small>${esc(preferenceText(active.customer))}</small>`, cta));
  }

  const baskets = s.community.openIds
    .map((id) => s.community.opportunities[id])
    .filter((opp): opp is CommunityOpportunity => opp !== undefined && (opp.kind === 'ordinary' || opp.kind === 'campaign' || opp.kind === 'revisit') && opp.status === 'pending' && demandVisible(ctx.config, opp))
    .map((opp) => basketCard(ctx, s, opp));
  if (baskets.length > 0) blocks.unshift(...baskets);

  if (people === 0 && baskets.length === 0 && blocks.length === 0) {
    return `<section class="phone-card phone-chat" data-testid="phone-chat">
      ${communitySummary(ctx, s)}
      ${campaignPanel(ctx, s)}
      <details class="phone-chat-people" data-testid="phone-chat-people">
        <summary><span data-testid="phone-member-count">${people} 位成员</span></summary>
        ${progressLine(s, 'chat')}
      </details>
      <p class="phone-empty" data-testid="phone-chat-empty">群里还没有客户，因此没有订单。先接待门口来客，请他尝果或推荐购买；街坊入群后会按经营补单节奏发来请求。</p>
    </section>`;
  }

  const body = blocks.length === 0
    ? '<p class="phone-chat-quiet">群里还没有新消息。街坊入群、来访和预定会记录在这里。</p>'
    : blocks.join('');
  // R54：成员头像/熟客进度/入群记录收进默认折叠的一条，聊天主区不再被它们压缩。
  const rp = regularProgress(s);
  return `<section class="phone-card phone-chat" data-testid="phone-chat">
    ${communitySummary(ctx, s)}
    ${campaignPanel(ctx, s)}
    <details class="phone-chat-people" data-testid="phone-chat-people">
      <summary><span data-testid="phone-member-count">${people} 位成员</span><span class="phone-chat-people-hint">熟客 ${rp.regulars}/${rp.goal}</span></summary>
      ${progressLine(s, 'chat')}
      ${memberStrip(joined)}
      ${joinRows === '' ? '' : `<div class="phone-chat-joins">${joinRows}</div>`}
    </details>
    <div class="phone-chat-scroll" data-testid="phone-chat-feed" data-scroll-keep="phone-feed">${body}</div>
  </section>`;
}

/** 客户累计收入：只汇总账本中仍能归属到本人的订单报酬与推荐购买实收；不把余额、利润或好感当收入。 */
function customerIncome(ctx: Ctx, s: GameState, customer: Customer): { text: string; state: 'exact' | 'lower' | 'zero' | 'none'; note: string } {
  let sum = 0;
  let matchedDelivered = 0;
  let matchedPurchases = 0;
  for (const entry of s.ledger) {
    if (entry.reason === 'order_reward') {
      const order = s.orders.byId[entry.refId];
      if (order?.customerId === customer.id) {
        sum += entry.delta;
        matchedDelivered += 1;
      }
    } else if (entry.reason === 'customer_purchase') {
      const visit = s.customers.visits[entry.refId];
      if (visit?.customerId === customer.id) {
        sum += entry.delta;
        matchedPurchases += 1;
      }
    }
  }
  const boughtVisits = Object.values(s.customers.visits).filter(
    (v) => v.customerId === customer.id && v.interaction?.kind === 'purchase' && v.interaction.bought,
  ).length;
  const known = customer.fulfillment.deliveredOrders + boughtVisits;
  if (known === 0 && sum === 0) {
    if (customer.joined === null) {
      return { text: '暂无记录', state: 'none', note: '仅相识，尚无已入账交易；不表示欠款或未来收入。' };
    }
    return { text: '0.00', state: 'zero', note: '已入群，尚无已入账成交；0.00 表示确无记录。' };
  }
  if (sum === 0) {
    return { text: '暂无记录', state: 'none', note: '有履约记录，但账本已不含对应流水，无法还原累计收入。' };
  }
  const complete = matchedDelivered >= customer.fulfillment.deliveredOrders && matchedPurchases >= boughtVisits;
  if (!complete) {
    return {
      text: `≥ ${fixed2(sum, ctx.scale)}`,
      state: 'lower',
      note: `账本仅保留最近 ${LEDGER_CAP} 条，这是已入账记录的下限。`,
    };
  }
  return { text: fixed2(sum, ctx.scale), state: 'exact', note: '只统计该客户已入账的订单报酬与推荐购买实收，不扣成本，不是利润。' };
}

function customersTab(ctx: Ctx, s: GameState): string {
  if (!ctx.config.features.customerFlow) {
    return `<section class="phone-card phone-customers-card" data-testid="phone-customers">
      <header class="phone-section-head"><h2>0 位 · 0 已入群</h2><span>街坊档案</span></header>
      <p class="phone-empty" data-testid="phone-customers-empty">客户来访尚未开启。当前不会产生新的街坊记录。</p>
    </section>`;
  }
  const all = Object.values(s.customers.byId);
  const joined = joinedCount(s);
  if (all.length === 0) {
    return `<section class="phone-card phone-customers-card" data-testid="phone-customers">
      <header class="phone-section-head"><h2>0 位 · 0 已入群</h2><span>街坊档案</span></header>
      ${progressLine(s, 'customers')}
      <p class="phone-empty" data-testid="phone-customers-empty">还没有街坊客户。门口来客并完成一次成功互动后，会在这里留下人物记录。</p>
    </section>`;
  }
  const active = currentVisit(ctx);
  const cards = all
    .slice()
    .sort((a, b) => Number(b.joined !== null) - Number(a.joined !== null) || a.name.localeCompare(b.name, 'zh'))
    .map((c) => {
      const regular = isRegular(c);
      const status = regular ? '熟客' : c.joined !== null ? '已入群' : '仅相识';
      const onSite = active?.customer.id === c.id;
      const cooldown = Math.max(0, c.cooldownUntilMs - s.timers.visitElapsedMs);
      const income = customerIncome(ctx, s, c);
      return `<article class="phone-customer" data-key="customer-${esc(c.id)}" data-testid="phone-customer-${esc(c.id)}">
        <header><span class="phone-avatar" aria-hidden="true">${customerArt(c.candidateKey, true) || esc(c.name.slice(0, 1))}</span>
          <div><h3>${esc(c.name)}</h3><p>${esc(status)}${onSite ? ' · 正在门口' : ''}</p></div></header>
        <div class="phone-customer-stats">
          <span>偏好 <b>${esc(preferenceValue(c))}</b>${prefNote(s, c)}</span>
          <span>履约 <b>${c.fulfillment.deliveredOrders} 单</b>${regular ? ' · 已是回头客' : ''}</span>
        </div>
        <div class="phone-income" data-testid="phone-income-${esc(c.id)}" data-income-state="${income.state}" title="${esc(income.note)}">
          <span>累计收入</span><b class="num">${esc(income.text)}</b>${income.state === 'none' ? '' : '<small>币</small>'}
        </div>
        ${cooldown > 0 ? `<p class="phone-note">再访冷却 ${duration(cooldown)}</p>` : ''}
      </article>`;
    })
    .join('');
  return `<section class="phone-card phone-customers-card" data-testid="phone-customers">
    <header class="phone-section-head"><h2>${all.length} 位 · ${joined} 已入群</h2><span>街坊档案</span></header>
    ${progressLine(s, 'customers')}
    <div class="phone-customer-list">${cards}</div>
    <p class="phone-note">只统计已入账实收，不扣成本，不是利润。</p>
  </section>`;
}

function prefNote(s: GameState, c: Customer): string {
  const note = preferenceUpdateNote(s, c);
  return note === null ? '' : `<small class="phone-pref-note" data-testid="pref-update-${esc(c.id)}">${esc(note)}</small>`;
}

function pricesTab(ctx: Ctx, s: GameState): string {
  const fruits = visibleFruits(ctx.config, s)
    .map((f) => {
      const name = fruitName(f.id);
      const qty = s.inventory.fruits[f.id] ?? 0;
      return `<tr data-key="fruit-${esc(f.id)}" data-testid="phone-price-${esc(f.id)}">
        <td><span class="phone-price-name">${inventoryFruitIcon(f.id, name, 32)}<span>${esc(name)}</span></span></td>
        <td class="num">${fixed2(f.priceMinor, ctx.scale)}</td>
        <td class="num">${qty}</td>
      </tr>`;
    })
    .join('');
  const items = PRICE_ITEMS.map((id) => {
    const low = lowPriceQuote(ctx.config, id);
    const row = s.shop?.rows.find((r) => r.defId === id) ?? null;
    const name = itemName(ctx.config, id);
    return `<tr data-key="item-${esc(id)}" data-testid="phone-price-item-${esc(id)}">
      <td class="phone-item-name">${esc(name)}</td>
      <td class="num">${low === null ? '—' : fixed2(low.unitPrice, ctx.scale)}</td>
      <td class="num" data-buyback="${row === null ? 'none' : 'listed'}">${row === null ? '—' : fixed2(row.unitPrice, ctx.scale)}</td>
    </tr>`;
  }).join('');
  return `<section class="phone-card phone-prices" data-testid="phone-prices" title="单位：币；低价兜售＝目录基础价×60%；本轮收购未列入时用破折号。">
    <h2 class="phone-price-title">水果售价</h2>
    <table class="phone-price-table phone-fruit-table">
      <thead><tr><th scope="col">水果</th><th scope="col">币/个</th><th scope="col">库存</th></tr></thead>
      <tbody>${fruits}</tbody>
    </table>
    <h2 class="phone-price-title">道具售价</h2>
    <div class="phone-item-scroll" data-testid="phone-item-scroll">
      <table class="phone-price-table phone-item-table">
        <thead><tr><th scope="col">道具</th><th scope="col">低价兜售</th><th scope="col">本轮收购</th></tr></thead>
        <tbody>${items}</tbody>
      </table>
    </div>
  </section>`;
}

/** 左库存板：R18 局部净底纸面（标题与横线烘焙），四果名称/数量实时；不显示尾数或预留。 */
function stockNote(ctx: Ctx, s: GameState): string {
  const fruits = visibleFruits(ctx.config, s);
  const rows = fruits
    .map(
      (f) =>
        `<li data-key="stock-${f.id}" data-testid="phone-stock-${f.id}">${inventoryFruitIcon(f.id, fruitName(f.id), 34)}<b>${esc(fruitName(f.id))}</b><span><strong class="num">${s.inventory.fruits[f.id] ?? 0}</strong> 个${reservedFruit(s, f.id) > 0 ? `<small class="phone-stock-reserve">其中预留 <strong class="num">${reservedFruit(s, f.id)}</strong> 个</small>` : ''}</span></li>`,
    )
    .join('');
  return `<aside class="phone-stock" data-testid="phone-stock" aria-labelledby="phone-stock-title">
    <h2 id="phone-stock-title" class="phone-stock-title">当前库存</h2>
    <button type="button" class="phone-stock-toggle" data-action="phone-stock" aria-expanded="${ctx.ui.phoneStockExpanded}" aria-controls="phone-stock-list">${ctx.ui.phoneStockExpanded ? '收起' : '查看'}水果</button>
    <div id="phone-stock-list" class="phone-stock-body${ctx.ui.phoneStockExpanded ? ' is-expanded' : ''}">
      <ul class="phone-stock-list">${rows}</ul>
    </div>
  </aside>`;
}

/** 与整页手机共用四页签内容、订单板与动作；只改变容器和HTML引用命名。 */
function renderPhoneShell(ctx: Ctx, compact = false): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const active = ctx.ui.phoneTab;
  // flag 关闭时客户/群聊内容统一为空，页签与页头计数也不能显示旧档人数。
  const joined = ctx.config.features.customerFlow && s !== null ? communityHeadcount(s) : 0;
  // 屏内页头只保留群聊人数；客户页人数已由分区标题承载，不再重复一遍。
  const headMeta = active === 'chat' ? `${joined} 位街坊` : '';
  const bodyFor = (tab: PhoneTab): string =>
    tab === 'chat'
      ? chatTab(ctx, s)
      : tab === 'orders'
        ? `<div class="ledger order-ledger phone-order-sheet" data-testid="order-ledger">${orderBoard(ctx, compact ? 'quick-order' : 'order')}</div>`
        : tab === 'customers'
          ? customersTab(ctx, s)
          : pricesTab(ctx, s);
  const panels = TABS.map(
    (t) =>
      `<div class="phone-panel phone-panel-${t.id}" id="phone-panel-${t.id}" role="tabpanel" aria-labelledby="phone-tab-${t.id}"${active === t.id ? '' : ' hidden'}>${bodyFor(t.id)}</div>`,
  ).join('');
  const html = `<div class="phone-shell" data-testid="phone-shell">
          <div class="phone-head">
            <h1 tabindex="-1">${esc(TITLES[active])}</h1>
            ${headMeta === '' ? '' : `<p class="phone-head-meta">${esc(headMeta)}</p>`}
          </div>
          <div class="phone-content" data-scroll-keep="phone-content">${panels}</div>
          <div class="phone-tabs" role="tablist" aria-label="手机应用">${TABS.map((t) => tabButton(t.id, t.label, t.art, active, t.id !== 'prices' && unreadPhone(ctx)[t.id])).join('')}</div>
        </div>`;
  if (!compact) return html;
  // 整页手机可能仍在inert背景中，弹层内id/aria引用加前缀，避免重复ID。
  const ids = new Set([...html.matchAll(/(?<![\w-])id="([^"]+)"/g)].map(m => m[1]!));
  return html.replace(/(?<![\w-])(id|aria-controls|aria-labelledby|aria-describedby)="([^"]+)"/g, (_m, name: string, value: string) => `${name}="${value.split(' ').map(id => ids.has(id) ? `task-phone-${id}` : id).join(' ')}"`);
}

export function renderCompactPhone(ctx: Ctx): string {
  const art = pageArt('R18-PROD-PHONE-BG', 'task-phone-original-art');
  // The full phone's design canvas and typography scale as a single device.
  // Clip the original opaque desk away; never edit the supplied image.
  return `<svg class="task-phone-mask" width="0" height="0" aria-hidden="true" focusable="false">
    <defs><clipPath id="task-phone-device-clip"><path d="M85 9H425C477 9 508 30 511 79L526 850C528 901 507 929 457 930L46 925C6 921 0 886 1 843L7 89C9 36 33 11 85 9Z"/></clipPath></defs>
  </svg><div class="task-phone-source">${art}${renderPhoneShell(ctx, true)}</div>`;
}

export function renderPhone(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p class="empty">进度未加载</p>';
  const active = ctx.ui.phoneTab;
  // #190：R18 的无数据净底与 [706,90,478,777] 屏体同源；不能再叠 R12
  // 旧机身框，否则玻璃底部/右沿露出旧纸面。缺新净底时保留旧件回退。
  const phoneBackground = pageArt('R18-PROD-PHONE-BG', 'phone-stage-art');
  const net = (cls: string, rect: readonly [number, number, number, number], art: string): string =>
    art === '' ? '' : `<span class="phone-net ${cls}" style="${at(...rect)}" aria-hidden="true">${art}</span>`;
  const boardArt = pageArt('R23-PHONE-BOARD', 'phone-net-art');
  return `<div class="phone-page" data-testid="phone-page">
    <header class="sys-chrome sys-chrome-top phone-chrome-top" data-testid="phone-chrome-top">
      <button type="button" class="sys-chrome-back phone-back" data-action="nav" data-arg="scene" aria-label="返回店铺" data-testid="phone-back"><span aria-hidden="true">‹</span> 返回店铺</button>
      <span class="sys-chrome-rule" aria-hidden="true"></span>
      <span class="sys-chrome-title" aria-hidden="true">手机 · ${esc(PAGE_NAMES[active])}</span>
      <div class="sys-chrome-right">
        <div class="sys-chrome-wallet-wrap"><span class="sys-chrome-wallet-label" aria-hidden="true">余额</span>${hudWallet(ctx, { cls: 'sys-chrome-wallet', testid: 'phone-hud-wallet', compact: true })}<span class="sys-chrome-wallet-unit" aria-hidden="true">币</span></div>
        <button type="button" class="sys-chrome-gear phone-close" data-action="drawer-close" aria-label="关闭手机" data-testid="phone-close"><span aria-hidden="true">×</span></button>
      </div>
    </header>
    <div class="phone-stage-wrap">
      <div class="phone-stage${boardArt === '' ? '' : ' has-stock-board'}" data-testid="phone-desk">
        <svg class="phone-tab-filters" width="0" height="0" aria-hidden="true" focusable="false"><defs>
          <filter id="phone-tab-ink" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0.29 0 0 0 0 0.30 0 0 0 0 0.27 -0.5 -0.5 -0.5 0 1.35"/></filter>
          <filter id="phone-tab-green" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0.06 0 0 0 0 0.5 0 0 0 0 0.29 -0.5 -0.5 -0.5 0 1.35"/></filter>
        </defs></svg>
        ${phoneBackground || pageArt('phone-clean', 'phone-stage-art')}
        ${boardArt === '' ? '' : `<span class="phone-net phone-net-stock-board" style="${at(237, 370, 462, 560)}" aria-hidden="true">${boardArt}</span>`}
        ${phoneBackground ? '' : net('phone-net-frame', [687, 13, 543, 955], pageArt('phone-frame', 'phone-net-art'))}
        ${renderPhoneShell(ctx)}
        ${stockNote(ctx, s)}
      </div>
    </div>
    <footer class="sys-chrome sys-chrome-bottom phone-chrome-bottom" data-testid="phone-chrome-bottom">
      <nav class="sys-chrome-nav" aria-label="快捷入口">${systemNav('orders')}</nav>
    </footer>
  </div>`;
}
