// 箱子商店与搜箱（03-ui-ux.md §7—§8）。搜箱进度只读 state.boxes（领域 Tick 推进）；
// 未揭晓件只显示序号与占格，不读取其物品定义；当前件只显示与计时无关的固定弧长循环圈。
// UI-01：商店是店外独立旧货铺，返回修理铺大门。#115：箱卡显示“最少 N 行”，搜箱板随布局加高；收购页见 buyback.ts。

import type { BoxSession, GameState } from '../../domain';
import { crateAsset, icon, img } from '../assets';
import { instanceVisual } from '../item-visual';
import { available, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, instanceEffectText, instanceLabel, itemName, kindName, money, qualityBadge, qualityText } from '../format';
import { renderShopBuyback } from './buyback';
import { lowPriceGroups, renderShopLowPrice } from './lowprice';
import { renderFirstRepair, renderRepairCustody } from './first-repair';
import { pageArt } from '../page-art';

function boxLabel(ctx: Ctx, boxTypeId: string): string {
  if (boxTypeId === 'first-repair') return '唯一首修箱';
  return ctx.config.boxes.types.find((b) => b.id === boxTypeId)?.label ?? boxTypeId;
}

/** 旧货铺内的搜箱状态：只读真实 state.boxes，不启动搜索，也不复制进度。 */
function searchLine(ctx: Ctx): string {
  const state = ctx.state;
  const box = state?.boxes ?? null;
  if (box === null) return '当前没有搜箱任务。';
  if (box.status === 'opening') {
    return '开箱中';
  }
  return `已揭晓 ${box.revealIndex}/${box.entries.length} 件；离开也能继续。`;
}

function searchBar(ctx: Ctx): string {
  const box = ctx.state?.boxes ?? null;
  return `<section class="shop-status" data-testid="shop-search-status" aria-label="当前搜箱状态">
    <div><b>搜箱</b><span>${esc(searchLine(ctx))}</span></div>
    ${box === null ? '' : '<button type="button" class="primary" data-action="nav" data-arg="search" data-testid="shop-continue-search">继续搜箱</button>'}
  </section>`;
}

function shopCards(ctx: Ctx, state: GameState): string {
  const sc = ctx.scale;
  return ctx.config.boxes.types
    .map((box) => {
      const counts = box.countWeights.map((c) => c.count);
      const range = `${Math.min(...counts)}—${Math.max(...counts)} 件`;
      // 品质只列该箱掉落表中实际出现的品质，按配置品质顺序；不公布精确掉率。
      const dropQualities = new Set(
        box.drop.kind === 'catalog' ? box.drop.weights.map((w) => ctx.config.items.find((d) => d.id === w.defId)?.qualityId) : box.drop.qualityWeights.map((q) => q.qualityId),
      );
      const qualities = ctx.config.qualities.filter((q) => dropQualities.has(q.id)).map((q) => qualityText(q.id)).join('、');
      const size = box.drop.kind === 'catalog' ? `最少 ${box.drop.minRows} 行，大件按需加高` : `箱格 ${box.drop.gridCells}`;
      const t = trial(ctx, { type: 'BuyBox', boxTypeId: box.id });
      let reason = t.ok ? '' : t.reason;
      let extra = '';
      if (!t.ok && t.code === 'E_INSUFFICIENT_FUNDS') {
        reason = `还差 ${money(box.priceMinor - available(state), sc)} 资金`;
        extra = '<button type="button" data-action="nav" data-arg="inventory">去库存散卖水果</button><button type="button" data-action="shop-view" data-arg="buyback">看收购清单</button>';
      } else if (!t.ok && t.code === 'E_BOX_ACTIVE') {
        reason = '已有搜箱任务，整箱入库后才能再买';
        extra = '<button type="button" data-action="nav" data-arg="search">去搜箱</button>';
      }
      return `<article class="shop-card" data-key="box-${box.id}" data-testid="shop-${box.id}">
        <div class="crate">${img(crateAsset(box.id), 'crate-img')}</div>
        <h3>${esc(box.label)}</h3>
        <p class="price">价格 <b class="num">${money(box.priceMinor, sc)}</b> 币</p>
        <ul class="box-facts"><li data-testid="shop-${box.id}-size">件数 ${range} · ${esc(size)}</li><li>可能品质：${esc(qualities)}</li>
          <li>可能获得工具、材料、零件或增强件；不保证获得升级物品或有用物品。</li></ul>
        ${available(state) >= box.priceMinor ? `<p class="muted">购买后可用 <span class="num">${money(available(state) - box.priceMinor, sc)}</span> 币</p>` : ''}
        <div class="card-actions"><button type="button" class="primary" data-action="buy-box" data-arg="${box.id}"${t.ok ? '' : ' disabled'}>购买并搜箱</button>
        ${reason ? `<p class="reason">${icon('info')}${esc(reason)} ${extra}</p>` : ''}</div></article>`;
    })
    .join('');
}

