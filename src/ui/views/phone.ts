// 手机社群：复用订单板，新增群聊／客户／价目。所有内容只读当前 GameState；
// 群聊只记录已发生的入群、来访和预定动态，不生成聊天记录，也不新增关系或好感数值。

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

const TABS: ReadonlyArray<{ id: PhoneTab; label: string }> = [
  { id: 'chat', label: '群聊' },
  { id: 'orders', label: '预定' },
  { id: 'customers', label: '客户' },
  { id: 'prices', label: '价目' },
];

const TITLES: Record<PhoneTab, string> = {
  chat: '街坊群',
  orders: '街坊预定',
  customers: '街坊客户',
  prices: '水果价目',
};

const JOIN_METHOD: Record<'gift' | 'recommend', string> = {
  gift: '赠送品尝',
  recommend: '免费推介',
};

function tabButton(id: PhoneTab, label: string, count: number, active: PhoneTab): string {
  const selected = active === id;
  return `<button type="button" role="tab" id="phone-tab-${id}" aria-controls="phone-panel-${id}" aria-selected="${selected}" tabindex="${selected ? '0' : '-1'}" data-action="phone-tab" data-arg="${id}">${esc(label)}${count > 0 ? `<b class="num">${count}</b>` : ''}</button>`;
}

/** 群聊与客户页共用的只读熟客进度行；与成员数分开，不加焦点或播报。 */
function progressLine(s: GameState, where: 'chat' | 'customers'): string {
  return `<p class="phone-note phone-progress" data-testid="phone-regular-progress-${where}">${esc(regularProgressText(regularProgress(s)))}</p>`;
}

