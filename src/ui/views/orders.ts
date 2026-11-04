// 街坊预定：待接／履约中／记录（03-ui-ux.md §5）。倒计时只读 order.remainingMs（由领域 Tick 推进），UI 不自算到期。

import { acceptedReward, ORDER_WARNING_MS } from '../../domain';
import type { GameState, Order, OrderDemand } from '../../domain';
import { icon } from '../assets';
import { available, trial } from '../ctx';
import type { Ctx, Trial } from '../ctx';
import { duration, esc, money } from '../format';
import { customerArt } from '../page-art';
import { demandLabel, demandLine, demandOwned, orderCustomer, orderTitle } from './shell';

const STATUS_TEXT: Record<Order['status'], string> = {
  offered: '待接',
  active: '履约中',
  delivered: '已交付',
  expired: '已超时',
  rejected: '已拒绝',
  cancelled: '已取消',
};

function missingText(ctx: Ctx, s: GameState, order: Order): string {
  const parts = order.demands.flatMap((d) => {
    const short = d.qty - demandOwned(s, d);
    return short > 0 ? [`${demandLabel(ctx, d)} ${short} 个`] : [];
  });
  return parts.length === 0 ? '' : `还缺 ${parts.join('、')}`;
}

function demandChip(ctx: Ctx, s: GameState, d: OrderDemand): string {
  const owned = demandOwned(s, d);
  const enough = owned >= d.qty;
  return `<span class="req" title="已有 ${owned} / 需求 ${d.qty}"><b>${esc(demandLabel(ctx, d))}</b> <span class="num ${enough ? 'enough' : 'short'}">${owned}</span>/<span class="num need">${d.qty}</span></span>`;
}

/** Same real AcceptOrder trial explains both phone surfaces; stock is checked only at delivery. */
export function orderAcceptNote(ctx: Ctx, order: Order, accept: Trial): string {
  if (accept.ok) return '可先接单后备货；交付时须一次备齐。';
  if (accept.code === 'E_INSUFFICIENT_FUNDS') {
    return `暂不能接单：需冻结 ${money(order.penalty, ctx.scale)} 币，并保留 ${money(ctx.config.orders.acceptReserveMinor, ctx.scale)} 币；当前可用 ${money(available(ctx.state!), ctx.scale)} 币。`;
  }
  if (accept.code === 'E_ORDER_ACTIVE_CAP') {
    return `暂不能接单：履约中订单已达上限（${ctx.state!.orders.active.length}/${ctx.config.orders.activeCap}），请先处理进行中的订单。`;
  }
  return `暂不能接单：${accept.reason}`;
}

