// @vitest-environment happy-dom
// v0.6 2c-2b：手机社群四页签。覆盖默认订单入口、群聊真实动态、客户记录、价目、
// flag 关闭空态、抽屉焦点/返回；不测试聊天发送、好感/关系或最终皮肤。

import { describe, expect, it } from 'vitest';
import type { Customer, GameConfig, GameState, Visit } from '../src/domain';
import { mount, key } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

/** 只保留两位候选，开启客户流程；其余数值沿用样例。 */
function phoneConfig(): GameConfig {
  const config = structuredClone(sampleConfig());
  config.features.customerFlow = true;
  config.customers.candidates = config.customers.candidates.slice(0, 2);
  return config;
}

function phoneConfigOff(): GameConfig {
  const config = structuredClone(sampleConfig());
  config.features.customerFlow = false;
  return config;
}

function customer(
  id: string,
  candidate: GameConfig['customers']['candidates'][number],
  joined: boolean,
  discovered: boolean,
  cooldownUntilMs = 0,
): Customer {
  return {
    id,
    candidateKey: candidate.key,
    name: candidate.name,
    preference: {
      fruitId: candidate.preferenceFruitId,
      discovered,
      discoveredByVisitId: discovered ? 'vs_000001' : null,
    },
    joined: joined ? { visitId: 'vs_000001', seq: 1, method: 'gift' } : null,
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs,
  };
}

function seededPhone(): { config: GameConfig; state: GameState } {
  const config = phoneConfig();
  const [first, second] = config.customers.candidates;
  expect(first).toBeDefined();
  expect(second).toBeDefined();
  const state = newState(config, 'phone-ui');
  state.seq = 5;
  state.counters = { ...state.counters, customer: 2, visit: 2 };
  const ended: Visit = {
    id: 'vs_000001',
    customerId: 'cu_000001',
    status: 'ended',
    remainingMs: null,
    interaction: { kind: 'gift', fruitId: first!.preferenceFruitId, qty: 1, converted: true },
    endReason: 'converted',
  };
  const waiting: Visit = {
    id: 'vs_000002',
    customerId: 'cu_000002',
    status: 'waiting',
    remainingMs: config.customers.waitMs,
    interaction: null,
    endReason: null,
  };
  state.customers = {
    ...state.customers,
    started: true,
    nextVisitAtMs: 0,
    byId: {
      cu_000001: customer('cu_000001', first!, true, true),
      cu_000002: customer('cu_000002', second!, false, false, config.customers.revisitCooldownMs),
    },
    visits: { vs_000001: ended, vs_000002: waiting },
    activeVisitId: 'vs_000002',
  };
  state.timers.visitElapsedMs = 1_000;
  state.inventory = {
    ...state.inventory,
    fruits: { ...state.inventory.fruits, [first!.preferenceFruitId]: 2 },
    remainders: { ...state.inventory.remainders, [first!.preferenceFruitId]: 10 },
  };
  return { config, state };
}

function openPhone(h: Awaited<ReturnType<typeof mount>>): void {
  h.click('[data-testid=scene-order-note]');
  expect(h.app.ui.page).toBe('orders');
}

