import { withCustomerOffers } from './helpers';
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mount, newState, openMachine } from './t6-helpers';

describe('#220 全局栏与订单快捷弹层', () => {
  it('所有主页面共用唯一栏宿主、相同顺序快捷键与领域钱包余额', async () => {
    const h = await mount({ state: newState() });
    const host = h.root.querySelector('[data-region=quicknav]');
    let actions: string[] | null = null;
    for (const page of ['scene', 'machine', 'orders', 'inventory', 'shop', 'search', 'workshop', 'settings', 'help', 'recovery'] as const) {
      h.app.navigate(page);
      expect(h.root.querySelector('[data-region=quicknav]')).toBe(host);
      expect(h.root.querySelectorAll('[data-testid=global-chrome-top]')).toHaveLength(1);
      expect(h.root.querySelectorAll('[data-testid=global-chrome-bottom]')).toHaveLength(1);
      const next = [...host!.querySelectorAll('.global-chrome-bottom [data-action=nav]')].map(e => e.getAttribute('data-arg')!);
      if (actions === null) actions = next;
      else expect(next).toEqual(actions);
      expect(host!.querySelector('[data-testid=global-wallet]')!.getAttribute('title')).toContain('钱包可用');
      expect(host!.querySelector('[data-slot=machine-settings]')).not.toBeNull();
    }
  });

  it('机台上开关订单只改UI，不完成pending、不改投注/钱/页与来源焦点', async () => {
    const s = newState();
    const h = await mount({ state: s }); openMachine(h);
    h.click('[data-testid=machine-coin-slot]'); h.click('[data-testid=credit-one]'); h.click('[data-testid=dialog-cancel]');
    h.click('[data-action=bet-inc][data-arg=apple]'); h.click('[data-testid=spin]');
    const before = structuredClone(h.state());
    expect(before.machine.pendingSpin).not.toBeNull();
    const trigger = h.root.querySelector<HTMLElement>('[data-testid=quick-order-overlay]')!;
    trigger.focus(); trigger.click();
    expect(h.app.ui.page).toBe('machine');
    expect(h.state()).toEqual(before);
    expect(h.root.querySelector('[data-testid=quick-orders-dialog]')).not.toBeNull();
    expect(h.root.querySelector('[data-region=drawer]')!.hasAttribute('inert')).toBe(true);
    h.click('[data-testid=quick-orders-close]');
    expect(h.state()).toEqual(before);
    expect(h.app.ui.page).toBe('machine');
    expect(document.activeElement).toBe(trigger);
  });

  it('来源页局部选择与订单页签保持；Escape先关确认层再关订单', async () => {
    const h = await mount({ state: newState() }); h.app.navigate('inventory');
    h.app.ui.invTab = 'materials'; h.app.ui.qty = 3; h.app.ui.orderTab = 'history'; h.app.render();
    h.click('[data-testid=quick-order-overlay]');
    h.app.openDialog({ id: 'quick-test', title: '只读确认', body: () => '<p>测试</p>', confirmLabel: null });
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    esc(); expect(h.app.ui.dialog).toBeNull(); expect(h.root.querySelector('[data-testid=quick-orders-dialog]')).not.toBeNull();
    esc(); expect(h.root.querySelector('[data-testid=quick-orders-dialog]')).toBeNull();
    expect(h.app.ui.page).toBe('inventory'); expect(h.app.ui.invTab).toBe('materials'); expect(h.app.ui.qty).toBe(3); expect(h.app.ui.orderTab).toBe('history');
  });

  it('订单页上再打开快捷层没有重复HTML id，复用真实接单说明', async () => {
    const h = await mount({ state: withCustomerOffers(newState()) }); h.app.navigate('orders'); h.click('[data-testid=quick-order-overlay]'); h.click('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]');
    const ids = [...h.root.querySelectorAll('[id]')].map(e => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(h.root.querySelector('[id=task-phone-quick-order-panel]')).not.toBeNull();
    const quick = h.root.querySelector('[data-testid=quick-orders-dialog]')!;
    const accept = quick.querySelector<HTMLElement>('[data-action=order-accept]');
    expect(accept).not.toBeNull();
    {
      expect(quick.textContent).toContain('可先接单后备货');
      accept!.click();
      expect(h.app.ui.dialog?.id).toMatch(/^accept-/);
      h.click('[data-testid=dialog-confirm]');
      expect(h.state().orders.active.length).toBe(1);
      const id = h.state().orders.active[0]!;
      const remaining = h.state().orders.byId[id]!.remainingMs!;
      h.advance(1000);
      expect(h.state().orders.byId[id]!.remainingMs).toBe(remaining - 1000);
      expect(h.app.ui.page).toBe('orders');
      expect(h.root.querySelector('[data-testid=quick-orders-dialog]')).not.toBeNull();
    }
  });
});
