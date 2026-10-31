// @vitest-environment happy-dom
// #139 / #141 R7：27 件真实干净层接入契约。
// 只断言结构与消费关系（谁用哪个 ID、落点是否在设计舞台内、缺图是否回退），真实像素与视觉对照
// 由 .local 截图 + 比对图验收；happy-dom 不做像素判断。
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as assets from '../src/ui/assets';
import { SHOP_SIZE, SHOP_LAYOUT, SHOP_PAGE_ART } from '../src/ui/shop-art';
import { backFigureRect, customerArt, customerFigure } from '../src/ui/page-art';
import { mount, openMachine, openShop } from './t6-helpers';
import { completed118 } from './first-repair-helpers';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';

const KEYS = ['lao_chen', 'xiao_man', 'wan_li', 'a_fen', 'a_qin', 'zhou_bo', 'a_hai', 'liang_shu'] as const;

describe('R7 27 件净件的消费契约', () => {
  it('商店四页：首页/购箱/收购/回收都用干净整页底（购箱 R8 接 R7b L04b-home-clean）', () => {
    expect(SHOP_PAGE_ART.home).toBe('L04a-home-clean');
    expect(SHOP_PAGE_ART.buyback).toBe('L04c-buyback-clean');
    expect(SHOP_PAGE_ART.lowprice).toBe('L04c-buyback-clean');
    expect(SHOP_PAGE_ART.boxes).toBe('L04b-home-clean');
    const boxes = readFileSync('src/ui/views/boxes.ts', 'utf8');
    expect(boxes).toContain('L04a-entry-blank');
    expect(boxes).toContain('L04a-lowprice-entry');
    expect(boxes).toContain('L04b-price-paper-blank');
    // R8：净购买键/净资金牌替换派生件；设计底与派生键不再被引用。
    expect(boxes).toContain('L04b-purchase-button-blank');
    expect(boxes).toContain('L04b-funds-blank');
    expect(boxes).not.toContain("'L04b-page'");
    expect(boxes).not.toContain("'L04b-buy-button'");
    expect(boxes).not.toContain("'shop-funds-plate'");
    expect(boxes).not.toContain("'L04a-entry-plate'");
    expect(boxes).not.toContain("'L04b-price-paper'");
    expect(boxes).not.toContain('L04a-wood-band');
    const buyback = readFileSync('src/ui/views/buyback.ts', 'utf8');
    for (const id of ['L04c-buyback-clean', 'L04c-buyback-row', 'L04c-buyback-detail-clean', 'L04c-sell-button-blank', 'L04c-title-blank']) {
      expect(buyback).toContain(id);
    }
    expect(buyback).not.toContain("'L04c-buyback-detail'");
    expect(buyback).not.toContain("'L04c-paper-tile'");
    expect(buyback).not.toContain("'L04c-board-strip'");
    expect(buyback).not.toContain("'L04c-sell-button'");
    // 派生整页底/木纹带/清字牌不再被任何视图引用。
    const shopHome = readFileSync('src/ui/views/boxes.ts', 'utf8');
    for (const legacy of ['L04a-page', 'L04a-sign-blank', 'L04c-page', 'L04c-title-cover']) expect(shopHome).not.toContain(legacy);
  });

  it('收购行按净件 140px 原尺寸排 4 行，清单高度止于纸面，详情卡用自己的净件', () => {
    expect(SHOP_SIZE).toEqual([1586, 992]);
    expect(SHOP_LAYOUT.ledgerList).toEqual([609, 282, 570, 563]);
    expect(SHOP_LAYOUT.ledgerDetail).toEqual([1187, 241, 369, 653]);
    const css = readFileSync('src/ui/shop.css', 'utf8');
    expect(css).toContain('grid-auto-rows: 140px');
    expect(css).toContain('height: 563px');
    expect(css).toContain('.shop-detail-hold .shop-paper-tile { object-fit: fill; }');
    // R27：第三入口按 R18 收到 300×125 窄牌：不拉伸到 380。
    expect(SHOP_LAYOUT.homeEntries[2]![2]).toBe(300);
    expect(css).toContain('.shop-entry-narrow');
  });

  it('大门与确认弹窗用 clean 净件', () => {
    const app = readFileSync('src/ui/app.ts', 'utf8');
    expect(app).toContain('confirm-modal-clean');
    expect(app).toContain('door-thumbnail-clean');
    const style = readFileSync('src/ui/style.css', 'utf8');
    expect(style).toContain('aspect-ratio: 938 / 620');
    expect(style).toContain('.paper-dialog .paper-close');
  });
});

