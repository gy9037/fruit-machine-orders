// 旧货铺“杂货收购”（#115，L04c 原生呈现）：只读真实 state.shop 本轮 12 行，报价、额度与成交均来自 SellBuyback 试算，
// UI 不另算价格。刷新倒计时按有效经营时间，离线、搜箱入场与逐件揭晓时暂停。最终美术另行接入。

import type { BuybackRow, GameState, ItemInstance } from '../../domain';
import { buybackRemainingMs } from '../../domain';
import { icon } from '../assets';
import { pageArt } from '../page-art';
import { instanceVisual, knownItemVisual } from '../item-visual';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, instanceLabel, itemName, kindName, money, qualityBadge, ratioText, upgradeLabel } from '../format';
import { orderTitle } from './shell';
import { repairSaleNote, renderRepairCustody } from './first-repair';

const byId = (a: ItemInstance, b: ItemInstance): number => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 强化等级（#120）：未升级与旧版为 1；非组件为 0。只用于出售顺序。 */
const levelOf = (it: ItemInstance): number => it.upgrade?.level ?? 0;

/**
 * 仓库中某品种的实例；箱内与已安装的不计，它们不能出售。按等级从低到高、同级按获得顺序：
 * 按数量卖同一品种时先卖未升级的，避免误卖已投入材料的高等级件（#120）；确认层逐件写明将卖出的等级。
 */
export function sellableIds(s: GameState, defId: string): string[] {
  return Object.values(s.inventory.items)
    .filter((it) => it.defId === defId && it.location === 'warehouse')
    .sort((a, b) => levelOf(a) - levelOf(b) || byId(a, b))
    .map((it) => it.id);
}

/**
 * 售出等级损失提示（#120）：本次将卖出的实例中有已升级或旧版组件时，逐项写出并说明升级材料不返还、等级随物品消失、
 * 旧版卖出后不能再获得。两个售卖渠道（收购／兜售）共用；只提示，不拦截。
 */
export function saleLossNote(ctx: Ctx, s: GameState, ids: readonly string[]): string {
  const items = ids.map((id) => s.inventory.items[id]).filter((it): it is ItemInstance => it !== undefined && it.upgrade !== null);
  const upgraded = items.filter((it) => (it.upgrade?.level ?? 1) > 1);
  const legacy = items.filter((it) => upgradeLabel(ctx.config, it) === '旧版');
  if (upgraded.length === 0 && legacy.length === 0) return '';
  const counts = new Map<string, number>();
  for (const it of [...upgraded, ...legacy]) counts.set(instanceLabel(ctx.config, it), (counts.get(instanceLabel(ctx.config, it)) ?? 0) + 1);
  const list = [...counts].map(([label, n]) => `${label} × ${n}`).join('、');
  return `<p class="reason" data-testid="sale-loss">${icon('info')}将卖出 ${esc(list)}：${upgraded.length > 0 ? '升级投入的材料不返还，售出后等级随物品消失，也没有首修式回购；' : ''}${legacy.length > 0 ? '旧版售出后不会再获得旧版效果；' : ''}售价只按物品基础价计（仍可继续）。</p>`;
}

/** 本轮该品种的收购行；不在清单为 null。 */
export function buybackRow(s: GameState, defId: string): BuybackRow | null {
  return s.shop?.rows.find((r) => r.defId === defId) ?? null;
}

/** 确认层选择的数量：至少 1，不超过持有数与剩余额度中较小者（为 0 时仍为 1，由试算给出拒绝原因）。 */
export function buybackQty(s: GameState, defId: string, want: number): number {
  const cap = Math.min(sellableIds(s, defId).length, buybackRow(s, defId)?.remaining ?? 0);
  return Math.min(Math.max(1, want), Math.max(1, cap));
}

/** 下一轮刷新文案：有效经营时间倒计时。 */
export function refreshText(ctx: Ctx, s: GameState): string {
  const left = buybackRemainingMs(s, ctx.config);
  return left === null ? '' : `${duration(left)} 后换下一轮（只计正常经营时间，离线与搜箱时暂停）`;
}

function rowHtml(ctx: Ctx, s: GameState, row: BuybackRow): string {
  const def = ctx.config.items.find((d) => d.id === row.defId);
  const held = sellableIds(s, row.defId).length;
  const name = itemName(ctx.config, row.defId);
  const t = held > 0 && row.remaining > 0 ? trial(ctx, { type: 'SellBuyback', round: s.shop?.round ?? 0, itemIds: sellableIds(s, row.defId).slice(0, 1) }) : null;
  const reason = row.remaining === 0 ? '本轮额度已收满' : held === 0 ? '仓库里没有' : t !== null && !t.ok ? t.reason : '';
  return `<li class="buyback-row" data-key="bb-${esc(row.defId)}" data-testid="buyback-${esc(row.defId)}">
      <div class="bb-name">${def ? knownItemVisual(def.id, def.qualityId, def.kind, 36) : ''}<b>${esc(name)}</b>${def ? qualityBadge(def.qualityId) : ''}<span class="muted">${esc(def ? kindName(def.kind) : '')}</span></div>
      <dl class="bb-facts">
        <div><dt>系数</dt><dd class="num" data-testid="bb-factor">${esc(ratioText(row.factor))}</dd></div>
        <div><dt>单价</dt><dd><b class="num" data-testid="bb-price">${money(row.unitPrice, ctx.scale)}</b> 币</dd></div>
        <div><dt>还收</dt><dd><b class="num" data-testid="bb-remaining">${row.remaining}</b>／${row.quota} 件</dd></div>
        <div><dt>持有</dt><dd><b class="num" data-testid="bb-held">${held}</b> 件</dd></div>
      </dl>
      <div class="card-actions"><button type="button" data-action="buyback-sell" data-arg="${esc(row.defId)}"${t?.ok ? '' : ' disabled'}>${icon('recycle')}卖给老板</button>
      ${reason ? `<span class="reason">${esc(reason)}</span>` : ''}</div></li>`;
}

