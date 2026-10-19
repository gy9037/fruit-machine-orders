// 非游戏设置（音量、减少动态），与存档分键保存（docs/plan/06-tech.md §8.1）。设置界面在 T6。

import { SAVE_KEYS } from './envelope';
import type { StorageAdapter } from './storage';

export interface Settings {
  /** 0—100 整数。 */
  volume: number;
  muted: boolean;
  reducedMotion: boolean;
}

export const DEFAULT_SETTINGS: Settings = { volume: 70, muted: false, reducedMotion: false };

/** 读取设置；缺失或无效字段回落默认值，不影响存档。 */
export function loadSettings(storage: StorageAdapter): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(storage.read(SAVE_KEYS.settings) ?? 'null');
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const volume = typeof r.volume === 'number' && Number.isInteger(r.volume) && r.volume >= 0 && r.volume <= 100 ? r.volume : DEFAULT_SETTINGS.volume;
  return {
    volume,
    muted: typeof r.muted === 'boolean' ? r.muted : DEFAULT_SETTINGS.muted,
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : DEFAULT_SETTINGS.reducedMotion,
  };
}

export function saveSettings(storage: StorageAdapter, settings: Settings): boolean {
  try {
    return storage.write(SAVE_KEYS.settings, JSON.stringify(settings)).ok;
  } catch {
    return false;
  }
}
