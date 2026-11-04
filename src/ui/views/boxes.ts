// 箱子商店与搜箱（03-ui-ux.md §7—§8）。搜箱进度只读 state.boxes（领域 Tick 推进）；
// 未揭晓件只显示序号与占格，不读取其物品定义；当前件只显示与计时无关的固定弧长循环圈。
// #139 Page2：商店四页（杂货铺首页/购箱/周期收购/低价兜售）。R7 起首页与收购页用 `.local/design-r6`
// 的干净层（L04a-home-clean / L04c-buyback-clean + 入口牌/价签/标题/行/详情/成交键 9 件）作底，
// 购箱页仍以 L04b 设计底承载木箱与招牌、价签换正式净纸；实时控件覆盖在上层。
// R21：购箱页按 R18 06 行把价签/购买键/原因区收到箱脚桌面，价格、件数、最少行与品质
// 全部读配置；三卡固定矩形，缺钱/已有箱/只读/保存失败只换原因，不移动基准位置。
// R27：旧货铺首页按 R18-UI-04 重排 1586×992 舞台：上下 56px 画外栏（返回/旧货铺/钱包/设置、
// 底栏四入口），舞台内只留招牌、老板一句、三入口 380/380/300；不再在首页放修理/保管与任务长句。
// 搜箱页 L05 仍由本文件的 renderSearch 负责。

import type { BoxSession, GameState } from '../../domain';
import { REPAIR_BOX_ID, TUTORIAL_BOX_PRICE, TUTORIAL_EXTRA_DEF, TUTORIAL_POWER_DEF, tutorialPhase, tutorialSpinDone, tutorialState } from '../../domain';
import { assetUrl, crateAsset, img } from '../assets';
import { itemVisualWithRecycler } from '../recycler-art';
import { available, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, itemName, kindName, money, qualityBadge, qualityText } from '../format';
import { guideStep, SHOP_INTRO } from '../guide';
import { renderShopBuyback } from './buyback';
import { lowPriceGroups, renderShopLowPrice } from './lowprice';
import { renderFirstRepair, renderRepairCustody } from './first-repair';
import { pageArt } from '../page-art';
import { SEARCH_CELL_W, SEARCH_DESK_ID, SEARCH_LAYOUT, SEARCH_LENS_SVG, SEARCH_NAV_ICON, searchDesk, searchPx } from '../search-art';
import { SHOP_LAYOUT, SHOP_PAGE_ART, shopPx } from '../shop-art';
import { hudWallet } from '../hud';

function boxLabel(ctx: Ctx, boxTypeId: string): string {
  if (boxTypeId === 'first-repair') return '教学旧货箱';
  return ctx.config.boxes.types.find((b) => b.id === boxTypeId)?.label ?? boxTypeId;
}

const TUTORIAL_BOX_NAME = '旧货箱（教学）';

/** 教程期判定：新 v2 档、旧货箱还没买。只影响展示，不改 BuyFirstRepairBox 规则。 */
function tutorialBoxPending(state: GameState): boolean {
  return tutorialState(state) !== null && state.firstRepair.mode === 'required' && state.firstRepair.version === 2 && state.firstRepair.box === null;
}

/** 教学尚未完成首次试机：普通箱购买被领域拒绝，购箱页必须给出可见的集中锁定原因。 */
function tutorialLocked(state: GameState): boolean {
  return tutorialState(state) !== null && !tutorialSpinDone(state);
}

/** 教学旧货箱按普通箱卡呈现：价格/件数/保底说明在价签上，购买键在箱卡上。 */
function tutorialBoxCard(ctx: Ctx, state: GameState, slot: number): string {
  const tag = SHOP_LAYOUT.boxesTags[slot] ?? SHOP_LAYOUT.boxesTags[0]!;
  const btn = SHOP_LAYOUT.boxesButtons[slot] ?? SHOP_LAYOUT.boxesButtons[0]!;
  const reason = SHOP_LAYOUT.boxesReasons[slot] ?? SHOP_LAYOUT.boxesReasons[0]!;
  const card: [number, number, number, number] = [
    Math.min(tag[0], btn[0], reason[0]),
    tag[1],
    Math.max(tag[0] + tag[2], btn[0] + btn[2], reason[0] + reason[2]) - Math.min(tag[0], btn[0], reason[0]),
    reason[1] + reason[3] - tag[1],
  ];
  const rel = ([x, y, w, h]: readonly [number, number, number, number]): [number, number, number, number] => [x - card[0], y - card[1], w, h];
  const t = trial(ctx, { type: 'BuyFirstRepairBox' });
  const lockPresent = state.boxes !== null || tutorialLocked(state);
  const centralReason = !t.ok && (t.code === 'E_FIRST_REPAIR_REQUIRED' || t.code === 'E_BOX_ACTIVE') && lockPresent;
  const reasonHtml = t.ok || centralReason ? '' : `<span class="shop-reason-line shop-reason-line-wrap" title="${esc(t.reason)}">${esc(t.reason)}</span>`;
  const describedBy = centralReason ? ' aria-describedby="shop-buy-lock"' : '';
  return `<article class="shop-card shop-card-tutorial" style="${shopPx(card)}" data-key="box-first-repair" data-testid="shop-first-repair">
    <div class="shop-tag" style="${shopPx(rel(tag))}">
      ${pageArt('L04b-price-paper-blank', 'shop-tag-art')}
      <div class="shop-tag-text">
        <b class="shop-price"><span class="num">${money(TUTORIAL_BOX_PRICE, ctx.scale)}</span> 币</b>
        <span class="shop-tag-facts">
          <span class="shop-tag-count" title="件数 2 件"><span class="shop-tag-grid" aria-hidden="true"></span><span class="num">2</span> 件</span>
          <span class="shop-tag-sep" aria-hidden="true">·</span>
          <span class="shop-tag-line" data-testid="shop-first-repair-size">保底供电配件</span>
        </span>
        <span class="shop-tag-line shop-tag-material">另 1 件材料</span>
      </div>
    </div>
    <button type="button" class="shop-buy" style="${shopPx(rel(btn))}" data-action="repair-box" data-testid="repair-box"${t.ok ? '' : ' disabled'}${describedBy} title="${esc(t.ok ? '购买教学旧货箱' : t.reason)}">
      ${pageArt('L04b-purchase-button-blank', 'shop-buy-art')}<span>购买</span>
    </button>
    <p class="shop-box-reason" style="${shopPx(rel(reason))}" data-testid="shop-first-repair-reason">${reasonHtml}</p>
  </article>`;
}

