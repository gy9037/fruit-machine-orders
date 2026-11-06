// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { settle, currentModifiers } from '../src/domain';
import { betRuleBody, settlementDetail } from '../src/ui/views/machine';
import { sampleConfig, newState, seedNextStop } from './helpers';
import { mount, openMachine } from './t6-helpers';
import { driver, withItems } from './t4-helpers';
import { v2Repaired } from './first-repair-helpers';

describe('#186 reward displays use settlement units and sources', () => {
  it('keeps small inner and large outer real multipliers distinct and makes award conversion reachable', async () => {
    const h = await mount(); openMachine(h);
    // #219小图标内部×3常驻；只有大图标外围受开关控制，逐格奖励来源不变。
    expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
    h.click('[data-testid=lamp-multipliers-toggle]');
    for (const cell of h.config.machine.cells.filter(c => c.symbolId !== null)) {
      const lamp = h.root.querySelector(`.mc-board [data-cell-index="${cell.index}"]`)!;
      if (lamp.classList.contains('icon-sm')) {
        expect(lamp.querySelector('.m35-lamp-mult')).toBeNull();
        expect(lamp.querySelector('.m35-lamp-inner-mult')?.textContent).toBe(`×${cell.multiplier}`);
      } else {
        expect(lamp.querySelector('.m35-lamp-mult')?.textContent).toBe(`×${cell.multiplier}`);
        expect(lamp.querySelector('.m35-lamp-inner-mult')).toBeNull();
      }
    }
    const table = h.root.querySelector('[data-testid=mc-rewards]')!;
    expect(table.textContent).toContain('得分倍率');
    expect(table.textContent).toContain('不是水果个数');
    const apple = table.querySelector<HTMLButtonElement>('[data-action=bet-rule][data-arg=apple]')!;
    expect(apple.tagName).toBe('BUTTON'); apple.click();
    expect(h.text()).toContain('1 分注 × 5 = 5 分');
    expect(h.text()).toContain('20 个苹果');
  });

  it.each([false, true])('previews current bet, modifiers and remainder through the same settlement; changed config=%s', async changed => {
    const original = sampleConfig();
    const appleIndex = original.machine.cells.find(c => c.symbolId === 'apple' && c.multiplier === 5)!.index;
    const config = structuredClone(original);
    if (changed) {
      config.machine.cells[appleIndex]!.multiplier = 7;
      config.machine.scoreToFruit.scoreValueMinor = 80;
      config.fruits.find(f => f.id === 'apple')!.priceMinor = 30;
    }
    const state = seedNextStop(withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency_legacy', level: 1 } }]), config, config.machine.cells[appleIndex]!.id);
    state.machine.bets.apple = 2;
    state.inventory.remainders.apple = 20;
    const d = driver(config, state);
    d.fundAndSpin();
    const pending = d.s().machine.pendingSpin!;
    const expected = changed ? 32 : 34;
    expect(pending.fruitGrant.apple).toBe(expected);
    const h = await mount({ config, state });
    const before = h.game.exportSave();
    const html = betRuleBody(h.ctx(), 'apple');
    expect(html).toContain('本轮条件试算');
    expect(html).toContain(`+${expected} 个苹果`);
    expect(html).toContain('含当前组件和旧尾数');
    expect(h.game.exportSave()).toEqual(before);
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(d.s().inventory.fruits.apple).toBe(expected);
    expect(settle(config, state.machine.bets, state.inventory.remainders, appleIndex, currentModifiers(state, config).yield).fruitGrant).toEqual(pending.fruitGrant);
  });

  it('the v2 first spin really settles 1 × 5 into 20 apples and records the teaching source once', async () => {
    const config = sampleConfig(), d = driver(config, v2Repaired());
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 }); d.fundAndSpin();
    const p = d.s().machine.pendingSpin!;
    expect(p.base).toMatchObject([{ symbolId: 'apple', multiplier: 5, bet: 1, rawScore: 5 }]);
    expect(p.valueAfterModifiers.apple).toBe(500); expect(p.fruitGrant.apple).toBe(20);
    d.ok({ type: 'CompleteSpin', spinId: p.spinId });
    const h = await mount({ config, state: d.s() }); openMachine(h);
    h.click('[data-action=machine-detail]');
    expect(h.text('[data-testid=settle-source]')).toContain('教学首抽');
    expect(h.text()).toContain('5 ÷ 0.25 = 20');
    expect(h.text()).toContain('20');
    expect(h.state().inventory.fruits.apple).toBe(20);
  });

  it('keeps special-symbol points separate and shows no reward for an unbet current condition', async () => {
    const h = await mount();
    const before = h.game.exportSave();
    const html = betRuleBody(h.ctx(), 'bar');
    expect(html).toContain('+60 币机台积分');
    expect(html).toContain('本轮押 0 分');
    expect(html).toContain('0 个水果、0 币积分');
    expect(h.game.exportSave()).toEqual(before);
  });

  it('does not reprice an old paid result with the current fruit price', async () => {
    const config = sampleConfig(), d = driver(config, v2Repaired());
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 }); d.fundAndSpin();
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    const h = await mount({ config, state: d.s() });
    const changed = structuredClone(h.ctx());
    changed.config.fruits.find(f => f.id === 'apple')!.priceMinor = 40;
    const text = settlementDetail(changed, d.s(), d.s().machine.lastSpin!);
    expect(text).toContain('5 ÷ 0.25 = 20');
    expect(text).not.toContain('当局单价 0.4');
  });
});
