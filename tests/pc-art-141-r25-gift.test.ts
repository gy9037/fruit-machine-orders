// @vitest-environment happy-dom
// #139/#141 R25：请他尝果按 R18-UI-10 的四果一排、选中行、主键与一次真实结果；
// 只改赠尝子页，不恢复 8 果、不铺整页效果图、不写价格或假库存。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bpRatio } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

function giftConfig(opts: { gift?: number; fruits?: Record<string, number> } = {}): { config: GameConfig; state: GameState } {
  const base = sampleConfig();
  const config = structuredClone(base);
  config.features.customerFlow = true;
  config.customers.candidates = [base.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    recommend: bpRatio(10_000),
    purchase: bpRatio(10_000),
    purchaseMatched: bpRatio(10_000),
    gift: bpRatio(opts.gift ?? 10_000),
    giftMatched: bpRatio(10_000),
  };
  const initial = newState(config, 'pc-art-141-r25-gift');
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

async function giftPage(opts: { gift?: number; fruits?: Record<string, number> } = {}) {
  const h = await mount(giftConfig(opts));
  h.click('[data-testid=hs-reception]');
  if (h.root.querySelector('[data-testid=visit-open-gift]')?.hasAttribute('disabled')) {
    h.app.handle('visit-view', 'gift');
  } else {
    h.click('[data-testid=visit-open-gift]');
  }
  return h;
}

describe('R25 请他尝果', () => {
  it('四果一排、真实库存与缺货原因；只出现主四果，不恢复 8 果或设计示例数量', async () => {
    const h = await giftPage();
    const cards = [...h.root.querySelectorAll('.visit-gift-card')];
    expect(cards.map((el) => el.getAttribute('data-key'))).toEqual(['gift-apple', 'gift-orange', 'gift-papaya', 'gift-watermelon']);
    expect(h.root.querySelector('.visit-gift-cards')?.children).toHaveLength(4);
    expect(h.text('[data-testid=visit-gift-apple]')).toContain('库存 2');
    expect(h.text('[data-testid=visit-gift-orange]')).toContain('库存 1');
    for (const id of ['papaya', 'watermelon']) {
      expect(h.text(`[data-testid=visit-gift-${id}]`)).toContain('0 枚整果');
      expect(h.text(`[data-testid=visit-gift-${id}]`)).toContain('没有整果');
      expect(h.root.querySelector<HTMLButtonElement>(`[data-testid=visit-gift-btn-${id}]`)!.disabled).toBe(true);
    }
    const text = h.text('[data-testid=visit-gifts]');
    for (const absent of ['梨', '葡萄', '桃', '火龙果', '库存 30', '02:18']) expect(text).not.toContain(absent);
    expect(h.text('[data-testid=visit-gift-summary]')).toContain('未选水果');
    expect(h.text('[data-testid=visit-gift-summary]')).toContain('可赠 2 种');
  });

  it('选中卡与主键同源；赠 1 枚、不收费、不显示价格', async () => {
    const h = await giftPage();
    h.click('[data-testid=visit-gift-btn-apple]');
    const card = h.root.querySelector('[data-testid=visit-gift-apple]')!;
    expect(card.classList.contains('is-selected')).toBe(true);
    expect(card.querySelector('button')?.getAttribute('aria-pressed')).toBe('true');
    expect(h.text('[data-testid=visit-gift-summary]')).toContain('已选苹果 · 1 枚');
    expect(h.text('[data-testid=visit-gift-summary]')).toContain('库存 2');
    const cta = h.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-confirm]')!;
    expect(cta.disabled).toBe(false);
    expect(cta.textContent).toBe('请他尝苹果 · 1 枚');
    expect(cta.getAttribute('data-arg')).toBe('apple');
    const page = h.text('[data-testid=visit-page]');
    expect(page).toContain('每次消耗 1 枚整果；未入群不返还。赠尝不收费。');
    expect(page).not.toContain('目录价');
    expect(page).not.toContain('币');
  });

  it('空态不伪造可赠对象：四卡全禁用，主键写明没有整果可赠', async () => {
    const h = await giftPage({ fruits: { apple: 0, orange: 0, papaya: 0, watermelon: 0 } });
    expect(h.root.querySelectorAll('.visit-gift-card')).toHaveLength(4);
    for (const card of h.root.querySelectorAll<HTMLElement>('.visit-gift-card')) {
      expect(card.querySelector<HTMLButtonElement>('button')!.disabled).toBe(true);
      expect(card.textContent).toContain('0 枚整果');
    }
    expect(h.text('[data-testid=visit-gift-empty]')).toContain('没有整果可请他尝');
    expect(h.text('[data-testid=visit-gift-summary]')).toContain('没有可赠整果');
    const cta = h.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-confirm]')!;
    expect(cta.disabled).toBe(true);
    expect(cta.textContent).toBe('没有整果可赠');
  });

  it('提交成交后留在本页显示一次真实结果：对象、1 枚、库存前后与入群；返回才回场景', async () => {
    const h = await giftPage({ gift: 10_000 });
    h.click('[data-testid=visit-gift-btn-apple]');
    h.click('[data-testid=visit-gift-confirm]');
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.text('[data-testid=dialog]')).toContain('赠尝不收费');
    h.click('[data-testid=dialog-confirm]');
    expect(h.app.ui.page).toBe('visit');
    const result = h.root.querySelector('[data-testid=visit-gift-result]')!;
    expect(result.getAttribute('data-gift-state')).toBe('result');
    expect(h.text('[data-testid=visit-gift-response]')).toContain('老陈尝了苹果');
    expect(h.text('[data-testid=visit-gift-response]')).toContain('加入了街坊群');
    expect(h.text('[data-testid=visit-gift-facts]')).toContain('苹果 · 1 枚');
    expect(h.text('[data-testid=visit-gift-facts]')).toContain('2 → 1');
    expect(h.text('[data-testid=visit-gift-facts]')).toContain('0 币');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-gift-done]')!.disabled).toBe(true);
    expect(h.state().inventory.fruits.apple).toBe(1);
    h.click('[data-testid=visit-back]');
    expect(h.app.ui.page).toBe('scene');
    expect(h.state().inventory.fruits.apple).toBe(1);
  });

  it('拒绝也扣果并显示真实未入群；同一确认连点两次只处理一次', async () => {
    const h = await giftPage({ gift: 0 });
    const visit = h.state().customers.activeVisitId!;
    h.click('[data-testid=visit-gift-btn-apple]');
    h.click('[data-testid=visit-gift-confirm]');
    const confirm = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    confirm.click();
    confirm.click();
    expect(h.state().inventory.fruits.apple).toBe(1);
    const after = h.state().customers.visits[visit]!;
    expect(after.interaction).toMatchObject({ kind: 'gift', fruitId: 'apple', qty: 1, converted: false });
    expect(h.state().customers.byId[after.customerId]!.joined).toBeNull();
    expect(h.app.ui.page).toBe('visit');
    expect(h.text('[data-testid=visit-gift-response]')).toContain('这次没多聊');
    expect(h.text('[data-testid=visit-gift-response]')).toContain('没有入群');
    expect(h.text('[data-testid=visit-gift-facts]')).toContain('2 → 1');
    // 结果页上再次触发同一动作也已被一次凭据挡住，不回到确认层、不再扣果。
    h.app.handle('visit-gift', 'apple');
    expect(h.app.ui.page).toBe('visit');
    expect(h.root.querySelector('[data-testid=visit-gift-result]')).not.toBeNull();
    expect(h.state().inventory.fruits.apple).toBe(1);
  });

  it('源码消费 R18-PROD-FRUIT 同 ID 四果母版，不把 R18-GIFT 整页效果图当底图', () => {
    const gift = readFileSync('src/ui/views/gift.ts', 'utf8');
    const assets = readFileSync('src/ui/assets.ts', 'utf8');
    const css = readFileSync('src/ui/gift.css', 'utf8');
    for (const id of ['APPLE-ICON', 'ORANGE-ICON', 'PAPAYA-ICON', 'WATERMELON-CUT']) {
      expect(assets).toContain(`R18-PROD-FRUIT-${id}`);
    }
    expect(gift).toContain('giftFruitIcon');
    expect(gift).not.toContain('pageArt(');
    expect(gift).not.toContain('gift.png');
    expect(css).toContain('.visit-gift-cards');
    expect(css).toContain('grid-auto-flow: column');
    expect(css).toContain('.visit-gift-result');
  });
});
