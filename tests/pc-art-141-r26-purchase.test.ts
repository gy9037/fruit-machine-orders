// @vitest-environment happy-dom
// #139/#141 R26：推荐购买按 R18-UI-11 / R14 修订的四果价格卡、选中行、主键与一次真实结果；
// 只改推荐购买子页：明确买卖而非免费宣传，成交才扣 1 枚并按目录价收款，拒绝不扣；
// 不恢复 8 果、不铺整页效果图、不写好感/关系/利润，也不改经济、订单或规则。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bpRatio } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

function purchaseConfig(opts: { purchase?: number; recommend?: number; fruits?: Record<string, number> } = {}): { config: GameConfig; state: GameState } {
  const base = sampleConfig();
  const config = structuredClone(base);
  config.features.customerFlow = true;
  config.customers.candidates = [base.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    recommend: bpRatio(opts.recommend ?? 10_000),
    purchase: bpRatio(opts.purchase ?? 10_000),
    purchaseMatched: bpRatio(opts.purchase ?? 10_000),
    gift: bpRatio(10_000),
    giftMatched: bpRatio(10_000),
  };
  const initial = newState(config, 'pc-art-141-r26-purchase');
  initial.inventory.fruits = {
    ...initial.inventory.fruits,
    apple: 2,
    orange: 1,
    papaya: 0,
    pear: 0,
    watermelon: 0,
    grape: 0,
    peach: 0,
    dragonfruit: 0,
    ...(opts.fruits ?? {}),
  };
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  expect(d.s().customers.activeVisitId).not.toBeNull();
  return { config, state: d.s() };
}

async function purchasePage(opts: { purchase?: number; recommend?: number; fruits?: Record<string, number> } = {}) {
  const h = await mount(purchaseConfig(opts));
  h.click('[data-testid=hs-reception]');
  if (h.root.querySelector('[data-testid=visit-open-recommend]')?.hasAttribute('disabled')) {
    h.app.handle('visit-view', 'recommend');
  } else {
    h.click('[data-testid=visit-open-recommend]');
  }
  return h;
}

const priceOf = (config: GameConfig, id: string): number => config.fruits.find((fruit) => fruit.id === id)!.priceMinor;

