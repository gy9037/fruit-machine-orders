// 固定投注策略的目标押分：只决定 UI 的押分组合，不启动、不扣款、不改规则。
// 「高倍」按配置中该图案的最高倍率 >= 25 派生，其余归入「水果」；这是 UI 分组，不是原厂分类。

import type { GameConfig, GameState } from '../domain';

export type BetPresetKind = 'uniform' | 'fruit' | 'high' | 'last';

export function betPresetTarget(config: GameConfig, state: GameState, kind: BetPresetKind): Record<string, number> | null {
  const ids = config.machine.symbols.map((x) => x.id);
  const min = config.machine.bet.min;
  const target: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const maxMultiplier = (id: string): number =>
    Math.max(0, ...config.machine.cells.filter((c) => c.symbolId === id).map((c) => c.multiplier));

  if (kind === 'uniform') {
    for (const id of ids) target[id] = min;
  } else if (kind === 'fruit') {
    for (const id of ids) if (maxMultiplier(id) < 25) target[id] = min;
  } else if (kind === 'high') {
    for (const id of ids) if (maxMultiplier(id) >= 25) target[id] = min;
  } else {
    const snapshot = state.machine.lastSpin?.betSnapshot;
    if (snapshot === undefined) return null;
    for (const id of ids) target[id] = snapshot[id] ?? 0;
  }
  return target;
}