function renderShopHome(ctx: Ctx): string {
  const state = ctx.state;
  if (state === null) return '<p>进度未加载</p>';
  return `<div class="shop-home" data-testid="shop-home">${pageArt('shop-clean', 'page-backdrop')}
    <div class="page-head"><h1 tabindex="-1">旧货铺</h1><div class="page-head-actions"><button type="button" data-action="nav" data-arg="scene">返回修理铺</button></div></div>
    <p class="pool-line">街口旧货铺 · 可用资金 <b class="num">${money(available(state), ctx.scale)}</b> 币</p>
    <section class="shop-owner" data-testid="shop-owner" aria-label="旧货铺老板柜台">
      <div class="shop-owner-figure" aria-hidden="true">${pageArt('shop-owner-person')}<span></span></div>
      <div class="shop-owner-say"><b>旧货铺老板</b><p>“箱子都是收来的，买定离手。东西我按自己的单子收，单子每过一阵换一轮；不在单子上的，六成价我也收。”</p></div>
    </section>
    <div class="shop-doors">
      <button type="button" class="shop-door" data-action="shop-view" data-arg="boxes" data-testid="shop-browse">
        <span class="shop-door-index">01</span><b>淘货</b><span class="shop-door-desc">${ctx.config.boxes.types.length} 只旧货箱；购买后进入搜箱</span><span class="shop-door-go">挑箱子 →</span>
      </button>
      <button type="button" class="shop-door" data-action="shop-view" data-arg="buyback" data-testid="shop-buyback">
        <span class="shop-door-index">02</span><b>杂货收购</b><span class="shop-door-desc">${esc(buybackDoor(state))}</span><span class="shop-door-go">看收购清单 →</span>
      </button>
      ${ctx.config.lowPriceSale === null ? '' : `<button type="button" class="shop-door" data-action="shop-view" data-arg="lowprice" data-testid="shop-lowprice">
        <span class="shop-door-index">03</span><b>低价兜售</b><span class="shop-door-desc">${esc(lowPriceDoor(state))}</span><span class="shop-door-go">按基础价 60% 卖 →</span>
      </button>`}
    </div>
    ${searchBar(ctx)}
    ${renderFirstRepair(ctx)}${renderRepairCustody(ctx)}
  </div>`;
}

function renderShopBoxes(ctx: Ctx): string {
  const state = ctx.state;
  if (state === null) return '<p>进度未加载</p>';
  if (ctx.config.boxes.types.length === 0) return '<p class="empty">箱子暂不可购买</p>';
  return `<div class="shop-yard" data-testid="shop-yard">${pageArt('shop-clean', 'page-backdrop')}
    <div class="page-head"><h1 tabindex="-1">淘货 · 旧货箱</h1><div class="page-head-actions">
      <button type="button" data-action="shop-view" data-arg="home" data-testid="back-shop-home">返回老板</button>
      <button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    <p class="pool-line">可用资金 <b class="num">${money(available(state), ctx.scale)}</b> 币 · 同时只能搜一个箱子 · 购买时即定内容，整箱揭晓后自动入库。箱型外观不代表品质高低；不公布精确掉率。</p>
    ${searchBar(ctx)}
    <div class="card-grid three">${shopCards(ctx, state)}</div>
  </div>`;
}

/** 低价兜售门牌：仓库可兜售的品种与件数（只读状态）。 */
function lowPriceDoor(state: GameState): string {
  const groups = lowPriceGroups(state);
  return groups.length === 0 ? '仓库里没有可兜售的物品' : `仓库 ${groups.length} 种 ${groups.reduce((a, g) => a + g.held, 0)} 件 · 不看清单、不占额度`;
}

/** 老板门牌：本轮轮次与还能卖的品种数（只读状态）。 */
function buybackDoor(state: GameState): string {
  const shop = state.shop;
  if (shop === null) return '本存档没有收购清单';
  return `第 ${shop.round} 轮 · ${shop.rows.filter((r) => r.remaining > 0).length}/${shop.rows.length} 种还在收`;
}

export function renderShop(ctx: Ctx): string {
  if (ctx.ui.shopView === 'boxes') return renderShopBoxes(ctx);
  if (ctx.ui.shopView === 'buyback') return renderShopBuyback(ctx);
  if (ctx.ui.shopView === 'lowprice') return renderShopLowPrice(ctx);
  return renderShopHome(ctx);
}

function entryCell(ctx: Ctx, s: GameState, box: BoxSession, index: number): string {
  const entry = box.entries[index];
  if (entry === undefined) return '';
  const { x, y, w, h } = entry.cells;
  const style = `grid-column:${x + 1} / span ${w};grid-row:${y + 1} / span ${h}`;
  const n = index + 1;
  if (index < box.revealIndex) {
    const item = s.inventory.items[entry.itemId];
    const fresh = ctx.ui.revealed?.boxId === box.boxId && ctx.ui.revealed.index === index;
    const name = item ? itemName(ctx.config, item.defId) : '已揭晓';
    return `<div class="box-item revealed${fresh ? ' fresh' : ''}"${item ? ` data-quality="${esc(item.quality)}"` : ''} data-key="e${index}" style="${style}" data-testid="box-entry-${index}">
      <span class="ordinal">#${n}</span>${item ? instanceVisual(item, 36) : ''}
      <b>${esc(name)}</b>${item ? qualityBadge(item.quality) : ''}<span class="sr">${item ? kindName(item.kind) : '物品'} · 占 ${w}×${h} 格</span></div>`;
  }
  const current = index === box.revealIndex && box.status === 'revealing';
  // 不读取未知物品实例：文字、aria、属性和样式都只依赖公开格位及顺序。
  return `<div class="box-item masked ${current ? 'searching' : 'unknown'}" data-key="e${index}" style="${style}" data-testid="box-entry-${index}" role="img" aria-label="第 ${n} 件，${current ? '搜寻中' : '未揭晓'}，占 ${w}×${h} 格">
    ${current ? '<span class="search-ring" aria-hidden="true"></span>' : ''}</div>`;
}

