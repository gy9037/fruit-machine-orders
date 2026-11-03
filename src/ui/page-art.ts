import { assetUrl } from './assets';
import { c2CoinAssets } from './coin-c2';
import { esc } from './format';

/** 单件成功消费者。净底和材质保持等比，真实文字与命中区由页面布局负责。 */
export function pageArt(id: string, cls = ''): string {
  const url = assetUrl(id);
  return url === null ? '' : `<img src="${esc(url)}" class="page-art ${esc(cls)}" data-asset-id="${esc(id)}" alt="" aria-hidden="true" draggable="false">`;
}

/** 设计坐标补片：只给背景修补层用，图片按 [x,y,w,h] 铺满，不参与点击与语义。
 *  R32：`attrs` 只给主场景道具层补 data-testid／role（仍是装饰层，不承载点击与文字）。 */
export function artLayer(
  id: string,
  cls: string,
  [x, y, w, h]: readonly [number, number, number, number],
  attrs = '',
): string {
  const url = assetUrl(id);
  return url === null
    ? ''
    : `<img src="${esc(url)}" class="page-art ${esc(cls)}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px" data-asset-id="${esc(id)}"${attrs} alt="" aria-hidden="true" draggable="false">`;
}

/** 由获认可机台槽口提取的正视旧金属件，两处共用同样的形体与材质。 */
export function coinChute(cls: string, contents = ''): string {
  return `<span class="coin-chute-visual ${esc(cls)}" aria-hidden="true">${pageArt('coin-guide-bronze', 'coin-guide-tray') || '<span class="coin-tray-fallback"></span>'}${contents}</span>`;
}

/**
 * C2 大铜槽（私有/本地构建）：托盘用 C2-COIN-TRAY，canvas 只画硬币层。
 * 未启用 VITE_C2_COIN 或缺 C2 图时返回 null，调用方继续使用旧的 coinChute 静态回退。
 */
export function coinC2Chute(cls: string): string | null {
  const c2 = c2CoinAssets();
  if (c2 === null) return null;
  const fallback = pageArt('coin-guide-bronze', 'coin-guide-tray') || '<span class="coin-tray-fallback"></span>';
  return `<span class="coin-chute-visual ${esc(cls)} has-c2" aria-hidden="true">
    <img src="${esc(c2.tray)}" class="coin-c2-tray" data-asset-id="C2-COIN-TRAY" alt="" draggable="false">
    <span class="coin-c2-canvas-host" data-coin-c2 data-key="coin-c2" data-keep></span>
    <span class="coin-fx-stage" data-coin-fx data-key="coin-fx" data-keep></span>
    ${fallback}
  </span>`;
}

/**
 * 机台页小投币口的 C2 静态入口：同一张 C2 托盘图、同一五金语言，但没有 canvas／动画舞台。
 * 只负责外观；点击仍由外层 button 打开投币弹窗。缺图/未启用时调用方回退 coinChute。
 */
