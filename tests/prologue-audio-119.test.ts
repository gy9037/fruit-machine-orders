// #119 A 段：序章音频清单契约与播放器排程。本文件全部为假音频节点测试（现场生成确定性 PCM WAV，假 AudioContext 只解析
// WAV 头取时长），证明排程、取消、门控与失败回退逻辑；真实浏览器播放另由本地 QA 页验证，二者分列，不互相替代。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  NO_FACTS,
  PrologueAudio,
  VO_TAIL,
  audioStatusText,
  storyCursorMs,
  timingIssues,
  validateAudioManifest,
  voWindow,
} from '../src/ui/prologue-audio';
import type { AudioCue, AudioCursor, AudioFacts, AudioManifest, AudioPrefs, ContextLike } from '../src/ui/prologue-audio';
import { StoryPlayer, lineMs } from '../src/ui/prologue-player';
import { PROLOGUE_SHOTS } from '../src/ui/views/prologue';

// —— 确定性 PCM：16-bit mono 正弦，8 kHz 足够测时长 ——
function wav(seconds: number, freq = 440, rate = 8000): ArrayBuffer {
  const n = Math.round(seconds * rate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 8000), true);
  return buf;
}

function parseWav(buf: ArrayBuffer): number {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(36) !== 'data') throw new Error('bad wav');
  return v.getUint32(40, true) / v.getUint32(28, true);
}

// —— 假节点 ——
/** AudioParam 自动化：按事件时间求值（setValueAtTime 阶跃、linearRamp 自上一事件线性插值），cancel 删除该时刻及之后的事件。 */
class FakeParam {
  private base = 1;
  private events: Array<{ kind: 'set' | 'ramp'; v: number; t: number }> = [];
  log: Array<[string, number, number]> = [];
  constructor(private readonly now: () => number) {}
  get value(): number {
    return this.valueAt(this.now());
  }
  set value(v: number) {
    this.base = v;
  }
  setValueAtTime(v: number, t: number) {
    this.log.push(['set', v, t]);
    this.add({ kind: 'set', v, t });
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.log.push(['ramp', v, t]);
    this.add({ kind: 'ramp', v, t });
  }
  cancelScheduledValues(t: number) {
    this.log.push(['cancel', 0, t]);
    this.events = this.events.filter((e) => e.t < t);
  }
  valueAt(t: number): number {
    let v = this.base;
    let vt = 0;
    for (const e of this.events) {
      if (e.t <= t) {
        v = e.v;
        vt = e.t;
      } else return e.kind === 'ramp' && e.t > vt ? v + ((e.v - v) * (t - vt)) / (e.t - vt) : v;
    }
    return v;
  }
  private add(e: { kind: 'set' | 'ramp'; v: number; t: number }) {
    const i = this.events.findIndex((x) => x.t > e.t);
    if (i < 0) this.events.push(e);
    else this.events.splice(i, 0, e);
  }
}
class FakeGain {
  readonly gain: FakeParam;
  constructor(now: () => number) {
    this.gain = new FakeParam(now);
  }
  connect(_d: never) {}
  disconnect() {}
}
interface FakeBuffer {
  duration: number;
  asset: string;
}
class FakeSource {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  onended: ((ev: Event) => unknown) | null = null;
  started: { when: number; offset: number } | null = null;
  stops: number[] = [];
  disconnected = false;
  out: FakeGain | null = null;
  /** 有效止点：到期（停止或播完）后节点不可逆，再调 stop 只记日志、不复活（Web Audio 语义）。 */
  private stopAt = Infinity;
  endedFired = false;
  constructor(private readonly now: () => number) {}
  connect(d: never) {
    this.out = d as unknown as FakeGain;
  }
  disconnect() {
    this.disconnected = true;
  }
  start(when: number, offset = 0) {
    this.started = { when, offset };
  }
  stop(when = 0) {
    this.stops.push(when);
    if (this.started !== null && this.now() >= this.endAt()) return;
    this.stopAt = when;
  }
  /** 实际停止时刻：多次 stop 以最后一次为准（Web Audio 规范），非循环源另在资源播完时自然结束。 */
  endAt(): number {
    const stop = this.stopAt;
    if (this.started === null || this.loop || this.buffer === null) return stop;
    return Math.min(stop, this.started.when + this.buffer.duration - this.started.offset);
  }
  /** 防点击淡出（≤50 ms）之后仍会发声：已排且未在该时刻之前停止或播完。 */
  liveAt(now: number): boolean {
    return this.started !== null && !this.disconnected && this.endAt() > now + 0.05;
  }
  /** now 时刻实际在出声（已开始、未结束）。 */
  soundingAt(now: number): boolean {
    return this.started !== null && !this.disconnected && this.started.when <= now && now < this.endAt();
  }
  /** now 时刻的资源内位置（秒；循环源按循环区间取模）。 */
  positionAt(now: number): number {
    const p = this.started!.offset + (now - this.started!.when);
    if (!this.loop) return p;
    const span = this.loopEnd - this.loopStart;
    return p < this.loopEnd ? p : this.loopStart + ((p - this.loopStart) % span);
  }
}
class FakeCtx {
  currentTime = 0;
  state = 'suspended';
  readonly destination = {};
  onstatechange: ((ev: Event) => unknown) | null = null;
  allow = true;
  closed = false;
  readonly sources: FakeSource[] = [];
  constructor(private readonly names: Map<ArrayBuffer, string>) {}
  async resume() {
    if (this.allow) this.state = 'running';
  }
  async close() {
    this.closed = true;
    this.state = 'closed';
  }
  createGain() {
    return new FakeGain(() => this.currentTime);
  }
  createBufferSource() {
    const s = new FakeSource(() => this.currentTime);
    this.sources.push(s);
    return s;
  }
  async decodeAudioData(data: ArrayBuffer): Promise<FakeBuffer> {
    return { duration: parseWav(data), asset: this.names.get(data) ?? '?' };
  }
  /** 系统挂起／恢复。 */
  setState(s: string) {
    this.state = s;
    this.onstatechange?.(new Event('statechange'));
  }
}

// 编译期：真实 AudioContext 结构上满足 ContextLike（不执行）。
export const realContextFits = (c: AudioContext): ContextLike => c;

const vo = (id: string, shot: string, line: string, start: number, end: number, extra: Partial<AudioCue> = {}): AudioCue => ({
  id,
  shot,
  asset: `a-${line.toLowerCase()}`,
  layer: 'vo',
  start,
  end,
  line,
  ...extra,
});

/** 公开合成夹具清单：01 全四层、06／07／08 门控、03 一条超窗候选。 */
function fixture(): { manifest: AudioManifest; files: Record<string, ArrayBuffer> } {
  const files: Record<string, ArrayBuffer> = {
    'fx/amb.wav': wav(3, 110),
    'fx/sign.wav': wav(0.2, 900),
    'fx/v01a.wav': wav(3.6, 330),
    'fx/v01b.wav': wav(3.8, 350),
    'fx/mus.wav': wav(9, 220),
    'fx/drop.wav': wav(0.5, 700),
    'fx/v06a.wav': wav(1.3, 400),
    'fx/v07a.wav': wav(3.5, 420),
    'fx/peel.wav': wav(0.4, 1200),
    'fx/v08a.wav': wav(3.2, 300),
    'fx/v03b.wav': wav(4.95, 360),
    'fx/v02a.wav': wav(3.5, 310),
  };
  const manifest: AudioManifest = {
    version: 'fixture-119-1',
    status: 'fixture',
    assets: [
      { id: 'a-amb', url: 'fx/amb.wav' },
      { id: 'a-sign', url: 'fx/sign.wav' },
      { id: 'a-v01a', url: 'fx/v01a.wav' },
      { id: 'a-v01b', url: 'fx/v01b.wav' },
      { id: 'a-mus', url: 'fx/mus.wav' },
      { id: 'a-drop', url: 'fx/drop.wav' },
      { id: 'a-v06a', url: 'fx/v06a.wav' },
      { id: 'a-v07a', url: 'fx/v07a.wav' },
      { id: 'a-peel', url: 'fx/peel.wav' },
      { id: 'a-v08a', url: 'fx/v08a.wav' },
      { id: 'a-v03b', url: 'fx/v03b.wav' },
      { id: 'a-v02a', url: 'fx/v02a.wav' },
    ],
    cues: [
      { id: 'C01-A', shot: '01', asset: 'a-amb', layer: 'amb', start: 0, end: 9, loop: true, fadeIn: 0.4 },
      { id: 'C01-F', shot: '01', asset: 'a-sign', layer: 'sfx', start: 0.05, end: 0.25, motion: true },
      vo('C01-Va', '01', 'V01a', 0.3, 4.1, { speaker: '旁白' }),
      vo('C01-Vb', '01', 'V01b', 4.7, 8.6),
      { id: 'C01-M', shot: '01', asset: 'a-mus', layer: 'mus', start: 0.5, end: 9, fadeIn: 0.5 },
      { id: 'C02-A', shot: '02', asset: 'a-amb', layer: 'amb', start: 0, end: 8, loop: true },
      vo('C02-Va', '02', 'V02a', 0.15, 3.75),
      vo('C03-Vb', '03', 'V03b', 4.65, 8.65),
      { id: 'C06-A', shot: '06', asset: 'a-amb', layer: 'amb', start: 0, end: 8, loop: true },
      { id: 'C06-F', shot: '06', asset: 'a-drop', layer: 'sfx', start: 1, end: 1.55, requires: ['fruitLanded'], fruit: 'apple' },
      vo('C06-V', '06', 'V06a', 2.2, 3.6, { requires: ['fruitLanded'] }),
      vo('C07-Va', '07', 'V07a', 0.2, 4.2, { requires: ['selfTasted'], fruit: 'orange' }),
      { id: 'C07-F1', shot: '07', asset: 'a-peel', layer: 'sfx', start: 0.7, end: 1.2, requires: ['selfTasted'], fruit: 'orange' },
      vo('C08-Va', '08', 'V08a', 0.2, 3.55, { requires: ['selfTasted', 'visitOpen'] }),
    ],
  };
  return { manifest, files };
}

const PREFS: AudioPrefs = { muted: false, volume: 70, reducedMotion: false };

