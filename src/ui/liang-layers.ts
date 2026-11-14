// #221：梁叔坐姿与空凳。目录不存在时不加载，画面与旧画法逐字相同。
// placement.json 在但几何不合格时，开发态直接失败；正式构建由 Vite 插件先拦住。

import { assetFailed } from './assets';
import { esc } from './format';
import {
  LIANG_CANVAS,
  LIANG_EMPTY,
  LIANG_SITTING,
  inspectLiangPack,
  layerRole,
  layersForState,
  liangHitPath,
  liangMatrixCss,
  liangSpaceStyle,
  personLayers,
} from './liang-pack';
import type { LiangLayer, LiangPack } from './liang-pack';

const placementFiles = import.meta.glob('../../assets/plan-art/local-r25/liang-layers/placement.json', {
  import: 'default',
  eager: true,
}) as Record<string, unknown>;

const pngFiles = import.meta.glob('../../assets/plan-art/local-r25/liang-layers/assets/*.png', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export type { LiangLayer, LiangPack };
export { LIANG_EMPTY, LIANG_SITTING, layersForState, personLayers, liangHitPath, liangMatrixCss, liangSpaceStyle };

/** 测试注入。null 强制走旧画法；未调用时用构建扫到的包。 */
let testPack: LiangPack | null | undefined;

export function setLiangPackForTests(pack: LiangPack | null): void {
  if (import.meta.env.MODE !== 'test' && import.meta.env.MODE !== 'private-resources') return;
  testPack = pack;
}

export function resetLiangPackForTests(): void {
  testPack = undefined;
}

function urlFor(file: string): string | null {
  const suffix = `/liang-layers/${file}`;
  const hit = Object.entries(pngFiles).find(([path]) => path.endsWith(suffix));
  return hit?.[1] ?? null;
}

function packFromDisk(): LiangPack | null {
  const raw = Object.values(placementFiles)[0];
  if (raw === undefined) return null;
  const inspected = inspectLiangPack(raw);
  if (!inspected.ok) {
    if (import.meta.env.DEV) throw new Error(inspected.message);
    return null;
  }
  const missing = inspected.pack.layers.find((layer) => urlFor(layer.file) === null);
  if (missing !== undefined) {
    const message = `梁叔分层资源包不合格：层 ${missing.id} 的文件缺失（${missing.file}）`;
    if (import.meta.env.DEV) throw new Error(message);
    return null;
  }
  return {
    ...inspected.pack,
    layers: inspected.pack.layers.map((layer) => ({ ...layer, url: urlFor(layer.file) ?? '' })),
  };
}

function resolvedUrl(layer: LiangLayer): string {
  return layer.url ?? urlFor(layer.file) ?? '';
}

/**
 * 启用中的包只要有一层图片加载失败，整包停用。
 * 人物、凳子、影子和点击热区一起回到旧画法，不留半套。
 */
function usablePack(pack: LiangPack | null): LiangPack | null {
  if (pack === null) return null;
  return pack.layers.some((layer) => {
    const url = resolvedUrl(layer);
    return url !== '' && assetFailed(url);
  }) ? null : pack;
}

/** 当前可用的包。没有、几何不合格，或任一图层加载失败，返回 null，调用方保持旧画法。 */
export function activeLiangPack(): LiangPack | null {
  const pack = testPack !== undefined ? testPack : packFromDisk();
  return usablePack(pack);
}

export function liangPackActive(): boolean {
  return activeLiangPack() !== null;
}

function layerImage(layer: LiangLayer, state: typeof LIANG_SITTING | typeof LIANG_EMPTY): string {
  const src = layer.url ?? urlFor(layer.file) ?? '';
  return `<img class="liang-layer" data-layer-id="${esc(layer.id)}" data-layer-order="${layer.order}" data-layer-file="${esc(layer.file)}" data-liang-state="${state}" data-liang-role="${layerRole(layer)}" src="${esc(src)}" alt="" aria-hidden="true" draggable="false" style="position:absolute;left:${layer.x}px;top:${layer.y}px;width:${layer.width}px;height:${layer.height}px">`;
}

/** 坐姿组用访客层（6），压在地板和背景之上、接待纸面和场景控件之下。空凳用原来的凳子层。 */
export function liangGroupZ(prefix: 'scene' | 'visit', state: typeof LIANG_SITTING | typeof LIANG_EMPTY): number {
  if (state === LIANG_SITTING) return 6;
  return prefix === 'visit' ? 4 : 2;
}

export function liangGroupHtml(
  pack: LiangPack,
  state: typeof LIANG_SITTING | typeof LIANG_EMPTY,
  options: { className?: string; testid?: string; customerKey?: string; avatarId?: string | null; z: number; source?: string },
): string {
  const layers = layersForState(pack, state);
  const testid = options.testid ?? 'liang-layers';
  const source = options.source ?? 'liang-layers';
  const customer = options.customerKey === undefined ? '' : ` data-customer-key="${esc(options.customerKey)}"`;
  const avatar = options.avatarId ? ` data-avatar-id="${esc(options.avatarId)}"` : '';
  const images = layers.map((layer) => layerImage(layer, state)).join('');
  return `<div class="liang-layer-group${options.className === undefined ? '' : ` ${options.className}`}" data-testid="${esc(testid)}" data-liang-state="${state}" data-source="${esc(source)}"${customer}${avatar} style="position:absolute;left:0;top:0;width:${LIANG_CANVAS[0]}px;height:${LIANG_CANVAS[1]}px;display:block;transform-origin:0 0;transform:${liangMatrixCss(pack)};z-index:${options.z};pointer-events:none">${images}</div>`;
}

export function liangPersonHtml(pack: LiangPack): string {
  return personLayers(pack).map((layer) => layerImage(layer, LIANG_SITTING)).join('');
}
