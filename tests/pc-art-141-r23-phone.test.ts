// @vitest-environment happy-dom
// #139/#141 R23：手机四页按 R17/R18 状态合同实现——真气泡、接拒一次、已有/需求右提交、
// 真实累计收入 0.00/暂无记录、四果+六道具价目（无箱/无尾数/未收购破折号）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameConfig, GameState, Order, OrderDemand } from '../src/domain';
import { cid, oid, regularConfig, world } from './regular-progress-helpers';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';

function addOffered(
  s: GameState,
  customerId: string,
  demands: OrderDemand[],
  reward: number,
  penalty: number,
  templateId = 'small',
): string {
  const id = oid(s.counters.order + 1);
  const order: Order = {
    id,
    templateId,
    status: 'offered',
    sourceKind: 'customer',
    customerId,
    demands,
    reward,
    penalty,
    durationMs: 300_000,
    remainingMs: null,
    frozenAmount: 0,
  };
  s.orders = { ...s.orders, offered: [...s.orders.offered, id], byId: { ...s.orders.byId, [id]: order } };
  s.counters = { ...s.counters, order: s.counters.order + 1 };
  return id;
}

/** 合法合成测试档：老陈两笔已交付共 32.50；小满履约中且库存不足；老陈还有一张待接。 */
function scenario(): { config: GameConfig; state: GameState; offeredId: string; activeId: string } {
  const config = regularConfig();
  let s = world([{ joined: true }, { joined: true }, { joined: false }], config, 'r23-phone-test');
  s.orders = { offered: [], active: [], byId: {}, history: [] };
  s.inventory.fruits = { apple: 200, orange: 200, papaya: 200, watermelon: 200, pear: 0, grape: 0, peach: 0, dragonfruit: 0 };
  const delivered: Array<[OrderDemand[], number, number]> = [
    [[{ kind: 'fruit', fruitId: 'apple', qty: 8 }], 1250, 200],
    [[{ kind: 'fruit', fruitId: 'orange', qty: 4 }], 2000, 200],
  ];
  for (const [demand, reward, penalty] of delivered) {
    const id = addOffered(s, cid(1), demand, reward, penalty);
    const d = driver(config, s);
    d.ok({ type: 'AcceptOrder', orderId: id });
    d.ok({ type: 'DeliverOrder', orderId: id });
    s = d.s();
  }
  s.inventory.fruits = { apple: 12, orange: 6, papaya: 30, pear: 0, watermelon: 4, grape: 0, peach: 0, dragonfruit: 0 };
  const activeId = addOffered(
    s,
    cid(2),
    [{ kind: 'fruit', fruitId: 'watermelon', qty: 8 }, { kind: 'fruit', fruitId: 'papaya', qty: 24 }],
    3000,
    400,
    'medium',
  );
  const d = driver(config, s);
  d.ok({ type: 'AcceptOrder', orderId: activeId });
  s = d.s();
  const offeredId = addOffered(s, cid(1), [{ kind: 'fruit', fruitId: 'apple', qty: 8 }, { kind: 'fruit', fruitId: 'orange', qty: 4 }], 600, 100);
  return { config, state: s, offeredId, activeId };
}

async function phone(spec: ReturnType<typeof scenario>) {
  const h = await mount({ config: spec.config, state: spec.state });
  h.click('[data-testid=scene-order-note]');
  return h;
}

