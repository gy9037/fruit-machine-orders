// 库存与普通回收（03-ui-ux.md §6）。水果报价来自对 SellFruit／SellRemainder 的试算事件金额，UI 不另算回收价。
// #115：页签为水果／材料（含旧杂物）／增强件；物品卡显示本轮收购清单提示并引导去杂货铺。
// #117：仓库物品另可物品回收（基础价 60%，确认层同杂货铺），已装与箱内不可卖。
// #139 L03：整页 1586×992 设计舞台。左环境、账本框、标题、任务条、三页签、列表纸、详情纸、出售/确认/空态
// 均回到设计坐标；实时文字与命中区由 DOM 覆盖，不再裁切整页派生件。设计里的 8 果和样例数值不使用。

import type { FruitDef, GameState, ItemInstance, Order } from '../../domain';
import { assetUrl, fruitIcon, icon } from '../assets';
import { instanceVisual, knownItemVisual } from '../item-visual';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, fruitName, instanceEffectText, instanceLabel, itemDef, itemName, kindName, money, qualityBadge, ratioText, SLOT_NAMES } from '../format';
import { fruitList, heldLegacyFruits, legacyFruits, mainFruits } from '../fruits';
import { buybackRow, refreshText } from './buyback';
import { orderTitle } from './shell';
import { pageArt } from '../page-art';
import { hudWallet } from '../hud';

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

/** 本轮收购清单提示（#115）：上榜时报价更高，出售去杂货铺“杂货收购”。 */
function buybackHint(ctx: Ctx, s: GameState, defId: string): string {
  const row = buybackRow(s, defId);
  if (s.shop === null) return '';
  if (row === null) {
    return `<p class="muted" data-testid="inv-buyback-${esc(defId)}">本轮收购清单没有；${esc(refreshText(ctx, s))}</p>`;
  }
  return `<p class="buyback-hint" data-testid="inv-buyback-${esc(defId)}">${icon('recycle')}老板本轮收：<b class="num">${money(row.unitPrice, ctx.scale)}</b> 币／件（${esc(ratioText(row.factor))}），还收 <b class="num">${row.remaining}</b> 件</p>`;
}

const at = (x: number, y: number, w: number, h: number): string => `--x:${x};--y:${y};--w:${w};--h:${h}`;
const GO_BUYBACK = '<button type="button" class="inv-act inv-act-alt" data-action="go-buyback"><span>去杂货铺收购</span></button>';
const GO_BUYBACK_GO = '<button type="button" class="inv-act inv-act-go" data-action="go-buyback"><span>去杂货铺收购</span></button>';
const lowPriceButton = (ctx: Ctx, defId: string): string =>
  ctx.config.lowPriceSale === null
    ? '<button type="button" class="inv-act inv-act-alt" disabled title="当前配置未开放物品回收"><span>物品回收不可用</span></button>'
    : `<button type="button" class="inv-act inv-act-alt" data-action="lowprice-sell" data-arg="${esc(defId)}"><span>物品回收</span></button>`;

/** 页签：真实命中区在原坐标；选中态用同槽位绿面，未选中用同槽位米纸面（都由 L03 净件派生）。 */
function tabBtn(tab: Ctx['ui']['invTab'], id: Ctx['ui']['invTab'], label: string, box: readonly [number, number, number, number], ico: string | null, icoX: number, labX: number): string {
  const on = tab === id;
  const key = id === 'fruits' ? 'fruit' : id === 'materials' ? 'junk' : 'comp';
  const face = pageArt(on ? 'inventory-tab-active' : `inventory-tab-paper-${key}`, 'inv-tab-face');
  const icoHtml = ico === null ? '' : `<img class="inv-tab-ico" src="${esc(ico)}" alt="" aria-hidden="true" draggable="false">`;
  return `<button type="button" role="tab" class="at inv-tab${on ? ' is-on' : ''}" style="${at(...box)};--ico-x:${icoX}px;--lab-x:${labX}px" data-action="inv-tab" data-arg="${id}" aria-selected="${on}" data-testid="inv-tab-${id}">${face}${icoHtml}<span class="inv-tab-label">${label}</span></button>`;
}

