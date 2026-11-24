// @vitest-environment happy-dom
// Real manifest/StoryPlayer/PrologueAudio and App; fake Web Audio only, not a browser/listening verdict.
import { describe, expect, it, vi } from 'vitest';
import { openingCandidate, openingMusicManifest } from '../src/ui/opening-candidate';
import { PrologueAudio, NO_FACTS, validateAudioManifest } from '../src/ui/prologue-audio';
import type { BufferLike, ContextLike } from '../src/ui/prologue-audio';
import { StoryPlayer } from '../src/ui/prologue-player';
import { createPrefs } from '../src/app/prefs';
import { MemoryStorage } from '../src/persistence/storage';
import { mount, openMachine } from './t6-helpers';
import { completed118, freshV2 } from './first-repair-helpers';
import { firstRepairView } from '../src/domain';
import { settle } from './t5-helpers';
import { sampleConfig } from './helpers';
import { renderPrologueSound } from '../src/ui/views/prologue';
import type { Harness } from './t6-helpers';

class Param {
  value = 1;
  events: Array<[string, number, number]> = [];
  setValueAtTime(v: number, t: number) { this.value = v; this.events.push(['set', v, t]); }
  linearRampToValueAtTime(v: number, t: number) { this.value = v; this.events.push(['ramp', v, t]); }
  cancelScheduledValues(t: number) { this.events.push(['cancel', 0, t]); }
}
class Gain { gain = new Param(); connect() {} disconnect() {} }
class Source {
  buffer: BufferLike | null = null; loop = false; loopStart = 0; loopEnd = 0;
  onended: ((ev: Event) => unknown) | null = null;
  starts: number[][] = []; stops: number[] = []; gain: Gain | null = null;
  connect(g: Gain) { this.gain = g; } disconnect() {}
  start(at: number, offset = 0) { this.starts.push([at, offset]); }
  stop(at = 0) { this.stops.push(at); }
}
class Context implements ContextLike {
  state = 'suspended'; currentTime = 0; destination = {}; resumes = 0; decodes = 0;
  onstatechange: ((ev: Event) => unknown) | null = null; sources: Source[] = []; gains: Gain[] = [];
  async resume() { this.resumes++; this.state = 'running'; }
  async close() { this.state = 'closed'; }
  createGain() { const g = new Gain(); this.gains.push(g); return g; }
  createBufferSource() { const s = new Source(); this.sources.push(s); return s; }
  async decodeAudioData() { this.decodes++; return { duration: 164.989388 }; }
}
// Candidate build uses the real Vite consumer URL, public tests use the exact same factory.
const manifest = () => openingCandidate() ?? openingMusicManifest('./003_Vaporware_2.mp3');
const config = () => { const c = sampleConfig(); c.features.customerFlow = false; return c; };
function unlockGesture(h: Harness): void {
  const target = h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]');
  expect(target).not.toBeNull();
  (h.app as unknown as { onClick(e: MouseEvent): void }).onClick({ target, isTrusted: true } as unknown as MouseEvent);
}

