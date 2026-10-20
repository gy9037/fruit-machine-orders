// @vitest-environment happy-dom
// R1 资产降级：角色 SVG 加载失败时，场景仍保留可读的“荣”占位，不反复插入坏图。
import { describe, expect, it } from 'vitest';
import { assetUrl, markAssetFailed } from '../src/ui/assets';
import { mount } from './t6-helpers';

describe('R1 角色资产失败回退', () => {
  it('rong-back 失败后主角色、铭牌头像与独白头像显示占位', async () => {
    const url = assetUrl('rong-back');
    expect(url).not.toBeNull();
    markAssetFailed(url!);
    const h = await mount();
    expect(h.root.querySelector('img.sc-char-img')).toBeNull();
    const fallback = h.root.querySelector('.sc-char-img.fallback');
    expect(fallback?.textContent).toContain('荣');
    expect(fallback?.getAttribute('aria-label')).toContain('阿荣');
    expect(h.root.querySelector('.sc-avatar-img.fallback')?.textContent).toContain('荣');
    expect(h.root.querySelector('.sc-portrait-img.fallback')?.textContent).toContain('荣');
    // 场景其余功能不受影响。
    expect(h.root.querySelectorAll('[data-testid=scene-lamps] .sc-lamp')).toHaveLength(24);
    expect(h.root.querySelector('[data-testid=hs-machine]')).not.toBeNull();
  });
});
