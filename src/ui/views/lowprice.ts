// 杂货铺“物品回收”（#117，DR-012）原生呈现：#139 Page2 借 L04c 构图，标题/说明改为低价规则。
// 仓库中的材料、旧杂物与未安装增强件按基础价 60% 即收，不看本轮收购清单、不占额度、不叠回收修正。
// 单价只读领域 lowPriceQuote，成交额来自 SellLowPrice 试算，UI 不另算。干净层未交，仍列 MISSING-ART-SHOP-REQUEST.md。

import type { GameState, ItemInstance } from '../../domain';
import { lowPriceQuote } from '../../domain';
import { icon } from '../assets';
import { pageArt } from '../page-art';
import { knownItemVisual } from '../item-visual';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, itemName, kindName, money, qualityBadge } from '../format';
import { buybackRow, ledgerShell, saleItemVisuals, saleLossNote, sellableIds } from './buyback';
import { repairSaleNote } from './first-repair';
import { SHOP_LAYOUT, shopPx } from '../shop-art';

const byId = (a: ItemInstance, b: ItemInstance): number => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 仓库中可兜售的品种（按最早获得的实例排序）；箱内与已安装不计。 */
export function lowPriceGroups(s: GameState): Array<{ defId: string; kind: ItemInstance['kind']; quality: string; held: number }> {
  const groups = new Map<string, { defId: string; kind: ItemInstance['kind']; quality: string; held: number }>();
  for (const it of Object.values(s.inventory.items).filter((i) => i.location === 'warehouse').sort(byId)) {
    const g = groups.get(it.defId) ?? { defId: it.defId, kind: it.kind, quality: it.quality, held: 0 };
    groups.set(it.defId, { ...g, held: g.held + 1 });
  }
  return [...groups.values()];
}

/** 确认层选择的数量：至少 1，不超过仓库持有数（为 0 时仍为 1，由试算给出拒绝原因）。 */
export function lowPriceQty(s: GameState, defId: string, want: number): number {
  return Math.min(Math.max(1, want), Math.max(1, sellableIds(s, defId).length));
}

/** 同品种本轮收购报价更高时提示（只读本轮清单，不影响兜售成交）。 */
function buybackCompare(ctx: Ctx, s: GameState, defId: string): string {
  const row = buybackRow(s, defId);
  if (row === null || row.remaining === 0) return '';
  return `<p class="buyback-hint" data-testid="lp-buyback-${esc(defId)}">${icon('recycle')}本轮杂货收购出 <b class="num">${money(row.unitPrice, ctx.scale)}</b> 币／件，还收 <b class="num">${row.remaining}</b> 件</p>`;
}

function reasonOf(ctx: Ctx, s: GameState, g: { defId: string }): string {
  const t = trial(ctx, { type: 'SellLowPrice', itemIds: sellableIds(s, g.defId).slice(0, 1) });
  return t.ok ? '' : t.reason;
}

function rowHtml(ctx: Ctx, s: GameState, g: ReturnType<typeof lowPriceGroups>[number], selected: boolean): string {
  const quote = lowPriceQuote(ctx.config, g.defId);
  const t = trial(ctx, { type: 'SellLowPrice', itemIds: sellableIds(s, g.defId).slice(0, 1) });
  return `<li class="buyback-row lowprice-row${selected ? ' is-selected' : ''}" data-key="lp-${esc(g.defId)}" data-testid="lowprice-${esc(g.defId)}">
      <div class="bb-action"><button type="button" class="shop-sell-mini" data-action="lowprice-sell" data-arg="${esc(g.defId)}"${t.ok ? '' : ' disabled'}>${icon('recycle')}物品回收</button>
      ${t.ok ? '' : `<span class="bb-reason">${esc(t.reason)}</span>`}</div>
      <button type="button" class="bb-select" data-action="shop-select" data-arg="${esc(g.defId)}" aria-pressed="${selected}" aria-label="查看 ${esc(itemName(ctx.config, g.defId))} 的兜售详情">
        <span class="bb-thumb">${knownItemVisual(g.defId, g.quality, g.kind, 62)}</span>
        <span class="bb-main">
          <span class="bb-name"><b>${esc(itemName(ctx.config, g.defId))}</b>${qualityBadge(g.quality)}<span class="bb-kind">${esc(kindName(g.kind))}</span></span>
          <span class="bb-facts">
            <span><i>基础价</i><b class="num" data-testid="lp-base">${quote ? money(quote.basePrice, ctx.scale) : '—'}</b> 币</span>
            <span><i>兜售价</i><b class="num" data-testid="lp-price">${quote ? money(quote.unitPrice, ctx.scale) : '—'}</b> 币</span>
            <span><i>持有</i><b class="num" data-testid="lp-held">${g.held}</b> 件</span>
          </span>
          ${buybackCompare(ctx, s, g.defId)}
        </span>
      </button></li>`;
}

