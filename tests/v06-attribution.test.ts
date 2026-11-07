// v0.6 2c-1：订单归属生成（系统 §3.3；NS §2.5）。
// 只测试“模板已抽出后决定公开／已入群客户”：权重、兼容、锁定、供给不变量、flag 与刷新；
// 不测试熟客权重 1／5 熟客阶段、专属订单池、手机社群 UI、好感／口碑／议价。
import { describe, expect, it } from 'vitest';
import { historicalInitialState as createInitialState } from './helpers';
import {
  checkInvariants,
  offerOrders,
} from '../src/domain';
import type { Customer, DomainEvent, GameConfig, GameState, Order, Visit } from '../src/domain';
import { driver, publicOrderDriver } from './t4-helpers';
import { newState, sampleConfig, SEED } from './helpers';

const base = sampleConfig();

function pad(n: number): string {
  return String(n).padStart(6, '0');
}

interface ConfigOptions {
  template?: string;
  poolCap?: number;
  initialCount?: number;
  customerFlow?: boolean;
  weights?: GameConfig['customers']['attributionWeights'];
}

/** 默认关闭初始补单，便于单独核对待生成订单；只改配置副本，不动 RNG 实现。 */
function configFor(opts: ConfigOptions = {}): GameConfig {
  const config = structuredClone(base);
  config.orders.poolCap = opts.poolCap ?? 64;
  config.orders.initialCount = opts.initialCount ?? 0;
  config.features.customerFlow = opts.customerFlow ?? true;
  if (opts.weights !== undefined) config.customers.attributionWeights = opts.weights;
  if (opts.template !== undefined) {
    if (!config.orders.templates.some((template) => template.id === opts.template)) {
      throw new Error(`未知模板 ${opts.template}`);
    }
    for (const template of config.orders.templates) template.weight = template.id === opts.template ? 1 : 0;
  }
  return config;
}

interface CustomerSpec {
  /** 配置候选键；空表示旧档风格的“街坊”，不参与候选校验。 */
  candidateKey?: string | undefined;
  fruitId: string;
  joined: boolean;
  /** 默认已入群即已发现偏好；可显式设为 false 验证未发现偏好不参与归属。 */
  discovered?: boolean;
}

