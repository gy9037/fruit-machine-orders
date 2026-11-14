// #269 第二片：R1 的两种自然行动，以及阶段领奖只发一次。
import { describe, expect, it } from 'vitest';
import { checkInvariants, firstRepairView, GROWTH_PILOT } from '../src/domain';
import { sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { v2Driver } from './first-repair-helpers';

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

function spinOnce(d: ReturnType<typeof taught>) {
  d.fund();
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
}

describe('#269 成长目标', () => {
  it('教学后同一种行动重复做仍是 1/2', () => {
    const d = taught();
    spinOnce(d);
    expect(d.s().growth.r1Spin).not.toBeNull();
    expect([d.s().growth.r1Sale, d.s().growth.r1Visit, d.s().growth.r1Goal].filter((fact) => fact !== null)).toHaveLength(0);
    spinOnce(d);
    expect([d.s().growth.r1Spin, d.s().growth.r1Sale, d.s().growth.r1Visit, d.s().growth.r1Goal].filter((fact) => fact !== null)).toHaveLength(1);
    expect(d.s().growth.stageR1).toBeNull();
  });

  it('两种不同的自然行动是 2/2，阶段记下', () => {
    const d = taught();
    spinOnce(d);
    const extra = d.s().inventory.fruits.apple ?? 0;
    expect(extra).toBeGreaterThan(0);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: extra });
    expect(d.s().growth.r1Spin).not.toBeNull();
    expect(d.s().growth.r1Sale).not.toBeNull();
    expect(d.s().growth.stageR1).not.toBeNull();
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('免费交流加追踪能完成 R1，不花钱也不扣果', () => {
    const d = taught();
    const cash = d.s().wallet.cash;
    const fruits = { ...d.s().inventory.fruits };
    d.ok({ type: 'StartCustomerFlow' });
    while (d.s().customers.activeVisitId === null) d.ok({ type: 'Tick', deltaMs: 1000, online: true });
    const visitId = d.s().customers.activeVisitId!;
    d.ok({ type: 'DiscoverPreference', visitId });
    d.ok({ type: 'TrackGrowthStage', stage: 'R2' });
    expect(d.s().growth.r1Visit).not.toBeNull();
    expect(d.s().growth.r1Goal).not.toBeNull();
    expect(d.s().growth.stageR1).not.toBeNull();
    expect(d.s().wallet.cash).toBe(cash);
    expect(d.s().inventory.fruits).toEqual(fruits);
  });

  it('阶段领奖按合同只发一次：R2 12、R3 18、R4 24，R4 前 30，合计 54', () => {
    expect(GROWTH_PILOT.rewards).toEqual({ R1: 0, R2: 12, R3: 18, R4: 24 });
    expect(GROWTH_PILOT.rewards.R2 + GROWTH_PILOT.rewards.R3).toBe(30);
    expect(GROWTH_PILOT.rewards.R2 + GROWTH_PILOT.rewards.R3 + GROWTH_PILOT.rewards.R4).toBe(54);
    const d = taught();
    spinOnce(d);
    d.ok({ type: 'TrackGrowthStage', stage: 'R2' });
    expect(d.s().growth.stageR1).not.toBeNull();
    const fact = { eventId: 'stage:test', seq: d.s().seq, businessMs: d.s().growth.businessMs };
    d.s().growth.stageR2 = fact;
    d.s().growth.stageR3 = { ...fact, eventId: 'stage:R3' };
    d.s().growth.stageR4 = { ...fact, eventId: 'stage:R4' };
    const start = d.s().wallet.cash;
    const scale = config.currency.moneyScale;
    const paid: number[] = [];
    for (const stage of ['R2', 'R3', 'R4'] as const) {
      const before = d.s().wallet.cash;
      d.ok({ type: 'ClaimGrowthReward', stage });
      paid.push((d.s().wallet.cash - before) / scale);
      expect(d.send({ type: 'ClaimGrowthReward', stage }).ok).toBe(false);
    }
    expect(paid).toEqual([12, 18, 24]);
    expect((d.s().wallet.cash - start) / scale).toBe(54);
    expect(d.s().growth.claimedFamilies).toEqual(['retail-v1:R2', 'retail-v1:R3', 'retail-v1:R4']);
  });

  it('R4 永久完成后花掉钱包，阶段不撤销', () => {
    const d = driver(config, taught().s());
    spinOnce(d);
    d.ok({ type: 'TrackGrowthStage', stage: 'R3' });
    const fact = { eventId: 'stage:R4', seq: d.s().seq, businessMs: 0 };
    d.s().growth.stageR2 = { ...fact, eventId: 'stage:R2' };
    d.s().growth.stageR3 = { ...fact, eventId: 'stage:R3' };
    d.s().growth.stageR4 = fact;
    const marked = d.s().growth.stageR4;
    const apples = d.s().inventory.fruits.apple ?? 0;
    if (apples > 0) d.ok({ type: 'SellFruit', fruitId: 'apple', qty: apples });
    expect(d.s().growth.stageR4).toEqual(marked);
    expect(d.s().growth.stageR1).not.toBeNull();
  });
});
