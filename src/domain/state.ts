// 新游戏初始状态。种子与 sessionId 由应用层生成后传入，领域层不读随机源。

import type { GameConfig } from './config';
import { createRng } from './rng';
import { SCHEMA_VERSION } from './types';
import type { GameState } from './types';

export interface NewGameInput {
  sessionId: string;
  seed: readonly [number, number, number, number];
  config: GameConfig;
}

export function createInitialState({ sessionId, seed, config }: NewGameInput): GameState {
  return {
    schemaVersion: SCHEMA_VERSION,
    sessionId,
    configId: config.id,
    rng: createRng(seed),
    seq: 0,
    lastCommandSeq: 0,
    wallet: { cash: config.params.START_CASH, frozen: 0, recoveryOutstanding: 0 },
    inventory: { fruits: {}, remainders: {}, items: {} },
    machine: { machineId: 'base', bets: {}, slots: {}, pendingSpin: null, lastSpin: null },
    orders: { offered: [], active: [], byId: {}, history: [] },
    boxes: null,
    timers: { refillElapsedMs: 0 },
    ledger: [],
    processedCommands: [],
    stats: { commandsApplied: 0 },
    flags: { debugTainted: false },
  };
}
