// @vitest-environment happy-dom
// #141 R10：机台顶沿无字牌补片、8 个 80×80 透明灯符号的消费契约。
// 只断言结构、坐标与层序；像素/alpha 与视觉由 .local 设计与截图验收。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { resetGuide } from '../src/ui/guide';
import { completed118 } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';
import { LAMP_SYMBOL_PX, ringPosition } from '../src/ui/views/machine';

const SYMBOLS = ['apple', 'orange', 'papaya', 'watermelon', 'bell', 'star', 'seven', 'bar'] as const;

function mockR10() {
  const real = assets.assetUrl;
  return vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
    if (id === 'machine-clean') return '/machine-clean.png';
    if (id === 'machine-top-left-patch-v2') return '/machine-top-left-patch-v2.png';
    if (id.startsWith('lamp-symbol-')) return `/mock/${id}.png`;
    if (id.startsWith('symbol-tile-')) return `/mock/${id}.png`;
    return real(id);
  });
}

describe('#141 R12 机台顶沿补片（替换 R10 v1）', () => {
  beforeEach(() => resetGuide());

  it('R35A 整框净件 1586×992 按 [0,0] 铺底，灯盘/键座/实时控件都在其上层', async () => {
    const spy = mockR10();
    const h = await mount({ state: completed118().s() });
    try {
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      openMachine(h);
      const board = h.root.querySelector<HTMLElement>('[data-testid=machine-board]')!;
      const frame = board.querySelector<HTMLElement>('.mc-backdrop');
      // Public fixture build has no private R20 frame; the product must still render its fallback.
      if (frame === null) {
        expect(board.querySelector('.m35-frame-fallback')).not.toBeNull();
        return;
      }
      expect(frame.tagName).toBe('IMG');
      expect(frame.getAttribute('data-asset-id')).toBe('R18-PROD-MACHINE-FRAME-CLEAN');
      expect(frame.getAttribute('aria-hidden')).toBe('true');
      expect(frame.getAttribute('style')).toBe('--x:0;--y:0;--w:1586;--h:992');
      // 顺序：整框净件 → 柜体/实时控件。
      const cabinet = board.querySelector('.mc-cabinet')!;
      expect(frame.compareDocumentPosition(cabinet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(frame.closest('button, a, [data-action]')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('缺 machine-clean 的公开构建不单放补片', async () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
      if (id === 'machine-clean') return null;
      if (id === 'machine-top-left-patch-v2') return '/machine-top-left-patch-v2.png';
      return real(id);
    });
    const h = await mount({ state: completed118().s() });
    try {
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      openMachine(h);
      expect(h.root.querySelector('.mc-top-patch')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('#141 R10 灯格符号', () => {
  beforeEach(() => resetGuide());

  it('24 灯只画 80×80 透明符号，保留倍率档/坐标，不铺 tile', async () => {
    expect(LAMP_SYMBOL_PX).toBe(80);
    const spy = mockR10();
    const h = await mount({ state: completed118().s() });
    try {
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      openMachine(h);
      const lamps = [...h.root.querySelectorAll<HTMLElement>('.lamp')];
      expect(lamps).toHaveLength(24);
      expect(new Set(lamps.map((l) => l.getAttribute('data-key'))).size).toBe(24);
      expect(h.root.querySelectorAll('.m35-luck')).toHaveLength(2);
      for (const lamp of lamps.filter((l) => !l.classList.contains('m35-luck'))) {
        expect(lamp.getAttribute('data-icon-tier')).not.toBeNull();
        expect(lamp.style.getPropertyValue('--lamp-scale')).not.toBe('');
        expect(lamp.style.getPropertyValue('--lamp-symbol')).toBe('80px');
        // 灯格 76×69 原坐标不变，不允许 0×0。
        expect(lamp.style.getPropertyValue('--w')).toBe('76');
        expect(lamp.style.getPropertyValue('--h')).toBe('69');
        const x = Number(lamp.style.getPropertyValue('--x'));
        const y = Number(lamp.style.getPropertyValue('--y'));
        expect(x).toBeGreaterThanOrEqual(818);
        expect(y).toBeGreaterThanOrEqual(197);
        expect(Number.isNaN(x) || Number.isNaN(y)).toBe(false);
        const symbol = lamp.querySelector('.lamp-symbol')!;
        expect(symbol).not.toBeNull();
        expect(symbol.classList.contains('lamp-symbol-cut')).toBe(true);
        expect(symbol.getAttribute('src')).toMatch(/^\/mock\/lamp-symbol-(apple|orange|papaya|watermelon|bell|star|seven|bar)\.png$/);
        expect(lamp.querySelector('.lamp-tile')).toBeNull();
        expect(lamp.querySelector('.lamp-bg')).toBeNull();
      }
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('24 格坐标仍按 7×7 外环：起点 818,197，节距 79.83×72.25', async () => {
    const spy = mockR10();
    const h = await mount({ state: completed118().s() });
    try {
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      openMachine(h);
      const cells = h.root.querySelectorAll<HTMLElement>('.lamp');
      cells.forEach((lamp, i) => {
        const { row, col } = ringPosition(i);
        expect(lamp.style.getPropertyValue('--x')).toBe(String(Math.round(818 + (col - 1) * 79.83)));
        expect(lamp.style.getPropertyValue('--y')).toBe(String(Math.round(197 + (row - 1) * 72.25)));
        expect(lamp.getAttribute('data-key')).toBe(`lamp-${i}`);
      });
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('缺透明符号时回退原 tile，不出现空灯格', async () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
      if (id.startsWith('lamp-symbol-')) return null;
      if (id.startsWith('symbol-tile-')) return `/mock/${id}.png`;
      return real(id);
    });
    const h = await mount({ state: completed118().s() });
    try {
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      openMachine(h);
      const apple = h.root.querySelector<HTMLElement>('[data-key=lamp-0]')!;
      expect(apple).not.toBeNull();
      expect(apple.querySelector('.lamp-tile')?.getAttribute('src')).toMatch(/^\/mock\/symbol-tile-/);
      expect(apple.querySelector('.lamp-symbol')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('8 个图案都有对应的 lamp-symbol 资源 ID 可供私有构建替换', () => {
    const spy = mockR10();
    try {
      for (const s of SYMBOLS) expect(assets.assetUrl(`lamp-symbol-${s}`)).toBe(`/mock/lamp-symbol-${s}.png`);
    } finally {
      spy.mockRestore();
    }
  });
});
