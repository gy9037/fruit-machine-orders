// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../src/domain';
import { mount, newState } from './t6-helpers';
import { readPhone, phoneUnread } from '../src/app/phone-read';
import { createPrefs } from '../src/app/prefs';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';
import { driver } from './t4-helpers';

function fixture(joined = true) {
  const config = sampleConfig(), s = newState(config), c = config.customers.candidates[0]!;
  s.seq = 1; s.counters.customer = s.counters.visit = 1;
  s.wallet.cash = s.ledgerOpeningCash = 100000;
  for (const id of Object.keys(s.inventory.fruits)) s.inventory.fruits[id] = 1000;
  s.customers.byId.cu_000001 = { id: 'cu_000001', candidateKey: c.key, name: c.name,
    preference: { fruitId: c.preferenceFruitId, discovered: joined, discoveredByVisitId: joined ? 'vs_000001' : null },
    joined: joined ? { visitId: 'vs_000001', seq: 1, method: 'gift' } : null,
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0 };
  s.customers.visits.vs_000001 = { id: 'vs_000001', customerId: 'cu_000001', status: joined ? 'ended' : 'waiting', remainingMs: joined ? null : 90000,
    interaction: joined ? { kind: 'gift', fruitId: c.preferenceFruitId, qty: 1, converted: true } : null, endReason: joined ? 'converted' : null };
  if (!joined) { s.customers.started = true; s.customers.activeVisitId = 'vs_000001'; }
  const o = s.orders.byId[s.orders.offered[0]!]!;
  if (joined) { o.sourceKind = 'customer'; o.customerId = 'cu_000001'; }
  expect(checkInvariants(s, config)).toEqual([]);
  return { config, state: s, orderId: o.id };
}
const phone = '[data-testid=task-phone]';
const dot = (id: string) => `[data-testid=${id}]`;

