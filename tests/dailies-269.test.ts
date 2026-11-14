// #269 阶段随机日任务：阶段列、快照、口径、预算、旧档和导入。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  apply,
  assignmentPending,
  firstRepairView,
  checkInvariants,
  createInitialState,
  createRng,
  dailyCardViews,
  dailyMetric,
  dailySetFits,
  DAILIES_RULE_VERSION,
  growthDailyStage,
  pinnedUpgradeMaterials,
  rollDailies,
  SCHEMA_VERSION,
  sellableFruit,
  surplusItemCount,
  TASKS,
} from '../src/domain';
import type { Command, GameConfig, GameState, GrowthStageId } from '../src/domain';
import { nextUpgradeStep } from '../src/domain/upgrade-rules';
import { buildEnvelope, decodeEnvelope, readHeader, SAVE_KEYS } from '../src/persistence/envelope';
import { migratePayload } from '../src/persistence/migrations';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { renderTasks } from '../src/ui/views/tasks';
import type { Ctx } from '../src/ui/ctx';
import { withItems } from './t4-helpers';
import { v2Driver } from './first-repair-helpers';
import { forceStop, newState, sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const NEXT = '2026-11-15';

function fresh(day = DAY): GameState {
  const state = createInitialState({ sessionId: 'd269', seed: [269, 1, 2, 3], config, createdOn: day });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.tasks.guide = false;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.inventory.items = {};
  state.counters.item = 0;
  state.wallet = { cash: 0, frozen: 0, recoveryOutstanding: 0 };
  state.ledgerOpeningCash = 0;
  state.ledger = [];
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
  return state;
}

type Body = Command extends infer C ? C extends Command ? Omit<C, 'meta'> : never : never;

function act(state: GameState, body: Body, today?: string, cfg: GameConfig = config): GameState {
  const result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, today === undefined ? { config: cfg } : { config: cfg, today });
  if (!result.ok) throw new Error(`${body.type} ${result.reason} ${result.detail ?? ''}`);
  const violations = checkInvariants(result.state, cfg);
  if (violations.length > 0) throw new Error(violations.join('\n'));
  return result.state;
}

function fail(state: GameState, body: Body, today?: string) {
  return apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } } as Command, today === undefined ? { config } : { config, today });
}

function fact(eventId: string) {
  return { eventId, seq: 1, businessMs: 0 };
}

function reach(state: GameState, stages: GrowthStageId[]): GameState {
  const next = state;
  next.growth.r1Spin = fact('spin');
  next.growth.r1Sale = fact('sale');
  next.growth.anchorSeq = 1;
  if (stages.includes('R1')) next.growth.stageR1 = fact('R1');
  if (stages.includes('R2')) next.growth.stageR2 = fact('R2');
  if (stages.includes('R3')) next.growth.stageR3 = fact('R3');
  if (stages.includes('R4')) next.growth.stageR4 = fact('R4');
  return next;
}

function applesFor(coins: number): number {
  const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
  const minor = coins * config.currency.moneyScale;
  if (minor % price !== 0) throw new Error(`苹果单价 ${price} 不能凑出 ${coins} 币`);
  return minor / price;
}

function giveApples(state: GameState, coins: number): void {
  state.inventory.fruits.apple = applesFor(coins);
}

function assign(state: GameState, day = DAY): GameState {
  return act(state, { type: 'Noop' }, day);
}

function member(id: string, name: string) {
  return {
    id,
    kind: 'ordinary' as const,
    originKind: 'fixture' as const,
    campaignId: null,
    inviteIndex: null,
    name,
    inCommunity: true,
    paidPurchases: 0,
    lastOfferedAtBusinessMs: null,
    dissatisfaction: 0,
    firstDemandProtectionUsed: false,
    serviceNote: '',
    leftNote: '',
    campaignReadyAtBusinessMs: null,
    misses: [],
    coupons: [],
    rewards: [],
  };
}

function page(state: GameState, tab: 'daily' | 'lifetime' = 'daily'): string {
  return renderTasks({ state, config, today: state.tasks.daily.day ?? DAY, ui: { taskTab: tab } } as Ctx);
}

