// 手机社群：复用订单板，新增群聊／客户／价目。所有内容只读当前 GameState；
// 群聊只记录已发生的入群、来访和预定动态，不生成聊天记录，也不新增关系或好感数值。
// #139 Page2 L07/L09：手机四页签共用同一 1586×992 舞台与同一部手机（框/屏/左库存板），
// 只切换屏内 tabpanel；返回/关闭、状态栏、页头、四签、滚动内容与底部动作回到设计坐标。
// 设计里的 9:41／72 币／8 果／成员与好感示例不使用，未知偏好不猜。

import type { Customer, GameState, Order } from '../../domain';
import { fruitIcon, icon } from '../assets';
import { available } from '../ctx';
import type { Ctx, PhoneTab } from '../ctx';
import { duration, esc, fruitName, money } from '../format';
import { preferenceUpdateNote, visibleFruits } from '../fruits';
import { isRegular, regularProgress, regularProgressText } from '../regular-progress';
import { orderTitle } from './shell';
import { orderBoard } from './orders';
import { currentVisit, joinedCount, preferenceText, preferenceValue } from './visit';
import { customerArt, pageArt } from '../page-art';
import { hudWallet } from '../hud';

const TABS: ReadonlyArray<{ id: PhoneTab; label: string; art: string }> = [
  { id: 'chat', label: '群聊', art: 'phone-tab-icon-chat' },
  { id: 'orders', label: '预定', art: 'phone-tab-icon-orders' },
  { id: 'customers', label: '客户', art: 'phone-tab-icon-customers' },
  { id: 'prices', label: '价目', art: 'phone-tab-icon-prices' },
];

const TITLES: Record<PhoneTab, string> = {
  chat: '街坊群',
  orders: '街坊预定',
  customers: '街坊客户',
  prices: '水果价目',
};

const JOIN_METHOD: Record<'gift' | 'recommend' | 'purchase', string> = {
  gift: '请他尝果',
  recommend: '推荐购买',
  purchase: '推荐购买',
};

