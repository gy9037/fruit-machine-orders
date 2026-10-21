// 接待来访：只读取当前 waiting 来访与客户记录，操作走 DiscoverPreference／GiftTaste／Recommend／DismissVisit。
// 未发现的偏好不显示；整果数量来自 inventory.fruits，尾数只作为“不可品尝”的说明，不参与赠送。
// 按钮可用性与拒绝原因来自 trial／领域会话状态，UI 不重算转化率、容量或库存规则。

import type { Customer, GameState, Visit } from '../../domain';
import { fruitIcon, icon } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, fruitName, money } from '../format';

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
export function preferenceText(customer: Customer): string {
  return customer.preference.discovered ? `偏好：${fruitName(customer.preference.fruitId)}` : '偏好：还没了解';
}

function reasonLine(reason: string | null, testid?: string): string {
  if (reason === null) return '';
  return `<p class="reason"${testid === undefined ? '' : ` data-testid="${testid}"`}>${icon('info')}${esc(reason)}</p>`;
}

function giftRows(ctx: Ctx, view: VisitView): string {
  const state = ctx.state;
  if (state === null) return '';
  const { visit, customer } = view;
  return ctx.config.fruits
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
      return `<article class="visit-fruit${matched ? ' is-preferred' : ''}" data-key="gift-${esc(fruit.id)}" data-testid="visit-gift-${esc(fruit.id)}">
        <header>${fruitIcon(fruit.id, name, 28)}<h3>${esc(name)}</h3>${matched ? '<span class="visit-pref-tag">偏好</span>' : ''}</header>
        <p><b class="num">${qty}</b> 枚整果 · 尾数 <span class="num">${money(remainder, ctx.scale)}</span> 币</p>
        <button type="button" data-action="visit-gift" data-arg="${esc(fruit.id)}" data-testid="visit-gift-btn-${esc(fruit.id)}"${reason === null ? '' : ' disabled'}>赠送 1 枚</button>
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
  const discover = trial(ctx, { type: 'DiscoverPreference', visitId: visit.id });
  const recommend = trial(ctx, { type: 'Recommend', visitId: visit.id });
  const dismiss = trial(ctx, { type: 'DismissVisit', visitId: visit.id });
  const joined = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const capReached = customer.joined === null && joined >= capacity;
  const discoverReason = discovered ? '偏好已经了解' : discover.ok ? null : discover.reason;
  const remaining = visit.remainingMs ?? 0;
  const allGiftBlocked = ctx.config.fruits.every((fruit) => (state.inventory.fruits[fruit.id] ?? 0) < 1);

  return `<div class="ledger visit-ledger" data-testid="visit-page" data-visit-id="${esc(visit.id)}">
    <div class="page-head"><h1 tabindex="-1">接待来访</h1><button type="button" data-action="nav" data-arg="scene">返回场景</button></div>
    <p class="pool-line">在店街坊 <b class="num">1</b> 位 · 等候结束会自动离店 · 本次来访结束后再排下一周期</p>

    <div class="visit-layout">
      <section class="visit-card" data-testid="visit-identity">
        <header>
          <span class="visit-avatar" aria-hidden="true">${esc(customer.name.slice(0, 1))}</span>
          <div><h2>${esc(customer.name)}</h2><p>${customer.joined === null ? '还没加入街坊群' : '已经是街坊群成员'}</p></div>
          <span class="status-tag">在店等候</span>
        </header>
        <dl class="visit-facts">
          <dt>剩余等候</dt><dd><b class="num" data-testid="visit-wait">${duration(remaining)}</b>${state.boxes !== null ? ' · 搜箱暂停' : ''}</dd>
          <dt>偏好</dt><dd data-testid="visit-pref">${discovered ? `已了解：${esc(fruitName(customer.preference.fruitId))}` : '还没了解'}</dd>
          <dt>社群</dt><dd data-testid="visit-joined">${customer.joined === null ? '未入群' : '已入群'}</dd>
          <dt>已入群</dt><dd><b class="num" data-testid="visit-cap">${joined}/${capacity}</b></dd>
        </dl>
        ${reasonLine(ctx.block, 'visit-block')}
        ${capReached ? reasonLine('社群客户已满，暂时不能再邀请入群', 'visit-cap-reason') : ''}
        <div class="visit-actions">
          <button type="button" data-action="visit-discover" data-testid="visit-discover"${discoverReason === null ? '' : ' disabled'}>${discovered ? '偏好已了解' : '了解偏好'}</button>
          <button type="button" class="primary" data-action="visit-recommend" data-testid="visit-recommend"${recommend.ok ? '' : ' disabled'}>免费推介</button>
          <button type="button" class="danger" data-action="visit-dismiss" data-testid="visit-dismiss"${dismiss.ok ? '' : ' disabled'}>送客</button>
        </div>
        ${reasonLine(discoverReason)}
        ${recommend.ok ? '' : reasonLine(recommend.reason)}
        ${dismiss.ok ? '' : reasonLine(dismiss.reason)}
      </section>

      <section class="visit-gift-card" data-testid="visit-gifts">
        <h2>赠送品尝</h2>
        <p>每次赠送消耗 <b>1 枚存库整果</b>；当前奖励尾数不能直接用于品尝；同种水果后续奖励会继续累计，可凑成整果。结果由领域事件结算。</p>
        ${allGiftBlocked ? reasonLine('没有整果可赠送；尾数不能品尝', 'visit-gift-empty') : ''}
        <div class="visit-fruit-grid">${giftRows(ctx, view)}</div>
      </section>
    </div>

    <p class="muted rule-note">了解偏好只记录已知信息；赠送与推介只对当前等候的街坊生效。失败也会结束本次来访并进入再访冷却。</p>
  </div>`;
}
