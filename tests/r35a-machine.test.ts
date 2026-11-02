// @vitest-environment happy-dom
// R38：机台视觉壳按 R17/R18 的 1586×992 整框、24 灯 22 普通 + 2 LUCK、8 组三态键与左栏顺序。
// 只验证结构/资源 ID/禁用语义；真实几何与设计并排见 .local 截图，不在 happy-dom 断言。
import { describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { mount, openMachine } from './t6-helpers';

const x = (el: Element) => Number((el as HTMLElement).style.getPropertyValue('--x'));

describe('R38 机台视觉壳', () => {
  it('1586×992 整框、键座与 24 灯位：22 普通 + 2 LUCK，LUCK 只 normal', async () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
      if (id === 'R18-PROD-MACHINE-FRAME-CLEAN') return '/frame.png';
      if (id === 'R18-PROD-BET-PANEL-CLEAN') return '/panel.png';
      if (id.startsWith('R18-PROD-LUCK-')) return `/mock/${id}.png`;
      if (id.startsWith('R18-PROD-LAMP-')) return `/mock/${id}.png`;
      if (id.startsWith('R18-PROD-SYMBOL-')) return `/mock/${id}.png`;
      return real(id);
    });
    const h = await mount();
    try {
      openMachine(h);
      const board = h.root.querySelector<HTMLElement>('[data-testid=machine-board]')!;
      const frame = board.querySelector<HTMLElement>('.m35-frame')!;
      expect(frame.getAttribute('data-asset-id')).toBe('R18-PROD-MACHINE-FRAME-CLEAN');
      expect(frame.style.getPropertyValue('--w')).toBe('1586');
      expect(frame.style.getPropertyValue('--h')).toBe('992');
      const panel = board.querySelector<HTMLElement>('.m35-bet-panel-art')!;
      expect(panel.getAttribute('data-asset-id')).toBe('R18-PROD-BET-PANEL-CLEAN');
      expect(panel.style.getPropertyValue('--w')).toBe('616');
      expect(panel.style.getPropertyValue('--h')).toBe('169');

      expect(board.querySelectorAll('.lamp')).toHaveLength(24);
      expect(board.querySelectorAll('.lamp:not(.m35-luck) .lamp-symbol-cut')).toHaveLength(22);
      const luck = [...board.querySelectorAll<HTMLElement>('.m35-luck')];
      expect(luck).toHaveLength(2);
      expect(luck.map((el) => el.getAttribute('data-cell-index'))).toEqual(['9', '21']);
      for (const el of luck) {
        expect(el.getAttribute('data-luck')).toBe('normal');
        expect(el.querySelector('.m35-luck-art')?.getAttribute('src')).toMatch(/R18-PROD-LUCK-(LEFT|RIGHT)-NORMAL/);
        expect(el.querySelector('img')?.getAttribute('src')).not.toContain('-LIT');
      }
      // 普通灯只用到 normal/run/stop；LUCK 行为未启用，不出现送灯/被吃态。
      const lampIds = [...board.querySelectorAll<HTMLElement>('.m35-lamp-frame')].map((el) => el.getAttribute('src') ?? '');
      expect(lampIds.every((src) => /R18-PROD-LAMP-(NORMAL|RUN|STOP)\.png/.test(src))).toBe(true);
      expect(board.querySelectorAll('.m35-luck .m35-luck-symbol')).toHaveLength(0);
      // R22 灯面 + R19 符号生产件：22 普通格不再标缺件。
      expect(board.querySelectorAll('.m35-lamp-face[data-asset-id="R18-PROD-LAMP-FACE"]')).toHaveLength(22);
      expect(board.querySelectorAll('.m35-lamp-face[data-missing-id]')).toHaveLength(0);
      const symbols = [...board.querySelectorAll<HTMLElement>('.lamp:not(.m35-luck) .lamp-symbol-cut')].map((el) => el.getAttribute('data-asset-id'));
      expect(symbols.every((id) => id?.startsWith('R18-PROD-SYMBOL-') && id.endsWith('-DRAW'))).toBe(true);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('8 组押分按 BAR→APPLE、坐标 R17；R22 减分/押分框三态与灯面 ID 真实接入', async () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
      if (id.startsWith('R18-PROD-BET-')) return `/mock/${id}.png`;
      if (id === 'R18-PROD-LAMP-FACE') return '/mock/R18-PROD-LAMP-FACE.png';
      if (id.startsWith('R18-PROD-SYMBOL-')) return `/mock/${id}.png`;
      return real(id);
    });
    const h = await mount();
    try {
      openMachine(h);
      const board = h.root.querySelector<HTMLElement>('[data-testid=machine-board]')!;
      const cards = [...board.querySelectorAll<HTMLElement>('.m35-bet')];
      expect(cards.map((el) => el.getAttribute('data-testid'))).toEqual([
        'bet-bar', 'bet-seven', 'bet-star', 'bet-watermelon', 'bet-bell', 'bet-papaya', 'bet-orange', 'bet-apple',
      ]);
      expect(cards.map(x)).toEqual([790, 865.5, 941, 1016.5, 1092, 1167.5, 1243, 1318.5]);
      expect(cards.every((el) => el.style.getPropertyValue('--y') === '800')).toBe(true);
      expect(board.querySelectorAll('.m35-plus')).toHaveLength(8);
      expect(board.querySelectorAll('.m35-minus')).toHaveLength(8);
      for (const card of cards) {
        const states = [...card.querySelectorAll<HTMLElement>('.m35-key-art')].map((el) => el.getAttribute('data-asset-id'));
        const id = card.getAttribute('data-testid')!.replace('bet-', '').toUpperCase();
        expect(states).toEqual([`R18-PROD-BET-${id}-NORMAL`, `R18-PROD-BET-${id}-PRESSED`, `R18-PROD-BET-${id}-DISABLED`]);
        for (const art of card.querySelectorAll<HTMLElement>('.m35-key-art')) {
          expect(art.style.getPropertyValue('left')).toBe('');
          expect(art.getAttribute('style')).toBeNull();
        }
        const minus = [...card.querySelectorAll<HTMLElement>('.m35-minus-art')].map((el) => el.getAttribute('data-asset-id'));
        expect(minus).toEqual(['R18-PROD-BET-MINUS-NORMAL', 'R18-PROD-BET-MINUS-PRESSED', 'R18-PROD-BET-MINUS-DISABLED']);
        expect(card.querySelector('.m35-minus')?.getAttribute('data-missing-id')).toBeNull();
        expect(card.querySelector('.m35-bezel-art')?.getAttribute('data-asset-id')).toBe('R18-PROD-BET-READOUT-BEZEL');
        expect(card.querySelector('[data-action=bet-dec]')).not.toBeNull();
        expect(card.querySelector('[data-action=bet-inc]')).not.toBeNull();
        expect(card.querySelector('[data-action=bet-set]')).not.toBeNull();
      }
      expect(board.querySelectorAll('.m35-lamp-face[data-missing-id="R18-PROD-LAMP-FACE(缺件)"]')).toHaveLength(0);
      const css = await import('node:fs').then((fs) => fs.readFileSync('src/ui/stage.css', 'utf8'));
      expect(css).toContain('.mc-board .m35-minus { position: absolute; left: 0; top: 6px; width: 72px; height: 29px; min-height: 0;');
      expect(css).toContain('.mc-board .m35-bet-input { position: absolute; left: 3px; top: 41px; width: 67px; height: 36px;');
      expect(css).toContain('.mc-board .m35-bezel-art { position: absolute; left: 0.5px; top: 40px; width: 72px; height: 38px;');
      expect(css).toContain('.mc-board .m35-bet.bet-on .m35-plus:not([disabled]) { box-shadow: inset 0 0 0 4px #f9e0a7; }');
      // R40：奖励表 2×47，完整落在 125 高纸面内；钱包金币图标不产生第二金额。
      expect(css).toContain('.m35-reward-grid { display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(2, 47px); height: 94px;');
      const funds = board.querySelector<HTMLElement>('[data-testid=machine-funds]')!;
      expect(funds.querySelector('img.mc-funds-coin')).not.toBeNull();
      expect(funds.textContent).toContain('余额');
      expect(funds.textContent).not.toContain('💰');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('左栏顺序上局收获→存货→中奖次数→奖励表；计数/奖励顺序铃铛在西瓜前，奖励只图标+倍率', async () => {
    const h = await mount();
    openMachine(h);
    const side = h.root.querySelector<HTMLElement>('.mc-side')!;
    const classes = [...side.children].filter((el) => !el.classList.contains('page-art')).map((el) => el.className);
    expect(classes[0]).toContain('mc-record');
    expect(classes[1]).toContain('mc-feedback');
    const panels = [...side.querySelectorAll<HTMLElement>('.m35-left > .m35-panel')];
    expect(panels.map((el) => el.className)).toEqual([
      'm35-panel m35-stock at',
      'm35-panel m35-counts at',
      'm35-panel m35-rewards at',
    ]);
    const rewardsPanel = panels[2]!;
    expect([x(rewardsPanel), rewardsPanel.style.getPropertyValue('--y'), rewardsPanel.style.getPropertyValue('--w'), rewardsPanel.style.getPropertyValue('--h')]).toEqual([111, '823', '596', '125']);
    // R40：首修上下文入口可见；隐藏的 legacy 按钮仍在 DOM，但不再作为唯一入口。
    const goWorkshop = h.root.querySelector<HTMLElement>('[data-testid=repair-go-workshop]')!;
    expect(goWorkshop).not.toBeNull();
    expect([x(goWorkshop), goWorkshop.style.getPropertyValue('--y'), goWorkshop.style.getPropertyValue('--w'), goWorkshop.style.getPropertyValue('--h')]).toEqual([508, '212', '188', '34']);
    expect(goWorkshop.getAttribute('data-action')).toBe('nav');
    expect(goWorkshop.getAttribute('data-arg')).toBe('workshop');
    expect(h.root.querySelector('[data-testid=machine-workshop]')).not.toBeNull();
    const record = h.root.querySelector<HTMLElement>('[data-testid=mc-record]')!;
    expect([x(record), record.style.getPropertyValue('--y'), record.style.getPropertyValue('--w'), record.style.getPropertyValue('--h')]).toEqual([129, '88', '568', '112']);
    const cards = [...h.root.querySelectorAll<HTMLElement>('.m35-count-card')];
    expect(cards).toHaveLength(8);
    expect(cards.map((el) => el.getAttribute('data-award'))).toEqual(['bar', 'seven', 'star', 'bell', 'watermelon', 'papaya', 'orange', 'apple']);
    for (const card of cards) expect(card.textContent).toContain('0次');
    const rewardOrder = [...h.root.querySelectorAll<HTMLElement>('.m35-reward-cell')].map((el) => el.getAttribute('data-award'));
    expect(rewardOrder).toEqual(['bar', 'seven', 'star', 'bell', 'watermelon', 'papaya', 'orange', 'apple']);
    const rewards = h.text('[data-testid=mc-rewards]');
    expect(rewards).toContain('奖品奖励一览');
    expect(rewards).not.toContain('苹果');
    expect(rewards).not.toContain('BAR');
    expect(rewards).toMatch(/×60\s*×120/);
    expect(h.text('[data-testid=mc-luck-count]')).toContain('LUCK 触发 0 次');
    h.game.close();
  });
});
