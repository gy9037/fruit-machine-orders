// 库存与普通回收（03-ui-ux.md §6）。水果报价来自对 SellFruit／SellRemainder 的试算事件金额，UI 不另算回收价。
// #115：页签为水果／材料（含旧杂物）／增强件；物品卡显示本轮收购清单提示并引导去旧货铺。
// #117：仓库物品另可低价兜售（基础价 60%，确认层同旧货铺），已装与箱内不可卖。

import type { FruitDef, GameState, ItemInstance, Order } from '../../domain';
import { fruitIcon, icon } from '../assets';
import { instanceVisual, knownItemVisual } from '../item-visual';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, fruitName, instanceEffectText, instanceLabel, itemName, kindName, money, qualityBadge, ratioText, SLOT_NAMES } from '../format';
import { fruitList, heldLegacyFruits, legacyFruits, mainFruits } from '../fruits';
import { buybackRow, refreshText } from './buyback';
import { orderTitle } from './shell';
import { pageArt } from '../page-art';

const byId = (a: ItemInstance, b: ItemInstance): number => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function activeOrders(s: GameState): Order[] {
  return s.orders.active.map((id) => s.orders.byId[id]).filter((o): o is Order => o !== undefined);
}

function needHints(s: GameState, match: (d: Order['demands'][number]) => boolean): string {
  const hints = activeOrders(s).flatMap((o) => o.demands.filter(match).map((d) => `${orderTitle(o, s)} 需要 ${d.qty}`));
  return hints.length === 0 ? '' : `<p class="need">${icon('order')}${hints.map(esc).join('；')}</p>`;
}

/** 仓库中的旧杂物与材料，按品种分组（获得顺序）；箱内与已安装不计。 */
export function materialGroups(s: GameState): Array<{ defId: string; ids: string[]; quality: string; kind: ItemInstance['kind'] }> {
  const groups = new Map<string, { defId: string; ids: string[]; quality: string; kind: ItemInstance['kind'] }>();
  for (const it of Object.values(s.inventory.items).filter((i) => (i.kind === 'junk' || i.kind === 'material') && i.location === 'warehouse').sort(byId)) {
    const g = groups.get(it.defId) ?? { defId: it.defId, ids: [], quality: it.quality, kind: it.kind };
    g.ids.push(it.id);
    groups.set(it.defId, g);
  }
  return [...groups.values()];
}

/** 本轮收购清单提示（#115）：上榜时报价更高，出售去旧货铺“杂货收购”。 */
function buybackHint(ctx: Ctx, s: GameState, defId: string): string {
  const row = buybackRow(s, defId);
  if (s.shop === null) return '';
  if (row === null) {
    return `<p class="muted" data-testid="inv-buyback-${esc(defId)}">本轮收购清单没有；${esc(refreshText(ctx, s))}</p>`;
  }
  return `<p class="buyback-hint" data-testid="inv-buyback-${esc(defId)}">${icon('recycle')}老板本轮收：<b class="num">${money(row.unitPrice, ctx.scale)}</b> 币／件（${esc(ratioText(row.factor))}），还收 <b class="num">${row.remaining}</b> 件</p>`;
}

const GO_BUYBACK = '<button type="button" data-action="go-buyback">去旧货铺收购</button>';
const lowPriceButton = (ctx: Ctx, defId: string): string =>
  ctx.config.lowPriceSale === null ? '' : `<button type="button" data-action="lowprice-sell" data-arg="${esc(defId)}">低价兜售</button>`;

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

function materialsTab(ctx: Ctx, s: GameState, selected?: string): string {
  const groups = materialGroups(s).filter(g => selected === undefined || g.defId === selected);
  if (groups.length === 0) return '<p class="empty">尚无材料。材料来自箱子，可按旧货铺本轮收购清单出售或低价兜售；旧杂物也可交已有回收单。</p>';
  return `<div class="card-grid three">${groups
    .map((g) => `<article class="inv-card junk-box" data-key="mat-${g.defId}" data-testid="mat-${g.defId}">
        <header>${knownItemVisual(g.defId, g.quality, g.kind)}<h3>${esc(itemName(ctx.config, g.defId))}</h3><span class="num big">${g.ids.length}</span><span class="unit">件</span></header>
        <p>${qualityBadge(g.quality)} · ${esc(kindName(g.kind))}</p>
        ${needHints(s, (d) => d.kind === 'item' && d.defId === g.defId)}
        ${buybackHint(ctx, s, g.defId)}
        <div class="card-actions">${GO_BUYBACK}${lowPriceButton(ctx, g.defId)}</div></article>`)
    .join('')}</div>`;
}

