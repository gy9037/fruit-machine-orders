// 三槽改装（03-ui-ux.md §9）。安装前后对比用领域导出的 installedComponents／computeModifiers 计算，
// 可否安装（同名、同族、RTP 上限、搜箱中等）以 InstallComponent 试算结果为准；UI 不复写规则。
// #120：材料升级与旧件转换。配方、持有、默认材料实例读领域 upgradePlan；可否升级／转换与换装结清金额读命令试算。
// #191：候选件与短标签在工作面；详情只读弹层。右夹板承载机台总览/安装预览，确认动作保持原位置。

import { computeModifiers, firstRepairView, installedComponents, legacyConversion, pathRule, scaleFloor, settlementPreview, tutorialDriveRepaired, tutorialPhase, tutorialProgress, tutorialSale, tutorialState, upgradePlan } from '../../domain';
import type { GameState, ItemInstance, Modifiers, RepairRole } from '../../domain';
import { workshopBody, workshopSelection } from '../workshop-body';
import { icon } from '../assets';
import { trial } from '../ctx';
import type { Ctx, Trial, WorkshopTab } from '../ctx';
import { effectsText, esc, exactMoney, instanceEffectText, instanceLabel, itemName, money, qualityBadge, ratioText, rejectText, SLOT_NAMES, symbolName } from '../format';
import { renderFirstRepair, repairGoal } from './first-repair';
import { itemVisualWithRecycler } from '../recycler-art';
import { knownItemVisual } from '../item-visual';
import { SEARCH_NAV_ICON } from '../search-art';
import { REPAIR_BAY, workshopArt, workshopPx, WORKSHOP_LAYOUT, WORKSHOP_REPAIR_BAY, WORKSHOP_SLOTS } from '../workshop-art';
import { hudWallet } from '../hud';

function share(ctx: Ctx, mods: Modifiers, symbolId: string): number {
  const total = mods.weights.reduce((a, w) => a + w, 0);
  const hit = ctx.config.machine.cells.reduce((a, c, i) => a + (c.symbolId === symbolId ? (mods.weights[i] ?? 0) : 0), 0);
  return total === 0 ? 0 : hit / total;
}

const pct = (v: number): string => `${(v * 100).toFixed(2)}%`;

/**
 * recycler 的净件、alpha 外接框与缺图剪影统一由 recycler-art 消费：
 * 候选行、槽卡圆点与确认层沿用方形缩略图；普通槽/右详情通过 workshopBody 等比消费同一净件。
 * 其他组件仍用 item-visual 的既有合同，不为本页扩散未验收的组件图。
 */
const workshopVisual = (item: ItemInstance, size: number): string => itemVisualWithRecycler(item, size);

/**
 * #147：首修原件（教学旧马达、供电配件）走与普通组件同一条“待装零件 → 选位置 → 确认安装”路径。
 * 它们装进机芯修理位（不是三个增强槽），提交仍是领域 RepairPart：不占槽、不改 RTP/经济/存档。
 * 只列当前真能修的原件（firstRepairView 给出 repair 命令的那一件）。
 */
export interface RepairCandidate { role: RepairRole; label: string; item: ItemInstance }
export function repairCandidates(s: GameState): RepairCandidate[] {
  if (tutorialState(s) === null) return [];
  return firstRepairView(s).parts.flatMap((p) => {
    const item = p.repair === null ? undefined : s.inventory.items[p.repair.itemId];
    return item === undefined ? [] : [{ role: p.role, label: p.label, item }];
  });
}

const repairVisual = (item: ItemInstance, size: number): string => knownItemVisual(item.defId, item.quality, item.kind, size);

interface CompareRow { label: string; a: string; b: string; note: string; same: boolean }

function compareRows(ctx: Ctx, before: Modifiers, after: Modifiers): string {
  const rows: CompareRow[] = [];
  const line = (label: string, a: Modifiers['cost'], b: Modifiers['cost'], note = ''): void => {
    rows.push({ label, a: ratioText(a), b: ratioText(b), note, same: a.num * b.den === b.num * a.den });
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
    const a = pct(share(ctx, before, sym));
    const b = pct(share(ctx, after, sym));
    rows.push({ label: `${symbolName(sym)}落点`, a, b, note: '项目组件修正（配置权重，非原机概率）', same: a === b });
  }
  const table = (body: CompareRow[]): string => `<table class="compare"><thead><tr><th scope="col">项目</th><th scope="col">当前</th><th scope="col">安装后</th><th scope="col">说明</th></tr></thead><tbody>${body.map(r => `<tr${r.same ? '' : ' class="changed"'}><th scope="row">${esc(r.label)}</th><td class="num">${r.a}</td><td class="num">${r.b}</td><td>${r.same ? '不变' : '变化'}${esc(r.note)}</td></tr>`).join('')}</tbody></table>`;
  const changed = rows.filter(r => !r.same);
  // 设计纸只有一块窄对比区：先给变化项的一行“当前 → 安装后”，完整表格按需展开，不裁字段。
  const delta = changed.length === 0
    ? '<p class="ws-same">各项效果不变。</p>'
    : `<ul class="ws-delta">${changed.map(r => `<li><span>${esc(r.label)}</span><b class="num">${r.a}</b><i aria-hidden="true">→</i><b class="num">${r.b}</b></li>`).join('')}</ul>`;
  return `${delta}
    <div class="ws-compare-foot">
      <p class="muted">${changed.length > 0 && changed.length < rows.length ? '其余效果不变。' : changed.length === 0 ? '' : '全部变化如上。'}</p>
      <button type="button" class="all-effects-toggle" data-action="ws-details" aria-expanded="${ctx.ui.workshopDetails}">${ctx.ui.workshopDetails ? '收起全部效果' : '查看全部效果'}</button>
    </div>
    ${ctx.ui.workshopDetails ? `<div class="all-effects">${table(rows)}<p class="muted">组件不改变配置倍率。系数为合成后的乘数，×1 表示无修正。</p></div>` : ''}`;
}

