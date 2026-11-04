// @vitest-environment happy-dom
// Issue #76 / UI-01：主界面 A 灰盒接入。覆盖场景入口坐标、仓库直达库存、大门目的地与杂货铺往返/焦点、
// 开奖中去库存的完成语义、搜箱真实状态与返回目标、姿态/来客独立，以及只读状态不回归。
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { isMachineView } from '../src/ui/ctx';
import { forceStop, newState, sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { MockLockManager } from './t5-helpers';
import { fillCredits, key, mountHistorical as mount, openMachine, openShop, openShopBoxes } from './t6-helpers';

const completes = (s: GameState): number => s.processedCommands.filter((p) => p.type === 'CompleteSpin').length;

describe('A 场景布局与入口', () => {
  it('1280×800 场景保留 A 的入口坐标、层级对象与 44px 以上点击区', async () => {
    const h = await mount();
    expect(isMachineView('inventory')).toBe(false);
    const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
    expect(scene.getAttribute('data-layout')).toBe('main-a-graybox-v1');
    expect(scene.querySelector('[data-testid=scene-entry]')).not.toBeNull();
    expect(scene.querySelector('[data-testid=scene-warehouse]')).not.toBeNull();
    expect(scene.querySelector('[data-testid=scene-machine]')).not.toBeNull();
    expect(scene.querySelector('[data-testid=scene-bench]')).not.toBeNull();
    expect(scene.querySelector('[data-testid=scene-fruit-dish]')).not.toBeNull();
    expect(scene.querySelectorAll('[data-testid=scene-lamps] .sc-lamp')).toHaveLength(24);
    expect(h.text('[data-testid=nameplate]')).toContain('阿荣 · 修理铺老板');
    expect(h.text('[data-testid=monologue]')).toContain('阿荣');
    expect(h.text()).not.toMatch(/欠租|父亲照片|霞姐|月底/);

    const rects: Record<string, string> = {
      'hs-door': '16,110,100,540',
      'hs-machine': '808,112,244,434',
      'hs-warehouse': '542,112,162,340',
      'hs-reception': '292,245,170,120',
      'scene-order-note': '470,356,64,88',
      'hs-workshop': '1110,288,144,260',
    };
    for (const [id, rect] of Object.entries(rects)) {
      const el = h.root.querySelector<HTMLElement>(`[data-testid=${id}]`)!;
      expect(el, id).not.toBeNull();
      expect(el.getAttribute('data-rect'), id).toBe(rect);
      const [, , w, ht] = rect.split(',').map(Number);
      expect(w, id).toBeGreaterThanOrEqual(44);
      expect(ht, id).toBeGreaterThanOrEqual(44);
    }
    for (const page of ['settings', 'recovery', 'help']) {
      expect(h.root.querySelector(`[data-testid=scene] [data-action=nav][data-arg=${page}]`), page).not.toBeNull();
    }
    const quick = h.root.querySelectorAll('[data-testid=scene-quicknav] button');
    expect(quick.length).toBeGreaterThanOrEqual(9);
    expect([...quick].every((b) => b.textContent?.trim() !== '')).toBe(true);
  });

  it('窄屏等价入口覆盖水果机、接待、手机、库存、出门、改装与系统页，可直接打开并回焦', async () => {
    const h = await mount();
    const quick = h.root.querySelector<HTMLElement>('[data-testid=scene-quicknav]')!;
    expect(quick.getAttribute('aria-hidden')).toBe('false');
    const orders = quick.querySelector<HTMLElement>('[data-key=quick-orders]')!;
    orders.click();
    expect(h.root.querySelector('[data-testid=page-orders]')).not.toBeNull();
    expect(quick.getAttribute('aria-hidden')).toBe('false');
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(orders);

    const inventory = quick.querySelector<HTMLElement>('[data-key=quick-inventory]')!;
    expect(inventory.textContent).toContain('库存');
    expect(inventory.getAttribute('data-action')).toBe('nav');
    expect(inventory.getAttribute('data-arg')).toBe('inventory');
    inventory.focus();
    inventory.click();
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(inventory);

    const door = quick.querySelector<HTMLElement>('[data-key=quick-door]')!;
    expect(door.textContent).toContain('出门');
    door.focus();
    door.click();
    expect(h.root.querySelector('[data-testid=door-destination-shop]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(door);
  });
});

describe('UI-01 仓库直达与杂货铺', () => {
  it('场景仓库门直达库存；子页与快捷键都没有仓库中转页或“返回仓库”', async () => {
    const h = await mount();
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-warehouse]')!;
    expect(door.getAttribute('data-action')).toBe('nav');
    expect(door.getAttribute('data-arg')).toBe('inventory');
    door.focus();
    door.click();
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=warehouse-hub]')).toBeNull();
    expect(h.root.querySelector('[data-testid=page-warehouse]')).toBeNull();
    expect(h.root.querySelector('[data-testid=back-warehouse]')).toBeNull();
    expect(h.text()).not.toContain('返回仓库');

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(document.activeElement).toBe(door);

    for (const [n, page] of [
      ['3', 'inventory'],
      ['4', 'shop'],
      ['6', 'workshop'],
    ] as const) {
      key({ key: n, code: `Digit${n}`, altKey: true });
      expect(h.root.querySelector(`[data-testid=page-${page}]`), page).not.toBeNull();
      expect(h.root.querySelector('[data-testid=warehouse-hub]'), page).toBeNull();
      expect(h.root.querySelector('[data-testid=back-warehouse]'), page).toBeNull();
      expect(h.text()).not.toContain('返回仓库');
    }
    key({ key: '0', code: 'Digit0', altKey: true });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
  });

  it('大门 → 目的地遮罩 → 杂货铺；Esc/关闭都回场景大门并回焦', async () => {
    const h = await mount();
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-door]')!;
    door.focus();
    door.click();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.text('[data-testid=dialog]')).toContain('出门去哪里');
    expect(h.text('[data-testid=dialog]')).toContain('街口杂货铺');
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=page-shop]')).toBeNull();

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(document.activeElement).toBe(door);

    door.click();
    h.click('[data-testid=door-destination-shop]');
    expect(h.root.querySelector('[data-testid=page-shop]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-owner]')).not.toBeNull();
    expect(h.app.ui.page).toBe('shop');
    expect(h.app.ui.shopView).toBe('home');
    expect(document.activeElement?.textContent).toBe('杂货铺');
    expect(h.root.querySelector('[data-testid=warehouse-hub]')).toBeNull();

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(document.activeElement).toBe(door);

    door.click();
    h.click('[data-testid=door-destination-shop]');
    h.click('[data-testid=drawer-close]');
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(document.activeElement).toBe(door);
  });

  it('杂货铺老板两入口：淘货可返回店铺；收购页是真实本轮清单，不使用普通出售冒充', async () => {
    const h = await mount();
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    expect(h.root.querySelector('[data-testid=shop-buyback-page]')).not.toBeNull();
    // #115：12 行均来自 state.shop 本轮清单；新档仓库无可卖材料，卖出按钮禁用。
    expect(h.root.querySelectorAll('[data-testid=buyback-list] .buyback-row')).toHaveLength(12);
    expect(h.text('[data-testid=buyback-round]')).toContain(`第 ${h.state().shop!.round} 轮`);
    expect(h.root.querySelector('[data-testid=shop-buyback-page] [data-action=sell-junk]')).toBeNull();
    expect(h.root.querySelector('[data-testid=shop-buyback-page] [data-action=sell-component]')).toBeNull();
    h.click('[data-testid=back-shop-home]');
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();

    h.click('[data-testid=shop-browse]');
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    h.click('[data-testid=back-shop-home]');
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();
  });

  it('搜箱返回目标：杂货铺购买 → 返回杂货铺；快捷键入口只回场景；关闭抽屉回场景大门', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-door]')!;
    door.focus();
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    expect(h.root.querySelector('[data-testid=page-search]')).not.toBeNull();
    expect(h.app.ui.searchReturn).toBe('shop');
    expect(h.root.querySelector('[data-testid=back-shop]')).not.toBeNull();
    expect(h.text('[data-testid=back-shop]')).toBe('返回杂货铺');

    h.click('[data-testid=back-shop]');
    expect(h.root.querySelector('[data-testid=page-shop]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    expect(h.app.ui.searchReturn).toBe('scene');
    expect(h.root.querySelector('[data-testid=shop-search-status]')).not.toBeNull();
    h.click('[data-testid=shop-continue-search]');
    expect(h.root.querySelector('[data-testid=page-search]')).not.toBeNull();
    expect(h.app.ui.searchReturn).toBe('shop');
    expect(h.root.querySelector('[data-testid=back-shop]')).not.toBeNull();

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(document.activeElement).toBe(door);

    key({ key: '5', code: 'Digit5', altKey: true });
    expect(h.root.querySelector('[data-testid=page-search]')).not.toBeNull();
    expect(h.app.ui.searchReturn).toBe('scene');
    expect(h.root.querySelector('[data-testid=back-shop]')).toBeNull();
    expect(h.root.querySelector('[data-testid=page-search] [data-action=nav][data-arg=scene]')).not.toBeNull();
  });

  it('打开库存不开始搜箱；搜箱进行中杂货铺显示真实状态并可继续', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    h.click('[data-testid=hs-warehouse]');
    expect(h.state().boxes).toBeNull();
    expect(h.text('[data-testid=page-inventory]')).toContain('首阶段无仓库容量上限');
    h.click('[data-testid=drawer-close]');

    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    expect(h.state().boxes).not.toBeNull();
    expect(h.text('[data-testid=search-status]')).toMatch(/正在开箱|搜寻中/);
    h.click('[data-testid=back-shop]');
    expect(h.text('[data-testid=shop-search-status]')).toMatch(/开箱中|已揭晓/);
    h.click('[data-testid=shop-continue-search]');
    expect(h.text('[data-testid=search-status]')).toMatch(/正在开箱|搜寻中/);
  });
});

