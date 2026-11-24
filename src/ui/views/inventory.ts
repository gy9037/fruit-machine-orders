// 库存与普通回收（03-ui-ux.md §6）。水果报价来自对 SellFruit／SellRemainder 的试算事件金额，UI 不另算回收价。
// #115：页签为水果／材料（含旧杂物）／增强件；物品卡显示本轮收购清单提示并引导去杂货铺。
// #117：仓库物品另可物品回收（基础价 60%，确认层同杂货铺），已装与箱内不可卖。
// #139 L03 → #141 R22：按 R18 03 库存留档重排。固定 1586×992 舞台，左景/页头/列表纸/详情纸/右框/底框
// 只取 inventory-clean 的局部矩形；卡片、页签、数量、售出、空/售出/禁用状态全部由真实 DOM 覆盖。
// 四果只用 R18-PROD-FRUIT 生产母版同 ID（苹果/橘子/木瓜整果，西瓜切面），木瓜不再是梨/水滴。
// 设计里的 30/12/6/4 等示例数量、0.50 单价、8 果与空槽都不进入实现。

import type { FruitDef, GameState, ItemInstance, Order } from '../../domain';
import { availableFruit, reservedFruit, tutorialPhase, tutorialState } from '../../domain';
import { assetUrl, icon, inventoryFruitAsset, inventoryFruitIcon } from '../assets';
import { knownItemVisual } from '../item-visual';
import { itemVisualWithRecycler } from '../recycler-art';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, fruitName, instanceEffectText, instanceLabel, itemDef, itemName, kindName, money, qualityBadge, ratioText, SLOT_NAMES } from '../format';
import { fruitList, heldLegacyFruits, legacyFruits, mainFruits } from '../fruits';
import { buybackRow, isTutorialDriveItem, refreshText } from './buyback';
import { orderTitle } from './shell';
import { pageArt } from '../page-art';
import { hudWallet } from '../hud';

const byId = (a: ItemInstance, b: ItemInstance): number => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const SELL_QTY_TEN = '10 个';
export const SELL_QTY_ALL = '全部';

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

/** 页签：真实命中区在 R18 原位；选中用同槽绿面，未选中用同槽米纸面。 */
function tabBtn(tab: Ctx['ui']['invTab'], id: Ctx['ui']['invTab'], label: string, box: readonly [number, number, number, number], ico: string | null, icoX: number, labX: number, labSize: number): string {
  const on = tab === id;
  const key = id === 'fruits' ? 'fruit' : id === 'materials' ? 'junk' : 'comp';
  const face = pageArt(on ? 'inventory-tab-active' : `inventory-tab-paper-${key}`, 'inv-tab-face');
  const icoHtml = ico === null ? '' : `<img class="inv-tab-ico" src="${esc(ico)}" alt="" aria-hidden="true" draggable="false">`;
  return `<button type="button" role="tab" class="at inv-tab${on ? ' is-on' : ''}" style="${at(...box)};--ico-x:${icoX}px;--lab-x:${labX}px;--lab-size:${labSize}px" data-action="inv-tab" data-arg="${id}" aria-selected="${on}" data-testid="inv-tab-${id}">${face}${icoHtml}<span class="inv-tab-label">${label}</span></button>`;
}

/**
 * 搜箱任务：无任务不输出任何可点空槽（R18 设计没有搜箱横条）。
 * 有任务时在页头留白处显示真实进度与“查看搜箱”，不压标题/钱包。
 */
function taskChip(ctx: Ctx): string {
  const s = ctx.state;
  const box = s?.boxes ?? null;
  if (box === null) {
    const saved = s === null ? null : tutorialState(s)?.box ?? null;
    if (saved !== null && saved.completedSeq !== null && s !== null && tutorialPhase(s) === 'install-power') {
      return `<button type="button" class="at inv-task-chip" style="${at(680, 26, 130, 70)}" data-action="nav" data-arg="search" aria-label="查看上一箱结果" data-testid="inventory-last-box" data-role="inventory-task">
        <span class="inv-task-line">教学箱 2 件已入库</span><span class="inv-task-go-label">查看上一箱结果 ›</span>
      </button>`;
    }
    return '';
  }
  const status =
    box.status === 'opening'
      ? '开箱中 · 正在入场'
      : `搜箱中 · 已揭晓 <b class="num">${box.revealIndex}</b>/<b class="num">${box.entries.length}</b>`;
  return `<button type="button" class="at inv-task-chip" style="${at(680, 26, 130, 70)}" data-action="nav" data-arg="search" aria-label="查看搜箱" data-testid="inventory-search" data-role="inventory-task">
    <span class="inv-task-line">${status}</span><span class="inv-task-go-label">查看搜箱 ›</span>
  </button>`;
}

