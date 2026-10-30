// @vitest-environment happy-dom
// Issue #76 / UI-01 共用壳与导航：仓库直达库存、无仓库中转页；大门目的地遮罩→杂货铺；
// Esc/关闭/焦点返回；杂货铺→搜箱的会话级返回目标；收购页为本轮周期清单（#115）。
import { describe, expect, it } from 'vitest';
import { sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { key, mountHistorical as mount, openShop, openShopBoxes } from './t6-helpers';

describe('UI-01 仓库直达库存', () => {
  it('场景仓库门直接打开库存；任何页面都没有仓库 hub 或“返回仓库”', async () => {
    const h = await mount();
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-warehouse]')!;
    expect(door.getAttribute('data-action')).toBe('nav');
    expect(door.getAttribute('data-arg')).toBe('inventory');
    door.focus();
    door.click();
    expect(h.app.ui.page).toBe('inventory');
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=warehouse-hub]')).toBeNull();
    expect(h.root.querySelector('[data-testid=page-warehouse]')).toBeNull();
    expect(h.root.querySelector('[data-testid=back-warehouse]')).toBeNull();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(door);

    for (const [n, page] of [
      ['3', 'inventory'],
      ['4', 'shop'],
      ['5', 'search'],
      ['6', 'workshop'],
    ] as const) {
      key({ key: n, code: `Digit${n}`, altKey: true });
      expect(h.root.querySelector(`[data-testid=page-${page}]`), page).not.toBeNull();
      expect(h.root.querySelector('[data-testid=warehouse-hub]'), page).toBeNull();
      expect(h.root.querySelector('[data-testid=back-warehouse]'), page).toBeNull();
      expect(h.text()).not.toContain('返回仓库');
    }
  });

  it('窄屏快捷入口用库存替代仓库，并保留可触达的出门入口', async () => {
    const h = await mount();
    const quick = h.root.querySelector<HTMLElement>('[data-testid=scene-quicknav]')!;
    expect(quick.querySelector('[data-key=quick-warehouse]')).toBeNull();
    const inventory = quick.querySelector<HTMLElement>('[data-key=quick-inventory]')!;
    expect(inventory.textContent).toContain('库存');
    expect(inventory.getAttribute('data-arg')).toBe('inventory');
    const door = quick.querySelector<HTMLElement>('[data-key=quick-door]')!;
    expect(door.textContent).toContain('出门');
    door.focus();
    door.click();
    expect(h.root.querySelector('[data-testid=door-destination-shop]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(door);
  });
});

describe('UI-01 大门与杂货铺', () => {
  it('大门先开目的地遮罩：Tab 锁在弹层、Esc 取消回焦大门、目的地不扣费', async () => {
    const h = await mount();
    const before = structuredClone(h.state());
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-door]')!;
    door.focus();
    door.click();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.text('[data-testid=dialog]')).toContain('出门去哪里');
    expect(h.text('[data-testid=dialog]')).toContain('街口杂货铺');
    expect(document.activeElement?.id).toBe('dialog-title');

    key({ key: 'Tab' });
    expect(document.activeElement).toBe(h.root.querySelector('[data-testid=door-destination-shop]'));
    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(document.activeElement).toBe(door);
    expect(h.state()).toEqual(before);

    door.click();
    h.click('[data-testid=door-destination-shop]');
    expect(h.root.querySelector('[data-testid=page-shop]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();
    expect(h.app.ui.shopView).toBe('home');
    expect(document.activeElement?.textContent).toBe('杂货铺');
    expect(h.state()).toEqual(before);

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(document.activeElement).toBe(door);
  });

  it('杂货铺老板两入口都接返回；收购页列本轮清单，只有“卖给老板”，不出现常驻出售动作', async () => {
    const h = await mount();
    openShop(h);
    expect(h.text('[data-testid=shop-owner]')).toContain('杂货铺老板');
    h.click('[data-testid=shop-buyback]');
    const page = h.root.querySelector('[data-testid=shop-buyback-page]')!;
    expect(page.querySelectorAll('.buyback-row')).toHaveLength(12);
    expect(page.querySelector('[data-action^=sell-]')).toBeNull();
    expect(page.querySelectorAll('[data-action=buyback-sell]')).toHaveLength(12);
    h.click('[data-testid=back-shop-home]');
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();

    h.click('[data-testid=shop-browse]');
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    h.click('[data-testid=back-shop-home]');
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();

    h.click('[data-testid=drawer-close]');
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
  });

  it('无搜箱任务时老板页只报空态；有任务时显示真实状态和继续搜箱', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShop(h);
    expect(h.text('[data-testid=shop-search-status]')).toContain('当前没有搜箱任务');
    expect(h.root.querySelector('[data-testid=shop-continue-search]')).toBeNull();
    expect(h.state().boxes).toBeNull();

    h.click('[data-testid=shop-browse]');
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    expect(h.text('[data-testid=shop-search-status]')).toMatch(/开箱中|已揭晓/);
    const cont = h.root.querySelector<HTMLElement>('[data-testid=shop-continue-search]')!;
    expect(cont.getAttribute('data-action')).toBe('nav');
    expect(cont.getAttribute('data-arg')).toBe('search');
  });
});

describe('UI-01 搜箱会话级返回目标', () => {
  it('杂货铺购买后搜箱显示返回杂货铺；关闭抽屉仍回场景；快捷键入口只回场景', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-door]')!;
    door.focus();
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');

    expect(h.app.ui.searchReturn).toBe('shop');
    expect(h.root.querySelector('[data-testid=back-shop]')).not.toBeNull();
    expect(h.text('[data-testid=back-shop]')).toBe('返回杂货铺');
    expect(h.root.querySelector('[data-testid=drawer]')?.getAttribute('aria-label')).toBe('搜箱');

    h.click('[data-testid=back-shop]');
    expect(h.app.ui.page).toBe('shop');
    expect(h.app.ui.shopView).toBe('boxes');
    expect(h.app.ui.searchReturn).toBe('scene');

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(document.activeElement).toBe(door);

    key({ key: '5', code: 'Digit5', altKey: true });
    expect(h.app.ui.page).toBe('search');
    expect(h.app.ui.searchReturn).toBe('scene');
    expect(h.root.querySelector('[data-testid=back-shop]')).toBeNull();
  });

  it('从其他页面进入搜箱也不会继承“返回杂货铺”', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    key({ key: '3', code: 'Digit3', altKey: true });
    key({ key: '5', code: 'Digit5', altKey: true });
    expect(h.app.ui.page).toBe('search');
    expect(h.app.ui.searchReturn).toBe('scene');
    expect(h.root.querySelector('[data-testid=back-shop]')).toBeNull();

    const fromShop = await mount({ config });
    openShop(fromShop);
    key({ key: '5', code: 'Digit5', altKey: true });
    expect(fromShop.app.ui.page).toBe('search');
    expect(fromShop.app.ui.searchReturn).toBe('scene');
    expect(fromShop.root.querySelector('[data-testid=back-shop]')).toBeNull();
  });
});
