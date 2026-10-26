// 接待来访：只读取当前 waiting 来访与客户记录，操作走 DiscoverPreference／GiftTaste／Recommend／DismissVisit。
// 未发现的偏好不显示；整果数量来自 inventory.fruits，尾数只作为“不可品尝”的说明，不参与赠送。
// 按钮可用性与拒绝原因来自 trial／领域会话状态，UI 不重算转化率、容量或库存规则。

import type { Customer, GameState, Visit } from '../../domain';
import { fruitIcon, icon } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, fruitName, money } from '../format';
import { preferenceUpdateNote, visibleFruits } from '../fruits';
import { customerArt, pageArt } from '../page-art';

export interface VisitView {
  visit: Visit;
  customer: Customer;
}

/** 当前待接待来访；flag 关闭、无来访或客户记录缺失时返回 null，不渲染占位数据。 */
export function currentVisit(ctx: Ctx): VisitView | null {
  if (!ctx.config.features.customerFlow) return null;
  const state = ctx.state;
  if (state === null) return null;
  const id = state.customers.activeVisitId;
  if (id === null) return null;
  const visit = state.customers.visits[id];
  if (visit === undefined || visit.status !== 'waiting') return null;
  const customer = state.customers.byId[visit.customerId];
  if (customer === undefined) return null;
  return { visit, customer };
}

export const joinedCount = (state: GameState): number =>
  Object.values(state.customers.byId).filter((customer) => customer.joined !== null).length;

/** 场景与抽屉共用的偏好文案：未发现时绝不泄露具体水果。 */
export function preferenceValue(customer: Customer): string {
  return customer.preference.discovered ? fruitName(customer.preference.fruitId) : '还没了解';
}

export const preferenceText = (customer: Customer): string => `偏好：${preferenceValue(customer)}`;

function reasonLine(reason: string | null, testid?: string): string {
  if (reason === null) return '';
  return `<p class="reason"${testid === undefined ? '' : ` data-testid="${testid}"`}>${icon('info')}${esc(reason)}</p>`;
}

function giftRows(ctx: Ctx, view: VisitView): string {
  const state = ctx.state;
  if (state === null) return '';
  const { visit, customer } = view;
  // 四果常列；历史水果持有整果或尾数时才列出（#103）。
  return visibleFruits(ctx.config, state)
    .map((fruit) => {
      const qty = state.inventory.fruits[fruit.id] ?? 0;
      const remainder = state.inventory.remainders[fruit.id] ?? 0;
      const gift = qty >= 1 ? trial(ctx, { type: 'GiftTaste', visitId: visit.id, fruitId: fruit.id }) : null;
      const reason =
        qty < 1
          ? remainder > 0
            ? `尾数 ${money(remainder, ctx.scale)} 币不能品尝`
            : '没有整果'
          : gift !== null && !gift.ok
            ? gift.reason
            : null;
      const matched = customer.preference.discovered && customer.preference.fruitId === fruit.id;
      const name = fruitName(fruit.id);
      return `<article class="visit-fruit${ctx.ui.selectedGift === fruit.id ? ' is-selected' : ''}${matched ? ' is-preferred' : ''}" data-key="gift-${esc(fruit.id)}" data-testid="visit-gift-${esc(fruit.id)}">
        <header>${fruitIcon(fruit.id, name, 28)}<h3>${esc(name)}</h3>${matched ? '<span class="visit-pref-tag">偏好</span>' : ''}</header>
        <p><b class="num">${qty}</b> 枚整果 · 尾数 <span class="num">${money(remainder, ctx.scale)}</span> 币</p>
        <button type="button" data-action="visit-select" data-arg="${esc(fruit.id)}" data-testid="visit-gift-btn-${esc(fruit.id)}" aria-pressed="${ctx.ui.selectedGift === fruit.id}"${reason === null ? '' : ' disabled'}>${ctx.ui.selectedGift === fruit.id ? '已选中' : '选择'}</button>
        ${reasonLine(reason)}
      </article>`;
    })
    .join('');
}

