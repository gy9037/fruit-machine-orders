// #269 阶段随机每日任务。统计只读 #209/#267/#268 已经记下的事实和事件，不另造状态机。
//
// 替实现定下的规则：
// - 日键沿用 tasks.daily.day。今天不大于已处理日键时不分配、不把进度记进新的一天。
// - 随机数用 deriveRng(主 RNG, `dailies:dailies-v1:<日键>`)，不推进主 RNG，和开奖分开。
//   抽出的卡和这份种子一起写入存档。同一天再进来直接读快照，所以刷新、重载、切追踪、当天升阶段都不重抽。
// - 售果卡共用库存：卖出的合格果同时推进「卖出水果」和「配装售果」（如果这笔果在配装余额里）。
//   两张卡要的是累计进度，不是各锁一份库存。交货和保证金则独占：同一笔订单或同一批果不能许给两张互斥的交货。
// - 同一种卡如果发了两张，目标前后相接。卖到第一张的目标只完成第一张，第二张要再卖一份。
// - 教学没完成、并且不是旧档时，先不分配，避免教学当天被空卡锁死。教学完成后的下一次带日键的命令再分配。
// - 追踪「机台初成」时，还没到 2 级的已有插件的下一级配方材料不算闲置。没追踪或追踪别的阶段时不锁材料。
// - 复购按「已经买过的人，新的一笔付费购买机会」计数。同一个人的两笔不同机会算两下。首购不算。
// - 配装产出余额：非教学开奖如果开局快照里有插件，产出的整果记入该水果的余额。
//   startSpin 已经拒绝不合法配装，快照非空就表示这局带着合法安装的插件。
//   扣果时先冲教学排除余额，再按水果 id 冲配装余额。只有实收大于 0 的卖出才把冲到的数量算进配装售果。

import type { GameConfig } from './config';
import { itemBasePrice } from './boxes';
import { coinsNeeded, creditBalance } from './credit';
import { isCalendarDate } from './daily-income';
import { availableFruit } from './fruit-reserve';
import { exceedsDailyCeiling, dailyCounterCeiling } from './daily-ceiling';
import { DAILIES_PILOT, DAILIES_RULE_VERSION, DAILY_STAGE_INDEX, DAILY_TEMPLATE_IDS } from './growth-dailies-pilot';
import type { DailyTemplateId, DailyTemplateSpec } from './growth-dailies-pilot';
import type { HandlerResult } from './machine';
import { addLedger } from './machine';
import { orderCanBeFulfilled } from './order-gate';
import { deriveRng, isRngState, pickWeighted } from './rng';
import type { RngState } from './rng';
import { lowPriceQuote } from './shop';
import { guideFactsComplete, TASKS, tasksOnDate } from './tasks';
import type { TaskCounters } from './types';
import { nextUpgradeStep } from './upgrade-rules';
import type { DailyBoard, DailyCard, GameState, GrowthStageId, LegacyDailyEntitlement } from './types';

const STAGE_IDS: readonly GrowthStageId[] = ['R1', 'R2', 'R3', 'R4'];
const TEMPLATE_SET = new Set<string>(DAILY_TEMPLATE_IDS);

export function emptyDailyBoard(legacyOpen = false): DailyBoard {
  return {
    ruleVersion: DAILIES_RULE_VERSION,
    day: null,
    stage: null,
    seed: null,
    cards: [],
    recentDays: [],
    legacyOpen,
    claimed: [],
  };
}

/** v17 没有日任务快照。旧的当天任务先留着，完成未领的要等到日切再收成待领权益，避免和当天的旧领奖各付一次。 */
export function migrateDailyFields(tasks: GameState['tasks']): Pick<GameState['tasks'], 'dailies' | 'legacyDailyPending' | 'legacyDailyClaimed'> {
  return {
    dailies: emptyDailyBoard(tasks.daily.day !== null),
    legacyDailyPending: [],
    legacyDailyClaimed: [],
  };
}

function stageIndex(stage: GrowthStageId): number {
  return DAILY_STAGE_INDEX[stage];
}

export { dailyCounterCeiling, exceedsDailyCeiling } from './daily-ceiling';

function templateSpec(id: DailyTemplateId): DailyTemplateSpec {
  const found = DAILIES_PILOT.templates.find((row) => row.id === id);
  if (found === undefined) throw new Error(`未知日任务模板 ${id}`);
  return found;
}

function scaleOf(config: GameConfig): number {
  return config.currency.moneyScale;
}

function stepOf(spec: DailyTemplateSpec, target: number, config: GameConfig): number {
  return spec.unit === 'value' ? target * scaleOf(config) : target;
}

export function dailyMetric(state: GameState, template: DailyTemplateId): number {
  const growth = state.growth;
  switch (template) {
    case 'sell_any': return growth.paidFruitBaseMinor;
    case 'fulfil': return growth.paidOrderCount;
    case 'revisit': return growth.visitConversations.length;
    case 'repeat_sale': return growth.existingBuyerPurchases;
    case 'equipped_sale': return growth.equippedSaleMinor;
    case 'clear_surplus': return growth.surplusSoldQty;
    case 'independent_spin': return growth.nonTeachingSpins;
    default: return 0;
  }
}

function unitPrice(config: GameConfig, fruitId: string): number {
  return config.fruits.find((fruit) => fruit.id === fruitId)?.priceMinor ?? 0;
}

/** 可卖整果：库存减去活动预留，再减去教学排除。 */
export function sellableFruit(state: GameState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [fruitId, qty] of Object.entries(state.inventory.fruits)) {
    const n = Math.max(0, availableFruit(state, fruitId) - (state.growth.excludedFruit[fruitId] ?? 0));
    if (n > 0) out[fruitId] = n;
  }
  return out;
}

