// #136：新手引导只读状态推进，不替玩家执行命令；这里验证首修→校准→首局的目标切换与跳过。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { resetGuide } from '../src/ui/guide';
import { completed118, fresh118, ready118, repairDriver } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';

function step(h: Awaited<ReturnType<typeof mount>>): string | null {
  return h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-step') ?? null;
}

describe('#136 first-run guide', () => {
  beforeEach(() => resetGuide());

  it('starts at the machine, repairs the available part, then points at the missing-part box', async () => {
    const h = await mount({ state: fresh118(), guide: true });
    expect(step(h)).toBe('open-machine');
    expect(h.text('[data-testid=guide]')).toContain('机台');
    h.click('.scene-quicknav [data-arg=machine]');
    expect(step(h)).toBe('repair-part');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toBe('[data-testid=repair-part-power]');
    h.click('[data-testid=repair-part-power]');
    expect(step(h)).toBe('buy-box');
    expect(h.text('[data-testid=guide]')).toContain('首修箱');
    h.game.close();
  });

  it('points at calibration when the three parts are repaired', async () => {
    const h = await mount({ state: ready118().s(), guide: true });
    openMachine(h);
    expect(step(h)).toBe('calibrate');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toBe('[data-testid=repair-calibrate]');
    h.game.close();
  });

  it('after calibration asks for a real bet instead of handing over a fruit', async () => {
    const h = await mount({ state: completed118().s(), guide: true });
    if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
    openMachine(h);
    expect(step(h)).toBe('bet');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toBe('[data-action="bet-inc"][data-arg="apple"] || [data-action="bet-set"][data-arg="apple"]');
    h.game.close();
  });

  it('after buying the box, off the search page points at the visible current-action banner', async () => {
    const d = repairDriver();
    d.ok({ type: 'BuyFirstRepairBox' });
    const h = await mount({ state: d.s(), guide: true });
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toBe('[data-testid=repair-goal] button');
    expect(h.text('[data-testid=guide]')).toContain('前往当前操作');
    h.game.close();
  });

  it('skip hides the guide for this browser', async () => {
    const h = await mount({ state: fresh118(), guide: true });
    h.click('[data-action=guide-skip]');
    expect(step(h)).toBeNull();
    h.game.close();
  });
});
