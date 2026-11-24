// @vitest-environment happy-dom
// #297 订单标题、时:分:秒、卖果快捷数量、返回提示。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { awayLength, duration, hms } from '../src/ui/format';
import { SELL_QTY_ALL, SELL_QTY_TEN } from '../src/ui/views/inventory';
import { acceptDeadlineText } from '../src/ui/views/orders';
import { chatOrderClock } from '../src/ui/views/phone';
import { orderTitle, templateOrderName, TEMPLATE_NAMES, welcomeBackText } from '../src/ui/views/shell';
import { newState, withCustomerOffers } from './helpers';
import { mount, setHidden } from './t6-helpers';

const PAPER = '#eddfc2';

function channel(hex: string, index: number): number {
  const n = Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

function contrast(foreground: string, background: string): number {
  const lum = (hex: string): number => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
  const a = lum(foreground);
  const b = lum(background);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

function ruleBody(css: string, selector: string): string {
  const at = css.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open, close);
}

describe('#297 订单标题', () => {
  it('简称推成全名，标题写成「第 N 号订单（X型订单）」', () => {
    expect(templateOrderName('small')).toBe('小型订单');
    expect(templateOrderName('medium')).toBe('中型订单');
    expect(templateOrderName('large')).toBe('大型订单');
    expect(templateOrderName('salvage')).toBe('回收型订单');
    expect(templateOrderName('unknown')).toBe('预定');
    for (const [id, short] of Object.entries(TEMPLATE_NAMES)) {
      const stem = short.endsWith('单') ? short.slice(0, -1) : short;
      expect(templateOrderName(id)).toBe(`${stem}型订单`);
    }
    const state = newState();
    const order = Object.values(state.orders.byId)[0]!;
    const serial = Number(order.id.replace(/\D/g, ''));
    expect(orderTitle(order, state)).toBe(`街坊预定 · 第 ${serial} 号订单（${templateOrderName(order.templateId)}）`);
    expect(orderTitle(order, state)).not.toContain('#');
    const named = withCustomerOffers(newState());
    const customerOrder = named.orders.byId[named.orders.offered[0]!]!;
    const name = named.customers.byId[customerOrder.customerId!]!.name;
    expect(orderTitle(customerOrder, named)).toBe(`${name}的预定 · 第 ${Number(customerOrder.id.replace(/\D/g, ''))} 号订单（${templateOrderName(customerOrder.templateId)}）`);
    expect(orderTitle({ ...customerOrder, id: 'or_000007', templateId: 'medium' }, named)).toBe(`${name}的预定 · 第 7 号订单（中型订单）`);
    expect(orderTitle({ ...customerOrder, templateId: 'salvage' }, named)).toContain('（回收型订单）');
  });
});

describe('#297 订单计时', () => {
  it('hms 向上取整成时:分:秒，duration 仍是 m:ss', () => {
    expect(hms(45_000)).toBe('00:00:45');
    expect(hms(1)).toBe('00:00:01');
    expect(hms(0)).toBe('00:00:00');
    expect(hms(8 * 60_000)).toBe('00:08:00');
    expect(hms(3_599_001)).toBe('01:00:00');
    expect(hms(12 * 3_600_000)).toBe('12:00:00');
    expect(duration(45_000)).toBe('0:45');
    expect(duration(8 * 60_000)).toBe('8:00');
    expect(duration(12 * 3_600_000)).toBe('720:00');
    const state = newState();
    const order = Object.values(state.orders.byId)[0]!;
    expect(acceptDeadlineText(order, null)).toBe(`${hms(order.durationMs)}（离线／搜箱暂停）`);
    expect(acceptDeadlineText(order, false)).toContain('12:00:00');
    expect(acceptDeadlineText(order, true)).toContain(hms(order.durationMs));
    expect(chatOrderClock(state, order)).toContain(hms(order.durationMs));
  });

  it('群聊、接单确认和履约中都显示新标题和时:分:秒', async () => {
    const h = await mount({ state: withCustomerOffers(newState()) });
    const id = h.state().orders.offered[0]!;
    const title = orderTitle(h.state().orders.byId[id]!, h.state());
    const clock = hms(h.state().orders.byId[id]!.durationMs);
    h.click('[data-action=nav][data-arg=orders]');
    h.click('#phone-tab-chat');
    const chat = h.text(`[data-testid=chat-message-${id}]`);
    expect(chat).toContain(title);
    expect(chat).toContain(clock);
    h.click(`[data-action=order-accept][data-arg=${id}]`);
    const dialog = h.text('[data-testid=accept-sheet]');
    expect(h.text('#dialog-title')).toContain(title);
    expect(dialog).toContain('还缺');
    expect(dialog).toContain('期限');
    expect(dialog).toContain('总报酬');
    expect(dialog).toContain(clock);
    h.click('[data-testid=dialog-confirm]');
    h.click('#phone-tab-orders');
    const card = h.text(`[data-testid=order-${id}]`);
    expect(card).toContain(title);
    expect(card).toContain(`还剩 ${hms(h.state().orders.byId[id]!.remainingMs ?? 0)}`);
  });
});

describe('#297 接单确认对比度', () => {
  it('短缺、期限和总报酬在纸面底色上不低于 4.5:1，并且是粗体', () => {
    const css = readFileSync('src/ui/style.css', 'utf8');
    for (const selector of [
      '.confirm-dialog .accept-sheet .demand b',
      '.confirm-dialog .accept-sheet .short',
      '.confirm-dialog .accept-sheet .settle dt',
      '.confirm-dialog .accept-sheet .settle dd',
    ]) {
      const body = ruleBody(css, selector);
      const color = /color:\s*(#[0-9a-fA-F]{6})/.exec(body)?.[1]?.toLowerCase();
      expect(color, selector).toBeTruthy();
      expect(contrast(color!, PAPER), `${selector} ${color}`).toBeGreaterThanOrEqual(4.5);
      expect(body).toContain('font-weight: 700');
    }
  });
});

describe('#297 卖果快捷数量', () => {
  it.each([
    { owned: 7, action: 'sell-qty-10', expected: 7 },
    { owned: 7, action: 'sell-qty-all', expected: 7 },
    { owned: 10, action: 'sell-qty-10', expected: 10 },
    { owned: 10, action: 'sell-qty-all', expected: 10 },
    { owned: 24, action: 'sell-qty-10', expected: 10 },
    { owned: 24, action: 'sell-qty-all', expected: 24 },
  ] as const)('可售 $owned 个，点 $action 后确认 $expected 并实扣 $expected', async ({ owned, action, expected }) => {
    const base = newState();
    const h = await mount({
      state: { ...base, inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, orange: owned } } },
    });
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-select][data-arg=orange]');
    h.click(`[data-action=${action}][data-arg=orange]`);
    expect(h.text('[data-testid=inv-qty]')).toContain(String(expected));
    h.click('[data-action=sell-fruit][data-arg=orange]');
    expect(h.text('[data-testid=sell-qty]')).toBe(String(expected));
    expect(h.text('[data-testid=dialog]')).toContain(`减少 橘子 ${expected} 个`);
    const before = h.state().inventory.fruits.orange ?? 0;
    h.click('[data-testid=dialog-confirm]');
    expect((h.state().inventory.fruits.orange ?? 0)).toBe(before - expected);
  });

  it('确认框里再点「10 个」和「全部」，显示数量等于随后扣减', async () => {
    const base = newState();
    const h = await mount({
      state: { ...base, inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, orange: 24 } } },
    });
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-select][data-arg=orange]');
    h.click('[data-action=sell-fruit][data-arg=orange]');
    expect(h.root.querySelector('[data-testid=sell-qty-10]')?.textContent).toBe(SELL_QTY_TEN);
    expect(h.root.querySelector('[data-testid=sell-qty-all]')?.textContent).toBe(SELL_QTY_ALL);
    h.click('[data-testid=sell-qty-10]');
    expect(h.text('[data-testid=sell-qty]')).toBe('10');
    h.click('[data-testid=sell-qty-all]');
    expect(h.text('[data-testid=sell-qty]')).toBe('24');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.fruits.orange).toBe(0);
  });
});

