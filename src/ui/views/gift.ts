// #139/#141 R25：请他尝果（R18-UI-10）纸内内容。
// 固定 1586×992 舞台由 visit.ts 承担，本文件只输出右板内的实时内容：
//   - 四果一排（主四果；历史水果仅在真实持有时追加），整果库存、缺货/容量/只读原因全部实时；
//   - 选中卡与底部主键同源（同一 fruitId），赠 1 枚、不收费，不写价格；
//   - 提交后停在本页显示一次真实结果（对象、数量、库存前后、是否入群），不提供第二次提交。
// 设计 R18-GIFT 只作对照，不铺整页效果图；四果图片按 R18-PROD-FRUIT-* 同 ID 消费。

import type { Customer, GameState, Visit } from '../../domain';
import type { Ctx, GiftResult } from '../ctx';
import { trial } from '../ctx';
import { GIFT_JOIN_COPY, giftJoinOutcome } from '../community-guide';
import { giftFruitIcon, icon } from '../assets';
import { duration, esc, fruitName } from '../format';
import { fruitPlate, WHOLE_PLATE } from '../fruit-plate';
import { preferenceUpdateNote, visibleFruits } from '../fruits';

export interface GiftView {
  visit: Visit;
  customer: Customer;
}

/** 设计像素坐标（1px = 1 设计像素），由 .visit-stage 统一缩放。 */
const at = (x: number, y: number, w: number, h: number): string => `--x:${x};--y:${y};--w:${w};--h:${h}`;

const joinedCount = (state: GameState): number =>
  Object.values(state.customers.byId).filter((customer) => customer.joined !== null).length;

const preferenceValue = (customer: Customer): string =>
  customer.preference.discovered ? fruitName(customer.preference.fruitId) : '还没了解';

function reasonLine(reason: string | null, testid?: string, cls = ''): string {
  if (reason === null) return '';
  return `<p class="visit-reason${cls === '' ? '' : ` ${cls}`}"${testid === undefined ? '' : ` data-testid="${testid}"`}>${icon('info')}<span>${esc(reason)}</span></p>`;
}

/** 卡片内只放短原因；完整原因放在标题与读屏文本里，不缩成缩写。 */
function shortReason(reason: string): string {
  if (reason.includes('社群客户已满')) return '社群已满';
  if (reason.includes('尚未保存') || reason.includes('只读') || reason.includes('核对')) return '暂不可操作';
  return reason.length > 8 ? '不可赠' : reason;
}

function giftCards(ctx: Ctx, view: GiftView, selectedId: string | null): string {
  const state = ctx.state;
  if (state === null) return '';
  return visibleFruits(ctx.config, state)
    .map((fruit) => {
      const qty = state.inventory.fruits[fruit.id] ?? 0;
      const order = trial(ctx, { type: 'GiftTaste', visitId: view.visit.id, fruitId: fruit.id });
      const reason = qty < 1 ? '没有整果' : order.ok ? null : order.reason;
      const selected = selectedId === fruit.id;
      const matched = view.customer.preference.discovered && view.customer.preference.fruitId === fruit.id;
      const name = fruitName(fruit.id);
      const aria = `${name}，${reason ?? `整果 ${qty} 枚`}${matched ? '，偏好果' : ''}${selected ? '，已选中' : ''}`;
      const meta = reason === null ? `库存 ${qty}` : qty < 1 ? '没有整果' : shortReason(reason);
      const spoken = reason === null ? '' : qty < 1 ? `0 枚整果；${reason}` : reason;
      return `<article class="visit-fruit visit-gift-card${selected ? ' is-selected' : ''}${matched ? ' is-preferred' : ''}" data-key="gift-${esc(fruit.id)}" data-testid="visit-gift-${esc(fruit.id)}">
        <button type="button" class="visit-gift-card-hit" data-action="visit-select" data-arg="${esc(fruit.id)}" data-testid="visit-gift-btn-${esc(fruit.id)}" aria-pressed="${selected}" aria-label="${esc(aria)}"${reason === null ? '' : ` disabled title="${esc(reason)}"`}>
          <span class="visit-gift-card-art">${giftFruitIcon(fruit.id, name, 64)}</span>
          <b class="visit-gift-card-name">${esc(name)}${matched ? '<span class="visit-pref-tag">偏好</span>' : ''}</b>
          <span class="visit-gift-card-meta${reason === null ? '' : ' is-blocked'}">${esc(meta)}</span>
          ${spoken === '' ? '' : `<span class="visit-sr">${esc(spoken)}</span>`}
        </button>
      </article>`;
    })
    .join('');
}

