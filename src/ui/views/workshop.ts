// 三槽改装（03-ui-ux.md §9）。安装前后对比用领域导出的 installedComponents／computeModifiers 计算，
// 可否安装（同名、RTP 上限、搜箱中等）以 InstallComponent 试算结果为准；UI 不复写规则。

import { computeModifiers, installedComponents, scaleFloor } from '../../domain';
import type { GameState, ItemInstance, Modifiers } from '../../domain';
import { assetUrl, icon, img } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { effectText, esc, itemDef, itemName, money, qualityBadge, ratioText, SLOT_NAMES, symbolName } from '../format';
import { itemVisual } from '../item-visual';

function share(ctx: Ctx, mods: Modifiers, symbolId: string): number {
  const total = mods.weights.reduce((a, w) => a + w, 0);
  const hit = ctx.config.machine.cells.reduce((a, c, i) => a + (c.symbolId === symbolId ? (mods.weights[i] ?? 0) : 0), 0);
  return total === 0 ? 0 : hit / total;
}

const pct = (v: number): string => `${(v * 100).toFixed(2)}%`;

function compareRows(ctx: Ctx, before: Modifiers, after: Modifiers): string {
  const rows: string[] = [];
  const line = (label: string, a: Modifiers['cost'], b: Modifiers['cost'], note = ''): void => {
    const same = a.num * b.den === b.num * a.den;
    rows.push(`<tr${same ? '' : ' class="changed"'}><th scope="row">${label}</th><td class="num">${ratioText(a)}</td><td class="num">${ratioText(b)}</td><td>${same ? '不变' : '变化'}${note}</td></tr>`);
  };
  const coin = ctx.config.machine.bet.coinMinor;
  const one = (r: Modifiers['cost']): string => money(scaleFloor(coin, r), ctx.scale);
  line('下注费用', before.cost, after.cost, `（单押 1 注：${one(before.cost)} → ${one(after.cost)} 币）`);
  line('奖励价值', before.yield, after.yield);
  line('水果／尾数回收', before.recycle, after.recycle);
  line('接单报酬', before.orderReward, after.orderReward, '（接单时锁定）');
  line('揭晓耗时', before.reveal, after.reveal, '（购买时锁定）');
  const symbols = new Set([...before.applied, ...after.applied].filter((m) => m.layer === 'weight').map((m) => m.symbolId ?? ''));
  for (const sym of symbols) {
    const a = share(ctx, before, sym);
    const b = share(ctx, after, sym);
    rows.push(`<tr class="${a === b ? '' : 'changed'}"><th scope="row">${esc(symbolName(sym))}落点</th><td class="num">${pct(a)}</td><td class="num">${pct(b)}</td><td>项目组件修正（配置权重，非原机概率）</td></tr>`);
  }
  const table = (body: string): string => `<table class="compare"><thead><tr><th scope="col">项目</th><th scope="col">当前</th><th scope="col">安装后</th><th scope="col">说明</th></tr></thead><tbody>${body}</tbody></table>`;
  const changed = rows.filter(row => row.includes('class="changed"'));
  return `${changed.length ? table(changed.join('')) : '<p>各项效果不变。</p>'}
    ${changed.length && changed.length < rows.length ? '<p class="muted">其余效果不变。</p>' : ''}
    <button type="button" class="all-effects-toggle" data-action="ws-details" aria-expanded="${ctx.ui.workshopDetails}">${ctx.ui.workshopDetails ? '收起全部效果' : '查看全部效果'}</button>
    ${ctx.ui.workshopDetails ? `<div class="all-effects">${table(rows.join(''))}<p class="muted">组件不改变配置倍率。系数为合成后的乘数，×1 表示无修正。</p></div>` : ''}`;
}

