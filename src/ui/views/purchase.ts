// #139/#141 R26：推荐购买（R18-UI-11，R14 修订）纸内内容。
// 固定 1586×992 舞台由 visit.ts 承担，本文件只输出右板内的实时内容：
//   - 四果一排（主四果；历史水果仅在真实持有时追加），整果库存、目录价、缺货/只读原因全部实时；
//   - 选中卡与底部主键同源（同一 fruitId），成交才扣 1 枚并按目录价收款；
//   - 提交后停在本页显示一次真实结果（成交/拒绝、对象、1 枚、单价、库存前后、收款、入群），不提供第二次提交。
// “推荐购买”是买卖动作，不是免费宣传：不写价格以外的收益，也不写好感/关系/利润。
// 设计 R18-PROMOTION 只作对照，不铺整页效果图；四果图片按 R18-PROD-FRUIT-* 同 ID 消费。

import type { Customer, GameState, Visit } from '../../domain';
import type { Ctx, PurchaseResult } from '../ctx';
import { trial } from '../ctx';
import { giftFruitIcon, icon } from '../assets';
import { duration, esc, fruitName, money } from '../format';
import { fruitPlate, WHOLE_PLATE } from '../fruit-plate';
import { visibleFruits } from '../fruits';

export interface PurchaseView {
  visit: Visit;
  customer: Customer;
}

/** 推荐购买默认果：已发现偏好且仍有整果才默认选中；未知偏好或偏好果无库存时由玩家自选。 */
export function defaultPurchaseFruit(ctx: Ctx, customer: Customer): string | null {
  if (ctx.state === null || !customer.preference.discovered) return null;
  const fruitId = customer.preference.fruitId;
  return (ctx.state.inventory.fruits[fruitId] ?? 0) >= 1 ? fruitId : null;
}

/** 设计像素坐标（1px = 1 设计像素），由 .visit-stage 统一缩放。 */
const at = (x: number, y: number, w: number, h: number): string => `--x:${x};--y:${y};--w:${w};--h:${h}`;

const joinedCount = (state: GameState): number =>
  Object.values(state.customers.byId).filter((customer) => customer.joined !== null).length;

function reasonLine(reason: string | null, testid?: string, cls = ''): string {
  if (reason === null) return '';
  return `<p class="visit-reason${cls === '' ? '' : ` ${cls}`}"${testid === undefined ? '' : ` data-testid="${testid}"`}>${icon('info')}<span>${esc(reason)}</span></p>`;
}

/** 卡片内只放短原因；完整原因放在标题与读屏文本里，不缩成缩写。 */
function shortReason(reason: string): string {
  if (reason.includes('社群客户已满')) return '社群已满';
  if (reason.includes('尚未保存') || reason.includes('只读') || reason.includes('核对')) return '暂不可操作';
  return reason.length > 8 ? '不可卖' : reason;
}

/** 四果卡：图片、名称、真实目录价与整果存量；缺货卡禁用并写明没有整果可卖。 */
function purchaseCards(ctx: Ctx, view: PurchaseView, selectedId: string | null): string {
  const state = ctx.state;
  if (state === null) return '';
  return visibleFruits(ctx.config, state)
    .map((fruit) => {
      const qty = state.inventory.fruits[fruit.id] ?? 0;
      const order = trial(ctx, { type: 'RecommendPurchase', visitId: view.visit.id, fruitId: fruit.id });
      const price = money(fruit.priceMinor, ctx.scale);
      const emptyText = '没有整果可卖';
      const reason = qty < 1 ? emptyText : order.ok ? null : order.code === 'E_INSUFFICIENT_STOCK' ? emptyText : order.reason;
      const selected = selectedId === fruit.id;
      const matched = view.customer.preference.discovered && view.customer.preference.fruitId === fruit.id;
      const name = fruitName(fruit.id);
      const aria = `${name}，目录价 ${price} 币，${reason ?? `整果 ${qty} 枚`}${matched ? '，偏好果' : ''}${selected ? '，已选中' : ''}`;
      const meta = reason === null ? `存 ${qty} 枚` : qty < 1 ? '缺货 · 0 枚' : shortReason(reason);
      const spoken = reason === null ? '' : qty < 1 ? `0 枚整果；${reason}` : reason;
      return `<article class="visit-purchase-card${selected ? ' is-selected' : ''}${matched ? ' is-preferred' : ''}" data-key="purchase-${esc(fruit.id)}" data-testid="visit-purchase-${esc(fruit.id)}">
        <button type="button" class="visit-purchase-card-hit" data-action="visit-purchase-select" data-arg="${esc(fruit.id)}" data-testid="visit-purchase-btn-${esc(fruit.id)}" aria-pressed="${selected}" aria-label="${esc(aria)}"${reason === null ? '' : ` disabled title="${esc(reason)}"`}>
          <span class="visit-purchase-card-art">${giftFruitIcon(fruit.id, name, 58)}</span>
          <b class="visit-purchase-card-name">${esc(name)}${matched ? '<span class="visit-pref-tag">偏好</span>' : ''}</b>
          <span class="visit-purchase-card-price num">${esc(price)} 币</span>
          <span class="visit-purchase-card-meta${reason === null ? '' : ' is-blocked'}">${esc(meta)}</span>
          ${spoken === '' ? '' : `<span class="visit-sr">${esc(spoken)}</span>`}
        </button>
      </article>`;
    })
    .join('');
}

