import { stateShapeErrors } from '../src/persistence/envelope';
import { migratePayload } from '../src/persistence/migrations';
import { createCustomerBoard } from '../src/domain/customers';
import { createShop, SHOP_RNG_LABEL } from '../src/domain/shop';
import rawConfig from '../config/m1.config.json';
import rawLegacyConfig from '../config/legacy/m1-economy-1.config.json';
import rawLegacyEconomy2 from '../config/legacy/m1-economy-2.config.json';
import rawLegacyEconomy3 from '../config/legacy/m1-economy-3.config.json';
import rawLegacyEconomy4 from '../config/legacy/m1-economy-4.config.json';
import rawLegacyEconomy5 from '../config/legacy/m1-economy-5.config.json';
import { createInitialState, validateConfig, currentModifiers, pickWeighted, demandValue, scaleFloor, deriveRng, SCHEMA_VERSION, checkInvariants } from '../src/domain';
import type { Command, GameConfig, GameState } from '../src/domain';
import { localDate } from '../src/app/local-date';
import { loadBundledLegacyConfigs } from '../src/app/config';

export function sampleConfig(): GameConfig {
  const result = validateConfig(rawConfig);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

/** Explicit PR254 public-source test mode, not the production default. */
export function publicOrderConfig(): GameConfig {
  const cfg = sampleConfig(); cfg.features.publicOrders = true; return cfg;
}

export function rawSampleConfig(): Record<string, unknown> {
  return structuredClone(rawConfig) as Record<string, unknown>;
}

/** 随包旧品质表配置 m1@m1-economy-2 原文（#103 四果、#115 前）：旧档校验与旧格式校验规则的测试对象。 */
export function rawEconomy2Config(): Record<string, unknown> {
  return structuredClone(rawLegacyEconomy2) as Record<string, unknown>;
}

export function economy2Config(): GameConfig {
  const result = validateConfig(rawLegacyEconomy2);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

/**
 * 随包旧配置 m1@m1-economy-3 原文（#115 目录、#117 兜售，#120 前）：旧组件 COMPONENTS（每局 cost 折扣）与钱包扣注。
 * 旧档校验、水果机迁移与旧格式规则测试用；生产开奖已改为机台分账。
 */
export function rawEconomy3Config(): Record<string, unknown> {
  return structuredClone(rawLegacyEconomy3) as Record<string, unknown>;
}

export function economy3Config(): GameConfig {
  const result = validateConfig(rawLegacyEconomy3);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

/** 随包旧配置 m1@m1-economy-4 原文（#120 机台分账，特殊符号仍是四果篮；#141 R5B 前的现行配置）。 */
export function rawEconomy4Config(): Record<string, unknown> {
  return structuredClone(rawLegacyEconomy4) as Record<string, unknown>;
}

export function economy4Config(): GameConfig {
  const result = validateConfig(rawLegacyEconomy4);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

/** 随包旧配置 m1@m1-economy-5（#141 R5B，24 普通格、BAR25/50/100、specialsEnabled=false；G-LUCK 前的现行配置）。 */
export function rawEconomy5Config(): Record<string, unknown> {
  return structuredClone(rawLegacyEconomy5) as Record<string, unknown>;
}

export function economy5Config(): GameConfig {
  const result = validateConfig(rawLegacyEconomy5);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

/** 随包旧配置 m1@m1-economy-1（#103 前八果映射），只用于旧档结构迁移与四果规则迁移测试。 */
export function legacyConfig(): GameConfig {
  const result = validateConfig(rawLegacyConfig);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.config;
}

/**
 * 与浏览器接线一致的随包旧配置链（m1-economy-1 → m1-economy-2 → 当前）：旧档按 migrates_from 逐跳迁移，
 * 四果迁移（#103）后接目录收购迁移（#115）。
 */
export function bundledLegacyConfigs(config = sampleConfig()): GameConfig[] {
  const loaded = loadBundledLegacyConfigs(config);
  if (!loaded.ok) throw new Error(loaded.errors.join('\n'));
  return loaded.configs;
}

export const SEED = [20261019, 1, 2, 3] as const;

/** Historical pre-#255 public-offer precondition for legacy settlement regressions only.
 * This is NOT current createInitialState and does not test current order generation.
 * Explicitly retains the old initial template/RNG snapshots so money/freeze/replay oracles
 * keep exercising the same contracts. #255 tests call production createInitialState directly.
 */
function historicalPublicOffers(state: GameState, config: GameConfig): GameState {
  if (state.orders.offered.length > 0) return state;
  for (let i = 0; i < Math.min(config.orders.initialCount, config.orders.poolCap); i++) {
    const draw = pickWeighted(state.rng, config.orders.templates.map(t => t.weight));
    const t = config.orders.templates[draw.value]!;
    const id = `or_${String(++state.counters.order).padStart(6, '0')}`;
    const value = demandValue(t.demands, config);
    state.orders.offered.push(id);
    state.orders.byId[id] = { id, templateId: t.id, status: 'offered', demands: t.demands.map(d => ({ ...d })),
      sourceKind: 'public', customerId: null, reward: scaleFloor(value, t.reward), penalty: scaleFloor(value, t.bond),
      durationMs: t.durationMs, remainingMs: null, frozenAmount: 0 };
    state.rng = draw.rng;
  }
  state.customers = createCustomerBoard(state.rng);
  state.shop = config.shop === null ? null : createShop(deriveRng(state.rng, SHOP_RNG_LABEL), 'active', config);
  return state;
}

/** #118 前的教程档夹具：保留 recycler，明确历史资格；生产 createInitialState 仍是 required。 */
export function historicalInitialState(options: Parameters<typeof createInitialState>[0]): GameState {
  const state = historicalPublicOffers(createInitialState(options), options.config);
  // v2 新档会发教学旧马达；历史档夹具明确不领取本轮教程资产，只保留 recycler。
  if (state.firstRepair.mode === 'required' && state.firstRepair.version === 2) {
    for (const role of ['drive', 'power'] as const) {
      const id = state.firstRepair.parts[role].origin?.itemId;
      if (id !== undefined) delete state.inventory.items[id];
    }
    state.counters.item = 1;
  }
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: options.config.key, atSeq: 0 };
  // 历史夹具仍带着旧长期任务表。真正的新档由 createInitialState 把 legacyLifetime 留成 false。
  state.growth.legacyLifetime = true;
  state.growth.introDismissed = true;
  state.tasks.dailies.legacyOpen = true;
  return state;
}

export function newState(config = sampleConfig(), sessionId = 'test-session'): GameState {
  // 既有结算测试的空仓基线，等价于没有教程资源的旧局；新档资源专由 R5 测试使用 createInitialState 验证。
  const state = historicalPublicOffers(createInitialState({ sessionId, seed: SEED, config, createdOn: localDate() }), config);
  // 明确历史资格：旧结算场景不领取新开台准备资产，也不伪造三修/校准完成。
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.inventory.items = {};
  state.counters.item = 0;
  state.flags.tutorialItemId = null;
  state.growth.legacyLifetime = true;
  state.growth.introDismissed = true;
  state.tasks.dailies.legacyOpen = true;
  return state;
}

/** Synthetic already-joined customer prerequisite for order timer/settlement regressions.
 * No funds, orders, RNG or durations change; use production createInitialState for empty-start tests.
 */
export function withOrderCustomer(state: GameState, config = sampleConfig()): GameState {
  if (Object.values(state.customers.byId).some(c => c.joined !== null)) return state;
  const existing = Object.values(state.customers.byId)[0];
  const c = config.customers.candidates[0];
  const id = existing?.id ?? `cu_${String(++state.counters.customer).padStart(6, '0')}`;
  const visitId = `vs_${String(++state.counters.visit).padStart(6, '0')}`;
  const fruitId = existing?.preference.fruitId ?? c?.preferenceFruitId ?? config.fruits[0]!.id;
  state.seq = Math.max(1, state.seq);
  state.customers.byId[id] = { id, candidateKey: existing?.candidateKey ?? c?.key ?? null, name: existing?.name ?? c?.name ?? '测试街坊',
    preference: { fruitId, discovered: true, discoveredByVisitId: visitId },
    joined: { visitId, seq: state.seq, method: 'gift' },
    fulfillment: existing?.fulfillment ?? { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0 };
  state.customers.visits[visitId] = { id: visitId, customerId: id, status: 'ended', remainingMs: null,
    interaction: { kind: 'gift', fruitId, qty: 1, converted: true }, endReason: 'converted' };
  return state;
}

/** Current customer request UI precondition, retaining the same financial snapshots. */
export function withCustomerOffers(state: GameState, config = sampleConfig()): GameState {
  state = withOrderCustomer(state, config);
  const id = Object.values(state.customers.byId).find(c => c.joined !== null)!.id;
  for (const orderId of state.orders.offered) Object.assign(state.orders.byId[orderId]!, { sourceKind: 'customer', customerId: id });
  return state;
}

/** No order data is removed by the hidden-public policy. */
export function expectedMigratedOrders(orders: GameState['orders']): GameState['orders'] {
  return structuredClone(orders);
}

/** Structure-only projection of a validated historical contract, with all original order records.
 * Used only for the expected intermediate config chain, never as an actual decoder result.
 */
export function legacyPayloadBeforeCustomerPolicy(text: string, config: GameConfig): GameState {
  const env = JSON.parse(text);
  const projected = migratePayload(JSON.parse(env.payload), env.schemaVersion, SCHEMA_VERSION);
  if (!projected.ok) throw Error(projected.detail);
  const s = projected.value as GameState;
  const errors = [...stateShapeErrors(s, config), ...checkInvariants(s, config)];
  if (errors.length) throw Error(errors.join('; '));
  return s;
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

/**
 * 迁移链终点已含水果机迁移（#120）：组件实例补了路径／等级、水果机补了零余额账。对比更早一跳的原样保留时，
 * 去掉这两项再比（路径映射与零余额本身由 machine-migration-120 测试核对）。
 */
export function withoutMachineMigration<T extends Pick<GameState, 'inventory' | 'machine'>>(s: T): Pick<GameState, 'inventory' | 'machine'> {
  const items = Object.fromEntries(Object.entries(s.inventory.items).map(([id, it]) => [id, { ...it, upgrade: null }]));
  return { inventory: { ...s.inventory, items }, machine: { ...s.machine, credit: null } };
}

/** Deterministic unit-test precondition under real probabilities; never replaces weights or bypasses RTP. */
export function seedNextStop(state: GameState, config: GameConfig, cellId: string): GameState {
  const weights = currentModifiers(state, config).weights;
  const index = config.machine.cells.findIndex(c => c.id === cellId);
  if (index < 0) throw new Error(`Unknown test cell ${cellId}`);
  let rng = state.rng;
  for (let i = 0; i < 100_000; i++) {
    const draw = pickWeighted(rng, weights);
    if (draw.value === index) return { ...state, rng };
    rng = draw.rng;
  }
  throw new Error(`No deterministic seed found for ${cellId}`);
}
