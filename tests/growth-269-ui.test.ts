// @vitest-environment happy-dom
// #269：做不到的目标不放按钮；做得到的会落到还能点的入口。
import { describe, expect, it } from 'vitest';
import { apply, firstRepairView } from '../src/domain';
import type { GameState } from '../src/domain';
import { sampleConfig } from './helpers';
import { v2Driver } from './first-repair-helpers';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();

function taught(): GameState {
  const d = v2Driver();
  d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'drive')!.repair!);
  d.ok({ type: 'BuyFirstRepairBox' });
  while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
  d.ok(firstRepairView(d.s()).parts.find((part) => part.role === 'power')!.repair!);
  d.ok({ type: 'InsertCoins', amountMinor: 100 });
  d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
  return d.s();
}

/** 教学完成后记下一次聊聊，试一局还没记。再开一局就会换成首位街坊入群说明。 */
function readyToTry(): GameState {
  const d = driver(config, taught());
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(d.s().customers.nextVisitAtMs - d.s().timers.visitElapsedMs);
  const visitId = d.s().customers.activeVisitId;
  if (visitId === null) throw new Error('新档没有迎来街坊');
  d.ok({ type: 'DiscoverPreference', visitId });
  d.ok({ type: 'InsertCoins', amountMinor: 500 });
  if (d.s().growth.r1Spin !== null || d.s().growth.r1Visit === null || d.s().growth.stageR1 !== null) {
    throw new Error('这一档应该只记下聊聊，开张试卖还没完成');
  }
  return d.s();
}

function spinOnce(h: Awaited<ReturnType<typeof mount>>): void {
  const spin = h.root.querySelector<HTMLButtonElement>('[data-testid=spin]');
  if (spin?.disabled) h.click('[data-action=bet-inc][data-arg=apple]');
  h.click('[data-testid=spin]');
  h.runTimers();
}