function taskbar(ctx: Ctx): string {
  const box = ctx.state?.boxes ?? null;
  const status =
    box === null
      ? '当前没有搜箱任务'
      : box.status === 'opening'
        ? '开箱中 · 正在入场'
        : `搜箱进行中 · 已揭晓 <b class="num">${box.revealIndex}</b>/<b class="num">${box.entries.length}</b>`;
  const plate = box === null ? '' : pageArt('inventory-task-plate', 'inv-task-plate');
  const go =
    box === null
      ? ''
      : '<button type="button" class="inv-task-go" data-action="nav" data-arg="search" aria-label="查看搜箱" data-testid="inventory-search"><span class="inv-hit-label">查看搜箱 ›</span></button>';
  return `<div class="at inv-task" style="${at(459, 128, 1070, 75)}" data-testid="inventory-task">${plate}<p class="inv-task-text${box === null ? ' is-empty' : ''}">${status}</p>${go}</div>`;
}

function fruitListCards(ctx: Ctx, s: GameState, selected: string | undefined): string {
  const choices = [...mainFruits(ctx.config), ...heldLegacyFruits(ctx.config, s)];
  return choices
    .map((f) => {
      const qty = s.inventory.fruits[f.id] ?? 0;
      const rem = s.inventory.remainders[f.id] ?? 0;
      const name = fruitName(f.id);
      const on = f.id === selected;
      return `<button type="button" class="inv-card fruit-crate${on ? ' is-selected' : ''}" data-action="inv-select" data-arg="${esc(f.id)}" data-testid="inv-fruit-${esc(f.id)}" aria-pressed="${on}">
        <span class="inv-card-art">${fruitIcon(f.id, name, 96)}</span>
        <span class="inv-card-main"><b class="inv-card-name">${esc(name)}</b><span class="inv-card-sub">持有 <b class="num${qty === 0 ? ' zero' : ''}">${qty}</b> 个</span><span class="inv-card-sub inv-card-tail">尾数 <b class="num">${money(rem, ctx.scale)}</b> 币</span></span>
      </button>`;
    })
    .join('');
}

function materialListCards(ctx: Ctx, s: GameState, selected: string | undefined): string {
  const groups = materialGroups(s);
  if (groups.length === 0) return '<p class="inv-list-empty" data-testid="inv-materials-empty">尚无材料。材料来自箱子，可按杂货铺本轮收购清单出售或物品回收；旧杂物也可交已有回收单。</p>';
  return groups
    .map((g) => {
      const on = g.defId === selected;
      return `<button type="button" class="inv-card junk-box${on ? ' is-selected' : ''}" data-quality="${esc(g.quality)}" data-action="inv-select" data-arg="${esc(g.defId)}" data-testid="inv-mat-${esc(g.defId)}" aria-pressed="${on}">
        <span class="inv-card-art">${knownItemVisual(g.defId, g.quality, g.kind, 76)}</span>
        <span class="inv-card-main"><b class="inv-card-name">${esc(itemName(ctx.config, g.defId))}${qualityBadge(g.quality)}</b><span class="inv-card-sub">持有 <b class="num">${g.ids.length}</b> 件</span></span>
      </button>`;
    })
    .join('');
}

function componentListCards(ctx: Ctx, s: GameState, selected: string | undefined): string {
  const comps = Object.values(s.inventory.items).filter((i) => i.kind === 'component' && i.location !== 'box').sort(byId);
  if (comps.length === 0) return '<p class="inv-list-empty" data-testid="inv-components-empty">尚无增强件，可从箱子随机获得。</p>';
  return comps
    .map((it) => {
      const on = it.id === selected;
      const where = it.location === 'installed' ? '已安装' : '仓库';
      return `<button type="button" class="inv-card component-shelf${on ? ' is-selected' : ''}" data-quality="${esc(it.quality)}" data-action="inv-select" data-arg="${esc(it.id)}" data-testid="inv-comp-${esc(it.id)}" aria-pressed="${on}">
        <span class="inv-card-art">${instanceVisual(it, 76)}</span>
        <span class="inv-card-main"><b class="inv-card-name">${esc(instanceLabel(ctx.config, it))}${qualityBadge(it.quality)}</b><span class="inv-card-sub">${esc(where)}</span></span>
      </button>`;
    })
    .join('');
}

