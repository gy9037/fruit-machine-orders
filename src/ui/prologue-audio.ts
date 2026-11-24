// 序章音频（#119 A 段）：清单契约＋真实 Web Audio 播放器。只跟随序章演出游标（镜内毫秒），不持有自己的演出时钟，
// 与 Game 计时、订单计时和存档无关。播放器只读调用方给的已提交事实，没有任何业务回调：音源 ended、淡出结束都只释放节点，
// 不推进镜头、不放行 05 停点、不写教学／交易／入群／发送。播放失败只改状态文字，字幕与操作照常。
// 时间与门控沿开场音频规格 v0.4（§3.3 中断原则、§5 Cue sheet、§6.1 事实门控）；清单状态 fixture／candidate 均不是最终听审。

import { lineMs } from './prologue-player';
import { PROLOGUE_SHOTS } from './views/prologue';

export type AudioLayer = 'vo' | 'sfx' | 'amb' | 'mus';
/** fixture：公开合成夹具；candidate：本地候选、未听审／非最终；final：仅用户听审与权利登记通过后使用。 */
export type ManifestStatus = 'fixture' | 'candidate' | 'final';

/**
 * 只读事实（由系统已提交状态派生，播放器不判断真假）：
 * fruitLanded 06 同次试机已提交且有可用整果；selfTasted 07 合法自食事务已提交；visitOpen 08 当前确有可接待来访。
 */
export type AudioFact = 'fruitLanded' | 'selfTasted' | 'visitOpen';

export interface AudioFacts {
  fruitLanded: boolean;
  selfTasted: boolean;
  visitOpen: boolean;
  /** 实际果种（06/07 变体适配）；未知为 null。 */
  fruit: string | null;
}

export const NO_FACTS: AudioFacts = { fruitLanded: false, selfTasted: false, visitOpen: false, fruit: null };

export interface AudioAsset {
  id: string;
  /** 本地同源相对地址；不接受外部或带协议的地址。 */
  url: string;
}

export interface AudioCue {
  id: string;
  /** 镜号 '01'—'09'。 */
  shot: string;
  asset: string;
  layer: AudioLayer;
  /** 镜内起止（秒，左闭右开）。VO 的 end 是收音窗口：解码后超窗则阻止播放并上报，不加速、不截断。 */
  start: number;
  end: number;
  /** 资源内起点（秒），默认 0。 */
  offset?: number;
  /** 对应字幕台词 ID；仅 VO 填写，须与本镜字幕一致。 */
  line?: string;
  speaker?: string;
  requires?: readonly AudioFact[];
  /** 仅某果种可用的变体（如 07 剥皮声）；实际果种不符时不播。 */
  fruit?: string;
  /** 只在 amb／mus 上可循环，持续到 end。 */
  loop?: boolean;
  /** 与被“减少动态”省略的动作逐个绑定的节拍声。 */
  motion?: boolean;
  gain?: number;
  fadeIn?: number;
  fadeOut?: number;
}

export interface AudioManifest {
  version: string;
  status: ManifestStatus;
  assets: readonly AudioAsset[];
  cues: readonly AudioCue[];
}

const LAYERS: readonly AudioLayer[] = ['vo', 'sfx', 'amb', 'mus'];
const FACTS: readonly AudioFact[] = ['fruitLanded', 'selfTasted', 'visitOpen'];
/** 06—08 的台词与动作声必须带的事实门（§6.1）；09 只是未发草稿，不设成功事实，也没有任何成功类声音入口。 */
const SHOT_GATES: Record<string, readonly AudioFact[]> = {
  '06': ['fruitLanded'],
  '07': ['selfTasted'],
  '08': ['selfTasted', 'visitOpen'],
};
/**
 * 果种专属演出的已获批版本（§5.7、§6.1“07 果种适配”、AC06）：07 的画面与字幕是剥橘子／尝一瓣，只有橘子版本获批；
 * 其他果种须先由叙事／美术批准兼容版本并在此登记，清单里只填 fruit 不算兼容。没有获批版本即整段不播。
 */
const FRUIT_VERSIONS: Record<string, readonly string[]> = { '07': ['orange'] };
/** 台词与动作声依赖实际果种的镜（§6.1）：果种未知时不播；06 出果代理音须与实际果种对应。 */
const FRUIT_SHOTS: readonly string[] = ['06', '07'];
/** 台词须在下一字幕／切镜前至少 0.2 秒收完（§3.3）。 */
export const VO_TAIL = 0.2;
const EPS = 1e-6;

/**
 * 某句 VO 的允许窗口：字幕实际出现起，到下一字幕或切镜前 VO_TAIL 秒。时间与游标同一坐标：按 StoryPlayer 的 lineMs
 * （样片间隔与阅读下限取大者）累加，而不是样片标称 at／duration（如 02 第二句实际 4.08 秒才出现）。
 */
export function voWindow(shotId: string, line: string): { start: number; end: number } | null {
  const n = PROLOGUE_SHOTS.findIndex((s) => s.id === shotId);
  const i = n < 0 ? -1 : PROLOGUE_SHOTS[n]!.captions.findIndex((c) => c.id === line);
  if (i < 0) return null;
  return { start: storyCursorMs(n, i, 0) / 1000, end: storyCursorMs(n, i + 1, 0) / 1000 - VO_TAIL };
}

/** 镜的实际演出秒数（各句 lineMs 之和）；Cue 起止以它为界，与游标同一坐标。 */
function shotSeconds(n: number): number {
  return storyCursorMs(n, PROLOGUE_SHOTS[n]!.captions.length, 0) / 1000;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** 错误信息里的值：只用 JSON 表示，不调用值自身的 toString（普通 JSON 对象也可能带 "toString": null）。 */
function label(v: unknown): string {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v) ?? typeof v;
  } catch {
    return typeof v;
  }
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFacts = (v: unknown): v is readonly AudioFact[] => Array.isArray(v) && v.every((f) => FACTS.some((x) => x === f));