/** 杂货铺内的搜箱状态：只读真实 state.boxes，不启动搜索，也不复制进度。 */
function searchLine(ctx: Ctx): string {
  const state = ctx.state;
  const box = state?.boxes ?? null;
  if (box === null) return '当前没有搜箱任务。';
  if (box.status === 'opening') {
    return '开箱中';
  }
  return `已揭晓 ${box.revealIndex}/${box.entries.length} 件；离开也能继续。`;
}

/** 实时搜箱条：状态与“继续搜箱”同源；首修锁定只在这里说一次，卡内不再重复。
 *  `shop-buy-lock` 是卡片按钮 aria-describedby 的落点，三态共用同一位置，不挤动箱卡。 */
function searchStatus(ctx: Ctx, cls = ''): string {
  const state = ctx.state;
  const box = state?.boxes ?? null;
  const klass = `shop-search${cls === '' ? '' : ` ${cls}`}`;
  if (box === null) {
    if (state !== null && tutorialLocked(state)) {
      const lastBox = tutorialState(state)?.box?.completedSeq != null;
      const phase = tutorialPhase(state);
      const message = tutorialBoxPending(state)
        ? '先买下教学旧货箱，并完成修理与首次试机，才能买其它箱子。'
        : phase === 'spin'
          ? '教学旧货箱已入库，水果机已修好；完成首次试机后才能买其它箱子。'
          : lastBox
            ? '教学旧货箱已入库；先完成修理与首次试机，才能买其它箱子。'
            : '先完成修理机器教程与首次试机，才能买其它箱子。';
      return `<div class="${klass} shop-search-lock" id="shop-buy-lock" data-testid="shop-search-status" aria-label="购箱锁定">
        <b>未解锁</b><span>${esc(message)}</span>
        ${lastBox ? '<button type="button" class="shop-small" data-action="nav" data-arg="search" data-testid="shop-last-box">看上一箱</button>' : ''}
        <button type="button" class="shop-small" data-action="nav" data-arg="machine" data-testid="shop-lock-repair">去修理机器</button>
      </div>`;
    }
    const saved = state === null ? null : tutorialState(state)?.box ?? null;
    if (saved !== null && saved.completedSeq !== null && state !== null && tutorialPhase(state) === 'install-power') {
      return `<div class="${klass}" data-testid="shop-search-status" aria-label="上一箱结果">
        <b>上一箱</b><span>教学旧货箱 2 件已入库</span>
        <button type="button" class="shop-small primary" data-action="nav" data-arg="search" data-testid="shop-last-box">查看上一箱结果</button>
      </div>`;
    }
    return `<div class="${klass}" data-testid="shop-search-status" aria-label="当前搜箱状态">
      <b>搜箱</b><span>当前没有搜箱任务。</span>
    </div>`;
  }
  return `<div class="${klass} shop-search-active" id="shop-buy-lock" data-testid="shop-search-status" aria-label="当前搜箱状态">
    <b>搜箱</b><span>${esc(searchLine(ctx))} 整箱入库后才能再买。</span>
    <button type="button" class="shop-small primary" data-action="nav" data-arg="search" data-testid="shop-continue-search">继续搜箱</button>
  </div>`;
}

/** 三页共用资金牌：原画铆钉牌/金币保留，牌内文字区为不透明实时面。
 *  R8：购箱页用 R7b 的 L04b-funds-blank 净牌（260×68，金币保留），不再用派生清字牌。 */
function shopFunds(ctx: Ctx, rect: readonly [number, number, number, number]): string {
  const state = ctx.state;
  const amount = state === null ? '—' : money(available(state), ctx.scale);
  const frozen = state === null ? '—' : money(state.wallet.frozen, ctx.scale);
  const cash = state === null ? '—' : money(state.wallet.cash, ctx.scale);
  return `<p class="shop-funds shop-funds-clean" style="${shopPx(rect)}" data-testid="shop-funds" title="${esc(`钱包可用 ${amount} 币 · 冻结 ${frozen} · 总 ${cash}`)}">
    ${pageArt('L04b-funds-blank', 'shop-funds-art')}
    <span class="shop-funds-text" aria-label="${esc(`钱包可用 ${amount} 币`)}"><span aria-hidden="true">💰</span><b class="num">${amount}</b><small class="shop-funds-unit">币</small></span>
    <span class="shop-funds-sub" aria-hidden="true">冻结 ${esc(frozen)} · 总 ${esc(cash)}</span>
  </p>`;
}

/** 透明命中区：有整页底时原画牌面就是外观；缺图时同坐标显示原生牌。 */
function shopBack(ctx: Ctx, to: 'scene' | 'home', rect: readonly [number, number, number, number]): string {
  // R5E1 返工：杂货铺左上角统一“返回店铺”（含回到主场景），不再写“返回修理铺”。
  const label = '返回店铺';
  const action = to === 'scene' ? 'nav' : 'shop-view';
  const arg = to === 'scene' ? 'scene' : 'home';
  return `<button type="button" class="shop-hit shop-hit-back" style="${shopPx(rect)}" data-action="${action}" data-arg="${arg}"${to === 'home' ? ' data-testid="back-shop-home"' : ''} aria-label="${label}"><span class="shop-hit-label">← ${label}</span></button>`;
}

function shopClose(): string {
  return `<button type="button" class="shop-hit shop-hit-close" style="${shopPx(SHOP_LAYOUT.close)}" data-action="nav" data-arg="scene" aria-label="关闭杂货铺"><span class="shop-hit-label" aria-hidden="true">×</span></button>`;
}

function shopShell(view: keyof typeof SHOP_PAGE_ART, title: string, inner: string): string {
  const pageTestId = view === 'home' ? 'shop-home' : 'shop-yard';
  return `<div class="shop-bench" data-testid="${pageTestId}"><section class="shop-stage" data-testid="shop-stage" data-view="${view}" aria-label="${esc(title)}">
    ${pageArt(SHOP_PAGE_ART[view], 'shop-page-art')}
    ${inner}
  </section></div>`;
}