function chatTab(ctx: Ctx, s: GameState): string {
  if (!ctx.config.features.customerFlow) {
    return `<section class="phone-card phone-chat" data-testid="phone-chat">
      <h2>街坊群</h2>
      <p class="phone-empty" data-testid="phone-chat-empty">客户来访还没开始。先经营机台和街坊预定；门口有客后，手机才会收到社群动态。</p>
    </section>`;
  }
  const joined = Object.values(s.customers.byId).filter((c) => c.joined !== null);
  const active = currentVisit(ctx);
  const notices: string[] = [];
  for (const customer of joined) {
    const method = customer.joined === null ? '' : JOIN_METHOD[customer.joined.method];
    notices.push(`<li data-key="join-${esc(customer.id)}"><b>${esc(customer.name)}</b> 加入了街坊群${method === '' ? '' : ` · ${method}`}</li>`);
  }
  if (active !== null) {
    notices.push(`<li data-key="visit-${esc(active.visit.id)}"><b>${esc(active.customer.name)}</b> 正在门口等候 · ${esc(preferenceText(active.customer))}</li>`);
  }
  if (s.orders.offered.length > 0) {
    notices.push(`<li data-key="offered">柜台有 <b>${s.orders.offered.length}</b> 份待接预定</li>`);
  }
  const activeOrders = s.orders.active.length;
  if (activeOrders > 0) {
    notices.push(`<li data-key="active">有 <b>${activeOrders}</b> 份预定正在履约，计时会随离线／搜箱暂停</li>`);
  }
  const recent = [...s.orders.history]
    .reverse()
    .map((id) => s.orders.byId[id])
    .find((o): o is Order => o !== undefined && o.status === 'delivered' && o.customerId !== null);
  if (recent !== undefined) {
    notices.push(`<li data-key="delivered-${esc(recent.id)}">最近客户交付：${esc(orderTitle(recent, s))}</li>`);
  }
  const members =
    joined.length === 0
      ? '<p class="phone-empty">群里还没有人。门口来访后，赠送品尝或推介成功，街坊才会加入。</p>'
      : `<div class="phone-members" data-testid="phone-chat-members">${joined
          .map(
            (c) =>
              `<span class="phone-member"><i aria-hidden="true">${esc(c.name.slice(0, 1))}</i>${esc(c.name)}${isRegular(c) ? '<small>熟客</small>' : ''}</span>`,
          )
          .join('')}</div>`;
  return `<section class="phone-card phone-chat" data-testid="phone-chat">
    <header class="phone-section-head"><h2>街坊群</h2><span>${joined.length} 位成员 · 上限 ${ctx.config.customers.capacity}</span></header>
    ${progressLine(s, 'chat')}
    ${members}
    <h3>群里的动静</h3>
    <ul class="phone-feed" data-testid="phone-chat-feed">${notices.length === 0 ? '<li>群里还没有新动静。街坊入群、来访和预定会记录在这里。</li>' : notices.join('')}</ul>
    <p class="phone-note">只显示已经发生的入群、来访和预定动态；这里没有可发送的聊天，也没有好感分。</p>
    ${active === null ? '' : '<button type="button" class="phone-cta" data-action="nav" data-arg="visit">去门口接待</button>'}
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
  return `<section class="phone-card" data-testid="phone-customers">
    <header class="phone-section-head"><h2>街坊客户</h2><span>${all.length} 位 · ${joined} 已入群</span></header>
    ${progressLine(s, 'customers')}
    ${active === null ? '' : '<button type="button" class="phone-cta" data-action="nav" data-arg="visit">去门口接待</button>'}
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
        <span class="phone-price-name">${fruitIcon(f.id, name, 24)}${esc(name)}</span>
        <b class="num">${money(f.priceMinor, ctx.scale)}</b><span class="phone-price-unit">币/个</span>
        <span class="phone-price-stock">存 <b class="num">${qty}</b> · 尾数 <b class="num">${money(rem, ctx.scale)}</b> 币</span>
      </li>`;
    })
    .join('');
  const boxes = ctx.config.boxes.types
    .map(
      (b) =>
        `<li data-key="box-${esc(b.id)}" data-testid="phone-price-box-${esc(b.id)}"><span>${icon('plus')}${esc(b.label)}</span><b class="num">${money(b.priceMinor, ctx.scale)}</b><span class="phone-price-unit">币/箱</span></li>`,
    )
    .join('');
  return `<section class="phone-card phone-prices" data-testid="phone-prices">
    <header class="phone-section-head"><h2>水果价目</h2><span>配置单价 · 可用 ${money(available(s), ctx.scale)} 币</span></header>
    <h3>散卖回收</h3>
    <ul class="phone-price-list">${rows}</ul>
    <h3>箱子</h3>
    <ul class="phone-price-list">${boxes}</ul>
    <p class="phone-note">这里列的是当前配置单价；散卖、买箱仍按对应页面试算，并在提交时校验库存与资金。</p>
    <div class="phone-actions"><button type="button" data-action="nav" data-arg="inventory">去库存散卖</button><button type="button" data-action="nav" data-arg="shop">去箱子商店</button></div>
  </section>`;
}

/** 辅助库存与订单板共享本次 ctx.state，不预留库存，也不复制计数。 */
function stockNote(ctx: Ctx, s: GameState): string {
  const total = Object.values(s.inventory.fruits).reduce((sum, qty) => sum + qty, 0);
  return `<aside class="phone-stock" data-testid="phone-stock" aria-labelledby="phone-stock-title">
    ${pageArt('phone-board-paper', 'panel-art')}
    <h2 id="phone-stock-title">当前库存</h2><p class="phone-stock-summary">${total} 枚整果 · 库存未预留</p>
    <button type="button" class="phone-stock-toggle" data-action="phone-stock" aria-expanded="${ctx.ui.phoneStockExpanded}" aria-controls="phone-stock-list">${ctx.ui.phoneStockExpanded ? '收起' : '查看'}水果与尾数</button>
    <div id="phone-stock-list" class="phone-stock-body${ctx.ui.phoneStockExpanded ? ' is-expanded' : ''}"><ul>${visibleFruits(ctx.config, s).map(f => `<li data-key="stock-${f.id}" data-testid="phone-stock-${f.id}">${fruitIcon(f.id, fruitName(f.id), 24)}<b>${esc(fruitName(f.id))}</b><span><strong class="num">${s.inventory.fruits[f.id] ?? 0}</strong> 枚</span><small>尾数 ${money(s.inventory.remainders[f.id] ?? 0, ctx.scale)} 币</small></li>`).join('')}</ul>
    <p>尾数不能品尝或交单；同种奖励继续累计为整果。</p></div>
  </aside>`;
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
  const meta =
    active === 'chat'
      ? `${joined} 位群成员 · 上限 ${ctx.config.customers.capacity}`
      : active === 'orders'
        ? `待接 ${s.orders.offered.length} · 履约 ${s.orders.active.length} · 可用 ${money(available(s), ctx.scale)} 币`
        : active === 'customers'
          ? `${customers} 位街坊 · ${joined} 已入群`
          : '配置单价 · 实际成交以提交校验为准';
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
      `<div class="phone-content" id="phone-panel-${t.id}" role="tabpanel" aria-labelledby="phone-tab-${t.id}"${active === t.id ? '' : ' hidden'}>${bodyFor(t.id)}</div>`,
  ).join('');
  return `<div class="phone-desk" data-testid="phone-desk"><div class="phone-shell" data-testid="phone-shell">
    ${pageArt('phone-frame', 'phone-frame-art')}
    <div class="phone-earpiece" aria-hidden="true"></div>
    <div class="phone-status"><span>荣记修理铺</span><span>街坊手机 · 4G</span></div>
    <div class="phone-head"><h1 tabindex="-1">${esc(TITLES[active])}</h1><p>${esc(meta)}</p></div>
    <div class="phone-tabs" role="tablist" aria-label="手机应用">${TABS.map((t) => tabButton(t.id, t.label, counts[t.id], active)).join('')}</div>
    <div class="phone-screen">${panels}</div>
    <div class="phone-home-key" aria-hidden="true"></div>
  </div>${stockNote(ctx, s)}</div>`;
}
