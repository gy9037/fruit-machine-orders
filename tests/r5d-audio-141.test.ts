// @vitest-environment happy-dom
// #141 R5D：音乐选择持久化、切页不重启、序章暂停/恢复、机台音效只触发一次、无资源回退与 CC0 署名。
// 真实 App/Game/引擎；Web Audio 用假节点，不构成真实听感或浏览器自动播放验证。
import { describe, expect, it } from 'vitest';
import { createPrefs, UI_PREFS_KEY } from '../src/app/prefs';
import { MUSIC_TRACKS } from '../src/app/music';
import type { DomainEvent, GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { GameAudio } from '../src/ui/game-audio';
import type {
  AudioBufferLike,
  AudioGainLike,
  AudioOscillatorLike,
  AudioParamLike,
  AudioSourceLike,
  GameAudioContextLike,
  MusicAsset,
} from '../src/ui/game-audio';
import type { App } from '../src/ui/app';
import type { Harness } from './t6-helpers';
import { mount } from './t6-helpers';
import { settle } from './t5-helpers';
import { newState, sampleConfig } from './helpers';

class Param implements AudioParamLike {
  value = 1;
  events: Array<[string, number, number]> = [];
  setValueAtTime(v: number, t: number) { this.value = v; this.events.push(['set', v, t]); return this; }
  linearRampToValueAtTime(v: number, t: number) { this.value = v; this.events.push(['ramp', v, t]); return this; }
  cancelScheduledValues(t: number) { this.events.push(['cancel', this.value, t]); return this; }
}
class Gain implements AudioGainLike {
  gain = new Param();
  connects = 0;
  connect() { this.connects++; return this; }
  disconnect() {}
}
class Source implements AudioSourceLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  onended: ((ev: Event) => unknown) | null = null;
  starts: Array<[number, number]> = [];
  stops: number[] = [];
  disconnectCount = 0;
  connect() { return this; }
  disconnect() { this.disconnectCount++; }
  start(when: number, offset = 0) { this.starts.push([when, offset]); }
  stop(when = 0) { this.stops.push(when); }
}
class Osc implements AudioOscillatorLike {
  type = 'sine';
  frequency = new Param();
  onended: ((ev: Event) => unknown) | null = null;
  startAt: number | null = null;
  stopAt: number | null = null;
  connect() { return this; }
  disconnect() {}
  start(when: number) { this.startAt = when; }
  stop(when = 0) { this.stopAt = when; }
}
class Context implements GameAudioContextLike {
  state = 'suspended';
  currentTime = 0;
  destination = {};
  onstatechange: ((ev: Event) => unknown) | null = null;
  sources: Source[] = [];
  oscs: Osc[] = [];
  resumes = 0;
  allow = true;
  closed = false;
  async resume() { this.resumes++; if (this.allow) this.state = 'running'; }
  async close() { this.closed = true; this.state = 'closed'; }
  createGain() { return new Gain(); }
  createBufferSource() { const s = new Source(); this.sources.push(s); return s; }
  createOscillator() { const o = new Osc(); this.oscs.push(o); return o; }
  async decodeAudioData() { return { duration: 40 }; }
}

const ASSETS: readonly MusicAsset[] = MUSIC_TRACKS.map((t) => ({ id: t.id, url: `./music/${t.file}` }));

function audioRig(assets: readonly MusicAsset[] = ASSETS) {
  const ctx = new Context();
  const loads: string[] = [];
  const deps = {
    sfxAssets: [],
    createContext: () => ctx,
    load: async (url: string) => {
      loads.push(url);
      return Uint8Array.of(1).buffer;
    },
    wait: () => new Promise<void>(() => {}),
    unlockTimeoutMs: 5,
  };
  return { ctx, loads, deps, music: { assets, deps } };
}

type Internals = {
  music: GameAudio;
  prefs: { music: string; muted: boolean };
  onEvent(e: DomainEvent, prev: GameState | null): void;
};
const internals = (h: Harness) => h.app as unknown as Internals;
const state = () => newState(sampleConfig(), 'r5d-audio');

