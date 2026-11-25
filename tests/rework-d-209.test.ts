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
});