/** 开台准备/保管入口：动作仍是 renderFirstRepair/renderRepairCustody 的原生命令，展开为浮层。 */
function repairMore(ctx: Ctx, withCustody = false): string {
  const custody = withCustody ? renderRepairCustody(ctx) : '';
  return `<details class="shop-more"><summary>修理机器 / 保管</summary><div class="shop-more-body">${renderFirstRepair(ctx, { openHistory: true })}${custody}</div></details>`;
}

/** R27 旧货铺首页画外栏：与 R18/R24 搜箱同一条 56px 上/下栏，只做导航与钱包，不压舞台。 */
const SHOP_GEAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z"/><path d="m19.4 13.5.1-1.5-.1-1.5 2-1.5-2-3.5-2.4 1a7.7 7.7 0 0 0-2.5-1.4L14.2 2h-4.4l-.3 2.6a7.7 7.7 0 0 0-2.5 1.4l-2.4-1-2 3.5 2 1.5-.1 1.5.1 1.5-2 1.5 2 3.5 2.4-1a7.7 7.7 0 0 0 2.5 1.4l.3 2.6h4.4l.3-2.6a7.7 7.7 0 0 0 2.5-1.4l2.4 1 2-3.5z"/></svg>';

function shopHomeNav(): string {
  const items = [
    { id: 'scene', label: '店铺', icon: SEARCH_NAV_ICON.shop, testid: 'shop-nav-scene' },
    { id: 'machine', label: '机台', icon: SEARCH_NAV_ICON.machine, testid: 'shop-nav-machine' },
    { id: 'orders', label: '手机', icon: SEARCH_NAV_ICON.phone, testid: 'shop-nav-orders' },
    { id: 'inventory', label: '库存', icon: SEARCH_NAV_ICON.inventory, testid: 'shop-nav-inventory' },
  ];
  return items
    .map((it) => `<button type="button" class="shop-chrome-nav-item${it.id === 'scene' ? ' is-home' : ''}" data-action="nav" data-arg="${it.id}" data-testid="${it.testid}">${it.icon}<span>${it.label}</span></button>`)
    .join('');
}

function shopHomeChrome(ctx: Ctx): string {
  return `<header class="shop-chrome shop-chrome-top" data-testid="shop-chrome-top">
      <button type="button" class="shop-chrome-back" data-action="nav" data-arg="scene" data-testid="drawer-close" aria-label="返回店铺"><span aria-hidden="true">←</span><span>返回店铺</span></button>
      <span class="shop-chrome-rule" aria-hidden="true"></span>
      <span class="shop-chrome-title">旧货铺</span>
      <div class="shop-chrome-right">
        <div class="shop-chrome-wallet-wrap" data-testid="shop-funds">
          <span class="shop-chrome-coin" aria-hidden="true"></span>
          <span class="shop-chrome-wallet-label" aria-hidden="true">余额</span>
          ${hudWallet(ctx, { cls: 'shop-chrome-wallet', testid: 'shop-chrome-wallet', compact: true })}
          <span class="shop-chrome-wallet-unit" aria-hidden="true">币</span>
        </div>
        <button type="button" class="shop-chrome-gear" data-action="nav" data-arg="settings" data-testid="shop-chrome-settings" aria-label="设置">${SHOP_GEAR_ICON}</button>
      </div>
    </header>
    <nav class="shop-chrome shop-chrome-bottom" data-testid="shop-chrome-bottom" aria-label="快捷入口"><div class="shop-chrome-nav">${shopHomeNav()}</div></nav>`;
}

/** 入口卡真实状态只进读屏与 title，视觉仍是 R18 的两行牌面；低资金/已有箱不移动卡片矩形。 */
interface ShopEntry {
  rect: readonly [number, number, number, number];
  to: 'boxes' | 'buyback' | 'lowprice';
  title: string;
  actionLine: string;
  testid: string;
  state: string;
  plain?: boolean;
  disabledReason?: string | undefined;
}

function entryButton(entry: ShopEntry): string {
  // R27：前两入口 380×125，第三入口 300×125；第三块用 R12 的窄净牌按同高铺满，不拉成 405。
  const plate = entry.to === 'lowprice' ? 'L04a-lowprice-entry' : 'L04a-entry-blank';
  const disabled = entry.disabledReason !== undefined;
  const desc = disabled ? entry.disabledReason! : entry.actionLine;
  const label = `${entry.title}。${disabled ? entry.disabledReason : `${entry.actionLine}。${entry.state}`}`;
  return `<button type="button" class="shop-entry${entry.rect[2] < 360 ? ' shop-entry-narrow' : ''}${disabled ? ' is-disabled' : ''}" style="${shopPx(entry.rect)}" data-action="shop-view" data-arg="${entry.to}" data-testid="${entry.testid}" title="${esc(`${entry.title}：${disabled ? entry.disabledReason : entry.state}`)}" aria-label="${esc(label)}"${disabled ? ' disabled' : ''}>
    ${pageArt(plate, 'shop-entry-art')}
    <span class="shop-entry-text">
      <b>${esc(entry.title)}</b>
      <span class="shop-entry-desc${entry.plain === true || disabled ? ' is-plain' : ''}">${esc(desc)}</span>
      <span class="sr">${esc(entry.state)}</span>
    </span>
  </button>`;
}