export function renderVisit(ctx: Ctx): string {
  const state = ctx.state;
  const view = currentVisit(ctx);
  if (state === null || view === null) {
    return `<div class="ledger visit-ledger" data-testid="visit-page">
      <div class="page-head"><h1 tabindex="-1">接待来访</h1><button type="button" data-action="nav" data-arg="scene">返回场景</button></div>
      <p class="empty" data-testid="visit-empty">门前没有正在等候的街坊。</p>
    </div>`;
  }

  const { visit, customer } = view;
  const discovered = customer.preference.discovered;
  const prefUpdate = preferenceUpdateNote(state, customer);
  const discover = trial(ctx, { type: 'DiscoverPreference', visitId: visit.id });
  const recommend = trial(ctx, { type: 'Recommend', visitId: visit.id });
  const dismiss = trial(ctx, { type: 'DismissVisit', visitId: visit.id });
  const joined = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const capReached = customer.joined === null && joined >= capacity;
  const discoverReason = discovered ? '偏好已经了解' : discover.ok ? null : discover.reason;
  const remaining = visit.remainingMs ?? 0;
  const allGiftBlocked = ctx.config.fruits.every((fruit) => (state.inventory.fruits[fruit.id] ?? 0) < 1);

  const subpage = ctx.ui.visitView;
  const selected = ctx.config.fruits.find(f => f.id === ctx.ui.selectedGift);
  const gift = selected ? trial(ctx, { type: 'GiftTaste', visitId: visit.id, fruitId: selected.id }) : null;
  const giftReason = gift === null ? '先选择一枚存库整果' : gift.ok ? null : gift.reason;
  const back = '<button type="button" data-action="visit-view" data-arg="home" data-testid="visit-back">返回接待</button>';
  const identity = `<section class="visit-card" data-testid="visit-identity">
    <header><span class="visit-avatar" aria-hidden="true">${customerArt(customer.candidateKey, true) || esc(customer.name.slice(0, 1))}</span>
      <div><h2>${esc(customer.name)}</h2><p>${customer.joined === null ? '还没加入街坊群' : '已经是街坊群成员'}</p></div><span class="status-tag">在店等候</span></header>
    <dl class="visit-facts"><dt>剩余等候</dt><dd><b class="num" data-testid="visit-wait">${duration(remaining)}</b>${state.boxes !== null ? ' · 搜箱暂停' : ''}</dd>
      <dt>偏好</dt><dd data-testid="visit-pref">${discovered ? `已了解：${esc(preferenceValue(customer))}` : '还没了解'}${prefUpdate === null ? '' : `<small data-testid="visit-pref-update">（${esc(prefUpdate)}）</small>`}</dd>
      <dt>社群</dt><dd data-testid="visit-joined">${customer.joined === null ? '未入群' : '已入群'}</dd>
      <dt>已入群</dt><dd><b class="num" data-testid="visit-cap">${joined}/${capacity}</b></dd></dl>
    ${reasonLine(ctx.block, 'visit-block')}${capReached ? reasonLine('社群客户已满，暂时不能再邀请入群', 'visit-cap-reason') : ''}
    ${customer.joined === null ? '' : '<p class="visit-returning">这位街坊已经入群。这里保留赠尝与免费推介，不进行当面交易，也不保证产生预定。</p>'}
  </section>`;
  let actions: string;
  if (subpage === 'gift') {
    actions = `<section class="visit-gift-card" data-testid="visit-gifts"><h2>选择品尝的水果</h2>
      <p>每次赠送消耗 1 枚存库整果，尾数不能品尝。确认后本次来访结束；未入群也不返还水果。</p>
      ${allGiftBlocked ? reasonLine('没有整果可赠送；尾数不能品尝', 'visit-gift-empty') : ''}
      <div class="visit-fruit-grid">${giftRows(ctx, view)}</div>
      <div class="visit-submit"><button type="button" class="primary" data-action="visit-gift" data-arg="${esc(selected?.id ?? '')}" data-testid="visit-gift-confirm"${giftReason === null ? '' : ' disabled'}>${selected ? `赠送${esc(fruitName(selected.id))} · 1 枚` : '选择水果后确认赠送'}</button>${reasonLine(giftReason)}${back}</div></section>`;
  } else if (subpage === 'recommend') {
    actions = `<section class="visit-promotion" data-testid="visit-promotion">
      <div class="visit-fruit-plate" aria-hidden="true">${['apple', 'orange', 'papaya'].map(id => fruitIcon(id, fruitName(id), 56)).join('')}</div>
      <h2>阿荣</h2><p>“我这儿也卖些水果，你可以先了解了解。有需要可以进街坊群，之后在群里预定。”</p>
      <p>免费介绍，不消耗水果。本次互动结束后街坊会离店；是否入群以对方回应为准。</p>
      <div class="visit-submit"><button type="button" class="primary" data-action="visit-recommend" data-testid="visit-recommend"${recommend.ok ? '' : ' disabled'}>开始免费推介</button>${recommend.ok ? '' : reasonLine(recommend.reason)}${back}</div></section>`;
  } else {
    actions = `<section class="visit-home-actions">
      <button type="button" data-action="visit-discover" data-testid="visit-discover"${discoverReason === null ? '' : ' disabled'}>${discovered ? '偏好已了解' : '了解偏好'}</button>${reasonLine(discoverReason)}
      <div class="visit-choices"><button type="button" data-action="visit-view" data-arg="gift" data-testid="visit-open-gift"><b>赠送品尝</b><span>选一枚整果招待街坊</span></button>
      <button type="button" data-action="visit-view" data-arg="recommend" data-testid="visit-open-recommend"><b>推销介绍</b><span>免费介绍，邀请入群</span></button></div>
      <button type="button" class="danger" data-action="visit-dismiss" data-testid="visit-dismiss"${dismiss.ok ? '' : ' disabled'}>送客</button>${dismiss.ok ? '' : reasonLine(dismiss.reason)}
      <p class="muted">等候结束后街坊会自动离店。</p></section>`;
  }
  const title = subpage === 'gift' ? '赠送品尝' : subpage === 'recommend' ? '推销介绍' : '接待来访';
  return `<div class="visit-ledger" data-testid="visit-page" data-visit-id="${esc(visit.id)}" data-view="${subpage}">
    <div class="visit-stage" role="img" aria-label="阿荣在柜台后看向来访街坊" data-testid="visit-stage" data-pose="greeting">
      ${pageArt('reception-empty-scene', 'page-backdrop')}
      <div class="visit-person visit-owner" aria-hidden="true">${pageArt('arong-reception')}<i></i><span>阿荣</span></div><div class="visit-counter" aria-hidden="true"></div>
      <div class="visit-person visit-guest" aria-hidden="true">${customerArt(customer.candidateKey)}<i></i><span>街坊</span></div>
    </div>
    <div class="visit-panel">${pageArt('reception-paper', 'panel-art')}<div class="page-head">${pageArt('reception-header', 'visit-heading-art')}<h1 tabindex="-1">${title}</h1>${subpage === 'home' ? '' : back.replace('visit-back', 'visit-back-top')}</div>${identity}${actions}</div>
  </div>`;
}
