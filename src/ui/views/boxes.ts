// 箱子商店与搜箱（03-ui-ux.md §7—§8）。搜箱进度只读 state.boxes（领域 Tick 推进）；
// 未揭晓件只显示序号与占格，不读取其物品定义；当前件只显示已用时间（总耗时与品质相关，不显示）。

import type { BoxSession, GameState } from '../../domain';
import { assetUrl, crateAsset, icon, img } from '../assets';
import { available, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { effectText, esc, itemDef, itemName, money, qualityBadge, qualityText, seconds } from '../format';
import { warehouseBack } from './warehouse';

function boxLabel(ctx: Ctx, boxTypeId: string): string {
  return ctx.config.boxes.types.find((b) => b.id === boxTypeId)?.label ?? boxTypeId;
}

export function renderShop(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const sc = ctx.scale;
  const types = ctx.config.boxes.types;
  if (types.length === 0) return '<p class="empty">箱子暂不可购买</p>';
  const cards = types.map((box) => {
    const counts = box.countWeights.map((c) => c.count);
    const range = `${Math.min(...counts)}—${Math.max(...counts)} 件`;
    const qualities = box.qualityWeights.map((q) => qualityText(q.qualityId)).join('、');
    const t = trial(ctx, { type: 'BuyBox', boxTypeId: box.id });
    let reason = t.ok ? '' : t.reason;
    let extra = '';
    if (!t.ok && t.code === 'E_INSUFFICIENT_FUNDS') {
      reason = `还差 ${money(box.priceMinor - available(s), sc)} 资金`;
      extra = '<button type="button" data-action="nav" data-arg="inventory">去库存散卖</button>';
    } else if (!t.ok && t.code === 'E_BOX_ACTIVE') {
      reason = '已有搜箱任务，整箱入库后才能再买';
      extra = '<button type="button" data-action="nav" data-arg="search">去搜箱</button>';
    }
    return `<article class="shop-card" data-key="box-${box.id}" data-testid="shop-${box.id}">
      <div class="crate">${img(crateAsset(box.id), 'crate-img')}</div>
      <h3>${esc(box.label)}</h3>
      <p class="price">价格 <b class="num">${money(box.priceMinor, sc)}</b> 币</p>
      <ul class="box-facts"><li>件数 ${range} · 箱格 ${box.gridCells}</li><li>可能品质：${esc(qualities)}</li>
        <li>可能获得组件或杂物；不保证获得升级物品或有用物品。</li></ul>
      ${available(s) >= box.priceMinor ? `<p class="muted">购买后可用 <span class="num">${money(available(s) - box.priceMinor, sc)}</span> 币</p>` : ''}
      <div class="card-actions"><button type="button" class="primary" data-action="buy-box" data-arg="${box.id}"${t.ok ? '' : ' disabled'}>购买并搜箱</button>
      ${reason ? `<p class="reason">${icon('info')}${esc(reason)} ${extra}</p>` : ''}</div></article>`;
  });
  return `<div class="shop-yard" data-testid="shop-yard">
    <div class="page-head"><h1 tabindex="-1">箱子商店</h1><div class="page-head-actions">${warehouseBack(ctx)}<button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    <p class="pool-line">可用资金 <b class="num">${money(available(s), sc)}</b> 币 · 同时只能搜一个箱子 · 购买时即定内容，整箱揭晓后自动入库。箱型外观不代表品质高低；不公布精确掉率。</p>
    <div class="card-grid three">${cards.join('')}</div>
  </div>`;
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
    return `<div class="box-item revealed${fresh ? ' fresh' : ''}" data-key="e${index}" style="${style}" data-testid="box-entry-${index}">
      <span class="ordinal">#${n}</span>${img(assetUrl(item?.kind === 'component' ? 'icon-wrench' : 'icon-inventory'), 'thumb', 28)}
      <b>${esc(name)}</b>${item ? qualityBadge(item.quality) : ''}<span class="muted">${item?.kind === 'component' ? '组件' : '杂物'} · 占 ${w * h} 格</span></div>`;
  }
  if (index === box.revealIndex && box.status === 'revealing') {
    return `<div class="box-item searching" data-key="e${index}" style="${style}" data-testid="box-entry-${index}">
      <span class="ordinal">#${n}</span><b>搜寻中</b><span class="num">已用 ${seconds(Math.floor(box.revealElapsedMs / 100) * 100)}</span>
      <span class="scan" aria-hidden="true"></span></div>`;
  }
  return `<div class="box-item unknown" data-key="e${index}" style="${style}" data-testid="box-entry-${index}"><span class="ordinal">#${n}</span><b aria-label="未揭晓">?</b><span class="muted">占 ${w * h} 格</span></div>`;
}