describe('手机社群外壳', () => {
  it('柜台手机打开独立手机层，默认“预定”，四页签可切换并保留返回焦点', async () => {
    const h = await mount({ config: phoneConfigOff() });
    const opener = h.root.querySelector<HTMLElement>('[data-testid=scene-order-note]')!;
    opener.focus();
    openPhone(h);
    expect(h.root.querySelector('.drawer')?.classList.contains('drawer-phone')).toBe(true);
    expect(h.root.querySelector('[data-testid=phone-shell]')).not.toBeNull();
    const tabs = [...h.root.querySelectorAll<HTMLElement>('.phone-tabs [role=tab]')];
    expect(tabs).toHaveLength(4);
    expect(tabs.map((tab) => tab.getAttribute('aria-controls'))).toEqual([
      'phone-panel-chat',
      'phone-panel-orders',
      'phone-panel-customers',
      'phone-panel-prices',
    ]);
    for (const tab of tabs) expect(h.root.querySelector(`#${tab.getAttribute('aria-controls')}`)).not.toBeNull();
    expect(h.root.querySelector('#phone-tab-orders')?.getAttribute('aria-selected')).toBe('true');
    expect(h.root.querySelector('#phone-tab-orders')?.getAttribute('tabindex')).toBe('0');
    expect(h.root.querySelector('#phone-tab-chat')?.getAttribute('tabindex')).toBe('-1');
    expect(h.text('[data-testid=phone-shell] h1')).toBe('订单');
    expect(h.root.querySelector('#phone-panel-orders:not([hidden]) [data-testid=order-ledger]')).not.toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');

    h.click('#phone-tab-chat');
    expect(h.app.ui.phoneTab).toBe('chat');
    expect(h.text('[data-testid=phone-shell] h1')).toBe('街坊水果群');
    expect(h.root.querySelector('#phone-tab-chat')?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(h.root.querySelector('#phone-tab-chat'));
    expect(h.text('[data-testid=phone-chat-empty]')).toContain('客户来访还没开始');

    h.click('#phone-tab-prices');
    expect(h.app.ui.phoneTab).toBe('prices');
    expect(h.text('[data-testid=phone-prices]')).toContain('苹果');
    expect(h.root.querySelector('[data-testid=phone-price-apple]')).not.toBeNull();
    expect(h.text('[data-testid=phone-prices]')).toContain('币/个');
    expect(h.root.querySelector('[data-testid=phone-price-item-phillips_screwdriver]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=phone-price-box-scrap]')).toBeNull();

    key({ key: 'Escape' });
    expect(h.app.ui.page).toBe('scene');
    expect(document.activeElement).toBe(opener);

    // 从场景热点重开手机回到“预定”，不保留上次的客户/价目页。
    h.click('[data-testid=scene-order-note]');
    expect(h.app.ui.phoneTab).toBe('orders');
    expect(h.text('[data-testid=phone-shell] h1')).toBe('订单');
    key({ key: 'Escape' });
  });

  it('页签支持左右方向键和 Home/End，焦点跟随选中页签', async () => {
    const h = await mount();
    openPhone(h);
    const orders = h.root.querySelector<HTMLElement>('#phone-tab-orders')!;
    orders.focus();
    orders.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(h.app.ui.phoneTab).toBe('customers');
    expect(document.activeElement).toBe(h.root.querySelector('#phone-tab-customers'));
    h.root
      .querySelector<HTMLElement>('#phone-tab-customers')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(h.app.ui.phoneTab).toBe('prices');
    expect(document.activeElement).toBe(h.root.querySelector('#phone-tab-prices'));
    h.root
      .querySelector<HTMLElement>('#phone-tab-prices')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(h.app.ui.phoneTab).toBe('chat');
    expect(document.activeElement).toBe(h.root.querySelector('#phone-tab-chat'));
  });

  it('客户列表只读真实人物记录：入群方式、偏好发现、在店、再访冷却；没有关系分', async () => {
    const { config, state } = seededPhone();
    const h = await mount({ config, state });
    openPhone(h);
    h.click('#phone-tab-customers');
    const text = h.text('[data-testid=phone-customers]');
    expect(text).toContain('老陈');
    expect(text).toContain('苹果');
    expect(text).toContain('小满');
    expect(text).toContain('正在门口');
    expect(text).toContain('再访冷却');
    expect(text).toContain('不是利润');
    expect(h.root.querySelector('[data-testid=phone-customer-cu_000001]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=phone-customer-cu_000002]')?.textContent).not.toContain('偏好：橙子');
  });

  it('群聊只显示已发生动态和真实成员，不生成聊天记录', async () => {
    const { config, state } = seededPhone();
    const h = await mount({ config, state });
    openPhone(h);
    h.click('#phone-tab-chat');
    const feed = h.text('[data-testid=phone-chat]');
    expect(feed).toContain('老陈');
    expect(feed).toContain('加入了街坊群');
    expect(feed).toContain('小满');
    expect(feed).toContain('正在门口等候');
    expect(feed).not.toContain('最近客户交付'); // 没有真实交付，不补假消息
        expect(feed).not.toMatch(/你好|在吗|收到/);
    expect(h.root.querySelector('[data-testid=phone-chat-members]')).not.toBeNull();
    expect(h.root.querySelector('[data-action=nav][data-arg=visit]')).not.toBeNull();
  });

  it('价目读取配置单价与真实库存尾数；无客户流程时客户页为空态但不影响订单和价目', async () => {
    const { config, state } = seededPhone();
    const h = await mount({ config, state });
    openPhone(h);
    h.click('#phone-tab-prices');
    const price = h.text('[data-testid=phone-price-apple]');
    expect(price).toContain('0.25');
    expect(price).toContain('2');
    expect(h.text('[data-testid=phone-prices]')).not.toContain('尾数');
    expect(h.root.querySelector('[data-testid=phone-price-box-scrap]')).toBeNull();
    expect(h.root.querySelectorAll('[data-testid^=phone-price-item-]')).toHaveLength(6);

    const off = await mount({ config: phoneConfigOff() });
    openPhone(off);
    off.click('#phone-tab-customers');
    expect(off.text('[data-testid=phone-customers]')).toContain('客户来访尚未开启');
    off.click('#phone-tab-orders');
    expect(off.root.querySelector('#phone-panel-orders:not([hidden]) [data-testid=order-ledger]')).not.toBeNull();

    // flag 关闭但载入旧客户档时，客户页/角标/页头也不显示旧人数。
    const disabled = structuredClone(config);
    disabled.features.customerFlow = false;
    const old = await mount({ config: disabled, state });
    openPhone(old);
    expect(old.text('#phone-tab-chat')).not.toContain('1');
    old.click('#phone-tab-customers');
    expect(old.text('[data-testid=phone-customers]')).toContain('0 位');
    expect(old.text('[data-testid=phone-customers]')).not.toContain('老陈');
  });
});
