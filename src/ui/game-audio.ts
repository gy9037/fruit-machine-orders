// 游戏过程音频（#141 R5D）：BGM 循环播放 + 机台音效合成。
// BGM 只读本地打包的曲目；无资源时安静关闭音乐能力，合成音效仍可用。
// #281 投币/跑灯优先使用本地私有采样，缺失/加载中/失败时合成回退；事件稳定 key 去重。
// 页面切换不重建播放器；序章/隐藏页只暂停 BGM，结束后从暂停位置继续。

import type { MusicChoice } from '../app/music';
import { gameSfxAssets } from './game-sfx-assets';
import type { SampleKind, SfxAsset } from './game-sfx-assets';

export interface AudioParamLike {
  value: number;
  setValueAtTime(v: number, t: number): unknown;
  linearRampToValueAtTime(v: number, t: number): unknown;
  cancelScheduledValues(t: number): unknown;
}
export interface AudioNodeLike {
  connect(dest: never): unknown;
  disconnect(): void;
}
export interface AudioGainLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}
export interface AudioBufferLike {
  readonly duration: number;
}
export interface AudioSourceLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  onended: ((ev: Event) => unknown) | null;
  start(when: number, offset?: number): void;
  stop(when?: number): void;
}
export interface AudioOscillatorLike extends AudioNodeLike {
  type: string;
  readonly frequency: AudioParamLike;
  onended: ((ev: Event) => unknown) | null;
  start(when: number): void;
  stop(when?: number): void;
}
export interface GameAudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  onstatechange: ((ev: Event) => unknown) | null;
  resume(): Promise<void>;
  close(): Promise<void>;
  createGain(): AudioGainLike;
  createBufferSource(): AudioSourceLike;
  createOscillator(): AudioOscillatorLike;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
}

export interface MusicAsset {
  id: Exclude<MusicChoice, 'off'>;
  /** 本地同源 URL；空串或外部地址在构造时忽略。 */
  url: string;
}

export interface GameAudioPrefs {
  muted: boolean;
  volume: number;
  music: MusicChoice;
}

export type GameAudioState = 'locked' | 'unlocking' | 'ready' | 'blocked' | 'unavailable' | 'disposed';

export interface GameAudioStatus {
  state: GameAudioState;
  muted: boolean;
  volume: number;
  choice: MusicChoice;
  /** BGM 节点正在循环；静音时仍为 true（只是总线增益为 0）。 */
  playing: boolean;
  loading: boolean;
  /** 当前曲目加载/解码失败；UI 只显示不可用，不抛错。 */
  failedChoice: MusicChoice | null;
  /** 有音乐资源（公开构建为空）。 */
  available: boolean;
  /** 已开始的 BGM 节点次数（测试断言切页不重启）。 */
  starts: number;
}

export interface GameAudioDeps {
  /** 测试可显式传 []；运行时只读受信的本地资源索引。 */
  sfxAssets?: readonly SfxAsset[];
  /** 必须在用户手势内同步调用；抛错视为不可用。 */
  createContext: () => GameAudioContextLike;
  load: (url: string) => Promise<ArrayBuffer>;
  wait?: (ms: number) => Promise<void>;
  unlockTimeoutMs?: number;
  /** 主总线接到输出；默认直连 destination。 */
  connectOutput?: (ctx: GameAudioContextLike, bus: AudioGainLike) => void;
}

/** 机台音效类别：投币、押分加减、启动、跑灯、停格、水果中奖、积分中奖、拒绝。 */
export type SfxKind = 'coin' | 'bet-up' | 'bet-down' | 'start' | 'tick' | 'stop' | 'fruit-win' | 'point-win' | 'reject';

const BGM_PEAK = 0.5;
const SFX_PEAK = 0.09;
const STOP_FADE = 0.03;
const BGM_FADE = 0.35;

export function browserGameAudioDeps(): GameAudioDeps {
  return {
    createContext: () => {
      const Ctor = (globalThis as { AudioContext?: new () => GameAudioContextLike }).AudioContext;
      if (Ctor === undefined) throw new Error('no AudioContext');
      return new Ctor();
    },
    load: async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`http ${res.status}`);
      return res.arrayBuffer();
    },
  };
}