export function coinC2Slot(cls: string): string | null {
  const c2 = c2CoinAssets();
  if (c2 === null) return null;
  return `<span class="coin-chute-visual ${esc(cls)} has-c2 coin-c2-slot" aria-hidden="true">
    <img src="${esc(c2.tray)}" class="coin-c2-tray" data-asset-id="C2-COIN-TRAY" alt="" draggable="false">
  </span>`;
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
/** R18 生产头像（9 人：阿荣 + 8 位街坊），原 ID 与设计同源；缺图回退旧头像净件/首字。 */
const PROD_AVATAR: Record<string, string> = {
  arong: 'R18-PROD-AVATAR-ARONG',
  lao_chen: 'R18-PROD-AVATAR-LAO_CHEN',
  xiao_man: 'R18-PROD-AVATAR-XIAO_MAN',
  liang_shu: 'R18-PROD-AVATAR-LIANG_SHU',
  wan_li: 'R18-PROD-AVATAR-WAN_LI',
  a_fen: 'R18-PROD-AVATAR-A_FEN',
  a_qin: 'R18-PROD-AVATAR-A_QIN',
  zhou_bo: 'R18-PROD-AVATAR-ZHOU_BO',
  a_hai: 'R18-PROD-AVATAR-A_HAI',
};

/** 手机/群聊头像：优先 R18-PROD-AVATAR-CHAT（96），缺图回退 R18 256、L07/L09 插画、旧头像。 */
function avatarArt(key: string): string {
  const prod = PROD_AVATAR[key];
  return (
    (prod === undefined ? '' : pageArt(`${prod}-CHAT`, 'customer-avatar') || pageArt(prod, 'customer-avatar')) ||
    pageArt(`avatar-${key}-icon`, 'customer-avatar') ||
    pageArt(`avatar-${key}`, 'customer-avatar')
  );
}

/** 群聊里阿荣自己的头像；缺图由调用方回退首字“荣”。 */
export function selfAvatarArt(): string {
  return pageArt('R18-PROD-AVATAR-ARONG-CHAT', 'self-avatar-img') || pageArt('R18-PROD-AVATAR-ARONG', 'self-avatar-img');
}
export function customerArt(key: string | null | undefined, avatar = false): string {
  if (!key || !PEOPLE.has(key)) return '';
  return avatar ? avatarArt(key) : boundedPerson(`customer-${key}-full`, [1024, 1536], PERSON_BOUNDS[key]!);
}

// ── #139 R7：来客背向净件（customer-<key>-back，1024×1536 透明画布）─────────────
// 8 张背向坐姿与正面净件不是同一剪裁：正面按宽度贴底，背向的腿伸向右前、肩更宽，
// 同一个宽框会把人物压小。这里按 alpha 实测的可见区 + 座位线重算：
//   bounds = 可见 alpha 外框（px，1024×1536 画布）
//   hip    = 臀/大腿下缘（座位接触线，行宽从躯干宽度落到小腿宽度的那一行）
//   back   = 躯干背侧最左像素（贴凳锚点，比外框左边稳定）
// 落点规则见 backFigure()：可见高度取与正面净件一致的 630 设计像素，臀部落在凳子座面，
// 背侧贴凳沿内 13px；不照搬正面 [126,279,320,646] / [120,312,320,653] 坐标。
const BACK_PERSON: Record<string, { bounds: readonly [number, number, number, number]; hip: number; back: number }> = {
  lao_chen: { bounds: [0, 53, 943, 1475], hip: 1038, back: 133 },
  xiao_man: { bounds: [66, 73, 946, 1474], hip: 1014, back: 114 },
  wan_li: { bounds: [35, 51, 968, 1486], hip: 1027, back: 81 },
  a_fen: { bounds: [0, 65, 980, 1477], hip: 1023, back: 132 },
  a_qin: { bounds: [1, 53, 1007, 1496], hip: 1059, back: 176 },
  zhou_bo: { bounds: [13, 107, 966, 1450], hip: 1005, back: 149 },
  a_hai: { bounds: [17, 69, 948, 1482], hip: 1038, back: 134 },
  liang_shu: { bounds: [21, 104, 988, 1475], hip: 1032, back: 66 },
};

/**
 * 两处舞台都是 1586×992。R12 按 stool-correct 的 alpha 座面线重算坐高：
 * 凳心 x=364 的座面顶边在设计坐标 y≈772，与来客臀线 772 接触；来客最低脚点约 y≈966，
 * 凳脚可见底约 y≈959，脚落在凳脚前的地面上，不再悬空。可见高度 630 与正面净件同尺寸。
 */
export const BACK_PLACE = {
  scene: { seatY: 772, stoolBack: 152, height: 630 },
  visit: { seatY: 772, stoolBack: 148, height: 630 },
} as const;
export type BackPlace = keyof typeof BACK_PLACE;

/**
 * R12 场景道具共用落点（1586×992 设计像素，左上原点）：
 * - 凳：按 stool-correct 原比 1086×1448 缩到 166×221，座面中线 y≈772 压住来客臀线；
 *   凳心 x=364 与来客臀心一致，凳腿完整落在客人身后，不与前腿重合；可见脚底 y≈959，
 *   来客后脚约 y≈966 落到地面（1280×720 安全区 975 内）。
 * - 收款码：R11 桌面净位后右移到 [642,460,48.5,60]，与接待页同坐标；只是装饰道具，不是支付入口。
 * - 手机空位：[695,460,30,62]。本轮没有独立透明手机净件，保留空位并列缺，不把含背景裁片硬平移。
 */
export const SCENE_PROP = {
  stool: [281, 747, 166, 221],
  paymentQr: [642, 460, 48.5, 60],
  phoneSlot: [695, 460, 30, 62],
  phoneHit: [691, 456, 44, 70],
  /** R32／R21 第三批道具的完整画布注册层：[left,top,right,bottom] 可见像素框（manifest bbox）。
   *  三层都按 1586×992 原位叠加，不按各自 bbox 再居中；这里的框只用于热点与截图核对。 */
  layerCanvas: [0, 0, 1586, 992],
  stoolR21: [94, 721, 344, 980],
  stoolShadowR21: [135, 889, 341, 979],
  qrR21: [561, 491, 594, 530],
  phoneR21: [602, 456, 652, 524],
  phoneHitR21: [596, 450, 658, 532],
  tableFrontR21: [81, 488, 730, 580],
} as const;

/** 背向净件的设计像素落点（可见区外框）。未知键返回 null，不出人物。 */
export function backFigureRect(key: string | null | undefined, place: BackPlace): [number, number, number, number] | null {
  if (!key || !(key in BACK_PERSON)) return null;
  const { bounds, hip, back } = BACK_PERSON[key]!;
  const [x0, y0, x1, y1] = bounds;
  const { seatY, stoolBack, height } = BACK_PLACE[place];
  const scale = height / (y1 - y0);
  const w = (x1 - x0) * scale;
  const h = height;
  const x = stoolBack + 13 - (back - x0) * scale;
  const y = seatY - (hip - y0) * scale;
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(w * 10) / 10, h];
}