function hero(ctx: Ctx): string {
  return fruitPlate(ctx, { className: 'visit-gift-hero at', testid: 'visit-gift-hero', whole: WHOLE_PLATE.gift, style: at(948, 336, 514, 200) });
}

/** 赠尝选择页：身份、四果、选中行、说明与主键。全部读真实状态与试算结果。 */
export function giftPaper(ctx: Ctx, view: GiftView): string {
  const state = ctx.state;
  if (state === null) return '';
  const { visit, customer } = view;
  const discovered = customer.preference.discovered;
  const prefUpdate = preferenceUpdateNote(state, customer);
  const fruits = visibleFruits(ctx.config, state);
  const allBlocked = fruits.every((fruit) => (state.inventory.fruits[fruit.id] ?? 0) < 1);
  const selected = fruits.find((fruit) => fruit.id === ctx.ui.selectedGift) ?? null;
  const selectedQty = selected === null ? 0 : (state.inventory.fruits[selected.id] ?? 0);
  const gift = selected === null ? null : trial(ctx, { type: 'GiftTaste', visitId: visit.id, fruitId: selected.id });
  const joined = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const capReached = customer.joined === null && joined >= capacity;
  const capReason = '社群客户已满：不能请他尝果或邀请入群，仍可推荐购买';
  const noFruitReason = '没有整果可请他尝';
  const giftReason =
    ctx.block !== null
      ? ctx.block
      : allBlocked
        ? noFruitReason
        : capReached
          ? capReason
          : selected === null
            ? '先选择一枚存库整果'
            : gift === null
              ? '先选择一枚存库整果'
              : gift.ok
                ? null
                : gift.code === 'E_INSUFFICIENT_STOCK'
                  ? noFruitReason
                  : gift.reason;
  const available = fruits.filter((fruit) => (state.inventory.fruits[fruit.id] ?? 0) > 0).length;
  const cta =
    allBlocked
      ? '没有整果可赠'
      : selected === null
        ? '选择水果后请对方尝果'
        : `请他尝${fruitName(selected.id)} · 1 枚`;
  const summaryLeft = selected === null ? '未选水果' : `已选${fruitName(selected.id)} · 1 枚`;
  const summaryRight = selected === null ? (allBlocked ? '没有可赠整果' : `可赠 ${available} 种`) : `库存 ${selectedQty}`;
  const showReason = giftReason !== null && !allBlocked && (selected !== null || ctx.block !== null);
  return `<div class="visit-identity-wrap" data-testid="visit-identity">
      <p class="visit-gift-line at" style="${at(955, 262, 505, 32)}"><b>${esc(customer.name)}</b> · 在店等候<span class="visit-gift-wait" data-testid="visit-timer-paused">选择中·已暂停 <b class="num" data-testid="visit-wait">${duration(visit.remainingMs ?? 0)}</b></span></p>
      <p class="visit-gift-pref at" style="${at(955, 300, 505, 32)}" data-testid="visit-pref">${discovered ? `已了解偏好：${esc(preferenceValue(customer))}` : '偏好：还没了解'}${prefUpdate === null ? '' : `<small data-testid="visit-pref-update">（${esc(prefUpdate)}）</small>`}</p>
    </div>
    ${hero(ctx)}
    <div class="visit-fruit-grid visit-gift-cards at" style="${at(948, 520, 514, 156)}" data-testid="visit-gifts">${giftCards(ctx, view, ctx.ui.selectedGift)}</div>
    <p class="visit-gift-summary at" style="${at(955, 686, 501, 34)}" data-testid="visit-gift-summary"><span>${esc(summaryLeft)}</span><span>${esc(summaryRight)}</span></p>
    <span class="visit-gift-rule at" style="${at(955, 730, 501, 1)}" aria-hidden="true"></span>
    ${allBlocked ? reasonLine(noFruitReason, 'visit-gift-empty', 'visit-at-reason visit-gift-empty') : `<p class="visit-foot-note at" style="${at(955, 744, 501, 24)}">每次消耗 1 枚整果；未入群不返还。赠尝不收费。</p>`}
    ${allBlocked || showReason ? '' : `<p class="visit-gift-invite at" data-testid="gift-join-note" style="${at(955, 768, 501, 36)}">${esc(GIFT_JOIN_COPY.invite)}</p>`}
    <div class="visit-submit at" style="${at(948, 808, 508, 78)}">
      <button type="button" class="primary" data-action="visit-gift" data-arg="${esc(selected?.id ?? '')}" data-testid="visit-gift-confirm"${giftReason === null ? '' : ' disabled'}>${esc(cta)}</button>
    </div>
    ${showReason ? `<p class="visit-submit-reason at" style="${at(955, 786, 501, 20)}"${ctx.block === null ? '' : ' data-testid="visit-block"'}>${icon('info')}<span>${esc(giftReason)}</span></p>` : ''}
    <button type="button" class="visit-back at" style="${at(1070, 882, 260, 40)}" data-action="visit-view" data-arg="home" data-testid="visit-back"><span aria-hidden="true">↩</span>返回接待</button>`;
}

