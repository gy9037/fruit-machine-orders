// #269 复核：A1–A7。这些断言描述修完后的行为；在 24b6ec2 上应当失败。
import { describe, expect, it } from 'vitest';
import {
  apply,
  checkInvariants,
  createInitialState,
  dailyCardViews,
  dailySetFits,
} from '../src/domain';
import type { Command, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { renderTasks } from '../src/ui/views/tasks';
import type { Ctx } from '../src/ui/ctx';
import { withItems } from './t4-helpers';
import { newState, sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const NEXT = '2026-11-15';

function fresh(): GameState {
  const state = createInitialState({ sessionId: 'rev269', seed: [269, 7, 1, 1], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.tasks.guide = false;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.inventory.items = {};
  state.counters.item = 0;
  state.wallet = { cash: 5_000, frozen: 0, recoveryOutstanding: 0 };
  state.ledgerOpeningCash = 5_000;
  state.ledger = [];
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
  return state;
}

type Body = Command extends infer C ? C extends Command ? Omit<C, 'meta'> : never : never;

function act(state: GameState, body: Body, today = DAY): GameState {
  const result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config, today });
  if (!result.ok) throw new Error(`${body.type} ${result.reason} ${result.detail ?? ''}`);
  const violations = checkInvariants(result.state, config);
  if (violations.length > 0) throw new Error(violations.join('\n'));
  return result.state;
}

function send(state: GameState, body: Body, today = DAY) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config, today });
}

function envelope(state: GameState, seq = Math.max(1, state.seq)) {
  return JSON.stringify(buildEnvelope(state, {
    seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'rev269', writerGeneration: 1 },
  }));
}

function apples(coins: number): number {
  const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
  return (coins * config.currency.moneyScale) / price;
}

function member(id: string, name: string) {
  return {
    id, kind: 'ordinary' as const, originKind: 'fixture' as const, campaignId: null, inviteIndex: null, name,
    inCommunity: true, paidPurchases: 0, lastOfferedAtBusinessMs: null, dissatisfaction: 0,
    firstDemandProtectionUsed: false, serviceNote: '', leftNote: '', campaignReadyAtBusinessMs: null,
    misses: [], coupons: [], rewards: [],
  };
}

function basket(id: string, memberId: string, qty: number) {
  return {
    id, memberId, kind: 'ordinary' as const, status: 'pending' as const, orderId: null,
    visibleAtBusinessMs: 0, pendingExpiresAtBusinessMs: 43_200_000, acceptedAtBusinessMs: null,
    fulfillExpiresAtBusinessMs: null, legacy: false, serviceRecorded: false, blockedUntilBusinessMs: null,
    demands: [{ kind: 'fruit' as const, fruitId: 'apple', qty }], priceMinor: 280, baseValueMinor: 200, couponId: null,
  };
}

