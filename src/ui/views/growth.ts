// #209 当前目标摘要。不暗屏、不暂停、不锁操作。试跑标记来自领域配置，不写死成正式规则。
import { growthBoard, growthChrome } from '../../domain/growth';
import type { GrowthBoardStage } from '../../domain/growth';
import { esc } from '../format';
import type { Ctx } from '../ctx';

function lineButtons(lines: GrowthBoardStage['lines']): string {
  return lines.map((line) => `<li data-testid="growth-line" data-growth-task="${esc(line.id)}">
      <span>${line.done ? '已记下' : '未完成'} · ${esc(line.title)} <b class="num">${esc(line.progress)}</b></span>
      <p>${esc(line.note)}</p>
      <button type="button" data-action="growth-go" data-arg="${esc(line.route)}">${esc(line.routeLabel)}</button>
    </li>`).join('');
}

export function renderGrowthSummary(ctx: Ctx): string {
  if (ctx.state === null) return '';
  const view = growthChrome(ctx.state, ctx.config);
  if (!view.visible) return '';
  const intro = view.introOpen
    ? `<section class="growth-intro" data-testid="growth-intro">
        <h2>开张试卖 · 接下来可以做这些</h2>
        <p>任意两种不同的行动就会记下开张试卖。可以收起，也可以先去做别的。</p>
        <ul>${lineButtons(view.lines)}</ul>
        <button type="button" data-action="growth-dismiss" data-testid="growth-intro-dismiss">收起提示</button>
      </section>`
    : '';
  return `<aside class="growth-summary" data-testid="growth-summary" data-pilot="${esc(view.pilotId)}" data-stage="${esc(view.stageId)}">
    <p class="growth-pilot" data-testid="growth-pilot">${esc(view.pilotNotice)}</p>
    <p data-testid="growth-progress"><b>${esc(view.stageName)}</b> · <span class="num">${esc(view.progress)}</span>${view.achieved ? ' · 已达成' : ''}</p>
    <p data-testid="growth-gap">${esc(view.gap)}</p>
    ${view.action && view.actionLabel ? `<button type="button" data-action="growth-go" data-arg="${esc(view.action)}" data-testid="growth-next">${esc(view.actionLabel)}</button>` : ''}
    ${intro}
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
  const bestText = best === null ? '' : `<p data-testid="growth-best">历史最好只作对照：产出 ${(best.producedMinor / ctx.config.currency.moneyScale).toFixed(0)} 币，售出 ${(best.soldMinor / ctx.config.currency.moneyScale).toFixed(0)} 币。它不是当前完成。</p>`;
  return `<p class="task-help" data-testid="growth-board-pilot">${esc(notice)}</p>${bestText}<ul class="task-list" id="task-list" data-testid="task-list">${rows}</ul>`;
}
