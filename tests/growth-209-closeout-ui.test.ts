// @vitest-environment happy-dom
// #209 完成提示的点击：知道了、回看、弹层打开时先藏起待确认卡。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { advanceClock, applyGrowthHook, GROWTH_PILOT, updateGrowth } from '../src/domain';
import type { GameState } from '../src/domain';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

const config = sampleConfig();
const style = document.createElement('style');
style.textContent = readFileSync(join(process.cwd(), 'src/ui/growth.css'), 'utf8');
document.head.append(style);

function readyForR4(): GameState {
  let ready = newState(config);
  ready.flags.firstUpgradeCompleted = true;
  ready.growth.r1Spin = { eventId: 'spin:ready', seq: ready.seq, businessMs: 0 };
  ready.growth.r1Goal = { eventId: 'goal:ready', seq: ready.seq, businessMs: 0 };
  ready.growth.componentLevelPeak = 2;
  ready = applyGrowthHook(ready, { type: 'MachineLevelReached', eventId: 'machine', level: 2 }, config);
  ready = applyGrowthHook(ready, { type: 'QualifiedLoadoutSpinSettled', eventId: 'loadout', spinId: 'sp_000099', componentIds: ['it_000001'] }, config);
  ready = applyGrowthHook(ready, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 }, config);
  ready = applyGrowthHook(ready, { type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 }, config);
  for (let i = 0; i < 5; i += 1) {
    ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 }, config);
  }
  ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 }, config);
  ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 }, config);
  ready.growth.businessMs = GROWTH_PILOT.r4WindowActiveMs - 1;
  ready.growth.samples = [
    { kind: 'produce', valueMinor: 12_000, businessMs: 1, eventId: 'produce:ready', qtyByFruit: { apple: 480 } },
    { kind: 'sell', valueMinor: 10_000, businessMs: 1, eventId: 'sell:ready', qtyByFruit: { apple: 400 } },
  ];
  ready.wallet = { ...ready.wallet, cash: 20_000 };
  ready.ledgerOpeningCash = 20_000;
  ready.ledger = [];
  return updateGrowth(ready, ready, [], config);
}

function reached(): GameState {
  const step = advanceClock(readyForR4(), 1, true, { config });
  if (!step.ok) throw new Error(step.reason);
  if (step.state.growth.stageR4 === null) throw new Error('没有达成 R4');
  return step.state;
}

function noticeHidden(root: HTMLElement): boolean {
  const card = root.querySelector<HTMLElement>('[data-testid=growth-stage-notice]');
  if (card === null) return true;
  return getComputedStyle(card).display === 'none' || getComputedStyle(card).visibility === 'hidden';
}

describe('#209 完成提示点击', () => {
  it('点知道了后卡片消失，刷新后不再弹，钱和领奖记录不变', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).not.toBeNull();
    const cash = h.state().wallet.cash;
    const families = [...h.state().growth.claimedFamilies];
    h.click('[data-testid=growth-stage-ack]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).toBeNull();
    expect(h.state().growth.stageNoticesSeen).toEqual(['R4']);
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().growth.claimedFamilies).toEqual(families);
    const again = await mount({ storage: h.storage, config, guide: false });
    expect(again.root.querySelector('[data-testid=growth-stage-notice]')).toBeNull();
    expect(again.state().growth.stageNoticesSeen).toEqual(['R4']);
    expect(again.state().wallet.cash).toBe(cash);
    expect(again.state().growth.claimedFamilies).toEqual(families);
  });

  it('回看打开再关闭，不发事件，钱和领奖记录不变', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    const cash = h.state().wallet.cash;
    const families = [...h.state().growth.claimedFamilies];
    const seq = h.state().seq;
    const seen = [...h.state().growth.stageNoticesSeen];
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    h.click('[data-testid=growth-stage-review]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice-review]')?.textContent).toContain('（回看）');
    expect(h.root.querySelector('[data-testid=growth-stage-notice-review]')?.textContent).toContain('关闭');
    h.click('[data-testid=growth-stage-review-close]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice-review]')).toBeNull();
    expect(h.state().seq).toBe(seq);
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().growth.claimedFamilies).toEqual(families);
    expect(h.state().growth.stageNoticesSeen).toEqual(seen);
  });

  it('R4 待确认时不显示成长气泡，确认后按原来的展开或收起恢复', async () => {
    const open = reached();
    open.growth.introDismissed = false;
    const showing = await mount({ state: open, config, guide: false });
    expect(showing.root.querySelector('[data-testid=growth-stage-notice]')).not.toBeNull();
    expect(showing.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(showing.root.querySelector('[data-testid=growth-bubble-arrow]')).toBeNull();
    showing.click('[data-testid=quick-order-overlay]');
    showing.click('[data-action=task-tab][data-arg=growth]');
    showing.click('[data-testid=growth-stage-review]');
    expect(showing.root.querySelector('[data-testid=growth-stage-notice-review]')).not.toBeNull();
    expect(showing.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(showing.state().growth.introDismissed).toBe(false);
    showing.click('[data-testid=growth-stage-review-close]');
    showing.click('[data-testid=quick-orders-close]');
    showing.click('[data-testid=growth-stage-ack]');
    expect(showing.root.querySelector('[data-testid=growth-summary]')).not.toBeNull();
    expect(showing.state().growth.introDismissed).toBe(false);
    showing.click('[data-testid=quick-order-overlay]');
    showing.click('[data-testid=growth-stage-review]');
    expect(showing.root.querySelector('[data-testid=growth-summary]')).not.toBeNull();

    const folded = reached();
    folded.growth.introDismissed = true;
    const hidden = await mount({ state: folded, config, guide: false });
    expect(hidden.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    hidden.click('[data-testid=growth-stage-ack]');
    expect(hidden.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(hidden.root.querySelector('[data-testid=growth-chip]')).not.toBeNull();
    expect(hidden.state().growth.introDismissed).toBe(true);
  });

  it('完成卡只在店铺页收起气泡，切到机台或设置后气泡出现', async () => {
    const open = reached();
    open.growth.introDismissed = false;
    const h = await mount({ state: open, config, guide: false });
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();

    h.click('[data-testid=quick-machine]');
    expect(h.root.querySelector('[data-testid=growth-summary]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).toBeNull();

    h.click('[data-testid=quick-scene]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();

    h.click('[data-testid=quick-settings]');
    expect(h.root.querySelector('[data-testid=growth-summary]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).toBeNull();

    h.click('[data-testid=quick-scene]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.state().growth.introDismissed).toBe(false);
    expect(h.state().growth.stageNoticesSeen).toEqual([]);
  });

  it('任务页和手机打开时待确认卡隐藏，回到店铺后恢复', async () => {
    const h = await mount({ state: reached(), config, guide: false });
    expect(noticeHidden(h.root)).toBe(false);
    h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector('[data-testid=quick-orders-dialog]')).not.toBeNull();
    expect(noticeHidden(h.root)).toBe(true);
    expect(h.root.querySelector('[data-testid=growth-stage-notice-review]')).toBeNull();
    h.click('[data-testid=quick-orders-close]');
    expect(noticeHidden(h.root)).toBe(false);
    h.click('[data-action=nav][data-arg=orders]');
    expect(h.root.querySelector('[data-testid=drawer]')).not.toBeNull();
    expect(noticeHidden(h.root)).toBe(true);
    h.click('[data-testid=phone-back]');
    expect(h.root.querySelector('[data-testid=drawer]')).toBeNull();
    expect(noticeHidden(h.root)).toBe(false);
  });
});
