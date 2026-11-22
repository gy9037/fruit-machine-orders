// @vitest-environment happy-dom
// #297：首位街坊入群引导先于「招揽街坊」；来客提醒能去接待；赠果前后说明入群。
// 走真实命令和真实配置。入群抽签只换转化流的起点，不改赠尝判定。
import { describe, expect, it } from 'vitest';
import { communityHeadcount, firstRepairView, nextInt, shownGrowthStage } from '../src/domain';
import type { GameConfig, GameState, RngState } from '../src/domain';
import { sampleConfig } from './helpers';
import { v2Driver } from './first-repair-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();

function teach() {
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

function fruitWith(state: GameState, qty: number): string | null {
  const found = Object.entries(state.inventory.fruits).find(([, held]) => held >= qty);
  return found?.[0] ?? null;
}

/** 教学完成后的新档：再开一局、迎来第一位客人并了解偏好，从而记下开张试卖。社群仍然没有人。 */
function readyToInvite(wantJoined: boolean): { state: GameState; fruitId: string; visitId: string; name: string } {
  const d = teach();
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(d.s().customers.nextVisitAtMs - d.s().timers.visitElapsedMs);
  const visitId = d.s().customers.activeVisitId;
  if (visitId === null) throw new Error('新档没有迎来街坊');
  d.ok({ type: 'DiscoverPreference', visitId });
  let fruitId = fruitWith(d.s(), 1);
  for (let i = 0; fruitId === null && i < 40; i += 1) {
    d.fund();
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    fruitId = fruitWith(d.s(), 1);
  }
  if (fruitId === null) throw new Error(`开奖没有出整果：${JSON.stringify(d.s().inventory.fruits)}`);
  if (d.s().growth.stageR1 === null || shownGrowthStage(d.s().growth) !== 'R2') {
    throw new Error('开张试卖还没记下，招揽街坊引导不该出现');
  }
  if (communityHeadcount(d.s()) !== 0) throw new Error('新档不该已有社群成员');
  const state = withGiftDraw(d.s(), config, fruitId, wantJoined);
  const name = state.customers.byId[state.customers.visits[visitId]!.customerId]!.name;
  return { state, fruitId, visitId, name };
}

/** 把转化流拨到下一次赠尝会得到指定入群结果的位置。阈值仍是配置里的赠尝转化率。 */
function withGiftDraw(state: GameState, rates: GameConfig, fruitId: string, wantJoined: boolean): GameState {
  const visit = state.customers.visits[state.customers.activeVisitId!]!;
  const customer = state.customers.byId[visit.customerId]!;
  const matched = customer.preference.discovered && customer.preference.fruitId === fruitId;
  const rate = matched ? rates.customers.conversion.giftMatched : rates.customers.conversion.gift;
  let rng: RngState = state.customers.rng.conversion;
  for (let i = 0; i < 20000; i += 1) {
    const draw = nextInt(rng, rate.den);
    if ((draw.value < rate.num) === wantJoined) {
      return { ...state, customers: { ...state.customers, rng: { ...state.customers.rng, conversion: rng } } };
    }
    rng = draw.rng;
  }
  throw new Error('找不到目标入群结果');
}

async function openGift(wantJoined: boolean) {
  const ready = readyToInvite(wantJoined);
  const h = await mount({ state: structuredClone(ready.state), config, guide: false });
  const guide = h.text('[data-testid=growth-summary]');
  expect(guide).toContain('让第一位街坊进社群');
  expect(guide).not.toContain('招揽街坊');
  expect(h.text('[data-testid=first-join-guide]')).toContain('请他尝一枚整果');
  expect(h.text('[data-testid=first-join-guide]')).toContain('可能答应，也可能不答应');
  h.click('[data-testid=arrival-go]');
  expect(h.app.ui.page).toBe('visit');
  expect(h.root.querySelector('[data-testid=visit-page]')?.getAttribute('data-visit-id')).toBe(ready.visitId);
  h.click('[data-testid=visit-open-gift]');
  expect(h.text('[data-testid=gift-join-note]')).toContain('送果会邀请对方进社群，对方可能答应，也可能不答应。');
  h.click(`[data-testid=visit-gift-btn-${ready.fruitId}]`);
  expect(h.text('[data-testid=gift-join-note]')).toContain('送果会邀请对方进社群');
  h.click('[data-testid=visit-gift-confirm]');
  h.click('[data-testid=dialog-confirm]');
  return { h, ready };
}

describe('#297 街坊入群引导', () => {
  it('无成员的新档只出现首位街坊入群引导；入群后才出现招揽街坊', async () => {
    const { h, ready } = await openGift(true);
    expect(h.text('[data-testid=gift-join-result]')).toBe(`${ready.name}加入了社群`);
    expect(communityHeadcount(h.state())).toBe(1);
    expect(h.text('[data-testid=growth-summary]')).toContain('招揽街坊');
    expect(h.root.querySelector('[data-testid=first-join-guide]')).toBeNull();
  });

  it('赠果后没有入群时写明这次没有加入，招揽街坊引导仍不出现', async () => {
    const { h, ready } = await openGift(false);
    expect(h.text('[data-testid=gift-join-result]')).toBe(`${ready.name}这次没有加入`);
    expect(h.state().customers.byId[h.state().customers.visits[ready.visitId]!.customerId]!.joined).toBeNull();
    expect(h.text('[data-testid=growth-summary]')).toContain('让第一位街坊进社群');
    expect(h.text('[data-testid=growth-summary]')).not.toContain('招揽街坊');
  });

  it('去接待进入当前这位客人的接待页；离开或接待页不能开时不给可点的按钮', async () => {
    const ready = readyToInvite(false);
    const h = await mount({ state: structuredClone(ready.state), config, guide: false });
    const button = h.root.querySelector<HTMLButtonElement>('[data-testid=arrival-go]')!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('data-arg')).toBe(ready.visitId);
    expect(h.text('[data-testid=scene-arrival]')).toBe('街坊来了 · 去接待');
    h.click('[data-testid=arrival-go]');
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=visit-page]')?.getAttribute('data-visit-id')).toBe(ready.visitId);
    expect(h.text('[data-testid=visit-page]')).toContain(ready.name);
    h.click('[data-testid=visit-dismiss]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=arrival-go]')).toBeNull();
    expect(h.root.querySelector('[data-testid=scene-arrival]')).toBeNull();

    const blocked = await mount({ state: structuredClone(ready.state), config, guide: false, locks: null });
    const disabled = blocked.root.querySelector<HTMLButtonElement>('[data-testid=arrival-go]')!;
    expect(disabled.disabled).toBe(true);
    expect(disabled.hasAttribute('data-action')).toBe(false);
    expect(blocked.text('[data-testid=arrival-go-reason]')).toContain('只读');
    expect(blocked.app.ui.page).toBe('scene');
  });
});
