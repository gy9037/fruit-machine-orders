// #209 当前目标摘要。不暗屏、不暂停、不锁操作。试跑标记来自领域配置，不写死成正式规则。
// 做得到的条件才给「去哪做」；做不到时只写缺口和替代路径，不放点了没反应的按钮。
import { creditBalance } from '../../domain/credit';
import { publishBlockReason } from '../../domain/campaign';
import { upgradePlan } from '../../domain';
import { upgradeCostMinor, upgradeSalesNeedMinor } from '../../domain/machine-rules';
import { availableFruit } from '../../domain/fruit-reserve';
import { growthBoard, growthChrome } from '../../domain/growth';
import type { GrowthBoardStage, GrowthLine } from '../../domain/growth';
import { FIRST_JOIN_GUIDE, showFirstJoinGuide } from '../community-guide';
import { renderLiveStageNotice, renderStageReviewButton } from './stage-notice';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc } from '../format';

function waitingVisit(ctx: Ctx): boolean {
  const state = ctx.state;
  if (state === null) return false;
  const id = state.customers.activeVisitId;
  return id !== null && state.customers.visits[id]?.status === 'waiting';
}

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
    // 进度行已经写了「已记下」时，不再另附「已记下一局」这类同义说明。
    const recordedNote = line.done && line.note.startsWith('已记下');
    const explanation = settled || cashNote !== null || recordedNote ? '' : line.note;
    const go = settled || cash !== '' ? null : growthGo(ctx, line);
    const button = go === null
      ? ''
      : `<span class="task-actions"><button type="button" class="task-action" data-action="growth-go" data-arg="${esc(go.route)}" data-testid="growth-go-${esc(line.id)}">${esc(go.label)}</button></span>`;
    const progressBits = [parts.condition, parts.gap, status].filter((part) => part !== '');
    const progress = progressBits.map((part) => `<span class="growth-keep">${esc(part)}</span>`).join('<span class="growth-keep"> · </span>');
    return `<li data-testid="growth-line" data-growth-task="${esc(line.id)}">
      <span class="growth-line-name">${esc(line.title)}</span>
      ${button}
      ${progressBits.length === 0 ? '' : `<p class="task-progress-line"><span class="growth-line-progress num">${progress}</span></p>`}
      ${cash === '' ? '' : `<p class="task-gap" data-testid="growth-gap-${esc(line.id)}">${esc(cash)}</p>`}
      ${explanation === '' ? '' : explanation.length > 24
        ? `<details class="growth-note"><summary>说明</summary><p data-testid="growth-gap-${esc(line.id)}">${esc(explanation)}</p></details>`
        : `<p class="growth-note" data-testid="growth-gap-${esc(line.id)}">${esc(explanation)}</p>`}
    </li>`;
  }).join('');
}

const DONE_WORD = '已达成';
/** 2、3、4 件写成中文，小标签里不出现阿拉伯数字。 */
const DONE_COUNT = ['', '', '两', '三', '四'] as const;

/** 展开气泡的一行：任务名和「已达成」之间一个空格。 */
export function growthDoneLine(title: string): string {
  return `${title} ${DONE_WORD}`;
}

/** 收起小标签。一件贴在一起；多件用任务页顺序的最后一件，中间没有空格。 */
export function growthDoneChip(titles: readonly string[]): string {
  const last = titles[titles.length - 1] ?? '';
  if (titles.length <= 1) return `${last}${DONE_WORD}`;
  const count = DONE_COUNT[titles.length] ?? '';
  return `${last}等${count}件${DONE_WORD}`;
}

function achievedTitle(titles: readonly string[]): string {
  const rows = titles.map((title) => `<li>${esc(growthDoneLine(title))}</li>`).join('');
  return `<ul class="growth-done-list" data-testid="growth-intro-title">${rows}</ul>`;
}

function progressTitle(view: ReturnType<typeof growthChrome>): string {
  return `<h4 data-testid="growth-intro-title">${esc(view.stageName)} <span class="num" data-testid="growth-progress">${esc(view.progress)}</span></h4>`;
}

/** 气泡只说下一件没完成的事。完整条件留在任务面板的成长页签。 */
function summaryBubble(ctx: Ctx, view: ReturnType<typeof growthChrome>): { lineTitle: string; action: string; label: string } {
  if (view.achieved) {
    return { lineTitle: '', action: 'growth', label: view.stageId === 'R1' ? '下一阶段' : '选下一个目标' };
  }
  const line = view.lines.find((item) => !item.done) ?? null;
  const go = line === null ? null : growthGo(ctx, line);
  if (go !== null) return { lineTitle: line?.title ?? '', action: go.route, label: go.label };
  return { lineTitle: line?.title ?? '', action: 'growth', label: '打开任务' };
}

/**
 * 右上角这一条提示的标识：阶段加下一步。
 * 首位街坊入群说明单独成条，不跟招揽街坊的任务行共用一个键。
 */
export function growthNextKey(ctx: Ctx): string | null {
  if (ctx.state === null) return null;
  const view = growthChrome(ctx.state, ctx.config);
  if (!view.visible) return null;
  if (showFirstJoinGuide(ctx.state)) return `${view.stageId}:first-join`;
  if (view.achieved) return `${view.stageId}:achieved`;
  const line = view.lines.find((item) => !item.done);
  return `${view.stageId}:${line?.id ?? 'none'}`;
}

/**
 * #297：气泡里点「去机台」只收起记下的那一条；下一步换了，回到玩家手动开合的状态。
 * 玩家点「×」收起整个会话，点小标签再展开，这两下都会清掉自动收起的记录。不看任务有没有记下。
 */