/** 配装产出里还没卖掉、并且现在仍可卖的部分。 */
export function equippedSellable(state: GameState, sellable: Record<string, number> = sellableFruit(state)): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [fruitId, qty] of Object.entries(state.growth.equippedFruit)) {
    const n = Math.min(qty, sellable[fruitId] ?? 0);
    if (n > 0) out[fruitId] = n;
  }
  return out;
}

function valueOf(map: Record<string, number>, config: GameConfig): number {
  let total = 0;
  for (const [fruitId, qty] of Object.entries(map)) total += qty * unitPrice(config, fruitId);
  return total;
}

function spendableCash(state: GameState): number {
  return Math.max(0, state.wallet.cash - state.wallet.frozen - state.growth.campaignPaymentReservedMinor);
}

/** 再开 `points` 分需要从钱包另拿的钱。已经在机台里的分不占这笔钱。 */
function cashForSpins(state: GameState, config: GameConfig, points: number): number | null {
  if (points <= 0) return 0;
  const credit = creditBalance(state, config);
  if (credit !== null && state.machine.credit !== null) {
    const need = coinsNeeded(state.machine.credit.value, credit.rate, points);
    return Number.isSafeInteger(need) ? need : null;
  }
  const cost = points * config.machine.bet.coinMinor;
  return Number.isSafeInteger(cost) ? cost : null;
}

function itemIncome(config: GameConfig, defId: string, kind: GameState['inventory']['items'][string]['kind']): number {
  const quote = lowPriceQuote(config, defId);
  if (quote !== null && quote.unitPrice > 0) return quote.unitPrice;
  if (config.catalogId === null && config.features.sellItemChannel) {
    const sample = { id: 'price', defId, kind, quality: 'green', location: 'warehouse' as const, slot: null, source: { kind: 'tutorial' as const }, upgrade: null };
    return itemBasePrice(sample, config) ?? 0;
  }
  return 0;
}

/** 追踪机台初成时，已有插件升到下一级要的材料。其他追踪不锁。 */
export function pinnedUpgradeMaterials(state: GameState, config: GameConfig): Map<string, number> {
  const need = new Map<string, number>();
  if (state.growth.tracked !== 'R3') return need;
  for (const item of Object.values(state.inventory.items)) {
    if (item.kind !== 'component' || item.upgrade === null || item.upgrade.level >= 2) continue;
    const step = nextUpgradeStep(config, item.upgrade);
    if (step === null) continue;
    for (const row of step.recipe) need.set(row.itemId, (need.get(row.itemId) ?? 0) + row.qty);
  }
  return need;
}

function warehouseCounts(state: GameState, config: GameConfig): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of Object.values(state.inventory.items)) {
    if (item.location !== 'warehouse') continue;
    if (item.source.kind === 'tutorial' && item.kind === 'material') continue;
    if (itemIncome(config, item.defId, item.kind) <= 0) continue;
    counts.set(item.defId, (counts.get(item.defId) ?? 0) + 1);
  }
  return counts;
}

export function surplusItemCount(state: GameState, config: GameConfig): number {
  const pin = pinnedUpgradeMaterials(state, config);
  let total = 0;
  for (const [defId, qty] of warehouseCounts(state, config)) total += Math.max(0, qty - (pin.get(defId) ?? 0));
  return total;
}

interface Delivery {
  key: string;
  fulfil: boolean;
  repeat: boolean;
  fruit: Record<string, number>;
  items: Record<string, number>;
  deposit: number;
}

function collectDeliveries(state: GameState, config: GameConfig): Delivery[] {
  const list: Delivery[] = [];
  for (const id of [...state.orders.offered, ...state.orders.active]) {
    const order = state.orders.byId[id];
    if (order === undefined || !orderCanBeFulfilled(state, order, config)) continue;
    const fruit: Record<string, number> = {};
    const items: Record<string, number> = {};
    for (const demand of order.demands) {
      if (demand.kind === 'fruit') fruit[demand.fruitId] = (fruit[demand.fruitId] ?? 0) + demand.qty;
      else items[demand.defId] = (items[demand.defId] ?? 0) + demand.qty;
    }
    const opp = Object.values(state.community.opportunities).find((row) => row.orderId === id && (row.status === 'pending' || row.status === 'accepted'));
    const prior = opp === undefined ? 0 : (state.growth.paidOpportunities[opp.memberId]?.length ?? 0);
    const member = opp === undefined ? undefined : state.community.members[opp.memberId];
    const repeat = member !== undefined && (member.paidPurchases >= 1 || prior >= 1);
    list.push({
      key: `order:${id}`,
      fulfil: true,
      repeat,
      fruit,
      items,
      deposit: order.status === 'offered' ? order.penalty + config.orders.acceptReserveMinor : 0,
    });
  }
  for (const opp of Object.values(state.community.opportunities)) {
    if (opp.status !== 'pending' || opp.orderId !== null || opp.priceMinor <= 0) continue;
    const member = state.community.members[opp.memberId];
    const prior = state.growth.paidOpportunities[opp.memberId]?.length ?? 0;
    if (member === undefined || (member.paidPurchases < 1 && prior < 1)) continue;
    const fruit: Record<string, number> = {};
    let fruitValue = 0;
    let equippedValue = 0;
    for (const demand of opp.demands) {
      if (demand.kind !== 'fruit') continue;
      fruit[demand.fruitId] = (fruit[demand.fruitId] ?? 0) + demand.qty;
      const teaching = Math.min(state.growth.excludedFruit[demand.fruitId] ?? 0, demand.qty);
      const left = demand.qty - teaching;
      const price = unitPrice(config, demand.fruitId);
      fruitValue += left * price;
      equippedValue += Math.min(state.growth.equippedFruit[demand.fruitId] ?? 0, left) * price;
    }
    if (exceedsDailyCeiling(state.growth.paidFruitBaseMinor + fruitValue, 'sell_any', config)) continue;
    if (exceedsDailyCeiling(state.growth.equippedSaleMinor + equippedValue, 'equipped_sale', config)) continue;
    if (exceedsDailyCeiling(state.growth.existingBuyerPurchases + 1, 'repeat_sale', config)) continue;
    list.push({ key: opp.id, fulfil: false, repeat: true, fruit, items: {}, deposit: 0 });
  }
  return list;
}

