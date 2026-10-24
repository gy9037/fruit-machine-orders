// 库存与普通回收（03-ui-ux.md §6）。报价来自对 SellFruit／SellRemainder／SellItem 的试算事件金额，UI 不另算回收价。

import type { FruitDef, GameState, ItemInstance, Order } from '../../domain';
import { fruitIcon, icon, img, assetUrl } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { effectText, esc, fruitName, itemDef, itemName, money, qualityBadge, SLOT_NAMES } from '../format';
import { fruitList, heldLegacyFruits, legacyFruits, mainFruits } from '../fruits';
import { itemVisual } from '../item-visual';
import { orderTitle } from './shell';

const byId = (a: ItemInstance, b: ItemInstance): number => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function activeOrders(s: GameState): Order[] {
  return s.orders.active.map((id) => s.orders.byId[id]).filter((o): o is Order => o !== undefined);
}

function needHints(s: GameState, match: (d: Order['demands'][number]) => boolean): string {
  const hints = activeOrders(s).flatMap((o) => o.demands.filter(match).map((d) => `${orderTitle(o, s)} 需要 ${d.qty}`));
  return hints.length === 0 ? '' : `<p class="need">${icon('order')}${hints.map(esc).join('；')}</p>`;
}

export function junkGroups(s: GameState): Array<{ defId: string; ids: string[]; quality: string }> {
  const groups = new Map<string, { defId: string; ids: string[]; quality: string }>();
  for (const it of Object.values(s.inventory.items).filter((i) => i.kind === 'junk' && i.location === 'warehouse').sort(byId)) {
    const g = groups.get(it.defId) ?? { defId: it.defId, ids: [], quality: it.quality };
    g.ids.push(it.id);
    groups.set(it.defId, g);
  }
  return [...groups.values()];
}

function fruitsTab(ctx: Ctx, s: GameState): string {
  const any = ctx.config.fruits.some((f) => (s.inventory.fruits[f.id] ?? 0) > 0 || (s.inventory.remainders[f.id] ?? 0) > 0);
  const rows = mainFruits(ctx.config).map((f) => fruitCard(ctx, s, f));
  // 历史水果（#103）：开奖不再产出，旧库存与尾数照常散卖／结算；持有时才列卡片，其余一行说明保持可发现。
  const held = heldLegacyFruits(ctx.config, s);
  const retired = legacyFruits(ctx.config);
  const history =
    retired.length === 0
      ? ''
      : `<section class="inv-legacy" data-testid="inv-legacy-fruits" aria-labelledby="inv-legacy-h">
      <h2 id="inv-legacy-h">历史水果</h2>
      <p class="muted">${esc(fruitList(retired.map((f) => f.id)))}已不再由开奖产出；旧库存与尾数保留原价，可散卖或结算尾数。</p>
      ${held.length === 0 ? '<p class="empty" data-testid="inv-legacy-empty">目前没有历史水果库存或尾数。</p>' : `<div class="card-grid three">${held.map((f) => fruitCard(ctx, s, f)).join('')}</div>`}
    </section>`;
  return `${any ? '' : '<p class="empty">目前没有可散卖的水果；下方为可收集品种。</p>'}<div class="card-grid three">${rows.join('')}</div>${history}`;
}

function fruitCard(ctx: Ctx, s: GameState, f: FruitDef): string {
  const sc = ctx.scale;
  const qty = s.inventory.fruits[f.id] ?? 0;
  const rem = s.inventory.remainders[f.id] ?? 0;
  const sell = trial(ctx, { type: 'SellFruit', fruitId: f.id, qty: 1 });
  const sellRem = trial(ctx, { type: 'SellRemainder', fruitId: f.id });
  const name = fruitName(f.id);
  return `<article class="inv-card fruit-crate" data-key="fruit-${f.id}" data-testid="fruit-${f.id}">
      <header>${fruitIcon(f.id, name)}<h3>${esc(name)}</h3><span class="num big">${qty}</span><span class="unit">个</span></header>
      <p>奖励尾数 <b class="num">${money(rem, sc)}</b> 币 · 单价 <span class="num">${money(f.priceMinor, sc)}</span> 币</p>
      ${needHints(s, (d) => d.kind === 'fruit' && d.fruitId === f.id)}
      <div class="card-actions">
        <button type="button" data-action="sell-fruit" data-arg="${f.id}"${sell.ok ? '' : ' disabled'}>${icon('recycle')}散卖水果</button>
        <button type="button" data-action="sell-remainder" data-arg="${f.id}"${sellRem.ok ? '' : ' disabled'}>结算尾数</button>
        ${qty === 0 ? '<span class="reason">数量 0</span>' : !sell.ok ? `<span class="reason">${esc(sell.reason)}</span>` : ''}
      </div></article>`;
}

