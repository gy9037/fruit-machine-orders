// 三槽改装（03-ui-ux.md §9）。安装前后对比用领域导出的 installedComponents／computeModifiers 计算，
// 可否安装（同名、同族、RTP 上限、搜箱中等）以 InstallComponent 试算结果为准；UI 不复写规则。
// #120：材料升级与旧件转换。配方、持有、默认材料实例读领域 upgradePlan；可否升级／转换与换装结清金额读命令试算。

import { computeModifiers, installedComponents, legacyConversion, pathRule, scaleFloor, settlementPreview, upgradePlan } from '../../domain';
import type { GameState, ItemInstance, Modifiers } from '../../domain';
import { assetUrl, icon, img } from '../assets';
import { trial } from '../ctx';
import type { Ctx, Trial } from '../ctx';
import { effectsText, esc, exactMoney, instanceEffectText, instanceLabel, itemName, money, qualityBadge, ratioText, SLOT_NAMES, symbolName } from '../format';
import { renderFirstRepair } from './first-repair';
import { instanceVisual } from '../item-visual';
import { workshopArt, workshopRect, WORKSHOP_SLOTS } from '../workshop-art';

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
  if (before.creditFactor !== null && after.creditFactor !== null && before.creditRate !== null && after.creditRate !== null) {
    line('每分成本', before.creditFactor, after.creditFactor, `（每分 ${exactMoney(before.creditRate, ctx.scale)} → ${exactMoney(after.creditRate, ctx.scale)} 币，投币换分时生效）`);
  } else {
    line('下注费用', before.cost, after.cost, `（单押 1 注：${one(before.cost)} → ${one(after.cost)} 币）`);
  }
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
    <button type="button" class="slot-pick" data-action="ws-slot" data-arg="${slotId}" aria-pressed="${selected}" aria-label="选择${esc(name)}，${item ? esc(instanceLabel(ctx.config, item)) : '空槽'}">
      <span class="slot-art">${item ? instanceVisual(item, 48) : img(assetUrl('slot-empty'), 'slot-img', 40)}</span>
      <b>${esc(name)} · 通用槽</b><span>${item ? esc(instanceLabel(ctx.config, item)) : '空槽'}</span>
      ${item ? qualityBadge(item.quality) : '<span class="muted">可装任意组件</span>'}
    </button></article>`;
}

/** 换装结清（#120）：共享读模型也覆盖只有尾数、没有退币事件的比例变化。 */
export function settleNote(ctx: Ctx, t: Trial): string {
  if (!t.ok || ctx.state === null) return '';
  const settled = settlementPreview(ctx.state, t.state, ctx.config);
  if (settled === null) return '';
  return `<p class="settle-note" data-testid="settle-note">${icon('info')}每分成本会变：机台余额先按原成本结清，退回 <b class="num">${money(settled.refund, ctx.scale)}</b> 币到钱包${settled.residue.num === 0 ? '' : `，不足 0.01 币的尾数 ${exactMoney(settled.residue, ctx.scale)} 币留在机台`}；不按新成本重估。</p>`;
}

/** 升级／转换区（#120）：仓库与已装件都可；顶级、旧版与缺料如实说明，可否以命令试算为准。 */
function upgradeSection(ctx: Ctx, s: GameState, item: ItemInstance): string {
  const plan = upgradePlan(s, ctx.config, item.id);
  if (plan === null) return '';
  if (plan.legacy) {
    const conv = legacyConversion(s, ctx.config, item.id);
    if (conv === null) return `<section class="upgrade-box" data-testid="upgrade-${item.id}"><p class="muted">旧版组件，只有一级，不能升级。</p></section>`;
    const t = trial(ctx, { type: 'ConvertLegacyComponent', itemId: item.id });
    return `<section class="upgrade-box" data-testid="upgrade-${item.id}"><h3>旧版：不能升级，可自愿转换</h3>
      <p>转为新版 Lv${conv.to.level} 后才能继续升级。转换前请先查看代价；转换不可撤回。</p>
      <button type="button" data-action="ws-convert" data-arg="${item.id}" data-testid="ws-convert-${item.id}"${t.ok ? '' : ' disabled'}>查看代价并转换</button>
      ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}</section>`;
  }
  if (plan.next === null) return `<section class="upgrade-box" data-testid="upgrade-${item.id}"><p class="muted">已是最高级 Lv${plan.level}（首版三级）。</p></section>`;
  const lines = plan.lines.map((l) => `<li class="${l.owned >= l.qty ? '' : 'short'}">${esc(itemName(ctx.config, l.itemId))} × ${l.qty}（仓库 ${l.owned}）</li>`).join('');
  const t = plan.materialIds === null ? null : trial(ctx, { type: 'UpgradeComponent', itemId: item.id, materialIds: plan.materialIds });
  const missing = plan.lines.filter((l) => l.owned < l.qty).map((l) => `${itemName(ctx.config, l.itemId)} 缺 ${l.qty - l.owned}`);
  const reason = t === null ? `材料不足：${missing.join('、')}` : t.ok ? '' : t.reason;
  return `<section class="upgrade-box" data-testid="upgrade-${item.id}"><h3>升级 Lv${plan.level} → Lv${plan.next}</h3>
    <p class="muted">只消耗材料，不扣金币；材料消耗后不返还，等级随物品保留（卸下不掉级）。</p>
    <ul class="recipe">${lines}</ul>
    <button type="button" data-action="ws-upgrade" data-arg="${item.id}" data-testid="ws-upgrade-${item.id}"${t?.ok ? '' : ' disabled'}>升到 Lv${plan.next}</button>
    ${reason === '' ? '' : `<p class="reason" data-testid="upgrade-reason-${item.id}">${esc(reason)}</p>`}
    ${t === null ? '' : settleNote(ctx, t)}</section>`;
}

/** 升级确认层：消耗的材料实例、等级与效果变化、换装结清；只读当前状态与试算。 */
export function upgradeBody(ctx: Ctx, itemId: string): string {
  const s = ctx.state;
  const item = s?.inventory.items[itemId];
  if (s === null || item === undefined) return '<p class="muted">物品已不在。</p>';
  const plan = upgradePlan(s, ctx.config, itemId);
  if (plan === null || plan.next === null || plan.materialIds === null) return `<p class="reason">${esc(plan?.next === null ? '没有下一级' : '材料不足')}</p>`;
  const t = trial(ctx, { type: 'UpgradeComponent', itemId, materialIds: plan.materialIds });
  const nextEffects = pathRule(ctx.config, plan.pathId)?.levels.find((l) => l.level === plan.next)?.effects ?? [];
  return `<div class="ws-detail-art">${instanceVisual(item, 64)}</div><p><b>${esc(instanceLabel(ctx.config, item))}</b> → Lv${plan.next}</p>
    <p>当前：${esc(instanceEffectText(ctx.config, item).join('；'))}</p>
    <p>升级后：${esc(effectsText(nextEffects).join('；'))}</p>
    <p>消耗：${plan.lines.map((l) => `${esc(itemName(ctx.config, l.itemId))} × ${l.qty}`).join('、')}（仓库中编号最早的实例），不扣金币。材料不返还；以后卖出这件时等级随物品消失。</p>
    ${settleNote(ctx, t)}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