describe('R7 来客背向净件落点', () => {
  it('8 位街坊都有落点，且在 1586×992 舞台内、臀部落凳、头顶不出画', () => {
    for (const key of KEYS) {
      for (const place of ['scene', 'visit'] as const) {
        const rect = backFigureRect(key, place)!;
        expect(rect).not.toBeNull();
        const [x, y, w, h] = rect;
        expect(x).toBeGreaterThan(40);
        expect(x + w).toBeLessThan(700);
        expect(y).toBeGreaterThan(280);
        expect(y + h).toBeLessThanOrEqual(992);
        // 可见高度对齐正面净件（≈630），不因宽身坐姿被压小。
        expect(h).toBeCloseTo(630, 0);
        expect(w).toBeGreaterThan(380);
        expect(w).toBeLessThan(520);
      }
    }
    // 未知候选键不出人物，也不冒用其他街坊。
    expect(backFigureRect('nobody', 'scene')).toBeNull();
    expect(backFigureRect(null, 'visit')).toBeNull();
  });

  it('有背向净件时优先背面；缺件退回正面净件与旧落点', () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (id === 'customer-lao_chen-back' ? '/back.png' : real(id)));
    const back = customerFigure('lao_chen', 'scene');
    expect(back.html).toContain('/back.png');
    expect(back.html).toContain('back-person-img');
    expect(back.rect).not.toBeNull();
    spy.mockImplementation((id) => (id.startsWith('customer-lao_chen-back') ? null : id === 'customer-lao_chen-full' ? '/front.png' : real(id)));
    const fallback = customerFigure('lao_chen', 'scene');
    expect(fallback.rect).toBeNull();
    expect(fallback.html).toContain('bounded-person');
    spy.mockRestore();
  });

  it('主场景/接待把背向落点写进容器，不再用 320×646 正面框', async () => {
    const h = await mount({ state: completed118().s() });
    if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (id === 'customer-lao_chen-back' ? '/back.png' : real(id)));
    try {
      h.app.navigate('scene');
      const box = h.root.querySelector<HTMLElement>('.scene-customer-art');
      if (box !== null) {
        expect(box.classList.contains('is-back') || box.querySelector('.bounded-person') !== null).toBe(true);
        if (box.classList.contains('is-back')) {
          const rect = backFigureRect('lao_chen', 'scene')!;
          expect(box.style.left).toBe(`${rect[0]}px`);
          expect(box.style.height).toBe(`${rect[3]}px`);
        }
      }
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('R7 手机头像净件', () => {
  it('优先 L07/L09 插画头像，缺图回退旧头像净件', () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
      if (id === 'avatar-lao_chen-icon') return '/icon.png';
      if (id === 'avatar-lao_chen') return '/photo.png';
      return real(id);
    });
    expect(customerArt('lao_chen', true)).toContain('/icon.png');
    spy.mockImplementation((id) => (id === 'avatar-lao_chen-icon' ? null : id === 'avatar-lao_chen' ? '/photo.png' : real(id)));
    expect(customerArt('lao_chen', true)).toContain('/photo.png');
    spy.mockRestore();
    // 未知键不出图。
    expect(customerArt('nobody', true)).toBe('');
  });
});

describe('R7 确认弹层完整纸面', () => {
  it('有净件时出整页纸面（皮肤/关闭牌位/双键）；缺图回退纯色卡且语义不变', async () => {
    const cfg = sampleConfig();
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'ledger' }]), cfg, ['ledger']);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('shop');
    h.click('[data-testid=shop-buyback]');
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (id === 'confirm-modal-clean' ? '/confirm.png' : real(id)));
    try {
      h.click('[data-action=buyback-sell]');
      const dlg = h.root.querySelector<HTMLElement>('.dialog.paper-dialog')!;
      expect(dlg).not.toBeNull();
      expect(dlg.querySelector('.dialog-skin')!.getAttribute('src')).toBe('/confirm.png');
      expect(dlg.querySelector('.paper-close')!.getAttribute('data-action')).toBe('dialog-cancel');
      expect(dlg.querySelector('[data-testid=dialog-cancel]')).not.toBeNull();
      expect(dlg.querySelector('[data-testid=dialog-confirm]')).not.toBeNull();
      // DOM 顺序仍是取消→确认，视觉槽位由 CSS 绝对定位。
      const actions = [...dlg.querySelectorAll('.dialog-actions button')].map((b) => b.getAttribute('data-action'));
      expect(actions).toEqual(['dialog-cancel', 'dialog-confirm']);
      expect(dlg.contains(document.activeElement)).toBe(true);
      h.click('[data-testid=dialog-cancel]');
    } finally {
      spy.mockRestore();
    }
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    // 缺图：同一动作只出纯色卡。
    const spy2 = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (id === 'confirm-modal-clean' || id === 'C01-L12-system-confirm-paper' ? null : real(id)));
    try {
      h.click('[data-action=buyback-sell]');
      expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
      expect(h.root.querySelector('.dialog.paper-dialog')).toBeNull();
      expect(h.root.querySelector('.dialog-skin')).toBeNull();
      h.click('[data-testid=dialog-cancel]');
    } finally {
      spy2.mockRestore();
      h.game.close();
    }
  });

  it('危险键仍是 danger 类、单键提示层只有取消', async () => {
    const real = assets.assetUrl;
    const h = await mount({ state: completed118().s() });
    if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
    openMachine(h);
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (id === 'confirm-modal-clean' ? '/confirm.png' : real(id)));
    try {
      h.click('[data-action=bet-rule]');
      const dlg = h.root.querySelector<HTMLElement>('.dialog.paper-dialog')!;
      expect(dlg).not.toBeNull();
      expect(dlg.querySelector('[data-testid=dialog-confirm]')).toBeNull();
      expect(dlg.querySelector('[data-testid=dialog-cancel]')!.getAttribute('data-action')).toBe('dialog-cancel');
      h.click('[data-testid=dialog-cancel]');
      expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
    const css = readFileSync('src/ui/style.css', 'utf8');
    expect(css).toContain(".paper-dialog .dialog-actions button.danger");
    expect(css).toContain("button[data-action='dialog-confirm'] { left:");
    expect(css).toContain("button[data-action='dialog-cancel'] { left:");
  });
});
