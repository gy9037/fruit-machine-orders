// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { boot } from '../src/app/bootstrap';
import { render } from '../src/ui/render';

describe('占位页面', () => {
  it('配置有效时显示骨架标题', () => {
    const root = document.createElement('div');
    render(root, boot());
    expect(root.querySelector('h1')?.textContent).toBe('M1 工程骨架');
    expect(root.textContent).toContain('尚无游戏逻辑');
    expect(root.textContent).toContain('样例配置');
  });

  it('配置无效时显示错误且不启动', () => {
    const root = document.createElement('div');
    render(root, { ok: false, errors: ['params.START_CASH: 缺失'] });
    expect(root.querySelector('.status.error')?.textContent).toContain('游戏未启动');
  });
});
