// v0.6 客户域第一阶段：数据模型、配置、v2→v3 迁移与不变量（系统 §3、§8；NS §2.5）。
// 本阶段不实现来访调度、转化命令或订单归属，只验证状态契约与配置边界。
import { describe, expect, it } from 'vitest';
import { bpRatio, checkInvariants, createInitialState, SCHEMA_VERSION, validateConfig } from '../src/domain';
import type { Customer, GameState, Order, Visit } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { fnv1a32 } from '../src/persistence/checksum';
import { migratePayload } from '../src/persistence/migrations';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { newState, rawSampleConfig, sampleConfig, SEED } from './helpers';
import { driver } from './t4-helpers';

const config = sampleConfig();

function fresh(): GameState {
  return createInitialState({ sessionId: 'v06', seed: SEED, config, createdOn: '2026-10-21' });
}

/** 当前新档去掉 v3 新增字段后的 v2 形状，用于迁移往返。 */
function v2Payload(): Record<string, any> {
  const payload = JSON.parse(JSON.stringify(fresh())) as Record<string, any>;
  delete payload.customers;
  delete payload.counters.customer;
  delete payload.counters.visit;
  payload.schemaVersion = 2;
  for (const order of Object.values(payload.orders.byId) as Array<Record<string, unknown>>) {
    delete order.sourceKind;
    delete order.customerId;
  }
  return payload;
}

const PRESERVED_KEYS = [
  'sessionId',
  'configId',
  'rng',
  'seq',
  'lastCommandSeq',
  'wallet',
  'inventory',
  'machine',
  'timers',
  'ledgerOpeningCash',
  'ledger',
  'processedCommands',
  'stats',
] as const;

describe('新档客户空板', () => {
  it('客户板为空、计数器归零、现有补单全部是公开单', () => {
    const s = fresh();
    expect(SCHEMA_VERSION).toBe(3);
    expect(s.customers).toEqual({ byId: {}, visits: {}, activeVisitId: null });
    expect(s.counters).toMatchObject({ customer: 0, visit: 0 });
    expect(s.orders.offered).toHaveLength(config.orders.initialCount);
    for (const id of s.orders.offered) expect(s.orders.byId[id]).toMatchObject({ sourceKind: 'public', customerId: null });
    expect(checkInvariants(s, config)).toEqual([]);
  });

  it('feature 默认关闭，状态里不预置客户或来访', () => {
    expect(config.features.customerFlow).toBe(false);
    const s = fresh();
    expect(Object.keys(s.customers.byId)).toEqual([]);
    expect(Object.keys(s.customers.visits)).toEqual([]);
  });
});

describe('v2→v3 迁移', () => {
  it('只补客户空板、计数器与订单来源，其他字段逐项保持', () => {
    const v2 = v2Payload();
    const r = migratePayload(v2, 2, 3);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.value as Record<string, any>;

    expect(after.schemaVersion).toBe(3);
    expect(after.customers).toEqual({ byId: {}, visits: {}, activeVisitId: null });
    expect(after.counters).toEqual({ ...v2.counters, customer: 0, visit: 0 });
    for (const key of PRESERVED_KEYS) expect(after[key]).toEqual(v2[key]);
    expect(Object.keys(after.orders.byId)).toEqual(Object.keys(v2.orders.byId));
    for (const [id, order] of Object.entries(v2.orders.byId as Record<string, object>)) {
      expect(after.orders.byId[id]).toEqual({ ...order, sourceKind: 'public', customerId: null });
    }
    // 迁移不改输入。
    expect(v2.schemaVersion).toBe(2);
    expect('customers' in v2).toBe(false);
  });

  it('v1 样本经 v1→v2→v3 链可加载，并保持原资产与 RNG', () => {
    const decoded = decodeEnvelope(JSON.stringify(fixtureV1), { config });
    expect(decoded).toMatchObject({ ok: true, migratedFrom: 1 });
    if (!decoded.ok) return;
    expect(decoded.state.schemaVersion).toBe(3);
    expect(decoded.state.customers).toEqual({ byId: {}, visits: {}, activeVisitId: null });
    expect(decoded.state.counters).toMatchObject({ customer: 0, visit: 0 });
    expect(decoded.state.rng).toEqual((JSON.parse(fixtureV1.payload) as GameState).rng);
    expect(checkInvariants(decoded.state, config)).toEqual([]);
  });

  it('客户板或订单表损坏时迁移失败，不生成半个 v3 状态', () => {
    const noOrders = v2Payload();
    delete noOrders.orders;
    expect(migratePayload(noOrders, 2, 3)).toMatchObject({ ok: false });

    const badOrder = v2Payload();
    badOrder.orders.byId.or_000001 = null;
    expect(migratePayload(badOrder, 2, 3)).toMatchObject({ ok: false });

    const noCounters = v2Payload();
    delete noCounters.counters;
    expect(migratePayload(noCounters, 2, 3)).toMatchObject({ ok: false });
  });
});

