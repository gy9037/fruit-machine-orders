// #147 新手引导 UI 状态、背景音乐入口与旧 v2 兼容路径。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { initialFirstRepair, firstRepairView, tutorialPhase } from '../src/domain';
import type {
  AudioBufferLike,
  AudioGainLike,
  AudioOscillatorLike,
  AudioParamLike,
  AudioSourceLike,
  GameAudioContextLike,
  GameAudioStatus,
  MusicAsset,
} from '../src/ui/game-audio';
import {
  advanceGuideIntro,
  guideUiState,
  markCoinIntroSeen,
  markMachineStartTried,
  resetGuide,
} from '../src/ui/guide';
import type { Harness } from './t6-helpers';
import { mount } from './t6-helpers';
import { freshV2, v2Driver } from './first-repair-helpers';
import { settle } from './t5-helpers';

class Param implements AudioParamLike {
  value = 1;
  setValueAtTime(v: number) { this.value = v; return this; }
  linearRampToValueAtTime(v: number) { this.value = v; return this; }
  cancelScheduledValues() { return this; }
}
class Gain implements AudioGainLike {
  gain = new Param();
  connect() { return this; }
  disconnect() {}
}
class Source implements AudioSourceLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  onended: ((ev: Event) => unknown) | null = null;
  connect() { return this; }
  disconnect() {}
  start() {}
  stop() {}
}
class Osc implements AudioOscillatorLike {
  type = 'sine';
  frequency = new Param();
  onended: ((ev: Event) => unknown) | null = null;
  connect() { return this; }
  disconnect() {}
  start() {}
  stop() {}
}
class Context implements GameAudioContextLike {
  state = 'suspended';
  allow = true;
  currentTime = 0;
  destination = {};
  onstatechange: ((ev: Event) => unknown) | null = null;
  async resume() { if (this.allow) this.state = 'running'; }
  async close() { this.state = 'closed'; }
  createGain() { return new Gain(); }
  createBufferSource() { return new Source(); }
  createOscillator() { return new Osc(); }
  async decodeAudioData() { return { duration: 20 }; }
}

