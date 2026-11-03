import { openingMusicManifest } from '../src/ui/opening-candidate';
// @vitest-environment happy-dom
// Real App/Game/StoryPlayer + fake audio nodes. isTrusted is supplied to the handler explicitly;
// this checks synchronous call order, NOT native browser activation or audible PCM.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrefs } from '../src/app/prefs';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { PrologueAudio, NO_FACTS, validateAudioManifest } from '../src/ui/prologue-audio';
import type { AudioFacts, BufferLike, ContextLike } from '../src/ui/prologue-audio';
import { TECHNICAL_AUDIO } from '../src/ui/prologue-audio-fixture';
import { StoryPlayer, lineMs } from '../src/ui/prologue-player';
import { completed118, ready118 } from './first-repair-helpers';
import { mount as mountApp, setHidden } from './t6-helpers';
import type { MountOptions } from './t6-helpers';
import type { Harness } from './t6-helpers';
import { settle } from './t5-helpers';
import { historicalInitialState, sampleConfig, SEED } from './helpers';
import { localDate } from '../src/app/local-date';

class Param {
  value = 1;
  setValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime(v: number) { this.value = v; }
  cancelScheduledValues() {}
}
class Gain {
  gain = new Param();
  connect() {}
  disconnect() {}
}
class Source {
  buffer: BufferLike | null = null;
  loop = false; loopStart = 0; loopEnd = 0;
  onended: ((ev: Event) => unknown) | null = null;
  startAt: number | null = null;
  offset = 0;
  stopped: number[] = [];
  disconnected = false;
  connect() {}
  disconnect() { this.disconnected = true; }
  start(at: number, offset = 0) { this.startAt = at; this.offset = offset; }
  stop(at = 0) { this.stopped.push(at); }
}
class AudioContextFake implements ContextLike {
  currentTime = 0;
  state = 'suspended';
  destination = {};
  onstatechange: ((ev: Event) => unknown) | null = null;
  sources: Source[] = [];
  allow = true;
  decodeFails = false;
  closed = false;
  async resume() { if (this.allow) this.state = 'running'; }
  async close() {
    this.closed = true; this.state = 'closed';
    for (const s of this.sources) s.onended?.(new Event('ended'));
  }
  createGain() { return new Gain(); }
  createBufferSource() { const s = new Source(); this.sources.push(s); return s; }
  async decodeAudioData(data: ArrayBuffer) {
    if (this.decodeFails) throw new Error('bad fixture');
    return { duration: new Uint8Array(data)[0]! };
  }
}
function sound() {
  const ctx = new AudioContextFake();
  const calls: string[] = [];
  const deps = {
    createContext: () => { calls.push('context'); return ctx; },
    load: async (url: string) => { calls.push('load'); return Uint8Array.of(url.includes('bed') ? 2 : 1).buffer; },
    wait: () => new Promise<void>(() => {}),
  };
  return { ctx, calls, audio: { manifest: TECHNICAL_AUDIO, deps } };
}
type Internals = { audio: PrologueAudio | null; story: StoryPlayer | null; audioFacts(): AudioFacts; onClick(e: MouseEvent): void; onKey(e: KeyboardEvent): void };
const internals = (h: Harness) => h.app as unknown as Internals;
function input(h: Harness, key?: string, trusted = true) {
  const target = h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]')!;
  if (key) internals(h).onKey({ target, key, isTrusted: trusted, repeat: false, preventDefault() {} } as unknown as KeyboardEvent);
  else internals(h).onClick({ target, isTrusted: trusted } as unknown as MouseEvent);
}
function value(h: Harness, selector: string, next: string) {
  const el = h.root.querySelector<HTMLInputElement>(selector)!;
  el.value = next; el.dispatchEvent(new Event('change', { bubbles: true }));
}
afterEach(() => { setHidden(false); vi.restoreAllMocks(); });

// 技术夹具只由本测试显式注入；首次需先开始。翻镜生命周期在回看入口验证。
async function mount(opts: MountOptions = {}) {
  const h = await mountApp({ ...opts, audio: opts.audio ?? sound().audio });
  h.root.querySelector<HTMLElement>('[data-action=prologue-sound-settings]')?.click();
  return h;
}

