// #281 用户提供的私有采样音效；公开源码缺资源时保留合成回退。
import { localAudioAssetUrl } from './audio-asset-url';

export type SampleKind = 'coin' | 'spin-tick';
export interface SfxAsset { id: SampleKind; url: string }

const files = import.meta.glob('../../.local/audio-sfx-281/{coin,spin-tick}.wav', {
  query: '?url', import: 'default', eager: true, exhaustive: true,
}) as Record<string, string>;

export function gameSfxAssets(): readonly SfxAsset[] {
  const result: SfxAsset[] = [];
  for (const [path, raw] of Object.entries(files)) {
    const file = path.split('/').pop();
    const id = file === 'coin.wav' ? 'coin' : file === 'spin-tick.wav' ? 'spin-tick' : null;
    const url = localAudioAssetUrl(raw);
    if (id !== null && url !== '') result.push({ id, url });
  }
  return result;
}