describe('#39 music-only candidate', () => {
  it('#216 game music Off does not discard a retained non-music-only opening', async () => {
    const ctx = new Context(), mixed = openingMusicManifest('./scene.mp3');
    mixed.cues[0]!.layer = 'amb'; // An independent scene layer is not the game BGM choice.
    const h = await mount({ config: config(), state: freshV2(), prologueSeen: false,
      audio: { manifest: mixed, deps: { createContext: () => ctx, load: async () => new ArrayBuffer(1) } },
    });
    h.click('[data-action=prologue-sound-settings]');
    const target = h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]')!;
    (h.app as unknown as { onClick(e: MouseEvent): void }).onClick({ target, isTrusted: true } as unknown as MouseEvent);
    await settle();
    for (let i = 0; i < 500 && h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase') !== 'gate'; i++) h.queue.shift()?.();
    h.click('[data-action=prologue-to-machine]');
    h.app.handle('music-choice', 'off'); await settle();
    expect(ctx.state).toBe('running');
    expect(createPrefs(h.storage, false).get().music).toBe('off');
    h.app.dispose(); expect(ctx.state).toBe('closed'); h.game.close();
  });

  it.each(['off', 'happy-vibes', 'vaporware'] as const)('#216 a music choice in the real 05 repair interval applies to the later real06: %s', async choice => {
    const contexts: Context[] = [], requests: string[] = [];
    const h = await mount({ config: config(), state: freshV2(), prologueSeen: false,
      music: { assets: [{ id: 'vaporware', url: './vapor.mp3' }, { id: 'happy-vibes', url: './happy.mp3' }] },
      audio: { manifest: openingMusicManifest('./vapor.mp3'), deps: {
        createContext: () => { const ctx = new Context(); contexts.push(ctx); return ctx; },
        load: async url => { requests.push(url); return new ArrayBuffer(1); },
      } },
    });
    await settle();
    // Reach the genuine 05 gate, then use its repair action before the automatic exit timer.
    for (let i = 0; i < 500 && h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase') !== 'gate'; i++) h.queue.shift()?.();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase')).toBe('gate');
    h.click('[data-action=prologue-to-machine]');
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    const old = contexts[0]!, starts = old.sources.length;
    h.app.handle('music-choice', choice); await settle();
    // Real fresh-v2 repair and first spin: no completed/fruit result is injected after boot.
    expect(h.game.dispatch(firstRepairView(h.state()).parts.find(p => p.role === 'drive')!.repair!).ok).toBe(true);
    expect(h.game.dispatch({ type: 'BuyFirstRepairBox' }).ok).toBe(true);
    while (h.state().boxes !== null) expect(h.game.dispatch({ type: 'Tick', online: true, deltaMs: 10000 }).ok).toBe(true);
    expect(h.game.dispatch(firstRepairView(h.state()).parts.find(p => p.role === 'power')!.repair!).ok).toBe(true);
    expect(h.game.dispatch({ type: 'InsertCoins', amountMinor: 100 }).ok).toBe(true);
    expect(h.game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 }).ok).toBe(true);
    expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true); h.runTimers();
    expect(h.state().inventory.fruits.apple).toBe(20);
    h.app.ui.workshopTab = 'repair'; h.app.navigate('workshop');
    const before = h.game.exportSave();
    h.click('[data-action=repair-story]'); await settle();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-shot')).toBe('06');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(createPrefs(h.storage, false).get().music).toBe(choice);
    expect(h.game.exportSave()).toEqual(before);
    if (choice === 'vaporware') {
      expect(contexts).toHaveLength(1); expect(old.sources.length).toBeGreaterThan(starts);
    } else {
      expect(old.sources).toHaveLength(starts); expect(old.state).toBe('closed');
      expect(contexts).toHaveLength(choice === 'off' ? 1 : 2);
      if (choice === 'happy-vibes') {
        expect(requests).toEqual(['./vapor.mp3', './happy.mp3']);
        expect(contexts[1]!.sources).toHaveLength(1);
      }
    }
    h.game.close();
  });

  it('#216 blocked music never gates the visible opening; a first trusted click starts the current line', async () => {
    const ctx = new Context(); let allowed = false;
    ctx.resume = async () => { ctx.resumes++; if (allowed) ctx.state = 'running'; };
    const h = await mount({ config: config(), prologueSeen: false, audio: { manifest: manifest(), deps: {
      createContext: () => ctx, load: async () => new ArrayBuffer(1),
    } } });
    await settle();
    const before = h.game.exportSave();
    expect(createPrefs(h.storage, false).get().music).toBe('vaporware');
    expect(h.root.querySelector('[data-prologue-start]')).toBeNull();
    expect(h.text()).not.toContain('开始开场');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(h.root.querySelector('[data-line]')?.getAttribute('data-line')).toBe('V01a');
    h.tick(4500); h.queue.shift()!();
    expect(h.root.querySelector('[data-line]')?.getAttribute('data-line')).toBe('V01b');
    expect(ctx.sources).toHaveLength(0);
    h.click('[data-action=prologue-audio-unlock]'); // Synthetic input cannot unlock audio.
    expect(ctx.resumes).toBe(1);
    allowed = true; unlockGesture(h); await settle();
    expect(ctx.resumes).toBe(2); expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0]!.starts[0]![1]).toBe(4.5);
    expect(h.root.querySelector('[data-line]')?.getAttribute('data-line')).toBe('V01b');
    expect(h.game.exportSave()).toEqual(before);
    h.game.close();
  });
  it('#216 a gesture during the pending automatic resume starts once without a second activation', async () => {
    const ctx = new Context(); let allowed = false;
    ctx.resume = () => {
      ctx.resumes++;
      if (!allowed) return new Promise<void>(() => {});
      ctx.state = 'running'; return Promise.resolve();
    };
    let timeout!: () => void;
    const h = await mount({ config: config(), prologueSeen: false, audio: { manifest: manifest(), deps: {
      createContext: () => ctx, load: async () => new ArrayBuffer(1), wait: () => new Promise<void>(resolve => { timeout = resolve; }),
    } } });
    allowed = true; unlockGesture(h); timeout(); await settle();
    expect(ctx.resumes).toBe(2);
    expect(ctx.sources).toHaveLength(1);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    h.click('[data-action=prologue-toggle]'); await settle();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
    h.game.close();
  });

  it('#216 a late old-track decode cannot start a replacement or an exited opening', async () => {
    const contexts: Context[] = [], loads: Array<(buffer: ArrayBuffer) => void> = [];
    const h = await mount({ config: config(), prologueSeen: false,
      music: { assets: [{ id: 'vaporware', url: './vapor.mp3' }, { id: 'happy-vibes', url: './happy.mp3' }] },
      audio: { manifest: manifest(), deps: {
        createContext: () => { const ctx = new Context(); contexts.push(ctx); return ctx; },
        load: () => new Promise(resolve => loads.push(resolve)),
      } },
    });
    await settle();
    h.click('[data-action=prologue-sound-settings]');
    h.click('[data-testid=prologue-music-happy-vibes]'); await settle();
    expect(loads).toHaveLength(2);
    loads[0]!(new ArrayBuffer(1)); await settle();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(contexts[0]!.sources).toHaveLength(0);
    h.click('[data-action=prologue-skip]');
    loads[1]!(new ArrayBuffer(1)); await settle(); h.runTimers();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(contexts[1]!.sources).toHaveLength(0);
    h.game.close();
  });

  it('#216 hidden decode completion stays held until visible, then starts at zero', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    const ctx = new Context(); let loaded!: (buffer: ArrayBuffer) => void;
    try {
      visibility.mockReturnValue('visible');
      const h = await mount({ config: config(), prologueSeen: false, audio: { manifest: manifest(), deps: {
        createContext: () => ctx, load: () => new Promise(resolve => { loaded = resolve; }),
      } } });
      await settle();
      visibility.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'));
      loaded(new ArrayBuffer(1)); await settle();
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
      expect(ctx.sources).toHaveLength(0);
      visibility.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); await settle();
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
      expect(ctx.sources[0]!.starts[0]![1]).toBe(0);
      h.game.close();
    } finally { visibility.mockRestore(); }
  });

  it.each([{ music: 'off' as const }, { muted: true }, { volume: 0 }])('#216 explicit silent preferences never create a start gate: %j', async prefs => {
    const storage = new MemoryStorage(), ctx = new Context();
    createPrefs(storage, false).set(prefs);
    const h = await mount({ config: config(), storage, prologueSeen: false, audio: { manifest: manifest(), deps: {
      createContext: () => ctx, load: async () => new ArrayBuffer(1),
    } } });
    await settle();
    expect(h.root.querySelector('[data-action=prologue-start]')).toBeNull();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(createPrefs(storage, false).get()).toMatchObject(prefs);
    h.game.close();
  });

  it('#216 unavailable audio does not block animation and can be retried by keyboard and keeps user pause thereafter', async () => {
    const ctx = new Context(); let supported = false;
    const h = await mount({ config: config(), prologueSeen: false, audio: { manifest: manifest(), deps: {
      createContext: () => { if (!supported) throw new Error('audio unavailable'); return ctx; },
      load: async () => new ArrayBuffer(1),
    } } });
    await settle();
    expect(h.root.querySelector('[data-prologue-start]')).toBeNull();
    expect(h.text()).toContain('背景音乐暂不可用，字幕照常');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    supported = true;
    const target = h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]')!;
    target.focus();
    (h.app as unknown as { onKey(e: KeyboardEvent): void }).onKey({ target, isTrusted: true, key: 'Enter', repeat: false, preventDefault() {} } as unknown as KeyboardEvent);
    await settle();
    expect(ctx.resumes).toBe(1); expect(ctx.sources).toHaveLength(1);
    expect(document.activeElement).toBe(target);
    h.click('[data-action=prologue-toggle]'); h.app.render(); await settle();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
    h.game.close();
  });

  it.each(['repair-story', 'prologue-replay'])('#216 %s also advances without music and preserves business state', async action => {
    const state = completed118().s(), storage = new MemoryStorage(), contexts: Context[] = [];
    createPrefs(storage, false).set({ opening: { session: state.sessionId, skipped: true, fruitRef: null } });
    let allowed = false;
    const h = await mount({ config: config(), storage, state, audio: { manifest: manifest(), deps: {
      createContext: () => { const ctx = new Context(); ctx.resume = async () => { ctx.resumes++; if (allowed) ctx.state = 'running'; }; contexts.push(ctx); return ctx; },
      load: async () => new ArrayBuffer(1),
    } } });
    openMachine(h);
    const before = h.game.exportSave();
    h.app.handle(action, ''); await settle();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-shot')).toBe(action === 'repair-story' ? '06' : '01');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    h.tick(2000);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-shot')).toBe(action === 'repair-story' ? '06' : '01');
    allowed = true; unlockGesture(h); await settle();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(contexts.at(-1)!.sources).toHaveLength(1);
    expect(h.game.exportSave()).toEqual(before);
    h.game.close();
  });
  it('#205 honors the saved opening choice, switches without overlapping, and keeps off on replay', async () => {
    const storage = new MemoryStorage();
    const contexts: Context[] = [];
    const requests: string[] = [];
    const h = await mount({ config: config(), storage, prologueSeen: false,
      music: { assets: [{ id: 'vaporware', url: './vapor.mp3' }, { id: 'happy-vibes', url: './happy.mp3' }] },
      audio: { manifest: openingMusicManifest('./vapor.mp3'), deps: {
        createContext: () => { const c = new Context(); contexts.push(c); return c; },
        load: async url => { requests.push(url); return new ArrayBuffer(1); },
      } },
    });
    await settle();
    expect(requests).toContain('./vapor.mp3');
    h.click('[data-action=prologue-sound-settings]');
    h.click('[data-testid=prologue-music-happy-vibes]'); await settle();
    expect(createPrefs(storage, false).get().music).toBe('happy-vibes');
    expect(requests).toContain('./happy.mp3');
    expect(contexts[1]!.sources.some(s => s.loop)).toBe(true);
    expect(contexts[0]!.sources.every(s => s.stops.length > 0)).toBe(true);
    h.click('[data-testid=prologue-music-off]'); await settle();
    expect(createPrefs(storage, false).get().music).toBe('off');
    expect(contexts[1]!.sources.every(s => s.stops.length > 0)).toBe(true);
    h.click('[data-action=prologue-skip]');
    h.app.handle('prologue-replay', ''); await settle();
    expect(h.root.querySelector('[data-testid=prologue-music-off]')?.getAttribute('aria-pressed')).toBe('true');
    expect(contexts).toHaveLength(2);
    h.game.close();
  });
  it('#216 the upper-right Off survives a new App, replay and skip without changing the save', async () => {
    const storage = new MemoryStorage(); const state = freshV2(); let contexts = 0;
    const audio = { manifest: manifest(), deps: { createContext: () => { contexts++; return new Context(); }, load: async () => new ArrayBuffer(1) } };
    const h = await mount({ config: config(), storage, state, prologueSeen: false, audio });
    await settle(); const before = h.game.exportSave();
    h.click('[data-action=prologue-sound-settings]'); h.click('[data-testid=prologue-music-off]');
    expect(h.root.querySelector('[data-testid=prologue-music-off]')?.getAttribute('aria-pressed')).toBe('true');
    h.click('[data-action=prologue-skip]'); expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.game.exportSave()).toEqual(before); h.app.dispose(); h.game.close();
    const count = contexts;
    const reload = await mount({ config: config(), storage, audio });
    const afterReload = reload.game.exportSave();
    expect(JSON.parse(afterReload!).payload).toBe(JSON.parse(before!).payload); // Writer handoff updates envelope ownership only.
    reload.app.handle('prologue-replay', ''); await settle();
    expect(reload.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(reload.root.querySelector('[data-testid=prologue-music-off]')?.getAttribute('aria-pressed')).toBe('true');
    expect(reload.root.querySelector('[data-prologue-start]')).toBeNull();
    expect(contexts).toBe(count); expect(reload.game.exportSave()).toEqual(afterReload);
    reload.click('[data-action=prologue-skip]'); expect(reload.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(reload.game.exportSave()).toEqual(afterReload); reload.game.close();
  });

  it('#181 replay continues a single music bed through06–09 after the real gate', async () => {
    const ctx = new Context(); let now = 0;
    const queue: Array<{ at: number; fn: () => void }> = [];
    const story = new StoryPlayer('replay', {
      now: () => now, timer: (fn, ms) => queue.push({ at: now + ms, fn }),
      onChange: () => audio.sync(), facts: () => ({ fruitLanded: false, selfTasted: false }),
    }, false, true);
    const audio = new PrologueAudio(manifest(), createPrefs(new MemoryStorage(), false).get(), {
      cursor: () => story.audioCursor(), facts: () => NO_FACTS,
      createContext: () => ctx, load: async () => new ArrayBuffer(1),
    });
    const step = () => { const event = queue.shift()!; now = event.at; ctx.currentTime = now / 1000; event.fn(); };
    try {
      story.play(); await audio.unlock(); await settle();
      while (story.view().phase === 'play') step();
      expect(story.view().phase).toBe('gate'); expect(audio.status().active).toBe(0);
      const beforeContinue = ctx.sources.length; story.more();
      expect(story.audioCursor()?.shot).toBe('06');
      expect(audio.status().active).toBe(1); expect(ctx.sources).toHaveLength(beforeContinue + 1);
      const bed = ctx.sources.at(-1)!;
      while (story.view().phase === 'play') {
        expect(audio.status().active).toBe(1);
        expect(ctx.sources.at(-1)).toBe(bed); // Adjacent mirrors carry one source, not stacked starts.
        step();
      }
      expect(story.view()).toMatchObject({ phase: 'end', shot: 8, playing: false });
      expect(audio.status().active).toBe(0);
    } finally { audio.dispose(); story.dispose(); }
  });

  it('keeps the original first-segment windows and silent gate, then starts music on real06', async () => {
    const m = manifest(); expect(validateAudioManifest(m).ok).toBe(true);
    expect(m.cues.slice(0, 5).map(c => c.end)).toEqual([9, 8.08, 9, 12, 9.5]);
    expect(m.assets).toHaveLength(1);
    expect(m.cues.every(c => c.layer === 'mus' && c.offset === 0 && c.loop === false && !c.line)).toBe(true);
    if (import.meta.env.VITE_OPENING_CANDIDATE === '1') expect(openingCandidate()).not.toBeNull();
    const ctx = new Context(); let now = 0; let landed = false;
    const queue: Array<{ at: number; fn: () => void }> = [];
    const requests: string[] = [];
    const story = new StoryPlayer('first', {
      now: () => now, timer: (fn, ms) => queue.push({ at: now + ms, fn }),
      onChange: () => audio.sync(), facts: () => ({ fruitLanded: landed, selfTasted: false }),
    }, false, true);
    const audio = new PrologueAudio(m, createPrefs(new MemoryStorage(), false).get(), {
      cursor: () => story.audioCursor(), facts: () => NO_FACTS,
      createContext: () => ctx, load: async url => { requests.push(url); return new ArrayBuffer(1); },
    });
    story.play(); await audio.unlock(); await settle();
    expect(requests).toEqual([m.assets[0]!.url]); expect(ctx.sources).toHaveLength(1);
    const source = ctx.sources[0]!;
    expect(source.starts).toEqual([[0, 0]]);
    expect(source.gain!.gain.events).toContainEqual(['ramp', 0.18, 0.5]);
    const step = () => { const event = queue.shift()!; now = event.at; ctx.currentTime = now / 1000; event.fn(); };
    while (story.view().shot < 4) step();
    expect(now).toBe(38080); expect(ctx.sources).toHaveLength(1);
    expect(source.stops.at(-1)).toBeCloseTo(47.58);
    expect(source.gain!.gain.events.filter(e => e[0] === 'set' && e[1] === 0.18).at(-1)?.[2]).toBeCloseTo(46.88);
    expect(source.gain!.gain.events.filter(e => e[0] === 'ramp' && e[1] === 0)).toHaveLength(1);
    expect(source.gain!.gain.events.at(-1)?.[2]).toBeCloseTo(47.58);
    step(); // 05第二句在43.08秒，先推进字幕，再触发音乐结束。
    now = 47580; ctx.currentTime = 47.58; source.onended?.(new Event('ended'));
    expect(story.view().shot).toBe(4); expect(story.view().phase).toBe('play'); // ended never advances story.
    while (story.view().phase === 'play') step();
    expect(now).toBe(48080); expect(audio.status().active).toBe(0);
    landed = true; story.resumeFruit(); audio.sync();
    expect(story.audioCursor()?.shot).toBe('06'); expect(ctx.sources).toHaveLength(2);
    expect(audio.status().active).toBe(1);
    audio.dispose(); story.dispose();
  });

  it.each([false, true])('#216 slow/failed decode never stops the opening; failure=%s can be switched off', async failure => {
    const ctx = new Context(); const m = manifest(); const requests: string[] = [];
    let resolve!: (data: ArrayBuffer) => void; let reject!: (e: Error) => void;
    const pending = new Promise<ArrayBuffer>((a, b) => { resolve = a; reject = b; });
    const h = await mount({ config: config(), prologueSeen: false, audio: { manifest: m, deps: {
      createContext: () => ctx, load: url => { requests.push(url); return pending; },
    } } });
    const before = h.game.exportSave();
    expect(h.root.querySelector('[data-prologue-start]')).toBeNull();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    h.click('[data-action=prologue-sound-settings]');
    const target = h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]')!;
    (h.app as unknown as { onClick(e: MouseEvent): void }).onClick({ target, isTrusted: true } as unknown as MouseEvent);
    expect(ctx.resumes).toBe(1);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    await settle(); h.tick(600); ctx.currentTime = 0.6;
    if (failure) reject(new Error('music unavailable')); else resolve(new ArrayBuffer(1));
    await settle();
    expect(requests).toEqual([m.assets[0]!.url]);
    expect(h.text()).toContain('选择背景音乐');
    expect(h.text()).not.toContain('本地原声候选'); expect(h.text()).not.toContain('待对时');
    if (failure) {
      expect(ctx.sources).toHaveLength(0); expect(h.text()).toContain('背景音乐暂不可用，字幕照常');
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
      h.click('[data-testid=prologue-music-off]');
      expect(createPrefs(h.storage, false).get().music).toBe('off');
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    } else {
      expect(ctx.sources.length).toBeGreaterThan(0);
      expect(ctx.sources[0]!.starts[0]![1]).toBeCloseTo(0.6);
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
      h.click('[data-action=prologue-toggle]'); h.tick(1000); ctx.currentTime = 1.6;
      h.click('[data-action=prologue-toggle]');
      h.click('[data-action=prologue-audio-mute]');
      h.tick(300); ctx.currentTime = 1.9; h.click('[data-action=prologue-audio-mute]');
    }
    h.click('[data-action=prologue-skip]'); expect(h.root.querySelector('[data-testid=prologue]')).toBeNull(); expect(h.app.ui.page).toBe('scene');
    expect(h.game.exportSave()).toEqual(before); h.game.close();
  });

  it.each([
    { name: 'default', prefs: {}, loads: true, gain: 1 },
    { name: 'off', prefs: { music: 'off' as const }, loads: false, gain: 1 },
    { name: 'muted', prefs: { muted: true }, loads: false, gain: 1 },
    { name: 'zero volume', prefs: { volume: 0 }, loads: true, gain: 0 },
  ])('real06 automatically honors $name without changing the committed fact', async ({ prefs, loads, gain }) => {
    const ctx = new Context(); const requests: string[] = []; const storage = new MemoryStorage();
    const state = completed118().s();
    // Isolate the explicit repair-story entry, not an initial legacy auto-presentation plus a replay.
    createPrefs(storage, false).set({ ...prefs, opening: { session: state.sessionId, skipped: true, fruitRef: null } });
    const h = await mount({ config: config(), storage, state, audio: { manifest: manifest(), deps: {
      createContext: () => ctx, load: async url => { requests.push(url); return new ArrayBuffer(1); },
    } } });
    await settle(); h.runTimers(); openMachine(h);
    h.root.querySelector<HTMLDetailsElement>('.m35-details')!.open = true;
    h.click('[data-action=machine-calibration]');
    const before = h.game.exportSave();
    h.click('[data-action=repair-story]'); await settle();
    expect(h.text('#prologue-title')).toBe('真水果');
    expect(requests).toEqual(loads ? [manifest().assets[0]!.url] : []);
    expect(ctx.sources).toHaveLength(loads ? 1 : 0);
    if (loads && gain === 0) expect(ctx.gains[0]!.gain.value).toBe(0);
    expect(h.game.exportSave()).toEqual(before);
    expect(renderPrologueSound({ status: null, error: null, notice: null, candidate: true })).toContain('本地原声候选');
    h.game.close();
  });
});
