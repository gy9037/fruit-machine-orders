import { esc } from '../format';
import { prologueIcon } from '../prologue-icons';
import { assetUrl, img } from '../assets';
import type { StoryView } from '../prologue-player';
import { audioStatusText } from '../prologue-audio';
import type { AudioStatus } from '../prologue-audio';

export interface PrologueSoundView {
  status: AudioStatus | null;
  error: string | null;
  notice: string | null;
  candidate?: boolean;
  musicOnly?: boolean;
  diagnostics?: boolean;
  expanded?: boolean;
  preparing?: boolean;
}

export function renderPrologueSound(sound: PrologueSoundView): string {
  const s = sound.status;
  const candidateText = sound.musicOnly
    ? '背景音乐候选 · 无配音 · 未最终听审。Vaporware — The Cynic Project · CC0 1.0；增益为保守试听值。仅01—05配乐，教学与06静默。'
    : '本地原声候选 · 未最终听审；部分句段仍待对时。';
  if (!sound.diagnostics) {
    const failure = sound.error || (s && (s.state === 'blocked' || s.state === 'unavailable' || Object.keys(s.failed).length > 0));
    return `${failure ? `<p role="status">${sound.musicOnly ? '背景音乐' : '声音'}暂不可用，字幕照常。${s ? button('prologue-audio-unlock', '重试声音') : ''}</p>` : ''}
      <p role="status" data-testid="prologue-audio-notice"${sound.notice ? '' : ' hidden'}>${esc(sound.notice ?? '')}</p>
      ${sound.preparing ? `<p role="status">正在准备首句声音…${button('prologue-silent-start', '先看字幕')}</p>` : ''}
      <div class="prologue-sound" data-key="sound-settings"><button type="button" data-action="prologue-sound-settings" aria-label="声音设置" title="声音设置" aria-expanded="${sound.expanded === true}">${prologueIcon('prologue-sound-settings', '声音设置')}</button><div class="prologue-sound-panel"${sound.expanded ? '' : ' hidden'}>
      <p>${sound.candidate ? candidateText : s?.manifest.status === 'fixture' ? '开发测试音 · 非正式配音' : '此版本暂无背景音乐或配音，安静阅读。'}</p>
      ${s ? `<p data-testid="prologue-audio-status" role="status">${esc(audioStatusText(s))}</p>
      ${button('prologue-audio-unlock', '开启声音 / 重试')}${button('prologue-audio-mute', s.muted ? '取消静音' : '静音')}
      <label>音量 <input type="range" min="0" max="100" step="1" value="${s.volume}" data-testid="prologue-volume" data-action="pref-volume" aria-label="音量"></label>` : sound.error ? '<p data-testid="prologue-audio-status">声音清单无效，字幕照常</p>' : ''}</div></div>`;
  }
  return `<p class="prologue-small">${sound.candidate ? candidateText : s?.manifest.status === 'fixture' ? '公开合成技术试听 · 非正式配音；提示音不表达字幕内容。' : '此版本暂无背景音乐或配音，字幕照常。'}</p>
    <p data-testid="prologue-audio-status" role="status">${esc(sound.error ?? (s ? audioStatusText(s) : '声音不可用，字幕照常'))}${s && s.held.length > 0 ? `；${s.held.length} 段因事实、果种或减少动态门控未播` : ''}</p>
    <p role="status" data-testid="prologue-audio-notice"${sound.notice ? '' : ' hidden'}>${esc(sound.notice ?? '')}</p>
    ${s ? `<div class="prologue-actions">${button('prologue-audio-unlock', sound.candidate ? '开启候选声音 / 重试' : '开启技术试听 / 重试')}${button('prologue-audio-mute', s.muted ? '取消静音' : '静音')}
      <label>音量 <input type="range" min="0" max="100" step="1" value="${s.volume}" data-action="pref-volume" data-testid="prologue-volume" aria-label="序章音量"> <output>${s.volume}</output></label></div>` : ''}`;
}