describe('R23 手机群聊：真气泡与接拒一次', () => {
  it('只显示真实入群/归属订单；待接请求同排接拒与报酬，短文不生成客户名', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-chat');
    const text = h.text('[data-testid=phone-chat]');
    expect(text).toContain('老陈');
    expect(text).toContain('小满');
    expect(text).not.toContain('梁叔 加入了街坊群');
    const request = h.root.querySelector<HTMLElement>(`[data-testid=chat-request-${spec.offeredId}]`)!;
    expect(request).not.toBeNull();
    expect(request.closest('.bubble')?.textContent).toContain('想订苹果8个、橘子4个');
    const buttons = [...request.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['拒绝', '接单']);
    expect(request.querySelector('.pay')?.textContent).toContain('报酬');
    expect(request.querySelector('.pay')?.textContent).toContain('6');
    expect(h.root.querySelectorAll('.message .name').length).toBeGreaterThan(0);
  });

  it('接单后进入履约并出现主角回应；该请求不再有接单按钮，只处理一次', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-chat');
    h.click(`[data-testid=chat-request-${spec.offeredId}] [data-action=order-accept]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[spec.offeredId]!.status).toBe('active');
    expect(h.root.querySelector(`[data-testid=chat-reply-accepted-${spec.offeredId}]`)).not.toBeNull();
    const request = h.root.querySelector<HTMLElement>(`[data-testid=chat-request-${spec.offeredId}]`)!;
    expect(request.querySelector('[data-action=order-accept]')).toBeNull();
    expect(request.textContent).toContain('已接单');
  });

  it('拒绝不建单、免罚，并出现婉拒回应；不产生 active 单', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-chat');
    const before = h.state().orders.active.length;
    h.click(`[data-testid=chat-request-${spec.offeredId}] [data-action=order-reject]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[spec.offeredId]!.status).toBe('rejected');
    expect(h.state().orders.active.length).toBe(before);
    expect(h.root.querySelector(`[data-testid=chat-reply-declined-${spec.offeredId}]`)).not.toBeNull();
    const request = h.root.querySelector<HTMLElement>(`[data-testid=chat-request-${spec.offeredId}]`)!;
    expect(request.querySelector('[data-action=order-reject]')).toBeNull();
    expect(request.textContent).toContain('已婉拒');
  });

  it('空群不造客户或假消息', async () => {
    const config = regularConfig();
    const state = world([], config, 'r23-empty');
    state.orders = { offered: [], active: [], byId: {}, history: [] };
    const h = await mount({ config, state });
    h.click('[data-testid=scene-order-note]');
    h.click('#phone-tab-chat');
    expect(h.text('[data-testid=phone-chat]')).toContain('群里还没有客户');
    expect(h.root.querySelectorAll('.message')).toHaveLength(0);
    expect(h.root.querySelector('[data-testid=phone-chat-members]')).toBeNull();
  });
});

describe('R23 手机订单：已有/需求、右侧提交与禁用', () => {
  it('履约卡显示已有/需求，提交在右列；库存不足禁用且没有“查看缺货”', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('[data-action=order-tab][data-arg=active]');
    const card = h.root.querySelector<HTMLElement>(`[data-testid=order-${spec.activeId}]`)!;
    expect(card.querySelector('.requirements')?.textContent).toContain('西瓜');
    expect(card.querySelector('.requirements')?.textContent).toContain('4');
    expect(card.querySelector('.requirements')?.textContent).toContain('8');
    const submit = card.querySelector<HTMLButtonElement>('.submit')!;
    expect(submit.textContent).toBe('提交');
    expect(submit.disabled).toBe(true);
    expect(submit.title).toContain('还缺');
    expect(h.text('[data-testid=order-ledger]')).not.toContain('查看缺货');
    expect(h.text('[data-testid=order-ledger]')).toContain('已有 / 需求');
  });

  it('待接请求只在群聊接拒，订单页无待接卡；已接长列表仍在卡容器滚动', async () => {
    const spec = scenario(); const h = await phone(spec);
    expect(h.root.querySelector(`[data-testid=order-${spec.offeredId}]`)).toBeNull();
    expect(h.root.querySelector('[data-testid=order-ledger] [data-action=order-accept]')).toBeNull();
    expect(h.root.querySelector('[data-testid=order-ledger] .card-grid')).not.toBeNull();
    h.click('#phone-tab-chat'); const request = h.root.querySelector(`[data-testid=chat-request-${spec.offeredId}]`)!;
    expect(request.querySelector('[data-action=order-accept]')).not.toBeNull();
    expect(request.querySelector('[data-action=order-reject]')).not.toBeNull();
  });

});

