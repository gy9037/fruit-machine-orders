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
import { SEARCH_CELL_H, SEARCH_CELL_W, SEARCH_GRID_ROWS, SEARCH_LAYOUT, searchDesk, searchPx } from '../search-art';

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

/** 已揭晓格：真实实例（名称/等级/品质来自 instance，未揭晓格不调用这里）。 */
function revealedCell(ctx: Ctx, s: GameState, box: BoxSession, index: number): string {
  const entry = box.entries[index]!;
  const { x, y, w, h } = entry.cells;
  const style = `grid-column:${x + 1} / span ${w};grid-row:${y + 1} / span ${h}`;
  const item = s.inventory.items[entry.itemId];
  const fresh = ctx.ui.revealed?.boxId === box.boxId && ctx.ui.revealed.index === index;
  const name = item ? itemName(ctx.config, item.defId) : '已揭晓';
  const size = Math.round(Math.min(SEARCH_CELL_W * w, SEARCH_CELL_H * h) * 0.82);
  return `<div class="box-item revealed${fresh ? ' fresh' : ''}"${item ? ` data-quality="${esc(item.quality)}"` : ''} data-key="e${index}" style="${style}" data-testid="box-entry-${index}">
    <span class="ordinal" aria-hidden="true">#${index + 1}</span>${item ? instanceVisual(item, size) : ''}
    <b class="item-name">${esc(name)}</b>${item ? qualityBadge(item.quality) : ''}<span class="sr">${item ? kindName(item.kind) : '物品'} · 占 ${w}×${h} 格</span></div>`;
}

/**
 * 未揭晓格：只读公开格位与顺序，不查询实例/品质。
 * 蒙版纹理来自 `search-unknown-2x2`（2×2 原尺寸）或 `search-unknown-cell`（逐格铺）；外框由 CSS 补，
 * 当前项只叠一个固定弧长循环圈，不写倒计时/百分比/品质暗示。
 */
function maskedCell(box: BoxSession, index: number, tall: boolean): string {
  const entry = box.entries[index]!;
  const { x, y, w, h } = entry.cells;
  const style = `grid-column:${x + 1} / span ${w};grid-row:${y + 1} / span ${h}`;
  const current = index === box.revealIndex && box.status === 'revealing';
  const exact2x2 = w === 2 && h === 2;
  const mask = exact2x2
    ? pageArt('search-unknown-2x2', 'mask-art')
    : `<span class="mask-tiles" style="--mw:${w};--mh:${h}">${Array.from({ length: w * h }, () => pageArt('search-unknown-cell', 'mask-cell-art')).join('')}</span>`;
  return `<div class="box-item masked ${current ? 'searching' : 'unknown'}${exact2x2 ? ' mask-2x2' : ''}${tall ? ' in-tall' : ''}" data-key="e${index}" style="${style}" data-testid="box-entry-${index}" role="img" aria-label="第 ${index + 1} 件，${current ? '搜寻中' : '未揭晓'}，占 ${w}×${h} 格">
    ${mask}${current ? `<span class="search-ring" aria-hidden="true">${pageArt('search-spinner', 'search-ring-art')}</span>` : ''}</div>`;
}

/** 返回：从旧货铺进入时用原画“返回店铺”牌；其它入口同位置用同材质原生牌，避免写着店铺却回场景。 */
function searchBack(ctx: Ctx): string {
  if (ctx.ui.searchReturn === 'shop') {
    return `<button type="button" class="search-hit search-hit-back" style="${searchPx(SEARCH_LAYOUT.back)}" data-action="nav" data-arg="shop" data-testid="back-shop" aria-label="返回旧货铺">${pageArt('search-back', 'search-hit-img')}<span class="search-hit-label">返回旧货铺</span></button>`;
  }
  return `<button type="button" class="search-hit search-hit-back" style="${searchPx(SEARCH_LAYOUT.back)}" data-action="nav" data-arg="scene" aria-label="返回场景"><span class="search-hit-label">← 返回场景</span></button>`;
}

/** 关闭 / 离开：原画牌面上的透明命中区；缺图时同坐标显示原生字。 */
function searchClose(): string {
  return `<button type="button" class="search-hit search-hit-close" style="${searchPx(SEARCH_LAYOUT.close)}" data-action="nav" data-arg="scene" aria-label="关闭搜箱返回场景">${pageArt('search-close', 'search-hit-img')}<span class="search-hit-label" aria-hidden="true">×</span></button>`;
}

function searchLeave(): string {
  return `<button type="button" class="search-hit search-hit-leave" data-action="nav" data-arg="scene" data-testid="search-leave" aria-label="离开搜箱，稍后查看">${pageArt('search-leave', 'search-hit-img')}<span class="search-hit-label">离开，稍后查看</span></button>`;
}

