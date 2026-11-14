// #92 熟客只读进度：纯查询与领域驱动边界。熟客沿用现行项目默认口径 C1（已入群＋归属履约），
// 不测试归属权重、阶段通关、奖励或成长规则。夹具为合法合成测试状态（先过不变量），
// 4→5→6、失败不倒扣与历史裁剪均经真实 Store 命令推进。

import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, offerOrders, ORDER_HISTORY_CAP } from '../src/domain';
import { isRegular, REGULAR_GOAL, regularProgress, regularProgressText } from '../src/ui/regular-progress';
import { activeCustomerOrder, cid, regularConfig, world } from './regular-progress-helpers';
import { publicOrderDriver as driver } from './t4-helpers';

const config = regularConfig();

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe('纯查询：现行熟客判定与去重计数', () => {
  it('夹具本身通过现有不变量', () => {
    expect(checkInvariants(world([{ joined: true, delivered: 2 }, { joined: false }, { joined: true }]), config)).toEqual([]);
  });

  it('仅相识、仅入群不计；已入群且有归属履约才计', () => {
    const s = world([{ joined: false }, { joined: true }, { joined: true, delivered: 1 }]);
    const p = regularProgress(s);
    expect(p).toMatchObject({ members: 2, regulars: 1, regularIds: [cid(3)], goal: 5, remaining: 4, reached: false });
    expect(Object.values(s.customers.byId).map(isRegular)).toEqual([false, false, true]);
  });

  it('同一人多单只算 1；不按履约单数求和', () => {
    const p = regularProgress(world([{ joined: true, delivered: 7 }]));
    expect(p.regulars).toBe(1);
    expect(p.remaining).toBe(4);
  });

  it('同名不同 ID 分别计（v3 旧客户均名“街坊”）', () => {
    const s = world([
      { joined: true, delivered: 1, candidate: null },
      { joined: true, delivered: 3, candidate: null },
    ]);
    expect(checkInvariants(s, config)).toEqual([]);
    expect(Object.values(s.customers.byId).map((c) => c.name)).toEqual(['街坊', '街坊']);
    expect(regularProgress(s)).toMatchObject({ regulars: 2, regularIds: [cid(1), cid(2)] });
  });

  it.each([
    [0, 5, false, '熟客 0/5 · 还差 5 位'],
    [1, 4, false, '熟客 1/5 · 还差 4 位'],
    [4, 1, false, '熟客 4/5 · 还差 1 位'],
    [5, 0, true, '熟客 5/5 · 熟客目标已达成'],
    [6, 0, true, '熟客 6 位 · 目标 5 位 · 熟客目标已达成'],
  ])('%i 位熟客：尚缺 %i、达成 %s，文案“%s”', (n, remaining, reached, text) => {
    const s = world(Array.from({ length: n }, () => ({ joined: true, delivered: 1 })));
    expect(checkInvariants(s, config)).toEqual([]);
    const p = regularProgress(s);
    expect(p).toMatchObject({ members: n, regulars: n, goal: REGULAR_GOAL, remaining, reached });
    expect(p.remaining).toBeGreaterThanOrEqual(0);
    expect(regularProgressText(p)).toBe(text);
    expect(regularProgressText(p)).not.toMatch(/阶段/);
  });

  it('成员数与熟客数分开：8 位成员中 2 位熟客', () => {
    const s = world(Array.from({ length: 8 }, (_, i) => ({ joined: true, delivered: i < 2 ? 1 : 0 })));
    expect(regularProgress(s)).toMatchObject({ members: 8, regulars: 2, remaining: 3 });
  });

  it('查询不改 state：深冻结对象可读，前后完全一致', () => {
    const s = world([{ joined: true, delivered: 2 }, { joined: true }]);
    const before = structuredClone(s);
    deepFreeze(s);
    expect(() => regularProgress(s)).not.toThrow();
    regularProgressText(regularProgress(s));
    expect(s).toEqual(before);
  });

  it('只读 customers.byId：清空订单 history／ledger 不影响结果', () => {
    const s = world([{ joined: true, delivered: 1 }, { joined: true, delivered: 2 }]);
    const p = regularProgress(s);
    const stripped = structuredClone(s);
    stripped.orders = { ...stripped.orders, history: [] };
    stripped.ledger = [];
    expect(regularProgress(stripped)).toEqual(p);
  });
});