/** 在空客户板上建立稳定客户与入群证据；有 joined 时补一条成功转化来访。 */
function withCustomers(state: GameState, specs: CustomerSpec[]): GameState {
  const byId: Record<string, Customer> = { ...state.customers.byId };
  const visits: Record<string, Visit> = { ...state.customers.visits };
  let customerSerial = state.counters.customer;
  let visitSerial = state.counters.visit;

  for (const spec of specs) {
    customerSerial += 1;
    const customerId = `cu_${pad(customerSerial)}`;
    const discovered = spec.discovered ?? spec.joined;
    let visitId: string | null = null;
    if (spec.joined || discovered) {
      visitSerial += 1;
      visitId = `vs_${pad(visitSerial)}`;
      visits[visitId] = spec.joined
        ? {
            id: visitId,
            customerId,
            status: 'ended',
            remainingMs: null,
            interaction: { kind: 'gift', fruitId: spec.fruitId, qty: 1, converted: true },
            endReason: 'converted',
          }
        : {
            id: visitId,
            customerId,
            status: 'ended',
            remainingMs: null,
            interaction: null,
            endReason: 'dismissed',
          };
    }
    const candidate = spec.candidateKey === undefined
      ? undefined
      : base.customers.candidates.find((item) => item.key === spec.candidateKey);
    byId[customerId] = {
      id: customerId,
      candidateKey: candidate?.key ?? null,
      name: candidate?.name ?? '街坊',
      preference: { fruitId: spec.fruitId, discovered, discoveredByVisitId: discovered ? visitId : null },
      joined: spec.joined ? { visitId: visitId!, seq: Math.max(1, state.seq), method: 'gift' } : null,
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
  }

  return {
    ...state,
    seq: Math.max(state.seq, visitSerial > 0 ? 1 : 0),
    customers: {
      ...state.customers,
      started: true,
      nextVisitAtMs: Math.max(state.customers.nextVisitAtMs, state.timers.visitElapsedMs + 600_000),
      byId,
      visits,
    },
    counters: { ...state.counters, customer: customerSerial, visit: visitSerial },
  };
}

function blankState(config: GameConfig, specs: CustomerSpec[] = []): GameState {
  const state = createInitialState({ sessionId: 'v06-attribution', seed: SEED, config, createdOn: '2026-10-21' });
  return withCustomers(state, specs);
}

function generate(state: GameState, config: GameConfig, count: number): { state: GameState; orders: Order[]; events: DomainEvent[] } {
  const made = offerOrders(state, config, count, state.seq + 1);
  return { state: made.state, orders: made.state.orders.offered.map((id) => made.state.orders.byId[id]!), events: made.events };
}

const attributionEvents = (events: readonly DomainEvent[]): Array<Extract<DomainEvent, { type: 'CustomerOrderAttributed' }>> =>
  events.filter((event): event is Extract<DomainEvent, { type: 'CustomerOrderAttributed' }> => event.type === 'CustomerOrderAttributed');

describe('模板兼容与来源', () => {
  it.each([
    ['small', 'apple', 'lao_chen'],
    ['medium', 'watermelon', 'wan_li'],
    // #103：大单改为四果，梁叔偏好改为木瓜后可归属中单与大单。
    ['large', 'papaya', 'liang_shu'],
    ['medium', 'papaya', 'liang_shu'],
  ] as const)('%s 模板只归属需求包含偏好的已入群客户', (templateId, fruitId, candidateKey) => {
    const config = configFor({ template: templateId, poolCap: 100 });
    const state = blankState(config, [{ candidateKey, fruitId, joined: true }]);
    const made = generate(state, config, 100);

    expect(made.orders).toHaveLength(100);
    const customerOrders = made.orders.filter((order) => order.sourceKind === 'customer');
    expect(customerOrders.length).toBeGreaterThan(0);
    expect(made.orders.some((order) => order.sourceKind === 'public')).toBe(false);
    for (const order of customerOrders) {
      expect(order.customerId).toBe('cu_000001');
      expect(order.demands.some((demand) => demand.kind === 'fruit' && demand.fruitId === fruitId)).toBe(true);
    }
    for (const order of made.orders.filter((item) => item.sourceKind === 'public')) expect(order.customerId).toBeNull();

    // 每个客户单只发一次归属事件，且紧跟同单的 OrderOffered；公开单不发。
    const attributed = attributionEvents(made.events);
    expect(attributed).toHaveLength(customerOrders.length);
    expect(new Set(attributed.map((event) => event.orderId)).size).toBe(customerOrders.length);
    for (const event of attributed) {
      const index = made.events.findIndex((item) => item.type === 'OrderOffered' && item.orderId === event.orderId);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(made.events[index + 1]).toMatchObject({ type: 'CustomerOrderAttributed', orderId: event.orderId });
    }
    expect(checkInvariants(made.state, config)).toEqual([]);
  });

  it.each([
    ['small', 'papaya', 'liang_shu'],
    ['medium', 'apple', 'lao_chen'],
    ['medium', 'orange', 'xiao_man'],
    // 无候选身份的 v3 旧客户若偏好历史水果（梨），新订单都不含梨，保持公开（#103 未授权改写这类客户）。
    ['large', 'pear', undefined],
  ] as const)('%s 模板需求不含偏好时回退已入群客户，不退公开', (templateId, fruitId, candidateKey) => {
    const config = configFor({ template: templateId, poolCap: 30 });
    const state = blankState(config, [{ candidateKey, fruitId, joined: true }]);
    const made = generate(state, config, 30);
    expect(made.orders).toHaveLength(30);
    expect(made.orders.every((order) => order.sourceKind === 'customer' && order.customerId === 'cu_000001')).toBe(true);
    expect(attributionEvents(made.events)).toHaveLength(30);
  });

  it('杂物单（salvage）也只能归属已入群客户', () => {
    const config = configFor({ template: 'salvage', poolCap: 30 });
    const state = blankState(config, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]);
    const made = generate(state, config, 30);
    expect(made.orders).toHaveLength(30);
    expect(made.orders.every((order) => order.sourceKind === 'customer' && order.customerId === 'cu_000001')).toBe(true);
    expect(attributionEvents(made.events)).toHaveLength(30);
  });
});

