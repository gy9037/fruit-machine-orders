// #147 新手引导 UI 状态、背景音乐入口与旧 v2 兼容路径。
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { initialFirstRepair, tutorialPhase } from '../src/domain';
import type {
  AudioBufferLike,
  AudioGainLike,
  AudioOscillatorLike,
  AudioParamLike,
  AudioSourceLike,
  GameAudioContextLike,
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
import { freshV2 } from './first-repair-helpers';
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
  currentTime = 0;
  destination = {};
  onstatechange: ((ev: Event) => unknown) | null = null;
  async resume() { this.state = 'running'; }
  async close() { this.state = 'closed'; }
  createGain() { return new Gain(); }
  createBufferSource() { return new Source(); }
  createOscillator() { return new Osc(); }
  async decodeAudioData() { return { duration: 20 }; }
}

function musicRig(): { music: { assets: readonly MusicAsset[]; deps: { createContext: () => GameAudioContextLike; load: (url: string) => Promise<ArrayBuffer>; wait: () => Promise<void>; unlockTimeoutMs: number } } } {
  return {
    music: {
      assets: [{ id: 'vaporware', url: './music/vaporware.mp3' }],
      deps: {
        createContext: () => new Context(),
        load: async () => Uint8Array.of(1).buffer,
        wait: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
        unlockTimeoutMs: 5,
      },
    },
  };
}

const musicStatus = (h: Harness) => (h.app as unknown as { music: { status(): { state: string } } }).music.status();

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

  it('未 ready 时给不阻塞的开声入口；点击后走 music.unlock 并隐藏', async () => {
    const rig = musicRig();
    const h = await mount({ state: freshV2(), guide: true, music: rig.music });
    const music = h.root.querySelector<HTMLButtonElement>('[data-testid=guide-music]')!;
    expect(music).not.toBeNull();
    expect(music.textContent).toContain('开启背景音乐');
    expect(music.title).toContain('浏览器需要一次点击才能开声');
    h.click('[data-testid=guide-music]');
    await settle();
    expect(musicStatus(h).state).toBe('ready');
    expect(h.root.querySelector('[data-testid=guide-music]')).toBeNull();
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
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')).toContain('[data-testid=repair-row-power]');
    h.game.close();
  });
});
