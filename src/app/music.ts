// 背景音乐目录（#141 R5D）：只有偏好选择与公开署名，不含音频数据。
// 音频文件仅从本地 .local/audio-r5/ 打包（见 ui/game-music-assets.ts）；公开源码与构建缺文件时安静回退。
// 曲目均为 CC0 1.0，完整来源与作者见 docs/audio/game-music-credits.md。

export const MUSIC_CHOICES = ['off', 'vaporware', 'head-in-the-sand', 'happy-vibes', 'jrpg-piano'] as const;
export type MusicChoice = (typeof MUSIC_CHOICES)[number];

export interface MusicTrack {
  /** 持久化与资源匹配用的稳定 ID（也是 prefs 值）。 */
  id: Exclude<MusicChoice, 'off'>;
  /** 本地候选文件名；只按文件名匹配，不扫描任意目录。 */
  file: string;
  title: string;
  /** 风格短名，用于切换面板。 */
  style: string;
  author: string;
}

export const MUSIC_TRACKS: readonly MusicTrack[] = [
  {
    id: 'vaporware',
    file: 'vaporware.mp3',
    title: 'Vaporware',
    style: '安静钢琴',
    author: 'The Cynic Project',
  },
  {
    id: 'head-in-the-sand',
    file: 'head-in-the-sand.ogg',
    title: 'Head in the Sand',
    style: '复古 NES',
    author: 'congusbongus',
  },
  {
    id: 'happy-vibes',
    file: 'happy-vibes.mp3',
    title: 'Happy Vibes',
    style: '轻快合成',
    author: 'Ruskerdax',
  },
  {
    id: 'jrpg-piano',
    file: 'jrpg-piano.mp3',
    title: 'JRPG Piano',
    style: '旧夜钢琴',
    author: 'Joth',
  },
];

/** 未保存过选择时的默认曲目；用户可在音乐控件里改为关闭或其他三首。 */
export const DEFAULT_MUSIC: MusicChoice = 'vaporware';

export function isMusicChoice(v: unknown): v is MusicChoice {
  return typeof v === 'string' && (MUSIC_CHOICES as readonly string[]).includes(v);
}

/** 选择 → 曲目信息；关闭或未知 ID 返回 null。 */
export function musicTrack(choice: MusicChoice): MusicTrack | null {
  return MUSIC_TRACKS.find((t) => t.id === choice) ?? null;
}
