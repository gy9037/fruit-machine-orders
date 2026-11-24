// 抽奖图标尺寸档（#141 R5B）：经典水果机按 SLOT_TABLE 的 multiplier 决定图标大小——倍率越高图标越大。
// 只做展示映射，不改规则、不改概率；同一档既用于 24 灯格，也用于押分模块（模块按该图案的最高倍率档）。
// 图标一律等比缩放现有符号图（symbol-tile PNG / symbol SVG），不新增图标；灯格内 overflow:hidden 保证不溢出。

import type { GameConfig } from '../domain';

export type IconTierId = 'sm' | 'md' | 'lg' | 'xl' | 'xxl';

export interface IconTier {
  id: IconTierId;
  /** 档位中文名（小／中／大／特大／最大）。 */
  label: string;
  /** 灯格内图标缩放（≤ 1：以最大档铺满灯格，其余等比缩小，绝不超出灯格）。 */
  scale: number;
  /** 押分模块圆形键上的图标直径（设计像素；键面 69×77）。 */
  token: number;
}

/** 由低到高的档位；multiplier 越大档位越高。 */
export const ICON_TIERS: readonly IconTier[] = [
  { id: 'sm', label: '小', scale: 0.62, token: 48 },
  { id: 'md', label: '中', scale: 0.72, token: 52 },
  { id: 'lg', label: '大', scale: 0.82, token: 57 },
  { id: 'xl', label: '特大', scale: 0.91, token: 62 },
  { id: 'xxl', label: '最大', scale: 1, token: 66 },
];

/**
 * multiplier → 尺寸档：S1 倍率集合 2／5／10／15／20／25／30／40／50／100。
 * 2 小；5—10 中；15—20 大；25—40 特大；50—100 最大。
 */
export function iconTier(multiplier: number): IconTier {
  if (multiplier <= 4) return ICON_TIERS[0]!;
  if (multiplier <= 10) return ICON_TIERS[1]!;
  if (multiplier <= 20) return ICON_TIERS[2]!;
  if (multiplier <= 40) return ICON_TIERS[3]!;
  return ICON_TIERS[4]!;
}

/** 该图案在当前配置中的最高倍率（无格位时按 MIN_BET 兜底为最小档）。 */
export function topMultiplier(config: GameConfig, symbolId: string): number {
  const mults = config.machine.cells.filter((c) => c.symbolId === symbolId).map((c) => c.multiplier);
  return mults.length === 0 ? 0 : Math.max(...mults);
}

/** 押分模块显示的档位：该图案最高倍率对应的尺寸档。 */
export function symbolIconTier(config: GameConfig, symbolId: string): IconTier {
  return iconTier(topMultiplier(config, symbolId));
}