describe('客户资格与权重', () => {
  it('只归属已入群客户；未入群者即使偏好匹配也不参与', () => {
    const config = configFor({ template: 'small', poolCap: 120 });
    const state = blankState(config, [
      { candidateKey: 'lao_chen', fruitId: 'apple', joined: true },
      { candidateKey: 'a_fen', fruitId: 'apple', joined: false },
    ]);
    const made = generate(state, config, 120);
    const customerOrders = made.orders.filter((order) => order.sourceKind === 'customer');
    expect(customerOrders.length).toBeGreaterThan(0);
    expect(new Set(customerOrders.map((order) => order.customerId))).toEqual(new Set(['cu_000001']));
    expect(made.orders.some((order) => order.customerId === 'cu_000002')).toBe(false);

    const onlyUnjoined = blankState(config, [{ candidateKey: 'a_fen', fruitId: 'apple', joined: false }]);
    const madeUnjoined = generate(onlyUnjoined, config, 30);
    expect(madeUnjoined.orders).toEqual([]);
    expect(madeUnjoined.state.rng).toEqual(onlyUnjoined.rng);
  });

  it('已入群但偏好未发现时使用入群客户回退', () => {
    const config = configFor({ template: 'small', poolCap: 30 });
    const state = blankState(config, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true, discovered: false }]);
    const made = generate(state, config, 30);
    expect(made.orders).toHaveLength(30);
    expect(made.orders.every((order) => order.sourceKind === 'customer' && order.customerId === 'cu_000001')).toBe(true);
    expect(attributionEvents(made.events)).toHaveLength(30);
  });

  it('匹配和不匹配客户同时入群时，保持偏好匹配优先', () => {
    const config = configFor({ template: 'small', poolCap: 80 });
    const s = blankState(config, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }, { candidateKey: 'liang_shu', fruitId: 'papaya', joined: true }]);
    const made = generate(s, config, 80);
    expect(made.orders).toHaveLength(80);
    expect(made.orders.every(o => o.customerId === 'cu_000001' && o.sourceKind === 'customer')).toBe(true);
  });

  it('RefillTicked.offered 只数订单，不把归属事件算作补单', () => {
    const config = configFor({ template: 'small', poolCap: 10, initialCount: 0, customerFlow: true });
    const state = blankState(config, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]);
    const d = driver(config, state);
    const events = d.advance(config.orders.refillIntervalMs);
    const refill = events.find((event) => event.type === 'RefillTicked');
    expect(refill).toBeDefined();
    if (refill?.type !== 'RefillTicked') return;
    const added = events.filter((event) => event.type === 'OrderOffered').length;
    expect(added).toBe(config.orders.refillCount);
    expect(refill.offered).toBe(added);
    expect(events.filter((event) => event.type === 'CustomerOrderAttributed')).toHaveLength(added);
  });

  it('未入群但偏好已发现的客户仍不参与归属', () => {
    const config = configFor({ template: 'small', poolCap: 30 });
    const state = blankState(config, [{ candidateKey: 'a_fen', fruitId: 'apple', joined: false, discovered: true }]);
    expect(checkInvariants(state, config)).toEqual([]);
    const made = generate(state, config, 30);
    expect(made.orders).toEqual([]);
    expect(attributionEvents(made.events)).toEqual([]);
  });

  it('两个兼容客户沿用4:4权重，双方都出现且没有公开单', () => {
    const count = 2000;
    const config = configFor({ template: 'small', poolCap: count });
    const state = blankState(config, [
      { candidateKey: 'lao_chen', fruitId: 'apple', joined: true },
      { candidateKey: 'a_fen', fruitId: 'apple', joined: true },
    ]);
    const made = generate(state, config, count);
    const publicOrders = made.orders.filter((order) => order.sourceKind === 'public').length;
    const first = made.orders.filter((order) => order.customerId === 'cu_000001').length;
    const second = made.orders.filter((order) => order.customerId === 'cu_000002').length;
    expect(publicOrders).toBe(0);
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(0);

    expect(first / count).toBeGreaterThan(0.45);
    expect(first / count).toBeLessThan(0.55);
    expect(second / count).toBeGreaterThan(0.45);
    expect(second / count).toBeLessThan(0.55);
  });

  it('没有匹配偏好时从已入群客户回退；无入群者不生成且不抽随机', () => {
    const config = configFor({ template: 'small', poolCap: 30 });
    const plain = createInitialState({ sessionId: 'v06-attribution', seed: SEED, config, createdOn: '2026-10-21' });
    const fallback = blankState(config, [{ fruitId: 'pear', joined: true }]);
    const a = generate(plain, config, 30), b = generate(fallback, config, 30);
    expect(a.orders).toEqual([]); expect(a.state.rng).toEqual(plain.rng);
    expect(b.orders).toHaveLength(30);
    expect(b.orders.every(o => o.sourceKind === 'customer' && o.customerId === 'cu_000001')).toBe(true);
    expect(attributionEvents(b.events)).toHaveLength(30);
  });

  it('移除公开候选权重：只有一位匹配客户时2000单全部归属该客', () => {
    const count = 2000;
    const config = configFor({ template: 'small', poolCap: count });
    const state = blankState(config, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]);
    const made = generate(state, config, count);
    const customer = made.orders.filter((order) => order.sourceKind === 'customer').length;
    const publicOrders = count - customer;

    expect(publicOrders).toBe(0);
    expect(customer).toBeGreaterThan(0);
    expect(customer).toBe(count);
  });
});

