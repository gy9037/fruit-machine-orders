// #139/#141 R34：剧情后聚光引导按 R18/R13 纸本 + 1586×992 舞台安全区。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GUIDE_FALLBACK, GUIDE_TARGETS, guideDisabledReason, guideTargetState, placeGuideCard, resetGuide } from '../src/ui/guide';
import { freshV2 } from './first-repair-helpers';
import { mount } from './t6-helpers';

type Box = { left: number; top: number; width: number; height: number };
const hit = (a: Box, b: Box): boolean =>
  Math.min(a.left + a.width, b.left + b.width) > Math.max(a.left, b.left) &&
  Math.min(a.top + a.height, b.top + b.height) > Math.max(a.top, b.top);

const overlap = (a: Box, b: Box): boolean => hit(a, b);
describe('#141 R34 聚光引导：六目标、落位、状态与纸本', () => {
  beforeEach(() => resetGuide());

  it('登记真实目标；每类只由页面已有热点/按钮组成', () => {
    expect(Object.keys(GUIDE_TARGETS).sort()).toEqual(['boss', 'box', 'door', 'machine', 'phone', 'powerReclaim', 'repair', 'search', 'searchDone', 'workshopToMachine', 'workshopToScene']);
    for (const target of Object.values(GUIDE_TARGETS)) {
      expect(target.includes(GUIDE_FALLBACK)).toBe(true);
      for (const selector of target.split(GUIDE_FALLBACK)) {
        expect(selector.trim()).not.toBe('');
        expect(selector).not.toContain('guide-temp');
      }
    }
    expect(GUIDE_TARGETS.door).toBe('[data-testid=hs-door] || [data-testid=quick-door]');
    expect(GUIDE_TARGETS.phone).toContain('[data-testid=scene-order-note]');
    expect(GUIDE_TARGETS.repair).toContain('[data-testid=hs-workshop]');
    expect(GUIDE_TARGETS.search).toContain('[data-testid=box-board]');
    expect(GUIDE_TARGETS.box).toContain('[data-testid=repair-box]');
    expect(GUIDE_TARGETS.searchDone).toContain('[data-testid=search-go-workshop]');
    expect(GUIDE_TARGETS.workshopToMachine).toContain('[data-testid=workshop-to-machine]');
    expect(GUIDE_TARGETS.boss).toContain('[data-testid=shop-home-rail]');
  });

  it('卡片在舞台安全区内选零交叠落点，不压目标/跳过/音乐', () => {
    const safe: Box = { left: 154, top: 66, width: 972, height: 588 };
    const target: Box = { left: 650, top: 150, width: 200, height: 430 };
    const skip: Box = { left: 1180, top: 76, width: 88, height: 44 };
    const music: Box = { left: 1180, top: 640, width: 60, height: 60 };
    const p = placeGuideCard({ cardW: 397, cardH: 170, safe, target, blockers: [skip, music] });
    const card = { left: p.left, top: p.top, width: 397, height: 170 };
    expect(p.clean).toBe(true);
    expect(card.left).toBeGreaterThanOrEqual(safe.left);
    expect(card.top).toBeGreaterThanOrEqual(safe.top);
    expect(card.left + card.width).toBeLessThanOrEqual(safe.left + safe.width);
    expect(card.top + card.height).toBeLessThanOrEqual(safe.top + safe.height);
    expect(overlap(card, target)).toBe(false);
    expect(overlap(card, skip)).toBe(false);
    expect(overlap(card, music)).toBe(false);
  });

  it('目标贴边时仍不压目标；缺目标时把卡片居中并保持安全', () => {
    const safe: Box = { left: 12, top: 12, width: 1256, height: 696 };
    const edge: Box = { left: 1100, top: 12, width: 160, height: 120 };
    const p = placeGuideCard({ cardW: 397, cardH: 170, safe, target: edge, blockers: [] });
    const card = { left: p.left, top: p.top, width: 397, height: 170 };
    expect(overlap(card, edge)).toBe(false);
    expect(p.left).toBeGreaterThanOrEqual(safe.left);
    expect(p.top).toBeGreaterThanOrEqual(safe.top);

    const centered = placeGuideCard({ cardW: 397, cardH: 170, safe, target: null, blockers: [] });
    expect(centered.left).toBeGreaterThanOrEqual(safe.left);
    expect(centered.top).toBeGreaterThanOrEqual(safe.top);
    expect(centered.left).toBeLessThanOrEqual(safe.left + safe.width - 397);
    expect(centered.top).toBeLessThanOrEqual(safe.top + safe.height - 170);
  });

  it('目标缺失/禁用返回真实状态；禁用原因读 title、aria-describedby 与同卡原因行', () => {
    expect(guideTargetState(null)).toBe('missing');
    const ok = document.createElement('button');
    expect(guideTargetState(ok)).toBe('ok');
    const disabled = document.createElement('button');
    disabled.disabled = true;
    expect(guideTargetState(disabled)).toBe('disabled');
    const aria = document.createElement('button');
    aria.setAttribute('aria-disabled', 'true');
    expect(guideTargetState(aria)).toBe('disabled');

    const title = document.createElement('button');
    title.title = '还差 3 币';
    disabled.title = '已有搜箱任务';
    expect(guideDisabledReason(disabled)).toBe('已有搜箱任务');
    expect(guideDisabledReason(title)).toBe('还差 3 币');

    const wrap = document.createElement('div');
    wrap.innerHTML = '<button id="b" aria-describedby="r" disabled>购买</button><p id="r">余额不足，先散卖水果</p>';
    document.body.append(wrap);
    expect(guideDisabledReason(wrap.querySelector<HTMLButtonElement>('#b')!)).toBe('余额不足，先散卖水果');

    const box = document.createElement('div');
    box.setAttribute('data-testid', 'shop-tutorial-box');
    box.innerHTML = '<button disabled>购买</button><span class="shop-tutorial-reason">先完成修理机器教程</span>';
    document.body.append(box);
    expect(guideDisabledReason(box.querySelector<HTMLButtonElement>('button')!)).toBe('先完成修理机器教程');
    wrap.remove();
    box.remove();
  });

  it('卡片是纸本说明 + 隐藏原因行；除引导自身动作外不生成经营动作', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    const layer = h.root.querySelector<HTMLElement>('[data-testid=guide]')!;
    expect(layer.dataset.guideTarget).toBe(GUIDE_TARGETS.machine);
    expect(layer.dataset.guideKind).toBe('machine');
    expect(layer.dataset.guideState === 'ok' || layer.dataset.guideState === 'missing').toBe(true);
    expect(h.text('[data-testid=guide] .guide-kicker')).toContain('操作引导');
    expect(h.text('[data-testid=guide] .guide-kicker')).toContain('修理机器 · 运转');
    const reason = layer.querySelector<HTMLElement>('[data-guide-reason]')!;
    expect(reason.hidden).toBe(true);
    expect(reason.getAttribute('aria-live')).toBe('polite');
    const actions = [...layer.querySelectorAll('[data-action]')].map((el) => el.getAttribute('data-action'));
    expect(actions.every((action) => ['guide-skip', 'guide-next', 'guide-try-start', 'music-play'].includes(action!))).toBe(true);
    expect(layer.querySelector('[data-guide-card] [data-action]:not([data-action=guide-next])')).toBeNull();
    h.game.close();
  });

  it('目标被移除后把 authored 真实原因写进卡片，不冒充完成', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    for (const sel of GUIDE_TARGETS.machine.split(GUIDE_FALLBACK)) {
      for (const el of h.root.querySelectorAll(sel)) el.remove();
    }
    window.dispatchEvent(new Event('resize'));
    const layer = h.root.querySelector<HTMLElement>('[data-testid=guide]')!;
    expect(layer.dataset.guideState).toBe('missing');
    const reason = layer.querySelector<HTMLElement>('[data-guide-reason]')!;
    expect(reason.hidden).toBe(false);
    expect(reason.textContent).toContain('水果机热点');
    expect(layer.getAttribute('data-guide-step')).toBe('open-machine');
    h.game.close();
  });

  it('#147 CSS 不压暗场（无 9999px 遮罩）、3px 金线轮廓光、纸本卡片，减少动态可识别', () => {
    const css = readFileSync('src/ui/guide.css', 'utf8');
    const guideZ = Number(/\.guide \{[^}]*z-index:\s*(\d+)/.exec(css)?.[1]);
    expect(guideZ).toBe(80);
    expect(css).not.toMatch(/9999px/);
    expect(css).not.toMatch(/rgba\(8, 6, 4, 0\.7\d\)/);
    expect(css).toMatch(/border:\s*3px solid #ffd28a/);
    expect(css).toMatch(/\.guide-spot \{[^}]*background:\s*transparent/);
    expect(css).toMatch(/\.guide-card \{[^}]*linear-gradient\(160deg, #f6ecd4/);
    expect(css).toMatch(/\.reduce-motion \.guide-spot \{[^}]*transition:\s*none/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    // 机器/门仍按类型区分轮廓形状/光色；样式为临时 CSS，待 R25 定稿替换。
    expect(css).toContain('.guide[data-guide-kind=machine] .guide-spot');
    expect(css).toContain('.guide[data-guide-kind=door] .guide-spot');
    expect(css).toContain('临时 CSS');
  });
});
