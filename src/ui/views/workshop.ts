// 三槽改装（03-ui-ux.md §9）。安装前后对比用领域导出的 installedComponents／computeModifiers 计算，
// 可否安装（同名、RTP 上限、搜箱中等）以 InstallComponent 试算结果为准；UI 不复写规则。

import { computeModifiers, installedComponents, scaleFloor } from '../../domain';
import type { GameState, ItemInstance, Modifiers } from '../../domain';
import { assetUrl, icon, img } from '../assets';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { effectText, esc, itemDef, itemName, money, qualityBadge, ratioText, SLOT_NAMES, symbolName } from '../format';
import { warehouseBack } from './warehouse';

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
  return `<table class="compare"><thead><tr><th scope="col">项目</th><th scope="col">当前</th><th scope="col">安装后</th><th scope="col">说明</th></tr></thead><tbody>${rows.join('')}</tbody></table>
    <p class="muted">组件不改变配置倍率。系数为合成后的乘数，×1 表示无修正。</p>`;
}

function slotCard(ctx: Ctx, s: GameState, slotId: string, name: string): string {
  const id = s.machine.slots[slotId] ?? null;
  const item = id === null ? undefined : s.inventory.items[id];
  const fx = ctx.ui.installed?.slotId === slotId ? ' installed-fx' : '';
  if (item === undefined) {
    return `<article class="slot-card empty${fx}" data-key="slot-${slotId}" data-testid="slot-${slotId}">${img(assetUrl('slot-empty'), 'slot-img', 64)}<h3>${esc(name)}</h3><p class="muted">空槽</p></article>`;
  }
  const def = itemDef(ctx.config, item.defId);
  const un = trial(ctx, { type: 'UninstallComponent', slotId });
  return `<article class="slot-card${fx}" data-key="slot-${slotId}" data-testid="slot-${slotId}">${img(assetUrl('icon-wrench'), 'slot-img', 40)}<h3>${esc(name)}</h3>
    <p><b>${esc(itemName(ctx.config, item.defId))}</b> ${qualityBadge(item.quality)}</p>
    <ul class="effects">${def ? effectText(ctx.config, def).map((t) => `<li>${esc(t)}</li>`).join('') : ''}</ul>
    <button type="button" data-action="ws-uninstall" data-arg="${slotId}"${un.ok ? '' : ' disabled'}>卸下回仓</button>${un.ok ? '' : `<p class="reason">${esc(un.reason)}</p>`}</article>`;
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
  const candidates = Object.values(s.inventory.items)
    .filter((i): i is ItemInstance => i.kind === 'component' && i.location === 'warehouse')
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const selected = candidates.find((c) => c.id === ctx.ui.selectedComponent) ?? null;
  const list =
    candidates.length === 0
      ? '<p class="empty">尚无可安装组件，箱子随机产出。</p>'
      : `<ul class="cand-list">${candidates
          .map(
            (c) => `<li data-key="${c.id}"><button type="button" class="cand" data-action="ws-select" data-arg="${c.id}" aria-pressed="${c.id === selected?.id}">
            ${img(assetUrl('icon-wrench'), 'thumb', 24)}<b>${esc(itemName(ctx.config, c.defId))}</b> ${qualityBadge(c.quality)}</button></li>`,
          )
          .join('')}</ul>`;
  let preview = '<p class="muted">选择左侧候选组件，再选择槽位查看安装前后对比。</p>';
  if (selected !== null) {
    const def = itemDef(ctx.config, selected.defId);
    const before = computeModifiers(installedComponents(s.machine.slots, s.inventory.items, ctx.config), ctx.config);
    const perSlot = ctx.config.components.slots
      .map((slotId) => {
        const t = trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId });
        const replacedId = s.machine.slots[slotId] ?? null;
        const replaced = replacedId === null ? undefined : s.inventory.items[replacedId];
        let after: Modifiers | null = null;
        try {
          after = computeModifiers(installedComponents({ ...s.machine.slots, [slotId]: selected.id }, s.inventory.items, ctx.config), ctx.config);
        } catch {
          after = null;
        }
        const dest = replaced ? `替换后，${itemName(ctx.config, replaced.defId)} 回到仓库` : '空槽安装，无旧件';
        return `<section class="slot-preview" data-key="pv-${slotId}" data-testid="preview-${slotId}"><h3>装入${esc(names[slotId] ?? slotId)}</h3>
          <p>${esc(dest)}</p>${after ? compareRows(ctx, before, after) : ''}
          <button type="button" class="primary" data-action="ws-install" data-arg="${slotId}"${t.ok ? '' : ' disabled'}>${replaced ? '替换安装' : '安装'}到${esc(names[slotId] ?? slotId)}</button>
          ${t.ok ? '' : `<p class="reason" data-testid="install-reason-${slotId}">${icon('info')}${esc(t.reason)}</p>`}</section>`;
      })
      .join('');
    preview = `<h2>${esc(itemName(ctx.config, selected.defId))} ${qualityBadge(selected.quality)}</h2>
      <ul class="effects">${def ? effectText(ctx.config, def).map((t) => `<li>${esc(t)}</li>`).join('') : ''}</ul>
      <p class="muted">安装／卸下免费；同名组件只能装一件；组合超过回收率上限时拒绝安装。</p>${perSlot}`;
  }
  return `<div class="workshop-bench" data-testid="workshop-bench">
    <div class="page-head"><h1 tabindex="-1">改装</h1><div class="page-head-actions">${warehouseBack(ctx)}<button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    <p class="muted">安装组件后，机台灯盘与铭牌灯会变化；关掉改装回场景即可看到。</p>
    ${tutorial}
    <p class="upgrade-progress" data-testid="upgrade-progress">${s.flags.firstUpgradeCompleted ? '已完成一次升级' : '首次安装任意组件，即完成一次升级'}</p>
    <div class="slots-row">${ctx.config.components.slots.map((id) => slotCard(ctx, s, id, names[id] ?? id)).join('')}</div>
    <div class="ws-layout"><section class="cand-col" aria-labelledby="cand-h"><h2 id="cand-h">候选组件</h2>${list}</section>
    <section class="preview-col" aria-label="安装对比">${preview}</section></div>
  </div>`;
}