function rig(opts: { prefs?: Partial<AudioPrefs>; facts?: Partial<AudioFacts>; files?: Record<string, ArrayBuffer | null>; manifest?: AudioManifest } = {}) {
  const fx = fixture();
  const manifest = opts.manifest ?? fx.manifest;
  const files: Record<string, ArrayBuffer | null> = { ...fx.files, ...(opts.files ?? {}) };
  const names = new Map<ArrayBuffer, string>();
  for (const a of manifest.assets) {
    const f = files[a.url];
    if (f) names.set(f, a.id);
  }
  let facts: AudioFacts = { ...NO_FACTS, ...(opts.facts ?? {}) };
  const ctxs: FakeCtx[] = [];
  let creates = 0;
  let unavailable = false;
  let allow = true;
  const loads: string[] = [];
  const gates: Array<() => void> = [];
  let holdLoads = false;
  const statuses: string[] = [];
  let cur: AudioCursor | null = null;
  const audio = new PrologueAudio(manifest, { ...PREFS, ...(opts.prefs ?? {}) }, {
    createContext: () => {
      creates++;
      if (unavailable) throw new Error('none');
      const c = new FakeCtx(names);
      c.allow = allow;
      ctxs.push(c);
      return c;
    },
    load: async (url) => {
      loads.push(url);
      if (holdLoads) await new Promise<void>((r) => gates.push(r));
      const f = files[url];
      if (f === undefined) throw new Error('http 404');
      if (f === null) return new ArrayBuffer(8);
      return f;
    },
    cursor: () => cur,
    facts: () => facts,
    onStatus: (s) => statuses.push(s.state),
    wait: () => Promise.resolve(),
  });
  const ctx = () => ctxs[ctxs.length - 1]!;
  return {
    audio,
    ctx,
    loads,
    statuses,
    creates: () => creates,
    setUnavailable: (v: boolean) => (unavailable = v),
    setAllow: (v: boolean) => (allow = v),
    hold: (v: boolean) => (holdLoads = v),
    release: () => gates.splice(0).forEach((r) => r()),
    setFacts: (f: Partial<AudioFacts>) => (facts = { ...facts, ...f }),
    /** 只移动游标、不通知（模拟调用方只在演出变化时 sync）。 */
    move: (c: AudioCursor | null) => (cur = c),
    /** 移动游标并通知。 */
    go: (c: AudioCursor | null) => {
      cur = c;
      audio.sync();
    },
    advance: (sec: number) => (ctx().currentTime += sec),
    /** 派发已到期节点的 ended 回调（真实浏览器里异步到达，测试分别覆盖已回调与未回调）。 */
    endDue: () => {
      for (const s of ctx().sources)
        if (!s.endedFired && s.started !== null && s.endAt() <= ctx().currentTime) {
          s.endedFired = true;
          s.onended?.(new Event('ended'));
        }
    },
    /** now 时刻会发声的音源对应资源 ID 与排程。 */
    live: () =>
      ctx()
        .sources.filter((s) => s.liveAt(ctx().currentTime))
        .map((s) => ({ asset: s.buffer!.asset, when: s.started!.when, offset: s.started!.offset })),
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const at = (shot: string, t: number, playing = true, instance = 1, take = 1) => ({ instance, take, shot, t, playing });
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe('清单契约', () => {
  it('公开夹具清单通过；台词 ID 与字幕、窗口一致', () => {
    const r = validateAudioManifest(fixture().manifest);
    expect(r).toEqual({ ok: true, manifest: fixture().manifest });
    expect(voWindow('01', 'V01a')).toEqual({ start: 0, end: 4.3 });
    expect(voWindow('05', 'V05b')).toEqual({ start: 5, end: 9.8 });
    expect(voWindow('01', 'V09a')).toBeNull();
  });

  it.each<[string, (m: AudioManifest) => unknown]>([
    ['Cue ID 重复', (m) => ({ ...m, cues: [...m.cues, m.cues[0]] })],
    ['未登记资源', (m) => ({ ...m, cues: [{ ...m.cues[0]!, asset: 'nope' }] })],
    ['本地相对地址', (m) => ({ ...m, assets: [{ id: 'x', url: 'https://cdn.example/x.wav' }] })],
    ['本地相对地址', (m) => ({ ...m, assets: [{ id: 'x', url: '//cdn/x.wav' }] })],
    ['VO 须对应本镜字幕', (m) => ({ ...m, cues: [vo('X', '01', 'V02a', 0.3, 3)] })],
    ['越过下一字幕', (m) => ({ ...m, cues: [vo('X', '01', 'V01a', 0.3, 4.4)] })],
    ['早于字幕', (m) => ({ ...m, cues: [vo('X', '06', 'V06a', 1.5, 3, { requires: ['fruitLanded'] })] })],
    ['须带事实门 fruitLanded', (m) => ({ ...m, cues: [vo('X', '06', 'V06a', 2.2, 3.6)] })],
    ['须带事实门 selfTasted', (m) => ({ ...m, cues: [{ id: 'X', shot: '07', asset: 'a-peel', layer: 'sfx', start: 0.7, end: 1.2 }] })],
    ['须带事实门 visitOpen', (m) => ({ ...m, cues: [vo('X', '08', 'V08a', 0.2, 3.5, { requires: ['selfTasted'] })] })],
    ['台词重叠', (m) => ({ ...m, cues: [vo('X', '01', 'V01a', 0.3, 4.1), vo('Y', '01', 'V01a', 1, 3)] })],
    ['只有环境与音乐可循环', (m) => ({ ...m, cues: [vo('X', '01', 'V01a', 0.3, 4.1, { loop: true })] })],
    ['非 VO 不能绑定台词', (m) => ({ ...m, cues: [{ id: 'X', shot: '01', asset: 'a-amb', layer: 'amb', start: 0, end: 9, line: 'V01a' }] })],
    ['说话人与字幕不一致', (m) => ({ ...m, cues: [vo('X', '04', 'V04a', 0.5, 3.4, { speaker: '阿荣' })] })],
    ['起止须满足', (m) => ({ ...m, cues: [{ id: 'X', shot: '02', asset: 'a-amb', layer: 'amb', start: 0, end: 8.5 }] })],
    ['镜号无效', (m) => ({ ...m, cues: [{ ...m.cues[0]!, shot: '10' }] })],
    ['status', (m) => ({ ...m, status: 'approved' })],
  ])('拒绝：%s', (msg, mutate) => {
    const r = validateAudioManifest(mutate(fixture().manifest));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toContain(msg);
  });

  it('解码后超窗的台词列入对时问题（如 03 候选 4.95 秒 > 4.0 秒窗），不能标为已对时', () => {
    const { manifest } = fixture();
    const issues = timingIssues(manifest, new Map([['a-v03b', 4.95], ['a-v01a', 3.6], ['a-amb', 3]]));
    expect(issues).toEqual([{ cue: 'C03-Vb', line: 'V03b', length: 4.95, window: 4.0 }]);
  });

  it('镜内游标沿 StoryPlayer 句段时长单调累加', () => {
    expect(storyCursorMs(0, 0, 1200)).toBe(1200);
    expect(storyCursorMs(0, 1, 300)).toBe(lineMs(0, 0) + 300);
    const s7 = PROLOGUE_SHOTS[7]!;
    expect(storyCursorMs(7, s7.captions.length - 1, 0)).toBe(s7.captions.slice(0, -1).reduce((n, _, i) => n + lineMs(7, i), 0));
  });
});

describe('解锁与失败回退（假节点）', () => {
  it('未开声前不创建 AudioContext、不加载、不发声；演出照常', () => {
    const r = rig();
    r.go(at('01', 0));
    r.go(at('01', 2000));
    expect(r.creates()).toBe(0);
    expect(r.loads).toEqual([]);
    expect(r.audio.status().state).toBe('locked');
    expect(audioStatusText(r.audio.status())).toBe('声音未开启，字幕照常');
  });

  it('手势开声后加载解码并按镜内时间排程：未来 Cue 在 now+start，床从相位进入', async () => {
    const r = rig();
    r.go(at('01', 0));
    await r.audio.unlock();
    await flush();
    expect(r.audio.status().state).toBe('ready');
    expect(r.audio.status().loading).toBe(0);
    // 解锁后资源才到：按中途进入补排（此时音频时钟仍为 0，游标仍在 0）。
    const live = r.live();
    expect(live.map((l) => l.asset).sort()).toEqual(['a-amb', 'a-mus', 'a-sign', 'a-v01a', 'a-v01b']);
    expect(live.find((l) => l.asset === 'a-v01b')!.when).toBeCloseTo(4.7);
    // 夹具含一条故意超窗的 03 候选：对时问题全局可见，不显示成“声音已开启”。
    expect(audioStatusText(r.audio.status())).toBe('有 1 段声音超出字幕窗口，已阻止，字幕照常（测试合成音）');
  });

  it('开声时现读游标：演出已走到 2.9 秒而调用方未再 sync，也不从镜头开头补响', async () => {
    const r = rig();
    r.go(at('01', 0));
    r.move(at('01', 2900));
    await r.audio.unlock();
    await flush();
    const live = r.live();
    expect(live.some((l) => l.asset === 'a-sign' || l.asset === 'a-v01a')).toBe(false);
    expect(close(live.find((l) => l.asset === 'a-v01b')!.when, 1.8)).toBe(true);
    expect(close(live.find((l) => l.asset === 'a-amb')!.offset, 2.9 % 3)).toBe(true);
  });

  it('浏览器拒绝：状态 blocked、可再试；不影响游标', async () => {
    const r = rig();
    r.setAllow(false);
    r.go(at('01', 0));
    const s = await r.audio.unlock();
    expect(s.state).toBe('blocked');
    expect(r.loads).toEqual([]);
    expect(audioStatusText(s)).toContain('字幕照常');
    r.ctx().allow = true;
    expect((await r.audio.unlock()).state).toBe('ready');
    expect(r.creates()).toBe(1);
  });

  it('超时后浏览器才放行：状态变 running 时自动接上', async () => {
    const r = rig();
    r.setAllow(false);
    r.go(at('01', 0));
    await r.audio.unlock();
    r.ctx().setState('running');
    await flush();
    expect(r.audio.status().state).toBe('ready');
    expect(r.live().length).toBeGreaterThan(0);
  });

  it('无 Web Audio：unavailable，字幕照常', async () => {
    const r = rig();
    r.setUnavailable(true);
    expect((await r.audio.unlock()).state).toBe('unavailable');
    expect(audioStatusText(r.audio.status())).toBe('此浏览器无法播放声音，字幕照常');
  });

  it('404 与解码失败各自记原因，其余照常播放；重试开声只重载失败项', async () => {
    const fx = fixture();
    const r = rig({ files: { 'fx/v01a.wav': undefined as unknown as ArrayBuffer, 'fx/mus.wav': null } });
    r.go(at('01', 0));
    await r.audio.unlock();
    await flush();
    const s = r.audio.status();
    expect(s.failed).toEqual({ 'a-v01a': '加载失败：http 404', 'a-mus': '解码失败' });
    expect(r.live().map((l) => l.asset).sort()).toEqual(['a-amb', 'a-sign', 'a-v01b']);
    expect(audioStatusText(s)).toBe('有 2 段声音加载失败、1 段超出字幕窗口，已跳过，字幕照常（测试合成音）');
    const before = r.loads.length;
    await r.audio.unlock();
    await flush();
    expect(r.loads.slice(before).sort()).toEqual(['fx/mus.wav', 'fx/v01a.wav']);
    expect(fx.manifest.assets.length).toBe(12);
  });

  it('系统中途挂起：停声并标受阻', async () => {
    const r = rig();
    r.go(at('01', 0));
    await r.audio.unlock();
    await flush();
    r.ctx().setState('suspended');
    expect(r.audio.status().state).toBe('blocked');
    expect(r.live()).toEqual([]);
    expect(r.audio.status().active).toBe(0);
  });
});

/** 已解锁、资源齐全、停在给定游标的播放器。 */
async function ready(cursor = at('01', 0), opts: Parameters<typeof rig>[0] = {}) {
  const r = rig(opts);
  await r.audio.unlock();
  await flush();
  r.go(cursor);
  return r;
}

describe('暂停、续播、切镜与销毁（假节点）', () => {
  it('同位置重复 sync 不重排', async () => {
    const r = await ready();
    const n = r.ctx().sources.length;
    r.advance(1);
    r.go(at('01', 1000));
    r.go(at('01', 1100));
    expect(r.ctx().sources.length).toBe(n);
  });

  it('暂停：30 ms 内淡出全部音源并取消未来 Cue；续播从偏移接上半句，已响短声不重放', async () => {
    const r = await ready();
    r.advance(2);
    r.go(at('01', 2000, false));
    expect(r.live()).toEqual([]);
    for (const s of r.ctx().sources) expect(Math.min(...s.stops)).toBeLessThanOrEqual(2.03 + 1e-9);
    // 暂停期间时钟照走，续播以游标为准。
    r.advance(5);
    r.go(at('01', 2000));
    const live = r.live();
    const v = live.find((l) => l.asset === 'a-v01a')!;
    expect(close(v.offset, 1.7)).toBe(true);
    expect(close(v.when, 7)).toBe(true);
    expect(live.some((l) => l.asset === 'a-sign')).toBe(false);
    expect(close(live.find((l) => l.asset === 'a-amb')!.offset, 2 % 3)).toBe(true);
    expect(close(live.find((l) => l.asset === 'a-v01b')!.when, 7 + 2.7)).toBe(true);
  });

  it('中途开声（静音→开）不从半句开口、不补过去短声；床接相位，未来台词照排', async () => {
    const r = await ready(at('01', 0), { prefs: { muted: true } });
    expect(r.ctx().sources).toEqual([]);
    r.advance(1.5);
    r.go(at('01', 1500));
    r.audio.setPrefs({ muted: false });
    const live = r.live();
    expect(live.map((l) => l.asset).sort()).toEqual(['a-amb', 'a-mus', 'a-v01b']);
    expect(close(live.find((l) => l.asset === 'a-mus')!.offset, 1.0)).toBe(true);
    r.audio.setPrefs({ muted: true });
    expect(r.live()).toEqual([]);
  });

  it('取消静音同样现读游标：静音期间未 sync，下一句仍按真实位置排', async () => {
    const r = await ready(at('01', 0), { prefs: { muted: true } });
    r.advance(1.5);
    r.move(at('01', 1500));
    r.audio.setPrefs({ muted: false });
    expect(close(r.live().find((l) => l.asset === 'a-v01b')!.when, 1.5 + 3.2)).toBe(true);
  });

  it('音量走主总线，0—100 线性映射且钳位', async () => {
    const r = await ready();
    r.audio.setPrefs({ volume: 150 });
    expect(r.audio.status().volume).toBe(100);
    r.audio.setPrefs({ volume: 35 });
    expect(r.audio.status().volume).toBe(35);
    expect(r.live().length).toBeGreaterThan(0);
  });

  it('切镜：旧镜音源与未到点 Cue 全部取消，新镜从 t=0；回到旧镜是新到访，可重听', async () => {
    const r = await ready();
    r.advance(1);
    r.go(at('02', 0));
    expect(r.live().map((l) => l.asset).sort()).toEqual(['a-amb', 'a-v02a']);
    r.advance(1);
    r.go(at('01', 0));
    expect(r.live().some((l) => l.asset === 'a-v01a')).toBe(true);
    expect(r.live().some((l) => l.asset === 'a-v02a')).toBe(false);
  });

  it('停点／退出（null）停全部声音；同实例同镜再进入不复活旧排程', async () => {
    const r = await ready(at('05', 9000));
    r.go(null);
    expect(r.live()).toEqual([]);
    expect(r.audio.status().active).toBe(0);
  });

  it('ended 只释放节点：触发后不改游标、不推进、不调事实外的任何依赖', async () => {
    const r = await ready();
    const src = r.ctx().sources.find((s) => s.buffer?.asset === 'a-sign')!;
    const before = r.audio.status().active;
    src.onended?.(new Event('ended'));
    expect(src.disconnected).toBe(true);
    expect(r.audio.status().active).toBe(before - 1);
    // 再次进入同到访的同位置：已结束的短声不重放。
    r.go(at('01', 0, false));
    r.go(at('01', 0));
    expect(r.live().some((l) => l.asset === 'a-sign')).toBe(false);
  });

  it('换呈现实例（重看）同镜可从头重听', async () => {
    const r = await ready();
    r.advance(1);
    r.go(at('01', 1000));
    r.go(at('01', 0, true, 2));
    expect(r.live().some((l) => l.asset === 'a-sign')).toBe(true);
  });

  it('销毁：停声、关闭 Context；之后迟到的加载与 sync 均无效', async () => {
    const r = rig();
    r.hold(true);
    r.go(at('01', 0));
    await r.audio.unlock();
    r.audio.dispose();
    r.release();
    await flush();
    expect(r.ctx().closed).toBe(true);
    expect(r.ctx().sources).toEqual([]);
    r.go(at('01', 0));
    expect(r.ctx().sources).toEqual([]);
    expect(r.audio.status().state).toBe('disposed');
  });

  it('晚到资源：只接床与未来 Cue，正在说的台词不被打断，过时短声不补', async () => {
    const r = rig();
    r.hold(true);
    r.go(at('01', 0));
    await r.audio.unlock();
    expect(r.audio.status().loading).toBe(12);
    r.advance(1);
    r.go(at('01', 1000));
    r.release();
    await flush();
    const live = r.live();
    expect(live.some((l) => l.asset === 'a-sign')).toBe(false);
    expect(live.some((l) => l.asset === 'a-v01a')).toBe(false);
    expect(live.some((l) => l.asset === 'a-v01b')).toBe(true);
    expect(close(live.find((l) => l.asset === 'a-amb')!.offset, 1)).toBe(true);
  });
});

describe('事实门控（假节点）', () => {
  it('06 无已提交整果：不落果、不惊叹，只有环境床', async () => {
    const r = await ready(at('06', 0));
    expect(r.live().map((l) => l.asset)).toEqual(['a-amb']);
    expect(r.audio.status().held.sort()).toEqual(['C06-F', 'C06-V']);
  });

  it('06 已提交整果：落果与感叹按时；事实在落果之后才到时只补未来台词', async () => {
    const ok = await ready(at('06', 0), { facts: { fruitLanded: true, fruit: 'apple' } });
    expect(ok.live().map((l) => l.asset).sort()).toEqual(['a-amb', 'a-drop', 'a-v06a']);
    const late = await ready(at('06', 0));
    late.advance(1.6);
    late.go(at('06', 1600));
    late.setFacts({ fruitLanded: true, fruit: 'apple' });
    late.audio.refreshFacts();
    expect(late.live().map((l) => l.asset).sort()).toEqual(['a-amb', 'a-v06a']);
    expect(late.audio.status().held).toEqual([]);
  });

  it('07 未自食：不说“尝了一瓣”、无剥皮声；自食但果种无获批版本（苹果）时整段不播', async () => {
    const none = await ready(at('07', 0), { facts: { fruitLanded: true, fruit: 'orange' } });
    expect(none.live()).toEqual([]);
    const apple = await ready(at('07', 0), { facts: { fruitLanded: true, selfTasted: true, fruit: 'apple' } });
    expect(apple.live()).toEqual([]);
    expect(apple.audio.status().held.sort()).toEqual(['C07-F1', 'C07-Va']);
    const orange = await ready(at('07', 0), { facts: { selfTasted: true, fruit: 'orange' } });
    expect(orange.live().map((l) => l.asset).sort()).toEqual(['a-peel', 'a-v07a']);
  });

  it('08 需前序自食与当前来访两项事实', async () => {
    expect((await ready(at('08', 0), { facts: { selfTasted: true } })).live()).toEqual([]);
    expect((await ready(at('08', 0), { facts: { visitOpen: true } })).live()).toEqual([]);
    expect((await ready(at('08', 0), { facts: { selfTasted: true, visitOpen: true } })).live().map((l) => l.asset)).toEqual(['a-v08a']);
  });

  it('减少动态：跳过与省略动作绑定的节拍声，台词与环境保留', async () => {
    const r = await ready(at('01', 0), { prefs: { reducedMotion: true } });
    expect(r.live().some((l) => l.asset === 'a-sign')).toBe(false);
    expect(r.live().some((l) => l.asset === 'a-v01a')).toBe(true);
    expect(r.audio.status().held).toEqual(['C01-F']);
  });

  it('超窗台词被阻止且上报，不加速、不截断', async () => {
    const r = await ready(at('03', 4000));
    expect(r.live()).toEqual([]);
    expect(r.audio.status().timing.map((i) => i.cue)).toEqual(['C03-Vb']);
    expect(r.ctx().sources.every((s) => s.buffer?.asset !== 'a-v03b')).toBe(true);
  });
});

// —— Round 1 审查反例 S1–S6（每条先在修复前复现失败） ——

/** 收集未处理拒绝（迟到加载回调里抛出的异常只会以这种形式出现）。 */
function trapRejections(): { errors: unknown[]; stop: () => void } {
  const proc = (globalThis as { process?: { on(e: string, f: (x: unknown) => void): void; off(e: string, f: (x: unknown) => void): void } }).process!;
  const errors: unknown[] = [];
  const f = (x: unknown) => errors.push(x);
  proc.on('unhandledRejection', f);
  return { errors, stop: () => proc.off('unhandledRejection', f) };
}

const liveAssets = (r: { live: () => Array<{ asset: string }> }) => r.live().map((l) => l.asset).sort();

describe('S1 换镜／换实例先于 sync 时的迟到回调', () => {
  it('事实刷新先观察到新镜：不抛错，按新镜完整进入', async () => {
    const r = await ready();
    r.advance(1);
    r.move(at('02', 0));
    expect(() => r.audio.refreshFacts()).not.toThrow();
    expect(liveAssets(r)).toEqual(['a-amb', 'a-v02a']);
  });

  it('事实刷新先观察到新呈现实例：同镜从头重听', async () => {
    const r = await ready();
    r.advance(1);
    r.go(at('01', 1000));
    r.move(at('01', 0, true, 2));
    expect(() => r.audio.refreshFacts()).not.toThrow();
    expect(r.live().some((l) => l.asset === 'a-sign')).toBe(true);
  });

  it('资源晚到时游标已换镜而未 sync：无未处理拒绝，新镜照排，状态通知不缺', async () => {
    const trap = trapRejections();
    try {
      const r = rig();
      r.hold(true);
      r.go(at('01', 0));
      await r.audio.unlock();
      r.advance(1);
      r.move(at('02', 0));
      const before = r.statuses.length;
      r.release();
      await flush();
      await new Promise((ok) => setTimeout(ok, 0));
      expect(trap.errors).toEqual([]);
      expect(r.audio.status().loading).toBe(0);
      expect(r.statuses.length - before).toBeGreaterThanOrEqual(12);
      expect(liveAssets(r)).toEqual(['a-amb', 'a-v02a']);
    } finally {
      trap.stop();
    }
  });
});

describe('S2 事实撤销取消不再允许的声音', () => {
  it('08 当前来访撤销（true→false）：未来台词取消并列入 held，环境不受影响', async () => {
    const r = await ready(at('08', 0), { facts: { selfTasted: true, visitOpen: true } });
    r.advance(0.1);
    r.go(at('08', 100));
    expect(liveAssets(r)).toEqual(['a-v08a']);
    r.setFacts({ visitOpen: false });
    r.audio.refreshFacts();
    expect(r.live()).toEqual([]);
    expect(r.audio.status().held).toEqual(['C08-Va']);
    expect(r.audio.status().active).toBe(0);
  });

  it('08 正在说时来访撤销：当前台词 30 ms 淡出停止', async () => {
    const r = await ready(at('08', 0), { facts: { selfTasted: true, visitOpen: true } });
    r.advance(1);
    r.go(at('08', 1000));
    r.setFacts({ visitOpen: false });
    r.audio.refreshFacts();
    expect(r.live()).toEqual([]);
    const src = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v08a')!;
    expect(Math.min(...src.stops)).toBeCloseTo(1.03);
  });

  it('06 果种变化：出果代理音变体取消，仍允许的台词节点不重排；改回原果种只补未来节点、不重复', async () => {
    const r = await ready(at('06', 0), { facts: { fruitLanded: true, fruit: 'apple' } });
    r.advance(0.1);
    r.go(at('06', 100));
    const v = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v06a')!;
    r.setFacts({ fruit: 'orange' });
    r.audio.refreshFacts();
    expect(liveAssets(r)).toEqual(['a-amb', 'a-v06a']);
    expect(v.stops).toEqual([]);
    expect(r.audio.status().held).toEqual(['C06-F']);
    r.advance(0.2);
    r.go(at('06', 300));
    r.setFacts({ fruit: 'apple' });
    r.audio.refreshFacts();
    expect(liveAssets(r)).toEqual(['a-amb', 'a-drop', 'a-v06a']);
    expect(r.ctx().sources.filter((s) => s.buffer?.asset === 'a-v06a').length).toBe(1);
    expect(v.stops).toEqual([]);
  });

  it('07 果种由获批橘子改为苹果：台词与剥皮声一并取消', async () => {
    const r = await ready(at('07', 0), { facts: { selfTasted: true, fruit: 'orange' } });
    r.advance(0.1);
    r.go(at('07', 100));
    r.setFacts({ fruit: 'apple' });
    r.audio.refreshFacts();
    expect(r.live()).toEqual([]);
    expect(r.audio.status().held.sort()).toEqual(['C07-F1', 'C07-Va']);
  });

  it('06 整果撤销：落果与感叹都取消', async () => {
    const r = await ready(at('06', 0), { facts: { fruitLanded: true, fruit: 'apple' } });
    r.setFacts({ fruitLanded: false });
    r.audio.refreshFacts();
    expect(liveAssets(r)).toEqual(['a-amb']);
    expect(r.audio.status().held.sort()).toEqual(['C06-F', 'C06-V']);
  });
});

describe('S3 运行中切换减少动态', () => {
  it('关→开：只取消动作节拍声，台词节点不动；句中再开→关不截断对白，也不补过去的动作声', async () => {
    const r = await ready();
    r.advance(0.01);
    r.go(at('01', 10));
    const v = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v01a')!;
    r.audio.setPrefs({ reducedMotion: true });
    expect(r.live().some((l) => l.asset === 'a-sign')).toBe(false);
    expect(v.stops).toEqual([]);
    expect(r.audio.status().held).toEqual(['C01-F']);
    r.advance(0.99);
    r.go(at('01', 1000));
    r.audio.setPrefs({ reducedMotion: false });
    expect(v.liveAt(r.ctx().currentTime)).toBe(true);
    expect(liveAssets(r)).toEqual(['a-amb', 'a-mus', 'a-v01a', 'a-v01b']);
    expect(r.ctx().sources.filter((s) => s.buffer?.asset === 'a-v01a').length).toBe(1);
  });

  it('开→关：补未来动作声，保留 VO 原偏移', async () => {
    const r = await ready(at('01', 0), { prefs: { reducedMotion: true } });
    r.advance(0.01);
    r.go(at('01', 10));
    const v = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v01a')!;
    r.audio.setPrefs({ reducedMotion: false });
    const sign = r.live().find((l) => l.asset === 'a-sign')!;
    expect(close(sign.when, 0.05)).toBe(true);
    expect(v.stops).toEqual([]);
    r.advance(1);
    r.go(at('01', 1010));
    r.audio.setPrefs({ reducedMotion: true });
    expect(v.liveAt(r.ctx().currentTime)).toBe(true);
    expect(v.started).toEqual({ when: 0.3, offset: 0 });
  });

  it('静音切换仍按中途进入整体重排（不受本修复影响）', async () => {
    const r = await ready();
    r.advance(1);
    r.go(at('01', 1000));
    r.audio.setPrefs({ muted: true, reducedMotion: true });
    expect(r.live()).toEqual([]);
    r.audio.setPrefs({ muted: false });
    expect(liveAssets(r)).toEqual(['a-amb', 'a-mus', 'a-v01b']);
  });
});

describe('S4 unknown 清单不抛异常', () => {
  const base = () => fixture().manifest;
  const v06 = (requires: unknown) => ({ ...vo('X', '06', 'V06a', 2.2, 3.6), requires });
  it.each<[string, () => unknown, string]>([
    ['assets:[null]', () => ({ ...base(), assets: [null] }), '资源 #0 须为对象'],
    ['assets:[1]', () => ({ ...base(), assets: [1, ...base().assets] }), '资源 #0 须为对象'],
    ['cues:[null]', () => ({ ...base(), cues: [null] }), 'Cue #0 须为对象'],
    ['cues:["x"]', () => ({ ...base(), cues: ['x'] }), 'Cue #0 须为对象'],
    ['requires:{}', () => ({ ...base(), cues: [v06({})] }), 'X：事实门无效'],
    ['requires 字符串', () => ({ ...base(), cues: [v06('fruitLanded')] }), 'X：事实门无效'],
    ['requires:null', () => ({ ...base(), cues: [v06(null)] }), 'X：事实门无效'],
    ['requires:[1]', () => ({ ...base(), cues: [v06([1])] }), 'X：事实门无效'],
  ])('%s：返回错误而不是抛出', (_, make, msg) => {
    let r: ReturnType<typeof validateAudioManifest> | undefined;
    expect(() => (r = validateAudioManifest(make()))).not.toThrow();
    expect(r!.ok).toBe(false);
    if (r !== undefined && !r.ok) {
      expect(r.errors).toContain(msg);
      // 事实门本身无效时不再追加依赖它的“须带事实门”错误。
      expect(r.errors.some((e) => e.includes('须带事实门'))).toBe(false);
    }
  });

  it('任意 JSON 元素与任意 Cue 字段：从不抛出，坏清单一律 ok:false', () => {
    const keys = ['id', 'shot', 'asset', 'layer', 'start', 'end', 'offset', 'line', 'speaker', 'requires', 'fruit', 'loop', 'motion', 'gain', 'fadeIn', 'fadeOut'] as const;
    fc.assert(
      fc.property(fc.jsonValue(), fc.jsonValue(), (a, c) => {
        const r1 = validateAudioManifest({ ...base(), assets: [a] });
        const r2 = validateAudioManifest({ ...base(), cues: [c] });
        return typeof r1.ok === 'boolean' && typeof r2.ok === 'boolean';
      }),
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 13 }), fc.dictionary(fc.constantFrom(...keys), fc.jsonValue()), (i, patch) => {
        const m = base();
        const cues: unknown[] = [...m.cues];
        cues[i] = { ...m.cues[i]!, ...patch };
        expect(() => validateAudioManifest({ ...m, cues })).not.toThrow();
      }),
    );
  });
});

