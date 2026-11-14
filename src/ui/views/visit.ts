// 接待来访：只读取当前 waiting 来访与客户记录，操作走 DiscoverPreference／GiftTaste／RecommendPurchase／DismissVisit。
// #139 Page2 L08：三个视图共用同一个 1586×992 舞台、同一位阿荣与同一块右板，只换右纸内容。
// 左净景（无人物）＋阿荣回贴＋真实候选客人回贴；右板用空白整板承载实时标题/身份/按钮。
// 设计图的 02:18、尚未入群、设计 8 果与 6/3/1 枚库存示例都不上屏：等候、入群、容量与库存来自 state/trial。
// 未发现的偏好不显示具体水果；卡片只显示整果数量，尾数是仓库结算口径，不在接待页说明或参与交易。
// #141 推荐购买按目录基础价卖 1 枚：默认优先已发现的偏好果，未知偏好由玩家从四果中选择。

import type { Customer, GameState, Visit } from '../../domain';
import { icon } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, fruitName } from '../format';
import { preferenceUpdateNote } from '../fruits';
import { artLayer, pageArt } from '../page-art';
import { SEARCH_NAV_ICON } from '../search-art';
import { counterOverlayReady, stageForeground, stageGuestFigure, stageOwnerFigure, stageProps } from '../stage-art';
import { hudWallet } from '../hud';
import { giftPaper, giftResultPaper } from './gift';
import { purchasePaper, purchaseResultPaper } from './purchase';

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

export { defaultPurchaseFruit } from './purchase';

/** 设计像素坐标（1px = 1 设计像素），由 .visit-stage 统一缩放。 */
const at = (x: number, y: number, w: number, h: number): string => `--x:${x};--y:${y};--w:${w};--h:${h}`;

function reasonLine(reason: string | null, testid?: string, cls = ''): string {
  if (reason === null) return '';
  return `<p class="visit-reason${cls === '' ? '' : ` ${cls}`}"${testid === undefined ? '' : ` data-testid="${testid}"`}>${icon('info')}<span>${esc(reason)}</span></p>`;
}

/** 画外底栏四入口：与搜箱/系统页同一组线条图标，只导航，不新增功能。 */
function visitNav(): string {
  const items = [
    { id: 'scene', label: '店铺', icon: SEARCH_NAV_ICON.shop, testid: 'visit-nav-scene' },
    { id: 'machine', label: '机台', icon: SEARCH_NAV_ICON.machine, testid: 'visit-nav-machine' },
    { id: 'orders', label: '手机', icon: SEARCH_NAV_ICON.phone, testid: 'visit-nav-orders' },
    { id: 'inventory', label: '库存', icon: SEARCH_NAV_ICON.inventory, testid: 'visit-nav-inventory' },
  ];
  return items
    .map((it) => `<button type="button" class="visit-chrome-nav-item${it.id === 'scene' ? ' is-home' : ''}" data-action="nav" data-arg="${it.id}" data-testid="${it.testid}">${it.icon}<span>${it.label}</span></button>`)
    .join('');
}

/**
 * R54：恢复 R18 的 56px 画外上/下栏，舞台在中间 1586×992 等比 contain。
 * 返回/页面名/钱包固定在顶栏；舞台内只留纸张自己的标题与关闭，避免整页放大后右板被视口切边。
 */
function visitPage(ctx: Ctx, title: string, stage: string): string {
  return `<div class="visit-bench" data-testid="visit-bench">
    <div class="visit-stage-wrap">
      ${stage}
    </div>
    <header class="visit-chrome visit-chrome-top" data-testid="visit-chrome-top">
      <button type="button" class="visit-chrome-back" data-action="drawer-close" data-testid="visit-back-shop" aria-label="返回店铺"><span aria-hidden="true">‹</span><span>返回店铺</span></button>
      <span class="visit-chrome-rule" aria-hidden="true"></span>
      <span class="visit-chrome-title">${esc(title)}</span>
      <div class="visit-chrome-right">
        <span class="visit-chrome-wallet-wrap"><span class="visit-chrome-wallet-label" aria-hidden="true">余额</span>${hudWallet(ctx, { cls: 'visit-chrome-wallet', testid: 'visit-wallet', compact: true })}<span class="visit-chrome-wallet-unit" aria-hidden="true">币</span></span>
      </div>
    </header>
    <nav class="visit-chrome visit-chrome-bottom" data-testid="visit-chrome-bottom" aria-label="快捷入口"><div class="visit-chrome-nav">${visitNav()}</div></nav>
  </div>`;
}

