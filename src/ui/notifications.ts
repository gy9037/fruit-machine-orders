import { phoneUnread } from '../app/phone-read';
import { TASKS, taskClaimed, taskProgress, tasksOnDate } from '../domain/tasks';
import { localDate } from '../app/local-date';
import { trial } from './ctx';
import type { Ctx } from './ctx';

export function rewardTasks(ctx: Ctx) {
  if (ctx.state === null) return [];
  const today = ctx.today ?? localDate();
  const state = { ...ctx.state, tasks: tasksOnDate(ctx.state.tasks, today) };
  return TASKS.filter(t => (t.category !== 'lifetime' || state.growth.legacyLifetime) && !taskClaimed(state, t) && taskProgress(state, t) >= t.target &&
    trial({ ...ctx, state, today }, { type: 'ClaimTask', taskId: t.id }).ok);
}

export function unreadPhone(ctx: Ctx) {
  return ctx.state === null ? { chat: false, orders: false, customers: false } : phoneUnread(ctx.state, ctx.prefs.phoneRead);
}

export function redDot(id: string, label: string): string {
  return `<span class="notification-dot" data-testid="${id}" role="img" aria-label="${label}"></span>`;
}