describe('S5 本地相对地址按 URL 规范校验', () => {
  const withUrl = (url: string) => validateAudioManifest({ ...fixture().manifest, assets: [...fixture().manifest.assets.slice(1), { id: 'a-amb', url }] });
  it.each([
    ' https://example.invalid/a.wav',
    '\thttps://example.invalid/a.wav',
    'https://example.invalid/a.wav ',
    '\u0000https://example.invalid/a.wav',
    'h\ttps://example.invalid/a.wav',
    'ht\ntps://example.invalid/a.wav',
    '\\\\example.invalid/a.wav',
    '/\\example.invalid/a.wav',
    '\\/example.invalid/a.wav',
    '//example.invalid/a.wav',
    '///example.invalid/a.wav',
    'HTTPS://example.invalid/a.wav',
    'data:audio/wav;base64,AAAA',
    'blob:https://example.invalid/x',
    'fx/a\u007f.wav',
    '',
  ])('拒绝 %j', (url) => {
    const r = withUrl(url);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toContain('地址须为本地相对地址');
  });

  it.each(['fx/amb.wav', './fx/amb.wav', '../audio/amb.wav', '/assets/audio/amb.ogg', 'fx/amb.wav?v=2#t', 'fx/a%20b.wav', 'fx/a:b.wav'])('保留合法项目相对地址 %j', (url) => {
    expect(withUrl(url).ok).toBe(true);
  });
});

