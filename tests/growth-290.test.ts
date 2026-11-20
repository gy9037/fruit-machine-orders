// @vitest-environment happy-dom
// #290：阶段达成后，气泡用任务名写「已达成」，不再写阶段名和当前窗口的计数。
import { describe, expect, it } from 'vitest';
import {
  GROWTH_PILOT,
  GROWTH_PILOT_NOTICE,
  achievedTaskTitles,
  addBusinessMs,
  advanceClock,
  applyGrowthHook,
  checkInvariants,
  firstRepairView,
  growthBoard,
  growthChrome,
  updateGrowth,
} from '../src/domain';
import type { GameState } from '../src/domain';
import { newState, sampleConfig } from './helpers';
import { v2Driver } from './first-repair-helpers';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import type { Harness } from './t6-helpers';

const config = sampleConfig();

const R1_SPIN = '自己开机试一局';
const R1_VISIT = '和一位街坊聊聊';
const R1_GOAL = '选一个接下来的成长目标';
const R2_LINES = ['办成一次老客带新', '积累一批买过果的客户', '让客户再来买一次'];
const R3_LINES = ['把整机升到二级', '升级一件增强插件', '试用自己的配装'];
const R4_LINES = ['让机器形成产出规模', '把水果卖出去', '让销路跟上产出', '留足继续经营的本钱'];

function taught() {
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
  return d;
}

function spinOnce(d: ReturnType<typeof taught>) {
  d.fund();
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
}

/** 开机 + 追踪。R1 记下两件，并停在追踪 R1。 */
function r1Two(): GameState {
  const d = taught();
  spinOnce(d);
  d.ok({ type: 'TrackGrowthStage', stage: 'R3' });
  d.ok({ type: 'TrackGrowthStage', stage: 'R1' });
  const state = d.s();
  expect(state.growth.stageR1).not.toBeNull();
  expect(state.growth.r1Spin).not.toBeNull();
  expect(state.growth.r1Goal).not.toBeNull();
  expect(state.growth.r1Sale).toBeNull();
  expect(state.growth.r1Visit).toBeNull();
  expect(checkInvariants(state, config)).toEqual([]);
  return state;
}

/** 开机 + 交流 + 追踪。R1 记下三件。 */
function r1Three(): GameState {
  const d = taught();
  spinOnce(d);
  d.ok({ type: 'StartCustomerFlow' });
  while (d.s().customers.activeVisitId === null) d.ok({ type: 'Tick', deltaMs: 1000, online: true });
  d.ok({ type: 'DiscoverPreference', visitId: d.s().customers.activeVisitId! });
  d.ok({ type: 'TrackGrowthStage', stage: 'R1' });
  const state = d.s();
  expect(state.growth.stageR1).not.toBeNull();
  expect(state.growth.r1Spin).not.toBeNull();
  expect(state.growth.r1Visit).not.toBeNull();
  expect(state.growth.r1Goal).not.toBeNull();
  expect(state.growth.r1Sale).toBeNull();
  expect(state.growth.tracked).toBe('R1');
  expect(checkInvariants(state, config)).toEqual([]);
  return state;
}

function reachR2(): GameState {
  const d = taught();
  spinOnce(d);
  d.ok({ type: 'TrackGrowthStage', stage: 'R2' });
  let state = d.s();
  state = applyGrowthHook(state, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 }, config);
  state = applyGrowthHook(state, { type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 }, config);
  for (let i = 0; i < 5; i += 1) {
    state = applyGrowthHook(state, { type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 }, config);
  }
  state = applyGrowthHook(state, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 }, config);
  state = applyGrowthHook(state, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 }, config);
  expect(state.growth.stageR2).not.toBeNull();
  expect(state.growth.stageR3).toBeNull();
  expect(state.growth.tracked).toBe('R2');
  expect(checkInvariants(state, config)).toEqual([]);
  return state;
}

function reachR3(): GameState {
  let state = reachR2();
  state = { ...state, growth: { ...state.growth, componentLevelPeak: 2 } };
  state = applyGrowthHook(state, { type: 'MachineLevelReached', eventId: 'machine', level: 2 }, config);
  state = applyGrowthHook(state, { type: 'QualifiedLoadoutSpinSettled', eventId: 'loadout', spinId: 'sp_000099', componentIds: ['it_000001'] }, config);
  expect(state.growth.stageR3).not.toBeNull();
  const run = driver(config, state);
  run.ok({ type: 'TrackGrowthStage', stage: 'R3' });
  expect(run.s().growth.tracked).toBe('R3');
  expect(checkInvariants(run.s(), config)).toEqual([]);
  return run.s();
}

/** 与完成卡脚本同一条路走到 R4，再把经营窗口滚过一整个窗口，只剩本钱还满足。 */
function r4WindowRolled(): GameState {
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
  ready = updateGrowth(ready, ready, [], config);
  const step = advanceClock(ready, 1, true, { config });
  if (!step.ok) throw new Error(step.reason);
  const reached = step.state;
  expect(reached.growth.stageR4).not.toBeNull();
  expect(growthBoard(reached, config).find((stage) => stage.id === 'R4')!.lines.map((line) => line.done)).toEqual([true, true, true, true]);
  const rolled = updateGrowth(reached, addBusinessMs(reached, GROWTH_PILOT.r4WindowActiveMs), [], config);
  const live = rolled.growth.live;
  expect(rolled.growth.stageR4).not.toBeNull();
  expect(live?.produceMet).toBe(false);
  expect(live?.sellMet).toBe(false);
  expect(live?.flowMet).toBe(false);
  expect(live?.fundsMet).toBe(true);
  expect(growthChrome(rolled, config).achieved).toBe(true);
  expect(growthChrome(rolled, config).progress).toBe('1/4');
  expect(achievedTaskTitles(rolled, config, 'R4')).toEqual(R4_LINES);
  expect(checkInvariants(rolled, config)).toEqual([]);
  return rolled;
}

