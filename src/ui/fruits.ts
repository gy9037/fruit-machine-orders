// 四果主面板与历史水果（#103）：只做展示分组，不改规则。产出水果来自配置图案奖励列表；
// 其余配置水果只为旧库存、尾数与记录保留，持有时在“历史水果”区可见、可散卖或结算尾数。

import { producedFruitIds } from '../domain';
import type { Customer, FruitDef, GameConfig, GameState } from '../domain';
import { fruitName } from './format';

/** 果篮展示名；只用于界面，存档与配置不保存此文案。 */
export const BASKET_NAME = '四果篮';
/** 特殊符号直接加机台积分（#141 R5B）的奖励名；只用于界面。 */
export const POINT_REWARD_NAME = '机台积分';

/**
 * 该图案是否直接把奖励价值加到机台积分（config.machine.pointSymbols）。
 * 旧配置与迁移前的旧局快照仍按当时规则（果篮）解释，因此调用方要区分“当前配置”与“快照”。
 */
export function symbolIsPoint(config: GameConfig, symbolId: string): boolean {
  return config.machine.pointSymbols.includes(symbolId);
}

export function mainFruits(config: GameConfig): FruitDef[] {
  const produced = producedFruitIds(config);
  return config.fruits.filter((f) => produced.has(f.id));
}

export function legacyFruits(config: GameConfig): FruitDef[] {
  const produced = producedFruitIds(config);
  return config.fruits.filter((f) => !produced.has(f.id));
}

/** 仍有整果或尾数的历史水果。 */
export function heldLegacyFruits(config: GameConfig, state: GameState): FruitDef[] {
  return legacyFruits(config).filter((f) => (state.inventory.fruits[f.id] ?? 0) > 0 || (state.inventory.remainders[f.id] ?? 0) > 0);
}

/** 主区四果 + 持有中的历史水果（赠尝、手机库存等列表用）。 */
export function visibleFruits(config: GameConfig, state: GameState): FruitDef[] {
  return [...mainFruits(config), ...heldLegacyFruits(config, state)];
}

export function symbolFruits(config: GameConfig, symbolId: string): string[] {
  return config.machine.symbols.find((s) => s.id === symbolId)?.fruits ?? [];
}

/** 图案奖励文案：单果为水果名；特殊符号（#141 R5B）为“机台积分”；旧配置多果为“四果篮”。 */
export function symbolRewardName(config: GameConfig, symbolId: string): string {
  if (symbolIsPoint(config, symbolId)) return POINT_REWARD_NAME;
  const fruits = symbolFruits(config, symbolId);
  return fruits.length === 1 ? fruitName(fruits[0] ?? symbolId) : BASKET_NAME;
}

export const fruitList = (ids: readonly string[]): string => ids.map(fruitName).join('、');

/**
 * 迁移时已发现偏好的客户，说明一次偏好调整（梨→木瓜）。迁移时尚未发现的客户不说明，避免泄露。
 */
export function preferenceUpdateNote(state: GameState, customer: Customer): string | null {
  if (!customer.preference.discovered) return null;
  const update = state.flags.fruitRuleMigration?.preferenceUpdates.find((u) => u.customerId === customer.id);
  if (update === undefined || !update.discovered) return null;
  return `规则更新：原偏好${fruitName(update.from)}，现为${fruitName(update.to)}`;
}
