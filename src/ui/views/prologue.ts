import { esc } from '../format';
import { prologueIcon } from '../prologue-icons';
import { assetUrl, img } from '../assets';
import type { StoryView } from '../prologue-player';
import { audioStatusText } from '../prologue-audio';
import type { AudioStatus } from '../prologue-audio';
import { MUSIC_TRACKS } from '../../app/music';
import type { MusicChoice } from '../../app/music';

export interface PrologueSoundView {
  status: AudioStatus | null;
  error: string | null;
  notice: string | null;
  candidate?: boolean;
  musicOnly?: boolean;
  diagnostics?: boolean;
  expanded?: boolean;
  musicChoice?: MusicChoice;
  waitingForMusic?: boolean;
}

export function renderPrologueSound(sound: PrologueSoundView): string {
  const s = sound.status;
  const candidateText = sound.musicOnly
    ? '选择背景音乐；完整署名见帮助／制作名单。'
    : '本地原声候选 · 未最终试听；字幕照常。';
  {
    const failure = sound.error || (s && (s.state === 'blocked' || s.state === 'unavailable' || Object.keys(s.failed).length > 0));
    return `<button type="button" class="prologue-enable-music" data-key="prologue-enable-music" data-action="prologue-audio-unlock" data-testid="prologue-enable-music"${!sound.waitingForMusic && s && !s.muted && (s.state === 'locked' || s.state === 'blocked') ? '' : ' hidden'}>♪ 点画面开启背景音乐</button>${failure && !sound.waitingForMusic ? `<p role="status">${sound.musicOnly ? '背景音乐' : '声音'}暂不可用，字幕照常。${s ? button('prologue-audio-unlock', '重试声音') : ''}</p>` : ''}
      <p role="status" data-testid="prologue-audio-notice"${sound.notice ? '' : ' hidden'}>${esc(sound.notice ?? '')}</p>
      <div class="prologue-sound" data-key="sound-settings"><button type="button" data-action="prologue-sound-settings" aria-label="声音与显示设置" title="声音与显示设置" aria-expanded="${sound.expanded === true}">${prologueIcon('prologue-sound-settings', '声音与显示设置')}<span>${sound.musicChoice === 'off' ? '音乐关' : '音乐'}</span></button><div class="prologue-sound-panel"${sound.expanded ? '' : ' hidden'}>
      <p>${sound.musicOnly && sound.musicChoice === 'off' ? '背景音乐已关闭。' : sound.musicOnly && !s ? '所选背景音乐暂不可用，字幕照常。' : sound.candidate ? candidateText : s?.manifest.status === 'fixture' ? '开发测试音 · 非正式配音' : '此版本暂无背景音乐或配音，安静阅读。'}</p>
      ${sound.musicOnly ? `<div class="prologue-music-choices" role="group" aria-label="背景音乐选择"><b>背景音乐</b><button type="button" data-action="prologue-music-choice" data-arg="off" data-testid="prologue-music-off" aria-pressed="${sound.musicChoice === 'off'}">关闭音乐</button>${MUSIC_TRACKS.map(t => `<button type="button" data-action="prologue-music-choice" data-arg="${esc(t.id)}" data-testid="prologue-music-${esc(t.id)}" aria-pressed="${sound.musicChoice === t.id}">${esc(t.title)} · ${esc(t.style)}</button>`).join('')}</div>` : ''}
      ${s ? `<p data-testid="prologue-audio-status" role="status">${esc(sound.musicOnly ? audioStatusText(s).replace('（未听审候选，非最终）', '') : audioStatusText(s))}</p>
      ${s.state === 'blocked' || s.state === 'locked' ? button('prologue-audio-unlock', '开启声音 / 重试') : ''}${button('prologue-audio-mute', sound.musicOnly ? (s.muted ? '取消全部静音' : '全部静音') : (s.muted ? '取消静音' : '静音'))}
      <label>音量 <input type="range" min="0" max="100" step="1" value="${s.volume}" data-testid="prologue-volume" data-action="pref-volume" aria-label="音量"></label>` : sound.error ? '<p data-testid="prologue-audio-status">声音清单无效，字幕照常</p>' : ''}</div></div>`;
  }
}

