// 应用外壳：顶部资金／保存状态、横幅、左侧导航、右侧经营栏（03-ui-ux.md §2—§3）。

import { demandAvailable, ORDER_WARNING_MS } from '../../domain';
import type { GameState, Order, OrderDemand } from '../../domain';
import { icon } from '../assets';
import { NAV_PAGES, available } from '../ctx';
import type { Ctx } from '../ctx';
import { clock, duration, esc, fruitName, itemName, money, SLOT_NAMES, signedMoney } from '../format';

export const TEMPLATE_NAMES: Record<string, string> = { small: '小单', medium: '中单', large: '大单', salvage: '回收单' };

export function orderTitle(order: Order): string {
  const n = Number(order.id.replace(/\D/g, ''));
  return `订单 #${Number.isFinite(n) ? n : order.id} · ${TEMPLATE_NAMES[order.templateId] ?? order.templateId}`;
}

/** 需求“已有”数量：领域 demandAvailable（与交单校验同源），UI 不自行判断实例可用性。 */
export const demandOwned = (state: GameState, d: OrderDemand): number => demandAvailable(state, d);

export function demandLabel(ctx: Ctx, d: OrderDemand): string {
  return d.kind === 'fruit' ? fruitName(d.fruitId) : itemName(ctx.config, d.defId);
}

/** “苹果 已有6／需要8（缺2）”。 */
export function demandLine(ctx: Ctx, state: GameState, d: OrderDemand): string {
  const owned = demandOwned(state, d);
  const short = Math.max(0, d.qty - owned);
  const tail = short > 0 ? `<span class="short">缺 ${short}</span>` : '<span class="enough">够</span>';
  return `<span class="demand"><b>${esc(demandLabel(ctx, d))}</b> 已有 <span class="num">${owned}</span>／需要 <span class="num">${d.qty}</span> ${tail}</span>`;
}

function saveStatus(ctx: Ctx): { text: string; cls: string } {
  const { status } = ctx;
  switch (status.mode) {
    case 'writer': {
      if (status.lastSave === null) return { text: '尚未保存', cls: 'warn' };
      const pending = ctx.unsaved ? ' · 计时待写入' : '';
      return { text: `已保存 ${clock(status.lastSave.savedAt)}${pending}`, cls: 'ok' };
    }
    case 'save-failed':
      return { text: '保存失败 · 未落盘', cls: 'error' };
    case 'verify':
      return { text: '正在核对存档…', cls: 'warn' };
    case 'readonly':
      return { text: '只读副本', cls: 'warn' };
    case 'starting':
      return { text: '加载中…', cls: 'warn' };
    case 'recovery':
      return { text: '存档无法加载', cls: 'error' };
    case 'too-new':
      return { text: '存档版本过新', cls: 'error' };
  }
}

export function renderTop(ctx: Ctx): string {
  const s = ctx.state;
  const sc = ctx.scale;
  const funds =
    s === null
      ? '<span class="funds-empty">资金：未加载</span>'
      : `<span class="fund"><span class="label">可用</span> <b class="num" data-testid="available">${money(available(s), sc)}</b></span>
         <span class="fund"><span class="label">冻结</span> <b class="num" data-testid="frozen">${money(s.wallet.frozen, sc)}</b></span>
         <span class="fund"><span class="label">总资金</span> <b class="num" data-testid="cash">${money(s.wallet.cash, sc)}</b> <span class="unit">币</span></span>`;
  const coin = ctx.ui.coin;
  const coinFx =
    coin === null
      ? ''
      : `<span class="coin-fx ${coin.delta > 0 ? 'gain' : 'loss'}" data-key="coin-${coin.key}" aria-hidden="true">${signedMoney(coin.delta, sc)}</span>`;
  const save = saveStatus(ctx);
  return `
    <div class="brand"><span class="brand-mark" aria-hidden="true">★</span> 复古水果机 <small>订单经营</small></div>
    <div class="funds" aria-label="资金">${icon('coin', 'icon coin-icon')}${funds}${coinFx}</div>
    <div class="save-state ${save.cls}" data-testid="save-state">${icon(save.cls === 'ok' ? 'check' : 'lock')}<span>${esc(save.text)}</span></div>
    <div class="top-actions">
      <button type="button" data-action="nav" data-arg="recovery" ${ctx.ui.page === 'recovery' ? 'aria-current="page"' : ''}>${icon('recycle')}恢复</button>
      <button type="button" data-action="nav" data-arg="settings" ${ctx.ui.page === 'settings' ? 'aria-current="page"' : ''}>设置</button>
      <button type="button" data-action="nav" data-arg="help" aria-keyshortcuts="?" ${ctx.ui.page === 'help' ? 'aria-current="page"' : ''}>${icon('info')}帮助 <kbd>?</kbd></button>
    </div>`;
}