describe('R26 推荐购买', () => {
  it('四果价格卡列真实目录价与库存；缺货禁用；不出现 8 果或设计示例', async () => {
    const { config } = purchaseConfig();
    const h = await purchasePage();
    const cards = [...h.root.querySelectorAll('.visit-purchase-card')];
    expect(cards.map((el) => el.getAttribute('data-key'))).toEqual([
      'purchase-apple',
      'purchase-orange',
      'purchase-papaya',
      'purchase-watermelon',
    ]);
    expect(h.root.querySelector('.visit-purchase-cards')?.children).toHaveLength(4);
    expect(h.text('[data-testid=visit-purchase-apple]')).toContain('0.25 币');
    expect(h.text('[data-testid=visit-purchase-apple]')).toContain('存 2 枚');
    expect(h.text('[data-testid=visit-purchase-orange]')).toContain('0.40 币');
    expect(h.text('[data-testid=visit-purchase-orange]')).toContain('存 1 枚');
    for (const id of ['papaya', 'watermelon']) {
      expect(h.text(`[data-testid=visit-purchase-${id}]`)).toContain('缺货 · 0 枚');
      expect(h.root.querySelector<HTMLButtonElement>(`[data-testid=visit-purchase-btn-${id}]`)!.disabled).toBe(true);
    }
    const text = h.text('[data-testid=visit-purchases]');
    for (const absent of ['梨', '葡萄', '桃', '火龙果', '02:18', '库存 30']) expect(text).not.toContain(absent);
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain('未选水果');
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain('可卖 2 种');
    expect(h.text('[data-testid=visit-purchase-joined]')).toBe('尚未入群');
    expect(h.text('[data-testid=visit-page]')).not.toContain('免费');
    expect(h.text('[data-testid=visit-page]')).not.toContain('尾');
    expect(priceOf(config, 'papaya')).toBe(50);
  });

  it('选中卡与主键同源：显示 1 枚与真实目录价，不写免费宣传', async () => {
    const h = await purchasePage();
    h.click('[data-testid=visit-purchase-btn-apple]');
    const card = h.root.querySelector('[data-testid=visit-purchase-apple]')!;
    expect(card.classList.contains('is-selected')).toBe(true);
    expect(card.querySelector('button')?.getAttribute('aria-pressed')).toBe('true');
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain('已选苹果 · 1 枚');
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain('目录价 0.25 币');
    const cta = h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!;
    expect(cta.disabled).toBe(false);
    expect(cta.textContent).toBe('推荐购买苹果 · 0.25 币');
    expect(cta.getAttribute('data-arg')).toBe('apple');
    const page = h.text('[data-testid=visit-page]');
    expect(page).toContain('按整果成交');
    expect(page).toContain('不成交不扣果、不加钱');
    expect(page).not.toContain('免费');
    expect(page).not.toContain('宣传');
  });

  it('空态不伪造客户与可卖对象：四卡全禁用，主键写明没有整果可卖', async () => {
    const h = await purchasePage({ fruits: { apple: 0, orange: 0, papaya: 0, watermelon: 0 } });
    expect(h.root.querySelectorAll('.visit-purchase-card')).toHaveLength(4);
    for (const card of h.root.querySelectorAll<HTMLElement>('.visit-purchase-card')) {
      expect(card.querySelector<HTMLButtonElement>('button')!.disabled).toBe(true);
      expect(card.textContent).toContain('缺货 · 0 枚');
    }
    expect(h.text('[data-testid=visit-purchase-empty]')).toContain('没有整果可卖');
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain('没有可卖整果');
    const cta = h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!;
    expect(cta.disabled).toBe(true);
    expect(cta.textContent).toBe('没有整果可卖');
    // 客人是真实等候中的街坊，页面不凭空生成其他买家。
    expect(h.text('[data-testid=visit-purchase-id]').length).toBeGreaterThan(0);
    expect(h.text('[data-testid=visit-purchase-result]')).toBe('');
  });

  it('成交：扣 1 枚、按目录价收款并入群；留在本页显示一次真实结果，返回才回场景', async () => {
    const { config } = purchaseConfig();
    const price = priceOf(config, 'apple');
    const h = await purchasePage();
    const visit = h.state().customers.activeVisitId!;
    const customerId = h.state().customers.visits[visit]!.customerId;
    const cash = h.state().wallet.cash;
    h.click('[data-testid=visit-purchase-btn-apple]');
    h.click('[data-testid=visit-purchase-confirm]');
    // 确认层之前不改库存、不加钱、不结束来访。
    expect(h.state().inventory.fruits.apple).toBe(2);
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state()).toMatchObject({ customers: { activeVisitId: visit } });
    expect(h.text('[data-testid=dialog]')).toContain('成交才会扣 1 枚存库整果');
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(1);
    expect(after.wallet.cash).toBe(cash + price);
    expect(after.ledger.at(-1)).toMatchObject({ delta: price, reason: 'customer_purchase', refId: visit });
    expect(after.customers.visits[visit]!.interaction).toEqual({
      kind: 'purchase', fruitId: 'apple', qty: 1, bought: true, priceMinor: price, converted: true,
    });
    expect(after.customers.byId[customerId]!.joined).toMatchObject({ visitId: visit, method: 'purchase' });
    // 结果页留在接待抽屉里，显示真实对象、1 枚、价格、库存前后、收款与入群。
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=visit-purchase-result]')).not.toBeNull();
    expect(h.text('[data-testid=visit-purchase-response]')).toContain('按目录价买下苹果 1 枚');
    expect(h.text('[data-testid=visit-purchase-response]')).toContain('加入了街坊群');
    const facts = h.text('[data-testid=visit-purchase-facts]');
    expect(facts).toContain('苹果 · 1 枚');
    expect(facts).toContain('2 → 1');
    expect(facts).toContain('0.25 币');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-done]')!.disabled).toBe(true);
    expect(h.text('[data-testid=visit-purchase-result]')).not.toContain('好感');
    expect(h.text('[data-testid=visit-purchase-result]')).not.toContain('利润');

    h.click('[data-testid=visit-back]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.state().inventory.fruits.apple).toBe(1);
    expect(h.state().wallet.cash).toBe(cash + price);
  });

  it('拒绝：不扣果、不加钱、不入群；结果页如实写 0 收款与库存不变', async () => {
    const { config } = purchaseConfig({ purchase: 0 });
    const price = priceOf(config, 'apple');
    const h = await purchasePage({ purchase: 0 });
    const visit = h.state().customers.activeVisitId!;
    const customerId = h.state().customers.visits[visit]!.customerId;
    const cash = h.state().wallet.cash;
    const ledger = h.state().ledger.length;
    h.click('[data-testid=visit-purchase-btn-apple]');
    h.click('[data-testid=visit-purchase-confirm]');
    h.click('[data-testid=dialog-confirm]');

    const after = h.state();
    expect(after.inventory.fruits.apple).toBe(2);
    expect(after.wallet.cash).toBe(cash);
    expect(after.ledger).toHaveLength(ledger);
    expect(after.customers.visits[visit]!.interaction).toEqual({
      kind: 'purchase', fruitId: 'apple', qty: 1, bought: false, priceMinor: price, converted: false,
    });
    expect(after.customers.byId[customerId]!.joined).toBeNull();
    expect(h.app.ui.page).toBe('visit');
    expect(h.text('[data-testid=visit-purchase-response]')).toContain('这次没有买');
    expect(h.text('[data-testid=visit-purchase-response]')).toContain('钱都没动');
    const facts = h.text('[data-testid=visit-purchase-facts]');
    expect(facts).toContain('2 → 2');
    expect(facts).toContain('0 币');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-done]')!.textContent).toBe('未成交');
  });

  it('成交但未入群：照常扣果收款，结果页如实写没有入群', async () => {
    const h = await purchasePage({ recommend: 0 });
    const cash = h.state().wallet.cash;
    h.click('[data-testid=visit-purchase-btn-apple]');
    h.click('[data-testid=visit-purchase-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.fruits.apple).toBe(1);
    expect(h.state().wallet.cash).toBe(cash + 25);
    expect(h.text('[data-testid=visit-purchase-response]')).toContain('这次没有加入街坊群');
    expect(h.text('[data-testid=visit-purchase-response]')).not.toContain('加入了街坊群');
  });

  it('重复只处理一次：确认连点与结果页再次触发都不再扣果或收款', async () => {
    const h = await purchasePage();
    const cash = h.state().wallet.cash;
    h.click('[data-testid=visit-purchase-btn-apple]');
    h.click('[data-testid=visit-purchase-confirm]');
    const confirm = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    confirm.click();
    confirm.click();
    expect(h.state().inventory.fruits.apple).toBe(1);
    expect(h.state().wallet.cash).toBe(cash + 25);
    expect(h.app.ui.page).toBe('visit');
    // 结果页再次触发同一动作、再次选果都被一次凭据挡住。
    h.app.handle('visit-purchase', 'apple');
    h.app.handle('visit-purchase-select', 'orange');
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=visit-purchase-result]')).not.toBeNull();
    expect(h.state().inventory.fruits.apple).toBe(1);
    expect(h.state().wallet.cash).toBe(cash + 25);
  });

  it('源码消费 R18-PROD-FRUIT 同 ID 四果母版，不把 R18-PROMOTION 整页效果图当底图', () => {
    const page = readFileSync('src/ui/views/purchase.ts', 'utf8');
    const assets = readFileSync('src/ui/assets.ts', 'utf8');
    const css = readFileSync('src/ui/purchase.css', 'utf8');
    for (const id of ['APPLE-ICON', 'ORANGE-ICON', 'PAPAYA-ICON', 'WATERMELON-CUT']) {
      expect(assets).toContain(`R18-PROD-FRUIT-${id}`);
    }
    expect(page).toContain('giftFruitIcon');
    expect(page).not.toContain('pageArt(');
    expect(page).not.toContain('promotion.png');
    expect(css).not.toContain('background-image');
    expect(css).toContain('.visit-purchase-cards');
    expect(css).toContain('grid-auto-flow: column');
    expect(css).toContain('.visit-purchase-result');
  });
});
