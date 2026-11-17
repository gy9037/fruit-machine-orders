// #209 当前目标摘要。不暗屏、不暂停、不锁操作。试跑标记来自领域配置，不写死成正式规则。
// 做得到的条件才给「去哪做」；做不到时只写缺口和替代路径，不放点了没反应的按钮。
import { creditBalance } from '../../domain/credit';
import { publishBlockReason } from '../../domain/campaign';
import { upgradePlan } from '../../domain';
import { upgradeCostMinor, upgradeSalesNeedMinor } from '../../domain/machine-rules';
import { availableFruit } from '../../domain/fruit-reserve';
import { growthBoard, growthChrome } from '../../domain/growth';
import type { GrowthBoardStage, GrowthLine } from '../../domain/growth';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc } from '../format';

function sellableFruit(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  return Object.keys(state.inventory.fruits).some((id) => availableFruit(state, id) > (state.growth.excludedFruit[id] ?? 0));
}

function canSpin(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  if (state.machine.pendingSpin !== null) return true;
  const credit = creditBalance(state, ctx.config);
  return credit === null || credit.whole >= 1;
}

function campaignReady(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  if (state.community.campaign?.status === 'active') return true;
  return Object.values(state.community.members).some((member) => member.inCommunity && publishBlockReason(state, ctx.config, member.id) === null);
}

function communityWork(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  return Object.values(state.community.opportunities).some((opp) => opp.status === 'pending') || state.orders.offered.some((id) => state.orders.byId[id]?.customerId !== null);
}

function canUpgradePart(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  return Object.values(state.inventory.items).some((item) => {
    const plan = upgradePlan(state, ctx.config, item.id);
    if (plan === null || plan.legacy || plan.next === null || plan.materialIds === null) return false;
    return trial(ctx, { type: 'UpgradeComponent', itemId: item.id, materialIds: plan.materialIds }).ok;
  });
}

function legalLoadout(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  return Object.values(state.inventory.items).some((item) => item.location === 'installed' && item.kind === 'component' && (item.upgrade?.level ?? 0) >= 2);
}

/** 只有跳过去之后那个入口现在能点，才返回路线。 */
export function growthGo(ctx: Ctx, line: GrowthLine): { route: string; label: string } | null {
  const state = ctx.state;
  if (state === null || line.done) return null;
  switch (line.id) {
    case 'r1-spin':
      return canSpin(ctx) ? { route: 'machine', label: state.machine.pendingSpin === null ? '去机台' : '去开奖' } : null;
    case 'r1-sale':
      return sellableFruit(ctx) ? { route: 'inventory', label: '去库存' } : null;
    case 'r1-visit': {
      const id = state.customers.activeVisitId;
      return id !== null && state.customers.visits[id]?.status === 'waiting' ? { route: 'reception', label: '去接待' } : null;
    }
    case 'r1-goal':
      return { route: 'growth', label: '去追踪' };
    case 'r2-referral':
      return campaignReady(ctx) ? { route: 'phone-campaign', label: '去老客带新' } : null;
    case 'r2-buyers':
    case 'r2-repeat':
      return communityWork(ctx) ? { route: 'phone-community', label: '去社群' } : null;
    case 'r3-machine': {
      if (state.machine.level >= 2 || state.machine.pendingSpin !== null) return null;
      const scale = ctx.config.currency.moneyScale;
      if (state.growth.paidFruitBaseMinor < upgradeSalesNeedMinor(scale)) return null;
      if (state.wallet.cash - state.wallet.frozen < upgradeCostMinor(scale)) return null;
      return { route: 'machine-upgrade', label: '去升级整机' };
    }
    case 'r3-component':
      return canUpgradePart(ctx) ? { route: 'workshop', label: '去改装台' } : null;
    case 'r3-trial':
      return legalLoadout(ctx) && canSpin(ctx) ? { route: 'machine', label: '去机台' } : null;
    case 'r4-produce':
    case 'r4-funds':
      return state.growth.stageR4 === null && canSpin(ctx) ? { route: 'machine', label: state.machine.pendingSpin === null ? '去机台' : '去开奖' } : null;
    case 'r4-sell':
    case 'r4-flow':
      return state.growth.stageR4 === null && sellableFruit(ctx) ? { route: 'inventory', label: '去库存' } : null;
    default:
      return null;
  }
}