/** 一组效果的每分成本乘数（无则 1），只用于转换代价文字。 */
function factorOf(effects: readonly { kind: string; ratio: { num: number; den: number } }[]): number {
  return effects.filter((e) => e.kind === 'credit_cost').reduce((a, e) => a * (e.ratio.num / e.ratio.den), 1);
}

function componentFactor(ctx: Ctx, item: ItemInstance): number {
  return factorOf(pathRule(ctx.config, item.upgrade?.pathId ?? '')?.levels.find((l) => l.level === item.upgrade?.level)?.effects ?? []);
}

function costLine(from: number, to: number): string {
  if (to > from) return `代价：每分成本变高（同样的币换到的分变少），换来不减产并能继续升级。`;
  if (to < from) return '每分成本变低。';
  return '每分成本不变。';
}

/** 旧件转换确认层：转换前后每分成本与奖励、是否结清；单向不可撤回。 */
export function convertBody(ctx: Ctx, itemId: string): string {
  const s = ctx.state;
  const item = s?.inventory.items[itemId];
  if (s === null || item === undefined) return '<p class="muted">物品已不在。</p>';
  const conv = legacyConversion(s, ctx.config, itemId);
  if (conv === null) return '<p class="reason">这件不是可转换的旧版组件。</p>';
  const t = trial(ctx, { type: 'ConvertLegacyComponent', itemId });
  const toEffects = pathRule(ctx.config, conv.to.pathId)?.levels.find((l) => l.level === conv.to.level)?.effects ?? [];
  return `<div class="ws-detail-art">${instanceVisual(item, 64)}</div><p><b>${esc(instanceLabel(ctx.config, item))}</b> → ${esc(itemName(ctx.config, item.defId))} Lv${conv.to.level}</p>
    <p data-testid="convert-from">转换前：${esc(instanceEffectText(ctx.config, item).join('；'))}</p>
    <p data-testid="convert-to">转换后：${esc(effectsText(toEffects).join('；'))}</p>
    <p data-testid="convert-cost">${esc(costLine(componentFactor(ctx, item), factorOf(toEffects)))}转换只能单向，不能转回旧版；不消耗材料、不扣金币。</p>
    ${settleNote(ctx, t)}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

function installPreview(ctx: Ctx, s: GameState, selected: ItemInstance | null, slotId: string, name: string): string {
  const replacedId = s.machine.slots[slotId] ?? null;
  const replaced = replacedId === null ? undefined : s.inventory.items[replacedId];
  const un = trial(ctx, { type: 'UninstallComponent', slotId });
  const installed = replaced ? `<div class="installed-detail"><div class="ws-detail-art">${instanceVisual(replaced, 48)}</div><p>当前${esc(name)}：<b>${esc(instanceLabel(ctx.config, replaced))}</b> ${qualityBadge(replaced.quality)}</p>
    <ul class="effects">${instanceEffectText(ctx.config, replaced).map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    <button type="button" data-action="ws-uninstall" data-arg="${slotId}"${un.ok ? '' : ' disabled'}>卸下回仓</button>
    ${un.ok ? '' : `<p class="reason">${esc(un.reason)}</p>`}${settleNote(ctx, un)}
    ${upgradeSection(ctx, s, replaced)}</div>` : `<p class="muted">${esc(name)}为空槽。</p>`;
  if (selected === null) return `<h2>${esc(name)} · 通用槽</h2>${installed}<p class="muted">选择待装组件，查看安装前后变化。</p>`;
  const before = computeModifiers(installedComponents(s.machine.slots, s.inventory.items, ctx.config), ctx.config);
  const t = trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId });
  let after: Modifiers | null = null;
  try {
    after = computeModifiers(installedComponents({ ...s.machine.slots, [slotId]: selected.id }, s.inventory.items, ctx.config), ctx.config);
  } catch { /* 无法组合时仍显示领域试算的真实拒绝原因。 */ }
  return `<div class="ws-detail-art">${instanceVisual(selected, 80)}</div><h2>${esc(instanceLabel(ctx.config, selected))} ${qualityBadge(selected.quality)}</h2>
    <ul class="effects">${instanceEffectText(ctx.config, selected).map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    ${upgradeSection(ctx, s, selected)}
    <section class="slot-preview" data-key="pv-${slotId}" data-testid="preview-${slotId}"><h3>装入${esc(name)}</h3>
      <p>${replaced ? `替换后，${esc(instanceLabel(ctx.config, replaced))} 回到仓库（保留等级）` : '空槽安装，无旧件'}</p>
      ${after ? `<div class="compare-scroll" role="region" aria-label="安装前后效果对比" tabindex="0">${compareRows(ctx, before, after)}</div>` : ''}
      <button type="button" class="primary" data-action="ws-install" data-arg="${slotId}"${t.ok ? '' : ' disabled'}>${replaced ? '替换安装' : '安装'}到${esc(name)}</button>
      ${t.ok ? '' : `<p class="reason" data-testid="install-reason-${slotId}">${icon('info')}${esc(t.reason)}</p>`}
      ${settleNote(ctx, t)}
    </section>${installed}`;
}

export function renderWorkshop(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const tutorialId = s.flags.tutorialItemId;
  const spare = tutorialId === null ? undefined : s.inventory.items[tutorialId];
  const tutorial = tutorialId === null ? '' : `<section class="tutorial-spare" data-testid="tutorial-spare">
    <h2>教程备件：回收分拣器（0 币安装）</h2>
    <p>${spare === undefined ? '已出售；不会补发，后续可从旧货箱寻找组件。' : spare.location === 'installed' ? `已安装；${instanceEffectText(ctx.config, spare).map(esc).join('；')}。` : '未安装 · 绿色组件 · 店内存货。选中备件，再装入任一槽位。出售后不会补发。'}</p>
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
      <span class="cand-art">${instanceVisual(c, 36)}</span><b>${esc(instanceLabel(ctx.config, c))}</b> ${qualityBadge(c.quality)}</button></li>`).join('')}</ul>`;
  return `<div class="workshop-bench" data-testid="workshop-bench">
    <div class="page-head"><h1 tabindex="-1">改装</h1><div class="page-head-actions"><button type="button" data-action="nav" data-arg="scene">返回场景</button></div></div>
    ${renderFirstRepair(ctx)}
    <div class="ws-layout">
      <section class="open-machine l06-machine" aria-label="正面机台，整扇前门向左打开，三个通用槽" data-testid="open-machine">
        <div class="ws-art" aria-hidden="true">${workshopArt()}</div>
        <div class="ws-mounted">${ctx.config.components.slots.map(id => {
          const geometry = WORKSHOP_SLOTS[id];
          if (!geometry) return '';
          const item = s.inventory.items[s.machine.slots[id] ?? ''];
          return `<div class="ws-mounted-body" style="${workshopRect(geometry.body)}" aria-hidden="true"><span>${item ? instanceVisual(item, Math.min(geometry.body[2], geometry.body[3])) : ''}</span></div>
            <button type="button" class="ws-slot-hit${id === slotId ? ' selected' : ''}" style="${workshopRect(geometry.hit)}" data-key="hit-${esc(id)}" data-action="ws-slot" data-arg="${esc(id)}" aria-pressed="${id === slotId}" aria-label="选择${esc(names[id] ?? id)}，${item ? esc(instanceLabel(ctx.config, item)) : '空槽'}"></button>`;
        }).join('')}</div>
        <div class="ws-art-nav"><button type="button" data-action="nav" data-arg="scene">返回店铺</button><button type="button" data-action="nav" data-arg="scene" aria-label="关闭改装返回场景">×</button></div>
      </section>
      <div class="ws-clipboard"><section class="cand-col" aria-labelledby="cand-h"><h2 id="cand-h">待装组件</h2>${list}</section>
        <section class="preview-col" aria-label="安装对比">${slotId ? installPreview(ctx, s, selected, slotId, names[slotId] ?? slotId) : '<p class="empty">当前没有可用槽位。</p>'}</section>
        <p class="ws-rule">${ctx.config.upgrades === null ? '安装／卸下免费；三个槽均通用。同名组件只能装一件，不能超过回收率上限。' : '安装／卸下免费；三个槽均通用。同名或同族组件只能装一件（旧版与新版节能电路互斥），不能超过回收率上限。升级只用材料、不扣金币，等级随物品保留；改变每分成本的装卸、升级或转换会先按原成本结清机台余额。'}</p>
      </div>
    </div>
    <div class="slots-row ws-slot-controls" aria-label="三个通用增强槽">${ctx.config.components.slots.map(id => slotCard(ctx, s, id, names[id] ?? id, id === slotId)).join('')}</div>
    ${tutorial}
    <p class="upgrade-progress" data-testid="upgrade-progress">${s.firstRepair.mode === 'required' ? '三部位首修与三个通用增强槽分别记录' : s.flags.firstUpgradeCompleted ? '历史首次升级权益保留' : '历史机台可运行，增强槽可继续安装'}</p>
  </div>`;
}
