// @vitest-environment happy-dom
// #141 R11 代码修：引导内音乐、买/搜分离、搜索环绕扫描与结果留格、投币引导/连点、
// 下注保留圆形图标、木瓜统一、HUD 只显示可用、接待无整果双灰。
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { bpRatio } from '../src/domain';
import * as assets from '../src/ui/assets';
import { fruitAsset } from '../src/ui/assets';
import { SEARCH_LAYOUT } from '../src/ui/search-art';
import { renderVisit } from '../src/ui/views/visit';
import { driver, fixedBox } from './t4-helpers';
import { mountHistorical as mount, openMachine, openShopBoxes } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

describe('#141 R11 引导与购买/搜箱分离', () => {
  it('引导层不压暗音乐；右下音乐在引导之上', () => {
    const guide = readFileSync('src/ui/guide.css', 'utf8');
    const music = readFileSync('src/ui/music.css', 'utf8');
    const guideZ = Number(/\.guide \{[^}]*z-index:\s*(\d+)/.exec(guide)?.[1]);
    const musicZ = Number(/\.music-dock \{[^}]*z-index:\s*(\d+)/.exec(music)?.[1]);
    expect(musicZ).toBeGreaterThan(guideZ);
  });

  it('买箱按钮只写“购买”，确认后留在淘货页并聚焦继续搜箱；搜箱由下一步进入', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    const buttons = [...h.root.querySelectorAll<HTMLButtonElement>('[data-action=buy-box]')];
    expect(buttons.map((b) => (b.textContent ?? '').trim())).toEqual(['购买', '购买', '购买']);
    expect(h.text('[data-testid=shop-yard]')).not.toContain('购买并搜箱');
    h.click('[data-action=buy-box][data-arg=scrap]');
    expect(h.text('[data-testid=dialog]')).toContain('购买和搜箱分开');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    expect(h.root.querySelector('[data-testid=page-search]')).toBeNull();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('shop-continue-search');
    h.click('[data-testid=shop-continue-search]');
    expect(h.root.querySelector('[data-testid=page-search]')).not.toBeNull();
  });

  it('搜箱当前项用环绕扫描；完成态结果留在原格盘，右纸说明与动作不重叠', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    h.advance(config.boxes.openMs + 250);
    const current = h.root.querySelector('[data-testid=box-entry-0]')!;
    expect(current.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(current.querySelector('.search-lens svg')).not.toBeNull();
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    expect(css).toContain('animation: search-lens-r14 1600ms linear infinite');
    expect(css).toContain('@keyframes search-lens-r14');
    expect(css).not.toContain('animation: search-spin');
    h.advance(30000);
    expect(h.state().boxes).toBeNull();
    expect(h.root.querySelectorAll('.box-board .box-item.done')).toHaveLength(2);
    expect(h.root.querySelectorAll('.done-list')).toHaveLength(0);
    expect(h.text('[data-testid=box-done]')).toContain('2 件已揭晓 · 已入库');
    expect(SEARCH_LAYOUT.doneNotes[1] + SEARCH_LAYOUT.doneNotes[3]).toBeLessThanOrEqual(SEARCH_LAYOUT.doneActions[1]);
  });
});

describe('#141 R11 投币引导与图标', () => {
  it('投币弹窗有简短引导；连续点击每次实际投币', async () => {
    const h = await mount();
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    expect(h.text('[data-testid=coin-tip]')).toContain('每点一次进 1 币');
    expect(h.text('[data-testid=coin-tip]')).toContain('完成');
    const before = h.state().wallet.cash;
    h.click('[data-testid=credit-one]');
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(before - 2 * h.config.currency.moneyScale);
    expect(h.text('[data-coin-receipt]')).toContain('2');
  });

  it('下注模块保留原本圆形键，不叠方形 tile；灯格仍用透明符号，不回退方形底', async () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) =>
      id.startsWith('F02-L01-bet-module-') || id.startsWith('lamp-symbol-') || id === 'machine-clean'
        ? `/mock/${id}.png`
        : real(id));
    try {
      const h = await mount();
      openMachine(h);
      const card = h.root.querySelector<HTMLElement>('[data-testid=bet-apple]')!;
      // R35A replaces the old F02 decorative module; public fixture builds may omit it.
      expect(card.querySelector('.bet-key-token')).toBeNull();
      expect(card.querySelector('.bet-rule-label img')?.getAttribute('src')).toContain('lamp-symbol-apple');
      expect(h.root.querySelectorAll('.lamp .lamp-symbol-cut')).toHaveLength(22);
      expect(h.root.querySelectorAll('.lamp .lamp-tile')).toHaveLength(0);
      expect(h.root.querySelectorAll('.lamp.m35-luck')).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('木瓜库存与机台使用同一套绿色整木瓜图形', () => {
    expect(fruitAsset('papaya')).toBe(assets.assetUrl('symbol-papaya'));
    expect(fruitAsset('papaya')).not.toBe(assets.assetUrl('fruit-papaya'));
  });
});

describe('#141 R11 HUD 与接待空果', () => {
  it('所有钱包只上屏可用余额；冻结/总只留在 title 与读屏文本', () => {
    const css = readFileSync('src/ui/hud.css', 'utf8');
    for (const cls of ['.hud-wallet-sub', '.scene-wallet-sub', '.shop-funds-sub', '.mc-funds-sub']) {
      expect(css).toContain(cls);
    }
    expect(css).toMatch(/\.hud-wallet-sub,[\s\S]*?display:\s*none\s*!important/);
  });
});

describe('#141 R11 接待无整果', () => {
  it('没有整果时请他尝果与推荐购买同时灰掉并给出原因', async () => {
    const config = sampleConfig();
    config.features.customerFlow = true;
    config.customers.candidates = [config.customers.candidates[0]!];
    config.customers.firstVisitMs = { min: 1000, max: 1000 };
    config.customers.conversion = {
      gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000),
      purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000),
    };
    const d = driver(config, newState(config, 'r11-empty-fruit'));
    d.ok({ type: 'StartCustomerFlow' });
    d.advance(1000);
    const h = await mount({ config, state: d.s() });
    h.click('[data-testid=hs-reception]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-gift]')!.disabled).toBe(true);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=visit-open-recommend]')!.disabled).toBe(true);
    expect(h.text('[data-testid=visit-no-fruit]')).toContain('没有整果');
    const css = readFileSync('src/ui/visit.css', 'utf8');
    expect(css).toContain('.visit-choice[disabled]');
  });

  it('没有来访时接待页仍是同一右板空态，不生成假客人或按钮', async () => {
    const h = await mount({ state: newState(sampleConfig(), 'r11-visit-empty') });
    h.app.ui.page = 'visit';
    const html = renderVisit(h.ctx());
    expect(html).toContain('data-testid="visit-empty"');
    expect(html).toContain('门前没有正在等候的街坊');
    expect(html).not.toContain('visit-open-gift');
    expect(html).not.toContain('visit-gift-confirm');
  });

});
