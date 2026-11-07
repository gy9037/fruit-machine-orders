import type { GameState } from './types';

/** #255, only called for a validated pre-v14 save. Never normalize a corrupt offer. */
export function migrateCustomerOrders(state: GameState): GameState {
  const removed = new Set(state.orders.offered.filter(id => state.orders.byId[id]!.sourceKind === 'public'));
  const noMembers = !Object.values(state.customers.byId).some(c => c.joined !== null);
  const byId = { ...state.orders.byId };
  for (const id of removed) delete byId[id];
  return {
    ...state,
    orders: { ...state.orders, offered: state.orders.offered.filter(id => !removed.has(id)), byId },
    timers: noMembers ? { ...state.timers, refillElapsedMs: 0 } : state.timers,
  };
}
