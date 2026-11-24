// @vitest-environment happy-dom
// v0.6 2c-2a：来访接待 UI 与客户订单展示。覆盖有／无访客、偏好、赠送、推荐、送客、
// 容量／无库存／只读／保存失败、订单客户名、焦点与窄屏等价入口；不测试手机四页签社群。

import { describe, expect, it } from 'vitest';
import { bpRatio, deriveRng, CONVERSION_RNG_LABEL, VISITOR_RNG_LABEL } from '../src/domain';
import type { Customer, GameConfig, GameState, Visit } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { publicOrderDriver as driver } from './t4-helpers';
import { key, mount } from './t6-helpers';
import { MockLockManager, settle } from './t5-helpers';
import { money } from '../src/ui/format';
import { newState, sampleConfig } from './helpers';

/** 开启客户流程并固定为老陈（苹果）；默认成功／失败由用例指定。 */
function uiConfig(opts: { gift?: number; recommend?: number; purchase?: number; purchaseMatched?: number; capacity?: number; candidates?: 'one' | 'all' } = {}): GameConfig {
  const base = sampleConfig();
  const config = structuredClone(base);
  config.features.customerFlow = true;
  if (opts.candidates !== 'all') config.customers.candidates = [base.customers.candidates[0]!];
  config.customers.capacity = opts.capacity ?? base.customers.capacity;
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.repeatVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    recommend: bpRatio(opts.recommend ?? 10_000),
    purchase: bpRatio(opts.purchase ?? 10_000),
    purchaseMatched: bpRatio(opts.purchaseMatched ?? 10_000),
    gift: bpRatio(opts.gift ?? 10_000),
    giftMatched: bpRatio(10_000),
  };
  return config;
}

/** 启动流程并推进到老陈到店；可预置整果、尾数与“已发现偏好”。 */
function arrived(
  config: GameConfig,
  opts: { fruits?: Record<string, number>; remainders?: Record<string, number>; discovered?: boolean } = {},
): GameState {
  const initial = newState(config, 'ui-visit');
  initial.inventory.fruits = { ...initial.inventory.fruits, ...(opts.fruits ?? {}) };
  initial.inventory.remainders = { ...initial.inventory.remainders, ...(opts.remainders ?? {}) };
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  const before = d.s();
  d.advance(before.customers.nextVisitAtMs - before.timers.visitElapsedMs);
  const visitId = d.s().customers.activeVisitId;
  expect(visitId).not.toBeNull();
  if (opts.discovered) d.ok({ type: 'DiscoverPreference', visitId: visitId! });
  return d.s();
}

function activeVisit(state: GameState): Visit {
  const id = state.customers.activeVisitId;
  expect(id).not.toBeNull();
  return state.customers.visits[id!]!;
}

function customerOf(state: GameState): Customer {
  return state.customers.byId[activeVisit(state).customerId]!;
}

