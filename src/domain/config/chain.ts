// 配置迁移链的“最近下一跳”（#120）。app 加载随包旧配置与 persistence 解码旧档共用同一规则。

import type { GameConfig } from './types';

/**
 * 从 key 出发的最近下一跳：声明可从 key 迁入的配置中，去掉“同时声明可从另一候选迁入”的较晚配置。
 * 例：m1-economy-3 原文声明可从 economy-1、economy-2 迁入，从 economy-1 出发时最近一跳是 economy-2。
 */
export function nextConfigHops(configs: readonly GameConfig[], key: string): GameConfig[] {
  const candidates = configs.filter((c) => c.migratesFrom.includes(key));
  return candidates.filter((c) => !candidates.some((other) => other !== c && c.migratesFrom.includes(other.key)));
}
