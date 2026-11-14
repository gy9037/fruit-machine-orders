// R60 #240：已批任务表。计数与领取跟随领域事务保存，事件重放不再进入 apply。
import table from './config/tasks.json';
import type { GameConfig } from './config';
import { isCalendarDate } from './daily-income';
import type { DomainEvent } from './events';
import { addLedger } from './machine';
import type { HandlerResult } from './machine';
import type { GameState, TaskCounters, TaskState } from './types';

export type TaskCategory = 'beginner' | 'daily' | 'lifetime';
export type TaskMetric = keyof TaskCounters | 'guide' | 'joined' | 'level' | 'slots';
export interface TaskDefinition { id: string; category: TaskCategory; title: string; metric: TaskMetric; target: number; rewardCoins: number }
export const TASKS: readonly TaskDefinition[] = table.tasks as TaskDefinition[];
export const taskCounters = (): TaskCounters => ({ spins: 0, fruits: 0, fruitSpins: 0, orders: 0, boxes: 0, workshop: 0, reception: 0 });
export function initialTasks(day: string | null = null): TaskState {
  return {
    lifetime: taskCounters(),
    daily: { day, counters: taskCounters(), claimed: [] },
    claimed: [],
    guide: false,
    peaks: { joined: 0, level: 0, slots: 0 },
    dailies: { ruleVersion: 'dailies-v1', day: null, stage: null, seed: null, cards: [], recentDays: [], legacyOpen: false, claimed: [] },
    legacyDailyPending: [],
    legacyDailyClaimed: [],
    carriedDailies: [],
    carriedClaimed: [],
  };
}

/** 完成引导的领域证据；跳过引导不算完成。历史 legacy 只能沿用原来的完成标记。 */
export function guideFactsComplete(s: Pick<GameState, 'firstRepair' | 'flags'>): boolean {
  const f = s.firstRepair;
  if (f.mode === 'legacy') return s.flags.firstUpgradeCompleted;
  return f.version === 2 ? f.teachingSale !== null : f.calibration.status === 'completed';
}

function observe(s: GameState, tasks: TaskState): TaskState {
  const joined = Object.values(s.customers.byId).filter(c => c.joined !== null).length;
  const level = Object.values(s.inventory.items).reduce((n, i) => i.kind === 'component' ? Math.max(n, i.upgrade?.level ?? 0) : n, 0);
  const slots = Object.values(s.machine.slots).filter(id => id !== null).length;
  return { ...tasks, peaks: { joined: Math.max(tasks.peaks.joined, joined), level: Math.max(tasks.peaks.level, level), slots: Math.max(tasks.peaks.slots, slots) } };
}

/** v12→v13 只建立任务记录，不补发，不从旧 stats 追认计数；最终结构仍由信封严格校验。 */
export function migrateTasks(raw: Record<string, unknown>): TaskState {
  const s = raw as unknown as GameState;
  const tasks = initialTasks(null);
  tasks.guide = guideFactsComplete(s);
  return observe(s, tasks);
}

export function tasksOnDate(tasks: TaskState, today?: string): TaskState {
  if (today === undefined || !isCalendarDate(today) || (tasks.daily.day !== null && today <= tasks.daily.day)) return tasks;
  return { ...tasks, daily: { day: today, counters: taskCounters(), claimed: [] } };
}

const caps: TaskCounters = { spins: 5000, fruits: 500, fruitSpins: 10, orders: 300, boxes: 100, workshop: 1, reception: 1 };
function plus(a: TaskCounters, b: TaskCounters): TaskCounters {
  return Object.fromEntries(Object.keys(a).map(k => { const key = k as keyof TaskCounters; return [key, Math.min(caps[key], a[key] + b[key])]; })) as unknown as TaskCounters;
}

export function updateTasks(before: GameState, after: GameState, events: readonly DomainEvent[], today?: string): GameState {
  let tasks = tasksOnDate(after.tasks, today);
  if (before.inventory.items !== after.inventory.items || before.machine.slots !== after.machine.slots || before.customers.byId !== after.customers.byId) tasks = observe(after, tasks);
  if ((after.firstRepair.mode === 'legacy' || after.firstRepair.version === 1) && guideFactsComplete(after)) tasks = { ...tasks, guide: true };
  const gain = taskCounters();
  for (const e of events) {
    if (e.type === 'SpinCompleted') {
      gain.spins++;
      const fruits = Object.values(e.fruitGrant).reduce((a, n) => a + n, 0);
      gain.fruits += fruits;
      if (fruits > 0) gain.fruitSpins++;
    }
    if (e.type === 'OrderDelivered') gain.orders++;
    if (e.type === 'BoxCompleted') {
      gain.boxes++;
      if (before.boxes?.boxTypeId === 'workshop') gain.workshop++;
    }
    // 老档可能已了解所有人的喜好；实际赠果/成交同样是成功接待，未成交不计。
    if (e.type === 'PreferenceDiscovered' || e.type === 'GiftSettled' || (e.type === 'PurchaseSettled' && e.bought) || (e.type === 'RecommendSettled' && e.converted)) gain.reception = 1;
  }
  tasks = { ...tasks, lifetime: plus(tasks.lifetime, gain) };
  // 回拨期间不把过去的操作记到最新日，也不开放旧日领取。长期任务仍正常累计。
  if (today !== undefined && today === tasks.daily.day) tasks = { ...tasks, daily: { ...tasks.daily, counters: plus(tasks.daily.counters, gain) } };
  return { ...after, tasks };
}

