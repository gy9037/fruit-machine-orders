// #269 续 2：A1、A2、A3、A5、A7。这些断言描述修完后的行为；在 f97cdd9 上应当失败。
import { describe, expect, it } from 'vitest';
import {
  apply,
  acceptedReward,
  createInitialState,
  dailyCounterCeiling,
  dailySetFits,
} from '../src/domain';
import type { Command, DailyTemplateId, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { withItems } from './t4-helpers';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const PREV = '2026-11-13';

function fresh(seed = 1): GameState {
  const state = createInitialState({ sessionId: 'rev269b', seed: [269, 7, 2, seed], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.tasks.guide = false;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.inventory.items = {};
  state.machine.slots = Object.fromEntries(Object.keys(state.machine.slots).map((slot) => [slot, null]));
  state.counters.item = 0;
  state.wallet = { cash: 5_000, frozen: 0, recoveryOutstanding: 0 };
  state.ledgerOpeningCash = 5_000;
  state.ledger = [];
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
  return state;
}

type Body = Command extends infer C ? C extends Command ? Omit<C, 'meta'> : never : never;

function send(state: GameState, body: Body, today = DAY) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config, today });
}

function envelope(state: GameState, seq = Math.max(1, state.seq)) {
  return JSON.stringify(buildEnvelope(state, {
    seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'rev269b', writerGeneration: 1 },
  }));
}

function apples(coins: number): number {
  const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
  return (coins * config.currency.moneyScale) / price;
}

function fact(eventId: string) {
  return { eventId, seq: 1, businessMs: 0 };
}

function reachR3(state: GameState): GameState {
  state.growth.r1Spin = fact('spin');
  state.growth.r1Sale = fact('sale');
  state.growth.anchorSeq = 1;
  state.growth.stageR1 = fact('R1');
  state.growth.stageR2 = fact('R2');
  return state;
}

function card(id: string, day = DAY) {
  return {
    id, template: 'sell_any' as const, target: 2, rewardCoins: 1, baseline: 0,
    goal: 2 * config.currency.moneyScale,
    day,
  };
}

function openBoard(state: GameState, cards: ReturnType<typeof card>[]) {
  state.tasks.daily.day = DAY;
  state.tasks.dailies.legacyOpen = false;
  state.tasks.dailies.day = DAY;
  state.tasks.dailies.stage = 'R1';
  state.tasks.dailies.seed = state.rng;
  state.tasks.dailies.cards = cards.map(({ day: _day, ...row }) => row);
  state.growth.paidFruitBaseMinor = Math.max(state.growth.paidFruitBaseMinor, ...cards.map((row) => row.goal));
}

function carried(id: string, day: string, rewardCoins = 1, stage: 'R1' | 'R2' | 'R3' | 'R4' = 'R1') {
  return { day, id, template: 'sell_any' as const, rewardCoins, stage };
}

function reloadable(state: GameState): boolean {
  const saves = new SaveManager({ storage: new MemoryStorage(), config, gameVersion: 'test', now: () => 10 });
  if (saves.save(state, { writerId: 'rev269b', writerGeneration: 1 }).outcome !== 'committed') return false;
  if (saves.save(state, { writerId: 'rev269b', writerGeneration: 1 }).outcome !== 'committed') return false;
  return saves.load().kind === 'ok';
}