export function renderSearch(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const head = `<div class="page-head"><h1 tabindex="-1">搜箱</h1><div class="page-head-actions">${warehouseBack(ctx)}<button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>`;
  const bench = (body: string): string => `<div class="search-bench" data-testid="search-bench">${body}</div>`;
  const box = s.boxes;
  if (box === null) {
    const last = ctx.ui.lastBox;
    if (last === null) {
      return bench(`${head}<p class="empty">没有正在搜索的箱子。</p><button type="button" class="primary" data-action="nav" data-arg="shop">去箱子商店</button>`);
    }
    const items = last.itemIds.map((id) => s.inventory.items[id]);
    const hasComp = items.some((it) => it?.kind === 'component');
    return bench(`${head}<section class="box-done" data-testid="box-done"><h2>${icon('check')}${esc(boxLabel(ctx, last.boxTypeId))}：${last.itemIds.length} 件已揭晓 · 已入库</h2>
      <ul class="done-list">${last.itemIds
        .map((id, i) => {
          const it = s.inventory.items[id];
          if (it === undefined) return `<li>#${i + 1} 已出售或已交付</li>`;
          const def = itemDef(ctx.config, it.defId);
          return `<li>#${i + 1} <b>${esc(itemName(ctx.config, it.defId))}</b> ${qualityBadge(it.quality)} ${def && def.kind === 'component' ? `<span class="muted">${esc(effectText(ctx.config, def).join('；'))}</span>` : ''}</li>`;
        })
        .join('')}</ul>
      <div class="card-actions">${hasComp ? '<button type="button" class="primary" data-action="nav" data-arg="workshop">去改装</button>' : ''}
      <button type="button" data-action="nav" data-arg="inventory">去库存</button><button type="button" data-action="nav" data-arg="shop">再买一箱</button></div></section>`);
  }
  const opening = box.status === 'opening';
  const progress = opening ? Math.min(100, Math.floor((s.timers.boxOpenElapsedMs / Math.max(1, ctx.config.boxes.openMs)) * 100)) : null;
  const status = opening
    ? `正在开箱 <span class="num">${progress}%</span>`
    : `第 <b class="num">${box.revealIndex + 1}</b> 件搜寻中 · 已揭晓 <b class="num">${box.revealIndex}/${box.entries.length}</b>`;
  const cells = box.entries.map((_, i) => entryCell(ctx, s, box, i)).join('');
  return bench(`${head}<div class="search-layout">
    <div class="box-board" style="grid-template-columns:repeat(${box.layout.w}, 1fr);grid-template-rows:repeat(${box.layout.h}, 72px)" data-testid="box-board">${cells}</div>
    <section class="search-info"><h2>${img(crateAsset(box.boxTypeId), 'crate-mini', 48)}${esc(boxLabel(ctx, box.boxTypeId))} · 发现 ${box.entries.length} 件物品</h2>
      <p data-testid="search-status">${status}</p>
      ${opening ? `<div class="bar"><span style="width:${progress}%"></span></div>` : ''}
      <p>${icon('clock')}履约计时与补单：<b>暂停</b>（整箱入库后恢复）</p>
      <p class="muted">已知件数与占格；未揭晓物品不显示名称或品质。离开本页搜索继续；切到其他标签页或最小化时暂停。整箱揭晓后自动入库，无需领取。</p>
      <div class="card-actions"><button type="button" data-action="nav" data-arg="scene">离开，稍后查看</button></div></section></div>`);
}
