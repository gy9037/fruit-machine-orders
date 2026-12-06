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

// 原稿预览布局数据（runtime-preview.json，私有构建在 1280×720 与 1440×900 实测的屏幕 px）。
// 两档舞台缩放不同：s = heroWidth / 514（约 0.5605 与 0.7419），纵向原点由四果卡顶 520 反推。
// 每档各自换回设计 px 后，必须都落在 WHOLE_PLATE 的同一组常数上。
const PREVIEW = [
  { view: 'gift', width: 1280, headerBottom: 242.0806427001953, cardsTop: 347.45159912109375, inkTop: 243.30351699620996, inkBottom: 346.2287248250791, rimCenter: 870.9193725585938, newRimWidth: 213.49337663512952, heroX: 726.875, heroWidth: 288.0887451171875 },
  { view: 'recommend', width: 1280, headerBottom: 244.3225860595703, cardsTop: 347.45159912109375, inkTop: 245.5681062481039, inkBottom: 346.20607893256016, rimCenter: 870.9193725585938, newRimWidth: 208.7490621524117, heroX: 726.875, heroWidth: 288.0887451171875 },
  { view: 'gift', width: 1440, headerBottom: 302.32257080078125, cardsTop: 441.80645751953125, inkTop: 303.94133912644116, inkBottom: 440.1876891938713, rimCenter: 1025.6774291992188, newRimWidth: 282.6100033576892, heroX: 835, heroWidth: 381.3548583984375 },
  { view: 'recommend', width: 1440, headerBottom: 305.29034423828125, cardsTop: 441.80645751953125, inkTop: 306.9390900734109, inkBottom: 440.15771168440165, rimCenter: 1025.6774291992188, newRimWidth: 276.3297151237877, heroX: 835, heroWidth: 381.3548583984375 },
] as const;

describe('#215 原稿预览两档视口换算到设计坐标', () => {
  it.each(PREVIEW)('$view @ $width：按本档舞台缩放换回设计 px，落在 WHOLE_PLATE 同一组值', async (r) => {
    const { WHOLE_PLATE } = await import('../src/ui/fruit-plate');
    const fit = r.view === 'gift' ? WHOLE_PLATE.gift : WHOLE_PLATE.purchase;
    const frameY = r.view === 'gift' ? 336 : 352;
    const headerDesign = r.view === 'gift' ? 332 : 336;
    const s = r.heroWidth / 514;
    const oy = r.cardsTop - 520 * s;
    const design = (y: number) => (y - oy) / s;
    expect(design(r.headerBottom)).toBeCloseTo(headerDesign, 2);
    const inkTop = design(r.inkTop), inkBottom = design(r.inkBottom);
    const scale = (inkBottom - inkTop) / 202; // 原稿透明边界 y5—206（含）
    expect(scale).toBeCloseTo(fit.scale, 4);
    expect(inkTop - 5 * scale - frameY).toBeCloseTo(fit.top, 2);
    expect(948 + (r.rimCenter - r.heroX) / s).toBeCloseTo(948 + 257, 2); // 盘心 = 果盘框中线
    expect(r.newRimWidth / s / fit.scale).toBeCloseTo(419, 1); // 盘沿 419 原稿 px
  });
});