/**
 * 本地同源相对地址：拒绝带协议、带 authority（// 起头）、反斜杠，以及 URL 解析会静默剥除的前后空白／控制字符
 * （否则 " https://x" 或 "h\ttps://x" 会被解析成外部地址）；最后再按 URL 规范对占位基址解析，结果须仍在该基址同源。
 * 文件名里的空格请用 %20。
 */
export function isLocalAudioUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url === '' || /[\u0000-\u0020\u007f\\]/.test(url)) return false;
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) return false;
  // 仅URL语法校验的special-scheme基址，从不请求；避免把占位HTTP引用带入零外链构建。
  // wss与http使用相同authority/路径规范化，且具有可比较origin（不能用opaque/file origin）。
  const base = 'wss://local.invalid/p/';
  try {
    return new URL(url, base).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

/** 校验清单；任何错误都整体拒绝，调用方以无声＋字幕继续。 */
export function validateAudioManifest(raw: unknown): { ok: true; manifest: AudioManifest } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const m = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof AudioManifest, unknown>>;
  if (typeof m.version !== 'string' || m.version === '') errors.push('version 缺失');
  if (m.status !== 'fixture' && m.status !== 'candidate' && m.status !== 'final') errors.push('status 须为 fixture／candidate／final');
  const assets: readonly unknown[] = Array.isArray(m.assets) ? m.assets : (errors.push('assets 须为数组'), []);
  const cues: readonly unknown[] = Array.isArray(m.cues) ? m.cues : (errors.push('cues 须为数组'), []);
  const assetIds = new Set<string>();
  for (const [n, a] of assets.entries()) {
    if (!isObj(a)) {
      errors.push(`资源 #${n} 须为对象`);
      continue;
    }
    if (typeof a.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(a.id)) errors.push(`资源 ID 无效：${label(a.id)}`);
    else if (assetIds.has(a.id)) errors.push(`资源 ID 重复：${a.id}`);
    else assetIds.add(a.id);
    if (!isLocalAudioUrl(a.url)) errors.push(`资源 ${label(a.id)} 地址须为本地相对地址`);
  }
  const cueIds = new Set<string>();
  const vo = new Map<string, Array<{ id: string; start: number; end: number }>>();
  for (const [n, c] of cues.entries()) {
    if (!isObj(c)) {
      errors.push(`Cue #${n} 须为对象`);
      continue;
    }
    const id = typeof c.id === 'string' && c.id !== '' ? c.id : (errors.push('Cue 缺 ID'), '?');
    if (cueIds.has(id)) errors.push(`Cue ID 重复：${id}`);
    cueIds.add(id);
    const shotIndex = PROLOGUE_SHOTS.findIndex((s) => s.id === c.shot);
    const shot = PROLOGUE_SHOTS[shotIndex];
    if (shot === undefined) {
      errors.push(`${id}：镜号无效`);
      continue;
    }
    const length = shotSeconds(shotIndex);
    if (typeof c.asset !== 'string' || !assetIds.has(c.asset)) errors.push(`${id}：引用了未登记资源`);
    if (!LAYERS.some((l) => l === c.layer)) errors.push(`${id}：层无效`);
    if (!isNum(c.start) || !isNum(c.end) || c.start < 0 || c.end <= c.start || c.end > length + EPS) {
      errors.push(`${id}：起止须满足 0 ≤ start < end ≤ 镜长 ${length}`);
      continue;
    }
    if (c.offset !== undefined && (!isNum(c.offset) || c.offset < 0)) errors.push(`${id}：offset 须为非负数`);
    if (c.gain !== undefined && (!isNum(c.gain) || c.gain < 0 || c.gain > 1)) errors.push(`${id}：gain 须在 0—1`);
    for (const f of [c.fadeIn, c.fadeOut]) if (f !== undefined && (!isNum(f) || f < 0 || f > c.end - c.start)) errors.push(`${id}：淡入出超出区间`);
    if (c.loop === true && c.layer !== 'amb' && c.layer !== 'mus') errors.push(`${id}：只有环境与音乐可循环`);
    // 只有省略表示无门；null、对象、字符串或未知事实都是无效门，此时不再核对依赖它的必需门。
    const requires = c.requires === undefined ? [] : c.requires;
    if (!isFacts(requires)) errors.push(`${id}：事实门无效`);
    else if (c.layer === 'vo' || c.layer === 'sfx') {
      for (const need of SHOT_GATES[shot.id] ?? []) if (!requires.includes(need)) errors.push(`${id}：${shot.id} 镜台词／动作声须带事实门 ${need}`);
    }
    if (c.fruit !== undefined && (typeof c.fruit !== 'string' || c.fruit === '')) errors.push(`${id}：fruit 须为果种 ID`);
    else if (c.layer === 'vo' || c.layer === 'sfx') {
      const approved = FRUIT_VERSIONS[shot.id];
      if (approved !== undefined && c.fruit === undefined) errors.push(`${id}：${shot.id} 镜台词／动作声须标注已获批果种版本（${approved.join('／')}）`);
      else if (approved !== undefined && !approved.some((f) => f === c.fruit)) errors.push(`${id}：${shot.id} 镜果种版本 ${label(c.fruit)} 未获批`);
      if (shot.id === '06' && c.layer === 'sfx' && c.fruit === undefined) errors.push(`${id}：06 镜出果声须标注对应果种`);
    }
    if (c.layer === 'vo') {
      const cap = shot.captions.find((x) => x.id !== null && x.id === c.line);
      const win = typeof c.line === 'string' ? voWindow(shot.id, c.line) : null;
      if (cap === undefined || win === null) {
        errors.push(`${id}：VO 须对应本镜字幕台词 ID`);
        continue;
      }
      if (c.speaker !== undefined && c.speaker !== cap.speaker) errors.push(`${id}：说话人与字幕不一致`);
      if (c.start < win.start - EPS) errors.push(`${id}：VO 早于字幕出现`);
      if (c.end > win.end + EPS) errors.push(`${id}：VO 窗口越过下一字幕／切镜前 ${VO_TAIL} 秒`);
      const list = vo.get(shot.id) ?? [];
      for (const o of list) if (c.start < o.end && o.start < c.end) errors.push(`${id}：与 ${o.id} 台词重叠`);
      list.push({ id, start: c.start, end: c.end });
      vo.set(shot.id, list);
    } else if (c.line !== undefined || c.speaker !== undefined) errors.push(`${id}：非 VO 不能绑定台词`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, manifest: m as AudioManifest };
}

export interface TimingIssue {
  cue: string;
  line: string | null;
  /** 解码后需占用的秒数与允许窗口秒数。 */
  length: number;
  window: number;
}

/** 解码后 VO／SFX 实长超出其窗口的 Cue（如当前 03/07 候选）。有问题时不能标为“已对时”，播放器阻止该 Cue。 */
export function timingIssues(manifest: AudioManifest, durations: ReadonlyMap<string, number>): TimingIssue[] {
  const out: TimingIssue[] = [];
  for (const c of manifest.cues) {
    const d = durations.get(c.asset);
    if (d === undefined || c.loop === true || c.layer === 'amb' || c.layer === 'mus') continue;
    const length = d - (c.offset ?? 0);
    if (length > c.end - c.start + 1e-3) out.push({ cue: c.id, line: c.line ?? null, length, window: c.end - c.start });
  }
  return out;
}

/** 镜内演出毫秒：本镜已播完的句段时长之和加当前句已播时长（与 StoryPlayer 的单调演出时钟一致）。 */
export function storyCursorMs(shot: number, line: number, lineElapsedMs: number): number {
  let t = 0;
  for (let i = 0; i < line; i++) t += lineMs(shot, i);
  return t + Math.max(0, lineElapsedMs);
}

// —— 最小 Web Audio 形状：真实 AudioContext 结构上满足；测试可用假节点 ——

export interface ParamLike {
  value: number;
  setValueAtTime(v: number, t: number): unknown;
  linearRampToValueAtTime(v: number, t: number): unknown;
  cancelScheduledValues(t: number): unknown;
}
export interface NodeLike {
  connect(dest: never): unknown;
  disconnect(): void;
}
export interface GainLike extends NodeLike {
  readonly gain: ParamLike;
}
export interface BufferLike {
  readonly duration: number;
}
export interface SourceLike extends NodeLike {
  buffer: BufferLike | null;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  onended: ((ev: Event) => unknown) | null;
  start(when: number, offset?: number): void;
  stop(when?: number): void;
}
export interface ContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  onstatechange: ((ev: Event) => unknown) | null;
  resume(): Promise<void>;
  close(): Promise<void>;
  createGain(): GainLike;
  createBufferSource(): SourceLike;
  decodeAudioData(data: ArrayBuffer): Promise<BufferLike>;
}

