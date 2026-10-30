// 接待来访：只读取当前 waiting 来访与客户记录，操作走 DiscoverPreference／GiftTaste／RecommendPurchase／DismissVisit。
// #139 Page2 L08：三个视图共用同一个 1586×992 舞台、同一位阿荣与同一块右板，只换右纸内容。
// 左净景（无人物）＋阿荣回贴＋真实候选客人回贴；右板用空白整板承载实时标题/身份/按钮。
// 设计图的 02:18、尚未入群、设计 8 果与 6/3/1 枚库存示例都不上屏：等候、入群、容量与库存来自 state/trial。
// 未发现的偏好不显示具体水果；卡片只显示整果数量，尾数是仓库结算口径，不在接待页说明或参与交易。
// #141 推荐购买按目录基础价卖 1 枚：默认优先已发现的偏好果，未知偏好由玩家从四果中选择。

import type { Customer, GameState, Visit } from '../../domain';
import { fruitIcon, icon } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, fruitName, money } from '../format';
import { preferenceUpdateNote, visibleFruits } from '../fruits';
import { artLayer, customerFigure, boundedPerson, pageArt, SCENE_PROP } from '../page-art';
import { hudWallet } from '../hud';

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

/** 推荐购买默认果：已发现偏好且仍有整果才默认选中；未知偏好或偏好果无库存时由玩家自选。 */
export function defaultPurchaseFruit(ctx: Ctx, customer: Customer): string | null {
  if (ctx.state === null || !customer.preference.discovered) return null;
  const fruitId = customer.preference.fruitId;
  return (ctx.state.inventory.fruits[fruitId] ?? 0) >= 1 ? fruitId : null;
}

/** 设计像素坐标（1px = 1 设计像素），由 .visit-stage 统一缩放。 */
const at = (x: number, y: number, w: number, h: number): string => `--x:${x};--y:${y};--w:${w};--h:${h}`;

function reasonLine(reason: string | null, testid?: string, cls = ''): string {
  if (reason === null) return '';
  return `<p class="visit-reason${cls === '' ? '' : ` ${cls}`}"${testid === undefined ? '' : ` data-testid="${testid}"`}>${icon('info')}<span>${esc(reason)}</span></p>`;
}

/** 右板抬头：关闭固定在设计坐标；子页另给原位返回箭头，底部“返回接待”仍是主入口。
 *  owner='repair' 只用于无来客的忙修空态；有街坊交谈/接待时沿用原接待表情。 */
function stageFrame(ctx: Ctx, title: string, subpage: 'home' | 'gift' | 'recommend', owner: 'talk' | 'repair'): string {
  const back =
    subpage === 'home'
      ? ''
      : `<button type="button" class="visit-hit visit-back-head at" style="${at(928, 141, 62, 62)}" data-action="visit-view" data-arg="home" data-testid="visit-back-top" aria-label="返回接待"><span aria-hidden="true">‹</span></button>`;
  const panelArt = pageArt('reception-dialog-clean', 'visit-panel-art');
  // R5E2：关闭/返回统一改成木牌，原画奶油小牌只作缺件回退；同屏只留一套可见字。
  // R9：整板换成无字净板（绿漆标题/纸面/铜框）；关闭沿用 R8 木牌按钮 + × 字，不叠第二块牌。
  const closeInner = '<span class="visit-hit-glyph" aria-hidden="true">×</span><span class="visit-sr">×</span>';
  const [sx, sy, sw, sh] = SCENE_PROP.stool;
  const [qx, qy, qw, qh] = SCENE_PROP.paymentQr;
  const [px, py, pw, ph] = SCENE_PROP.phoneSlot;
  const stoolArt = pageArt('stool-correct', 'visit-stool-art');
  const qrArt = pageArt('payment-qr', 'visit-qr-art');
  const props = `${stoolArt === '' ? '' : `<span class="visit-stool at" style="${at(sx, sy, sw, sh)}" aria-hidden="true">${stoolArt}</span>`}${qrArt === '' ? '' : `<span class="visit-payment-qr at" style="${at(qx, qy, qw, qh)}" role="img" aria-label="柜台上的收款码小牌：游戏装饰道具，不能真实支付" title="游戏道具，不能真实支付">${qrArt}</span>`}<span class="visit-phone-slot at" style="${at(px, py, pw, ph)}" data-testid="visit-phone-slot" data-missing="scene-phone-clean" aria-hidden="true"></span>`;
  const ownerArt = owner === 'repair'
    ? `<div class="visit-owner visit-owner-repair at" style="${at(290, 243, 348, 247)}" data-activity="repair" aria-hidden="true">${pageArt('arong-repair-v2', 'visit-owner-art')}</div>`
    : `<div class="visit-owner at" style="${at(344, 238, 282, 264)}" data-activity="talk" aria-hidden="true">${boundedPerson('arong-reception', [1501, 1047], [165, 22, 1335, 1025])}</div>`;
  return `${pageArt('reception-scene-clean', 'visit-scene-art')}
    <span class="visit-scene-left at" style="${at(0, 90, 905, 902)}" aria-hidden="true">${pageArt('reception-empty-scene-fanless', 'visit-scene-left-art')}</span>
    ${artLayer('reception-counter-phone-clear-patch', 'visit-fix-layer', [578, 420, 144, 125])}
    ${props}
    <span class="visit-panel-wrap at" style="${at(878, 99, 652, 870)}">${panelArt}</span>
    ${ownerArt}
    <button type="button" class="visit-hit visit-back-shop at" style="${at(25, 17, 200, 64)}" data-action="drawer-close" data-testid="visit-back-shop" aria-label="返回店铺"><span class="visit-back-label"><span aria-hidden="true">←</span>返回店铺</span></button>
    ${hudWallet(ctx, { cls: 'at', style: at(1218, 17, 180, 64), testid: 'visit-wallet' })}
    ${back}
    <h1 class="visit-title at" style="${at(963, 146, 440, 63)}" tabindex="-1">${esc(title)}</h1>
    <button type="button" class="visit-hit visit-close at" style="${at(1409, 136, 77, 77)}" data-action="drawer-close" data-testid="visit-close" aria-label="关闭接待">${closeInner}</button>
    <div class="visit-action-band at" style="${at(948, 804, 508, 133)}" aria-hidden="true"></div>`;
}