/** A blocked browser must not consume the story before its music starts. */
export function renderPrologueStart(sound: PrologueSoundView): string {
  const failed = sound.status?.state === 'unavailable' || Object.keys(sound.status?.failed ?? {}).length > 0;
  const note = failed ? '音乐暂不可用，可重试或关闭音乐继续。'
    : sound.status?.state === 'blocked' ? '背景音乐已选好，点击开始播放。'
    : '正在准备背景音乐，画面尚未开始。';
  return `<h2>开始开场</h2><p id="prologue-start-note" role="status">${note}</p><div class="prologue-start-actions">
    ${textButton('prologue-start', failed ? '重试并开始' : '开始开场（含音乐）', { primary: true })}
    ${textButton('prologue-start-silent', '关闭音乐并继续')}
  </div>`;
}

// 开篇九镜：镜头结构、时长与字幕时刻沿开篇动态漫画交接（样片排布，秒），不是游戏已验时长；字幕展示另有阅读下限（prologue-player）。
// 字幕文本为阿荣第一人称录音目标稿（18 句，ID V01a—V09b），说话人另行显示；
// 本地候选未与最终录音逐字核准。公开源码不含私有位图与录音，缺素材时安静／文字回退。
// 06—09 中的水果只是故事样例，不锁定首转果种；画面描述不点名具体果种。
export type PrologueSpeaker = '旁白' | '阿荣' | '杂货铺老板' | '老陈';