interface Need {
  saleMinor: number;
  equippedMinor: number;
  fulfil: number;
  revisit: number;
  repeat: number;
  surplus: number;
  spinPoints: number;
}

function emptyNeed(): Need {
  return { saleMinor: 0, equippedMinor: 0, fulfil: 0, revisit: 0, repeat: 0, surplus: 0, spinPoints: 0 };
}

function addNeed(need: Need, template: DailyTemplateId, target: number, config: GameConfig): Need {
  const spec = templateSpec(template);
  const step = stepOf(spec, target, config);
  const next = { ...need };
  if (template === 'sell_any') next.saleMinor += step;
  else if (template === 'equipped_sale') next.equippedMinor += step;
  else if (template === 'fulfil') next.fulfil += step;
  else if (template === 'revisit') next.revisit += step;
  else if (template === 'repeat_sale') next.repeat += step;
  else if (template === 'clear_surplus') next.surplus += step;
  else next.spinPoints += step * config.machine.bet.min;
  return next;
}

function cloneQty(map: Record<string, number>): Record<string, number> {
  return { ...map };
}

function takeQty(map: Record<string, number>, fruitId: string, qty: number): Record<string, number> | null {
  const have = map[fruitId] ?? 0;
  if (qty > have) return null;
  const next = { ...map };
  const left = have - qty;
  if (left > 0) next[fruitId] = left;
  else delete next[fruitId];
  return next;
}

function takeMap(map: Record<string, number>, need: Record<string, number>): Record<string, number> | null {
  let next = map;
  for (const [id, qty] of Object.entries(need)) {
    const taken = takeQty(next, id, qty);
    if (taken === null) return null;
    next = taken;
  }
  return next;
}

function surplusAfter(warehouse: Map<string, number>, pin: Map<string, number>): number {
  let total = 0;
  for (const [defId, qty] of warehouse) total += Math.max(0, qty - (pin.get(defId) ?? 0));
  return total;
}

/** 这一组卡能不能用当前资源一起做完。售果指标共用库存；交货独占果、物品和保证金。 */
function ownsLegalPlugin(state: GameState): boolean {
  return Object.values(state.inventory.items).some((item) => {
    if (item.kind !== 'component') return false;
    if (item.location === 'warehouse') return true;
    return item.location === 'installed' && item.slot !== null && state.machine.slots[item.slot] === item.id;
  });
}

export function dailySetFits(state: GameState, config: GameConfig, cards: readonly { template: DailyTemplateId; target: number }[]): boolean {
  for (const card of cards) {
    const step = stepOf(templateSpec(card.template), card.target, config);
    if (exceedsDailyCeiling(dailyMetric(state, card.template) + step, card.template, config)) return false;
  }
  let need = emptyNeed();
  for (const card of cards) need = addNeed(need, card.template, card.target, config);
  if (need.equippedMinor > 0 && !ownsLegalPlugin(state)) return false;
  if (Object.keys(state.customers.byId).length < need.revisit) return false;
  const spinCash = cashForSpins(state, config, need.spinPoints);
  if (spinCash === null || spinCash > spendableCash(state)) return false;
  let cash = spendableCash(state) - spinCash;
  const fruit = sellableFruit(state);
  if (state.growth.equippedSaleMinor >= dailyCounterCeiling('equipped_sale', config)) {
    for (const [fruitId, qty] of Object.entries(state.growth.equippedFruit)) {
      if (qty > 0) delete fruit[fruitId];
    }
  }
  const equipped = equippedSellable(state, fruit);
  const warehouse = warehouseCounts(state, config);
  const pin = pinnedUpgradeMaterials(state, config);
  const options = collectDeliveries(state, config);
  const search = (index: number, fulfilLeft: number, repeatLeft: number, fruitLeft: Record<string, number>, equippedLeft: Record<string, number>, items: Map<string, number>, cashLeft: number): boolean => {
    if (fulfilLeft <= 0 && repeatLeft <= 0) {
      if (valueOf(fruitLeft, config) < need.saleMinor) return false;
      if (valueOf(equippedLeft, config) < need.equippedMinor) return false;
      return surplusAfter(items, pin) >= need.surplus;
    }
    if (index >= options.length) return false;
    if (search(index + 1, fulfilLeft, repeatLeft, fruitLeft, equippedLeft, items, cashLeft)) return true;
    const delivery = options[index];
    if (delivery === undefined) return false;
    const useFulfil = fulfilLeft > 0 && delivery.fulfil;
    const useRepeat = repeatLeft > 0 && delivery.repeat;
    if (!useFulfil && !useRepeat) return false;
    if (delivery.deposit > cashLeft) return false;
    const nextFruit = takeMap(fruitLeft, delivery.fruit);
    if (nextFruit === null) return false;
    let nextEquipped = equippedLeft;
    for (const [fruitId, qty] of Object.entries(delivery.fruit)) {
      const taken = takeQty(nextEquipped, fruitId, Math.min(qty, nextEquipped[fruitId] ?? 0));
      if (taken === null) return false;
      nextEquipped = taken;
    }
    let nextItems = items;
    for (const [defId, qty] of Object.entries(delivery.items)) {
      if ((nextItems.get(defId) ?? 0) < qty) return false;
      nextItems = new Map(nextItems);
      const left = (nextItems.get(defId) ?? 0) - qty;
      if (left > 0) nextItems.set(defId, left);
      else nextItems.delete(defId);
    }
    return search(index + 1, fulfilLeft - (useFulfil ? 1 : 0), repeatLeft - (useRepeat ? 1 : 0), nextFruit, nextEquipped, nextItems, cashLeft - delivery.deposit);
  };
  return search(0, need.fulfil, need.repeat, fruit, equipped, warehouse, cash);
}