function orderCard(ctx: Ctx, s: GameState, order: Order, idPrefix: string): string {
  const sc = ctx.scale;
  const customer = orderCustomer(order, s);
  const who = customer?.name ?? '街坊预定';
  const avatar = customer === null ? icon('order') : customerArt(customer.candidateKey, true) || esc(who.slice(0, 1));
  const demands = order.demands.map((d) => demandChip(ctx, s, d)).join('');
  const money2 = (m: number): string => `<b class="num">${money(m, sc)}</b> 币`;
  let right = `<span class="status-tag">${STATUS_TEXT[order.status]}</span>`;
  let pay = '';
  let actions = '';
  let history = false;
  let acceptNote = '';
  if (order.status === 'offered') {
    const accept = trial(ctx, { type: 'AcceptOrder', orderId: order.id });
    const reject = trial(ctx, { type: 'RejectOrder', orderId: order.id });
    const reason = orderAcceptNote(ctx, order, accept);
    const noteId = `${idPrefix}-accept-note-${order.id}`;
    acceptNote = `<p class="order-accept-note${accept.ok ? '' : ' is-blocked'}" id="${esc(noteId)}" data-testid="${esc(noteId)}">${esc(reason)}</p>`;
    const reward = acceptedReward(s, order, ctx.config);
    const mod = reward === order.reward ? '' : ' <small class="reward-mod">含组件修正</small>';
    pay = `<span>报酬 <b class="num" data-testid="reward-${order.id}">${money(reward, sc)}</b> 币${mod}</span>`;
    actions = `<button type="button" class="submit primary" data-action="order-accept" data-arg="${esc(order.id)}" aria-describedby="${esc(noteId)}"${accept.ok ? '' : ' disabled'} title="${esc(accept.ok ? '接单后开始计时' : reason)}">接单</button>
      <button type="button" class="order-reject-link" data-action="order-reject" data-arg="${esc(order.id)}"${reject.ok ? '' : ' disabled'} title="${esc(reject.ok ? '拒绝不建单，也不罚没' : reject.reason)}">拒绝</button>`;
  } else if (order.status === 'active') {
    const remaining = order.remainingMs ?? 0;
    const near = remaining <= ORDER_WARNING_MS;
    const deliver = trial(ctx, { type: 'DeliverOrder', orderId: order.id });
    const cancel = trial(ctx, { type: 'CancelOrder', orderId: order.id });
    const missing = missingText(ctx, s, order);
    const reason = deliver.ok ? '' : deliver.code === 'E_ORDER_INSUFFICIENT' ? missing : deliver.reason;
    right = `<span class="timer ${near ? 'near' : ''}" data-testid="order-remaining" aria-label="剩余 ${duration(remaining)}">${near ? '即将超时 · ' : '还剩 '}${duration(remaining)}</span>`;
    pay = `<span>报酬 ${money2(order.reward)}</span>`;
    actions = `<button type="button" class="submit primary" data-action="order-deliver" data-arg="${esc(order.id)}"${deliver.ok ? '' : ' disabled'} title="${esc(deliver.ok ? '交齐后完成并解冻' : reason)}">提交</button>
      <button type="button" class="order-cancel-link" data-action="order-cancel" data-arg="${esc(order.id)}"${cancel.ok ? '' : ' disabled'}>取消</button>`;
  } else {
    history = true;
    const lost = order.status === 'expired' || order.status === 'cancelled'
      ? `罚没冻结赔偿 ${money2(order.penalty)}`
      : order.status === 'delivered'
        ? `获得 ${money2(order.reward)}`
        : '未接，免罚';
    pay = `<span>${lost}</span>`;
  }
  const requirements = history
    ? `<p class="requirements requirements-history">${order.demands.map((d) => esc(demandLabel(ctx, d))).join('、')}</p>`
    : `<div class="requirements">${demands}</div>`;
  return `<article class="order-card status-${order.status}${history ? ' is-history' : ''}" data-key="${esc(order.id)}" data-testid="order-${esc(order.id)}" aria-label="${esc(orderTitle(order, s))}">
    <header><span class="order-avatar" aria-hidden="true">${avatar}</span><b class="order-who">${esc(who)}</b>${right}</header>
    ${requirements}
    <div class="order-pay" data-testid="order-source-${esc(order.id)}" data-source="${order.sourceKind}">${pay}</div>
    <div class="submit-cell">${actions}</div>
    ${acceptNote}
  </article>`;
}