function fruitListCards(ctx: Ctx, s: GameState, selected: string | undefined): string {
  const choices = [...mainFruits(ctx.config), ...heldLegacyFruits(ctx.config, s)];
  return choices
    .map((f) => {
      const qty = s.inventory.fruits[f.id] ?? 0;
      const reserved = reservedFruit(s, f.id);
      const name = fruitName(f.id);
      const on = f.id === selected;
      const held = `持有 <b class="num${qty === 0 ? ' zero' : ''}">${qty}</b>`;
      return `<button type="button" class="inv-card fruit-crate${on ? ' is-selected' : ''}" data-action="inv-select" data-arg="${esc(f.id)}" data-testid="inv-fruit-${esc(f.id)}" aria-pressed="${on}">
        <span class="inv-card-art">${inventoryFruitIcon(f.id, name, 195)}</span>
        <b class="inv-card-name">${esc(name)}</b>
        <span class="inv-card-sub">${reserved > 0 ? `${held} · 预留 ${reserved}` : `${held} 个`}</span>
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
        <span class="inv-card-art">${knownItemVisual(g.defId, g.quality, g.kind, 100)}</span>
        <b class="inv-card-name">${esc(itemName(ctx.config, g.defId))}${qualityBadge(g.quality)}</b>
        <span class="inv-card-sub">持有 <b class="num">${g.ids.length}</b> 件</span>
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
        <span class="inv-card-art">${itemVisualWithRecycler(it, 100)}</span>
        <b class="inv-card-name">${esc(instanceLabel(ctx.config, it))}${qualityBadge(it.quality)}</b>
        <span class="inv-card-sub">${esc(where)}</span>
      </button>`;
    })
    .join('');
}

// #154: four delivered SVG windows share two byte-identical embedded PNGs.
// Reuse those parent images without redrawing or shipping four full copies.
const CONTROL_WINDOW = {
  minus: ['keys', 1235, 650, 70, 56],
  plus: ['keys', 1446, 650, 70, 56],
  quantity: ['fields', 1304, 652, 145, 52],
  confirm: ['fields', 1236, 749, 287, 65],
} as const;

function inventoryControlArt(kind: keyof typeof CONTROL_WINDOW): string {
  const [parent, x, y, w, h] = CONTROL_WINDOW[kind];
  const url = assetUrl(`inventory-control-${parent}`);
  if (url === null) return '';
  return `<span class="inv-control-art" aria-hidden="true"><img src="${esc(url)}" data-asset-id="inventory-${kind}" alt="" draggable="false" style="left:${-x / w * 100}%;top:${-y / h * 100}%;width:${1586 / w * 100}%;height:${992 / h * 100}%"></span>`;
}