interface SlotView {
  /** 槽内真实本体；预览时是当前选中件，未装时为空。 */
  item: ItemInstance | undefined;
  preview: boolean;
  blocked: boolean;
  replacing: boolean;
  /** 槽卡第二行直接承担五种同位状态：空／预览／已装名／可升级／禁用。 */
  state: string;
}

/** 三槽同位的真实状态：已装读槽引用；选中且在本栏时只对目标槽试算预览，其余槽不串。 */
function slotView(ctx: Ctx, s: GameState, slotId: string, selected: ItemInstance | null, showPreview: boolean): SlotView {
  const installedId = s.machine.slots[slotId] ?? null;
  const installed = installedId === null ? undefined : s.inventory.items[installedId];
  if (showPreview && selected !== null) {
    const t = trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId });
    return {
      item: selected,
      preview: true,
      blocked: !t.ok,
      replacing: installed !== undefined,
      state: t.ok ? (installed === undefined ? '预览' : '替换预览') : '禁用',
    };
  }
  if (installed === undefined) return { item: undefined, preview: false, blocked: false, replacing: false, state: '空' };
  const plan = upgradePlan(s, ctx.config, installed.id);
  let state = instanceLabel(ctx.config, installed);
  if (plan !== null) {
    if (plan.legacy) state = '旧版';
    else if (plan.next === null) state = `满级 · Lv${plan.level}`;
    else if (plan.materialIds !== null) state = `可升级 · Lv${plan.level}`;
  }
  return { item: installed, preview: false, blocked: false, replacing: false, state };
}

/** 底部三槽卡：设计源坐标 112×70，第二行是真实状态，占用时圆点为真实本体。 */
function slotCard(ctx: Ctx, s: GameState, slotId: string, name: string, selected: boolean, offset: number, view: SlotView): string {
  const [x, y, w, h] = WORKSHOP_LAYOUT.chip;
  const base = view.item !== undefined ? instanceLabel(ctx.config, view.item) : view.state;
  const label = view.state === '旧版' && !base.includes('旧版') ? `${base}（旧版）` : base;
  const state = view.state === label ? label : `${label} · ${view.state}`;
  const kind = view.preview ? (view.blocked ? 'blocked' : 'preview') : view.item === undefined ? 'empty' : view.state.startsWith('可升级') ? 'upgrade' : 'installed';
  return `<article class="slot-card${view.item === undefined ? ' empty' : ''}${view.preview ? ' preview' : ''}${view.blocked ? ' blocked' : ''}${selected ? ' selected' : ''}" data-key="slot-${esc(slotId)}" data-testid="slot-${esc(slotId)}" data-state="${esc(kind)}" style="${workshopPx([x + offset, y, w, h])}">
    <button type="button" class="slot-pick" data-action="ws-slot" data-arg="${esc(slotId)}" aria-pressed="${selected}" aria-label="选择${esc(name)}，${esc(state)}">
      <span class="slot-chip-top"><b>${esc(name)}</b><i class="slot-dot" aria-hidden="true">${view.item === undefined ? '' : workshopVisual(view.item, 24)}</i></span>
      <span class="sr-only">${esc(label)}</span>
      <span class="slot-chip-state" title="${esc(state)}">${esc(view.state)}</span>
    </button></article>`;
}

/** 换装结清（#120）：共享读模型也覆盖只有尾数、没有退币事件的比例变化。 */
export function settleNote(ctx: Ctx, t: Trial): string {
  if (!t.ok || ctx.state === null) return '';
  const settled = settlementPreview(ctx.state, t.state, ctx.config);
  if (settled === null) return '';
  return `<p class="settle-note" data-testid="settle-note">${icon('info')}每分成本会变：机台余额先按原成本结清，退回 <b class="num">${money(settled.refund, ctx.scale)}</b> 币到钱包${settled.residue.num === 0 ? '' : `，不足 0.01 币的尾数 ${exactMoney(settled.residue, ctx.scale)} 币留在水果机`}；不按新成本重估。</p>`;
}