function renderShopHome(ctx: Ctx): string {
  const state = ctx.state;
  if (state === null) return '<p>进度未加载</p>';
  const [e1, e2, e3] = SHOP_LAYOUT.homeEntries as readonly [typeof SHOP_LAYOUT.homeEntries[number], typeof SHOP_LAYOUT.homeEntries[number], typeof SHOP_LAYOUT.homeEntries[number]];
  const box = state.boxes;
  const boxesState = box === null
    ? `${ctx.config.boxes.types.length} 只旧货箱 · 购买后进入搜箱`
    : `已有搜箱任务 ${box.revealIndex}/${box.entries.length} 件 · 整箱入库后才能再买`;
  const shopMissing = state.shop === null || ctx.config.shop === null;
  const shopState = shopMissing
    ? '当前存档没有收购清单'
    : `第 ${state.shop!.round} 轮 · ${state.shop!.rows.filter((r) => r.remaining > 0).length}/${state.shop!.rows.length} 种还在收`;
  const groups = lowPriceGroups(state);
  const lowState = groups.length === 0
    ? '仓库里没有可回收的物品'
    : `仓库 ${groups.length} 种 ${groups.reduce((a, g) => a + g.held, 0)} 件 · 不看清单、不占额度`;
  const entries: ShopEntry[] = [
    { rect: e1, to: 'boxes', title: '淘货', actionLine: '挑箱子', testid: 'shop-browse', state: boxesState },
    { rect: e2, to: 'buyback', title: '周期收购', actionLine: '查看收购清单', testid: 'shop-buyback', state: shopState, disabledReason: shopMissing ? shopState : undefined },
    { rect: e3, to: 'lowprice', title: '低价兜售', actionLine: '按基础价60%出售', testid: 'shop-lowprice', state: lowState, plain: true, disabledReason: ctx.config.lowPriceSale === null ? '当前配置没有低价兜售' : undefined },
  ];
  // 老板对白与当前介绍同步；没在介绍时保持日常招呼，不伪造教程状态。
  const guide = guideStep(ctx);
  const introIndex = guide?.id.startsWith('shop-intro-') === true
    ? Number(guide.id.slice('shop-intro-'.length)) - 1
    : -1;
  const bossLine = introIndex >= 0 && SHOP_INTRO[introIndex] !== undefined
    ? SHOP_INTRO[introIndex]!.bossLine
    : guide?.id === 'go-boxes'
      ? '介绍完了，点“淘货”吧。'
      : '箱子都收拾好了。想淘点什么，还是卖些闲置？';
  return `<div class="shop-bench shop-home-page" data-testid="shop-home">
    <div class="shop-home-stage-wrap">
      <section class="shop-stage" data-testid="shop-stage" data-view="home" aria-label="旧货铺">
        ${pageArt('L04a-home-clean', 'shop-page-art')}
        <h1 class="shop-sr-title" tabindex="-1">杂货铺</h1>
        <span class="shop-sign-live" style="${shopPx(SHOP_LAYOUT.homeSign)}" data-testid="shop-sign" aria-hidden="true"><span class="shop-sign-text">杂货铺</span></span>
        ${entries.map(entryButton).join('')}
        <section class="shop-boss-paper" style="${shopPx(SHOP_LAYOUT.homeRail)}" data-testid="shop-home-rail">
          <span class="shop-boss-name" data-testid="shop-owner"><b>老板</b></span>
          <span class="shop-boss-rule" aria-hidden="true"></span>
          <p class="shop-boss-line" data-testid="shop-boss-line">${esc(bossLine)}</p>
        </section>
      </section>
    </div>
    ${shopHomeChrome(ctx)}
  </div>`;
}

function boxFacts(ctx: Ctx, box: Ctx['config']['boxes']['types'][number]): { count: string; range: string; size: string; qualities: string } {
  const counts = box.countWeights.map((c) => c.count);
  const count = `${Math.min(...counts)}—${Math.max(...counts)}`;
  const range = `${count} 件`;
  // 品质只列该箱掉落表中实际出现的品质，按配置品质顺序；不公布精确掉率。
  const dropQualities = new Set(
    box.drop.kind === 'catalog' ? box.drop.weights.map((w) => ctx.config.items.find((d) => d.id === w.defId)?.qualityId) : box.drop.qualityWeights.map((q) => q.qualityId),
  );
  const qs = ctx.config.qualities.filter((q) => dropQualities.has(q.id));
  // 只写实际可能出现的品质区间（首末两端），不公布逐品质掉率；完整列表仍在 title。
  const qualities = qs.length === 0 ? '—' : qs.length === 1 ? qualityText(qs[0]!.id) : `${qualityText(qs[0]!.id)} — ${qualityText(qs[qs.length - 1]!.id)}`;
  const size = box.drop.kind === 'catalog' ? `最少 ${box.drop.minRows} 行` : `箱格 ${box.drop.gridCells}`;
  return { count, range, size, qualities };
}

function boxReason(ctx: Ctx, price: number, t: ReturnType<typeof trial>): string {
  if (t.ok) return '';
  const state = ctx.state!;
  // 8.2：原因固定为“提示行 + 动作行”两行，卡片内预留同位；内容再多也不改变三卡间距。
  if (t.code === 'E_INSUFFICIENT_FUNDS') {
    return `<span class="shop-reason-line">还差 <b class="num">${money(price - available(state), ctx.scale)}</b> 币</span><span class="shop-reason-actions"><button type="button" class="shop-small" data-action="nav" data-arg="inventory">去库存出售</button><button type="button" class="shop-small" data-action="shop-view" data-arg="buyback">看收购</button></span>`;
  }
  if (t.code === 'E_BOX_ACTIVE') {
    return `<span class="shop-reason-line">已有搜箱任务，整箱入库后才能再买</span><span class="shop-reason-actions"><button type="button" class="shop-small" data-action="nav" data-arg="search">去搜箱</button></span>`;
  }
  if (t.code === 'E_FIRST_REPAIR_REQUIRED') {
    return `<span class="shop-reason-line">先完成修理机器教程</span><span class="shop-reason-actions"><button type="button" class="shop-small" data-action="nav" data-arg="machine">去修理机器</button></span>`;
  }
  // 只读／保存失败／核对中：保留会话给出的真实原因，不给“看收购”这类与原因无关的出口。
  if (t.code === 'E_SESSION') {
    return `<span class="shop-reason-line shop-reason-line-wrap" title="${esc(t.reason)}">${esc(t.reason)}</span>`;
  }
  return `<span class="shop-reason-line">${esc(t.reason)}</span><span class="shop-reason-actions"><button type="button" class="shop-small" data-action="shop-view" data-arg="buyback">看收购</button></span>`;
}

