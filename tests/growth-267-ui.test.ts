// @vitest-environment happy-dom
// #267 整机面板：升级前、升级后、切换被拒。只读试算和真实点击，不自动扣款。
import { describe, expect, it } from 'vitest';
import { apply, createRng, startSpin } from '../src/domain';
import type { GameState } from '../src/domain';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';

const config = sampleConfig();

function ready(cash: number): GameState {
  const state = newState(config);
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.growth.paidFruitBaseMinor = 4000;
  state.wallet = { ...state.wallet, cash };
  state.ledgerOpeningCash = cash;
  state.ledger = [];
  return state;
}

function levelTwo(): GameState {
  const state = ready(8000);
  const result = apply(state, {
    type: 'UpgradeMachine', txnId: 'ui-up',
    meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
  }, { config });
  if (!result.ok) throw new Error(result.reason);
  return result.state;
}

function step(state: GameState, body: { type: 'SetRuleProfile'; profile: 'classic' | 'mixed' } | { type: 'StartSpin' } | { type: 'CompleteSpin'; spinId: string }): GameState {
  const result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config });
  if (!result.ok) throw new Error(`${body.type} ${result.reason}`);
  return result.state;
}

function trainReady(): GameState {
  let state = step(levelTwo(), { type: 'SetRuleProfile', profile: 'mixed' });
  state = {
    ...state,
    machine: { ...state.machine, credit: { value: { num: 5_000_000, den: 1 } }, bets: { ...state.machine.bets, apple: 1 } },
  };
  for (let seed = 1; seed <= 6000; seed++) {
    const rng = createRng([seed, 267, 9, 1]);
    const drawn = startSpin({ ...state, rng }, config);
    if (drawn.ok && drawn.state.machine.pendingSpin?.luck?.playId === 'train') return { ...state, rng };
  }
  throw new Error('没有火车');
}

function trainDone(): GameState {
  const ready = trainReady();
  const started = step(ready, { type: 'StartSpin' });
  const pending = started.machine.pendingSpin;
  if (pending === null) throw new Error('火车没有待结算');
  return step(started, { type: 'CompleteSpin', spinId: pending.spinId });
}

