// @vitest-environment happy-dom
// #304 返工：上局中奖格在加押、减押、清押之后不再报上局入库数。
// 灯面数字只有两种口径：押分与上局快照一致时，中奖灯写上局实得（data-yield-kind=settled）；
// 押分一动，所有灯都写下一局按当前押分的所得（data-yield-kind=preview）。上局实得仍在结果卡。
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

describe('#304 上局实得与下一局押分所得分开显示', () => {
  it('正常入口：押橘子 2 分开转落小橘子，再减押、加回、加押、清押，中奖格和同图案大橘子灯各自对', async () => {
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
    const settledText = `${got}个`;
    const settledLabel = `本局得橘子 ${got} 个`;

    // 一、上局入库：押分仍是上局的 2 分。中奖格写实得，同图案未中的大橘子灯写下一局预览。
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: settledText, kind: 'settled' });
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(settledLabel);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('下一局押 2 分得橘子');
    for (const cell of ORANGE_BIGS) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(h.state(), cell.index), kind: 'preview' });
    expect(h.root.querySelectorAll('.m35-lamp-yield[data-yield-kind=settled]')).toHaveLength(1);
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${got} 个`);

    // 二a、减押到 1 分：中奖格改写下一局押 1 分的预览，不再报上局数；读屏把上局写成「上局得」。
    h.click('[data-action=bet-dec][data-arg=orange]');
    expect(h.state().machine.bets.orange).toBe(1);
    const down = h.state();
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: previewText(down, ORANGE_SMALL.index), kind: 'preview' });
    expect(yieldOf(h, ORANGE_SMALL.index).text).not.toBe(settledText);
    for (const cell of ORANGE_BIGS) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(down, cell.index), kind: 'preview' });
    expect(h.root.querySelectorAll('.m35-lamp-yield[data-yield-kind=settled]')).toHaveLength(0);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(`上局得橘子 ${got} 个`);
    expect(labelOf(h, ORANGE_SMALL.index)).not.toContain('本局得');
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('下一局押 1 分得橘子');
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${got} 个`);

    // 押分加回上局原样：回到「上局入库」口径。
    h.click('[data-action=bet-inc][data-arg=orange]');
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: settledText, kind: 'settled' });
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(settledLabel);

    // 二b、加押到 3 分：中奖格和同图案大橘子灯都按 3 分预览。
    h.click('[data-action=bet-inc][data-arg=orange]');
    expect(h.state().machine.bets.orange).toBe(3);
    const up = h.state();
    expect(yieldOf(h, ORANGE_SMALL.index)).toEqual({ text: previewText(up, ORANGE_SMALL.index), kind: 'preview' });
    expect(yieldOf(h, ORANGE_SMALL.index).text).not.toBe(settledText);
    for (const cell of ORANGE_BIGS) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(up, cell.index), kind: 'preview' });
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(`上局得橘子 ${got} 个`);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain('下一局押 3 分得橘子');

    // 三、清押：灯上没有任何所得数字，读屏只留上局实得，结果卡不变。
    h.click('[data-testid=bets-clear]');
    expect(Object.values(h.state().machine.bets).every((bet) => bet === 0)).toBe(true);
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(labelOf(h, ORANGE_SMALL.index)).toContain(`上局得橘子 ${got} 个`);
    expect(labelOf(h, ORANGE_SMALL.index)).not.toContain('下一局');
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${got} 个`);
    expect(h.state().machine.lastSpin).toEqual(spin);
    h.game.close();
  });

  it('同图案多灯：混合火车两盏苹果灯中奖，加押后两盏各写自己的预览，32 不再出现', async () => {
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
    const grant = h.state().machine.lastSpin!.fruitGrant;
    expect(grant.apple).toBe(32);
    expect(grant.papaya).toBe(30);
    expect(yieldOf(h, 4)).toEqual({ text: '32个', kind: 'settled' });
    expect(yieldOf(h, 5).text).toBe('');
    expect(yieldOf(h, 6)).toEqual({ text: '30个', kind: 'settled' });
    expect(labelOf(h, 4)).toContain('本局整局得');

    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.state().machine.bets.apple).toBe(2);
    const next = h.state();
    const appleLamps = config.machine.cells.filter((cell) => cell.symbolId === 'apple');
    expect(appleLamps.map((cell) => cell.index)).toEqual(expect.arrayContaining([4, 5]));
    for (const cell of appleLamps) expect(yieldOf(h, cell.index)).toEqual({ text: previewText(next, cell.index), kind: 'preview' });
    expect(yieldOf(h, 4).text).not.toBe(yieldOf(h, 5).text);
    expect(yieldOf(h, 6)).toEqual({ text: previewText(next, 6), kind: 'preview' });
    const painted = [...h.root.querySelectorAll('.m35-lamp-yield')].map((el) => el.textContent ?? '');
    expect(painted).not.toContain('32个');
    expect(h.root.querySelectorAll('.m35-lamp-yield[data-yield-kind=settled]')).toHaveLength(0);
    expect(labelOf(h, 4)).toContain('上局整局得');
    expect(labelOf(h, 4)).not.toContain('本局整局得');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('苹果 +32 个');

    h.click('[data-testid=bets-clear]');
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(h.text('[data-testid=mc-result-gain]')).toContain('苹果 +32 个');
    h.game.close();
  });

  it('装了组件：上局入库时奖表注明深底是上局实得；加押后灯上只剩预览，奖表提示不再并存上局数；清押后提示收起', async () => {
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
    expect(yieldOf(h, bell.index)).toEqual({ text: '21分', kind: 'settled' });
    expect(h.text('[data-testid=mc-rewards]')).toContain('装了组件后看灯上的数字');
    expect(h.text('[data-testid=mc-rewards]')).toContain('深底是上局实得');

    h.click('[data-action=bet-inc][data-arg=bell]');
    expect(h.state().machine.bets.bell).toBe(2);
    const next = h.state();
    expect(yieldOf(h, bell.index)).toEqual({ text: previewText(next, bell.index), kind: 'preview' });
    expect(yieldOf(h, bell.index).text).not.toBe('21分');
    expect(h.text('[data-testid=mc-rewards]')).toContain('装了组件后看灯上的数字');
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('上局实得');
    expect(labelOf(h, bell.index)).toContain('上局得机台积分 21 分，另有零头 0.05 币存进机台');

    h.click('[data-testid=bets-clear]');
    expect(h.root.querySelectorAll('.m35-lamp-yield')).toHaveLength(0);
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('看灯上的数字');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');
    h.game.close();
  });
});