function counterOf(counters: TaskCounters, metric: string): number {
  if (Object.hasOwn(counters, metric)) return counters[metric as keyof TaskCounters];
  return 0;
}

function harvestLegacy(tasks: GameState['tasks']): GameState['tasks'] {
  if (!tasks.dailies.legacyOpen || tasks.daily.day === null) return tasks;
  const day = tasks.daily.day;
  const pending = [...tasks.legacyDailyPending];
  const known = new Set<string>([...tasks.legacyDailyClaimed, ...pending.map((row) => `${row.day}:${row.taskId}`)]);
  for (const task of TASKS) {
    if (task.category !== 'daily' || tasks.daily.claimed.includes(task.id)) continue;
    const key = `${day}:${task.id}`;
    if (known.has(key)) continue;
    if (counterOf(tasks.daily.counters, task.metric) < task.target) continue;
    pending.push({ day, taskId: task.id, rewardCoins: task.rewardCoins });
    known.add(key);
  }
  return { ...tasks, legacyDailyPending: pending };
}

function harvestStaged(state: GameState, tasks: GameState['tasks']): GameState['tasks'] {
  const board = tasks.dailies;
  if (board.legacyOpen || board.day === null || board.stage === null) return tasks;
  const carried = [...tasks.carriedDailies];
  const claimed = new Set(tasks.carriedClaimed);
  for (const card of board.cards) {
    if (board.claimed.includes(card.id) || claimed.has(card.id) || carried.some((row) => row.id === card.id)) continue;
    if (dailyMetric(state, card.template) < card.goal) continue;
    carried.push({ day: board.day, id: card.id, template: card.template, rewardCoins: card.rewardCoins, stage: board.stage });
  }
  return { ...tasks, carriedDailies: carried };
}

function rememberDay(tasks: GameState['tasks']): GameState['tasks'] {
  const board = tasks.dailies;
  const templates = board.cards.map((card) => card.template);
  const recentDays = board.day === null || templates.length === 0
    ? board.recentDays
    : [...board.recentDays, { day: board.day, templates }].slice(-2);
  return {
    ...tasks,
    dailies: { ...emptyDailyBoard(false), recentDays },
  };
}

function mayAssign(state: GameState): boolean {
  // 新档等教学领域事实完成后再分配。旧档 legacyLifetime 为真，日切后可以直接进新池。
  return state.growth.legacyLifetime || guideFactsComplete(state);
}

function drawCards(state: GameState, config: GameConfig, stage: GrowthStageId, seed: RngState, recent: ReadonlySet<string>, day: string): DailyCard[] {
  const index = stageIndex(stage);
  const rewardCoins = DAILIES_PILOT.rewardCoinsByStage[index] ?? 0;
  const pool = DAILIES_PILOT.templates.flatMap((spec) => {
    const target = spec.targets[index] ?? 0;
    const weight = spec.weights[index] ?? 0;
    if (target <= 0 || weight <= 0) return [];
    const scaled = recent.has(spec.id) ? weight : weight * 2;
    return [{ spec, target, weight: scaled }];
  });
  const chosen: { template: DailyTemplateId; target: number }[] = [];
  let rng = seed;
  const take = (allowRepeat: boolean): boolean => {
    const open = pool.filter((row) => {
      if (!allowRepeat && chosen.some((card) => card.template === row.spec.id)) return false;
      return dailySetFits(state, config, [...chosen, { template: row.spec.id, target: row.target }]);
    });
    if (open.length === 0) return false;
    const draw = pickWeighted(rng, open.map((row) => row.weight));
    rng = draw.rng;
    const picked = open[draw.value];
    if (picked === undefined) return false;
    chosen.push({ template: picked.spec.id, target: picked.target });
    return true;
  };
  while (chosen.length < DAILIES_PILOT.maxCards && take(false)) { /* 先抽不同模板 */ }
  while (chosen.length < DAILIES_PILOT.maxCards && take(true)) { /* 类型不够再补同一种 */ }
  const cursor = new Map<DailyTemplateId, number>();
  const cards: DailyCard[] = [];
  for (const card of chosen) {
    const spec = templateSpec(card.template);
    const step = stepOf(spec, card.target, config);
    const baseline = cursor.get(card.template) ?? dailyMetric(state, card.template);
    const goal = baseline + step;
    const cap = dailyCounterCeiling(card.template, config);
    if (!Number.isSafeInteger(baseline) || !Number.isSafeInteger(goal) || baseline > cap || goal > cap) continue;
    const id = `dy:${day}:${cards.length + 1}`;
    const reserved = new Set<string>([
      ...state.tasks.carriedClaimed,
      ...state.tasks.carriedDailies.map((row) => row.id),
    ]);
    if (reserved.has(id)) continue;
    cursor.set(card.template, goal);
    cards.push({
      id,
      template: card.template,
      target: card.target,
      rewardCoins,
      baseline,
      goal,
    });
  }
  return cards;
}

function dailyStage(state: GameState): GrowthStageId {
  // 与 growthDailyStage 同一条链。写在这里是为了不和 growth.ts 互相引用。
  if (state.growth.stageR1 === null) return 'R1';
  if (state.growth.stageR2 === null) return 'R2';
  if (state.growth.stageR3 === null) return 'R3';
  return 'R4';
}