describe('供给与归属不变量', () => {
  it('归属不改模板序列、需求、报酬、冻结、期限或补单数量', () => {
    const count = 40;
    const config = configFor({ poolCap: count });
    const plain = createInitialState({ sessionId: 'v06-attribution', seed: SEED, config, createdOn: '2026-10-21' });
    const attributed = blankState(config, [
      { candidateKey: 'lao_chen', fruitId: 'apple', joined: true },
      { candidateKey: 'wan_li', fruitId: 'watermelon', joined: true },
    ]);
    const a = generate(withCustomers(plain, [{ fruitId: 'pear', joined: true }]), config, count);
    const b = generate(attributed, config, count);

    expect(b.orders).toHaveLength(count);
    expect(b.state.rng).toEqual(a.state.rng);
    const supply = (orders: Order[]): Array<Omit<Order, 'sourceKind' | 'customerId'>> =>
      orders.map(({ sourceKind: _sourceKind, customerId: _customerId, ...rest }) => rest);
    expect(supply(b.orders)).toEqual(supply(a.orders));
  });

  it('旧 offered／active／history 不变，不追认已有公开单', () => {
    const config = configFor({ poolCap: 10, initialCount: 4 });
    const d = publicOrderDriver(config); // Construct the original accepted public contracts.
    d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! });
    d.ok({ type: 'RejectOrder', orderId: d.s().orders.offered[0]! });
    const before = d.s();
    const offeredIds = [...before.orders.offered];
    const activeIds = [...before.orders.active];
    const historyIds = [...before.orders.history];
    expect(offeredIds.length).toBeGreaterThan(0);
    expect(activeIds.length).toBe(1);
    expect(historyIds.length).toBe(1);

    const withJoined = withCustomers(before, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]);
    const made = generate(withJoined, config, 2);
    for (const id of [...offeredIds, ...activeIds, ...historyIds]) {
      expect(made.state.orders.byId[id]).toEqual(before.orders.byId[id]);
    }
    expect(made.state.orders.active).toEqual(activeIds);
    expect(made.state.orders.history).toEqual(historyIds);
    expect(checkInvariants(made.state, config)).toEqual([]);
  });

  it('接单／交付／刷新不改来源，交付同事务累计履约摘要', () => {
    const config = configFor({ template: 'small', poolCap: 40 });
    const generated = generate(
      blankState(config, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]),
      config,
      40,
    );
    const customerOrder = generated.orders.find((order) => order.sourceKind === 'customer');
    expect(customerOrder).toBeDefined();
    const orderId = customerOrder!.id;
    generated.state.inventory.fruits = { ...generated.state.inventory.fruits, apple: 24, orange: 10 };

    const d = driver(config, generated.state);
    d.ok({ type: 'AcceptOrder', orderId });
    expect(d.s().orders.byId[orderId]).toMatchObject({ sourceKind: 'customer', customerId: 'cu_000001', status: 'active' });

    d.ok({ type: 'DeliverOrder', orderId });
    const delivered = d.s().orders.byId[orderId]!;
    expect(delivered).toMatchObject({ sourceKind: 'customer', customerId: 'cu_000001', status: 'delivered' });
    expect(d.s().customers.byId.cu_000001!.fulfillment).toEqual({
      deliveredOrders: 1,
      firstDeliveredOrderId: orderId,
      lastDeliveredOrderId: orderId,
    });
    expect(checkInvariants(d.s(), config)).toEqual([]);

    d.reload();
    expect(d.s().orders.byId[orderId]).toEqual(delivered);
    expect(d.s().customers.byId.cu_000001!.fulfillment).toEqual({
      deliveredOrders: 1,
      firstDeliveredOrderId: orderId,
      lastDeliveredOrderId: orderId,
    });
  });
});