describe('#255 real reminder outcomes and shared persisted read state', () => {
  it('ledger capacity/rollout of the last customer income cannot create unread, including reload', () => {
    const f = fixture(), d = driver(f.config, f.state);
    d.ok({ type: 'AcceptOrder', orderId: f.orderId });
    d.ok({ type: 'DeliverOrder', orderId: f.orderId });
    let read = readPhone(d.s(), undefined);
    const incomeSeq = read.customerLedgerSeq!;
    expect(incomeSeq).toBeGreaterThan(0);
    // Real unrelated transactions fill and then roll the bounded ledger.
    for (let i = 0; i < 501; i++) {
      d.ok({ type: 'InsertCoins', amountMinor: 1 });
      expect(phoneUnread(d.s(), read).customers).toBe(false);
      read = readPhone(d.s(), read);
    }
    expect(d.s().ledger).toHaveLength(500);
    expect(d.s().ledger.some(e => e.reason === 'order_reward')).toBe(false);
    expect(read.customerLedgerSeq).toBe(incomeSeq);
    const storage = new MemoryStorage();
    createPrefs(storage, false).set({ phoneRead: read });
    const restored = createPrefs(storage, false).get().phoneRead!;
    expect(restored.customerLedgerSeq).toBe(incomeSeq);
    expect(phoneUnread(d.s(), restored).customers).toBe(false);
  });
  it('upgrades the old full-ledger UI marker without a false red dot or losing a pending one', () => {
    const s = fixture().state;
    const current = readPhone(s, undefined);
    const mark = JSON.parse(current.latest.customers) as [unknown, number];
    const { customerLedgerSeq: _watermark, ...previous } = current;
    const legacy = { ...previous,
      latest: { ...current.latest, customers: JSON.stringify([mark[0], []]) } };
    expect(phoneUnread(s, legacy).customers).toBe(false);
    legacy.unread.customers = true;
    expect(phoneUnread(s, legacy).customers).toBe(true);
  });
  it('same-session backup restore rebaselines income so a lower-sequence new purchase still lights', () => {
    const restored = fixture().state, future = structuredClone(restored);
    // UI observation projections of a later purchase and a restored earlier save.
    future.seq = 50;
    future.ledger.push({ seq: 50, reason: 'customer_purchase', refId: 'vs_000001', delta: 25 });
    const oldRead = readPhone(future, undefined);
    const afterRestore = readPhone(restored, oldRead);
    expect(phoneUnread(restored, afterRestore).customers).toBe(false);
    const newPurchase = structuredClone(restored); newPurchase.seq = restored.seq + 1;
    newPurchase.ledger.push({ seq: newPurchase.seq, reason: 'customer_purchase', refId: 'vs_000001', delta: 25 });
    expect(phoneUnread(newPurchase, afterRestore).customers).toBe(true);
  });
  it('unseen arrival remains unread after dismissal and reload; actual new customer income is a profile change', async () => {
    const h = await mount(fixture(false));
    // Baseline has this visitor visible. End it, clear group, then let a real next arrival appear.
    expect(h.game.dispatch({ type: 'DismissVisit', visitId: 'vs_000001' }).ok).toBe(true); h.app.render();
    h.click('[data-testid=quick-order-overlay]'); h.click(`${phone} [data-action=phone-tab][data-arg=chat]`); h.click('[data-testid=quick-orders-close]');
    for (let i = 0; i < 180 && h.state().customers.activeVisitId === null; i++) h.advance(1000);
    const visitId = h.state().customers.activeVisitId!; expect(visitId).not.toBeNull();
    expect(h.root.querySelector(dot('phone-entry-dot'))).not.toBeNull();
    expect(h.game.dispatch({ type: 'DismissVisit', visitId }).ok).toBe(true); h.app.render();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage }); b.click('[data-testid=quick-order-overlay]');
    expect(b.root.querySelector(`${phone} ${dot('phone-chat-dot')}`)).not.toBeNull();
    b.click(`${phone} [data-action=phone-tab][data-arg=chat]`);
    expect(b.root.querySelector(`${phone} ${dot('phone-chat-dot')}`)).toBeNull();
  });
  it('customer purchase ledger changes light customers even when preference/join/fulfillment are unchanged; read flag persists', () => {
    const s = fixture().state, prefs = createPrefs(new MemoryStorage(), false);
    prefs.set({ phoneRead: readPhone(s, undefined) });
    // Isolated observation test: the UI consumes the same actual ledger fields as customerIncome.
    const after = structuredClone(s); after.seq = 2; after.ledger.push({ seq: 2, reason: 'customer_purchase', refId: 'vs_000001', delta: 25 });
    const unrelated = structuredClone(s);
    unrelated.ledger.push({ seq: 2, reason: 'order_reward', refId: s.orders.offered[1]!, delta: 100 });
    expect(phoneUnread(unrelated, readPhone(unrelated, prefs.get().phoneRead)).customers).toBe(false);
    unrelated.ledger.push({ seq: 3, reason: 'customer_purchase', refId: 'vs_missing', delta: 25 });
    expect(phoneUnread(unrelated, readPhone(unrelated, prefs.get().phoneRead)).customers).toBe(false);
    const marked = readPhone(after, prefs.get().phoneRead); expect(phoneUnread(after, marked).customers).toBe(true);
    const read = readPhone(after, marked, 'customers'); expect(phoneUnread(after, read).customers).toBe(false);
  });
  it('task entry stays red on opening, categories/rows show rewards, last claim extinguishes it and reload does not relight', async () => {
    const f = fixture(); f.state.tasks.guide = true; f.state.tasks.lifetime.fruitSpins = 10;
    const h = await mount(f);
    expect(h.root.querySelector(dot('task-entry-dot'))).not.toBeNull();
    h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector(dot('task-entry-dot'))).not.toBeNull();
    expect(h.root.querySelector(dot('task-category-beginner-dot'))).not.toBeNull();
    expect(h.root.querySelectorAll('.task-row.is-claimable')).toHaveLength(2);
    const before = h.state().wallet.cash;
    h.click('[data-task=beginner-guide] button');
    expect(h.root.querySelector(dot('task-entry-dot'))).not.toBeNull();
    h.click('[data-task=beginner-fruit-spins] button');
    expect(h.state().wallet.cash).toBe(before + 1000);
    expect(h.root.querySelector(dot('task-entry-dot'))).toBeNull();
    expect(h.root.querySelector(dot('task-category-beginner-dot'))).toBeNull();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage });
    expect(b.root.querySelector(dot('task-entry-dot'))).toBeNull();
  });
  it('existing records start read; accepted/delivered/cancelled orders light phone only, shared tabs clear and persist across reloads', async () => {
    const f = fixture(), h = await mount(f);
    expect(h.root.querySelector(dot('phone-entry-dot'))).toBeNull();
    expect(h.game.dispatch({ type: 'AcceptOrder', orderId: f.orderId }).ok).toBe(true); h.app.render();
    expect(h.root.querySelector(dot('phone-entry-dot'))).not.toBeNull();
    expect(h.root.querySelector(dot('task-entry-dot'))).toBeNull();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage });
    expect(b.root.querySelector(dot('phone-entry-dot'))).not.toBeNull();
    b.click('[data-testid=quick-order-overlay]'); // visible orders marks just this tab read
    expect(b.root.querySelector(`${phone} ${dot('phone-orders-dot')}`)).toBeNull();
    expect(b.root.querySelector(`${phone} ${dot('phone-chat-dot')}`)).not.toBeNull();
    b.click(`${phone} [data-action=phone-tab][data-arg=chat]`);
    expect(b.root.querySelector(dot('phone-entry-dot'))).toBeNull();
    b.click('[data-testid=quick-orders-close]');
    expect(b.game.dispatch({ type: 'DeliverOrder', orderId: f.orderId }).ok).toBe(true); b.app.render();
    expect(b.root.querySelector(dot('phone-entry-dot'))).not.toBeNull();
    b.app.navigate('orders');
    b.click('[data-region=drawer] [data-action=phone-tab][data-arg=orders]');
    expect(b.root.querySelector('[data-region=drawer] '+dot('phone-orders-dot'))).toBeNull();
    b.click('[data-region=drawer] [data-action=phone-tab][data-arg=chat]');
    b.click('[data-region=drawer] [data-action=phone-tab][data-arg=customers]');
    b.app.navigate('machine');
    b.app.dispose(); b.game.close();
    const c = await mount({ storage: b.storage });
    expect(c.root.querySelector(dot('phone-entry-dot'))).toBeNull();
    c.click('[data-testid=quick-order-overlay]');
    for (const id of ['chat', 'orders', 'customers']) expect(c.root.querySelector(`${phone} ${dot('phone-'+id+'-dot')}`)).toBeNull();
  });
  it('real preference discovery lights customers; prices never has a dot; timer countdown does not create notifications', async () => {
    const h = await mount(fixture(false));
    expect(h.root.querySelector(dot('phone-entry-dot'))).toBeNull();
    expect(h.game.dispatch({ type: 'DiscoverPreference', visitId: 'vs_000001' }).ok).toBe(true); h.app.render();
    h.click('[data-testid=quick-order-overlay]');
    expect(h.root.querySelector(`${phone} ${dot('phone-customers-dot')}`)).not.toBeNull();
    expect(h.root.querySelector(`${phone} ${dot('phone-prices-dot')}`)).toBeNull();
    h.click(`${phone} [data-action=phone-tab][data-arg=customers]`);
    expect(h.root.querySelector(dot('phone-entry-dot'))).toBeNull();
    h.click('[data-testid=quick-orders-close]'); h.advance(1000);
    expect(h.root.querySelector(dot('phone-entry-dot'))).toBeNull();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage }); expect(b.root.querySelector(dot('phone-entry-dot'))).toBeNull();
  });
});