/** 升级／转换区（#120）：仓库与已装件都可；顶级、旧版与缺料如实说明，可否以命令试算为准。 */
/** 升级确认层：消耗的材料实例、等级与效果变化、换装结清；只读当前状态与试算。 */
export function upgradeBody(ctx: Ctx, itemId: string): string {
  const s = ctx.state;
  const item = s?.inventory.items[itemId];
  if (s === null || item === undefined) return '<p class="muted">物品已不在。</p>';
  const plan = upgradePlan(s, ctx.config, itemId);
  if (plan === null || plan.next === null || plan.materialIds === null) return `<p class="reason">${esc(plan?.next === null ? '没有下一级' : '材料不足')}</p>`;
  const t = trial(ctx, { type: 'UpgradeComponent', itemId, materialIds: plan.materialIds });
  const nextEffects = pathRule(ctx.config, plan.pathId)?.levels.find((l) => l.level === plan.next)?.effects ?? [];
  return `<div class="ws-detail-art">${workshopVisual(item, 64)}</div><p><b>${esc(instanceLabel(ctx.config, item))}</b> → Lv${plan.next}</p>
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
  return `<div class="ws-detail-art">${workshopVisual(item, 64)}</div><p><b>${esc(instanceLabel(ctx.config, item))}</b> → ${esc(itemName(ctx.config, item.defId))} Lv${conv.to.level}</p>
    <p data-testid="convert-from">转换前：${esc(instanceEffectText(ctx.config, item).join('；'))}</p>
    <p data-testid="convert-to">转换后：${esc(effectsText(toEffects).join('；'))}</p>
    <p data-testid="convert-cost">${esc(costLine(componentFactor(ctx, item), factorOf(toEffects)))}转换只能单向，不能转回旧版；不消耗材料、不扣金币。</p>
    ${settleNote(ctx, t)}
    ${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

/** 维护动作与阅读分开：升级/转换仍打开既有确认层。 */
function maintenanceActions(ctx: Ctx, s: GameState, item: ItemInstance): string {
  const plan = upgradePlan(s, ctx.config, item.id);
  if (plan === null) return '';
  if (plan.legacy) {
    if (legacyConversion(s, ctx.config, item.id) === null) return '';
    const t = trial(ctx, { type: 'ConvertLegacyComponent', itemId: item.id });
    return `<button type="button" data-action="ws-convert" data-arg="${esc(item.id)}" data-testid="ws-convert-${esc(item.id)}"${t.ok ? '' : ` disabled title="${esc(t.reason)}"`}>查看转换代价</button>${t.ok ? '' : '<span class="muted">不可转换</span>'}`;
  }
  if (plan.next === null) return '<span class="muted">已满级</span>';
  const t = plan.materialIds === null ? null : trial(ctx, { type: 'UpgradeComponent', itemId: item.id, materialIds: plan.materialIds });
  return `<button type="button" data-action="ws-upgrade" data-arg="${esc(item.id)}" data-testid="ws-upgrade-${esc(item.id)}"${t?.ok ? '' : ` disabled title="${esc(t?.reason ?? '材料不足')}"`}>升级 Lv${plan.next}</button>${t?.ok ? '' : `<span class="muted" data-testid="upgrade-reason-${esc(item.id)}">${t === null ? '材料不足' : '不可升级'}</span>`}`;
}

/** 纯阅读：不含安装、维修、升级或选择动作。 */
export function partDetailBody(ctx: Ctx, itemId: string): string {
  const s = ctx.state;
  const item = s?.inventory.items[itemId];
  if (s === null || item === undefined) return '<p>这件零件已不在。</p>';
  const repair = repairCandidates(s).find(r => r.item.id === itemId);
  const plan = upgradePlan(s, ctx.config, itemId);
  const actionTrial = plan?.legacy ? trial(ctx, { type: 'ConvertLegacyComponent', itemId }) : plan?.materialIds ? trial(ctx, { type: 'UpgradeComponent', itemId, materialIds: plan.materialIds }) : null;
  const reason = actionTrial !== null && !actionTrial.ok ? `<p class="reason">${esc(actionTrial.reason)}</p>` : '';
  const recipe = plan === null ? '' : plan.legacy ? '<p>旧版组件不能升级；可用转换入口查看单向转换代价。</p>' : plan.next === null ? '<p>已达最高等级。</p>' : `<section data-testid="upgrade-${esc(item.id)}"><h3>升级 Lv${plan.level} → Lv${plan.next}</h3><ul>${plan.lines.map(l => `<li>${esc(itemName(ctx.config, l.itemId))} × ${l.qty}（仓库 ${l.owned}）</li>`).join('')}</ul><p>只消耗材料，不扣金币；材料不返还，等级随物品保留。</p><p data-testid="upgrade-result-${esc(item.id)}">升级后：${esc(effectsText(pathRule(ctx.config, plan.pathId)?.levels.find(l => l.level === plan.next)?.effects ?? []).join('；'))}</p></section>`;
  return `<div class="part-detail-grid" data-testid="ws-part-detail"><section class="part-detail-section part-detail-identity" aria-label="零件概况"><h3>零件概况</h3><div class="ws-detail-art ws-component-detail-art">${repair ? repairVisual(item, 92) : workshopBody(item, 180, 96, 170, 90)}</div><h4>${esc(instanceLabel(ctx.config, item))} ${qualityBadge(item.quality)}</h4><p>数量：1 件 · ${repair ? `修理件 · 机芯修理位（${esc(repair.label)}）` : '增强组件 · 三个通用增强槽'}</p><p class="muted">只读详情 · 关闭后继续选择安装</p></section><section class="part-detail-section" aria-label="当前效果"><h3>当前效果</h3>${repair ? '<p>修理机器对应坏件，不改变奖励、倍率和回收。</p>' : `<ul>${instanceEffectText(ctx.config, item).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`}</section><section class="part-detail-section" aria-label="安装规则"><h3>安装规则</h3>${repair ? '<p>修理免费，装入机芯后不能卸下或出售；不占增强槽。</p>' : '<p>安装／卸下免费；替换时旧件回仓并保留等级。可否安装以当前槽位试算与安装确认层为准。</p>'}</section>${recipe === '' ? '' : `<section class="part-detail-section part-detail-upgrade" aria-label="升级条件"><h3>升级条件</h3>${recipe}${reason}</section>`}</div>`;
}

/** 记事本只留已装件短名称与明确维护入口，长说明在详情。 */
function installedBlock(ctx: Ctx, s: GameState, replaced: ItemInstance | undefined, name: string, slotId: string, _open = false): string {
  if (replaced === undefined) return `<p class="muted">${esc(name)}为空槽。</p>`;
  const un = trial(ctx, { type: 'UninstallComponent', slotId });
  return `<section class="ws-installed installed-detail" data-testid="installed-${esc(slotId)}"><p>当前${esc(name)}：${esc(instanceLabel(ctx.config, replaced))}</p><button type="button" data-action="ws-part-info" data-arg="${esc(replaced.id)}">零件详情</button><button type="button" data-action="ws-uninstall" data-arg="${esc(slotId)}"${un.ok ? '' : ' disabled'}>卸下回仓</button>${maintenanceActions(ctx, s, replaced)}${un.ok ? '' : `<p class="reason">${esc(un.reason)}</p>`}${settleNote(ctx, un)}</section>`;
}

/** 记事本总览：选中上下文、安装前后综合对比与已装件维护入口。 */
function installPreview(ctx: Ctx, s: GameState, selected: ItemInstance | null, slotId: string, name: string, blockedReason: string | null): string {
  const replacedId = s.machine.slots[slotId] ?? null;
  const replaced = replacedId === null ? undefined : s.inventory.items[replacedId];
  if (selected === null) {
    return `<h2>机台总览</h2><p>${esc(name)} · 通用槽</p>${installedBlock(ctx, s, replaced, name, slotId, true)}<p class="muted">选择工作面上的待装零件，查看安装前后变化。</p>${blockedReason === null ? '' : `<p class="ws-lock-note" data-testid="ws-install-lock">${esc(blockedReason)}</p>`}`;
  }
  const before = computeModifiers(installedComponents(s.machine.slots, s.inventory.items, ctx.config), ctx.config);
  const t = trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId });
  let after: Modifiers | null = null;
  try {
    after = computeModifiers(installedComponents({ ...s.machine.slots, [slotId]: selected.id }, s.inventory.items, ctx.config), ctx.config);
  } catch { /* 无法组合时仍显示领域试算的真实拒绝原因。 */ }
  return `<h2>机台总览</h2><p>待装：${esc(instanceLabel(ctx.config, selected))}</p>
    <section class="slot-preview" data-key="pv-${esc(slotId)}" data-testid="preview-${esc(slotId)}"><h3><span>装入${esc(name)}</span><em class="ws-swap-note">${replaced ? '旧件回仓 · 保留等级' : '空槽 · 无旧件'}</em></h3>
      ${after ? `<div class="compare-scroll" role="region" aria-label="安装前后效果对比" tabindex="0">${compareRows(ctx, before, after)}</div>` : ''}
      ${settleNote(ctx, t)}
    </section>
    ${installedBlock(ctx, s, replaced, name, slotId)}
    `;
}

/** 修理件预览：说明装入机芯修理位、不占三槽、不改奖励；选位前提示去点修理位。 */
function repairPreview(repair: RepairCandidate, bayPicked: boolean, name: string): string {
  return `<h2>机台总览</h2><p>待装：${esc(name)}</p>
    <section class="slot-preview" data-testid="preview-repair"><h3><span>${bayPicked ? `装入机芯修理位 · ${esc(repair.label)}` : '修理件 · 先选位置'}</span><em class="ws-swap-note">不占增强槽</em></h3>
      <p>${bayPicked ? `装好后机器的${esc(repair.label)}就修好了。修理件装进机芯，不能卸下或出售，不改变奖励、倍率和回收。` : '这是修机器用的原件。点机柜顶部亮着的“机芯修理位”，再按“确认安装”。'}</p>
    </section>`;
}

/** 主按钮位（设计 1203,731,321,73）：待装=安装；开台准备=当前目标动作；教程=选择备件。每页只有一个。 */
function primaryAction(ctx: Ctx, s: GameState, tab: WorkshopTab, slotId: string, name: string, selected: ItemInstance | null, tutorialId: string | null, hasTrial: boolean, repair: RepairCandidate | null = null, bayPicked = false): string {
  const rect = workshopPx(WORKSHOP_LAYOUT.confirm);
  if (tab === 'parts' && repair !== null) {
    const ok = bayPicked && trial(ctx, { type: 'RepairPart', role: repair.role, itemId: repair.item.id }).ok;
    return `<button type="button" class="ws-confirm" style="${rect}" data-action="ws-repair-install" data-arg="${esc(repair.role)}" data-testid="ws-confirm"${ok ? '' : ' disabled'}>${bayPicked ? '确认安装' : '先选机芯修理位'}</button>`;
  }
  if (tab === 'repair') {
    if (tutorialState(s) !== null) {
      const done = tutorialProgress(s) >= 4;
      if (!done && repairCandidates(s).length > 0) return `<button type="button" class="ws-confirm" style="${rect}" data-action="ws-tab" data-arg="parts">去待装零件安装</button>`;
      return `<div class="ws-confirm-hold" style="${rect}"><p class="ws-confirm-status">${done ? '教学首抽已完成；下一笔生意去库存出售 20 个苹果' : '按本页“修理机器”步骤操作真实控件'}</p></div>`;
    }
    const goal = repairGoal(ctx);
    const idle = s.firstRepair.mode === 'legacy' ? '历史水果机无修理任务' : '修理机器已完成';
    return `<div class="ws-confirm-hold" style="${rect}">${goal?.control ?? `<button type="button" class="ws-confirm" disabled>${idle}</button>`}</div>`;
  }
  if (tab === 'tutorial') {
    const spare = tutorialId === null ? undefined : s.inventory.items[tutorialId];
    if (spare === undefined) return `<button type="button" class="ws-confirm" style="${rect}" disabled>${tutorialId === null ? '本档无教程备件' : '教程备件已出售'}</button>`;
    if (spare.location !== 'warehouse') return `<button type="button" class="ws-confirm" style="${rect}" disabled>教程备件已安装</button>`;
    return `<button type="button" class="ws-confirm" style="${rect}" data-action="ws-tab" data-arg="parts">去待装零件安装</button>`;
  }
  const replacedId = s.machine.slots[slotId] ?? null;
  const replaced = replacedId === null ? undefined : s.inventory.items[replacedId];
  const label = selected === null ? '选择零件' : replaced ? '替换安装' : '确认安装';
  return `<button type="button" class="ws-confirm${replaced !== undefined ? ' replace' : ''}" style="${rect}" data-action="ws-install" data-arg="${esc(slotId)}" data-testid="ws-confirm"${hasTrial ? '' : ' disabled'}>${label}</button>`;
}

/** 首修供电已装、只等首次试机时，领域仍返回同一个阻断码；展示层换成当前下一步。 */
function firstRepairLockText(s: GameState, text: string): string {
  return text === rejectText('E_FIRST_REPAIR_REQUIRED') && tutorialPhase(s) === 'spin'
    ? '请先完成首次试机：回水果机投 1 币、押苹果 1 分、按启动'
    : text;
}

/** 主按钮上方一行：安装免费事实，或当前不可安装的真实原因（领域试算）。 */
function costLineText(ctx: Ctx, s: GameState, tab: WorkshopTab, slotId: string, selected: ItemInstance | null, repair: RepairCandidate | null = null, bayPicked = false): { text: string; reason: boolean; testid?: string } {
  if (tab !== 'parts') return { text: tab === 'tutorial' ? '0 币安装 · 教程备件只发一次' : '', reason: false };
  if (repair !== null) {
    if (!bayPicked) return { text: '点机柜顶部的“机芯修理位”', reason: false };
    const t = trial(ctx, { type: 'RepairPart', role: repair.role, itemId: repair.item.id });
    return t.ok ? { text: '修理免费；装进机芯，不占增强槽', reason: false } : { text: t.reason, reason: true, testid: 'install-reason-repair' };
  }
  if (selected === null) {
    const full = ctx.config.components.slots.every((id) => s.machine.slots[id] !== null);
    return { text: full ? '三槽已满；替换时旧件回仓' : '请在待装零件中选择一件', reason: false };
  }
  const t = trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId });
  if (t.ok) {
    const replacing = s.machine.slots[slotId] !== null;
    return { text: replacing ? '替换免费；旧件回仓并保留等级' : '安装／卸下免费', reason: false };
  }
  return { text: firstRepairLockText(s, t.reason), reason: true, testid: `install-reason-${slotId}` };
}