/** 赠尝结果页：只读一次真实成交/拒绝；对象、数量、库存前后与入群结果都来自领域状态。 */
export function giftResultPaper(ctx: Ctx): string | null {
  const result: GiftResult | null = ctx.ui.giftResult;
  const state = ctx.state;
  if (result === null || state === null) return null;
  const visit = state.customers.visits[result.visitId];
  const customer = state.customers.byId[result.customerId];
  if (visit === undefined || customer === undefined) return null;
  const interaction = visit.interaction;
  if (interaction === null || interaction.kind !== 'gift') return null;
  const fruit = fruitName(result.fruitId);
  // 用提交时记下的真实结果，而不是之后可能变化的状态。
  const joined = result.joined;
  const joinedTotal = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const response = result.converted && joined
    ? `${customer.name}尝了${fruit}，聊得不错，加入了街坊群（${joinedTotal}/${capacity}）。`
    : `${customer.name}尝了${fruit}，这次没多聊，没有入群。`;
  const outcome = giftJoinOutcome(customer.name, result.converted && joined);
  return `<div class="visit-gift-result at" style="${at(948, 268, 514, 650)}" data-testid="visit-gift-result" data-gift-state="result">
    <p class="visit-gift-line"><b>${esc(customer.name)}</b> · 已结束接待<span class="visit-gift-wait"><i class="visit-gift-done">已赠尝</i></span></p>
    <div class="visit-gift-result-hero">
      <span class="visit-gift-result-art">${giftFruitIcon(result.fruitId, fruit, 132)}</span>
      <div class="visit-gift-result-copy">
        <h2>已赠尝 · ${esc(fruit)} 1 枚</h2>
        <p data-testid="visit-gift-response">${esc(response)}</p>
        <p data-testid="gift-join-result">${esc(outcome)}</p>
        <p class="visit-gift-result-social">社群：${joined ? `已入群 · ${joinedTotal}/${capacity}` : '未入群'} · 本次不收费</p>
      </div>
    </div>
    <dl class="visit-gift-facts" data-testid="visit-gift-facts">
      <div><dt>赠出</dt><dd>${esc(fruit)} · <b class="num">1</b> 枚</dd></div>
      <div><dt>库存</dt><dd><b class="num">${result.before}</b> → <b class="num">${result.after}</b></dd></div>
      <div><dt>费用</dt><dd><b class="num">0</b> 币</dd></div>
    </dl>
    <p class="visit-foot-note visit-gift-result-note">赠 1 枚，不收费；尾数未动。</p>
    <div class="visit-submit">
      <button type="button" class="primary" disabled data-testid="visit-gift-done">已赠尝</button>
    </div>
    <button type="button" class="visit-back" data-action="visit-view" data-arg="home" data-testid="visit-back"><span aria-hidden="true">↩</span>返回接待</button>
  </div>`;
}
