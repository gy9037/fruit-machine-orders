// 配置加载入口：adapter 读取并换算 → checkGameConfig 语义校验 → 升级规则编译校验（#120）。任一失败都拒绝启动，不用默认值兜底。

import { checkUpgradeRules } from '../upgrade-rules';
import { adaptConfig } from './adapter';
import { checkGameConfig } from './check';
import type { ConfigLoadResult } from './types';

export function validateConfig(raw: unknown): ConfigLoadResult {
  const adapted = adaptConfig(raw);
  if (!adapted.ok) return adapted;
  // 升级规则（#120）交升级底座编译校验；放在这里而非 check.ts，避免 check ↔ upgrades 循环引用。
  const errors = [...checkGameConfig(adapted.config), ...checkUpgradeRules(adapted.config)];
  return errors.length > 0 ? { ok: false, errors } : adapted;
}