// 开篇九镜：镜头结构、时长与字幕时刻沿开篇动态漫画交接（样片排布，秒），不是游戏已验时长；字幕展示另有阅读下限（prologue-player）。
// 字幕文本为阿荣第一人称录音目标稿（18 句，ID V01a—V09b），说话人另行显示；
// 本地候选未与最终录音逐字核准。公开源码不含私有位图与录音，缺素材时安静／文字回退。
// 06—09 中的水果只是故事样例，不锁定首转果种；画面描述不点名具体果种。
export type PrologueSpeaker = '旁白' | '阿荣' | '旧货铺老板' | '老陈';

export interface PrologueCaption {
  /** 本镜内起始时刻（秒）。 */
  at: number;
  /** 录音目标稿台词 ID；留白段为 null。 */
  id: string | null;
  /** 旁白为阿荣第一人称回忆，不显示标签；对白显示说话人。 */
  speaker: PrologueSpeaker | null;
  text: string;
}

export interface PrologueShot {
  id: string;
  title: string;
  chapter: string;
  duration: number;
  /** 画面描述：图像缺席时的叙事回退，也是读屏文字。 */
  alt: string;
  /** 装饰字（原生占位画面），不承载信息。 */
  glyph: string;
  captions: readonly PrologueCaption[];
}

const line = (at: number, id: string, speaker: PrologueSpeaker, text: string): PrologueCaption => ({ at, id, speaker, text });

export const PROLOGUE_SHOTS: readonly PrologueShot[] = [
  { id: '01', title: '挂招牌', chapter: '第一章 · 一门手艺', duration: 9, glyph: '招', alt: '三年前，阿荣站在梯子上亲手挂起荣记修理铺招牌', captions: [line(0, 'V01a', '旁白', '三年前，我在江边租下了一间小铺。'), line(4.5, 'V01b', '旁白', '招牌是我自己挂的，手艺也是一点点攒的。')] },
  { id: '02', title: '修电扇', chapter: '第一章 · 一门手艺', duration: 8, glyph: '扇', alt: '阿荣坐在工作台前修理旧电风扇', captions: [line(0, 'V02a', '旁白', '哪台电扇闹脾气，哪台收音机接触不好，'), line(4, 'V02b', '旁白', '街坊们总会先来找我。')] },
  { id: '03', title: '空凳子', chapter: '第一章 · 一门手艺', duration: 9, glyph: '凳', alt: '维修笔记摊在桌上，阿荣守着空凳子，窗外有人提着新风扇走过', captions: [line(0, 'V03a', '旁白', '可这几年，买新的越来越方便。'), line(4.5, 'V03b', '旁白', '我的笔记越记越厚，等修的东西却越来越少。')] },
  { id: '04', title: '淘旧机', chapter: '第二章 · 多修一样', duration: 12, glyph: '机', alt: '旧货铺老板揭开蓝色水果机的盖布，阿荣站在一旁查看', captions: [line(0, 'V04a', '旧货铺老板', '这台坏了挺久，你还要？'), line(5, 'V04b', '阿荣', '东西没坏透，就还有办法。')] },
  { id: '05', title: '夜里修', chapter: '第二章 · 多修一样', duration: 10, glyph: '修', alt: '阿荣夜里维修水果机，机台前门朝左打开，露出灯板和线路', captions: [line(0, 'V05a', '旁白', '那天，我又把店里的灯留到了很晚。'), line(5, 'V05b', '旁白', '接好最后一根线，那台旧机器终于亮了。')] },
  { id: '06', title: '真水果', chapter: '第二章 · 多修一样', duration: 8, glyph: '果', alt: '一颗真水果落在出果口，阿荣惊讶地凑近查看', captions: [{ at: 0, id: null, speaker: null, text: '' }, line(2, 'V06a', '阿荣', '……真果子？')] },
  { id: '07', title: '先尝尝', chapter: '第三章 · 学着开口', duration: 9, glyph: '尝', alt: '阿荣洗净手剥开水果尝了一口，桌上摆着干净果盘', captions: [line(0, 'V07a', '旁白', '我洗净手，剥开一颗，自己先尝了一瓣。'), line(4.5, 'V07b', '阿荣', '我修的是游戏机，还是果园？')] },
  { id: '08', title: '面对客人', chapter: '第三章 · 学着开口', duration: 12, glyph: '客', alt: '第二天老陈来取风扇，阿荣看向客人，把果盘递近', captions: [line(0, 'V08a', '旁白', '第二天，老陈来取我修好的风扇。'), line(4, 'V08b', '老陈', '阿荣，你这儿怎么还摆起水果了？'), line(8, 'V08c', '阿荣', '帮朋友代卖点尾货。您尝尝？')] },
  { id: '09', title: '未发草稿', chapter: '第三章 · 学着开口', duration: 9, glyph: '稿', alt: '阿荣拿起旧手机，手指停在一条还没发出的水果推销草稿上', captions: [line(0, 'V09a', '旁白', '修东西，我熟。'), line(4, 'V09b', '旁白', '可开口做生意，还得练。')] },
];

