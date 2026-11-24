// L1：不变量能识别违反项（docs/plan/06-tech.md §9.2；01-system §10.1）。用手工构造的虚构状态，不代表 T2—T4 玩法。
import { describe, expect, it } from 'vitest';
import { checkInvariants, checkTransition } from '../src/domain';
import type { GameState, ItemInstance, Order } from '../src/domain';
import { newState, sampleConfig, withCustomerOffers } from './helpers';

const config = sampleConfig();

function item(id: string, patch: Partial<ItemInstance> = {}): ItemInstance {
  return {
    id,
    defId: 'efficiency',
    kind: 'component',
    quality: 'green',
    location: 'warehouse',
    slot: null,
    source: { kind: 'box', boxId: 'bx_000001' },
    // 升级模式（#120）：组件带同名新版路径一级，其余物品为 null。
    upgrade: (patch.kind ?? 'component') === 'component' ? { pathId: patch.defId ?? 'efficiency', level: 1 } : null,
    ...patch,
  };
}

function order(id: string, patch: Partial<Order> = {}): Order {
  return {
    id,
    templateId: 'small',
    status: 'offered',
    sourceKind: 'public',
    customerId: null,
    demands: [{ kind: 'fruit', fruitId: 'apple', qty: 24 }],
    reward: 1400,
    penalty: 200,
    durationMs: 180_000,
    remainingMs: null,
    frozenAmount: 0,
    ...patch,
  };
}

/** 一个各实体都有内容且一致的虚构状态。 */
function richState(): GameState {
  const s = newState();
  s.inventory.fruits.apple = 30;
  s.inventory.remainders.grape = 75;
  s.inventory.items = {
    it_000001: item('it_000001', { location: 'installed', slot: 'slot_1' }),
    it_000002: item('it_000002', { defId: 'junk_gray', kind: 'junk', quality: 'gray' }),
    it_000003: item('it_000003', { defId: 'bulk', location: 'installed', slot: 'slot_2' }),
  };
  s.machine.slots.slot_1 = 'it_000001';
  s.machine.slots.slot_2 = 'it_000003';
  s.machine.bets.apple = 3;
  s.orders = {
    offered: ['or_000002'],
    active: ['or_000001'],
    history: ['or_000003'],
    byId: {
      or_000001: order('or_000001', { status: 'active', remainingMs: 1000, frozenAmount: 200 }),
      or_000002: order('or_000002'),
      or_000003: order('or_000003', { status: 'expired' }),
    },
  };
  s.wallet.frozen = 200;
  s.ledger = [{ seq: 0, delta: -1200, reason: 'box_purchase', refId: 'bx_000001' }];
  s.wallet.cash = s.ledgerOpeningCash - 1200;
  s.counters = { ...s.counters, item: 4, box: 2 };
  return s;
}

describe('不变量：合法状态', () => {
  it('初始状态与带实体的虚构状态均通过（含配置引用检查）', () => {
    expect(checkInvariants(newState(), config)).toEqual([]);
    expect(checkInvariants(richState(), config)).toEqual([]);
  });

  it('搜箱中的实例位于箱内且被会话引用时通过', () => {
    const s = richState();
    s.inventory.items.it_000004 = item('it_000004', { location: 'box', defId: 'junk_green', kind: 'junk', quality: 'green', source: { kind: 'box', boxId: 'bx_000002' } });
    s.boxes = {
      boxId: 'bx_000002',
      boxTypeId: 'scrap',
      pricePaid: 1200,
      layout: { w: 4, h: 3 },
      entries: [{ itemId: 'it_000004', cells: { x: 0, y: 0, w: 2, h: 1 }, revealMs: 2000 }],
      revealIndex: 0,
      revealElapsedMs: 0,
      status: 'revealing',
    };
    expect(checkInvariants(s, config)).toEqual([]);
  });
});

