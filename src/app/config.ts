// 读取打包进构建产物的配置并校验；失败时由调用方阻止启动。
// 旧配置只用于校验与逐跳迁移旧档（#103 四果规则、#115 目录收购、#120 机台分账与升级、#141 R5B 特殊符号积分），不用于新开奖；当前配置未声明 migrates_from 的旧配置不随用。

import rawConfig from '../../config/m1.config.json';
import rawLegacyEconomy1 from '../../config/legacy/m1-economy-1.config.json';
import rawLegacyEconomy2 from '../../config/legacy/m1-economy-2.config.json';
import rawLegacyEconomy3 from '../../config/legacy/m1-economy-3.config.json';
import rawLegacyEconomy4 from '../../config/legacy/m1-economy-4.config.json';
import rawLegacyEconomy5 from '../../config/legacy/m1-economy-5.config.json';
import { nextConfigHops, validateConfig } from '../domain';
import type { ConfigLoadResult, GameConfig } from '../domain';

export function loadBundledConfig(): ConfigLoadResult {
  return validateConfig(rawConfig);
}

/** 当前配置声明可迁移的随包旧配置；任一旧配置校验失败即整体失败，由调用方阻止启动。 */
export function loadBundledLegacyConfigs(current: GameConfig): { ok: true; configs: GameConfig[] } | { ok: false; errors: string[] } {
  const configs: GameConfig[] = [];
  for (const raw of [rawLegacyEconomy1, rawLegacyEconomy2, rawLegacyEconomy3, rawLegacyEconomy4, rawLegacyEconomy5]) {
    const loaded = validateConfig(raw);
    if (!loaded.ok) return { ok: false, errors: loaded.errors.map((e) => `旧配置：${e}`) };
    if (current.migratesFrom.includes(loaded.config.key)) configs.push(loaded.config);
  }
  const missing = current.migratesFrom.filter((key) => !configs.some((c) => c.key === key));
  if (missing.length > 0) return { ok: false, errors: [`migrates_from 引用了未随包的旧配置：${missing.join('、')}`] };
  // 逐跳迁移链：每个随包旧配置声明的来源也必须由当前配置列出并随包，且同一来源只能有一个最近下一跳（nextConfigHops）。
  for (const legacy of configs) {
    const gaps = legacy.migratesFrom.filter((key) => !current.migratesFrom.includes(key) || !configs.some((c) => c.key === key));
    if (gaps.length > 0) return { ok: false, errors: [`旧配置 ${legacy.key} 的迁移来源未随包：${gaps.join('、')}`] };
  }
  for (const key of current.migratesFrom) {
    if (nextConfigHops(configs, key).length > 1) return { ok: false, errors: [`旧配置 ${key} 的迁移下一跳不唯一`] };
  }
  return { ok: true, configs };
}