function componentsTab(ctx: Ctx, s: GameState, selected?: string): string {
  const comps = Object.values(s.inventory.items).filter((i) => i.kind === 'component' && i.location !== 'box' && (selected === undefined || i.id === selected)).sort(byId);
  if (comps.length === 0) return '<p class="empty">尚无增强件，可从箱子随机获得。</p>';
  const slots = SLOT_NAMES(ctx.config);
  return `<div class="card-grid three">${comps
    .map((it) => {
      const where = it.location === 'installed' ? `已安装于${slots[it.slot ?? ''] ?? it.slot}` : '在仓库';
      const upgraded = (it.upgrade?.level ?? 1) > 1;
      return `<article class="inv-card component-shelf" data-key="${it.id}" data-testid="comp-${it.id}">
        <header>${instanceVisual(it)}<h3>${esc(instanceLabel(ctx.config, it))}</h3></header>
        <p>${qualityBadge(it.quality)} · ${esc(where)}</p>
        <ul class="effects">${instanceEffectText(ctx.config, it).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        ${upgraded ? '<p class="muted" data-testid="comp-loss">已升级：售出时升级材料不返还，等级随物品消失。</p>' : ''}
        ${it.location === 'installed' ? '' : buybackHint(ctx, s, it.defId)}
        <div class="card-actions">
          ${it.location === 'installed' ? '<span class="reason">已安装增强件需先卸下才能出售</span><button type="button" data-action="nav" data-arg="workshop">去改装卸下</button>' : `<button type="button" data-action="ws-pick" data-arg="${it.id}">去安装</button>${GO_BUYBACK}${lowPriceButton(ctx, it.defId)}`}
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
    `<button type="button" role="tab" data-action="inv-tab" data-arg="${id}" aria-selected="${tab === id}">${pageArt(`inventory-tab-${id === 'fruits' ? 'fruit' : id === 'materials' ? 'junk' : 'component'}`, 'inventory-tab-art')}<span>${label}</span></button>`;
  const choices = tab === 'fruits' ? [...mainFruits(ctx.config), ...heldLegacyFruits(ctx.config, s)].map(f => ({ id: f.id, label: fruitName(f.id), count: s.inventory.fruits[f.id] ?? 0, art: fruitIcon(f.id, fruitName(f.id)) }))
    : tab === 'materials' ? materialGroups(s).map(g => ({ id: g.defId, label: itemName(ctx.config, g.defId), count: g.ids.length, art: knownItemVisual(g.defId, g.quality, g.kind) }))
    : Object.values(s.inventory.items).filter(i => i.kind === 'component' && i.location !== 'box').sort(byId).map(i => ({ id: i.id, label: instanceLabel(ctx.config, i), count: 1, art: instanceVisual(i) }));
  const selected = choices.find(c => c.id === ctx.ui.invSelected)?.id ?? choices[0]?.id;
  const fruit = ctx.config.fruits.find(f => f.id === selected);
  const body = tab === 'fruits' ? (fruit ? fruitCard(ctx, s, fruit) : fruitsTab(ctx, s)) : tab === 'materials' ? materialsTab(ctx, s, selected) : componentsTab(ctx, s, selected);
  const historyNote = tab === 'materials' ? '<p class="inv-legacy" data-testid="inv-legacy-materials">材料分类包含旧杂物；历史库存保留，可选择物品查看收购或低价兜售。</p>' : tab === 'fruits' && legacyFruits(ctx.config).length > 0 ? `<p class="inv-legacy" data-testid="inv-legacy-fruits">${esc(fruitList(legacyFruits(ctx.config).map(f => f.id)))}已不再由开奖产出；旧库存与尾数保留原价，可散卖或结算尾数。</p>` : '';
  return `<div class="ledger inventory-ledger" data-testid="inventory-ledger">
    ${pageArt('inventory-frame-clean', 'page-backdrop inventory-frame-art')}
    <div class="page-head"><h1 tabindex="-1">库存</h1><div class="page-head-actions"><button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    <details class="inventory-notes"><summary>${pageArt('inventory-taskbar', 'inventory-task-art')}<span>库存说明${inBox > 0 ? ` · 箱内 ${inBox} 件待入库` : ''}</span></summary><p class="pool-line">首阶段无仓库容量上限${inBox > 0 ? ` · 箱内 ${inBox} 件待整箱入库` : ''}。订单需求只是提示，不锁定库存。材料与增强件可按旧货铺本轮收购清单出售，或随时按基础价 60% 低价兜售。</p></details>
    <div class="tabs" role="tablist" aria-label="库存分类">${tabBtn('fruits', '水果')}${tabBtn('materials', '材料')}${tabBtn('components', '增强件')}</div>
    <div role="tabpanel" class="inventory-workspace"><div class="inventory-list">${pageArt('inventory-paper', 'panel-art')}<div class="inventory-choices">${choices.map(c => `<button type="button" data-action="inv-select" data-arg="${esc(c.id)}" aria-pressed="${c.id === selected}">${c.art}<b>${esc(c.label)}</b><span>${c.count}</span></button>`).join('') || '<p>当前分类暂无物品</p>'}</div></div><section class="inventory-detail" aria-label="选中物品详情">${pageArt('inventory-detail', 'panel-art')}${body}${historyNote}</section></div>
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