function junkTab(ctx: Ctx, s: GameState): string {
  const groups = junkGroups(s);
  if (groups.length === 0) return '<p class="empty">尚无杂物。杂物来自箱子，可普通出售或交回收单。</p>';
  return `<div class="card-grid three">${groups
    .map((g) => {
      const can = trial(ctx, { type: 'SellItem', itemIds: [g.ids[0] ?? ''] });
      const unit = can.ok ? (can.events.find((e) => e.type === 'ItemsSold')?.amount ?? 0) : 0;
      return `<article class="inv-card junk-box" data-key="junk-${g.defId}" data-testid="junk-${g.defId}">
        <header>${itemVisual({ kind: 'item', defId: g.defId, quality: g.quality, size: 48, fallback: img(assetUrl('icon-inventory'), 'thumb', 32) })}<h3>${esc(itemName(ctx.config, g.defId))}</h3><span class="num big">${g.ids.length}</span><span class="unit">件</span></header>
        <p>${qualityBadge(g.quality)} · 出售单价 <span class="num">${money(unit, ctx.scale)}</span> 币</p>
        ${needHints(s, (d) => d.kind === 'item' && d.defId === g.defId)}
        <div class="card-actions"><button type="button" data-action="sell-junk" data-arg="${g.defId}"${can.ok ? '' : ' disabled'}>${icon('recycle')}出售</button>
        ${can.ok ? '' : `<span class="reason">${esc(can.reason)}</span>`}</div></article>`;
    })
    .join('')}</div>`;
}

function componentsTab(ctx: Ctx, s: GameState): string {
  const comps = Object.values(s.inventory.items).filter((i) => i.kind === 'component' && i.location !== 'box').sort(byId);
  if (comps.length === 0) return '<p class="empty">尚无组件，可从箱子随机获得。</p>';
  const slots = SLOT_NAMES(ctx.config);
  return `<div class="card-grid three">${comps
    .map((it) => {
      const def = itemDef(ctx.config, it.defId);
      const sell = trial(ctx, { type: 'SellItem', itemIds: [it.id] });
      const price = sell.ok ? (sell.events.find((e) => e.type === 'ItemsSold')?.amount ?? 0) : null;
      const where = it.location === 'installed' ? `已安装于${slots[it.slot ?? ''] ?? it.slot}` : '在仓库';
      return `<article class="inv-card component-shelf" data-key="${it.id}" data-testid="comp-${it.id}">
        <header>${itemVisual({ kind: 'item', defId: it.defId, quality: it.quality, size: 48, fallback: img(assetUrl('icon-wrench'), 'thumb', 32) })}<h3>${esc(itemName(ctx.config, it.defId))}</h3></header>
        <p>${qualityBadge(it.quality)} · ${esc(where)}</p>
        <ul class="effects">${def ? effectText(ctx.config, def).map((t) => `<li>${esc(t)}</li>`).join('') : ''}</ul>
        <div class="card-actions">
          ${it.location === 'installed' ? '<span class="reason">已安装组件需先卸下才能出售</span><button type="button" data-action="nav" data-arg="workshop">去改装卸下</button>' : `<button type="button" data-action="sell-component" data-arg="${it.id}"${sell.ok ? '' : ' disabled'}>${icon('recycle')}出售 ${price === null ? '' : `${money(price, ctx.scale)} 币`}</button>
          <button type="button" data-action="ws-pick" data-arg="${it.id}">去安装</button>${sell.ok ? '' : `<span class="reason">${esc(sell.reason)}</span>`}`}
        </div></article>`;
    })
    .join('')}</div>`;
}

