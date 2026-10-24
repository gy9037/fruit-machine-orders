// 启动：校验配置 → 生成种子与 sessionId → 建立 Store。种子来自浏览器随机源，只在应用层读取。

import { createInitialState } from '../domain';
import type { GameConfig } from '../domain';
import { loadBundledConfig, loadBundledLegacyConfigs } from './config';
import { createStore } from './store';
import { localDate } from './local-date';
import type { Store } from './store';

export type BootResult = { ok: true; store: Store; config: GameConfig; legacyConfigs: GameConfig[] } | { ok: false; errors: string[] };

export function boot(random: Pick<Crypto, 'getRandomValues'> = globalThis.crypto): BootResult {
  const loaded = loadBundledConfig();
  if (!loaded.ok) return loaded;
  const legacy = loadBundledLegacyConfigs(loaded.config);
  if (!legacy.ok) return legacy;
  const seed = random.getRandomValues(new Uint32Array(4));
  const sessionWords = random.getRandomValues(new Uint32Array(2));
  const sessionId = `s${[...sessionWords].map((w) => w.toString(16).padStart(8, '0')).join('')}`;
  const initial = createInitialState({
    sessionId,
    seed: [seed[0] ?? 0, seed[1] ?? 0, seed[2] ?? 0, seed[3] ?? 0],
    config: loaded.config,
    createdOn: localDate(),
  });
  return { ok: true, store: createStore({ initial, config: loaded.config }), config: loaded.config, legacyConfigs: legacy.configs };
}