function shopCards(ctx: Ctx, state: GameState): string {
  const tutorial = tutorialBoxPending(state);
  // 教程期把教学旧货箱放进第一只箱位；普通箱顺延到后两只箱位，规则仍由领域拒绝，不抢位置。
  const boxes = tutorial ? ctx.config.boxes.types.slice(0, 2) : ctx.config.boxes.types;
  const tutorialCard = tutorial ? tutorialBoxCard(ctx, state, 0) : '';
  return tutorialCard + boxes
    .map((box, i) => {
      const slot = tutorial ? i + 1 : i;
      const facts = boxFacts(ctx, box);
      const t = trial(ctx, { type: 'BuyBox', boxTypeId: box.id });
      const lockPresent = state.boxes !== null || tutorialLocked(state);
      const centralReason = !t.ok && (t.code === 'E_FIRST_REPAIR_REQUIRED' || t.code === 'E_BOX_ACTIVE') && lockPresent;
      const reasonHtml = t.ok || centralReason ? '' : boxReason(ctx, box.priceMinor, t);
      const describedBy = centralReason ? ' aria-describedby="shop-buy-lock"' : '';
      const tag = SHOP_LAYOUT.boxesTags[slot] ?? SHOP_LAYOUT.boxesTags[0]!;
      const btn = SHOP_LAYOUT.boxesButtons[slot] ?? SHOP_LAYOUT.boxesButtons[0]!;
      const reason = SHOP_LAYOUT.boxesReasons[slot] ?? SHOP_LAYOUT.boxesReasons[0]!;
      // 8.2：每张卡是固定矩形（价签 → 按钮 → 原因预留位），子项相对卡片定位；原因换行不挤动中/右卡。
      const card: [number, number, number, number] = [
        Math.min(tag[0], btn[0], reason[0]),
        tag[1],
        Math.max(tag[0] + tag[2], btn[0] + btn[2], reason[0] + reason[2]) - Math.min(tag[0], btn[0], reason[0]),
        reason[1] + reason[3] - tag[1],
      ];
      const rel = ([x, y, w, h]: readonly [number, number, number, number]): [number, number, number, number] => [x - card[0], y - card[1], w, h];
      return `<article class="shop-card" style="${shopPx(card)}" data-key="box-${box.id}" data-testid="shop-${box.id}">
        <div class="shop-tag" style="${shopPx(rel(tag))}">
          ${pageArt('L04b-price-paper-blank', 'shop-tag-art')}
          <div class="shop-tag-text">
            <b class="shop-price"><span class="num">${money(box.priceMinor, ctx.scale)}</span> 币</b>
            <span class="shop-tag-facts">
              <span class="shop-tag-count" title="件数 ${facts.range}"><span class="shop-tag-grid" aria-hidden="true"></span><span class="num">${facts.count}</span> 件</span>
              <span class="shop-tag-sep" aria-hidden="true">·</span>
              <span class="shop-tag-line" data-testid="shop-${box.id}-size" title="件数 ${facts.range} · ${facts.size}">${facts.size}</span>
            </span>
            <span class="shop-tag-qual is-sr" title="可能品质：${facts.qualities}">品质 ${facts.qualities}</span>
          </div>
        </div>
        <button type="button" class="shop-buy" style="${shopPx(rel(btn))}" data-action="buy-box" data-arg="${box.id}"${t.ok ? '' : ' disabled'}${describedBy} title="${esc(t.ok ? `购买${box.label}` : t.reason)}">
          ${pageArt('L04b-purchase-button-blank', 'shop-buy-art')}<span>购买</span>
        </button>
        <p class="shop-box-reason" style="${shopPx(rel(reason))}" data-testid="shop-${box.id}-reason">${reasonHtml}</p>
      </article>`;
    })
    .join('');
}

function renderShopBoxes(ctx: Ctx): string {
  const state = ctx.state;
  if (state === null) return '<p>进度未加载</p>';
  if (ctx.config.boxes.types.length === 0) return '<p class="empty">箱子暂不可购买</p>';
  const tutorial = tutorialBoxPending(state);
  // R8：干净整页底没有烘焙店招与箱面字，实时文字按原牌位/箱面位置压回去。
  const names = (tutorial ? [{ label: TUTORIAL_BOX_NAME }, ...ctx.config.boxes.types.slice(0, 2)] : ctx.config.boxes.types)
    .map((box, i) => {
      const rect = SHOP_LAYOUT.boxesNames[i];
      return rect === undefined ? '' : `<span class="shop-box-name${tutorial && i === 0 ? ' is-tutorial' : ''}" style="${shopPx(rect)}" aria-hidden="true">${esc(box.label)}</span>`;
    })
    .join('');
  const locked = tutorialLocked(state);
  const railNote = state.boxes !== null
    ? ''
    : tutorial
      ? '<p class="shop-rail-note" data-testid="shop-tutorial-note">教学旧货箱只此一次：12 币 · 2 件 · 保底供电配件</p>'
      : locked
        ? ''
        : '<p class="shop-rail-note">购买时定件数、品质、分类与随机内容 · 整箱揭晓后入库 · 同时只搜一箱</p>';
  const inner = `<h1 class="shop-sr-title" tabindex="-1">淘货 · 旧货箱</h1>
    <span class="shop-sign-live shop-sign-boxes" style="${shopPx(SHOP_LAYOUT.boxesSign)}" data-testid="shop-sign" aria-hidden="true"><span class="shop-sign-text">淘货</span></span>
    ${names}
    ${shopBack(ctx, 'home', SHOP_LAYOUT.back)}${shopClose()}
    ${shopFunds(ctx, SHOP_LAYOUT.boxesFunds)}
    <div class="shop-cards">${shopCards(ctx, state)}</div>
    <section class="shop-rail shop-rail-boxes" style="${shopPx(SHOP_LAYOUT.boxesRail)}">
      ${searchStatus(ctx)}
      ${railNote}
      <div class="shop-rail-row">${repairMore(ctx, true)}</div>
    </section>`;
  return shopShell('boxes', '淘货', inner);
}

export function renderShop(ctx: Ctx): string {
  if (ctx.ui.shopView === 'boxes') return renderShopBoxes(ctx);
  if (ctx.ui.shopView === 'buyback') return renderShopBuyback(ctx);
  if (ctx.ui.shopView === 'lowprice') return renderShopLowPrice(ctx);
  return renderShopHome(ctx);
}

// ── 搜箱 L05（#139 Page2）：固定 1586×992 设计舞台 ──────────────────────────

