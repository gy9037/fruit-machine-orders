// 读取打包进构建产物的配置并校验；失败时由调用方阻止启动。
// 旧配置只用于校验与迁移旧档（#103 四果规则），不用于新开奖；当前配置未声明 migrates_from 的旧配置不随用。

import rawConfig from '../../config/m1.config.json';
import rawLegacyEconomy1 from '../../config/legacy/m1-economy-1.config.json';
import { validateConfig } from '../domain';
import type { ConfigLoadResult, GameConfig } from '../domain';

export function loadBundledConfig(): ConfigLoadResult {
  return validateConfig(rawConfig);
}

/** 当前配置声明可迁移的随包旧配置；任一旧配置校验失败即整体失败，由调用方阻止启动。 */
export function loadBundledLegacyConfigs(current: GameConfig): { ok: true; configs: GameConfig[] } | { ok: false; errors: string[] } {
  const configs: GameConfig[] = [];
  for (const raw of [rawLegacyEconomy1]) {
    const loaded = validateConfig(raw);
    if (!loaded.ok) return { ok: false, errors: loaded.errors.map((e) => `旧配置：${e}`) };
    if (current.migratesFrom.includes(loaded.config.key)) configs.push(loaded.config);
  }
  const missing = current.migratesFrom.filter((key) => !configs.some((c) => c.key === key));
  if (missing.length > 0) return { ok: false, errors: [`migrates_from 引用了未随包的旧配置：${missing.join('、')}`] };
  return { ok: true, configs };
}
