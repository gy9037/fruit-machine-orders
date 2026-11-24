// @vitest-environment happy-dom
// R1 验收：主画面是 E 场景，资金/订单/水果机状态来自真实 GameState；所有现有页面从场景热点进入抽屉，
// 关闭后回到场景；不出现常驻左导航/右经营栏/顶栏属性卡；水果机仍保留 T2/T3 的 24 灯与 8 项下注。
import { describe, expect, it } from 'vitest';
import { apply } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import { money } from '../src/ui/format';
import { forceStop, newState, publicOrderConfig as sampleConfig } from './helpers';
import { fillCredits, key, mountHistorical as mount, openMachine } from './t6-helpers';

const acceptFirst = (base: GameState): { state: GameState; id: string } => {
  const id = base.orders.offered[0]!;
  const r = apply(base, { type: 'AcceptOrder', orderId: id, meta: { sessionId: base.sessionId, seq: base.lastCommandSeq + 1 } } as Command, { config: sampleConfig() });
  if (!r.ok) throw new Error(r.reason);
  return { state: r.state, id };
};

describe('R1 场景主画面（E）', () => {
  it('以荣记场景为首页：修理铺铭牌、收银机、底部独白、24 灯水果机都在；没有常驻管理栏', async () => {
    const h = await mount();
    const s = h.state();
    expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=scene]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=scene]')?.getAttribute('data-phase')).toBe('1');
    expect(h.root.querySelector('.topbar, .nav, .side, .small-screen')).toBeNull();
    expect(h.root.querySelector('[data-testid=rent-notice]')).toBeNull();
    expect(h.text('[data-testid=nameplate]')).toContain('阿荣 · 修理铺老板');
    expect(h.text('[data-testid=monologue]')).toContain('阿荣');
    expect(h.text('[data-testid=available]')).toBe(money(s.wallet.cash));
    expect(h.text('[data-testid=frozen]')).toBe(money(s.wallet.frozen));
    expect(h.text('[data-testid=cash]')).toBe(money(s.wallet.cash));
    expect(h.root.querySelectorAll('[data-testid=scene-lamps] .sc-lamp')).toHaveLength(24);
    expect(h.root.querySelector('.sc-char-img')?.getAttribute('src')).toContain('rong-back-hair');
    expect(h.root.querySelector('.sc-char-img')?.getAttribute('class')).not.toContain('pixel');
    // 场景本身不复制下注控件；水果机操作在 R2 才会搬进场景。
    expect(h.root.querySelector('[data-testid=spin]')).toBeNull();
  });

  it('场景热点可到达现有页面；Esc 关闭抽屉并把焦点还给热点；Alt+0 回场景', async () => {
    const h = await mount();
    const pages = ['orders', 'workshop', 'recovery', 'settings', 'help', 'machine'] as const;
    for (const page of pages) {
      const opener = h.root.querySelector<HTMLElement>(`[data-action=nav][data-arg=${page}]`);
      expect(opener, page).not.toBeNull();
      opener!.focus();
      opener!.click();
      expect(h.root.querySelector(`[data-testid=page-${page}]`), page).not.toBeNull();
      key({ key: 'Escape' });
      expect(h.root.querySelector(`[data-testid=page-${page}]`), page).toBeNull();
      expect(h.root.querySelector('[data-testid=page-scene]')).not.toBeNull();
      expect(document.activeElement).toBe(opener);
    }
    key({ key: '2', code: 'Digit2', altKey: true });
    expect(h.root.querySelector('[data-testid=page-orders]')).not.toBeNull();
    key({ key: '0', code: 'Digit0', altKey: true });
    expect(h.root.querySelector('[data-testid=page-orders]')).toBeNull();
  });

  it('抽屉内 Tab 循环；打开时场景 inert/aria-hidden，Shift+Tab 不漏到场景', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=orders]');
    const drawer = h.root.querySelector<HTMLElement>('[data-testid=drawer]')!;
    expect(h.root.querySelector('.scene-shell')?.getAttribute('aria-hidden')).toBe('true');
    expect(h.root.querySelector('.scene-shell')?.hasAttribute('inert')).toBe(true);
    const items = [...h.root.querySelectorAll<HTMLElement>('.game-content button:not([disabled]), .game-content [href], .game-content input:not([disabled]), .game-content select:not([disabled]), .game-content textarea:not([disabled]), .game-content [tabindex]:not([tabindex="-1"])')].filter(el => el.closest('[hidden], [inert]') === null && el.tabIndex >= 0);
    expect(items.length).toBeGreaterThan(1);
    const h1 = drawer.querySelector<HTMLElement>('h1')!;
    expect(document.activeElement).toBe(h1);
    key({ key: 'Tab', shiftKey: true });
    expect(drawer.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(h1);
    items.at(-1)!.focus();
    key({ key: 'Tab' });
    expect(document.activeElement).toBe(items[0]);
    key({ key: 'Escape' });
    expect(h.root.querySelector('.scene-shell')?.getAttribute('aria-hidden')).toBe('false');
    expect(h.root.querySelector('.scene-shell')?.hasAttribute('inert')).toBe(false);
  });

  it('柜台手机展示最近到期订单的真实需求与倒计时，点开街坊预定', async () => {
    const { state, id } = acceptFirst(newState());
    const h = await mount({ state });
    const phone = h.root.querySelector('[data-testid=scene-order-note]');
    expect(phone?.getAttribute('aria-label')).toContain('街坊预定');
    expect(phone?.getAttribute('aria-label')).toContain('号订单');
    expect(phone?.getAttribute('aria-label')).toContain('剩');
    h.advance(3000);
    h.click('[data-testid=scene-order-note]');
    expect(h.root.querySelector('[data-testid=page-orders]')).not.toBeNull();
    h.click('[data-action=order-tab][data-arg=active]');
    expect(h.root.querySelector(`[data-testid=order-${id}]`)).not.toBeNull();
  });

  it('水果机抽屉保留 24 灯与 8 项下注；停灯后场景中央屏与灯位反映真实结果', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    expect(h.root.querySelectorAll('.lamp')).toHaveLength(24);
    expect(h.root.querySelectorAll('.bet-card')).toHaveLength(8);
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    expect(h.root.querySelector('.sc-coin-fx.loss')?.textContent).toContain('−');
    expect(h.root.querySelector('.drawer-coin.loss')?.textContent).toContain('−');
    h.runTimers();
    const grant = h.state().machine.lastSpin!.fruitGrant.apple ?? 0;
    h.click('[data-testid=drawer-close]');
    expect(h.root.querySelector('[data-testid=scene-display]')?.textContent).toContain('苹果');
    expect(h.root.querySelectorAll('[data-testid=scene-lamps] .sc-lamp.hot')).toHaveLength(1);
    expect(h.text('[data-testid=monologue]')).toContain('阿荣');
    expect(h.state().inventory.fruits.apple).toBe(grant);
  });

  it('搜索/改装/恢复抽屉保留原有状态与文案，场景资金同步变化', async () => {
    const base = newState();
    const h = await mount({ state: { ...base, inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, orange: 3 } } } });
    h.click('[data-testid=hs-warehouse]');
    expect(h.text('[data-testid=page-inventory]')).toContain('橘子');
    expect(h.text('[data-testid=available]')).toBe(money(base.wallet.cash));
    h.click('[data-testid=drawer-close]');
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=page-recovery]')).toContain('机器校准');
    h.click('[data-testid=drawer-close]');
    h.click('[data-action=nav][data-arg=workshop]');
    expect(h.text('[data-testid=page-workshop]')).toContain('槽 1');
  });
});