describe('#269 阶段列', () => {
  it('R1 未达用 R1', () => {
    const state = assign(fresh());
    expect(growthDailyStage(state)).toBe('R1');
    expect(state.tasks.dailies.stage).toBe('R1');
    expect(state.tasks.dailies.ruleVersion).toBe(DAILIES_RULE_VERSION);
  });

  it('R2 未达但 R3 已达，仍用 R2', () => {
    const state = assign(reach(fresh(), ['R1', 'R3']));
    expect(growthDailyStage(state)).toBe('R2');
    expect(state.tasks.dailies.stage).toBe('R2');
    expect(state.growth.stageR3).not.toBeNull();
  });

  it('R1 和 R2 已达、R3 未达，用 R3', () => {
    const state = assign(reach(fresh(), ['R1', 'R2']));
    expect(state.tasks.dailies.stage).toBe('R3');
  });

  it('三个都达用 R4，R4 达成后仍用 R4', () => {
    expect(assign(reach(fresh(), ['R1', 'R2', 'R3'])).tasks.dailies.stage).toBe('R4');
    expect(assign(reach(fresh(), ['R1', 'R2', 'R3', 'R4'])).tasks.dailies.stage).toBe('R4');
  });
});

describe('#269 同一天不重抽', () => {
  it('刷新、重载、切追踪、当天升阶段都不重抽；次日用新阶段', () => {
    let state = fresh();
    giveApples(state, 2);
    state = assign(state);
    const cards = state.tasks.dailies.cards.map((card) => ({ ...card }));
    const seed = state.tasks.dailies.seed;
    expect(cards.length).toBeGreaterThan(0);
    state = act(state, { type: 'TrackGrowthStage', stage: 'R3' }, DAY);
    expect(state.tasks.dailies.cards).toEqual(cards);
    state = reach(state, ['R1']);
    state = act(state, { type: 'Noop' }, DAY);
    expect(state.tasks.dailies.stage).toBe('R1');
    expect(state.tasks.dailies.cards).toEqual(cards);
    const text = JSON.stringify(buildEnvelope(state, { seq: state.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'd269', writerGeneration: 1 } }));
    const loaded = decodeEnvelope(text, { config });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state.tasks.dailies.cards).toEqual(cards);
    expect(loaded.state.tasks.dailies.seed).toEqual(seed);
    const again = rollDailies(loaded.state, DAY, config);
    expect(again.tasks.dailies.cards).toEqual(cards);
    const tomorrow = assign(reach(loaded.state, ['R1', 'R2', 'R3']), NEXT);
    expect(tomorrow.tasks.dailies.day).toBe(NEXT);
    expect(tomorrow.tasks.dailies.stage).toBe('R4');
    expect(tomorrow.tasks.dailies.cards).not.toEqual(cards);
  });
});

describe('#269 进度从分配之后算', () => {
  it('分配前已经有大量开机和售果，新卡从 0 开始', () => {
    let state = fresh();
    giveApples(state, 8);
    state.growth.paidFruitBaseMinor = 500 * config.currency.moneyScale;
    state.growth.nonTeachingSpins = 500;
    state = assign(state);
    const card = state.tasks.dailies.cards.find((row) => row.template === 'sell_any');
    expect(card).toBeDefined();
    expect(dailyCardViews(state, config).find((row) => row.id === card!.id)?.progressText.startsWith('0 ')).toBe(true);
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(2) }, DAY);
    const view = dailyCardViews(state, config).find((row) => row.id === card!.id)!;
    expect(view.done).toBe(true);
    expect(state.growth.paidFruitBaseMinor).toBe(502 * config.currency.moneyScale);
    const before = state.wallet.cash;
    state = act(state, { type: 'ClaimTask', taskId: card!.id }, DAY);
    expect(state.wallet.cash - before).toBe(card!.rewardCoins * config.currency.moneyScale);
  });
});

describe('#269 资源不够就少发', () => {
  it('没有果、订单、客户、插件和机台分时一张卡都不发', () => {
    const state = assign(fresh());
    expect(state.tasks.dailies.cards).toEqual([]);
    expect(page(state)).toContain('今天暂无合适任务');
    expect(page(state)).toContain('可以继续做成长里的长期目标');
    expect(page(state)).toContain('不做也不影响长期目标');
  });

  it('水果只够一张售果卡时，不会凑满 3 张', () => {
    const state = fresh();
    giveApples(state, 2);
    const assigned = assign(state);
    expect(assigned.tasks.dailies.cards).toEqual([expect.objectContaining({ template: 'sell_any', target: 2, rewardCoins: 1 })]);
  });
});