function machineCashNote(ctx: Ctx, line: GrowthLine): string | null {
  const state = ctx.state;
  if (state === null || line.id !== 'r3-machine' || line.done || state.machine.level >= 2) return null;
  const scale = ctx.config.currency.moneyScale;
  if (state.growth.paidFruitBaseMinor < upgradeSalesNeedMinor(scale)) return null;
  const gap = upgradeCostMinor(scale) - (state.wallet.cash - state.wallet.frozen);
  if (gap <= 0) return null;
  return `还差 ${(gap / scale).toFixed(0)} 币。`;
}

/** 把「当前/目标，还差多少」拆成条件、差额，以及差额句号后的补充说明。 */
function splitRemain(text: string): { condition: string; gap: string; extra: string } {
  const mark = '，还差 ';
  const at = text.indexOf(mark);
  if (at < 0) return { condition: text, gap: '', extra: '' };
  const rest = text.slice(at + 1);
  const stop = rest.indexOf('。');
  if (stop >= 0 && stop < rest.length - 1) {
    return { condition: text.slice(0, at), gap: rest.slice(0, stop + 1), extra: rest.slice(stop + 1) };
  }
  return { condition: text.slice(0, at), gap: rest, extra: '' };
}

function lineButtons(ctx: Ctx, stage: GrowthBoardStage, achievedView: boolean): string {
  // R1 是四项里做到两项；没做的是备选项。R2—R4 每条都必达，永久完成后按达成记录写「已记下」，不跟随后续窗口数字改口。
  const optional = stage.id === 'R1';
  return stage.lines.map((line) => {
    const cashNote = machineCashNote(ctx, line);
    const settled = achievedView && stage.achieved;
    const recorded = line.done || !optional;
    const status = settled
      ? (recorded ? '已记下' : '不需要了')
      : stage.id === 'R4' && line.done
        ? '这一窗已够'
        : (line.done ? '已记下' : '');
    const parts = splitRemain(settled ? '' : line.progress);
    const cash = settled || cashNote === null ? '' : cashNote;
    const explanation = settled || cashNote !== null ? '' : line.note;
    const go = settled || cash !== '' ? null : growthGo(ctx, line);
    const button = go === null
      ? ''
      : `<span class="task-actions"><button type="button" class="task-action" data-action="growth-go" data-arg="${esc(go.route)}" data-testid="growth-go-${esc(line.id)}">${esc(go.label)}</button></span>`;
    const progress = `${parts.condition === '' ? '' : `<span class="growth-line-progress num">${esc(parts.condition)}</span>`}${status === '' ? '' : `<span class="growth-line-status">${status}</span>`}`;
    return `<li data-testid="growth-line" data-growth-task="${esc(line.id)}">
      <span class="growth-line-name">${esc(line.title)}</span>
      ${button}
      ${progress === '' ? '' : `<p class="task-progress-line">${progress}</p>`}
      ${parts.gap === '' ? '' : `<p class="task-gap">${esc(parts.gap)}</p>`}
      ${cash === '' ? '' : `<p class="task-gap" data-testid="growth-gap-${esc(line.id)}">${esc(cash)}</p>`}
      ${explanation === '' ? '' : explanation.length > 24
        ? `<details class="growth-note"><summary>说明</summary><p data-testid="growth-gap-${esc(line.id)}">${esc(explanation)}</p></details>`
        : `<p class="growth-note" data-testid="growth-gap-${esc(line.id)}">${esc(explanation)}</p>`}
    </li>`;
  }).join('');
}

