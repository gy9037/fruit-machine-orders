// #269 第二片：R1 的两种自然行动，以及从新档用真实命令做到 R4。
import { describe, expect, it } from 'vitest';
import * as domain from '../src/domain';
import { apply, checkInvariants, createInitialState, firstRepairView, GROWTH_PILOT } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import { checkState } from '../src/persistence/envelope';
// 试跑脚本是无类型的 .mjs，和矩阵共用同一套动作。
// @ts-expect-error 没有对应的声明文件。
import { playDay, teach } from '../scripts/growth-pursue-269.mjs';
import { sampleConfig } from './helpers';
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

  it('从新档只用真实命令做到 R4，领奖 0/12/18/24，花掉钱并卸插件后不撤销', () => {
    expect(GROWTH_PILOT.rewards).toEqual({ R1: 0, R2: 12, R3: 18, R4: 24 });
    const scale = config.currency.moneyScale;
    const start = new Date(2026, 10, 14);
    const dayOf = (offset: number) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    let state = createInitialState({
      sessionId: 'p269-k2',
      seed: [2690021, 1, 12, 4],
      config,
      createdOn: dayOf(0),
    });
    const plan = { focus: 'goals', spins: 12, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 150, sell: 'some', claim: false };
    const paid = { R1: 0, R2: 0, R3: 0, R4: 0 };
    const claimed = { R2: false, R3: false, R4: false };
    let commands = 0;
    let commandsAtR4 = 0;
    const act = (current: GameState, body: { type: string; [key: string]: unknown }) => {
      const command = { ...body, meta: { sessionId: current.sessionId, seq: current.lastCommandSeq + 1 } } as Command;
      const result = apply(current, command, { config, today });
      if (!result.ok) return null;
      const checked = checkState(result.state as unknown as Record<string, unknown>, config, result.state.schemaVersion);
      if (!checked.ok) throw new Error(`${body.type} 提交前校验拒绝：${checked.detail}`);
      commands += 1;
      let next = result.state;
      if (next.growth.stageR4 !== null && commandsAtR4 === 0) commandsAtR4 = commands;
      if (body.type !== 'ClaimGrowthReward') {
        for (const stage of ['R2', 'R3', 'R4'] as const) {
          if (next.growth[`stage${stage}`] === null || claimed[stage]) continue;
          const before = next.wallet.cash;
          const reward = apply(next, { type: 'ClaimGrowthReward', stage, meta: { sessionId: next.sessionId, seq: next.lastCommandSeq + 1 } }, { config, today });
          if (!reward.ok) throw new Error(`${stage} 领奖失败：${reward.reason} ${reward.detail ?? ''}`);
          const readable = checkState(reward.state as unknown as Record<string, unknown>, config, reward.state.schemaVersion);
          if (!readable.ok) throw new Error(readable.detail ?? '领奖后不可读');
          commands += 1;
          paid[stage] = (reward.state.wallet.cash - before) / scale;
          const again = apply(reward.state, { type: 'ClaimGrowthReward', stage, meta: { sessionId: reward.state.sessionId, seq: reward.state.lastCommandSeq + 1 } }, { config, today });
          expect(again.ok).toBe(false);
          claimed[stage] = true;
          next = reward.state;
        }
      }
      return next;
    };
    let today = dayOf(0);
    state = teach(domain, state, config, today, act);
    for (let index = 0; index < 21 && state.growth.stageR4 === null; index += 1) {
      today = dayOf(index);
      state = playDay(domain, state, config, today, plan, act);
    }
    expect(state.growth.stageR4, `21 日内没有永久完成，停在 ${state.growth.stageR3 ? 'R3' : state.growth.stageR2 ? 'R2' : 'R1'}`).not.toBeNull();
    expect(paid).toEqual({ R1: 0, R2: 12, R3: 18, R4: 24 });
    expect(paid.R2 + paid.R3).toBe(30);
    expect(paid.R2 + paid.R3 + paid.R4).toBe(54);
    expect(state.growth.claimedFamilies).toEqual(['retail-v1:R2', 'retail-v1:R3', 'retail-v1:R4']);
    const marked = state.growth.stageR4;
    const businessMs = state.growth.businessMs;
    const installed = Object.entries(state.machine.slots).find(([, id]) => id !== null);
    expect(installed).toBeDefined();
    const removed = act(state, { type: 'UninstallComponent', slotId: installed![0] });
    expect(removed).not.toBeNull();
    const cash = removed!.wallet.cash;
    const bought = act(removed!, { type: 'BuyBox', boxTypeId: 'workshop' });
    expect(bought).not.toBeNull();
    expect(bought!.wallet.cash).toBeLessThan(cash);
    expect(cash - bought!.wallet.cash).toBe(3_000);
    expect(bought!.growth.stageR4).toEqual(marked);
    expect(bought!.growth.stageR1).not.toBeNull();
    expect(checkInvariants(bought!, config)).toEqual([]);
    expect(commandsAtR4).toBe(5274);
    expect(businessMs).toBe(4_077_000);
  });
});
