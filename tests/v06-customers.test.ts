// v0.6 客户域：数据模型、配置、v2→v3／v3→v5 迁移与不变量（系统 §3、§8；NS §2.5）。
// 2a 的来访调度与偏好发现测试见 v06-visits.test.ts；本文件验证状态契约与配置边界。
import { describe, expect, it } from 'vitest';
import { bpRatio, checkInvariants, CONVERSION_RNG_LABEL, deriveRng, SCHEMA_VERSION, validateConfig, VISITOR_RNG_LABEL } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { Customer, GameState, Order, Visit } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { fnv1a32 } from '../src/persistence/checksum';
import { migratePayload } from '../src/persistence/migrations';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { legacyConfig, newState, rawSampleConfig, sampleConfig, SEED } from './helpers';
import { publicOrderDriver as driver } from './t4-helpers';

const config = sampleConfig();

function fresh(): GameState {
  return createInitialState({ sessionId: 'v06', seed: SEED, config, createdOn: '2026-10-21' });
}

/** 当前新档去掉 v2 以前不存在的字段后的 v2 形状，用于迁移往返。 */
function v2Payload(): Record<string, any> {
  const payload = JSON.parse(JSON.stringify(fresh())) as Record<string, any>;
  delete payload.customers;
  delete payload.counters.customer;
  delete payload.counters.visit;
  delete payload.timers.visitElapsedMs;
  payload.schemaVersion = 2;
  delete payload.firstRepair;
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
    expect(SCHEMA_VERSION).toBe(17);
    expect(s.customers).toMatchObject({ started: false, nextVisitAtMs: 0, byId: {}, visits: {}, activeVisitId: null });
    expect(s.customers.rng.visitor).toEqual(deriveRng(s.rng, VISITOR_RNG_LABEL));
    expect(s.customers.rng.conversion).toEqual(deriveRng(s.rng, CONVERSION_RNG_LABEL));
    expect(s.timers.visitElapsedMs).toBe(0);
    expect(s.counters).toMatchObject({ customer: 0, visit: 0 });
    expect(s.orders.offered).toHaveLength(config.orders.initialCount);
    for (const id of s.orders.offered) expect(s.orders.byId[id]).toMatchObject({ sourceKind: 'public', customerId: null });
    expect(checkInvariants(s, config)).toEqual([]);
  });

  it('feature 默认开启，但状态里不预置客户或来访', () => {
    expect(config.features.customerFlow).toBe(true);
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

  it('v1 样本经 v1→…→v8 链可加载（按样本旧配置），并保持原资产与 RNG', () => {
    const legacy = legacyConfig();
    const decoded = decodeEnvelope(JSON.stringify(fixtureV1), { config: legacy });
    expect(decoded).toMatchObject({ ok: true, migratedFrom: 1 });
    if (!decoded.ok) return;
    expect(decoded.state.schemaVersion).toBe(SCHEMA_VERSION);
    expect(decoded.state.customers).toMatchObject({ started: false, nextVisitAtMs: 0, byId: {}, visits: {}, activeVisitId: null });
    expect(decoded.state.customers.rng.visitor).toEqual(deriveRng(decoded.state.rng, VISITOR_RNG_LABEL));
    expect(decoded.state.customers.rng.conversion).toEqual(deriveRng(decoded.state.rng, CONVERSION_RNG_LABEL));
    expect(decoded.state.timers.visitElapsedMs).toBe(0);
    expect(decoded.state.counters).toMatchObject({ customer: 0, visit: 0 });
    expect(decoded.state.rng).toEqual((JSON.parse(fixtureV1.payload) as GameState).rng);
    expect(checkInvariants(decoded.state, legacy)).toEqual([]);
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

/** 当前新档改造成 v3 客户板：旧客户无候选身份，旧待接待来访尚未结束。 */
function v3Payload(): Record<string, any> {
  const payload = JSON.parse(JSON.stringify(fresh())) as Record<string, any>;
  payload.schemaVersion = 3;
  delete payload.firstRepair;
  delete payload.customers.started;
  delete payload.customers.rng;
  delete payload.customers.nextVisitAtMs;
  delete payload.timers.visitElapsedMs;
  payload.customers.byId = {
    cu_000001: {
      id: 'cu_000001',
      preference: { fruitId: 'apple', discovered: false, discoveredByVisitId: null },
      joined: null,
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    },
  };
  payload.customers.visits = {
    vs_000001: { id: 'vs_000001', customerId: 'cu_000001', status: 'waiting', remainingMs: 60_000, interaction: null, endReason: null },
    vs_000002: { id: 'vs_000002', customerId: 'cu_000001', status: 'ended', remainingMs: null, interaction: null, endReason: 'dismissed' },
  };
  payload.customers.activeVisitId = 'vs_000001';
  payload.counters.customer = 1;
  payload.counters.visit = 2;
  return payload;
}

describe('v3→v5 迁移（经 v4）', () => {
  it('补启动标记、派生访客／转化流与计时；旧客户补街坊身份，待接待来访不追认', () => {
    const v3 = v3Payload();
    const r = migratePayload(v3, 3, 5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.value as Record<string, any>;

    expect(after.schemaVersion).toBe(5);
    expect(after.rng).toEqual(v3.rng);
    expect(after.customers.started).toBe(false);
    expect(after.customers.nextVisitAtMs).toBe(0);
    expect(after.customers.rng.visitor).toEqual(deriveRng(v3.rng, VISITOR_RNG_LABEL));
    expect(after.customers.rng.conversion).toEqual(deriveRng(v3.rng, CONVERSION_RNG_LABEL));
    expect(after.customers.activeVisitId).toBeNull();
    expect(after.timers).toEqual({ ...v3.timers, visitElapsedMs: 0 });
    expect(after.counters).toEqual(v3.counters);
    expect(after.customers.byId.cu_000001).toEqual({
      ...v3.customers.byId.cu_000001,
      name: '街坊',
      candidateKey: null,
      cooldownUntilMs: 0,
    });
    expect(after.customers.visits.vs_000001).toEqual({
      ...v3.customers.visits.vs_000001,
      status: 'ended',
      remainingMs: null,
      endReason: 'dismissed',
    });
    expect(after.customers.visits.vs_000002).toEqual(v3.customers.visits.vs_000002);
    expect(checkInvariants({ ...after, firstRepair: { mode: 'legacy', version: 1, fromSchema: 3, fromConfigId: config.key, atSeq: 0 } } as GameState, config)).toEqual([]);
    // 迁移不改输入，也不消耗主 RNG。
    expect(v3.schemaVersion).toBe(3);
    expect('visitElapsedMs' in v3.timers).toBe(false);
  });

  it('客户板、计时或主 RNG 损坏时迁移失败', () => {
    const noCustomers = v3Payload();
    delete noCustomers.customers;
    expect(migratePayload(noCustomers, 3, 5)).toMatchObject({ ok: false });

    const badTimer = v3Payload();
    delete badTimer.timers;
    expect(migratePayload(badTimer, 3, 5)).toMatchObject({ ok: false });

    const badRng = v3Payload();
    badRng.rng = { algo: 'sfc32', s: [1, 2, 3] };
    expect(migratePayload(badRng, 3, 5)).toMatchObject({ ok: false });

    const badVisit = v3Payload();
    badVisit.customers.visits.vs_000001 = null;
    expect(migratePayload(badVisit, 3, 5)).toMatchObject({ ok: false });
  });
});

describe('v5 存档形状', () => {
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
    ['客户缺 name', (raw) => delete raw.customers.byId.cu_000001.name],
    ['客户板缺 started', (raw) => delete raw.customers.started],
    ['客户板缺访客流 RNG', (raw) => delete raw.customers.rng],
    ['访客流缺 visitor', (raw) => delete raw.customers.rng.visitor],
    ['转化流缺 conversion', (raw) => delete raw.customers.rng.conversion],
    ['客户缺候选键', (raw) => delete raw.customers.byId.cu_000001.candidateKey],
    ['计时缺 visitElapsedMs', (raw) => delete raw.timers.visitElapsedMs],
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
      candidates: [
        { key: 'lao_chen', name: '老陈', preferenceFruitId: 'apple' },
        { key: 'xiao_man', name: '小满', preferenceFruitId: 'orange' },
        // #103 第 1 项：梁叔偏好随四果规则由梨改为木瓜。
        { key: 'liang_shu', name: '梁叔', preferenceFruitId: 'papaya' },
        { key: 'wan_li', name: '万利', preferenceFruitId: 'watermelon' },
        { key: 'a_fen', name: '阿芬', preferenceFruitId: 'apple' },
        { key: 'a_qin', name: '阿琴', preferenceFruitId: 'orange' },
        { key: 'zhou_bo', name: '周伯', preferenceFruitId: 'apple' },
        { key: 'a_hai', name: '阿海', preferenceFruitId: 'watermelon' },
      ],
      firstVisitMs: { min: 60_000, max: 90_000 },
      repeatVisitMs: { min: 120_000, max: 180_000 },
      waitMs: 90_000,
      revisitCooldownMs: 300_000,
      conversion: {
        recommend: bpRatio(4000),
        purchase: bpRatio(6000),
        purchaseMatched: bpRatio(8000),
        gift: bpRatio(7000),
        giftMatched: bpRatio(8500),
      },
      attributionWeights: { public: 1, joined: 4, regular: 1 },
    });
    const source = config.provenance['customers.params'] ?? '';
    expect(source).toContain('项目默认候选');
    expect(source).toContain('[项目设定]');
    // #141 只确认了赠尝／购买概率；候选角色名单仍是项目默认，不借确认概率改成已确认名单。
    expect(source).not.toContain('[已确认] 候选');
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
    ['推荐概率为 0', (p) => (p.CUSTOMERS.recommend_bp = 0), 'params.CUSTOMERS.recommend_bp'],
    ['赠送概率超过 100%', (p) => (p.CUSTOMERS.gift_bp = 10001), 'params.CUSTOMERS.gift_bp'],
    ['匹配概率低于普通赠送', (p) => (p.CUSTOMERS.gift_matched_bp = 6000), 'params.CUSTOMERS.gift_matched_bp'],
    ['归属权重为 0', (p) => (p.CUSTOMERS.attribution_weights.joined = 0), 'params.CUSTOMERS.attribution_weights.joined'],
    ['候选为空', (p) => (p.CUSTOMERS.candidates = []), 'params.CUSTOMERS.candidates'],
    ['候选键重复', (p) => (p.CUSTOMERS.candidates[1].key = p.CUSTOMERS.candidates[0].key), 'params.CUSTOMERS.candidates[1].key'],
    ['候选名重复', (p) => (p.CUSTOMERS.candidates[1].name = p.CUSTOMERS.candidates[0].name), 'params.CUSTOMERS.candidates[1].name'],
    ['候选偏好水果不存在', (p) => (p.CUSTOMERS.candidates[0].preference_fruit_id = 'durian'), 'params.CUSTOMERS.candidates[0].preference_fruit_id'],
    ['候选键为空', (p) => (p.CUSTOMERS.candidates[0].key = ''), 'params.CUSTOMERS.candidates[0].key'],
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
      'joined 指向第二次成功转化',
      (s) => {
        s.customers.visits.vs_000004 = { ...s.customers.visits.vs_000002!, id: 'vs_000004' };
        s.counters.visit = 4;
        s.customers.byId.cu_000001!.joined = { visitId: 'vs_000004', seq: 5, method: 'gift' };
      },
      '首次成功转化',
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
    ['候选键不存在', (s) => (s.customers.byId.cu_000001!.candidateKey = 'nobody'), '不是配置中的候选'],
    [
      '同一候选对应两位客户',
      (s) => {
        s.customers.byId.cu_000002 = { ...s.customers.byId.cu_000001!, id: 'cu_000002' };
        s.counters.customer = 2;
      },
      'candidateKey 与另一客户重复',
    ],
    ['偏好与候选不一致', (s) => (s.customers.byId.cu_000001!.preference.fruitId = 'orange'), '与候选 lao_chen 的偏好不一致'],
    ['客户名为空', (s) => (s.customers.byId.cu_000001!.name = ''), 'name 不能为空'],
    ['再访冷却超过上限', (s) => (s.customers.byId.cu_000001!.cooldownUntilMs = config.customers.revisitCooldownMs + 1), '超过再访冷却上限'],
    ['访客流 RNG 无效', (s) => (s.customers.rng.visitor = { algo: 'x', s: [1, 2, 3, 4] } as never), 'customers.rng.visitor 状态无效'],
    [
      '转化流 RNG 无效',
      (s) => (s.customers.rng.conversion = { algo: 'x', s: [1, 2, 3, 4] } as never),
      'customers.rng.conversion 状态无效',
    ],
    [
      '流程未启动却有待接待来访',
      (s) => {
        s.customers.started = false;
        s.customers.nextVisitAtMs = 0;
      },
      '客户流程未启动却有待接待来访',
    ],
    [
      '流程已启动却未安排下次来访',
      (s) => {
        s.customers.visits.vs_000003 = { ...s.customers.visits.vs_000003!, status: 'ended', remainingMs: null, endReason: 'dismissed' };
        s.customers.activeVisitId = null;
        s.customers.nextVisitAtMs = 0;
      },
      '客户流程已启动却没有安排下次来访',
    ],
    [
      '有待接待来访却安排下次来访',
      (s) => (s.customers.nextVisitAtMs = 1_000),
      '有待接待来访时不应安排下次来访',
    ],
    [
      '流程未启动却安排下次来访',
      (s) => {
        s.customers.visits.vs_000003 = { ...s.customers.visits.vs_000003!, status: 'ended', remainingMs: null, endReason: 'dismissed' };
        s.customers.activeVisitId = null;
        s.customers.started = false;
        s.customers.nextVisitAtMs = 1_000;
      },
      '客户流程未启动却安排了下次来访',
    ],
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
      d.fundAndSpin();
      d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
      d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
      d.advance(1_000);
      return d.s();
    };
    const off = run({ ...config, features: { ...config.features, customerFlow: false } });
    const on = run(config);
    expect(on).toEqual(off);
    expect(on.customers).toEqual(off.customers);
    expect(on.customers).toMatchObject({ started: false, byId: {}, visits: {}, activeVisitId: null });
  });
});

/** 一个各客户实体都有内容且互相一致的虚构状态。 */
function customerState(): GameState {
  const s = newState();
  s.seq = 5;
  const customer: Customer = {
    id: 'cu_000001',
    candidateKey: 'lao_chen',
    name: '老陈',
    preference: { fruitId: 'apple', discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000002', seq: 4, method: 'gift' },
    fulfillment: { deliveredOrders: 1, firstDeliveredOrderId: 'or_000005', lastDeliveredOrderId: 'or_000005' },
    cooldownUntilMs: 0,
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
  s.customers = {
    started: true,
    rng: {
      visitor: deriveRng(s.rng, VISITOR_RNG_LABEL),
      conversion: deriveRng(s.rng, CONVERSION_RNG_LABEL),
    },
    nextVisitAtMs: 0,
    byId: { cu_000001: customer },
    visits,
    activeVisitId: 'vs_000003',
  };
  s.timers = { ...s.timers, visitElapsedMs: 0 };
  s.orders = { ...s.orders, history: ['or_000005'], byId: { ...s.orders.byId, or_000005: order } };
  s.counters = { ...s.counters, customer: 1, visit: 3, order: 5 };
  return s;
}