describe('R23 手机客户：真实累计收入与缺口', () => {
  it('32.50 实收、0.00 与暂无记录分开；只写收入不写好感关系', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-customers');
    const paid = h.root.querySelector<HTMLElement>(`[data-testid=phone-income-${cid(1)}]`)!;
    expect(paid.textContent).toContain('32.50');
    expect(paid.getAttribute('data-income-state')).toBe('exact');
    const zero = h.root.querySelector<HTMLElement>(`[data-testid=phone-income-${cid(2)}]`)!;
    expect(zero.textContent).toContain('0.00');
    expect(zero.getAttribute('data-income-state')).toBe('zero');
    const none = h.root.querySelector<HTMLElement>(`[data-testid=phone-income-${cid(3)}]`)!;
    expect(none.textContent).toContain('暂无记录');
    expect(none.getAttribute('data-income-state')).toBe('none');
    expect(h.text('[data-testid=phone-customers]')).toContain('不是利润');
    expect(h.text('[data-testid=phone-customers]')).not.toContain('好感');
  });

  it('账本/订单历史截断时不伪造全额：仍有履约记录但只匹配到部分流水时显示下限', async () => {
    const spec = scenario();
    const state = structuredClone(spec.state);
    const removed = state.orders.history[0]!;
    const entryIndex = state.ledger.findIndex((e) => e.reason === 'order_reward' && e.refId === removed);
    expect(entryIndex).toBeGreaterThanOrEqual(0);
    const dropped = state.ledger[entryIndex]!;
    state.ledger = state.ledger.filter((_, i) => i !== entryIndex);
    state.ledgerOpeningCash += dropped.delta;
    delete state.orders.byId[removed];
    state.orders.history = state.orders.history.filter((id) => id !== removed);
    const h = await mount({ config: spec.config, state });
    h.click('[data-testid=scene-order-note]');
    h.click('#phone-tab-customers');
    const paid = h.root.querySelector<HTMLElement>(`[data-testid=phone-income-${cid(1)}]`)!;
    expect(paid.getAttribute('data-income-state')).toBe('lower');
    expect(paid.textContent).toContain('≥');
    expect(paid.textContent).not.toContain('32.50');
  });
});

describe('R23 手机价目：四果 + 六道具', () => {
  it('没有箱子与尾数；未入本轮收购用破折号，六种道具行可换行', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-prices');
    expect(h.root.querySelectorAll('.phone-fruit-table tbody tr')).toHaveLength(4);
    expect(h.root.querySelectorAll('.phone-item-table tbody tr')).toHaveLength(6);
    expect(h.root.querySelectorAll('[data-testid^=phone-price-box-]')).toHaveLength(0);
    expect(h.text('[data-testid=phone-prices]')).not.toContain('尾数');
    const flux = h.root.querySelector<HTMLElement>('[data-testid=phone-price-item-no_clean_flux]')!;
    expect(flux.querySelector('td:last-child')?.textContent).toBe('—');
    const screwdriver = h.root.querySelector<HTMLElement>('[data-testid=phone-price-item-phillips_screwdriver]')!;
    expect(screwdriver.textContent).toContain('0.60');
    expect(screwdriver.textContent).toContain('十字螺丝刀');
  });

  it('源码使用 R18 头像与四果生产 ID，不以整页效果图当底', () => {
    const art = readFileSync('src/ui/page-art.ts', 'utf8');
    const assets = readFileSync('src/ui/assets.ts', 'utf8');
    expect(art).toContain('R18-PROD-AVATAR-ARONG-CHAT');
    expect(art).toContain('R18-PROD-AVATAR-LAO_CHEN');
    expect(art).toContain("pageArt(`${prod}-CHAT`");
    expect(assets).toContain('R18-PROD-FRUIT-APPLE-ICON');
    expect(readFileSync('src/ui/views/phone.ts', 'utf8')).not.toContain("pageArt('phone-stock-clean'");
  });
});

