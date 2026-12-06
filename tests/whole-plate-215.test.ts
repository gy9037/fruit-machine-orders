// @vitest-environment happy-dom
// #215/#297：业主 12 月 6 日确认「直接使用原稿预览就可以了」。
// 「请他尝果」「推荐购买」有 R18 一体果盘（480×220 透明 PNG，私有件）时只显示这一张图，
// 位置与大小按原稿预览布局数据；缺件时仍走原 R24 分层盘 + 四果。
// 资源在 Git 排除目录，这里用 mock 固定两条分支，不随工作树是否带私件改变。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bpRatio } from '../src/domain';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

const WHOLE = 'R18-WHOLE-PLATE';
let wholeUrl: string | null = null;
vi.mock('../src/ui/assets', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/ui/assets')>();
  return { ...real, assetUrl: (id: string) => (id === WHOLE ? wholeUrl : real.assetUrl(id)) };
});
afterEach(() => { wholeUrl = null; });

function fixture() {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = { gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000), purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000) };
  const initial = newState(config, 'whole-plate-215');
  initial.inventory.fruits = { ...initial.inventory.fruits, apple: 2, papaya: 1 };
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  d.ok({ type: 'DiscoverPreference', visitId: d.s().customers.activeVisitId! });
  return { config, state: d.s() };
}

/** 设计坐标 `--x/--y/--w/--h`。 */
function box(el: Element): { x: number; y: number; w: number; h: number } {
  const style = el.getAttribute('style') ?? '';
  const num = (k: string) => Number(new RegExp(`--${k}:(-?[\\d.]+)`).exec(style)?.[1]);
  return { x: num('x'), y: num('y'), w: num('w'), h: num('h') };
}
function px(style: string, prop: string): number {
  return Number(new RegExp(`(?:^|;)${prop}:(-?[\\d.]+)px`).exec(style)?.[1]);
}

// 原稿 PNG 的透明边界：x18—469，y5—206（含）。原稿预览布局数据（runtime-preview.json，
// 1280×720 与 1440×900 两档一致）换算到设计坐标后：
//   赠尝   可见盘面上缘 = 身份区底 332 + 24/11，下缘 = 四果卡顶 520 − 24/11，盘心 = 果盘框中线
//   推荐购买 可见盘面上缘 = 身份区底 336 + 20/9， 下缘 = 四果卡顶 520 − 20/9， 盘心 = 果盘框中线
const PAGES = [
  { open: 'visit-open-gift', hero: 'visit-gift-hero', inkTop: 332 + 24 / 11, inkBottom: 520 - 24 / 11 },
  { open: 'visit-open-recommend', hero: 'visit-purchase-hero', inkTop: 336 + 20 / 9, inkBottom: 520 - 20 / 9 },
] as const;

describe('#215 R18 一体果盘接入赠尝与推荐购买', () => {
  it.each(PAGES)('$hero：有原稿时只显示一体盘，按原稿预览的位置与大小', async (page) => {
    wholeUrl = '/fixture/R18-WHOLE-PLATE.png';
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    h.click(`[data-testid=${page.open}]`);
    const hero = h.root.querySelector(`[data-testid=${page.hero}]`)!;
    expect(hero.classList.contains('is-whole')).toBe(true);
    const imgs = hero.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    const img = imgs[0]!;
    expect(img.getAttribute('data-asset-id')).toBe(WHOLE);
    expect(img.getAttribute('src')).toBe(wholeUrl);
    // 原稿已含四果：不再叠 R24 空盘、盘沿裁片或 R19 四果图标。
    expect(hero.querySelector('.fruit-plate-fruit')).toBeNull();
    expect(hero.querySelector('.fruit-plate-front')).toBeNull();
    expect(hero.querySelector('[data-asset-id=R23-GIFT-PLATE]')).toBeNull();

    const frame = box(hero);
    const style = img.getAttribute('style') ?? '';
    const left = px(style, 'left'), top = px(style, 'top'), width = px(style, 'width'), height = px(style, 'height');
    const scale = width / 480;
    expect(height / width).toBeCloseTo(220 / 480, 3);
    expect(frame.x + left + width / 2).toBeCloseTo(frame.x + frame.w / 2, 2);
    expect(frame.y + top + 5 * scale).toBeCloseTo(page.inkTop, 2);
    expect(frame.y + top + 207 * scale).toBeCloseTo(page.inkBottom, 2);
  });

  it.each(PAGES)('$hero：缺原稿时仍是 R24 分层盘或原生盘底 + 四果', async (page) => {
    wholeUrl = null;
    const h = await mount(fixture());
    h.click('[data-testid=hs-reception]');
    h.click(`[data-testid=${page.open}]`);
    const hero = h.root.querySelector(`[data-testid=${page.hero}]`)!;
    expect(hero.classList.contains('is-whole')).toBe(false);
    expect(hero.querySelector(`[data-asset-id=${WHOLE}]`)).toBeNull();
    expect(hero.querySelectorAll('.fruit-plate-fruit')).toHaveLength(4);
  });
});
