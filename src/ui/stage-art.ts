import { guestStoolOcclusion } from './guest-stool-occlusion';
import { activeGuestPack, guestSittingHtml } from './guest-layers';
import { activeLiangPack, liangGroupHtml, liangGroupZ } from './liang-layers';
import { LIANG_EMPTY, LIANG_SITTING } from './liang-pack';
// #139/#141 R33：接待左舞台与主场景共用同一套第三批（R21）角色／道具层。
// 只在展示层合成：背景与净片、阿荣本体／眼层／前臂、凳／软影／手机／码牌／桌沿、8 位来客。
// 全部按 1586×992 完整画布原位叠加，不按各自 bbox 再居中；缺层退回 R12 净件并在 DOM 上标 data-missing。
// 不改好感、关系、经济、订单、LUCK、音频或规则。

import { guestContactMatrix, guestContactStyle, STOOL_CONTACT_REGISTRATION } from './guest-contact-placement';
import type { BackPlace } from './page-art';
import { assetUrl } from './assets';
import { esc } from './format';
import { artLayer, customerFigure, pageArt, SCENE_PROP } from './page-art';

/** 第三批（R21）层 ID；接入与缺层标记都以这里为准。 */
export const STAGE_LAYER = {
  stool: 'STOOL',
  stoolShadow: 'STOOL-SHADOW',
  qrPlate: 'QR-PLATE',
  qrFace: 'QR-FACE',
  phone: 'PHONE-PROP',
  tableFront: 'TABLE-FRONT',
  fgRight: 'SCENE-FG-RIGHT',
  repairBase: 'ARONG-BASE-REPAIR',
  repairMotor: 'R18-PROD-REPAIR-MOTOR-CUT',
  repairArms: 'ARONG-ARMS-REPAIR',
  repairTool: 'ARONG-TOOL-REPAIR',
  talkBase: 'ARONG-BASE',
  talkApron: 'ARONG-APRON',
  talkFace: 'ARONG-FACE',
  talkEyes: 'ARONG-EYES-OPEN',
  talkArms: 'ARONG-ARMS-RECEIVE',
} as const;

export const TALK_LAYERS = [
  STAGE_LAYER.talkBase,
  STAGE_LAYER.talkApron,
  STAGE_LAYER.talkFace,
  STAGE_LAYER.talkEyes,
  STAGE_LAYER.talkArms,
] as const;

export const REPAIR_LAYERS = [
  STAGE_LAYER.repairBase,
  STAGE_LAYER.repairMotor,
  STAGE_LAYER.repairArms,
  STAGE_LAYER.repairTool,
] as const;

/** 完整画布 = 设计舞台。所有第三批层都按此尺寸原位叠加。 */
export const LAYER_CANVAS = SCENE_PROP.layerCanvas;

/** R21 接待拆层与 R12 `arong-reception` 的同源注册：
 *  源图（1501×1047）可见区 [165,26,1335,1025] 映射到设计舞台 [349,247,616,476]。
 *  R12 整图只作底层补缝，上方仍由 R21 本体／围裙／脸／眼／前臂决定最终像素。 */
export const ARONG_TALK_PLACE = {
  left: 311.3,
  top: 241,
  width: 343.4,
  height: 239.5,
} as const;

/** 8 位来客的 R21 → R7 背向源注册（manifest.transform）。
 *  R12 `customer-<key>-back` 原图 1024×1536，按同一 scale/translate 铺在 R21 BODY 下补缝；
 *  BODY + FOREARM 仍在上层，臀线锚点与鞋底下沿来自 R21。 */
const GUEST_REGISTER: Record<string, { scale: number; tx: number; ty: number }> = {
  lao_chen: { scale: 0.4, tx: 70, ty: 336 },
  xiao_man: { scale: 0.39148936170212767, tx: 72.9787234042553, ty: 348.59574468085106 },
  liang_shu: { scale: 0.4088888888888889, tx: 66.88888888888889, ty: 322.84444444444443 },
  wan_li: { scale: 0.4, tx: 70, ty: 336 },
  a_fen: { scale: 0.4043956043956044, tx: 68.46153846153845, ty: 329.49450549450546 },
  a_qin: { scale: 0.41818181818181815, tx: 34.363636363636374, ty: 300.72727272727275 },
  zhou_bo: { scale: 0.4, tx: 50, ty: 336 },
  a_hai: { scale: 0.4, tx: 70, ty: 336 },
};

const PEOPLE = new Set(Object.keys(GUEST_REGISTER));