function fruitDetail(ctx: Ctx, s: GameState, f: FruitDef): string {
  const sc = ctx.scale;
  const owned = s.inventory.fruits[f.id] ?? 0;
  const rem = s.inventory.remainders[f.id] ?? 0;
  const qty = owned === 0 ? 0 : Math.min(Math.max(1, ctx.ui.qty), owned);
  const t = trial(ctx, { type: 'SellFruit', fruitId: f.id, qty: Math.max(1, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'FruitSold')?.amount ?? 0) : null;
  const remT = trial(ctx, { type: 'SellRemainder', fruitId: f.id });
  const name = fruitName(f.id);
  const reason = owned === 0 ? '数量 0' : !t.ok ? t.reason : '';
  const remReason = remT.ok ? '' : remT.reason;
  const hints = needHints(s, (d) => d.kind === 'fruit' && d.fruitId === f.id);
  return `<div class="inv-detail-fruit" data-testid="fruit-${esc(f.id)}">
    <h2 class="inv-d-title">${esc(name)}</h2>
    <div class="inv-d-icon">${fruitIcon(f.id, name, 150)}</div>
    <dl class="inv-facts">
      <div><dt>持有</dt><dd><b class="num${owned === 0 ? ' zero' : ''}">${owned}</b> 个</dd></div>
      <div><dt>单价</dt><dd><b class="num">${money(f.priceMinor, sc)}</b> 币</dd></div>
      <div><dt>奖励尾数</dt><dd><b class="num">${money(rem, sc)}</b> 币</dd></div>
    </dl>
    <p class="inv-qty-label">出售数量</p>
    <button type="button" class="inv-step inv-step-dec" data-action="inv-qty-dec" aria-label="减少出售数量"${qty <= 1 ? ' disabled' : ''}><span>−</span></button>
    <output class="inv-qty-value" data-testid="inv-qty">${qty}</output>
    <button type="button" class="inv-step inv-step-inc" data-action="inv-qty-inc" aria-label="增加出售数量"${qty >= owned || owned === 0 ? ' disabled' : ''}><span>+</span></button>
    <p class="inv-d-est">预计获得 <b class="num">${amount === null ? '—' : money(amount, sc)}</b> 币</p>
    ${reason === '' ? '' : `<p class="inv-d-reason" data-testid="inv-reason">${icon('info')}${esc(reason)}</p>`}
    <button type="button" class="inv-act inv-act-go" data-action="sell-fruit" data-arg="${esc(f.id)}"${t.ok && owned > 0 ? '' : ' disabled'}><span>散卖水果</span></button>
    <button type="button" class="inv-act inv-act-alt" data-action="sell-remainder" data-arg="${esc(f.id)}"${remT.ok ? '' : ' disabled'}${remReason === '' ? '' : ` title="${esc(remReason)}"`}><span>结算尾数</span></button>
    ${hints}
  </div>`;
}

function materialDetail(ctx: Ctx, s: GameState, g: { defId: string; ids: string[]; quality: string; kind: ItemInstance['kind'] }): string {
  const row = buybackRow(s, g.defId);
  const need = needHints(s, (d) => d.kind === 'item' && d.defId === g.defId);
  const def = itemDef(ctx.config, g.defId);
  const first = s.inventory.items[g.ids[0] ?? ''];
  const source = first === undefined ? '' : first.source.kind === 'tutorial' ? '教程' : '箱子';
  const fact = def === undefined ? '' : `<p class="inv-item-fact">基础价 <b class="num">${money(def.basePriceMinor, ctx.scale)}</b> 币${def.purchaseQuota === null ? '' : ` · 每轮额度 <b class="num">${def.purchaseQuota}</b> 件`}</p>${source === '' ? '' : `<p class="inv-item-fact">来源：${source}</p>`}`;
  return `<div class="inv-detail-item" data-testid="mat-${esc(g.defId)}">
    <h2 class="inv-item-title" data-quality="${esc(g.quality)}">${esc(itemName(ctx.config, g.defId))}</h2>
    <div class="inv-item-icon">${knownItemVisual(g.defId, g.quality, g.kind, 96)}</div>
    <div class="inv-item-meta">${qualityBadge(g.quality)}<span>${esc(kindName(g.kind))} · 在仓库</span><span>持有 <b class="num">${g.ids.length}</b> 件</span></div>
    <div class="inv-item-body">
      ${fact}
      ${need}
      ${buybackHint(ctx, s, g.defId)}
      <p class="inv-item-note">物品回收按基础价 60% 成交，不看收购清单、不占收购额度；升级材料不返还。</p>
    </div>
    <p class="inv-item-quote">${row === null ? '本轮未上榜 · 可物品回收' : `本轮收购 <b class="num">${money(row.unitPrice, ctx.scale)}</b> 币/件 · 还收 <b class="num">${row.remaining}</b> 件`}</p>
    ${pageArt('inventory-step-cover', 'inv-step-cover')}
    ${GO_BUYBACK_GO}
    ${lowPriceButton(ctx, g.defId)}
  </div>`;
}

function componentDetail(ctx: Ctx, s: GameState, it: ItemInstance): string {
  const slots = SLOT_NAMES(ctx.config);
  const installed = it.location === 'installed';
  const where = installed ? `已安装于${slots[it.slot ?? ''] ?? it.slot}` : '在仓库';
  const upgraded = (it.upgrade?.level ?? 1) > 1;
  const need = needHints(s, (d) => d.kind === 'item' && d.defId === it.defId);
  const def = itemDef(ctx.config, it.defId);
  const source = it.source.kind === 'tutorial' ? '教程' : '箱子';
  const fact = def === undefined ? '' : `<p class="inv-item-fact">基础价 <b class="num">${money(def.basePriceMinor, ctx.scale)}</b> 币${def.purchaseQuota === null ? '' : ` · 每轮额度 <b class="num">${def.purchaseQuota}</b> 件`}</p><p class="inv-item-fact">来源：${source}</p>`;
  const lowprice = installed ? '' : `<button type="button" class="inv-link" data-action="lowprice-sell" data-arg="${esc(it.defId)}">物品回收（基础价 60%）</button>`;
  return `<div class="inv-detail-item" data-testid="comp-${esc(it.id)}">
    <h2 class="inv-item-title" data-quality="${esc(it.quality)}">${esc(instanceLabel(ctx.config, it))}</h2>
    <div class="inv-item-icon">${instanceVisual(it, 96)}</div>
    <div class="inv-item-meta">${qualityBadge(it.quality)}<span>${esc(where)}</span><span>${installed ? '不可出售' : '可出售'}</span></div>
    <div class="inv-item-body">
      <ul class="effects">${instanceEffectText(ctx.config, it).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${fact}
      ${upgraded ? '<p class="muted" data-testid="comp-loss">已升级：售出时升级材料不返还，等级随物品消失。</p>' : ''}
      ${installed ? '<p class="reason">已安装增强件需先卸下才能出售。</p>' : buybackHint(ctx, s, it.defId)}
      ${need}
      ${lowprice}
    </div>
    <p class="inv-item-quote">${installed ? '需先卸下才能出售' : '本轮收购 / 60% 回收均可'}</p>
    ${pageArt('inventory-step-cover', 'inv-step-cover')}
    ${installed
      ? '<button type="button" class="inv-act inv-act-go" data-action="nav" data-arg="workshop"><span>去改装卸下</span></button><button type="button" class="inv-act inv-act-alt" disabled><span>已安装不可出售</span></button>'
      : `<button type="button" class="inv-act inv-act-go" data-action="ws-pick" data-arg="${esc(it.id)}"><span>去安装</span></button>${GO_BUYBACK}`}
  </div>`;
}

function emptyDetail(tab: Ctx['ui']['invTab']): string {
  const text =
    tab === 'materials'
      ? '尚无材料。材料来自箱子，可按杂货铺本轮收购清单出售或物品回收；旧杂物也可交已有回收单。'
      : '尚无增强件，可从箱子随机获得。';
  return `<div class="inv-detail-item">
    <h2 class="inv-item-title">${tab === 'materials' ? '材料' : '增强件'}</h2>
    <p class="inv-empty-detail">${text}</p>
    ${pageArt('inventory-step-cover', 'inv-step-cover')}
    <button type="button" class="inv-act inv-act-go" disabled><span>暂无物品</span></button>
    <button type="button" class="inv-act inv-act-alt" disabled><span>—</span></button>
  </div>`;
}

export function renderInventory(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const tab = ctx.ui.invTab;
  const groups = materialGroups(s);
  const comps = Object.values(s.inventory.items).filter((i) => i.kind === 'component' && i.location !== 'box').sort(byId);
  const main = mainFruits(ctx.config);
  const heldFruits = tab === 'fruits' ? heldLegacyFruits(ctx.config, s) : [];
  const choices =
    tab === 'fruits'
      ? [...main, ...heldFruits].map((f) => f.id)
      : tab === 'materials'
        ? groups.map((g) => g.defId)
        : comps.map((i) => i.id);
  const selected = choices.find((id) => id === ctx.ui.invSelected) ?? choices[0];
  const fruit = tab === 'fruits' ? ctx.config.fruits.find((f) => f.id === selected) : undefined;
  const group = tab === 'materials' ? groups.find((g) => g.defId === selected) : undefined;
  const comp = tab === 'components' ? comps.find((i) => i.id === selected) : undefined;
  const detail = fruit ? fruitDetail(ctx, s, fruit) : group ? materialDetail(ctx, s, group) : comp ? componentDetail(ctx, s, comp) : emptyDetail(tab);
  const list =
    tab === 'fruits'
      ? fruitListCards(ctx, s, selected)
      : tab === 'materials'
        ? materialListCards(ctx, s, selected)
        : componentListCards(ctx, s, selected);
  const retired = legacyFruits(ctx.config);
  const inBox = Object.values(s.inventory.items).filter((i) => i.location === 'box').length;
  const poolNote = `<p class="inv-note inv-pool" data-testid="inv-pool">首阶段无仓库容量上限${inBox > 0 ? ` · 箱内 ${inBox} 件待整箱入库` : ''}；订单需求只是提示，不锁定库存。</p>`;
  const notes =
    tab === 'fruits'
      ? retired.length === 0
        ? ''
        : `<p class="inv-note" data-testid="inv-legacy-fruits">${esc(fruitList(retired.map((f) => f.id)))}已不再由开奖产出；旧库存与尾数保留原价，可散卖或结算尾数。</p>`
      : tab === 'materials'
        ? '<p class="inv-note" data-testid="inv-legacy-materials">材料分类包含旧杂物；历史库存保留，可选择物品查看收购或物品回收。</p>'
        : '';
  const allNotes = `${notes}${poolNote}`;
  // 当前四果规则下，无历史果持有时用 2×2 放大卡填满列表纸；下半版用真实合计 + 历史/容量说明，
  // 不恢复设计图 8 果或任何样例值。持有时保留 2×4 原槽，历史果按现有逻辑追加并可滚动。
  const fruitFill = tab === 'fruits' && heldFruits.length === 0;
  const total = main.reduce((n, f) => n + (s.inventory.fruits[f.id] ?? 0), 0);
  const totalRem = main.reduce((n, f) => n + (s.inventory.remainders[f.id] ?? 0), 0);
  const fruitFoot =
    tab === 'fruits'
      ? `<div class="inv-fruit-foot">${pageArt('inventory-list-foot', 'inv-foot-art')}<p class="inv-summary">主四果合计 <b class="num">${total}</b> 个 · 尾数合计 <b class="num">${money(totalRem, ctx.scale)}</b> 币</p>${notes}${poolNote}</div>`
      : '';
  const orange = assetUrl('fruit-orange') ?? assetUrl('symbol-orange');
  const boxIco = assetUrl('icon-inventory');
  const wrenchIco = assetUrl('icon-wrench');
  return `<div class="inv-stage" data-testid="inventory-ledger">
    ${pageArt('inventory-page-base', 'inv-page-art')}
    <h1 class="sr" tabindex="-1">库存</h1>
    <button type="button" class="at inv-hit inv-back" style="${at(458, 28, 217, 71)}" data-action="nav" data-arg="scene" aria-label="返回场景" data-testid="inventory-back"><span class="inv-hit-label">← 返回店铺</span></button>
    <button type="button" class="at inv-hit inv-close" style="${at(1497, 22, 74, 75)}" data-action="drawer-close" aria-label="关闭库存" data-testid="inventory-close"><span class="inv-hit-label">×</span></button>
    ${hudWallet(ctx, { cls: 'at', style: at(1188, 22, 288, 71), testid: 'inventory-wallet' })}
    ${taskbar(ctx)}
    <div class="inv-tabs" role="tablist" aria-label="库存分类">
      ${tabBtn(tab, 'fruits', '水果', [470, 212, 233, 74], orange, 18, 74)}
      ${tabBtn(tab, 'materials', '材料', [714, 218, 220, 69], boxIco, 14, 70)}
      ${tabBtn(tab, 'components', '增强件', [941, 219, 215, 69], wrenchIco, 22, 80)}
    </div>
    <div class="inv-panels" role="tabpanel" aria-label="${tab === 'fruits' ? '水果' : tab === 'materials' ? '材料' : '增强件'}">
      <div class="at inv-list${fruitFill ? ' is-fruits' : ''}" style="${at(436, 286, 754, 637)}" data-testid="inventory-list">
        <div class="inv-grid${fruitFill ? ' inv-grid-fruits' : ''}">${list}</div>${fruitFoot}${tab === 'fruits' ? '' : allNotes}
      </div>
      <section class="at inv-detail" style="${at(1188, 242, 360, 683)}" aria-label="选中物品详情" data-testid="inventory-detail">${detail}</section>
    </div>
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
