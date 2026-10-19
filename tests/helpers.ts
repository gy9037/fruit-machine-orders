import rawConfig from '../config/m1.config.json';
import { createInitialState, validateConfig } from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';

export function sampleConfig(): GameConfig {
  const result = validateConfig(rawConfig);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

export function rawSampleConfig(): Record<string, unknown> {
  return structuredClone(rawConfig) as Record<string, unknown>;
}

export const SEED = [20261019, 1, 2, 3] as const;

export function newState(config = sampleConfig(), sessionId = 'test-session'): GameState {
  return createInitialState({ sessionId, seed: SEED, config });
}

export function noop(state: GameState, seq: number): Command {
  return { type: 'Noop', meta: { sessionId: state.sessionId, seq } };
}
