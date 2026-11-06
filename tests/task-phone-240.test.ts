// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../src/domain';
import { mount, newState } from './t6-helpers';
import { sampleConfig } from './helpers';

function fixture() {
  const config = sampleConfig(), s = newState(config), candidate = config.customers.candidates[0]!;
  s.seq = 1; s.counters.customer = s.counters.visit = 1;
  s.wallet.cash = s.ledgerOpeningCash = 100000;
  for (const id of Object.keys(s.inventory.fruits)) s.inventory.fruits[id] = 1000;
  s.customers.byId.cu_000001 = {
    id: 'cu_000001', candidateKey: candidate.key, name: candidate.name,
    preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 1, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
  };
  s.customers.visits.vs_000001 = { id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null, interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted' };
  const order = s.orders.byId[s.orders.offered[0]!]!; order.sourceKind = 'customer'; order.customerId = 'cu_000001';
  expect(checkInvariants(s, config)).toEqual([]);
  return { config, state: s, orderId: order.id, name: candidate.name };
}
const phone = '[data-testid=task-phone]';
describe('#240 左侧手机复用现有规则，实际可操作', () => {
  it('手机群聊接单、订单交付、群成员、客户和价目可用，关闭再开不丢状态', async () => {
    const f = fixture(), h = await mount(f); h.app.navigate('machine'); h.click('[data-testid=quick-order-overlay]');
    h.click(`${phone} [data-action=phone-tab][data-arg=chat]`);
    expect(h.text(phone)).toContain('街坊水果群'); expect(h.text(phone)).toContain(f.name);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('chat');
    const members = h.root.querySelector<HTMLDetailsElement>(`${phone} .phone-chat-people`)!;
    members.querySelector<HTMLElement>('summary')!.click(); expect(members.open).toBe(true);
    h.click(`${phone} [data-action=order-accept][data-arg=${f.orderId}]`);
    expect(h.app.ui.dialog?.id).toMatch(/^accept-/); h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.active).toContain(f.orderId);
    expect(document.activeElement?.getAttribute('data-action')).toBe('phone-tab');
    expect(document.activeElement?.getAttribute('data-arg')).toBe('chat');
    h.click(`${phone} [data-action=phone-tab][data-arg=orders]`);
    const before = h.state().wallet.cash;
    h.click(`${phone} [data-action=order-deliver][data-arg=${f.orderId}]`);
    expect(h.app.ui.dialog?.id).toMatch(/^deliver-/); h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[f.orderId]!.status).toBe('delivered');
    expect(h.state().wallet.cash).toBeGreaterThan(before);
    expect(h.state().tasks.lifetime.orders).toBe(1);
    for (const tab of ['customers', 'prices'] as const) {
      h.click(`${phone} [data-action=phone-tab][data-arg=${tab}]`);
      expect(h.root.querySelector(`${phone} #task-phone-phone-panel-${tab}`)?.hasAttribute('hidden')).toBe(false);
      expect(document.activeElement?.getAttribute('data-arg')).toBe(tab);
    }
    h.click('[data-testid=quick-orders-close]'); h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector(`${phone} [data-action=phone-tab][aria-selected=true]`)?.getAttribute('data-arg')).toBe('prices');
    expect(h.state().orders.byId[f.orderId]!.status).toBe('delivered');
    expect(h.app.ui.page).toBe('machine');
    expect(checkInvariants(h.state(), h.config)).toEqual([]);
  });
  it('群聊拒单确认后，焦点保持在可见群聊页签', async () => {
    const f = fixture(), h = await mount(f); h.click('[data-testid=quick-order-overlay]');
    h.click(`${phone} [data-action=phone-tab][data-arg=chat]`);
    h.click(`${phone} [data-action=order-reject][data-arg=${f.orderId}]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[f.orderId]!.status).toBe('rejected');
    expect(document.activeElement?.getAttribute('data-action')).toBe('phone-tab');
    expect(document.activeElement?.getAttribute('data-arg')).toBe('chat');
    expect(document.activeElement?.closest('[hidden]')).toBeNull();
  });
  it('手机整页背景与任务手机无重复ID或错位ARIA引用；文字和标签不泄内部编号', async () => {
    const h = await mount(fixture()); h.app.navigate('orders'); h.click('[data-testid=quick-order-overlay]');
    const ids = [...h.root.querySelectorAll('[id]')].map(e => e.id); expect(new Set(ids).size).toBe(ids.length);
    for (const tab of ['chat', 'orders', 'customers', 'prices'] as const) {
      h.click(`${phone} [data-action=phone-tab][data-arg=${tab}]`);
      const shell = h.root.querySelector(phone)!;
      for (const e of shell.querySelectorAll('[aria-controls], [aria-labelledby], [aria-describedby]')) {
        for (const attr of ['aria-controls', 'aria-labelledby', 'aria-describedby']) for (const id of e.getAttribute(attr)?.split(' ') ?? []) expect(shell.querySelector(`[id="${id}"]`)).not.toBeNull();
      }
      const text = [shell.textContent, ...[...shell.querySelectorAll('*')].flatMap(e => ['title', 'aria-label', 'alt'].map(a => e.getAttribute(a)))].join(' ');
      expect(text).not.toMatch(/\b(?:it|or|ord|cu|bx|vs)_\d+\b/);
    }
    const tab = h.root.querySelector<HTMLElement>(`${phone} [data-action=phone-tab][aria-selected=true]`)!;
    tab.focus(); tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(h.app.ui.phoneTab).toBe('chat'); expect(document.activeElement?.getAttribute('data-arg')).toBe('chat');
  });
});
