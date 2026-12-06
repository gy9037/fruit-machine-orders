// @vitest-environment happy-dom
// #139 Page2 L08：接待三视图共用同一 1586×992 舞台、同一位阿荣与同一块右板；
// 无来访只看空态，不留假客人；赠尝只列主四果（历史果持有才追加），不出现设计示例库存。

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bpRatio } from '../src/domain';
import { fruitName, money } from '../src/ui/format';
import { renderVisit } from '../src/ui/views/visit';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

function fixture(discovered = false) {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = { gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000), purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000) };
  const initial = newState(config, 'pc-art-139-visit');
  initial.inventory.fruits = { ...initial.inventory.fruits, apple: 2, papaya: 1 };
  initial.inventory.remainders = { ...initial.inventory.remainders, orange: 20 };
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  const visitId = d.s().customers.activeVisitId;
  expect(visitId).not.toBeNull();
  if (discovered) d.ok({ type: 'DiscoverPreference', visitId: visitId! });
  return { config, state: d.s() };
}

/** 舞台骨架与纸内内容分离：三个视图都必须各有一份舞台、阿荣位与右板位。 */
function fixturePrice(id: string): string {
  const config = sampleConfig();
  return money(config.fruits.find((fruit) => fruit.id === id)!.priceMinor, config.currency.moneyScale);
}

function skeleton(root: ParentNode): void {
  expect(root.querySelectorAll('.visit-stage')).toHaveLength(1);
  expect(root.querySelectorAll('.visit-owner')).toHaveLength(1);
  expect(root.querySelectorAll('.visit-panel-wrap')).toHaveLength(1);
  expect(root.querySelectorAll('.visit-title')).toHaveLength(1);
  expect(root.querySelectorAll('.visit-close')).toHaveLength(1);
}