export function renderGrowthSummary(ctx: Ctx): string {
  if (ctx.state === null) return '';
  const view = growthChrome(ctx.state, ctx.config);
  if (!view.visible) return '';
  const expanded = ctx.ui?.growthOpen ?? !ctx.state.growth.introDismissed;
  const chip = `${esc(view.stageName)} ${esc(view.progress)}${view.achieved ? ' 已达成' : ''}`;
  if (!expanded) {
    return `<button type="button" class="growth-chip" data-action="growth-expand" data-testid="growth-chip" title="${esc(view.pilotNotice)}">${chip}</button>`;
  }
  const page = ctx.ui?.page ?? 'scene';
  const place = page === 'scene' ? 'scene' : 'bar';
  const r1Open = view.stageId === 'R1' && ctx.state.growth.stageR1 === null;
  const nextLine = view.lines.map((line) => ({ line, go: growthGo(ctx, line) })).find((row) => row.go !== null);
  const action = r1Open ? null : view.achieved || nextLine?.go == null ? 'growth' : nextLine.go.route;
  const actionLabel = r1Open ? null : view.achieved ? (view.stageId === 'R1' ? '下一阶段' : '选下一个目标') : (nextLine?.go?.label ?? '看还差什么');
  const go = action && actionLabel
    ? `<button type="button" class="growth-go" data-action="growth-go" data-arg="${esc(action)}" data-testid="growth-next">${esc(actionLabel)}</button>`
    : '';
  const heading = r1Open
    ? `<p class="growth-kicker" data-testid="growth-intro-title">开张试卖 · 接下来可以做这些 <span class="num">${esc(view.progress)}</span></p>`
    : `<p class="growth-now" data-testid="growth-progress"><span class="growth-now-text"><b>${esc(view.stageName)}</b> <span class="num">${esc(view.progress)}</span>${view.achieved ? ' 已达成' : ''}</span>${go}</p>`;
  const introHint: Record<string, string> = {
    'r1-spin': '分不够就换一种',
    'r1-sale': '先出果，或选其他行动',
    'r1-visit': '等下一位街坊',
  };
  const list = r1Open
    ? `<ul class="growth-compact" data-testid="growth-intro">${view.lines.map((line) => {
        const jump = growthGo(ctx, line);
        const button = jump === null ? '' : `<button type="button" class="growth-link" data-action="growth-go" data-arg="${esc(jump.route)}" data-testid="growth-go-${esc(line.id)}">${esc(jump.label)}</button>`;
        const hint = jump === null && !line.done ? introHint[line.id] ?? '' : '';
        return `<li data-testid="growth-line" data-growth-task="${esc(line.id)}">${line.done ? '已记下 ' : ''}${esc(line.title)} <b class="num">${esc(line.progress)}</b>${hint === '' ? '' : ` <span class="growth-gap">${esc(hint)}</span>`}${button}</li>`;
      }).join('')}</ul>`
    : '';
  return `<aside class="growth-summary" data-testid="growth-summary" data-place="${place}" data-pilot="${esc(view.pilotId)}" data-stage="${esc(view.stageId)}" title="${esc(view.pilotNotice)}">
    ${heading}
    <p class="growth-pilot sr" data-testid="growth-pilot">${esc(view.pilotNotice)}</p>
    ${list}
    <button type="button" class="growth-fold" data-action="growth-dismiss" data-testid="growth-intro-dismiss">收起</button>
  </aside>`;
}