describe('#141 R5D 音乐选择与持久化', () => {
  it('默认第一首；切换后写 UI 偏好，重新读取仍是同一首；损坏值回落默认', () => {
    const storage = new MemoryStorage();
    const prefs = createPrefs(storage, false);
    expect(prefs.get().music).toBe('vaporware');
    expect(prefs.set({ music: 'happy-vibes' })).toBe(true);
    expect(createPrefs(storage, false).get().music).toBe('happy-vibes');
    storage.put(UI_PREFS_KEY, JSON.stringify({ music: 'not-a-track', highContrast: true }));
    expect(createPrefs(storage, false).get()).toMatchObject({ music: 'vaporware', highContrast: true });
    expect(createPrefs(null, false).set({ music: 'off' })).toBe(false);
  });

  it('浏览器阻止自动播放时显示“点 ♪ 播放”，不抛错、不出红色失败提示', async () => {
    const rig = audioRig();
    rig.ctx.allow = false;
    const h = await mount({ state: state(), music: rig.music });
    await internals(h).music.unlock();
    await settle();
    expect(internals(h).music.status().state).toBe('blocked');
    expect(h.root.querySelector('[data-testid=music-current]')?.textContent).toBe('点 ♪ 播放');
    h.click('[data-testid=music-toggle]');
    expect(h.text('[data-testid=music-hint]')).toContain('浏览器未允许自动播放');
    expect(h.root.querySelector('[role=alert]')?.textContent ?? '').not.toContain('播放失败');
  });

  it('右下角控件展开四首选曲＋关闭；点击立即切换并持久化，当前曲名可见', async () => {    const rig = audioRig();
    const h = await mount({ state: state(), music: rig.music });
    const dock = h.root.querySelector<HTMLElement>('[data-testid=music-dock]');
    expect(dock).not.toBeNull();
    expect(h.root.querySelector('[data-testid=music-current]')?.textContent).toBe('点 ♪ 播放');
    h.click('[data-testid=music-toggle]');
    expect(h.root.querySelector('[data-testid=music-panel]')?.hasAttribute('hidden')).toBe(false);
    for (const t of MUSIC_TRACKS) expect(h.root.querySelector(`[data-testid=music-choice-${t.id}]`)).not.toBeNull();
    expect(h.root.querySelector('[data-testid=music-choice-off]')).not.toBeNull();
    h.click('[data-testid=music-choice-happy-vibes]');
    await settle();
    expect(internals(h).prefs.music).toBe('happy-vibes');
    expect(createPrefs(h.storage, false).get().music).toBe('happy-vibes');
    expect(h.root.querySelector('[data-testid=music-current]')?.textContent).toBe('Happy Vibes');
    expect(h.root.querySelector('[data-testid=music-choice-happy-vibes]')?.getAttribute('aria-pressed')).toBe('true');
    h.click('[data-testid=music-choice-off]');
    await settle();
    expect(h.root.querySelector('[data-testid=music-current]')?.textContent).toBe('音乐关');
    expect(createPrefs(h.storage, false).get().music).toBe('off');
  });

  it('设置与经营手册显示当前曲目、作者与 CC0 署名', async () => {
    const h = await mount({ state: state(), music: audioRig().music });
    h.app.handle('nav', 'settings');
    h.app.handle('audio-open', '');
    expect(h.text('[data-testid=settings-music-current]')).toContain('Vaporware');
    expect(h.text('[data-testid=settings-music-current]')).toContain('The Cynic Project');
    expect(h.text('[data-testid=settings-music-current]')).toContain('CC0 1.0');
    h.app.handle('nav', 'help');
    expect(h.text('[data-testid=help-music-credits]')).toContain('Joth');
    expect(h.text('[data-testid=help-music-credits]')).toContain('Happy Vibes');
  });
});

describe('#141 R5D 游戏 BGM 与页面切换', () => {
  it('开声后循环当前曲目；切页与重绘不重启，也不重复加载', async () => {
    const rig = audioRig();
    const h = await mount({ state: state(), music: rig.music });
    await internals(h).music.unlock();
    await settle();
    const before = internals(h).music.status();
    expect(before).toMatchObject({ state: 'ready', playing: true, starts: 1, choice: 'vaporware' });
    expect(rig.loads.filter((u) => u.endsWith('vaporware.mp3'))).toHaveLength(1);
    expect(rig.ctx.sources.filter((s) => s.loop)).toHaveLength(1);
    for (const page of ['machine', 'inventory', 'shop', 'search', 'workshop', 'visit', 'orders', 'settings', 'help', 'scene'] as const) {
      h.app.handle('nav', page);
      h.app.render();
    }
    const after = internals(h).music.status();
    expect(after.starts).toBe(1);
    expect(after.playing).toBe(true);
    expect(rig.ctx.sources.filter((s) => s.loop && s.starts.length === 1)).toHaveLength(1);
  });

  it('序章期间游戏 BGM 暂停；结束后从暂停位置继续，不回到 0', async () => {
    const rig = audioRig();
    const h = await mount({ state: state(), music: rig.music });
    await internals(h).music.unlock();
    await settle();
    const first = rig.ctx.sources.find((s) => s.loop)!;
    expect(first.starts).toHaveLength(1);
    expect(first.starts[0]![1]).toBe(0);
    rig.ctx.currentTime = 7;
    h.app.handle('prologue-replay', '');
    // 序章打开后控件隐藏，游戏 BGM 停止并记住 7 秒位置。
    expect(internals(h).music.status().playing).toBe(false);
    expect(h.root.querySelector('[data-testid=music-dock]')).toBeNull();
    h.app.handle('prologue-skip', '');
    await settle();
    const playing = rig.ctx.sources.filter((s) => s.loop && s.starts.length === 1);
    expect(playing).toHaveLength(2);
    const resumed = playing.at(-1)!;
    expect(resumed.starts[0]![1]).toBeCloseTo(7, 5);
    expect(internals(h).music.status().playing).toBe(true);
  });

  it('页面隐藏暂停 BGM；恢复可见后继续播放，切页仍不重建', async () => {
    const rig = audioRig();
    const h = await mount({ state: state(), music: rig.music });
    await internals(h).music.unlock();
    await settle();
    rig.ctx.currentTime = 3;
    internals(h).music.suspend('hidden');
    expect(internals(h).music.status().playing).toBe(false);
    h.app.handle('nav', 'inventory');
    internals(h).music.resume('hidden');
    await settle();
    const loop = rig.ctx.sources.filter((s) => s.loop && s.starts.length === 1);
    expect(loop).toHaveLength(2);
    expect(loop.at(-1)!.starts[0]![1]).toBeCloseTo(3, 5);
  });
});

