// #276 对外游戏名：标签、加载占位、进店标题卡都从 brand.ts 取，不在各处手写。
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import {
  BRAND_FADE_MS,
  BRAND_HOLD_MS,
  BRAND_TAGLINE,
  DOCUMENT_TITLE,
  GAME_TITLE,
  bootMarkup,
  brandSuppressed,
  mountBrandCard,
} from '../src/ui/brand';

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
    expect(html).not.toContain('role="dialog"');
  });

  it('?nobrand=1 不显示标题卡，?fresh=1 不因此被抑制', () => {
    expect(brandSuppressed('http://127.0.0.1:5199/?nobrand=1')).toBe(true);
    expect(brandSuppressed('http://127.0.0.1:5199/?fresh=1&nobrand=1')).toBe(true);
    expect(brandSuppressed('http://127.0.0.1:5199/?nobrand=0')).toBe(false);
    expect(brandSuppressed('http://127.0.0.1:5199/?fresh=1')).toBe(false);
    expect(brandSuppressed('http://127.0.0.1:5199/')).toBe(false);
  });

  it('标题卡不抢焦点、不做成对话框，到时移除', () => {
    const window = new Window();
    const doc = window.document;
    doc.body.innerHTML = '<div id="app"></div>';
    const jobs: Array<{ fn: () => void; ms: number }> = [];
    const card = mountBrandCard(doc as unknown as Document, {
      href: 'http://127.0.0.1:5199/',
      setTimeout: (fn, ms) => {
        jobs.push({ fn, ms });
        return jobs.length;
      },
      matchMedia: () => ({ matches: false }),
    });
    expect(card).not.toBeNull();
    expect(card?.getAttribute('aria-hidden')).toBe('true');
    expect(card?.getAttribute('role')).toBeNull();
    expect(card?.getAttribute('aria-modal')).toBeNull();
    expect(card?.querySelector('[data-brand-title]')?.textContent).toBe(GAME_TITLE);
    expect(card?.textContent).toContain(BRAND_TAGLINE);
    expect(doc.body.querySelector('#app .brand-card')).toBeNull();
    const status = doc.querySelector('[role="status"]');
    expect(status?.textContent).toBe(GAME_TITLE);
    expect(status?.closest('.brand-card')).toBeNull();
    expect(status !== null && doc.body.contains(status)).toBe(true);
    expect(jobs.map((job) => job.ms)).toEqual([BRAND_HOLD_MS]);
    jobs[0]?.fn();
    expect(card?.classList.contains('is-leaving')).toBe(true);
    expect(jobs[1]?.ms).toBe(BRAND_FADE_MS);
    jobs[1]?.fn();
    expect(doc.querySelector('.brand-card')).toBeNull();
    expect(doc.querySelector('.brand-status')).toBeNull();
    window.close();
  });

  it('减少动态时 2.5 秒后直接移除，不做淡出', () => {
    const window = new Window();
    const doc = window.document;
    const jobs: Array<{ fn: () => void; ms: number }> = [];
    const card = mountBrandCard(doc as unknown as Document, {
      href: 'http://127.0.0.1:5199/',
      setTimeout: (fn, ms) => {
        jobs.push({ fn, ms });
        return jobs.length;
      },
      matchMedia: (query) => ({ matches: query.includes('reduce') }),
    });
    jobs[0]?.fn();
    expect(card?.classList.contains('is-leaving')).toBe(false);
    expect(doc.querySelector('.brand-card')).toBeNull();
    expect(doc.querySelector('.brand-status')).toBeNull();
    expect(jobs).toHaveLength(1);
    window.close();
  });

  it('?nobrand=1 不挂标题卡', () => {
    const window = new Window();
    const doc = window.document;
    const card = mountBrandCard(doc as unknown as Document, {
      href: 'http://127.0.0.1:5199/?nobrand=1',
      setTimeout: () => 0,
      matchMedia: () => ({ matches: false }),
    });
    expect(card).toBeNull();
    expect(doc.querySelector('.brand-card')).toBeNull();
    expect(doc.querySelector('[role="status"]')).toBeNull();
    window.close();
  });

  it('发行文案写上对外游戏名，样式不拦点击', () => {
    expect(readFileSync('README.md', 'utf8')).toContain(RELEASE_LINE);
    expect(readFileSync('docs/plan/09-release-plan.md', 'utf8')).toContain(RELEASE_LINE);
    const css = readFileSync('src/ui/brand.css', 'utf8');
    expect(css).toContain('pointer-events: none');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('clamp(28px, 4.2vw, 64px)');
    const source = readFileSync('src/ui/brand.ts', 'utf8');
    expect(source).not.toContain('role="dialog"');
    expect(source).not.toContain('aria-modal');
  });
});