describe('#269 成长页入口', () => {
  it('日常页写出每日任务的试跑说明', async () => {
    const h = await mount({ state: taught(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=daily]');
    expect(h.text('[data-testid=dailies-pilot]')).toContain('试跑：每日任务用 m1-growth-systems-candidate-2，不是正式配置');
  });

  it('教学完成后首次展开开张试卖，卖果和接待做不到时不放按钮', async () => {
    const h = await mount({ state: taught(), config, guide: false });
    expect(h.text('[data-testid=growth-intro-title]')).toContain('开张试卖');
    expect(h.text('[data-testid=growth-summary]')).toContain('下一步：自己开机试一局');
    expect(h.root.querySelector('[data-testid=growth-summary] [data-testid=growth-line]')).toBeNull();
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    expect(h.root.querySelector('[data-testid=growth-go-r1-sale]')).toBeNull();
    expect(h.text('[data-growth-task=r1-sale]')).toContain('先出果，或选其他行动');
    expect(h.root.querySelector('[data-testid=growth-go-r1-visit]')).toBeNull();
    expect(h.text('[data-growth-task=r1-visit]')).toContain('等下一位街坊');
    expect(h.root.querySelector('[data-testid=growth-go-r1-goal]')).not.toBeNull();
    h.click('[data-testid=growth-go-r1-goal]');
    expect(h.text('[data-testid=growth-track-R1]')).toContain('追踪');
    expect(h.root.querySelector('[data-testid=growth-track-R2]')).not.toBeNull();
  });

  it('点去机台到达机台后，右上角提示收起，试一局仍未记下', async () => {
    let state = taught();
    const inserted = apply(state, {
      type: 'InsertCoins', amountMinor: 500,
      meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
    }, { config });
    if (!inserted.ok) throw new Error(inserted.reason);
    state = inserted.state;
    const h = await mount({ state, config, guide: false });
    expect(h.text('[data-testid=growth-next]')).toBe('去机台');
    expect(h.root.querySelector('[data-testid=growth-summary]')).not.toBeNull();
    h.click('[data-testid=growth-next]');
    expect(h.root.querySelector('[data-testid=machine-board]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.root.querySelector('[data-testid=growth-next]')).toBeNull();
    expect(h.root.querySelector('[data-testid=growth-chip]')).not.toBeNull();
    expect(h.state().growth.r1Spin).toBeNull();
    expect(h.state().growth.introDismissed).toBe(false);
    expect(h.app.ui.growthOpen).toBeUndefined();
    expect(h.app.ui.growthCollapsedStep).toBe('R1:r1-spin');
    h.click('[data-testid=quick-machine]');
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    h.click('[data-testid=quick-scene]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.text('[data-testid=growth-chip]')).toContain('开张试卖');
    expect(h.text('[data-testid=growth-chip]')).not.toContain('首位街坊入群');
  });

  it('去机台只收起试一局；下一步换成首位街坊入群说明后气泡展开', async () => {
    const h = await mount({ state: readyToTry(), config, guide: false, reducedMotion: true });
    expect(h.text('[data-testid=growth-summary]')).toContain('下一步：自己开机试一局');
    expect(h.text('[data-testid=growth-next]')).toBe('去机台');
    h.click('[data-testid=growth-next]');
    expect(h.root.querySelector('[data-testid=machine-board]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    h.click('[data-testid=quick-scene]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.text('[data-testid=growth-chip]')).toContain('开张试卖');
    h.click('[data-testid=quick-machine]');
    spinOnce(h);
    expect(h.state().growth.r1Spin).not.toBeNull();
    expect(h.state().growth.stageR1).not.toBeNull();
    expect(h.state().growth.introDismissed).toBe(false);
    expect(h.app.ui.growthOpen).toBeUndefined();
    expect(h.text('[data-testid=growth-summary]')).toContain('让第一位街坊进社群');
    expect(h.text('[data-testid=first-join-guide]')).toContain('请他尝一枚整果');
    expect(h.text('[data-testid=growth-summary]')).not.toContain('招揽街坊');
    h.click('[data-testid=quick-scene]');
    expect(h.text('[data-testid=growth-summary]')).toContain('让第一位街坊进社群');
    expect(h.root.querySelector('[data-testid=growth-chip]')).toBeNull();
  });

  it('手动点×之后，下一步换成首位街坊入群说明也保持收起', async () => {
    const h = await mount({ state: readyToTry(), config, guide: false, reducedMotion: true });
    h.click('[data-testid=growth-intro-dismiss]');
    expect(h.state().growth.introDismissed).toBe(true);
    expect(h.app.ui.growthOpen).toBe(false);
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    h.click('[data-testid=quick-machine]');
    spinOnce(h);
    expect(h.state().growth.stageR1).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.root.querySelector('[data-testid=first-join-guide]')).toBeNull();
    expect(h.text('[data-testid=growth-chip]')).toContain('首位街坊入群');
    h.click('[data-testid=quick-scene]');
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.text('[data-testid=growth-chip]')).toContain('首位街坊入群');
  });

  it('点×后再点小标签展开，气泡里点去机台只收起试一局；下一步换了按手动展开重新出现', async () => {
    const h = await mount({ state: readyToTry(), config, guide: false, reducedMotion: true });
    h.click('[data-testid=growth-intro-dismiss]');
    expect(h.state().growth.introDismissed).toBe(true);
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    h.click('[data-testid=growth-chip]');
    expect(h.app.ui.growthOpen).toBe(true);
    expect(h.text('[data-testid=growth-summary]')).toContain('下一步：自己开机试一局');
    h.click('[data-testid=growth-next]');
    expect(h.root.querySelector('[data-testid=machine-board]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.app.ui.growthOpen).toBe(true);
    expect(h.app.ui.growthCollapsedStep).toBe('R1:r1-spin');
    spinOnce(h);
    expect(h.state().growth.stageR1).not.toBeNull();
    expect(h.app.ui.growthOpen).toBe(true);
    expect(h.text('[data-testid=growth-summary]')).toContain('让第一位街坊进社群');
    expect(h.text('[data-testid=first-join-guide]')).toContain('请他尝一枚整果');
    expect(h.root.querySelector('[data-testid=growth-chip]')).toBeNull();
    h.click('[data-testid=quick-scene]');
    expect(h.text('[data-testid=growth-summary]')).toContain('让第一位街坊进社群');
  });

  it('自动收起后玩家点小标签就展开，点×就收起，以后都按手动开合', async () => {
    const h = await mount({ state: readyToTry(), config, guide: false, reducedMotion: true });
    h.click('[data-testid=growth-next]');
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    h.click('[data-testid=growth-chip]');
    expect(h.app.ui.growthCollapsedStep).toBeUndefined();
    expect(h.text('[data-testid=growth-summary]')).toContain('下一步：自己开机试一局');
    h.click('[data-testid=growth-intro-dismiss]');
    expect(h.app.ui.growthOpen).toBe(false);
    expect(h.app.ui.growthCollapsedStep).toBeUndefined();
    spinOnce(h);
    expect(h.state().growth.stageR1).not.toBeNull();
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.text('[data-testid=growth-chip]')).toContain('首位街坊入群');
  });

  it('从日常和成长任务列表点去机台，不收起右上角提示', async () => {
    for (const tab of ['daily', 'growth'] as const) {
      const h = await mount({ state: readyToTry(), config, guide: false, reducedMotion: true });
      expect(h.text('[data-testid=growth-summary]')).toContain('下一步：自己开机试一局');
      h.click('[data-testid=quick-order-overlay]');
      h.click(`[data-action=task-tab][data-arg=${tab}]`);
      const jump = tab === 'daily'
        ? '#task-list [data-action=growth-go][data-arg=machine]'
        : '[data-testid=growth-go-r1-spin]';
      expect(h.root.querySelector(jump)?.textContent).toBe('去机台');
      h.click(jump);
      expect(h.root.querySelector('[data-testid=machine-board]')).not.toBeNull();
      expect(h.app.ui.growthCollapsedStep).toBeUndefined();
      expect(h.app.ui.growthOpen).toBeUndefined();
      expect(h.text('[data-testid=growth-summary]')).toContain('下一步：自己开机试一局');
      expect(h.root.querySelector('[data-testid=growth-chip]')).toBeNull();
    }
  });

  it('没有可去的下一步时，气泡用「打开任务」进成长页', async () => {
    const state = taught();
    const fact = { eventId: 'stage:R1', seq: state.seq, businessMs: 0 };
    state.growth.r1Spin = fact;
    state.growth.r1Sale = { ...fact, eventId: 'sale' };
    state.growth.stageR1 = fact;
    state.growth.tracked = 'R2';
    state.growth.introDismissed = true;
    const h = await mount({ state, config, guide: false });
    h.click('[data-testid=growth-chip]');
    expect(h.text('[data-testid=growth-summary]')).toContain('让第一位街坊进社群');
    expect(h.text('[data-testid=growth-summary]')).not.toContain('招揽街坊');
    expect(h.text('[data-testid=growth-next]')).toContain('打开任务');
    expect(h.root.querySelector('[data-testid=growth-intro]')).toBeNull();
    h.click('[data-testid=growth-next]');
    expect(h.text('[data-testid=growth-board]')).toContain('招揽街坊');
    expect(h.text('[data-testid=growth-track-R2]')).toContain('追踪中');
  });

  it('没有付费推荐人时，老客带新只写缺口', async () => {
    const h = await mount({ state: taught(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    expect(h.root.querySelector('[data-testid=growth-go-r2-referral]')).toBeNull();
    expect(h.text('[data-growth-task=r2-referral]')).toContain('还差 2位');
    expect(h.text('[data-testid=growth-gap-r2-referral]')).toContain('先接待街坊');
  });

  it('营业够了但钱不够时，不放升级按钮，写还差多少币', async () => {
    const state = taught();
    state.growth.paidFruitBaseMinor = 4000;
    state.wallet = { ...state.wallet, cash: 100 };
    state.ledgerOpeningCash = 100;
    state.ledger = [];
    const h = await mount({ state, config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    expect(h.root.querySelector('[data-testid=growth-go-r3-machine]')).toBeNull();
    expect(h.text('[data-testid=growth-gap-r3-machine]')).toContain('还差 35 币');
  });

  it('营业和本钱都够时，整机升级会落到机台上的升级按钮', async () => {
    const state = taught();
    state.growth.paidFruitBaseMinor = 4000;
    state.wallet = { ...state.wallet, cash: 8000 };
    state.ledgerOpeningCash = 8000;
    state.ledger = [];
    const h = await mount({ state, config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    expect(h.root.querySelector('[data-testid=growth-go-r3-machine]')).not.toBeNull();
    h.click('[data-testid=growth-go-r3-machine]');
    const button = h.root.querySelector('[data-testid=upgrade-machine]');
    expect(button).not.toBeNull();
    expect(button?.hasAttribute('disabled')).toBe(false);
  });

  it('R4 窗口进行中和永久完成都写在成长页上', async () => {
    const running = taught();
    running.growth.businessMs = 60_000;
    const open = await mount({ state: running, config, guide: false });
    open.click('[data-testid=quick-order-overlay]');
    open.click('[data-action=task-tab][data-arg=growth]');
    expect(open.text('[data-testid=growth-status-R4]')).toContain('窗口进行中');
    open.app.dispose();
    const done = taught();
    const fact = { eventId: 'stage:R1', seq: done.seq, businessMs: 0 };
    done.growth.r1Spin = fact;
    done.growth.r1Goal = { ...fact, eventId: 'goal' };
    done.growth.stageR1 = { ...fact, eventId: 'stage:R1' };
    done.growth.stageR2 = { ...fact, eventId: 'stage:R2' };
    done.growth.stageR3 = { ...fact, eventId: 'stage:R3' };
    done.growth.stageR4 = { ...fact, eventId: 'stage:R4' };
    done.growth.best = {
      businessMs: 1_200_000, full: true, producedMinor: 22_700, soldMinor: 21_500, flowBp: 9_000,
      fundsMinor: 12_000, produceMet: true, sellMet: true, flowMet: true, fundsMet: true, allMet: true,
    };
    const closed = await mount({ state: done, config, guide: false });
    closed.click('[data-testid=quick-order-overlay]');
    closed.click('[data-action=task-tab][data-arg=growth]');
    expect(closed.text('[data-testid=growth-status-R4]')).toContain('已永久记下');
    expect(closed.root.querySelector('[data-testid=growth-best]')).toBeNull();
    expect(closed.root.querySelector('[data-testid=growth-go-r4-produce]')).toBeNull();
    expect(closed.root.querySelector('[data-testid=growth-line]')).toBeNull();
    closed.click('[data-testid=growth-open-R1]');
    expect(closed.text('[data-growth-task=r1-spin]')).toContain('已记下');
    expect(closed.text('[data-growth-task=r1-sale]')).toContain('不需要了');
    expect(closed.text('[data-growth-task=r1-sale]')).not.toContain('还差');
    closed.click('[data-testid=growth-open-R4]');
    for (const id of ['r4-produce', 'r4-sell', 'r4-flow', 'r4-funds']) {
      const line = closed.text(`[data-growth-task=${id}]`);
      expect(line).toContain('已记下');
      expect(line).not.toContain('不需要了');
    }
  });

  it('R4 还没永久完成时，这一窗已经够的项不写已记下', async () => {
    const state = taught();
    const fact = { eventId: 'stage:R1', seq: state.seq, businessMs: 0 };
    state.growth.r1Spin = fact;
    state.growth.r1Goal = { ...fact, eventId: 'goal' };
    state.growth.stageR1 = fact;
    state.growth.stageR2 = { ...fact, eventId: 'stage:R2' };
    state.growth.stageR3 = { ...fact, eventId: 'stage:R3' };
    state.growth.businessMs = 1_200_000;
    state.growth.samples = [
      { kind: 'produce', valueMinor: 22_700, businessMs: 1_200_000, eventId: 'produce:1', qtyByFruit: { apple: 1 } },
      { kind: 'sell', valueMinor: 21_500, businessMs: 1_200_000, eventId: 'sell:1', qtyByFruit: { apple: 1 } },
    ];
    state.wallet = { ...state.wallet, cash: 100 };
    state.ledgerOpeningCash = 100;
    state.ledger = [];
    const h = await mount({ state, config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    expect(h.text('[data-growth-task=r4-produce]')).toContain('这一窗已够');
    expect(h.text('[data-growth-task=r4-produce]')).not.toContain('已记下');
    expect(h.text('[data-growth-task=r4-funds]')).toContain('还差');
    expect(h.text('[data-growth-task=r4-funds]')).not.toContain('未完成');
  });

  it('追踪中的目标达成后，摘要给出去成长页选下一个目标的入口，不改追踪', async () => {
    const state = taught();
    const fact = { eventId: 'stage:R1', seq: state.seq, businessMs: 0 };
    state.growth.r1Spin = fact;
    state.growth.r1Goal = { ...fact, eventId: 'goal' };
    state.growth.stageR1 = fact;
    state.growth.stageR2 = { ...fact, eventId: 'stage:R2' };
    state.growth.campaignBuyerIds = ['a', 'b'];
    state.growth.paidOpportunities = { a: ['1'], b: ['2'], c: ['3'], d: ['4'], e: ['5', '6'] };
    state.growth.tracked = 'R2';
    const h = await mount({ state, config, guide: false });
    const summary = h.text('[data-testid=growth-summary]');
    expect(summary).toContain('办成一次老客带新 已达成');
    expect(summary).toContain('积累一批买过果的客户 已达成');
    expect(summary).toContain('让客户再来买一次 已达成');
    expect(summary).not.toContain('招揽街坊');
    expect(h.text('[data-testid=growth-next]')).toContain('选下一个目标');
    h.click('[data-testid=growth-next]');
    expect(h.text('[data-stage=R2] h3')).toBe('招揽街坊');
    expect(h.root.querySelector('[data-testid=growth-track-R2]')).toBeNull();
    h.click('[data-testid=growth-open-R2]');
    expect(h.text('[data-testid=growth-track-R2]')).toContain('追踪中');
    expect(h.state().growth.tracked).toBe('R2');
  });

  it('玩家收起推广活动后，重绘不再自动展开', async () => {
    const h = await mount({ state: taught(), config, guide: false });
    h.click('[data-testid=scene-order-note]');
    h.click('#phone-tab-chat');
    const details = h.root.querySelector<HTMLDetailsElement>('[data-testid=campaign-entry]');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    details!.open = true;
    details!.dispatchEvent(new Event('toggle'));
    h.click('#phone-tab-prices');
    h.click('#phone-tab-chat');
    expect(h.root.querySelector<HTMLDetailsElement>('[data-testid=campaign-entry]')?.open).toBe(true);
    const opened = h.root.querySelector<HTMLDetailsElement>('[data-testid=campaign-entry]')!;
    opened.open = false;
    opened.dispatchEvent(new Event('toggle'));
    h.click('#phone-tab-prices');
    h.click('#phone-tab-chat');
    expect(h.root.querySelector<HTMLDetailsElement>('[data-testid=campaign-entry]')?.open).toBe(false);
  });
});
