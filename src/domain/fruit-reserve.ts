// 活动预留的整果还在库存里，但不能卖、送、交单或清算。
import type { GameState } from './types';

export function reservedFruit(state: GameState, fruitId: string): number {
  let reserved = 0;
  const campaign = state.community?.campaign;
  if (campaign !== null && campaign !== undefined && fruitId === 'apple' && campaign.status === 'active') {
    reserved += campaign.reservedApples;
  }
  for (const member of Object.values(state.community?.members ?? {})) {
    for (const reward of member.rewards) {
      if (reward.fruitId === fruitId && (reward.status === 'reserved' || reward.status === 'payable')) reserved += reward.qty;
    }
  }
  return reserved;
}

export function availableFruit(state: GameState, fruitId: string): number {
  return Math.max(0, (state.inventory.fruits[fruitId] ?? 0) - reservedFruit(state, fruitId));
}