function joinedCustomer(
  id: string,
  candidate: GameConfig['customers']['candidates'][number],
  visitId: string,
): Customer {
  return {
    id,
    candidateKey: candidate.key,
    name: candidate.name,
    preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: visitId },
    joined: { visitId, seq: 1, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
}

function seedCustomerBoard(state: GameState, config: GameConfig, joined: boolean): GameState {
  const first = config.customers.candidates[0]!;
  const second = config.customers.candidates[1]!;
  const byId: Record<string, Customer> = {
    cu_000002: {
      id: 'cu_000002',
      candidateKey: second.key,
      name: second.name,
      preference: { fruitId: second.preferenceFruitId, discovered: false, discoveredByVisitId: null },
      joined: null,
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    },
  };
  const visits: Record<string, Visit> = {
    vs_000002: {
      id: 'vs_000002',
      customerId: 'cu_000002',
      status: 'waiting',
      remainingMs: config.customers.waitMs,
      interaction: null,
      endReason: null,
    },
  };
  if (joined) {
    byId.cu_000001 = joinedCustomer('cu_000001', first, 'vs_000001');
    visits.vs_000001 = {
      id: 'vs_000001',
      customerId: 'cu_000001',
      status: 'ended',
      remainingMs: null,
      interaction: { kind: 'gift', fruitId: first.preferenceFruitId, qty: 1, converted: true },
      endReason: 'converted',
    };
  }
  return {
    ...state,
    seq: 2,
    customers: {
      ...state.customers,
      started: true,
      rng: {
        visitor: deriveRng(state.rng, VISITOR_RNG_LABEL),
        conversion: deriveRng(state.rng, CONVERSION_RNG_LABEL),
      },
      nextVisitAtMs: 0,
      byId,
      visits,
      activeVisitId: 'vs_000002',
    },
    counters: { ...state.counters, customer: joined ? 2 : 1, visit: 2 },
    timers: { ...state.timers, visitElapsedMs: 0 },
  };
}

describe('场景访客层与接待入口', () => {
  it('有真实来访时显示姓名／剩余等候／未发现偏好不泄露，点击打开接待抽屉；Esc 回场景并回焦', async () => {
    const config = uiConfig();
    const state = arrived(config);
    const customer = customerOf(state);
    expect(customer.name).toBe('老陈');
    const h = await mount({ config, state });

    const visitor = h.root.querySelector<HTMLElement>('[data-testid=scene-visitor]')!;
    expect(visitor.getAttribute('data-preview')).toBe('false');
    expect(visitor.textContent).toContain('老陈');
    expect(visitor.textContent).toMatch(/还剩 \d+:\d{2}/);
    expect(visitor.textContent).toContain('偏好：还没了解');
    expect(visitor.textContent).not.toContain('苹果');
    expect(h.text('[data-testid=hs-reception]')).toContain('老陈');
    expect(h.text('[data-testid=monologue]')).toContain('老陈');

    const hit = h.root.querySelector<HTMLElement>('[data-testid=hs-visit]')!;
    hit.focus();
    hit.click();
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=page-visit]')).not.toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    expect(h.root.querySelector('.scene-shell')?.hasAttribute('inert')).toBe(true);
    expect(h.root.querySelector('.scene-shell')?.getAttribute('aria-hidden')).toBe('true');
    expect(h.text('[data-testid=visit-identity]')).toContain('老陈');
    expect(h.text('[data-testid=visit-pref]')).toContain('还没了解');
    expect(h.text('[data-testid=visit-pref]')).not.toContain('苹果');

    key({ key: 'Escape' });
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=page-visit]')).toBeNull();
    expect(document.activeElement).toBe(h.root.querySelector('[data-testid=hs-visit]'));
  });

  it('8.2 到店提醒：toast＋门边徽标“街坊来了 · 去接待”，不自动打开接待；送客后清除', async () => {
    const config = uiConfig();
    const initial = newState(config, 'ui-visit-arrival');
    const d = driver(config, initial);
    d.ok({ type: 'StartCustomerFlow' });
    const h = await mount({ config, state: d.s(), guide: false });
    expect(h.root.querySelector('[data-testid=scene-arrival]')).toBeNull();
    h.advance(1_000);
    expect(h.text('[data-testid=scene-arrival]')).toBe('街坊来了 · 去接待');
    expect(h.app.ui.toasts.map((t) => t.text).join('\n')).toContain('街坊来了 · 去接待');
    expect(h.app.ui.page).toBe('scene');
    h.click('[data-testid=hs-reception]');
    expect(h.app.ui.page).toBe('visit');
    h.click('[data-testid=visit-dismiss]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=scene-arrival]')).toBeNull();
  });

  it('无访客不显示访客层，也不能进入接待抽屉；开发预览不伪造真实来访', async () => {
    const h = await mount();
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    h.click('[data-testid=hs-reception]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.text()).toContain('门口现在没有街坊在等');
    h.click('[data-action=toast-dismiss]');
    expect(h.root.querySelector('[data-testid=page-visit]')).toBeNull();

    h.app.navigate('visit');
    expect(h.app.ui.page).toBe('scene');
    expect(h.text()).toContain('门前没有正在等候的街坊');
    expect(h.root.querySelectorAll('[data-testid=scene-character]')).toHaveLength(1);
  });

  it('flag 关闭时不显示已有访客、入口与预览；flag 开启才按真实状态显示', async () => {
    const on = uiConfig();
    const state = arrived(on);
    const off = structuredClone(sampleConfig());
    off.features.customerFlow = false;
    const h = await mount({ config: off, state });
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    expect(h.root.querySelector<HTMLElement>('[data-testid=hs-reception]')?.getAttribute('data-action')).toBe('scene-reception');
    h.click('[data-testid=hs-reception]');
    expect(h.app.ui.page).toBe('scene');

    const enabled = await mount({ config: on, state });
    expect(enabled.root.querySelector('[data-testid=scene-visitor]')).not.toBeNull();
    expect(enabled.root.querySelector<HTMLElement>('[data-testid=hs-reception]')?.getAttribute('data-action')).toBe('scene-visit');
  });

  it('窄屏快捷入口的接待保持 44px 等价按钮，有访客时直接打开接待抽屉', async () => {
    const config = uiConfig();
    const state = arrived(config);
    const h = await mount({ config, state });
    const quick = h.root.querySelector<HTMLElement>('[data-testid=scene-quicknav]')!;
    const reception = quick.querySelector<HTMLElement>('[data-key=quick-reception]')!;
    expect(reception.getAttribute('data-action')).toBe('scene-visit');
    expect(reception.textContent).toContain('接待');
    expect(reception.textContent).toContain('老陈');
    reception.focus();
    reception.click();
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=page-visit]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(reception);
  });
});

