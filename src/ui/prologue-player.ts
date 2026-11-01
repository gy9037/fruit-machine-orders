// 序章演出时钟：只管镜头与字幕的呈现位置，与 Game 计时、订单计时和存档完全无关。
// 每句字幕为一段，单个定时器按“剩余毫秒”排下一段；暂停时记下本段已播时长，恢复只排剩余部分。
// 定时回调绑定代次：暂停、翻镜、退出后旧回调全部失效，迟到也不会推进。
// 第05镜以已提交首果事实续接06，否则停点；真实首次演出在06结束。
// 手册回看是故事样例；生产facts回调会过滤尚未启用的07，翻镜不写业务。

import { GATE_SHOT, PROLOGUE_SHOTS } from './views/prologue';
import type { AudioCursor } from './prologue-audio';

let nextInstance = 0;

export type StoryMode = 'first' | 'replay';
/** play：播放镜头；gate：05 后停点；end：回看全部结束。 */
export type StoryPhase = 'play' | 'gate' | 'end';
export type StoryPause = 'user' | 'hidden' | null;

export interface StoryView {
  mode: StoryMode;
  phase: StoryPhase;
  shot: number;
  line: number;
  playing: boolean;
  pause: StoryPause;
}

export interface StoryDeps {
  facts?: () => { fruitLanded: boolean; selfTasted: boolean } | null;
  now: () => number;
  timer: (fn: () => void, ms: number) => void;
  onChange: () => void;
}

/** 字幕阅读下限：空句（留白）不设下限；有字时 1.2 秒起，每字加 0.16 秒。 */
export function readingMs(text: string): number {
  return text === '' ? 0 : 1200 + 160 * [...text].length;
}

/** 某镜第 line 句的展示时长：样片间隔与阅读下限取大者。 */
export function lineMs(shot: number, line: number): number {
  const s = PROLOGUE_SHOTS[shot]!;
  const cap = s.captions[line]!;
  const end = s.captions[line + 1]?.at ?? s.duration;
  return Math.max(Math.round((end - cap.at) * 1000), readingMs(cap.text));
}

export class StoryPlayer {
  private readonly instance = ++nextInstance;
  private take = 0;
  private readonly deps: StoryDeps;
  private v: StoryView;
  private gen = 0;
  /** 当前段已播毫秒（暂停时累计）；startedAt 为本次连续播放的起点。 */
  private elapsed = 0;
  private startedAt = 0;
  private disposed = false;

  /** startHidden：创建时页面已不可见（后台打开、启动中切走），先按隐藏暂停，可见后从首镜首句开始。 */
  constructor(mode: StoryMode, deps: StoryDeps, startHidden = false, waitForStart = false) {
    this.deps = deps;
    this.v = { mode, phase: 'play', shot: 0, line: 0, playing: false, pause: waitForStart ? 'user' : startHidden ? 'hidden' : null };
    if (!startHidden && !waitForStart) this.play();
  }

  view(): StoryView {
    this.syncFacts();
    return { ...this.v };
  }

  /** 只读镜内实时位置；不推进字幕、经营或教学。take 是呈现代次，不是录音版本。 */
  audioCursor(): AudioCursor | null {
    this.syncFacts();
    if (this.disposed || this.v.phase !== 'play') return null;
    let t = this.elapsed + (this.v.playing ? Math.max(0, this.deps.now() - this.startedAt) : 0);
    for (let i = 0; i < this.v.line; i++) t += lineMs(this.v.shot, i);
    return { instance: this.instance, take: this.take, shot: PROLOGUE_SHOTS[this.v.shot]!.id, t, playing: this.v.playing };
  }

  /** 真实06及结束页持续持有资格；失效撤回05停点并废弃旧回调。回看不声称本局事实。 */
  syncFacts(): boolean {
    if (this.v.mode !== 'first' || this.v.shot <= GATE_SHOT || this.deps.facts?.()?.fruitLanded) return true;
    this.gen++;
    this.elapsed = 0;
    this.v = { ...this.v, phase: 'gate', shot: GATE_SHOT, line: 0, playing: false, pause: null };
    return false;
  }

  /** 停点或回看结束时没有可播内容；其余情况从当前句的剩余时长继续。 */
  play(): void {
    if (!this.syncFacts()) return;
    if (this.disposed || this.v.phase !== 'play' || this.v.playing) return;
    this.v.playing = true;
    this.v.pause = null;
    this.schedule();
  }

