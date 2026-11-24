// @vitest-environment happy-dom
// #297 复核：中奖高亮只跟着已经揭晓的灯位。跑灯、停灯和结算仍走现有计时器，测试只逐帧读 is-win。
import { describe, expect, it } from 'vitest';
import { createRng } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { newState, sampleConfig, seedNextStop } from './helpers';
import { driver } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';
import type { Harness } from './t6-helpers';

const config = sampleConfig();

function winIndexes(h: Harness): number[] {
  return [...h.root.querySelectorAll('.m35-lamp.is-win')]
    .map((el) => Number(el.getAttribute('data-cell-index')))
    .sort((a, b) => a - b);
}

function step(h: Harness): void {
  const job = h.queue.shift();
  if (job === undefined) throw new Error('跑灯计时器用完了');
  job();
}

/** 把开奖前已经排队的提示计时器走完，避免和这一局的跑灯帧混在一起。 */
async function shown(state: GameState, cfg: GameConfig = config): Promise<Harness> {
  const h = await mount({ config: cfg, state });
  openMachine(h);
  h.runTimers();
  expect(h.app.ui.spin).toBeNull();
  expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
  expect(h.app.ui.spin?.phase).toBe('run');
  return h;
}

/** 跑灯阶段每一步都不该亮。最后一跳已经停在落点上，但阶段仍是 run，高亮要等 land。 */
function runFrames(h: Harness): { cell: number; wins: number[] }[] {
  const frames: { cell: number; wins: number[] }[] = [];
  while (h.app.ui.spin?.phase === 'run') {
    frames.push({ cell: h.app.ui.spin.cell, wins: winIndexes(h) });
    step(h);
  }
  return frames;
}

function untilSettled(h: Harness): void {
  for (let i = 0; i < 12 && h.state().machine.pendingSpin !== null; i++) step(h);
  expect(h.state().machine.pendingSpin).toBeNull();
}

function untilSpinCleared(h: Harness): void {
  for (let i = 0; i < 8 && h.app.ui.spin !== null; i++) step(h);
  expect(h.app.ui.spin).toBeNull();
}

/** 只改测试副本：主停和送灯落点固定，用来复现一局经典送灯。 */
function forcedLuck(main: number, lamps: readonly number[], count = lamps.length): GameConfig {
  const cfg = structuredClone(config);
  cfg.machine.stopWeights.weights = cfg.machine.cells.map((cell) => (cell.index === main ? 1 : 0));
  const luck = cfg.machine.luck!;
  luck.giftCounts = [{ lamps: count, weight: 1 }];
  luck.giftWeights[luck.profileId] = cfg.machine.cells.map((cell) => (lamps.includes(cell.index) ? 2 : 0));
  return cfg;
}