function bubbleLines(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid=growth-intro-title] li')].map((el) => (el.textContent ?? '').trim());
}

/** 屏幕阅读用的试跑说明沿用原句，里面有配置编号，不计入玩家看见的达成文案。 */
function facing(root: HTMLElement, sel: string): string {
  const el = root.querySelector(sel);
  if (el === null) return '';
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.growth-pilot').forEach((node) => node.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function pageNames(h: Harness, stageId: string): string[] {
  if (h.root.querySelector('[data-testid=quick-orders-dialog]') === null) h.click('[data-testid=quick-order-overlay]');
  h.click('[data-action=task-tab][data-arg=growth]');
  if (h.root.querySelector(`[data-testid=growth-open-${stageId}]`) !== null) h.click(`[data-testid=growth-open-${stageId}]`);
  return [...h.root.querySelectorAll(`[data-stage=${stageId}] .growth-line-name`)].map((el) => (el.textContent ?? '').trim());
}

function expectDone(h: Harness, stageId: string, names: string[], chip: string, nextLabel: string) {
  const lines = names.map((name) => `${name} 已达成`);
  const page = pageNames(h, stageId);
  if (h.root.querySelector('[data-testid=quick-orders-dialog]') !== null) h.click('[data-testid=quick-orders-close]');
  expect(page.filter((name) => names.includes(name))).toEqual(names);
  expect(bubbleLines(h.root)).toEqual(lines);
  const summary = facing(h.root, '[data-testid=growth-summary]');
  expect(summary).not.toMatch(/[0-9]/);
  expect(summary).not.toContain('/');
  expect(h.root.querySelector('[data-testid=growth-progress]')).toBeNull();
  expect(h.root.querySelector('[data-testid=growth-summary]')?.getAttribute('title')).toBe(GROWTH_PILOT_NOTICE);
  expect(h.text('[data-testid=growth-next]')).toBe(nextLabel);
  expect(h.text('[data-testid=growth-all]')).toBe('全部目标 ›');
  h.click('[data-testid=growth-intro-dismiss]');
  expect(h.text('[data-testid=growth-chip]')).toBe(chip);
  expect(h.text('[data-testid=growth-chip]')).not.toMatch(/[0-9]/);
  expect(h.root.querySelector('[data-testid=growth-chip]')?.getAttribute('title')).toBe(GROWTH_PILOT_NOTICE);
}

describe('#290 达成后的成长气泡', () => {
  it('未达成仍是开张试卖 0/2', async () => {
    const h = await mount({ state: taught().s(), config, guide: false });
    expect(h.root.querySelector('[data-testid=growth-intro-title]')?.tagName).toBe('H4');
    expect(h.text('[data-testid=growth-intro-title]')).toBe('开张试卖 0/2');
    expect(h.text('[data-testid=growth-progress]')).toBe('0/2');
    expect(h.root.querySelector('.growth-done-list')).toBeNull();
    h.click('[data-testid=growth-intro-dismiss]');
    expect(h.text('[data-testid=growth-chip]')).toBe('开张试卖 0/2');
    expect(h.root.querySelector('[data-testid=growth-chip]')?.getAttribute('title')).toBe(GROWTH_PILOT_NOTICE);
  });

  it('R1 只记下两件时，展开两行，小标签用第二件', async () => {
    const h = await mount({ state: r1Two(), config, guide: false });
    expectDone(h, 'R1', [R1_SPIN, R1_GOAL], `${R1_GOAL}等两件已达成`, '下一阶段');
    expect(facing(h.root, '[data-testid=growth-chip]')).not.toContain('开张试卖');
  });

  it('R1 记下三件时，小标签用第三件', async () => {
    const h = await mount({ state: r1Three(), config, guide: false });
    expectDone(h, 'R1', [R1_SPIN, R1_VISIT, R1_GOAL], `${R1_GOAL}等三件已达成`, '下一阶段');
  });

  it('R2 达成列出全部三件', async () => {
    const h = await mount({ state: reachR2(), config, guide: false });
    expectDone(h, 'R2', R2_LINES, `${R2_LINES[2]}等三件已达成`, '选下一个目标');
    expect(facing(h.root, '[data-testid=growth-chip]')).not.toContain('招揽街坊');
  });

  it('R3 达成列出全部三件', async () => {
    const h = await mount({ state: reachR3(), config, guide: false });
    expectDone(h, 'R3', R3_LINES, `${R3_LINES[2]}等三件已达成`, '选下一个目标');
    expect(facing(h.root, '[data-testid=growth-chip]')).not.toContain('机台初成');
  });

  it('R4 已达成且当前窗口只剩一件时，仍列出四件任务', async () => {
    const state = r4WindowRolled();
    const h = await mount({ state, config, guide: false });
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).not.toBeNull();
    h.click('[data-testid=growth-stage-ack]');
    expect(h.root.querySelector('[data-testid=growth-stage-notice]')).toBeNull();
    h.click('[data-testid=growth-chip]');
    const summary = facing(h.root, '[data-testid=growth-summary]');
    expect(summary).not.toContain('生意有起色');
    expect(summary).not.toContain('1/4');
    expectDone(h, 'R4', R4_LINES, `${R4_LINES[3]}等四件已达成`, '选下一个目标');
  });
});
