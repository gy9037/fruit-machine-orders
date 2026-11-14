// @vitest-environment happy-dom
// #267 整机面板：升级前、升级后、切换被拒。只读试算和真实点击，不自动扣款。
import { describe, expect, it } from 'vitest';
import { apply } from '../src/domain';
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

describe('整机面板 [happy-dom]', () => {
  it('升级前显示缺口和升级按钮，不出现规则档按钮，也不扣款', async () => {
    const h = await mount({ state: ready(1000), guide: false });
    openMachine(h);
    expect(h.text('[data-testid=machine-level]')).toContain('一级');
    expect(h.text('[data-testid=machine-upgrade-progress]')).toContain('40');
    expect(h.text('[data-testid=machine-upgrade-gap]')).toContain('还差');
    expect(h.text('[data-testid=machine-rule]')).toContain('试跑规则档');
    expect(h.root.querySelector('[data-testid=upgrade-machine]')?.textContent).toContain('升到二级');
    expect(h.root.querySelector('[data-testid=rule-profile]')).toBeNull();
    expect(h.state().wallet.cash).toBe(1000);
    expect(h.state().machine.level).toBe(1);
  });

  it('升级后仍是经典档，可以换到试跑规则档', async () => {
    const h = await mount({ state: levelTwo(), guide: false });
    openMachine(h);
    expect(h.text('[data-testid=machine-level]')).toContain('二级');
    expect(h.text('[data-testid=machine-level]')).toContain('经典');
    expect(h.text('[data-testid=machine-upgrade-gap]')).toContain('已经是二级');
    expect(h.text('[data-testid=machine-rule]')).toContain('试跑规则档');
    expect(h.root.querySelector('[data-testid=upgrade-machine]')).toBeNull();
    expect(h.root.querySelector('[data-testid=rule-profile]')?.textContent).toContain('换到试跑规则档');
    expect(h.text('[data-testid=machine-pilot]')).toContain('m1-growth-systems-candidate-2');
  });

  it('超限配装切换被拒时写明期望，原档位和余额不变', async () => {
    const state = withItems(levelTwo(), config, [
      { defId: 'bar_focus', upgrade: { pathId: 'bar_focus', level: 3 }, slot: 'slot_1' },
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_2' },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 1 }, slot: 'slot_3' },
    ]);
    const h = await mount({ state, guide: false });
    openMachine(h);
    const cash = h.state().wallet.cash;
    expect(h.text('[data-testid=machine-rule]')).toContain('期望');
    expect(h.text('[data-testid=machine-rule]')).toContain('原档位');
    expect(h.root.querySelector('[data-testid=rule-profile]')?.textContent).toContain('换到试跑规则档');
    h.click('[data-testid=rule-profile]');
    expect(h.state().machine.level).toBe(2);
    expect(h.state().machine.ruleProfile).toBe('classic');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.text('[data-testid=machine-level]')).toContain('经典');
  });
});