/** 已揭晓格：真实实例（名称/等级/品质来自 instance，未揭晓格不调用这里）。 */
function revealedCell(ctx: Ctx, s: GameState, box: BoxSession, index: number): string {
  const entry = box.entries[index]!;
  const { x, y, w, h } = entry.cells;
  const style = `grid-column:${x + 1} / span ${w};grid-row:${y + 1} / span ${h}`;
  const item = s.inventory.items[entry.itemId];
  const fresh = ctx.ui.revealed?.boxId === box.boxId && ctx.ui.revealed.index === index;
  const name = item ? itemName(ctx.config, item.defId) : '已揭晓';
  // R54：格盘铺满 R24 衬布视窗；物件按实际占格取最大内接方形，0.92 留出格线，
  // 名称压底、品质角标不遮主体，多格件不越出原 cells。
  const cellH = SEARCH_LAYOUT.grid[3] / Math.max(1, box.layout.h);
  const size = Math.round(Math.min(SEARCH_CELL_W * w, cellH * h) * 0.92);
  return `<div class="box-item revealed${fresh ? ' fresh' : ''}"${item ? ` data-quality="${esc(item.quality)}"` : ''} data-w="${w}" data-key="e${index}" style="${style}" data-testid="box-entry-${index}">
    <span class="ordinal" aria-hidden="true">#${index + 1}</span>${item ? itemVisualWithRecycler(item, size) : ''}
    <b class="item-name">${esc(name)}</b>${item ? qualityBadge(item.quality) : ''}<span class="sr">${item ? kindName(item.kind) : '物品'} · 占 ${w}×${h} 格</span></div>`;
}

/**
 * 未揭晓格：只读公开格位与顺序，不查询实例/品质。
 * 蒙版按真实占格逐格铺 `search-unknown-cell`（缺件时由 CSS 斜纹/内分隔线补），不写名称、品质、
 * 倒计时或百分比。当前件只在占格中心叠 R14 放大镜，不提前露出物品图。
 */
function maskedCell(box: BoxSession, index: number): string {
  const entry = box.entries[index]!;
  const { x, y, w, h } = entry.cells;
  const style = `grid-column:${x + 1} / span ${w};grid-row:${y + 1} / span ${h}`;
  // 开箱即显示当前件搜寻反馈；这里只改演出，不提前揭晓或跳过领域计时。
  const current = index === box.revealIndex;
  const tiles = Array.from({ length: w * h }, () => `<span class="mask-tile">${pageArt('search-unknown-cell', 'mask-cell-art')}</span>`).join('');
  return `<div class="box-item masked ${current ? 'searching' : 'unknown'}" data-key="e${index}" style="${style}" data-testid="box-entry-${index}" role="img" aria-label="第 ${index + 1} 件，${current ? '搜寻中，未揭晓' : '未揭晓'}，占 ${w}×${h} 格">
    <span class="mask-tiles" style="--mw:${w};--mh:${h}" aria-hidden="true">${tiles}</span>
    ${current ? `<span class="search-lens" aria-hidden="true">${SEARCH_LENS_SVG}</span>` : ''}</div>`;
}

/** 返回：从杂货铺进入时回店铺，其它入口回场景；按钮固定在画外顶栏，不压舞台箱口。 */
function searchBack(ctx: Ctx): string {
  const shop = ctx.ui.searchReturn === 'shop';
  return `<button type="button" class="search-chrome-back" data-action="nav" data-arg="${shop ? 'shop' : 'scene'}"${shop ? ' data-testid="back-shop"' : ''} aria-label="${shop ? '返回杂货铺' : '返回场景'}">${shop ? '返回杂货铺' : '返回场景'}</button>`;
}

/** 关闭：与顶部返回并列，回到主场景；不把关闭做成箱子上的假牌。 */
function searchClose(): string {
  return `<button type="button" class="search-chrome-close" data-action="nav" data-arg="scene" data-testid="search-close" aria-label="关闭搜箱返回场景"><span aria-hidden="true">×</span></button>`;
}

function searchLeave(): string {
  return `<button type="button" class="search-act search-leave" data-action="nav" data-arg="scene" data-testid="search-leave" aria-label="离开搜箱，稍后查看">离开，稍后查看</button>`;
}

/** 画外底栏四入口：只做页间导航，与 R18 检索页底栏同组图标。 */
function searchNav(): string {
  const items = [
    { id: 'scene', label: '店铺', icon: SEARCH_NAV_ICON.shop, testid: 'search-nav-scene' },
    { id: 'machine', label: '机台', icon: SEARCH_NAV_ICON.machine, testid: 'search-nav-machine' },
    { id: 'orders', label: '手机', icon: SEARCH_NAV_ICON.phone, testid: 'search-nav-orders' },
    { id: 'inventory', label: '库存', icon: SEARCH_NAV_ICON.inventory, testid: 'search-nav-inventory' },
  ];
  return items
    .map((it) => `<button type="button" class="search-chrome-nav-item${it.id === 'scene' ? ' is-home' : ''}" data-action="nav" data-arg="${it.id}" data-testid="${it.testid}">${it.icon}<span>${it.label}</span></button>`)
    .join('');
}

function searchSideHead(ctx: Ctx, boxTypeId: string | null, revealHtml: string | null, statusHtml: string, sizeHtml: string): string {
  const typeArt = boxTypeId === null ? '' : pageArt('search-boxtype', 'search-type-img') || img(crateAsset(boxTypeId), 'search-type-img', 48);
  return `<div class="search-side-head">
    <h2 class="search-side-title" aria-hidden="true">搜　箱</h2>
    <span class="search-rule" style="${searchPx(SEARCH_LAYOUT.divider1)}" aria-hidden="true"></span>
    ${boxTypeId === null ? '' : `<div class="search-side-type" style="${searchPx(SEARCH_LAYOUT.typeRow)}"><span class="search-type-art" aria-hidden="true">${typeArt}</span><b>${esc(boxLabel(ctx, boxTypeId))}</b></div>
    <span class="search-rule" style="${searchPx(SEARCH_LAYOUT.divider2)}" aria-hidden="true"></span>`}
    ${revealHtml === null ? '' : `<p class="search-side-reveal" style="${searchPx(SEARCH_LAYOUT.reveal)}">${revealHtml}</p>`}
    <p class="search-side-status" style="${searchPx(SEARCH_LAYOUT.status)}" data-testid="search-status">${statusHtml}</p>
    <p class="search-side-size" style="${searchPx(SEARCH_LAYOUT.size)}" data-testid="search-size">${sizeHtml}</p>
  </div>`;
}

function searchSide(inner: string, actions: string, extraClass = ''): string {
  // R24 整张净件已带右栏暗部时不再铺平涂黑板/材质片；旧链路才用材质片承载。
  const material = usesSearchStage()
    ? ''
    : `<span class="search-side-material-hold" style="${searchPx(SEARCH_LAYOUT.side)}" aria-hidden="true">${pageArt('search-panel-material', 'search-side-material')}</span>`;
  return `<aside class="search-side${extraClass}" data-testid="search-info" aria-label="搜箱信息">
    ${material}${inner}${actions}</aside>`;
}