/** 教学停点所在镜（05 夜里修，下标 4）：之后的镜头不随首次开场自动或手动续播。 */
export const GATE_SHOT = 4;

// 序章计时提示：none 无履约单；running 正常计时；其余为实际暂停原因（搜箱／只读／保存／核对／其他不可写）。
export type PrologueTimer = 'none' | 'running' | 'search' | 'readonly' | 'save' | 'verify' | 'unavailable';

const TIMER_NOTE: Record<PrologueTimer, string> = {
  none: '',
  running: '；已接预定正在计时，暂停故事不会停下预定',
  search: '；搜箱中，预定计时暂停',
  readonly: '；本页只读，预定计时暂停',
  save: '；保存暂停，预定计时暂停',
  verify: '；核对中，预定计时暂停',
  unavailable: '；当前不可写，预定计时暂停',
};

const pad = (n: number): string => String(n + 1).padStart(2, '0');

function button(testid: string, label: string, primary = false): string {
  return `<button type="button"${primary ? ' class="primary"' : ''} data-action="${testid}" data-testid="${testid}" data-key="${testid}" aria-label="${esc(label)}" title="${esc(label)}">${prologueIcon(testid, label)}</button>`;
}

function stage(v: StoryView): string {
  const shot = PROLOGUE_SHOTS[v.shot]!;
  const lines = shot.captions
    .slice(v.mode === 'first' ? v.line : 0, v.line + 1)
    .map((c, i) => {
      if (c.text === '') return '';
      const who = c.speaker === null || c.speaker === '旁白' ? '' : `<span class="prologue-speaker">${esc(c.speaker)}：</span>`;
      return `<p class="prologue-line${v.mode === 'first' || i === v.line ? ' current' : ''}" data-key="line-${shot.id}-${c.id ?? i}" data-line="${c.id ?? ''}">${who}<span class="prologue-text">${esc(c.text)}</span></p>`;
    })
    .join('');
  const imageId = OPENING_IMAGE_IDS[shot.id];
  const url = imageId ? assetUrl(imageId) : null;
  const desc = shot.id === '06' ? (v.mode === 'first' ? '首次校准的真实苹果已入库' : '苹果出果口样例，不代表本局进度') : shot.alt;
  return `<figure class="prologue-stage" data-testid="prologue-stage" data-key="stage-${shot.id}">
      <div class="prologue-art" data-resource-id="${imageId ?? ''}" aria-hidden="true">${url ? img(url, shot.id === '06' ? 'prologue-apple' : 'prologue-picture') : `<span class="prologue-art-glyph">${esc(shot.id === '06' ? '苹果' : shot.glyph)}</span>`}</div>
      <figcaption class="prologue-desc${url ? ' prologue-sr' : ''}" data-testid="prologue-desc">画面：${esc(desc)}</figcaption>
    </figure>
    <h1 id="prologue-title" tabindex="-1" data-key="title-${shot.id}">${esc(shot.title)}</h1>
    <div class="prologue-captions" data-testid="prologue-captions" aria-live="${v.playing ? 'polite' : 'off'}">${lines}</div>`;
}