/** 真实候选客人的背向净件回贴（R7）；缺件退回正面净件，未知键不出人物，不冒用其他街坊的外观。 */
function guestFigure(customer: Customer): string {
  const fig = customerFigure(customer.candidateKey, 'visit');
  if (fig.html === '') return '';
  if (fig.rect === null) return `<div class="visit-guest at" style="${at(120, 312, 320, 653)}" aria-hidden="true">${fig.html}</div>`;
  const [x, y, w, h] = fig.rect;
  return `<div class="visit-guest visit-guest-back at" style="${at(x, y, w, h)}" aria-hidden="true">${fig.html}</div>`;
}

type FruitMode = 'gift' | 'purchase';

function fruitRows(ctx: Ctx, view: VisitView, mode: FruitMode, selectedId: string | null): string {
  const state = ctx.state;
  if (state === null) return '';
  const { visit, customer } = view;
  // 四果常列；历史水果持有整果或尾数时才列出（#103）。
  return visibleFruits(ctx.config, state)
    .map((fruit) => {
      const qty = state.inventory.fruits[fruit.id] ?? 0;
      const order = mode === 'gift'
        ? trial(ctx, { type: 'GiftTaste', visitId: visit.id, fruitId: fruit.id })
        : trial(ctx, { type: 'RecommendPurchase', visitId: visit.id, fruitId: fruit.id });
      // R10 小修：卡片只说整果；没有整果时不提尾数、不给尾币金额（尾数属仓库结算）。
      const emptyText = mode === 'gift' ? '没有整果' : '没有整果可卖';
      const reason = qty < 1 ? emptyText : order.ok ? null : order.code === 'E_INSUFFICIENT_STOCK' ? emptyText : order.reason;
      const matched = customer.preference.discovered && customer.preference.fruitId === fruit.id;
      const name = fruitName(fruit.id);
      const selected = selectedId === fruit.id;
      const action = mode === 'gift' ? 'visit-select' : 'visit-purchase-select';
      return `<article class="visit-fruit${selected ? ' is-selected' : ''}${matched ? ' is-preferred' : ''}" data-key="${mode}-${esc(fruit.id)}" data-testid="visit-${mode}-${esc(fruit.id)}">
        <span class="visit-fruit-art">${fruitIcon(fruit.id, name, 74)}</span>
        <div class="visit-fruit-main">
          <h3>${esc(name)}${matched ? '<span class="visit-pref-tag">偏好</span>' : ''}</h3>
          <p class="visit-fruit-qty"><b class="num">${qty}</b> 枚整果</p>
          ${mode === 'gift' ? '' : `<p class="visit-fruit-price">目录价 <b class="num">${money(fruit.priceMinor, ctx.scale)}</b> 币</p>`}
          <button type="button" data-action="${action}" data-arg="${esc(fruit.id)}" data-testid="visit-${mode}-btn-${esc(fruit.id)}" aria-pressed="${selected}"${reason === null ? '' : ' disabled'}>${selected ? '已选中' : '选择'}</button>
        </div>
        ${reasonLine(reason)}
      </article>`;
    })
    .join('');
}