function assignBoard(state: GameState, today: string, config: GameConfig): DailyBoard {
  const stage = dailyStage(state);
  const seed = deriveRng(state.rng, `dailies:${DAILIES_RULE_VERSION}:${today}`);
  const recent = new Set(state.tasks.dailies.recentDays.flatMap((row) => row.templates));
  return {
    ruleVersion: DAILIES_RULE_VERSION,
    day: today,
    stage,
    seed,
    cards: drawCards(state, config, stage, seed, recent, today),
    recentDays: state.tasks.dailies.recentDays,
    legacyOpen: false,
    claimed: [],
  };
}

/**
 * 日切和当天第一次分配。已经有当天快照时原样返回。
 * 时钟回拨不分配。旧固定日任务还占着今天时也不发新卡。
 */
export function rollDailies(state: GameState, today: string | undefined, config: GameConfig): GameState {
  if (!isCalendarDate(today)) return state;
  if (state.tasks.daily.day !== null && today < state.tasks.daily.day) return state;
  if (state.tasks.dailies.day !== null && today < state.tasks.dailies.day) return state;
  let tasks = state.tasks;
  const advanceDaily = tasks.daily.day !== null && today > tasks.daily.day;
  const advanceSnapshot = tasks.dailies.day !== null && today > tasks.dailies.day;
  if (advanceDaily || advanceSnapshot) {
    if (advanceDaily) tasks = harvestLegacy(tasks);
    tasks = harvestStaged(state, tasks);
    tasks = rememberDay(tasks);
    tasks = tasksOnDate(tasks, today);
  }
  let next = tasks === state.tasks ? state : { ...state, tasks };
  if (next.tasks.dailies.legacyOpen) return next;
  if (next.tasks.dailies.day === today) return next;
  if (!mayAssign(next)) return next;
  return { ...next, tasks: { ...next.tasks, dailies: assignBoard(next, today, config) } };
}

/** 打开任务页时用。不读墙钟，由调用方传入今天。 */
export function assignmentPending(state: GameState, today: string | undefined, config: GameConfig): boolean {
  return rollDailies(state, today, config).tasks !== state.tasks;
}

const TITLES: Record<DailyTemplateId, string> = {
  sell_any: '卖出水果',
  fulfil: '完成订单',
  revisit: '和街坊聊聊',
  repeat_sale: '熟客再来买',
  equipped_sale: '卖掉配装产出的果',
  clear_surplus: '整理闲置',
  independent_spin: '自己开机',
};

const ROUTES: Record<DailyTemplateId, { route: string; routeLabel: string }> = {
  sell_any: { route: 'inventory', routeLabel: '去库存' },
  fulfil: { route: 'orders', routeLabel: '去订单' },
  revisit: { route: 'reception', routeLabel: '去接待' },
  repeat_sale: { route: 'phone', routeLabel: '去手机' },
  equipped_sale: { route: 'inventory', routeLabel: '去库存' },
  clear_surplus: { route: 'inventory', routeLabel: '去库存' },
  // #297：右上角「去机台」到了机台就收起。这张卡完没完成仍看 dailyMetric，不看提示是否展开。
  independent_spin: { route: 'machine', routeLabel: '去机台' },
};

export interface DailyCardView {
  id: string;
  template: DailyTemplateId;
  title: string;
  progressText: string;
  progress: number;
  target: number;
  rewardCoins: number;
  done: boolean;
  claimed: boolean;
  gap: string;
  route: string;
  routeLabel: string;
  showRoute: boolean;
}

function remainingFits(state: GameState, config: GameConfig, template: DailyTemplateId, remaining: number): boolean {
  if (remaining <= 0) return true;
  const spec = templateSpec(template);
  const target = spec.unit === 'value' ? Math.ceil(remaining / scaleOf(config)) : remaining;
  return dailySetFits(state, config, [{ template, target }]);
}

function gapText(template: DailyTemplateId): string {
  switch (template) {
    case 'sell_any': return '可卖的水果不够。教学果和预留的苹果不算。';
    case 'fulfil': return '现在没有足够能交、也付得起保证金的订单。';
    case 'revisit': return '认识的街坊不够，或者还没有人可以再来。';
    case 'repeat_sale': return '还没有已经买过、并且现在能交货的报价。';
    case 'equipped_sale': return '带配装来源的可售果不够。';
    case 'clear_surplus': return '能卖掉的闲置不够。已装插件、预留和正在追踪的升级材料不算。';
    case 'independent_spin': return '可用的机台分不够，订单保证金也不能拿来开机。';
    default: return '现在做不完这张卡。';
  }
}

export function dailyCardViews(state: GameState, config: GameConfig): DailyCardView[] {
  const board = state.tasks.dailies;
  return board.cards.map((card) => {
    const spec = TEMPLATE_SET.has(card.template) ? templateSpec(card.template) : null;
    const now = spec === null ? 0 : dailyMetric(state, card.template);
    const step = spec === null ? card.target : stepOf(spec, card.target, config);
    const start = card.goal - step;
    const gained = Math.max(0, Math.min(step, now - start));
    const done = now >= card.goal;
    const claimed = board.claimed.includes(card.id);
    const same = board.cards.filter((row) => row.template === card.template);
    const index = same.findIndex((row) => row.id === card.id);
    const previous = index > 0 ? same[index - 1] : undefined;
    const waiting = previous !== undefined && now < previous.goal;
    const shown = spec?.unit === 'value' ? gained / scaleOf(config) : gained;
    const progressText = waiting
      ? `第 ${index} 张完成后开始算`
      : spec?.unit === 'value'
        ? `${formatCoins(shown)} / ${card.target} 币`
        : `${gained} / ${card.target}`;
    const baseTitle = TITLES[card.template] ?? card.template;
    const feasible = done || waiting || spec === null || remainingFits(state, config, card.template, card.goal - now);
    const route = ROUTES[card.template];
    return {
      id: card.id,
      template: card.template,
      title: index > 0 ? `${baseTitle}（第 ${index + 1} 张）` : baseTitle,
      progressText,
      progress: shown,
      target: card.target,
      rewardCoins: card.rewardCoins,
      done,
      claimed,
      gap: done || waiting || feasible ? '' : gapText(card.template),
      route: route?.route ?? 'growth',
      routeLabel: route?.routeLabel ?? '去看看',
      showRoute: !done && !claimed,
    };
  });
}

