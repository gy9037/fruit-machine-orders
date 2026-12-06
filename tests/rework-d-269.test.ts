// @vitest-environment happy-dom
// #269 返工：跨日旧档有 2 币待领旧日常、且没有旧长期表时，带红点的「旧版任务」要能点进去并领到。领一次不重发。
import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, createInitialState } from '../src/domain';
import type { GameState } from '../src/domain';
import { mount } from './t6-helpers';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const NEXT = '2026-11-15';
const CLAIM = `legacy-daily:${DAY}:daily-spins-10`;

function crossed(): GameState {
  const state = createInitialState({ sessionId: 'rw269', seed: [269, 11, 25, 2], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.inventory.items = {};
  state.counters.item = 0;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.tasks.guide = false;
  state.tasks.dailies.legacyOpen = true;
  state.tasks.daily.counters.spins = 10;
  const rolled = apply(state, { type: 'Noop', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today: NEXT });
  if (!rolled.ok) throw new Error(rolled.reason);
  expect(checkInvariants(rolled.state, config)).toEqual([]);
  expect(rolled.state.growth.legacyLifetime).toBe(false);
  expect(rolled.state.tasks.legacyDailyPending).toEqual([{ day: DAY, taskId: 'daily-spins-10', rewardCoins: 2 }]);
  return rolled.state;
}

describe('#269 没有旧长期表时仍能领旧日常', () => {
  it('点带红点的旧版任务后领取按钮可达，领 2 币一次，再领不重发', async () => {
    const state = crossed();
    const h = await mount({ state, config, guide: false, today: () => NEXT });
    h.click('[data-testid=quick-order-overlay]');
    const tab = h.root.querySelector<HTMLElement>('#task-tab-lifetime');
    expect(tab?.textContent).toContain('旧版任务');
    expect(h.root.querySelector('[data-testid=task-category-lifetime-dot]')).not.toBeNull();
    h.click('#task-tab-lifetime');
    expect(h.root.querySelector('#task-tab-lifetime')?.getAttribute('aria-selected')).toBe('true');
    expect(h.root.querySelector('#task-tab-beginner')?.getAttribute('aria-selected')).toBe('false');
    const button = h.root.querySelector<HTMLButtonElement>(`[data-testid=legacy-daily][data-task="${CLAIM}"] [data-action=task-claim]`);
    expect(button).not.toBeNull();
    expect(button?.disabled).toBe(false);
    const cash = h.state().wallet.cash;
    h.click(`[data-testid=legacy-daily][data-task="${CLAIM}"] [data-action=task-claim]`);
    expect(h.state().wallet.cash - cash).toBe(2 * config.currency.moneyScale);
    expect(h.state().tasks.legacyDailyPending).toEqual([]);
    expect(h.state().tasks.legacyDailyClaimed).toEqual([`${DAY}:daily-spins-10`]);
    expect(h.root.querySelector(`[data-testid=legacy-daily][data-task="${CLAIM}"] [data-action=task-claim]`)).toBeNull();
    const again = apply(h.state(), { type: 'ClaimTask', taskId: CLAIM, meta: { sessionId: h.state().sessionId, seq: h.state().lastCommandSeq + 1 } }, { config, today: NEXT });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('E_TASK_ALREADY_CLAIMED');
    expect(h.state().wallet.cash - cash).toBe(2 * config.currency.moneyScale);
  });
});
