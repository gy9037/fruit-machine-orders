// 新游戏初始状态。种子与 sessionId 由应用层生成后传入，领域层不读随机源。
// 首批订单 min(ORDER_INITIAL_COUNT, ORDER_POOL_CAP) 张由 state.rng 抽模板生成（系统 §5.1）。

import type { GameConfig } from './config';
import { offerOrders } from './orders';
import { createRng } from './rng';
import { SCHEMA_VERSION } from './types';
import type { GameState } from './types';

export interface NewGameInput {
  sessionId: string;
  seed: readonly [number, number, number, number];
  config: GameConfig;
}

export const BASE_MACHINE_ID = 'base';

export function createInitialState({ sessionId, seed, config }: NewGameInput): GameState {
  const zeroBy = (ids: readonly string[]): Record<string, number> => Object.fromEntries(ids.map((id) => [id, 0]));
  const fruitIds = config.fruits.map((f) => f.id);
  const blank: GameState = {
    schemaVersion: SCHEMA_VERSION,
    sessionId,
    configId: config.key,
    rng: createRng(seed),
    seq: 0,
    lastCommandSeq: 0,
    wallet: { cash: config.startingState.cash, frozen: 0, recoveryOutstanding: 0 },
    inventory: { fruits: zeroBy(fruitIds), remainders: zeroBy(fruitIds), items: {} },
    machine: {
      machineId: BASE_MACHINE_ID,
      bets: zeroBy(config.machine.symbols.map((s) => s.id)),
      slots: Object.fromEntries(config.components.slots.map((id) => [id, null])),
      pendingSpin: null,
      lastSpin: null,
    },
    orders: { offered: [], active: [], byId: {}, history: [] },
    boxes: null,
    timers: { refillElapsedMs: 0, boxOpenElapsedMs: 0, recoveryCooldownMs: 0, activePlayMs: 0 },
    ledgerOpeningCash: config.startingState.cash,
    ledger: [],
    processedCommands: [],
    counters: { item: 0, spin: 0, box: 0, order: 0 },
    stats: {
      commandsApplied: 0,
      commandsRejected: 0,
      spins: 0,
      ordersDelivered: 0,
      ordersExpired: 0,
      ordersCancelled: 0,
      ordersRejected: 0,
      boxesOpened: 0,
      itemsSold: 0,
      recoveryClaims: 0,
      recoveryGranted: 0,
    },
    flags: { debugTainted: false },
  };
  return offerOrders(blank, config, Math.min(config.orders.initialCount, config.orders.poolCap), 0).state;
}