describe('#269 共用库存和排除', () => {
  it('售果和配装售果共用同一批果；预留、教学果、已装插件和追踪材料不算可用', () => {
    const rich = reach(fresh(), ['R1', 'R2']);
    giveApples(rich, 6);
    rich.growth.equippedFruit = { apple: applesFor(6) };
    rich.inventory.items = withItems(fresh(), config, [{ defId: 'recycler', slot: config.components.slots[0]! }]).inventory.items;
    rich.machine.slots = withItems(fresh(), config, [{ defId: 'recycler', slot: config.components.slots[0]! }]).machine.slots;
    rich.counters.item = 1;
    expect(dailySetFits(rich, config, [
      { template: 'sell_any', target: 6 },
      { template: 'equipped_sale', target: 4 },
    ])).toBe(true);
    expect(dailySetFits(rich, config, [
      { template: 'sell_any', target: 6 },
      { template: 'equipped_sale', target: 4 },
      { template: 'sell_any', target: 6 },
    ])).toBe(false);
    const assigned = assign(rich);
    expect(assigned.tasks.dailies.stage).toBe('R3');
    expect(assigned.tasks.dailies.cards.map((card) => card.template).sort()).toEqual(['equipped_sale', 'sell_any']);

    const reserved = fresh();
    reserved.inventory.fruits.apple = 8;
    reserved.community.members.cu_000001 = member('cu_000001', '街坊甲');
    reserved.counters.customer = 1;
    reserved.community.campaign = {
      id: 'cp_000001', kind: 'bring-new', referrerId: 'cu_000001', targetMemberId: null,
      startedAtBusinessMs: 0, endsAtBusinessMs: 480_000, nextInviteAtBusinessMs: 120_000,
      invitesSent: 0, slots: 3, reservedApples: 8, deferredInvites: 0, sentAtBusinessMs: [], status: 'active',
    };
    expect(sellableFruit(reserved).apple).toBeUndefined();
    expect(dailySetFits(reserved, config, [{ template: 'sell_any', target: 2 }])).toBe(false);

    const teaching = fresh();
    giveApples(teaching, 2);
    teaching.growth.excludedFruit = { apple: teaching.inventory.fruits.apple ?? 0 };
    expect(sellableFruit(teaching).apple).toBeUndefined();
    expect(assign(teaching).tasks.dailies.cards).toEqual([]);

    const installed = withItems(fresh(), config, [{ defId: 'recycler', slot: config.components.slots[0]! }]);
    expect(surplusItemCount(installed, config)).toBe(0);
    expect(dailySetFits(installed, config, [{ template: 'clear_surplus', target: 1 }])).toBe(false);

    const pinned = withItems(fresh(), config, [{ defId: 'recycler', slot: config.components.slots[0]! }]);
    pinned.growth.tracked = 'R3';
    const component = Object.values(pinned.inventory.items).find((item) => item.kind === 'component');
    const step = component?.upgrade === null || component?.upgrade === undefined ? null : nextUpgradeStep(config, component.upgrade);
    expect(step).not.toBeNull();
    const need = step!.recipe[0]!;
    const stocked = withItems(pinned, config, Array.from({ length: need.qty }, () => ({ defId: need.itemId })));
    stocked.growth.tracked = 'R3';
    expect(pinnedUpgradeMaterials(stocked, config).get(need.itemId)).toBe(need.qty);
    expect(surplusItemCount(stocked, config)).toBe(0);
    const extra = withItems(stocked, config, [{ defId: need.itemId }]);
    extra.growth.tracked = 'R3';
    expect(surplusItemCount(extra, config)).toBe(1);
  });
});

