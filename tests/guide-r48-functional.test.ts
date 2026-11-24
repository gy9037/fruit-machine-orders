// R48 功能 QA 修复：教学箱总结可达、库存页签、旧马达不可售、客户流抑制。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { firstRepairView, tutorialPhase } from '../src/domain';
import { resetGuide } from '../src/ui/guide';
import { driver } from './t4-helpers';
import { freshV2, v2Repaired } from './first-repair-helpers';
import { sampleConfig } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { mount } from './t6-helpers';
import { settle } from './t5-helpers';

const config = sampleConfig();
type H = Awaited<ReturnType<typeof mount>>;
const step = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-step') ?? null;
const target = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.getAttribute('data-guide-target') ?? '';

/** 教学箱已买、已搜完、供电未装（phase install-power）。 */
function v2BoxDone() {
  const d = driver(config, freshV2());
  d.ok(firstRepairView(d.s()).parts.find((p) => p.role === 'drive')!.repair!);
  d.ok({ type: 'BuyFirstRepairBox' });
  while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 10000 });
  return d.s();
}

/** 教学首抽已完成、尚未出售（phase sell）。 */
function v2SpinDone() {
  const d = driver(config, v2Repaired());
  d.ok({ type: 'InsertCoins', amountMinor: 100 });
  d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  return d.s();
}

describe('R48 功能 QA 修复', () => {
  beforeEach(() => resetGuide());

  it('刷新/离开后教学箱总结可从存档恢复，淘货页与库存页都有“查看上一箱结果”', async () => {
    const state = v2BoxDone();
    expect(tutorialPhase(state)).toBe('install-power');
    const h = await mount({ state, guide: true });
    h.app.navigate('search');
    expect(h.app.ui.page).toBe('search');
    expect(h.text('[data-testid=search-tutorial-summary]')).toContain('封闭式开关电源');
    expect(h.text('[data-testid=search-tutorial-summary]')).toContain('可分隔零件盒');
    expect(h.text('[data-testid=search-board-reset]')).toContain('刷新后');
    expect(h.root.querySelector('[data-testid=search-go-workshop]')).not.toBeNull();
    expect(target(h)).toContain('[data-testid=search-go-workshop]');

    h.app.navigate('shop');
    expect(h.app.ui.shopView).toBe('boxes');
    expect(h.root.querySelector('[data-testid=shop-last-box]')).not.toBeNull();
    h.click('[data-testid=shop-last-box]');
    expect(h.app.ui.page).toBe('search');
    expect(h.text('[data-testid=search-tutorial-summary]')).toContain('供电配件');

    h.app.navigate('inventory');
    expect(h.root.querySelector('[data-testid=inventory-last-box]')).not.toBeNull();
    h.click('[data-testid=inventory-last-box]');
    expect(h.app.ui.page).toBe('search');
    expect(h.root.querySelector('[data-testid=search-go-workshop]')).not.toBeNull();
    h.game.close();
  });

  it('出售进库存强制水果页签；手动切走后 guide 先指“水果”页签', async () => {
    const h = await mount({ state: v2SpinDone(), guide: true });
    h.app.ui.invTab = 'materials';
    h.app.navigate('inventory');
    expect(h.app.ui.invTab).toBe('fruits');
    expect(step(h)).toBe('pick-apples');
    expect(target(h)).toBe('[data-testid=inv-fruit-apple]');

    h.click('[data-testid=inv-tab-materials]');
    expect(step(h)).toBe('choose-fruits-tab');
    expect(target(h)).toBe('[data-testid=inv-tab-fruits]');
    h.click('[data-testid=inv-tab-fruits]');
    expect(step(h)).toBe('pick-apples');
    h.game.close();
  });

  it('教学旧马达从收购/低价列表隐藏，库存详情明确标不可卖', async () => {
    const h = await mount({ state: withBuybackRows(freshV2(), config, ['brushed_dc_gearmotor']) });
    h.app.navigate('shop');
    h.app.handle('shop-view', 'buyback');
    expect(h.root.querySelector('[data-testid=buyback-brushed_dc_gearmotor]')).toBeNull();
    h.app.handle('shop-view', 'lowprice');
    expect(h.root.querySelector('[data-testid=lowprice-brushed_dc_gearmotor]')).toBeNull();

    h.app.navigate('inventory');
    h.app.handle('inv-tab', 'materials');
    h.app.handle('inv-select', 'brushed_dc_gearmotor');
    expect(h.text('[data-testid=tutorial-drive-not-sellable]')).toContain('教学旧马达不能出售');
    expect(h.root.querySelector('[data-testid=mat-brushed_dc_gearmotor] [data-action=lowprice-sell]')).toBeNull();
    h.game.close();
  });

  it('教程出售完成前不启动客户流；出售后才允许', async () => {
    const h = await mount({ state: v2SpinDone(), guide: true });
    await settle();
    await settle();
    expect(h.state().customers.started).toBe(false);
    expect(h.app.ui.toasts.map((t) => t.text).join('\n')).not.toContain('街坊来了');

    expect(h.game.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 20 }).ok).toBe(true);
    await settle();
    await settle();
    expect(h.state().customers.started).toBe(true);
    h.game.close();
  });
});
