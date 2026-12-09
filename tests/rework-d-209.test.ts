// @vitest-environment happy-dom
// #209 返工：成长页打开 R4 回看不得重建任务手机；关闭后焦点回到触发它的「回看」按钮。
// 390×844 右缘越界由 scripts/capture-rework-d.mjs 做几何测量。
import { describe, expect, it } from 'vitest';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';
import type { GameState } from '../src/domain';

const config = sampleConfig();

function fact(eventId: string): NonNullable<GameState['growth']['stageR4']> {
  return { eventId, seq: 1, businessMs: 0 };
}

function reached(): GameState {
  const state = newState(config, 'rw209');
  state.flags.firstUpgradeCompleted = true;
  state.growth.r1Spin = fact('spin');
  state.growth.r1Goal = fact('goal');
  state.growth.stageR1 = fact('R1');
  state.growth.stageR2 = fact('R2');
  state.growth.stageR3 = fact('R3');
  state.growth.stageR4 = fact('R4');
  state.growth.stageNoticesSeen = ['R4'];
  state.growth.introDismissed = true;
  return state;
}

describe('#209 回看不重建手机，关闭后回到回看按钮', () => {
  it('关闭回看后焦点回到回看按钮，而不是 BODY', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    h.click('[data-testid=growth-stage-review]');
    const close = h.root.querySelector<HTMLElement>('[data-testid=growth-stage-review-close]');
    close?.focus();
    h.click('[data-testid=growth-stage-review-close]');
    const active = h.root.ownerDocument.activeElement;
    expect(active?.tagName).not.toBe('BODY');
    expect(active).toBe(h.root.querySelector('[data-testid=growth-stage-review]'));
  });

  it('打开再关闭回看，任务手机仍是同一个节点，焦点回到回看按钮', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    const phone = h.root.querySelector<HTMLElement>('[data-testid=task-phone]');
    expect(phone).not.toBeNull();
    h.click('[data-testid=growth-stage-review]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice-review]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=task-phone]')).toBe(phone);
    expect(phone?.isConnected).toBe(true);
    const close = h.root.querySelector<HTMLElement>('[data-testid=growth-stage-review-close]');
    expect(close).not.toBeNull();
    close?.focus();
    h.click('[data-testid=growth-stage-review-close]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice-review]')).toBeNull();
    expect(h.root.querySelector('[data-testid=task-phone]')).toBe(phone);
    expect(h.root.ownerDocument.activeElement).toBe(h.root.querySelector('[data-testid=growth-stage-review]'));
  });

  // PR #306 复核：回看卡曾放在 aria-modal 任务对话框外面，按模态范围浏览的读屏够不到。
  it('回看卡在任务对话框里，打开后焦点进卡片标题，读屏能按名字找到正文和关闭键', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    h.click('[data-testid=growth-stage-review]');
    const dialog = h.root.querySelector<HTMLElement>('[data-testid=quick-orders-dialog]');
    const card = h.root.querySelector<HTMLElement>('[data-testid=growth-stage-notice-review]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(card).not.toBeNull();
    expect(dialog?.contains(card)).toBe(true);
    expect(card?.getAttribute('role')).toBe('region');
    const titleId = card?.getAttribute('aria-labelledby') ?? '';
    const title = h.root.ownerDocument.getElementById(titleId);
    expect(title).toBe(h.root.querySelector('[data-testid=growth-stage-notice-review-title]'));
    const bodyId = card?.getAttribute('aria-describedby') ?? '';
    expect(h.root.ownerDocument.getElementById(bodyId)).toBe(h.root.querySelector('[data-testid=growth-stage-notice-review-body]'));
    expect(h.root.ownerDocument.activeElement).toBe(title);
    expect(dialog?.contains(h.root.querySelector('[data-testid=growth-stage-review-close]'))).toBe(true);
    const trigger = h.root.querySelector('[data-testid=growth-stage-review]');
    expect(trigger?.getAttribute('aria-controls')).toBe(card?.id);
  });

  // PR #306 同步 #307：#307 删掉了「下一步」那一行，合并后回看卡要同时满足两边。
  it('同步 #307 后回看卡不再有「下一步」行，region、标题和正文 ID 与焦点照旧', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    h.click('[data-testid=growth-stage-review]');
    const card = h.root.querySelector<HTMLElement>('[data-testid=growth-stage-notice-review]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.growth-stage-notice-hook')).toBeNull();
    expect(card?.querySelector('[data-testid=growth-stage-notice-review-hook]')).toBeNull();
    expect(card?.textContent ?? '').not.toContain('下一步');
    expect(card?.getAttribute('role')).toBe('region');
    expect(card?.getAttribute('aria-labelledby')).toBe(`${card?.id}-title`);
    expect(card?.getAttribute('aria-describedby')).toBe(`${card?.id}-body`);
    expect(card?.querySelectorAll('p').length).toBe(1);
    expect(h.root.ownerDocument.activeElement).toBe(h.root.querySelector('[data-testid=growth-stage-notice-review-title]'));
  });

  // PR #306 审查：窄屏和 1024×768 时回看卡的左侧条带压在任务手机上。手机左边放不下一张卡就改压在任务板上。
  it('手机左边空处放不下回看卡时，卡片改到任务板上，不压手机；放得下时留在左侧并按空处限宽', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    const phone = h.root.querySelector<HTMLElement>('[data-testid=task-phone]');
    expect(phone).not.toBeNull();
    let phoneLeft = 38;
    phone!.getBoundingClientRect = () => ({ left: phoneLeft, right: phoneLeft + 149, top: 291, bottom: 553, width: 149, height: 262, x: phoneLeft, y: 291, toJSON: () => ({}) }) as DOMRect;
    h.click('[data-testid=growth-stage-review]');
    const card = (): HTMLElement | null => h.root.querySelector<HTMLElement>('[data-testid=growth-stage-notice-review]');
    expect(card()?.classList.contains('is-over-board')).toBe(true);
    phoneLeft = 345;
    h.root.ownerDocument.defaultView!.dispatchEvent(new Event('resize'));
    expect(card()?.classList.contains('is-over-board')).toBe(false);
    expect(card()?.style.getPropertyValue('--review-room')).toBe('329px');
  });

  // PR #306 第二轮复核：私有美术下 1280×720 手机左缘约 231px，左边空处约 215px，仍够放一张可读的卡。
  // 门槛定 240 时卡片整块盖住任务板（页签、回看、「关闭任务与手机」），这里要求留在手机左侧并按空处限宽。
  it('手机左边空处约 215px（1280 私有美术）时，回看卡留在手机左侧，不盖任务板', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    const phone = h.root.querySelector<HTMLElement>('[data-testid=task-phone]');
    phone!.getBoundingClientRect = () => ({ left: 231, right: 573, top: 72, bottom: 648, width: 342, height: 576, x: 231, y: 72, toJSON: () => ({}) }) as DOMRect;
    h.click('[data-testid=growth-stage-review]');
    const card = h.root.querySelector<HTMLElement>('[data-testid=growth-stage-notice-review]');
    expect(card?.classList.contains('is-over-board')).toBe(false);
    expect(card?.style.getPropertyValue('--review-room')).toBe('215px');
  });

  // 500px 以下窄屏：手机与任务板上下排列，覆板回看卡只覆盖下方任务内容区，不遮挡上方手机。
  it('500px 以下上下排列时，覆板回看卡从任务内容区顶部开始，不遮挡上方手机', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    const dialog = h.root.querySelector<HTMLElement>('[data-testid=quick-orders-dialog]')!;
    const phone = h.root.querySelector<HTMLElement>('[data-testid=task-phone]')!;
    const board = h.root.querySelector<HTMLElement>('.task-panel-body')!;
    dialog.getBoundingClientRect = () => ({ left: 8, right: 382, top: 64, bottom: 780, width: 374, height: 716, x: 8, y: 64, toJSON: () => ({}) }) as DOMRect;
    phone.getBoundingClientRect = () => ({ left: 90, right: 300, top: 72, bottom: 441, width: 210, height: 369, x: 90, y: 72, toJSON: () => ({}) }) as DOMRect;
    board.getBoundingClientRect = () => ({ left: 8, right: 382, top: 441, bottom: 780, width: 374, height: 339, x: 8, y: 441, toJSON: () => ({}) }) as DOMRect;
    h.click('[data-testid=growth-stage-review]');
    const card = h.root.querySelector<HTMLElement>('[data-testid=growth-stage-notice-review]');
    expect(card?.classList.contains('is-over-board')).toBe(true);
    expect(card?.style.getPropertyValue('--review-over-top')).toBe('385px');
  });
});
