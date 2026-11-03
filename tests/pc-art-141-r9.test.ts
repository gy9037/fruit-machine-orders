// @vitest-environment happy-dom
// #141 R9：R8 场景/凳/风扇/收款码/对话框真实净件的消费契约。
// 只断言结构、落点与文案（谁用哪个 ID、层序、坐标、装饰语义），像素与视觉由 .local 截图验收。
import { describe, expect, it, vi } from 'vitest';
import { bpRatio } from '../src/domain';
import * as assets from '../src/ui/assets';
import { SCENE_PROP } from '../src/ui/page-art';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

const R9_ART = new Set([
  'R18-PROD-SCENE-BG', 'stool-correct', 'payment-qr',
  'reception-empty-scene-fanless', 'reception-dialog-clean', 'customer-lao_chen-back',
]);

function withVisit() {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000),
    purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000),
  };
  const initial = newState(config, 'pc-art-141-r9');
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  expect(d.s().customers.activeVisitId).not.toBeNull();
  const state = structuredClone(d.s());
  // R11：没有整果时接待两个入口会同时禁用；这里给 5 个整果，保留赠尝/推荐子页的视觉回归。
  state.inventory.fruits.apple = 5;
  return { config, state };
}

function mockR9() {
  const real = assets.assetUrl;
  return vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (R9_ART.has(id) ? `/mock/${id}.png` : real(id)));
}

const inline = (el: Element | null): string => el?.getAttribute('style') ?? '';

describe('R9 主场景：整景去风扇/旧凳，独立凳与收款码在来客之前', () => {
  it('背景换 R9 整景、凳与码落点固定，来客压凳不遮码', async () => {
    const spy = mockR9();
    const h = await mount(withVisit());
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      expect(scene.getAttribute('data-layout')).toBe('main-approved-art');
      expect(scene.querySelector('.scene-backdrop')?.getAttribute('data-asset-id')).toBe('R18-PROD-SCENE-BG');
      expect(scene.querySelector('[data-asset-id=scene-counter-fanless]')).toBeNull();
      // 旧整景/旧柜台裁片不再作为主场景消费者出现。
      expect(scene.querySelector('[data-asset-id=scene-clean]')).toBeNull();
      expect(scene.querySelector('.scene-counter-art')).toBeNull();

      const stool = scene.querySelector('[data-testid=scene-stool]')!;
      expect(stool.querySelector('img')?.getAttribute('data-asset-id')).toBe('stool-correct');
      expect(stool.querySelector('img')?.getAttribute('alt')).toBe('');
      expect(inline(stool)).toBe('left:281px;top:747px;width:166px;height:221px');

      const qr = scene.querySelector('[data-testid=scene-payment-qr]')!;
      expect(qr.querySelector('img')?.getAttribute('data-asset-id')).toBe('payment-qr');
      expect(inline(qr)).toBe('left:642px;top:460px;width:48.5px;height:60px');
      expect(qr.getAttribute('role')).toBe('img');
      expect(qr.getAttribute('aria-label')).toContain('游戏装饰道具');
      expect(qr.getAttribute('aria-label')).toContain('不能真实支付');
      // 装饰道具：不是按钮/链接，没有支付动作。
      expect(qr.closest('button, a')).toBeNull();
      expect(scene.querySelector('[data-testid=scene-payment-qr] [data-action]')).toBeNull();

      // R38 层序：凳影/凳 → 阿荣 → 桌沿 → 手机/码牌 → 来客；来客仍在最前。
      const order = [...scene.querySelectorAll('[data-testid=scene-stool], [data-testid=scene-payment-qr], .scene-customer-art')]
        .map((el) => el.getAttribute('data-testid') ?? (el.classList.contains('scene-customer-art') ? 'guest' : '?'));
      expect(order).toEqual(['scene-stool', 'scene-payment-qr', 'guest']);
      // R12 共用落点：凳心对齐来客臀心，可见脚底仍在 1280×720 安全区（975）内。
      expect(SCENE_PROP.stool).toEqual([281, 747, 166, 221]);
      expect(SCENE_PROP.stool[1] + SCENE_PROP.stool[3] * 1391 / 1448).toBeLessThan(975);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('R9 接待：左净景/对话整板/凳/码 + 原有按钮与焦点', () => {
  it('整板换 reception-dialog-clean 并按 R54 [900,67,620,944] 落到舞台底缘；凳与码用主场景同坐标', async () => {
    const spy = mockR9();
    const h = await mount(withVisit());
    try {
      h.click('[data-testid=hs-reception]');
      const stage = h.root.querySelector<HTMLElement>('.visit-stage')!;
      expect(stage).not.toBeNull();
      expect(stage.querySelector('.visit-scene-left-art')?.getAttribute('data-asset-id')).toBe('reception-empty-scene-fanless');
      const panel = stage.querySelector('.visit-panel-wrap')!;
      expect(panel.querySelector('img')?.getAttribute('data-asset-id')).toBe('reception-dialog-clean');
      expect(inline(panel)).toBe('--x:900;--y:67;--w:620;--h:944');
      // 旧整板不再消费。
      expect(stage.querySelector('[data-asset-id=reception-panel]')).toBeNull();

      const stool = stage.querySelector('.visit-stool')!;
      expect(stool.querySelector('img')?.getAttribute('data-asset-id')).toBe('stool-correct');
      expect(inline(stool)).toBe('--x:281;--y:747;--w:166;--h:221');
      const qr = stage.querySelector('.visit-payment-qr')!;
      expect(qr.querySelector('img')?.getAttribute('data-asset-id')).toBe('payment-qr');
      expect(inline(qr)).toBe('--x:642;--y:460;--w:48.5;--h:60');
      expect(qr.getAttribute('aria-label')).toContain('不能真实支付');

      // 来客在凳之后绘制：臀压凳面、凳子不被前景层盖住。
      const guest = stage.querySelector('.visit-guest')!;
      expect(guest).not.toBeNull();
      const all = [...stage.querySelectorAll('.visit-stool, .visit-guest')];
      expect(all.indexOf(guest)).toBeGreaterThan(all.indexOf(stool));

      // 关闭仍是 R8 木牌按钮 + × 字（新净板无内置按钮），按钮/焦点样式保留。
      const close = stage.querySelector<HTMLElement>('[data-testid=visit-close]')!;
      expect(close.textContent).toContain('×');
      expect(close.querySelector('img')).toBeNull();
      expect(stage.querySelectorAll('.visit-submit .primary, .visit-back, .visit-choice').length).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('请他尝果/推荐购买仍走 R8 统一主键与返回键，不出现支付/收款码文案', async () => {
    const spy = mockR9();
    const h = await mount(withVisit());
    try {
      h.click('[data-testid=hs-reception]');
      h.click('[data-testid=visit-open-gift]');
      expect(h.text('.visit-title')).toBe('请他尝果');
      expect(h.root.querySelector('.visit-submit .primary')).not.toBeNull();
      expect(h.root.querySelector('.visit-back')).not.toBeNull();
      h.click('[data-testid=visit-back]');
      h.click('[data-testid=visit-open-recommend]');
      expect(h.text('.visit-title')).toBe('推荐购买');
      expect(h.text('.visit-submit')).toContain('推荐购买');
      // 收款码只是场景道具，不能出现在成交/支付文案里。
      expect(h.root.querySelector('.visit-stage')!.textContent).not.toMatch(/扫码|扫码支付|支付成功|已收款/);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});
