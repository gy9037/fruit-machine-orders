import { redDot, rewardTasks } from '../notifications';
import { TASKS, taskClaimed, taskProgress, tasksOnDate } from '../../domain/tasks';
import type { TaskCategory } from '../../domain/tasks';
import { localDate } from '../../app/local-date';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc } from '../format';

const tabs: ReadonlyArray<[TaskCategory, string]> = [['beginner', '新手'], ['daily', '日常'], ['lifetime', '长期']];
export function renderTasks(ctx: Ctx): string {
  if (ctx.state === null) return '<p>进度未加载</p>';
  const today = ctx.today ?? localDate();
  const s = { ...ctx.state, tasks: tasksOnDate(ctx.state.tasks, today) };
  const claimable = rewardTasks(ctx);
  const active = ctx.ui.taskTab ?? 'beginner';
  const rollback = s.tasks.daily.day !== null && today < s.tasks.daily.day;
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
  return `<nav class="task-tabs" role="tablist" aria-label="任务分类">${tabs.map(([id, label]) => `<button type="button" id="task-tab-${id}" data-action="task-tab" data-arg="${id}" role="tab" aria-selected="${active === id}" aria-controls="task-list" tabindex="${active === id ? 0 : -1}">${label}${claimable.some(t => t.category === id) ? redDot(`task-category-${id}-dot`, '本类有可领取奖励') : ''}</button>`).join('')}</nav>
    <p class="task-help" data-testid="task-help">${active === 'daily' ? `本地日期 ${esc(today)} · 0点刷新，未领取不保留。${rollback ? '日期已回拨，日常暂停；恢复日期后继续。' : '每档每天领一次。'}` : active === 'beginner' ? '新手任务只领一次；抽取水果按获得整果的开奖局数计算。' : '长期成就只领一次，达到过的状态会保留。'}</p>
    <ul class="task-list" id="task-list" role="tabpanel" tabindex="0" aria-labelledby="task-tab-${active}" data-testid="task-list">${rows}</ul>`;
}