function slotCard(ctx: Ctx, s: GameState, slotId: string, name: string, selected: boolean): string {
  const id = s.machine.slots[slotId] ?? null;
  const item = id === null ? undefined : s.inventory.items[id];
  const fx = ctx.ui.installed?.slotId === slotId ? ' installed-fx' : '';
  return `<article class="slot-card${item ? '' : ' empty'}${selected ? ' selected' : ''}${fx}" data-key="slot-${slotId}" data-testid="slot-${slotId}">
    <button type="button" class="slot-pick" data-action="ws-slot" data-arg="${slotId}" aria-pressed="${selected}" aria-label="选择${esc(name)}，${item ? esc(itemName(ctx.config, item.defId)) : '空槽'}">
      ${item ? itemVisual({ kind: 'item', defId: item.defId, quality: item.quality, size: 56, fallback: img(assetUrl('icon-wrench'), 'slot-img', 40) }) : img(assetUrl('slot-empty'), 'slot-img', 40)}
      <b>${esc(name)} · 通用槽</b><span>${item ? esc(itemName(ctx.config, item.defId)) : '空槽'}</span>
      ${item ? qualityBadge(item.quality) : '<span class="muted">可装任意组件</span>'}
    </button></article>`;
}

function installPreview(ctx: Ctx, s: GameState, selected: ItemInstance | null, slotId: string, name: string): string {
  const replacedId = s.machine.slots[slotId] ?? null;
  const replaced = replacedId === null ? undefined : s.inventory.items[replacedId];
  const un = trial(ctx, { type: 'UninstallComponent', slotId });
  const installedDef = replaced ? itemDef(ctx.config, replaced.defId) : undefined;
  const installed = replaced ? `<div class="installed-detail"><p>${itemVisual({ kind: 'item', defId: replaced.defId, quality: replaced.quality, size: 32, fallback: '' })}当前${esc(name)}：<b>${esc(itemName(ctx.config, replaced.defId))}</b> ${qualityBadge(replaced.quality)}</p>
    <ul class="effects">${installedDef ? effectText(ctx.config, installedDef).map(t => `<li>${esc(t)}</li>`).join('') : ''}</ul>
    <button type="button" data-action="ws-uninstall" data-arg="${slotId}"${un.ok ? '' : ' disabled'}>卸下回仓</button>
    ${un.ok ? '' : `<p class="reason">${esc(un.reason)}</p>`}</div>` : `<p class="muted">${esc(name)}为空槽。</p>`;
  if (selected === null) return `<h2>${esc(name)} · 通用槽</h2>${installed}<p class="muted">选择待装组件，查看安装前后变化。</p>`;
  const def = itemDef(ctx.config, selected.defId);
  const before = computeModifiers(installedComponents(s.machine.slots, s.inventory.items, ctx.config), ctx.config);
  const t = trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId });
  let after: Modifiers | null = null;
  try {
    after = computeModifiers(installedComponents({ ...s.machine.slots, [slotId]: selected.id }, s.inventory.items, ctx.config), ctx.config);
  } catch { /* 无法组合时仍显示领域试算的真实拒绝原因。 */ }
  // 大图外壳恒定存在：坏图回退为空时只清空外壳内容，后续兄弟节点（卸下按钮）不被重排或重建，焦点保留。
  return `<div class="ws-detail-art">${itemVisual({ kind: 'item', defId: selected.defId, quality: selected.quality, size: 72, fallback: '' })}</div><h2>${esc(itemName(ctx.config, selected.defId))} ${qualityBadge(selected.quality)}</h2>
    <ul class="effects">${def ? effectText(ctx.config, def).map(t => `<li>${esc(t)}</li>`).join('') : ''}</ul>
    <section class="slot-preview" data-key="pv-${slotId}" data-testid="preview-${slotId}"><h3>装入${esc(name)}</h3>
      <p>${replaced ? `替换后，${esc(itemName(ctx.config, replaced.defId))} 回到仓库` : '空槽安装，无旧件'}</p>
      ${after ? `<div class="compare-scroll" role="region" aria-label="安装前后效果对比" tabindex="0">${compareRows(ctx, before, after)}</div>` : ''}
      <button type="button" class="primary" data-action="ws-install" data-arg="${slotId}"${t.ok ? '' : ' disabled'}>${replaced ? '替换安装' : '安装'}到${esc(name)}</button>
      ${t.ok ? '' : `<p class="reason" data-testid="install-reason-${slotId}">${icon('info')}${esc(t.reason)}</p>`}
    </section>${installed}`;
}