const at = (x: number, y: number, w: number, h: number): string => `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;

function tabButton(id: PhoneTab, label: string, art: string, count: number, active: PhoneTab): string {
  const selected = active === id;
  return `<button type="button" role="tab" id="phone-tab-${id}" aria-controls="phone-panel-${id}" aria-selected="${selected}" tabindex="${selected ? '0' : '-1'}" class="phone-tab" data-action="phone-tab" data-arg="${id}">${pageArt(art, 'phone-tab-icon')}<span class="phone-tab-label">${esc(label)}</span>${count > 0 ? `<b class="num phone-tab-count">${count}</b>` : ''}</button>`;
}

/** 群聊与客户页共用的只读熟客进度行；与成员数分开，不加焦点或播报。 */
function progressLine(s: GameState, where: 'chat' | 'customers'): string {
  return `<p class="phone-note phone-progress" data-testid="phone-regular-progress-${where}">${esc(regularProgressText(regularProgress(s)))}</p>`;
}

function chatTab(ctx: Ctx, s: GameState): string {
  if (!ctx.config.features.customerFlow) {
    return `<section class="phone-card phone-chat" data-testid="phone-chat">
      <h2>街坊群</h2>
      <p class="phone-empty" data-testid="phone-chat-empty">客户来访还没开始。先经营水果机和街坊预定；门口有客后，手机才会收到社群动态。</p>
    </section>`;
  }
  const joined = Object.values(s.customers.byId).filter((c) => c.joined !== null);
  const active = currentVisit(ctx);
  const notices: string[] = [];
  for (const customer of joined) {
    const method = customer.joined === null ? '' : JOIN_METHOD[customer.joined.method];
    notices.push(`<li data-key="join-${esc(customer.id)}">${pageArt('phone-tab-icon-customers', 'phone-feed-icon')}<span><b>${esc(customer.name)}</b> 加入了街坊群${method === '' ? '' : `<small>${method}</small>`}</span></li>`);
  }
  if (active !== null) {
    notices.push(`<li data-key="visit-${esc(active.visit.id)}">${pageArt('phone-tab-icon-chat', 'phone-feed-icon')}<span><b>${esc(active.customer.name)}</b> 正在门口等候<small>${esc(preferenceText(active.customer))}</small></span></li>`);
  }
  if (s.orders.offered.length > 0) {
    notices.push(`<li data-key="offered">${pageArt('phone-tab-icon-orders', 'phone-feed-icon')}<span>柜台有 <b>${s.orders.offered.length}</b> 份待接预定</span></li>`);
  }
  const activeOrders = s.orders.active.length;
  if (activeOrders > 0) {
    notices.push(`<li data-key="active">${pageArt('phone-tab-icon-orders', 'phone-feed-icon')}<span>有 <b>${activeOrders}</b> 份预定正在履约<small>计时会随离线／搜箱暂停</small></span></li>`);
  }
  const recent = [...s.orders.history]
    .reverse()
    .map((id) => s.orders.byId[id])
    .find((o): o is Order => o !== undefined && o.status === 'delivered' && o.customerId !== null);
  if (recent !== undefined) {
    notices.push(`<li data-key="delivered-${esc(recent.id)}">${pageArt('phone-tab-icon-orders', 'phone-feed-icon')}<span>最近客户交付：${esc(orderTitle(recent, s))}</span></li>`);
  }
  const members =
    joined.length === 0
      ? '<p class="phone-empty">群里还没有人。门口来访后，请他尝果或推荐购买成交，街坊才会加入。</p>'
      : `<div class="phone-members" data-testid="phone-chat-members">${joined
          .map(
            (c) =>
              `<span class="phone-member"><i aria-hidden="true">${customerArt(c.candidateKey, true) || esc(c.name.slice(0, 1))}</i><span class="phone-member-name">${esc(c.name)}</span>${isRegular(c) ? '<small>熟客</small>' : ''}</span>`,
          )
          .join('')}</div>`;
  return `<section class="phone-card phone-chat" data-testid="phone-chat">
    <header class="phone-section-head"><h2>群成员 <b class="num">${joined.length}</b>/${ctx.config.customers.capacity}<span class="sr">${joined.length} 位成员</span></h2></header>
    ${progressLine(s, 'chat')}
    ${members}
    <div class="phone-feed-wrap">
      <h3>群里的动静</h3>
      <ul class="phone-feed" data-testid="phone-chat-feed">${notices.length === 0 ? '<li>群里还没有新动静。街坊入群、来访和预定会记录在这里。</li>' : notices.join('')}</ul>
    </div>
    <p class="phone-note">只显示已经发生的入群、来访和预定动态；这里没有可发送的聊天，也没有好感分。</p>
  </section>`;
}

function customersTab(ctx: Ctx, s: GameState): string {
  if (!ctx.config.features.customerFlow) {
    return `<section class="phone-card" data-testid="phone-customers">
      <header class="phone-section-head"><h2>街坊客户</h2><span>0 位</span></header>
      <p class="phone-empty" data-testid="phone-customers-empty">客户来访尚未开启。当前不会产生新的街坊记录。</p>
    </section>`;
  }
  const all = Object.values(s.customers.byId);
  const joined = joinedCount(s);
  if (all.length === 0) {
    return `<section class="phone-card" data-testid="phone-customers">
      <header class="phone-section-head"><h2>街坊客户</h2><span>0 位</span></header>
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
      const joinedText = c.joined === null ? '未入群' : `${JOIN_METHOD[c.joined.method]}入群`;
      return `<article class="phone-customer" data-key="customer-${esc(c.id)}" data-testid="phone-customer-${esc(c.id)}">
        <header><span class="phone-avatar" aria-hidden="true">${customerArt(c.candidateKey, true) || esc(c.name.slice(0, 1))}</span>
          <div><h3>${esc(c.name)}</h3><p>${esc(status)}${onSite ? ' · 正在门口' : ''}</p></div>
          ${onSite ? '<span class="phone-tag">在店</span>' : ''}</header>
        <dl class="phone-facts">
          <dt>偏好</dt><dd>${esc(preferenceValue(c))}${prefNote(s, c)}</dd>
          <dt>履约</dt><dd>${c.fulfillment.deliveredOrders} 单${regular ? ' · 已是回头客' : ''}</dd>
          <dt>社群</dt><dd>${esc(joinedText)}</dd>
        </dl>
        ${cooldown > 0 ? `<p class="phone-note">再访冷却 ${duration(cooldown)}</p>` : ''}
      </article>`;
    })
    .join('');
  return `<section class="phone-card phone-customers-card" data-testid="phone-customers">
    <header class="phone-section-head"><h2>${all.length} 位 · ${joined} 已入群</h2></header>
    ${progressLine(s, 'customers')}
    <div class="phone-customer-list">${cards}</div>
    <p class="phone-note">熟客 = 已入群，且完成过归属于本人的预定；这里不显示好感分或关系等级。</p>
  </section>`;
}

