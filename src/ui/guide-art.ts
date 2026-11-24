import { assetUrl } from './assets';

/**
 * #147：R25 设计轮廓光（candidate）。资源按 1586×992 舞台注册。
 * - canvas：整张舞台贴图，适合场景机台/门/工作台/箱卡等设计坐标已对齐的目标。
 * - target：取设计件 bbox，按当前目标的真实 DOM 框缩放贴合；适合机台页启动键、
 *   铜槽和改装槽等与 R18 原页布局不同的控件。仍然使用设计光效，不是开发画的黑框。
 */
export interface GuideOutlineMeta {
  id: string;
  mode: 'canvas' | 'target';
  /** 设计件可见边界 [left, top, right, bottom]（1586×992 设计像素，右下不含）；target 模式必填。 */
  bbox?: readonly [number, number, number, number];
}

export const GUIDE_OUTLINES = {
  machine: { id: 'R18-PROD-GUIDE-MACHINE', mode: 'canvas' },
  start: { id: 'R18-PROD-GUIDE-BUTTON-START', mode: 'target', bbox: [1229, 710, 1400, 810] },
  /** 同一 R25 按钮光圈按真实控件缩放；用于返回/确认等常驻按钮，不再自绘方框。 */
  button: { id: 'R18-PROD-GUIDE-BUTTON-START', mode: 'target', bbox: [1229, 710, 1400, 810] },
  door: { id: 'R18-PROD-GUIDE-DOOR', mode: 'canvas' },
  workbench: { id: 'R18-PROD-GUIDE-WORKBENCH', mode: 'canvas' },
  workshop: { id: 'R18-PROD-GUIDE-WORKSHOP-SLOT', mode: 'target', bbox: [662, 236, 931, 428] },
  coin: { id: 'R18-PROD-GUIDE-COIN', mode: 'target', bbox: [787, 712, 960, 801] },
  box: { id: 'R18-PROD-GUIDE-BOX', mode: 'canvas' },
  shop: { id: 'R18-PROD-GUIDE-SHOP', mode: 'canvas' },
} as const satisfies Record<string, GuideOutlineMeta>;

export type GuideOutline = keyof typeof GUIDE_OUTLINES;

export const guideOutlineMeta = (outline: GuideOutline | undefined): GuideOutlineMeta | null =>
  outline === undefined ? null : GUIDE_OUTLINES[outline];

export const guideOutlineUrl = (outline: GuideOutline | undefined): string | null => {
  const meta = guideOutlineMeta(outline);
  return meta === null ? null : assetUrl(meta.id);
};
