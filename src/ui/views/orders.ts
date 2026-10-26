// 街坊预定：待接／履约中／记录（03-ui-ux.md §5）。倒计时只读 order.remainingMs（由领域 Tick 推进），UI 不自算到期。

import { acceptedReward, ORDER_WARNING_MS } from '../../domain';
import type { GameState, Order } from '../../domain';
import { icon } from '../assets';
import { available, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, money } from '../format';
import { demandLabel, demandLine, demandOwned, orderSource, orderTitle } from './shell';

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

function orderCard(ctx: Ctx, s: GameState, order: Order): string {
  const sc = ctx.scale;
  const demands = `<ul class="demands">${order.demands.map((d) => `<li>${demandLine(ctx, s, d)}</li>`).join('')}</ul>`;
  const money2 = (m: number): string => `<b class="num">${money(m, sc)}</b> 币`;
  let meta = '';
  let actions = '';
  if (order.status === 'offered') {
    const accept = trial(ctx, { type: 'AcceptOrder', orderId: order.id });
    const reject = trial(ctx, { type: 'RejectOrder', orderId: order.id });
    let reason = accept.ok ? '' : accept.reason;
    if (!accept.ok && accept.code === 'E_INSUFFICIENT_FUNDS') {
      reason = `接单需可用资金 ≥ 冻结 ${money(order.penalty, sc)} + 保留 ${money(ctx.config.orders.acceptReserveMinor, sc)} 币`;
    }
    const reward = acceptedReward(s, order, ctx.config);
    const mod = reward === order.reward ? '' : `，含组件修正，基础 ${money(order.reward, sc)} 币`;
    meta = `<p>预计总报酬 <b class="num" data-testid="reward-${order.id}">${money(reward, sc)}</b> 币（已含货款${mod}；接取时锁定）· 接单后期限 <b class="num">${duration(order.durationMs)}</b></p>
      <p>接单冻结赔偿 ${money2(order.penalty)}，超时或取消时罚没</p>`;
    actions = `<button type="button" class="primary" data-action="order-accept" data-arg="${order.id}"${accept.ok ? '' : ' disabled'}>接取</button>
      <button type="button" data-action="order-reject" data-arg="${order.id}"${reject.ok ? '' : ' disabled'}>拒绝（免罚）</button>
      ${reason ? `<p class="reason">${icon('info')}${esc(reason)}</p>` : ''}`;
  } else if (order.status === 'active') {
    const remaining = order.remainingMs ?? 0;
    const near = remaining <= ORDER_WARNING_MS;
    const deliver = trial(ctx, { type: 'DeliverOrder', orderId: order.id });
    const cancel = trial(ctx, { type: 'CancelOrder', orderId: order.id });
    const missing = missingText(ctx, s, order);
    const reason = deliver.ok ? '' : deliver.code === 'E_ORDER_INSUFFICIENT' ? missing : deliver.reason;
    const paused = s.boxes !== null ? ' · 搜箱中计时暂停' : '';
    meta = `<p class="timer ${near ? 'near' : ''}">${icon('clock')}${near ? '即将超时 · ' : ''}剩余 <b class="num" data-testid="order-remaining">${duration(remaining)}</b>${paused}</p>
      <p>交齐获得 ${money2(order.reward)}（已含货款）并解冻 ${money2(order.frozenAmount)}</p>`;
    actions = `<button type="button" class="primary" data-action="order-deliver" data-arg="${order.id}"${deliver.ok ? '' : ' disabled'}>一次交齐</button>
      <button type="button" class="danger" data-action="order-cancel" data-arg="${order.id}"${cancel.ok ? '' : ' disabled'}>取消订单</button>
      ${reason ? `<p class="reason">${icon('info')}${esc(reason)}</p>` : ''}`;
  } else {
    const lost = order.status === 'expired' || order.status === 'cancelled' ? `罚没冻结赔偿 ${money2(order.penalty)}` : order.status === 'delivered' ? `获得 ${money2(order.reward)}` : '未接，免罚';
    meta = `<p>${lost}</p>`;
  }
  return `<article class="order-card status-${order.status}" data-key="${order.id}" data-testid="order-${order.id}">
    <header><h3>${icon('order')}${esc(orderTitle(order, s))}</h3><span class="status-tag">${STATUS_TEXT[order.status]}</span></header>
    <div class="order-facts"><p class="order-source" data-testid="order-source-${order.id}" data-source="${order.sourceKind}">${esc(orderSource(order, s))}</p>
    ${order.status === 'offered' || order.status === 'active' ? demands : ''}${meta}</div><div class="card-actions">${actions}</div></article>`;
}

/** 订单板正文：手机“预定”页使用；不含页面标题，便于嵌入手机容器。 */
export function orderBoard(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p class="empty">进度未加载</p>';
  const { poolCap, activeCap, refillIntervalMs } = ctx.config.orders;
  const tab = ctx.ui.orderTab;
  const tabBtn = (id: Ctx['ui']['orderTab'], label: string, n: number): string =>
    `<button type="button" role="tab" id="order-tab-${id}" aria-controls="order-panel" tabindex="${tab === id ? 0 : -1}" data-action="order-tab" data-arg="${id}" aria-selected="${tab === id}">${label} <span class="num">${n}</span></button>`;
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
  return `<p class="pool-line">待接 <b class="num">${s.orders.offered.length}/${poolCap}</b> · ${refill} · 履约中 <b class="num">${s.orders.active.length}/${activeCap}</b> · 可用资金 <b class="num">${money(available(s), ctx.scale)}</b> 币</p>
    <div class="tabs order-tabs" role="tablist" aria-label="订单分类">${tabBtn('offered', '待接', s.orders.offered.length)}${tabBtn('active', '履约中', s.orders.active.length)}${tabBtn('history', '记录', s.orders.history.length)}</div>
    <div class="card-grid" role="tabpanel" id="order-panel" aria-labelledby="order-tab-${tab}">${orders.length === 0 ? empty : orders.map((o) => orderCard(ctx, s, o)).join('')}</div>
    <p class="muted rule-note">拒绝未接订单不受惩罚。接单后冻结赔偿；一次交齐才算完成，不支持部分交付。离线、搜箱与逐件揭晓时履约计时暂停；同时到期与交单时到期优先。</p>`;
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
