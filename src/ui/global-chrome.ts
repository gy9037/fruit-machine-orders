import { dailyRewardReady } from '../domain/growth-dailies';
import { growthBoard } from '../domain/growth';
import { redDot, rewardTasks, unreadPhone } from './notifications';
// R60 #220：所有经营页面共用画外栏。只展示事实和导航，不发领域命令。
import type { Ctx } from './ctx';
import { PAGE_TITLES } from './ctx';
import { esc } from './format';
import { hudWallet } from './hud';
import { renderTasks } from './views/tasks';
import { renderGrowthSummary } from './views/growth';
import { renderStageNoticeReview } from './views/stage-notice';
import { renderCompactPhone } from './views/phone';
import { currentVisit } from './views/visit';

/** #219 消费的机台余额/显示设置插槽；不在壳内猜测“X分”的指向。 */
export interface GlobalChromeSlots { balance?: string; settings?: string }

export function renderGlobalChrome(ctx: Ctx, slots: GlobalChromeSlots = {}): string {
  const pages = [['scene', '店铺'], ['machine', '机台'], ['orders', '手机'], ['inventory', '库存'], ['shop', '旧货铺'], ['search', '搜箱'], ['workshop', '改装']] as const;
  const unread = unreadPhone(ctx);
  const phoneNew = Object.values(unread).some(Boolean);
  const growthReady = ctx.state !== null && growthBoard(ctx.state, ctx.config).some((stage) => stage.claimable);
  const rewards = rewardTasks(ctx).length > 0 || growthReady || (ctx.state !== null && dailyRewardReady(ctx.state, ctx.config));
  const nav = pages.map(([page, label], n) => `<button type="button" data-action="nav" data-arg="${page}" data-key="quick-${page}" data-testid="quick-${page}"${ctx.ui.page === page ? ' aria-current="page"' : ''} title="${label} · Alt+${n}">${label}${page === 'orders' && phoneNew ? redDot('phone-entry-dot', '手机有未读消息') : ''}<kbd>${n}</kbd></button>`).join('');
  const visit = currentVisit(ctx);
  const sceneLinks = `<button type="button" data-action="${visit === null ? 'scene-reception' : 'scene-visit'}" data-arg="${esc(visit?.visit.id ?? '')}" data-key="quick-reception" data-testid="quick-reception">接待${visit === null ? '' : `·${esc(visit.customer.name)}`}</button><button type="button" data-action="door-open" data-key="quick-door" data-testid="quick-door">出门</button>`;
  const summary = renderGrowthSummary(ctx);
  const bubbleOpen = summary.includes('data-testid="growth-summary"');
  return `<header class="global-chrome global-chrome-top" data-testid="global-chrome-top">
    <button type="button" data-action="chrome-back" data-testid="global-back"${ctx.ui.page === 'scene' ? ' disabled' : ''}>返回${ctx.ui.page === 'search' && ctx.ui.searchReturn === 'shop' ? '旧货铺' : '店铺'}</button>
    <h1 class="global-title" data-testid="global-title" tabindex="-1">${esc(PAGE_TITLES[ctx.ui.page])}</h1>
    <span class="global-machine-slot" data-slot="machine-balance">${slots.balance ?? ''}</span>
    <span class="global-machine-slot" data-slot="machine-settings">${slots.settings ?? ''}</span>
    <span class="global-wallet-label">余额</span>${hudWallet(ctx, { cls: 'global-wallet', testid: 'global-wallet', compact: true })}<span class="global-wallet-unit">币</span>
    <span class="growth-anchor${bubbleOpen ? ' is-open' : ''}">${`<button type="button" data-action="orders-quick" data-testid="quick-order-overlay" aria-label="任务：查看进度、奖励和手机${rewards ? '，有可领取奖励' : ''}" title="任务与手机"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/></svg><span>任务</span>${rewards ? redDot('task-entry-dot', '有可领取任务奖励') : ''}</button>`}${summary}</span>
    <button type="button" data-action="nav" data-arg="settings" data-testid="quick-settings" aria-label="设置">设置</button>
    <button type="button" data-action="nav" data-arg="recovery" data-testid="quick-recovery" aria-label="恢复与存档">存档</button>
    <button type="button" data-action="nav" data-arg="help" data-testid="quick-help" aria-label="帮助">?</button>
  </header><footer class="global-chrome global-chrome-bottom" data-testid="global-chrome-bottom" aria-label="全局快捷入口">${nav}${sceneLinks}</footer>`;
}

/** #223 的订单事实/真实拒因共用 orderBoard；无需切页或强制完成机台流程。 */
export function renderQuickOrders(ctx: Ctx): string {
  return `<div class="quick-orders-backdrop" data-action="orders-quick-close" aria-hidden="true"></div>
    <section class="quick-orders" data-key="quick-orders" role="dialog" aria-modal="true" aria-labelledby="quick-orders-title" data-testid="quick-orders-dialog">
      <div class="task-panel-body">
      <header><h2 id="quick-orders-title" tabindex="-1">任务</h2><button type="button" data-action="orders-quick-close" data-testid="quick-orders-close">关闭任务与手机</button></header>
      ${renderTasks(ctx)}</div>
      ${renderStageNoticeReview(ctx)}
      <aside class="task-phone" data-key="task-phone" aria-label="手机" data-testid="task-phone">${renderCompactPhone(ctx)}</aside>
    </section>`;
}