describe('flag 关闭与旧档', () => {
  it('customerFlow=false不生成不可操作的订单，也不消耗模板随机', () => {
    const config = configFor({ template: 'small', poolCap: 30, customerFlow: false });
    const plain = createInitialState({ sessionId: 'v06-attribution', seed: SEED, config, createdOn: '2026-10-21' });
    const joined = withCustomers(plain, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]);
    const a = generate(plain, config, 30), b = generate(joined, config, 30);
    expect(a.orders).toEqual([]); expect(b.orders).toEqual([]); expect(b.events).toEqual([]);
    expect(b.state.rng).toEqual(joined.rng); expect(b.state.customers).toEqual(joined.customers);
    joined.timers.refillElapsedMs = config.orders.refillIntervalMs - 1;
    const d = driver(config, joined); const events = d.advance(1);
    expect(d.s().orders.offered).toEqual([]); expect(d.s().timers.refillElapsedMs).toBe(0);
    expect(d.s().rng).toEqual(joined.rng); expect(events.some(e => e.type === 'OrderOffered')).toBe(false);
  });

  it('旧档只有公开单：加载与补单都不回溯归属', () => {
    const config = configFor({ poolCap: 12, initialCount: 4 });
    const state = newState(config);
    const before = structuredClone(state.orders);
    expect(Object.values(before.byId).every((order) => order.sourceKind === 'public' && order.customerId === null)).toBe(true);

    const withJoined = withCustomers(state, [{ candidateKey: 'lao_chen', fruitId: 'apple', joined: true }]);
    const made = generate(withJoined, config, 4);
    for (const id of Object.keys(before.byId)) {
      expect(made.state.orders.byId[id]).toEqual(before.byId[id]);
    }
    expect(made.state.orders.offered.slice(0, 4)).toEqual(before.offered);
    expect(checkInvariants(made.state, config)).toEqual([]);
  });
});
