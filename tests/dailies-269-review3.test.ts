// #269 续 3：E1–E4。这些断言描述修完后的行为；在 bd5fccf 上应当失败。
import { describe, expect, it } from 'vitest';
import { apply, createInitialState, dailyCounterCeiling } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const NEXT = '2026-11-15';
const PREV = '2026-11-13';

function fresh(seed = 1): GameState {
  const state = createInitialState({ sessionId: 'rev269c', seed: [269, 7, 3, seed], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.tasks.guide = false;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.inventory.items = {};
  state.machine.slots = Object.fromEntries(Object.keys(state.machine.slots).map((slot) => [slot, null]));
  state.counters.item = 0;
  state.wallet = { cash: 20_000, frozen: 0, recoveryOutstanding: 0 };
  state.ledgerOpeningCash = 20_000;
  state.ledger = [];
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
  return state;
}

type Body = Command extends infer C ? C extends Command ? Omit<C, 'meta'> : never : never;

function send(state: GameState, body: Body, today = DAY) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, { config, today });
}

function envelope(state: GameState) {
  return JSON.stringify(buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: 1, gameVersion: 'test',
    writer: { writerId: 'rev269c', writerGeneration: 1 },
  }));
}

function emptyBoard(state: GameState, day = DAY) {
  state.tasks.daily.day = day;
  state.tasks.dailies.legacyOpen = false;
  state.tasks.dailies.day = day;
  state.tasks.dailies.stage = 'R1';
  state.tasks.dailies.seed = state.rng;
  state.tasks.dailies.cards = [];
  state.tasks.dailies.claimed = [];
}

function apples(count: number): number {
  return count;
}