/** 只接受本地同源相对地址；与序章音频同一规则，但这里不依赖其播放器。 */
function localUrl(url: string): boolean {
  if (typeof url !== 'string' || url === '' || /[\u0000-\u0020\u007f\\]/.test(url)) return false;
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) return false;
  try {
    const base = 'wss://local.invalid/p/';
    return new URL(url, base).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

interface Bgm {
  choice: Exclude<MusicChoice, 'off'>;
  src: AudioSourceLike;
  gain: AudioGainLike;
  at: number;
  offset: number;
}

interface Tone {
  osc: AudioOscillatorLike;
  gain: AudioGainLike;
}

interface Sample { src: AudioSourceLike; gain: AudioGainLike }

export class GameAudio {
  private readonly assets: ReadonlyMap<string, string>;
  private readonly prefs: GameAudioPrefs;
  private readonly deps: GameAudioDeps;
  private ctx: GameAudioContextLike | null = null;
  private bus: AudioGainLike | null = null;
  private sfxBus: AudioGainLike | null = null;
  private state: GameAudioState = 'locked';
  private choice: MusicChoice;
  private readonly buffers = new Map<string, AudioBufferLike>();
  private readonly pending = new Set<string>();
  private failedChoice: MusicChoice | null = null;
  private loading: MusicChoice | null = null;
  private bgm: Bgm | null = null;
  /** 暂停位置（秒）；恢复时从这里继续，不从 0 重启。 */
  private resumeAt = 0;
  private starts = 0;
  private readonly suspended = new Set<string>();
  private readonly tones = new Set<Tone>();
  private readonly seen = new Set<string>();
  private readonly seenOrder: string[] = [];
  private gen = 0;
  private disposed = false;
  private readonly sampleBuffers = new Map<SampleKind, AudioBufferLike>();
  private readonly sampleLoads = new Set<SampleKind>();
  private readonly samples = new Map<SampleKind, Sample>();

  constructor(assets: readonly MusicAsset[], prefs: GameAudioPrefs, deps: GameAudioDeps) {
    const map = new Map<string, string>();
    for (const a of assets) if (localUrl(a.url) && !map.has(a.id)) map.set(a.id, a.url);
    this.assets = map;
    this.prefs = { ...prefs, volume: Math.min(100, Math.max(0, Math.round(prefs.volume))) };
    this.choice = prefs.music;
    this.deps = deps;
  }

  get available(): boolean {
    return this.assets.size > 0;
  }

  status(): GameAudioStatus {
    return {
      state: this.state,
      muted: this.prefs.muted,
      volume: this.prefs.volume,
      choice: this.choice,
      playing: this.bgm !== null,
      loading: this.loading !== null,
      failedChoice: this.failedChoice,
      available: this.available,
      starts: this.starts,
    };
  }

  /** 在点击等可信手势内调用；可重复调用以重试被拒绝的自动播放或失败曲目。 */
  async unlock(): Promise<GameAudioStatus> {
    if (this.disposed || this.state === 'unlocking') return this.status();
    if (this.state === 'ready' && this.ctx?.state === 'running') {
      this.loadSamples();
      if (this.failedChoice === this.choice) this.failedChoice = null;
      this.ensureBgm();
      return this.status();
    }
    if (this.ctx === null) {
      try {
        this.ctx = this.deps.createContext();
      } catch {
        this.setState('unavailable');
        return this.status();
      }
      const ctx = this.ctx;
      this.bus = ctx.createGain();
      this.bus.gain.value = this.level();
      (this.deps.connectOutput ?? ((c, b) => b.connect(c.destination as never)))(ctx, this.bus);
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = this.level();
      this.sfxBus.connect(this.bus as never);
      ctx.onstatechange = () => {
        if (this.ctx !== ctx || this.disposed) return;
        if (ctx.state !== 'running' && this.state === 'ready') {
          this.stopSfx();
          this.stopBgm(STOP_FADE, true);
          this.setState('blocked');
        } else if (ctx.state === 'running' && this.state === 'blocked') {
          this.setState('ready');
          this.loadSamples();
          this.ensureBgm();
        }
      };
    }
    const ctx = this.ctx;
    const gen = this.gen;
    this.setState('unlocking');
    const wait = this.deps.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    await Promise.race([ctx.resume().catch(() => undefined), wait(this.deps.unlockTimeoutMs ?? 1500)]);
    if (gen !== this.gen) return this.status();
    if (ctx.state !== 'running') {
      this.setState('blocked');
      return this.status();
    }
    this.setState('ready');
    this.loadSamples();
    if (this.failedChoice === this.choice) this.failedChoice = null;
    this.ensureBgm();
    return this.status();
  }

  setPrefs(next: Partial<GameAudioPrefs>): void {
    if (this.disposed) return;
    const wasMuted = this.prefs.muted;
    const nextVolume = next.volume ?? this.prefs.volume;
    Object.assign(this.prefs, next, { volume: Math.min(100, Math.max(0, Math.round(nextVolume))) });
    if (next.music !== undefined && next.music !== this.choice) this.choice = next.music;
    if (this.ctx !== null) {
      const now = this.ctx.currentTime;
      for (const bus of [this.bus, this.sfxBus]) {
        if (bus === null) continue;
        bus.gain.cancelScheduledValues(now);
        bus.gain.setValueAtTime(bus.gain.value, now);
        bus.gain.linearRampToValueAtTime(this.level(), now + STOP_FADE);
      }
    }
    if ((!wasMuted && this.prefs.muted) || this.prefs.volume === 0) this.stopSfx();
    // 取消静音后补上当前曲目；静音时不重建节点，只把总线压到 0。
    if (wasMuted && !this.prefs.muted) this.ensureBgm();
    this.emit();
  }

  /** 切换曲目或关闭；同一曲目重复选择不重启。 */
  setChoice(next: MusicChoice): void {
    if (this.disposed || next === this.choice) {
      if (this.failedChoice === this.choice) this.failedChoice = null;
      this.ensureBgm();
      this.emit();
      return;
    }
    this.choice = next;
    this.failedChoice = null;
    this.resumeAt = 0;
    this.stopBgm(STOP_FADE, false);
    this.emit();
    this.ensureBgm();
  }

  /** 暂停（序章、页面隐藏）：保留进度，恢复时从原位置继续。 */
  suspend(reason: string): void {
    if (this.disposed) return;
    this.suspended.add(reason);
    this.stopSfx();
    this.stopBgm(STOP_FADE, true);
    this.emit();
  }

  resume(reason: string): void {
    if (this.disposed) return;
    if (!this.suspended.delete(reason)) return;
    this.ensureBgm();
    this.emit();
  }

  /** 按稳定 key 只播一次；同一事件重渲染/重复回调不会叠加。 */
  playOnce(key: string, kind: SfxKind): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > 256) {
      const old = this.seenOrder.shift();
      if (old !== undefined) this.seen.delete(old);
    }
    this.sfx(kind);
    return true;
  }

  sfx(kind: SfxKind): void {
    // 停格/新局即使此时不可播放，也必须撤销上一局循环。
    if (kind === 'stop' || kind === 'start') this.stopSample('spin-loop');
    const ctx = this.ctx;
    if (ctx === null || this.state !== 'ready' || ctx.state !== 'running') return;
    if (this.prefs.muted || this.prefs.volume <= 0 || this.suspended.size > 0) return;
    const now = ctx.currentTime;
    switch (kind) {
      case 'coin':
        if (this.playSample('coin')) break;
        this.tone(now, 1046, 0.055, 'sine', 1318);
        this.tone(now + 0.06, 1568, 0.07, 'sine', 1568);
        break;
      case 'bet-up':
        this.tone(now, 660, 0.05, 'square', 880);
        break;
      case 'bet-down':
        this.tone(now, 520, 0.05, 'square', 390);
        break;
      case 'start':
        this.tone(now, 196, 0.12, 'triangle', 294);
        this.tone(now + 0.1, 392, 0.18, 'triangle', 523);
        break;
      case 'tick':
        if (this.playSample('spin-loop')) break;
        this.tone(now, 1400, 0.012, 'square', 1400, 0.045);
        break;
      case 'stop':
        this.tone(now, 440, 0.09, 'triangle', 440);
        this.tone(now + 0.1, 880, 0.14, 'triangle', 880);
        break;
      case 'fruit-win':
        this.tone(now, 523, 0.09, 'sine', 523);
        this.tone(now + 0.09, 659, 0.09, 'sine', 659);
        this.tone(now + 0.18, 784, 0.1, 'sine', 784);
        this.tone(now + 0.27, 1047, 0.16, 'sine', 1047);
        break;
      case 'point-win':
        this.tone(now, 784, 0.07, 'triangle', 784);
        this.tone(now + 0.07, 988, 0.07, 'triangle', 988);
        this.tone(now + 0.14, 1319, 0.14, 'triangle', 1319);
        break;
      case 'reject':
        this.tone(now, 180, 0.1, 'sawtooth', 140, 0.06);
        break;
    }
  }

  /** 离开水果机、页面隐藏或静音时立即收掉短音，避免残响。 */
  stopSfx(): void {
    for (const kind of [...this.samples.keys()]) this.stopSample(kind);
    const ctx = this.ctx;
    if (ctx === null) return;
    const now = ctx.currentTime;
    for (const t of [...this.tones]) {
      this.tones.delete(t);
      try {
        t.gain.gain.cancelScheduledValues(now);
        t.gain.gain.setValueAtTime(t.gain.gain.value, now);
        t.gain.gain.linearRampToValueAtTime(0, now + 0.015);
        t.osc.stop(now + 0.015);
      } catch {
        try { t.osc.disconnect(); } catch { /* 已断开。 */ }
        try { t.gain.disconnect(); } catch { /* 已断开。 */ }
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gen++;
    this.stopSfx();
    this.stopBgm(0, false);
    this.state = 'disposed';
    this.buffers.clear();
    this.sampleBuffers.clear();
    if (this.ctx !== null) {
      this.ctx.onstatechange = null;
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
    this.bus = null;
    this.sfxBus = null;
    this.emit();
  }

  private level(): number {
    return this.prefs.muted ? 0 : this.prefs.volume / 100;
  }

  private setState(s: GameAudioState): void {
    this.state = s;
    this.emit();
  }

  private emit(): void {
    // App 在构造后接管；引擎不依赖 DOM。
    this.onChange?.(this.status());
  }

  /** App 注入的状态通知；只在状态真的变化时重绘音乐控件。 */
  onChange: ((s: GameAudioStatus) => void) | null = null;

  private ensureBgm(): void {
    if (!this.available || this.disposed || this.state !== 'ready' || this.choice === 'off') return;
    if (this.suspended.size > 0 || this.ctx?.state !== 'running') return;
    const choice = this.choice;
    if (this.bgm !== null && this.bgm.choice === choice) return;
    const buf = this.buffers.get(choice);
    if (buf === undefined) {
      this.loadTrack(choice);
      return;
    }
    this.startBgm(choice, buf);
  }

  private loadTrack(choice: Exclude<MusicChoice, 'off'>): void {
    if (this.buffers.has(choice) || this.pending.has(choice) || this.failedChoice === choice) return;
    const url = this.assets.get(choice);
    if (url === undefined) {
      this.failedChoice = choice;
      this.emit();
      return;
    }
    const gen = this.gen;
    this.pending.add(choice);
    this.loading = choice;
    this.emit();
    void (async () => {
      try {
        const data = await this.deps.load(url);
        const ctx = this.ctx;
        if (ctx === null || gen !== this.gen) return;
        const buf = await ctx.decodeAudioData(data);
        if (gen !== this.gen) return;
        this.buffers.set(choice, buf);
        this.failedChoice = null;
      } catch {
        if (gen !== this.gen) return;
        this.failedChoice = choice;
      } finally {
        if (gen === this.gen) {
          this.pending.delete(choice);
          if (this.loading === choice) this.loading = null;
          if (this.choice === choice && this.failedChoice !== choice) this.ensureBgm();
          this.emit();
        }
      }
    })();
  }

  private startBgm(choice: Exclude<MusicChoice, 'off'>, buf: AudioBufferLike): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    this.stopBgm(0, false);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = buf.duration;
    src.connect(gain as never);
    gain.connect((this.bus ?? ctx.destination) as never);
    const offset = buf.duration > 0 ? this.resumeAt % buf.duration : 0;
    this.resumeAt = 0;
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(BGM_PEAK, now + 0.4);
    const node: Bgm = { choice, src, gain, at: now, offset };
    src.onended = () => {
      if (this.bgm === node) this.bgm = null;
      src.onended = null;
      try { src.disconnect(); } catch { /* 已断开。 */ }
      try { gain.disconnect(); } catch { /* 已断开。 */ }
      this.emit();
    };
    src.start(now, offset);
    this.bgm = node;
    this.starts++;
    this.emit();
  }

  private stopBgm(fade: number, keepPosition: boolean): void {
    const node = this.bgm;
    if (node === null) return;
    this.bgm = null;
    node.src.onended = null;
    const ctx = this.ctx;
    if (ctx !== null) {
      const now = ctx.currentTime;
      if (keepPosition) {
        const duration = node.src.buffer?.duration ?? 0;
        const played = node.offset + Math.max(0, now - node.at);
        this.resumeAt = duration > 0 ? played % duration : 0;
      }
      try {
        node.gain.gain.cancelScheduledValues(now);
        node.gain.gain.setValueAtTime(node.gain.gain.value, now);
        node.gain.gain.linearRampToValueAtTime(0, now + fade);
        node.src.stop(now + fade);
      } catch {
        try { node.src.disconnect(); } catch { /* 已断开。 */ }
        try { node.gain.disconnect(); } catch { /* 已断开。 */ }
        this.emit();
        return;
      }
      const src = node.src;
      const gain = node.gain;
      src.onended = () => {
        src.onended = null;
        try { src.disconnect(); } catch { /* 已断开。 */ }
        try { gain.disconnect(); } catch { /* 已断开。 */ }
      };
    }
    this.emit();
  }

  /** 只预载，不在异步完成时播放：停止/离页后的旧事件永远不会补响。 */
  private loadSamples(): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const gen = this.gen;
    for (const asset of this.deps.sfxAssets ?? gameSfxAssets()) {
      if (!localUrl(asset.url) || this.sampleLoads.has(asset.id)) continue;
      this.sampleLoads.add(asset.id);
      void (async () => {
        try {
          const data = await this.deps.load(asset.url);
          if (gen !== this.gen) return;
          const buffer = await ctx.decodeAudioData(data);
          if (gen === this.gen && Number.isFinite(buffer.duration) && buffer.duration > 0) {
            this.sampleBuffers.set(asset.id, buffer);
          }
        } catch { /* 私有文件缺失/解码失败，事件继续用原合成音。 */ }
      })();
    }
  }

  private playSample(kind: SampleKind): boolean {
    const ctx = this.ctx;
    const buffer = this.sampleBuffers.get(kind);
    if (ctx === null || this.sfxBus === null || buffer === undefined) return false;
    if (kind === 'spin-loop' && this.samples.has(kind)) return true;
    // 连续投币仅保留当前短音；加速到120ms也不会累积整段录音。
    this.stopSample(kind);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buffer;
    src.loop = kind === 'spin-loop';
    src.loopStart = 0;
    src.loopEnd = buffer.duration;
    src.connect(gain as never);
    gain.connect(this.sfxBus as never);
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(kind === 'spin-loop' ? 0.55 : 0.8, now + 0.005);
    const node = { src, gain };
    src.onended = () => {
      if (this.samples.get(kind) === node) this.samples.delete(kind);
      src.onended = null;
      src.disconnect();
      gain.disconnect();
    };
    this.samples.set(kind, node);
    src.start(now);
    return true;
  }

  private stopSample(kind: SampleKind): void {
    const node = this.samples.get(kind);
    if (node === undefined) return;
    this.samples.delete(kind);
    const now = this.ctx?.currentTime ?? 0;
    try {
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setValueAtTime(node.gain.gain.value, now);
      node.gain.gain.linearRampToValueAtTime(0, now + 0.015);
      node.src.stop(now + 0.015);
    } catch {
      node.src.onended = null;
      node.src.disconnect();
      node.gain.disconnect();
    }
  }

  private tone(when: number, hz: number, seconds: number, type: string, endHz: number, peak = SFX_PEAK): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (ctx === null || bus === null) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, hz), when);
    if (endHz !== hz) osc.frequency.linearRampToValueAtTime(Math.max(20, endHz), when + seconds);
    osc.connect(gain as never);
    gain.connect(bus as never);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.008);
    gain.gain.linearRampToValueAtTime(0.0001, when + seconds);
    const node: Tone = { osc, gain };
    this.tones.add(node);
    osc.onended = () => {
      this.tones.delete(node);
      osc.onended = null;
      try { osc.disconnect(); } catch { /* 已断开。 */ }
      try { gain.disconnect(); } catch { /* 已断开。 */ }
    };
    osc.start(when);
    osc.stop(when + seconds + 0.01);
  }
}