  pause(reason: 'user' | 'hidden'): void {
    if (this.disposed || !this.v.playing) return;
    this.elapsed = Math.min(this.elapsed + Math.max(0, this.deps.now() - this.startedAt), lineMs(this.v.shot, this.v.line));
    this.gen++;
    this.v.playing = false;
    this.v.pause = reason;
  }

  toggle(): void {
    if (this.v.playing) this.pause('user');
    else this.play();
  }

  /** 页面重新可见：只恢复由隐藏造成的暂停；玩家自己按的暂停保持。 */
  resumeFromHidden(): void {
    if (!this.syncFacts()) return;
    if (this.v.pause === 'hidden') this.play();
  }

  /** 下一镜：05 及停点前只到停点；回看样例段到 09 后结束。 */
  next(): void {
    if (!this.syncFacts()) { this.deps.onChange(); return; }
    if (this.disposed) return;
    this.take++;
    if (this.v.phase === 'play') this.advanceShot();
    this.deps.onChange();
  }

  prev(): void {
    if (!this.syncFacts()) { this.deps.onChange(); return; }
    if (this.disposed) return;
    this.take++;
    if (this.v.phase === 'gate') this.goto(GATE_SHOT);
    else if (this.v.phase === 'end') this.goto(this.v.mode === 'first' ? this.v.shot : PROLOGUE_SHOTS.length - 1);
    else if (this.v.shot > 0) this.goto(this.v.shot - 1);
    else this.goto(0);
    this.deps.onChange();
  }

  /** 回看模式在停点处显式继续：进入 06—09 故事样例。首次模式没有这一步。 */
  more(): void {
    if (this.disposed || this.v.mode !== 'replay' || this.v.phase !== 'gate') return;
    this.take++;
    this.goto(GATE_SHOT + 1);
    this.deps.onChange();
  }

  /** 恢复06只读永久发放及当前整果事实；翻镜不产生业务。 */
  resumeFruit(): void {
    if (this.disposed || !this.deps.facts?.()?.fruitLanded) return;
    this.take++;
    this.goto(GATE_SHOT + 1);
    this.deps.onChange();
  }

  dispose(): void {
    this.disposed = true;
    this.gen++;
    this.v.playing = false;
  }

  /** 跳到某镜开头，并保持“正在播放”或“已暂停”的原状态。 */
  private goto(shot: number): void {
    // 首次演出不呈现 07 自食（未启用）；手册回看可看 07 故事样例，但不写 selfTasted、不启用试吃玩法。
    if (shot === GATE_SHOT + 2 && this.v.mode === 'first' && this.deps.facts && !this.deps.facts()?.selfTasted) shot = shot < this.v.shot ? GATE_SHOT + 1 : GATE_SHOT + 3;
    const wasPlaying = this.v.playing || this.v.phase !== 'play';
    this.gen++;
    this.elapsed = 0;
    this.v = { ...this.v, phase: 'play', shot, line: 0, playing: false };
    if (wasPlaying && this.v.pause !== 'user') {
      this.v.playing = true;
      this.v.pause = null;
      this.schedule();
    }
  }

  private advanceShot(): void {
    if (this.v.shot === GATE_SHOT && this.deps.facts?.()?.fruitLanded) return this.goto(GATE_SHOT + 1);
    // 07消费未批准，首次演出不呈现已吃；手册回看保留故事样例，翻镜不写业务。
    if (this.v.shot === GATE_SHOT + 1 && this.v.mode === 'first' && this.deps.facts && !this.deps.facts()?.selfTasted) {
      this.gen++;
      this.v = { ...this.v, phase: 'end', line: 0, playing: false, pause: null };
      return;
    }
    const last = this.v.shot === GATE_SHOT || this.v.shot === PROLOGUE_SHOTS.length - 1;
    if (!last) return this.goto(this.v.shot + 1);
    this.gen++;
    this.elapsed = 0;
    this.v = { ...this.v, phase: this.v.shot === GATE_SHOT ? 'gate' : 'end', line: 0, playing: false, pause: null };
  }

  private schedule(): void {
    const gen = ++this.gen;
    this.startedAt = this.deps.now();
    const left = Math.max(0, lineMs(this.v.shot, this.v.line) - this.elapsed);
    this.deps.timer(() => {
      if (this.disposed || gen !== this.gen || !this.v.playing) return;
      if (!this.syncFacts()) { this.deps.onChange(); return; }
      this.elapsed = 0;
      if (this.v.line + 1 < PROLOGUE_SHOTS[this.v.shot]!.captions.length) {
        this.v.line++;
        this.schedule();
      } else this.advanceShot();
      this.deps.onChange();
    }, left);
  }
}