function searchSideHead(ctx: Ctx, boxTypeId: string | null, revealHtml: string | null, statusHtml: string, sizeHtml: string): string {
  const typeArt = boxTypeId === null ? '' : pageArt('search-boxtype', 'search-type-img') || img(crateAsset(boxTypeId), 'search-type-img', 48);
  return `<div class="search-side-head">
    <h2 class="search-side-title" aria-hidden="true">搜　箱</h2>
    <span class="search-rule" style="${searchPx(SEARCH_LAYOUT.divider1)}" aria-hidden="true"></span>
    ${boxTypeId === null ? '' : `<div class="search-side-type" style="${searchPx(SEARCH_LAYOUT.typeRow)}"><span class="search-type-art" aria-hidden="true">${typeArt}</span><b>${esc(boxLabel(ctx, boxTypeId))}</b></div>
    <span class="search-rule" style="${searchPx(SEARCH_LAYOUT.divider2)}" aria-hidden="true"></span>`}
    ${revealHtml === null ? '' : `<p class="search-side-reveal" style="${searchPx(SEARCH_LAYOUT.reveal)}">${revealHtml}</p>`}
    <p class="search-side-status" style="${searchPx(SEARCH_LAYOUT.status)}" data-testid="search-status">${statusHtml}</p>
    <p class="search-side-size" style="${searchPx(SEARCH_LAYOUT.size)}" data-testid="search-size">${sizeHtml}</p>
  </div>`;
}

function searchSide(inner: string, actions: string, extraClass = ''): string {
  return `<aside class="search-side${extraClass}" data-testid="search-info" aria-label="搜箱信息">
    <span class="search-side-material-hold" style="${searchPx(SEARCH_LAYOUT.side)}" aria-hidden="true">${pageArt('search-panel-material', 'search-side-material')}</span>
    ${inner}${actions}</aside>`;
}

function searchShell(ctx: Ctx, inner: string): string {
  return `<div class="search-bench" data-testid="search-bench"><section class="search-stage" data-testid="search-stage" aria-label="搜箱">
    <h1 class="sr" tabindex="-1">搜箱</h1>
    <div class="search-art" aria-hidden="true">${searchDesk().html}${pageArt('search-shell', 'search-shell-art')}</div>
    <div class="search-hit-layer">${searchBack(ctx)}${searchClose()}</div>
    ${inner}
  </section></div>`;
}

/** 活动态：真实 entry.cells 放入 717×643 视窗；4 列、行数按 layout.h，超出 4 行只在视窗内滚动。 */
function searchActive(ctx: Ctx, s: GameState, box: BoxSession): string {
  const opening = box.status === 'opening';
  const tall = box.layout.h > SEARCH_GRID_ROWS;
  const rows = box.layout.h;
  const boardHeight = tall ? Math.round(SEARCH_CELL_H * rows * 100) / 100 : SEARCH_LAYOUT.grid[3];
  const plate = tall ? '' : pageArt('search-empty-grid', 'search-grid-art');
  const gridCells = Array.from({ length: box.layout.w * rows }, (_, i) => {
    const col = (i % box.layout.w) + 1;
    const row = Math.floor(i / box.layout.w) + 1;
    return `<span class="box-grid-cell" aria-hidden="true" style="grid-column:${col};grid-row:${row}">${tall ? pageArt('search-empty-cell', 'cell-art') : ''}</span>`;
  }).join('');
  const entries = box.entries.map((entry, i) => (i < box.revealIndex ? revealedCell(ctx, s, box, i) : maskedCell(box, i, tall))).join('');
  const status = opening ? '正在开箱' : `第 ${box.revealIndex + 1} 件搜寻中`;
  const size = `箱内 ${box.layout.w} 列 × ${rows} 行${tall ? ' · 格盘内滚动' : ''}`;
  const reveal = `已揭晓 <b class="num">${box.revealIndex}/${box.entries.length}</b>`;
  const notes = `<div class="search-side-notes" style="${searchPx(SEARCH_LAYOUT.notes)}">
    <p class="search-side-note">整箱揭晓后自动入库<br>搜箱中，履约计时暂停</p>
    <details class="search-notes"><summary>搜箱与暂停说明</summary><div class="search-notes-body">
      <p>已知件数与占格；未揭晓物品不显示名称或品质。</p>
      <p>离开本页搜索继续；切到其他标签页或最小化时暂停。</p>
      <p>搜箱中补单与收购清单刷新同样暂停，整箱入库后恢复。</p>
      <p>揭晓顺序与格位来自购买时锁定的箱内布局，刷新或重开不重排。</p>
    </div></details>
  </div>`;
  return searchShell(ctx, `<div class="search-board${tall ? ' is-tall' : ''}${opening ? ' is-opening' : ''}" data-testid="physical-box" data-opening="${opening}">
      <span class="sr" data-testid="box-layout">箱内 ${box.layout.w} 列 × ${rows} 行</span>
      <div class="search-board-scroll" style="${searchPx(SEARCH_LAYOUT.grid)}">
        ${plate}
        <div class="box-board" style="--box-cols:${box.layout.w};--box-rows:${rows};--board-h:${boardHeight}px" data-testid="box-board">${gridCells}${entries}</div>
      </div>
    </div>
    ${searchSide(`${searchSideHead(ctx, box.boxTypeId, reveal, status, size)}${notes}`, `<div class="search-side-actions" style="${searchPx(SEARCH_LAYOUT.leave)}">${searchLeave()}</div>`)}`);
}

