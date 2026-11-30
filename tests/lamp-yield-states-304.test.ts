// @vitest-environment happy-dom
// #304 / #311 返工：灯面数字只有一种口径——按现在的押分、组件和旧尾数，命中这盏灯能得多少（data-yield-kind=preview）。
// 上局实得只在「上局收获」卡、明细和灯的读屏「上局得…」里回看，不再画到灯面上。
// 改押再调回上局原值时，灯面仍是当前押分的命中可得，不会切回上局数。
import { describe, expect, it } from 'vitest';
import { createRng } from '../src/domain';
import type { GameState } from '../src/domain';
import { cellReward } from '../src/ui/reward-preview';
import { newState, sampleConfig, seedNextStop } from './helpers';
import { driver, withItems } from './t4-helpers';
import { fillCredits, mount, openMachine } from './t6-helpers';
import type { Harness } from './t6-helpers';

const config = sampleConfig();
const ORANGE_SMALL = config.machine.cells.find((cell) => cell.id === 'orange_small')!;
const ORANGE_BIGS = config.machine.cells.filter((cell) => cell.symbolId === 'orange' && cell.id !== 'orange_small');
const LEGEND = '灯上数字是按现在押分命中可得，上局所得看上局收获';

function yieldOf(h: Harness, index: number): { text: string; kind: string | null } {
  const el = h.root.querySelector(`.m35-lamp[data-cell-index="${index}"] .m35-lamp-yield`);
  return { text: el?.textContent ?? '', kind: el?.getAttribute('data-yield-kind') ?? null };
}

function labelOf(h: Harness, index: number): string {
  return h.root.querySelector(`.m35-lamp[data-cell-index="${index}"]`)?.getAttribute('aria-label') ?? '';
}

/** 下一局按当前押分的单项所得，口径与灯面的紧凑写法一致（单项只写数量和单位）。 */
function previewText(state: GameState, index: number): string {
  const live = cellReward(config, state, index).live.filter((amount) => amount.qty > 0);
  expect(live).toHaveLength(1);
  return `${live[0]!.qty}${live[0]!.unit}`;
}

/** 从当前状态真的再转一局落到 cellId，返回入库的橘子数，用来核对灯面写的就是命中后真拿到的。 */
function orangeIfHit(state: GameState, cellId: string): number {
  const d = driver(config, seedNextStop(structuredClone(state), config, cellId));
  d.fund();
  d.ok({ type: 'StartSpin' });
  const pending = d.s().machine.pendingSpin!;
  d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
  return d.s().machine.lastSpin!.fruitGrant.orange ?? 0;
}

function expectOnlyPreview(h: Harness): void {
  expect(h.root.querySelectorAll('.m35-lamp-yield.is-settled, .m35-lamp-yield[data-yield-kind=settled]')).toHaveLength(0);
}