describe('R54 手机四页美术/布局：共用壳、库存板与密度', () => {
  it('左库存板标题可见（不是 sr-only），四果行仍在；上下画外栏与钱包/四签齐备', async () => {
    const spec = scenario();
    const h = await phone(spec);
    const title = h.root.querySelector<HTMLElement>('[data-testid=phone-stock] #phone-stock-title')!;
    expect(title.textContent).toBe('当前库存');
    expect(title.classList.contains('sr-only')).toBe(false);
    expect(h.root.querySelectorAll('[data-testid=phone-stock] .phone-stock-list li')).toHaveLength(4);
    expect(h.root.querySelector('[data-testid=phone-chrome-top] [data-testid=phone-hud-wallet]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=phone-chrome-bottom] [data-testid=sys-nav-orders]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=phone-shell] .phone-tabs')).not.toBeNull();
  });

  it('群聊成员/熟客进度/入群记录收进折叠区；聊天主区保留请求与自消息', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-chat');
    const people = h.root.querySelector<HTMLDetailsElement>('[data-testid=phone-chat-people]')!;
    expect(people.open).toBe(false);
    expect(people.querySelector('[data-testid=phone-regular-progress-chat]')).not.toBeNull();
    expect(people.querySelector('[data-testid=phone-chat-members]')).not.toBeNull();
    expect(people.textContent).toContain('加入了街坊群');
    const feed = h.root.querySelector<HTMLElement>('[data-testid=phone-chat-feed]')!;
    expect(feed.textContent).not.toContain('加入了街坊群');
    const self = h.root.querySelector<HTMLElement>(`[data-testid=chat-reply-accepted-${spec.activeId}]`)!;
    expect(self.classList.contains('self')).toBe(true);
    expect(self.querySelector('.name')).toBeNull();
    expect(self.querySelector('.self-avatar')).not.toBeNull();
    expect(self.querySelector('.bubble')?.textContent).toContain('这单我接了');
    expect(feed.textContent).toContain('想订西瓜8个、木瓜24个');
  });

  it('订单保留进行中/已完成两类，摘要不再重复钱包；客户卡去掉入群方法与在店标签', async () => {
    const spec = scenario();
    const h = await phone(spec);
    expect(h.root.querySelectorAll('.phone-order-sheet .order-tabs [role=tab]')).toHaveLength(2);
    const ledger = h.text('[data-testid=order-ledger]');
    expect(ledger).toContain('已有 / 需求');
    expect(ledger).not.toContain('可用资金');
    h.click('#phone-tab-customers');
    const card = h.root.querySelector<HTMLElement>(`[data-testid=phone-customer-${cid(1)}]`)!;
    expect(card.querySelector('.phone-customer-join')).toBeNull();
    expect(card.querySelector('.phone-tag')).toBeNull();
    expect(card.textContent).not.toContain('请他尝果');
    expect(card.textContent).toContain('累计收入');
    expect(card.textContent).toContain('32.50');
  });

  it('价目道具表有独立滚动容器，六行与破折号保留', async () => {
    const spec = scenario();
    const h = await phone(spec);
    h.click('#phone-tab-prices');
    const scroll = h.root.querySelector<HTMLElement>('[data-testid=phone-item-scroll]')!;
    expect(scroll.querySelectorAll('.phone-item-table tbody tr')).toHaveLength(6);
    expect(h.root.querySelector('[data-testid=phone-price-item-no_clean_flux] td:last-child')?.textContent).toBe('—');
    expect(h.text('[data-testid=phone-prices]')).toContain('水果售价');
    expect(h.text('[data-testid=phone-prices]')).toContain('道具售价');
  });
});
