// @vitest-environment happy-dom
// #209 摘要收起/展开、R1 达成后的摘要，以及成长页切换追踪。
import { describe, expect, it } from 'vitest';
import { firstRepairView } from '../src/domain';
import type { GameState } from '../src/domain';
import { sampleConfig } from './helpers';
import { v2Driver } from './first-repair-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();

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

function achieved(): GameState {
  const d = taught();
  d.fund();
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  d.ok({ type: 'TrackGrowthStage', stage: 'R3' });
  d.ok({ type: 'TrackGrowthStage', stage: 'R1' });
  return d.s();
}

describe('#209 成长摘要与成长页', () => {
  it('收起后只留任务旁的进度，再点可以展开', async () => {
    const h = await mount({ state: taught().s(), config, guide: false });
    expect(h.text('[data-testid=growth-summary]')).toContain('开张试卖');
    expect(h.root.querySelectorAll('[data-testid=growth-summary] [data-testid=growth-line]')).toHaveLength(4);
    expect(h.text('[data-testid=growth-intro-dismiss]')).toContain('收起');
    h.click('[data-testid=growth-intro-dismiss]');
    expect(h.state().growth.introDismissed).toBe(true);
    expect(h.root.querySelector('[data-testid=growth-summary]')).toBeNull();
    expect(h.text('[data-testid=growth-chip]')).toContain('开张试卖 0/2');
    h.click('[data-testid=growth-chip]');
    expect(h.text('[data-testid=growth-summary]')).toContain('收起');
    expect(h.root.querySelectorAll('[data-testid=growth-summary] [data-testid=growth-line]')).toHaveLength(4);
    expect(h.state().growth.introDismissed).toBe(true);
  });

  it('R1 达成后摘要只显示已达成和下一阶段，不再展开四项', async () => {
    const h = await mount({ state: achieved(), config, guide: false });
    const summary = h.text('[data-testid=growth-summary]');
    expect(summary).toContain('已达成');
    expect(summary).toContain('下一阶段');
    expect(h.root.querySelector('[data-testid=growth-intro]')).toBeNull();
    expect(h.root.querySelectorAll('[data-testid=growth-summary] [data-testid=growth-line]')).toHaveLength(0);
    expect(h.text('[data-testid=growth-intro-dismiss]')).toContain('收起');
  });

  it('成长页可以把追踪从开张试卖切到招揽街坊', async () => {
    const h = await mount({ state: taught().s(), config, guide: false });
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=growth]');
    expect(h.text('[data-testid=growth-track-R1]')).toContain('追踪中');
    h.click('[data-testid=growth-track-R2]');
    expect(h.text('[data-testid=growth-track-R2]')).toContain('追踪中');
    expect(h.text('[data-testid=growth-track-R1]')).not.toContain('追踪中');
    expect(h.text('[data-stage=R2] h3')).toContain('正在追踪');
    expect(h.state().growth.tracked).toBe('R2');
  });
});