describe('库存与开奖语义', () => {
  it('开奖中回场景再进库存：立即完成一次结算，旧动画不再重复派奖', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    const pending = h.state().machine.pendingSpin!;
    expect(pending).not.toBeNull();
    // 回场景时开奖尚未入库（scene 属于水果机视图）；此时打开库存必须走同一完成语义。
    h.click('[data-testid=drawer-close]');
    expect(h.state().machine.pendingSpin).not.toBeNull();
    expect(h.app.ui.spin).not.toBeNull();

    h.click('[data-testid=hs-warehouse]');
    const s = h.state();
    expect(s.machine.pendingSpin).toBeNull();
    expect(completes(s)).toBe(1);
    expect(s.machine.lastSpin?.stops).toEqual(pending.stops);
    expect(s.inventory.fruits.apple).toBe(pending.fruitGrant.apple);
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();

    h.runTimers();
    expect(completes(h.state())).toBe(1);
    expect(h.state().inventory.fruits.apple).toBe(pending.fruitGrant.apple);
  });

  it('开奖中打开大门只显示目的地，不提前结算；真正出门才完成开奖', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.click('[data-testid=drawer-close]');
    const pending = h.state().machine.pendingSpin!;
    h.click('[data-testid=hs-door]');
    expect(h.state().machine.pendingSpin).not.toBeNull();
    h.click('[data-testid=door-destination-shop]');
    const s = h.state();
    expect(s.machine.pendingSpin).toBeNull();
    expect(completes(s)).toBe(1);
    expect(s.machine.lastSpin?.stops).toEqual(pending.stops);
    expect(h.root.querySelector('[data-testid=page-shop]')).not.toBeNull();
  });
});