describe('#297 中奖高亮跟着已经揭晓的灯位', () => {
  it('普通主停：跑灯不亮，停在主停格的那一帧起亮，结算后还在', async () => {
    const apple = config.machine.cells.find((cell) => cell.id === 'apple_big_1')!;
    const state = seedNextStop(newState(config), config, apple.id);
    state.machine.bets.apple = 1;
    const d = driver(config, state);
    d.fund();
    const h = await shown(d.s());
    const pending = h.state().machine.pendingSpin!;
    expect(pending.stops[0]).toBe(apple.index);
    expect(pending.luck).toBeNull();

    const running = runFrames(h);
    expect(running.length).toBeGreaterThanOrEqual(3);
    expect(running.every((frame) => frame.wins.length === 0)).toBe(true);
    expect(running.at(-1)?.cell).toBe(apple.index);
    expect(h.app.ui.spin?.phase).toBe('land');
    expect(winIndexes(h)).toEqual([apple.index]);

    untilSettled(h);
    expect(winIndexes(h)).toEqual([apple.index]);
    untilSpinCleared(h);
    expect(winIndexes(h)).toEqual([apple.index]);
    h.game.close();
  });

  it('经典送灯：灯还没画出来时不亮，出现后只亮押中的，被吃和空灯不亮', async () => {
    // 现有动画没有逐盏送灯的游标：停在 LUCK 时 gifts 仍是空的，入库那一帧才把全部送灯放进 gifts。
    // 高亮跟着这一下出现；若要中途逐盏亮，动画得先记下已经送出的盏数。
    const cfg = forcedLuck(9, [4, 11, 21], 3);
    const state = newState(cfg);
    state.machine.bets.apple = 1;
    const d = driver(cfg, state);
    d.fund();
    const h = await shown(d.s(), cfg);
    const pending = h.state().machine.pendingSpin!;
    expect(pending.stops[0]).toBe(9);
    expect(pending.luck?.playId).toBe('gift3');
    const payouts = pending.luck!.lamps.filter((lamp) => lamp.result === 'payout').map((lamp) => lamp.cellIndex).sort((a, b) => a - b);
    const eaten = pending.luck!.lamps.filter((lamp) => lamp.result === 'eaten').map((lamp) => lamp.cellIndex);
    const empty = pending.luck!.lamps.filter((lamp) => lamp.result === 'empty').map((lamp) => lamp.cellIndex);
    expect(payouts).toEqual([4]);
    expect(eaten).toEqual([21]);
    expect(empty).toEqual([11]);

    const running = runFrames(h);
    expect(running.length).toBeGreaterThanOrEqual(3);
    expect(running.every((frame) => frame.wins.length === 0)).toBe(true);
    expect(h.app.ui.spin?.phase).toBe('land');
    expect(h.root.querySelector('[data-gift]')).toBeNull();
    expect(winIndexes(h)).toEqual([]);

    untilSettled(h);
    expect(h.root.querySelector('.m35-lamp[data-cell-index="4"]')?.getAttribute('data-gift')).toBe('payout');
    expect(h.root.querySelector('.m35-lamp[data-cell-index="11"]')?.getAttribute('data-gift')).toBe('empty');
    expect(h.root.querySelector('.m35-lamp[data-cell-index="21"]')?.getAttribute('data-gift')).toBe('eaten');
    expect(winIndexes(h)).toEqual([4]);
    untilSpinCleared(h);
    expect(winIndexes(h)).toEqual([4]);
    h.game.close();
  });

  it('火车：停在 LUCK 时不含后续格，逐格只亮已走过且押中的，结算后保留', async () => {
    const state = newState(config);
    state.machine = {
      ...state.machine,
      level: 2,
      upgradeTxnId: 'win-297-train',
      ruleProfile: 'mixed',
      bets: { ...state.machine.bets, apple: 1 },
    };
    state.growth = { ...state.growth, machineLevelPeak: 2 };
    const d = driver(config, state);
    d.fund();
    const ready = d.s();
    ready.rng = createRng([123, 267, 3, 1]);
    const h = await shown(ready);
    const pending = h.state().machine.pendingSpin!;
    expect(pending.stops[0]).toBe(9);
    expect(pending.rule?.train?.route).toEqual([4, 5, 6]);
    const payout = new Set(pending.luck!.lamps.filter((lamp) => lamp.result === 'payout').map((lamp) => lamp.cellIndex));
    expect([...payout].sort((a, b) => a - b)).toEqual([4, 5]);
    expect(pending.luck!.lamps.find((lamp) => lamp.cellIndex === 6)?.result).toBe('empty');

    const running = runFrames(h);
    expect(running.length).toBeGreaterThanOrEqual(3);
    expect(running.every((frame) => frame.wins.length === 0)).toBe(true);
    expect(running.at(-1)?.cell).toBe(9);
    expect(h.app.ui.spin?.phase).toBe('land');
    expect(h.app.ui.spin?.trainLit).toBeUndefined();
    expect(winIndexes(h)).toEqual([]);

    const walked: number[][] = [];
    for (let i = 0; i < 8 && h.state().machine.pendingSpin !== null; i++) {
      step(h);
      if (h.state().machine.pendingSpin === null || h.app.ui.spin?.phase !== 'train') continue;
      const lit = h.app.ui.spin.trainLit ?? [];
      const got = winIndexes(h);
      expect(got).toEqual(lit.filter((cell) => payout.has(cell)));
      expect(lit).toEqual([4, 5, 6].slice(0, lit.length));
      for (const cell of [4, 5, 6].slice(lit.length)) expect(got).not.toContain(cell);
      const prev = walked.at(-1);
      if (prev !== undefined) {
        expect(got).toEqual(expect.arrayContaining(prev));
        expect(got.length).toBeGreaterThanOrEqual(prev.length);
      }
      walked.push(got);
    }
    expect(walked).toEqual([[4], [4, 5], [4, 5]]);
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(winIndexes(h)).toEqual([4, 5]);
    expect(h.root.querySelector('.m35-lamp[data-cell-index="6"]')?.classList.contains('is-win')).toBe(false);
    untilSpinCleared(h);
    expect(winIndexes(h)).toEqual([4, 5]);
    h.game.close();
  });
});