/** 九镜来源ID显式登记；06/07原图不可冒充本局苹果／已试吃。 */
export const PROLOGUE_IMAGE_IDS = ['prologue-shot-01', 'prologue-shot-02', 'prologue-shot-03', 'prologue-shot-04', 'prologue-shot-05', 'prologue-shot-06', 'prologue-shot-07', 'prologue-shot-08', 'prologue-shot-09'] as const;
const OPENING_IMAGE_IDS: Record<string, string> = {
  '01': PROLOGUE_IMAGE_IDS[0], '02': PROLOGUE_IMAGE_IDS[1], '03': PROLOGUE_IMAGE_IDS[2],
  '04': PROLOGUE_IMAGE_IDS[3], '05': PROLOGUE_IMAGE_IDS[4], '06': 'outlet-fruit-apple',
  '08': PROLOGUE_IMAGE_IDS[7], '09': PROLOGUE_IMAGE_IDS[8],
};

function gate(v: StoryView, hasState: boolean, completed: boolean, availableWhole: number | undefined, block: string | null): string {
  if (v.phase === 'end') {
    if (v.mode === 'first') return `<div class="prologue-gate" data-testid="prologue-end" data-key="end"><h1 id="prologue-title" tabindex="-1">首次校准完成</h1><p>20苹果已入库，可以继续经营。07自食尚未启用。</p></div>`;
    return `<div class="prologue-gate" data-testid="prologue-end" data-key="end">
      <h1 id="prologue-title" tabindex="-1">故事回看结束</h1>
      <p>回到经营手册，继续打理修理铺。</p></div>`;
  }
  if (v.mode === 'replay') {
    return `<div class="prologue-gate" data-testid="prologue-gate" data-key="gate">
      <h1 id="prologue-title" tabindex="-1">首次开场停在这里</h1>
      <p>旧机器修好后，首次开场会把机台交给你亲手试。</p>
      <p>后面的 06—09 是故事回看：不代表这一局已经转出水果、尝过水果或做成生意。</p></div>`;
  }
  if (completed) {
    const stock = availableWhole === undefined ? '当前整苹果数量暂不可用' : availableWhole > 0 ? `当前可用 ${availableWhole} 整苹果` : '当前没有可用于这段演出的整苹果';
    return `<div class="prologue-gate" data-testid="prologue-gate"><h1 id="prologue-title" tabindex="-1">首修已完成</h1><p>${esc(stock)}。${block ? `暂不能续接06：${esc(block)}。` : ''}历史校准仍保留，可以返回经营界面，无需重新修理或校准。</p></div>`;
  }
  return `<div class="prologue-gate" data-testid="prologue-gate" data-key="gate">
      <h1 id="prologue-title" tabindex="-1">轮到你亲手修机了</h1>
      <p>接下来${hasState ? '：去机台完成供电、运转、出果三部位修理。运转后真实投1币，三修后另行确认首次校准，20苹果提交入库才续接06' : '可进入机台查看真实进度'}。</p>
      <p class="prologue-small">后面的故事可以随时在“经营手册”里点“重看序章”回看。</p></div>`;
}