/** 果盘沿用接待舞台同一组生产母版四果，只作装饰；库存真假由卡片与主键决定。 */
function hero(ctx: Ctx): string {
  return fruitPlate(ctx, { className: 'visit-purchase-hero at', testid: 'visit-purchase-hero', whole: WHOLE_PLATE.purchase, style: at(948, 352, 514, 200) });
}

/** 推荐购买选择页：身份、四果、价格、选中行、说明与主键。全部读真实状态与试算结果。 */
export function purchasePaper(ctx: Ctx, view: PurchaseView): string {
  const state = ctx.state;
  if (state === null) return '';
  const { visit, customer } = view;
  const fruits = visibleFruits(ctx.config, state);
  const allBlocked = fruits.every((fruit) => (state.inventory.fruits[fruit.id] ?? 0) < 1);
  const selectedId = ctx.ui.selectedPurchase ?? defaultPurchaseFruit(ctx, customer);
  const selected = fruits.find((fruit) => fruit.id === selectedId) ?? null;
  const selectedQty = selected === null ? 0 : (state.inventory.fruits[selected.id] ?? 0);
  const purchase = selected === null ? null : trial(ctx, { type: 'RecommendPurchase', visitId: visit.id, fruitId: selected.id });
  const joined = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const capReached = customer.joined === null && joined >= capacity;
  const purchaseReason =
    ctx.block !== null
      ? ctx.block
      : allBlocked
        ? '没有整果可卖'
        : selected === null
          ? '先选择一枚存库整果'
          : purchase === null
            ? '先选择一枚存库整果'
            : purchase.ok
              ? null
              : purchase.code === 'E_INSUFFICIENT_STOCK'
                ? '没有整果可卖'
                : purchase.reason;
  const available = fruits.filter((fruit) => (state.inventory.fruits[fruit.id] ?? 0) > 0).length;
  const price = selected === null ? null : money(selected.priceMinor, ctx.scale);
  const cta =
    allBlocked
      ? '没有整果可卖'
      : selected === null
        ? '选择水果后推荐购买'
        : `推荐购买${fruitName(selected.id)} · ${price} 币`;
  const summaryLeft = selected === null ? '未选水果' : `已选${fruitName(selected.id)} · 1 枚`;
  const summaryRight =
    selected === null ? (allBlocked ? '没有可卖整果' : `可卖 ${available} 种`) : `目录价 ${price} 币`;
  const showReason = purchaseReason !== null && !allBlocked && (selected !== null || ctx.block !== null);
  const joinedText = customer.joined === null ? '尚未入群' : '已入群';
  return `<div class="visit-identity-wrap" data-testid="visit-identity">
      <div class="visit-purchase-id at" style="${at(948, 252, 514, 84)}" data-testid="visit-purchase-id">
        <div class="visit-purchase-cell is-name"><span class="visit-purchase-label">来访街坊</span><b class="visit-purchase-name">${esc(customer.name)}</b></div>
        <div class="visit-purchase-cell"><span class="visit-purchase-label" data-testid="visit-timer-paused">选择中·已暂停</span><b class="visit-purchase-wait num" data-testid="visit-wait">${duration(visit.remainingMs ?? 0)}</b></div>
        <div class="visit-purchase-cell"><span class="visit-purchase-label">社群</span><b class="visit-purchase-social" data-testid="visit-purchase-joined">${joinedText}</b></div>
      </div>
    </div>
    ${hero(ctx)}
    <div class="visit-fruit-grid visit-purchase-cards at" style="${at(948, 520, 514, 156)}" data-testid="visit-purchases">${purchaseCards(ctx, view, selectedId)}</div>
    <p class="visit-purchase-summary at" style="${at(955, 686, 501, 34)}" data-testid="visit-purchase-summary"><span>${esc(summaryLeft)}</span><span>${esc(summaryRight)}</span></p>
    <span class="visit-purchase-rule-line at" style="${at(955, 730, 501, 1)}" aria-hidden="true"></span>
    ${allBlocked
      ? reasonLine('没有整果可卖', 'visit-purchase-empty', 'visit-at-reason visit-purchase-empty')
      : capReached
        ? `<p class="visit-foot-note visit-purchase-note at" style="${at(955, 744, 501, 26)}" data-testid="visit-purchase-cap">社群已满 ${joined}/${capacity}：按整果成交并收款，本次不会入群。</p>`
        : `<details class="visit-purchase-more at" style="${at(955, 742, 501, 28)}" data-testid="visit-purchase-more">
            <summary>按整果成交 · 收费与入群说明</summary>
            <div class="visit-purchase-more-body">
              <p>按整果成交：成交扣 1 枚整果并按目录价收款；不成交不扣果、不加钱。</p>
              <p>成交不产生订单、预定或收购额度；社群已满时仍可成交，但本次不会入群。</p>
            </div>
          </details>`}
    <div class="visit-submit at" style="${at(948, 808, 508, 78)}">
      <button type="button" class="primary" data-action="visit-purchase" data-arg="${esc(selected?.id ?? '')}" data-testid="visit-purchase-confirm"${purchaseReason === null ? '' : ' disabled'}>${esc(cta)}</button>
    </div>
    ${showReason ? `<p class="visit-submit-reason at" style="${at(955, 786, 501, 20)}"${ctx.block === null ? '' : ' data-testid="visit-block"'}>${icon('info')}<span>${esc(purchaseReason)}</span></p>` : ''}
    <button type="button" class="visit-back at" style="${at(1070, 882, 260, 40)}" data-action="visit-view" data-arg="home" data-testid="visit-back"><span aria-hidden="true">↩</span>返回接待</button>`;
}

