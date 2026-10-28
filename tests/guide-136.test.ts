// #141 R5A：剧情后直入“修理机器”单配件教程；引导只读状态，不替玩家执行命令。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { resetGuide } from '../src/ui/guide';
import { tutorialFacts, tutorialSpin } from '../src/domain';
import { freshV2 } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';

function step(h: Awaited<ReturnType<typeof mount>>): string | null {
  return h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-step') ?? null;
}
function kicker(h: Awaited<ReturnType<typeof mount>>): string {
  return h.text('[data-testid=guide] .guide-kicker');
}
function target(h: Awaited<ReturnType<typeof mount>>): string | null {
  return h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-target') ?? null;
}

describe('#141 修理机器 first-run guide', () => {
  beforeEach(() => resetGuide());

  it('0/3 opens the real workshop; returning from the shop keeps 1/3 instead of resetting', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    expect(step(h)).toBe('open-machine');
    expect(kicker(h)).toContain('修理机器 · 0/3');
    h.click('[data-testid=quick-machine]');
    expect(step(h)).toBe('open-workshop');
    expect(target(h)).toBe('[data-testid=machine-workshop]');
    h.click('[data-action=nav][data-arg=workshop]');
    expect(step(h)).toBe('go-shop');
    expect(kicker(h)).toContain('修理机器 · 1/3');
    expect(h.text('[data-testid=guide]')).toContain('配件箱');
    h.click('[data-testid=repair-go-shop]');
    expect(step(h)).toBe('go-boxes');
    h.click('[data-action=nav][data-arg=scene]');
    expect(step(h)).toBe('go-shop');
    expect(kicker(h)).toContain('修理机器 · 1/3');
    h.game.close();
  });

  it('walks 1/3 buy+search → 2/3 repair → 3/3 real coin/bet/spin 20 apples → 4/4 sell 20', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    openMachine(h);
    h.click('[data-action=nav][data-arg=workshop]');
    h.click('[data-testid=repair-go-shop]');
    h.click('[data-testid=shop-browse]');
    expect(step(h)).toBe('buy-box');
    expect(kicker(h)).toContain('修理机器 · 1/3');
    h.click('[data-testid=repair-box]');
    expect(h.text('[data-testid=dialog]')).toContain('供电配件');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(6800);
    while (h.state().boxes !== null) h.advance(1000);
    expect(h.text('[data-testid=box-done]')).toContain('封闭式开关电源');
    expect(step(h)).toBe('go-workshop');
    expect(kicker(h)).toContain('修理机器 · 2/3');
    h.click('[data-action=nav][data-arg=workshop]');
    h.click('[data-testid=hs-workshop]');
    expect(step(h)).toBe('repair-part');
    expect(target(h)).toBe('[data-testid=repair-part-power]');
    h.click('[data-testid=repair-part-power]');
    expect(h.state().firstRepair.mode).toBe('required');
    const f = h.state().firstRepair;
    if (f.mode !== 'required' || f.version !== 2) throw new Error('required');
    expect(f.parts.power.holding.status).toBe('consumed');
    expect(kicker(h)).toContain('修理机器 · 3/3');
    h.click('[data-action=nav][data-arg=scene]');
    h.click('[data-testid=quick-machine]');
    expect(step(h)).toBe('insert');
    expect(kicker(h)).toContain('修理机器 · 3/3');
    h.click('[data-testid=machine-coin-slot]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.credit!.value).toEqual({ num: 100, den: 1 });
    expect(step(h)).toBe('bet');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(step(h)).toBe('spin');
    const rng = structuredClone(h.state().rng);
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(h.state().rng).toEqual(rng);
    expect(tutorialFacts(h.state())).toMatchObject({ paid: true, completed: false, fruitLanded: true, grantQty: 20 });
    expect(tutorialSpin(h.state())?.complete).not.toBeNull();
    expect(step(h)).toBe('go-inventory');
    expect(kicker(h)).toContain('第一笔生意 · 4/4');
    h.click('[data-testid=hs-warehouse]');
    expect(step(h)).toBe('pick-apples');
    h.click('[data-testid=inv-fruit-apple]');
    expect(h.text('[data-testid=inv-qty]')).toBe('20');
    expect(step(h)).toBe('sell-apples');
    h.click('[data-action=sell-fruit][data-arg=apple]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.fruits.apple).toBe(0);
    expect(h.state().wallet.cash).toBe(7200);
    expect(tutorialFacts(h.state()).completed).toBe(true);
    expect(step(h)).toBeNull();
    h.game.close();
  });

  it('skip sits outside the card in the top-right and never executes a command', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    const skip = h.root.querySelector<HTMLElement>('[data-action=guide-skip]')!;
    expect(skip).not.toBeNull();
    expect(skip.closest('[data-guide-card]')).toBeNull();
    expect(skip.parentElement?.getAttribute('data-testid')).toBe('guide');
    const before = h.state().wallet.cash;
    h.click('[data-action=guide-skip]');
    expect(step(h)).toBeNull();
    expect(h.state().wallet.cash).toBe(before);
    expect(h.state().boxes).toBeNull();
    h.game.close();
  });

  it('old v1 save is readable but does not show the new guide', async () => {
    const v1 = await import('./first-repair-helpers');
    const h = await mount({ state: v1.fresh118(), guide: true });
    expect(step(h)).toBeNull();
    openMachine(h);
    expect(h.text('[data-testid=first-repair]')).toContain('三部位开台准备');
    h.game.close();
  });
});
