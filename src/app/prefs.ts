// 界面偏好（应用层）：减少动态沿用 persistence/settings（与存档分键）；高对比单独一键。
// 未保存过减少动态时读取系统 prefers-reduced-motion；用户设置优先（03-ui-ux.md §11）。不影响存档、结算与计时。

import { SAVE_KEYS } from '../persistence/envelope';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../persistence/settings';
import { webStorageAdapter } from '../persistence/storage';
import type { StorageAdapter } from '../persistence/storage';
import { DEFAULT_MUSIC, isMusicChoice } from './music';
import type { MusicChoice } from './music';
import type { PhoneRead } from './phone-read';

export interface UiPrefs {
  volume: number;
  muted: boolean;
  reducedMotion: boolean;
  highContrast: boolean;
  /** #219：只控制灯盘外围倍率标注，不参与游戏存档或结算。 */
  showLampMultipliers: boolean;
  prologueSeen: boolean;
  phoneRead?: PhoneRead | undefined;
  /** 游戏过程背景音乐（#141 R5D）；关闭也持久化。 */
  music: MusicChoice;
  /** 仅呈现；不作为首修/校准资格，也不写业务存档。 */
  opening?: { session: string; skipped: boolean; fruitRef: string | null } | undefined;
}

export const UI_PREFS_KEY = 'fmo:v1:ui';

export interface PrefsStore {
  get(): UiPrefs;
  /** 返回是否已写入存储；失败时偏好仅本页有效。 */
  set(next: Partial<UiPrefs>): boolean;
}

function readUiFlag(storage: StorageAdapter, key: 'highContrast' | 'prologueSeen' | 'showLampMultipliers'): boolean {
  try {
    const raw = JSON.parse(storage.read(UI_PREFS_KEY) ?? 'null') as Record<string, unknown> | null;
    return raw?.[key] === true;
  } catch {
    return false;
  }
}

/** 音乐选择：只接受目录内 ID；损坏或旧值回落默认，不影响存档。 */
function readMusic(storage: StorageAdapter): MusicChoice {
  try {
    const raw = JSON.parse(storage.read(UI_PREFS_KEY) ?? 'null') as Record<string, unknown> | null;
    return isMusicChoice(raw?.music) ? raw.music : DEFAULT_MUSIC;
  } catch {
    return DEFAULT_MUSIC;
  }
}

function readOpening(storage: StorageAdapter): UiPrefs['opening'] {
  try {
    const v = JSON.parse(storage.read(UI_PREFS_KEY) ?? 'null')?.opening;
    if (v && typeof v.session === 'string' && typeof v.skipped === 'boolean' && (v.fruitRef === null || typeof v.fruitRef === 'string')) {
      return { session: v.session, skipped: v.skipped, fruitRef: v.fruitRef };
    }
  } catch { /* 损坏偏好不影响业务存档。 */ }
  return undefined;
}

function readPhone(storage: StorageAdapter): PhoneRead | undefined {
  try {
    const v = JSON.parse(storage.read(UI_PREFS_KEY) ?? 'null')?.phoneRead;
    if (v && typeof v.session === 'string' && v.seen && ['chat', 'orders', 'customers'].every(k => typeof v.seen[k] === 'string')) {
      const seen = { chat: v.seen.chat, orders: v.seen.orders, customers: v.seen.customers };
      const latest = v.latest && ['chat', 'orders', 'customers'].every(k => typeof v.latest[k] === 'string') ? v.latest : seen;
      return { session: v.session, seen, latest, unread: { chat: v.unread?.chat === true, orders: v.unread?.orders === true, customers: v.unread?.customers === true },
        ...(Number.isSafeInteger(v.customerLedgerSeq) && v.customerLedgerSeq >= 0 ? { customerLedgerSeq: v.customerLedgerSeq } : {}) };
    }
  } catch { /* UI read markers never invalidate a business save. */ }
  return undefined;
}

export function createPrefs(storage: StorageAdapter | null, systemReducedMotion: boolean): PrefsStore {
  let hasSetting = false;
  let current: UiPrefs = { ...DEFAULT_SETTINGS, reducedMotion: systemReducedMotion, highContrast: false, showLampMultipliers: false, prologueSeen: false, music: DEFAULT_MUSIC };
  if (storage !== null) {
    try {
      hasSetting = storage.read(SAVE_KEYS.settings) !== null;
    } catch {
      hasSetting = false;
    }
    current = {
      ...loadSettings(storage),
      reducedMotion: hasSetting ? loadSettings(storage).reducedMotion : systemReducedMotion,
      highContrast: readUiFlag(storage, 'highContrast'),
      showLampMultipliers: readUiFlag(storage, 'showLampMultipliers'),
      prologueSeen: readUiFlag(storage, 'prologueSeen'),
      music: readMusic(storage),
      opening: readOpening(storage),
      phoneRead: readPhone(storage),
    };
  }
  return {
    get: () => ({ ...current }),
    set(next) {
      current = { ...current, ...next };
      current.volume = Number.isFinite(current.volume) ? Math.min(100, Math.max(0, Math.round(current.volume))) : DEFAULT_SETTINGS.volume;
      if (!isMusicChoice(current.music)) current.music = DEFAULT_MUSIC;
      if (storage === null) return false;
      let ok = true;
      if (next.reducedMotion !== undefined || next.volume !== undefined || next.muted !== undefined) {
        // 使用本页的完整设置快照：失败后再改另一项，也保留本页未落盘的音量/静音。
        ok = saveSettings(storage, { reducedMotion: current.reducedMotion, volume: current.volume, muted: current.muted }) && ok;
      }
      if (next.highContrast !== undefined || next.showLampMultipliers !== undefined || next.prologueSeen !== undefined || next.opening !== undefined || next.music !== undefined || next.phoneRead !== undefined) {
        try {
          // 另一个标签页看过序章后，修改高对比也不能擦掉全局已看标记。
          current.prologueSeen ||= readUiFlag(storage, 'prologueSeen');
          // 改其他偏好时不抹去另一标签记录的呈现进度。
          if (next.opening === undefined) current.opening = readOpening(storage) ?? current.opening;
          if (next.phoneRead === undefined) current.phoneRead = readPhone(storage) ?? current.phoneRead;
          ok = storage.write(UI_PREFS_KEY, JSON.stringify({ highContrast: current.highContrast, showLampMultipliers: current.showLampMultipliers, prologueSeen: current.prologueSeen, music: current.music, opening: current.opening, phoneRead: current.phoneRead })).ok && ok;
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
