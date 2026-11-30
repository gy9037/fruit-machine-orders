import { redDot, rewardTasks } from '../notifications';
import { dailyCardViews, legacyEntitlementId } from '../../domain/growth-dailies';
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

function pilotFold(testid: string, notice: string): string {
  return `<details class="task-aside" data-testid="${testid}"><summary>试跑说明</summary><p>${esc(notice)}</p></details>`;
}

function taskShell(opts: {
  testid: string;
  task?: string;
  className: string;
  title: string;
  reward?: string;
  progress?: string;
  actions?: string;
  meter?: string;
  gap?: string;
  note?: string;
}): string {
  const task = opts.task === undefined ? '' : ` data-task="${esc(opts.task)}"`;
  return `<li class="${opts.className}" data-testid="${opts.testid}"${task}>
    <h3>${opts.title}</h3>
    ${opts.reward ? `<p class="task-reward">${opts.reward}</p>` : ''}
    ${opts.progress ? `<p class="task-progress-line">${opts.progress}</p>` : ''}
    ${opts.actions ? `<div class="task-actions">${opts.actions}</div>` : ''}
    ${opts.meter ?? ''}
    ${opts.gap ? `<p class="task-gap">${opts.gap}</p>` : ''}
    ${opts.note ? `<p class="task-note">${opts.note}</p>` : ''}
  </li>`;
}

function claimButton(id: string): string {
  return `<button type="button" class="task-action" data-action="task-claim" data-arg="${esc(id)}" title="领取到钱包">领取</button>`;
}