function formatCoins(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function legacyEntitlementId(row: LegacyDailyEntitlement): string {
  return `legacy-daily:${row.day}:${row.taskId}`;
}

export function claimDailyReward(state: GameState, taskId: string, today: string | undefined, config: GameConfig): HandlerResult | null {
  if (typeof taskId !== 'string' || (!taskId.startsWith('dy:') && !taskId.startsWith('legacy-daily:'))) return null;
  const rolled = rollDailies(state, today, config);
  if (!isCalendarDate(today) || (rolled.tasks.daily.day !== null && today < rolled.tasks.daily.day) || today !== rolled.tasks.daily.day) {
    return { ok: false, reason: 'E_TASK_DATE_ROLLBACK' };
  }
  if (taskId.startsWith('legacy-daily:')) return claimLegacy(rolled, taskId, config);
  if (rolled.tasks.dailies.legacyOpen) return { ok: false, reason: 'E_TASK_NOT_READY' };
  const live = claimCard(rolled, taskId, config);
  if (live.ok || live.reason === 'E_TASK_ALREADY_CLAIMED') return live;
  return claimCarried(rolled, taskId, config);
}

function pay(state: GameState, amountCoins: number, ref: string, taskId: string, config: GameConfig, tasks: GameState['tasks']): HandlerResult {
  const amount = amountCoins * config.currency.moneyScale;
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(cash)) return { ok: false, reason: 'E_INVALID_PARAMS' };
  const next = addLedger({ ...state, tasks, wallet: { ...state.wallet, cash } }, state.seq + 1, amount, 'task_reward', ref);
  return { ok: true, state: next, events: [{ type: 'TaskRewardClaimed', seq: state.seq + 1, taskId, amount }], ref };
}

function claimCarried(state: GameState, taskId: string, config: GameConfig): HandlerResult {
  if (state.tasks.dailies.legacyOpen) return { ok: false, reason: 'E_TASK_NOT_READY' };
  if (state.tasks.carriedClaimed.includes(taskId)) return { ok: false, reason: 'E_TASK_ALREADY_CLAIMED' };
  const row = state.tasks.carriedDailies.find((item) => item.id === taskId);
  if (row === undefined) return { ok: false, reason: 'E_TASK_NOT_READY' };
  const tasks: GameState['tasks'] = {
    ...state.tasks,
    carriedDailies: state.tasks.carriedDailies.filter((item) => item.id !== taskId),
    carriedClaimed: [...state.tasks.carriedClaimed, taskId],
  };
  return pay(state, row.rewardCoins, `task:daily:${row.day}:${row.id}`, taskId, config, tasks);
}

function claimCard(state: GameState, taskId: string, config: GameConfig): HandlerResult {
  if (state.tasks.dailies.legacyOpen) return { ok: false, reason: 'E_TASK_NOT_READY' };
  const card = state.tasks.dailies.cards.find((row) => row.id === taskId);
  if (card === undefined || state.tasks.dailies.day === null) return { ok: false, reason: 'E_TASK_NOT_READY' };
  if (state.tasks.dailies.claimed.includes(card.id)) return { ok: false, reason: 'E_TASK_ALREADY_CLAIMED' };
  if (dailyMetric(state, card.template) < card.goal) return { ok: false, reason: 'E_TASK_NOT_READY' };
  const tasks: GameState['tasks'] = {
    ...state.tasks,
    dailies: { ...state.tasks.dailies, claimed: [...state.tasks.dailies.claimed, card.id] },
  };
  return pay(state, card.rewardCoins, `task:daily:${state.tasks.dailies.day}:${card.id}`, card.id, config, tasks);
}

function claimLegacy(state: GameState, taskId: string, config: GameConfig): HandlerResult {
  const parts = taskId.split(':');
  const key = parts.length >= 3 ? `${parts[1]}:${parts.slice(2).join(':')}` : '';
  if (state.tasks.legacyDailyClaimed.includes(key)) return { ok: false, reason: 'E_TASK_ALREADY_CLAIMED' };
  const row = state.tasks.legacyDailyPending.find((item) => legacyEntitlementId(item) === taskId);
  if (row === undefined) return { ok: false, reason: 'E_TASK_NOT_READY' };
  const tasks: GameState['tasks'] = {
    ...state.tasks,
    legacyDailyPending: state.tasks.legacyDailyPending.filter((item) => legacyEntitlementId(item) !== taskId),
    legacyDailyClaimed: [...state.tasks.legacyDailyClaimed, key],
  };
  return pay(state, row.rewardCoins, `task:legacy-daily:${key}`, taskId, config, tasks);
}

export function dailyRewardReady(state: GameState, config: GameConfig): boolean {
  if (state.tasks.legacyDailyPending.length > 0 || state.tasks.carriedDailies.length > 0) return true;
  return dailyCardViews(state, config).some((card) => card.done && !card.claimed);
}

/** 存档里已经处理过的最晚日期。任务日、快照日、日薪日和最近任务日都算。 */
function dayHighWater(state: GameState): string | null {
  const candidates = [
    state.tasks.daily.day,
    state.tasks.dailies.day,
    state.flags.dailyIncomeDate,
    ...state.tasks.dailies.recentDays.map((row) => row.day),
  ];
  let water: string | null = null;
  for (const day of candidates) {
    if (!isCalendarDate(day)) continue;
    if (water === null || day > water) water = day;
  }
  return water;
}

function legacyTask(taskId: string) {
  return TASKS.find((task) => task.id === taskId && task.category === 'daily');
}