function fruitDetail(ctx: Ctx, s: GameState, f: FruitDef): string {
  const sc = ctx.scale;
  const owned = s.inventory.fruits[f.id] ?? 0;
  const reserved = reservedFruit(s, f.id);
  const sellable = availableFruit(s, f.id);
  const rem = s.inventory.remainders[f.id] ?? 0;
  const qty = sellable === 0 ? 0 : Math.min(Math.max(1, ctx.ui.qty), sellable);
  const t = trial(ctx, { type: 'SellFruit', fruitId: f.id, qty: Math.max(1, qty) });
  const amount = t.ok ? (t.events.find((e) => e.type === 'FruitSold')?.amount ?? 0) : null;
  const remT = trial(ctx, { type: 'SellRemainder', fruitId: f.id });
  const name = fruitName(f.id);
  const hints = needHints(s, (d) => d.kind === 'fruit' && d.fruitId === f.id);
  const sold = ctx.ui.invSold;
  let status = '';
  if (owned === 0) status = '暂无库存，无法售出';
  else if (sold !== null && sold.fruitId === f.id) status = sold.qty > 0 ? `已售出 · ${sold.qty} 个 · 获得 ${money(sold.amount, sc)} 币` : `尾数已结算 · 获得 ${money(sold.amount, sc)} 币`;
  else if (!t.ok) status = t.reason;
  const reason = owned === 0 ? '' : !t.ok ? t.reason : '';
  const reserveNote = sellable >= 100 || reserved >= 100
    ? `可卖 ${sellable}，预留 ${reserved} 不能卖`
    : `可卖 ${sellable} 个，预留 ${reserved} 个不能卖`;
  return `<div class="inv-detail-fruit" data-testid="fruit-${esc(f.id)}">
    <h2 class="inv-d-title">${esc(name)}</h2>
    <div class="inv-d-icon">${inventoryFruitIcon(f.id, name, 240)}</div>
    <dl class="inv-facts">
      <div><dt>持有</dt><dd data-testid="inv-sellable"><b class="num${owned === 0 ? ' zero' : ''}">${owned}</b> 个</dd></div>
      <div><dt>单价</dt><dd><b class="num">${money(f.priceMinor, sc)}</b> 币</dd></div>
      <div><dt>奖励尾数</dt><dd><b class="num${rem === 0 ? ' zero' : ''}">${money(rem, sc)}</b> 币</dd></div>
    </dl>
    <p class="inv-qty-label">出售数量</p>
    <button type="button" class="inv-step inv-step-dec" data-action="inv-qty-dec" aria-label="减少出售数量"${qty <= 1 ? ' disabled' : ''}>${inventoryControlArt('minus')}<span>−</span></button>
    <output class="inv-qty-value" data-testid="inv-qty">${inventoryControlArt('quantity')}<span>${qty}</span></output>
    <button type="button" class="inv-step inv-step-inc" data-action="inv-qty-inc" aria-label="增加出售数量"${qty >= sellable || sellable === 0 ? ' disabled' : ''}>${inventoryControlArt('plus')}<span>+</span></button>
    <div class="inv-qty-presets">
      <button type="button" class="inv-qty-preset" data-action="sell-qty-10" data-arg="${esc(f.id)}" data-testid="inv-qty-10"${sellable < 1 ? ' disabled' : ''}>${SELL_QTY_TEN}</button>
      <button type="button" class="inv-qty-preset" data-action="sell-qty-all" data-arg="${esc(f.id)}" data-testid="inv-qty-all"${sellable < 1 ? ' disabled' : ''}>${SELL_QTY_ALL}</button>
    </div>
    <p class="inv-d-est">预计获得 <b class="num">${amount === null ? '—' : money(amount, sc)}</b> 币</p>
    <div class="inv-d-notes">
      ${reserved > 0 ? `<p class="inv-d-reason" data-testid="inv-sell-limit" style="font-size:21px;line-height:26px;white-space:nowrap">${reserveNote}</p>` : ''}
      ${reason === '' ? '' : `<p class="inv-d-reason" data-testid="inv-reason">${icon('info')}${esc(reason)}</p>`}
      ${hints}
    </div>
    <button type="button" class="inv-act inv-act-go inv-sell" data-action="sell-fruit" data-arg="${esc(f.id)}"${t.ok && owned > 0 ? '' : ' disabled'}>${inventoryControlArt('confirm')}<span>出售</span></button>
    <button type="button" class="inv-tail" data-action="sell-remainder" data-arg="${esc(f.id)}"${remT.ok ? '' : ' disabled'}${remT.ok ? '' : ` title="${esc(remT.reason)}"`}><span>结算尾数 <b class="num">${money(rem, sc)}</b> 币</span></button>
    <p class="inv-sold${owned === 0 ? ' is-empty' : ''}" data-testid="inv-sold">${esc(status)}</p>
  </div>`;
}