function stageHead(stage: GrowthBoardStage, opened: boolean): string {
  const collapsed = stage.achieved && !opened;
  const reward = stage.rewardCoins <= 0 ? '' : `<p class="task-reward"><span class="num">${stage.rewardCoins} 币</span></p>`;
  const claim = stage.rewardCoins <= 0
    ? ''
    : `<button type="button" class="${stage.claimable ? 'task-action' : 'task-link'}" data-action="growth-claim" data-arg="${esc(stage.id)}"${stage.claimable ? '' : ' disabled'}>${stage.claimed ? '已领取' : '领取'}</button>`;
  const track = `<button type="button" class="${stage.claimable ? 'task-link' : 'task-action'}" data-action="growth-track" data-arg="${esc(stage.id)}" data-testid="growth-track-${esc(stage.id)}">${stage.tracked ? '追踪中' : '追踪'}</button>`;
  const toggle = stage.achieved
    ? `<button type="button" class="task-link" data-action="growth-stage-toggle" data-arg="${esc(stage.id)}"${opened ? '' : ` data-testid="growth-open-${esc(stage.id)}"`}>${opened ? '收起' : '展开'}</button>`
    : '';
  const settled = collapsed ? `<span class="growth-settled" data-testid="growth-status-${esc(stage.id)}">已永久记下</span>` : '';
  const claimState = stage.claimable ? '<span class="task-status">可领取</span>' : '';
  return `<div class="growth-stage-head"><h3>${esc(stage.name)}</h3>${settled}${claimState}${reward}<div class="task-actions">${collapsed ? '' : track}${claim}${collapsed ? track : ''}${toggle}</div></div>`;
}

function stageStatus(stage: GrowthBoardStage): string {
  if (stage.status === '') return '';
  const parts = splitRemain(stage.status);
  return `${parts.condition === '' ? '' : `<p class="growth-status" data-testid="growth-status-${esc(stage.id)}">${esc(parts.condition)}</p>`}
    ${parts.gap === '' ? '' : `<p class="task-gap">${esc(parts.gap)}</p>`}
    ${parts.extra === '' ? '' : `<p class="growth-note">${esc(parts.extra)}</p>`}`;
}

export function renderGrowthBoard(ctx: Ctx): string {
  if (ctx.state === null) return '';
  const stages = growthBoard(ctx.state, ctx.config);
  const notice = stages.length > 0 ? growthChrome(ctx.state, ctx.config).pilotNotice : '';
  const current = stages.find((stage) => !stage.achieved) ?? stages.find((stage) => stage.tracked) ?? stages[0];
  const ordered = current === undefined ? stages : [current, ...stages.filter((stage) => stage !== current)];
  const rows = ordered.map((stage) => {
    const opened = stage.achieved && ctx.ui.growthStageOpen === stage.id;
    const collapsed = stage.achieved && !opened;
    const head = stageHead(stage, opened);
    if (collapsed) {
      return `<li class="growth-stage is-ready is-collapsed${stage.claimable ? ' is-claimable' : ''}" data-testid="growth-stage" data-stage="${esc(stage.id)}" data-current="${stage === current ? 'true' : 'false'}">
        ${head}
      </li>`;
    }
    return `<li class="growth-stage${stage.achieved ? ' is-ready' : ''}${stage.claimable ? ' is-claimable' : ''}" data-testid="growth-stage" data-stage="${esc(stage.id)}" data-current="${stage === current ? 'true' : 'false'}">
      ${head}
      ${stageStatus(stage)}
      <ul class="growth-lines">${lineButtons(ctx, stage, stage.achieved)}</ul>
    </li>`;
  }).join('');
  const best = ctx.state.growth.best;
  const bestText = best === null || ctx.state.growth.stageR4 !== null
    ? ''
    : `<li class="growth-best" data-testid="growth-best">历史最好只作对照：产出 ${(best.producedMinor / ctx.config.currency.moneyScale).toFixed(0)} 币，售出 ${(best.soldMinor / ctx.config.currency.moneyScale).toFixed(0)} 币。它不是当前完成。</li>`;
  const fold = notice === '' ? '' : `<details class="task-aside" data-testid="growth-board-pilot"><summary>试跑说明</summary><p>${esc(notice)}</p></details>`;
  return `<div class="growth-board" data-testid="growth-board">
    <ul class="task-list" id="task-list" data-testid="task-list">${rows}${bestText}</ul>
    ${fold}
  </div>`;
}
