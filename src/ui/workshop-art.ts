// #113 L06：已交1586×992源坐标；图层同组缩放，动态本体/热区独立，不改变槽或领域规则。
import { assetUrl, img } from './assets';
import { esc } from './format';

export const WORKSHOP_SIZE = [1586, 992] as const;
type Rect = readonly [number, number, number, number];
export const WORKSHOP_LAYERS: ReadonlyArray<readonly [string, Rect]> = [
  ['rear-door-clean-patch', [277, 126, 291, 393]],
  ['rear-lamp-ring-off', [300, 202, 220, 306]],
  ['C03-L06-six-function-backs', [280, 521, 270, 42]],
  ['C03-L06-eight-button-backs', [220, 579, 310, 83]],
];
export const WORKSHOP_SLOTS: Readonly<Record<string, { body: Rect; hit: Rect }>> = {
  slot_1: { body: [713, 270, 145, 115], hit: [700, 256, 187, 145] },
  slot_2: { body: [713, 462, 145, 99], hit: [700, 448, 187, 129] },
  slot_3: { body: [713, 649, 145, 92], hit: [700, 635, 187, 122] },
};
export function workshopRect([x, y, w, h]: Rect): string {
  return `left:${x / WORKSHOP_SIZE[0] * 100}%;top:${y / WORKSHOP_SIZE[1] * 100}%;width:${w / WORKSHOP_SIZE[0] * 100}%;height:${h / WORKSHOP_SIZE[1] * 100}%`;
}
/** 五层齐全才显示原图；任一失败回退，外部动作节点不随资源状态替换。 */
export function workshopArt(): string {
  const base = assetUrl('workshop-clean');
  const layers = WORKSHOP_LAYERS.map(([id, rect]) => ({ id, rect, url: assetUrl(id) }));
  if (base === null || layers.some(l => l.url === null)) return '<p class="ws-art-missing">机柜图暂不可用；请使用下方三个通用槽和安装操作。</p>';
  return `${img(base, 'ws-art-base')}${layers.map(l => `<div class="ws-art-layer" style="${workshopRect(l.rect)}" data-layer="${esc(l.id)}">${img(l.url, 'ws-art-image')}</div>`).join('')}`;
}