/** 快照、待领权益和配装余额不合法时，整份存档拒绝。 */
export function dailySnapshotErrors(state: GameState, config?: GameConfig): string[] {
  const errors: string[] = [];
  const board = state.tasks.dailies;
  const tasks = state.tasks;
  if (board === undefined || tasks.legacyDailyPending === undefined || tasks.legacyDailyClaimed === undefined || tasks.carriedDailies === undefined || tasks.carriedClaimed === undefined) {
    errors.push('日任务快照缺失');
    return errors;
  }
  if (board.ruleVersion !== DAILIES_RULE_VERSION) errors.push('日任务规则版本无效');
  if (board.day !== null && !isCalendarDate(board.day)) errors.push('日任务日期无效');
  if (board.stage !== null && !STAGE_IDS.includes(board.stage)) errors.push('日任务阶段无效');
  if (board.seed !== null && !isRngState(board.seed)) errors.push('日任务种子无效');
  if (board.cards.length > DAILIES_PILOT.maxCards) errors.push('日任务超过 3 张');
  if (board.day === null && (board.cards.length > 0 || board.stage !== null || board.seed !== null)) errors.push('未分配的日任务却带有快照');
  if (board.day !== null && !board.legacyOpen && (board.stage === null || board.seed === null)) errors.push('日任务快照缺阶段或种子');
  if (board.legacyOpen && (board.day !== null || board.cards.length > 0 || board.stage !== null || board.seed !== null)) errors.push('旧日任务和新卡不能同一天并存');
  if (board.day !== null && tasks.daily.day !== board.day) errors.push('日进度和日任务分配日不一致');
  if (new Set(board.cards.map((card) => card.id)).size !== board.cards.length) errors.push('日任务卡重复');
  if (new Set(board.claimed).size !== board.claimed.length || board.claimed.some((id) => !board.cards.some((card) => card.id === id))) {
    errors.push('日任务领奖记录无效');
  }
  const cursor = new Map<string, number>();
  for (const card of board.cards) {
    if (!TEMPLATE_SET.has(card.template) || board.stage === null) {
      errors.push('日任务模板无效');
      continue;
    }
    const spec = templateSpec(card.template);
    const expected = spec.targets[stageIndex(board.stage)];
    const reward = DAILIES_PILOT.rewardCoinsByStage[stageIndex(board.stage)];
    if (card.target !== expected || card.target <= 0) errors.push('日任务目标无效');
    if (card.rewardCoins !== reward || card.rewardCoins < 0) errors.push('日任务奖励无效');
    if (!Number.isSafeInteger(card.baseline) || card.baseline < 0 || !Number.isSafeInteger(card.goal) || card.goal < card.baseline) {
      errors.push('日任务累计值无效');
      continue;
    }
    if (config !== undefined && (card.baseline > dailyCounterCeiling(card.template, config) || card.goal > dailyCounterCeiling(card.template, config))) {
      errors.push('日任务基线或终点超过安全余量');
    }
    if (config !== undefined) {
      const step = stepOf(spec, card.target, config);
      const previous = cursor.get(card.template);
      if (previous === undefined) {
        if (card.goal - card.baseline !== step) errors.push('日任务目标与累计值不一致');
      } else if (card.baseline !== previous || card.goal - previous !== step) {
        errors.push('日任务同模板累计值不连续');
      }
      cursor.set(card.template, card.goal);
    }
  }
  // 最近任务日是已经离开的分配日，必须早于当前任务日，并且按时间往后排。
  // 两个任务日都空时，正常对局还没有留下最近任务日。
  // 日薪日不在这里和任务日对齐：日键为空时它仍是已领编号的日期参照，发薪日期也可以晚于任务日。
  const taskDay = board.day ?? tasks.daily.day;
  let previousRecent: string | null = null;
  for (const row of board.recentDays) {
    if (!isCalendarDate(row.day) || row.templates.some((id) => !TEMPLATE_SET.has(id))) errors.push('日任务最近模板无效');
    if (!isCalendarDate(row.day)) continue;
    if (taskDay === null) errors.push('没有任务日时不能有最近任务日');
    else if (row.day >= taskDay) errors.push('最近任务日不早于当前任务日');
    if (previousRecent !== null && row.day <= previousRecent) errors.push('最近任务日没有按时间往后排');
    previousRecent = row.day;
  }
  if (board.recentDays.length > 2) errors.push('日任务最近模板超过两天');
  const pendingKeys = tasks.legacyDailyPending.map((row) => `${row.day}:${row.taskId}`);
  if (new Set(pendingKeys).size !== pendingKeys.length) errors.push('旧日任务待领重复');
  for (const row of tasks.legacyDailyPending) {
    const task = legacyTask(row.taskId);
    if (!isCalendarDate(row.day) || task === undefined || row.rewardCoins !== task.rewardCoins) errors.push('旧日任务待领无效');
    if (tasks.daily.day !== null && row.day === tasks.daily.day && tasks.daily.claimed.includes(row.taskId)) errors.push('待领权益与已领的当天旧日任务冲突');
    if (board.legacyOpen && task !== undefined) errors.push('待领权益与当天旧日任务冲突');
  }
  const carriedIds = tasks.carriedDailies.map((row) => row.id);
  if (new Set(carriedIds).size !== carriedIds.length) errors.push('日切待领重复');
  const water = dayHighWater(state);
  if (water === null && (tasks.carriedDailies.length > 0 || tasks.carriedClaimed.length > 0)) {
    errors.push('没有日期参照时不能有日任务待领或已领');
  }
  const cardIds = new Set(board.cards.map((card) => card.id));
  const idOf = /^dy:(\d{4}-\d{2}-\d{2}):([1-3])$/;
  for (const card of board.cards) {
    if (!idOf.test(card.id) || !card.id.startsWith(`dy:${board.day}:`)) errors.push('当天日任务编号无效');
    if (tasks.carriedClaimed.includes(card.id)) errors.push('当天卡和已领记录不一致');
  }
  for (const row of tasks.carriedDailies) {
    const matched = idOf.exec(row.id);
    if (!isCalendarDate(row.day) || !TEMPLATE_SET.has(row.template) || !STAGE_IDS.includes(row.stage) || matched === null || matched[1] !== row.day) errors.push('日切待领无效');
    else if (row.rewardCoins !== DAILIES_PILOT.rewardCoinsByStage[stageIndex(row.stage)]) errors.push('日切待领奖励无效');
    const pendingBound = board.day ?? water;
    if (pendingBound !== null && !(row.day < pendingBound)) errors.push('日切待领不是更早的分配日');
    if (cardIds.has(row.id) || board.claimed.includes(row.id) || tasks.carriedClaimed.includes(row.id)) errors.push('日切待领和当天或已领记录冲突');
  }
  if (new Set(tasks.carriedClaimed).size !== tasks.carriedClaimed.length) errors.push('日切已领重复');
  const byDay = new Map<string, { rewards: number[]; claimed: string[]; stage: GrowthStageId | null }>();
  const dayGroup = (day: string) => {
    const found = byDay.get(day);
    if (found !== undefined) return found;
    const created = { rewards: [] as number[], claimed: [] as string[], stage: null as GrowthStageId | null };
    byDay.set(day, created);
    return created;
  };
  for (const row of tasks.carriedDailies) {
    const group = dayGroup(row.day);
    group.rewards.push(row.rewardCoins);
    if (group.stage !== null && group.stage !== row.stage) errors.push('同一天待领阶段不一致');
    group.stage = row.stage;
  }
  const claimedToday: string[] = [];
  for (const id of tasks.carriedClaimed) {
    const matched = idOf.exec(id);
    const day = matched?.[1];
    if (matched === null || !isCalendarDate(day)) {
      errors.push('日切已领编号无效');
      continue;
    }
    if (water === null || day > water || (board.day === null && day >= water)) {
      errors.push(water === null ? '没有日期参照时不能有日任务已领' : '日切已领晚于已处理日期');
      continue;
    }
    if (board.day !== null && day === board.day) claimedToday.push(id);
    else dayGroup(day).claimed.push(id);
  }
  if (claimedToday.length > 0) {
    const recorded = new Set(claimedToday);
    const marked = new Set(board.claimed);
    if (recorded.size !== claimedToday.length || recorded.size !== marked.size || [...marked].some((id) => !recorded.has(id))) {
      errors.push('当天已领记录和快照不一致');
    }
  }
  for (const [, group] of byDay) {
    const count = group.rewards.length + group.claimed.length;
    if (count > DAILIES_PILOT.maxCards) errors.push('同一天待领超过 3 条');
    if (group.stage !== null) {
      const unit = DAILIES_PILOT.rewardCoinsByStage[stageIndex(group.stage)] ?? 0;
      const sum = group.rewards.reduce((total, reward) => total + reward, 0) + group.claimed.length * unit;
      if (sum > unit * DAILIES_PILOT.maxCards) errors.push('同一天奖励超过上限');
    }
  }
  if (new Set(tasks.legacyDailyClaimed).size !== tasks.legacyDailyClaimed.length) errors.push('旧日任务已领重复');
  for (const key of tasks.legacyDailyClaimed) {
    const [day, taskId] = key.split(':');
    const task = taskId === undefined ? undefined : legacyTask(taskId);
    if (!isCalendarDate(day) || task === undefined || pendingKeys.includes(key)) errors.push('旧日任务已领记录无效');
  }
  for (const [fruitId, qty] of Object.entries(state.growth.equippedFruit)) {
    const held = state.inventory.fruits[fruitId] ?? 0;
    const teaching = state.growth.excludedFruit[fruitId] ?? 0;
    if (!Number.isSafeInteger(qty) || qty < 0 || qty > Math.max(0, held - teaching)) errors.push(`配装产出余额 ${fruitId} 无效`);
  }
  const ceilings: Array<[DailyTemplateId, number]> = [
    ['sell_any', state.growth.paidFruitBaseMinor],
    ['equipped_sale', state.growth.equippedSaleMinor],
    ['fulfil', state.growth.paidOrderCount],
    ['repeat_sale', state.growth.existingBuyerPurchases],
    ['clear_surplus', state.growth.surplusSoldQty],
    ['independent_spin', state.growth.nonTeachingSpins],
    ['revisit', state.growth.visitConversations.length],
  ];
  for (const [template, value] of ceilings) {
    if (!Number.isSafeInteger(value) || value < 0) errors.push(`日任务计数 ${template} 无效`);
    else if (config !== undefined && value > dailyCounterCeiling(template, config)) errors.push(`日任务计数 ${template} 超过安全余量`);
  }
  return errors;
}

/** 卖出这些物品里，有多少件是真实成交的闲置。目标材料按当时持有量先扣掉。 */
export function surplusSoldQty(before: GameState, config: GameConfig, itemIds: readonly string[], amount: number): number {
  if (amount <= 0) return 0;
  const pin = pinnedUpgradeMaterials(before, config);
  const held = warehouseCounts(before, config);
  const sold = new Map<string, number>();
  for (const id of itemIds) {
    const item = before.inventory.items[id];
    if (item === undefined || item.location !== 'warehouse') continue;
    if (item.source.kind === 'tutorial' && item.kind === 'material') continue;
    if (itemIncome(config, item.defId, item.kind) <= 0) continue;
    sold.set(item.defId, (sold.get(item.defId) ?? 0) + 1);
  }
  let total = 0;
  for (const [defId, qty] of sold) {
    const extras = Math.max(0, (held.get(defId) ?? 0) - (pin.get(defId) ?? 0));
    total += Math.min(qty, extras);
  }
  return total;
}