describe('#269 复核 A', () => {
  it('A1 累计售果值顶满安全整数的档导入被拒，边界值可以分配、保存两次并重载', () => {
    const good = fresh();
    good.inventory.fruits.apple = apples(8);
    const original = envelope(good);
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, original);
    storage.put(SAVE_KEYS.slotB, original);
    const overflow = structuredClone(good);
    overflow.growth.paidFruitBaseMinor = Number.MAX_SAFE_INTEGER;
    expect(decodeEnvelope(envelope(overflow), { config }).ok).toBe(false);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(original);

    const margin = 3 * 8 * config.currency.moneyScale;
    const edge = fresh();
    edge.inventory.fruits.apple = apples(8);
    edge.growth.paidFruitBaseMinor = Number.MAX_SAFE_INTEGER - margin;
    const assigned = act(edge, { type: 'Noop' });
    expect(checkInvariants(assigned, config)).toEqual([]);
    expect(assigned.tasks.dailies.cards.every((card) => Number.isSafeInteger(card.goal))).toBe(true);
    const saves = new SaveManager({ storage: new MemoryStorage(), config, gameVersion: 'test', now: () => 10 });
    expect(saves.save(assigned, { writerId: 'rev269', writerGeneration: 1 }).outcome).toBe('committed');
    expect(saves.save(assigned, { writerId: 'rev269', writerGeneration: 1 }).outcome).toBe('committed');
    const loaded = saves.load();
    expect(loaded.kind).toBe('ok');
  });

  it('A2 待领权益与当天旧日任务同 ID、以及旧日任务和新卡并存的档都整份拒绝，运行中也不能两边领', () => {
    const old = newState(config);
    old.tasks.daily.day = DAY;
    old.tasks.dailies.legacyOpen = true;
    old.tasks.daily.counters.spins = 10;
    old.flags.firstUpgradeCompleted = true;
    old.tasks.legacyDailyPending = [{ day: '2026-11-13', taskId: 'daily-spins-10', rewardCoins: 2 }];
    expect(decodeEnvelope(envelope(old), { config }).ok).toBe(false);

    const both = fresh();
    both.tasks.dailies.legacyOpen = true;
    both.tasks.dailies.day = DAY;
    both.tasks.dailies.stage = 'R1';
    both.tasks.dailies.seed = both.rng;
    both.tasks.dailies.cards = [{ id: 'dy:2026-11-14:1', template: 'sell_any', target: 2, rewardCoins: 1, baseline: 0, goal: 2 * config.currency.moneyScale }];
    both.tasks.daily.day = DAY;
    both.tasks.daily.counters.spins = 10;
    expect(decodeEnvelope(envelope(both), { config }).ok).toBe(false);
    const oldClaim = send(both, { type: 'ClaimTask', taskId: 'daily-spins-10' });
    const newClaim = send(both, { type: 'ClaimTask', taskId: 'dy:2026-11-14:1' });
    expect(oldClaim.ok && newClaim.ok).toBe(false);
  });

  it('A3 新卡完成未领，日切后还能领一次，重载和导入也不再发', () => {
    let state = fresh();
    state.inventory.fruits.apple = apples(2);
    state = act(state, { type: 'Noop' });
    const card = state.tasks.dailies.cards.find((row) => row.template === 'sell_any')!;
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: apples(2) });
    const rolled = act(state, { type: 'Noop' }, NEXT);
    expect(renderTasks({ state: rolled, config, today: NEXT, ui: { taskTab: 'daily' } } as Ctx)).toContain('之前完成、还能领');
    const cash = rolled.wallet.cash;
    const paid = send(rolled, { type: 'ClaimTask', taskId: card.id }, NEXT);
    expect(paid.ok).toBe(true);
    if (!paid.ok) return;
    expect(paid.state.wallet.cash - cash).toBe(card.rewardCoins * config.currency.moneyScale);
    expect(send(paid.state, { type: 'ClaimTask', taskId: card.id }, NEXT)).toMatchObject({ ok: false });
    const text = envelope(paid.state);
    const loaded = decodeEnvelope(text, { config });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(send(loaded.state, { type: 'ClaimTask', taskId: card.id }, NEXT).ok).toBe(false);
    expect(loaded.state.wallet.cash).toBe(paid.state.wallet.cash);
  });

  it('A4 全是教学果的复购不算，非教学果的复购才算', () => {
    const buy = (excluded: number) => {
      let state = fresh();
      state.inventory.fruits.apple = 16;
      state.growth.excludedFruit = { apple: excluded };
      state.community.members.cu_000001 = { ...member('cu_000001', '街坊甲'), paidPurchases: 1 };
      state.growth.paidOpportunities = { cu_000001: ['po_old'] };
      state.community.opportunities.po_000001 = basket('po_000001', 'cu_000001', 8);
      state.community.openIds = ['po_000001'];
      state.counters.customer = 1;
      return act(state, { type: 'FulfillCommunityBasket', opportunityId: 'po_000001' });
    };
    expect(buy(8).growth.existingBuyerPurchases).toBe(0);
    expect(buy(0).growth.existingBuyerPurchases).toBe(1);
  });

  it('A5 公开订单在关闭公开单时不生成完成订单卡，可接的订单仍然生成', () => {
    const hidden = fresh();
    hidden.inventory.fruits.apple = apples(8);
    hidden.orders.offered = ['or_000001'];
    hidden.orders.byId.or_000001 = {
      id: 'or_000001', templateId: config.orders.templates[0]!.id, status: 'offered', sourceKind: 'public', customerId: null,
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
      reward: 100, penalty: 0, durationMs: 3_600_000, remainingMs: null, frozenAmount: 0,
    };
    hidden.counters.order = 1;
    const hiddenCards = act(hidden, { type: 'Noop' }).tasks.dailies.cards;
    expect(hiddenCards.some((card) => card.template === 'fulfil')).toBe(false);
    expect(send(act(hidden, { type: 'Noop' }), { type: 'AcceptOrder', orderId: 'or_000001' }).ok).toBe(false);

    const visible = fresh();
    visible.inventory.fruits.apple = apples(8);
    visible.customers.byId.cu_000001 = {
      id: 'cu_000001', candidateKey: config.customers.candidates[0]!.key, name: '街坊甲',
      preference: { fruitId: 'apple', discovered: true, discoveredByVisitId: 'vs_000001' },
      joined: { visitId: 'vs_000001', seq: 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
    };
    visible.customers.visits.vs_000001 = {
      id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
      interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true }, endReason: 'converted',
    };
    visible.counters.visit = 1;
    visible.counters.customer = 1;
    visible.orders.offered = ['or_000002'];
    visible.orders.byId.or_000002 = {
      id: 'or_000002', templateId: config.orders.templates[0]!.id, status: 'offered', sourceKind: 'customer', customerId: 'cu_000001',
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
      reward: 100, penalty: 0, durationMs: 3_600_000, remainingMs: null, frozenAmount: 0,
    };
    visible.counters.order = 2;
    expect(act(visible, { type: 'Noop' }).tasks.dailies.cards.some((card) => card.template === 'fulfil')).toBe(true);
    expect(dailySetFits(visible, config, [{ template: 'fulfil', target: 1 }])).toBe(true);
  });

  it('A6 开机快照里不存在的插件整份拒绝，合法安装的开机仍记配装产出', () => {
    let state = withItems(fresh(), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
    state = act(state, { type: 'InsertCoins', amountMinor: 5_000 });
    state = act(state, { type: 'SetBet', symbolId: 'apple', amount: 1 });
    state = act(state, { type: 'StartSpin' });
    const tampered = structuredClone(state);
    tampered.machine.pendingSpin!.componentSnapshot = ['missing-plugin'];
    const original = envelope(state);
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, original);
    expect(decodeEnvelope(envelope(tampered, state.seq + 1), { config }).ok).toBe(false);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);
    const done = act(state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin!.spinId });
    const grant = Object.values(done.machine.lastSpin?.fruitGrant ?? {}).reduce((sum, qty) => sum + qty, 0);
    if (grant > 0) expect(Object.values(done.growth.equippedFruit).reduce((sum, qty) => sum + qty, 0)).toBe(grant);
  });

  it('A7 没有合法插件时不发配装售果卡，有插件且余额够才发', () => {
    const bare = fresh();
    bare.growth.stageR1 = { eventId: 'R1', seq: 1, businessMs: 0 };
    bare.growth.stageR2 = { eventId: 'R2', seq: 1, businessMs: 0 };
    bare.growth.r1Spin = { eventId: 'spin', seq: 1, businessMs: 0 };
    bare.growth.r1Sale = { eventId: 'sale', seq: 1, businessMs: 0 };
    bare.growth.anchorSeq = 1;
    bare.inventory.fruits.apple = apples(8);
    bare.growth.equippedFruit = { apple: apples(8) };
    expect(act(bare, { type: 'Noop' }).tasks.dailies.cards.some((card) => card.template === 'equipped_sale')).toBe(false);

    const armed = withItems(structuredClone(bare), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
    armed.growth = bare.growth;
    armed.inventory.fruits.apple = apples(8);
    expect(act(armed, { type: 'Noop' }).tasks.dailies.cards.some((card) => card.template === 'equipped_sale')).toBe(true);
  });
});