describe('#269 复核续 3', () => {
  it('E1 已领编号必须是不晚于今天的真实日期，今天的要和快照已领一一对应，合法历史已领不挡住次日分配', () => {
    const future = fresh();
    emptyBoard(future);
    future.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    expect(decodeEnvelope(envelope(future), { config }).ok).toBe(false);

    const todayClaimed = fresh();
    emptyBoard(todayClaimed);
    todayClaimed.tasks.carriedClaimed = ['dy:2026-11-14:1'];
    expect(decodeEnvelope(envelope(todayClaimed), { config }).ok).toBe(false);

    const impossible = fresh();
    emptyBoard(impossible);
    impossible.tasks.carriedClaimed = ['dy:2026-02-30:1'];
    expect(decodeEnvelope(envelope(impossible), { config }).ok).toBe(false);

    const history = fresh();
    emptyBoard(history);
    history.inventory.fruits.apple = 8;
    history.tasks.carriedClaimed = [`dy:${PREV}:1`];
    expect(decodeEnvelope(envelope(history), { config }).ok).toBe(true);
    const next = send(history, { type: 'Noop' }, NEXT);
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.state.tasks.dailies.cards.length).toBeGreaterThan(0);
    expect(next.state.tasks.dailies.cards.every((card) => card.id.startsWith(`dy:${NEXT}:`))).toBe(true);
    expect(next.state.tasks.dailies.cards.some((card) => next.state.tasks.carriedClaimed.includes(card.id))).toBe(false);
    expect(decodeEnvelope(envelope(next.state), { config }).ok).toBe(true);
  });

  it('E2 一次卖出会把累计值顶过上限时整单拒绝，钱和果都不变；小量卖出照常计数', () => {
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    const sell = fresh();
    sell.inventory.fruits.apple = 97;
    sell.growth.paidFruitBaseMinor = dailyCounterCeiling('sell_any', config);
    const sellBefore = { cash: sell.wallet.cash, apples: sell.inventory.fruits.apple, paid: sell.growth.paidFruitBaseMinor };
    const big = send(sell, { type: 'SellFruit', fruitId: 'apple', qty: 97 });
    expect(big.ok).toBe(false);
    expect(sell.wallet.cash).toBe(sellBefore.cash);
    expect(sell.inventory.fruits.apple).toBe(sellBefore.apples);
    expect(sell.growth.paidFruitBaseMinor).toBe(sellBefore.paid);

    const equipped = fresh();
    equipped.inventory.fruits.apple = 1000;
    equipped.growth.equippedFruit = { apple: 1000 };
    equipped.growth.equippedSaleMinor = dailyCounterCeiling('equipped_sale', config);
    const equippedBefore = {
      cash: equipped.wallet.cash,
      apples: equipped.inventory.fruits.apple,
      equipped: equipped.growth.equippedSaleMinor,
      balance: equipped.growth.equippedFruit.apple,
    };
    const bulk = send(equipped, { type: 'SellFruit', fruitId: 'apple', qty: 1000 });
    expect(bulk.ok).toBe(false);
    expect(equipped.wallet.cash).toBe(equippedBefore.cash);
    expect(equipped.inventory.fruits.apple).toBe(equippedBefore.apples);
    expect(equipped.growth.equippedSaleMinor).toBe(equippedBefore.equipped);
    expect(equipped.growth.equippedFruit.apple).toBe(equippedBefore.balance);

    const small = fresh();
    small.inventory.fruits.apple = 1;
    const paidBefore = small.growth.paidFruitBaseMinor;
    const once = send(small, { type: 'SellFruit', fruitId: 'apple', qty: 1 });
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    expect(once.state.growth.paidFruitBaseMinor - paidBefore).toBe(price);
    expect(once.state.inventory.fruits.apple).toBe(0);
    expect(apples(1)).toBe(1);
  });

  it('E3 日进度和快照分配日不一致的档整份拒绝，正常跨日完成未领的仍能领一次', () => {
    const broken = fresh();
    emptyBoard(broken);
    const scale = config.currency.moneyScale;
    broken.tasks.dailies.cards = [{
      id: `dy:${DAY}:1`, template: 'sell_any', target: 2, rewardCoins: 1, baseline: 0, goal: 2 * scale,
    }];
    broken.growth.paidFruitBaseMinor = 2 * scale;
    broken.tasks.daily.day = NEXT;
    expect(decodeEnvelope(envelope(broken), { config }).ok).toBe(false);

    let state = fresh();
    state.inventory.fruits.apple = 40;
    const opened = send(state, { type: 'Noop' });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    state = opened.state;
    const card = state.tasks.dailies.cards.find((row) => row.template === 'sell_any');
    expect(card).toBeTruthy();
    if (card === undefined) return;
    const sold = send(state, { type: 'SellFruit', fruitId: 'apple', qty: 40 });
    expect(sold.ok).toBe(true);
    if (!sold.ok) return;
    const rolled = send(sold.state, { type: 'Noop' }, NEXT);
    expect(rolled.ok).toBe(true);
    if (!rolled.ok) return;
    expect(rolled.state.tasks.carriedDailies.some((row) => row.id === card.id)).toBe(true);
    const paid = send(rolled.state, { type: 'ClaimTask', taskId: card.id }, NEXT);
    expect(paid.ok).toBe(true);
  });

  it('E4 交单会把售果累计值顶过上限时不发完成订单卡，累计值正常时照常发', () => {
    const person = config.customers.candidates[0]!;
    const withOrder = (seed: number, atCeiling: boolean) => {
      const state = fresh(seed);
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
      state.inventory.fruits.apple = 8;
      state.orders.offered = ['or_000001'];
      state.orders.byId.or_000001 = {
        id: 'or_000001', templateId: config.orders.templates[0]!.id, status: 'offered', sourceKind: 'customer', customerId: 'cu_000001',
        demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
        reward: 100, penalty: 0, durationMs: 3_600_000, remainingMs: null, frozenAmount: 0,
      };
      if (atCeiling) state.growth.paidFruitBaseMinor = dailyCounterCeiling('sell_any', config);
      return state;
    };
    let matched = 0;
    for (let n = 1; n <= 24 && matched === 0; n += 1) {
      const opened = send(withOrder(n, false), { type: 'Noop' });
      if (!opened.ok || !opened.state.tasks.dailies.cards.some((card) => card.template === 'fulfil')) continue;
      matched = n;
      const tight = send(withOrder(n, true), { type: 'Noop' });
      expect(tight.ok).toBe(true);
      if (tight.ok) expect(tight.state.tasks.dailies.cards.some((card) => card.template === 'fulfil')).toBe(false);
    }
    expect(matched).toBeGreaterThan(0);
  });
});