function tutorialPanel(ctx: Ctx, s: GameState, tutorialId: string | null): string {
  const spare = tutorialId === null ? undefined : s.inventory.items[tutorialId];
  const progress = s.firstRepair.mode === 'required'
    ? s.firstRepair.version === 2
      ? '修理机器：供电配件教程与三个通用增强槽分别记录'
      : '三部位开台准备与三个通用增强槽分别记录'
    : s.flags.firstUpgradeCompleted ? '历史首次升级权益保留' : '历史水果机可运行，增强槽可继续安装';
  const body = spare === undefined
    ? '<p>本档没有教程备件：已出售后不会补发，后续可从旧货箱寻找组件。</p>'
    : `<p>${spare.location === 'installed' ? `已安装；${instanceEffectText(ctx.config, spare).map(esc).join('；')}。` : '未安装 · 绿色组件 · 店内存货。选中备件，再到待装零件里装入任意槽位。出售后不会补发。'}</p>
      ${spare.location === 'warehouse' ? `<button type="button" class="ws-pick" data-action="ws-pick" data-arg="${esc(tutorialId!)}">在待装零件中选择教程备件</button>` : ''}`;
  return `<section class="tutorial-spare"${tutorialId === null ? '' : ' data-testid="tutorial-spare"'}>
    <h2>教程备件：回收分拣器（0 币安装）</h2>${body}
    <h3>装机规则</h3>
    <p class="ws-rule">${ctx.config.upgrades === null ? '安装／卸下免费；三个槽均通用。同名组件只能装一件，不能超过回收率上限。' : '安装／卸下免费；三个槽均通用。同名或同族组件只能装一件（旧版与新版节能电路互斥），不能超过回收率上限。升级只用材料、不扣金币，等级随物品保留；改变每分成本的装卸、升级或转换会先按原成本结清机台余额。'}</p>
    <p class="upgrade-progress" data-testid="upgrade-progress">${progress}</p>
  </section>`;
}