export function renderSearch(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  // UI-01：只有从旧货铺进入的搜箱才多一个“返回旧货铺”；快捷键或其他入口只回场景。
  const backShop =
    ctx.ui.searchReturn === 'shop'
      ? '<button type="button" data-action="nav" data-arg="shop" data-testid="back-shop">返回旧货铺</button>'
      : '';
  const head = `<div class="page-head"><h1 tabindex="-1">搜箱</h1><div class="page-head-actions">${backShop}<button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>`;
  const bench = (body: string): string => `<div class="search-bench" data-testid="search-bench">${body}</div>`;
  const box = s.boxes;
  if (box === null) {
    const last = ctx.ui.lastBox;
    if (last === null) {
      return bench(`${head}<p class="empty">没有正在搜索的箱子。</p><button type="button" class="primary" data-action="nav" data-arg="shop">去旧货铺淘货</button>`);
    }
    const items = last.itemIds.map((id) => s.inventory.items[id]);
    const hasComp = items.some((it) => it?.kind === 'component');
    return bench(`${head}<section class="box-done" data-testid="box-done"><h2>${icon('check')}${esc(boxLabel(ctx, last.boxTypeId))}：${last.itemIds.length} 件已揭晓 · 已入库</h2>
      <ul class="done-list">${last.itemIds
        .map((id, i) => {
          const it = s.inventory.items[id];
          if (it === undefined) return `<li>#${i + 1} 已出售或已交付</li>`;
          // #120：增强件效果按实例路径／等级显示（升级模式定义上不挂效果）。
          return `<li>#${i + 1} ${instanceVisual(it, 36)}<b>${esc(instanceLabel(ctx.config, it))}</b> ${qualityBadge(it.quality)} ${it.kind === 'component' ? `<span class="muted">${esc(instanceEffectText(ctx.config, it).join('；'))}</span>` : ''}</li>`;
        })
        .join('')}</ul>
      <div class="card-actions">${hasComp ? '<button type="button" class="primary" data-action="nav" data-arg="workshop">去改装</button>' : ''}
      <button type="button" data-action="nav" data-arg="inventory">去库存</button><button type="button" data-action="go-buyback">去收购清单</button><button type="button" data-action="nav" data-arg="shop">再买一箱</button></div></section>`);
  }
  const opening = box.status === 'opening';
  const status = opening
    ? '正在开箱'
    : `第 <b class="num">${box.revealIndex + 1}</b> 件搜寻中 · 已揭晓 <b class="num">${box.revealIndex}/${box.entries.length}</b>`;
  const cells = box.entries.map((_, i) => entryCell(ctx, s, box, i)).join('');
  const grid = Array.from({ length: box.layout.w * box.layout.h }, (_, i) =>
    `<span class="box-grid-cell" aria-hidden="true" style="grid-column:${i % box.layout.w + 1};grid-row:${Math.floor(i / box.layout.w) + 1}"></span>`).join('');
  return bench(`${head}<div class="search-layout">
    <div class="physical-box${opening ? ' is-opening' : ''}" data-testid="physical-box">
      ${pageArt('search-shell', 'search-shell-art')}
      <div class="box-lid" aria-hidden="true"><span></span></div>
      <div class="box-board" style="--box-cols:${box.layout.w};--box-rows:${box.layout.h}" data-testid="box-board">${grid}${cells}</div>
      <div class="box-front" aria-hidden="true"><i></i><i></i></div></div>
    <section class="search-info">${pageArt('search-panel-material', 'panel-art')}<h2>${img(crateAsset(box.boxTypeId), 'crate-mini', 48)}${esc(boxLabel(ctx, box.boxTypeId))} · 发现 ${box.entries.length} 件物品</h2>
      <p class="muted" data-testid="search-size">箱内 ${box.layout.w} 列 × ${box.layout.h} 行</p>
      <p data-testid="search-status">${status}</p>
      <p>${icon('clock')}履约计时、补单与收购清单刷新：<b>暂停</b>（整箱入库后恢复）</p>
      <details class="search-notes"><summary>搜箱与暂停说明</summary><p class="muted">已知件数与占格；未揭晓物品不显示名称或品质。离开本页搜索继续；切到其他标签页或最小化时暂停。整箱揭晓后自动入库，无需领取。</p></details>
      <div class="card-actions"><button type="button" data-action="nav" data-arg="scene">离开，稍后查看</button></div></section></div>`);
}