export interface AudioCursor {
  /** 呈现实例：每次打开／重看序章换一个。 */
  instance: number;
  /**
   * 连续演出段：调用方每次显式翻镜（prev／next／more／跳过／重播本镜，包括首镜 prev 回到同镜 t=0）都递增；
   * 自动换句、自动换镜、暂停续播、隐藏恢复保持不变。同镜 take 变化即新到访（从头重听），不变则按续播接偏移。
   */
  take: number;
  shot: string;
  /** 镜内实时毫秒（见 storyCursorMs）：当前句已播须为 elapsed + (now − startedAt)，不能只用暂停时才更新的 elapsed。 */
  t: number;
  playing: boolean;
}

export interface AudioPrefs {
  muted: boolean;
  /** 0—100，沿 persistence/settings。 */
  volume: number;
  reducedMotion: boolean;
}

/** locked 未开声；blocked 浏览器拒绝或被系统挂起；unavailable 无 Web Audio。 */
export type AudioState = 'locked' | 'unlocking' | 'ready' | 'blocked' | 'unavailable' | 'disposed';

export interface AudioStatus {
  state: AudioState;
  muted: boolean;
  volume: number;
  manifest: { version: string; status: ManifestStatus };
  loading: number;
  /** 加载或解码失败的资源 ID → 原因。 */
  failed: Record<string, string>;
  /** 解码后超窗、被阻止的 Cue。 */
  timing: TimingIssue[];
  /** 当前镜因事实／果种／减少动态未播放的 Cue。 */
  held: string[];
  /** 当前排程中的音源数（含未到点）。 */
  active: number;
}

export interface PrologueAudioDeps {
  /** 必须在用户手势内同步调用；抛错视为不可用。 */
  createContext: () => ContextLike;
  load: (url: string) => Promise<ArrayBuffer>;
  /** 当前演出游标；null 表示未在播镜头（退出、停点或结束）。每次排程都现读，开声／加载晚到时不会用过期位置。 */
  cursor: () => AudioCursor | null;
  facts: () => AudioFacts;
  onStatus?: (s: AudioStatus) => void;
  /** 主总线接到输出；默认直连 destination（QA 页可在此插入分析节点，不改播放路径）。 */
  connectOutput?: (ctx: ContextLike, bus: GainLike) => void;
  /** 等待 resume 的上限（浏览器拒绝时 resume 可能一直挂起）。 */
  wait?: (ms: number) => Promise<void>;
  unlockTimeoutMs?: number;
}

