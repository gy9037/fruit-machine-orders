// #103 测试共用：旧配置 m1@m1-economy-1 下的合法虚构前置档（真实命令＋固定落点），降为旧程序 v5／v3 存档格式。
// 客户人物与来访记录为构造数据（固定种子无法指定来访者），但都须通过旧配置结构与不变量校验。
import { expect } from 'vitest';
import { createStore } from '../src/app/store';
import type { Store } from '../src/app/store';
import { checkInvariants } from '../src/domain';
import type { Command, GameConfig, GameState, Order } from '../src/domain';
import { buildEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { forceStop, legacyConfig, historicalInitialState as createInitialState } from './helpers';

// This driver recreates the pre-#255 program, whose public source was enabled.
export const legacy: GameConfig = legacyConfig(); legacy.features.publicOrders = true;
export const FOUR = ['apple', 'orange', 'papaya', 'watermelon'];
export const RETIRED = ['pear', 'grape', 'peach', 'dragonfruit'];

export type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

export interface Built {
  state: GameState;
  /** 旧程序 v5 存档文本（configId = m1@m1-economy-1）。 */
  text: string;
  retiredActive: Order;
  smallActive: Order;
}

export function legacyDriver(seed: readonly [number, number, number, number], initial?: GameState) {
  let cfg = legacy;
  let store: Store = createStore({ initial: initial ?? createInitialState({ sessionId: 'legacy-103', seed, config: legacy, createdOn: '2026-10-20' }), config: cfg, assertInvariants: true });
  const d = {
    s: (): GameState => store.getState(),
    send(body: Body): void {
      const r = store.dispatch({ ...body, meta: store.nextMeta()! } as Command);
      if (!r.ok) throw new Error(`${body.type} 被拒：${r.reason}`);
    },
    /** 换入构造后的合法状态（如补客户记录），继续用真实命令推进。 */
    replace(state: GameState): void {
      expect(checkInvariants(state, legacy)).toEqual([]);
      store = createStore({ initial: state, config: cfg, assertInvariants: true });
    },
    force(cellId: string): void {
      cfg = forceStop(legacy, cellId);
      store = createStore({ initial: store.getState(), config: cfg, assertInvariants: true });
    },
    spin(symbol: string, cellId: string, complete = true, amount = 1): void {
      d.force(cellId);
      d.send({ type: 'ClearBets' });
      d.send({ type: 'SetBet', symbolId: symbol, amount });
      d.send({ type: 'StartSpin' });
      if (complete) d.send({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    },
    /** 真实 Tick 推进有效经营时间（每次 ≤ 1000ms）。 */
    tick(ms: number): void {
      for (let left = ms; left > 0; left -= 1000) d.send({ type: 'Tick', deltaMs: Math.min(1000, left), online: true });
    },
  };
  return d;
}

export const needsRetired = (o: Order): boolean => o.demands.some((x) => x.kind === 'fruit' && RETIRED.includes(x.fruitId));

/** 旧程序格式：v5、无 fruitRuleMigration 字段。 */
export function asV5Text(state: GameState, seq = 7): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 5;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.flags.fruitRuleMigration;
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq, savedAt: 1, gameVersion: 'legacy', writer: { writerId: 'old-tab', writerGeneration: 3 } }));
}

/** 更旧的 v3 格式：无候选身份、无来访调度与转化流（v3→v4 会补“街坊”、candidateKey:null）。 */
export function asV3Text(state: GameState, seq = 7): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 3;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.flags.fruitRuleMigration;
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  delete raw.customers.started;
  delete raw.customers.rng;
  delete raw.customers.nextVisitAtMs;
  delete raw.timers.visitElapsedMs;
  for (const c of Object.values(raw.customers.byId) as Array<Record<string, unknown>>) {
    delete c.name;
    delete c.candidateKey;
    delete c.cooldownUntilMs;
  }
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq, savedAt: 1, gameVersion: 'legacy-v3', writer: { writerId: 'old-tab', writerGeneration: 2 } }));
}