/** #151：纸板与真实内容属于同一个前景组，三个视图共用注册位置。 */
function paperFrame(title: string, subpage: 'home' | 'gift' | 'recommend', content: string): string {
  const back =
    subpage === 'home'
      ? ''
      : `<button type="button" class="visit-hit visit-back-head at" style="${at(928, 141, 62, 62)}" data-action="visit-view" data-arg="home" data-testid="visit-back-top" aria-label="返回接待"><span aria-hidden="true">‹</span></button>`;
  const panelArt = pageArt('reception-dialog-clean', 'visit-panel-art');
  // R5E2：关闭/返回统一改成木牌，原画奶油小牌只作缺件回退；同屏只留一套可见字。
  // R9：整板换成无字净板（绿漆标题/纸面/铜框）；关闭沿用 R8 木牌按钮 + × 字，不叠第二块牌。
  const closeInner = '<span class="visit-hit-glyph" aria-hidden="true">×</span><span class="visit-sr">×</span>';
  return `<div class="visit-paper-layer">
    <span class="visit-panel-wrap at" style="${at(870, 92, 661, 882)}">${panelArt}</span>
    <div class="visit-paper-content">
      ${back}
      <h1 class="visit-title at" style="${at(963, 144, 440, 60)}" tabindex="-1">${esc(title)}</h1>
      <button type="button" class="visit-hit visit-close at" style="${at(1409, 143, 56, 56)}" data-action="drawer-close" data-testid="visit-close" aria-label="关闭接待">${closeInner}</button>
      ${content}
    </div>
  </div>`;
}

/** owner='repair' 只用于无来客的忙修空态；左景各层保持原位置和层序。 */
function stageFrame(owner: 'talk' | 'repair', guestKey?: string | null): string {
  // R33：左舞台不再用 R18 整页效果底图；背景、净片、阿荣、凳/桌沿/手机/码牌与主场景同源。
  // 层序：净底 0 → 左净景/右侧前景 1 → 补片 2 → 阿荣 3 → 桌沿 4 → 手机/码牌 5 → 来客 6 → 面板/按钮。
  const ownerArt = stageOwnerFigure({
    activity: owner === 'repair' ? 'repair' : 'talk',
    label: owner === 'repair' ? '阿荣，坐在柜台后维修' : '阿荣，坐在柜台后看向来访街坊',
    className: owner === 'repair' ? 'visit-owner visit-owner-repair' : 'visit-owner',
    testid: 'visit-owner',
  });
  if (counterOverlayReady()) return `${pageArt('R18-PROD-SCENE-BG', 'visit-scene-art')}
    <span class="scene-door-sign" style="left:721px;top:21px;width:99px;height:40px" aria-hidden="true">仓库</span>
    ${ownerArt}${stageProps('visit', guestKey)}`;
  return `${pageArt('scene-counter-fanless', 'visit-scene-art')}
    <span class="visit-scene-left at" style="${at(0, 90, 905, 902)}" aria-hidden="true">${pageArt('reception-empty-scene-fanless', 'visit-scene-left-art')}</span>
    ${artLayer('scene-door-patch', 'visit-fix-layer visit-door-patch', [0, 0, 184, 992])}
    ${artLayer('scene-counter-phone-clear-patch', 'visit-fix-layer visit-counter-patch', [578, 419, 142, 125])}
    ${ownerArt}
    ${stageProps('visit', guestKey)}
    ${stageForeground('visit')}`;
}

/** 真实候选客人：R21 8 客 BODY／FOREARM 原位落座；缺层退回 R7 背向净件。
 *  未知键不出人物，也不冒用其他街坊的外观。身份/头像 ID 记在 data-customer-key / data-avatar-id。 */
function guestFigure(customer: Customer): string {
  const fig = stageGuestFigure(customer.candidateKey, 'visit', 'visit-guest', 'visit-guest');
  return fig === null ? '' : (fig.shadow ?? '') + fig.html + (fig.foreground ?? '');
}