function tabButton(tab: WorkshopTab, current: WorkshopTab, label: string): string {
  return `<button type="button" role="tab" id="ws-tab-${tab}" class="ws-tab" data-action="ws-tab" data-arg="${tab}" aria-selected="${tab === current}" aria-controls="ws-panel-${tab}" tabindex="${tab === current ? '0' : '-1'}">${esc(label)}</button>`;
}

const WS_GEAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z"/><path d="m19.4 13.5.1-1.5-.1-1.5 2-1.5-2-3.5-2.4 1a7.7 7.7 0 0 0-2.5-1.4L14.2 2h-4.4l-.3 2.6a7.7 7.7 0 0 0-2.5 1.4l-2.4-1-2 3.5 2 1.5-.1 1.5.1 1.5-2 1.5 2 3.5 2.4-1a7.7 7.7 0 0 0 2.5 1.4l.3 2.6h4.4l.3-2.6a7.7 7.7 0 0 0 2.5-1.4l2.4 1 2-3.5z"/></svg>';

function workshopNav(): string {
  const items = [
    { id: 'scene', label: '店铺', icon: SEARCH_NAV_ICON.shop, testid: 'workshop-nav-scene' },
    { id: 'machine', label: '机台', icon: SEARCH_NAV_ICON.machine, testid: 'workshop-nav-machine' },
    { id: 'orders', label: '手机', icon: SEARCH_NAV_ICON.phone, testid: 'workshop-nav-orders' },
    { id: 'inventory', label: '库存', icon: SEARCH_NAV_ICON.inventory, testid: 'workshop-nav-inventory' },
  ];
  return items
    .map((it) => `<button type="button" class="ws-chrome-nav-item" data-action="nav" data-arg="${it.id}" data-testid="${it.testid}">${it.icon}<span>${it.label}</span></button>`)
    .join('');
}