describe('整机面板 [happy-dom]', () => {
  it('默认收起只留缺口，点开才有说明和升级按钮，也不扣款', async () => {
    const h = await mount({ state: ready(1000), guide: false });
    openMachine(h);
    expect(h.text('[data-testid=machine-level]')).toContain('一级');
    expect(h.text('[data-testid=machine-level]')).toContain('还差');
    const info = h.root.querySelector('[data-testid=machine-info]');
    expect(info?.textContent).toContain('水果机台');
    expect(info?.querySelector('[data-testid=machine-level]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=machine-level]')?.closest('#mc-stock-h, .m35-stock')).toBeNull();
    expect(h.root.querySelector('[data-testid=machine-rule]')).toBeNull();
    expect(h.root.querySelector('[data-testid=upgrade-machine]')).toBeNull();
    h.click('[data-testid=machine-growth-toggle]');
    expect(h.text('[data-testid=machine-upgrade-progress]')).toContain('40');
    expect(h.text('[data-testid=machine-rule]')).toContain('升到二级后可以换到二级档，也可以再换回经典档。');
    expect(h.text('[data-testid=machine-growth]')).not.toMatch(/试跑|候选|candidate/);
    expect(h.root.querySelector('[data-testid=upgrade-machine]')?.textContent).toContain('升到二级');
    expect(h.root.querySelector('[data-testid=rule-profile]')).toBeNull();
    expect(h.state().wallet.cash).toBe(1000);
    expect(h.state().machine.level).toBe(1);
    h.click('[data-testid=machine-growth-toggle]');
    expect(h.root.querySelector('[data-testid=upgrade-machine]')).toBeNull();
  });

  it('升级后收起显示经典档，展开可以换到二级档', async () => {
    const h = await mount({ state: levelTwo(), guide: false });
    openMachine(h);
    expect(h.text('[data-testid=machine-level]')).toContain('二级');
    expect(h.text('[data-testid=machine-level]')).toContain('经典');
    expect(h.root.querySelector('[data-testid=rule-profile]')).toBeNull();
    h.click('[data-testid=machine-growth-toggle]');
    expect(h.text('[data-testid=machine-rule]')).toContain('可以换到二级档。默认仍是经典档。');
    expect(h.text('[data-testid=machine-growth]')).not.toMatch(/试跑|候选|candidate/);
    expect(h.root.querySelector('[data-testid=upgrade-machine]')).toBeNull();
    expect(h.root.querySelector('[data-testid=rule-profile]')?.textContent).toBe('换到二级档');
    expect(h.text('[data-testid=machine-pilot]')).toBe('二级档 m1-luck-baseline-1。项目设定，不是原厂参数。');
  });

  it('超限配装展开后写明期望，原档位和余额不变', async () => {
    const state = withItems(levelTwo(), config, [
      { defId: 'bar_focus', upgrade: { pathId: 'bar_focus', level: 3 }, slot: 'slot_1' },
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_2' },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 1 }, slot: 'slot_3' },
    ]);
    const h = await mount({ state, guide: false });
    openMachine(h);
    const cash = h.state().wallet.cash;
    h.click('[data-testid=machine-growth-toggle]');
    expect(h.text('[data-testid=machine-rule]')).toContain('期望');
    expect(h.text('[data-testid=machine-rule]')).toContain('原档位');
    expect(h.text('[data-testid=machine-rule]')).not.toMatch(/[A-Z][a-z]+[A-Z][A-Za-z]*/);
    expect(h.root.querySelector('[data-testid=rule-profile]')?.textContent).toBe('换到二级档');
    expect(h.text('[data-testid=machine-growth]')).not.toMatch(/试跑|候选|candidate/);
    h.click('[data-testid=rule-profile]');
    expect(h.state().machine.level).toBe(2);
    expect(h.state().machine.ruleProfile).toBe('classic');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.text('[data-testid=machine-level]')).toContain('经典');
  });

  it('开奖中展开换档只说明结束后再换，不显示命令名', async () => {
    const h = await mount({ state: trainReady(), guide: false });
    openMachine(h);
    h.click('[data-testid=spin]');
    expect(h.state().machine.pendingSpin?.luck?.playId).toBe('train');
    h.click('[data-testid=machine-growth-toggle]');
    expect(h.text('[data-testid=machine-rule]')).toContain('开奖中，结束后再换档');
    expect(h.text('[data-testid=machine-growth]')).not.toContain('SetRuleProfile');
    expect(h.root.querySelector('[data-testid=rule-profile]')).toBeNull();
  });

  it('火车结果不写格位编号，未押的灯写成未押', async () => {
    const h = await mount({ state: trainDone(), guide: false });
    openMachine(h);
    const text = h.text('[data-testid=mc-result-luck]');
    expect(text).toContain('二级档 · 火车：');
    expect(text).toContain('火车');
    expect(text).not.toMatch(/第\d+格/);
    expect(text).toMatch(/未押|押中/);
    expect(text).not.toContain('空灯');
    expect(text).not.toMatch(/试跑|候选|candidate/);
    h.click('[data-testid=machine-detail]');
    const detail = h.text('[data-testid=settle-luck]');
    expect(detail).toBe('主停 LUCK · 火车 · 二级档');
    expect(detail).not.toMatch(/试跑|候选|candidate/);
  });

  it('升级和换档提示写成二级档，经典档文字仍在', async () => {
    const h = await mount({ state: ready(8000), guide: false });
    openMachine(h);
    h.click('[data-testid=machine-growth-toggle]');
    h.click('[data-testid=upgrade-machine]');
    const toast = () => h.root.querySelector('.toast-text')?.textContent ?? '';
    expect(toast()).toBe('整机升到二级。仍是经典档，可以换到二级档。');
    expect(h.text('[data-testid=machine-level]')).toContain('经典');
    h.click('[data-action=toast-dismiss]');
    h.click('[data-testid=rule-profile]');
    expect(toast()).toBe('已换到二级档。');
    expect(h.text('[data-testid=machine-level]')).toContain('二级档');
    expect(h.root.querySelector('[data-testid=rule-profile]')?.textContent).toBe('换回经典档');
    h.click('[data-action=toast-dismiss]');
    h.click('[data-testid=rule-profile]');
    expect(toast()).toBe('已换回经典档。');
    expect(h.text('[data-testid=machine-level]')).toContain('经典');
    expect(h.text('[data-testid=machine-growth]')).not.toMatch(/试跑|候选|candidate/);
  });

  it('旧标识的开奖记录按二级档显示，不写试跑', async () => {
    const done = trainDone();
    const last = done.machine.lastSpin;
    if (last === null) throw new Error('没有上局');
    const state: GameState = {
      ...done,
      machine: {
        ...done.machine,
        lastSpin: { ...last, rule: { ...last.rule, ruleVersion: 'm1-growth-systems-candidate-2', pilot: true } },
      },
    };
    const h = await mount({ state, guide: false });
    openMachine(h);
    const text = h.text('[data-testid=mc-result-luck]');
    expect(text.startsWith('二级档 · ')).toBe(true);
    expect(text).not.toMatch(/试跑|候选|candidate/);
    h.click('[data-testid=machine-detail]');
    expect(h.text('[data-testid=settle-luck]')).toBe('主停 LUCK · 火车 · 二级档');
  });
});