function prefNote(s: GameState, c: Customer): string {
  const note = preferenceUpdateNote(s, c);
  return note === null ? '' : `<small class="phone-pref-note" data-testid="pref-update-${esc(c.id)}">${esc(note)}</small>`;
}

function pricesTab(ctx: Ctx, s: GameState): string {
  const rows = visibleFruits(ctx.config, s)
    .map((f) => {
      const name = fruitName(f.id);
      const qty = s.inventory.fruits[f.id] ?? 0;
      const rem = s.inventory.remainders[f.id] ?? 0;
      return `<li data-key="fruit-${esc(f.id)}" data-testid="phone-price-${esc(f.id)}">
        <span class="phone-price-name">${fruitIcon(f.id, name, 30)}${esc(name)}</span>
        <b class="num">${money(f.priceMinor, ctx.scale)}</b><span class="phone-price-unit">币/个</span>
        <span class="phone-price-stock">存 <b class="num">${qty}</b><br>尾数 <b class="num">${money(rem, ctx.scale)}</b> 币</span>
      </li>`;
    })
    .join('');
  const boxes = ctx.config.boxes.types
    .map(
      (b) =>
        `<li data-key="box-${esc(b.id)}" data-testid="phone-price-box-${esc(b.id)}"><span>${pageArt(`box-${b.id}`, 'phone-box-art') || icon('plus')}${esc(b.label)}</span><b class="num">${money(b.priceMinor, ctx.scale)}</b><span class="phone-price-unit">币/箱</span></li>`,
    )
    .join('');
  return `<section class="phone-card phone-prices" data-testid="phone-prices">
    <header class="phone-section-head"><h2>散卖参考价</h2><span aria-label="${esc(`钱包可用 ${money(available(s), ctx.scale)} 币`)}"><span aria-hidden="true">💰</span> ${money(available(s), ctx.scale)}</span></header>
    <ul class="phone-price-list phone-price-table">
      <li class="phone-price-head" aria-hidden="true"><span>水果</span><span>币每个</span><span>库存</span></li>
      ${rows}
    </ul>
    <h3>箱子参考价</h3>
    <ul class="phone-price-list phone-price-boxes">${boxes}</ul>
    <p class="phone-note">这里列的是当前配置单价；散卖、买箱仍按对应页面试算，成交金额以确认页为准。</p>
  </section>`;
}

/** 左库存板：纸面来自共用手机净景，文字/数量/尾数实时；库存不预留。 */
function stockNote(ctx: Ctx, s: GameState): string {
  const fruits = visibleFruits(ctx.config, s);
  const total = fruits.reduce((sum, f) => sum + (s.inventory.fruits[f.id] ?? 0), 0);
  const rows = fruits
    .map(
      (f) =>
        `<li data-key="stock-${f.id}" data-testid="phone-stock-${f.id}">${fruitIcon(f.id, fruitName(f.id), 30)}<b>${esc(fruitName(f.id))}</b><span><strong class="num">${s.inventory.fruits[f.id] ?? 0}</strong> 枚</span><small>尾数 ${money(s.inventory.remainders[f.id] ?? 0, ctx.scale)} 币</small></li>`,
    )
    .join('');
  return `<aside class="phone-stock" data-testid="phone-stock" aria-labelledby="phone-stock-title">
    <h2 id="phone-stock-title">当前库存</h2>
    <button type="button" class="phone-stock-toggle" data-action="phone-stock" aria-expanded="${ctx.ui.phoneStockExpanded}" aria-controls="phone-stock-list">${ctx.ui.phoneStockExpanded ? '收起' : '查看'}水果与尾数</button>
    <div id="phone-stock-list" class="phone-stock-body${ctx.ui.phoneStockExpanded ? ' is-expanded' : ''}">
      <ul class="phone-stock-list">${rows}</ul>
      <p class="phone-stock-foot">共 <b class="num">${total}</b> 枚整果 · 库存未预留</p>
    </div>
  </aside>`;
}

/** 底部动作区：群聊/客户仅有真实来访时出现接待入口；价目给两个真实导航；订单说明计时规则。 */
function foot(ctx: Ctx, tab: PhoneTab): string {
  if (tab === 'prices') {
    return `<div class="phone-cta"><button type="button" data-action="nav" data-arg="inventory">去库存</button><button type="button" data-action="nav" data-arg="shop">去杂货铺</button></div>`;
  }
  if ((tab === 'chat' || tab === 'customers') && currentVisit(ctx) !== null) {
    return `<div class="phone-cta"><button type="button" data-action="nav" data-arg="visit">去门口接待</button></div>`;
  }
  if (tab === 'orders') {
    return `<p class="phone-foot-note" data-testid="phone-order-note">拒绝未接订单不受惩罚 · 一次交齐才算完成<br>接单后计时，搜箱／离线暂停。</p>`;
  }
  return '';
}

