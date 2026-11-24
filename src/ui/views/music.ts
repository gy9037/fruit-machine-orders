// 右下角音乐控件（#141 R5D）：当前曲名／♪，展开可立即切换四首候选或关闭。
// 无本地音频资源时整块不渲染，公开构建保持安静，不显示错误。

import { MUSIC_TRACKS, musicTrack } from '../../app/music';
import type { MusicTrack } from '../../app/music';
import { esc } from '../format';
import type { GameAudioStatus } from '../game-audio';

export interface MusicDockView {
  status: GameAudioStatus;
  expanded: boolean;
}

export function musicDockLabel(s: GameAudioStatus): string {
  if (s.choice === 'off') return '音乐关';
  if (s.state === 'unavailable') return '音乐不可用';
  if (s.state === 'blocked') return '点 ♪ 播放';
  if (s.loading) return '正在载入…';
  if (s.failedChoice === s.choice) return '此曲不可用';
  if (s.muted) return '已静音';
  if (!s.playing) return '点 ♪ 播放';
  return musicTrack(s.choice)?.title ?? '音乐关';
}

function choiceButton(track: MusicTrack, selected: boolean): string {
  return `<button type="button" class="music-choice" data-action="music-choice" data-arg="${esc(track.id)}" data-testid="music-choice-${esc(track.id)}" aria-pressed="${selected}">
    <span class="music-choice-title">${esc(track.title)}</span>
    <span class="music-choice-meta">${esc(track.style)} · ${esc(track.author)}</span>
  </button>`;
}

export function renderMusicDock(view: MusicDockView | null): string {
  if (view === null || !view.status.available) return '';
  const s = view.status;
  const label = musicDockLabel(s);
  const current = musicTrack(s.choice);
  const blocked = s.state === 'locked' || s.state === 'blocked' || s.state === 'unlocking';
  const hint =
    s.state === 'unavailable'
      ? '此浏览器无法播放音乐。'
      : blocked
        ? '浏览器未允许自动播放，点 ♪ 播放。'
        : s.loading
          ? '正在载入当前曲目…'
          : s.failedChoice === s.choice
            ? '这首暂时无法载入，可换一首或再点一次 ♪。'
            : current === null
              ? '游戏过程不播放背景音乐；机台音效仍按音量与静音设置。'
              : `${esc(current.title)} · ${esc(current.author)} · CC0 1.0`;
  return `<div class="music-dock" data-testid="music-dock" data-choice="${esc(s.choice)}" data-state="${esc(s.state)}">
    <button type="button" class="music-toggle${s.playing && !s.muted ? ' playing' : ''}" data-action="music-toggle" data-testid="music-toggle" aria-expanded="${view.expanded}" aria-controls="music-panel" aria-label="背景音乐：${esc(label)}，展开选择">
      <span class="music-note" aria-hidden="true">♪</span><span class="music-label" data-testid="music-current">${esc(label)}</span>
    </button>
    <div class="music-panel" id="music-panel" role="group" aria-label="背景音乐选择" data-testid="music-panel"${view.expanded ? '' : ' hidden'}>
      <div class="music-panel-head"><b>背景音乐</b><button type="button" data-action="music-close" data-testid="music-close">收起</button></div>
      <p class="music-hint" data-testid="music-hint">${hint}</p>
      ${blocked ? `<button type="button" class="music-play" data-action="music-play" data-testid="music-play">点 ♪ 播放</button>` : ''}
      <div class="music-choices">
        ${MUSIC_TRACKS.map((t) => choiceButton(t, s.choice === t.id)).join('')}
        <button type="button" class="music-choice" data-action="music-choice" data-arg="off" data-testid="music-choice-off" aria-pressed="${s.choice === 'off'}">
          <span class="music-choice-title">关闭</span><span class="music-choice-meta">不播放背景音乐</span>
        </button>
      </div>
      <p class="music-credit">CC0 1.0 · 完整署名见设置／经营手册</p>
    </div>
  </div>`;
}