describe('#139 接待三视图共用舞台', () => {
  it('home → gift → recommend 只换纸内内容，舞台骨架不增删', async () => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    expect(h.root.querySelector<HTMLElement>('.visit-stage')!.getAttribute('data-view')).toBe('home');
    skeleton(h.root);

    h.click('[data-testid=visit-open-gift]');
    expect(h.root.querySelector<HTMLElement>('.visit-stage')!.getAttribute('data-view')).toBe('gift');
    skeleton(h.root);
    expect(h.text('.visit-title')).toBe('请他尝果');

    h.click('[data-testid=visit-back]');
    h.click('[data-testid=visit-open-recommend]');
    expect(h.root.querySelector<HTMLElement>('.visit-stage')!.getAttribute('data-view')).toBe('recommend');
    skeleton(h.root);
    expect(h.text('.visit-title')).toBe('推荐购买');
  });

  it('两枚门牌用新文案：请他尝果 / 推荐购买，不出现旧牌“赠送品尝 / 推销”', async () => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    const gift = h.text('[data-testid=visit-open-gift]');
    const promo = h.text('[data-testid=visit-open-recommend]');
    expect(gift).toContain('请他尝果');
    expect(promo).toContain('推荐购买');
    expect(gift).not.toContain('赠送品尝');
    expect(promo).not.toContain('推销');
  });

  it('推荐购买页列真实四果与目录价，默认选中已发现偏好果，不再显示免费推介示例', async () => {
    const h = await mount(fixture(true));
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-recommend]');
    const cards = [...h.root.querySelectorAll('.visit-purchase-card')];
    expect(cards.map((el) => el.getAttribute('data-key'))).toEqual([
      'purchase-apple',
      'purchase-orange',
      'purchase-papaya',
      'purchase-watermelon',
    ]);
    const applePrice = fixturePrice('apple');
    expect(h.text('[data-testid=visit-purchase-apple]')).toContain(`${applePrice} 币`);
    expect(h.root.querySelector('[data-testid=visit-purchase-apple]')!.classList.contains('is-selected')).toBe(true);
    expect(h.root.querySelector('[data-testid=visit-purchase-btn-apple]')!.getAttribute('aria-pressed')).toBe('true');
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain(`目录价 ${applePrice} 币`);
    expect(h.text('[data-testid=visit-purchase-confirm]')).toContain(`推荐购买苹果 · ${applePrice} 币`);
    expect(h.text('[data-testid=visit-purchase-joined]')).toContain('尚未入群');
    expect(h.text()).toContain('按整果成交');
    expect(h.text()).not.toContain('免费介绍');
    expect(h.text()).not.toContain('开始推荐');
  });

  it('unknown preference 时不默认选果，确认按钮禁用并提示先选一枚存库整果', async () => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-recommend]');
    expect(h.root.querySelector('[data-testid=visit-purchase-apple]')!.classList.contains('is-selected')).toBe(false);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-purchase-confirm]')!.disabled).toBe(true);
    expect(h.text('[data-testid=visit-purchase-confirm]')).toContain('选择水果后推荐购买');
    expect(h.text('[data-testid=visit-purchase-summary]')).toContain('未选水果');
  });

  it('无等待来访只出空态纸面：阿荣与右板仍在，但没有客人回贴', async () => {
    const h = await mount(fixture());
    const base = h.ctx();
    const html = renderVisit({
      ...base,
      state: { ...base.state!, customers: { ...base.state!.customers, activeVisitId: null } },
    });
    expect(html).toContain('data-view="empty"');
    expect(html).toContain('门前没有正在等候的街坊');
    expect(html).toContain('visit-owner');
    expect(html).not.toContain('visit-guest');
    expect(html).not.toContain('customer-');
  });

  it('赠尝只列主四果；历史果未持有不出现，设计示例库存与 8 果不上屏', async () => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    h.click('[data-testid=visit-open-gift]');
    const cards = [...h.root.querySelectorAll('.visit-fruit')];
    expect(cards.map((el) => el.getAttribute('data-key'))).toEqual(['gift-apple', 'gift-orange', 'gift-papaya', 'gift-watermelon']);
    expect(h.root.querySelector('.visit-fruit-grid')!.children).toHaveLength(4);
    const text = h.text('[data-testid=visit-gifts]');
    for (const absent of ['梨', '葡萄', '桃', '火龙果']) expect(text).not.toContain(absent);
    // R10 小修：卡片只显示整果数量；尾数属仓库结算，接待页不再说明也不出金额。
    expect(h.text('[data-testid=visit-gift-orange]')).toContain('没有整果');
    expect(h.text('[data-testid=visit-gift-orange]')).not.toContain('尾');
    expect(h.text('[data-testid=visit-gift-orange]')).not.toContain('0.20');
  });

  it('未发现偏好时整页不出现果名；发现后纸面同步显示', async () => {
    const unknown = await mount(fixture());
    unknown.click('[data-testid=hs-reception]');
    const state = unknown.state();
    const visit = state.customers.visits[state.customers.activeVisitId!]!;
    const pref = state.customers.byId[visit.customerId]!.preference;
    expect(pref.discovered).toBe(false);
    expect(unknown.root.querySelector('.visit-stage')!.textContent).not.toContain(fruitName(pref.fruitId));
    expect(unknown.text('[data-testid=visit-pref]')).toContain('还没了解');

    const known = await mount(fixture(true));
    known.click('[data-testid=hs-reception]');
    expect(known.text('[data-testid=visit-pref]')).toContain(fruitName(pref.fruitId));
  });
  it('画外栏与 R24 果盘：舞台 contain、右板按批准纸面注册，赠尝/推介共用写实盘', async () => {
    const h = await mount(fixture(true));
    h.click('[data-testid=hs-reception]');
    expect(h.root.querySelector('.visit-bench')).not.toBeNull();
    expect(h.root.querySelector('.visit-stage-wrap')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=visit-chrome-top]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=visit-chrome-bottom]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=visit-back-shop]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=visit-wallet]')).not.toBeNull();
    const panel = h.root.querySelector<HTMLElement>('.visit-panel-wrap')!;
    expect(panel.getAttribute('style')).toContain('--x:870;--y:92;--w:661;--h:882');
    const css = readFileSync('src/ui/visit.css', 'utf8');
    expect(css).toContain('grid-template-rows: 56px minmax(0, 1fr) 56px');
    expect(css).toContain('.visit-stage-wrap { position: relative; min-height: 0; overflow: hidden; }');
    const app = readFileSync('src/ui/app.ts', 'utf8');
    const visitScale = /const visit = Math\.min\([^;]+;/.exec(app)?.[0] ?? '';
    expect(visitScale).toContain('vh - 112');

    h.click('[data-testid=visit-open-gift]');
    const giftPlate = h.root.querySelector('[data-testid=visit-gift-hero]')!;
    expect(giftPlate.classList.contains('fruit-plate-hero')).toBe(true);
    // #215：私有构建有 R18 一体果盘时只出这一张（原稿含四果），分支细节见 whole-plate-215.test.ts。
    const giftWhole = giftPlate.classList.contains('is-whole');
    expect(giftPlate.querySelectorAll('.fruit-plate-fruit')).toHaveLength(giftWhole ? 0 : 4);
    // 私有构建有 R24 盘件时输出盘沿裁片；公开构建缺件走显式 fallback，不用旧椭圆盘冒充。
    expect(giftWhole || giftPlate.querySelector('.fruit-plate-front') !== null || giftPlate.classList.contains('is-fallback')).toBe(true);
    h.click('[data-testid=visit-back]');
    h.click('[data-testid=visit-open-recommend]');
    const purchasePlate = h.root.querySelector('[data-testid=visit-purchase-hero]')!;
    expect(purchasePlate.classList.contains('fruit-plate-hero')).toBe(true);
    expect(purchasePlate.querySelectorAll('.fruit-plate-fruit')).toHaveLength(purchasePlate.classList.contains('is-whole') ? 0 : 4);
    const plateCss = readFileSync('src/ui/fruit-plate.css', 'utf8');
    expect(plateCss).toContain('clip-path: inset(60% 0 0 0)');
    expect(plateCss).toContain('.fruit-plate-hero.is-fallback');
  });

});
