// @vitest-environment happy-dom
// 机台页小投币口：C2 启用时只换静态托盘外观，不创建 canvas/动画舞台；点击仍打开投币弹窗。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { mount, newState, openMachine, type Harness } from './t6-helpers';

function fakeCanvasContext(): CanvasRenderingContext2D {
  const noop = (): void => {};
  return {
    clearRect: noop, save: noop, restore: noop, scale: noop, translate: noop, rotate: noop,
    beginPath: noop, ellipse: noop, fill: noop, clip: noop, drawImage: noop,
    globalAlpha: 1, fillStyle: '', filter: '',
  } as unknown as CanvasRenderingContext2D;
}

async function setup(c2: boolean): Promise<Harness> {
  if (c2) {
    vi.stubEnv('VITE_C2_COIN', '1');
    const real = assets.assetUrl;
    vi.spyOn(assets, 'assetUrl').mockImplementation((id) =>
      id === 'C2-COIN-TRAY' ? '/test-c2-tray.png' : id === 'C2-COIN-TOKEN' ? '/test-c2-token.png' : real(id),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => fakeCanvasContext()) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
  }
  const state = newState();
  state.wallet.cash = state.ledgerOpeningCash = 8000;
  const h = await mount({ state });
  openMachine(h);
  return h;
}

beforeEach(() => {
  // 测试必须自己决定 C2 开关，不能依赖 shell 的 VITE_C2_COIN。
  vi.unstubAllEnvs();
  vi.stubEnv('VITE_C2_COIN', '0');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('C2 小投币口静态入口', () => {
  it('C2 启用时小口只渲染 C2 托盘图，无 canvas/动画舞台', async () => {
    const h = await setup(true);
    const slot = h.root.querySelector<HTMLElement>('[data-testid=machine-coin-slot]')!;
    expect(slot.querySelector('.coin-c2-slot')).not.toBeNull();
    expect(slot.querySelector('img[data-asset-id="C2-COIN-TRAY"]')).not.toBeNull();
    expect(slot.querySelector('canvas')).toBeNull();
    expect(slot.querySelector('[data-coin-c2]')).toBeNull();
    expect(slot.querySelector('[data-coin-fx]')).toBeNull();
  });

  it('点击小口仍只打开投币弹窗，大铜槽继续使用 C2 canvas', async () => {
    const h = await setup(true);
    const before = h.state().wallet.cash;
    h.click('[data-testid=machine-coin-slot]');
    expect(h.state().wallet.cash).toBe(before);
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.text('[data-testid=dialog]')).toContain('机台投币');
    const big = h.root.querySelector<HTMLElement>('.coin-chute-scene')!;
    expect(big.querySelector('[data-coin-c2]')).not.toBeNull();
    expect(big.querySelector('canvas')).not.toBeNull();
    const small = h.root.querySelector<HTMLElement>('[data-testid=machine-coin-slot]')!;
    expect(small.querySelector('canvas')).toBeNull();
    expect(small.querySelector('[data-coin-c2]')).toBeNull();
  });

  it('C2 未启用时小口回退旧静态槽，仍可打开弹窗', async () => {
    const h = await setup(false);
    const slot = h.root.querySelector<HTMLElement>('[data-testid=machine-coin-slot]')!;
    expect(slot.querySelector('.coin-c2-slot')).toBeNull();
    expect(slot.querySelector('.mc-coin-chute')).not.toBeNull();
    expect(slot.querySelector('.coin-tray-fallback')).not.toBeNull();
    h.click('[data-testid=machine-coin-slot]');
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    const big = h.root.querySelector<HTMLElement>('.coin-chute-scene')!;
    expect(big.querySelector('[data-coin-c2]')).toBeNull();
    expect(big.querySelector('canvas')).toBeNull();
  });

  it('小口按钮保留可聚焦的点击区域', async () => {
    const h = await setup(true);
    const slot = h.root.querySelector<HTMLButtonElement>('[data-testid=machine-coin-slot]')!;
    slot.focus();
    expect(document.activeElement).toBe(slot);
    expect(slot.disabled).toBe(false);
  });
});