export function renderTasks(ctx: Ctx): string {
  if (ctx.state === null) return '<p>进度未加载</p>';
  const today = ctx.today ?? localDate();
  const s = { ...ctx.state, tasks: tasksOnDate(ctx.state.tasks, today) };
  const claimable = rewardTasks(ctx);
  const growthClaim = growthBoard(s, ctx.config).some((stage) => stage.claimable);
  // 日常页签红点和页里的「领取」键用同一次试算：领不了（日期回拨、旧日常页开着等）就不亮。旧日常待领只点旧版任务页签。
  const canClaim = (taskId: string): boolean => trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId }).ok === true;
  const currentDailyReady = !s.tasks.dailies.legacyOpen && (
    s.tasks.carriedDailies.some((row) => canClaim(row.id))
    || dailyCardViews(s, ctx.config).some((card) => card.done && !card.claimed && canClaim(card.id)));
  const legacyTab = s.growth.legacyLifetime || s.tasks.legacyDailyPending.length > 0;
  const tabs: Array<[TaskTab, string]> = [['beginner', '新手'], ['daily', '日常'], ['growth', '成长']];
  if (legacyTab) tabs.push(['lifetime', '旧版任务']);
  const requested = ctx.ui.taskTab ?? 'beginner';
  const active: TaskTab = requested === 'lifetime' && !legacyTab ? 'beginner' : requested;
  const rollback = s.tasks.daily.day !== null && today < s.tasks.daily.day;
  const nav = `<nav class="task-tabs" role="tablist" aria-label="任务分类">${tabs.map(([id, label]) => `<button type="button" id="task-tab-${id}" data-action="task-tab" data-arg="${id}" role="tab" aria-selected="${active === id}" aria-controls="task-list" tabindex="${active === id ? 0 : -1}">${label}${id === 'growth' ? (growthClaim ? redDot('task-category-growth-dot', '成长奖励可领取') : '') : (id === 'daily' && currentDailyReady) || (id === 'lifetime' && s.tasks.legacyDailyPending.length > 0) || claimable.some(t => t.category === id) ? redDot(`task-category-${id}-dot`, '本类有可领取奖励') : ''}</button>`).join('')}</nav>`;
  if (active === 'growth') return `${nav}${renderGrowthBoard({ ...ctx, state: s })}`;
  if (active === 'daily' && !s.tasks.dailies.legacyOpen) {
    const cards = dailyCardViews(s, ctx.config);
    const rows = cards.map((card) => {
      const check = card.done && !card.claimed ? trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: card.id }) : null;
      const enabled = check?.ok === true;
      const blocked = card.done && !card.claimed && !enabled && check && !check.ok ? check.reason : '';
      const jump = card.showRoute
        ? `<button type="button" class="task-action" data-action="growth-go" data-arg="${esc(card.route)}">${esc(card.routeLabel)}</button>`
        : '';
      const progress = `${enabled ? '<span class="task-status">可领取</span>' : ''}${card.claimed ? '<span class="task-status">已领取</span>' : ''}<span class="num" data-testid="task-progress">${esc(card.progressText)}</span>`;
      return taskShell({
        testid: 'daily-card',
        task: card.id,
        className: `task-row${card.claimed ? ' is-claimed' : card.done ? ' is-ready' : ''}${enabled ? ' is-claimable' : ''}`,
        title: `${esc(card.title)}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}`,
        reward: `<span class="num">${card.rewardCoins} 币</span>`,
        progress,
        actions: `${enabled ? claimButton(card.id) : ''}${jump}`,
        note: blocked ? esc(blocked) : (card.gap ? esc(card.gap) : ''),
      });
    }).join('');
    const carriedRows = s.tasks.carriedDailies.map((row) => {
      const id = row.id;
      const check = trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: id });
      const enabled = check.ok === true;
      const title = row.template === 'sell_any' ? '卖出水果' : row.template === 'fulfil' ? '完成订单' : row.template === 'revisit' ? '和街坊聊聊' : row.template === 'repeat_sale' ? '熟客再来买' : row.template === 'equipped_sale' ? '卖掉配装产出的果' : row.template === 'clear_surplus' ? '整理闲置' : '自己开机';
      return taskShell({
        testid: 'carried-daily',
        task: id,
        className: `task-row is-ready${enabled ? ' is-claimable' : ''}`,
        title: `${esc(title)}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}`,
        reward: `<span class="num">${row.rewardCoins} 币</span>`,
        progress: enabled ? '<span class="task-status">可领取</span>' : '',
        actions: enabled ? claimButton(id) : '',
        note: enabled || check.ok ? '' : esc(check.reason),
      });
    }).join('');
    const todayRows = cards.length === 0
      ? taskShell({
        testid: 'daily-empty',
        className: 'task-row',
        title: '今天暂无合适任务',
        progress: '可以继续做成长里的长期目标。',
      })
      : rows;
    const carriedBlock = carriedRows === '' ? '' : `<li class="task-group" data-testid="carried-heading">之前完成、还能领</li>${carriedRows}`;
    const help = `今天的建议，不做也不影响长期目标。${rollback ? '日期已回拨，日常暂停；恢复日期后继续。' : ''}`;
    return `${nav}<p class="task-help" data-testid="task-help">${help}</p>
      <ul class="task-list" id="task-list" role="tabpanel" tabindex="0" aria-labelledby="task-tab-daily" data-testid="task-list">${todayRows}${carriedBlock}</ul>
      ${pilotFold('dailies-pilot', DAILIES_PILOT_NOTICE)}`;
  }
  const legacyPending = active === 'lifetime' ? s.tasks.legacyDailyPending.map((row) => {
    const task = TASKS.find((item) => item.id === row.taskId);
    const id = legacyEntitlementId(row);
    const check = trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: id });
    const enabled = check.ok === true;
    return taskShell({
      testid: 'legacy-daily',
      task: id,
      className: `task-row is-ready${enabled ? ' is-claimable' : ''}`,
      title: `${esc(task?.title ?? '旧日任务')}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}`,
      reward: `<span class="num">${row.rewardCoins} 币</span>`,
      progress: `${enabled ? '<span class="task-status">可领取</span>' : ''}<span>日切前已经完成</span>`,
      actions: enabled ? claimButton(id) : '',
      note: enabled || check.ok ? '' : esc(check.reason),
    });
  }).join('') : '';
  const fixedTasks = active === 'lifetime' && !s.growth.legacyLifetime ? [] : TASKS.filter(t => t.category === active);
  const rows = fixedTasks.map(t => {
    const claimed = taskClaimed(s, t), progress = taskProgress(s, t), ready = progress >= t.target;
    const check = ready && !claimed ? trial({ ...ctx, today, state: s }, { type: 'ClaimTask', taskId: t.id }) : null;
    const enabled = check?.ok === true;
    const left = t.target - progress;
    const blocked = ready && !claimed && !enabled && check && !check.ok ? check.reason : '';
    return taskShell({
      testid: 'task-row',
      task: t.id,
      className: `task-row${claimed ? ' is-claimed' : ready ? ' is-ready' : ''}${enabled ? ' is-claimable' : ''}`,
      title: `${esc(t.title)}${enabled ? redDot('task-row-dot', '任务奖励可领取') : ''}`,
      reward: `<span class="num">${t.rewardCoins} 币</span>`,
      progress: `${enabled ? '<span class="task-status">可领取</span>' : ''}${claimed ? '<span class="task-status">已领取</span>' : ''}<span class="num" data-testid="task-progress">${progress} / ${t.target}</span>`,
      actions: enabled ? claimButton(t.id) : '',
      meter: `<progress class="task-meter" max="${t.target}" value="${progress}" aria-label="${esc(t.title)}进度"></progress>`,
      gap: !claimed && !ready && left > 0 ? `还差 ${left}` : '',
      note: blocked ? esc(blocked) : '',
    });
  }).join('');
  const help = active === 'daily'
    ? `本地日期 ${esc(today)} · 0点刷新，未领取不保留。${rollback ? '日期已回拨，日常暂停；恢复日期后继续。' : '每档每天领一次。'}`
    : active === 'beginner'
      ? '新手任务只领一次；抽取水果按获得整果的开奖局数计算。'
      : '旧版任务沿原来的口径继续，只领一次。新的长期目标在“成长”里。';
  return `${nav}<p class="task-help" data-testid="task-help">${help}</p>
    <ul class="task-list" id="task-list" role="tabpanel" tabindex="0" aria-labelledby="task-tab-${active}" data-testid="task-list">${legacyPending}${rows}</ul>`;
}