/** R18-UI-08：画内返回/X 移到画外；上栏返回店铺／改装 / 升级／余额／设置，下栏四入口。
 *  教程装好供电后，左上返回改为“返回水果机”，一步回机台试机，不再绕店铺首页。 */
function workshopChrome(ctx: Ctx): string {
  const s = ctx.state;
  const phase = s === null ? null : tutorialPhase(s);
  const toMachine = s !== null && s.firstRepair.mode === 'required' && s.firstRepair.version === 2 && (phase === 'spin' || phase === 'sell');
  return `<header class="ws-chrome ws-chrome-top" data-testid="workshop-chrome-top">
      <button type="button" class="ws-nav-back ws-chrome-back" data-action="nav" data-arg="${toMachine ? 'machine' : 'scene'}"${toMachine ? ' data-testid="workshop-to-machine"' : ' data-testid="drawer-close"'} aria-label="${toMachine ? '返回水果机' : '返回店铺'}"><span aria-hidden="true">←</span><span>${toMachine ? '返回水果机' : '返回店铺'}</span></button>
      <span class="ws-chrome-rule" aria-hidden="true"></span>
      <span class="ws-chrome-title">改装 / 升级</span>
      <div class="ws-chrome-right">
        <div class="ws-chrome-wallet-wrap">
          <span class="ws-chrome-coin" aria-hidden="true"></span>
          <span class="ws-chrome-wallet-label" aria-hidden="true">余额</span>
          ${hudWallet(ctx, { cls: 'ws-chrome-wallet', testid: 'workshop-wallet', compact: true })}
          <span class="ws-chrome-wallet-unit" aria-hidden="true">币</span>
        </div>
        <button type="button" class="ws-chrome-gear" data-action="nav" data-arg="settings" data-testid="workshop-gear" aria-label="设置">${WS_GEAR_ICON}</button>
      </div>
    </header>
    <nav class="ws-chrome ws-chrome-bottom" data-testid="workshop-chrome-bottom" aria-label="快捷入口"><div class="ws-chrome-nav">${workshopNav()}</div></nav>`;
}

/** 选中件到目标槽的预览连线：起点按当前候选行，终点是槽内本体中心；afterRender 用真实矩形校正。 */
function previewLink(slotId: string, candidateIndex: number): string {
  const geometry = WORKSHOP_SLOTS[slotId];
  if (!geometry) return '';
  const [bx, by, bw, bh] = geometry.body;
  const startX = WORKSHOP_LAYOUT.candidates[0] + 170 + Math.max(0, candidateIndex) * 334;
  const startY = WORKSHOP_LAYOUT.candidates[1] + 34;
  const endX = bx + bw - 10;
  const endY = by + bh / 2;
  return `<svg class="ws-preview-link" data-testid="workshop-preview-link" viewBox="0 0 1586 992" aria-hidden="true">
    <path class="ws-preview-path" data-start-x="${startX}" data-end-x="${endX}" data-end-y="${endY}" d="M ${startX} ${startY} C 1080 ${startY}, 960 ${endY}, ${endX} ${endY}"/>
    <circle class="ws-preview-dot" cx="${endX}" cy="${endY}" r="5"/>
  </svg>`;
}

/**
 * 机芯修理位：机柜顶部那一层机架（不是三个增强槽）。有待装修理件时常显，玩家点它选位；
 * 选中修理件且已选位时，在位里预览原件本体。只是 UI 选位，提交仍走确认层 + RepairPart。
 */
function repairBay(s: GameState, picked: boolean, repair: RepairCandidate | null): string {
  const f = tutorialState(s);
  const fixed = f === null ? 0 : (['drive', 'power'] as const).filter((r) => f.parts[r].holding.status === 'consumed').length;
  const total = f !== null && f.parts.drive.origin !== null ? 2 : 1;
  const empty = repair === null;
  const label = empty
    ? (f === null ? '机芯修理位 · 空' : `机芯修理位 · 已修 ${fixed}/${total}`)
    : `机芯修理位 · 已修 ${fixed}/${total}`;
  const installed = f === null
    ? ''
    : (['drive', 'power'] as const)
      .filter((role) => f.parts[role].holding.status === 'consumed' && f.parts[role].origin !== null)
      .map((role) => f.parts[role].origin!)
      .map((item) => knownItemVisual(item.defId, item.quality, 'material', 44))
      .join('');
  return `<button type="button" class="ws-repair-bay${empty ? ' empty' : ''}${picked ? ' selected' : ''}${repair !== null && picked ? ' preview' : ''}" style="${workshopPx(WORKSHOP_REPAIR_BAY)}" data-action="ws-repair-bay" data-testid="ws-repair-bay" aria-pressed="${picked}" aria-label="${esc(label)}"${empty ? ' disabled aria-disabled="true"' : ''}>
      <span class="ws-repair-bay-body" aria-hidden="true">${repair !== null && picked ? repairVisual(repair.item, 84) : installed}</span>
      <span class="ws-repair-bay-tag">${esc(label)}</span></button>`;
}