export function browserAudioDeps(cursor: () => AudioCursor | null, facts: () => AudioFacts, onStatus?: (s: AudioStatus) => void): PrologueAudioDeps {
  return {
    cursor,
    createContext: () => {
      const Ctor = (globalThis as { AudioContext?: new () => ContextLike }).AudioContext;
      if (Ctor === undefined) throw new Error('no AudioContext');
      return new Ctor();
    },
    load: async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`http ${res.status}`);
      return res.arrayBuffer();
    },
    facts,
    ...(onStatus ? { onStatus } : {}),
  };
}

/** 暂停／切镜／静音的防点击淡出（§3.3：20—50 ms）。 */
const STOP_FADE = 0.03;
/** 游标与音频时钟偏差在此范围内视为连续，不重排。 */
const DRIFT_MS = 300;
/** 播到镜尾、资源仍有余量的声床（环境或音乐）多保持至多此秒数，等换镜通知到达后沿用同一节点；不衔接时换镜即淡出（§3.3 最迟 100 ms）。 */
const BED_HOLD = 0.1;

interface Voice {
  /** 当前归属的 Cue；跨镜衔接的声床改挂到新镜 Cue。 */
  cue: AudioCue;
  src: SourceLike;
  gain: GainLike;
  /** 音频时钟上的开始时刻与开始时的 Cue 内位置（秒）。 */
  at: number;
  entry: number;
  /** 已排的停止时刻；null 为播完自停。 */
  stop: number | null;
  /** at 时刻的资源内位置（秒，不含 Cue offset、循环不取模）；与音频时钟一起给出节点真实播到哪里。 */
  pos0: number;
}

interface Run {
  visit: number;
  t0: number;
  c0: number;
  instance: number;
  take: number;
  shot: string;
}

export class PrologueAudio {
  private readonly manifest: AudioManifest;
  private readonly deps: PrologueAudioDeps;
  private ctx: ContextLike | null = null;
  private bus: GainLike | null = null;
  private state: AudioState = 'locked';
  private prefs: AudioPrefs;
  private readonly buffers = new Map<string, BufferLike>();
  private readonly failed: Record<string, string> = {};
  private loading = 0;
  private readonly pending = new Set<string>();
  private gen = 0;
  /** 镜头到访序号：换实例或换镜即新到访；同镜暂停续播不变。 */
  private visit = 0;
  private visitKey = '';
  private voices: Voice[] = [];
  private run: Run | null = null;
  /** 本次到访已经开始响过的一次性 Cue；续播不重放。 */
  private heard = new Set<string>();
  /** 暂停时正说到一半的 VO：同一位置续播时从偏移继续。 */
  private paused: { visit: number; t: number; vo: Set<string> } | null = null;
  /**
   * 本次到访里经普通连续切镜延续的声床：Cue ID → 该 Cue 起点处同一声床已累计的演出秒数（未取模）。
   * 按演出游标推算、与是否有发声节点无关：静音、未开声、资源未到时演出照走也累计，暂停时游标冻结也冻结。
   * 任何重建（开声、取消静音、续播、晚到资源、漂移重排）都由此接上位置；非循环资源已耗尽则保持静默。
   */
  private bedLead = new Map<string, number>();
  /**
   * 本次到访各 Cue 已真实播放到的资源位置（秒，同 Voice.pos0 坐标）。节点停止或播完离开 voices 时记入，
   * 换镜时与仍在的节点一起给出“已消耗”位置：连续床不得重播已经真实播过的片段（如换镜 timer 迟到时多播的尾段）。
   */
  private spent = new Map<string, number>();
  /** 上一次看到的游标所在到访（含未开声／静音时）；null 表示停点、退出或尚未观察到。 */
  private seen: { instance: number; take: number; shot: string } | null = null;
  private held: string[] = [];

  constructor(manifest: AudioManifest, prefs: AudioPrefs, deps: PrologueAudioDeps) {
    this.manifest = manifest;
    this.prefs = { ...prefs };
    this.deps = deps;
  }

  status(): AudioStatus {
    const durations = new Map([...this.buffers].map(([id, b]) => [id, b.duration]));
    return {
      state: this.state,
      muted: this.prefs.muted,
      volume: this.prefs.volume,
      manifest: { version: this.manifest.version, status: this.manifest.status },
      loading: this.loading,
      failed: { ...this.failed },
      timing: timingIssues(this.manifest, durations),
      held: [...this.held],
      active: this.voices.length,
    };
  }

  /** Music-only startup may advance its clock only after resume and decoding have succeeded.
   * `ready` alone is emitted before loadAll, so loading===0 is not sufficient. */
  musicReady(): boolean {
    return this.state === 'ready' && this.ctx?.state === 'running' && this.manifest.cues.length > 0
      && this.manifest.cues.every(c => c.layer === 'mus' && this.buffers.has(c.asset));
  }