/** 第三批头像 ID（与 `page-art.ts` 的 R18 生产头像同源）。 */
export function stageAvatarId(key: string | null | undefined): string | null {
  if (!key || !PEOPLE.has(key)) return null;
  return `R18-PROD-AVATAR-${key.toUpperCase()}`;
}

/** 一层完整画布贴图（缺件返回空串，由调用方回退）。 */
export function stageLayer(id: string, cls: string, attrs = ''): string {
  return artLayer(id, `stage-layer ${cls}`, LAYER_CANVAS, attrs);
}

export function hasLayers(...ids: string[]): boolean {
  return ids.every((id) => assetUrl(id) !== null);
}

const COUNTER_GROUP = ['R18-PROD-SCENE-BG', 'R59-TALK-COUNTER-OVERLAY', 'R59-REPAIR-COUNTER-OVERLAY'] as const;
/** Background and both poses switch as one registered group, including on image-load failure. */
export function counterOverlayReady(): boolean {
  return hasLayers(...COUNTER_GROUP);
}

interface GuestContact {
  customerKey: string; assetId: string; hitD: string;
  rimDesignPx: number; blurDesignPx: number;
}
const contactFiles = import.meta.glob('../../assets/plan-art/local-r25/h5/guest-contact-geometry.json', { import: 'default', eager: true }) as Record<string, { entries?: GuestContact[] }>;
const contactEntries = Object.values(contactFiles)[0]?.entries ?? [];
/** A re-registered guest and its matching hit geometry are one presentation group. */
export function stageGuestContact(key: string): GuestContact | null {
  const item = contactEntries.find(t => t.customerKey === key);
  return counterOverlayReady() && PEOPLE.has(key) && item?.assetId === `R59-GUEST-${key.toUpperCase()}-CONTACT`
    && typeof item.hitD === 'string' && item.hitD.length > 0
    && Number.isFinite(item.rimDesignPx) && Number.isFinite(item.blurDesignPx)
    && assetUrl(item.assetId) !== null ? item : null;
}

/** 设计像素矩形 → 内联 left/top/width/height（R21 层与补缝用）。 */
const num = (n: number): string => String(Number(n.toFixed(1)));
const rectStyle = ([x, y, w, h]: readonly [number, number, number, number]): string =>
  `left:${num(x)}px;top:${num(y)}px;width:${num(w)}px;height:${num(h)}px`;