export function renderBanner(ctx: Ctx): string {
  const { status } = ctx;
  const parts: string[] = [];
  const detail = status.lastError ? `<span class="detail">${esc(status.lastError)}</span>` : '';
  if (status.mode === 'save-failed') {
    parts.push(`<div class="banner error" role="alert" data-testid="banner-save-failed">
      <b>进度尚未保存，请保持页面打开。</b> 经营操作已暂停，仍可浏览。${detail}
      <span class="banner-actions"><button type="button" class="primary" data-action="save-retry">重试保存</button>
      <button type="button" data-action="nav" data-arg="recovery">查看恢复</button></span></div>`);
  } else if (status.mode === 'verify') {
    parts.push(`<div class="banner warn" role="alert" data-testid="banner-verify">
      <b>正在核对进度：保存结果未知。</b> 核对完成前不能操作，请勿重复提交。${detail}
      <span class="banner-actions"><button type="button" class="primary" data-action="save-reconcile">核对存档</button></span></div>`);
  } else if (status.mode === 'readonly') {
    const why: Record<string, string> = {
      'other-tab': '另一个标签页正在经营此存档',
      'handed-over': '经营权已交给另一个标签页',
      'stale-writer': '存档已被更新的页面写入，本页失去写入资格',
      'no-web-locks': '此浏览器不支持标签页互斥锁，为防止覆盖进度只读打开',
    };
    const canTake = status.readonlyReason !== 'no-web-locks';
    parts.push(`<div class="banner warn" role="status" data-testid="banner-readonly">
      <b>当前是只读副本。</b> ${esc(why[status.readonlyReason ?? ''] ?? '本页不持有写入权')}；显示的是读取时的进度，不会计时或保存。${detail}
      <span class="banner-actions">${canTake ? '<button type="button" class="primary" data-action="takeover">在本页继续经营</button>' : ''}
      <button type="button" data-action="refresh">刷新查看</button></span></div>`);
  }
  if (ctx.ui.replaceBackup !== null) {
    const rb = ctx.ui.replaceBackup;
    const head =
      rb.reason === 'unknown'
        ? `<b>${rb.label}写入结果未知，存档可能已被替换。</b> 已尝试下载${rb.label}前的原存档备份；它可能是原存档的唯一副本，后续保存会覆盖旧槽。`
        : `<b>${rb.label}前的原存档未能写入本地备份。</b> 已尝试下载备份文件；它是原存档的唯一副本，后续保存会覆盖旧槽。`;
    parts.push(`<div class="banner error" role="alert" data-testid="banner-replace-backup" data-reason="${rb.reason}">
      ${head}请确认文件已保存；需要找回时在“设置”中导入该文件即可。
      <span class="banner-actions"><button type="button" class="primary" data-action="backup-download">再次下载原存档备份</button>
      <button type="button" data-action="backup-dismiss">我已保存备份</button></span></div>`);
  }
  if (status.notices.includes('backup-slot-used')) {
    const kept = status.corruptBackupKey !== null;
    parts.push(`<div class="banner info" role="status" data-testid="banner-backup">已从备份槽恢复，可能损失最近一次保存。${
      kept
        ? '损坏的槽原文已另行备份，可在“恢复”页导出。<span class="banner-actions"><button type="button" data-action="nav" data-arg="recovery">去恢复页</button></span>'
        : '损坏的槽原文未能另行备份，可能已被后续保存覆盖；可尝试导出两槽现存原文。<span class="banner-actions"><button type="button" data-action="export-raw">导出两槽原文</button></span>'
    }</div>`);
  }
  if (ctx.ui.offline !== null) {
    parts.push(`<div class="banner info" role="status" data-testid="banner-offline">
      <b>欢迎回来。</b> 页面隐藏期间履约计时、补单与搜箱均已暂停（${esc(duration(ctx.ui.offline.hiddenMs))}）。
      ${ctx.ui.offline.lines.map((l) => `<span class="detail">${esc(l)}</span>`).join('')}
      <span class="banner-actions"><button type="button" data-action="offline-dismiss">继续经营</button></span></div>`);
  }
  return parts.join('');
}