/** 构造客户：梁叔（梨偏好，按需已发现／入群，历史赠送梨）与阿芬（苹果，未发现）。 */
export function withCustomers(state: GameState, liangDiscovered: boolean): GameState {
  const visits = {
    vs_000001: { id: 'vs_000001', customerId: 'cu_000001', status: 'ended' as const, remainingMs: null, interaction: { kind: 'gift' as const, fruitId: 'pear', qty: 1, converted: true }, endReason: 'converted' as const },
    vs_000002: { id: 'vs_000002', customerId: 'cu_000002', status: 'ended' as const, remainingMs: null, interaction: null, endReason: 'dismissed' as const },
  };
  const empty = { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null };
  return {
    ...state,
    customers: {
      ...state.customers,
      byId: {
        cu_000001: {
          id: 'cu_000001',
          candidateKey: 'liang_shu',
          name: '梁叔',
          preference: { fruitId: 'pear', discovered: liangDiscovered, discoveredByVisitId: liangDiscovered ? 'vs_000001' : null },
          joined: { visitId: 'vs_000001', seq: state.seq, method: 'gift' },
          fulfillment: empty,
          cooldownUntilMs: 0,
        },
        cu_000002: {
          id: 'cu_000002',
          candidateKey: 'a_fen',
          name: '阿芬',
          preference: { fruitId: 'apple', discovered: false, discoveredByVisitId: null },
          joined: null,
          fulfillment: empty,
          cooldownUntilMs: 0,
        },
      },
      visits,
    },
    counters: { ...state.counters, customer: 2, visit: 2 },
  };
}

/** 固定种子中找首批待接含小单与退役水果单的一组（确定性搜索，不改 RNG 实现）。 */
export function legacySeed(): [number, number, number, number] {
  for (let i = 1; i < 200; i++) {
    const s = createInitialState({ sessionId: 'probe', seed: [i, 103, 7, 9], config: legacy });
    const offered = s.orders.offered.map((id) => s.orders.byId[id]!);
    if (offered.some((o) => o.templateId === 'small') && offered.some(needsRetired)) return [i, 103, 7, 9];
  }
  throw new Error('未找到合适种子');
}

export function buildLegacy({ liangDiscovered = true, pending = true } = {}): Built {
  const d = legacyDriver(legacySeed());
  d.spin('bell', 'bell_1'); // 梨 2＋0.40
  d.spin('star', 'star_1'); // 葡萄 1＋0.75
  d.spin('apple', 'apple_1'); // 苹果 20
  const offered = d.s().orders.offered.map((id) => d.s().orders.byId[id]!);
  const small = offered.find((o) => o.templateId === 'small')!;
  const retired = offered.find(needsRetired)!;
  d.send({ type: 'AcceptOrder', orderId: small.id });
  d.send({ type: 'AcceptOrder', orderId: retired.id });
  if (pending) d.spin('seven', 'seven_1', false); // 迁移前已定：桃 1＋0.40，尚未入库
  const state = withCustomers(d.s(), liangDiscovered);
  expect(checkInvariants(state, legacy)).toEqual([]);
  return { state, text: asV5Text(state), retiredActive: state.orders.byId[retired.id]!, smallActive: state.orders.byId[small.id]! };
}

/** 受影响旧档：梁叔记录失去候选身份（v3 迁入的“街坊”），已入群、已了解偏好为梨。 */
export function affectedLegacyState(): GameState {
  const s = buildLegacy().state;
  const c = s.customers.byId.cu_000001!;
  const state = { ...s, customers: { ...s.customers, byId: { ...s.customers.byId, cu_000001: { ...c, candidateKey: null, name: '街坊' } } } };
  expect(checkInvariants(state, legacy)).toEqual([]);
  return state;
}

export function seededStorage(text: string, slotB?: string): MemoryStorage {
  const storage = new MemoryStorage();
  storage.put(SAVE_KEYS.slotA, text);
  if (slotB !== undefined) storage.put(SAVE_KEYS.slotB, slotB);
  storage.put(SAVE_KEYS.head, JSON.stringify({ slot: slotB === undefined ? 'A' : 'B', seq: 7 }));
  return storage;
}

/** 两槽与备份键的逐键快照，用于证明“未改动”。 */
export function snapshot(storage: MemoryStorage): Record<string, string | null> {
  return Object.fromEntries(storage.keys().sort().map((k) => [k, storage.peek(k)]));
}
