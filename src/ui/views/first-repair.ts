import { firstRepairView, repairSalePreview, REPAIR_PARTS } from '../../domain';
import type { CommandBody } from '../../app/game';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import type { PageId } from '../ctx';
import { esc, itemName, money, qualityBadge } from '../format';
import { itemVisual, knownItemVisual } from '../item-visual';

/** 一条可操作目标；原动作准入与失败原因仍由trial和领域负责。 */
export function repairGoal(ctx: Ctx): { text: string; progress: number; page: PageId; selector: string; control: string } | null {
  const s = ctx.state;
  if (!s || s.firstRepair.mode !== 'required') return null;
  const v = firstRepairView(s);
  if (v.completed) return null;
  const progress = v.parts.filter(p => p.status === 'consumed').length;
  const goal = (text: string, selector: string, page: PageId = 'machine', control = '') => ({ text, selector, page, progress, control });
  const blocked = (text: string) => goal(text, '.first-repair h2');
  if (ctx.block) return blocked(ctx.block);
  const commandGoal = (body: CommandBody, text: string, name: string, arg = '') => {
    const selector = `[data-testid=${name}${arg ? `-${arg}` : ''}]`;
    const result = trial(ctx, body);
    if (result.ok) return goal(text, selector, 'machine', action(ctx, body, name, text, arg));
    if (result.code === 'E_INSUFFICIENT_FUNDS' && trial(ctx, { type: 'WithdrawCoins' }).ok) {
      return goal('钱包不足，先退回机台可退余额，再继续当前开台准备操作', '[data-testid=repair-withdraw]', 'machine', action(ctx, { type: 'WithdrawCoins' }, 'repair-withdraw', '先退回机台可退余额'));
    }
    return blocked(result.reason);
  };
  if (s.boxes) return goal('继续搜箱，整箱揭晓后材料才入库', 'h1', 'search', '<button type="button" data-action="nav" data-arg="search" data-testid="repair-search">继续搜箱</button>');
  if (s.firstRepair.calibration.status === 'pending') return commandGoal({ type: 'CompleteCalibration', calibrationId: s.firstRepair.calibration.snapshot.id }, '完成已保存校准', 'repair-complete');
  const part = v.parts.find(p => p.status !== 'consumed');
  if (part?.reclaim) return commandGoal(part.reclaim, `按原实收取回${part.label}原件`, 'repair-reclaim', part.role);
  if (part?.repair) return commandGoal(part.repair, `用仓库原件修好${part.label}`, 'repair-part', part.role);
  if (!v.boxBought) return commandGoal({ type: 'BuyFirstRepairBox' }, '购买唯一配件箱 · 12币', 'repair-box');
  if (!v.complete) return goal('核对开台准备原件位置，继续完成修理', '.first-repair h2');
  const calibration = trial(ctx, { type: 'StartCalibration' });
  if (!s.firstRepair.teachingInsert || (!calibration.ok && calibration.code === 'E_INSUFFICIENT_CREDITS')) return commandGoal({ type: 'InsertCoins', amountMinor: 100 }, '向水果机投入1币，可退回；满足条件后确认校准', 'repair-insert');
  if (!calibration.ok) return blocked(calibration.reason);
  return commandGoal({ type: 'StartCalibration' }, '确认首次校准 · 消耗水果机1币', 'repair-calibrate');
}

export function renderRepairGoal(ctx: Ctx): string {
  const goal = repairGoal(ctx);
  if (!goal) return '';
  return `<aside class="repair-goal" data-testid="repair-goal" aria-label="当前开台准备目标"><span>开台准备 ${goal.progress}/3</span>
    <strong>${esc(goal.text)}</strong><button type="button" data-action="repair-goal">前往当前操作</button></aside>`;
}