describe('#297 返回提示', () => {
  it('离开时长写成「3 分钟」「1 小时 5 分钟」', () => {
    expect(awayLength(3 * 60_000)).toBe('3 分钟');
    expect(awayLength(65 * 60_000)).toBe('1 小时 5 分钟');
    expect(awayLength(2_000)).toBe('不到 1 分钟');
    expect(welcomeBackText(3 * 60_000)).toBe('欢迎回来。你离开了 3 分钟，这段时间订单不计时、不补新单、搜箱也暂停了。回来后已经接着计时。');
    expect(welcomeBackText(65 * 60_000)).toContain('1 小时 5 分钟');
    expect(welcomeBackText(65 * 60_000)).toContain('回来后已经接着计时');
  });

  it('回来后不点按钮也接着计时，继续经营只关掉横幅', async () => {
    const h = await mount({ state: withCustomerOffers(newState()) });
    const id = h.state().orders.offered[0]!;
    expect(h.game.dispatch({ type: 'AcceptOrder', orderId: id }).ok).toBe(true);
    expect(h.state().orders.byId[id]!.status).toBe('active');
    const before = h.state().orders.byId[id]!.remainingMs;
    expect(before).toBeGreaterThan(0);
    h.game.setVisible(false);
    setHidden(true);
    h.tick(3 * 60_000);
    h.game.setVisible(true);
    setHidden(false);
    const welcome = '欢迎回来。你离开了 3 分钟，这段时间订单不计时、不补新单、搜箱也暂停了。回来后已经接着计时。';
    const banner = h.text('[data-testid=banner-offline]');
    expect(banner).toContain(welcome);
    expect(banner).toContain('继续经营');
    expect(h.state().orders.byId[id]!.remainingMs).toBe(before);
    expect(banner).toContain(hms(before ?? 0));
    h.advance(3_000);
    const ticking = h.state().orders.byId[id]!.remainingMs ?? 0;
    expect(ticking).toBeLessThan(before!);
    const still = h.text('[data-testid=banner-offline]');
    expect(still).toContain(welcome);
    expect(still).toContain(hms(ticking));
    expect(h.root.querySelector('[data-testid=banner-offline] [data-action=offline-dismiss]')?.textContent).toContain('继续经营');
    h.click('[data-action=offline-dismiss]');
    expect(h.root.querySelector('[data-testid=banner-offline]')).toBeNull();
    expect(h.state().orders.byId[id]!.remainingMs).toBe(ticking);
    expect(h.root.querySelector('[data-testid=scene-order-note]')?.getAttribute('aria-label')).toContain(hms(ticking));
  });
});