/** 背向净件：外框即 alpha 可见区，图片按原画布比例反算偏移，不裁头不裁脚。 */
export function backPersonArt(key: string | null | undefined, rect: readonly [number, number, number, number]): string {
  if (!key || !(key in BACK_PERSON)) return '';
  const url = assetUrl(`customer-${key}-back`);
  if (url === null) return '';
  const [x0, y0, x1, y1] = BACK_PERSON[key]!.bounds;
  const w = x1 - x0, h = y1 - y0;
  return `<span class="back-person" aria-hidden="true"><img src="${esc(url)}" class="back-person-img" data-asset-id="${esc(`customer-${key}-back`)}" alt="" draggable="false" style="width:${1024 / w * 100}%;height:${1536 / h * 100}%;left:${-x0 / w * 100}%;top:${-y0 / h * 100}%"></span>`;
}

/** 完整来客人物：有背向净件用背向（真实落点），缺件退回正面净件与旧落点。 */
export function customerFigure(key: string | null | undefined, place: BackPlace): { rect: [number, number, number, number] | null; html: string } {
  const rect = backFigureRect(key, place);
  const back = rect === null ? '' : backPersonArt(key, rect);
  if (back !== '') return { rect, html: back };
  return { rect: null, html: customerArt(key) };
}

/** 保留完整金额；只有非负1—4位整数走原字形，其他格式原生显示。 */
export function artDigits(value: string): string {
  if (!/^\d{1,4}$/.test(value) || [...value].some(n => assetUrl(`C03-L01-digit-${n}`) === null)) return esc(value);
  return `<span class="art-digits" role="img" aria-label="${esc(value)}">${[...value].map(n => pageArt(`C03-L01-digit-${n}`)).join('')}</span>`;
}
