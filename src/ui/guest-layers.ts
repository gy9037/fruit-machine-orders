// #221：阿芬、老陈、万利、阿海、阿琴、小满、周伯（以及以后只放包的客人）的坐姿分层。
// 目录是 assets/plan-art/local-r25/guest-layers/<customerKey>/placement.json 和 assets/*.png。
// 这些包只有 sitting-fixed。客人离开后的空凳仍由梁叔包的 empty-inferred 来画；梁叔包不可用时用旧凳子。
// 梁叔自己的包仍在 liang-layers/，不从这里读。默认测试不读磁盘上的客人包，避免合成包改掉旧画法断言。

import { assetFailed } from './assets';
import {
  LIANG_SITTING,
  inspectLiangPack,
} from './liang-pack';
import type { LiangLayer, LiangPack } from './liang-pack';
import { liangGroupHtml, liangGroupZ } from './liang-layers';

const placementFiles = import.meta.glob('../../assets/plan-art/local-r25/guest-layers/*/placement.json', {
  import: 'default',
  eager: true,
}) as Record<string, unknown>;

const pngFiles = import.meta.glob('../../assets/plan-art/local-r25/guest-layers/*/assets/*.png', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** 测试注入。未登记的客人：测试模式走旧画法，其他模式读磁盘。 */
let testPacks: Map<string, LiangPack | null> | undefined;

export function setGuestPackForTests(key: string, pack: LiangPack | null): void {
  if (import.meta.env.MODE !== 'test' && import.meta.env.MODE !== 'private-resources') return;
  if (testPacks === undefined) testPacks = new Map();
  testPacks.set(key, pack);
}

export function resetGuestPacksForTests(): void {
  testPacks = undefined;
}

function keyFromPath(path: string): string | null {
  const match = /\/guest-layers\/([^/]+)\//.exec(path);
  return match?.[1] ?? null;
}

function urlFor(key: string, file: string): string | null {
  const suffix = `/guest-layers/${key}/${file}`;
  const hit = Object.entries(pngFiles).find(([path]) => path.endsWith(suffix));
  return hit?.[1] ?? null;
}

/** 同一张图可能被几位客人共用。地址后面加上客人键，失败只关掉这一位。 */
export function guestLayerSrc(key: string, url: string): string {
  if (url === '' || url.endsWith(`#${key}`)) return url;
  return `${url}#${key}`;
}

function withGuestSrc(key: string, pack: LiangPack): LiangPack {
  return {
    ...pack,
    layers: pack.layers.map((layer) => ({ ...layer, url: guestLayerSrc(key, layer.url ?? '') })),
  };
}

function usable(pack: LiangPack | null): LiangPack | null {
  if (pack === null) return null;
  return pack.layers.some((layer) => {
    const url = layer.url ?? '';
    return url !== '' && assetFailed(url);
  }) ? null : pack;
}

function packFromDisk(key: string): LiangPack | null {
  const entry = Object.entries(placementFiles).find(([path]) => keyFromPath(path) === key);
  if (entry === undefined) return null;
  const inspected = inspectLiangPack(entry[1], {
    label: `客人 ${key} 的分层资源包`,
    requiredStates: [LIANG_SITTING],
    allowOmittedPose: true,
    character: key,
  });
  if (!inspected.ok) {
    if (import.meta.env.DEV) throw new Error(inspected.message);
    return null;
  }
  const missing = inspected.pack.layers.find((layer) => urlFor(key, layer.file) === null);
  if (missing !== undefined) {
    const message = `客人 ${key} 的分层资源包不合格：层 ${missing.id} 的文件缺失（${missing.file}）`;
    if (import.meta.env.DEV) throw new Error(message);
    return null;
  }
  return {
    ...inspected.pack,
    layers: inspected.pack.layers.map((layer) => ({ ...layer, url: urlFor(key, layer.file) ?? '' })),
  };
}

/** 这位客人当前可用的坐姿包。梁叔不走这里。任一图层加载失败则整包停用。 */
export function activeGuestPack(key: string): LiangPack | null {
  if (key === 'liang_shu' || key === '') return null;
  const raw = testPacks?.has(key)
    ? testPacks.get(key) ?? null
    : import.meta.env.MODE === 'test' ? null : packFromDisk(key);
  if (raw === null) return null;
  return usable(withGuestSrc(key, raw));
}

export function guestSittingHtml(
  key: string,
  pack: LiangPack,
  options: { className?: string; testid?: string; avatarId?: string | null; place: 'scene' | 'visit' },
): string {
  return liangGroupHtml(pack, LIANG_SITTING, {
    customerKey: key,
    z: liangGroupZ(options.place, LIANG_SITTING),
    source: 'guest-layers',
    ...(options.className === undefined ? {} : { className: options.className }),
    ...(options.avatarId ? { avatarId: options.avatarId } : {}),
    ...(options.testid === undefined ? {} : { testid: options.testid }),
  });
}

export type { LiangLayer, LiangPack };
