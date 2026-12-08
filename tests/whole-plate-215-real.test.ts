// @vitest-environment happy-dom
// #215：不 mock 资源，走真实 assetUrl。默认测试模式由 vite.config 的 publicUnitResources 去掉 Git 排除目录，
// 即公开构建：无论工作树是否带私件，都必须退回分层盘 + 四果。
// 私有构建（工作树带 R18-WHOLE-PLATE）的真实分支在 private-resources 模式验证，见 private-resources-222.test.ts。
import { describe, expect, it } from 'vitest';
import { bpRatio } from '../src/domain';
import { assetUrl } from '../src/ui/assets';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

function fixture() {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = { gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000), purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000) };
  const initial = newState(config, 'whole-plate-215-real');
  initial.inventory.fruits = { ...initial.inventory.fruits, apple: 2 };
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  return { config, state: d.s() };
}

const PAGES = [
  { open: 'visit-open-gift', hero: 'visit-gift-hero' },
  { open: 'visit-open-recommend', hero: 'visit-purchase-hero' },
] as const;

describe('#215 真实资源：公开构建没有一体果盘', () => {
  it('公开资源索引里没有 R18-WHOLE-PLATE', () => {
    expect(assetUrl('R18-WHOLE-PLATE')).toBeNull();
  });
  it.each(PAGES)('$hero 退回分层盘 + 四果', async (page) => {
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    h.click(`[data-testid=${page.open}]`);
    const hero = h.root.querySelector(`[data-testid=${page.hero}]`)!;
    expect(hero.classList.contains('is-whole')).toBe(false);
    expect(hero.querySelector('[data-asset-id=R18-WHOLE-PLATE]')).toBeNull();
    expect(hero.querySelectorAll('.fruit-plate-fruit')).toHaveLength(4);
  });
});
