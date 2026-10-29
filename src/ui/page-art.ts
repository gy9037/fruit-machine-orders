import { assetUrl } from './assets';
import { esc } from './format';

/** 单件成功消费者。净底和材质保持等比，真实文字与命中区由页面布局负责。 */
export function pageArt(id: string, cls = ''): string {
  const url = assetUrl(id);
  return url === null ? '' : `<img src="${esc(url)}" class="page-art ${esc(cls)}" data-asset-id="${esc(id)}" alt="" aria-hidden="true" draggable="false">`;
}

/** 机台入口与投币弹窗共享同一槽体，比例由 coin-chute-visual 统一约束。 */
export function coinChute(cls: string, contents = ''): string {
  return `<span class="coin-chute-visual ${esc(cls)}" aria-hidden="true">${pageArt('coin-guide-tray', 'coin-guide-tray') || '<span class="coin-tray-fallback"></span>'}${contents}</span>`;
}

const PEOPLE = new Set(['lao_chen', 'xiao_man', 'liang_shu', 'wan_li', 'a_fen', 'a_qin', 'zhou_bo', 'a_hai']);
const PERSON_BOUNDS: Record<string, readonly number[]> = {
  lao_chen: [176, 25, 894, 1475], xiao_man: [205, 42, 849, 1476], liang_shu: [149, 32, 904, 1476], wan_li: [189, 25, 838, 1487],
  a_fen: [252, 40, 808, 1477], a_qin: [233, 34, 891, 1496], zhou_bo: [215, 62, 890, 1451], a_hai: [182, 34, 899, 1483],
};
/** 透明边界作为布局框，原始像素等比显示；不把透明画布当人物尺寸。 */
export function boundedPerson(id: string, pixels: readonly number[], bounds: readonly number[]): string {
  const url = assetUrl(id);
  if (!url) return '';
  const [x, y, right, bottom] = bounds as [number, number, number, number];
  const w = right - x, h = bottom - y;
  return `<span class="bounded-person" style="aspect-ratio:${w}/${h}"><img src="${esc(url)}" data-asset-id="${esc(id)}" alt="" aria-hidden="true" style="width:${pixels[0]! / w * 100}%;height:${pixels[1]! / h * 100}%;left:${-x / w * 100}%;top:${-y / h * 100}%"></span>`;
}
export function customerArt(key: string | null | undefined, avatar = false): string {
  if (!key || !PEOPLE.has(key)) return '';
  return avatar ? pageArt(`avatar-${key}`, 'customer-avatar') : boundedPerson(`customer-${key}-full`, [1024, 1536], PERSON_BOUNDS[key]!);
}

/** 保留完整金额；只有非负1—4位整数走原字形，其他格式原生显示。 */
export function artDigits(value: string): string {
  if (!/^\d{1,4}$/.test(value) || [...value].some(n => assetUrl(`C03-L01-digit-${n}`) === null)) return esc(value);
  return `<span class="art-digits" role="img" aria-label="${esc(value)}">${[...value].map(n => pageArt(`C03-L01-digit-${n}`)).join('')}</span>`;
}
