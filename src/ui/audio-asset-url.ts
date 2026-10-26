import { isLocalAudioUrl } from './prologue-audio';

/** 仅供受信 Vite 资源索引：同源 HTTP(S) 绝对 URL 转根路径；失败交清单校验降级。 */
export function localAudioAssetUrl(raw: string, pageUrl: string | undefined = globalThis.location?.href): string {
  if (isLocalAudioUrl(raw)) return raw;
  if (!/^https?:\/\//i.test(raw) || /[\u0000-\u0020\u007f\\]/.test(raw) || !pageUrl) return '';
  try {
    const page = new URL(pageUrl);
    const asset = new URL(raw);
    if (!['http:', 'https:'].includes(page.protocol) || asset.protocol !== page.protocol ||
        asset.origin !== page.origin || asset.username || asset.password) return '';
    const local = asset.pathname + asset.search + asset.hash;
    // A same-origin URL may still have // in pathname; never turn that into an authority.
    return isLocalAudioUrl(local) && new URL(local, page).href === asset.href ? local : '';
  } catch {
    return '';
  }
}