export function renderVisit(ctx: Ctx): string {
  const state = ctx.state;
  // R25：赠尝刚结束时右板继续显示一次真实结果；只有玩家返回后才回空接待/场景。
  if (state !== null) {
    const resultPaper = giftResultPaper(ctx);
    if (resultPaper !== null && ctx.ui.giftResult !== null) {
      const customer = state.customers.byId[ctx.ui.giftResult.customerId];
      if (customer !== undefined) {
        return visitPage(ctx, '请他尝果', `<div class="visit-stage" data-testid="visit-page" data-view="gift" data-gift-state="result">
          ${stageFrame('talk', customer.candidateKey)}
          ${guestFigure(customer)}
          ${paperFrame('请他尝果', 'gift', resultPaper)}
        </div>`);
      }
    }
    const purchaseResult = purchaseResultPaper(ctx);
    if (purchaseResult !== null && ctx.ui.purchaseResult !== null) {
      const customer = state.customers.byId[ctx.ui.purchaseResult.customerId];
      if (customer !== undefined) {
        return visitPage(ctx, '推荐购买', `<div class="visit-stage" data-testid="visit-page" data-view="recommend" data-purchase-state="result">
          ${stageFrame('talk', customer.candidateKey)}
          ${guestFigure(customer)}
          ${paperFrame('推荐购买', 'recommend', purchaseResult)}
        </div>`);
      }
    }
  }
  const view = currentVisit(ctx);
  if (state === null || view === null) {
    return visitPage(ctx, '接待来访', `<div class="visit-stage" data-testid="visit-page" data-view="empty">
      ${stageFrame('repair')}
      ${paperFrame('接待来访', 'home', `<section class="visit-empty at" style="${at(948, 262, 520, 650)}" data-testid="visit-empty">
        <h2>门前没有正在等候的街坊</h2>
        <p>门口有客时，这里会显示他们的等候时间、社群状态与偏好。</p>
      </section>`)}
    </div>`);
  }

  const { visit, customer } = view;
  const discovered = customer.preference.discovered;
  const prefUpdate = preferenceUpdateNote(state, customer);
  const discover = trial(ctx, { type: 'DiscoverPreference', visitId: visit.id });
  const dismiss = trial(ctx, { type: 'DismissVisit', visitId: visit.id });
  const joined = joinedCount(state);
  const capacity = ctx.config.customers.capacity;
  const capReached = customer.joined === null && joined >= capacity;
  const conversed = state.growth.visitConversations.includes(visit.id);
  const discoverReason = conversed ? (discovered ? '偏好已经了解' : '这次已经聊过') : discover.ok ? null : discover.reason;
  const remaining = visit.remainingMs ?? 0;
  const paused = state.boxes !== null;
  const allGiftBlocked = ctx.config.fruits.every((fruit) => (state.inventory.fruits[fruit.id] ?? 0) < 1);

  const subpage = ctx.ui.visitView;
  const capReason = '社群客户已满：不能再请他尝果或邀请入群，仍可推荐购买';
  const noFruitReason = '没有整果：请他尝果和推荐购买都不可用，先补充整果。';
  // 只读／保存失败时先说明会话原因：赠尝与推荐购买都不可提交，按钮同时禁用。
  // R11：库存没有整果时，接待首页两个入口同时灰掉，并给出同一原因；不再一灰一可点。
  const choicesBlocked = ctx.block !== null || allGiftBlocked;
  const choicesReason = ctx.block ?? (allGiftBlocked ? noFruitReason : null);
  const prefArt = pageArt('reception-preference', 'visit-plate-art');
  // 门牌用去旧字的净牌 + 实时文案；旧牌“赠送品尝/推销”不再引用。
  const giftArt = pageArt('reception-gift-blank', 'visit-choice-art');
  const promoArt = pageArt('reception-promotion-blank', 'visit-choice-art');
  const joinedText = customer.joined === null ? '尚未入群' : '已入群';

  let title: string;
  let paper: string;
  if (subpage === 'gift') {
    title = '请他尝果';
    paper = giftPaper(ctx, view);
  } else if (subpage === 'recommend') {
    title = '推荐购买';
    paper = purchasePaper(ctx, view);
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
        <button type="button" class="visit-pref-plate at" style="${at(1264, 512, 195, 59)}" data-action="visit-discover" data-testid="visit-discover"${discoverReason === null ? '' : ' disabled'}${discoverReason === null || discovered ? '' : ` title="${esc(discoverReason)}"`}>${conversed && discovered ? '<span class="visit-plate-label">偏好已了解</span>' : conversed ? '<span class="visit-plate-label">已经聊过</span>' : discovered ? '<span class="visit-plate-label is-action">聊聊</span>' : `${prefArt === '' ? '<span class="visit-plate-label is-action">了解偏好</span>' : `${prefArt}<span class="visit-sr">了解偏好</span>`}`}</button>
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

  return visitPage(ctx, title, `<div class="visit-stage" data-testid="visit-page" data-visit-id="${esc(visit.id)}" data-view="${subpage}">
    ${stageFrame('talk', customer.candidateKey)}
    ${guestFigure(customer)}
    ${paperFrame(title, subpage, paper)}
  </div>`);
}
