// 杂货铺“周期收购”（#115，L04c）与“低价兜售”（#117，DR-012）的原生呈现；R28 按 R18-UI-05 分开口径。
// #139 R7：L04c-buyback-clean 干净层作整页底，右账本的标题板/收购行/详情卡/成交键换正式净件；
// 只读真实 state.shop 本轮 12 行；报价、额度与成交均来自 SellBuyback 试算，UI 不另算价格。
// 刷新倒计时按有效经营时间，离线、搜箱入场与逐件揭晓时暂停。

import type { BuybackRow, GameState, ItemInstance } from '../../domain';
import { buybackRemainingMs } from '../../domain';
import { icon } from '../assets';
import { pageArt } from '../page-art';
import { itemVisualWithRecycler, knownVisualWithRecycler } from '../recycler-art';
import { available, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { QUALITY_LABELS, duration, esc, instanceLabel, itemName, kindName, money, ratioText, upgradeLabel } from '../format';
import { orderTitle } from './shell';
import { repairSaleNote, renderRepairCustody } from './first-repair';
import { SHOP_LAYOUT, shopPx } from '../shop-art';
import { hudWallet } from '../hud';

const byId = (a: ItemInstance, b: ItemInstance): number => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 强化等级（#120）：未升级与旧版为 1；非组件为 0。只用于出售顺序。 */
const levelOf = (it: ItemInstance): number => it.upgrade?.level ?? 0;

/** 教学旧马达是本次修理的运转件，任何出售入口都不应把它当成可售库存。 */
export function isTutorialDriveItem(s: GameState, itemId: string): boolean {
  const f = s.firstRepair;
  if (f.mode !== 'required' || f.version !== 2 || f.parts.drive.origin?.itemId !== itemId) return false;
  return s.inventory.items[itemId]?.location === 'warehouse';
}

/** 品种级判断：仅当仓库里同品种只剩教学旧马达时才从收购清单/低价列表整行隐藏；同名普通件不受影响。 */
export function isTutorialDriveDef(s: GameState, defId: string): boolean {
  const f = s.firstRepair;
  if (f.mode !== 'required' || f.version !== 2 || f.parts.drive.origin?.defId !== defId) return false;
  const originId = f.parts.drive.origin.itemId;
  if (s.inventory.items[originId]?.location !== 'warehouse') return false;
  return !Object.values(s.inventory.items).some((it) => it.id !== originId && it.defId === defId && it.location === 'warehouse');
}

/**
 * 仓库中某品种的实例；箱内与已安装的不计，它们不能出售。按等级从低到高、同级按获得顺序：
 * 按数量卖同一品种时先卖未升级的，避免误卖已投入材料的高等级件（#120）；确认层逐件写明将卖出的等级。
 */
export function sellableIds(s: GameState, defId: string): string[] {
  return Object.values(s.inventory.items)
    .filter((it) => it.defId === defId && it.location === 'warehouse' && !isTutorialDriveItem(s, it.id))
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
  return `<p class="reason" data-testid="sale-loss">${icon('info')}将卖出 ${esc(list)}：${upgraded.length > 0 ? '升级投入的材料不返还，售出后等级随物品消失，也没有修理机器那样的取回；' : ''}${legacy.length > 0 ? '旧版售出后不会再获得旧版效果；' : ''}售价只按物品基础价计（仍可继续）。</p>`;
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

/** 下一轮刷新文案：有效经营时间倒计时；暂停口径写在同屏读屏文本里。 */
export function refreshText(ctx: Ctx, s: GameState): string {
  const left = buybackRemainingMs(s, ctx.config);
  return left === null ? '' : `${duration(left)} 后换下一轮`;
}

/** 品质由底色、名称与类别标签共同表达；标签用品质色，不另加“Q3 蓝”文本。 */
export function kindBadge(qualityId: string, kind: ItemInstance['kind']): string {
  const q = QUALITY_LABELS[qualityId];
  return `<span class="quality bb-kind" data-quality="${esc(qualityId)}" title="品质 ${esc(q ? q.name : qualityId)}">${esc(kindName(kind))}<span class="sr"> · 品质 ${esc(q ? q.name : qualityId)}</span></span>`;
}

function reasonOf(ctx: Ctx, s: GameState, row: BuybackRow): string {
  const held = sellableIds(s, row.defId).length;
  if (row.remaining === 0) return '本轮额度已收满';
  if (held === 0) return '仓库里没有';
  const t = trial(ctx, { type: 'SellBuyback', round: s.shop?.round ?? 0, itemIds: sellableIds(s, row.defId).slice(0, 1) });
  return t.ok ? '' : t.reason;
}

function rowHtml(ctx: Ctx, s: GameState, row: BuybackRow, selected: boolean): string {
  const def = ctx.config.items.find((d) => d.id === row.defId);
  const held = sellableIds(s, row.defId).length;
  const sellable = Math.min(held, row.remaining);
  const t = held > 0 && row.remaining > 0 ? trial(ctx, { type: 'SellBuyback', round: s.shop?.round ?? 0, itemIds: sellableIds(s, row.defId).slice(0, 1) }) : null;
  const reason = reasonOf(ctx, s, row);
  const name = itemName(ctx.config, row.defId);
  const avail = row.remaining === 0 ? '本轮额度已收满' : held === 0 ? '暂不可售 · 未持有' : `可售 ${sellable} 件`;
  const availState = row.remaining === 0 ? 'quota' : held === 0 ? 'held' : 'ok';
  return `<li class="buyback-row${selected ? ' is-selected' : ''}" data-key="bb-${esc(row.defId)}" data-testid="buyback-${esc(row.defId)}"${def ? ` data-quality="${esc(def.qualityId)}"` : ''} data-sellable="${t?.ok ? '1' : '0'}" data-avail="${availState}">
      ${pageArt('L04c-buyback-row', 'bb-row-art')}
      <div class="bb-action"><button type="button" class="shop-sell-mini" data-action="buyback-sell" data-arg="${esc(row.defId)}"${t?.ok ? '' : ' disabled'} title="${esc(t?.ok ? '卖给老板' : reason || '暂不可售')}" aria-label="卖给老板：${esc(name)}"><span aria-hidden="true">卖</span><span class="sr">卖给老板</span></button></div>
      <button type="button" class="bb-select" data-action="shop-select" data-arg="${esc(row.defId)}" aria-pressed="${selected}" aria-label="查看 ${esc(name)} 的收购详情">
        <span class="bb-thumb">${def ? knownVisualWithRecycler(def.id, def.qualityId, def.kind, 112) : ''}</span>
        <span class="bb-main">
          <span class="bb-name"${def ? ` data-quality="${esc(def.qualityId)}"` : ''}><b>${esc(name)}</b>${def ? kindBadge(def.qualityId, def.kind) : ''}</span>
          <span class="bb-facts">
            <span class="bb-price"><i>收购价</i><b class="num" data-testid="bb-price">${money(row.unitPrice, ctx.scale)}</b> 币/件</span>
            <span class="bb-avail" data-testid="bb-sellable">${esc(avail)}</span>
          </span>
          <span class="bb-quota is-sr"><i>本轮还收</i><b class="num" data-testid="bb-remaining">${row.remaining}</b>/<span class="num" data-testid="bb-quota">${row.quota}</span> 件 · <i>仓库</i><b class="num" data-testid="bb-held">${held}</b> 件<span class="sr">系数 <span data-testid="bb-factor">${ratioText(row.factor)}</span></span></span>
        </span>
      </button>
      ${selected ? `<span class="bb-current" data-testid="bb-current">查看中</span>` : ''}</li>`;
}

/** 选中行：优先 UI 选择，否则第一行有货的，再否则首行；App 渲染后会把选中行滚入清单视窗。 */
function selectedRow(ctx: Ctx, s: GameState, rows: readonly BuybackRow[]): BuybackRow | null {
  if (ctx.ui.shopSelected !== null) {
    const chosen = rows.find((r) => r.defId === ctx.ui.shopSelected);
    if (chosen !== undefined) return chosen;
  }
  return rows.find((r) => sellableIds(s, r.defId).length > 0) ?? rows[0] ?? null;
}

function orderShortfall(ctx: Ctx, s: GameState, defId: string, qty: number): string[] {
  const left = sellableIds(s, defId).length - qty;
  return s.orders.active.flatMap((id) => {
    const o = s.orders.byId[id];
    if (o === undefined) return [];
    return o.demands.flatMap((d) => (d.kind === 'item' && d.defId === defId && left < d.qty ? [`出售后，${orderTitle(o, s)} 将缺 ${d.qty - left} 件`] : []));
  });
}

function qtyStepper(ctx: Ctx, defId: string, qty: number, cap: number): string {
  return `<div class="shop-qty">
    <button type="button" class="shop-step" data-action="shop-qty" data-arg="dec" data-def="${esc(defId)}" data-testid="shop-qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num" data-testid="shop-buyback-qty">${qty}</output>
    <button type="button" class="shop-step" data-action="shop-qty" data-arg="inc" data-def="${esc(defId)}" data-testid="shop-qty-inc" aria-label="增加数量"${qty >= cap ? ' disabled' : ''}>+</button>
  </div>`;
}

/** 右详情纸：选中品种的可售数、单价、本轮剩余、数量、预计到账与成交。 */
function detailHtml(ctx: Ctx, s: GameState, row: BuybackRow | null): string {
  if (row === null) {
    return `<p class="shop-detail-empty" data-testid="shop-detail-empty">本轮清单为空。</p>`;
  }
  const def = ctx.config.items.find((d) => d.id === row.defId);
  const held = sellableIds(s, row.defId).length;
  const qty = buybackQty(s, row.defId, ctx.ui.shopQty);
  const cap = Math.min(held, row.remaining);
  const t = trial(ctx, { type: 'SellBuyback', round: s.shop?.round ?? 0, itemIds: sellableIds(s, row.defId).slice(0, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'BuybackSold')?.amount ?? 0) : null;
  const short = orderShortfall(ctx, s, row.defId, qty);
  const loss = saleLossNote(ctx, s, sellableIds(s, row.defId).slice(0, qty));
  const repair = repairSaleNote(ctx, sellableIds(s, row.defId).slice(0, qty), row.unitPrice);
  const reason = row.remaining === 0 ? '本轮额度已收满，下一轮重新定额度' : held === 0 ? '仓库里没有这件，不能卖' : !t.ok ? t.reason : '';
  return `<div class="shop-detail-inner" data-testid="shop-detail" data-def="${esc(row.defId)}">
    <h2 class="shop-detail-title" style="${shopPx(SHOP_LAYOUT.detailTitle)}"${def ? ` data-quality="${esc(def.qualityId)}"` : ''}>${esc(itemName(ctx.config, row.defId))}${def ? kindBadge(def.qualityId, def.kind) : ''}</h2>
    <div class="shop-detail-art" style="${shopPx(SHOP_LAYOUT.detailArt)}">${def ? knownVisualWithRecycler(def.id, def.qualityId, def.kind, 126) : ''}</div>
    <dl class="shop-detail-facts" style="${shopPx(SHOP_LAYOUT.detailFacts)}">
      <div><dt>可售</dt><dd><b class="num" data-testid="shop-buyback-sellable">${cap}</b> 件</dd></div>
      <div><dt>收购单价</dt><dd><b class="num">${money(row.unitPrice, ctx.scale)}</b> 币</dd></div>
      <div><dt>本轮还收</dt><dd><b class="num">${row.remaining}</b>／${row.quota} 件</dd></div>
    </dl>
    <p class="shop-qty-label" style="${shopPx(SHOP_LAYOUT.detailQtyLabel)}">出售数量</p>
    <div class="shop-qty-hold" style="${shopPx([SHOP_LAYOUT.detailQtyMinus[0], SHOP_LAYOUT.detailQtyMinus[1], SHOP_LAYOUT.detailQtyPlus[0] + SHOP_LAYOUT.detailQtyPlus[2] - SHOP_LAYOUT.detailQtyMinus[0], SHOP_LAYOUT.detailQtyMinus[3]])}">${qtyStepper(ctx, row.defId, qty, cap)}</div>
    <p class="shop-estimate" style="${shopPx(SHOP_LAYOUT.detailEstimate)}">预计获得 <b class="num" data-testid="shop-buyback-quote">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币</p>
    <div class="shop-detail-notes" style="${shopPx(SHOP_LAYOUT.detailNotes)}">
      ${short.map((w) => `<p class="shop-warn">${icon('info')}${esc(w)}（仍可继续）</p>`).join('')}
      ${repair}${loss}
    </div>
    ${reason === '' ? '' : `<p class="shop-detail-reason" style="${shopPx(SHOP_LAYOUT.detailReason)}" data-testid="shop-detail-reason">${esc(reason)}</p>`}
    <button type="button" class="shop-sell" style="${shopPx(SHOP_LAYOUT.detailSell)}" data-action="shop-detail-sell" data-arg="${esc(row.defId)}"${t.ok ? '' : ' disabled'}>
      ${pageArt('L04c-sell-button-blank', 'shop-sell-art')}<span>出售给老板</span></button>
  </div>`;
}

/** 收购页的渠道说明：按实际配置写出未上榜／额度收满时还能怎么卖；旧 100% 常驻出售在目录版关闭。 */
export function channelNote(ctx: Ctx): string {
  const sale = ctx.config.lowPriceSale;
  if (sale === null) return '物品不设常驻回收；';
  const pct = (sale.ratio.num * 100) / sale.ratio.den;
  return `未上榜或额度已满的物品可回老板处“低价兜售”，按基础价 ${pct}% 随时成交、不占额度；没有原价常驻出售，也没有单独的物品回收页。`;
}

/** 收购/低价共用 L04c 舞台：标题、清单、详情、底部纸面由各页传入。 */
export function ledgerShell(ctx: Ctx, s: GameState | null, opts: { view: 'buyback' | 'lowprice'; title: string; inner: string; bottom: string; pageTestId: string }): string {
  const custody = renderRepairCustody(ctx);
  const funds = s === null ? '—' : money(available(s), ctx.scale);
  return `<div class="shop-ledger" data-testid="${opts.pageTestId}">
    <section class="shop-stage" data-testid="shop-stage" data-view="${opts.view}" aria-label="${esc(opts.title)}">
      ${pageArt('L04c-buyback-clean', 'shop-page-art')}
      <button type="button" class="shop-hit shop-hit-back" style="${shopPx(SHOP_LAYOUT.back)}" data-action="shop-view" data-arg="home" data-testid="back-shop-home" aria-label="返回店铺"><span class="shop-hit-label">← 返回店铺</span></button>
      <button type="button" class="shop-hit shop-hit-close" style="${shopPx(SHOP_LAYOUT.close)}" data-action="nav" data-arg="scene" aria-label="关闭杂货铺"><span class="shop-hit-label" aria-hidden="true">×</span></button>
      ${hudWallet(ctx, { style: shopPx([1190, 14, 260, 62]), testid: 'shop-ledger-wallet' })}
      <span class="shop-title-art" style="${shopPx(SHOP_LAYOUT.ledgerTitle)}" aria-hidden="true">${pageArt('L04c-title-blank', 'shop-title-cover')}</span>
      <h1 class="shop-title-live" style="${shopPx(SHOP_LAYOUT.ledgerTitleText)}" tabindex="-1">${esc(opts.title)}</h1>
      ${opts.inner}
      <div class="shop-bottom" style="${shopPx(SHOP_LAYOUT.ledgerBottom)}" data-testid="shop-bottom">
        <span class="shop-bottom-text"><b>可用 <span class="num">${funds}</span> 币</b>${s === null ? '' : ` · ${opts.bottom}`}</span>
        ${custody === '' ? '' : `<details class="shop-more shop-more-bottom"><summary>修理机器原件保管</summary><div class="shop-more-body">${custody}</div></details>`}
      </div>
    </section>
  </div>`;
}

export function renderShopBuyback(ctx: Ctx): string {
  const s = ctx.state;
  const title = '周期收购';
  const bottom = '仅收购清单内物品 · 已安装组件需先卸下 · 修理机器原件保管可随时取回';
  if (s === null) return ledgerShell(ctx, null, { view: 'buyback', title, inner: `<p class="shop-list-empty">进度未加载</p>`, bottom, pageTestId: 'shop-buyback-page' });
  const shop = s.shop;
  if (shop === null || ctx.config.shop === null) {
    return ledgerShell(ctx, s, { view: 'buyback', title, inner: `<p class="shop-list-empty" style="${shopPx(SHOP_LAYOUT.ledgerList)}">当前存档没有收购清单。</p>`, bottom, pageTestId: 'shop-buyback-page' });
  }
  const poolSize = (shop.pool === 'compat' ? ctx.config.shop.compatPool : ctx.config.shop.activePool).length;
  // 教学旧马达是修理原件，不该出现在收购清单里；普通同名件不受影响。
  const rows = shop.rows.filter((row) => !isTutorialDriveDef(s, row.defId));
  const selected = selectedRow(ctx, s, rows);
  const inner = `<div class="shop-round" style="${shopPx(SHOP_LAYOUT.ledgerRound)}" data-testid="buyback-round">
      <b>第 <span class="num">${shop.round}</span> 轮 · 本店收购清单</b>
      <span data-testid="buyback-refresh">有对应物品即可出售 · ${esc(refreshText(ctx, s))}</span>
      <span class="sr" data-testid="buyback-round-meta">本轮 ${rows.length} 种 · 只计正常经营时间，离线与搜箱时暂停</span>
    </div>
    <div class="shop-list" data-testid="shop-list">
      <ul class="buyback-list shop-list-scroll" data-testid="buyback-list">${rows.map((row) => rowHtml(ctx, s, row, selected?.defId === row.defId)).join('')}</ul>
    </div>
    <div class="shop-detail" data-testid="shop-buyback-detail">
      <span class="shop-paper-hold shop-detail-hold" style="${shopPx(SHOP_LAYOUT.ledgerDetailPaper)}" aria-hidden="true">${pageArt('L04c-buyback-detail-clean', 'shop-paper-tile')}</span>
      ${detailHtml(ctx, s, selected)}
    </div>
    <p class="shop-fine sr">本轮池 ${poolSize} 种${shop.pool === 'compat' ? '（含旧杂物）' : ''} · 单价 = 基础价 × 本轮系数 · 额度不结转。${channelNote(ctx)}</p>`;
  return ledgerShell(ctx, s, { view: 'buyback', title, inner, bottom, pageTestId: 'shop-buyback-page' });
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
    return item ? `<li data-key="sale-${esc(id)}">${itemVisualWithRecycler(item, 36)}<span>${esc(instanceLabel(ctx.config, item))} · ${esc(id)}</span></li>` : '';
  }).join('')}</ul>`;
}