function materialDetail(ctx: Ctx, s: GameState, g: { defId: string; ids: string[]; quality: string; kind: ItemInstance['kind'] }): string {
  const row = buybackRow(s, g.defId);
  const need = needHints(s, (d) => d.kind === 'item' && d.defId === g.defId);
  const def = itemDef(ctx.config, g.defId);
  const first = s.inventory.items[g.ids[0] ?? ''];
  const source = first === undefined ? '' : first.source.kind === 'tutorial' ? '教程' : '箱子';
  const protectedDrive = g.ids.some((id) => isTutorialDriveItem(s, id));
  const sellableCount = g.ids.filter((id) => !isTutorialDriveItem(s, id)).length;
  const onlyProtected = protectedDrive && sellableCount === 0;
  const fact = def === undefined ? '' : `<p class="inv-item-fact">基础价 <b class="num">${money(def.basePriceMinor, ctx.scale)}</b> 币${def.purchaseQuota === null ? '' : ` · 每轮额度 <b class="num">${def.purchaseQuota}</b> 件`}</p>${source === '' ? '' : `<p class="inv-item-fact">来源：${source}</p>`}`;
  return `<div class="inv-detail-item" data-testid="mat-${esc(g.defId)}">
    <h2 class="inv-item-title" data-quality="${esc(g.quality)}">${esc(itemName(ctx.config, g.defId))}</h2>
    <div class="inv-item-icon">${knownItemVisual(g.defId, g.quality, g.kind, 110)}</div>
    <div class="inv-item-meta">${qualityBadge(g.quality)}<span>${esc(kindName(g.kind))} · 在仓库</span><span>持有 <b class="num">${g.ids.length}</b> 件</span></div>
    <div class="inv-item-body">
      ${fact}
      ${need}
      ${protectedDrive
        ? '<p class="reason" data-testid="tutorial-drive-not-sellable">教学旧马达不能出售：它是本次修理的运转件。</p>'
        : ''}
      ${onlyProtected ? '' : buybackHint(ctx, s, g.defId)}
      <p class="inv-item-note">物品回收按基础价 60% 成交，不看收购清单、不占收购额度；升级材料不返还。</p>
    </div>
    <p class="inv-item-quote">${onlyProtected ? '教学件 · 不可卖' : row === null ? '本轮未上榜 · 可物品回收' : `本轮收购 <b class="num">${money(row.unitPrice, ctx.scale)}</b> 币/件 · 还收 <b class="num">${row.remaining}</b> 件`}</p>
    ${onlyProtected
      ? '<button type="button" class="inv-act inv-act-alt" disabled title="教学旧马达不能出售"><span>教学件 · 不可卖</span></button>'
      : `${GO_BUYBACK_GO}${lowPriceButton(ctx, g.defId)}`}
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
    <div class="inv-item-icon">${itemVisualWithRecycler(it, 110)}</div>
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
  const poolNote = `首阶段无仓库容量上限${inBox > 0 ? ` · 箱内 ${inBox} 件待整箱入库` : ''}；订单需求只是提示，不锁定库存。`;
  const notes =
    tab === 'fruits'
      ? heldFruits.length === 0
        ? ''
        : `<p class="inv-note" data-testid="inv-legacy-fruits">${esc(fruitList(retired.map((f) => f.id)))}已不再由开奖产出；旧库存与尾数保留原价，可出售或结算尾数。</p>`
      : tab === 'materials'
        ? '<p class="inv-note" data-testid="inv-legacy-materials">材料分类包含旧杂物；历史库存保留，可选择物品查看收购或物品回收。</p>'
        : '';
  const total = main.reduce((n, f) => n + (s.inventory.fruits[f.id] ?? 0), 0);
  const totalRem = main.reduce((n, f) => n + (s.inventory.remainders[f.id] ?? 0), 0);
  const fruitFoot =
    tab === 'fruits'
      ? `<div class="inv-fruit-foot"><p class="inv-summary" title="${esc(poolNote)}">主四果合计 <b class="num">${total}</b> 个 · 尾数合计 <b class="num">${money(totalRem, ctx.scale)}</b> 币</p>${notes}<span class="sr" data-testid="inv-pool">${esc(poolNote)}</span></div>`
      : '';
  const hasArt = assetUrl('R22-INV-HEADER') !== null;
  const orange = inventoryFruitAsset('orange');
  const boxIco = assetUrl('icon-inventory');
  const wrenchIco = assetUrl('icon-wrench');
  const gridCls = tab === 'fruits' ? 'inv-grid inv-grid-fruits' : 'inv-grid inv-grid-compact';
  return `<div class="inv-stage${hasArt ? ' has-art' : ''}" data-testid="inventory-ledger">
    ${pageArt('R22-INV-LEFT', 'inv-left-art')}
    ${pageArt('R22-INV-HEADER', 'inv-header-art')}
    ${pageArt('R22-INV-RIGHT', 'inv-right-art')}
    ${pageArt('R22-INV-BOTTOM', 'inv-bottom-art')}
    <h1 class="sr" tabindex="-1">库存</h1>
    <button type="button" class="at inv-hit inv-back" style="${at(458, 28, 217, 71)}" data-action="nav" data-arg="scene" aria-label="返回场景" data-testid="inventory-back"><span class="inv-hit-label">← 返回店铺</span></button>
    <button type="button" class="at inv-hit inv-close" style="${at(1497, 22, 74, 75)}" data-action="drawer-close" aria-label="关闭库存" data-testid="inventory-close"><span class="inv-hit-label">×</span></button>
    ${hudWallet(ctx, { cls: 'at', style: at(1188, 22, 288, 71), testid: 'inventory-wallet', labelled: true })}
    ${taskChip(ctx)}
    <div class="inv-tabs" role="tablist" aria-label="库存分类">
      ${tabBtn(tab, 'fruits', '水果', [470, 137, 225, 72], orange, 48, 112, 36)}
      ${tabBtn(tab, 'materials', '材料', [712, 141, 221, 68], boxIco, 48, 112, 34)}
      ${tabBtn(tab, 'components', '增强件', [953, 142, 217, 68], wrenchIco, 48, 100, 32)}
    </div>
    <div class="inv-panels" role="tabpanel" aria-label="${tab === 'fruits' ? '水果' : tab === 'materials' ? '材料' : '增强件'}">
      <div class="at inv-list-wrap" style="${at(436, 207, 754, 718)}" data-testid="inventory-list">
        ${pageArt('R22-INV-LIST-PAPER', 'inv-list-paper')}
        <div class="inv-list">
          <div class="${gridCls}">${list}</div>
          ${fruitFoot}${tab === 'fruits' ? '' : notes}
        </div>
      </div>
      <section class="at inv-detail" style="${at(1188, 164, 359, 766)}" aria-label="选中物品详情" data-testid="inventory-detail">
        ${pageArt('R22-INV-DETAIL-PAPER', 'inv-detail-paper')}
        ${detail}
      </section>
    </div>
  </div>`;
}

/** 回收确认层：数量选择＋试算报价＋订单缺货提示。 */
export function sellFruitBody(ctx: Ctx, fruitId: string): string {
  const s = ctx.state;
  if (s === null) return '';
  const owned = s.inventory.fruits[fruitId] ?? 0;
  const sellable = availableFruit(s, fruitId);
  const qty = Math.min(Math.max(1, ctx.ui.qty), Math.max(1, owned));
  const t = trial(ctx, { type: 'SellFruit', fruitId, qty });
  const amount = t.ok ? (t.events.find((e) => e.type === 'FruitSold')?.amount ?? 0) : null;
  const warn = activeOrders(s).flatMap((o) =>
    o.demands.flatMap((d) => (d.kind === 'fruit' && d.fruitId === fruitId && owned - qty < d.qty ? [`出售后，${orderTitle(o, s)} 将缺 ${d.qty - (owned - qty)} 个`] : [])),
  );
  return `<div class="qty-row"><button type="button" class="step" data-action="qty-dec" aria-label="减少数量"${qty <= 1 ? ' disabled' : ''}>−</button>
    <output class="num big" data-testid="sell-qty">${qty}</output>
    <button type="button" class="step" data-action="qty-inc" aria-label="增加数量"${qty >= owned ? ' disabled' : ''}>+</button><span>／拥有 ${owned} 个</span></div>
    <div class="qty-presets">
      <button type="button" class="qty-preset" data-action="sell-qty-10" data-arg="${esc(fruitId)}" data-testid="sell-qty-10"${sellable < 1 ? ' disabled' : ''}>${SELL_QTY_TEN}</button>
      <button type="button" class="qty-preset" data-action="sell-qty-all" data-arg="${esc(fruitId)}" data-testid="sell-qty-all"${sellable < 1 ? ' disabled' : ''}>${SELL_QTY_ALL}</button>
    </div>
    <p>减少 ${esc(fruitName(fruitId))} <b class="num">${qty}</b> 个 → 获得 <b class="num" data-testid="sell-quote">${amount === null ? '—' : money(amount, ctx.scale)}</b> 币</p>
    ${warn.map((w) => `<p class="reason">${icon('info')}${esc(w)}（仍可继续）</p>`).join('')}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}
