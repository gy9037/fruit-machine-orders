// #119 公开、纯数学合成技术夹具。没有人声、录音候选、最终音乐或听审结论。
import { voWindow } from './prologue-audio';
import type { AudioFact, AudioManifest } from './prologue-audio';
import { PROLOGUE_SHOTS } from './views/prologue';
import { lineMs } from './prologue-player';
import { localAudioAssetUrl } from './audio-asset-url';

// 沿现有assets.ts的Vite URL索引，只列公开两文件，不扫描本地候选。
const files = import.meta.glob(['../../assets/audio-fixtures/technical-bed.wav', '../../assets/audio-fixtures/technical-cue.wav'], {
  query: '?url', import: 'default', eager: true,
}) as Record<string, string>;

export const TECHNICAL_AUDIO: AudioManifest = {
  version: 'public-synthetic-119-v1',
  status: 'fixture',
  assets: [{ id: 'technical-bed', url: localAudioAssetUrl(files['../../assets/audio-fixtures/technical-bed.wav']!) }, { id: 'technical-cue', url: localAudioAssetUrl(files['../../assets/audio-fixtures/technical-cue.wav']!) }],
  cues: PROLOGUE_SHOTS.flatMap((shot, n) => {
    const requires: AudioFact[] = shot.id === '06' ? ['fruitLanded'] : shot.id === '07' ? ['selfTasted'] : shot.id === '08' ? ['selfTasted', 'visitOpen'] : [];
    const fruit = shot.id === '06' ? 'apple' : shot.id === '07' ? 'orange' : undefined;
    const vo = shot.captions.flatMap(cap => {
      if (cap.id === null) return [];
      const win = voWindow(shot.id, cap.id)!;
      return [{ id: `technical-${cap.id}`, shot: shot.id, asset: 'technical-cue', layer: 'vo' as const,
        ...win, line: cap.id, speaker: cap.speaker!, requires, ...(fruit ? { fruit } : {}), gain: 0.3 }];
    });
    // 06—08不放无门声床，便于核对整个事实受限片段确实无声。
    if (requires.length > 0) return vo;
    return [...vo, { id: `technical-bed-${shot.id}`, shot: shot.id, asset: 'technical-bed', layer: 'amb' as const,
      start: 0, end: shot.captions.reduce((sum, _, i) => sum + lineMs(n, i) / 1000, 0),
      loop: true, gain: 0.18, fadeIn: 0.25, fadeOut: 0.03 }];
  }),
};
