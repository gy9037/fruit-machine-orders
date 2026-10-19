// 界面偏好（应用层）：减少动态沿用 persistence/settings（与存档分键）；高对比单独一键。
// 未保存过减少动态时读取系统 prefers-reduced-motion；用户设置优先（03-ui-ux.md §11）。不影响存档、结算与计时。

import { SAVE_KEYS } from '../persistence/envelope';
import { loadSettings, saveSettings } from '../persistence/settings';
import { webStorageAdapter } from '../persistence/storage';
import type { StorageAdapter } from '../persistence/storage';

export interface UiPrefs {
  reducedMotion: boolean;
  highContrast: boolean;
}

export const UI_PREFS_KEY = 'fmo:v1:ui';

export interface PrefsStore {
  get(): UiPrefs;
  /** 返回是否已写入存储；失败时偏好仅本页有效。 */
  set(next: Partial<UiPrefs>): boolean;
}

function readHighContrast(storage: StorageAdapter): boolean {
  try {
    const raw = JSON.parse(storage.read(UI_PREFS_KEY) ?? 'null') as { highContrast?: unknown } | null;
    return raw?.highContrast === true;
  } catch {
    return false;
  }
}

export function createPrefs(storage: StorageAdapter | null, systemReducedMotion: boolean): PrefsStore {
  let hasSetting = false;
  let current: UiPrefs = { reducedMotion: systemReducedMotion, highContrast: false };
  if (storage !== null) {
    try {
      hasSetting = storage.read(SAVE_KEYS.settings) !== null;
    } catch {
      hasSetting = false;
    }
    current = {
      reducedMotion: hasSetting ? loadSettings(storage).reducedMotion : systemReducedMotion,
      highContrast: readHighContrast(storage),
    };
  }
  return {
    get: () => ({ ...current }),
    set(next) {
      current = { ...current, ...next };
      if (storage === null) return false;
      let ok = true;
      if (next.reducedMotion !== undefined) ok = saveSettings(storage, { ...loadSettings(storage), reducedMotion: current.reducedMotion }) && ok;
      if (next.highContrast !== undefined) {
        try {
          ok = storage.write(UI_PREFS_KEY, JSON.stringify({ highContrast: current.highContrast })).ok && ok;
        } catch {
          ok = false;
        }
      }
      return ok;
    },
  };
}

/** 浏览器偏好：localStorage 不可用时只在本页生效。 */
export function browserPrefs(): PrefsStore {
  let storage: StorageAdapter | null = null;
  try {
    storage = webStorageAdapter(window.localStorage);
  } catch {
    storage = null;
  }
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return createPrefs(storage, reduce);
}