describe('领域驱动：真实命令下的持久一致', () => {
  it('4→5→6：真实 DeliverOrder 归属单逐人新增，同人再交不重复计', () => {
    const s = world([
      ...Array.from({ length: 4 }, () => ({ joined: true, delivered: 1 })),
      { joined: true },
      { joined: true },
    ]);
    const fifth = activeCustomerOrder(s, cid(5));
    const again = activeCustomerOrder(s, cid(5));
    expect(checkInvariants(s, config)).toEqual([]);
    const d = driver(config, s);
    expect(regularProgress(d.s())).toMatchObject({ members: 6, regulars: 4, remaining: 1, reached: false });
    d.ok({ type: 'DeliverOrder', orderId: fifth });
    expect(regularProgress(d.s())).toMatchObject({ regulars: 5, remaining: 0, reached: true });
    d.ok({ type: 'DeliverOrder', orderId: again });
    expect(d.s().customers.byId[cid(5)]!.fulfillment.deliveredOrders).toBe(2);
    expect(regularProgress(d.s()).regulars).toBe(5);
    // 履约中上限所限，第 6 位的归属单在交付后的合法状态上追加，再经真实命令交付。
    const next = structuredClone(d.s());
    const sixth = activeCustomerOrder(next, cid(6));
    expect(checkInvariants(next, config)).toEqual([]);
    const d6 = driver(config, next);
    d6.ok({ type: 'DeliverOrder', orderId: sixth });
    const p = regularProgress(d6.s());
    expect(p).toMatchObject({ members: 6, regulars: 6, remaining: 0, reached: true });
    expect(regularProgressText(p)).toBe('熟客 6 位 · 目标 5 位 · 熟客目标已达成');
    d6.reload();
    expect(regularProgress(d6.s())).toEqual(p);
  });

  it('公开单交付不新增熟客', () => {
    const s = world([{ joined: true }]);
    const d = driver(config, s);
    const id = d.s().orders.offered[0]!;
    const order = d.s().orders.byId[id]!;
    expect(order.sourceKind).toBe('public');
    const st = structuredClone(d.s());
    for (const dm of order.demands) if (dm.kind === 'fruit') st.inventory.fruits[dm.fruitId] = dm.qty;
    const d2 = driver(config, st);
    d2.ok({ type: 'AcceptOrder', orderId: id });
    d2.ok({ type: 'DeliverOrder', orderId: id });
    expect(d2.s().orders.byId[id]!.status).toBe('delivered');
    expect(d2.s().stats.ordersDelivered).toBe(1);
    expect(regularProgress(d2.s())).toMatchObject({ members: 1, regulars: 0 });
  });

  it.each(['cancelled', 'expired'] as const)('归属单 %s：成员不新增熟客，已是熟客者不倒扣', (outcome) => {
    const s = world([{ joined: true, delivered: 1 }, { joined: true }]);
    const ids = [activeCustomerOrder(s, cid(1)), activeCustomerOrder(s, cid(2))];
    const d = driver(config, s);
    const before = regularProgress(d.s());
    expect(before).toMatchObject({ members: 2, regulars: 1 });
    if (outcome === 'cancelled') for (const id of ids) d.ok({ type: 'CancelOrder', orderId: id });
    else d.advance(180_001);
    for (const id of ids) expect(d.s().orders.byId[id]!.status).toBe(outcome);
    expect(d.s().customers.byId[cid(1)]!.fulfillment.deliveredOrders).toBe(1);
    expect(regularProgress(d.s())).toEqual(before);
  });

  it('已是熟客后拒绝归属待接单不倒扣', () => {
    const s = world([{ joined: true, delivered: 1 }]);
    const id = activeCustomerOrder(s, cid(1));
    const offered = { ...s.orders.byId[id]!, status: 'offered' as const, remainingMs: null, frozenAmount: 0 };
    s.orders = { ...s.orders, active: [], offered: [...s.orders.offered, id], byId: { ...s.orders.byId, [id]: offered } };
    s.wallet = { ...s.wallet, frozen: 0 };
    const d = driver(config, s);
    d.ok({ type: 'RejectOrder', orderId: id });
    expect(d.s().orders.byId[id]!.status).toBe('rejected');
    expect(regularProgress(d.s())).toMatchObject({ regulars: 1, regularIds: [cid(1)] });
  });

  it(`history 被真实拒单裁剪到 ${ORDER_HISTORY_CAP} 条后，摘要仍计入熟客`, () => {
    const cfg = { ...config, features: { ...config.features, publicOrders: true } };
    const s = world([{ joined: true }, { joined: true }], cfg);
    const first = activeCustomerOrder(s, cid(1));
    const d = driver(cfg, s);
    d.ok({ type: 'DeliverOrder', orderId: first });
    expect(d.s().orders.history).toContain(first);
    // 有具名成员后，补单走逐成员调度，不会再每 90 秒刷出可拒的公开单。
    // 这里用原来的补单器造报价，拒单、裁剪和重载仍走真实命令。
    let state = d.s();
    for (let guard = 0; state.orders.byId[first] !== undefined; guard++) {
      expect(guard).toBeLessThan(500);
      if (state.orders.offered[0] === undefined) state = offerOrders(state, cfg, cfg.orders.refillCount, state.seq + 1).state;
      const offered = state.orders.offered[0];
      if (offered === undefined) throw new Error('没有可拒绝的报价');
      const rejected = apply(state, { type: 'RejectOrder', orderId: offered, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config: cfg });
      if (!rejected.ok) throw new Error(`${rejected.reason} ${rejected.detail ?? ''}`);
      state = rejected.state;
      expect(checkInvariants(state, cfg)).toEqual([]);
    }
    expect(state.orders.history).toHaveLength(ORDER_HISTORY_CAP);
    expect(state.orders.history).not.toContain(first);
    expect(state.customers.byId[cid(1)]!.fulfillment.lastDeliveredOrderId).toBe(first);
    expect(regularProgress(state)).toMatchObject({ members: 2, regulars: 1, regularIds: [cid(1)] });
    const again = driver(cfg, state);
    again.reload();
    expect(regularProgress(again.s())).toMatchObject({ regulars: 1 });
  });
});
