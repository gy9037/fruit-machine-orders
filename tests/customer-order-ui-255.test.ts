// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mount, newState } from './t6-helpers';
import { bpRatio, createInitialState } from '../src/domain';
import { offerOrders } from '../src/domain/orders';
import { sampleConfig, SEED } from './helpers';
import { phoneMarks } from '../src/app/phone-read';

function joinedFixture() {
  const config = sampleConfig(), s = newState(config), c = config.customers.candidates[0]!;
  s.orders = { byId: {}, offered: [], active: [], history: [] };
  s.wallet.cash = s.ledgerOpeningCash = 100000;
  for (const id of Object.keys(s.inventory.fruits)) s.inventory.fruits[id] = 1000;
  s.seq = 1; s.counters.customer = s.counters.visit = 1;
  s.customers.byId.cu_000001 = { id: 'cu_000001', candidateKey: c.key, name: c.name,
    preference: { fruitId: c.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 1, method: 'gift' }, fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0 };
  s.customers.visits.vs_000001 = { id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null, interaction: { kind: 'gift', fruitId: c.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted' };
  return { config, state: offerOrders(s, config, 2, s.seq).state };
}
const phone = '[data-testid=task-phone]';
describe('#255 requests only in chat, accepted contracts only in order views', () => {
  it('retains old hidden public records without unread or acceptance, and refills a full old pool', async () => {
    const f = joinedFixture(), old = newState(f.config);
    f.state.orders = structuredClone(old.orders); f.state.counters.order = old.counters.order;
    f.state.rng = old.rng; f.state.schemaVersion = 13;
    const original = structuredClone(f.state.orders), h = await mount(f);
    expect(h.state().orders).toEqual(original);
    expect(h.root.querySelector('[data-testid=scene-order-note]')?.getAttribute('aria-label')).toContain('暂时没有新预定');
    expect(h.root.querySelector('[data-testid=phone-entry-dot]')).toBeNull();
    h.click('[data-testid=quick-order-overlay]'); h.click(phone + ' [data-action=phone-tab][data-arg=chat]');
    for (const id of original.offered) {
      expect(h.root.querySelector(phone + ' [data-action=order-accept][data-arg=' + id + ']')).toBeNull();
      expect(h.game.dispatch({ type: 'AcceptOrder', orderId: id }).ok).toBe(false);
      expect(h.game.dispatch({ type: 'RejectOrder', orderId: id }).ok).toBe(false);
      expect(h.state().orders.byId[id]).toEqual(original.byId[id]);
    }
    const withoutPublic = structuredClone(h.state()); withoutPublic.orders = { offered: [], active: [], history: [], byId: {} };
    expect(phoneMarks(h.state())).toEqual(phoneMarks(withoutPublic));
    h.advance(f.config.orders.refillIntervalMs);
    for (const id of original.offered) expect(h.state().orders.byId[id]).toEqual(original.byId[id]);
    const requests = h.state().orders.offered.filter(id => h.state().orders.byId[id]!.sourceKind === 'customer');
    expect(requests).toHaveLength(2);
    for (const id of requests) expect(h.root.querySelector(phone + ' [data-action=order-accept][data-arg=' + id + ']')).not.toBeNull();
    h.click('[data-testid=quick-orders-close]'); h.app.navigate('orders');
    expect(h.root.querySelector('.phone-panel-orders [data-action=order-accept]')).toBeNull();
  });
  it('production fresh empty group/orders have honest empty text and no acceptance entry', async () => {
    const config = sampleConfig(); const h = await mount({ config, state: createInitialState({ sessionId: 'empty-ui', seed: SEED, config }) });
    h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector(`${phone} .phone-panel-orders [data-action=order-accept]`)).toBeNull();
    h.click(`${phone} [data-action=phone-tab][data-arg=chat]`);
    expect(h.text(phone)).toContain('群里还没有客户，因此没有订单');
    h.click(`${phone} [data-action=phone-tab][data-arg=orders]`);
    expect(h.text(phone)).toContain('暂无已接订单');
    expect(h.root.querySelector(`${phone} [data-action=order-tab][data-arg=offered]`)).toBeNull();
  });
  it('chat accepts, order views show it, deliver settles original reward and frozen balance; cancelling/expiring makes orders unread', async () => {
    const f = joinedFixture(), h = await mount(f), id = h.state().orders.offered[0]!;
    h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector(`${phone} .phone-panel-orders [data-action=order-accept]`)).toBeNull();
    h.click(`${phone} [data-action=phone-tab][data-arg=chat]`);
    h.click(`${phone} .phone-panel-chat [data-action=order-accept][data-arg=${id}]`); h.click('[data-testid=dialog-confirm]');
    expect(h.root.querySelector(`${phone} [data-testid=phone-orders-dot]`)).not.toBeNull();
    h.click(`${phone} [data-action=phone-tab][data-arg=orders]`);
    expect(h.root.querySelector(`${phone} [data-testid=phone-orders-dot]`)).toBeNull();
    expect(h.root.querySelector(`${phone} [data-action=order-deliver][data-arg=${id}]`)).not.toBeNull();
    const before = h.state().wallet.cash, reward = h.state().orders.byId[id]!.reward;
    h.click(`${phone} [data-action=order-deliver][data-arg=${id}]`); h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(before + reward); expect(h.state().wallet.frozen).toBe(0);
    const next = h.state().orders.offered[0]!;
    h.click(`${phone} [data-action=phone-tab][data-arg=chat]`); h.click(`${phone} .phone-panel-chat [data-action=order-accept][data-arg=${next}]`); h.click('[data-testid=dialog-confirm]');
    h.click(`${phone} [data-action=phone-tab][data-arg=orders]`); h.click(`${phone} [data-action=phone-tab][data-arg=prices]`);
    expect(h.game.dispatch({ type: 'CancelOrder', orderId: next }).ok).toBe(true); h.app.render();
    expect(h.root.querySelector(`${phone} [data-testid=phone-orders-dot]`)).not.toBeNull();
    h.click('[data-testid=quick-orders-close]'); h.app.navigate('orders');
    expect(h.root.querySelector('[data-region=drawer] .phone-panel-orders [data-action=order-accept]')).toBeNull();
    expect(h.root.querySelector('[data-region=drawer] .phone-panel-orders [data-action=order-reject]')).toBeNull();
  });
  it('actual old-customer purchase updates the customer unread, then viewing clears it across reload', async () => {
    const f = joinedFixture(), s = f.state;
    f.config.customers.conversion.purchase = f.config.customers.conversion.purchaseMatched = bpRatio(10000);
    s.counters.visit = 2; s.customers.activeVisitId = 'vs_000002'; s.customers.started = true;
    s.customers.visits.vs_000002 = { id: 'vs_000002', customerId: 'cu_000001', status: 'waiting', remainingMs: 90000, interaction: null, endReason: null };
    const before = structuredClone(s.customers.byId.cu_000001), h = await mount(f);
    const result = h.game.dispatch({ type: 'RecommendPurchase', visitId: 'vs_000002', fruitId: before!.preference.fruitId });
    expect(result.ok).toBe(true); expect(h.state().ledger.at(-1)?.reason).toBe('customer_purchase');
    expect(h.state().customers.byId.cu_000001).toEqual(before);
    h.app.render(); h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector(`${phone} [data-testid=phone-customers-dot]`)).not.toBeNull();
    h.click(`${phone} [data-action=phone-tab][data-arg=customers]`);
    expect(h.root.querySelector(`${phone} [data-testid=phone-customers-dot]`)).toBeNull();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage }); b.click('[data-testid=quick-order-overlay]');
    expect(b.root.querySelector(`${phone} [data-testid=phone-customers-dot]`)).toBeNull();
  });
  it('a real deadline expiry lights orders and persists unread until that page is opened', async () => {
    const f = joinedFixture(), id = f.state.orders.offered[0]!;
    f.state.orders.byId[id]!.durationMs = 1000;
    const h = await mount(f); expect(h.game.dispatch({ type: 'AcceptOrder', orderId: id }).ok).toBe(true);
    h.click('[data-testid=quick-order-overlay]'); // reads acceptance
    h.click(`${phone} [data-action=phone-tab][data-arg=prices]`);
    h.advance(1000); expect(h.state().orders.byId[id]!.status).toBe('expired');
    expect(h.root.querySelector(`${phone} [data-testid=phone-orders-dot]`)).not.toBeNull();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage }); expect(b.root.querySelector('[data-testid=phone-entry-dot]')).not.toBeNull();
    b.click('[data-testid=quick-order-overlay]'); expect(b.root.querySelector(`${phone} [data-testid=phone-orders-dot]`)).toBeNull();
  });
  it('daily and lifetime category dots reflect real claimability and last reward extinguishes the task entry', async () => {
    const f = joinedFixture(); f.state.tasks.lifetime.spins = 500; f.state.tasks.daily.counters.spins = 10;
    const h = await mount(f); h.click('[data-testid=quick-order-overlay]');
    for (const category of ['daily', 'lifetime']) expect(h.root.querySelector(`[data-testid=task-category-${category}-dot]`)).not.toBeNull();
    h.click('[data-action=task-tab][data-arg=daily]'); h.click('[data-task=daily-spins-10] button');
    expect(h.root.querySelector('[data-testid=task-entry-dot]')).not.toBeNull();
    h.click('[data-action=task-tab][data-arg=lifetime]'); h.click('[data-task=lifetime-spins-500] button');
    expect(h.root.querySelector('[data-testid=task-entry-dot]')).toBeNull();
    expect(h.state().ledger.filter(e => e.reason === 'task_reward').map(e => e.delta)).toEqual([200, 1000]);
  });

});