describe('#269 资源花掉以后', () => {
  it('进度保留，写出缺口，已经达成的领奖权不撤销', () => {
    let state = fresh();
    giveApples(state, 4);
    state = assign(state);
    const card = state.tasks.dailies.cards[0]!;
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(1) }, DAY);
    const mid = dailyCardViews(state, config)[0]!;
    expect(mid.done).toBe(false);
    expect(mid.progressText.startsWith('0 ')).toBe(false);
    state.inventory.fruits.apple = 0;
    state.growth.equippedFruit = {};
    const gap = dailyCardViews(state, config)[0]!;
    expect(gap.progressText).toBe(mid.progressText);
    expect(gap.gap).toContain('可卖的水果不够');
    expect(page(state)).toContain('可卖的水果不够');
    expect(fail(state, { type: 'ClaimTask', taskId: card.id }, DAY).ok).toBe(false);

    let done = fresh();
    giveApples(done, 2);
    done = assign(done);
    const ready = done.tasks.dailies.cards[0]!;
    done = act(done, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(2) }, DAY);
    done.inventory.fruits.apple = 0;
    expect(dailyCardViews(done, config)[0]!.done).toBe(true);
    const cash = done.wallet.cash;
    done = act(done, { type: 'ClaimTask', taskId: ready.id }, DAY);
    expect(done.wallet.cash - cash).toBe(ready.rewardCoins * config.currency.moneyScale);
  });
});

describe('#269 统计口径', () => {
  it('卖出水果：付费按基础价计，教学果不计', () => {
    let state = fresh();
    giveApples(state, 2);
    state = assign(state);
    const card = state.tasks.dailies.cards.find((row) => row.template === 'sell_any')!;
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(2) }, DAY);
    expect(dailyMetric(state, 'sell_any') - card.baseline).toBe(2 * config.currency.moneyScale);
    let teaching = fresh();
    giveApples(teaching, 4);
    teaching = assign(teaching);
    const before = teaching.growth.paidFruitBaseMinor;
    teaching.growth.excludedFruit = { apple: applesFor(2) };
    teaching = act(teaching, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(2) }, DAY);
    expect(teaching.growth.paidFruitBaseMinor).toBe(before);
  });

  it('完成订单：不同的付费订单才计，只卖果不计', () => {
    const cfg = { ...config, features: { ...config.features, publicOrders: true } };
    let state = fresh();
    giveApples(state, 6);
    state.wallet.cash = state.ledgerOpeningCash = 1_000;
    state.orders.offered = ['or_000001'];
    state.orders.byId.or_000001 = {
      id: 'or_000001', templateId: cfg.orders.templates[0]!.id, status: 'offered', sourceKind: 'public', customerId: null,
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
      reward: 100, penalty: 0, durationMs: cfg.orders.templates[0]!.durationMs, remainingMs: null, frozenAmount: 0,
    };
    state.counters.order = 1;
    state = act(state, { type: 'Noop' }, DAY, cfg);
    expect(state.tasks.dailies.cards.some((card) => card.template === 'fulfil')).toBe(true);
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: 1 }, DAY, cfg);
    expect(state.growth.paidOrderCount).toBe(0);
    state = act(state, { type: 'AcceptOrder', orderId: 'or_000001' }, DAY, cfg);
    state = act(state, { type: 'DeliverOrder', orderId: 'or_000001' }, DAY, cfg);
    expect(state.growth.paidOrderCount).toBe(1);
  });

  it('街坊交流：不同来访各算一次，同一次来访再交流不计', () => {
    let state = fresh();
    const candidate = config.customers.candidates[0]!;
    state.customers.byId.cu_000001 = {
      id: 'cu_000001', candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: 'apple', discovered: false, discoveredByVisitId: null },
      joined: null, fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
    };
    state.counters.customer = 1;
    state = assign(state);
    expect(state.tasks.dailies.cards.map((card) => card.template)).toEqual(['revisit']);
    state = act(state, { type: 'StartCustomerFlow' }, DAY);
    while (state.customers.activeVisitId === null) state = act(state, { type: 'Tick', deltaMs: 1000, online: true }, DAY);
    const visitId = state.customers.activeVisitId!;
    state = act(state, { type: 'DiscoverPreference', visitId }, DAY);
    expect(state.growth.visitConversations).toEqual([visitId]);
    const progressed = dailyCardViews(state, config)[0]!;
    expect(progressed.done).toBe(true);
    state = act(state, { type: 'DiscoverPreference', visitId }, DAY);
    expect(state.growth.visitConversations).toEqual([visitId]);
    expect(dailyCardViews(state, config)[0]!.progressText).toBe(progressed.progressText);
  });

  it('熟客复购：已有买家的新付费机会才计，第一笔购买不计', () => {
    const basket = (id: string, memberId: string) => ({
      id, memberId, kind: 'ordinary' as const, status: 'pending' as const, orderId: null,
      visibleAtBusinessMs: 0, pendingExpiresAtBusinessMs: 43_200_000, acceptedAtBusinessMs: null, fulfillExpiresAtBusinessMs: null,
      legacy: false, serviceRecorded: false, blockedUntilBusinessMs: null,
      demands: [{ kind: 'fruit' as const, fruitId: 'apple', qty: applesFor(2) }], priceMinor: 280, baseValueMinor: 200, couponId: null,
    });
    let buyer = fresh();
    giveApples(buyer, 4);
    buyer.community.members.cu_000001 = { ...member('cu_000001', '街坊甲'), paidPurchases: 1 };
    buyer.growth.paidOpportunities = { cu_000001: ['po_old'] };
    buyer.community.opportunities.po_000001 = basket('po_000001', 'cu_000001');
    buyer.community.openIds = ['po_000001'];
    buyer.community.opportunitySerial = 1;
    buyer.counters.customer = 1;
    buyer = assign(reach(buyer, ['R1']));
    expect(buyer.tasks.dailies.cards.some((card) => card.template === 'repeat_sale')).toBe(true);
    const before = buyer.growth.existingBuyerPurchases;
    buyer = act(buyer, { type: 'FulfillCommunityBasket', opportunityId: 'po_000001' }, DAY);
    expect(buyer.growth.existingBuyerPurchases).toBe(before + 1);

    let first = fresh();
    giveApples(first, 4);
    first.community.members.cu_000002 = member('cu_000002', '街坊乙');
    first.community.opportunities.po_000002 = basket('po_000002', 'cu_000002');
    first.community.openIds = ['po_000002'];
    first.counters.customer = 1;
    first = act(first, { type: 'FulfillCommunityBasket', opportunityId: 'po_000002' }, DAY);
    expect(first.growth.existingBuyerPurchases).toBe(0);
  });

  it('自己开机：非教学开奖才计，教学开奖不计', () => {
    const played = v2Driver();
    played.ok(firstRepairView(played.s()).parts.find((part) => part.role === 'drive')!.repair!);
    played.ok({ type: 'BuyFirstRepairBox' });
    while (played.s().boxes !== null) played.ok({ type: 'Tick', deltaMs: 1000, online: true });
    played.ok(firstRepairView(played.s()).parts.find((part) => part.role === 'power')!.repair!);
    played.ok({ type: 'InsertCoins', amountMinor: 100 });
    played.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    played.ok({ type: 'StartSpin' });
    played.ok({ type: 'CompleteSpin', spinId: played.s().machine.pendingSpin!.spinId });
    expect(played.s().growth.nonTeachingSpins).toBe(0);
    played.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    played.fund();
    played.ok({ type: 'StartSpin' });
    played.ok({ type: 'CompleteSpin', spinId: played.s().machine.pendingSpin!.spinId });
    expect(played.s().growth.nonTeachingSpins).toBe(1);
  });
});