describe('接待抽屉：偏好、赠送、推荐、送客', () => {
  it('了解偏好只写发现证据并保持来访；发现后场景与抽屉才显示水果', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    const visitId = activeVisit(h.state()).id;
    const apples = h.state().inventory.fruits.apple;
    h.click('[data-testid=hs-reception]');
    expect(h.text('[data-testid=visit-pref]')).not.toContain('苹果');

    h.click('[data-testid=visit-discover]');
    expect(customerOf(h.state()).preference.discovered).toBe(true);
    expect(customerOf(h.state()).preference.discoveredByVisitId).toBe(visitId);
    expect(h.state().customers.activeVisitId).toBe(visitId);
    expect(h.state().inventory.fruits.apple).toBe(apples);
    expect(h.text('[data-testid=visit-pref]')).toContain('苹果');
    expect(h.text()).toContain('喜欢苹果');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-discover]')!.disabled).toBe(true);

    h.click('[data-testid=visit-open-gift]');
    expect(h.text('[data-testid=visit-gift-apple]')).toContain('偏好');
    key({ key: 'Escape' });
    key({ key: 'Escape' });
    expect(h.text('[data-testid=scene-visitor]')).toContain('偏好：苹果');
  });

  it('赠送确认层可取消：不扣果、不结束来访、留在接待页', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-gift]');
    h.click('[data-testid=visit-gift-btn-apple]');
    h.click('[data-testid=visit-gift-confirm]');
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    h.click('[data-action=dialog-cancel]');
    expect(h.state()).toEqual(state);
    expect(h.app.ui.page).toBe('visit');
  });

  it('接待抽屉打开时来访到期：关闭回场景、显示离店提示、焦点回接待热点', async () => {
    const config = uiConfig();
    const state = arrived(config);
    const h = await mount({ config, state });
    h.click('[data-testid=hs-reception]');
    expect(h.app.ui.page).toBe('visit');
    h.advance(config.customers.waitMs);
    expect(h.app.ui.page).toBe('scene');
    expect(h.state().customers.activeVisitId).toBeNull();
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    expect(h.text()).toContain('等不到招呼，先走了');
    expect(document.activeElement).toBe(h.root.querySelector('[data-testid=hs-reception]'));
  });

  it('赠送整果：扣 1 枚、写成功转化与入群证据、清在店并回场景；事件提示来自真实结果', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    const customerId = visit.customerId;
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-gift]');
    h.click('[data-testid=visit-gift-btn-apple]');
    h.click('[data-testid=visit-gift-confirm]');
    // 赠送先过确认层：对话框打开时库存与来访都不变。
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.state()).toEqual(state);
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'ended', endReason: 'converted' });
    expect(after.customers.visits[visit.id]!.interaction).toEqual({ kind: 'gift', fruitId: 'apple', qty: 1, converted: true });
    expect(after.customers.byId[customerId]!.joined).toEqual({ visitId: visit.id, seq: expect.any(Number), method: 'gift' });
    // R25：先在同一右板显示一次真实结果；玩家自己返回后才回场景。
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    expect(h.text('[data-testid=visit-gift-result]')).toContain('老陈尝了苹果');
    expect(h.text('[data-testid=visit-gift-facts]')).toContain('2 → 1');
    h.click('[data-testid=visit-back]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=scene-visitor]')).toBeNull();
    expect(h.text()).toContain('老陈尝了苹果，聊得不错');
    h.click('[data-action=toast-dismiss]');
    expect(h.text()).toContain('老陈加入了街坊群（1/8）');
  });

  it('赠送失败也扣果、结束来访并进入冷却；不写 joined', async () => {
    const config = uiConfig({ gift: 0 });
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-gift]');
    h.click('[data-testid=visit-gift-btn-apple]');
    h.click('[data-testid=visit-gift-confirm]');
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'ended', endReason: 'declined' });
    expect(after.customers.visits[visit.id]!.interaction).toEqual({ kind: 'gift', fruitId: 'apple', qty: 1, converted: false });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBeGreaterThan(0);
    expect(h.text()).toContain('这次没多聊');
  });

  it('无整果时两个入口都禁用并说明；接待页只说整果，不出现尾数或尾币', async () => {
    const config = uiConfig();
    const state = arrived(config, { remainders: { apple: 20 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    h.click('[data-testid=hs-reception]');
    // R11：库存没有整果，请他尝果与推荐购买同时灰掉，并给出同一原因。
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-gift]')!.disabled).toBe(true);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-recommend]')!.disabled).toBe(true);
    expect(h.text('[data-testid=visit-no-fruit]')).toContain('没有整果');
    h.app.handle('visit-view', 'gift');
    expect(h.text('[data-testid=visit-gift-apple]')).toContain('0 枚整果');
    // R10 小修：只显示整果数量；尾数是仓库结算，不在请客页出现金额或说明。
    expect(h.text('[data-testid=visit-gift-apple]')).not.toContain('0.20');
    expect(h.text('[data-testid=visit-gift-apple]')).toContain('没有整果');
    expect(h.text('[data-testid=visit-gift-apple]')).not.toContain('尾');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-btn-apple]')!.disabled).toBe(true);
    expect(h.text('[data-testid=visit-gift-empty]')).toContain('没有整果可请他尝');
    expect(h.text('[data-testid=visit-page]')).not.toContain('尾');
    expect(h.state().inventory.remainders.apple).toBe(20);
    expect(h.state().customers.activeVisitId).toBe(visit.id);
  });

  it('有整果时请客页底部只说明整果消耗与未入群不返还', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 1 }, remainders: { orange: 20 } });
    const h = await mount({ config, state });
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-gift]');
    expect(h.text('[data-testid=visit-page]')).toContain('每次消耗 1 枚整果；未入群不返还。');
    expect(h.text('[data-testid=visit-page]')).not.toContain('尾');
    expect(h.text('[data-testid=visit-gift-orange]')).toContain('没有整果');
  });

  it('推荐购买成交：选果与确认层后才扣 1 枚、按目录基础价入账、成交后入群并回场景', async () => {
    const config = uiConfig({ purchase: 10_000, recommend: 10_000 });
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    const customerId = visit.customerId;
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    const cash = h.state().wallet.cash;
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-recommend]');
    expect(h.text('[data-testid=visit-page]')).toContain('按整果成交');
    expect(h.text('[data-testid=visit-page]')).not.toContain('尾');
    h.click('[data-testid=visit-purchase-btn-apple]');
    expect(h.text('[data-testid=visit-purchase-confirm]')).toContain(`推荐购买苹果 · ${money(price, config.currency.moneyScale)} 币`);
    h.click('[data-testid=visit-purchase-confirm]');
    // 购买先过确认层：对话框打开时库存、钱包与来访都不变。
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.state()).toEqual(state);
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.wallet.cash).toBe(cash + price);
    expect(after.ledger.at(-1)).toMatchObject({ delta: price, reason: 'customer_purchase', refId: visit.id });
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.visits[visit.id]!.interaction).toEqual({
      kind: 'purchase', fruitId: 'apple', qty: 1, bought: true, priceMinor: price, converted: true,
    });
    expect(after.customers.visits[visit.id]!.endReason).toBe('converted');
    expect(after.customers.byId[customerId]!.joined).toMatchObject({ visitId: visit.id, method: 'purchase' });
    expect(after.processedCommands.at(-1)?.type).toBe('RecommendPurchase');
    // R26：成交后停在本页显示一次真实结果，玩家返回后才回场景。
    expect(h.app.ui.page).toBe('visit');
    expect(h.text('[data-testid=visit-purchase-response]')).toContain('加入了街坊群');
    expect(h.text('[data-testid=visit-purchase-facts]')).toContain('2 → 1');
    expect(h.text()).toContain(`买了 1 枚苹果，付 ${money(price, config.currency.moneyScale)} 币`);
    expect(h.text()).toContain('也加入了街坊群');
    h.click('[data-action=toast-dismiss]');
    expect(h.text()).toContain('老陈加入了街坊群（1/8）');

    // 手机同步真实入群方式与群动态，不写额外关系；R54 起入群方法收进群聊折叠区，客户卡不再重复。
    h.app.navigate('orders');
    h.click('#phone-tab-customers');
    const card = h.text(`[data-testid=phone-customer-${customerId}]`);
    expect(card).toContain('累计收入');
    expect(card).not.toContain('推荐购买入群');
    h.click('#phone-tab-chat');
    const people = h.text('[data-testid=phone-chat-people]');
    expect(people).toContain('推荐购买');
    const feed = h.text('[data-testid=phone-chat]');
    expect(feed).toContain('加入了街坊群');
    expect(feed).toContain('推荐购买');
  });

  it('推荐购买被拒：不扣库存、不加钱、不入群，进入再访冷却并回场景', async () => {
    const config = uiConfig({ purchase: 0, recommend: 10_000 });
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    const cash = h.state().wallet.cash;
    const ledger = h.state().ledger.length;
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-recommend]');
    h.click('[data-testid=visit-purchase-btn-apple]');
    h.click('[data-testid=visit-purchase-confirm]');
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(2);
    expect(after.wallet.cash).toBe(cash);
    expect(after.ledger).toHaveLength(ledger);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'declined',
      interaction: { kind: 'purchase', fruitId: 'apple', qty: 1, bought: false, priceMinor: config.fruits.find((f) => f.id === 'apple')!.priceMinor, converted: false },
    });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBeGreaterThan(0);
    expect(h.text()).toContain('没买苹果，这次没成交');
    expect(h.text()).toContain('库存与钱都没动');
  });

  it('成交但未入群：扣果收款，写 declined 与冷却，界面说明没有加入街坊群', async () => {
    const config = uiConfig({ purchase: 10_000, recommend: 0 });
    const state = arrived(config, { fruits: { apple: 1 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-recommend]');
    h.click('[data-testid=visit-purchase-btn-apple]');
    h.click('[data-testid=visit-purchase-confirm]');
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.wallet.cash).toBe(state.wallet.cash + price);
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'declined',
      interaction: { kind: 'purchase', bought: true, converted: false },
    });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(h.text()).toContain('买了 1 枚苹果');
    expect(h.text()).toContain('这次没有加入街坊群');
    expect(h.text()).not.toContain('加入了街坊群（');
  });

  it('已发现偏好时默认选中偏好果；没有整果时不能选卖，也不提尾数', async () => {
    const config = uiConfig();
    const known = await mount({ config, state: arrived(config, { fruits: { apple: 1 }, discovered: true }) });
    known.click('[data-testid=hs-reception]');
    known.click('[data-testid=visit-open-recommend]');
    expect(known.root.querySelector('[data-testid=visit-purchase-apple]')!.classList.contains('is-selected')).toBe(true);
    expect(known.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!.disabled).toBe(false);

    // 已发现偏好但偏好果没有整果：不默认改选别的果，仍需玩家自选。
    const prefOut = await mount({ config, state: arrived(config, { fruits: { orange: 1 }, discovered: true }) });
    prefOut.click('[data-testid=hs-reception]');
    prefOut.click('[data-testid=visit-open-recommend]');
    expect(prefOut.root.querySelector('[data-testid=visit-purchase-apple]')!.classList.contains('is-selected')).toBe(false);
    expect(prefOut.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!.disabled).toBe(true);
    expect(prefOut.text('[data-testid=visit-purchase-confirm]')).toContain('选择水果后推荐购买');

    const empty = await mount({ config, state: arrived(config, { remainders: { apple: 20 } }) });
    const visit = activeVisit(empty.state());
    empty.click('[data-testid=hs-reception]');
    expect(empty.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-gift]')!.disabled).toBe(true);
    expect(empty.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-recommend]')!.disabled).toBe(true);
    empty.app.handle('visit-view', 'recommend');
    expect(empty.text('[data-testid=visit-purchase-apple]')).toContain('没有整果可卖');
    expect(empty.text('[data-testid=visit-purchase-apple]')).not.toContain('0.20');
    expect(empty.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-btn-apple]')!.disabled).toBe(true);
    expect(empty.text('[data-testid=visit-purchase-empty]')).toContain('没有整果可卖');
    expect(empty.text('[data-testid=visit-page]')).not.toContain('尾');
    expect(empty.state().inventory.remainders.apple).toBe(20);
    expect(empty.state().customers.activeVisitId).toBe(visit.id);
  });

  it('送客：结束为 dismissed、进入冷却，不扣果也不入群', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-dismiss]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(2);
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({ status: 'ended', endReason: 'dismissed' });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.byId[visit.customerId]!.cooldownUntilMs).toBeGreaterThan(0);
    expect(h.text()).toContain('离开了柜台');
  });

  it('容量已满仍可推荐购买：成交扣果收款但不入群；请他尝果仍被容量拦截', async () => {
    const config = uiConfig({ capacity: 1, candidates: 'all' });
    const state = seedCustomerBoard(newState(config, 'ui-cap'), config, true);
    state.inventory.fruits.apple = 1;
    const h = await mount({ config, state });
    const visit = activeVisit(h.state());
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    const cash = h.state().wallet.cash;
    h.click('[data-testid=hs-reception]');
    expect(h.text('[data-testid=visit-cap]')).toBe('1/1');
    expect(h.text('[data-testid=visit-cap-reason]')).toContain('社群客户已满');

    // 赠尝仍被容量拦截（赠尝目的就是转化）。
    h.click('[data-testid=visit-open-gift]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-btn-apple]')!.disabled).toBe(true);
    expect(h.text('[data-testid=visit-gift-apple]')).toContain('社群客户已满');
    h.click('[data-testid=visit-back]');

    // 推荐购买不再被容量禁用；成交后只跳过入群。
    h.click('[data-testid=visit-open-recommend]');
    expect(h.text('[data-testid=visit-purchase-cap]')).toContain('本次不会入群');
    h.click('[data-testid=visit-purchase-btn-apple]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!.disabled).toBe(false);
    h.click('[data-testid=visit-purchase-confirm]');
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(0);
    expect(after.wallet.cash).toBe(cash + price);
    expect(after.ledger.at(-1)).toMatchObject({ delta: price, reason: 'customer_purchase' });
    expect(after.customers.byId[visit.customerId]!.joined).toBeNull();
    expect(after.customers.visits[visit.id]).toMatchObject({
      endReason: 'declined',
      interaction: { kind: 'purchase', bought: true, converted: false },
    });
    expect(h.text()).toContain('群满，本次未入群');
  });

  it('只读副本可看访客与接待信息，但操作按钮禁用并显示只读原因', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 2 } });
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const writer = await mount({ storage, locks, config, state });
    const reader = await mount({ storage, locks, config });
    expect(reader.game.status().mode).toBe('readonly');
    expect(reader.root.querySelector('[data-testid=scene-visitor]')).not.toBeNull();
    reader.click('[data-testid=hs-reception]');
    expect(reader.root.querySelector('[data-testid=page-visit]')).not.toBeNull();
    expect(reader.text('[data-testid=visit-block]')).toContain('只读副本');
    for (const id of ['visit-discover', 'visit-dismiss']) {
      expect(reader.root.querySelector<HTMLButtonElement>(`[data-testid=${id}]`)!.disabled, id).toBe(true);
    }
    expect(reader.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-gift]')!.disabled).toBe(true);
    expect(reader.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-recommend]')!.disabled).toBe(true);
    reader.app.handle('visit-view', 'recommend');
    expect(reader.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!.disabled).toBe(true);
    expect(reader.text()).toContain('只读副本');
    reader.click('[data-testid=visit-back]');
    reader.app.handle('visit-view', 'gift');
    expect(reader.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-btn-apple]')!.disabled).toBe(true);
    expect(reader.state().customers.activeVisitId).not.toBeNull();
    writer.game.close();
    await settle();
  });

  it('保存失败时接待抽屉保留真实访客信息，按钮禁用并说明进度尚未保存', async () => {
    const config = uiConfig();
    const state = arrived(config, { fruits: { apple: 2 } });
    const h = await mount({ config, state });
    h.storage.failWrites = true;
    h.click('[data-testid=hs-machine]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    h.click('[data-testid=drawer-close]');
    h.click('[data-testid=hs-reception]');
    expect(h.root.querySelector('[data-testid=page-visit]')).not.toBeNull();
    expect(h.text('[data-testid=visit-block]')).toContain('进度尚未保存');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-gift]')!.disabled).toBe(true);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-recommend]')!.disabled).toBe(true);
    h.app.handle('visit-view', 'recommend');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!.disabled).toBe(true);
    expect(h.text()).toContain('进度尚未保存');
    h.click('[data-testid=visit-back]');
    h.app.handle('visit-view', 'gift');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-btn-apple]')!.disabled).toBe(true);
    expect(h.state().customers.activeVisitId).not.toBeNull();
  });
});