interface MusicRigOptions {
  /** 让音频加载停在 pending，模拟“state=ready 但曲目还在载入”。 */
  loadGate?: Promise<void>;
  allowResume?: boolean;
  assets?: readonly MusicAsset[];
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

function musicRig(opts: MusicRigOptions = {}): { music: { assets: readonly MusicAsset[]; deps: { createContext: () => GameAudioContextLike; load: (url: string) => Promise<ArrayBuffer>; wait: () => Promise<void>; unlockTimeoutMs: number } } } {
  const ctx = new Context();
  ctx.allow = opts.allowResume ?? true;
  return {
    music: {
      assets: opts.assets ?? [{ id: 'vaporware', url: './music/vaporware.mp3' }],
      deps: {
        createContext: () => ctx,
        load: async () => {
          if (opts.loadGate !== undefined) await opts.loadGate;
          return Uint8Array.of(1).buffer;
        },
        wait: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
        unlockTimeoutMs: 5,
      },
    },
  };
}

const musicStatus = (h: Harness) => (h.app as unknown as { music: { status(): GameAudioStatus } }).music.status();
const guideMusic = (h: Harness) => h.root.querySelector<HTMLElement>('[data-testid=guide-music]');

describe('#147 引导 UI 状态与背景音乐', () => {
  beforeEach(() => resetGuide());

  it('本地引导状态按会话隔离；老板介绍最多 3 步，投币/启动记号不跨档', () => {
    expect(guideUiState('a')).toEqual({ machineStartTried: false, shopIntro: 0, coinIntroSeen: false });
    markMachineStartTried('a');
    markCoinIntroSeen('a');
    for (let i = 0; i < 5; i++) advanceGuideIntro('a');
    expect(guideUiState('a')).toEqual({ machineStartTried: true, shopIntro: 3, coinIntroSeen: true });
    // 新档/新会话不继承旧档的引导进度。
    expect(guideUiState('b')).toEqual({ machineStartTried: false, shopIntro: 0, coinIntroSeen: false });
    resetGuide();
    expect(guideUiState('a')).toEqual({ machineStartTried: false, shopIntro: 0, coinIntroSeen: false });
  });

  it('locked 时给不阻塞的开声入口；真正 playing 后才隐藏', async () => {
    const rig = musicRig();
    const h = await mount({ state: freshV2(), guide: true, music: rig.music });
    expect(musicStatus(h)).toMatchObject({ state: 'locked', playing: false, loading: false });
    const music = guideMusic(h)!;
    expect(music).not.toBeNull();
    expect(music.textContent).toContain('开启背景音乐');
    expect(music.title).toContain('浏览器需要一次点击才能开声');
    h.click('[data-testid=guide-music]');
    await settle();
    expect(musicStatus(h)).toMatchObject({ state: 'ready', playing: true, loading: false });
    expect(guideMusic(h)).toBeNull();
    h.game.close();
  });

  it('ready + loading（dock 正在载入）仍显示入口；加载完 playing 后消失', async () => {
    const gate = deferred();
    const h = await mount({ state: freshV2(), guide: true, music: musicRig({ loadGate: gate.promise }).music });
    await (h.app as unknown as { music: { unlock(): Promise<GameAudioStatus> } }).music.unlock();
    await settle();
    expect(musicStatus(h)).toMatchObject({ state: 'ready', playing: false, loading: true });
    expect(guideMusic(h)?.textContent).toContain('开启背景音乐');
    gate.resolve();
    await settle();
    await settle();
    expect(musicStatus(h)).toMatchObject({ state: 'ready', playing: true, loading: false });
    expect(guideMusic(h)).toBeNull();
    h.game.close();
  });

  it('blocked 显示入口；muted / choice off / unavailable 隐藏入口', async () => {
    const blocked = await mount({ state: freshV2(), guide: true, music: musicRig({ allowResume: false }).music });
    await (blocked.app as unknown as { music: { unlock(): Promise<GameAudioStatus> } }).music.unlock();
    await settle();
    expect(musicStatus(blocked)).toMatchObject({ state: 'blocked', playing: false });
    expect(guideMusic(blocked)).not.toBeNull();
    blocked.game.close();

    const muted = await mount({ state: freshV2(), guide: true, music: musicRig().music });
    (muted.app as unknown as { music: { setPrefs(p: { muted: boolean }): void } }).music.setPrefs({ muted: true });
    await settle();
    expect(musicStatus(muted).muted).toBe(true);
    expect(guideMusic(muted)).toBeNull();
    muted.game.close();

    const off = await mount({ state: freshV2(), guide: true, music: musicRig().music });
    off.app.handle('music-choice', 'off');
    await settle();
    expect(musicStatus(off).choice).toBe('off');
    expect(guideMusic(off)).toBeNull();
    off.game.close();

    const unavailable = await mount({ state: freshV2(), guide: true, music: musicRig({ assets: [] }).music });
    expect(musicStatus(unavailable).available).toBe(false);
    expect(guideMusic(unavailable)).toBeNull();
    unavailable.game.close();
  });

  it('旧马达装好后改装页与机台页都出现克制的调校反馈', async () => {
    const before = await mount({ state: v2Driver().s(), guide: true });
    before.app.navigate('workshop');
    expect(before.root.querySelector('[data-testid=workshop-tuned-badge]')).toBeNull();
    before.app.navigate('machine');
    expect(before.root.querySelector('[data-testid=machine-tuned-note]')).toBeNull();
    before.game.close();

    const d = v2Driver();
    d.ok(firstRepairView(d.s()).parts.find((p) => p.role === 'drive')!.repair!);
    const h = await mount({ state: d.s(), guide: true });
    h.app.navigate('workshop');
    const badge = h.root.querySelector<HTMLElement>('[data-testid=workshop-tuned-badge]')!;
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('调校灯已亮');
    expect(badge.textContent).toContain('运转件已装好');
    expect(h.root.querySelector('[data-testid=open-machine]')?.className).toContain('is-tuned');
    expect(h.root.querySelector('.ws-tuned-band')).not.toBeNull();
    h.app.navigate('machine');
    expect(h.root.querySelector('[data-testid=machine-tuned-note]')).not.toBeNull();
    expect(h.text('[data-testid=machine-tuned-note]')).toContain('调校灯亮');
    expect(h.root.querySelector('[data-testid=machine]')?.className).toContain('is-tuned');
    expect(h.root.querySelector('.mc-tuned-band')).not.toBeNull();
    h.game.close();
  });

  it('旧 v2 档没有教学旧马达时直接从买箱开始，不伪造“装旧马达”步骤', async () => {
    const state = freshV2();
    const f = state.firstRepair;
    if (f.mode !== 'required' || f.version !== 2) throw new Error('fixture');
    const driveId = f.parts.drive.origin!.itemId;
    delete state.inventory.items[driveId];
    state.counters.item = 1;
    state.firstRepair = initialFirstRepair();
    expect(tutorialPhase(state)).toBe('buy-box');

    const h = await mount({ state, guide: true });
    h.click('[data-testid=quick-machine]');
    // 旧 v2 没有运转件，机台直接提示回店铺买箱，不出现“先装旧马达”。
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-step')).toBe('go-shop');
    h.app.navigate('workshop');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-step')).toBe('workshop-needs-power');
    expect(h.root.querySelector('[data-testid=repair-part-drive]')).toBeNull();
    expect(h.root.querySelector('[data-testid=ws-repair-cand-drive]')).toBeNull();
    // #147：缺供电时指向真实可点的返回店铺，不贴禁用的供电行。
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toContain('[data-testid=drawer-close]');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-state')).toBe('ok');
    h.game.close();
  });
});