export interface PrologueCaption {
  /** 本镜内起始时刻（秒）。 */
  at: number;
  /** 录音目标稿台词 ID；留白段为 null。 */
  id: string | null;
  /** 旁白是第一人称回忆，不显示标签；对白显示说话人。 */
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
  { id: '04', title: '淘旧机', chapter: '第二章 · 多修一样', duration: 12, glyph: '机', alt: '杂货铺老板揭开蓝色水果机的盖布，阿荣站在一旁查看', captions: [line(0, 'V04a', '杂货铺老板', '这台坏了挺久，你还要？'), line(5, 'V04b', '阿荣', '东西没坏透，就还有办法。')] },
  { id: '05', title: '夜里修', chapter: '第二章 · 多修一样', duration: 10, glyph: '修', alt: '阿荣夜里维修水果机，水果机前门朝左打开，露出灯板和线路', captions: [line(0, 'V05a', '旁白', '那天，我又把店里的灯留到了很晚。'), line(5, 'V05b', '旁白', '接好最后一根线，那台旧机器终于亮了。')] },
  { id: '06', title: '真水果', chapter: '第二章 · 多修一样', duration: 8, glyph: '果', alt: '一颗真水果落在出果口，阿荣惊讶地凑近查看', captions: [{ at: 0, id: null, speaker: null, text: '' }, line(2, 'V06a', '阿荣', '……真果子？')] },
  { id: '07', title: '先尝尝', chapter: '第三章 · 学着开口', duration: 9, glyph: '尝', alt: '阿荣洗净手剥开水果尝了一口，桌上摆着干净果盘', captions: [line(0, 'V07a', '旁白', '我洗净手，剥开一颗，自己先尝了一瓣。'), line(4.5, 'V07b', '阿荣', '我修的是游戏机，还是果园？')] },
  { id: '08', title: '面对客人', chapter: '第三章 · 学着开口', duration: 12, glyph: '客', alt: '第二天老陈来取风扇，阿荣看向客人，把果盘递近', captions: [line(0, 'V08a', '旁白', '第二天，老陈来取我修好的风扇。'), line(4, 'V08b', '老陈', '阿荣，你这儿怎么还摆起水果了？'), line(8, 'V08c', '阿荣', '帮朋友代卖点尾货。您尝尝？')] },
  { id: '09', title: '未发草稿', chapter: '第三章 · 学着开口', duration: 9, glyph: '稿', alt: '阿荣拿起旧手机，手指停在一条还没发出的水果推荐购买草稿上', captions: [line(0, 'V09a', '旁白', '修东西，我熟。'), line(4, 'V09b', '旁白', '可开口做生意，还得练。')] },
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

/** 底部控制条的带字按钮：动作与可访问名称同一来源。 */
function textButton(action: string, label: string, opts: { primary?: boolean; testid?: string; icon?: string } = {}): string {
  const testid = opts.testid ?? action;
  const cls = `pg-btn${opts.primary === true ? ' primary' : ''}${opts.icon === undefined ? '' : ' pg-btn-icon'}`;
  return `<button type="button" class="${cls}" data-action="${action}" data-testid="${testid}" aria-label="${esc(label)}">${opts.icon === undefined ? '' : prologueIcon(opts.icon, label)}<span>${esc(label)}</span></button>`;
}

function iconButton(action: string, label: string): string {
  return `<button type="button" class="pg-icon-btn" data-action="${action}" data-testid="${action}" aria-label="${esc(label)}" title="${esc(label)}">${prologueIcon(action, label)}</button>`;
}

/** 镜头层：现有 R12 开篇位图（1586×992）整幅铺进 1586×992 舞台，不拿 R18 效果图当底图。 */
function shotArt(shot: PrologueShot): string {
  const imageId = OPENING_IMAGE_IDS[shot.id];
  const url = imageId ? assetUrl(imageId) : null;
  if (shot.id === '06') {
    const background = assetUrl(PROLOGUE_IMAGE_IDS[5]);
    // Never expose the orange while either source is missing or decoding.
    const layers = url && background ? `<div class="prologue-06-layers">
      ${img(background, 'prologue-06-background')}${img(url, 'prologue-06-apple')}
      ${img(background, 'prologue-06-front')}
    </div>` : '';
    return `<div class="prologue-art" data-resource-id="outlet-fruit-apple" data-keep aria-hidden="true">${layers}</div>`;
  }
  return `<div class="prologue-art" data-resource-id="${imageId ?? ''}" aria-hidden="true">${url ? img(url, 'prologue-picture') : `<span class="prologue-art-glyph">${esc(shot.glyph)}</span>`}</div>`;
}

const loadingFruitLayers = new WeakSet<Element>();
/** Show the composite atomically only after both actual images decode. */
export function preparePrologueFruit(root: Element): void {
  const layers = root.querySelector<HTMLElement>('.prologue-06-layers');
  if (!layers || loadingFruitLayers.has(layers)) return;
  loadingFruitLayers.add(layers);
  const images = [...layers.querySelectorAll<HTMLImageElement>('img')];
  if (images.length !== 3) return;
  void Promise.all(images.map(image => image.decode())).then(() => {
    if (layers.isConnected) layers.classList.add('ready');
  }).catch(() => { /* Description remains visible on failure. */ });
}

/** 18 句中的当前位置：留白段不计编号；用于底栏 V05a · 9/18。 */
function linePosition(v: StoryView): { id: string | null; index: number; total: number } {
  let index = 0;
  let total = 0;
  let hit: { id: string | null; index: number } = { id: null, index: 0 };
  PROLOGUE_SHOTS.forEach((shot, si) => {
    shot.captions.forEach((cap, li) => {
      if (cap.id === null) return;
      total++;
      index++;
      if (si === v.shot && li === v.line) hit = { id: cap.id, index };
    });
  });
  return { ...hit, total };
}

function progressText(v: StoryView): string {
  if (v.phase === 'gate') return `05 / 09 · ${v.mode === 'replay' ? '回看暂停' : '轮到你了'}`;
  if (v.phase === 'end') return v.mode === 'first' ? '06 / 09 · 首果已入库' : '09 / 09 · 完';
  const at = linePosition(v);
  return at.id === null ? `${pad(v.shot)} / 09 · 静场` : `${at.id} · ${at.index}/${at.total}`;
}

function stage(v: StoryView): string {
  const shot = PROLOGUE_SHOTS[v.shot]!;
  const imageId = OPENING_IMAGE_IDS[shot.id];
  const hasArt = shot.id !== '06' && imageId !== undefined && assetUrl(imageId) !== null;
  const cap = shot.captions[v.line];
  const who = cap === undefined || cap.text === '' || cap.speaker === null || cap.speaker === '旁白'
    ? ''
    : `<span class="prologue-speaker">${esc(cap.speaker)}：</span>`;
  const lines = cap === undefined || cap.text === '' ? '' : `<p class="prologue-line current" data-key="line-${shot.id}-${cap.id ?? v.line}" data-line="${cap.id ?? ''}">${who}<span class="prologue-text">${esc(cap.text)}</span></p>`;
  const desc = shot.id === '06' ? (v.mode === 'first' ? '本次首果的苹果已入库' : '苹果出果口样例，不代表本局进度') : shot.alt;
  return `<figure class="prologue-stage" data-testid="prologue-stage" data-key="stage-${shot.id}">
      ${shotArt(shot)}
      <figcaption class="prologue-desc${hasArt ? ' prologue-sr' : ''}" data-testid="prologue-desc">画面：${esc(desc)}</figcaption>
      <h1 id="prologue-title" tabindex="-1" class="prologue-sr" data-key="title-${shot.id}">${esc(shot.title)}</h1>
      <p class="prologue-chapter prologue-sr" data-testid="prologue-chapter">${esc(shot.chapter)}</p>
      <div class="prologue-captions" data-testid="prologue-captions" aria-live="${v.playing ? 'polite' : 'off'}">${lines}</div>
    </figure>`;
}

/** 九镜来源ID显式登记；06/07原图不可冒充本局苹果／已试吃。 */
export const PROLOGUE_IMAGE_IDS = ['prologue-shot-01', 'prologue-shot-02', 'prologue-shot-03', 'prologue-shot-04', 'prologue-shot-05', 'prologue-shot-06', 'prologue-shot-07', 'prologue-shot-08', 'prologue-shot-09'] as const;
// 07 只在手册回看出现并带“故事样例”标；首播/首果演出不走 07，也不写 selfTasted。
const OPENING_IMAGE_IDS: Record<string, string> = {
  '01': PROLOGUE_IMAGE_IDS[0], '02': PROLOGUE_IMAGE_IDS[1], '03': PROLOGUE_IMAGE_IDS[2],
  '04': PROLOGUE_IMAGE_IDS[3], '05': PROLOGUE_IMAGE_IDS[4], '06': 'outlet-fruit-apple',
  '07': PROLOGUE_IMAGE_IDS[6], '08': PROLOGUE_IMAGE_IDS[7], '09': PROLOGUE_IMAGE_IDS[8],
};

function gate(v: StoryView, hasState: boolean, completed: boolean, availableWhole: number | undefined, block: string | null): string {
  const shot = PROLOGUE_SHOTS[v.phase === 'end' ? (v.mode === 'first' ? v.shot : PROLOGUE_SHOTS.length - 1) : GATE_SHOT]!;
  const imageId = OPENING_IMAGE_IDS[shot.id];
  const hasArt = imageId !== undefined && assetUrl(imageId) !== null;
  const testid = v.phase === 'end' ? 'prologue-end' : 'prologue-gate';
  let card: string;
  if (v.phase === 'end') {
    card = v.mode === 'first'
      ? `<h1 id="prologue-title" tabindex="-1">故事告一段落</h1><p>苹果已入库，可以继续经营。07自食尚未启用。</p>`
      : `<h1 id="prologue-title" tabindex="-1">故事回看结束</h1><p>回到经营手册，继续打理修理铺。</p>`;
  } else if (v.mode === 'replay') {
    card = `<h1 id="prologue-title" tabindex="-1">首次开场停在这里</h1>
      <p>旧机器修好后，首次开场会把水果机交给你亲手试。</p>
      <p>后面的 06—09 是故事回看：不代表这一局已经转出水果、尝过水果或做成生意。</p>`;
  } else if (completed) {
    const stock = availableWhole === undefined ? '当前整苹果数量暂不可用' : availableWhole > 0 ? `当前可用 ${availableWhole} 整苹果` : '当前没有可用于这段演出的整苹果';
    card = `<h1 id="prologue-title" tabindex="-1">开台准备已完成</h1><p>${esc(stock)}。${block ? `暂不能续接06：${esc(block)}。` : ''}历史校准仍保留，可以返回经营界面，无需重新修理或校准。</p>`;
  } else {
    card = `<h1 id="prologue-title" tabindex="-1">轮到你亲手修机了</h1>
      <p>接下来${hasState ? '：去水果机完成供电配件教程——到杂货铺买 12 币旧货箱、搜出供电配件、在改装台修好，再真实投币、押苹果 1 分试机' : '可进入水果机查看真实进度'}。</p>
      <p class="prologue-small">后面的故事可以随时在“经营手册”里点“重看序章”回看。</p>`;
  }
  return `<figure class="prologue-stage prologue-stage-gate" data-testid="prologue-stage" data-key="gate-${shot.id}">
      ${shotArt(shot)}
      ${hasArt ? '' : `<figcaption class="prologue-desc" data-testid="prologue-desc">画面：${esc(shot.alt)}</figcaption>`}
      <div class="prologue-gate" data-testid="${testid}" data-key="${v.phase}">${card}</div>
    </figure>`;
}

function actions(v: StoryView, hasState: boolean, completed: boolean): string {
  if (v.mode === 'first') {
    if (v.phase === 'play') {
      return textButton('prologue-toggle', v.playing ? '暂停' : '继续播放', { icon: 'prologue-toggle' });
    }
    if (v.phase === 'end') return textButton('prologue-exit', '继续经营', { primary: true });
    return `${textButton('prologue-exit', completed ? '继续经营' : '回到店里')}${hasState && !completed ? textButton('prologue-to-machine', '动手修机', { primary: true }) : ''}`;
  }
  const prev = textButton('prologue-prev', '上一镜', { testid: 'prologue-prev' });
  const next = textButton('prologue-next', '下一镜', { testid: 'prologue-next' });
  if (v.phase === 'play') return `${prev}${iconButton('prologue-toggle', v.playing ? '暂停' : '继续播放')}${next}`;
  if (v.phase === 'end') return `${prev}${textButton('prologue-exit', '返回手册', { primary: true })}`;
  if (v.mode === 'replay') return `${prev}${textButton('prologue-exit', '返回手册')}${textButton('prologue-more', '继续回看后续故事', { primary: true })}`;
  return `${prev}${textButton('prologue-exit', '回到店里', { primary: !hasState })}${hasState ? textButton('prologue-to-machine', '去水果机', { primary: true }) : ''}`;
}

const NAV_ITEMS = [
  { id: 'scene', label: '店铺' },
  { id: 'machine', label: '机台' },
  { id: 'orders', label: '手机' },
  { id: 'inventory', label: '库存' },
] as const;

/** 底栏四入口：只做页间导航；序章期间离开等于结束演出，不写经营数据。 */
function navBar(): string {
  return NAV_ITEMS.map((it) => `<button type="button" class="pg-nav-item" data-action="prologue-leave" data-arg="${it.id}" data-testid="prologue-nav-${it.id}">${prologueNavIcon(it.id)}<span>${it.label}</span></button>`).join('');
}

function prologueNavIcon(id: string): string {
  const paths: Record<string, string> = {
    scene: '<path d="M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"/>',
    machine: '<path d="M12 3.5 15 9l5.5 3L15 15l-3 5.5L9 15l-5.5-3L9 9z"/>',
    orders: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10.5 18.5h3"/>',
    inventory: '<path d="M4 8.5 12 4l8 4.5V19l-8 1.5L4 19z"/><path d="M4 8.5 12 10l8-1.5M12 10v10"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[id] ?? paths.scene}</svg>`;
}

/**
 * 序章覆盖层。first：首次开场 01—05，05 后停点交给玩家；replay：手册重看，持续标明“故事回看”。
 * 画外上下栏沿用 R18 系统／改装页；中间是 1586×992 设计舞台，镜头层用现有开篇位图，字幕压在安全区。
 * 只渲染演出与控制，不含任何经营动作；“去水果机”只是导航。
 */
export function renderPrologue(v: StoryView | null, timer: PrologueTimer, hasState: boolean, sound?: PrologueSoundView, availableWhole?: number, completed = false, block: string | null = null, wallet = '', reduced = false): string {
  if (v === null) return '';
  const shot = PROLOGUE_SHOTS[v.phase === 'play' ? v.shot : v.phase === 'gate' ? GATE_SHOT : (v.mode === 'first' ? v.shot : PROLOGUE_SHOTS.length - 1)]!;
  const sample = v.mode === 'replay' && (v.phase === 'end' || (v.phase === 'play' && v.shot > GATE_SHOT));
  const tasting = v.mode === 'replay' && v.phase === 'play' && v.shot === GATE_SHOT + 2;
  const badge = v.mode === 'replay' ? `<p class="prologue-badge" data-testid="prologue-badge">${tasting ? '故事样例 · 不代表本局进度 · 试吃未启用' : `${sample ? '故事样例' : '故事回看'} · 不代表本局进度`}</p>` : '';
  const state = v.phase !== 'play' || v.playing ? '' : v.pause === 'hidden' ? '页面离开，已暂停' : '已暂停';
  const note = `按自己的节奏阅读，可随时跳过或从经营手册重看${TIMER_NOTE[timer]}`;
  const noteLive = timer !== 'none';
  const waiting = sound?.waitingForMusic === true;
  const skip = v.phase === 'play' ? textButton('prologue-skip', v.mode === 'replay' ? '结束回看' : '跳过', { testid: 'prologue-skip' }) : '';
  return `<section class="prologue" role="dialog" aria-modal="true" aria-labelledby="prologue-title" data-testid="prologue" data-mode="${v.mode}" data-phase="${v.phase}" data-shot="${shot.id}" data-playing="${v.playing}" data-reduced="${reduced}">
    <header class="prologue-chrome prologue-chrome-top" data-testid="prologue-chrome-top">
      <button type="button" class="pg-back" data-action="prologue-exit" data-testid="prologue-back" aria-label="返回店铺"><span aria-hidden="true">‹</span><span>返回店铺</span></button>
      <span class="pg-rule" aria-hidden="true"></span>
      <span class="pg-title">开场序章</span>
      <div class="pg-top-right">
        <span class="pg-wallet-wrap"><span class="pg-wallet-label" aria-hidden="true">余额</span>${wallet || '<span class="pg-wallet-empty">—</span>'}<span class="pg-wallet-unit" aria-hidden="true">币</span></span>
        ${sound ? `<div class="prologue-audio-slot" data-prologue-audio>${renderPrologueSound(sound)}</div>` : ''}
      </div>
    </header>
    <div class="prologue-stage-wrap">
      ${v.phase === 'play' ? stage(v) : gate(v, hasState, completed, availableWhole, block)}
      ${waiting && sound ? `<div class="prologue-start-card" data-prologue-start data-key="music-start" aria-describedby="prologue-start-note">${renderPrologueStart(sound)}</div>` : ''}
      ${badge}
      <p class="prologue-note${noteLive ? ' is-live' : ' prologue-sr'}" data-testid="prologue-note">${esc(note)}</p>
    </div>
    <footer class="prologue-chrome prologue-chrome-bottom" data-testid="prologue-chrome-bottom">
      <div class="pg-controls">
        ${waiting ? '' : actions(v, hasState, completed)}
        <span class="pg-progress" data-testid="prologue-progress">${progressText(v)}</span>
        <span class="prologue-state" data-testid="prologue-state">${waiting ? ' · 等待音乐' : state === '' ? '' : ` · ${state}`}</span>
      </div>
      <nav class="pg-nav" aria-label="快捷入口">${navBar()}</nav>
      <div class="pg-extras">
        ${skip}
        <button type="button" class="pg-btn pg-motion" data-action="prologue-motion" data-testid="prologue-motion" aria-pressed="${reduced}">${reduced ? '恢复动态' : '减少动态'}</button>
      </div>
    </footer>
  </section>`;
}
