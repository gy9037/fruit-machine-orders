// 浏览器接线：localStorage 双槽、navigator.locks、BroadcastChannel、performance.now 计时循环、
// visibilitychange／pagehide 保存（docs/plan/06-tech.md §6.1、§8.3、§8.6）。界面在 T6。

import type { GameConfig } from '../domain';
import { SaveManager } from '../persistence/saves';
import { webStorageAdapter } from '../persistence/storage';
import type { StorageAdapter } from '../persistence/storage';
import { Game } from './game';
import type { ChannelFactory, LockManagerLike } from './writer';

/** 页面可见时的计时间隔（06-tech §6.1）。 */
export const FRAME_INTERVAL_MS = 250;

export const GAME_VERSION: string = __GAME_VERSION__;

function browserChannel(): ChannelFactory | null {
  if (typeof BroadcastChannel !== 'function') return null;
  return (name) => {
    const bc = new BroadcastChannel(name);
    return {
      post: (m) => bc.postMessage(m),
      listen: (fn) => {
        bc.onmessage = (e: MessageEvent) => fn(e.data);
      },
      close: () => bc.close(),
    };
  };
}

/** localStorage 不可访问（隐私模式、策略禁用）时返回读取即抛错的适配器：会话进入 verify，不冒充已保存。 */
function openStorage(): StorageAdapter {
  try {
    return webStorageAdapter(window.localStorage);
  } catch (e) {
    const unavailable = (): never => {
      throw e;
    };
    return { read: unavailable, write: unavailable, remove: unavailable, keys: () => [] };
  }
}

export async function startBrowserGame(config: GameConfig, legacyConfigs: readonly GameConfig[] = []): Promise<Game> {
  const storage = openStorage();
  const locks: LockManagerLike | null = typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null;
  const game = new Game({
    config,
    saves: new SaveManager({ storage, config, legacyConfigs, gameVersion: GAME_VERSION, now: () => Date.now() }),
    locks,
    channel: browserChannel(),
    random: crypto,
    assertInvariants: import.meta.env.DEV,
    now: () => performance.now(),
  });
  await game.start();
  const visible = (): boolean => document.visibilityState === 'visible';
  setInterval(() => game.frame(performance.now(), visible()), FRAME_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => game.setVisible(visible()));
  window.addEventListener('pagehide', () => game.pageHide());
  return game;
}
