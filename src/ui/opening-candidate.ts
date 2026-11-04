// 本地构建显式装入候选；公开构建此目录为空，绝不退回合成技术音。
import { PROLOGUE_SHOTS } from './views/prologue';
import { lineMs } from './prologue-player';
import type { AudioManifest } from './prologue-audio';
import { gameMusicAssets } from './game-music-assets';
import { localAudioAssetUrl } from './audio-asset-url';

const files = import.meta.glob('../../assets/opening-music/003_Vaporware_2.mp3', {
  query: '?url', import: 'default', eager: true,
}) as Record<string, string>;

/** 本地试听：原曲不处理；连续选段由现有声床衔接，响度尚未听审。 */
export function openingMusicManifest(url: string, loop = false): AudioManifest {
  return {
    version: 'opening-music-39-v1', status: 'candidate',
    assets: [{ id: 'music-vaporware', url: localAudioAssetUrl(url) }],
    // 05 preserves the interactive gate's fade-out; 06 starts a new bed for the story continuation.
    cues: PROLOGUE_SHOTS.map((shot, index) => ({
      id: `music-${shot.id}`, asset: 'music-vaporware', layer: 'mus', shot: shot.id,
      start: 0, end: shot.captions.reduce((ms, _, line) => ms + lineMs(index, line), 0) / 1000 - (index === 4 || index === 8 ? 0.5 : 0),
      offset: 0, loop, gain: 0.18,
      ...(index === 0 || index === 5 ? { fadeIn: 0.5 } : {}),
      ...(index === 4 || index === 8 ? { fadeOut: 0.7 } : {}),
    })),
  };
}

export function openingCandidate(): AudioManifest | null {
  const url = files['../../assets/opening-music/003_Vaporware_2.mp3']
    ?? gameMusicAssets().find((asset) => asset.id === 'vaporware')?.url;
  return url ? openingMusicManifest(url) : null;
}