describe('#269 整理闲置口径', () => {
  it('卖掉多余的材料才计数，正在追踪的升级材料卖掉也不计数', () => {
    let state = withItems(fresh(), config, [{ defId: 'recycler', slot: config.components.slots[0]! }]);
    state.growth.tracked = 'R3';
    const component = Object.values(state.inventory.items).find((item) => item.kind === 'component')!;
    const step = nextUpgradeStep(config, component.upgrade!)!;
    const need = step.recipe[0]!;
    state = withItems(state, config, Array.from({ length: need.qty + 1 }, () => ({ defId: need.itemId })));
    state.growth.tracked = 'R3';
    const mats = Object.values(state.inventory.items).filter((item) => item.defId === need.itemId && item.location === 'warehouse');
    expect(mats.length).toBe(need.qty + 1);
    state = act(state, { type: 'SellLowPrice', itemIds: [mats[0]!.id] });
    expect(state.growth.surplusSoldQty).toBe(1);
    const rest = Object.values(state.inventory.items).filter((item) => item.defId === need.itemId);
    state = act(state, { type: 'SellLowPrice', itemIds: rest.map((item) => item.id) });
    expect(state.growth.surplusSoldQty).toBe(1);
  });
});

describe('#269 配装产出余额', () => {
  it('有合法插件的开机把整果记入余额，付费卖出先冲教学果再冲这份余额', () => {
    const cfg = forceStop(config, config.machine.cells.find((cell) => cell.symbolId === 'apple')!.id);
    const once = (source: GameState): GameState => {
      let state = source;
      state.wallet.cash = state.ledgerOpeningCash = 50_000;
      state.ledger = [];
      state = act(state, { type: 'InsertCoins', amountMinor: 5_000 }, undefined, cfg);
      state = act(state, { type: 'SetBet', symbolId: 'apple', amount: 1 }, undefined, cfg);
      state = act(state, { type: 'StartSpin' }, undefined, cfg);
      return act(state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin!.spinId }, undefined, cfg);
    };
    const bare = once(fresh());
    expect(bare.growth.equippedFruit).toEqual({});
    expect(bare.machine.lastSpin?.componentSnapshot).toEqual([]);

    let armed = withItems(fresh(), config, [{ defId: 'ledger', slot: config.components.slots[0]! }]);
    armed.wallet.cash = armed.ledgerOpeningCash = 50_000;
    armed.ledger = [];
    armed = act(armed, { type: 'InsertCoins', amountMinor: 20_000 });
    for (const symbol of config.machine.symbols) armed = act(armed, { type: 'SetBet', symbolId: symbol.id, amount: 1 });
    for (let i = 0; i < 40 && Object.values(armed.growth.equippedFruit).every((qty) => qty === 0); i++) {
      armed = act(armed, { type: 'StartSpin' });
      armed = act(armed, { type: 'CompleteSpin', spinId: armed.machine.pendingSpin!.spinId });
    }
    expect(armed.machine.lastSpin?.componentSnapshot.length).toBeGreaterThan(0);
    expect(Object.values(armed.growth.equippedFruit).some((qty) => qty > 0)).toBe(true);

    armed.inventory.fruits.apple = 10;
    armed.growth.excludedFruit = { apple: 3 };
    armed.growth.equippedFruit = { apple: 5 };
    const paidBefore = armed.growth.paidFruitBaseMinor;
    const sold = act(armed, { type: 'SellFruit', fruitId: 'apple', qty: 4 });
    const price = config.fruits.find((fruit) => fruit.id === 'apple')!.priceMinor;
    expect(sold.growth.equippedFruit.apple).toBe(4);
    expect(sold.growth.equippedSaleMinor).toBe(price);
    expect(sold.growth.paidFruitBaseMinor - paidBefore).toBe(price);
  });
});

