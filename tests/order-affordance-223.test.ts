import { offerOrders } from '../src/domain/orders';
// @vitest-environment happy-dom
// #223: explicitly synthetic preboot states, then real Game/UI transactions; no runtime asset grants.
import { describe, expect, it } from 'vitest';
import { createInitialState, createRng, pickWeighted } from '../src/domain';
import type { GameConfig } from '../src/domain';
import { sampleConfig, SEED, withOrderCustomer } from './helpers';
import { cid, world } from './regular-progress-helpers';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';

function fixture() {
  const config = sampleConfig();
  // Deterministic order scenario only; actual machine weights and payout rules are unchanged.
  for (const template of config.orders.templates) template.weight = template.id === 'small' ? 1 : 0;
  const state = world([{ joined: true, candidate: config.customers.candidates.findIndex(c => c.preferenceFruitId === 'apple') }], config);
  for (const id of state.orders.offered) Object.assign(state.orders.byId[id]!, { sourceKind: 'customer', customerId: cid(1) });
  return { config, state, id: state.orders.offered[0]! };
}
function button(h: Awaited<ReturnType<typeof mount>>, id: string, chat = false): HTMLButtonElement {
  return (h.root.querySelector('[data-testid=task-phone]') ?? h.root.querySelector('[data-region=drawer]')!).querySelector(`[data-testid=chat-request-${id}] [data-action=order-accept]`)!;
}
function note(h: Awaited<ReturnType<typeof mount>>, id: string, chat = false): HTMLElement | null {
  return (h.root.querySelector('[data-testid=task-phone]') ?? h.root.querySelector('[data-region=drawer]')!).querySelector(`[data-testid=chat-accept-note-${id}]`);
}
function restockRng(config: GameConfig) {
  // Select a synthetic initial RNG state whose next three real ordinary draws cover the stock.
  const goals: Array<[string, number]> = [['apple', 5], ['orange', 10], ['apple', 3]];
  for (let seed = 1; seed <= 100_000; seed++) {
    const initial = createRng([20261104, seed, 3, 4]); let rng = initial, matched = true;
    for (const [symbol, multiplier] of goals) {
      const draw = pickWeighted(rng, config.machine.stopWeights.weights); rng = draw.rng;
      const cell = config.machine.cells[draw.value]!;
      if (cell.symbolId !== symbol || cell.multiplier !== multiplier) { matched = false; break; }
    }
    if (matched) return initial;
  }
  throw new Error('No bounded restock seed');
}