describe('#269 复核续 2', () => {
  it('A1 再加一步就会超过读档上限的售果、交单、交流、复购、开机、卖闲置和配装售果，要么被拒且原样不动，要么接受后连存两次仍能读回', () => {
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    const sell = fresh();
    sell.inventory.fruits.apple = 1;
    sell.growth.paidFruitBaseMinor = dailyCounterCeiling('sell_any', config);
    const equipped = fresh();
    equipped.inventory.fruits.apple = 1;
    equipped.growth.equippedFruit = { apple: 1 };
    equipped.growth.equippedSaleMinor = dailyCounterCeiling('equipped_sale', config);
    const deliver = fresh();
    deliver.inventory.fruits.apple = 1;
    deliver.counters.order = 1;
    deliver.orders.active = ['or_000001'];
    deliver.orders.byId.or_000001 = {
      id: 'or_000001', templateId: config.orders.templates[0]!.id, status: 'active', sourceKind: 'public', customerId: null,
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
      reward: 100, penalty: 0, durationMs: 3_600_000, remainingMs: 3_600_000, frozenAmount: 0,
    };
    deliver.growth.paidOrderCount = dailyCounterCeiling('fulfil', config);
    const talk = fresh();
    const revisitCeiling = dailyCounterCeiling('revisit', config);
    talk.growth.visitConversations = new Proxy([] as string[], {
      get(target, prop, receiver) {
        if (prop === 'length') return revisitCeiling;
        if (prop === 'includes') return () => false;
        return Reflect.get(target, prop, receiver);
      },
    });
    const repeat = fresh();
    repeat.inventory.fruits.apple = apples(2);
    repeat.counters.customer = 1;
    repeat.community.members.cu_000001 = {
      id: 'cu_000001', kind: 'ordinary', originKind: 'fixture', campaignId: null, inviteIndex: null, name: '街坊甲',
      inCommunity: true, paidPurchases: 1, lastOfferedAtBusinessMs: null, dissatisfaction: 0, firstDemandProtectionUsed: false,
      serviceNote: '', leftNote: '', campaignReadyAtBusinessMs: null, misses: [], coupons: [], rewards: [],
    };
    repeat.growth.paidOpportunities = { cu_000001: ['po_old'] };
    repeat.community.opportunitySerial = 1;
    repeat.community.openIds = ['po_000001'];
    repeat.community.opportunities.po_000001 = {
      id: 'po_000001', memberId: 'cu_000001', kind: 'ordinary', status: 'pending', orderId: null,
      visibleAtBusinessMs: 0, pendingExpiresAtBusinessMs: 43_200_000, acceptedAtBusinessMs: null, fulfillExpiresAtBusinessMs: null,
      legacy: false, serviceRecorded: false, blockedUntilBusinessMs: null,
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: apples(2) }], priceMinor: 2 * config.currency.moneyScale,
      baseValueMinor: 2 * config.currency.moneyScale, couponId: null,
    };
    repeat.growth.existingBuyerPurchases = dailyCounterCeiling('repeat_sale', config);
    let spin = fresh();
    spin.wallet.cash = spin.ledgerOpeningCash = 20_000;
    const funded = send(spin, { type: 'InsertCoins', amountMinor: 300 });
    if (funded.ok) spin = funded.state;
    const bet = send(spin, { type: 'SetBet', symbolId: 'apple', amount: 1 });
    if (bet.ok) spin = bet.state;
    const started = send(spin, { type: 'StartSpin' });
    if (started.ok) spin = started.state;
    spin.growth.nonTeachingSpins = dailyCounterCeiling('independent_spin', config);
    const material = config.items.find((item) => item.kind === 'material')!;
    const surplus = withItems(fresh(), config, [{ defId: material.id }]);
    surplus.growth.surplusSoldQty = dailyCounterCeiling('clear_surplus', config);
    const surplusId = Object.values(surplus.inventory.items).find((item) => item.location === 'warehouse')!.id;

    const steps: Array<{ name: string; state: GameState; body: Body }> = [
      { name: '售果', state: sell, body: { type: 'SellFruit', fruitId: 'apple', qty: 1 } },
      { name: '配装售果', state: equipped, body: { type: 'SellFruit', fruitId: 'apple', qty: 1 } },
      { name: '交单', state: deliver, body: { type: 'DeliverOrder', orderId: 'or_000001' } },
      { name: '交流', state: talk, body: { type: 'DiscoverPreference', visitId: 'vs_000099' } },
      { name: '复购', state: repeat, body: { type: 'FulfillCommunityBasket', opportunityId: 'po_000001' } },
      { name: '开机', state: spin, body: { type: 'CompleteSpin', spinId: spin.machine.pendingSpin?.spinId ?? 'missing' } },
      { name: '卖闲置', state: surplus, body: { type: 'SellLowPrice', itemIds: [surplusId] } },
    ];
    for (const step of steps) {
      const before = {
        wallet: { ...step.state.wallet },
        fruits: { ...step.state.inventory.fruits },
        paidFruitBaseMinor: step.state.growth.paidFruitBaseMinor,
        equippedSaleMinor: step.state.growth.equippedSaleMinor,
        paidOrderCount: step.state.growth.paidOrderCount,
        existingBuyerPurchases: step.state.growth.existingBuyerPurchases,
        surplusSoldQty: step.state.growth.surplusSoldQty,
        nonTeachingSpins: step.state.growth.nonTeachingSpins,
      };
      const result = send(step.state, step.body);
      if (!result.ok) {
        expect(step.state.wallet, step.name).toEqual(before.wallet);
        expect(step.state.growth.paidFruitBaseMinor, step.name).toBe(before.paidFruitBaseMinor);
        expect(step.state.growth.equippedSaleMinor, step.name).toBe(before.equippedSaleMinor);
        expect(step.state.growth.paidOrderCount, step.name).toBe(before.paidOrderCount);
        expect(step.state.growth.existingBuyerPurchases, step.name).toBe(before.existingBuyerPurchases);
        expect(step.state.growth.surplusSoldQty, step.name).toBe(before.surplusSoldQty);
        expect(step.state.growth.nonTeachingSpins, step.name).toBe(before.nonTeachingSpins);
        expect(step.state.inventory.fruits, step.name).toEqual(before.fruits);
      } else {
        expect(reloadable(result.state), `${step.name} 接受后读不回`).toBe(true);
      }
    }
    expect(price).toBeGreaterThan(0);
  });

  it('A2 同一 dy 编号不能同时待领和在当天快照里，也不能和已领记录冲突，当天已领标记要和已领记录一致', () => {
    const same = fresh();
    openBoard(same, [card('dy:2026-11-14:1')]);
    same.tasks.carriedDailies = [carried('dy:2026-11-14:1', PREV)];
    expect(decodeEnvelope(envelope(same), { config }).ok).toBe(false);

    const claimedToo = fresh();
    openBoard(claimedToo, []);
    claimedToo.tasks.dailies.cards = [];
    claimedToo.tasks.carriedDailies = [carried('dy:2026-11-13:1', PREV)];
    claimedToo.tasks.carriedClaimed = ['dy:2026-11-13:1'];
    expect(decodeEnvelope(envelope(claimedToo), { config }).ok).toBe(false);

    const marked = fresh();
    openBoard(marked, [card('dy:2026-11-14:1')]);
    marked.tasks.dailies.claimed = ['dy:2026-11-14:1'];
    marked.tasks.carriedClaimed = [];
    marked.growth.paidFruitBaseMinor = card('dy:2026-11-14:1').goal;
    const unmarked = fresh();
    openBoard(unmarked, [card('dy:2026-11-14:1')]);
    unmarked.tasks.carriedClaimed = ['dy:2026-11-14:1'];
    expect(decodeEnvelope(envelope(marked), { config }).ok).toBe(true);
    expect(decodeEnvelope(envelope(unmarked), { config }).ok).toBe(false);
  });

  it('A3 同一分配日超过 3 条、奖励写错、阶段和奖励对不上、编号重复的待领都整份拒绝', () => {
    const four = fresh();
    openBoard(four, []);
    four.tasks.dailies.cards = [];
    four.tasks.carriedDailies = [1, 2, 3, 4].map((n) => carried(`dy:${PREV}:${n}`, PREV));
    expect(decodeEnvelope(envelope(four), { config }).ok).toBe(false);

    const wrong = fresh();
    openBoard(wrong, []);
    wrong.tasks.dailies.cards = [];
    wrong.tasks.carriedDailies = [carried(`dy:${PREV}:1`, PREV, 9)];
    expect(decodeEnvelope(envelope(wrong), { config }).ok).toBe(false);

    const mismatch = fresh();
    openBoard(mismatch, []);
    mismatch.tasks.dailies.cards = [];
    mismatch.tasks.carriedDailies = [carried(`dy:${PREV}:1`, PREV, 1, 'R2')];
    expect(decodeEnvelope(envelope(mismatch), { config }).ok).toBe(false);

    const duplicate = fresh();
    openBoard(duplicate, []);
    duplicate.tasks.dailies.cards = [];
    duplicate.tasks.carriedDailies = [carried(`dy:${PREV}:1`, PREV), carried(`dy:${PREV}:1`, PREV)];
    expect(decodeEnvelope(envelope(duplicate), { config }).ok).toBe(false);
  });

  it('A5 接单后插件加成会让交单现金溢出的订单不发完成订单卡，现金正常时照常发', () => {
    const order = (state: GameState) => {
      const person = config.customers.candidates[0]!;
      state.counters.customer = 1;
      state.counters.visit = 1;
      state.customers.byId.cu_000001 = {
        id: 'cu_000001', candidateKey: person.key, name: person.name,
        preference: { fruitId: 'apple', discovered: true, discoveredByVisitId: 'vs_000001' },
        joined: { visitId: 'vs_000001', seq: 0, method: 'gift' },
        fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
      };
      state.customers.visits.vs_000001 = {
        id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
        interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true }, endReason: 'converted',
      };
      state.counters.order = 1;
      state.inventory.fruits.apple = apples(8);
      state.orders.offered = ['or_000001'];
      state.orders.byId.or_000001 = {
        id: 'or_000001', templateId: config.orders.templates[0]!.id, status: 'offered', sourceKind: 'customer', customerId: 'cu_000001',
        demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
        reward: 100, penalty: 0, durationMs: 3_600_000, remainingMs: null, frozenAmount: 0,
      };
      return state.orders.byId.or_000001;
    };
    const tightBase = withItems(fresh(3), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
    expect(acceptedReward(tightBase, order(structuredClone(tightBase)), config)).toBe(103);
    let matched = 0;
    for (let n = 1; n <= 24 && matched === 0; n += 1) {
      const roomy = withItems(fresh(n), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
      order(roomy);
      roomy.wallet.cash = roomy.ledgerOpeningCash = 20_000;
      roomy.ledger = [];
      const opened = send(roomy, { type: 'Noop' });
      if (!opened.ok || !opened.state.tasks.dailies.cards.some((row) => row.template === 'fulfil')) continue;
      matched = n;
      const tight = withItems(fresh(n), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
      order(tight);
      tight.wallet.cash = tight.ledgerOpeningCash = Number.MAX_SAFE_INTEGER - 100;
      tight.ledger = [];
      const issued = send(tight, { type: 'Noop' });
      expect(issued.ok).toBe(true);
      if (issued.ok) expect(issued.state.tasks.dailies.cards.some((row) => row.template === 'fulfil')).toBe(false);
    }
    expect(matched).toBeGreaterThan(0);
    const probe = withItems(fresh(matched), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
    order(probe);
    probe.wallet.cash = probe.ledgerOpeningCash = Number.MAX_SAFE_INTEGER - 100;
    probe.ledger = [];
    expect(dailySetFits(probe, config, [{ template: 'fulfil', target: 1 }])).toBe(false);
  });

  it('A7 合法插件在仓库里且配装余额够就发配装售果卡，插件都卖掉了不发', () => {
    const prepare = (seed: number, warehouse: boolean) => {
      const state = reachR3(warehouse
        ? withItems(fresh(seed), config, [{ defId: 'ledger' }])
        : fresh(seed));
      state.inventory.fruits.apple = apples(8);
      state.growth.equippedFruit = { apple: apples(8) };
      state.wallet.cash = state.ledgerOpeningCash = 20_000;
      state.ledger = [];
      return state;
    };
    let saw = false;
    for (let n = 1; n <= 30; n += 1) {
      const opened = send(prepare(n, true), { type: 'Noop' });
      if (opened.ok && opened.state.tasks.dailies.cards.some((row) => row.template === 'equipped_sale')) saw = true;
    }
    expect(saw).toBe(true);
    const bare = send(prepare(1, false), { type: 'Noop' });
    expect(bare.ok && bare.state.tasks.dailies.cards.some((row: { template: DailyTemplateId }) => row.template === 'equipped_sale')).toBe(false);
  });
});
