// 普通增强件专用的矩形 alpha fit；候选缩略图和首修原件不消费此布局。
import type { ItemInstance } from '../domain';
import { assetUrl } from './assets';
import { esc } from './format';
import { itemBodyArt, itemBodyId, type ItemBodyArt } from './item-art';
import { itemVisualWithRecycler, RECYCLER_BODY } from './recycler-art';

export function workshopBodyPlacement(art: ItemBodyArt, width: number, height: number, fitWidth: number, fitHeight: number): { left: number; top: number; width: number; height: number } {
  const [x0, y0, x1, y1] = art.bounds;
  const scale = Math.min(fitWidth / (x1 - x0), fitHeight / (y1 - y0));
  return { left: width / 2 - (x0 + x1) / 2 * scale, top: height / 2 - (y0 + y1) / 2 * scale, width: art.px[0] * scale, height: art.px[1] * scale };
}

export function workshopBody(item: ItemInstance, width = 320, height = 164, fitWidth = 300, fitHeight = 150): string {
  const art = item.defId === 'recycler' ? RECYCLER_BODY : itemBodyArt(item.defId);
  const url = assetUrl(item.defId === 'recycler' ? 'component-recycler' : itemBodyId(item.defId));
  if (art === null || url === null) {
    const size = Math.min(fitWidth, fitHeight);
    return `<span class="ws-body-fallback" style="width:${width}px;height:${height}px"><span style="width:${size}px;height:${size}px">${itemVisualWithRecycler(item, size)}</span></span>`;
  }
  const p = workshopBodyPlacement(art, width, height, fitWidth, fitHeight);
  const level = item.upgrade?.level;
  return `<span class="item-visual ws-body-visual" data-quality="${esc(item.quality)}" style="width:${width}px;height:${height}px"><img class="item-body" src="${esc(url)}" alt="" draggable="false" style="left:${p.left}px;top:${p.top}px;width:${p.width}px;height:${p.height}px">${level === undefined ? '' : `<span class="item-level"><span aria-hidden="true">Lv${esc(level)}</span><span class="sr">等级 ${esc(level)}</span></span>`}</span>`;
}

const SLOT_ART: Readonly<Record<string, string>> = { slot_1: 'R58-WORKSHOP-SLOT-ONE-SELECT', slot_2: 'H1-OUTLINE-SLOT-TWO', slot_3: 'H1-OUTLINE-SLOT-THREE' };
export function workshopSelection(slotId: string): string {
  const url = assetUrl(SLOT_ART[slotId] ?? '');
  return url === null ? '' : `<img class="ws-slot-selection" data-slot="${esc(slotId)}" src="${esc(url)}" alt="" aria-hidden="true" draggable="false">`;
}
