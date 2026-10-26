// 本地构建显式装入候选；公开构建此目录为空，绝不退回合成技术音。
import { PROLOGUE_SHOTS } from './views/prologue';
import { voWindow } from './prologue-audio';
import type { AudioManifest } from './prologue-audio';
import { localAudioAssetUrl } from './audio-asset-url';

const files = import.meta.glob('../../assets/opening-candidate/*.wav', {
  query: '?url', import: 'default', eager: true,
}) as Record<string, string>;

// 仅既有主候选中可入当前窗口的句段。其余仍须对时评审，不能删校验强播。
const included = new Set(['V01a', 'V02b', 'V03a', 'V04a', 'V04b', 'V05a', 'V05b', 'V06a', 'V08a', 'V08b', 'V08c', 'V09a', 'V09b']);
export function openingCandidate(): AudioManifest | null {
  const assets: AudioManifest['assets'][number][] = [];
  const cues: AudioManifest['cues'][number][] = [];
  for (const shot of PROLOGUE_SHOTS) for (const line of shot.captions) {
    if (!line.id || !included.has(line.id)) continue;
    const url = files[`../../assets/opening-candidate/${line.id}.wav`];
    const win = voWindow(shot.id, line.id);
    if (!url || !win) continue;
    const asset = `voice-${line.id.toLowerCase()}`;
    assets.push({ id: asset, url: localAudioAssetUrl(url) });
    cues.push({ id: asset, asset, layer: 'vo', shot: shot.id,
      line: line.id, ...(line.speaker ? { speaker: line.speaker } : {}), start: win.start, end: win.end,
      requires: shot.id === '06' ? ['fruitLanded'] : shot.id === '08' ? ['selfTasted', 'visitOpen'] : [] });
  }
  return assets.length ? { version: 'opening-candidate-39', status: 'candidate', assets, cues } : null;
}