describe('#223 order acceptance affordance', () => {
  it.each([false, true])('zero fruit can accept in full/compact group chat; compact=%s, reload and later real restock/delivery agree', async chat => {
    const f = fixture(); f.state.rng = restockRng(f.config);
    const h = await mount({ config: f.config, state: f.state, reducedMotion: true });
    h.app.navigate('orders'); h.click('#phone-tab-chat'); if (chat) { h.click('[data-testid=quick-order-overlay]'); h.click('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]'); }
    expect(Object.values(h.state().inventory.fruits).every(q => q === 0)).toBe(true);
    expect(button(h, f.id, chat).disabled).toBe(false);
    expect(note(h, f.id, chat)?.textContent).toContain('可先接单后备货');
    expect(button(h, f.id, chat).getAttribute('aria-describedby')).toBe(note(h, f.id, chat)?.id);
    const before = structuredClone(h.state());
    button(h, f.id, chat).click(); h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[f.id]!.status).toBe('active');
    expect(h.state().inventory).toEqual(before.inventory);
    expect(h.state().wallet).toEqual({ ...before.wallet, frozen: before.wallet.frozen + before.orders.byId[f.id]!.penalty });
    const accepted = structuredClone(h.state()); const storage = h.storage; h.app.dispose(); h.game.close();
    const again = await mount({ config: f.config, storage, reducedMotion: true }); again.app.navigate('orders');
    expect(again.state().orders.byId[f.id]).toEqual(accepted.orders.byId[f.id]);
    expect(again.state().wallet).toEqual(accepted.wallet);
    expect(again.game.dispatch({ type: 'DeliverOrder', orderId: f.id })).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT' });
    // Real commands generate the missing fruit; no inventory/pending result is injected after boot.
    for (const symbol of ['apple', 'orange', 'apple']) {
      expect(again.game.dispatch({ type: 'ClearBets' }).ok).toBe(true);
      expect(again.game.dispatch({ type: 'SetBet', symbolId: symbol, amount: 1 }).ok).toBe(true);
      expect(again.game.dispatch({ type: 'InsertCoins', amountMinor: 100 }).ok).toBe(true);
      expect(again.game.dispatch({ type: 'StartSpin' }).ok).toBe(true); again.runTimers();
      expect(again.state().machine.pendingSpin).toBeNull();
    }
    expect(again.state().inventory.fruits.apple).toBe(32); expect(again.state().inventory.fruits.orange).toBe(25);
    const stocked = structuredClone(again.state()); again.app.ui.orderTab = 'active'; again.app.render();
    again.click(`[data-action=order-deliver][data-arg=${f.id}]`); again.click('[data-testid=dialog-confirm]');
    expect(again.state().orders.byId[f.id]!.status).toBe('delivered');
    expect(again.state().inventory.fruits.apple).toBe(8); expect(again.state().inventory.fruits.orange).toBe(15);
    expect(again.state().wallet.cash).toBe(stocked.wallet.cash + stocked.orders.byId[f.id]!.reward);
    expect(again.state().wallet.frozen).toBe(0);
    const done = structuredClone(again.state()); again.app.dispose(); again.game.close();
    const final = await mount({ config: f.config, storage });
    expect(final.state().orders.byId[f.id]).toEqual(done.orders.byId[f.id]);
    expect(final.state().wallet).toEqual(done.wallet); expect(final.state().inventory).toEqual(done.inventory);
    final.app.dispose(); final.game.close();
  });

  it.each([false, true])('shows exact bond + reserve shortage, rather than blaming zero stock; compact=%s', async chat => {
    const f = fixture(); f.state.wallet.cash = f.state.ledgerOpeningCash = 299;
    const h = await mount({ config: f.config, state: f.state }); h.app.navigate('orders'); h.click('#phone-tab-chat'); if (chat) { h.click('[data-testid=quick-order-overlay]'); h.click('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]'); }
    expect(button(h, f.id, chat).disabled).toBe(true);
    expect(note(h, f.id, chat)?.textContent).toContain('冻结 2');
    expect(note(h, f.id, chat)?.textContent).toContain('保留 1');
    expect(note(h, f.id, chat)?.textContent).toContain('当前可用 2.99');
    expect(note(h, f.id, chat)?.textContent).not.toContain('库存不足');
    const before = structuredClone(h.state()); button(h, f.id, chat).click();
    expect(h.state()).toEqual(before); h.app.dispose(); h.game.close();
  });

  it('retains exact funds boundary: bond2 + reserve1 allows zero-stock acceptance', async () => {
    const f = fixture(); f.state.wallet.cash = f.state.ledgerOpeningCash = 300;
    const h = await mount({ config: f.config, state: f.state }); h.app.navigate('orders'); h.click('#phone-tab-chat');
    expect(button(h, f.id).disabled).toBe(false); button(h, f.id).click(); h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet).toMatchObject({ cash: 300, frozen: 200 });
    expect(h.state().orders.byId[f.id]!.status).toBe('active'); h.app.dispose(); h.game.close();
  });

  it('shows real capacity reason with no inventory requirement', async () => {
    const f = fixture(), d = driver(f.config, f.state);
    for (const id of f.state.orders.offered.slice(0, 2)) d.ok({ type: 'AcceptOrder', orderId: id });
    const id = d.s().orders.offered[0]!, h = await mount({ config: f.config, state: d.s() }); h.app.navigate('orders'); h.click('#phone-tab-chat');
    expect(button(h, id).disabled).toBe(true); expect(note(h, id)?.textContent).toContain('2/2');
    expect(note(h, id)?.textContent).toContain('履约中订单已达上限'); h.app.dispose(); h.game.close();
  });

  it('shows real teaching gate even with enough cash; no new bypass', async () => {
    const config = sampleConfig(); let state = createInitialState({ config, sessionId: 'teaching-order223', seed: SEED, createdOn: new Date().toLocaleDateString('en-CA') });
    state = offerOrders(withOrderCustomer(state, config), config, 4, state.seq).state;
    const id = state.orders.offered[0]!, h = await mount({ config, state }); h.app.navigate('orders'); h.click('#phone-tab-chat');
    expect(button(h, id).disabled).toBe(true); expect(note(h, id)?.textContent).toContain('请先完成修理任务');
    h.app.dispose(); h.game.close();
  });

  it('shows read-only session reason, not the stock warning', async () => {
    const f = fixture(), h = await mount({ config: f.config, state: f.state, locks: null }); h.app.navigate('orders'); h.click('#phone-tab-chat');
    expect(button(h, f.id).disabled).toBe(true); expect(note(h, f.id)?.textContent).toContain('只读');
    expect(note(h, f.id)?.textContent).not.toContain('库存不足'); h.app.dispose(); h.game.close();
  });
});
