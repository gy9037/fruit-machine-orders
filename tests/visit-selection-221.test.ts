// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { driver } from './t4-helpers';
import { mountPublicContract as mount, newState } from './t6-helpers';
import { sampleConfig } from './helpers';

async function setup(remaining?: number) {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1000, max: 1000 };
  const state = newState(config, 'visit-selection-221');
  state.wallet.cash = state.ledgerOpeningCash = 100000;
  state.inventory.fruits.apple = 4;
  const d = driver(config, state); d.ok({ type: 'StartCustomerFlow' }); d.advance(1000);
  const visitId = d.s().customers.activeVisitId!;
  if (remaining !== undefined) d.s().customers.visits[visitId]!.remainingMs = remaining;
  const h = await mount({ config, state: d.s() });
  h.app.navigate('visit'); h.advance(0);
  return { h, visitId, remaining: () => h.state().customers.visits[visitId]!.remainingMs };
}

describe('#221 选择状态只冻结当前访客', () => {
  it.each(['gift', 'recommend'] as const)('reconcile也撤销%s的旧确认层，恢复计时不保留旧提交意图', async view => {
    const { h, remaining } = await setup();
    h.app.handle('visit-view', view);
    h.app.handle(view === 'gift' ? 'visit-select' : 'visit-purchase-select', 'apple');
    h.app.handle(view === 'gift' ? 'visit-gift' : 'visit-purchase', 'apple');
    expect(h.app.ui.dialog).not.toBeNull();
    const frozen = remaining()!; h.game.flush();
    expect(h.game.reconcile().mode).toBe('writer');
    expect(h.app.ui.visitView).toBe('home'); expect(h.app.ui.dialog).toBeNull();
    expect(h.root.querySelector('[data-testid=dialog-confirm]')).toBeNull();
    h.advance(500); expect(remaining()).toBe(frozen - 500);
    h.app.handle('dialog-confirm', ''); expect(h.state().inventory.fruits.apple).toBe(4);
  });
  it.each(['gift', 'recommend'] as const)('同会话reconcile采纳新状态后%s选择回home，与临时暂停清除一致', async view => {
    const { h, remaining } = await setup();
    h.app.handle('visit-view', view); h.advance(1000);
    const frozen = remaining()!; h.game.flush();
    expect(h.game.reconcile().mode).toBe('writer');
    expect(h.app.ui.visitView).toBe('home');
    expect(h.root.querySelector('[data-testid=visit-timer-paused]')).toBeNull();
    h.advance(500); expect(remaining()).toBe(frozen - 500);
  });
  it('从选择页打开订单弹层不解除暂停，关闭回原选择后才按返回恢复', async () => {
    const { h, remaining } = await setup();
    h.app.handle('visit-view', 'gift'); const frozen = remaining()!;
    h.click('[data-testid=quick-order-overlay]'); h.advance(1000);
    expect(remaining()).toBe(frozen); expect(h.app.ui.visitView).toBe('gift');
    h.click('[data-testid=quick-orders-close]');
    expect(h.app.ui.page).toBe('visit'); expect(h.app.ui.visitView).toBe('gift');
    h.app.handle('visit-view', 'home'); h.advance(500);
    expect(remaining()).toBe(frozen - 500);
  });
  it.each(['gift', 'recommend'] as const)('%s 跨原到期不走客，返回从剩余继续，订单照常计时', async view => {
    const { h, visitId, remaining } = await setup();
    const orderId = h.state().orders.offered[0]!;
    expect(h.game.dispatch({ type: 'AcceptOrder', orderId }).ok).toBe(true);
    h.advance(1000);
    const beforeEntry = remaining()!;
    h.tick(250); h.app.handle('visit-view', view);
    const frozen = remaining()!;
    expect(frozen).toBe(beforeEntry - 250);
    expect(h.text('[data-testid=visit-timer-paused]')).toContain('已暂停');
    const orderBefore = h.state().orders.byId[orderId]!.remainingMs!;
    const delta = frozen + 1000;
    h.advance(delta);
    expect(h.state().customers.activeVisitId).toBe(visitId);
    expect(remaining()).toBe(frozen);
    const order = h.state().orders.byId[orderId]!;
    expect(order.status === 'active' ? order.remainingMs : 0).toBe(Math.max(0, orderBefore - delta));
    h.app.handle('visit-view', view); expect(remaining()).toBe(frozen);
    h.app.handle('visit-view', 'home'); expect(remaining()).toBe(frozen);
    h.advance(frozen - 1); expect(remaining()).toBe(1);
    h.advance(1); expect(h.state().customers.visits[visitId]!.status).toBe('ended');
    expect(h.state().customers.activeVisitId).toBeNull();
  });

  it.each(['close', 'navigate', 'dispose'] as const)('%s 离开选择即续剩余，不永久暂停', async how => {
    const { h, remaining } = await setup();
    h.app.handle('visit-view', 'gift'); const frozen = remaining()!; h.advance(1000); expect(remaining()).toBe(frozen);
    if (how === 'close') h.app.closeDrawer();
    if (how === 'navigate') h.app.navigate('inventory');
    if (how === 'dispose') h.app.dispose();
    h.advance(500); expect(remaining()).toBe(frozen - 500);
  });

  it('暂停访客时搜箱仍完成，错误/旧visitId不暂停新的时域', async () => {
    const { h, visitId, remaining } = await setup();
    expect(h.game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' }).ok).toBe(true);
    h.app.handle('visit-view', 'recommend'); const frozen = remaining()!;
    h.advance(60000);
    expect(h.state().boxes).toBeNull(); expect(remaining()).toBe(frozen);
    expect(h.game.setVisitSelection('not-current')).toBe(false);
    h.advance(500); expect(remaining()).toBe(frozen - 500);
    expect(h.state().customers.activeVisitId).toBe(visitId);
  });

  it('已到期前的空帧先结清，不能靠打开选择救回已结束访客', async () => {
    const { h, visitId } = await setup(500);
    h.tick(501); h.app.handle('visit-view', 'gift');
    expect(h.state().customers.visits[visitId]!.status).toBe('ended');
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=visit-gifts]')).toBeNull();
  });

  it('赠尝只结算一次，旧选择ID不会冻结结束来访后的调度', async () => {
    const { h, visitId } = await setup();
    h.app.handle('visit-view', 'gift'); h.advance(1000);
    h.app.handle('visit-select', 'apple'); h.app.handle('visit-gift', 'apple'); h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.fruits.apple).toBe(3);
    expect(h.state().customers.visits[visitId]!.status).toBe('ended');
    const before = structuredClone(h.state());
    h.app.handle('visit-gift', 'apple');
    expect(h.state().inventory.fruits.apple).toBe(3);
    expect(h.state().wallet).toEqual(before.wallet);
    const elapsed = h.state().timers.visitElapsedMs;
    h.advance(1000); expect(h.state().timers.visitElapsedMs).toBe(elapsed + 1000);
  });

  it('刷新只恢复保存的剩余，不持久化选择/暂停标志', async () => {
    const { h, visitId, remaining } = await setup();
    h.advance(1000); h.app.handle('visit-view', 'recommend');
    const frozen = remaining()!; h.advance(10000); h.game.flush();
    const payload = h.state();
    expect(Object.keys(payload)).not.toContain('visitSelectionId');
    h.app.dispose(); h.game.close();
    const again = await mount({ config: h.config, storage: h.storage });
    expect(again.app.ui.visitView).toBe('home');
    expect(again.state().customers.visits[visitId]!.remainingMs).toBe(frozen);
    again.advance(500); expect(again.state().customers.visits[visitId]!.remainingMs).toBe(frozen - 500);
  });
});
