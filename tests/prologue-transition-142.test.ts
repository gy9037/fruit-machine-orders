// @vitest-environment happy-dom
// #142 序章 05 播完回店铺的短过渡：先淡出覆盖层，再切场景 + 聚光引导；
// 跳过／返回／Esc／减少动态／页面隐藏立即切换；淡出期间重复退出只收尾一次。
import { afterEach, describe, expect, it } from 'vitest';
import { createPrefs, UI_PREFS_KEY } from '../src/app/prefs';
import { PROLOGUE_LEAVE_MS } from '../src/ui/app';
import { sampleConfig } from './helpers';
import { key, mount, setHidden } from './t6-helpers';
import type { Harness } from './t6-helpers';

afterEach(() => setHidden(false));

const noFlow = () => {
  const config = sampleConfig();
  config.features.customerFlow = false;
  return config;
};

const prologue = (h: Harness) => h.root.querySelector<HTMLElement>('[data-testid=prologue]');
const atGate = (h: Harness) => prologue(h)?.getAttribute('data-phase') === 'gate';
const leaving = (h: Harness) => prologue(h)?.getAttribute('data-leaving') === 'true';
const active = () => document.activeElement as HTMLElement | null;

/** 推进到 05 停点；停点渲染已排上自动交接，但本循环在交接前停下。 */
function toGate(h: Harness): void {
  for (let i = 0; i < 500; i++) {
    if (atGate(h)) return;
    if (h.queue.length === 0) throw new Error('未到达 05 停点');
    h.queue.shift()!();
  }
  throw new Error('未到达 05 停点');
}

/** 触发自动交接，停在“覆盖层已标记淡出、尚未撤层”的过渡态。 */
function startLeave(h: Harness): void {
  for (let i = 0; i < 20; i++) {
    if (leaving(h)) return;
    if (prologue(h) === null || h.queue.length === 0) break;
    h.queue.shift()!();
  }
  throw new Error('未进入淡出过渡');
}

/** 走完淡出定时器，撤层并导航到场景。 */
function settleLeave(h: Harness): void {
  for (let i = 0; i < 20 && prologue(h) !== null && h.queue.length > 0; i++) h.queue.shift()!();
  expect(prologue(h)).toBeNull();
}

/** 统计“已看过序章”偏好写入次数；淡出接管／重复回调都不得写成两次。 */
function countSeenWrites(h: Harness): () => number {
  let written = 0;
  h.storage.onWrite = (k, v) => {
    if (k === UI_PREFS_KEY) {
      try {
        if ((JSON.parse(v) as { prologueSeen?: unknown }).prologueSeen === true) written++;
      } catch {
        written++;
      }
    }
    return 'ok';
  };
  return () => written;
}

function expectSceneWithGuide(h: Harness): void {
  expect(h.app.ui.page).toBe('scene');
  expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')?.split(' || ')[0]).toBe('[data-testid=hs-machine]');
  expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(false);
  expect(active()?.tagName).toBe('H1');
  expect(h.root.querySelector('[data-region=scene]')?.contains(active())).toBe(true);
  expect(createPrefs(h.storage, false).get().prologueSeen).toBe(true);
}

describe('#142 序章回店铺的过渡', () => {
  it('淡出时长在 220—320ms 之间，不拖慢自动播放与字幕', () => {
    expect(PROLOGUE_LEAVE_MS).toBeGreaterThanOrEqual(220);
    expect(PROLOGUE_LEAVE_MS).toBeLessThanOrEqual(320);
  });

  it('自动 05 后先进入过渡态；淡出定时器走完才切到场景 + 聚光引导', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false, guide: true });
    const seenWrites = countSeenWrites(h);
    toGate(h);
    expect(h.text('#prologue-title')).toBe('轮到你亲手修机了');

    startLeave(h);
    // 过渡态：覆盖层仍在，字幕/停点/焦点不动；场景与引导尚未露出。
    expect(leaving(h)).toBe(true);
    expect(atGate(h)).toBe(true);
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=guide]')).toBeNull();
    expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(true);
    expect(prologue(h)?.contains(active())).toBe(true);
    // 画外栏与舞台内容层被标记为先行撤出；gate 卡属于该层，不能再半透明地压在场景上。
    const content = [...h.root.querySelectorAll<HTMLElement>('[data-testid=prologue] .prologue-chrome, [data-testid=prologue] .prologue-stage-wrap')];
    expect(content).toHaveLength(3);
    expect(content.every((node) => node.getAttribute('data-leaving-content') === 'true')).toBe(true);
    expect(h.root.querySelector('[data-testid=prologue-gate]')?.closest('[data-leaving-content="true"]')).not.toBeNull();
    expect(seenWrites()).toBe(0);

    settleLeave(h);
    expectSceneWithGuide(h);
    // 淡出期间即使再渲染，也不会排第二次自动交接或重复写偏好。
    h.app.render();
    expect(seenWrites()).toBe(1);
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
  });

  it('减少动态：05 后不等淡出，直接切换且不进入 data-leaving', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false, guide: true, reducedMotion: true });
    const seenWrites = countSeenWrites(h);
    toGate(h);
    expect(h.root.querySelector('.app')?.classList.contains('reduce-motion')).toBe(true);

    let sawLeaving = false;
    for (let i = 0; i < 50 && prologue(h) !== null && h.queue.length > 0; i++) {
      h.queue.shift()!();
      sawLeaving ||= leaving(h);
    }
    expect(sawLeaving).toBe(false);
    expectSceneWithGuide(h);
    expect(seenWrites()).toBe(1);
  });

  it('播放中“跳过”立即撤层，不走淡出', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false, guide: true });
    h.queue.shift()!();
    expect(h.root.querySelector('[data-action=prologue-skip]')).not.toBeNull();
    h.click('[data-action=prologue-skip]');
    expect(prologue(h)).toBeNull();
    expectSceneWithGuide(h);
  });

  it.each(['escape', 'back'] as const)('淡出中按 %s 立即收尾：旧定时器不再二次提交、焦点仍在场景标题', async how => {
    const h = await mount({ config: noFlow(), prologueSeen: false, guide: true });
    const seenWrites = countSeenWrites(h);
    toGate(h);
    startLeave(h);
    expect(leaving(h)).toBe(true);

    if (how === 'escape') key({ key: 'Escape' });
    else h.root.querySelector<HTMLElement>('[data-action=prologue-exit]')!.click();
    expect(prologue(h)).toBeNull();
    expectSceneWithGuide(h);
    expect(seenWrites()).toBe(1);

    // 旧淡出定时器若仍在队列里，只能因代次失效而无事发生。
    h.runTimers();
    expect(seenWrites()).toBe(1);
    expectSceneWithGuide(h);
  });

  it('淡出中页面隐藏：立即收尾一次，回来不会重复写偏好或丢焦点', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false, guide: true });
    const seenWrites = countSeenWrites(h);
    toGate(h);
    startLeave(h);

    setHidden(true);
    expect(prologue(h)).toBeNull();
    expect(seenWrites()).toBe(1);
    setHidden(false);
    h.runTimers();
    expectSceneWithGuide(h);
    expect(seenWrites()).toBe(1);
  });

  it('淡出中 dispose：迟到定时器不导航、不写偏好', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false, guide: true });
    const seenWrites = countSeenWrites(h);
    toGate(h);
    startLeave(h);

    h.app.dispose();
    h.runTimers();
    expect(seenWrites()).toBe(0);
    expect(atGate(h)).toBe(true);
    expect(h.app.ui.page).toBe('scene');
  });
});