/**
 * R18 07 搜箱页壳：画外上下栏各 56 屏幕像素，中间 1586×992 舞台等比 contain；
 * 返回/页面名/钱包/关闭固定在顶栏，底栏只放真实页间入口。舞台内保留桌面、箱壳、格盘与右信息面。
 */
const usesSearchStage = (): boolean => assetUrl(SEARCH_DESK_ID) !== null;

function searchShell(ctx: Ctx, inner: string, stateName: 'active' | 'done' | 'empty'): string {
  const stageArt = usesSearchStage();
  const shell = stageArt ? '' : pageArt('search-shell', 'search-shell-art');
  return `<div class="search-bench search-page" data-testid="search-bench">
    <div class="search-stage-wrap">
      <section class="search-stage${stageArt ? ' is-r24-desk' : ''}" data-testid="search-stage" data-search-state="${stateName}" aria-label="搜箱">
        <div class="search-art" aria-hidden="true">${searchDesk().html}${shell}</div>
        ${inner}
      </section>
    </div>
    <header class="search-chrome search-chrome-top" data-testid="search-chrome-top">
      ${searchBack(ctx)}
      <span class="search-chrome-rule" aria-hidden="true"></span>
      <h1 class="search-chrome-title" tabindex="-1">搜箱</h1>
      <div class="search-chrome-right">
        <span class="search-chrome-wallet-wrap"><span class="search-chrome-wallet-label" aria-hidden="true">余额</span>${hudWallet(ctx, { cls: 'search-chrome-wallet', testid: 'search-wallet', compact: true })}<span class="search-chrome-wallet-unit" aria-hidden="true">币</span></span>
        ${searchClose()}
      </div>
    </header>
    <nav class="search-chrome search-chrome-bottom" data-testid="search-chrome-bottom" aria-label="快捷入口"><div class="search-chrome-nav">${searchNav()}</div></nav>
  </div>`;
}

/** 活动态：真实 entry.cells 放入 717×643 视窗；4 列、行数按 layout.h 均分铺满（R8 起不再内部滚动）。 */
function searchActive(ctx: Ctx, s: GameState, box: BoxSession): string {
  const opening = box.status === 'opening';
  const rows = box.layout.h;
  // R8：所有行一次铺满视窗（5 行及以上不再出现半截卡片/内部滚动），格位仍按真实 cells 排。
  const boardHeight = SEARCH_LAYOUT.grid[3];
  const plate = usesSearchStage() ? '' : pageArt('search-empty-grid', 'search-grid-art');
  const gridCells = Array.from({ length: box.layout.w * rows }, (_, i) => {
    const col = (i % box.layout.w) + 1;
    const row = Math.floor(i / box.layout.w) + 1;
    return `<span class="box-grid-cell" aria-hidden="true" style="grid-column:${col};grid-row:${row}"></span>`;
  }).join('');
  const entries = box.entries.map((entry, i) => (i < box.revealIndex ? revealedCell(ctx, s, box, i) : maskedCell(box, i))).join('');
  const status = opening ? '正在开箱 · 搜寻中' : `第 ${box.revealIndex + 1} 件搜寻中`;
  const size = `箱内 ${box.layout.w} 列 × ${rows} 行`;
  const reveal = `已揭晓 <b class="num">${box.revealIndex}/${box.entries.length}</b>`;
  const notes = `<div class="search-side-notes" style="${searchPx(SEARCH_LAYOUT.notes)}">
    <p class="search-side-note">整箱揭晓后自动入库<br>搜箱中，履约计时暂停</p>
    <details class="search-notes"><summary>搜箱与暂停说明</summary><div class="search-notes-body">
      <p>已知件数与占格；未揭晓物品不显示名称或品质。</p>
      <p>离开本页搜索继续；切到其他标签页或最小化时暂停。</p>
      <p>搜箱中补单与收购清单刷新同样暂停，整箱入库后恢复。</p>
      <p>揭晓顺序与格位来自购买时锁定的箱内布局，刷新或重开不重排。</p>
    </div></details>
  </div>`;
  return searchShell(ctx, `<div class="search-board${opening ? ' is-opening' : ''}" data-testid="physical-box" data-opening="${opening}">
      <span class="sr" data-testid="box-layout">箱内 ${box.layout.w} 列 × ${rows} 行</span>
      <div class="search-board-scroll" style="${searchPx(SEARCH_LAYOUT.grid)}">
        ${plate}
        <div class="box-board" style="--box-cols:${box.layout.w};--box-rows:${rows};--board-h:${boardHeight}px" data-testid="box-board">${gridCells}${entries}</div>
      </div>
    </div>
    ${searchSide(`${searchSideHead(ctx, box.boxTypeId, reveal, status, size)}${notes}`, `<div class="search-side-actions" style="${searchPx(SEARCH_LAYOUT.leave)}">${searchLeave()}</div>`)}`, 'active');
}

/** 完成态单格：仍按完成前的 cells 放回原格盘；物品已整箱入库，实例不存在时只留空位说明。 */
function doneCell(ctx: Ctx, s: GameState, last: NonNullable<Ctx['ui']['lastBox']>, index: number): string {
  const cells = last.cells?.[index];
  const layout = last.layout;
  if (cells === undefined || layout === undefined) return '';
  const style = `grid-column:${cells.x + 1} / span ${cells.w};grid-row:${cells.y + 1} / span ${cells.h}`;
  const item = s.inventory.items[last.itemIds[index]!];
  const cellH = SEARCH_LAYOUT.grid[3] / Math.max(1, layout.h);
  const size = Math.round(Math.min(SEARCH_CELL_W * cells.w, cellH * cells.h) * 0.92);
  const name = item ? itemName(ctx.config, item.defId) : '已出售或已交付';
  return `<div class="box-item revealed done"${item ? ` data-quality="${esc(item.quality)}"` : ''} data-w="${cells.w}" data-key="e${index}" style="${style}" data-testid="box-entry-${index}">
    <span class="ordinal" aria-hidden="true">#${index + 1}</span>${item ? itemVisualWithRecycler(item, size) : ''}
    <b class="item-name">${esc(name)}</b>${item ? qualityBadge(item.quality) : ''}<span class="sr">${item ? kindName(item.kind) : '空位'} · 占 ${cells.w}×${cells.h} 格</span></div>`;
}