/** 完成态：同一桌面与空箱壳；中央格盘位置改为已入库清单，右纸真实件数与后续动作。 */
function searchDone(ctx: Ctx, s: GameState, last: NonNullable<Ctx['ui']['lastBox']>): string {
  const items = last.itemIds.map((id) => s.inventory.items[id]);
  const hasComp = items.some((it) => it?.kind === 'component');
  const count = last.itemIds.length;
  const list = last.itemIds
    .map((id, i) => {
      const it = s.inventory.items[id];
      if (it === undefined) return `<li class="search-done-row">#${i + 1} 已出售或已交付</li>`;
      // #120：增强件效果按实例路径／等级显示（升级模式定义上不挂效果）。
      const effect = it.kind === 'component' ? `<span class="search-done-effect">${esc(instanceEffectText(ctx.config, it).join('；'))}</span>` : '';
      return `<li class="search-done-row">#${i + 1} ${instanceVisual(it, 76)}<b>${esc(instanceLabel(ctx.config, it))}</b> ${qualityBadge(it.quality)}${effect}</li>`;
    })
    .join('');
  const actions = `<div class="search-side-actions" style="${searchPx(SEARCH_LAYOUT.actions)}">
      <button type="button" class="search-act" data-action="nav" data-arg="inventory">去库存</button>
      ${hasComp ? '<button type="button" class="search-act" data-action="nav" data-arg="workshop">去改装</button>' : ''}
      <button type="button" class="search-act" data-action="go-buyback">去收购清单</button>
      <button type="button" class="search-act primary" data-action="nav" data-arg="shop" data-testid="search-buy-again">再买一箱</button>
    </div>`;
  const notes = `<div class="search-side-notes" style="${searchPx(SEARCH_LAYOUT.notes)}">
    <p class="search-side-note">整箱入库后可直接去库存、改装或收购；也可再买一箱。</p>
    <p class="search-side-fine">搜箱中暂停的履约计时、补单与收购清单刷新已恢复。</p>
  </div>`;
  return searchShell(ctx, `<div class="search-board search-board-done">
      <section class="search-done" data-testid="box-done">
        <h2>${icon('check')}${esc(boxLabel(ctx, last.boxTypeId))}：${count} 件已揭晓 · 已入库</h2>
        <p class="search-done-note">按入库顺序列出；完成时没有保留格位快照，不重建原箱位置。</p>
        <ul class="done-list">${list}</ul>
      </section>
    </div>
    ${searchSide(`${searchSideHead(ctx, last.boxTypeId, `共 <b class="num">${count}</b> 件已入库`, '整箱已自动入库，无需领取', '本次不重建原箱格位')}${notes}`, actions)}`);
}

/** 无任务：同一桌面与空箱壳，空格盘 + 空态说明；不冒称上一箱仍在。 */
function searchEmpty(ctx: Ctx): string {
  const notes = `<div class="search-side-notes" style="${searchPx(SEARCH_LAYOUT.notes)}">
    <p class="search-side-note">买了旧货箱才会在这里逐件揭晓。</p>
    <p class="search-side-fine">离开页面搜索继续；切到其他标签页或最小化时暂停。</p>
  </div>`;
  const actions = `<div class="search-side-actions" style="${searchPx(SEARCH_LAYOUT.leave)}">
    <button type="button" class="search-act primary" data-action="nav" data-arg="shop" data-testid="search-go-shop">去旧货铺淘货</button>
  </div>`;
  return searchShell(ctx, `<div class="search-board search-board-empty">
      <div class="search-board-scroll" style="${searchPx(SEARCH_LAYOUT.grid)}">${pageArt('search-empty-grid', 'search-grid-art')}</div>
    </div>
    ${searchSide(`${searchSideHead(ctx, null, null, '搜箱任务空闲', '整箱揭晓后自动入库，无需领取')}${notes}`, actions)}`);
}

export function renderSearch(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const box = s.boxes;
  if (box !== null) return searchActive(ctx, s, box);
  const last = ctx.ui.lastBox;
  if (last === null) return searchEmpty(ctx);
  return searchDone(ctx, s, last);
}
