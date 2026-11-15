import { redDot, rewardTasks } from '../notifications';
import { dailyCardViews, dailyRewardReady, legacyEntitlementId } from '../../domain/growth-dailies';
import { DAILIES_PILOT_NOTICE } from '../../domain/growth-dailies-pilot';
import { growthBoard } from '../../domain/growth';
import { TASKS, taskClaimed, taskProgress, tasksOnDate } from '../../domain/tasks';
import type { TaskCategory } from '../../domain/tasks';
import { localDate } from '../../app/local-date';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc } from '../format';
import { renderGrowthBoard } from './growth';

export type TaskTab = TaskCategory | 'growth';
export function renderTasks(ctx: Ctx): string {
  if (ctx.state === null) return '<p>进度未加载</p>';
  const today = ctx.today ?? localDate();
  const s = { ...ctx.state, tasks: tasksOnDate(ctx.state.tasks, today) };
  const claimable = rewardTasks(ctx);
  const growthClaim = growthBoard(s, ctx.config).some((stage) => stage.claimable);
  const dailyReady = dailyRewardReady(s, ctx.config);
  const tabs: Array<[TaskTab, string]> = [['beginner', '新手'], ['daily', '日常'], ['growth', '成长']];
  if (s.growth.legacyLifetime || s.tasks.legacyDailyPending.length > 0) tabs.push(['lifetime', '旧版任务']);
  const requested = ctx.ui.taskTab ?? 'beginner';
  const active: TaskTab = requested === 'lifetime' && !s.growth.legacyLifetime ? 'beginner' : requested;
  const rollback = s.tasks.daily.day !== null && today < s.tasks.daily.day;
  const nav = `<nav class="task-tabs" role="tablist" aria-label="任务分类">${tabs.map(([id, label]) => `<button type="button" id="task-tab-${id}" data-action="task-tab" data-arg="${id}" role="tab" aria-selected="${active === id}" aria-controls="task-list" tabindex="${active === id ? 0 : -1}">${label}${id === 'growth' ? (growthClaim ? redDot('task-category-growth-dot', '成长奖励可领取') : '') : (id === 'daily' && dailyReady) || (id === 'lifetime' && s.tasks.legacyDailyPending.length > 0) || claimable.some(t => t.category === id) ? redDot(`task-category-${id}-dot`, '本类有可领取奖励') : ''}</button>`).join('')}</nav>`;
  if (active === 'growth') return `${nav}${renderGrowthBoard({ ...ctx, state: s })}`;
  if (active === 'daily' && !s.tasks.dailies.legacyOpen) {
    const cards = dailyCardViews(s, ctx.config);
    const rows = cards.map((card) => {
      const check = card.done && !card.claimed ? trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: card.id }) : null;
      const enabled = check?.ok === true;
      const reason = card.claimed ? '奖励已经领取' : !card.done ? (card.gap || '完成目标后可领取') : check && !check.ok ? check.reason : '';
      const go = card.showRoute ? `<button type="button" data-action="growth-go" data-arg="${esc(card.route)}">${esc(card.routeLabel)}</button>` : '';
      return `<li class="task-row${card.claimed ? ' is-claimed' : card.done ? ' is-ready' : ''}${enabled ? ' is-claimable' : ''}" data-testid="daily-card" data-task="${esc(card.id)}">
        <div class="task-description"><h3>${esc(card.title)}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}</h3><p><span class="task-status">${card.claimed ? '已领取' : card.done ? '可领取' : '未完成'}</span> · <span class="num" data-testid="task-progress">${esc(card.progressText)}</span></p></div>
        <div class="task-reward"><span class="num">${card.rewardCoins} 币</span><button type="button" data-action="task-claim" data-arg="${esc(card.id)}"${enabled ? '' : ' disabled'} title="${esc(reason || '领取到钱包')}">${card.claimed ? '已领取' : '领取'}</button>${go}</div>
        ${card.gap ? `<p class="task-reason">${esc(card.gap)}</p>` : ''}
      </li>`;
    }).join('');
    const carriedRows = s.tasks.carriedDailies.map((row) => {
      const id = row.id;
      const check = trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: id });
      const enabled = check.ok === true;
      const title = row.template === 'sell_any' ? '卖出水果' : row.template === 'fulfil' ? '完成订单' : row.template === 'revisit' ? '和街坊聊聊' : row.template === 'repeat_sale' ? '熟客再来买' : row.template === 'equipped_sale' ? '卖掉配装产出的果' : row.template === 'clear_surplus' ? '整理闲置' : '自己开机';
      return `<li class="task-row is-ready${enabled ? ' is-claimable' : ''}" data-testid="carried-daily" data-task="${esc(id)}">
        <div class="task-description"><h3>${esc(title)}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}</h3><p><span class="task-status">可领取</span></p></div>
        <div class="task-reward"><span class="num">${row.rewardCoins} 币</span><button type="button" data-action="task-claim" data-arg="${esc(id)}"${enabled ? '' : ' disabled'}>领取</button></div>
      </li>`;
    }).join('');
    const todayRows = cards.length === 0
      ? '<li class="task-row" data-testid="daily-empty"><div class="task-description"><h3>今天暂无合适任务</h3><p>可以继续做成长里的长期目标。</p></div></li>'
      : rows;
    const carriedBlock = carriedRows === '' ? '' : `<li class="task-group" data-testid="carried-heading">之前完成、还能领</li>${carriedRows}`;
    return `${nav}<p class="task-help dailies-pilot" data-testid="dailies-pilot">${esc(DAILIES_PILOT_NOTICE)}</p><p class="task-help" data-testid="task-help">今天的建议，不做也不影响长期目标。${rollback ? '日期已回拨，日常暂停；恢复日期后继续。' : ''}</p>
      <ul class="task-list" id="task-list" role="tabpanel" tabindex="0" aria-labelledby="task-tab-daily" data-testid="task-list">${todayRows}${carriedBlock}</ul>`;
  }
  const legacyPending = active === 'lifetime' ? s.tasks.legacyDailyPending.map((row) => {
    const task = TASKS.find((item) => item.id === row.taskId);
    const id = legacyEntitlementId(row);
    const check = trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: id });
    const enabled = check.ok === true;
    return `<li class="task-row is-ready${enabled ? ' is-claimable' : ''}" data-testid="legacy-daily" data-task="${esc(id)}">
      <div class="task-description"><h3>${esc(task?.title ?? '旧日任务')}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}</h3><p><span class="task-status">可领取</span> · 日切前已经完成</p></div>
      <div class="task-reward"><span class="num">${row.rewardCoins} 币</span><button type="button" data-action="task-claim" data-arg="${esc(id)}"${enabled ? '' : ' disabled'}>领取</button></div>
    </li>`;
  }).join('') : '';
  const rows = TASKS.filter(t => t.category === active).map(t => {
    const claimed = taskClaimed(s, t), progress = taskProgress(s, t), ready = progress >= t.target;
    const check = ready && !claimed ? trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: t.id }) : null;
    const reason = claimed ? '奖励已经领取' : !ready ? '继续经营，完成目标后可领取' : check && !check.ok ? check.reason : '';
    const enabled = check?.ok === true;
    return `<li class="task-row${claimed ? ' is-claimed' : ready ? ' is-ready' : ''}${enabled ? ' is-claimable' : ''}" data-testid="task-row" data-task="${esc(t.id)}">
      <div class="task-description"><h3>${esc(t.title)}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}</h3><p><span class="task-status">${claimed ? '已领取' : ready ? '可领取' : '未完成'}</span> · <span class="num" data-testid="task-progress">${progress} / ${t.target}</span></p><progress max="${t.target}" value="${progress}" aria-label="${esc(t.title)}进度"></progress></div>
      <div class="task-reward"><span class="num">${t.rewardCoins} 币</span><button type="button" data-action="task-claim" data-arg="${esc(t.id)}"${enabled ? '' : ' disabled'} title="${esc(reason || '领取到钱包')}">${claimed ? '已领取' : '领取'}</button></div>
      ${ready && !claimed && reason ? `<p class="task-reason">${esc(reason)}</p>` : ''}
    </li>`;
  }).join('');
  const help = active === 'daily'
    ? `本地日期 ${esc(today)} · 0点刷新，未领取不保留。${rollback ? '日期已回拨，日常暂停；恢复日期后继续。' : '每档每天领一次。'}`
    : active === 'beginner'
      ? '新手任务只领一次；抽取水果按获得整果的开奖局数计算。'
      : '旧版任务沿原来的口径继续，只领一次。新的长期目标在“成长”里。';
  return `${nav}<p class="task-help" data-testid="task-help">${help}</p>
    <ul class="task-list" id="task-list" role="tabpanel" tabindex="0" aria-labelledby="task-tab-${active}" data-testid="task-list">${legacyPending}${rows}</ul>`;
}