export function taskProgress(s: GameState, task: TaskDefinition): number {
  if (task.metric === 'guide') return s.tasks.guide ? 1 : 0;
  if (task.metric === 'joined' || task.metric === 'level' || task.metric === 'slots') return Math.min(task.target, observe(s, s.tasks).peaks[task.metric]);
  const counters = task.category === 'daily' ? s.tasks.daily.counters : s.tasks.lifetime;
  return Math.min(task.target, counters[task.metric]);
}
export const taskClaimed = (s: GameState, task: TaskDefinition): boolean => (task.category === 'daily' ? s.tasks.daily.claimed : s.tasks.claimed).includes(task.id);

export function claimTask(state: GameState, taskId: string, today: string | undefined, config: GameConfig): HandlerResult {
  const task = TASKS.find(t => t.id === taskId);
  if (!task) return { ok: false, reason: 'E_INVALID_PARAMS' };
  const s = { ...state, tasks: observe(state, tasksOnDate(state.tasks, today)) };
  if (task.category === 'lifetime' && !s.growth.legacyLifetime) return { ok: false, reason: 'E_TASK_NOT_READY' };
  if (task.category === 'daily' && (today === undefined || !isCalendarDate(today) || today !== s.tasks.daily.day)) return { ok: false, reason: 'E_TASK_DATE_ROLLBACK' };
  // 新池已经接管的当天，不再领旧的固定日任务。完成未领的旧卡走 legacy-daily 权益。
  if (task.category === 'daily' && (!s.tasks.dailies.legacyOpen || s.tasks.dailies.cards.length > 0 || s.tasks.dailies.day !== null)) return { ok: false, reason: 'E_TASK_NOT_READY' };
  if (taskClaimed(s, task)) return { ok: false, reason: 'E_TASK_ALREADY_CLAIMED' };
  if (taskProgress(s, task) < task.target) return { ok: false, reason: 'E_TASK_NOT_READY' };
  const amount = task.rewardCoins * config.currency.moneyScale;
  const cash = s.wallet.cash + amount;
  if (!Number.isSafeInteger(cash) || !Number.isSafeInteger(amount)) return { ok: false, reason: 'E_INVALID_PARAMS' };
  const tasks: TaskState = task.category === 'daily'
    ? { ...s.tasks, daily: { ...s.tasks.daily, claimed: [...s.tasks.daily.claimed, task.id] } }
    : { ...s.tasks, claimed: [...s.tasks.claimed, task.id] };
  const ref = `task:${task.category === 'daily' ? s.tasks.daily.day : 'once'}:${task.id}`;
  const next = addLedger({ ...s, tasks, wallet: { ...s.wallet, cash } }, s.seq + 1, amount, 'task_reward', ref);
  return { ok: true, state: next, events: [{ type: 'TaskRewardClaimed', seq: s.seq + 1, taskId, amount }], ref };
}
export function completeGuide(s: GameState): HandlerResult {
  if (!guideFactsComplete(s) || s.tasks.guide) return { ok: false, reason: 'E_INVALID_PARAMS' };
  return { ok: true, state: { ...s, tasks: { ...s.tasks, guide: true } }, events: [{ type: 'GuideCompleted', seq: s.seq + 1 }], ref: null };
}

export function taskErrors(tasks: TaskState): string[] {
  const errors: string[] = [];
  if (!tasks || !tasks.daily || !tasks.lifetime || !tasks.peaks || !tasks.dailies) return ['tasks 缺失或无效'];
  if (tasks.daily.day !== null && !isCalendarDate(tasks.daily.day)) errors.push('tasks.daily.day 无效');
  for (const counters of [tasks.lifetime, tasks.daily.counters]) {
    for (const [key, cap] of Object.entries(caps)) {
      const n = counters[key as keyof TaskCounters];
      if (!Number.isSafeInteger(n) || n < 0 || n > cap) errors.push(`tasks.${key} 计数无效`);
    }
  }
  for (const [key, n] of Object.entries(tasks.peaks)) if (!Number.isSafeInteger(n) || n < 0) errors.push(`tasks.peaks.${key} 无效`);
  for (const [daily, ids] of [[false, tasks.claimed], [true, tasks.daily.claimed]] as const) {
    if (new Set(ids).size !== ids.length || ids.some(id => !TASKS.some(t => t.id === id && (t.category === 'daily') === daily))) errors.push('tasks 领取记录无效');
  }
  return errors;
}
