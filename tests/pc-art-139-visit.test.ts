// @vitest-environment happy-dom
// #139 Page2 L08：接待三视图共用同一 1586×992 舞台、同一位阿荣与同一块右板；
// 无来访只看空态，不留假客人；赠尝只列主四果（历史果持有才追加），不出现设计示例库存。

import { describe, expect, it } from 'vitest';
import { bpRatio } from '../src/domain';
import { fruitName } from '../src/ui/format';
import { renderVisit } from '../src/ui/views/visit';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

function fixture(discovered = false) {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = { gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000) };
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
    expect(h.text('.visit-title')).toBe('赠送品尝');

    h.click('[data-testid=visit-back]');
    h.click('[data-testid=visit-open-recommend]');
    expect(h.root.querySelector<HTMLElement>('.visit-stage')!.getAttribute('data-view')).toBe('recommend');
    skeleton(h.root);
    expect(h.text('.visit-title')).toBe('免费推介');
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
    // 尾数只作“不可品尝”说明，不参与赠送。
    expect(h.text('[data-testid=visit-gift-orange]')).toContain('尾数 0.20 币不能品尝');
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
});