describe('v3 存档形状', () => {
  it('含客户与来访的状态可无损保存、加载并通过不变量', () => {
    const state = customerState();
    const env = buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'w', writerGeneration: 1 } });
    const decoded = decodeEnvelope(JSON.stringify(env), { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state).toEqual(state);
    expect(checkInvariants(decoded.state, config)).toEqual([]);
  });

  it.each<[string, (raw: Record<string, any>) => void]>([
    ['缺 customers', (raw) => delete raw.customers],
    ['客户缺 joined', (raw) => delete raw.customers.byId.cu_000001.joined],
    ['来访状态非法', (raw) => (raw.customers.visits.vs_000003.status = 'arrived')],
    ['订单缺来源字段', (raw) => delete raw.orders.byId.or_000005.sourceKind],
    ['客户多出未知字段', (raw) => (raw.customers.byId.cu_000001.nickname = '阿陈')],
  ])('拒绝损坏的新字段：%s', (_name, mutate) => {
    const state = customerState();
    const env = buildEnvelope(state, { seq: 1, savedAt: 1, gameVersion: 'test', writer: { writerId: 'w', writerGeneration: 1 } });
    const raw = JSON.parse(env.payload) as Record<string, any>;
    mutate(raw);
    env.payload = JSON.stringify(raw);
    env.checksum = fnv1a32(env.payload);
    expect(decodeEnvelope(JSON.stringify(env), { config })).toMatchObject({ ok: false, failure: 'shape' });
  });
});

describe('客户配置（NS §2.5 项目默认候选）', () => {
  it('按候选值适配，来源标为项目默认候选而非已确认', () => {
    expect(config.customers).toEqual({
      capacity: 8,
      firstVisitMs: { min: 60_000, max: 90_000 },
      repeatVisitMs: { min: 120_000, max: 180_000 },
      waitMs: 90_000,
      revisitCooldownMs: 300_000,
      conversion: { recommend: bpRatio(4000), gift: bpRatio(7000), giftMatched: bpRatio(8500) },
      attributionWeights: { public: 1, joined: 4, regular: 1 },
    });
    const source = config.provenance['customers.params'] ?? '';
    expect(source).toContain('项目默认候选');
    expect(source).toContain('[项目设定]');
    expect(source).not.toContain('[已确认]');
  });

  function errorsAfter(mutate: (p: Record<string, any>) => void): string[] {
    const raw = rawSampleConfig();
    mutate(raw.params as Record<string, any>);
    const r = validateConfig(raw);
    return r.ok ? [] : r.errors;
  }

  it.each<[string, (p: Record<string, any>) => void, string]>([
    ['容量为 0', (p) => (p.CUSTOMERS.capacity = 0), 'params.CUSTOMERS.capacity'],
    ['容量为小数', (p) => (p.CUSTOMERS.capacity = 8.5), 'params.CUSTOMERS.capacity'],
    ['首次区间倒置', (p) => (p.CUSTOMERS.first_visit_seconds = [90, 60]), 'params.CUSTOMERS.first_visit_seconds'],
    ['后续区间为 0', (p) => (p.CUSTOMERS.repeat_visit_seconds = [0, 180]), 'params.CUSTOMERS.repeat_visit_seconds'],
    ['等候为 0', (p) => (p.CUSTOMERS.wait_seconds = 0), 'params.CUSTOMERS.wait_seconds'],
    ['再访冷却为 0', (p) => (p.CUSTOMERS.revisit_cooldown_seconds = 0), 'params.CUSTOMERS.revisit_cooldown_seconds'],
    ['推介概率为 0', (p) => (p.CUSTOMERS.recommend_bp = 0), 'params.CUSTOMERS.recommend_bp'],
    ['赠送概率超过 100%', (p) => (p.CUSTOMERS.gift_bp = 10001), 'params.CUSTOMERS.gift_bp'],
    ['匹配概率低于普通赠送', (p) => (p.CUSTOMERS.gift_matched_bp = 6000), 'params.CUSTOMERS.gift_matched_bp'],
    ['归属权重为 0', (p) => (p.CUSTOMERS.attribution_weights.joined = 0), 'params.CUSTOMERS.attribution_weights.joined'],
    ['缺客户参数来源', (p) => delete p.CUSTOMERS.source, 'params.CUSTOMERS.source'],
    ['来源缺标签', (p) => (p.CUSTOMERS.source = '项目默认候选'), 'provenance.customers.params'],
  ])('拒绝：%s', (_name, mutate, path) => {
    const errors = errorsAfter(mutate);
    expect(errors.some((e) => e.startsWith(path) || e.includes(path)), errors.join('\n')).toBe(true);
  });
});