describe('阿荣姿态与来客层', () => {
  it('默认坐姿；进水果机切站姿并保留；回接待切坐姿；始终只有一个阿荣', async () => {
    const h = await mount();
    const char = (): HTMLElement => h.root.querySelector<HTMLElement>('[data-testid=scene-character]')!;
    expect(h.app.ui.rongPose).toBe('reception');
    expect(char().getAttribute('data-pose')).toBe('reception');
    expect(h.root.querySelectorAll('[data-testid=scene-character]')).toHaveLength(1);

    openMachine(h);
    expect(h.app.ui.rongPose).toBe('machine');
    h.click('[data-testid=drawer-close]');
    expect(char().getAttribute('data-pose')).toBe('machine');
    expect(h.root.querySelectorAll('[data-testid=scene-character]')).toHaveLength(1);

    const before = structuredClone(h.state());
    h.click('[data-testid=hs-reception]');
    expect(h.app.ui.rongPose).toBe('reception');
    expect(char().getAttribute('data-pose')).toBe('reception');
    expect(h.state()).toEqual(before);
    expect(h.app.ui.page).toBe('scene');
    expect(h.text()).toContain('门口现在没有街坊在等');
    expect(h.root.querySelectorAll('[data-testid=scene-character]')).toHaveLength(1);
  });

  it('来客预览只在 flag 开启且无真实来访时显示，独立于姿态且不写状态', async () => {
    const config = sampleConfig();
    config.features.customerFlow = true;
    const state = newState(config);
    state.customers.started = true;
    state.customers.nextVisitAtMs = 999_999;
    const h = await mount({ config, state });
    const before = structuredClone(h.state());
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    h.app.ui.customerPreview = true;
    h.app.render();
    const preview = h.root.querySelector('[data-testid=scene-visitor]');
    expect(preview).not.toBeNull();
    expect(preview?.getAttribute('data-preview')).toBe('true');
    expect(h.root.querySelector('[data-testid=scene-character]')?.getAttribute('data-pose')).toBe('reception');

    h.app.ui.rongPose = 'machine';
    h.app.render();
    expect(h.root.querySelector('[data-testid=scene-visitor]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=scene-character]')).toHaveLength(1);

    h.app.ui.customerPreview = false;
    h.app.render();
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    expect(h.state()).toEqual(before);
  });
});

describe('只读与保存失败下的仓库／杂货铺入口', () => {
  it('只读副本可从仓库直达库存、从大门进杂货铺；购买仍禁用，Esc 回场景', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const writer = await mount({ storage, locks });
    const reader = await mount({ storage, locks });
    expect(reader.game.status().mode).toBe('readonly');
    const door = reader.root.querySelector<HTMLElement>('[data-testid=hs-warehouse]')!;
    door.click();
    expect(reader.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(door);

    openShopBoxes(reader);
    expect(reader.root.querySelector<HTMLButtonElement>('[data-action=buy-box]')!.disabled).toBe(true);
    key({ key: 'Escape' });
    expect(reader.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    writer.game.close();
  });

  it('保存失败时库存入口可浏览，横幅和真实保存状态仍在', async () => {
    const h = await mount();
    h.storage.failWrites = true;
    h.click('[data-action=nav][data-arg=machine]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    h.click('[data-testid=drawer-close]');
    h.click('[data-testid=hs-warehouse]');
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=banner-save-failed]')).not.toBeNull();
    expect(h.text('[data-testid=save-state]')).toContain('保存失败');
    expect(h.root.querySelector('[data-testid=warehouse-hub]')).toBeNull();
  });
});