export function renderWorkshop(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const tutorialId = s.flags.tutorialItemId;
  const spare = tutorialId === null ? undefined : s.inventory.items[tutorialId];
  const tutorial = tutorialId === null ? '' : `<section class="tutorial-spare" data-testid="tutorial-spare">
    <h2>教程备件：回收分拣器（0 币安装）</h2>
    <p>${spare === undefined ? '已出售；不会补发，后续可从旧货箱寻找组件。' : spare.location === 'installed' ? '已安装；水果与尾数回收 ×1.03。' : '未安装 · 绿色组件 · 店内存货。选中备件，再装入任一槽位。出售后不会补发。'}</p>
    ${spare?.location === 'warehouse' ? `<button type="button" data-action="ws-pick" data-arg="${esc(tutorialId)}">选择教程备件</button>` : ''}
  </section>`;
  const names = SLOT_NAMES(ctx.config);
  const slotId = ctx.config.components.slots.find(id => id === ctx.ui.selectedSlot) ?? ctx.config.components.slots[0];
  const candidates = Object.values(s.inventory.items)
    .filter((i): i is ItemInstance => i.kind === 'component' && i.location === 'warehouse')
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const selected = candidates.find((c) => c.id === ctx.ui.selectedComponent) ?? null;
  const list = candidates.length === 0
    ? '<p class="empty">尚无可安装组件，箱子随机产出。</p>'
    : `<ul class="cand-list">${candidates.map(c => `<li data-key="${c.id}"><button type="button" class="cand" data-action="ws-select" data-arg="${c.id}" aria-pressed="${c.id === selected?.id}">
      ${itemVisual({ kind: 'item', defId: c.defId, quality: c.quality, size: 36, fallback: img(assetUrl('icon-wrench'), 'thumb', 24) })}<b>${esc(itemName(ctx.config, c.defId))}</b> ${qualityBadge(c.quality)}</button></li>`).join('')}</ul>`;
  return `<div class="workshop-bench" data-testid="workshop-bench">
    <div class="page-head"><h1 tabindex="-1">改装</h1><div class="page-head-actions"><button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    <div class="ws-layout">
      <section class="open-machine" aria-label="正面机台，整扇前门向左打开，三个通用槽" data-testid="open-machine">
        <div class="machine-door" aria-hidden="true"><div class="door-lamp-board"></div><div class="door-wires"></div><div class="door-button-board"></div></div>
        <div class="machine-interior"><div class="machine-marquee" aria-hidden="true">荣记 · 修理中</div>
          <div class="slots-row">${ctx.config.components.slots.map(id => slotCard(ctx, s, id, names[id] ?? id, id === slotId)).join('')}</div>
        </div>
      </section>
      <div class="ws-clipboard"><section class="cand-col" aria-labelledby="cand-h"><h2 id="cand-h">待装组件</h2>${list}</section>
        <section class="preview-col" aria-label="安装对比">${slotId ? installPreview(ctx, s, selected, slotId, names[slotId] ?? slotId) : '<p class="empty">当前没有可用槽位。</p>'}</section>
        <p class="ws-rule">安装／卸下免费；三个槽均通用。同名组件只能装一件，不能超过回收率上限。</p>
      </div>
    </div>
    ${tutorial}
    <p class="upgrade-progress" data-testid="upgrade-progress">${s.flags.firstUpgradeCompleted ? '已完成一次升级' : '首次安装任意组件，即完成一次升级'}</p>
  </div>`;
}