describe('#304 灯面写当前押分命中可得，上局实得留在上局收获', () => {
  it('正常入口：押橘子 2 分开转落小橘子，减押、加回原值、加押、清押，中奖格和同图案大橘子灯都写当前命中可得', async () => {
    expect(ORANGE_SMALL.multiplier).toBe(3);
    expect(ORANGE_BIGS.length).toBeGreaterThanOrEqual(2);
    const h = await mount({ config, state: seedNextStop(newState(config), config, 'orange_small') });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=orange]');
    h.click('[data-action=bet-inc][data-arg=orange]');
    expect(h.state().machine.bets.orange).toBe(2);
    fillCredits(h);
    h.click('[data-testid=spin]');
    expect(h.state().machine.pendingSpin).not.toBeNull();
    h.runTimers();
    const spin = h.state().machine.lastSpin!;
    expect(spin.stops[0]).toBe(ORANGE_SMALL.index);
    const got = spin.fruitGrant.orange ?? 0;
    expect(got).toBeGreaterThan(0);
    const pastLabel = `上局得橘子 ${got} 个`;

    // 一、刚入库、押分仍是上局的 2 分：中奖格写的是再押 2 分命中它能得多少，与真转一局的入库数一致。
    const settledState = h.state();
    const atTwo = previewText(settledState, ORANGE_SMALL.index);
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: atTwo, kind: 'preview' });
    expect(atTwo).toBe(`${orangeIfHit(settledState, 'orange_small')}个`);
    for (const cell of ORANGE_BIGS) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(settledState, cell.index), kind: 'preview' });
    expectOnlyPreview(h);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(pastLabel);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('下一局押 2 分得橘子');
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${got} 个`);
    expect(h.text('[data-testid=mc-rewards]')).toContain(LEGEND);

    // 二a、减押到 1 分：中奖格改写押 1 分命中可得。
    h.click('[data-action=bet-dec][data-arg=orange]');
    expect(h.state().machine.bets.orange).toBe(1);
    const down = h.state();
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: previewText(down, ORANGE_SMALL.index), kind: 'preview' });
    expect(yieldOf(h, ORANGE_SMALL.index).text).toBe(`${orangeIfHit(down, 'orange_small')}个`);
    for (const cell of ORANGE_BIGS) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(down, cell.index), kind: 'preview' });
    expectOnlyPreview(h);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(pastLabel);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('下一局押 1 分得橘子');

    // 改押又回原值：押分与上局快照相同，灯面仍是当前命中可得，和第一步一样，不切回上局数。
    h.click('[data-action=bet-inc][data-arg=orange]');
    expect(h.state().machine.bets).toEqual(spin.betSnapshot);
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: atTwo, kind: 'preview' });
    expectOnlyPreview(h);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(pastLabel);
    expect(labelOf(h, ORANGE_SMALL.index)).not.toContain('本局得');

    // 二b、加押到 3 分。
    h.click('[data-action=bet-inc][data-arg=orange]');
    expect(h.state().machine.bets.orange).toBe(3);
    const up = h.state();
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: previewText(up, ORANGE_SMALL.index), kind: 'preview' });
    expect(yieldOf(h, ORANGE_SMALL.index).text).toBe(`${orangeIfHit(up, 'orange_small')}个`);
    for (const cell of ORANGE_BIGS) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(up, cell.index), kind: 'preview' });
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('下一局押 3 分得橘子');

    // 三、清押：灯上没有所得数字，奖表图例收起；上局实得仍在读屏和上局收获。
    h.click('[data-testid=bets-clear]');
    expect(Object.values(h.state().machine.bets).every((bet) => bet === 0)).toBe(true);
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('灯上数字');
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(pastLabel);
    expect(labelOf(h, ORANGE_SMALL.index)).not.toContain('下一局');
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${got} 个`);
    expect(h.state().machine.lastSpin).toEqual(spin);
    h.game.close();
  });

  it('旧尾数：带 0.20 币尾数押 1 分落小橘子得 8 个，入库后尾数变了，灯面改写下一次命中真能拿到的数', async () => {
    const carried = seedNextStop(newState(config), config, 'orange_small');
    carried.inventory.remainders.orange = 20;
    carried.machine.bets.orange = 1;
    const h = await mount({ config, state: carried });
    openMachine(h);
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: '8个', kind: 'preview' });
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    const spin = h.state().machine.lastSpin!;
    expect(spin.stops[0]).toBe(ORANGE_SMALL.index);
    expect(spin.fruitGrant.orange).toBe(8);
    const after = h.state();
    const next = orangeIfHit(after, 'orange_small');
    expect(next).not.toBe(8);
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: `${next}个`, kind: 'preview' });
    expectOnlyPreview(h);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('上局得橘子 8 个');
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(`下一局押 1 分得橘子 ${next} 个`);
    expect(h.text('[data-testid=mc-result-gain]')).toContain('橘子 +8 个');
    expect(h.text('[data-testid=mc-rewards]')).toContain(LEGEND);
    h.game.close();
  });

  it('同图案多灯：混合火车两盏苹果灯中奖得 32，改押再调回押 1，每盏苹果灯写自己单灯命中可得，32 不出现在灯上', async () => {
    const state = newState(config);
    state.machine = {
      ...state.machine,
      level: 2,
      upgradeTxnId: 'train-mixed-304',
      ruleProfile: 'mixed',
      bets: { ...state.machine.bets, apple: 1, papaya: 1 },
    };
    state.growth = { ...state.growth, machineLevelPeak: 2 };
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 500 });
    const ready = d.s();
    ready.rng = createRng([123, 267, 3, 1]);
    const h = await mount({ config, state: ready });
    openMachine(h);
    expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
    const pending = h.state().machine.pendingSpin!;
    expect(pending.rule?.train?.route).toEqual([4, 5, 6]);
    expect(h.game.dispatch({ type: 'CompleteSpin', spinId: pending.spinId }).ok).toBe(true);
    h.app.ui.spin = null;
    h.app.render();
    const spin = h.state().machine.lastSpin!;
    expect(spin.fruitGrant.apple).toBe(32);
    expect(spin.fruitGrant.papaya).toBe(30);
    const appleLamps = config.machine.cells.filter((cell) => cell.symbolId === 'apple');
    expect(appleLamps.map((cell) => cell.index)).toEqual(expect.arrayContaining([4, 5]));

    const check = (label: string) => {
      const now = h.state();
      for (const cell of appleLamps) expect(yieldOf(h, cell.index), `${label} 第 ${cell.index + 1} 格`).toEqual({ text: previewText(now, cell.index), kind: 'preview' });
      expect(yieldOf(h, 6)).toEqual({ text: previewText(now, 6), kind: 'preview' });
      const painted = [...h.root.querySelectorAll('.m35-lamp-yield')].map((el) => el.textContent ?? '');
      expect(painted, label).not.toContain('32个');
      expectOnlyPreview(h);
      expect(labelOf(h, 4)).toContain('上局整局得苹果 32 个');
      expect(labelOf(h, 4)).not.toContain('本局');
      expect(h.text('[data-testid=mc-result-gain]')).toContain('苹果 +32 个');
    };

    check('上局入库');
    expect(yieldOf(h, 4).text).toBe('20个');
    expect(yieldOf(h, 5).text).not.toBe('');
    expect(yieldOf(h, 4).text).not.toBe(yieldOf(h, 5).text);

    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.state().machine.bets.apple).toBe(2);
    check('加押苹果');
    expect(yieldOf(h, 4).text).toBe('40个');

    h.click('[data-action=bet-dec][data-arg=apple]');
    expect(h.state().machine.bets).toEqual(spin.betSnapshot);
    check('调回原值');
    expect(yieldOf(h, 4).text).toBe('20个');

    h.click('[data-testid=bets-clear]');
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(h.text('[data-testid=mc-result-gain]')).toContain('苹果 +32 个');
    h.game.close();
  });

  it('装了组件：积分灯写当前命中可得，改押再调回也不切回上局 21 分；清押后图例收起', async () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    const bell = config.machine.cells.find((item) => item.id === 'bell_big_1')!;
    let state: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } };
    state = seedNextStop(state, config, 'bell_big_1');
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 185 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const h = await mount({ config, state: d.s() });
    openMachine(h);
    const first = previewText(h.state(), bell.index);
    expect(yieldOf(h, bell.index)).toEqual({ text: first, kind: 'preview' });
    expectOnlyPreview(h);
    expect(h.text('[data-testid=mc-rewards]')).toContain(LEGEND);
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('深底');
    expect(labelOf(h, bell.index)).toContain('上局得机台积分 21 分，另有零头 0.05 币存进机台');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');

    h.click('[data-action=bet-inc][data-arg=bell]');
    expect(h.state().machine.bets.bell).toBe(2);
    expect(yieldOf(h, bell.index)).toEqual({ text: previewText(h.state(), bell.index), kind: 'preview' });
    expect(h.text('[data-testid=mc-rewards]')).toContain(LEGEND);

    h.click('[data-action=bet-dec][data-arg=bell]');
    expect(h.state().machine.bets.bell).toBe(1);
    expect(yieldOf(h, bell.index)).toEqual({ text: first, kind: 'preview' });
    expectOnlyPreview(h);

    h.click('[data-testid=bets-clear]');
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('灯上数字');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');
    h.game.close();
  });

  it('没装组件也没开过局：押了分就有图例，灯面写当前命中可得；没押分时不出图例', async () => {
    const h = await mount({ config, state: newState(config) });
    openMachine(h);
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('灯上数字');
    h.click('[data-action=bet-inc][data-arg=orange]');
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: previewText(h.state(), ORANGE_SMALL.index), kind: 'preview' });
    expect(h.text('[data-testid=mc-rewards]')).toContain(LEGEND);
    h.game.close();
  });
});