describe('客户不变量', () => {
  it('合法客户板：偏好发现、入群证据、待接待来访与客户履约摘要一致', () => {
    expect(checkInvariants(customerState(), config)).toEqual([]);
  });

  it.each<[string, (s: GameState) => void, string]>([
    ['客户 id 与键不一致', (s) => (s.customers.byId.cu_000001!.id = 'cu_999'), 'id 与键不一致'],
    ['来访引用不存在的客户', (s) => (s.customers.visits.vs_000003!.customerId = 'cu_999'), '引用了不存在的客户'],
    [
      '同时存在两个待接待来访',
      (s) => {
        s.customers.visits.vs_000004 = { ...s.customers.visits.vs_000003!, id: 'vs_000004', customerId: 'cu_000001' };
        s.counters.visit = 4;
      },
      '多个待接待来访',
    ],
    ['activeVisitId 指向已结束来访', (s) => (s.customers.activeVisitId = 'vs_000002'), '不是待接待来访'],
    [
      '偏好已发现但缺证据',
      (s) => (s.customers.byId.cu_000001!.preference.discoveredByVisitId = null),
      '发现状态与发现来访不一致',
    ],
    [
      '偏好证据引用不存在的来访',
      (s) => (s.customers.byId.cu_000001!.preference.discoveredByVisitId = 'vs_999'),
      '引用了不存在的来访',
    ],
    ['入群证据指向未转化来访', (s) => (s.customers.byId.cu_000001!.joined!.visitId = 'vs_000001'), '未以转化结束'],
    [
      '转化来访缺少入群证据',
      (s) => {
        s.customers.byId.cu_000001!.joined = null;
        s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null };
        s.orders.history = [];
        delete s.orders.byId.or_000005;
        s.counters.order = 4;
      },
      '转化来访缺少该客户的入群证据',
    ],
    [
      '客户单引用未入群客户',
      (s) => {
        s.customers.byId.cu_000001!.joined = null;
        s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null };
      },
      '引用了未入群客户',
    ],
    [
      '公开单引用客户',
      (s) => {
        s.orders.byId.or_000001!.customerId = 'cu_000001';
      },
      '公开单不得引用客户',
    ],
    [
      '客户单缺客户引用',
      (s) => {
        s.orders.byId.or_000001!.sourceKind = 'customer';
      },
      '客户单必须引用客户',
    ],
    [
      '履约摘要无交付却记录订单',
      (s) => (s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 0, firstDeliveredOrderId: 'or_000005', lastDeliveredOrderId: 'or_000005' }),
      '无交付却记录',
    ],
    [
      '履约摘要引用非本客户订单',
      (s) => {
        s.orders.byId.or_000005!.sourceKind = 'public';
        s.orders.byId.or_000005!.customerId = null;
      },
      '不属于该客户',
    ],
    [
      '履约摘要引用从未生成的订单',
      (s) =>
        (s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 1, firstDeliveredOrderId: 'or_999999', lastDeliveredOrderId: 'or_999999' }),
      '从未生成',
    ],
    [
      '履约摘要少于现存交付',
      (s) =>
        (s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }),
      '少于现存',
    ],
    [
      '履约摘要超过已生成订单总数',
      (s) =>
        (s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 999, firstDeliveredOrderId: 'or_000005', lastDeliveredOrderId: 'or_000005' }),
      '超过已生成订单总数',
    ],
    [
      '摘要首末指向缺失单但现存另一交付单',
      (s) => {
        s.counters.order = 6;
        s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 1, firstDeliveredOrderId: 'or_000006', lastDeliveredOrderId: 'or_000006' };
      },
      '少于可核对交付订单数',
    ],
    [
      '一次交付首末订单不同',
      (s) =>
        (s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 1, firstDeliveredOrderId: 'or_000005', lastDeliveredOrderId: 'or_000004' }),
      '首／末订单不同',
    ],
    [
      '多次交付首末订单相同',
      (s) =>
        (s.customers.byId.cu_000001!.fulfillment = { deliveredOrders: 2, firstDeliveredOrderId: 'or_000005', lastDeliveredOrderId: 'or_000005' }),
      '首／末订单相同',
    ],
    [
      '等候时间超过配置上限',
      (s) => (s.customers.visits.vs_000003!.remainingMs = config.customers.waitMs + 1),
      '超过配置等候上限',
    ],
    [
      '转化结束却没有互动记录',
      (s) => (s.customers.visits.vs_000002!.interaction = null),
      '互动结束却没有结算记录',
    ],
    [
      '离店却记录未结算互动',
      (s) => (s.customers.visits.vs_000001!.interaction = { kind: 'recommend', converted: false }),
      '未结算互动却记录',
    ],
    ['偏好水果不在配置', (s) => (s.customers.byId.cu_000001!.preference.fruitId = 'durian'), '不是配置中的水果'],
    [
      '来访序号超过计数器',
      (s) => (s.counters.visit = 2),
      '序号超过 counters.visit',
    ],
  ])('%s', (_name, mutate, expected) => {
    const s = customerState();
    mutate(s);
    const violations = checkInvariants(s, config);
    expect(violations.some((msg) => msg.includes(expected)), violations.join('\n')).toBe(true);
  });

  it('已入群客户数超过容量时报告', () => {
    const tight = { ...config, customers: { ...config.customers, capacity: 0 } };
    expect(checkInvariants(customerState(), tight).some((msg) => msg.includes('超过容量'))).toBe(true);
  });

  it('feature 关闭时订单来源仍必须与 customerId 一致', () => {
    const s = customerState();
    s.orders.byId.or_000005!.customerId = null;
    expect(checkInvariants(s, config).some((msg) => msg.includes('客户单必须引用客户'))).toBe(true);
  });

  it('裁剪后的履约摘要仍可加载：缺失订单序号在 counters 内且摘要自洽', () => {
    const s = customerState();
    delete s.orders.byId.or_000005;
    s.orders.history = [];
    s.customers.byId.cu_000001!.fulfillment = {
      deliveredOrders: 1,
      firstDeliveredOrderId: 'or_000005',
      lastDeliveredOrderId: 'or_000005',
    };
    expect(checkInvariants(s, config)).toEqual([]);
  });

  it('拒绝非规范客户/来访 ID 与非法 sourceKind', () => {
    const s = customerState();
    const customer = s.customers.byId.cu_000001!;
    delete s.customers.byId.cu_000001;
    s.customers.byId.cu_1 = { ...customer, id: 'cu_1' };
    s.customers.visits.vs_1 = { ...s.customers.visits.vs_000001!, id: 'vs_1' };
    s.orders.byId.or_000001!.sourceKind = 'mystery' as never;
    const violations = checkInvariants(s, config);
    expect(violations.some((msg) => msg.includes('cu_000000'))).toBe(true);
    expect(violations.some((msg) => msg.includes('vs_000000'))).toBe(true);
    expect(violations.some((msg) => msg.includes('sourceKind 非法'))).toBe(true);
  });
});

