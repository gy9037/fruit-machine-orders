// #141 R5A / #147 新手引导返工：phase 驱动、启动失败铺垫、常驻改装入口、老板介绍、教学箱与搜箱总结。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { GUIDE_TARGETS, resetGuide } from '../src/ui/guide';
import { tutorialFacts, tutorialPhase, tutorialSpin } from '../src/domain';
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
/** 引导层只允许引导自己的动作；不得出现经营命令。 */
function expectGuideActionsOnly(h: H): void {
  const layer = h.root.querySelector<HTMLElement>('[data-testid=guide]')!;
  const allowed = new Set(['guide-skip', 'guide-next', 'guide-try-start', 'music-play']);
  const actions = [...layer.querySelectorAll('[data-action]')].map((el) => el.getAttribute('data-action')!);
  expect(actions.every((action) => allowed.has(action))).toBe(true);
  const card = layer.querySelector('[data-guide-card]')!;
  expect([...card.querySelectorAll('[data-action]')].map((el) => el.getAttribute('data-action'))).toEqual(
    card.querySelector('[data-action=guide-next]') === null ? [] : ['guide-next'],
  );
}

function openShopFromScene(h: H): void {
  (h.root.querySelector<HTMLElement>('[data-testid=hs-door]') ?? h.root.querySelector<HTMLElement>('[data-testid=quick-door]'))!.click();
  h.click('[data-testid=door-destination-shop]');
}

function firstRepairToWorkshop(h: H): void {
  openMachine(h);
  expect(step(h)).toBe('machine-start-try');
  h.click('[data-action=guide-try-start]');
  expect(step(h)).toBe('repair-go-workshop');
  h.click('[data-testid=repair-go-workshop]');
  expect(step(h)).toBe('install-drive');
  h.click('[data-testid=repair-part-drive]');
  expect(step(h)).toBe('workshop-needs-power');
}

