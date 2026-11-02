// #141 R5A：剧情后直入“修理机器”单配件教程；引导只高亮真实设备/控件，不替玩家执行命令。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { GUIDE_TARGETS, resetGuide } from '../src/ui/guide';
import { tutorialFacts, tutorialSpin } from '../src/domain';
import { freshV2 } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';

type H = Awaited<ReturnType<typeof mount>>;
const step = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-step') ?? null;
const kicker = (h: H) => h.text('[data-testid=guide] .guide-kicker');
const target = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-target') ?? '';
/** 目标按 ` || ` 回退；至少命中一个真实控件。 */
function expectTarget(h: H): void {
  const hits = target(h).split(' || ').flatMap((sel) => [...h.root.querySelectorAll(sel)]);
  expect(hits.length).toBeGreaterThan(0);
}
/** 引导层除右上跳过外不得有 data-action；卡片内没有任何动作。 */
function expectNoGuideAction(h: H): void {
  const layer = h.root.querySelector<HTMLElement>('[data-testid=guide]')!;
  expect([...layer.querySelectorAll('[data-action]')].map((el) => el.getAttribute('data-action'))).toEqual(['guide-skip']);
  expect(layer.querySelector('[data-guide-card] [data-action]')).toBeNull();
}

describe('#141 修理机器 first-run guide', () => {
  beforeEach(() => resetGuide());

  it('0/3 highlights real workshop; 1/3 walks real 返回店铺→出门→杂货铺→淘货 and keeps 1/3 after returning', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    expect(step(h)).toBe('open-machine');
    expect(kicker(h)).toContain('修理机器 · 0/3');
    expectTarget(h);
    expectNoGuideAction(h);
    h.click('[data-testid=quick-machine]');
    expect(step(h)).toBe('open-workshop');
    expect(target(h)).toBe('[data-testid=repair-go-workshop] || [data-testid=machine-workshop] || [data-testid=quick-workshop] || [data-action="nav"][data-arg="workshop"]');
    expect(h.root.querySelector('[data-testid=repair-go-workshop]')).not.toBeNull();
    expectTarget(h);
    h.click('[data-testid=repair-go-workshop]');
    expect(step(h)).toBe('open-workshop');
    expect(kicker(h)).toContain('修理机器 · 0/3');
    expect(target(h)).toBe('.ws-nav-back');
    expect(h.text('[data-testid=guide]')).toContain('供电配件');
    expectNoGuideAction(h);
    // 下一阶段 guide Agent 会把旧马达接进引导；本阶段测试按真实首修顺序手动装好再离开。
    h.click('[data-testid=repair-part-drive]');
    h.click('.ws-nav-back');
    expect(step(h)).toBe('go-shop');
    expect(kicker(h)).toContain('修理机器 · 1/3');
    expect(target(h)).toBe('[data-testid=hs-door] || [data-testid=quick-door]');
    (h.root.querySelector<HTMLElement>('[data-testid=hs-door]') ?? h.root.querySelector<HTMLElement>('[data-testid=quick-door]'))!.click();
    h.click('[data-testid=door-destination-shop]');
    expect(step(h)).toBe('go-boxes');
    expect(target(h)).toBe('[data-testid=shop-browse]');
    h.click('[data-testid=shop-browse]');
    expect(step(h)).toBe('buy-box');
    expect(target(h)).toBe(GUIDE_TARGETS.box);
    // 教程未买箱时三只普通箱的按钮不再显示“购买并搜箱”；只剩配件箱一个“购买”真实按钮。
    expect([...h.root.querySelectorAll('.shop-stage button')].filter((b) => (b.textContent ?? '').trim() === '购买')).toHaveLength(1);
    h.click('[data-action=nav][data-arg=scene]');
    expect(step(h)).toBe('go-shop');
    expect(kicker(h)).toContain('修理机器 · 1/3');
    h.game.close();
  });

  it('walks 1/3 buy+search → 2/3 real repair → 3/3 real coin/bet/spin 20 apples → 4/4 real sell 20', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    openMachine(h);
    h.click('[data-testid=repair-go-workshop]');
    h.click('[data-testid=repair-part-drive]');
    h.click('.ws-nav-back');
    (h.root.querySelector<HTMLElement>('[data-testid=hs-door]') ?? h.root.querySelector<HTMLElement>('[data-testid=quick-door]'))!.click();
    h.click('[data-testid=door-destination-shop]');
    h.click('[data-testid=shop-browse]');
    expect(step(h)).toBe('buy-box');
    expect(kicker(h)).toContain('修理机器 · 1/3');
    h.click('[data-testid=repair-box]');
    expect(h.text('[data-testid=dialog]')).toContain('供电配件');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(6800);
    h.click('[data-testid=shop-continue-search]');
    while (h.state().boxes !== null) h.advance(1000);
    expect(h.text('[data-testid=box-done]')).toContain('封闭式开关电源');
    expect(step(h)).toBe('go-workshop');
    expect(kicker(h)).toContain('修理机器 · 2/3');
    expectTarget(h);
    h.click('[data-action=nav][data-arg=workshop]');
    expect(step(h)).toBe('repair-part');
    expect(target(h)).toBe('[data-testid=repair-part-power]');
    // 夹板主按钮位不再复制同一个修理命中区；页内真实控件只有一处。
    expect(h.root.querySelectorAll('[data-testid=repair-part-power]')).toHaveLength(1);
    expectNoGuideAction(h);
    h.click('[data-testid=repair-part-power]');
    expect(h.state().firstRepair.mode).toBe('required');
    const f = h.state().firstRepair;
    if (f.mode !== 'required' || f.version !== 2) throw new Error('required');
    expect(f.parts.power.holding.status).toBe('consumed');
    expect(kicker(h)).toContain('修理机器 · 3/3');
    expect(target(h)).toBe('.ws-nav-back');
    h.click('.ws-nav-back');
    h.click('[data-testid=quick-machine]');
    expect(step(h)).toBe('insert');
    expect(target(h)).toMatch(/machine-coin-slot/);
    expectTarget(h);
    h.click('[data-testid=machine-coin-slot]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.credit!.value).toEqual({ num: 100, den: 1 });
    expect(step(h)).toBe('bet');
    expect(target(h)).toContain('[data-action="bet-inc"][data-arg="apple"]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(step(h)).toBe('spin');
    expect(target(h)).toBe('[data-testid=spin]');
    const rng = structuredClone(h.state().rng);
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(h.state().rng).toEqual(rng);
    expect(tutorialFacts(h.state())).toMatchObject({ paid: true, completed: false, fruitLanded: true, grantQty: 20 });
    expect(tutorialSpin(h.state())?.complete).not.toBeNull();
    expect(step(h)).toBe('go-inventory');
    expect(kicker(h)).toContain('第一笔生意 · 4/4');
    expect(target(h)).toContain('[data-testid=repair-go-inventory]');
    expect(h.root.querySelector('[data-testid=repair-go-inventory]')).not.toBeNull();
    h.click('[data-testid=repair-go-inventory]');
    expect(step(h)).toBe('pick-apples');
    expect(target(h)).toBe('[data-testid=inv-fruit-apple]');
    h.click('[data-testid=inv-fruit-apple]');
    expect(h.text('[data-testid=inv-qty]')).toBe('20');
    expect(step(h)).toBe('sell-apples');
    expect(target(h)).toBe('[data-action="sell-fruit"][data-arg="apple"]');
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
    expectNoGuideAction(h);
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