  /**
   * 开声：须在点击等用户手势的处理函数内同步调用。可重复调用以重试被拒绝的播放或失败资源；不重复任何业务。
   */
  async unlock(): Promise<AudioStatus> {
    if (this.state === 'disposed') return this.status();
    // 自动播放尝试可能仍在等待浏览器放行；新的可信手势必须再次同步 resume。
    // 保留原解锁事务负责加载与排程，避免第二次请求重复创建音源。
    if (this.state === 'unlocking') {
      if (this.ctx?.state !== 'running') void this.ctx?.resume().catch(() => undefined);
      return this.status();
    }
    // 已开声时再点只重试失败资源：不切到 unlocking（否则期间 sync 会按“未开声”停掉正在说的台词）。
    if (this.state === 'ready' && this.ctx?.state === 'running') {
      this.loadAll();
      this.reconcile(false);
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
      // 系统中途挂起（如来电、设备切换）时标为受阻，重新开声可恢复；超时后浏览器才放行的 resume 也在此接上。
      // 只有这一个监听，销毁时清除。
      ctx.onstatechange = () => {
        if (this.ctx !== ctx || this.state === 'disposed') return;
        if (ctx.state !== 'running' && this.state === 'ready') {
          this.stopAll();
          this.run = null;
          this.setState('blocked');
        } else if (ctx.state === 'running' && this.state === 'blocked') {
          this.setState('ready');
          this.loadAll();
          this.reconcile(false);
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
    this.loadAll();
    this.reconcile(false);
    return this.status();
  }

  setPrefs(next: Partial<AudioPrefs>): void {
    if (this.state === 'disposed') return;
    const before = this.prefs;
    this.prefs = { ...before, ...next, volume: Math.min(100, Math.max(0, Math.round(next.volume ?? before.volume))) };
    if (this.ctx !== null && this.bus !== null) {
      const now = this.ctx.currentTime;
      this.bus.gain.cancelScheduledValues(now);
      this.bus.gain.setValueAtTime(this.bus.gain.value, now);
      this.bus.gain.linearRampToValueAtTime(this.level(), now + STOP_FADE);
    }
    // 静音即释放全部节点；取消静音按“中途开声”进入：不补过去的短声、不从半句开口。
    // 只切换减少动态时不重排：只取消／补排动作节拍声，正在说的台词保持原偏移（§6.2 保持字幕、语音）。
    if (before.muted !== this.prefs.muted) this.reconcile(true);
    else if (before.reducedMotion !== this.prefs.reducedMotion) this.refit();
    else this.emit();
  }

  /** 演出变化（播放／暂停／换句／换镜／退出）后调用；重读游标，同位置重复调用不重排。 */
  sync(): void {
    if (this.state === 'disposed') return;
    this.reconcile(false);
  }

  /**
   * 已提交事实变化后调用（例如 06 结果刚提交、当前来访取消、果种变化）：不再允许的当前／未来 Cue 淡出取消；
   * 补排新允许的 Cue；仍允许的节点不动。已过时的短声与半句台词不补。
   */
  refreshFacts(): void {
    if (this.state === 'disposed') return;
    this.refit();
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.stopAll();
    this.gen++;
    this.state = 'disposed';
    this.buffers.clear();
    if (this.ctx !== null) {
      this.ctx.onstatechange = null;
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
    this.bus = null;
    this.emit();
  }

  private level(): number {
    return this.prefs.muted ? 0 : this.prefs.volume / 100;
  }

  /** 启动协调只查询指定资源已解码或失败；不改变晚到不补半句规则。 */
  prepared(asset: string): boolean {
    return this.buffers.has(asset) || this.failed[asset] !== undefined;
  }

  private setState(s: AudioState): void {
    this.state = s;
    this.emit();
  }

  private emit(): void {
    this.deps.onStatus?.(this.status());
  }

  private loadAll(): void {
    const gen = this.gen;
    const used = new Set(this.manifest.cues.map((c) => c.asset));
    for (const a of this.manifest.assets) {
      if (!used.has(a.id) || this.buffers.has(a.id) || this.pending.has(a.id)) continue;
      delete this.failed[a.id];
      this.pending.add(a.id);
      this.loading++;
      void (async () => {
        let reason: string | null = null;
        try {
          const data = await this.deps.load(a.url).catch((e: unknown) => {
            reason = `加载失败：${e instanceof Error ? e.message : String(e)}`;
            throw e;
          });
          const ctx = this.ctx;
          if (ctx === null || gen !== this.gen) return;
          const buf = await ctx.decodeAudioData(data);
          if (gen !== this.gen) return;
          this.buffers.set(a.id, buf);
        } catch {
          if (gen !== this.gen) return;
          this.failed[a.id] = reason ?? '解码失败';
        } finally {
          if (gen === this.gen) {
            this.pending.delete(a.id);
            this.loading--;
            // 晚到的资源按“中途进入”补上：只接环境／音乐床与未来 Cue，不补已过时的动作或半句台词。
            if (this.buffers.has(a.id) && this.run !== null) this.addInPlace();
            this.emit();
          }
        }
      })();
    }
  }

  /** 事实或减少动态变化：先取消已不允许的音源，再按当前游标补排；不在播时走完整核对。 */
  private refit(): void {
    if (this.run === null) return this.reconcile(false);
    const facts = this.deps.facts();
    for (const v of [...this.voices]) if (!this.allowed(v.cue, facts)) this.stopVoice(v);
    this.addInPlace();
    this.emit();
  }

  /** 不打断正在响的音源，按当前游标补排其余 Cue（中途进入规则）；游标已换到访或停下时走完整核对。 */
  private addInPlace(): void {
    const c = this.deps.cursor();
    // 先取本次 run 再判到访：visitOf 换到访时会停声并清空 run（调用方已换镜／换实例但尚未 sync 时可达）。
    const run = this.run;
    if (c === null || !c.playing || run === null || this.visitOf(c) !== run.visit) return this.reconcile(false);
    const active = new Set(this.voices.map((v) => v.cue.id));
    this.schedule(c.shot, c.t, new Set(), active);
  }

  private allowed(cue: AudioCue, facts: AudioFacts): boolean {
    const fruitKnown = facts.fruit !== null || !FRUIT_SHOTS.includes(cue.shot) || (cue.layer !== 'vo' && cue.layer !== 'sfx');
    return (
      (cue.requires ?? []).every((f) => facts[f]) &&
      fruitKnown &&
      (cue.fruit === undefined || cue.fruit === facts.fruit) &&
      !(cue.motion === true && this.prefs.reducedMotion)
    );
  }

  /**
   * 换实例、换连续演出段（take）或换镜即新到访：先停旧到访音源（免得旧镜已响记录混进新到访），再清已响记录。
   * 普通连续切镜时同一声床不停，改挂到新镜 Cue（§3.3）。
   */
  private visitOf(c: AudioCursor | null): number {
    const key = c === null ? '' : `${c.instance}:${c.take}:${c.shot}`;
    if (c === null) this.paused = null;
    if (c !== null && key !== this.visitKey) {
      const lead = this.chainLead(c);
      const carried = this.carryBeds(c, lead);
      for (const v of [...this.voices]) if (!carried.has(v)) this.stopVoice(v);
      this.bedLead = lead;
      this.spent = new Map();
      this.run = null;
      this.visit++;
      this.heard = new Set();
      this.paused = null;
    }
    this.visitKey = key;
    this.seen = c === null ? null : { instance: c.instance, take: c.take, shot: c.shot };
    return this.visit;
  }

  /**
   * 普通连续切镜的逻辑判定只看到访合同：上一次看到的游标在前一镜、同实例、同 take（显式翻镜／重播／回看都会换
   * take 或实例）。此时新镜从 0 起、与前一镜播到镜尾的同资源同层同 offset 同循环与否的声床延续。新 Cue 起点处的
   * 资源位置取两者较大：
   * - 演出位置：前 Cue 的 lead + 前一镜实际演出长度 − 前 Cue 起点（静音、未开声时演出照走）；
   * - 已消耗位置：前 Cue 节点真实播到的位置 − 新镜游标（换镜 timer 迟到时节点已多播一段，不得回播；有限资源
   *   已播完则保持耗尽）。
   * 活节点被沿用时再由 carryBeds 改为其精确位置。没看到前一镜（如直接进 09）不推测。
   */
  private chainLead(c: AudioCursor): Map<string, number> {
    const out = new Map<string, number>();
    const s = this.seen;
    if (s === null || s.instance !== c.instance || s.take !== c.take) return out;
    const from = PROLOGUE_SHOTS.findIndex((x) => x.id === s.shot);
    if (from < 0 || PROLOGUE_SHOTS[from + 1]?.id !== c.shot) return out;
    const length = shotSeconds(from);
    const bed = (x: AudioCue) => x.layer === 'amb' || x.layer === 'mus';
    for (const n of this.manifest.cues) {
      if (n.shot !== c.shot || !bed(n) || n.start !== 0) continue;
      const p = this.manifest.cues.find(
        (x) =>
          x.shot === s.shot &&
          bed(x) &&
          x.end >= length - EPS &&
          x.layer === n.layer &&
          x.asset === n.asset &&
          (x.offset ?? 0) === (n.offset ?? 0) &&
          (x.loop === true) === (n.loop === true),
      );
      if (p === undefined) continue;
      const logical = (this.bedLead.get(p.id) ?? 0) + length - p.start;
      out.set(n.id, Math.max(logical, this.consumed(p.id) - c.t / 1000));
    }
    return out;
  }

  /**
   * 某 Cue 在本次到访中真实播到的最远资源位置；仍在的节点计到此刻。停止请求后的 30 ms 防点击淡出尾不计，
   * 与同镜暂停续播按冻结游标接上的语义一致。无节点记录为 −∞。
   */
  private consumed(cueId: string): number {
    const now = this.ctx?.currentTime ?? 0;
    let most = this.spent.get(cueId) ?? -Infinity;
    for (const v of this.voices) if (v.cue.id === cueId) most = Math.max(most, this.reached(v, now));
    return most;
  }

  /** 节点到 T 时刻真实播到的资源位置：止于已排 stop 与非循环资源的自然结尾，开始前为起点。 */
  private reached(v: Voice, T: number): number {
    const natural = v.cue.loop === true ? Infinity : v.at + (v.src.buffer?.duration ?? 0) - (v.cue.offset ?? 0) - v.pos0;
    const end = Math.min(v.stop ?? Infinity, natural);
    return v.pos0 + Math.max(0, Math.min(T, end) - v.at);
  }

  private spend(v: Voice, T: number): void {
    this.spent.set(v.cue.id, Math.max(this.spent.get(v.cue.id) ?? -Infinity, this.reached(v, T)));
  }

  /**
   * 及时换镜时的无缝路径：逻辑上延续（lead 已有）、节点仍未停止、上一镜按音频时钟已播到镜尾、游标在新镜开头，
   * 则保留原节点，只改止点与增益，并把新 Cue 的 lead 改为该节点的真实位置（节点就是事实，后续重建由此接上）。
   * 其余情况（静音、未开声、通知或 timer 晚于保持、资源已耗尽）由 schedule 按 lead 重建或静默。
   */
  private carryBeds(c: AudioCursor, lead: Map<string, number>): Set<Voice> {
    const out = new Set<Voice>();
    const run = this.run;
    const ctx = this.ctx;
    if (run === null || ctx === null || !c.playing || this.prefs.muted || this.state !== 'ready') return out;
    if (run.instance !== c.instance || run.take !== c.take || c.t > DRIFT_MS) return out;
    const from = PROLOGUE_SHOTS.findIndex((s) => s.id === run.shot);
    if (from < 0 || PROLOGUE_SHOTS[from + 1]?.id !== c.shot) return out;
    const length = shotSeconds(from);
    const now = ctx.currentTime;
    if (run.t0 + (now - run.c0) * 1000 < length * 1000 - DRIFT_MS) return out;
    const facts = this.deps.facts();
    const blocked = this.blocked();
    for (const v of this.voices) {
      const bed = v.cue.layer === 'amb' || v.cue.layer === 'mus';
      if (!bed || v.cue.end < length - EPS || (v.stop !== null && v.stop <= now) || now < v.at) continue;
      const next = this.manifest.cues.find(
        (n) =>
          n.shot === c.shot &&
          (n.loop === true) === (v.cue.loop === true) &&
          n.start === 0 &&
          n.layer === v.cue.layer &&
          n.asset === v.cue.asset &&
          (n.offset ?? 0) === (v.cue.offset ?? 0) &&
          lead.has(n.id) &&
          !blocked.has(n.id) &&
          this.allowed(n, facts) &&
          ![...out].some((o) => o.cue === n),
      );
      if (next === undefined) continue;
      const played = this.reached(v, now);
      const left = next.end - c.t / 1000;
      const bufLeft = next.loop === true ? Infinity : (v.src.buffer?.duration ?? 0) - (next.offset ?? 0) - played;
      if (bufLeft <= 0) continue;
      const peak = next.gain ?? 1;
      const stopAt = now + Math.min(left, bufLeft);
      const g = v.gain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(peak, now + STOP_FADE);
      if (next.fadeOut !== undefined && next.fadeOut > 0) {
        g.setValueAtTime(peak, Math.max(now + STOP_FADE, stopAt - next.fadeOut));
        g.linearRampToValueAtTime(0, stopAt);
      }
      lead.set(next.id, played - c.t / 1000);
      v.cue = next;
      v.at = now;
      v.pos0 = played;
      v.entry = c.t / 1000;
      v.stop = this.bedStop(next, stopAt, bufLeft - Math.min(left, bufLeft));
      v.src.stop(v.stop);
      out.add(v);
    }
    return out;
  }

  /** 播到镜尾、资源仍有余量（bufLeft 秒）的声床多保持至多 BED_HOLD 秒以便衔接；其余按 Cue 止点。 */
  private bedStop(cue: AudioCue, stopAt: number, bufLeft: number): number {
    const n = PROLOGUE_SHOTS.findIndex((s) => s.id === cue.shot);
    const bed = cue.layer === 'amb' || cue.layer === 'mus';
    return bed && n >= 0 && cue.end >= shotSeconds(n) - EPS ? stopAt + Math.min(BED_HOLD, bufLeft) : stopAt;
  }

  private blocked(): Set<string> {
    return new Set(timingIssues(this.manifest, new Map([...this.buffers].map(([id, b]) => [id, b.duration]))).map((i) => i.cue));
  }

  /** 此刻正在出声的台词（已开口、未说完）。 */
  private speaking(now: number): Voice[] {
    return this.voices.filter((v) => v.cue.layer === 'vo' && now >= v.at && now < v.at + (v.src.buffer?.duration ?? 0) - (v.cue.offset ?? 0) - v.entry);
  }

  private reconcile(forceEnter: boolean): void {
    const c = this.deps.cursor();
    this.visitOf(c);
    const audible = this.state === 'ready' && !this.prefs.muted && c !== null && c.playing && this.ctx !== null;
    if (!audible) {
      if (this.run !== null) {
        // 暂停／隐藏同镜：记住正在说的台词，续播时从偏移接上。
        if (c !== null && !c.playing && this.run.visit === this.visit) this.pauseAt(c.t);
        else this.stopAll();
        this.run = null;
      }
      this.held = [];
      this.emit();
      return;
    }
    const ctx = this.ctx!;
    // 同到访漂移重排（如换句定时器迟到、游标回退）：正在说的台词保留原节点与偏移，其余按游标重排。
    let keep: readonly Voice[] = [];
    if (!forceEnter && this.run !== null && this.run.visit === this.visit) {
      const expect = this.run.t0 + (ctx.currentTime - this.run.c0) * 1000;
      if (Math.abs(expect - c.t) <= DRIFT_MS) return this.emit();
      keep = this.speaking(ctx.currentTime);
    }
    const resume = !forceEnter && this.paused !== null && this.paused.visit === this.visit && Math.abs(this.paused.t - c.t) <= DRIFT_MS ? this.paused.vo : new Set<string>();
    // run 为空时留下的只有刚衔接过来的声床。
    if (this.run !== null) for (const v of [...this.voices]) if (!keep.includes(v)) this.stopVoice(v);
    this.paused = null;
    this.schedule(c.shot, c.t, resume, new Set(this.voices.map((v) => v.cue.id)));
    this.run = { visit: this.visit, t0: c.t, c0: ctx.currentTime, instance: c.instance, take: c.take, shot: c.shot };
    this.emit();
  }

  private pauseAt(t: number): void {
    const vo = new Set(this.speaking(this.ctx?.currentTime ?? 0).map((v) => v.cue.id));
    this.stopAll();
    this.paused = { visit: this.visit, t, vo };
  }

  private schedule(shot: string, ms: number, resumeVo: ReadonlySet<string>, skip: ReadonlySet<string>): void {
    const ctx = this.ctx!;
    const facts = this.deps.facts();
    const t = ms / 1000;
    const now = ctx.currentTime;
    this.held = [];
    const blocked = this.blocked();
    for (const cue of this.manifest.cues) {
      if (cue.shot !== shot || cue.end <= t) continue;
      if (!this.allowed(cue, facts)) {
        this.held.push(cue.id);
        continue;
      }
      const buf = this.buffers.get(cue.asset);
      if (buf === undefined || blocked.has(cue.id) || skip.has(cue.id)) continue;
      const bed = cue.layer === 'amb' || cue.layer === 'mus';
      let entry = 0;
      if (cue.start < t) {
        // 已在进行中：床从当前相位进入；台词只在同位置续播时接上；短动作声不补。
        if (bed || resumeVo.has(cue.id)) entry = t - cue.start;
        else continue;
      } else if (!bed && this.heard.has(cue.id)) continue;
      this.startVoice(cue, buf, now + Math.max(0, cue.start - t), entry);
    }
  }

  private startVoice(cue: AudioCue, buf: BufferLike, at: number, entry: number): void {
    const base = cue.offset ?? 0;
    // 资源位置＝Cue 内位置＋跨镜衔接累计的秒数（仅连续声床有）。
    const pos = entry + (this.bedLead.get(cue.id) ?? 0);
    // 非循环资源已耗尽（含累计位置恰在尾部的浮点误差）：保持静默，不创建节点。
    if (cue.loop !== true && base + pos >= buf.duration - EPS) return;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.connect(gain as never);
    gain.connect(this.bus as never);
    let offset = base + pos;
    let stopAt: number | null = null;
    let bufLeft = Infinity;
    if (cue.loop === true) {
      src.loop = true;
      src.loopStart = base;
      src.loopEnd = buf.duration;
      const span = buf.duration - base;
      offset = span > 0 ? base + (pos % span) : base;
      stopAt = at + (cue.end - cue.start - entry);
    } else if (cue.layer === 'amb' || cue.layer === 'mus') {
      const play = Math.min(cue.end - cue.start - entry, buf.duration - offset);
      stopAt = at + play;
      bufLeft = buf.duration - offset - play;
    }
    const stop = stopAt === null ? null : this.bedStop(cue, stopAt, bufLeft);
    const peak = cue.gain ?? 1;
    // 中途进入仍在清单淡入期内：从 0 起的缩短淡入，目标在原淡入结束时刻达峰，但最短 STOP_FADE 防点击，
    // 故 entry 接近淡入末尾时会略晚于原时刻达峰；已过淡入期则只用防点击淡入。不是逐点复原原包络。
    const fadeIn = cue.fadeIn ?? 0.005;
    const ramp = entry === 0 ? fadeIn : Math.max(fadeIn - entry, STOP_FADE);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + ramp);
    if (stopAt !== null && cue.fadeOut !== undefined && cue.fadeOut > 0) {
      const from = Math.max(at + ramp, stopAt - cue.fadeOut);
      gain.gain.setValueAtTime(peak, from);
      gain.gain.linearRampToValueAtTime(0, stopAt);
    }
    const voice: Voice = { cue, src, gain, at, entry, stop, pos0: pos };
    // ended 只释放节点：不推进镜头、不写任何状态。
    src.onended = () => this.release(voice);
    src.start(at, offset);
    if (stop !== null) src.stop(stop);
    this.voices.push(voice);
  }

  private release(v: Voice): void {
    const i = this.voices.indexOf(v);
    if (i < 0) return;
    this.spend(v, Infinity);
    this.voices.splice(i, 1);
    this.heard.add(v.cue.id);
    v.src.onended = null;
    v.src.disconnect();
    v.gain.disconnect();
  }

  /** 淡出并停止全部音源，取消未到点的 Cue；已开始的一次性 Cue 记为本次到访已响过。 */
  private stopAll(): void {
    for (const v of [...this.voices]) this.stopVoice(v);
    this.voices = [];
  }

  /** 淡出并停止一个音源（未到点即取消）。 */
  private stopVoice(v: Voice): void {
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
    const now = this.ctx?.currentTime ?? 0;
    this.spend(v, now);
    if (now >= v.at) this.heard.add(v.cue.id);
    v.src.onended = null;
    try {
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setValueAtTime(v.gain.gain.value, now);
      v.gain.gain.linearRampToValueAtTime(0, now + STOP_FADE);
      v.src.stop(now + STOP_FADE);
    } catch {
      // 个别实现重复 stop 会抛错：立即断开，宁可无淡出也不留残声。
      v.src.disconnect();
      v.gain.disconnect();
      return;
    }
    const src = v.src;
    const gain = v.gain;
    // 等淡出结束再断开，避免爆音；之后不再引用该节点。
    src.onended = () => {
      src.onended = null;
      src.disconnect();
      gain.disconnect();
    };
  }
}

/** 给序章界面的一句状态说明；声音任何失败都说明字幕照常。 */
export function audioStatusText(s: AudioStatus): string {
  const failed = Object.keys(s.failed).length;
  const tag = s.manifest.status === 'final' ? '' : s.manifest.status === 'fixture' ? '（测试合成音）' : '（未听审候选，非最终）';
  switch (s.state) {
    case 'locked':
      return '声音未开启，字幕照常';
    case 'unlocking':
      return '正在开启声音…';
    case 'blocked':
      return '浏览器暂未允许播放声音，可再点一次开声；字幕照常';
    case 'unavailable':
      return '此浏览器无法播放声音，字幕照常';
    case 'disposed':
      return '';
  }
  if (s.muted) return `已静音，字幕照常${tag}`;
  if (failed > 0 && s.timing.length > 0) return `有 ${failed} 段声音加载失败、${s.timing.length} 段超出字幕窗口，已跳过，字幕照常${tag}`;
  if (failed > 0) return `有 ${failed} 段声音加载失败，已跳过，字幕照常${tag}`;
  if (s.timing.length > 0) return `有 ${s.timing.length} 段声音超出字幕窗口，已阻止，字幕照常${tag}`;
  if (s.loading > 0) return `声音加载中，字幕照常${tag}`;
  return `声音已开启${tag}`;
}