export function growthCornerExpanded(ctx: Ctx): boolean {
  if (ctx.state === null) return false;
  const folded = ctx.ui?.growthCollapsedStep;
  if (folded !== undefined && folded === growthNextKey(ctx)) return false;
  if (ctx.ui?.growthOpen !== undefined) return ctx.ui.growthOpen;
  return !ctx.state.growth.introDismissed;
}

export function renderGrowthSummary(ctx: Ctx): string {
  if (ctx.state === null) return '';
  const notice = renderLiveStageNotice(ctx);
  const view = growthChrome(ctx.state, ctx.config);
  if (!view.visible) return notice;
  const expanded = growthCornerExpanded(ctx);
  // 只在这一次渲染真的画出完成卡时收起气泡。离开店铺的抽屉页不画卡，气泡按原条件出现。
  // 任务弹层打开时卡片 HTML 仍在，只是样式先藏起来，气泡继续收着。收起记录不改。
  if (notice !== '' && expanded) return notice;
  const firstJoin = showFirstJoinGuide(ctx.state);
  const chip = esc(firstJoin ? FIRST_JOIN_GUIDE.chip : view.achieved ? growthDoneChip(view.achievedTitles) : `${view.stageName} ${view.progress}`);
  if (!expanded) {
    // 窄窗口的小标签挂在顶栏下方，会压住完成卡。这一次画出完成卡时加上标记，由样式在窄窗口藏起。收起记录不改。
    const covered = notice !== '' ? ' is-with-notice' : '';
    return `<button type="button" class="growth-chip${covered}" data-action="growth-expand" data-testid="growth-chip" title="${esc(view.pilotNotice)}">${chip}</button>${notice}`;
  }
  if (firstJoin) {
    const go = waitingVisit(ctx) ? { action: 'reception', label: '去接待' } : { action: 'growth', label: '打开任务' };
    return `<span class="growth-bubble-arrow" data-testid="growth-bubble-arrow" aria-hidden="true"></span>
  <aside class="growth-summary" data-testid="growth-summary" data-guide="first-join" data-pilot="${esc(view.pilotId)}" data-stage="${esc(view.stageId)}" title="${esc(view.pilotNotice)}">
    <button type="button" class="growth-fold" data-action="growth-dismiss" data-testid="growth-intro-dismiss" aria-label="收起">×</button>
    <h4 data-testid="growth-intro-title">${esc(FIRST_JOIN_GUIDE.title)}</h4>
    <p class="growth-next-line" data-testid="first-join-guide">下一步：${esc(FIRST_JOIN_GUIDE.step)}</p>
    <div class="growth-bubble-actions">
      <button type="button" class="growth-go" data-action="growth-go" data-arg="${esc(go.action)}" data-testid="growth-next">${esc(go.label)}</button>
      <button type="button" class="growth-all" data-action="growth-go" data-arg="growth" data-testid="growth-all">全部目标 ›</button>
    </div>
    <p class="growth-pilot sr" data-testid="growth-pilot">${esc(view.pilotNotice)}</p>
  </aside>${notice}`;
  }
  const next = summaryBubble(ctx, view);
  const step = next.lineTitle === '' ? '' : `<p class="growth-next-line">下一步：${esc(next.lineTitle)}</p>`;
  const heading = view.achieved ? achievedTitle(view.achievedTitles) : progressTitle(view);
  return `<span class="growth-bubble-arrow" data-testid="growth-bubble-arrow" aria-hidden="true"></span>
  <aside class="growth-summary" data-testid="growth-summary" data-pilot="${esc(view.pilotId)}" data-stage="${esc(view.stageId)}" title="${esc(view.pilotNotice)}">
    <button type="button" class="growth-fold" data-action="growth-dismiss" data-testid="growth-intro-dismiss" aria-label="收起">×</button>
    ${heading}
    ${step}
    <div class="growth-bubble-actions">
      <button type="button" class="growth-go" data-action="growth-go" data-arg="${esc(next.action)}" data-testid="growth-next">${esc(next.label)}</button>
      <button type="button" class="growth-all" data-action="growth-go" data-arg="growth" data-testid="growth-all">全部目标 ›</button>
    </div>
    <p class="growth-pilot sr" data-testid="growth-pilot">${esc(view.pilotNotice)}</p>
  </aside>${notice}`;
}

function stageHead(ctx: Ctx, stage: GrowthBoardStage, opened: boolean): string {
  const collapsed = stage.achieved && !opened;
  const reward = stage.rewardCoins <= 0 ? '' : `<p class="task-reward"><span class="num">${stage.rewardCoins} 币</span></p>`;
  const claim = stage.claimable
    ? `<button type="button" class="task-action" data-action="growth-claim" data-arg="${esc(stage.id)}">领取</button>`
    : (stage.claimed ? '<span class="task-status">已领取</span>' : '');
  const track = collapsed
    ? ''
    : `<button type="button" class="${stage.claimable ? 'task-link' : 'task-action'}" data-action="growth-track" data-arg="${esc(stage.id)}" data-testid="growth-track-${esc(stage.id)}">${stage.tracked ? '追踪中' : '追踪'}</button>`;
  const review = stage.id === 'R4' && stage.achieved ? renderStageReviewButton(ctx) : '';
  const toggle = stage.achieved
    ? `<button type="button" class="task-link" data-action="growth-stage-toggle" data-arg="${esc(stage.id)}"${opened ? '' : ` data-testid="growth-open-${esc(stage.id)}"`}>${opened ? '收起' : '展开'}</button>`
    : '';
  const settled = collapsed ? `<span class="growth-settled" data-testid="growth-status-${esc(stage.id)}">已永久记下</span>` : '';
  return `<div class="growth-stage-head"><h3>${esc(stage.name)}</h3>${settled}${reward}<div class="task-actions">${claim}${track}${toggle}${review}</div></div>`;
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
    const head = stageHead(ctx, stage, opened);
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
