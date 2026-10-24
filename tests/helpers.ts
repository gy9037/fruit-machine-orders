import rawConfig from '../config/m1.config.json';
import rawLegacyConfig from '../config/legacy/m1-economy-1.config.json';
import { createInitialState, validateConfig } from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';
import { localDate } from '../src/app/local-date';

export function sampleConfig(): GameConfig {
  const result = validateConfig(rawConfig);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

export function rawSampleConfig(): Record<string, unknown> {
  return structuredClone(rawConfig) as Record<string, unknown>;
}

/** 随包旧配置 m1@m1-economy-1（#103 前八果映射），只用于旧档结构迁移与四果规则迁移测试。 */
export function legacyConfig(): GameConfig {
  const result = validateConfig(rawLegacyConfig);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

export const SEED = [20261019, 1, 2, 3] as const;

export function newState(config = sampleConfig(), sessionId = 'test-session'): GameState {
  // 既有结算测试的空仓基线，等价于没有教程资源的旧局；新档资源专由 R5 测试使用 createInitialState 验证。
  const state = createInitialState({ sessionId, seed: SEED, config, createdOn: localDate() });
  state.inventory.items = {};
  state.counters.item = 0;
  state.flags.tutorialItemId = null;
  return state;
}

export function noop(state: GameState, seq: number): Command {
  return { type: 'Noop', meta: { sessionId: state.sessionId, seq } };
}

/** 只保留指定格位权重的配置副本，用于强制落点（AC 的“固定停 X”）；configId 不变。 */
export function forceStop(config: GameConfig, cellId: string): GameConfig {
  const forced = structuredClone(config);
  if (!forced.machine.cells.some((c) => c.id === cellId)) throw new Error(`未知格位 ${cellId}`);
  forced.machine.stopWeights.weights = forced.machine.cells.map((c) => (c.id === cellId ? 1 : 0));
  return forced;
}
