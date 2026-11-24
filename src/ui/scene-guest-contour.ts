import { guestStoolOcclusion } from './guest-stool-occlusion';
import { assetUrl } from './assets';
import { esc } from './format';
import { clippedSceneButton } from './scene-contours';
import { guestContactMatrix, guestContactStyle } from './guest-contact-placement';
import { stageGuestContact } from './stage-art';
import { activeGuestPack } from './guest-layers';
import { activeLiangPack, liangPersonHtml, liangSpaceStyle } from './liang-layers';
import { liangHitPath } from './liang-pack';

const files = import.meta.glob('../../assets/plan-art/local-r25/h5/guest-*.json', { import: 'default', eager: true }) as Record<string, unknown>;
interface GuestContour {
  customerKey: string; layers: string[]; underlay: string;
  rimDesignPx: number; blurDesignPx: number;
  hitD?: string; hitOcclusionComponents?: string[][];
}
const entries = (Object.entries(files).find(([p]) => p.endsWith('/guest-contour-map.json'))?.[1] as { entries?: GuestContour[] } | undefined)?.entries ?? [];
const hits = (Object.entries(files).find(([p]) => p.endsWith('/guest-hit-geometry.json'))?.[1] as { entries?: GuestContour[] } | undefined)?.entries ?? [];

/** Only a real current visitor, with that visitor's complete registered art, can
 * receive a contour. No preview fallback, generic silhouette or extra action. */
export function sceneGuestContour(key: string, figure: string, button: string): string {
  const pack = key === 'liang_shu' ? activeLiangPack() : activeGuestPack(key);
  if (pack !== null) {
      const sized = stageGuestContact(key);
      const rim = sized?.rimDesignPx ?? 4;
      const blur = sized?.blurDesignPx ?? 1.5;
      const id = `scene-guest-glow-${key}`;
      const placedHit = `<div class="liang-layer-space" data-liang-hit="person" style="${liangSpaceStyle(pack)}">${clippedSceneButton(button, liangHitPath(pack), [], 'guest')}</div>`;
      return `<div class="scene-contour-target scene-guest-target" data-contour-target="guest" data-customer-key="${esc(key)}">
    ${placedHit}
    <svg class="scene-guest-filter" aria-hidden="true"><defs><filter id="${esc(id)}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
      <feComponentTransfer in="SourceAlpha" result="alpha"><feFuncA type="discrete" tableValues="0 0 0 1"/></feComponentTransfer>
      <feMorphology in="alpha" operator="dilate" radius="${rim}" result="expanded"/>
      <feComposite in="expanded" in2="alpha" operator="out" result="ring"/>
      <feGaussianBlur in="ring" stdDeviation="${blur}" result="blur"/>
      <feFlood flood-color="#efbb62" flood-opacity=".45" result="haloColor"/><feComposite in="haloColor" in2="blur" operator="in" result="halo"/>
      <feFlood flood-color="#f2cb81" result="rimColor"/><feComposite in="rimColor" in2="ring" operator="in" result="rim"/>
      <feMerge><feMergeNode in="halo"/><feMergeNode in="rim"/></feMerge>
    </filter></defs></svg>
    <div class="scene-contour-outline scene-guest-outline" data-liang-outline="person" style="filter:url(#${esc(id)})" aria-hidden="true"><div class="liang-layer-space" style="${liangSpaceStyle(pack)}">${liangPersonHtml(pack)}</div></div>
  </div>`;
  }
  const contact = stageGuestContact(key);
  const t = contact ? { ...contact, layers: [contact.assetId], underlay: contact.assetId } : entries.find(t => t.customerKey === key);
  const hit = contact ?? hits.find(t => t.customerKey === key);
  if (!t || !hit?.hitD || !Number.isFinite(t.rimDesignPx) || !Number.isFinite(t.blurDesignPx)
    || [...t.layers, t.underlay].some(id => assetUrl(id) === null)) return '';
  const occlusion = contact && assetUrl('STOOL-REGISTERED') !== null ? guestStoolOcclusion(key) : null;
  const id = `scene-guest-glow-${key}`;
  const hitButton = clippedSceneButton(button, hit.hitD, 'hitOcclusionComponents' in hit ? hit.hitOcclusionComponents ?? [] : [], 'guest');
  // CONTACT art and its hit path must move together; legacy/fallback geometry stays untouched.
  const placedHit = contact ? `<div class="scene-contour-clip scene-guest-hit-placement" data-contact-transform="${guestContactMatrix(key)}" style="${guestContactStyle(key)}">${hitButton}</div>` : hitButton;
  // Filter one assembled alpha group, output only ring + halo. The original
  // figure remains in its existing layer; no duplicated coloured SourceGraphic.
  return `<div class="scene-contour-target scene-guest-target" data-contour-target="guest" data-customer-key="${esc(key)}">
    ${occlusion ? `<div class="scene-contour-clip" style="${esc(occlusion.visible)}">${placedHit}</div>` : placedHit}
    <svg class="scene-guest-filter" aria-hidden="true"><defs><filter id="${esc(id)}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
      <feComponentTransfer in="SourceAlpha" result="alpha"><feFuncA type="discrete" tableValues="0 0 0 1"/></feComponentTransfer>
      <feMorphology in="alpha" operator="dilate" radius="${t.rimDesignPx}" result="expanded"/>
      <feComposite in="expanded" in2="alpha" operator="out" result="ring"/>
      <feGaussianBlur in="ring" stdDeviation="${t.blurDesignPx}" result="blur"/>
      <feFlood flood-color="#efbb62" flood-opacity=".45" result="haloColor"/><feComposite in="haloColor" in2="blur" operator="in" result="halo"/>
      <feFlood flood-color="#f2cb81" result="rimColor"/><feComposite in="rimColor" in2="ring" operator="in" result="rim"/>
      <feMerge><feMergeNode in="halo"/><feMergeNode in="rim"/></feMerge>
    </filter></defs></svg>
    <div class="scene-contour-outline scene-guest-outline" style="filter:url(#${esc(id)});${occlusion?.visible ?? ''}" aria-hidden="true">${figure}</div>
  </div>`;
}