/** 完成态：同一桌面与箱壳，结果留在原格盘；右纸真实件数与后续动作。没有快照时保留可恢复的入库摘要。 */
function searchDone(ctx: Ctx, s: GameState, last: NonNullable<Ctx['ui']['lastBox']>): string {
  const layout = last.layout ?? { w: 4, h: 3 };
  const rows = layout.h;
  const count = last.itemIds.length;
  const items = last.itemIds.map((id) => s.inventory.items[id]);
  const tutorialBox = last.boxTypeId === REPAIR_BOX_ID && s.firstRepair.mode === 'required' && s.firstRepair.version === 2;
  const tutorialSummary = tutorialBox
    ? `<div class="search-tutorial-summary" data-testid="search-tutorial-summary">
        <b>教学旧货箱 · 箱内 2 件</b>
        <ul>${items.map((item) => item === undefined ? '' : `<li>${esc(itemName(ctx.config, item.defId))} ${qualityBadge(item.quality)}<span>${esc(item.defId === TUTORIAL_POWER_DEF ? '供电配件 · 这次修理要用的原件' : item.defId === TUTORIAL_EXTRA_DEF ? '可分隔零件盒 · 材料，可留用或出售' : `${kindName(item.kind)} · 已入库`)}</span></li>`).join('')}</ul>
      </div>`
    : '';
  const needPower = tutorialBox && tutorialPhase(s) === 'install-power';
  const workshopAction = needPower
    ? '<button type="button" class="search-act" data-action="nav" data-arg="workshop" data-testid="search-go-workshop">去装供电</button>'
    : '<button type="button" class="search-act" data-action="nav" data-arg="workshop">去改装</button>';
  const actions = `<div class="search-side-actions is-done-grid" style="${searchPx(SEARCH_LAYOUT.doneActions)}">
      <button type="button" class="search-act" data-action="nav" data-arg="inventory">去库存</button>
      <button type="button" class="search-act" data-action="go-buyback">去收购清单</button>
      ${workshopAction}
      <button type="button" class="search-act primary" data-action="nav" data-arg="shop" data-testid="search-buy-again">再买一箱</button>
    </div>`;
  const notes = tutorialSummary === ''
    ? `<div class="search-side-notes" style="${searchPx(SEARCH_LAYOUT.doneNotes)}">
    <p class="search-side-note">整箱已入库；结果留在原格盘。</p>
    <p class="search-side-fine">暂停的履约、补单与收购刷新已恢复。</p>
  </div>`
    : `<div class="search-side-notes is-tutorial" style="${searchPx(SEARCH_LAYOUT.doneNotes)}">${tutorialSummary}</div>`;
  const plate = usesSearchStage() ? '' : pageArt('search-empty-grid', 'search-grid-art');
  const gridCells = Array.from({ length: layout.w * rows }, (_, i) => {
    const col = (i % layout.w) + 1;
    const row = Math.floor(i / layout.w) + 1;
    return `<span class="box-grid-cell" aria-hidden="true" style="grid-column:${col};grid-row:${row}"></span>`;
  }).join('');
  const entries = last.cells === undefined
    ? '<p class="search-board-reset" data-testid="search-board-reset">刷新后只保留入库摘要；两件都已在仓库。</p>'
    : last.itemIds.map((_, i) => doneCell(ctx, s, last, i)).join('');
  return searchShell(ctx, `<div data-testid="physical-box"><div class="search-board search-board-done" data-testid="box-done">
      <span class="sr">${count} 件已揭晓 · 已入库</span>
      <div class="search-board-scroll" style="${searchPx(SEARCH_LAYOUT.grid)}">
        ${plate}
        <div class="box-board" style="--box-cols:${layout.w};--box-rows:${rows};--board-h:${SEARCH_LAYOUT.grid[3]}px" data-testid="box-board">${gridCells}${entries}</div>
      </div>
    </div></div>
    ${searchSide(`${searchSideHead(ctx, last.boxTypeId, `共 <b class="num">${count}</b> 件已入库`, '整箱已自动入库，无需领取', last.layout === undefined ? '刷新后保留入库摘要' : `箱内 ${layout.w} 列 × ${rows} 行`)}${notes}`, actions)}`, 'done');
}

/** 无任务：同一桌面与空箱壳，空格盘 + 空态说明；不冒称上一箱仍在。 */
function searchEmpty(ctx: Ctx): string {
  const notes = `<div class="search-side-notes" style="${searchPx(SEARCH_LAYOUT.notes)}">
    <p class="search-side-note">买了旧货箱才会在这里逐件揭晓。</p>
    <p class="search-side-fine">离开页面搜索继续；切到其他标签页或最小化时暂停。</p>
  </div>`;
  const actions = `<div class="search-side-actions" style="${searchPx(SEARCH_LAYOUT.leave)}">
    <button type="button" class="search-act primary" data-action="nav" data-arg="shop" data-testid="search-go-shop">去杂货铺淘货</button>
  </div>`;
  const emptyPlate = usesSearchStage() ? '' : pageArt('search-empty-grid', 'search-grid-art');
  return searchShell(ctx, `<div class="search-board search-board-empty">
      <div class="search-board-scroll" style="${searchPx(SEARCH_LAYOUT.grid)}">${emptyPlate}</div>
    </div>
    ${searchSide(`${searchSideHead(ctx, null, null, '搜箱任务空闲', '整箱揭晓后自动入库，无需领取')}${notes}`, actions)}`, 'empty');
}

export function renderSearch(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const box = s.boxes;
  if (box !== null) return searchActive(ctx, s, box);
  const last = ctx.ui.lastBox;
  if (last !== null) return searchDone(ctx, s, last);
  // 刷新/离开后 lastBox 会丢；教学箱从存档里的箱购买记录恢复总结与 CTA，避免整段吞掉。
  const saved = tutorialState(s)?.box ?? null;
  if (saved !== null && saved.completedSeq !== null) {
    return searchDone(ctx, s, { boxId: saved.boxId, boxTypeId: REPAIR_BOX_ID, itemIds: saved.itemIds });
  }
  return searchEmpty(ctx);
}