export function renderWorkshop(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const tutorialId = s.flags.tutorialItemId;
  const art = workshopArt();
  const names = SLOT_NAMES(ctx.config);
  const slots = ctx.config.components.slots;
  const firstSlot = slots[0];
  if (firstSlot === undefined) return '<div class="workshop-bench" data-testid="workshop-bench"><p class="ws-empty">当前配置没有可用增强槽。</p></div>';
  const slotId = slots.find(id => id === ctx.ui.selectedSlot) ?? firstSlot;
  const candidates = Object.values(s.inventory.items)
    .filter((i): i is ItemInstance => i.kind === 'component' && i.location === 'warehouse')
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const repairs = repairCandidates(s);
  const repair = repairs.find((r) => r.item.id === ctx.ui.selectedComponent) ?? null;
  const bayPicked = ctx.ui.selectedSlot === REPAIR_BAY;
  const selected = candidates.find((c) => c.id === ctx.ui.selectedComponent) ?? null;
  const tab: WorkshopTab = ctx.ui.workshopTab;
  const showPreview = tab === 'parts' && selected !== null;
  // 旧马达装好后立刻给一个可见的调校反馈：夹板纸上的小徽标 + 机柜前的轻微青绿光。
  const tuned = tutorialState(s) !== null && tutorialSale(s) === null && tutorialDriveRepaired(s);
  const views = new Map(slots.map((id) => [id, slotView(ctx, s, id, selected, showPreview && id === slotId)]));
  const anyInstalled = slots.some((id) => s.machine.slots[id] !== null);
  const candidate = (item: ItemInstance, r?: RepairCandidate): string => {
    const blocked = r ? false : !trial(ctx, { type: 'InstallComponent', itemId: item.id, slotId }).ok;
    const picked = item.id === ctx.ui.selectedComponent;
    const label = r ? itemName(ctx.config, item.defId) : instanceLabel(ctx.config, item);
    return `<li data-key="${esc(item.id)}" class="ws-part-card${picked ? ' selected' : ''}"><button type="button" class="ws-part-info" data-action="ws-part-info" data-arg="${esc(item.id)}" aria-label="查看${esc(label)}详情"><span class="cand-art">${r ? repairVisual(item, 54) : workshopVisual(item, 54)}</span><span class="cand-text"><b>${esc(label)}</b><small>${r ? `修理件 · ${esc(r.label)} · 机芯位` : `增强件 · ${blocked ? '当前槽不可装' : '通用槽可装'}`} · 1 件</small></span></button><div class="ws-part-actions"><button type="button" class="cand${blocked ? ' is-blocked' : ''}" data-action="ws-select" data-arg="${esc(item.id)}"${r ? ` data-testid="ws-repair-cand-${esc(r.role)}"` : ''} aria-pressed="${picked}">${picked ? '已选待装' : '选择安装'}</button>${r ? '' : maintenanceActions(ctx, s, item)}</div></li>`;
  };
  const list = candidates.length + repairs.length === 0 ? `<p class="ws-empty">${anyInstalled ? '没有待装组件；已装件可在记事本查看。' : '尚无可安装组件，箱子随机产出。'}</p>` : `<ul class="cand-list">${repairs.map(r => candidate(r.item, r)).join('')}${candidates.map(c => candidate(c)).join('')}</ul>`;
  const trialOk = selected !== null && trial(ctx, { type: 'InstallComponent', itemId: selected.id, slotId }).ok;
  // 未选中时也给出“为什么都不能装”的唯一原因：候选行的禁用标记只说明结果，原因在预览纸说一次。
  const blockedReasons = selected === null
    ? candidates.flatMap((c) => { const t = trial(ctx, { type: 'InstallComponent', itemId: c.id, slotId }); return t.ok ? [] : [t.reason]; })
    : [];
  const blockedReason = selected === null && candidates.length > 0 && blockedReasons.length === candidates.length ? blockedReasons[0]! : null;
  // 供电已装、只等首次试机时，不再说“装好配件”；保留同一条真实阻断，只换成当前下一步。
  const lockReason = blockedReason === null ? null : firstRepairLockText(s, blockedReason);
  const mods = computeModifiers(installedComponents(s.machine.slots, s.inventory.items, ctx.config), ctx.config);
  const overview = `<p class="ws-summary">当前综合：成本 ${ratioText(mods.creditFactor ?? mods.cost)} · 产出 ${ratioText(mods.yield)} · 回收 ${ratioText(mods.recycle)} · 接单 ${ratioText(mods.orderReward)} · 揭晓耗时 ${ratioText(mods.reveal)} · 已装 ${slots.filter(id => s.machine.slots[id] !== null).length}/${slots.length} 槽</p>`;
  const cost = costLineText(ctx, s, tab, slotId, selected, repair, bayPicked);
  const chips = slots.map((id, i) => slotCard(ctx, s, id, names[id] ?? '增强槽', id === slotId && !bayPicked, i * (WORKSHOP_LAYOUT.chip[2] + WORKSHOP_LAYOUT.chipGap), views.get(id)!)).join('');
  const link = showPreview ? previewLink(slotId, candidates.findIndex((c) => c.id === selected.id)) : '';
  return `<div class="workshop-bench" data-testid="workshop-bench">
    ${workshopChrome(ctx)}
    <div class="ws-stage-wrap">
    <section class="open-machine l06-machine ws-stage${tuned ? ' is-tuned' : ''}" aria-label="水果机改装：正面水果机整扇前门向左打开，右侧夹板上三个通用槽" data-testid="open-machine">
      <h1 class="sr" tabindex="-1">改装</h1>
      <div class="ws-art" aria-hidden="true">${art.html}</div>
      ${tuned ? '<span class="ws-tuned-glow" aria-hidden="true"></span><span class="ws-tuned-band" aria-hidden="true"></span>' : ''}
      ${art.missing ? '<p class="ws-art-missing">机柜图暂不可用；夹板、三槽命中区与安装／开台准备动作仍可用。</p>' : ''}
      ${tuned ? `<p class="ws-tuned-badge" data-testid="workshop-tuned-badge" style="${workshopPx(WORKSHOP_LAYOUT.tunedBadge)}"><span class="ws-tuned-dot" aria-hidden="true"></span><b>调校灯已亮</b><span>运转件已装好</span></p>` : ''}
      <div class="ws-mounted">${slots.map(id => {
        const geometry = WORKSHOP_SLOTS[id];
        const view = views.get(id)!;
        if (!geometry) return '';
        const selection = view.preview && !view.blocked ? workshopSelection(id) : '';
        const label = view.item === undefined ? '空槽' : instanceLabel(ctx.config, view.item);
        return `${selection}<div class="ws-mounted-body${view.preview ? ' preview' : ''}${view.blocked ? ' blocked' : ''}${view.item === undefined ? ' empty' : ' installed'}" data-testid="slot-body-${esc(id)}" data-state="${view.preview ? (view.blocked ? 'blocked' : 'preview') : view.item === undefined ? 'empty' : 'installed'}" style="${workshopPx(geometry.body)}" aria-hidden="true"><span>${view.item === undefined ? '' : workshopBody(view.item, geometry.body[2], geometry.body[3], geometry.body[2] * .94, geometry.body[3] * .94)}</span>${view.preview ? `<span class="ws-slot-tag${view.blocked ? ' blocked' : ''}">${view.blocked ? '不可安装' : view.replacing ? '替换预览' : '待安装'}</span>` : ''}</div>
          <button type="button" class="ws-slot-hit${selection ? ' has-selection-art' : view.preview && !view.blocked ? ' preview-fallback' : ''}${id === slotId ? ' selected' : ''}${view.blocked ? ' blocked' : ''}" style="${workshopPx(geometry.hit)}" data-key="hit-${esc(id)}" data-action="ws-slot" data-arg="${esc(id)}" aria-pressed="${id === slotId}" aria-label="选择${esc(names[id] ?? '增强槽')}，${esc(label)}${view.state === label ? '' : `，${esc(view.state)}`}"></button>`;
      }).join('')}</div>
      ${repairBay(s, bayPicked, repair)}
      ${link}
      <section class="cand-col ws-parts-tray" aria-labelledby="cand-h" style="${workshopPx(WORKSHOP_LAYOUT.candidates)}"${tab === 'parts' ? '' : ' hidden'}><h2 id="cand-h">待装零件 · 点图查看详情</h2>${list}</section>
      <aside class="ws-clipboard" aria-label="改装夹板">
        <div class="ws-clip-tabs" role="tablist" aria-label="夹板栏目" style="${workshopPx(WORKSHOP_LAYOUT.tabs)}">
          ${tabButton('parts', tab, '待装零件')}${tabButton('repair', tab, '修理机器')}${tabButton('tutorial', tab, '教程')}
        </div>
        <div class="ws-panel ws-panel-parts" role="tabpanel" id="ws-panel-parts" aria-labelledby="ws-tab-parts"${tab === 'parts' ? '' : ' hidden'}>
          <section class="preview-col" data-testid="ws-overview" aria-label="机台总览与安装对比" style="${workshopPx(WORKSHOP_LAYOUT.preview)}">${repair !== null ? repairPreview(repair, bayPicked, itemName(ctx.config, repair.item.defId)) : installPreview(ctx, s, selected, slotId, names[slotId] ?? '增强槽', lockReason)}${overview}</section>
        </div>
        <div class="ws-panel ws-panel-repair" role="tabpanel" id="ws-panel-repair" aria-labelledby="ws-tab-repair"${tab === 'repair' ? '' : ' hidden'}>
          <div class="ws-paper-scroll ws-repair-panel" style="${workshopPx(WORKSHOP_LAYOUT.repairPanel)}">${renderFirstRepair(ctx, s.firstRepair.mode === 'required' && s.firstRepair.version === 1 ? { omitCurrentAction: true, openHistory: true, hideGoalAction: true } : { openHistory: true, allowRepair: true })}</div>
        </div>
        <div class="ws-panel ws-panel-tutorial" role="tabpanel" id="ws-panel-tutorial" aria-labelledby="ws-tab-tutorial"${tab === 'tutorial' ? '' : ' hidden'}>
          <div class="ws-paper-scroll ws-tutorial-panel" style="${workshopPx(WORKSHOP_LAYOUT.tutorialPanel)}">${tutorialPanel(ctx, s, tutorialId)}</div>
        </div>
        ${cost.text === '' ? '' : `<p class="ws-cost${cost.reason ? ' reason' : ''}" style="${workshopPx(WORKSHOP_LAYOUT.cost)}"${cost.testid === undefined ? '' : ` data-testid="${cost.testid}"`}>${esc(cost.text)}</p>`}
        ${primaryAction(ctx, s, tab, slotId, names[slotId] ?? '增强槽', selected, tutorialId, trialOk, repair, bayPicked)}
        <div class="ws-slot-controls" aria-label="三个通用增强槽">${chips}</div>
      </aside>
    </section>
    </div>
  </div>`;
}