/** 推荐购买结果页：只读一次真实成交/拒绝；对象、数量、单价、库存前后、收款与入群都来自领域状态。 */
export function purchaseResultPaper(ctx: Ctx): string | null {
  const result: PurchaseResult | null = ctx.ui.purchaseResult;
  const state = ctx.state;
  if (result === null || state === null) return null;
  const visit = state.customers.visits[result.visitId];
  const customer = state.customers.byId[result.customerId];
  if (visit === undefined || customer === undefined) return null;
  const interaction = visit.interaction;
  if (interaction === null || interaction.kind !== 'purchase') return null;
  const fruit = fruitName(result.fruitId);
  const price = money(result.priceMinor, ctx.scale);
  const soldQty = result.bought ? 1 : 0;
  const total = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  // 用提交时记下的真实结果；已入群可能是本次成交后的首次入群，也可能是旧街坊再成交。
  const joinedNow = result.joined && customer.joined?.visitId === result.visitId;
  const alreadyJoined = result.joined && !joinedNow;
  const response = result.bought
    ? joinedNow
      ? `${customer.name}按目录价买下${fruit} 1 枚，并加入了街坊群（${total}/${capacity}）。`
      : alreadyJoined
        ? `${customer.name}按目录价买下${fruit} 1 枚；已经是群里街坊。`
        : result.joinSkipped === 'capacity'
          ? `${customer.name}按目录价买下${fruit} 1 枚；社群已满，本次未入群。`
          : `${customer.name}按目录价买下${fruit} 1 枚；这次没有加入街坊群。`
    : `${customer.name}这次没有买，${fruit}和钱都没动。`;
  const social = joinedNow
    ? `已入群 · ${total}/${capacity}`
    : alreadyJoined
      ? '已是街坊群成员'
      : result.joinSkipped === 'capacity'
        ? '未入群 · 社群已满'
        : result.bought
          ? '未入群'
          : '未入群 · 未成交';
  return `<div class="visit-purchase-result at" style="${at(948, 268, 514, 650)}" data-testid="visit-purchase-result" data-purchase-state="result">
    <p class="visit-purchase-result-line"><b>${esc(customer.name)}</b> · 已结束接待<span><i class="visit-purchase-done">${result.bought ? '已成交' : '未成交'}</i></span></p>
    <div class="visit-purchase-result-hero">
      <span class="visit-purchase-result-art">${giftFruitIcon(result.fruitId, fruit, 128)}</span>
      <div class="visit-purchase-result-copy">
        <h2>${result.bought ? '已成交' : '未成交'} · ${esc(fruit)} ${soldQty} 枚</h2>
        <p data-testid="visit-purchase-response">${esc(response)}</p>
        <p class="visit-purchase-result-social">社群：${esc(social)} · 本次收款 ${result.bought ? esc(price) : '0'} 币</p>
      </div>
    </div>
    <dl class="visit-purchase-facts" data-testid="visit-purchase-facts">
      <div><dt>卖出</dt><dd>${esc(fruit)} · <b class="num">${soldQty}</b> 枚</dd></div>
      <div><dt>库存</dt><dd><b class="num">${result.before}</b> → <b class="num">${result.after}</b></dd></div>
      <div><dt>目录价</dt><dd><b class="num">${esc(price)}</b> 币</dd></div>
      <div><dt>收款</dt><dd><b class="num">${result.bought ? esc(price) : '0'}</b> 币</dd></div>
    </dl>
    <p class="visit-foot-note visit-purchase-result-note">按整果成交：成交扣 1 枚整果并按目录价收款；拒绝不扣果、不加钱。不产生订单、预定或收购额度。</p>
    <div class="visit-submit">
      <button type="button" class="primary" disabled data-testid="visit-purchase-done">${result.bought ? '已成交' : '未成交'}</button>
    </div>
    <button type="button" class="visit-back" data-action="visit-view" data-arg="home" data-testid="visit-back"><span aria-hidden="true">↩</span>返回场景</button>
  </div>`;
}