describe('R5 不回归', () => {
  it('customerFlow 开关不改变同一命令序列的状态', () => {
    const run = (cfg: typeof config): GameState => {
      const d = driver(cfg);
      d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
      d.ok({ type: 'StartSpin' });
      d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
      d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
      d.advance(1_000);
      return d.s();
    };
    const off = run(config);
    const on = run({ ...config, features: { ...config.features, customerFlow: true } });
    expect(on).toEqual(off);
    expect(on.customers).toEqual({ byId: {}, visits: {}, activeVisitId: null });
  });
});

/** 一个各客户实体都有内容且互相一致的虚构状态。 */
function customerState(): GameState {
  const s = newState();
  s.seq = 5;
  const customer: Customer = {
    id: 'cu_000001',
    preference: { fruitId: 'apple', discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000002', seq: 4, method: 'gift' },
    fulfillment: { deliveredOrders: 1, firstDeliveredOrderId: 'or_000005', lastDeliveredOrderId: 'or_000005' },
  };
  const visits: Record<string, Visit> = {
    vs_000001: { id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null, interaction: null, endReason: 'dismissed' },
    vs_000002: {
      id: 'vs_000002',
      customerId: 'cu_000001',
      status: 'ended',
      remainingMs: null,
      interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true },
      endReason: 'converted',
    },
    vs_000003: { id: 'vs_000003', customerId: 'cu_000001', status: 'waiting', remainingMs: 60_000, interaction: null, endReason: null },
  };
  const order: Order = {
    id: 'or_000005',
    templateId: 'small',
    status: 'delivered',
    sourceKind: 'customer',
    customerId: 'cu_000001',
    demands: [{ kind: 'fruit', fruitId: 'apple', qty: 24 }],
    reward: 1400,
    penalty: 200,
    durationMs: 180_000,
    remainingMs: null,
    frozenAmount: 0,
  };
  s.customers = { byId: { cu_000001: customer }, visits, activeVisitId: 'vs_000003' };
  s.orders = { ...s.orders, history: ['or_000005'], byId: { ...s.orders.byId, or_000005: order } };
  s.counters = { ...s.counters, customer: 1, visit: 3, order: 5 };
  return s;
}