describe('#269 发奖只发生一次', () => {
  it('日切、重载、跨阶段、时钟回拨、同一天的旧任务都不重复发奖', () => {
    let state = fresh();
    giveApples(state, 2);
    state = assign(state);
    const card = state.tasks.dailies.cards[0]!;
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(2) }, DAY);
    const cash = state.wallet.cash;
    state = act(state, { type: 'ClaimTask', taskId: card.id }, DAY);
    expect(state.wallet.cash - cash).toBe(card.rewardCoins * config.currency.moneyScale);
    expect(fail(state, { type: 'ClaimTask', taskId: card.id }, DAY)).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    state = act(state, { type: 'TrackGrowthStage', stage: 'R2' }, DAY);
    state = reach(state, ['R1', 'R2', 'R3']);
    expect(fail(state, { type: 'ClaimTask', taskId: card.id }, DAY)).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    const text = JSON.stringify(buildEnvelope(state, { seq: state.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'd269', writerGeneration: 1 } }));
    const loaded = decodeEnvelope(text, { config });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(fail(loaded.state, { type: 'ClaimTask', taskId: card.id }, DAY)).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    const next = act(loaded.state, { type: 'Noop' }, NEXT);
    expect(fail(next, { type: 'ClaimTask', taskId: card.id }, NEXT)).toMatchObject({ ok: false, reason: 'E_TASK_NOT_READY' });
    expect(fail(next, { type: 'ClaimTask', taskId: card.id }, DAY)).toMatchObject({ ok: false, reason: 'E_TASK_DATE_ROLLBACK' });
    expect(next.wallet.cash).toBe(loaded.state.wallet.cash);

    const old = newState(config);
    old.tasks.daily.day = DAY;
    old.tasks.dailies.legacyOpen = true;
    old.tasks.daily.counters.spins = 10;
    old.flags.firstUpgradeCompleted = true;
    const claimed = act(old, { type: 'ClaimTask', taskId: 'daily-spins-10' }, DAY);
    expect(claimed.tasks.dailies.cards).toEqual([]);
    expect(fail(claimed, { type: 'ClaimTask', taskId: 'daily-spins-10' }, DAY)).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    expect(claimed.tasks.dailies.legacyOpen).toBe(true);
  });
});