/** 订单板正文：手机“订单”页使用；已有/需求紧凑行，提交固定在右列，不足时禁用。 */
export function orderBoard(ctx: Ctx, idPrefix = 'order'): string {
  const s = ctx.state;
  if (s === null) return '<p class="empty">进度未加载</p>';
  const { poolCap, activeCap, refillIntervalMs } = ctx.config.orders;
  const tab = ctx.ui.orderTab;
  const tabBtn = (id: Ctx['ui']['orderTab'], label: string, n: number): string =>
    `<button type="button" role="tab" id="${esc(idPrefix)}-tab-${id}" aria-controls="${esc(idPrefix)}-panel" tabindex="${tab === id ? 0 : -1}" data-action="order-tab" data-arg="${id}" aria-selected="${tab === id}">${label} <span class="num">${n}</span></button>`;
  let refill: string;
  if (s.orders.offered.length >= poolCap) refill = '待接已满，补单暂停';
  else if (s.boxes !== null) refill = '搜箱中，补单计时暂停';
  else refill = `下次补单 <b class="num">${duration(refillIntervalMs - s.timers.refillElapsedMs)}</b>`;
  const ids = tab === 'offered' ? s.orders.offered : tab === 'active' ? [...s.orders.active] : [...s.orders.history].reverse();
  const orders = ids.map((id) => s.orders.byId[id]).filter((o): o is Order => o !== undefined);
  if (tab === 'active') orders.sort((a, b) => (a.remainingMs ?? 0) - (b.remainingMs ?? 0));
  const empty =
    tab === 'offered'
      ? `<p class="empty">暂无待接订单 · ${refill}</p>`
      : tab === 'active'
        ? '<p class="empty">暂无履约订单。接取后计时开始，可用已有库存一次交齐。</p>'
        : '<p class="empty">尚无订单记录</p>';
  const head = tab === 'offered' ? '待接' : tab === 'active' ? '进行中' : '已完成';
  const headRight = tab === 'history' ? '结果' : '已有 / 需求';
  return `<p class="orders-head"><span>${head}</span><span>${headRight}</span></p>
    <div class="tabs order-tabs" role="tablist" aria-label="订单分类">${tabBtn('offered', '待接', s.orders.offered.length)}${tabBtn('active', '进行中', s.orders.active.length)}${tabBtn('history', '已完成', s.orders.history.length)}</div>
    <p class="pool-line">待接 <b class="num">${s.orders.offered.length}/${poolCap}</b> · ${refill} · 履约 <b class="num">${s.orders.active.length}/${activeCap}</b></p>
    <div class="card-grid" role="tabpanel" id="${esc(idPrefix)}-panel" aria-labelledby="${esc(idPrefix)}-tab-${tab}">${orders.length === 0 ? empty : orders.map((o) => orderCard(ctx, s, o, idPrefix)).join('')}</div>
    <p class="muted rule-note">拒绝未接订单不受惩罚。接单后冻结赔偿；一次交齐才算完成，离线、搜箱与逐件揭晓时履约计时暂停。</p>`;
}

export function acceptBody(ctx: Ctx, orderId: string): string {
  const s = ctx.state;
  const order = s?.orders.byId[orderId];
  if (s === null || order === undefined) return '<p>订单已失效，请刷新列表</p>';
  const sc = ctx.scale;
  const reward = acceptedReward(s, order, ctx.config);
  return `<ul class="demands">${order.demands.map((d) => `<li>${demandLine(ctx, s, d)}</li>`).join('')}</ul>
    <dl class="settle"><dt>期限</dt><dd class="num">${duration(order.durationMs)}（离线／搜箱暂停）</dd>
    <dt>总报酬</dt><dd><span class="num" data-testid="accept-reward">${money(reward, sc)}</span> 币（已含货款${reward === order.reward ? '' : '与组件修正'}，接取时锁定）</dd>
    <dt>冻结赔偿</dt><dd><span class="num">${money(order.penalty, sc)}</span> 币；超时或取消时罚没，交齐后解冻</dd>
    <dt>可用资金</dt><dd><span class="num">${money(available(s), sc)} → ${money(available(s) - order.penalty, sc)}</span> 币</dd></dl>`;
}

export function deliverBody(ctx: Ctx, orderId: string): string {
  const s = ctx.state;
  const order = s?.orders.byId[orderId];
  if (s === null || order === undefined) return '<p>订单已失效</p>';
  return `<p>一次交出：${order.demands.map((d) => `${esc(demandLabel(ctx, d))} ${d.qty} 个`).join('、')}</p>
    <p>获得 <b class="num">${money(order.reward, ctx.scale)}</b> 币，并解冻 <b class="num">${money(order.frozenAmount, ctx.scale)}</b> 币。剩余 ${duration(order.remainingMs ?? 0)}；若提交前已到期，以超时结果为准。</p>`;
}

export function cancelBody(ctx: Ctx, orderId: string): string {
  const order = ctx.state?.orders.byId[orderId];
  if (order === undefined) return '<p>订单已失效</p>';
  return `<p>将损失冻结的 <b class="num">${money(order.frozenAmount, ctx.scale)}</b> 币，与超时损失相同；未交货物保留。</p><p>取消不是免费退出，罚金不会转成欠款。</p>`;
}
