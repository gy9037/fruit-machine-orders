// 旧货铺“低价兜售”（#117，DR-012 原生呈现）：仓库中的材料、旧杂物与未安装增强件按基础价 60% 即收，
// 不看本轮收购清单、不占额度。单价只读领域 lowPriceQuote，成交额来自 SellLowPrice 试算，UI 不另算。最终美术另行接入。

import type { GameState, ItemInstance } from '../../domain';
import { lowPriceQuote } from '../../domain';
import { icon } from '../assets';
import { pageArt } from '../page-art';
import { knownItemVisual } from '../item-visual';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, itemName, kindName, money, qualityBadge } from '../format';
import { buybackRow, saleItemVisuals, saleLossNote, sellableIds } from './buyback';
import { repairSaleNote, renderRepairCustody } from './first-repair';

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

function rowHtml(ctx: Ctx, s: GameState, g: ReturnType<typeof lowPriceGroups>[number]): string {
  const quote = lowPriceQuote(ctx.config, g.defId);
  const t = trial(ctx, { type: 'SellLowPrice', itemIds: sellableIds(s, g.defId).slice(0, 1) });
  return `<li class="buyback-row lowprice-row" data-key="lp-${esc(g.defId)}" data-testid="lowprice-${esc(g.defId)}">
      <div class="bb-name">${knownItemVisual(g.defId, g.quality, g.kind, 36)}<b>${esc(itemName(ctx.config, g.defId))}</b>${qualityBadge(g.quality)}<span class="muted">${esc(kindName(g.kind))}</span></div>
      <dl class="bb-facts">
        <div><dt>基础价</dt><dd><span class="num" data-testid="lp-base">${quote ? money(quote.basePrice, ctx.scale) : '—'}</span> 币</dd></div>
        <div><dt>兜售价</dt><dd><b class="num" data-testid="lp-price">${quote ? money(quote.unitPrice, ctx.scale) : '—'}</b> 币</dd></div>
        <div><dt>持有</dt><dd><b class="num" data-testid="lp-held">${g.held}</b> 件</dd></div>
      </dl>
      ${buybackCompare(ctx, s, g.defId)}
      <div class="card-actions"><button type="button" data-action="lowprice-sell" data-arg="${esc(g.defId)}"${t.ok ? '' : ' disabled'}>${icon('recycle')}低价兜售</button>
      ${t.ok ? '' : `<span class="reason">${esc(t.reason)}</span>`}</div></li>`;
}

export function renderShopLowPrice(ctx: Ctx): string {
  const s = ctx.state;
  const head = `<div class="page-head"><h1 tabindex="-1">低价兜售</h1><div class="page-head-actions">
      <button type="button" data-action="shop-view" data-arg="home" data-testid="back-shop-home">返回老板</button>
      <button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>`;
  if (s === null) return `<div class="shop-buyback" data-testid="shop-lowprice-page">${head}<p>进度未加载</p></div>`;
  if (ctx.config.lowPriceSale === null) {
    return `<div class="shop-buyback" data-testid="shop-lowprice-page">${head}<p class="empty">当前配置没有低价兜售。</p></div>`;
  }
  const groups = lowPriceGroups(s);
  return `<div class="shop-buyback" data-testid="shop-lowprice-page">${pageArt('shop-clean', 'page-backdrop')}${head}
    ${renderRepairCustody(ctx)}
    <details class="trade-notes"><summary>基础价60% · 不占收购额度 · 查看说明</summary><p class="muted">老板随时收仓库里的材料、旧杂物和未安装的增强件，按基础价的 60% 当场付钱；不看本轮收购清单，也不占收购额度。上榜时“杂货收购”出价更高。已安装的增强件先卸下，箱内物品整箱入库后才能卖；水果与尾数仍在库存页散卖。</p></details>
    ${groups.length === 0 ? '<p class="empty" data-testid="lowprice-empty">仓库里没有可兜售的物品。</p>' : `<ul class="buyback-list" data-testid="lowprice-list">${groups.map((g) => rowHtml(ctx, s, g)).join('')}</ul>`}
  </div>`;
}

/** 低价兜售确认层：数量选择＋基础价、60% 单价与试算成交额。 */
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
