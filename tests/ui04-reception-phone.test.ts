// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { bpRatio } from '../src/domain';
import { fruitName } from '../src/ui/format';
import { sampleConfig, newState, withCustomerOffers } from './helpers';
import { driver } from './t4-helpers';
import { key, mount } from './t6-helpers';

function fixture() {
  const config = sampleConfig();
  config.customers.firstVisitMs = { min: 1000, max: 1000 };
  config.customers.conversion = { gift: bpRatio(10000), giftMatched: bpRatio(10000), recommend: bpRatio(10000), purchase: bpRatio(10000), purchaseMatched: bpRatio(10000) };
  const state = newState(config);
  state.inventory.fruits.apple = 50;
  state.inventory.remainders.apple = 20;
  const d = driver(config, state);
  d.ok({ type: 'StartCustomerFlow' }); d.advance(1000);
  return { config, state: d.s() };
}

const arrow = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

describe('UI-04 接待子页的事务和焦点', () => {
  it('入口/水果选择/返回/Esc只导航；确认取消回原按钮，外层关闭回场景opener', async () => {
    const h = await mount(fixture());
    const original = structuredClone(h.state());
    h.click('[data-testid=hs-visit]');
    expect(h.root.querySelector('[data-testid=scene-character]')?.getAttribute('data-activity')).toBe('greeting');
    const open = h.root.querySelector<HTMLElement>('[data-testid=visit-open-gift]')!;
    open.click();
    expect(document.activeElement?.textContent).toBe('请他尝果');
    h.click('[data-testid=visit-gift-btn-apple]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.state()).toEqual(original);
    h.click('[data-testid=visit-gift-confirm]');
    key({ key: 'Escape' });
    expect(document.activeElement?.getAttribute('data-testid')).toBe('visit-gift-confirm');
    key({ key: 'Escape' });
    expect(h.app.ui.visitView).toBe('home');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('visit-open-gift');
    h.click('[data-testid=visit-open-recommend]');
    expect(h.state()).toEqual(original);
    key({ key: 'Escape' });
    expect(document.activeElement?.getAttribute('data-testid')).toBe('visit-open-recommend');
    h.click('[data-testid=visit-open-gift]'); h.click('[data-testid=drawer-close]');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('hs-visit');
    expect(h.state()).toEqual(original);
  });

  it('选择确认期间暂停；返回后过期回接待热点，旧按钮不能扣果或转化', async () => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-visit]');h.click('[data-testid=visit-open-gift]');h.click('[data-testid=visit-gift-btn-apple]');h.click('[data-testid=visit-gift-confirm]');
    const confirm = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    const rng = structuredClone(h.state().customers.rng.conversion);
    const visitId = h.state().customers.activeVisitId!;
    const remaining = h.state().customers.visits[visitId]!.remainingMs!;
    h.advance(h.config.customers.waitMs);
    expect(h.state().customers.visits[visitId]!.remainingMs).toBe(remaining);
    expect(h.root.querySelector('[data-testid=dialog-confirm]')).toBe(confirm);
    key({ key: 'Escape' }); // 关确认仍在选择中，第二次Esc返回接待后续原剩余。
    key({ key: 'Escape' });
    expect(h.app.ui.visitView).toBe('home');
    h.advance(remaining);
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.app.ui.page).toBe('scene');
    expect(h.text()).toContain('等不到招呼');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('hs-reception');
    confirm.click();
    expect(h.state().inventory.fruits.apple).toBe(50);
    expect(h.state().customers.rng.conversion).toEqual(rng);
    expect(h.root.querySelector('[data-testid=scene-character]')?.getAttribute('data-activity')).toBe('repair');
  });

  it('确认库存冲突实时禁用，保存失败不显示成功、不扣果、不改随机流', async () => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-visit]');h.click('[data-testid=visit-open-gift]');h.click('[data-testid=visit-gift-btn-apple]');h.click('[data-testid=visit-gift-confirm]');
    const before = structuredClone(h.state());
    h.storage.failWrites = true;h.click('[data-testid=dialog-confirm]');
    expect(h.state()).toEqual(before);
    expect(h.text('[data-testid=visit-block]')).toContain('尚未保存');
    expect(h.text()).not.toContain('尝了苹果');
    h.storage.failWrites = false;h.game.retrySave();
    h.click('[data-testid=visit-gift-confirm]');
    expect(h.game.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 50 }).ok).toBe(true);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.disabled).toBe(true);
    expect(h.text('[data-testid=dialog]')).toContain('不足');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().customers.rng.conversion).toEqual(before.customers.rng.conversion);
  });

  it.each(['gift', 'recommend'] as const)('%s最终动作最多一次，刷新不重扣/重抽，真实结果同步手机库存', async (method) => {
    const h = await mount(fixture());
    const initial = h.state(); const id = initial.customers.activeVisitId!;
    h.click('[data-testid=hs-visit]');h.click(`[data-testid=visit-open-${method}]`);
    if (method === 'gift') {h.click('[data-testid=visit-gift-btn-apple]');h.click('[data-testid=visit-gift-confirm]');}
    else {h.click('[data-testid=visit-purchase-btn-apple]');h.click('[data-testid=visit-purchase-confirm]');}
    const action = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    action.click();action.click();
    expect(h.state().inventory.fruits.apple).toBe(49);
    expect(h.state().customers.visits[id]!.interaction?.kind).toBe(method === 'gift' ? 'gift' : 'purchase');
    expect(h.state().customers.activeVisitId).toBeNull();
    expect(h.text()).toContain('加入了街坊群');
    const after = structuredClone(h.state());
    h.game.close();const loaded = await mount({config:h.config,storage:h.storage});
    expect(loaded.state()).toEqual(after);
    loaded.click('[data-testid=scene-order-note]');
    expect(loaded.text('[data-testid=phone-stock-apple]')).toContain('49 个');
    expect(loaded.text('[data-testid=phone-stock-apple]')).not.toContain('尾数');
  });
});