describe('#269 保存失败', () => {
  it('不显示完成，不发钱，状态不变', () => {
    let state = fresh();
    giveApples(state, 2);
    state = assign(state);
    const card = state.tasks.dailies.cards[0]!;
    state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: applesFor(2) }, DAY);
    const ready = state;
    let allow = false;
    const store = createStore({
      initial: ready,
      config,
      today: () => DAY,
      persist: () => (allow ? 'committed' : 'rejected'),
    });
    const cmd = { type: 'ClaimTask' as const, taskId: card.id, meta: store.nextMeta()! };
    expect(store.dispatch(cmd)).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(store.getState()).toEqual(ready);
    expect(store.getState().wallet.cash).toBe(ready.wallet.cash);
    expect(store.getState().tasks.dailies.claimed).toEqual([]);
    allow = true;
    expect(store.dispatch(cmd).ok).toBe(true);
    expect(store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(store.getState().wallet.cash - ready.wallet.cash).toBe(card.rewardCoins * config.currency.moneyScale);
  });
});

describe('#269 旧档迁移', () => {
  it('当天旧日任务和领奖记录保留到日切；完成未领的日切后还能领；旧长期任务、已领 ID、初心和维修计数都不变；新档没有旧长期表', () => {
    const old = newState(config);
    old.tasks.daily.day = DAY;
    old.tasks.daily.counters = { ...old.tasks.daily.counters, spins: 30, fruitSpins: 4 };
    old.tasks.daily.claimed = ['daily-spins-10'];
    old.tasks.lifetime.spins = 500;
    old.tasks.lifetime.fruitSpins = 7;
    old.tasks.claimed = ['lifetime-spins-500'];
    old.stats.recoveryClaims = 2;
    old.stats.recoveryGranted = 400;
    old.flags.firstUpgradeCompleted = true;
    const raw = JSON.parse(JSON.stringify(old)) as GameState & { tasks: GameState['tasks']; growth: GameState['growth'] };
    raw.schemaVersion = 17;
    delete (raw.tasks as { dailies?: unknown }).dailies;
    delete (raw.tasks as { legacyDailyPending?: unknown }).legacyDailyPending;
    delete (raw.tasks as { legacyDailyClaimed?: unknown }).legacyDailyClaimed;
    delete (raw.growth as { equippedFruit?: unknown }).equippedFruit;
    delete (raw.growth as { paidOrderCount?: unknown }).paidOrderCount;
    delete (raw.growth as { existingBuyerPurchases?: unknown }).existingBuyerPurchases;
    delete (raw.growth as { equippedSaleMinor?: unknown }).equippedSaleMinor;
    delete (raw.growth as { surplusSoldQty?: unknown }).surplusSoldQty;
    delete (raw.growth as { nonTeachingSpins?: unknown }).nonTeachingSpins;
    delete (raw.tasks as { carriedDailies?: unknown }).carriedDailies;
    delete (raw.tasks as { carriedClaimed?: unknown }).carriedClaimed;
    const migrated = migratePayload(raw, 17, SCHEMA_VERSION);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.detail);
    const state = migrated.value as GameState;
    expect(state.schemaVersion).toBe(18);
    expect(state.tasks.carriedDailies).toEqual([]);
    expect(state.tasks.carriedClaimed).toEqual([]);
    expect(state.tasks.dailies.legacyOpen).toBe(true);
    expect(state.tasks.dailies.cards).toEqual([]);
    expect(state.tasks.daily.day).toBe(DAY);
    expect(state.tasks.daily.claimed).toEqual(['daily-spins-10']);
    expect(state.tasks.daily.counters.spins).toBe(30);
    expect(state.tasks.lifetime.fruitSpins).toBe(7);
    expect(state.tasks.claimed).toEqual(['lifetime-spins-500']);
    expect(state.stats.recoveryClaims).toBe(2);
    expect(state.stats.recoveryGranted).toBe(400);
    expect(checkInvariants(state, config)).toEqual([]);
    const sameDay = act(state, { type: 'Noop' }, DAY);
    expect(sameDay.tasks.dailies.legacyOpen).toBe(true);
    expect(sameDay.tasks.dailies.cards).toEqual([]);
    expect(page(sameDay, 'lifetime')).toContain('旧版任务');
    const rolled = act(sameDay, { type: 'Noop' }, NEXT);
    expect(rolled.tasks.dailies.legacyOpen).toBe(false);
    expect(rolled.tasks.dailies.day).toBe(NEXT);
    const pending = rolled.tasks.legacyDailyPending.find((row) => row.taskId === 'daily-spins-30');
    expect(pending).toMatchObject({ day: DAY, rewardCoins: 3 });
    expect(rolled.tasks.legacyDailyPending.some((row) => row.taskId === 'daily-spins-10')).toBe(false);
    const cash = rolled.wallet.cash;
    const paid = act(rolled, { type: 'ClaimTask', taskId: `legacy-daily:${DAY}:daily-spins-30` }, NEXT);
    expect(paid.wallet.cash - cash).toBe(3 * config.currency.moneyScale);
    expect(fail(paid, { type: 'ClaimTask', taskId: `legacy-daily:${DAY}:daily-spins-30` }, NEXT)).toMatchObject({ ok: false, reason: 'E_TASK_ALREADY_CLAIMED' });
    expect(paid.tasks.lifetime.fruitSpins).toBe(7);
    expect(paid.stats.recoveryClaims).toBe(2);
    expect(TASKS.some((task) => task.id === 'lifetime-spins-500')).toBe(true);
    expect(paid.tasks.claimed).toContain('lifetime-spins-500');

    const newer = fresh();
    expect(newer.growth.legacyLifetime).toBe(false);
    expect(page(assign(newer))).not.toContain('旧版任务');
    expect(fail(newer, { type: 'ClaimTask', taskId: 'lifetime-spins-500' }, DAY)).toMatchObject({ ok: false, reason: 'E_TASK_NOT_READY' });
  });
});

