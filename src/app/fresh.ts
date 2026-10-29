// #141 R8：测试用清档入口 `?fresh=1`。只清本 origin 的 fmo:* 键（localStorage 按 origin/端口隔离），
// 清完重载到去掉参数的同地址；不读取、不修改其他端口或其他来源的存档。
export const FRESH_PARAM = 'fresh';
export const APP_STORAGE_PREFIX = 'fmo:';

/** 命中 `?fresh=1` 时返回去掉该参数的目标地址；未命中返回 null。 */
export function freshResetTarget(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.searchParams.get(FRESH_PARAM) !== '1') return null;
  url.searchParams.delete(FRESH_PARAM);
  return url.toString();
}

/** 只认本应用的键；其他键（含别的应用/端口不可能共享的 localStorage）一律不动。 */
export function isAppStorageKey(key: string): boolean {
  return key.startsWith(APP_STORAGE_PREFIX);
}