function selectedGroup(ctx: Ctx, s: GameState): ReturnType<typeof lowPriceGroups>[number] | null {
  const groups = lowPriceGroups(s);
  if (ctx.ui.shopSelected !== null) {
    const chosen = groups.find((g) => g.defId === ctx.ui.shopSelected);
    if (chosen !== undefined) return chosen;
  }
  return groups[0] ?? null;
}

function qtyStepper(ctx: Ctx, defId: string, qty: number, cap: number): string {
  return `<div class="shop-qty">
    <button type="button" class="shop-step" data-action="shop-qty" data-arg="dec" data-def="${esc(defId)}" data-testid="shop-qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num" data-testid="shop-lowprice-qty">${qty}</output>
    <button type="button" class="shop-step" data-action="shop-qty" data-arg="inc" data-def="${esc(defId)}" data-testid="shop-qty-inc" aria-label="增加数量"${qty >= cap ? ' disabled' : ''}>+</button>
  </div>`;
}

function detailHtml(ctx: Ctx, s: GameState, g: ReturnType<typeof lowPriceGroups>[number] | null): string {
  if (g === null) {
    return `<p class="shop-detail-empty" data-testid="shop-detail-empty">仓库里没有可兜售的物品。</p>`;
  }
  const held = sellableIds(s, g.defId).length;
  const qty = lowPriceQty(s, g.defId, ctx.ui.shopQty);
  const quote = lowPriceQuote(ctx.config, g.defId);
  const t = trial(ctx, { type: 'SellLowPrice', itemIds: sellableIds(s, g.defId).slice(0, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'LowPriceSold')?.amount ?? 0) : null;
  const orderUse = s.orders.active.some((id) => s.orders.byId[id]?.demands.some((d) => d.kind === 'item' && d.defId === g.defId));
  const loss = saleLossNote(ctx, s, sellableIds(s, g.defId).slice(0, qty));
  const repair = repairSaleNote(ctx, sellableIds(s, g.defId).slice(0, qty), quote?.unitPrice ?? null);
  const reason = held === 0 ? '仓库里没有这件，不能卖' : !t.ok ? t.reason : '';
  return `<div class="shop-detail-inner" data-testid="shop-detail" data-def="${esc(g.defId)}">
    <h2 class="shop-detail-title" style="${shopPx(SHOP_LAYOUT.detailTitle)}">${esc(itemName(ctx.config, g.defId))}${qualityBadge(g.quality)}</h2>
    <div class="shop-detail-art" style="${shopPx(SHOP_LAYOUT.detailArt)}">${knownItemVisual(g.defId, g.quality, g.kind, 118)}</div>
    <dl class="shop-detail-facts" style="${shopPx(SHOP_LAYOUT.detailFacts)}">
      <div><dt>可售</dt><dd><b class="num">${held}</b> 件</dd></div>
      <div><dt>基础价</dt><dd><b class="num" data-testid="shop-lowprice-base">${quote ? money(quote.basePrice, ctx.scale) : '—'}</b> 币</dd></div>
      <div><dt>兜售价 · 60%</dt><dd><b class="num" data-testid="shop-lowprice-unit">${quote ? money(quote.unitPrice, ctx.scale) : '—'}</b> 币／件</dd></div>
    </dl>
    <p class="shop-qty-label" style="${shopPx(SHOP_LAYOUT.detailQtyLabel)}">出售数量</p>
    <div class="shop-qty-hold" style="${shopPx([SHOP_LAYOUT.detailQtyMinus[0], SHOP_LAYOUT.detailQtyMinus[1], SHOP_LAYOUT.detailQtyPlus[0] + SHOP_LAYOUT.detailQtyPlus[2] - SHOP_LAYOUT.detailQtyMinus[0], SHOP_LAYOUT.detailQtyMinus[3]])}">${qtyStepper(ctx, g.defId, qty, held)}</div>
    <p class="shop-estimate" style="${shopPx(SHOP_LAYOUT.detailEstimate)}">预计获得 <b class="num" data-testid="shop-lowprice-quote">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币</p>
    <div class="shop-detail-notes" style="${shopPx(SHOP_LAYOUT.detailNotes)}">
      ${buybackCompare(ctx, s, g.defId)}
      ${orderUse ? `<p class="shop-warn">${icon('info')}履约中订单需要这种物品，卖出后可能交不齐（仍可继续）</p>` : ''}
      ${repair}${loss}
    </div>
    ${reason === '' ? '' : `<p class="shop-detail-reason" style="${shopPx(SHOP_LAYOUT.detailReason)}" data-testid="shop-detail-reason">${esc(reason)}</p>`}
    <button type="button" class="shop-sell" style="${shopPx(SHOP_LAYOUT.detailSell)}" data-action="shop-detail-sell" data-arg="${esc(g.defId)}"${t.ok ? '' : ' disabled'}>
      ${pageArt('L04c-sell-button', 'shop-sell-art')}<span>物品回收</span></button>
  </div>`;
}

export function renderShopLowPrice(ctx: Ctx): string {
  const s = ctx.state;
  const title = '物品回收';
  const bottom = '基础价 60% · 不占收购额度、不叠回收 · 仅仓库物品；水果与尾数回库存 · 已安装件先卸下';
  if (s === null) {
    return ledgerShell(ctx, null, { view: 'lowprice', title, inner: `<p class="shop-list-empty">进度未加载</p>`, bottom, pageTestId: 'shop-lowprice-page' });
  }
  if (ctx.config.lowPriceSale === null) {
    return ledgerShell(ctx, s, { view: 'lowprice', title, inner: `<p class="shop-list-empty" style="${shopPx(SHOP_LAYOUT.ledgerList)}">当前配置没有物品回收。</p>`, bottom, pageTestId: 'shop-lowprice-page' });
  }
  const groups = lowPriceGroups(s);
  const selected = selectedGroup(ctx, s);
  const inner = `<div class="shop-round" style="${shopPx(SHOP_LAYOUT.ledgerRound)}" data-testid="lowprice-round">
      <b>基础价 60% · 不占收购额度</b>
      <span>仓库 ${groups.length} 种 ${groups.reduce((a, g) => a + g.held, 0)} 件 · 随时成交，不看本轮清单</span>
    </div>
    <div class="shop-list" data-testid="lowprice-list-wrap">
      <span class="shop-paper-hold" style="${shopPx(SHOP_LAYOUT.ledgerList)}" aria-hidden="true">${pageArt('L04c-paper-tile', 'shop-paper-tile')}</span>
      ${groups.length === 0 ? '<p class="shop-list-empty" data-testid="lowprice-empty">仓库里没有可兜售的物品。</p>' : `<ul class="buyback-list shop-list-scroll" data-testid="lowprice-list">${groups.map((g) => rowHtml(ctx, s, g, selected?.defId === g.defId)).join('')}</ul>`}
    </div>
    <div class="shop-detail" data-testid="shop-lowprice-detail">
      <span class="shop-paper-hold" style="${shopPx(SHOP_LAYOUT.ledgerDetailPaper)}" aria-hidden="true">${pageArt('L04c-paper-tile', 'shop-paper-tile')}</span>
      ${detailHtml(ctx, s, selected)}
    </div>
    <p class="shop-fine sr">不占也不补周期额度；不叠加回收修正；上榜时“杂货收购”出价更高。</p>`;
  return ledgerShell(ctx, s, { view: 'lowprice', title, inner, bottom, pageTestId: 'shop-lowprice-page' });
}

/** 物品回收确认层：数量选择＋基础价、60% 单价与试算成交额。 */
export function lowPriceSellBody(ctx: Ctx, defId: string): string {
  const s = ctx.state;
  if (s === null) return '';
  const held = sellableIds(s, defId).length;
  const qty = lowPriceQty(s, defId, ctx.ui.qty);
  const quote = lowPriceQuote(ctx.config, defId);
  const t = trial(ctx, { type: 'SellLowPrice', itemIds: sellableIds(s, defId).slice(0, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'LowPriceSold')?.amount ?? 0) : null;
  const orderUse = s.orders.active.some((id) => s.orders.byId[id]?.demands.some((d) => d.kind === 'item' && d.defId === defId));
  return `<div class="qty-row"><button type="button" class="step" data-action="qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num big" data-testid="lowprice-qty">${qty}</output>
    <button type="button" class="step" data-action="qty-inc" aria-label="增加数量"${qty >= held ? ' disabled' : ''}>+</button><span>／仓库持有 ${held} 件</span></div>
    <p>基础价 <span class="num" data-testid="lowprice-base">${quote ? money(quote.basePrice, ctx.scale) : '—'}</span> 币 × 60% = <b class="num" data-testid="lowprice-unit">${quote ? money(quote.unitPrice, ctx.scale) : '—'}</b> 币／件</p>
    <p>卖出 ${esc(itemName(ctx.config, defId))} <b class="num">${qty}</b> 件 → 获得 <b class="num" data-testid="lowprice-quote">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币。成交后物品离开仓库。</p>
    ${buybackCompare(ctx, s, defId)}
    ${orderUse ? `<p class="reason">${icon('info')}履约中订单需要这种物品，卖出后可能交不齐（仍可继续）</p>` : ''}
    ${saleItemVisuals(ctx, s, sellableIds(s, defId).slice(0, qty))}
    ${saleLossNote(ctx, s, sellableIds(s, defId).slice(0, qty))}
    ${repairSaleNote(ctx, sellableIds(s, defId).slice(0, qty), quote?.unitPrice ?? null)}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}