export function renderPhone(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p class="empty">进度未加载</p>';
  const active = ctx.ui.phoneTab;
  // flag 关闭时客户/群聊内容统一为空，页签角标与页头计数也不能显示旧档人数。
  const joined = ctx.config.features.customerFlow ? joinedCount(s) : 0;
  const customers = ctx.config.features.customerFlow ? Object.values(s.customers.byId).length : 0;
  const counts: Record<PhoneTab, number> = {
    chat: joined,
    orders: s.orders.offered.length + s.orders.active.length,
    customers,
    prices: 0,
  };
  const bodyFor = (tab: PhoneTab): string =>
    tab === 'chat'
      ? chatTab(ctx, s)
      : tab === 'orders'
        ? `<div class="ledger order-ledger phone-order-sheet" data-testid="order-ledger">${orderBoard(ctx)}</div>`
        : tab === 'customers'
          ? customersTab(ctx, s)
          : pricesTab(ctx, s);
  const panels = TABS.map(
    (t) =>
      `<div class="phone-panel phone-panel-${t.id}" id="phone-panel-${t.id}" role="tabpanel" aria-labelledby="phone-tab-${t.id}"${active === t.id ? '' : ' hidden'}>${bodyFor(t.id)}</div>`,
  ).join('');
  const backArt = pageArt('phone-back', 'phone-hit-art');
  const closeArt = pageArt('phone-close', 'phone-hit-art');
  // 手机净件分层：整页净景（桌面/房内）→ 屏幕 → 左库存木框 → 板纸 → 机身框；四签只切屏内 DOM。
  // 五层都是 L07/L09 原坐标，屏幕/板/纸按设计像素铺满，机身框最后压边，不把透明画布当尺寸。
  const net = (cls: string, rect: readonly [number, number, number, number], art: string): string =>
    art === '' ? '' : `<span class="phone-net ${cls}" style="${at(...rect)}" aria-hidden="true">${art}</span>`;
  return `<div class="phone-stage" data-testid="phone-desk">
    ${pageArt('phone-clean', 'phone-stage-art')}
    ${net('phone-net-screen', [714, 89, 482, 799], pageArt('phone-screen', 'phone-net-art'))}
    ${net('phone-net-board', [237, 384, 432, 535], pageArt('phone-board', 'phone-net-art'))}
    ${net('phone-net-paper', [330, 440, 260, 350], pageArt('phone-board-paper', 'phone-net-art'))}
    ${net('phone-net-frame', [687, 13, 543, 955], pageArt('phone-frame', 'phone-net-art'))}
    <button type="button" class="phone-hit phone-back" style="${at(15, 12, 210, 72)}" data-action="nav" data-arg="scene" aria-label="返回店铺" data-testid="phone-back">${backArt}<span class="phone-hit-label">← 返回店铺</span></button>
    <button type="button" class="phone-hit phone-close" style="${at(1504, 13, 68, 68)}" data-action="drawer-close" aria-label="关闭手机" data-testid="phone-close">${closeArt}<span class="phone-hit-label">×</span></button>
    ${hudWallet(ctx, { style: at(1230, 14, 260, 72), testid: 'phone-hud-wallet' })}
    <div class="phone-shell" data-testid="phone-shell">
      <div class="phone-status"><span>荣记修理铺</span><span>街坊手机</span></div>
      <div class="phone-head">
        <button type="button" class="phone-head-back" data-action="nav" data-arg="scene" aria-label="返回店铺">←</button>
        <h1 tabindex="-1">${esc(TITLES[active])}</h1>
        <p class="phone-funds" aria-label="${esc(`钱包可用 ${money(available(s), ctx.scale)} 币`)}"><span aria-hidden="true">💰</span> <b class="num">${money(available(s), ctx.scale)}</b></p>
      </div>
      <div class="phone-tabs" role="tablist" aria-label="手机应用">${TABS.map((t) => tabButton(t.id, t.label, t.art, counts[t.id], active)).join('')}</div>
      <div class="phone-content">${panels}</div>
      ${foot(ctx, active)}
    </div>
    ${stockNote(ctx, s)}
  </div>`;
}