function actions(v: StoryView, hasState: boolean, ready: boolean, completed: boolean): string {
  if (v.mode === 'first') {
    if (v.phase === 'play') return `${ready ? button('prologue-start', '开始故事', true) : button('prologue-toggle', v.playing ? '暂停' : '继续播放')}${button('prologue-skip', '跳过')}`;
    if (v.phase === 'end') return button('prologue-exit', '继续经营', true);
    return `${button('prologue-exit', completed ? '继续经营' : '回到店里')}${hasState && !completed ? button('prologue-to-machine', '动手修机', true) : ''}`;
  }
  const prev = button('prologue-prev', '上一镜');
  if (v.phase === 'play') {
    return `${prev}${button('prologue-toggle', v.playing ? '暂停' : '继续播放')}${button('prologue-next', '下一镜', true)}${button('prologue-skip', v.mode === 'replay' ? '结束回看' : '跳过')}`;
  }
  if (v.phase === 'end') return `${prev}${button('prologue-exit', '返回手册', true)}`;
  if (v.mode === 'replay') return `${prev}${button('prologue-exit', '返回手册')}${button('prologue-more', '继续回看后续故事', true)}`;
  return `${prev}${button('prologue-exit', '回到店里', !hasState)}${hasState ? button('prologue-to-machine', '去机台', true) : ''}`;
}

/**
 * 序章覆盖层。first：首次开场 01—05，05 后停点交给玩家；replay：手册重看，持续标明“故事回看”。
 * 只渲染演出与控制，不含任何经营动作；“去机台”只是导航。
 */
export function renderPrologue(v: StoryView | null, timer: PrologueTimer, hasState: boolean, sound?: PrologueSoundView, ready = false, availableWhole?: number, completed = false, block: string | null = null): string {
  if (v === null) return '';
  const shot = PROLOGUE_SHOTS[v.phase === 'play' || (v.phase === 'end' && v.mode === 'first') ? v.shot : v.phase === 'gate' ? GATE_SHOT : PROLOGUE_SHOTS.length - 1]!;
  const sample = v.mode === 'replay' && (v.phase === 'end' || (v.phase === 'play' && v.shot > GATE_SHOT));
  const badge = v.mode === 'replay' ? `<p class="prologue-badge" data-testid="prologue-badge">${sample ? '故事样例' : '故事回看'} · 不代表本局进度</p>` : '';
  const progress = v.phase === 'gate' ? `05 / 09 · ${v.mode === 'replay' ? '回看暂停' : '轮到你了'}` : v.phase === 'end' ? (v.mode === 'first' ? '06 / 09 · 首果已入库' : '09 / 09 · 完') : `${pad(v.shot)} / ${pad(PROLOGUE_SHOTS.length - 1)}`;
  const state = v.phase !== 'play' ? '' : v.playing ? '播放中' : v.pause === 'hidden' ? '页面离开，已暂停' : '已暂停';
  return `<section class="prologue" role="dialog" aria-modal="true" aria-labelledby="prologue-title" data-testid="prologue" data-mode="${v.mode}" data-phase="${v.phase}" data-shot="${shot.id}" data-playing="${v.playing}">
    <div class="prologue-card">
      <div class="prologue-head">
        <p class="prologue-brand">荣记修理铺 <span>· 序章</span></p>
        ${badge}
      </div>
      <p class="prologue-chapter"><span>${esc(shot.chapter)}</span><span data-testid="prologue-progress">${progress}</span></p>
      ${v.phase === 'play' ? stage(v) : gate(v, hasState, completed, availableWhole, block)}
      ${v.mode === 'first' && shot.id === '06' && availableWhole !== undefined ? `<p data-testid="opening-fruit-result">首次校准已提交 · 当前可用 ${availableWhole} 苹果，接下来继续经营。</p>` : ''}
      ${v.mode === 'first' && shot.id === '06' && !sound?.musicOnly && sound?.status?.state === 'locked' ? `<p>恢复故事后，点一次开启声音。${button('prologue-audio-unlock', '开启声音')}</p>` : ''}
      <p class="prologue-note" data-testid="prologue-note">${v.mode === 'replay' ? '按自己的节奏回看，可随时结束回看' : '按自己的节奏阅读，可随时跳过或从经营手册重看'}${TIMER_NOTE[timer]}${state === '' ? '' : `<span class="prologue-state" data-testid="prologue-state"> · ${state}</span>`}</p>
      <div class="prologue-actions">${actions(v, hasState, ready, completed)}</div>
      ${sound ? `<div data-prologue-audio>${renderPrologueSound(sound)}</div>` : ''}
    </div>
  </section>`;
}
