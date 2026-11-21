// @vitest-environment happy-dom
// #276 对外游戏名：标签和加载画面使用游戏名。进店不挂标题卡。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOCUMENT_TITLE, GAME_TITLE, bootMarkup } from '../src/ui/brand';
import { mount } from './t6-helpers';

const RELEASE_LINE = '对外游戏名：《这台水果机不对劲》（故事店名仍是荣记修理铺；英文名未定）。仓库名、目录和存档键不变。';

describe('#276 对外游戏名', () => {
  it('index.html 的 title 等于 brand.ts 导出的标签文字', () => {
    const html = readFileSync('index.html', 'utf8');
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1];
    expect(title).toBe(DOCUMENT_TITLE);
    expect(DOCUMENT_TITLE).toBe(`${GAME_TITLE} · 试玩版`);
  });

  it('加载占位是游戏名标题加原来的进度句', () => {
    const html = bootMarkup();
    expect(html.indexOf('<h1 class="boot-title">')).toBeGreaterThanOrEqual(0);
    expect(html.indexOf('<h1 class="boot-title">')).toBeLessThan(html.indexOf('<p class="boot">'));
    expect(html).toContain(`<h1 class="boot-title">${GAME_TITLE}</h1>`);
    expect(html).toContain('<p class="boot">正在加载进度…</p>');
    expect(html).not.toContain('brand-card');
    expect(html).not.toContain('brand-status');
  });

  it('App 挂载后没有进店标题卡', async () => {
    await mount();
    expect(document.querySelector('.brand-card')).toBeNull();
    expect(document.querySelector('.brand-status')).toBeNull();
  });

  it('发行文案保留对外游戏名，标题卡代码已去掉', () => {
    expect(readFileSync('README.md', 'utf8')).toContain(RELEASE_LINE);
    expect(readFileSync('docs/plan/09-release-plan.md', 'utf8')).toContain(RELEASE_LINE);
    const css = readFileSync('src/ui/brand.css', 'utf8');
    const source = readFileSync('src/ui/brand.ts', 'utf8');
    const entry = readFileSync('src/ui/main.ts', 'utf8');
    expect(css).toContain('clamp(28px, 4.2vw, 64px)');
    expect(css).not.toContain('.brand-card');
    expect(css).not.toContain('.brand-status');
    expect(source).not.toContain('mountBrandCard');
    expect(source).not.toContain('nobrand');
    expect(entry).not.toContain('mountBrandCard');
  });
});