function action(ctx: Ctx, body: CommandBody, name: string, label: string, arg = ''): string {
  const t = trial(ctx, body);
  return `<button type="button" data-action="${name}" data-arg="${esc(arg)}" data-testid="${name}${arg ? `-${esc(arg)}` : ''}"${t.ok ? '' : ' disabled'}>${esc(label)}</button>${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

/** 单一原生消费者：改装与水果机共享真实进度、命令试算和所有权。
 *  #139 L06：改装页把“当前开台准备目标”的主按钮放到夹板主按钮位，故可省略重复的动作行（仍保留目标文字与详情）。 */
export function renderFirstRepair(ctx: Ctx, opts: { omitCurrentAction?: boolean; openHistory?: boolean; hideGoalAction?: boolean } = {}): string {
  const s = ctx.state;
  if (!s) return '';
  const v = firstRepairView(s);
  if (v.mode === 'legacy') return '<p data-testid="repair-legacy">历史水果机可继续经营；未领取本次三部位开台准备与20苹果校准。</p>';
  // 改装页把当前目标动作放在夹板主按钮位：纸内不再输出同一个命中区（每步只有一个可操作 DOM）。
  const goal = repairGoal(ctx);
  const suppressed = (name: string, arg = ''): boolean =>
    opts.hideGoalAction === true && goal !== null && goal.selector === `[data-testid=${name}${arg === '' ? '' : `-${arg}`}]`;
  const act = (name: string, body: CommandBody, label: string, arg = ''): string => (suppressed(name, arg) ? '' : action(ctx, body, name, label, arg));
  const rows = v.parts.map(p => {
    const detail = p.hidden ? '箱内尚未揭晓' : p.status === 'unissued' ? '配件箱尚未购买' : p.status === 'consumed' ? '原件已消耗，维修完成' : p.location === 'custody' ? '原件在杂货铺保管' : p.location === 'box' ? '已揭晓，等待整箱入库' : '原件在仓库';
    const art = p.origin === null ? itemVisual({ kind: 'unknown', size: 48 }) : knownItemVisual(p.origin.defId, p.origin.quality, 'material', 48);
    const requirement = p.hidden ? '箱内尚未揭晓' : `${esc(itemName(ctx.config, REPAIR_PARTS[p.role].defId))}（${qualityBadge(REPAIR_PARTS[p.role].quality)}）`;
    return `<li data-testid="repair-row-${p.role}" data-repair-status="${p.status}"><h3>${esc(p.label)}</h3><div class="repair-art">${art}</div><p>所需：${requirement}</p><p>${detail}${p.origin ? ` · ${esc(p.origin.itemId)}` : ''}</p>
      ${p.repair ? act('repair-part', p.repair, `免费修理${p.label}（消耗原件）`, p.role) : ''}
      ${p.reclaim ? act('repair-reclaim', p.reclaim, `原物取回 ${money(p.reclaimMinor!, ctx.scale)} 币`, p.role) : ''}</li>`;
  }).join('');
  const box = v.boxBought ? `<p>唯一配件箱已购${v.boxCompleted ? '，两件已入库' : '，搜箱进行中'}。</p>${!v.boxCompleted && !suppressed('repair-search') ? '<button type="button" data-action="nav" data-arg="search" data-testid="repair-search">继续搜箱</button>' : ''}`
    : act('repair-box', { type: 'BuyFirstRepairBox' }, '购买唯一配件箱 · 12 币');
  const f = s.firstRepair;
  if (f.mode !== 'required') return '';
  const c = f.calibration;
  const calibration = c.status === 'completed'
    ? `<p data-testid="calibration-completed">首次校准已提交：1币 → 20苹果（只发一次）。这是教学校准，不是正式开奖；接下来去水果机自己押分、按启动。当前可用 ${v.availableWhole} 苹果，经营已开放。</p><button type="button" data-action="repair-story"${v.fruitLanded ? '' : ' disabled'}>查看06 · 真苹果</button>${v.fruitLanded ? '' : '<p>苹果已用完；历史发放记录仍保留。</p>'}`
    : c.status === 'pending'
      ? `<p data-testid="calibration-pending">1币已从水果机扣除，20苹果尚待结算；不会再次扣款。</p>${act('repair-complete', { type: 'CompleteCalibration', calibrationId: c.snapshot.id }, '完成已保存校准')}`
      : `<p>三修 ${v.complete ? '3/3完成' : '尚未完成'}；教学投币${f.teachingInsert ? '已提交（退款不抹去此记录）' : '尚未提交'}。</p>
        ${act('repair-insert', { type: 'InsertCoins', amountMinor: 100 }, '真实投1币（可退）')}
        ${act('repair-withdraw', { type: 'WithdrawCoins' }, '退回机台可退余额')}
        ${act('repair-calibrate', { type: 'StartCalibration' }, '确认首次校准 · 消耗水果机1币')}`;
  const body = `<h2>05 · 三部位开台准备</h2><p>供电 → 运转 → 出果。原件可卖；按实际实收价取回同一件。首次校准入库后开放普通箱、增强安装与经营支出。</p><ul>${rows}</ul>${box}${calibration}<p data-testid="self-taste-disabled">07 自食尚未启用，不消耗苹果；可以继续经营。</p>`;
  if (v.completed) return `<details class="first-repair repair-history" data-testid="first-repair"${opts.openHistory === true ? ' open' : ''}><summary>开台准备已完成 · 校准记录与06</summary><div class="repair-details">${body}</div></details>`;
  const current = opts.omitCurrentAction === true ? '' : goal?.control ?? '';
  return `<section class="first-repair repair-current" data-testid="first-repair"><h2>开台准备 ${v.parts.filter(p => p.status === 'consumed').length}/3</h2><p>${esc(goal?.text ?? '核对开台准备进度')}</p>${current === '' ? '' : `<div class="repair-current-action">${current}</div>`}<details class="repair-history"${opts.openHistory === true ? ' open' : ''}><summary aria-label="查看部位、原件与校准详情">开台准备详情</summary><div class="repair-details">${body}</div></details></section>`;
}

export function repairSaleNote(ctx: Ctx, ids: readonly string[], unitPrice: number | null): string {
  if (!ctx.state) return '';
  return repairSalePreview(ctx.state, ids, unitPrice).map(p => `<p data-testid="repair-sale-note">此原件用于${p.label}维修，本次实际到账 ${money(p.receivedMinor, ctx.scale)} 币；店内保留同一原物，随时按本次实收 ${money(p.receivedMinor, ctx.scale)} 币取回。售款不冻结，仍可继续卖出。</p>`).join('');
}

export function renderRepairCustody(ctx: Ctx): string {
  if (!ctx.state) return '';
  const v = firstRepairView(ctx.state);
  const held = v.parts.filter(p => p.reclaim !== null);
  if (v.mode === 'legacy' || held.length === 0) return '';
  return `<section data-testid="repair-custody"><h2>开台准备原件保管处</h2><p>不受本轮清单影响；取回不补额度、不重置轮次。</p>${held.length ? held.map(p => `<div data-key="custody-${esc(p.role)}"><div class="repair-art">${knownItemVisual(p.origin!.defId, p.origin!.quality, 'material', 48)}</div><p>${esc(itemName(ctx.config, p.origin!.defId))} · ${esc(p.origin!.itemId)} · 原实收 ${money(p.reclaimMinor!, ctx.scale)} 币</p>${action(ctx, p.reclaim!, 'repair-reclaim', '按原实收取回同一件', p.role)}</div>`).join('') : '<p>当前没有在店保管的开台准备原件。</p>'}</section>`;
}
