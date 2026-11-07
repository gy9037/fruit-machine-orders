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

/** #147 真实安装路径：待装零件候选 → 机芯修理位 → 主按钮“确认安装” → 确认层。 */
function installRepair(h: H, role: 'drive' | 'power'): void {
  expect(step(h)).toBe(`${role}-pick`);
  expect(target(h)).toBe(`[data-testid=ws-repair-cand-${role}]`);
  h.click(`[data-testid=ws-repair-cand-${role}]`);
  expect(step(h)).toBe(`${role}-bay`);
  expect(target(h)).toBe('[data-testid=ws-repair-bay]');
  h.click('[data-testid=ws-repair-bay]');
  expect(step(h)).toBe(`${role}-confirm`);
  expect(target(h)).toBe('[data-testid=ws-confirm]');
  expect(h.text('[data-testid=ws-confirm]')).toBe('确认安装');
  h.click('[data-testid=ws-confirm]');
  expect(h.text('[data-testid=dialog]')).toContain('机芯修理位');
  h.click('[data-testid=dialog-confirm]');
}

function firstRepairToWorkshop(h: H): void {
  openMachine(h);
  expect(step(h)).toBe('machine-start-try');
  h.click('[data-action=guide-try-start]');
  expect(step(h)).toBe('machine-needs-open');
  h.click('[data-testid=global-back]');
  expect(step(h)).toBe('open-workshop');
  h.click('[data-testid=hs-workshop]');
  installRepair(h, 'drive');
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
    // #147：试启动后不提前说“缺供电”（此时还在装运转），只说还有问题要拆开看。
    expect(h.text('.toast')).toContain('还有些问题，需要再拆开看看');
    expect(h.text('.toast')).not.toContain('供电');
    expect(step(h)).toBe('machine-needs-open');
    expect(h.text('[data-testid=guide] h2')).toBe('还有些问题，需要再拆开看看');
    expect(target(h)).toBe('[data-testid=global-back]');
    // 机台页没有一次性“改装工作台”浮动按钮。
    expect(h.root.querySelector('[data-testid=repair-go-workshop]')).toBeNull();
    h.click('[data-testid=global-back]');
    expect(h.app.ui.page).toBe('scene');
    expect(step(h)).toBe('open-workshop');
    expect(target(h)).toBe(GUIDE_TARGETS.repair);
    expect(h.root.querySelector('[data-testid=scene-workshop-sign]')).toBeNull();
    expect(h.text('[data-testid=guide]')).toContain('以后修机器');
    h.click('[data-testid=hs-workshop]');
    expect(h.app.ui.page).toBe('workshop');
    expect(h.app.ui.workshopTab).toBe('parts');
    expect(h.text('[data-testid=guide]')).toContain('旧马达');
    expect(h.text('[data-testid=guide]')).not.toContain('供电');
    // 修理页不再有一次性修理键。
    expect(h.root.querySelector('[data-testid=repair-part-drive]')).toBeNull();
    expect(h.root.querySelector('[data-testid=repair-part-power]')).toBeNull();
    expect(h.root.querySelectorAll('[data-testid=drawer-close]')).toHaveLength(1);
    const slots = { ...h.state().machine.slots };
    installRepair(h, 'drive');
    expect(tutorialPhase(h.state())).toBe('buy-box');
    // 修理件不占三个增强槽。
    expect(h.state().machine.slots).toEqual(slots);
    expect(h.state().wallet.cash).toBe(cash);
    expect(step(h)).toBe('workshop-needs-power');
    // “供电还缺一件”这一步必须指向真实可点的“返回店铺”，不是禁用的供电行。
    expect(target(h)).toBe(GUIDE_TARGETS.workshopToScene);
    expect(h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-state')).toBe('ok');
    expect(h.text('[data-testid=guide] .guide-reason')).toBe('');
    expect(h.text('[data-testid=first-repair] h2')).toBe('修理机器 · 已修 1/2 · 缺供电');
    expect(h.root.querySelectorAll('[data-testid=drawer-close]')).toHaveLength(1);
    h.click('[data-testid=drawer-close]');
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

  it('教学箱卡 → 搜箱总结 → 去改装台装供电 → 返回水果机 → 投币弹窗 → 首抽 → 出售 20', async () => {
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
    installRepair(h, 'power');
    expect(tutorialPhase(h.state())).toBe('spin');
    expect(step(h)).toBe('workshop-to-machine');
    const back = h.root.querySelector<HTMLElement>('[data-testid=workshop-to-machine]')!;
    expect(back.getAttribute('data-action')).toBe('nav');
    expect(back.getAttribute('data-arg')).toBe('machine');
    expect(back.textContent).toContain('返回水果机');
    expect(h.text('[data-testid=guide]')).toContain('搜出供电');
    expect(h.state().machine.slots).toEqual({ slot_1: null, slot_2: null, slot_3: null });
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
    expect(target(h)).toBe('[data-testid=global-back]');
    expect(h.text('[data-testid=guide]')).toContain('场景仓库');
    h.click('[data-testid=global-back]');
    expect(step(h)).toBe('go-inventory');
    expect(target(h)).toBe('[data-testid=hs-warehouse]');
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
    expect(step(h)).toBe('finish-return');
    expect(h.text('[data-testid=guide]')).toContain('第一笔生意完成了');
    h.click('[data-testid=inventory-back]');
    expect(step(h)).toBe('finish-welcome');
    expect(target(h)).toBe('');
    expect(h.root.querySelector('[data-guide-spot], [data-guide-outline], [data-guide-dim-path]')).toBeNull();
    expect(h.text('[data-testid=guide-next]')).toBe('开始经营');
    h.root.querySelector<HTMLElement>('[data-testid=guide-next]')!.focus();
    h.click('[data-testid=guide-next]');
    expect(document.activeElement).toBe(h.root.querySelector('[data-testid=hs-machine]'));
    expect(step(h)).toBeNull();
    expect(h.app.ui.page).toBe('scene');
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

  it('跳过引导后：从场景“机台改装”进入，同一条待装零件→机芯修理位→确认安装路径仍可修好；不占槽、不扣钱', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    h.click('[data-action=guide-skip]');
    expect(step(h)).toBeNull();
    expect(h.root.querySelector('[data-testid=guide]')).toBeNull();
    expect(h.root.querySelector('[data-testid=scene-workshop-sign]')).toBeNull();
    expect(h.root.querySelector('[data-testid=hs-workshop]')?.getAttribute('aria-label')).toContain('机台改装');
    const cash = h.state().wallet.cash;
    const slots = { ...h.state().machine.slots };
    h.click('[data-testid=hs-workshop]');
    expect(h.app.ui.page).toBe('workshop');
    expect(h.app.ui.workshopTab).toBe('parts');
    // 未选修理位时主按钮不提交。
    h.click('[data-testid=ws-repair-cand-drive]');
    expect(h.text('[data-testid=ws-confirm]')).toBe('先选机芯修理位');
    h.click('[data-testid=ws-repair-bay]');
    expect(h.text('[data-testid=ws-confirm]')).toBe('确认安装');
    // 取消确认层不消耗原件。
    h.click('[data-testid=ws-confirm]');
    h.click('[data-testid=dialog-cancel]');
    expect(tutorialPhase(h.state())).toBe('install-drive');
    h.click('[data-testid=ws-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(tutorialPhase(h.state())).toBe('buy-box');
    expect(h.root.querySelector('[data-testid=ws-repair-cand-drive]')).toBeNull();
    expect(h.state().machine.slots).toEqual(slots);
    expect(h.state().wallet.cash).toBe(cash);
    // 离开再从场景进入：工作台仍是同一入口，修理件已不在待装列表里。
    h.click('.ws-nav-back');
    expect(h.app.ui.page).toBe('scene');
    h.click('[data-testid=hs-workshop]');
    expect(h.app.ui.page).toBe('workshop');
    expect(h.root.querySelector('[data-testid=ws-repair-cand-drive]')).toBeNull();
    expect(h.root.querySelector('[data-testid=ws-repair-cand-power]')).toBeNull();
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