export function renderNav(ctx: Ctx): string {
  const box = ctx.state?.boxes ?? null;
  const items = NAV_PAGES.map((p, i) => {
    const current = ctx.ui.page === p.id ? ' aria-current="page"' : '';
    let badge = '';
    if (p.id === 'search' && box !== null) badge = `<span class="badge">${box.status === 'opening' ? '开箱中' : `${box.revealIndex}/${box.entries.length}`}</span>`;
    if (p.id === 'orders' && ctx.state !== null && ctx.state.orders.active.length > 0) badge = `<span class="badge">履约 ${ctx.state.orders.active.length}</span>`;
    return `<li><button type="button" class="nav-btn" data-action="nav" data-arg="${p.id}" aria-keyshortcuts="Alt+${i + 1}"${current}>
      ${icon(p.icon)}<span class="nav-label">${esc(p.label)}</span><kbd>Alt+${i + 1}</kbd>${badge}</button></li>`;
  });
  return `<ul>${items.join('')}</ul>`;
}

export function renderSide(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<section class="side-card"><h2>经营栏</h2><p class="muted">进度未加载</p></section>';
  const active = s.orders.active
    .map((id) => s.orders.byId[id])
    .filter((o): o is Order => o !== undefined)
    .sort((a, b) => (a.remainingMs ?? 0) - (b.remainingMs ?? 0));
  const next = active[0];
  let orderCard: string;
  if (next === undefined) {
    orderCard = `<p class="muted">暂无履约订单 · 去订单板看看</p>`;
  } else {
    const ready = next.demands.every((d) => demandOwned(s, d) >= d.qty);
    const near = (next.remainingMs ?? 0) <= ORDER_WARNING_MS;
    orderCard = `<p class="side-order-title">${esc(orderTitle(next))}</p>
      <p class="timer ${near ? 'near' : ''}">${icon('clock')}剩余 <b class="num">${duration(next.remainingMs ?? 0)}</b>${near ? ' · 即将超时' : ''}${s.boxes !== null ? ' · 搜箱中暂停' : ''}</p>
      <ul class="demands">${next.demands.map((d) => `<li>${demandLine(ctx, s, d)}</li>`).join('')}</ul>
      <p class="${ready ? 'enough' : 'short'}">${ready ? '可交：库存已够一次交齐' : '缺货：还不能交单'}</p>
      ${active.length > 1 ? `<p class="muted">另有 ${active.length - 1} 单履约中</p>` : ''}`;
  }
  const fruits = ctx.config.fruits.filter((f) => (s.inventory.fruits[f.id] ?? 0) > 0);
  const warehouse = Object.values(s.inventory.items).filter((it) => it.location === 'warehouse');
  const junk = warehouse.filter((it) => it.kind === 'junk').length;
  const comps = warehouse.filter((it) => it.kind === 'component').length;
  const fruitList =
    fruits.length === 0
      ? '<p class="muted">尚无水果，去机台下注</p>'
      : `<ul class="chips">${fruits.map((f) => `<li>${esc(fruitName(f.id))} <b class="num">${s.inventory.fruits[f.id]}</b></li>`).join('')}</ul>`;
  const box = s.boxes;
  const boxLine =
    box === null
      ? ''
      : `<section class="side-card search-card"><h2>搜箱进度</h2>
        <p>${box.status === 'opening' ? '正在开箱…' : `已揭晓 <b class="num">${box.revealIndex}/${box.entries.length}</b>`} · 履约计时暂停</p>
        <button type="button" data-action="nav" data-arg="search">去搜箱</button></section>`;
  const names = SLOT_NAMES(ctx.config);
  const slots = ctx.config.components.slots
    .map((slot) => {
      const id = s.machine.slots[slot] ?? null;
      const item = id === null ? undefined : s.inventory.items[id];
      return `<li><span class="muted">${esc(names[slot] ?? slot)}</span> ${item ? esc(itemName(ctx.config, item.defId)) : '空'}</li>`;
    })
    .join('');
  return `
    <section class="side-card" aria-labelledby="side-order"><h2 id="side-order">${icon('order')}最近到期订单</h2>${orderCard}
      <button type="button" data-action="nav" data-arg="orders">${next ? '查看／去交单' : '去订单板'}</button></section>
    ${boxLine}
    <section class="side-card" aria-labelledby="side-inv"><h2 id="side-inv">${icon('inventory')}库存摘要</h2>${fruitList}
      <p class="muted">杂物 ${junk} 件 · 未装组件 ${comps} 件</p>
      <button type="button" data-action="nav" data-arg="inventory">去库存</button></section>
    <section class="side-card" aria-labelledby="side-slots"><h2 id="side-slots">${icon('wrench')}组件槽</h2><ul class="slot-sum">${slots}</ul>
      <button type="button" data-action="nav" data-arg="workshop">去改装</button></section>`;
}
