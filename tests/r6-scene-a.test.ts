// @vitest-environment happy-dom
// Issue #58：主界面 A 灰盒接入。覆盖场景入口坐标、仓库容器往返与焦点、
// 开奖中去仓库的完成语义、搜箱真实状态、姿态/来客独立，以及只读状态不回归。
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { isMachineView } from '../src/ui/ctx';
import { forceStop, newState, sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { MockLockManager } from './t5-helpers';
import { key, mount, openMachine } from './t6-helpers';

const completes = (s: GameState): number => s.processedCommands.filter((p) => p.type === 'CompleteSpin').length;

describe('A 场景布局与入口', () => {
  it('1280×800 场景保留 A 的入口坐标、层级对象与 44px 以上点击区', async () => {
    const h = await mount();
    expect(isMachineView('warehouse')).toBe(false);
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
    expect(quick.length).toBeGreaterThanOrEqual(8);
    expect([...quick].every((b) => b.textContent?.trim() !== '')).toBe(true);
  });

  it('窄屏等价入口覆盖机台、接待、手机、仓库、改装与系统页，可直接打开并回焦', async () => {
    const h = await mount();
    const quick = h.root.querySelector<HTMLElement>('[data-testid=scene-quicknav]')!;
    expect(quick.getAttribute('aria-hidden')).toBe('false');
    const orders = quick.querySelector<HTMLElement>('[data-key=quick-orders]')!;
    orders.click();
    expect(h.root.querySelector('[data-testid=page-orders]')).not.toBeNull();
    expect(quick.getAttribute('aria-hidden')).toBe('true');
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(orders);
  });
});

describe('仓库导航容器', () => {
  it('场景仓库门 → 库存/搜箱/箱子商店 → 仓库 → 场景；Esc 回焦仓库门', async () => {
    const h = await mount();
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-warehouse]')!;
    door.focus();
    door.click();
    expect(h.root.querySelector('[data-testid=warehouse-hub]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=page-warehouse]')).not.toBeNull();
    expect(h.app.ui.warehouseFlow).toBe(true);

    for (const child of ['inventory', 'search', 'shop'] as const) {
      h.click(`[data-testid=hs-${child}]`);
      expect(h.root.querySelector(`[data-testid=page-${child}]`), child).not.toBeNull();
      expect(h.root.querySelector('[data-testid=back-warehouse]'), child).not.toBeNull();
      h.click('[data-testid=back-warehouse]');
      expect(h.root.querySelector('[data-testid=page-warehouse]'), child).not.toBeNull();
      expect(h.app.ui.warehouseFlow).toBe(true);
    }

    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=page-warehouse]')).toBeNull();
    expect(document.activeElement).toBe(door);
    expect(h.app.ui.warehouseFlow).toBe(false);
  });

  it('子页直接关闭仍回场景仓库门；Alt+3 直达库存保持原返回语义', async () => {
    const h = await mount();
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-warehouse]')!;
    door.click();
    h.click('[data-testid=hs-inventory]');
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(door);

    key({ key: '3', code: 'Digit3', altKey: true });
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=back-warehouse]')).toBeNull();
  });

  it('仓库内 Alt 直达不继承仓库返回入口', async () => {
    const h = await mount();
    h.click('[data-testid=hs-warehouse]');
    key({ key: '3', code: 'Digit3', altKey: true });
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=back-warehouse]')).toBeNull();

    key({ key: '0', code: 'Digit0', altKey: true });
    h.click('[data-testid=hs-warehouse]');
    key({ key: '6', code: 'Digit6', altKey: true });
    expect(h.root.querySelector('[data-testid=page-workshop]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=back-warehouse]')).toBeNull();
  });

  it('打开仓库不开始搜箱；搜箱进行中从仓库进入显示真实状态', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    h.click('[data-testid=hs-warehouse]');
    expect(h.state().boxes).toBeNull();
    h.click('[data-testid=hs-search]');
    expect(h.text('[data-testid=search-bench]')).toContain('没有正在搜索的箱子');
    expect(h.state().boxes).toBeNull();
    h.click('[data-testid=back-warehouse]');
    h.click('[data-testid=hs-shop]');
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    expect(h.text('[data-testid=search-status]')).toMatch(/正在开箱|搜寻中/);
    h.click('[data-testid=back-warehouse]');
    expect(h.text('[data-testid=hs-search]')).toMatch(/开箱中|已揭晓/);
    h.click('[data-testid=hs-search]');
    expect(h.text('[data-testid=search-status]')).toMatch(/正在开箱|搜寻中/);
  });
});

describe('仓库与开奖语义', () => {
  it('开奖中回场景再进仓库：立即完成一次结算，旧动画不再重复派奖', async () => {
    const config = forceStop(sampleConfig(), 'apple_1');
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-testid=spin]');
    const pending = h.state().machine.pendingSpin!;
    expect(pending).not.toBeNull();
    // 回场景时开奖尚未入库（scene 属于机台视图）；此时打开仓库必须走同一完成语义。
    h.click('[data-testid=drawer-close]');
    expect(h.state().machine.pendingSpin).not.toBeNull();
    expect(h.app.ui.spin).not.toBeNull();

    h.click('[data-testid=hs-warehouse]');
    const s = h.state();
    expect(s.machine.pendingSpin).toBeNull();
    expect(completes(s)).toBe(1);
    expect(s.machine.lastSpin?.stops).toEqual(pending.stops);
    expect(s.inventory.fruits.apple).toBe(pending.fruitGrant.apple);
    expect(h.root.querySelector('[data-testid=page-warehouse]')).not.toBeNull();

    h.runTimers();
    expect(completes(h.state())).toBe(1);
    expect(h.state().inventory.fruits.apple).toBe(pending.fruitGrant.apple);
  });
});

describe('阿荣姿态与来客层', () => {
  it('默认坐姿；进机台切站姿并保留；回接待切坐姿；始终只有一个阿荣', async () => {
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

describe('只读与保存失败下的仓库入口', () => {
  it('只读副本可从仓库浏览子页，购买仍禁用；保存失败横幅保留', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const writer = await mount({ storage, locks });
    const reader = await mount({ storage, locks });
    expect(reader.game.status().mode).toBe('readonly');
    reader.click('[data-testid=hs-warehouse]');
    expect(reader.root.querySelector('[data-testid=page-warehouse]')).not.toBeNull();
    reader.click('[data-testid=hs-shop]');
    expect(reader.root.querySelector<HTMLButtonElement>('[data-action=buy-box]')!.disabled).toBe(true);
    key({ key: 'Escape' });
    expect(reader.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    writer.game.close();
  });

  it('保存失败时仓库入口可浏览，横幅和真实保存状态仍在', async () => {
    const h = await mount();
    h.storage.failWrites = true;
    h.click('[data-action=nav][data-arg=machine]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    h.click('[data-testid=drawer-close]');
    h.click('[data-testid=hs-warehouse]');
    expect(h.root.querySelector('[data-testid=page-warehouse]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=banner-save-failed]')).not.toBeNull();
    expect(h.text('[data-testid=save-state]')).toContain('保存失败');
    h.click('[data-testid=hs-inventory]');
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=banner-save-failed]')).not.toBeNull();
  });
});