describe('#119 real audio consumer', () => {
  it('#148 a trusted click retries resume while the initial music autoplay attempt is pending', async () => {
    const rig = sound();
    let release!: () => void;
    const resume = vi.fn(() => {
      if (resume.mock.calls.length === 1) return new Promise<void>((resolve) => { release = resolve; });
      rig.ctx.state = 'running';
      return Promise.resolve();
    });
    rig.ctx.resume = resume;
    const h = await mountApp({ prologueSeen: false, audio: { ...rig.audio, manifest: openingMusicManifest('./music.mp3') } });
    expect(internals(h).audio?.status().state).toBe('unlocking');
    input(h);
    expect(resume).toHaveBeenCalledTimes(2);
    release();
    await settle();
    expect(internals(h).audio?.status().state).toBe('ready');
    expect(internals(h).audio!.status().active).toBeGreaterThan(0);
    expect(rig.calls.filter(call => call === 'context')).toHaveLength(1);
    h.app.dispose(); h.game.close();
  });

  it('#148 music-only opening creates its audio source during the animation and pauses with the story', async () => {
    const rig = sound();
    const h = await mountApp({ prologueSeen: false, audio: { ...rig.audio, manifest: openingMusicManifest('./music.mp3') } });
    await settle();
    expect(h.root.querySelector('[data-testid=prologue]')).not.toBeNull();
    expect(rig.calls).toContain('context');
    expect(rig.calls).toContain('load');
    expect(internals(h).audio?.status()).toMatchObject({ state: 'ready' });
    expect(internals(h).audio!.status().active).toBeGreaterThan(0);
    h.app.handle('prologue-toggle', '');
    expect(internals(h).audio!.status().active).toBe(0);
    h.app.dispose(); h.game.close();
  });

  it('validates the public manifest; supplied trusted click creates Context before any await/load; synthetic input does not unlock', async () => {
    expect(validateAudioManifest(TECHNICAL_AUDIO).ok).toBe(true);
    const s = sound(); const h = await mount({ prologueSeen: false, audio: s.audio });
    const before = h.game.exportSave();
    expect(internals(h).audio?.status()).toMatchObject({ state: 'locked', muted: false, volume: 70 });
    h.click('[data-action=prologue-audio-unlock]');
    h.app.handle('prologue-audio-unlock', ''); input(h, undefined, false);
    expect(s.calls).toEqual([]);
    input(h);
    expect(s.calls).toEqual(['context']);
    await settle();
    expect(s.calls).toEqual(['context', 'load', 'load']);
    expect(internals(h).audio?.status()).toMatchObject({ state: 'ready', loading: 0 });
    expect(s.ctx.sources.length).toBeGreaterThan(0);
    expect(h.text()).toContain('非正式配音');
    expect(h.game.exportSave()).toEqual(before);
    h.app.dispose(); h.game.close();
  });

  it.each(['Enter', ' '])('trusted keyboard handler %s unlocks synchronously and untrusted key stays locked', async key => {
    const s = sound(); const h = await mount({ prologueSeen: false, audio: s.audio });
    input(h, key, false); expect(s.calls).toEqual([]);
    input(h, key); expect(s.calls).toEqual(['context']);
    await settle(); expect(s.ctx.sources.length).toBeGreaterThan(0);
    h.app.dispose(); h.game.close();
  });

  it('live cursor, pause/resume offset, hidden/user pause, explicit take and new instance feed actual audio', async () => {
    const s = sound(); const h = await mount({ prologueSeen: false, audio: s.audio });
    const story = internals(h).story!; const first = story.audioCursor()!;
    input(h); await settle();
    h.tick(400); s.ctx.currentTime = 0.4;
    expect(story.audioCursor()?.t).toBe(400);
    h.click('[data-action=prologue-toggle]');
    h.tick(1000); s.ctx.currentTime = 1.4;
    expect(story.audioCursor()).toMatchObject({ t: 400, playing: false, take: first.take });
    h.click('[data-action=prologue-toggle]');
    expect(s.ctx.sources.some(x => x.startAt === 1.4 && x.offset === 0.4)).toBe(true);
    h.tick(100); s.ctx.currentTime = 1.5; setHidden(true);
    expect(story.audioCursor()).toMatchObject({ t: 500, playing: false });
    expect(internals(h).audio?.status().active).toBe(0);
    h.tick(2000); s.ctx.currentTime = 3.5; setHidden(false);
    expect(story.audioCursor()).toMatchObject({ t: 500, playing: true, take: first.take });
    h.click('[data-action=prologue-toggle]'); setHidden(true); setHidden(false);
    expect(story.audioCursor()?.playing).toBe(false);
    story.prev(); // 控制器游标代次；首次界面不暴露翻镜。
    expect(story.audioCursor()).toMatchObject({ shot: '01', t: 0, take: first.take + 1 });
    const audio = internals(h).audio!;
    h.click('[data-action=prologue-skip]');
    expect(story.audioCursor()).toBeNull(); expect(audio.status().state).toBe('disposed');
    expect(s.ctx.closed).toBe(true); expect(s.ctx.onstatechange).toBeNull();
    expect(s.ctx.sources.every(x => x.disconnected)).toBe(true);
    h.app.handle('nav', 'help'); h.click('[data-action=prologue-replay]');
    expect(internals(h).story!.audioCursor()!.instance).not.toBe(first.instance);
    expect(internals(h).audio!.status().state).toBe('locked');
    h.app.dispose(); h.game.close();
  });

  it('automatic lines/shots sync even while locked; keep take, then gate/end/closed cursor null', async () => {
    const h = await mount({ prologueSeen: false });
    const story = internals(h).story!; const take = story.audioCursor()!.take;
    const sync = vi.spyOn(internals(h).audio!, 'sync');
    h.tick(lineMs(0, 0)); h.queue.shift()!();
    expect(story.audioCursor()).toMatchObject({ shot: '01', t: lineMs(0, 0), take });
    h.tick(lineMs(0, 1)); h.queue.pop()!();
    expect(story.audioCursor()).toMatchObject({ shot: '02', t: 0, take });
    expect(sync).toHaveBeenCalled();
    // 逐条推进到停点，不把自动交接的淡出和撤层一起排空；到停点时游标已清空、音频仍可查。
    for (let i = 0; i < 500 && h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase') !== 'gate' && h.queue.length; i++) h.queue.shift()!();
    expect(story.audioCursor()).toBeNull();
    expect(internals(h).audio?.status().active).toBe(0);
    expect(story.view().phase).toBe('gate');
    h.app.dispose(); h.game.close();
  });

  it('committed real calibration + whole apple allows06; empty stock immediately retracts it without changing permanent completion', async () => {
    const s = sound(); const h = await mount({ state: completed118().s(), audio: s.audio });
    h.app.handle('repair-story', ''); input(h); await settle();
    expect(internals(h).audioFacts()).toMatchObject({ fruitLanded: true, fruit: 'apple', selfTasted: false });
    expect(internals(h).story?.audioCursor()?.shot).toBe('06');
    expect(internals(h).audio?.status().active).toBe(1);
    const refresh = vi.spyOn(internals(h).audio!, 'refreshFacts');
    h.game.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(refresh).toHaveBeenCalled();
    expect(internals(h).audioFacts()).toMatchObject({ fruitLanded: false, fruit: 'apple', selfTasted: false });
    expect(internals(h).story).toBeNull(); // #39自动06失去资格即撤层，便于保存恢复后重新呈现。
    expect(internals(h).audio?.status().active).toBe(0);
    h.app.dispose(); h.game.close();
  });

  it.each(['fail', 'unknown-before', 'unknown-after'] as const)('real pending/CompleteCalibration %s never publishes speculative audio fact', async fault => {
    const s = sound(); const h = await mount({ state: ready118().s(), audio: s.audio });
    h.game.dispatch({ type: 'StartCalibration' });
    const f = h.state().firstRepair;
    if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending') throw new Error('pending');
    expect(internals(h).audioFacts()).toEqual(NO_FACTS);
    h.app.handle('prologue-replay', '');
    for (let i = 0; i < 5; i++) h.click('[data-action=prologue-next]');
    h.click('[data-action=prologue-more]'); input(h); await settle();
    let broken = false;
    h.storage.onRead = (k, text) => {
      if (broken && (k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB)) throw new Error('readback unavailable');
      return text;
    };
    h.storage.onWrite = k => {
      if (k !== SAVE_KEYS.slotA && k !== SAVE_KEYS.slotB) return 'ok';
      broken = fault !== 'fail';
      return fault === 'unknown-before' ? 'throw' : fault === 'unknown-after' ? 'throw-after-write' : 'fail';
    };
    h.game.dispatch({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
    expect(['save-failed', 'verify']).toContain(h.game.status().mode);
    expect(internals(h).audioFacts()).toEqual(NO_FACTS);
    expect(internals(h).audio?.status().active).toBe(0);
    h.storage.onWrite = null; h.storage.onRead = null;
    if (fault === 'fail') h.game.retrySave(); else h.game.reconcile();
    await settle();
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(internals(h).audioFacts()).toMatchObject({ fruitLanded: true, fruit: 'apple', selfTasted: false });
    h.app.dispose(); h.game.close();
  });

  it('readonly completed state provides no success facts; 06/07/08 replay held and replay does not consume', async () => {
    const s = sound(); const h = await mount({ state: completed118().s(), locks: null, audio: s.audio });
    const before = h.game.exportSave();
    expect(internals(h).audioFacts()).toEqual(NO_FACTS);
    h.app.handle('nav', 'help'); h.click('[data-action=prologue-replay]');
    for (let i = 0; i < 5; i++) h.click('[data-action=prologue-next]');
    h.click('[data-action=prologue-more]'); input(h); await settle();
    expect(internals(h).audio?.status()).toMatchObject({ active: 0, held: ['technical-V06a'] });
    h.click('[data-action=prologue-next]');
    // 07 只是回看样例：画面可看，但 selfTasted 未成立，声音仍被事实门扣住。
    expect(internals(h).story?.audioCursor()?.shot).toBe('07');
    expect(internals(h).audio?.status().held).toHaveLength(2);
    expect(internals(h).audio?.status().active).toBe(0);
    expect(h.text()).toContain('故事样例'); expect(h.game.exportSave()).toEqual(before);
    h.app.dispose(); h.game.close();
  });

  it('legacy stock is not calibration; current writer loses all audio success facts during unrelated save failure', async () => {
    const config = sampleConfig();
    const old = historicalInitialState({ config, sessionId: 'audio-history', seed: SEED, createdOn: localDate() });
    old.inventory.fruits.apple = 20;
    const legacy = await mount({ state: old });
    expect(internals(legacy).audioFacts()).toMatchObject({ fruitLanded: false, fruit: null, selfTasted: false });
    legacy.app.dispose(); legacy.game.close();
    const s = sound(); const h = await mount({ state: completed118().s(), audio: s.audio });
    h.app.handle('repair-story', ''); input(h); await settle();
    h.storage.onWrite = k => k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB ? 'fail' : 'ok';
    h.game.dispatch({ type: 'InsertCoins', amountMinor: 100 });
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(h.game.status().mode).toBe('save-failed');
    expect(internals(h).audioFacts()).toEqual(NO_FACTS);
    expect(internals(h).story).toBeNull();
    expect(internals(h).audio?.status().active).toBe(0);
    h.storage.onWrite = null; h.game.retrySave();
    expect(internals(h).audioFacts().fruitLanded).toBe(true);
    h.app.dispose(); h.game.close();
  });

  it('late load uses current shot; muted/locked cross-shot sync retained; BFCache freezes and real unload disposes', async () => {
    const s = sound(); const pending: Array<() => void> = [];
    s.audio.deps.load = url => new Promise(resolve => { pending.push(() => resolve(Uint8Array.of(url.includes('bed') ? 2 : 1).buffer)); });
    const h = await mount({ prologueSeen: false, audio: s.audio });
    input(h); await settle();
    internals(h).story!.next(); h.tick(600); s.ctx.currentTime = 0.6;
    pending.forEach(f => f()); await settle();
    expect(internals(h).story?.audioCursor()).toMatchObject({ shot: '02', t: 600 });
    expect(s.ctx.sources.filter(x => x.loop).at(-1)?.offset).toBeCloseTo(0.6);
    h.click('[data-action=prologue-audio-mute]'); internals(h).story!.next();
    expect(internals(h).audio?.status().active).toBe(0);
    h.tick(200); s.ctx.currentTime = 0.8;
    h.click('[data-action=prologue-audio-mute]');
    expect(s.ctx.sources.filter(x => x.loop).at(-1)?.offset).toBeCloseTo(0.2);
    // happy-dom未实现PageTransitionEvent.persisted，显式模拟BFCache生命周期属性。
    const cached = new Event('pagehide'); Object.defineProperty(cached, 'persisted', { value: true });
    window.dispatchEvent(cached);
    expect(internals(h).story?.audioCursor()?.playing).toBe(false);
    expect(internals(h).audio?.status().active).toBe(0);
    expect(s.ctx.closed).toBe(false);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(internals(h).story?.audioCursor()?.playing).toBe(true);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    expect(s.ctx.closed).toBe(true); expect(internals(h).audio).toBeNull();
    h.game.close();
  });

  it.each(['range', 'mute'])('same-story prefs fail→ok preserves %s focus through synchronous patch and subsequent render', async control => {
    const s = sound(); const h = await mount({ prologueSeen: false, audio: s.audio });
    const story = internals(h).story;
    const range = h.root.querySelector<HTMLInputElement>('[data-testid=prologue-volume]')!;
    const mute = h.root.querySelector<HTMLButtonElement>('[data-action=prologue-audio-mute]')!;
    const focused = control === 'range' ? range : mute;
    focused.focus();
    const checkNodes = () => {
      expect(h.root.querySelector('[data-testid=prologue-volume]')).toBe(range);
      expect(h.root.querySelector('[data-action=prologue-audio-mute]')).toBe(mute);
      expect(range.isConnected).toBe(true); expect(mute.isConnected).toBe(true);
      expect(document.activeElement).toBe(focused);
      expect(internals(h).story).toBe(story);
    };
    // Observe immediately after synchronous onStatus→updateSound, before full render can refocus.
    const audio = internals(h).audio!;
    const original = audio.setPrefs.bind(audio);
    const patches = vi.spyOn(audio, 'setPrefs').mockImplementation(prefs => { original(prefs); checkNodes(); });
    const change = (n: number) => {
      if (control === 'range') value(h, '[data-testid=prologue-volume]', String(n));
      else mute.click();
      checkNodes(); h.app.render(); checkNodes();
    };
    h.storage.onWrite = k => k === SAVE_KEYS.settings ? 'fail' : 'ok';
    change(24);
    expect(h.text('[data-testid=prologue-audio-notice]')).toContain('仅本页有效');
    expect(audio.status()).toMatchObject(control === 'range' ? { volume: 24, muted: false } : { volume: 70, muted: true });
    expect(createPrefs(h.storage, false).get()).toMatchObject({ volume: 70, muted: false });
    h.storage.onWrite = null;
    change(25);
    expect(h.root.querySelector('[data-testid=prologue-audio-notice]')?.textContent ?? '').toBe('');
    expect(h.root.querySelector<HTMLElement>('[data-testid=prologue-audio-notice]')?.hidden).toBe(true);
    expect(createPrefs(h.storage, false).get()).toMatchObject(control === 'range' ? { volume: 25, muted: false } : { volume: 70, muted: false });
    change(26);
    const expected = control === 'range' ? { volume: 26, muted: false } : { volume: 70, muted: true };
    expect(audio.status()).toMatchObject(expected);
    expect(createPrefs(h.storage, false).get()).toMatchObject(expected);
    expect(range.value).toBe(String(expected.volume));
    expect(mute.getAttribute('aria-label')).toBe(expected.muted ? '取消静音' : '静音');
    expect(patches).toHaveBeenCalled();
    h.app.dispose(); h.game.close();
  });

  it('preference bridge retains defaults, persists separate keys, failure stays local and later write retains muted/volume', async () => {
    const s = sound(); const h = await mount({ prologueSeen: false, audio: s.audio });
    input(h); await settle();
    const before = h.game.exportSave();
    h.storage.onWrite = k => k === SAVE_KEYS.settings ? 'fail' : 'ok';
    h.click('[data-action=prologue-audio-mute]');
    value(h, '[data-testid=prologue-volume]', '24');
    expect(internals(h).audio?.status()).toMatchObject({ muted: true, volume: 24, active: 0 });
    expect(h.text('[data-testid=prologue-audio-notice]')).toContain('仅本页有效');
    expect(createPrefs(h.storage, false).get()).toMatchObject({ muted: false, volume: 70 });
    h.storage.onWrite = null;
    h.click('[data-action=prologue-skip]'); h.app.handle('nav', 'settings');
    h.click('[data-testid=pref-reduced]');
    expect(createPrefs(h.storage, false).get()).toMatchObject({ muted: true, volume: 24, reducedMotion: true });
    expect(h.game.exportSave()).toEqual(before);
    h.app.handle('nav', 'help'); h.click('[data-action=prologue-replay]');
    expect(internals(h).audio?.status()).toMatchObject({ state: 'locked', muted: true, volume: 24 });
    h.app.dispose(); h.game.close();
    const prefs = createPrefs(null, false); expect(prefs.set({ volume: 22 })).toBe(false); expect(prefs.get().volume).toBe(22);
  });

  it.each(['404', 'decode', 'blocked', 'manifest'] as const)('%s clearly reports failure while native story controls keep working', async failure => {
    const s = sound();
    if (failure === '404') s.audio.deps.load = async () => { throw new Error('http 404'); };
    if (failure === 'decode') s.ctx.decodeFails = true;
    if (failure === 'blocked') { s.ctx.allow = false; s.audio.deps.wait = async () => {}; }
    if (failure === 'manifest') s.audio.manifest = { ...TECHNICAL_AUDIO, assets: [{ id: 'bad', url: '//external.invalid/a.wav' }] };
    const h = await mount({ prologueSeen: false, audio: s.audio });
    if (failure !== 'manifest') { input(h); await settle(); }
    const status = h.text('[data-testid=prologue-audio-status]');
    expect(status).toContain('字幕照常');
    expect(status).toMatch(/失败|未允许|清单无效/);
    internals(h).story!.next(); expect(internals(h).story?.audioCursor()?.shot).toBe('02');
    h.click('[data-action=prologue-skip]'); expect(internals(h).story).toBeNull();
    h.app.dispose(); h.game.close();
  });

  it('dispose removes event/game listeners, invalidates queued callbacks, closes context and blocks late loads', async () => {
    const s = sound(); let resolve!: (b: ArrayBuffer) => void;
    s.audio.deps.load = () => new Promise(r => { resolve = r; });
    const unsub = vi.spyOn(document, 'removeEventListener');
    const h = await mount({ prologueSeen: false, audio: s.audio });
    input(h); await settle();
    const audio = internals(h).audio!;
    const story = internals(h).story!;
    h.app.dispose();
    expect(unsub.mock.calls.map(x => x[0])).toEqual(expect.arrayContaining(['keydown', 'visibilitychange']));
    expect(audio.status().state).toBe('disposed'); expect(story.audioCursor()).toBeNull();
    expect(s.ctx.closed).toBe(true); expect(s.ctx.onstatechange).toBeNull();
    resolve(Uint8Array.of(1).buffer); await settle(); h.runTimers(); setHidden(true); setHidden(false);
    expect(s.ctx.sources).toHaveLength(0);
    const before = h.game.exportSave();
    h.app.handle('prologue-replay', ''); h.app.handle('repair-box', '');
    expect(internals(h).story).toBeNull(); expect(h.game.exportSave()).toEqual(before);
    h.game.close();
  });
});
