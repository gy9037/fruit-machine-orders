// 本地音乐资源索引（#141 R5D）：只认 .local/audio-r5/ 下目录登记的四个文件。
// 公开源码没有该目录时 glob 为空，音乐控件隐藏、构建不含音频，也不报错。
// exhaustive 让 Vite 的 glob 进入点目录；不扫描其他目录，避免把未听审素材带入构建。

import { MUSIC_TRACKS } from '../app/music';
import type { MusicChoice } from '../app/music';
import { localAudioAssetUrl } from './audio-asset-url';
import type { MusicAsset } from './game-audio';

const files = import.meta.glob('../../.local/audio-r5/*.{mp3,ogg}', {
  query: '?url',
  import: 'default',
  eager: true,
  exhaustive: true,
}) as Record<string, string>;

const byFile = new Map<string, Exclude<MusicChoice, 'off'>>(MUSIC_TRACKS.map((t) => [t.file, t.id]));

export function gameMusicAssets(): readonly MusicAsset[] {
  const found = new Map<Exclude<MusicChoice, 'off'>, string>();
  for (const [path, url] of Object.entries(files)) {
    const file = path.split('/').pop() ?? '';
    const id = byFile.get(file);
    if (id === undefined || found.has(id)) continue;
    const local = localAudioAssetUrl(url);
    if (local !== '') found.set(id, local);
  }
  return MUSIC_TRACKS.flatMap((t) => {
    const url = found.get(t.id);
    return url === undefined ? [] : [{ id: t.id, url }];
  });
}