export function renderInventory(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const tab = ctx.ui.invTab;
  const inBox = Object.values(s.inventory.items).filter((i) => i.location === 'box').length;
  const tabBtn = (id: Ctx['ui']['invTab'], label: string): string =>
    `<button type="button" role="tab" data-action="inv-tab" data-arg="${id}" aria-selected="${tab === id}">${label}</button>`;
  const body = tab === 'fruits' ? fruitsTab(ctx, s) : tab === 'junk' ? junkTab(ctx, s) : componentsTab(ctx, s);
  return `<div class="ledger inventory-ledger" data-testid="inventory-ledger">
    <div class="page-head"><h1 tabindex="-1">库存</h1><div class="page-head-actions"><button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    <p class="pool-line">首阶段无仓库容量上限${inBox > 0 ? ` · 箱内 ${inBox} 件待整箱入库` : ''}。订单需求只是提示，不锁定库存。</p>
    <div class="tabs" role="tablist" aria-label="库存分类">${tabBtn('fruits', '水果')}${tabBtn('junk', '杂物')}${tabBtn('components', '组件')}</div>
    <div role="tabpanel">${body}</div>
  </div>`;
}

/** 回收确认层：数量选择＋试算报价＋订单缺货提示。 */
export function sellFruitBody(ctx: Ctx, fruitId: string): string {
  const s = ctx.state;
  if (s === null) return '';
  const owned = s.inventory.fruits[fruitId] ?? 0;
  const qty = Math.min(Math.max(1, ctx.ui.qty), Math.max(1, owned));
  const t = trial(ctx, { type: 'SellFruit', fruitId, qty });
  const amount = t.ok ? (t.events.find((e) => e.type === 'FruitSold')?.amount ?? 0) : null;
  const warn = activeOrders(s).flatMap((o) =>
    o.demands.flatMap((d) => (d.kind === 'fruit' && d.fruitId === fruitId && owned - qty < d.qty ? [`出售后，${orderTitle(o, s)} 将缺 ${d.qty - (owned - qty)} 个`] : [])),
  );
  return `<div class="qty-row"><button type="button" class="step" data-action="qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num big" data-testid="sell-qty">${qty}</output>
    <button type="button" class="step" data-action="qty-inc" aria-label="增加数量"${qty >= owned ? ' disabled' : ''}>+</button><span>／拥有 ${owned} 个</span></div>
    <p>减少 ${esc(fruitName(fruitId))} <b class="num">${qty}</b> 个 → 获得 <b class="num" data-testid="sell-quote">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币</p>
    ${warn.map((w) => `<p class="reason">${icon('info')}${esc(w)}（仍可继续）</p>`).join('')}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

export function sellJunkBody(ctx: Ctx, defId: string): string {
  const s = ctx.state;
  if (s === null) return '';
  const group = junkGroups(s).find((g) => g.defId === defId);
  const owned = group?.ids.length ?? 0;
  const qty = Math.min(Math.max(1, ctx.ui.qty), Math.max(1, owned));
  const t = trial(ctx, { type: 'SellItem', itemIds: (group?.ids ?? []).slice(0, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'ItemsSold')?.amount ?? 0) : null;
  const warn = activeOrders(s).flatMap((o) =>
    o.demands.flatMap((d) => (d.kind === 'item' && d.defId === defId && owned - qty < d.qty ? [`出售后，${orderTitle(o, s)} 将缺 ${d.qty - (owned - qty)} 件`] : [])),
  );
  return `<div class="qty-row"><button type="button" class="step" data-action="qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num big">${qty}</output>
    <button type="button" class="step" data-action="qty-inc" aria-label="增加数量"${qty >= owned ? ' disabled' : ''}>+</button><span>／拥有 ${owned} 件</span></div>
    <p>出售 ${esc(itemName(ctx.config, defId))} <b class="num">${qty}</b> 件 → 获得 <b class="num">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币</p>
    ${warn.map((w) => `<p class="reason">${icon('info')}${esc(w)}（仍可继续）</p>`).join('')}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}