describe('#141 R5D 机台音效与回退', () => {
  it('静音立即压低总线并停止短音；取消静音恢复，不重复触发已有事件', async () => {
    const rig = audioRig();
    const h = await mount({ state: state(), music: rig.music });
    await internals(h).music.unlock();
    await settle();
    const coin: DomainEvent = { type: 'CoinsInserted', seq: 1, amount: 100, value: { num: 100, den: 1 } };
    internals(h).onEvent(coin, null);
    internals(h).onEvent(coin, null);
    expect(rig.ctx.oscs).toHaveLength(2);
    const muted = h.root.querySelector<HTMLInputElement>('[data-action=pref-muted]');
    // 设置页的声音面板关闭时输入仍在 DOM；直接改偏好走同一桥。
    h.app.handle('nav', 'settings');
    h.app.handle('audio-open', '');
    const input = h.root.querySelector<HTMLInputElement>('[data-action=pref-muted]')!;
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(internals(h).music.status().muted).toBe(true);
    expect(internals(h).prefs.muted).toBe(true);
    expect(createPrefs(h.storage, false).get().muted).toBe(true);
    expect(rig.ctx.oscs.every((o) => o.stopAt !== null)).toBe(true);
    internals(h).onEvent(coin, null);
    expect(rig.ctx.oscs).toHaveLength(2);
    input.checked = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(internals(h).music.status().muted).toBe(false);
    void muted;
  });

  it('投币/押分/中奖/拒绝等事件按稳定 key 只响一次；跑灯 tick 由步进 key 去重', async () => {
    const rig = audioRig();
    const h = await mount({ state: state(), music: rig.music });
    await internals(h).music.unlock();
    await settle();
    const i = internals(h);
    const start = rig.ctx.oscs.length;
    i.onEvent({ type: 'BetPlaced', seq: 2, symbolId: 'apple', amount: 1, previous: 0 }, null);
    i.onEvent({ type: 'BetPlaced', seq: 2, symbolId: 'apple', amount: 1, previous: 0 }, null);
    expect(rig.ctx.oscs.length - start).toBe(1);
    const afterBet = rig.ctx.oscs.length;
    i.onEvent({ type: 'SpinCompleted', seq: 3, spinId: 's1', fruitGrant: { apple: 2 }, newRemainders: {}, pointGrant: 0, luck: null, won: true }, null);
    i.onEvent({ type: 'SpinCompleted', seq: 3, spinId: 's1', fruitGrant: { apple: 2 }, newRemainders: {}, pointGrant: 0, luck: null, won: true }, null);
    expect(rig.ctx.oscs.length - afterBet).toBe(4);
    const afterFruit = rig.ctx.oscs.length;
    i.onEvent({ type: 'SpinCompleted', seq: 4, spinId: 's2', fruitGrant: {}, newRemainders: {}, pointGrant: 2, luck: null, won: true }, null);
    i.onEvent({ type: 'SpinCompleted', seq: 4, spinId: 's2', fruitGrant: {}, newRemainders: {}, pointGrant: 2, luck: null, won: true }, null);
    expect(rig.ctx.oscs.length - afterFruit).toBe(3);
    const afterPoint = rig.ctx.oscs.length;
    i.onEvent({ type: 'CommandRejected', seq: 5, commandType: 'StartSpin', reason: 'E_NO_BET' }, null);
    i.onEvent({ type: 'CommandRejected', seq: 5, commandType: 'StartSpin', reason: 'E_NO_BET' }, null);
    expect(rig.ctx.oscs.length - afterPoint).toBe(1);
    const afterReject = rig.ctx.oscs.length;
    i.music.playOnce('tick:1', 'tick');
    i.music.playOnce('tick:1', 'tick');
    i.music.playOnce('tick:2', 'tick');
    expect(rig.ctx.oscs.length - afterReject).toBe(2);
  });

  it('公开构建无音频资源：不显示音乐控件、不报错；机台合成音效仍可用', async () => {
    const rig = audioRig([]);
    const h = await mount({ state: state(), music: rig.music });
    expect(h.root.querySelector('[data-testid=music-dock]')).toBeNull();
    expect(internals(h).music.status()).toMatchObject({ available: false, playing: false, state: 'locked' });
    await internals(h).music.unlock();
    await settle();
    internals(h).music.sfx('start');
    expect(rig.ctx.oscs.length).toBeGreaterThan(0);
    expect(h.root.textContent).not.toContain('背景音乐暂不可用');
  });
});