/** 舞台内定位：`--x` 等交给 `.at`（接待页）；主场景直接用内联 left/top。 */
function propFallbackStyle(prefix: StagePrefix, [x, y, w, h]: readonly [number, number, number, number]): string {
  return prefix === 'visit'
    ? `--x:${x};--y:${y};--w:${w};--h:${h}`
    : `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

const atClass = (prefix: StagePrefix): string => (prefix === 'visit' ? ' at' : '');

export type StagePrefix = 'scene' | 'visit';

export type StageActivity = 'talk' | 'repair';

export interface StageOwnerOptions {
  activity: StageActivity;
  label: string;
  className: string;
  testid?: string;
  /** 对外 data-activity 值：主场景沿用 greeting／repair，接待页用 talk／repair。 */
  dataActivity?: string;
}

/**
 * 阿荣：交谈态 = R12 整图（补缝）＋ R21 本体／围裙／脸／眼／前臂；
 * 修理态 = R21 本体／前臂／螺丝刀，缺任一层整组退回 R12 `arong-repair-v2`。
 * 两种状态都返回 1586×992 全舞台容器，内部层按完整画布原位叠加。
 */
export function stageOwnerFigure({ activity, label, className, testid, dataActivity }: StageOwnerOptions): string {
  const test = testid === undefined ? '' : ` data-testid="${esc(testid)}"`;
  const activityValue = dataActivity ?? activity;
  const ready = counterOverlayReady();
  const missing = COUNTER_GROUP.filter(id => assetUrl(id) === null);
  const base = `class="${esc(className)} stage-owner${ready ? ' stage-counter-overlay' : ''}"${test} data-activity="${activityValue}"${ready ? '' : ` data-counter-missing="${missing.join(',')}"`} role="img" aria-label="${esc(label)}" style="left:0;top:0;width:1586px;height:992px"`;
  if (ready) {
    const id = activity === 'repair' ? 'R59-REPAIR-COUNTER-OVERLAY' : 'R59-TALK-COUNTER-OVERLAY';
    return `<div ${base} data-source="${id}">${pageArt(id, 'stage-counter-image')}</div>`;
  }
  if (activity === 'repair') {
    if (hasLayers(...REPAIR_LAYERS)) {
      return `<div ${base} data-source="${REPAIR_LAYERS.join('+')}">
        ${stageLayer(STAGE_LAYER.repairBase, 'stage-owner-base')}
        ${stageLayer(STAGE_LAYER.repairMotor, 'stage-owner-motor')}
        ${stageLayer(STAGE_LAYER.repairArms, 'stage-owner-arm')}
        ${stageLayer(STAGE_LAYER.repairTool, 'stage-owner-tool')}
      </div>`;
    }
    return `<div ${base} data-missing="${REPAIR_LAYERS.join(',')}">
      <span class="stage-owner-fallback" style="${rectStyle([290, 243, 348, 247])}">${pageArt('arong-repair-v2')}</span>
    </div>`;
  }
  const underlay =
    assetUrl('arong-reception') === null
      ? ''
      : `<span class="stage-owner-underlay" style="${rectStyle([ARONG_TALK_PLACE.left, ARONG_TALK_PLACE.top, ARONG_TALK_PLACE.width, ARONG_TALK_PLACE.height])}"><img src="${esc(assetUrl('arong-reception') ?? '')}" data-asset-id="arong-reception" alt="" aria-hidden="true" draggable="false"></span>`;
  if (hasLayers(...TALK_LAYERS)) {
    return `<div ${base} data-source="${TALK_LAYERS.join('+')}" data-source-underlay="arong-reception" data-eye-source="${STAGE_LAYER.talkEyes}">
      ${underlay}
      ${stageLayer(STAGE_LAYER.talkBase, 'stage-owner-base')}
      ${stageLayer(STAGE_LAYER.talkApron, 'stage-owner-apron')}
      ${stageLayer(STAGE_LAYER.talkFace, 'stage-owner-face')}
      ${stageLayer(STAGE_LAYER.talkEyes, 'stage-owner-eyes')}
      ${stageLayer(STAGE_LAYER.talkArms, 'stage-owner-arm')}
    </div>`;
  }
  return `<div ${base} data-missing="${TALK_LAYERS.join(',')}">${underlay}</div>`;
}

/**
 * 柜台道具：软影／桌沿／手机／码牌／凳。
 * 有 R21 透明层就按完整画布原位叠加；缺层退回 R12 净件或空位并在 DOM 上标 ID。
 * 收款码只是装饰“游戏道具”，不是支付入口；手机只是打开街坊预定的装饰入口。
 * 主场景按设计层序拆成 seat（凳影/凳）与 table（桌沿/手机/码牌）两段，
 * 让阿荣本体与电机抠件夹在二者之间；接待页仍用合并版。
 */
export function stageSeat(prefix: StagePrefix, withShadow = true, guestKey?: string | null): string {
  if (withShadow && guestKey && activeGuestPack(guestKey) !== null) return '';
  const liang = withShadow ? activeLiangPack() : null;
  if (liang !== null && guestKey === 'liang_shu') return '';
  if (liang !== null && (guestKey === undefined || guestKey === null)) {
    return liangGroupHtml(liang, LIANG_EMPTY, { z: liangGroupZ(prefix, LIANG_EMPTY), testid: `${prefix}-liang-stool` });
  }
  const shadow = withShadow ? stageLayer(STAGE_LAYER.stoolShadow, `${prefix}-stool-shadow`) : '';

  // #161：独立资源集合显式提供注册凳；缺件或加载失败仍沿用下方旧件回退。
  // 完整 1560×1008 原图先注册到 R18 1584×993，再映射舞台 1586×992。
  // 沿用原父层及凳/影层级，不按可见框裁剪，也不另加阴影。
  const registered = assetUrl('STOOL-REGISTERED');
  if (registered !== null) {
    const image = `<img src="${esc(registered)}" class="page-art stage-layer ${prefix}-stool-art ${prefix}-stool" data-testid="${prefix}-stool" data-asset-id="STOOL-REGISTERED" data-source="STOOL-REGISTERED" style="left:0;top:0;width:1560px;height:1008px;transform-origin:0 0;transform:matrix(${STOOL_CONTACT_REGISTRATION.join(',')})" alt="" aria-hidden="true" draggable="false">`;
    const split = withShadow && guestKey && stageGuestContact(guestKey) ? guestStoolOcclusion(guestKey) : null;
    return shadow + (split ? `<div class="stage-stool-back" style="${esc(split.visible)}" aria-hidden="true">${image}</div>` : image);
  }

  // 凳：R21 用完整画布 STOOL；缺件退回 R12 stool-correct 原位。
  const [sx, sy, sw, sh] = SCENE_PROP.stool;
  const stoolR21 = stageLayer(STAGE_LAYER.stool, `${prefix}-stool-art ${prefix}-stool`, ` data-testid="${prefix}-stool" data-source="${STAGE_LAYER.stool}"`);
  const stoolFallbackArt = pageArt('stool-correct', `${prefix}-stool-img`);
  const stool =
    stoolR21 !== ''
      ? stoolR21
      : stoolFallbackArt === ''
        ? ''
        : `<span class="${prefix}-stool-art ${prefix}-stool${atClass(prefix)}" data-testid="${prefix}-stool" data-missing="${STAGE_LAYER.stool}" style="${propFallbackStyle(prefix, [sx, sy, sw, sh])}" aria-hidden="true">${stoolFallbackArt}</span>`;

  return shadow + stool;
}

export function stageTable(prefix: StagePrefix): string {
  if (counterOverlayReady()) return `<span class="sr-only" data-testid="${prefix}-payment-qr" role="img" aria-label="柜台上的收款码小牌：游戏装饰道具，不能真实支付"></span>`;
  const table = stageLayer(STAGE_LAYER.tableFront, `${prefix}-table-front`);
  const phoneArt = stageLayer(STAGE_LAYER.phone, `${prefix}-phone-art`);

  // 码牌：空白牌 + 虚构码面两层；缺件退回 R12 payment-qr。
  const qrAttrs = ` data-testid="${prefix}-payment-qr" role="img" aria-label="柜台上的收款码小牌：游戏装饰道具，不能真实支付" title="游戏道具，不能真实支付"`;
  const qrPlate = stageLayer(STAGE_LAYER.qrPlate, `${prefix}-payment-qr`, qrAttrs);
  const qrFace = qrPlate === '' ? '' : stageLayer(STAGE_LAYER.qrFace, `${prefix}-payment-qr`);
  const qrArt = pageArt('payment-qr', `${prefix}-qr-img`);
  const [qx, qy, qw, qh] = SCENE_PROP.paymentQr;
  const qr =
    qrPlate !== ''
      ? qrPlate + qrFace
      : qrArt === ''
        ? ''
        : `<span class="${prefix}-payment-qr${atClass(prefix)}" data-testid="${prefix}-payment-qr" data-missing="${STAGE_LAYER.qrPlate}" role="img" aria-label="柜台上的收款码小牌：游戏装饰道具，不能真实支付" title="游戏道具，不能真实支付" style="${propFallbackStyle(prefix, [qx, qy, qw, qh])}">${qrArt}</span>`;

  // 手机：缺件只保留 R12 空位并列缺，不铺含背景裁片。
  const [px, py, pw, ph] = SCENE_PROP.phoneSlot;
  const phone =
    phoneArt !== ''
      ? phoneArt
      : `<span class="${prefix}-phone-slot${atClass(prefix)}" data-testid="${prefix}-phone-slot" data-missing="${STAGE_LAYER.phone}" style="${propFallbackStyle(prefix, [px, py, pw, ph])}" aria-hidden="true"></span>`;

  return table + phone + qr;
}

export function stageProps(prefix: StagePrefix, guestKey?: string | null): string {
  return stageSeat(prefix, true, guestKey) + stageTable(prefix);
}

/** R21 层缺失时，来客退回 R7 背向净件；未知候选键不出人物。 */
export interface StageGuest {
  html: string;
  foreground?: string;
  shadow?: string;
  key: string;
  source: string | null;
  missing: string | null;
  avatarId: string | null;
}

function guestLayerIds(key: string): [string, string] {
  const id = key.toUpperCase();
  return [`GUEST-${id}-BODY`, `GUEST-${id}-FOREARM`];
}

/**
 * 来客：有 R21 BODY／FOREARM 就按完整画布原位叠在 R7 源补缝之上；
 * 缺层退回 R7 背向净件（按座位线/脚底重算），并标出缺的两个 ID。
 */
export function stageGuestFigure(
  key: string | null | undefined,
  place: BackPlace,
  className: string,
  testid?: string,
): StageGuest | null {
  if (!key || !PEOPLE.has(key)) return null;
  const guestPack = activeGuestPack(key);
  if (guestPack !== null) {
    const avatarId = stageAvatarId(key);
    const html = guestSittingHtml(key, guestPack, {
      className, avatarId, place, ...(testid === undefined ? {} : { testid }),
    });
    return { html, shadow: '', foreground: '', key, source: 'guest-layers', missing: null, avatarId };
  }
  if (key === 'liang_shu') {
    const liang = activeLiangPack();
    if (liang !== null) {
      const avatarId = stageAvatarId(key);
      const html = liangGroupHtml(liang, LIANG_SITTING, {
        className, customerKey: key, avatarId, z: liangGroupZ(place, LIANG_SITTING), ...(testid === undefined ? {} : { testid }),
      });
      return { html, shadow: '', foreground: '', key, source: 'liang-layers', missing: null, avatarId };
    }
  }
  const [bodyId, armId] = guestLayerIds(key);
  const avatarId = stageAvatarId(key);
  const test = testid === undefined ? '' : ` data-testid="${esc(testid)}"`;
  const keyAttr = ` data-customer-key="${esc(key)}"${avatarId === null ? '' : ` data-avatar-id="${esc(avatarId)}"`}`;
  const contact = stageGuestContact(key);
  if (contact) {
    const registeredStool = assetUrl('STOOL-REGISTERED') !== null;
    const occlusion = registeredStool ? guestStoolOcclusion(key) : null;
    const html = `<div class="${esc(className)} stage-guest is-contact"${test}${keyAttr} data-source="${esc(contact.assetId)}" data-contact-transform="${guestContactMatrix(key)}" data-stool-occlusion="${registeredStool ? occlusion ? 'ready' : 'missing' : 'unavailable'}" style="left:0;top:0;width:1586px;height:992px;${guestContactStyle(key)}">${stageLayer(contact.assetId, 'stage-guest-body')}</div>`;
    const shadowLayer = stageLayer(`R59-GUEST-${key.toUpperCase()}-SHADOW`, 'stage-guest-shadow-image');
    const shadow = shadowLayer ? `<div class="stage-guest-contact-shadow" data-contact-transform="${guestContactMatrix(key)}" style="left:0;top:0;width:1586px;height:992px;${guestContactStyle(key)}">${shadowLayer}</div>` : '';
    const visible = occlusion === null ? html : `<div class="stage-guest-visible" data-customer-key="${esc(key)}" style="${esc(occlusion.visible)}">${html}</div>`;
    const foreground = occlusion === null ? '' : `<div class="stage-guest-stool-front" data-testid="${place}-guest-stool-front" data-customer-key="${esc(key)}" style="${esc(occlusion.foreground)}" aria-hidden="true">${stageSeat(place, false).replace(`data-testid="${place}-stool"`, `data-testid="${place}-stool-front-image"`)}</div>`;
    return { html: visible, shadow, foreground, key, source: contact.assetId, missing: null, avatarId };
  }
  if (hasLayers(bodyId, armId)) {
    const reg = GUEST_REGISTER[key]!;
    const underlayUrl = assetUrl(`customer-${key}-back`);
    const underlay =
      underlayUrl === null
        ? ''
        : `<span class="stage-guest-underlay" style="${rectStyle([reg.tx, reg.ty, 1024 * reg.scale, 1536 * reg.scale])}"><img src="${esc(underlayUrl)}" data-asset-id="${esc(`customer-${key}-back`)}" alt="" aria-hidden="true" draggable="false"></span>`;
    const html = `<div class="${esc(className)} stage-guest is-layered"${test}${keyAttr} data-source="${bodyId}+${armId}" data-source-underlay="customer-${esc(key)}-back" style="left:0;top:0;width:1586px;height:992px">
      ${underlay}
      ${stageLayer(bodyId, 'stage-guest-body')}
      ${stageLayer(armId, 'stage-guest-forearm')}
    </div>`;
    return { html, key, source: `${bodyId}+${armId}`, missing: null, avatarId };
  }
  const fig = customerFigure(key, place);
  if (fig.html === '') return { html: '', key, source: null, missing: `${bodyId},${armId}`, avatarId };
  if (fig.rect === null) {
    return {
      html: `<div class="${esc(className)} stage-guest is-back"${test}${keyAttr} data-missing="${bodyId},${armId}" style="${rectStyle([120, 312, 320, 653])}">${fig.html}</div>`,
      key,
      source: null,
      missing: `${bodyId},${armId}`,
      avatarId,
    };
  }
  const [x, y, w, h] = fig.rect;
  return {
    html: `<div class="${esc(className)} stage-guest is-back"${test}${keyAttr} data-missing="${bodyId},${armId}" style="${rectStyle([x, y, w, h])}">${fig.html}</div>`,
    key,
    source: null,
    missing: `${bodyId},${armId}`,
    avatarId,
  };
}

/** 右侧前景（R18 右上货架／工具）：有 R21 层就原位叠在面板之下。 */
export function stageForeground(prefix: StagePrefix): string {
  return stageLayer(STAGE_LAYER.fgRight, `${prefix}-fg-right`);
}
