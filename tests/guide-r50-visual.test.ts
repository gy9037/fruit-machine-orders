// R50 视觉 QA 修复：机台调校光、BGM 提示底板、搜箱总结对比、改装入口尺寸。
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const guideCss = readFileSync('src/ui/guide.css', 'utf8');
const workshopCss = readFileSync('src/ui/workshop.css', 'utf8');
const stageCss = readFileSync('src/ui/stage.css', 'utf8');

describe('R50 视觉 QA 修复', () => {
  it('机台聚光带青/红调校光与顶部灯带，不再是单一金框', () => {
    expect(guideCss).toContain('.guide[data-guide-kind=machine] .guide-spot');
    expect(guideCss).toContain('inset 0 0 70px rgba(95, 224, 214, 0.78)');
    expect(guideCss).toContain('inset 0 0 50px rgba(255, 96, 58, 0.58)');
    expect(guideCss).toContain('.guide[data-guide-kind=machine] .guide-spot::before');
    expect(guideCss).toContain('#5fe0d6 30%, #fff3c4 50%, #ff6c4a 70%');
    expect(guideCss).toContain('border: 1px solid rgba(255, 208, 138, 0.38)');
  });

  it('BGM 说明小字有可见底板；搜箱总结提高字号和对比', () => {
    expect(guideCss).toMatch(/\.guide-audio-note \{[^}]*background: rgba\(10, 18, 15, 0\.84\)/);
    expect(guideCss).toMatch(/\.guide-audio-note \{[^}]*border: 1px solid rgba\(255, 208, 138, 0\.34\)/);
    expect(workshopCss).toMatch(/\.search-tutorial-summary li \{[^}]*font-size: 21px/);
    expect(workshopCss).toMatch(/\.search-tutorial-summary li > span:last-child \{[^}]*font-size: 16\.5px/);
    expect(workshopCss).toMatch(/\.search-side-notes\.is-tutorial \{[^}]*background: linear-gradient\(180deg, #f6e9cc, #e9d6ae\)/);
  });

  it('改装工作台入口用 188×34 设计矩形，并有更清晰的字体/金边', () => {
    expect(stageCss).toContain('.mc-board > .repair-context-go {');
    expect(stageCss).toMatch(/\.mc-board > \.repair-context-go \{[^}]*border: 3px solid #b98a2a/);
    expect(stageCss).toMatch(/\.mc-board > \.repair-context-go \{[^}]*font: 700 20px\/1/);
  });

  it('旧马达装好后改装页/机台页都有可见灯带', () => {
    expect(workshopCss).toContain('.ws-stage.is-tuned .ws-tuned-band');
    expect(workshopCss).toContain('.ws-stage.is-tuned .ws-tuned-glow');
    expect(workshopCss).toContain('background: linear-gradient(180deg, #bff7ef 0%, #5fe0d6 30%, #fff3c4 50%, #ff6c4a 76%, #ffb0a0 100%)');
    expect(readFileSync('src/ui/machine.css', 'utf8')).toContain('.mc-board > .mc-tuned-band');
  });
});