describe('订单页客户来源', () => {
  it('已接客户单显示Customer.name，旧已接公开单保持街坊预定；不改订单数据／列表', async () => {
    const config = uiConfig();
    let state = newState(config, 'ui-order');
    const first = config.customers.candidates[0]!;
    state.customers = {
      ...state.customers,
      started: true,
      nextVisitAtMs: 999_999,
      byId: {
        cu_000001: joinedCustomer('cu_000001', first, 'vs_000001'),
      },
      visits: {
        vs_000001: {
          id: 'vs_000001',
          customerId: 'cu_000001',
          status: 'ended',
          remainingMs: null,
          interaction: { kind: 'gift', fruitId: first.preferenceFruitId, qty: 1, converted: true },
          endReason: 'converted',
        },
      },
      activeVisitId: null,
    };
    state.counters = { ...state.counters, customer: 1, visit: 1 };
    state.seq = 1;
    const customerOrderId = state.orders.offered[0]!;
    const publicOrderId = state.orders.offered[1]!;
    state.orders.byId[customerOrderId] = { ...state.orders.byId[customerOrderId]!, sourceKind: 'customer', customerId: 'cu_000001' };
    const d = driver(config, state);
    d.ok({ type: 'AcceptOrder', orderId: customerOrderId }); d.ok({ type: 'AcceptOrder', orderId: publicOrderId }); state = d.s();
    const customerSnapshot = structuredClone(state.orders.byId[customerOrderId]!);
    const publicSnapshot = structuredClone(state.orders.byId[publicOrderId]!);
    const offeredSnapshot = [...state.orders.offered];
    const activeSnapshot = [...state.orders.active];
    const h = await mount({ config, state });
    h.click('[data-action=nav][data-arg=orders]');

    const customerCard = h.root.querySelector<HTMLElement>(`[data-testid=order-${customerOrderId}]`)!;
    expect(customerCard.getAttribute('aria-label')).toContain('老陈的预定');
    expect(customerCard.textContent).toContain('老陈');
    expect(h.root.querySelector(`[data-testid=order-source-${customerOrderId}]`)?.getAttribute('data-source')).toBe('customer');
    const publicCard = h.text(`[data-testid=order-${publicOrderId}]`);
    expect(publicCard).toContain('街坊预定');
    expect(publicCard).not.toContain('的预定');
    expect(h.root.querySelector(`[data-testid=order-source-${publicOrderId}]`)?.getAttribute('data-source')).toBe('public');

    expect(h.state().orders.byId[customerOrderId]).toEqual(customerSnapshot);
    expect(h.state().orders.byId[publicOrderId]).toEqual(publicSnapshot);
    expect(h.state().orders.offered).toEqual(offeredSnapshot);
    expect(h.state().orders.active).toEqual(activeSnapshot);
  });
});
