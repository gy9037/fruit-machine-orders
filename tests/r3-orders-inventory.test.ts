// @vitest-environment happy-dom
// R3 验收：订单/库存以账本、货架/纸箱呈现；场景书架上的账本可打开库存；
// 既有订单/库存状态、按钮与文案保持，不新增规则。
import { describe, expect, it } from 'vitest';
import { apply } from '../src/domain';
import type { Command } from '../src/domain';
import { newState, publicOrderConfig as sampleConfig, withCustomerOffers } from './helpers';
import { mount, key } from './t6-helpers';

describe('R3 订单与库存场景化', () => {
  it('场景仓库门直达库存账本，不再出现仓库中转页', async () => {
    const h = await mount();
    const door = h.root.querySelector<HTMLElement>('[data-testid=hs-warehouse]')!;
    expect(door.className).toContain('sc-warehouse-hit');
    expect(door.getAttribute('data-arg')).toBe('inventory');
    expect(h.root.querySelector('[data-testid=scene-warehouse]')).not.toBeNull();
    h.click('[data-testid=hs-warehouse]');
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=inventory-ledger]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=warehouse-hub]')).toBeNull();
    expect(h.root.querySelector('[data-testid=page-warehouse]')).toBeNull();
    expect(h.text()).not.toContain('返回仓库');
  });

  it('订单页只列已接和记录；请求只在群聊接拒，接后可交付取消', async () => {
    const h = await mount({ state: withCustomerOffers(newState()) });
    h.click('[data-action=nav][data-arg=orders]');
    const ledger = h.root.querySelector('[data-testid=order-ledger]')!;
    expect(ledger).not.toBeNull(); expect(ledger.textContent).toContain('暂无已接订单');
    expect(ledger.querySelectorAll('.order-card')).toHaveLength(0);
    expect(ledger.querySelectorAll('[role=tab]')).toHaveLength(2);
    expect(ledger.querySelector('[data-action=order-accept], [data-action=order-reject]')).toBeNull();
    h.click('#phone-tab-chat');
    expect(h.root.querySelector('#phone-panel-chat [data-action=order-reject]')).not.toBeNull();
    h.click('#phone-panel-chat [data-action=order-accept]'); h.click('[data-testid=dialog-confirm]');
    h.click('#phone-tab-orders');
    expect(h.root.querySelectorAll('[data-testid=order-ledger] .order-card')).toHaveLength(1);
    expect(h.root.querySelector('[data-testid=order-ledger] [data-action=order-deliver]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=order-ledger] [data-action=order-cancel]')).not.toBeNull();
  });

  it('履约中账本显示 active 订单与剩余时间，不是 0 张的空断言', async () => {
    const base = newState();
    const id = base.orders.offered[0]!;
    const r = apply(base, { type: 'AcceptOrder', orderId: id, meta: { sessionId: base.sessionId, seq: base.lastCommandSeq + 1 } } as Command, { config: sampleConfig() });
    if (!r.ok) throw new Error(r.reason);
    const h = await mount({ state: r.state });
    h.click('[data-action=nav][data-arg=orders]');
    h.click('[data-action=order-tab][data-arg=active]');
    expect(h.root.querySelectorAll('[data-testid=order-ledger] .order-card')).toHaveLength(1);
    expect(h.text('[data-testid=order-ledger]')).toContain('还剩');
    expect(h.root.querySelector(`[data-testid=order-${id}]`)).not.toBeNull();
  });

  it('库存账本按水果/材料（含旧杂物）/增强件分栏，保留水果回收与数量确认入口', async () => {
    const base = newState();
    const h = await mount({
      state: { ...base, inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, orange: 3 } } },
    });
    key({ key: '3', code: 'Digit3', altKey: true });
    expect(h.root.querySelector('[data-testid=inventory-ledger]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=inventory-ledger] [role=tab]')).toHaveLength(3);
    expect(h.root.querySelectorAll('.inv-card.fruit-crate').length).toBeGreaterThan(0);
    h.click('[data-action=inv-tab][data-arg=materials]');
    expect(h.root.querySelector('[data-testid=inventory-ledger]')?.textContent).toContain('尚无材料');
    h.click('[data-action=inv-tab][data-arg=components]');
    expect(h.root.querySelector('[data-testid=inventory-ledger]')?.textContent).toContain('增强件');

    h.click('[data-action=inv-tab][data-arg=fruits]');
    h.click('[data-action=inv-select][data-arg=orange]');
    h.click('[data-action=sell-fruit][data-arg=orange]');
    expect(h.text('[data-testid=dialog]')).toContain('减少 橘子');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.fruits.orange).toBe(2);
  });
});