describe('S6 VO 窗口与 StoryPlayer 实际字幕时钟一致', () => {
  it('02 第二句实际 4.08 秒出现：VO 4.00 秒起被拒，4.08 秒起通过', () => {
    expect(lineMs(1, 0)).toBe(4080);
    expect(voWindow('02', 'V02b')!.start).toBeCloseTo(4.08);
    expect(voWindow('02', 'V02a')!.end).toBeCloseTo(3.88);
    const m = fixture().manifest;
    const r = validateAudioManifest({ ...m, assets: [...m.assets, { id: 'a-v02b', url: 'fx/v02b.wav' }], cues: [vo('X', '02', 'V02b', 4.0, 7.5)] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain('X：VO 早于字幕出现');
    expect(validateAudioManifest({ ...m, assets: [...m.assets, { id: 'a-v02b', url: 'fx/v02b.wav' }], cues: [vo('X', '02', 'V02b', 4.08, 7.8)] }).ok).toBe(true);
  });

  it('全部九镜：驱动真实 StoryPlayer，每句字幕出现时刻＝VO 窗起点，下一句／切镜时刻＝窗终点＋0.2 秒', () => {
    let now = 0;
    const queue: Array<{ fn: () => void; at: number }> = [];
    const seen: Array<{ shot: number; line: number; t: number }> = [];
    let shotStart = 0;
    let last = { shot: 0, line: 0 };
    const ends: Array<{ shot: number; line: number; t: number }> = [];
    const p: StoryPlayer = new StoryPlayer('replay', {
      now: () => now,
      timer: (fn, ms) => void queue.push({ fn, at: now + ms }),
      onChange: () => {
        const v = p.view();
        if (v.phase !== 'play') return;
        if (v.shot !== last.shot) {
          ends.push({ ...last, t: now - shotStart });
          shotStart = now;
        } else if (v.line !== last.line) ends.push({ ...last, t: now - shotStart });
        last = { shot: v.shot, line: v.line };
        seen.push({ shot: v.shot, line: v.line, t: now - shotStart });
      },
    });
    seen.push({ shot: 0, line: 0, t: 0 });
    for (let guard = 0; guard < 100; guard++) {
      const job = queue.shift();
      if (job === undefined) {
        if (p.view().phase === 'gate') {
          p.more();
          continue;
        }
        break;
      }
      now = job.at;
      job.fn();
    }
    ends.push({ ...last, t: now - shotStart });
    expect(p.view().phase).toBe('end');
    const lines = PROLOGUE_SHOTS.reduce((n, s) => n + s.captions.length, 0);
    expect(seen.length).toBe(lines);
    expect(ends.length).toBe(lines);
    for (const s of seen) {
      const cap = PROLOGUE_SHOTS[s.shot]!.captions[s.line]!;
      if (cap.id === null) continue;
      expect(voWindow(PROLOGUE_SHOTS[s.shot]!.id, cap.id)!.start * 1000).toBeCloseTo(s.t, 6);
      expect(storyCursorMs(s.shot, s.line, 0)).toBe(s.t);
    }
    for (const e of ends) {
      const cap = PROLOGUE_SHOTS[e.shot]!.captions[e.line]!;
      if (cap.id === null) continue;
      expect((voWindow(PROLOGUE_SHOTS[e.shot]!.id, cap.id)!.end + VO_TAIL) * 1000).toBeCloseTo(e.t, 6);
    }
  });
});

// —— Round 1 双审补充（FOLLOWUP-119）：F3 果种兼容、F4 同镜重播、F7 跨镜声床、漂移与重试、对时可见 ——

describe('F3 果种兼容版本门', () => {
  const base = () => fixture().manifest;
  it.each<[string, (m: AudioManifest) => unknown, string]>([
    ['07 台词未标果种版本', (m) => ({ ...m, cues: [vo('X', '07', 'V07a', 0.2, 4.2, { requires: ['selfTasted'] })] }), 'X：07 镜台词／动作声须标注已获批果种版本（orange）'],
    ['07 台词标未获批果种', (m) => ({ ...m, cues: [vo('X', '07', 'V07a', 0.2, 4.2, { requires: ['selfTasted'], fruit: 'apple' })] }), 'X：07 镜果种版本 apple 未获批'],
    ['07 动作声标未获批果种', (m) => ({ ...m, cues: [{ id: 'X', shot: '07', asset: 'a-peel', layer: 'sfx', start: 0.7, end: 1.2, requires: ['selfTasted'], fruit: 'watermelon' }] }), 'X：07 镜果种版本 watermelon 未获批'],
    ['06 出果声未标果种', (m) => ({ ...m, cues: [{ id: 'X', shot: '06', asset: 'a-drop', layer: 'sfx', start: 1, end: 1.55, requires: ['fruitLanded'] }] }), 'X：06 镜出果声须标注对应果种'],
    ['fruit 非字符串', (m) => ({ ...m, cues: [{ id: 'X', shot: '01', asset: 'a-amb', layer: 'amb', start: 0, end: 9, fruit: 1 }] }), 'X：fruit 须为果种 ID'],
  ])('拒绝：%s', (_, mutate, msg) => {
    const r = validateAudioManifest(mutate(base()));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain(msg);
  });

  it('07 对照：获批橘子播放；苹果（无获批版本）与未知果种都不播', async () => {
    expect(liveAssets(await ready(at('07', 0), { facts: { selfTasted: true, fruit: 'orange' } }))).toEqual(['a-peel', 'a-v07a']);
    const apple = await ready(at('07', 0), { facts: { selfTasted: true, fruit: 'apple' } });
    expect(apple.live()).toEqual([]);
    const unknown = await ready(at('07', 0), { facts: { selfTasted: true, fruit: null } });
    expect(unknown.live()).toEqual([]);
    expect(unknown.audio.status().held.sort()).toEqual(['C07-F1', 'C07-Va']);
  });

  it('06 对照：果种未知时不落果不惊叹；有对应代理音的果种全播；无对应代理音的果种只缺出果声', async () => {
    const unknown = await ready(at('06', 0), { facts: { fruitLanded: true, fruit: null } });
    expect(liveAssets(unknown)).toEqual(['a-amb']);
    expect(unknown.audio.status().held.sort()).toEqual(['C06-F', 'C06-V']);
    expect(liveAssets(await ready(at('06', 0), { facts: { fruitLanded: true, fruit: 'apple' } }))).toEqual(['a-amb', 'a-drop', 'a-v06a']);
    const orange = await ready(at('06', 0), { facts: { fruitLanded: true, fruit: 'orange' } });
    expect(liveAssets(orange)).toEqual(['a-amb', 'a-v06a']);
    expect(orange.audio.status().held).toEqual(['C06-F']);
  });
});

describe('F4 同镜重播与连续演出段（take）', () => {
  it('同镜回到 t=0 且 take 递增（如 prev() 在首镜 goto(0)）：新到访，已响短声与台词从头重听', async () => {
    const r = await ready();
    r.advance(1);
    r.go(at('01', 1000));
    r.go(at('01', 0, true, 1, 2));
    const live = r.live();
    expect(live.some((l) => l.asset === 'a-sign')).toBe(true);
    const v = live.find((l) => l.asset === 'a-v01a')!;
    expect(close(v.when, 1 + 0.3)).toBe(true);
    expect(v.offset).toBe(0);
  });

  it('暂停／续播保持 take：不是重播，台词从偏移接上、已响短声不重放', async () => {
    const r = await ready();
    r.advance(2);
    r.go(at('01', 2000, false));
    r.advance(3);
    r.go(at('01', 2000));
    const live = r.live();
    expect(live.some((l) => l.asset === 'a-sign')).toBe(false);
    expect(close(live.find((l) => l.asset === 'a-v01a')!.offset, 1.7)).toBe(true);
  });

  it('暂停中翻回同镜开头（take 递增）后续播：按新到访从头，不沿用暂停偏移', async () => {
    const r = await ready();
    r.advance(2);
    r.go(at('01', 2000, false));
    r.go(at('01', 0, false, 1, 2));
    r.go(at('01', 0, true, 1, 2));
    const v = r.live().find((l) => l.asset === 'a-v01a')!;
    expect(v.offset).toBe(0);
    expect(r.live().some((l) => l.asset === 'a-sign')).toBe(true);
  });
});

describe('F7 跨镜声床', () => {
  const bedOf = (r: Awaited<ReturnType<typeof ready>>) => r.ctx().sources.filter((s) => s.buffer?.asset === 'a-amb' && s.liveAt(r.ctx().currentTime));

  it('自然播到镜尾进入下一镜（同实例同 take）：同一循环声床保持原节点与相位，止点改到新镜末', async () => {
    const r = await ready();
    const [bed] = bedOf(r);
    r.advance(9);
    r.go(at('02', 0));
    expect(bedOf(r)).toEqual([bed]);
    expect(bed!.stops[bed!.stops.length - 1]).toBeCloseTo(9 + 8);
    expect(liveAssets(r)).toEqual(['a-amb', 'a-v02a']);
    expect(r.ctx().sources.filter((s) => s.buffer?.asset === 'a-amb').length).toBe(1);
  });

  it('声床止点留有短保持：游标换镜通知略晚于镜尾（≤100 ms）仍能衔接', async () => {
    const r = await ready();
    const [bed] = bedOf(r);
    r.advance(9.06);
    r.go(at('02', 60));
    expect(bedOf(r)).toEqual([bed]);
  });

  it.each<[string, AudioCursor | null]>([
    ['跳过／翻镜（take 递增）', at('02', 0, true, 1, 2)],
    ['回看新实例', at('02', 0, true, 2)],
  ])('%s：旧声床取消，新镜声床从头进入', async (_, next) => {
    const r = await ready();
    const [bed] = bedOf(r);
    r.advance(9);
    r.go(next);
    expect(bed!.liveAt(r.ctx().currentTime)).toBe(false);
    const fresh = bedOf(r);
    expect(fresh.length).toBe(1);
    expect(fresh[0]!.started!.offset).toBe(0);
  });

  it('退出（null）与镜中途跳到下一镜：不衔接', async () => {
    const r = await ready();
    r.advance(9);
    r.go(null);
    expect(r.live()).toEqual([]);
    const s = await ready();
    const [bed] = bedOf(s);
    s.advance(3);
    s.go(at('02', 0));
    expect(bed!.liveAt(s.ctx().currentTime)).toBe(false);
  });

  it('跨空间（不同声床资源）：按清单淡出／淡入，不衔接', async () => {
    const fx = fixture();
    const manifest: AudioManifest = {
      ...fx.manifest,
      assets: [...fx.manifest.assets, { id: 'a-day', url: 'fx/day.wav' }],
      cues: fx.manifest.cues.map((c) =>
        c.id === 'C01-A' ? { ...c, fadeOut: 0.25 } : c.id === 'C02-A' ? { ...c, asset: 'a-day', fadeIn: 0.25 } : c,
      ),
    };
    const r = await ready(at('01', 0), { manifest, files: { 'fx/day.wav': wav(2, 150) } });
    const old = r.ctx().sources.find((s) => s.buffer?.asset === 'a-amb')!;
    expect(r.ctx().sources.length).toBeGreaterThan(0);
    r.advance(9);
    r.go(at('02', 0));
    expect(old.liveAt(9)).toBe(false);
    const day = r.ctx().sources.find((s) => s.buffer?.asset === 'a-day')!;
    expect(day.liveAt(9)).toBe(true);
    expect(validateAudioManifest(manifest).ok).toBe(true);
  });
});

describe('漂移重排与重试开声不截对白（Claude S1/S3）', () => {
  it('游标晚于音频时钟（换句定时器迟到，游标回退 400 ms）：已开口的下一句保持原节点，不被记为已响而丢失', async () => {
    const r = await ready();
    r.advance(4.9);
    const v = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v01b')!;
    r.go(at('01', 4500));
    expect(v.liveAt(r.ctx().currentTime)).toBe(true);
    expect(r.ctx().sources.filter((s) => s.buffer?.asset === 'a-v01b' && s.liveAt(r.ctx().currentTime)).length).toBe(1);
  });

  it('游标超前音频时钟 400 ms：正在说的台词保持原偏移，未来 Cue 按游标重排', async () => {
    const r = await ready();
    r.advance(1);
    const v = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v01a')!;
    r.go(at('01', 1400));
    expect(v.liveAt(r.ctx().currentTime)).toBe(true);
    expect(v.started).toEqual({ when: 0.3, offset: 0 });
    expect(close(r.live().find((l) => l.asset === 'a-v01b')!.when, 1 + 3.3)).toBe(true);
  });

  it('漂移重排不放宽中途开声：未开口的半句不补', async () => {
    const r = await ready(at('01', 0), { prefs: { muted: true } });
    r.advance(1);
    r.audio.setPrefs({ muted: false });
    r.go(at('01', 1000));
    r.advance(0.5);
    r.go(at('01', 1900));
    expect(r.live().some((l) => l.asset === 'a-v01a')).toBe(false);
  });

  it('已开声时再点开声（重试失败资源）：不闪“正在开启”，期间 sync 不截当前台词', async () => {
    const r = await ready();
    r.advance(1);
    const v = r.ctx().sources.find((s) => s.buffer?.asset === 'a-v01a')!;
    const n = r.statuses.length;
    const p = r.audio.unlock();
    r.go(at('01', 1000));
    await p;
    await flush();
    expect(r.statuses.slice(n)).not.toContain('unlocking');
    expect(v.liveAt(r.ctx().currentTime)).toBe(true);
  });

  it('超窗被阻止的 Cue 在状态文案中可见', async () => {
    const r = await ready(at('03', 4000));
    expect(audioStatusText(r.audio.status())).toBe('有 1 段声音超出字幕窗口，已阻止，字幕照常（测试合成音）');
    expect(audioStatusText({ ...r.audio.status(), timing: [] })).toBe('声音已开启（测试合成音）');
  });
});

// —— Round 2（TASK-ROUND2-119）：五项确定性反例 ——

describe('R2-1 普通 JSON 的错误格式化不抛', () => {
  it.each<[string, () => unknown, string]>([
    ['资源 id={toString:null}', () => ({ ...fixture().manifest, assets: [{ id: { toString: null }, url: 'fx/a.wav' }, ...fixture().manifest.assets] }), '资源 ID 无效：{"toString":null}'],
    ['资源 id 与地址都坏', () => ({ ...fixture().manifest, assets: [{ id: { toString: null }, url: 'https://x' }] }), '资源 {"toString":null} 地址须为本地相对地址'],
    ['JSON.parse 得到的同形对象', () => JSON.parse('{"version":"v","status":"fixture","assets":[{"id":{"toString":null,"valueOf":null},"url":"fx/a.wav"}],"cues":[]}'), '资源 ID 无效：{"toString":null,"valueOf":null}'],
    ['Cue fruit={toString:null}', () => ({ ...fixture().manifest, cues: [{ id: 'X', shot: '01', asset: 'a-amb', layer: 'amb', start: 0, end: 9, fruit: { toString: null } }] }), 'X：fruit 须为果种 ID'],
  ])('%s：返回错误而不是抛出', (_, make, msg) => {
    let r: ReturnType<typeof validateAudioManifest> | undefined;
    expect(() => (r = validateAudioManifest(make()))).not.toThrow();
    expect(r!.ok).toBe(false);
    if (r !== undefined && !r.ok) expect(r.errors).toContain(msg);
  });
});

/** 4 秒循环床（不整除 9 秒镜长）贯穿 01→02→03 的清单。 */
function chainManifest(): { manifest: AudioManifest; files: Record<string, ArrayBuffer> } {
  const fx = fixture();
  const bed = (id: string, shot: string, end: number): AudioCue => ({ id, shot, asset: 'a-bed4', layer: 'amb', start: 0, end, loop: true });
  return {
    manifest: {
      ...fx.manifest,
      assets: [...fx.manifest.assets, { id: 'a-bed4', url: 'fx/bed4.wav' }],
      cues: [...fx.manifest.cues.filter((c) => c.layer !== 'amb' && c.layer !== 'mus'), bed('B01', '01', 9), bed('B02', '02', 8.08), bed('B03', '03', 9)],
    },
    files: { 'fx/bed4.wav': wav(4, 125) },
  };
}

describe('R2-2 跨镜累计声床相位在重建时保留', () => {
  /** 此刻在出声且不在防点击淡出中的声床节点。 */
  const bedNow = (r: Awaited<ReturnType<typeof ready>>) => r.ctx().sources.filter((s) => s.buffer?.asset === 'a-bed4' && s.soundingAt(r.ctx().currentTime) && s.liveAt(r.ctx().currentTime));
  /** 演出累计秒数对 4 秒循环取模：同一声床从 01 开头连续播放应在的位置。 */
  const phase = (story: number) => story % 4;

  it('01→02→03 连续，02 中暂停／续播、03 中静音重开、隐藏恢复：每次重建都接累计相位', async () => {
    const { manifest, files } = chainManifest();
    expect(validateAudioManifest(manifest).ok).toBe(true);
    const r = await ready(at('01', 0), { manifest, files });
    r.advance(9);
    r.go(at('02', 0));
    expect(r.ctx().sources.filter((s) => s.buffer?.asset === 'a-bed4').length).toBe(1);
    r.advance(1);
    r.go(at('02', 1000, false));
    expect(bedNow(r)).toEqual([]);
    r.advance(2);
    r.go(at('02', 1000));
    const [b2] = bedNow(r);
    expect(b2!.positionAt(r.ctx().currentTime)).toBeCloseTo(phase(9 + 1), 6);
    r.advance(7.08);
    r.go(at('03', 0));
    expect(bedNow(r)).toEqual([b2]);
    r.advance(0.5);
    r.go(at('03', 500));
    r.audio.setPrefs({ muted: true });
    r.audio.setPrefs({ muted: false });
    const [b3] = bedNow(r);
    expect(b3).not.toBe(b2);
    expect(b3!.positionAt(r.ctx().currentTime)).toBeCloseTo(phase(9 + 8.08 + 0.5), 6);
    r.advance(1);
    r.go(at('03', 1500, false));
    r.advance(4);
    r.go(at('03', 1500));
    expect(bedNow(r)[0]!.positionAt(r.ctx().currentTime)).toBeCloseTo(phase(9 + 8.08 + 1.5), 6);
  });

  it('非连续进入（跳镜 take 递增）不沿用累计相位，从新镜局部时间起', async () => {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    r.advance(9);
    r.go(at('02', 0));
    r.advance(1);
    r.go(at('02', 0, true, 1, 2));
    expect(bedNow(r)[0]!.positionAt(r.ctx().currentTime)).toBeCloseTo(0, 6);
  });
});

/** 30 秒非循环音乐 D 从 08 连到 09（同资源、同 offset、无 loop）。 */
function musicManifest(): { manifest: AudioManifest; files: Record<string, ArrayBuffer> } {
  const fx = fixture();
  return {
    manifest: {
      ...fx.manifest,
      assets: [...fx.manifest.assets, { id: 'a-musd', url: 'fx/musd.wav' }],
      cues: [
        ...fx.manifest.cues,
        { id: 'M08', shot: '08', asset: 'a-musd', layer: 'mus', start: 0, end: 12 },
        { id: 'M09', shot: '09', asset: 'a-musd', layer: 'mus', start: 0, end: 9, fadeOut: 0.5 },
      ],
    },
    files: { 'fx/musd.wav': wav(30, 260) },
  };
}

describe('R2-4 非循环同一音乐床连续跨镜', () => {
  const musNow = (r: Awaited<ReturnType<typeof ready>>) => r.ctx().sources.filter((s) => s.buffer?.asset === 'a-musd' && s.soundingAt(r.ctx().currentTime) && s.liveAt(r.ctx().currentTime));

  it('08 自然播完进入 09：不从 0 重播，继续资源 12 秒处；止点改为 09 镜尾', async () => {
    const { manifest, files } = musicManifest();
    expect(validateAudioManifest(manifest).ok).toBe(true);
    const r = await ready(at('08', 0), { manifest, files });
    const [m] = musNow(r);
    r.advance(12);
    r.go(at('09', 0));
    expect(musNow(r)).toEqual([m]);
    expect(m!.positionAt(r.ctx().currentTime)).toBeCloseTo(12, 6);
    // 09 镜尾＋0.1 s 衔接保持（资源仍有余量）。
    expect(m!.endAt()).toBeCloseTo(12 + 9 + 0.1, 6);
    // 09 Cue 的淡出排在新止点前。
    expect(m!.out!.gain.valueAt(12 + 9 - 0.25)).toBeCloseTo(0.5, 6);
  });

  it('换镜通知晚到 60 ms 仍衔接；09 内暂停续播从资源累计位置接上', async () => {
    const { manifest, files } = musicManifest();
    const r = await ready(at('08', 0), { manifest, files });
    const [m] = musNow(r);
    r.advance(12.06);
    r.go(at('09', 60));
    expect(musNow(r)).toEqual([m]);
    r.advance(1.94);
    r.go(at('09', 2000, false));
    r.advance(3);
    r.go(at('09', 2000));
    const [again] = musNow(r);
    expect(again).not.toBe(m);
    expect(again!.positionAt(r.ctx().currentTime)).toBeCloseTo(12 + 2, 6);
  });

  it('非连续（回看新实例进 09）：从 09 Cue 自身的资源位置起', async () => {
    const { manifest, files } = musicManifest();
    const r = await ready(at('08', 0), { manifest, files });
    r.advance(12);
    r.go(at('09', 0, true, 2));
    expect(musNow(r)[0]!.positionAt(r.ctx().currentTime)).toBeCloseTo(0, 6);
  });
});

describe('R2-5 中途进入保留剩余淡入包络与真实起点', () => {
  /** 01→02 跨空间：01 床 fadeOut 0.25，02 换资源床 fadeIn 0.25。 */
  async function cross(lateSec: number) {
    const fx = fixture();
    const manifest: AudioManifest = {
      ...fx.manifest,
      assets: [...fx.manifest.assets, { id: 'a-day', url: 'fx/day.wav' }],
      cues: fx.manifest.cues.map((c) => (c.id === 'C01-A' ? { ...c, fadeOut: 0.25 } : c.id === 'C02-A' ? { ...c, asset: 'a-day', fadeIn: 0.25 } : c)),
    };
    const r = await ready(at('01', 0), { manifest, files: { 'fx/day.wav': wav(2, 150) } });
    r.advance(9 + lateSec);
    r.go(at('02', lateSec * 1000));
    const day = r.ctx().sources.find((s) => s.buffer?.asset === 'a-day')!;
    const old = r.ctx().sources.find((s) => s.buffer?.asset === 'a-amb')!;
    return { r, day, old, boundary: 9 };
  }

  it('迟到 0.5 ms：新床仍按 250 ms 淡入（包络中点在镜头 0.125 s），起点为真实 0.0005 s', async () => {
    const { day, old, boundary } = await cross(0.0005);
    expect(day.started!.offset).toBeCloseTo(0.0005, 9);
    const g = day.out!.gain;
    expect(g.valueAt(boundary + 0.0005)).toBeCloseTo(0, 6);
    expect(g.valueAt(boundary + 0.03)).toBeLessThan(0.15);
    expect(g.valueAt(boundary + 0.125)).toBeCloseTo(0.5, 2);
    expect(g.valueAt(boundary + 0.25)).toBeCloseTo(1, 6);
    expect(old.out!.gain.valueAt(boundary - 0.125)).toBeCloseTo(0.5, 6);
    expect(old.out!.gain.valueAt(boundary)).toBeCloseTo(0, 6);
  });

  it('迟到 0.5 s（已过淡入）：不当作重播从 0 起，按真实位置 30 ms 防点击进入', async () => {
    const { day, boundary } = await cross(0.5);
    expect(day.started!.offset).toBeCloseTo(0.5, 9);
    const g = day.out!.gain;
    expect(g.valueAt(boundary + 0.5)).toBeCloseTo(0, 6);
    expect(g.valueAt(boundary + 0.5 + 0.03)).toBeCloseTo(1, 6);
  });

  it('镜头开头准时进入：清单淡入原样', async () => {
    const { day, boundary } = await cross(0);
    expect(day.started!.offset).toBe(0);
    expect(day.out!.gain.valueAt(boundary + 0.125)).toBeCloseTo(0.5, 6);
  });
});

// —— Round 3（TASK-ROUND3-119）：连续床逻辑位置与有限资源耗尽 ——

describe('R3 连续床逻辑位置（与发声节点解绑）', () => {
  type Rig = Awaited<ReturnType<typeof ready>>;
  /** 此刻在出声、不在防点击淡出中的指定资源节点。 */
  const live = (r: Rig, asset: string) => r.ctx().sources.filter((s) => s.buffer?.asset === asset && s.soundingAt(r.ctx().currentTime) && s.liveAt(r.ctx().currentTime));
  const pos = (r: Rig, asset: string) => {
    const l = live(r, asset);
    expect(l.length).toBe(1);
    return l[0]!.positionAt(r.ctx().currentTime);
  };

  it('F1 静音跨 02→03：取消静音接 (9+8.08+0.5) mod 4 = 1.58，而不是 03 局部 0.5', async () => {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    r.advance(9);
    r.go(at('02', 0));
    r.advance(1);
    r.go(at('02', 1000));
    r.audio.setPrefs({ muted: true });
    r.advance(7.08);
    r.go(at('03', 0));
    r.advance(0.5);
    r.go(at('03', 500));
    r.audio.setPrefs({ muted: false });
    expect(pos(r, 'a-bed4')).toBeCloseTo((9 + 8.08 + 0.5) % 4, 6);
  });

  it('F1 非循环音乐静音跨 08→09：09 t=3 取消静音接资源 15 秒处', async () => {
    const { manifest, files } = musicManifest();
    const r = await ready(at('08', 0), { manifest, files });
    r.advance(5);
    r.go(at('08', 5000));
    r.audio.setPrefs({ muted: true });
    r.advance(7);
    r.go(at('09', 0));
    r.advance(3);
    r.go(at('09', 3000));
    r.audio.setPrefs({ muted: false });
    expect(pos(r, 'a-musd')).toBeCloseTo(15, 6);
  });

  it('未开声跨 01→02→03 后在 03 开声：从累计位置进入', async () => {
    const { manifest, files } = chainManifest();
    const r = rig({ manifest, files: { ...fixture().files, ...files } });
    r.go(at('01', 0));
    r.go(at('01', 4500));
    r.go(at('02', 0));
    r.go(at('02', 4080));
    r.go(at('03', 0));
    r.go(at('03', 500));
    await r.audio.unlock();
    await flush();
    expect(pos(r, 'a-bed4')).toBeCloseTo((9 + 8.08 + 0.5) % 4, 6);
  });

  it('资源晚到（换过两镜才解码完）：补排从累计位置进入', async () => {
    const { manifest, files } = chainManifest();
    const r = rig({ manifest, files: { ...fixture().files, ...files } });
    r.hold(true);
    r.go(at('01', 0));
    await r.audio.unlock();
    r.advance(9);
    r.go(at('02', 0));
    r.advance(8.08);
    r.go(at('03', 0));
    r.advance(0.5);
    r.go(at('03', 500));
    r.release();
    await flush();
    expect(pos(r, 'a-bed4')).toBeCloseTo((9 + 8.08 + 0.5) % 4, 6);
  });

  it.each([0, 0.06, 0.1, 0.15])('换镜通知晚到 %s 秒：02 的声床位置都等于累计 (9+晚到) mod 4', async (late) => {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    r.advance(9 + late);
    r.endDue();
    r.go(at('02', late * 1000));
    expect(pos(r, 'a-bed4')).toBeCloseTo((9 + late) % 4, 6);
  });

  it('普通及时换镜仍保留同一活节点（对照）', async () => {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    const [b] = live(r, 'a-bed4');
    r.advance(9);
    r.go(at('02', 0));
    expect(live(r, 'a-bed4')).toEqual([b]);
  });

  it('未观察到 08 的自然到访、直接进入 09：不猜测发生过 08，从 09 自身起点', async () => {
    const { manifest, files } = musicManifest();
    const r = await ready(at('09', 0), { manifest, files });
    expect(pos(r, 'a-musd')).toBeCloseTo(0, 6);
    const s = await ready(at('07', 0), { manifest, files, facts: { selfTasted: true, fruit: 'orange' } });
    s.advance(9);
    s.go(at('09', 0));
    expect(pos(s, 'a-musd')).toBeCloseTo(0, 6);
  });

  it('暂停冻结、显式翻镜（take）与回看（instance）清空累计', async () => {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    r.advance(9);
    r.go(at('02', 0, false));
    r.advance(5);
    r.go(at('02', 0));
    expect(pos(r, 'a-bed4')).toBeCloseTo(9 % 4, 6);
    r.advance(8.08);
    r.go(at('03', 0, true, 1, 2));
    expect(pos(r, 'a-bed4')).toBeCloseTo(0, 6);
  });

  it('换 instance（同 take）自然进入有床的下一镜：累计清零，新床 offset 0 起', async () => {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    r.advance(9);
    r.go(at('02', 0, true, 2));
    const fresh = r.ctx().sources.filter((s) => s.buffer?.asset === 'a-bed4');
    expect(fresh.length).toBe(2);
    expect(fresh[1]!.started).toEqual({ when: 9, offset: 0 });
    expect(fresh[0]!.endAt()).toBeCloseTo(9 + 0.03, 9);
  });
});

describe('R3 有限非循环资源耗尽', () => {
  type Rig = Awaited<ReturnType<typeof ready>>;
  function finite(seconds: number) {
    const { manifest } = musicManifest();
    return { manifest, files: { 'fx/musd.wav': wav(seconds, 260) } };
  }
  /** 09 内任一时刻是否有 a-musd 出声。 */
  const anyMusic = (r: Rig, from: number, to: number) => {
    for (let t = from; t < to; t += 0.01) if (r.ctx().sources.some((s) => s.buffer?.asset === 'a-musd' && s.soundingAt(t))) return true;
    return false;
  };

  it.each([true, false])('12 秒资源 08 播完即耗尽，09 不从 0 重播（ended 已回调：%s）', async (ended) => {
    const r = await ready(at('08', 0), finite(12));
    r.advance(12);
    if (ended) r.endDue();
    r.go(at('09', 0));
    expect(anyMusic(r, 12.001, 21)).toBe(false);
    r.advance(2);
    r.go(at('09', 2000, false));
    r.go(at('09', 2000));
    expect(anyMusic(r, 14, 21)).toBe(false);
  });

  it.each([true, false])('12.04 秒资源、换镜通知 12.06 秒：已自然结束，不复活也不新起（ended 已回调：%s）', async (ended) => {
    const r = await ready(at('08', 0), finite(12.04));
    const [m] = r.ctx().sources.filter((s) => s.buffer?.asset === 'a-musd');
    r.advance(12.06);
    if (ended) r.endDue();
    r.go(at('09', 60));
    expect(m!.endAt()).toBeCloseTo(12.04, 9);
    expect(anyMusic(r, 12.06, 21)).toBe(false);
  });

  it('15 秒资源：衔接后只播余下 3 秒自然静默；09 内暂停续播接 13 秒，过尾不再起', async () => {
    const r = await ready(at('08', 0), finite(15));
    r.advance(12);
    r.go(at('09', 0));
    const [m] = r.ctx().sources.filter((s) => s.buffer?.asset === 'a-musd' && s.soundingAt(12));
    expect(m!.endAt()).toBeCloseTo(15, 9);
    r.advance(1);
    r.go(at('09', 1000, false));
    r.go(at('09', 1000));
    expect(r.ctx().sources.filter((s) => s.buffer?.asset === 'a-musd').at(-1)!.started!.offset).toBeCloseTo(13, 6);
    r.advance(3);
    r.go(at('09', 4000, false));
    r.go(at('09', 4000));
    expect(anyMusic(r, 16, 21)).toBe(false);
  });
});

// —— Round 4（TASK-ROUND4-119）：真实 StoryPlayer 换镜 timer 迟到（新镜 t=0）时的连续资源位置 ——
// 与“通知晚到且新镜 t=late”不同：这里音频已多播了 late 秒，游标却从新镜 0 开始。位置一律由节点的
// started.when／offset 与音频时钟推导（positionAt），不读内部 lead。

describe('R4 换镜 timer 迟到：连续床实际资源位置', () => {
  type Rig = Awaited<ReturnType<typeof ready>>;
  const nodes = (r: Rig, asset: string) => r.ctx().sources.filter((s) => s.buffer?.asset === asset);
  /** 此刻真正出声的节点（不做 50 ms 过滤）。 */
  const sounding = (r: Rig, asset: string) => nodes(r, asset).filter((s) => s.soundingAt(r.ctx().currentTime));
  /** 01 自然播完、最后 timer 迟到 late 秒进入 02 t=0（同 instance/take）。 */
  async function into02(late: number) {
    const { manifest, files } = chainManifest();
    const r = await ready(at('01', 0), { manifest, files });
    const [first] = nodes(r, 'a-bed4');
    r.advance(9 + late);
    r.endDue();
    r.go(at('02', 0));
    return { r, first: first! };
  }

  it.each([0, 0.06])('迟到 %s 秒（活节点沿用）：1 秒后暂停续播、静音重开都接节点实际位置 9+late+1，不回播', async (late) => {
    const { r, first } = await into02(late);
    expect(sounding(r, 'a-bed4')).toEqual([first]);
    expect(first.positionAt(r.ctx().currentTime)).toBeCloseTo((9 + late) % 4, 9);
    r.advance(1);
    r.go(at('02', 1000));
    const actual = first.positionAt(r.ctx().currentTime);
    expect(actual).toBeCloseTo((9 + late + 1) % 4, 9);
    r.go(at('02', 1000, false));
    r.go(at('02', 1000));
    const resumed = nodes(r, 'a-bed4').at(-1)!;
    expect(resumed).not.toBe(first);
    expect(resumed.positionAt(r.ctx().currentTime)).toBeCloseTo(actual, 9);
    r.audio.setPrefs({ muted: true });
    r.audio.setPrefs({ muted: false });
    expect(nodes(r, 'a-bed4').at(-1)!.positionAt(r.ctx().currentTime)).toBeCloseTo(actual, 9);
  });

  it('迟到 0.15 秒（超过 0.1 秒保持，旧节点已在 9.1 停止）：新节点从已消耗的 9.1 接上，不重播 9.0—9.1', async () => {
    const { r, first } = await into02(0.15);
    expect(first.endAt()).toBeCloseTo(9.1, 9);
    const [rebuilt] = sounding(r, 'a-bed4');
    expect(rebuilt).not.toBe(first);
    expect(rebuilt!.started!.when).toBeCloseTo(9.15, 9);
    expect(rebuilt!.started!.offset).toBeCloseTo(9.1 % 4, 9);
    r.advance(1);
    r.go(at('02', 1000, false));
    r.go(at('02', 1000));
    expect(nodes(r, 'a-bed4').at(-1)!.positionAt(r.ctx().currentTime)).toBeCloseTo((9.1 + 1) % 4, 9);
  });

  it('两次衔接累计：01→02 迟到 0.15（重建）、02→03 迟到 0.06（沿用），03 内暂停续播接节点实际位置', async () => {
    const { r } = await into02(0.15);
    const b02 = sounding(r, 'a-bed4')[0]!;
    r.advance(8.08 + 0.06);
    r.endDue();
    r.go(at('03', 0));
    expect(sounding(r, 'a-bed4')).toEqual([b02]);
    const actual = b02.positionAt(r.ctx().currentTime);
    expect(actual).toBeCloseTo((9.1 + 8.08 + 0.06) % 4, 9);
    r.advance(0.5);
    r.go(at('03', 500, false));
    r.go(at('03', 500));
    expect(nodes(r, 'a-bed4').at(-1)!.positionAt(r.ctx().currentTime)).toBeCloseTo((9.1 + 8.08 + 0.06 + 0.5) % 4, 9);
  });

  it('两次衔接累计：均迟到 0.06 沿用同一节点，03 静音重开接实际位置', async () => {
    const { r, first } = await into02(0.06);
    r.advance(8.08 + 0.06);
    r.go(at('03', 0));
    expect(sounding(r, 'a-bed4')).toEqual([first]);
    r.advance(0.5);
    r.go(at('03', 500));
    r.audio.setPrefs({ muted: true });
    r.audio.setPrefs({ muted: false });
    expect(nodes(r, 'a-bed4').at(-1)!.positionAt(r.ctx().currentTime)).toBeCloseTo((9.06 + 8.08 + 0.06 + 0.5) % 4, 9);
  });

  /** 08 自然播完、最后 timer 迟到 late 秒进入 09 t=0；资源长 seconds 秒。 */
  async function into09(seconds: number, late: number, ended: boolean) {
    const { manifest } = musicManifest();
    const r = await ready(at('08', 0), { manifest, files: { 'fx/musd.wav': wav(seconds, 260) } });
    const [first] = nodes(r, 'a-musd');
    r.advance(12 + late);
    if (ended) r.endDue();
    r.go(at('09', 0));
    return { r, first: first! };
  }
  /** [from, to) 内是否有该资源真实出声（逐 10 ms，不做 50 ms 过滤）。 */
  const anyAt = (r: Rig, from: number, to: number) => {
    for (let t = from; t < to; t += 0.01) if (nodes(r, 'a-musd').some((s) => s.soundingAt(t))) return true;
    return false;
  };

  it.each([true, false])('12.04 秒资源、08 最后 timer 迟到 60 ms 进 09 t=0：已耗尽，不重播最后 40 ms（ended 已回调：%s）', async (ended) => {
    const { r, first } = await into09(12.04, 0.06, ended);
    expect(first.endAt()).toBeCloseTo(12.04, 9);
    expect(nodes(r, 'a-musd').length).toBe(1);
    expect(anyAt(r, 12.04, 21.2)).toBe(false);
    r.advance(1);
    r.go(at('09', 1000, false));
    r.go(at('09', 1000));
    expect(nodes(r, 'a-musd').length).toBe(1);
  });

  it('15 秒资源、迟到 60 ms：沿用节点只播真正剩余（到 15 秒自然结束）；09 内暂停续播从实际 13.06 接上', async () => {
    const { r, first } = await into09(15, 0.06, false);
    expect(sounding(r, 'a-musd')).toEqual([first]);
    expect(first.endAt()).toBeCloseTo(15, 9);
    r.advance(1);
    r.go(at('09', 1000, false));
    r.go(at('09', 1000));
    const resumed = nodes(r, 'a-musd').at(-1)!;
    expect(resumed.started!.offset).toBeCloseTo(13.06, 9);
    expect(resumed.endAt()).toBeCloseTo(r.ctx().currentTime + (15 - 13.06), 9);
  });

  it('15 秒资源、迟到 0.15 秒（旧节点已在 12.1 停止）：从 12.1 接上，不重播 12.0—12.1', async () => {
    const { r, first } = await into09(15, 0.15, true);
    expect(first.endAt()).toBeCloseTo(12.1, 9);
    const rebuilt = nodes(r, 'a-musd').at(-1)!;
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.started!.offset).toBeCloseTo(12.1, 9);
  });
});

describe('R2-3 超前漂移的时钟约束（待统筹裁定，见 .local/CLOCK-DECISION-119.md）', () => {
  /** 01 两句占满窗口：A 0.3—4.3（实长 4.0），B 4.5—8.6（实长 3.8），均合法。 */
  function fullWindowManifest(): AudioManifest {
    const fx = fixture();
    return {
      ...fx.manifest,
      cues: fx.manifest.cues.map((c) => (c.id === 'C01-Va' ? { ...c, end: 4.3 } : c.id === 'C01-Vb' ? { ...c, start: 4.5 } : c)),
    };
  }
  async function fullWindow(drift = true) {
    const r = await ready(at('01', 0), { manifest: fullWindowManifest(), files: { 'fx/v01a.wav': wav(4.0, 330) } });
    r.advance(1);
    if (drift) r.go(at('01', 1400));
    return r;
  }
  const voAt = (r: Awaited<ReturnType<typeof ready>>, t: number) =>
    r.ctx().sources.filter((s) => (s.buffer?.asset === 'a-v01a' || s.buffer?.asset === 'a-v01b') && s.soundingAt(t)).length;

  // 准备条件单列为普通用例：下面两条 fails 只剩目标断言，不会因夹具或取源异常被误记为“复现”。
  it('准备条件：清单合法、两句资源已解码；无漂移时 A 0.3—4.3、B 4.5 起，互不重叠', async () => {
    expect(validateAudioManifest(fullWindowManifest()).ok).toBe(true);
    const r = await fullWindow(false);
    const a = r.ctx().sources.filter((s) => s.buffer?.asset === 'a-v01a');
    const b = r.ctx().sources.filter((s) => s.buffer?.asset === 'a-v01b');
    expect(a.length).toBe(1);
    expect(b.length).toBe(1);
    expect(a[0]!.started).toEqual({ when: 0.3, offset: 0 });
    expect(a[0]!.endAt()).toBeCloseTo(4.3, 9);
    expect(b[0]!.started).toEqual({ when: 4.5, offset: 0 });
    for (let t = 1; t < 9; t += 0.01) expect(voAt(r, t)).toBeLessThanOrEqual(1);
    const d = await fullWindow();
    d.advance(1);
    d.go(at('01', 2400, false));
    d.advance(1);
    d.go(at('01', 2400));
    expect(d.ctx().sources.filter((s) => s.buffer?.asset === 'a-v01a').length).toBe(2);
  });

  it.fails('已知失败：游标超前 400 ms 后，保留的满窗 A 与按新游标重排的 B 叠声 200 ms', async () => {
    const r = await fullWindow();
    for (let t = 1; t < 9; t += 0.01) expect(voAt(r, t)).toBeLessThanOrEqual(1);
  });

  it.fails('已知失败：漂移后暂停，续播按游标偏移（2.1 s）而非 A 实际已播（1.7 s），跳过 400 ms', async () => {
    const r = await fullWindow();
    r.advance(1);
    r.go(at('01', 2400, false));
    r.advance(1);
    r.go(at('01', 2400));
    const a = r.ctx().sources.filter((s) => s.buffer?.asset === 'a-v01a')[1];
    expect(a?.started?.offset).toBeCloseTo(1.7, 6);
  });
});

describe('模块边界', () => {
  const src = import.meta.glob('../src/ui/prologue-audio.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const text = Object.values(src)[0]!;

  it('只引用序章演出与字幕，不接领域、存档、应用层或业务命令', () => {
    const specs = [...text.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(specs).toEqual(['./prologue-player', './views/prologue']);
    expect(text).not.toMatch(/\b(dispatch|apply|command|localStorage|Date\.now)\b/);
  });
});
