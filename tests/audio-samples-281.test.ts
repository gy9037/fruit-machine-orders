// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { GameAudio } from '../src/ui/game-audio';
import type { AudioBufferLike, AudioGainLike, AudioOscillatorLike, AudioParamLike, AudioSourceLike, GameAudioContextLike, GameAudioDeps } from '../src/ui/game-audio';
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

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function rig(load: GameAudioDeps['load'] = async () => new ArrayBuffer(1)) {
  const ctx = new Context();
  const audio = new GameAudio([], { music: 'off', muted: false, volume: 100 }, {
    createContext: () => ctx, load, wait: () => new Promise(() => {}),
    sfxAssets: [{ id: 'coin', url: './coin.wav' }, { id: 'spin-tick', url: './spin.wav' }],
  });
  return { ctx, audio };
}
describe('#281 sampled machine effects', () => {
  it('one sample per hop; stop cancels the last sample and next spin starts fresh', async () => {
    const {ctx, audio} = rig(); await audio.unlock(); await flush();
    for(let i=0;i<100;i++) audio.playOnce(`tick:${i}`, 'tick');
    expect(ctx.sources).toHaveLength(100); expect(ctx.sources.every(s => !s.loop)).toBe(true);
    audio.sfx('stop'); expect(ctx.sources[99]!.stops).toEqual([0.015]);
    audio.sfx('tick'); expect(ctx.sources).toHaveLength(101); audio.dispose();
  });
  it('coin event dedupes; rapid coins replace rather than layer recordings', async () => {
    const {ctx, audio} = rig(); await audio.unlock(); await flush();
    expect(audio.playOnce('coin:1', 'coin')).toBe(true);
    expect(audio.playOnce('coin:1', 'coin')).toBe(false);
    for(let i=2;i<=20;i++) {ctx.currentTime+=.12;audio.playOnce(`coin:${i}`, 'coin');}
    expect(ctx.sources).toHaveLength(20);expect(ctx.oscs).toHaveLength(0);
    expect(ctx.sources.every(s=>!s.loop)).toBe(true);
    expect(ctx.sources.slice(0,-1).every(s=>s.stops.length===1)).toBe(true);
    audio.stopSfx();expect(ctx.sources[19]!.stops).toHaveLength(1);audio.dispose();
  });
  it.each(['mute','zero','hide','leave','blocked','dispose'] as const)('%s stops samples', async action => {
    const {ctx,audio}=rig(); await audio.unlock();await flush();audio.sfx('tick');audio.sfx('coin');
    if(action==='mute')audio.setPrefs({muted:true});
    if(action==='zero')audio.setPrefs({volume:0});
    if(action==='hide')audio.suspend('hidden');
    if(action==='leave')audio.stopSfx();
    if(action==='blocked'){ctx.state='suspended';ctx.onstatechange?.(new Event('statechange'));}
    if(action==='dispose')audio.dispose();
    expect(ctx.sources.every(s=>s.stops.length===1)).toBe(true);
    if(action!=='leave'){audio.sfx('tick');expect(ctx.sources).toHaveLength(2);}
    audio.dispose();
  });
  it('late loading after stop never replays the old event', async () => {
    let resolve!: (v:ArrayBuffer)=>void;const pending=new Promise<ArrayBuffer>(r=>{resolve=r;});
    const {ctx,audio}=rig(()=>pending);await audio.unlock();audio.sfx('tick');audio.sfx('coin');
    expect(ctx.oscs.length).toBeGreaterThan(0);audio.stopSfx();resolve(new ArrayBuffer(1));await flush();
    expect(ctx.sources).toHaveLength(0);
    audio.sfx('tick');expect(ctx.sources).toHaveLength(1);audio.dispose();
  });
  it('dispose during load never creates a source', async () => {
    let resolve!: (v:ArrayBuffer)=>void;const pending=new Promise<ArrayBuffer>(r=>{resolve=r;});
    const {ctx,audio}=rig(()=>pending);await audio.unlock();audio.dispose();
    resolve(new ArrayBuffer(1));await flush();audio.sfx('coin');expect(ctx.sources).toHaveLength(0);
  });
  it('missing or bad samples keep synthesis', async () => {
    const {ctx,audio}=rig(async()=>{throw new Error('404');});await audio.unlock();await flush();
    audio.sfx('coin');audio.sfx('tick');expect(ctx.sources).toHaveLength(0);expect(ctx.oscs).toHaveLength(3);audio.dispose();
  });
  it('rejected action does not play the coin sample', async () => {
    const {ctx,audio}=rig();await audio.unlock();await flush();audio.sfx('reject');
    expect(ctx.sources).toHaveLength(0);expect(ctx.oscs).toHaveLength(1);audio.dispose();
  });
});

it('#281 delayed browser unlock still preloads samples once', async () => {
  const ctx = new Context();ctx.allow=false;const loads:string[]=[];
  const audio=new GameAudio([], {music:'off',muted:false,volume:100}, {
    createContext:()=>ctx,wait:async()=>{},
    load:async url=>{loads.push(url);return new ArrayBuffer(1);},
    sfxAssets:[{id:'coin',url:'./coin.wav'},{id:'spin-tick',url:'./spin.wav'}],
  });
  await audio.unlock();expect(audio.status().state).toBe('blocked');expect(loads).toHaveLength(0);
  ctx.state='running';ctx.onstatechange?.(new Event('statechange'));await flush();
  expect(audio.status().state).toBe('ready');expect(loads).toHaveLength(2);
  await audio.unlock();await flush();expect(loads).toHaveLength(2);
  audio.sfx('coin');audio.sfx('tick');expect(ctx.sources).toHaveLength(2);audio.dispose();
});

it('#287 each visible icon hop has one non-looping sampled tick', async () => {
  const {ctx,audio}=rig();await audio.unlock();await flush();
  for(let i=0;i<3;i++) {ctx.currentTime+=.24; audio.playOnce(`hop:${i}`,'tick');audio.playOnce(`hop:${i}`,'tick');}
  expect(ctx.sources).toHaveLength(3);
  expect(ctx.sources.every(s=>!s.loop)).toBe(true);
  audio.stopSfx();audio.dispose();
});