describe('#147 修理机器 first-run guide（phase 驱动）', () => {
  beforeEach(() => resetGuide());

  it('启动失败 → 常驻改装入口 → 先装旧马达 → 供电缺件 → 门光 → 老板三步 → 淘货', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    expect(step(h)).toBe('open-machine');
    expect(kicker(h)).toContain('修理机器 · 运转');
    expect(target(h)).toBe(GUIDE_TARGETS.machine);
    expectTarget(h);
    expectGuideActionsOnly(h);
    const cash = h.state().wallet.cash;
    h.click('[data-testid=quick-machine]');
    expect(step(h)).toBe('machine-start-try');
    expect(target(h)).toBe('[data-testid=spin]');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-kind')).toBe('machine');
    expect(h.root.querySelector('[data-action=guide-try-start]')).not.toBeNull();
    // 点击前不显示禁用原因，也不提前说“启动不了”。
    expect(h.text('[data-testid=guide] .guide-reason')).toBe('');
    expect(h.text('[data-testid=guide]')).not.toContain('启动不了');
    expect(h.text('[data-testid=guide]')).not.toContain('还没通电');
    expect(h.text('[data-testid=mc-deck-status]')).toBe('按一下启动，看看能不能开起来');
    expect(h.text('[data-testid=mc-deck-status]')).not.toContain('请先完成修理任务');
    // 透明命中区只记录“试过”，不提交 StartSpin、不扣款、不产生 pending。
    h.click('[data-action=guide-try-start]');
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().machine.credit?.value.num ?? 0).toBe(0);
    expect(h.text('.toast')).toContain('缺供电配件');
    expect(step(h)).toBe('repair-go-workshop');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-kind')).toBe('workshop');
    expect(target(h)).toContain('[data-testid=repair-go-workshop]');
    expect(h.text('[data-testid=repair-go-workshop]')).toBe('改装工作台 ›');
    expect(h.text('[data-testid=guide]')).toContain('以后修机器');
    h.click('[data-testid=repair-go-workshop]');
    expect(step(h)).toBe('install-drive');
    expect(h.text('.toast')).not.toContain('机器还缺供电配件');
    expect(target(h)).toBe('[data-testid=repair-part-drive]');
    expect(h.text('[data-testid=guide]')).toContain('旧马达');
    expect(h.text('[data-testid=guide]')).not.toContain('供电');
    // 先装旧马达，供电行只显示“待检查”，不提前出现缺件红字。
    expect(h.text('[data-testid=repair-row-power]')).toContain('待检查');
    expect(h.text('[data-testid=repair-row-power]')).not.toContain('缺供电配件');
    expect(h.root.querySelector('[data-testid=repair-part-power]')).toBeNull();
    expect(h.root.querySelectorAll('[data-testid=drawer-close]')).toHaveLength(1);
    h.click('[data-testid=repair-part-drive]');
    expect(tutorialPhase(h.state())).toBe('buy-box');
    expect(step(h)).toBe('workshop-needs-power');
    expect(target(h)).toBe(GUIDE_TARGETS.powerRow);
    expect(h.text('[data-testid=repair-row-power]')).toContain('旧货箱尚未购买');
    const power = h.root.querySelector<HTMLButtonElement>('[data-testid=repair-part-power]')!;
    expect(power.disabled).toBe(true);
    expect(power.title).toContain('供电还缺一件');
    expect(h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-state')).toBe('disabled');
    expect(h.text('[data-testid=guide] .guide-reason')).toContain('供电还缺一件');
    expect(h.root.querySelectorAll('[data-testid=drawer-close]')).toHaveLength(1);
    h.click('.ws-nav-back');
    expect(step(h)).toBe('go-shop');
    expect(target(h)).toBe(GUIDE_TARGETS.door);
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-kind')).toBe('door');
    openShopFromScene(h);
    expect(step(h)).toBe('shop-intro-1');
    expect(target(h)).toBe('[data-testid=shop-browse]');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-keep')).toContain('.shop-entry');
    expect(h.text('[data-testid=guide-speaker]')).toContain('老板');
    expect(h.text('[data-testid=shop-boss-line]')).toContain('淘货');
    expect(kicker(h)).toContain('老板介绍 · 1/3');
    expect(h.root.querySelector('[data-testid=guide-next]')).not.toBeNull();
    h.click('[data-testid=guide-next]');
    expect(step(h)).toBe('shop-intro-2');
    expect(target(h)).toBe('[data-testid=shop-buyback]');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-keep')).toContain('.shop-entry');
    expect(h.text('[data-testid=shop-boss-line]')).toContain('周期收购');
    expect(h.text('[data-testid=guide]')).toContain('周期收购');
    h.click('[data-testid=guide-next]');
    expect(step(h)).toBe('shop-intro-3');
    expect(target(h)).toBe('[data-testid=shop-lowprice]');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-keep')).toContain('.shop-entry');
    expect(h.text('[data-testid=shop-boss-line]')).toContain('低价兜售');
    expect(h.text('[data-testid=guide]')).toContain('60%');
    h.click('[data-testid=guide-next]');
    expect(step(h)).toBe('go-boxes');
    expect(target(h)).toBe('[data-testid=shop-browse]');
    expect(h.text('[data-testid=shop-boss-line]')).toContain('介绍完了');
    expect(h.root.querySelector('[data-testid=guide-next]')).toBeNull();
    // 最后一步介绍后焦点落到真实“淘货”，不再落到“跳过引导”。
    expect(document.activeElement).toBe(h.root.querySelector('[data-testid=shop-browse]'));
    h.click('[data-testid=shop-browse]');
    expect(step(h)).toBe('buy-box');
    expect(target(h)).toBe('[data-testid=repair-box]');
    expectGuideActionsOnly(h);
    h.game.close();
  });

  it('教学箱卡 → 搜箱总结 → 去改装台装供电 → 返回水果机 → 投币弹窗 → 首抽 → 散卖 20', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    firstRepairToWorkshop(h);
    h.click('.ws-nav-back');
    openShopFromScene(h);
    h.click('[data-testid=guide-next]');
    h.click('[data-testid=guide-next]');
    h.click('[data-testid=guide-next]');
    h.click('[data-testid=shop-browse]');
    expect(step(h)).toBe('buy-box');
    // 教学旧货箱是普通箱卡：价格/件数/购买键都在卡上，底部旧教程行已移除。
    const card = h.root.querySelector<HTMLElement>('[data-testid=shop-first-repair]')!;
    expect(card).not.toBeNull();
    expect(card.className).toContain('shop-card');
    expect(card.textContent).toContain('12');
    expect(card.textContent).toContain('2 件');
    expect(card.textContent).toContain('保底供电配件');
    expect(h.text('.shop-box-name.is-tutorial')).toBe('旧货箱（教学）');
    expect(card.querySelector('[data-testid=repair-box]')?.textContent?.trim()).toBe('购买');
    expect(h.root.querySelector('[data-testid=shop-tutorial-box]')).toBeNull();
    h.click('[data-testid=repair-box]');
    expect(h.text('[data-testid=dialog]')).toContain('箱内固定 2 件');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(6800);
    // 教学箱购买确认后直接进入搜箱页，不依赖玩家及时点“继续搜箱”。
    expect(h.app.ui.page).toBe('search');
    expect(step(h)).toBe('search-box');
    while (h.state().boxes !== null) h.advance(1000);
    // 搜索完成仍停在搜箱页：先介绍两件，再由玩家点“去改装台装供电”。
    expect(h.app.ui.page).toBe('search');
    expect(step(h)).toBe('search-summary');
    expect(h.text('[data-testid=search-tutorial-summary]')).toContain('封闭式开关电源');
    expect(h.text('[data-testid=search-tutorial-summary]')).toContain('可分隔零件盒');
    expect(h.text('[data-testid=search-tutorial-summary]')).toContain('供电配件 · 这次修理要用的原件');
    expect(h.root.querySelector('[data-testid=search-go-workshop]')).not.toBeNull();
    expect(h.text('.toast')).toContain('整箱 2 件已揭晓并入库');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toContain('[data-testid=search-go-workshop]');
    expectTarget(h);
    h.click('[data-testid=search-go-workshop]');
    expect(h.app.ui.page).toBe('workshop');
    expect(h.text('.toast')).not.toContain('整箱 2 件已揭晓并入库');
    expect(step(h)).toBe('install-power');
    expect(target(h)).toContain('[data-testid=repair-part-power]');
    expect(h.text('[data-testid=guide]')).toContain('买旧货箱');
    h.click('[data-testid=repair-part-power]');
    expect(tutorialPhase(h.state())).toBe('spin');
    expect(step(h)).toBe('workshop-to-machine');
    const back = h.root.querySelector<HTMLElement>('[data-testid=workshop-to-machine]')!;
    expect(back.getAttribute('data-action')).toBe('nav');
    expect(back.getAttribute('data-arg')).toBe('machine');
    expect(back.textContent).toContain('返回水果机');
    expect(h.text('[data-testid=guide]')).toContain('搜出供电');
    h.click('[data-testid=workshop-to-machine]');
    expect(h.app.ui.page).toBe('machine');
    expect(step(h)).toBe('insert');
    // 投币弹窗内静态引导：先投 1 币，说明机台分与可退。
    h.click('[data-testid=machine-coin-slot]');
    expect(h.text('[data-testid=coin-guide]')).toContain('先投 1 币');
    expect(h.text('[data-testid=coin-guide]')).toContain('机台分');
    expect(h.text('[data-testid=coin-guide]')).toContain('可以退');
    expect(h.text('[data-testid=coin-tip]')).toContain('或点“完成”');
    expect(h.text('[data-testid=coin-tip]')).not.toContain('取消');
    expect(h.root.querySelector('[data-testid=coin-guide]')).not.toBeNull();
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(6700);
    expect(h.root.querySelector('[data-testid=coin-guide]')).toBeNull();
    expect(h.text('[data-testid=coin-guide-done]')).toContain('点底部“完成”');
    h.click('[data-testid=dialog-cancel]');
    expect(step(h)).toBe('bet');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(step(h)).toBe('spin');
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(tutorialFacts(h.state())).toMatchObject({ paid: true, completed: false, fruitLanded: true, grantQty: 20 });
    expect(tutorialSpin(h.state())?.complete).not.toBeNull();
    expect(step(h)).toBe('go-inventory');
    h.click('[data-testid=repair-go-inventory]');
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

  it('skip sits outside the card and never executes a command', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    const skip = h.root.querySelector<HTMLElement>('[data-action=guide-skip]')!;
    expect(skip).not.toBeNull();
    expect(skip.closest('[data-guide-card]')).toBeNull();
    expect(skip.parentElement?.getAttribute('data-testid')).toBe('guide');
    expectGuideActionsOnly(h);
    const before = h.state().wallet.cash;
    h.click('[data-action=guide-skip]');
    expect(step(h)).toBeNull();
    expect(h.state().wallet.cash).toBe(before);
    expect(h.state().boxes).toBeNull();
    expect(h.state().machine.pendingSpin).toBeNull();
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
