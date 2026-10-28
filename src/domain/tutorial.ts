// R5A 单配件教程的纯读模型：只判断当前进度与教学首抽落点，不写状态。
// 与 first-repair.ts 分开放，避免 machine.ts 反向依赖首修处理器。

import type { GameConfig } from './config';
import type { FirstRepair, TutorialSale, TutorialSpin } from './first-repair-types';
import type { GameState } from './types';

export const TUTORIAL_POWER_DEF = 'enclosed_switching_psu';
export const TUTORIAL_POWER_QUALITY = 'blue';
export const TUTORIAL_BOX_PRICE = 1200;
export const TUTORIAL_APPLE_QTY = 20;

type Tutorial = Extract<FirstRepair, { mode: 'required'; version: 2 }>;

export function tutorialState(state: GameState): Tutorial | null {
  const f = state.firstRepair;
  return f.mode === 'required' && f.version === 2 ? f : null;
}

export function tutorialPowerRepaired(state: GameState): boolean {
  const f = tutorialState(state);
  return f !== null && f.parts.power.holding.status === 'consumed';
}

export function tutorialSpin(state: GameState): TutorialSpin | null {
  return tutorialState(state)?.teachingSpin ?? null;
}

export function tutorialSpinDone(state: GameState): boolean {
  return tutorialSpin(state)?.complete != null;
}

export function tutorialSale(state: GameState): TutorialSale | null {
  return tutorialState(state)?.teachingSale ?? null;
}

/**
 * 引导/卡片共用的 0—4 进度：
 * 0 缺供电配件且未买箱；1 配件箱已买（搜箱/整箱入库前）；2 供电配件在仓库待装；
 * 3 已修好，投币押分试机中；4 教学苹果已入库，去散卖 20 完成第一笔生意。
 */
export function tutorialProgress(state: GameState): number {
  const f = tutorialState(state);
  if (f === null) return 0;
  if (f.teachingSale !== null || f.teachingSpin?.complete != null) return 4;
  if (f.parts.power.holding.status === 'consumed') return 3;
  if (f.parts.power.holding.status === 'custody') return 2;
  const item = f.parts.power.origin === null ? undefined : state.inventory.items[f.parts.power.origin.itemId];
  if (item?.location === 'warehouse') return 2;
  if (f.box !== null) return 1;
  return 0;
}

/** 教学首抽固定落点：第一个 1 分注正好结算 20 个苹果的格位（苹果 ×5、每分 100、单价 25）。 */
export function tutorialSpinCell(state: GameState, config: GameConfig): number | null {
  const f = tutorialState(state);
  if (f === null || f.teachingSpin !== null || f.parts.power.holding.status !== 'consumed') return null;
  const cell = config.machine.cells.find((c) => c.symbolId === 'apple' && c.multiplier === 5);
  return cell === undefined ? null : cell.index;
}

/**
 * 教学首抽只允许苹果押 1 分：其它押分下强制落苹果会得到 0 果，
 * 既不能完成“固定苹果20”，也会把教程卡死在无果可卖。返回原因文案，null 表示可开始。
 */
export function tutorialBetProblem(state: GameState, config: GameConfig): string | null {
  if (tutorialSpinCell(state, config) === null) return null;
  const bets = state.machine.bets;
  const units = Object.values(bets).reduce((a, b) => a + b, 0);
  if (units === 1 && (bets.apple ?? 0) === 1) return null;
  return '教学首抽请只押苹果 1 分';
}