/** 收购页的渠道说明：按实际配置写出未上榜／额度收满时还能怎么卖；旧 100% 常驻出售在目录版关闭。 */
function channelNote(ctx: Ctx): string {
  const sale = ctx.config.lowPriceSale;
  if (sale === null) return '物品不设常驻回收；';
  const pct = (sale.ratio.num * 100) / sale.ratio.den;
  return `未上榜或额度已满的物品可回老板处“低价兜售”，按基础价 ${pct}% 随时成交、不占额度；没有原价常驻出售。`;
}

export function renderShopBuyback(ctx: Ctx): string {
  const s = ctx.state;
  const head = `<div class="page-head"><h1 tabindex="-1">杂货收购</h1><div class="page-head-actions">
      <button type="button" data-action="shop-view" data-arg="home" data-testid="back-shop-home">返回老板</button>
      <button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>`;
  if (s === null) return `<div class="shop-buyback" data-testid="shop-buyback-page">${head}<p>进度未加载</p></div>`;
  const shop = s.shop;
  if (shop === null || ctx.config.shop === null) {
    return `<div class="shop-buyback" data-testid="shop-buyback-page">${head}<p class="empty">当前存档没有收购清单。</p></div>`;
  }
  const poolSize = (shop.pool === 'compat' ? ctx.config.shop.compatPool : ctx.config.shop.activePool).length;
  return `<div class="shop-buyback" data-testid="shop-buyback-page">${pageArt('shop-clean', 'page-backdrop')}${head}
    ${renderRepairCustody(ctx)}
    <p class="pool-line" data-testid="buyback-round">第 <b class="num">${shop.round}</b> 轮 · 本轮 ${shop.rows.length} 种 · <span data-testid="buyback-refresh">${esc(refreshText(ctx, s))}</span></p>
    <details class="trade-notes"><summary>本轮收购说明</summary><p class="muted">老板只按本轮清单收，单价 = 基础价 × 本轮系数；每种收满额度即止，下一轮重新定额度，剩余不结转。没有的品种也会上榜。${channelNote(ctx)}水果与尾数仍在库存页散卖。收购池 ${poolSize} 种${shop.pool === 'compat' ? '（含旧杂物）' : ''}。</p></details>
    <ul class="buyback-list" data-testid="buyback-list">${shop.rows.map((row) => rowHtml(ctx, s, row)).join('')}</ul>
  </div>`;
}

/** 卖给老板确认层：数量选择＋试算成交额；round 为打开时的轮次，刷新后试算会给出拒绝原因。 */
export function buybackSellBody(ctx: Ctx, defId: string, round: number): string {
  const s = ctx.state;
  if (s === null) return '';
  const row = buybackRow(s, defId);
  const held = sellableIds(s, defId).length;
  const qty = buybackQty(s, defId, ctx.ui.qty);
  const cap = Math.min(held, row?.remaining ?? 0);
  const t = trial(ctx, { type: 'SellBuyback', round, itemIds: sellableIds(s, defId).slice(0, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'BuybackSold')?.amount ?? 0) : null;
  // 按卖后剩余逐单写出缺口（与原物品出售确认层同口径）；只提示，不拦截。
  const left = held - qty;
  const warn = s.orders.active.flatMap((id) => {
    const o = s.orders.byId[id];
    if (o === undefined) return [];
    return o.demands.flatMap((d) => (d.kind === 'item' && d.defId === defId && left < d.qty ? [`出售后，${orderTitle(o, s)} 将缺 ${d.qty - left} 件`] : []));
  });
  return `<div class="qty-row"><button type="button" class="step" data-action="qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num big" data-testid="buyback-qty">${qty}</output>
    <button type="button" class="step" data-action="qty-inc" aria-label="增加数量"${qty >= cap ? ' disabled' : ''}>+</button><span>／持有 ${held} 件，本轮还收 ${row?.remaining ?? 0} 件</span></div>
    <p>卖出 ${esc(itemName(ctx.config, defId))} <b class="num">${qty}</b> 件 × ${row ? money(row.unitPrice, ctx.scale) : '—'} 币 → 获得 <b class="num" data-testid="buyback-quote">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币</p>
    ${warn.map((w) => `<p class="reason" data-testid="buyback-shortfall">${icon('info')}${esc(w)}（仍可继续）</p>`).join('')}
    ${saleItemVisuals(ctx, s, sellableIds(s, defId).slice(0, qty))}
    ${saleLossNote(ctx, s, sellableIds(s, defId).slice(0, qty))}
    ${repairSaleNote(ctx, sellableIds(s, defId).slice(0, qty), row?.unitPrice ?? null)}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

/** 与出售顺序共用同一组真实实例；目录行不猜等级，确认层逐件显示。 */
export function saleItemVisuals(ctx: Ctx, s: GameState, ids: readonly string[]): string {
  return `<ul class="sale-items">${ids.map(id => {
    const item = s.inventory.items[id];
    return item ? `<li data-key="sale-${esc(id)}">${instanceVisual(item, 36)}<span>${esc(instanceLabel(ctx.config, item))} · ${esc(id)}</span></li>` : '';
  }).join('')}</ul>`;
}