describe('#269 导入', () => {
  it('坏的日任务快照整份拒绝，原档不变；旧版本读到 18 是 too-new，不写槽', () => {
    let state = fresh();
    giveApples(state, 2);
    state = assign(state);
    const original = JSON.stringify(buildEnvelope(state, { seq: state.seq, savedAt: 1, gameVersion: 'test', writer: { writerId: 'd269', writerGeneration: 1 } }));
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, original);
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: state.seq }));
    const header = readHeader(original, 17);
    expect(header.ok).toBe(false);
    if (!header.ok) expect(header.failure).toBe('too-new');
    const oldGame = new SaveManager({ storage, config, gameVersion: 'test', now: () => 1, currentVersion: 17 });
    expect(oldGame.load().kind).toBe('too-new');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);

    const cases: Array<(copy: GameState) => void> = [
      (copy) => { copy.tasks.dailies.cards[0]!.target = -1; },
      (copy) => { copy.tasks.dailies.cards[0]!.template = 'nope' as 'sell_any'; },
      (copy) => { copy.tasks.dailies.stage = 'R9' as 'R1'; },
      (copy) => { copy.tasks.dailies.cards[0]!.baseline = -5; },
      (copy) => { copy.tasks.dailies.seed = { algo: 'sfc32', s: [-1, 0, 0, 0] }; },
      (copy) => { copy.growth.equippedFruit = { apple: -1 }; },
    ];
    for (const mutate of cases) {
      const copy = structuredClone(state);
      mutate(copy);
      const bad = JSON.stringify(buildEnvelope(copy, { seq: copy.seq, savedAt: 2, gameVersion: 'test', writer: { writerId: 'd269', writerGeneration: 2 } }));
      expect(decodeEnvelope(bad, { config }).ok).toBe(false);
    }
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(original);
    expect(assignmentPending(state, DAY, config)).toBe(false);
  });
});
