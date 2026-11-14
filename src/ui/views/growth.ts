// #209 当前目标摘要。不暗屏、不暂停、不锁操作。试跑标记来自领域配置，不写死成正式规则。
import { growthBoard, growthChrome } from '../../domain/growth';
import type { GrowthBoardStage } from '../../domain/growth';
import { esc } from '../format';
import type { Ctx } from '../ctx';

function lineButtons(lines: GrowthBoardStage['lines']): string {
  return lines.map((line) => `<li data-testid="growth-line" data-growth-task="${esc(line.id)}">
      <span class="growth-line-status">${line.done ? '已记下' : '未完成'}</span>
      <span class="growth-line-name">${esc(line.title)} <b class="num">${esc(line.progress)}</b></span>
      <button type="button" class="growth-link" data-action="growth-go" data-arg="${esc(line.route)}">${esc(line.routeLabel)}</button>
      <p class="growth-note">${esc(line.note)}</p>
    </li>`).join('');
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
  const place = ctx.ui === undefined || ctx.ui.page === 'scene' ? 'scene' : 'bar';
  const r1Open = view.stageId === 'R1' && ctx.state.growth.stageR1 === null;
  const action = view.stageId === 'R1' && view.achieved ? 'growth' : view.action;
  const actionLabel = view.stageId === 'R1' && view.achieved ? '下一阶段' : view.actionLabel;
  const go = action && actionLabel
    ? `<button type="button" class="growth-go" data-action="growth-go" data-arg="${esc(action)}" data-testid="growth-next">${esc(actionLabel)}</button>`
    : '';
  const list = r1Open
    ? `<ul class="growth-compact" data-testid="growth-intro">${view.lines.map((line) => `<li data-testid="growth-line" data-growth-task="${esc(line.id)}">
        <span>${line.done ? '已记下' : '未完成'}</span>
        <span>${esc(line.title)}</span>
        <button type="button" class="growth-link" data-action="growth-go" data-arg="${esc(line.route)}">${esc(line.routeLabel)}</button>
      </li>`).join('')}</ul>`
    : '';
  return `<aside class="growth-summary" data-testid="growth-summary" data-place="${place}" data-pilot="${esc(view.pilotId)}" data-stage="${esc(view.stageId)}" title="${esc(view.pilotNotice)}">
    <p class="growth-now" data-testid="growth-progress"><b>${esc(view.stageName)}</b> <span class="num">${esc(view.progress)}</span>${view.achieved ? ' 已达成' : ''}${go}</p>
    <p class="growth-pilot sr" data-testid="growth-pilot">${esc(view.pilotNotice)}</p>
    ${list}
    <button type="button" class="growth-fold" data-action="growth-dismiss" data-testid="growth-intro-dismiss">收起</button>
  </aside>`;
}

export function renderGrowthBoard(ctx: Ctx): string {
  if (ctx.state === null) return '';
  const stages = growthBoard(ctx.state, ctx.config);
  const notice = stages.length > 0 ? growthChrome(ctx.state, ctx.config).pilotNotice : '';
  const rows = stages.map((stage) => {
    const reward = stage.rewardCoins <= 0
      ? ''
      : `<div class="task-reward"><span class="num">${stage.rewardCoins} 币</span><button type="button" data-action="growth-claim" data-arg="${esc(stage.id)}"${stage.claimable ? '' : ' disabled'}>${stage.claimed ? '已领取' : '领取'}</button></div>`;
    return `<li class="growth-stage${stage.achieved ? ' is-ready' : ''}" data-testid="growth-stage" data-stage="${esc(stage.id)}">
      <div class="growth-stage-head"><h3>${esc(stage.name)}${stage.tracked ? ' · 正在追踪' : ''}</h3><button type="button" data-action="growth-track" data-arg="${esc(stage.id)}" data-testid="growth-track-${esc(stage.id)}">${stage.tracked ? '追踪中' : '追踪'}</button>${reward}</div>
      <ul class="growth-lines">${lineButtons(stage.lines)}</ul>
    </li>`;
  }).join('');
  const best = ctx.state.growth.best;
  const bestText = best === null
    ? ''
    : `<li class="growth-best" data-testid="growth-best">历史最好只作对照：产出 ${(best.producedMinor / ctx.config.currency.moneyScale).toFixed(0)} 币，售出 ${(best.soldMinor / ctx.config.currency.moneyScale).toFixed(0)} 币。它不是当前完成。</li>`;
  return `<div class="growth-board" data-testid="growth-board">
    <p class="task-help" data-testid="growth-board-pilot">${esc(notice)}</p>
    <ul class="task-list" id="task-list" data-testid="task-list">${bestText}${rows}</ul>
  </div>`;
}
