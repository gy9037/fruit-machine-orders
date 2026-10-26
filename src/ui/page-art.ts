import { assetUrl } from './assets';
import { esc } from './format';

/** 单件成功消费者。净底和材质保持等比，真实文字与命中区由页面布局负责。 */
export function pageArt(id: string, cls = ''): string {
  const url = assetUrl(id);
  return url === null ? '' : `<img src="${esc(url)}" class="page-art ${esc(cls)}" data-asset-id="${esc(id)}" alt="" aria-hidden="true" draggable="false">`;
}

const PEOPLE = new Set(['lao_chen', 'xiao_man', 'liang_shu', 'wan_li', 'a_fen', 'a_qin', 'zhou_bo', 'a_hai']);
export function customerArt(key: string | null | undefined, avatar = false): string {
  return key && PEOPLE.has(key) ? pageArt(`${avatar ? 'avatar' : 'customer'}-${key}`, avatar ? 'customer-avatar' : 'customer-portrait') : '';
}

/** 保留完整金额；只有非负1—4位整数走原字形，其他格式原生显示。 */
export function artDigits(value: string): string {
  if (!/^\d{1,4}$/.test(value) || [...value].some(n => assetUrl(`C03-L01-digit-${n}`) === null)) return esc(value);
  return `<span class="art-digits" role="img" aria-label="${esc(value)}">${[...value].map(n => pageArt(`C03-L01-digit-${n}`)).join('')}</span>`;
}