export function renderVisit(ctx: Ctx): string {
  const state = ctx.state;
  const view = currentVisit(ctx);
  if (state === null || view === null) {
    return `<div class="visit-stage" data-testid="visit-page" data-view="empty">
      ${stageFrame(ctx, '接待来访', 'home', 'repair')}
      <section class="visit-empty at" style="${at(948, 236, 520, 650)}" data-testid="visit-empty">
        <h2>门前没有正在等候的街坊</h2>
        <p>门口有客时，这里会显示他们的等候时间、社群状态与偏好。</p>
      </section>
    </div>`;
  }

  const { visit, customer } = view;
  const discovered = customer.preference.discovered;
  const prefUpdate = preferenceUpdateNote(state, customer);
  const discover = trial(ctx, { type: 'DiscoverPreference', visitId: visit.id });
  const dismiss = trial(ctx, { type: 'DismissVisit', visitId: visit.id });
  const joined = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const capReached = customer.joined === null && joined >= capacity;
  const discoverReason = discovered ? '偏好已经了解' : discover.ok ? null : discover.reason;
  const remaining = visit.remainingMs ?? 0;
  const paused = state.boxes !== null;
  const allGiftBlocked = ctx.config.fruits.every((fruit) => (state.inventory.fruits[fruit.id] ?? 0) < 1);

  const subpage = ctx.ui.visitView;
  const selected = ctx.config.fruits.find((f) => f.id === ctx.ui.selectedGift);
  const gift = selected ? trial(ctx, { type: 'GiftTaste', visitId: visit.id, fruitId: selected.id }) : null;
  const capReason = '社群客户已满：不能再请他尝果或邀请入群，仍可推荐购买';
  const noFruitReason = '没有整果：请他尝果和推荐购买都不可用，先补充整果。';
  // 只读／保存失败时先说明会话原因：赠尝与推荐购买都不可提交，按钮同时禁用。
  const giftReason =
    ctx.block !== null ? ctx.block : allGiftBlocked ? '没有整果可请他尝' : capReached ? capReason : gift === null ? '先选择一枚存库整果' : gift.ok ? null : gift.code === 'E_INSUFFICIENT_STOCK' ? '没有整果可请他尝' : gift.reason;
  // 推荐购买默认选中已发现且仍有整果的偏好果；未知偏好时由玩家从主四果自行选择。
  const purchaseId = ctx.ui.selectedPurchase ?? defaultPurchaseFruit(ctx, customer);
  const purchaseSelected = ctx.config.fruits.find((f) => f.id === purchaseId);
  const purchase = purchaseSelected ? trial(ctx, { type: 'RecommendPurchase', visitId: visit.id, fruitId: purchaseSelected.id }) : null;
  const purchaseReason =
    ctx.block !== null ? ctx.block : allGiftBlocked ? '没有整果可卖' : purchase === null ? '先选择一枚存库整果' : purchase.ok ? null : purchase.code === 'E_INSUFFICIENT_STOCK' ? '没有整果可卖' : purchase.reason;
  // R11：库存没有整果时，接待首页两个入口同时灰掉，并给出同一原因；不再一灰一可点。
  const choicesBlocked = ctx.block !== null || allGiftBlocked;
  const choicesReason = ctx.block ?? (allGiftBlocked ? noFruitReason : null);
  const prefArt = pageArt('reception-preference', 'visit-plate-art');
  // 门牌用去旧字的净牌 + 实时文案；旧牌“赠送品尝/推销”不再引用。
  const giftArt = pageArt('reception-gift-blank', 'visit-choice-art');
  const promoArt = pageArt('reception-promotion-blank', 'visit-choice-art');
  const back = `<button type="button" class="visit-back at" style="${at(1070, 884, 260, 34)}" data-action="visit-view" data-arg="home" data-testid="visit-back"><span aria-hidden="true">↩</span>返回接待</button>`;
  const joinedText = customer.joined === null ? '尚未入群' : '已入群';

  let title: string;
  let paper: string;
  if (subpage === 'gift') {
    title = '请他尝果';
    paper = `<div class="visit-identity-wrap" data-testid="visit-identity">
        <p class="visit-gift-line at" style="${at(955, 220, 505, 32)}"><b>${esc(customer.name)}</b> · 在店等候<span class="visit-gift-wait">剩余等候 <b class="num" data-testid="visit-wait">${duration(remaining)}</b></span></p>
        <p class="visit-gift-pref at" style="${at(955, 270, 505, 34)}" data-testid="visit-pref">${discovered ? `已了解偏好：${esc(preferenceValue(customer))}` : '偏好：还没了解'}${prefUpdate === null ? '' : `<small data-testid="visit-pref-update">（${esc(prefUpdate)}）</small>`}</p>
      </div>
      <div class="visit-gift-wrap" data-testid="visit-gifts">
        <div class="visit-fruit-grid at" style="${at(948, 312, 514, 440)}">${fruitRows(ctx, view, 'gift', ctx.ui.selectedGift)}</div>
      </div>
      ${allGiftBlocked ? reasonLine('没有整果可请他尝', 'visit-gift-empty', 'visit-at-reason visit-gift-empty') : `<p class="visit-foot-note at" style="${at(955, 756, 501, 24)}">每次消耗 1 枚整果；未入群不返还。</p>`}
      <div class="visit-submit at" style="${at(948, 808, 508, 78)}">
        <button type="button" class="primary" data-action="visit-gift" data-arg="${esc(selected?.id ?? '')}" data-testid="visit-gift-confirm"${giftReason === null ? '' : ' disabled'}>${selected ? `请他尝${esc(fruitName(selected.id))} · 1 枚` : '选择水果后请对方尝果'}</button>
      </div>
      ${giftReason === null || (selected === undefined && ctx.block === null) ? '' : `<p class="visit-submit-reason at" style="${at(955, 786, 501, 20)}"${ctx.block === null ? '' : ' data-testid="visit-block"'}>${icon('info')}<span>${esc(giftReason)}</span></p>`}
      ${back}`;
  } else if (subpage === 'recommend') {
    title = '推荐购买';
    paper = `<div class="visit-identity-wrap" data-testid="visit-identity">
        <p class="visit-gift-line at" style="${at(955, 220, 505, 32)}"><b>${esc(customer.name)}</b> · 在店等候<span class="visit-gift-wait">剩余等候 <b class="num" data-testid="visit-wait">${duration(remaining)}</b></span></p>
        <p class="visit-gift-pref at" style="${at(955, 268, 505, 34)}" data-testid="visit-purchase-joined">社群：<b>${joinedText}</b>${customer.joined === null ? '' : ` · 已入群 <span class="num">${joined}/${capacity}</span>`}${discovered ? ` · 偏好：${esc(preferenceValue(customer))}` : ' · 偏好：还没了解'}</p>
      </div>
      <div class="visit-gift-wrap" data-testid="visit-purchase-gifts">
        <div class="visit-fruit-grid at" style="${at(948, 312, 514, 440)}">${fruitRows(ctx, view, 'purchase', purchaseId)}</div>
      </div>
      ${allGiftBlocked
        ? reasonLine('没有整果可卖', 'visit-purchase-empty', 'visit-at-reason visit-gift-empty')
        : capReached
          ? `<p class="visit-foot-note visit-purchase-rule at" style="${at(955, 756, 501, 24)}" data-testid="visit-purchase-cap">社群已满 ${joined}/${capacity}：按整果成交，本次不会入群。</p>`
          : `<p class="visit-foot-note visit-purchase-rule at" style="${at(955, 756, 501, 24)}">按整果成交</p>`}
      <div class="visit-submit at" style="${at(948, 808, 508, 78)}">
        <button type="button" class="primary" data-action="visit-purchase" data-arg="${esc(purchaseSelected?.id ?? '')}" data-testid="visit-purchase-confirm"${purchaseReason === null ? '' : ' disabled'}>${purchaseSelected ? `推荐购买${esc(fruitName(purchaseSelected.id))} · ${money(purchaseSelected.priceMinor, ctx.scale)} 币` : '选择水果后推荐购买'}</button>
      </div>
      ${purchaseReason === null || (purchaseSelected === undefined && ctx.block === null && allGiftBlocked) ? '' : `<p class="visit-submit-reason at" style="${at(955, 786, 501, 20)}"${ctx.block === null ? '' : ' data-testid="visit-block"'}>${icon('info')}<span>${esc(purchaseReason)}</span></p>`}
      ${back}`;
  } else {
    title = '接待来访';
    const notes = [
      reasonLine(ctx.block, 'visit-block'),
      allGiftBlocked && ctx.block === null ? reasonLine(noFruitReason, 'visit-no-fruit') : '',
      capReached ? reasonLine(capReason, 'visit-cap-reason') : '',
      customer.joined === null ? '' : '<p class="visit-returning">这位街坊已经入群；仍可请他尝果或推荐购买，成交不产生预定。</p>',
    ].join('');
    paper = `<div class="visit-identity-wrap" data-testid="visit-identity">
        <h2 class="visit-name at" style="${at(959, 250, 336, 70)}">${esc(customer.name)}</h2>
        <span class="visit-status at" style="${at(1305, 274, 152, 42)}"><i aria-hidden="true"></i>在店等候</span>
        <dl class="visit-facts at" style="${at(959, 382, 495, 110)}">
          <div><dt>剩余等候</dt><dd><b class="num" data-testid="visit-wait">${duration(remaining)}</b>${paused ? '<small>搜箱暂停计时</small>' : ''}</dd></div>
          <div><dt>社群</dt><dd data-testid="visit-joined">${joinedText}</dd><small class="visit-cap">已入群 <b class="num" data-testid="visit-cap">${joined}/${capacity}</b></small></div>
        </dl>
        <p class="visit-pref at" style="${at(959, 506, 300, 62)}" data-testid="visit-pref">偏好：${discovered ? esc(preferenceValue(customer)) : '还没了解'}${prefUpdate === null ? '' : `<small data-testid="visit-pref-update">（${esc(prefUpdate)}）</small>`}</p>
        <button type="button" class="visit-pref-plate at" style="${at(1264, 512, 195, 59)}" data-action="visit-discover" data-testid="visit-discover"${discoverReason === null ? '' : ' disabled'}${discoverReason === null || discovered ? '' : ` title="${esc(discoverReason)}"`}>${discovered ? '<span class="visit-plate-label">偏好已了解</span>' : `${prefArt === '' ? '<span class="visit-plate-label is-action">了解偏好</span>' : `${prefArt}<span class="visit-sr">了解偏好</span>`}`}</button>
      </div>
      <div class="visit-notes at" style="${at(956, 556, 501, 44)}">${notes}</div>
      <div class="visit-choices">
        <button type="button" class="visit-choice at" style="${at(956, 602, 240, 182)}" data-action="visit-view" data-arg="gift" data-testid="visit-open-gift"${choicesBlocked ? ' disabled' : ''}${choicesReason === null ? '' : ` title="${esc(choicesReason)}"`}>${giftArt === '' ? '<span class="visit-choice-label is-gift">请他尝果<small>选一枚存库整果招待街坊</small></span>' : `${giftArt}<span class="visit-choice-live is-gift" aria-hidden="true">请他尝果</span><span class="visit-sr">请他尝果：选一枚存库整果招待街坊</span>`}</button>
        <button type="button" class="visit-choice at" style="${at(1209, 602, 248, 182)}" data-action="visit-view" data-arg="recommend" data-testid="visit-open-recommend"${choicesBlocked ? ' disabled' : ''}${choicesReason === null ? '' : ` title="${esc(choicesReason)}"`}>${promoArt === '' ? '<span class="visit-choice-label is-promo">推荐购买<small>按目录基础价卖 1 枚存果</small></span>' : `${promoArt}<span class="visit-choice-live is-promo" aria-hidden="true">推荐购买</span><span class="visit-sr">推荐购买：按目录基础价卖 1 枚存果</span>`}</button>
      </div>
      <span class="visit-rule at" style="${at(956, 804, 501, 1)}" aria-hidden="true"></span>
      <p class="visit-choice-note at" style="${at(956, 784, 501, 18)}">请尝消耗 1 枚整果 · 推荐购买成交才扣果收款</p>
      <button type="button" class="visit-dismiss at" style="${at(1070, 818, 260, 38)}" data-action="visit-dismiss" data-testid="visit-dismiss"${dismiss.ok ? '' : ' disabled'}>送客</button>
      ${dismiss.ok || ctx.block !== null ? '' : reasonLine(dismiss.reason, 'visit-dismiss-reason', 'visit-at-reason visit-dismiss-reason')}
      <p class="visit-auto-leave at" style="${at(1070, 880, 260, 26)}">等候结束后自动离店</p>`;
  }

  return `<div class="visit-stage" data-testid="visit-page" data-visit-id="${esc(visit.id)}" data-view="${subpage}">
    ${stageFrame(ctx, title, subpage, 'talk')}
    ${guestFigure(customer)}
    ${paper}
  </div>`;
}