describe('不变量：识别违反', () => {
  it.each<[string, (s: GameState) => void, string]>([
    ['资金为负', (s) => (s.wallet.cash = -1), 'wallet.cash 必须是非负安全整数'],
    ['资金为小数', (s) => (s.wallet.cash = 1.5), 'wallet.cash 必须是非负安全整数'],
    ['冻结超过现金', (s) => (s.wallet.frozen = s.wallet.cash + 1), 'wallet.frozen 不得超过 wallet.cash'],
    ['冻结与履约订单不一致', (s) => (s.wallet.frozen = 0), '履约中订单冻结之和'],
    ['A 模式出现未偿垫付', (s) => (s.wallet.recoveryOutstanding = 100), 'recoveryOutstanding 在 A 模式下必须为 0'],
    ['水果为负', (s) => (s.inventory.fruits.apple = -1), 'inventory.fruits.apple'],
    ['尾数 ≥ 单价', (s) => (s.inventory.remainders.grape = 125), 'inventory.remainders.grape=125 必须小于单价 125'],
    ['未知水果', (s) => (s.inventory.fruits.durian = 1), 'inventory.fruits.durian 不是配置中的水果'],
    ['实例 id 与键不一致', (s) => (s.inventory.items.it_000002!.id = 'it_x'), 'inventory.items.it_000002 的 id 与键不一致'],
    ['实例引用未知定义', (s) => (s.inventory.items.it_000002!.defId = 'gold_bar'), '不存在的物品定义'],
    [
      '已安装但槽未引用',
      (s) => (s.machine.slots.slot_1 = null),
      'inventory.items.it_000001 已安装但没有被对应槽引用',
    ],
    [
      '两个槽引用同一实例',
      (s) => (s.machine.slots.slot_3 = 'it_000001'),
      'machine.slots 多个槽引用同一实例 it_000001',
    ],
    ['槽引用不存在的实例', (s) => (s.machine.slots.slot_3 = 'it_999999'), 'machine.slots.slot_3 引用了不存在的实例'],
    [
      '同定义装两件',
      (s) => {
        s.inventory.items.it_000003!.defId = 'efficiency';
      },
      'machine.slots 同一组件定义 efficiency 装了多件',
    ],
    [
      '杂物被安装',
      (s) => {
        s.inventory.items.it_000002 = item('it_000002', {
          defId: 'junk_gray', kind: 'junk', quality: 'gray', location: 'installed', slot: 'slot_3',
        });
        s.machine.slots.slot_3 = 'it_000002';
      },
      'inventory.items.it_000002 不是组件却已安装',
    ],
    ['未安装却带槽位', (s) => (s.inventory.items.it_000002!.slot = 'slot_3'), '未安装但带有槽位'],
    ['槽位与配置不符', (s) => (s.machine.slots.slot_4 = null), 'machine.slots 与配置槽位'],
    ['箱内实例没有会话', (s) => (s.inventory.items.it_000002!.location = 'box'), '位于箱内但不在当前搜箱会话中'],
    ['订单同时在两个列表', (s) => s.orders.offered.push('or_000001'), '订单 or_000001 出现在多个列表或重复'],
    ['订单状态与列表不一致', (s) => (s.orders.byId.or_000002!.status = 'delivered'), '状态 delivered 与所在列表 offered 不一致'],
    ['订单不在任何列表', (s) => (s.orders.history = []), 'orders.byId.or_000003 不在任何列表中'],
    ['列表引用不存在的订单', (s) => s.orders.history.push('or_404'), '订单 or_404 在列表中但不在 byId'],
    ['履约剩余时间越界', (s) => (s.orders.byId.or_000001!.remainingMs = 999_999), 'remainingMs 必须在 [0, durationMs]'],
    ['终态订单仍冻结', (s) => (s.orders.byId.or_000003!.frozenAmount = 5), '非履约状态不应有冻结'],
    [
      '待接超过池上限',
      (s) => {
        for (const id of ['a', 'b', 'c', 'd']) {
          s.orders.byId[id] = order(id);
          s.orders.offered.push(id);
        }
        // 隐藏公开单不占客户池；把五条待接记录归到真实入群客户再验证超限。
        withCustomerOffers(s, config);
      },
      '待接订单超过 ORDER_POOL_CAP',
    ],
    ['资金不守恒', (s) => (s.wallet.cash += 1), '资金不守恒'],
    [
      '命令表重复 ID',
      (s) => {
        const p = { commandId: `${s.sessionId}:1`, type: 'Noop', seq: 1, paramsHash: 'x', resultCode: 'ok' as const, resultRef: null, rejectReason: null };
        s.lastCommandSeq = 1;
        s.processedCommands = [p, { ...p }];
      },
      'processedCommands 存在重复 commandId',
    ],
    [
      '命令表 seq 超过 lastCommandSeq',
      (s) => {
        s.processedCommands = [
          { commandId: `${s.sessionId}:3`, type: 'Noop', seq: 3, paramsHash: 'x', resultCode: 'ok', resultRef: null, rejectReason: null },
        ];
      },
      'seq 超过 lastCommandSeq',
    ],
    [
      '拒绝记录缺原因',
      (s) => {
        s.lastCommandSeq = 1;
        s.processedCommands = [
          { commandId: `${s.sessionId}:1`, type: 'Noop', seq: 1, paramsHash: 'x', resultCode: 'rejected', resultRef: null, rejectReason: null },
        ];
      },
      'rejectReason 与 resultCode 不一致',
    ],
    ['RNG 损坏', (s) => (s.rng.s[0] = -1), 'rng 状态无效'],
    ['pendingSpin 与搜箱并存', (s) => {
      s.boxes = { boxId: 'b', boxTypeId: 'scrap', pricePaid: 0, layout: { w: 1, h: 1 }, entries: [], revealIndex: 0, revealElapsedMs: 0, status: 'revealing' };
      s.machine.pendingSpin = {
        spinId: 'sp', cost: 100, credit: null, betSnapshot: {}, configId: s.configId, componentSnapshot: [], stops: [], base: [],
        valueAfterModifiers: {}, fruitGrant: {}, newRemainders: {}, pointGrant: 0, luck: null, modifiersApplied: [], weights: null,
        rule: { ruleVersion: 'classic', profile: 'classic', pilot: false, weightProfileId: 'legacy', mainOutcome: 'normal', mainWeights: [], luckWeights: null, giftWeights: null, trainStartWeights: null, train: null, settlementId: 'sp' },
      };
    }, 'pendingSpin 与搜箱会话不能同时存在'],
    ['含 undefined 字段', (s) => Object.assign(s.flags, { extra: undefined }), 'GameState 不能无损 JSON 往返'],
  ])('%s', (_name, mutate, expected) => {
    const s = richState();
    mutate(s);
    const violations = checkInvariants(s, config);
    expect(violations.some((v) => v.includes(expected)), violations.join('\n')).toBe(true);
  });
});

describe('checkTransition', () => {
  it('seq／lastCommandSeq 回退或 sessionId 变化时报告', () => {
    const a = newState();
    const b = { ...a, seq: 3, lastCommandSeq: 3 };
    expect(checkTransition(a, b)).toEqual([]);
    expect(checkTransition(b, a)).toHaveLength(2);
    expect(checkTransition(a, { ...a, sessionId: 'other' })).toEqual(['sessionId 在提交之间发生变化']);
  });
});