describe('UI-04 手机同源库存和嵌套页签', () => {
  it('未知偏好在客户卡及接待身份不泄露，已知客户只有一个偏好标签', async () => {
    const h = await mount(fixture());const id=h.state().customers.activeVisitId!;const customer=h.state().customers.byId[h.state().customers.visits[id]!.customerId]!;
    h.click('[data-testid=hs-visit]');
    expect(h.text('[data-testid=visit-identity]')).not.toContain(fruitName(customer.preference.fruitId));
    h.click('[data-testid=visit-discover]');
    h.app.navigate('orders');h.click('#phone-tab-customers');
    const text=h.text(`[data-testid=phone-customer-${customer.id}]`);
    expect(text.split('偏好').length-1).toBe(1);
    expect(text).toContain(fruitName(customer.preference.fruitId));
  });

  it('嵌套订单页签有独立键盘/ARIA；接单交付后库存和焦点同步', async () => {
    const f=fixture(); f.state=withCustomerOffers(f.state, f.config); const order=f.state.orders.byId[f.state.orders.offered[0]!]!;
    for(const demand of order.demands) if(demand.kind==='fruit') f.state.inventory.fruits[demand.fruitId]=demand.qty+3;
    const h=await mount(f);h.app.navigate('orders');
    const tab=h.root.querySelector('#order-tab-history')!;arrow(tab,'Home');
    expect(h.app.ui.orderTab).toBe('active');expect(h.app.ui.phoneTab).toBe('orders');
    expect(document.activeElement?.id).toBe('order-tab-active');
    expect(h.root.querySelector('#order-panel')?.getAttribute('aria-labelledby')).toBe('order-tab-active');
    expect(h.root.querySelector('#order-tab-offered')).toBeNull();
    arrow(h.root.querySelector('#order-tab-active')!,'Home');
    h.click('#phone-tab-chat');
    h.click(`[data-action=order-accept][data-arg=${order.id}]`);h.click('[data-testid=dialog-confirm]');
    expect(document.activeElement?.id).toBe('phone-tab-chat'); h.click('#phone-tab-orders');
    h.click(`[data-action=order-deliver][data-arg=${order.id}]`);h.click('[data-testid=dialog-confirm]');
    expect(document.activeElement?.id).toBe('order-tab-history');
    for(const demand of order.demands) if(demand.kind==='fruit') expect(h.text(`[data-testid=phone-stock-${demand.fruitId}]`)).toContain('3 个');
    expect(h.root.querySelector('#order-panel [data-action=order-deliver]')).toBeNull();
    h.click('[data-action=phone-stock]');h.advance(250);
    expect(h.root.querySelector('[data-action=phone-stock]')?.getAttribute('aria-expanded')).toBe('true');
  });
});
