// #209 成长事实。阶段和任务事实跟原业务事务一起提交，用事件身份去重。
// R1–R3 是历史事实；R4 只看当前有效经营窗口的同一次评估，不把四个历史最高值拼成达成。
// #267 / #268 的条件只认下面这些事件。现有开奖、订单、到店成交、插件等级和首修标记不会发出它们。
//
// 留给后续 Issue 的事件（本片没有任何现有命令会构造它们）：
// - MachineLevelReached { eventId, level }                         #267 整机等级
// - QualifiedLoadoutSpinSettled { eventId, spinId, componentIds }  #267 开局配装快照
// - CampaignFirstOrderPaid { eventId, buyerId, campaignId, purchaseOpportunityId, amountMinor }  #268
// - CommunityPurchaseFulfilled { eventId, memberId, purchaseOpportunityId, amountMinor }         #268
// - CampaignPaymentReserved { eventId, amountMinor }               #268 尚未扣款的活动现金义务
// #269 读 growthDailyStage()，不要再复制一套阶段状态。

import type { GameConfig } from './config';
import { surplusSoldQty } from './growth-dailies';
import { GROWTH_PILOT, GROWTH_PILOT_ID, GROWTH_PILOT_NOTICE, GROWTH_RULE_VERSION, GROWTH_TASKS } from './growth-pilot';
import { creditBalance } from './credit';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { addLedger } from './machine';
import { guideFactsComplete } from './tasks';
import { TUTORIAL_APPLE_QTY } from './tutorial';
import type { GameState, GrowthFact, GrowthStageId, GrowthState, GrowthWindowEntry, GrowthWindowEval, Money } from './types';

const STAGES: readonly GrowthStageId[] = ['R1', 'R2', 'R3', 'R4'];
const FAMILIES = new Set<string>([GROWTH_PILOT.families.R2, GROWTH_PILOT.families.R3, GROWTH_PILOT.families.R4]);

export function initialGrowth(opts: { legacyLifetime?: boolean; introDismissed?: boolean } = {}): GrowthState {
  return {
    ruleVersion: GROWTH_RULE_VERSION,
    pilotConfigId: GROWTH_PILOT_ID,
    pilot: true,
    anchorSeq: null,
    r1Spin: null,
    r1Sale: null,
    r1Visit: null,
    r1Goal: null,
    stageR1: null,
    stageR2: null,
    stageR3: null,
    stageR4: null,
    claimedFamilies: [],
    tracked: null,
    introDismissed: opts.introDismissed ?? false,
    stageNoticesSeen: [],
    legacyLifetime: opts.legacyLifetime ?? false,
    excludedFruit: {},
    businessMs: 0,
    samples: [],
    live: null,
    best: null,
    visitConversations: [],
    machineLevelPeak: 1,
    componentLevelPeak: 0,
    loadoutSpinIds: [],
    campaignBuyerIds: [],
    paidOpportunities: {},
    campaignPaymentReservedMinor: 0,
    seenHookIds: [],
    paidFruitBaseMinor: 0,
    equippedFruit: {},
    paidOrderCount: 0,
    existingBuyerPurchases: 0,
    equippedSaleMinor: 0,
    surplusSoldQty: 0,
    nonTeachingSpins: 0,
  };
}

/** 旧档教学库存不确定时的排除余额。不从当前余额倒推历史产销。 */
export function uncertainTeachingFruit(state: Pick<GameState, 'inventory' | 'firstRepair'>): Record<string, number> {
  const held = state.inventory?.fruits?.apple ?? 0;
  if (!Number.isSafeInteger(held) || held <= 0) return {};
  const f = state.firstRepair;
  let grant = 0;
  if (f.mode === 'legacy') grant = TUTORIAL_APPLE_QTY;
  else if (f.version === 2) {
    if (f.teachingSale !== null) return {};
    grant = f.teachingSpin?.complete != null ? f.teachingSpin.grant.qty : 0;
  } else if (f.calibration.status === 'completed') grant = f.calibration.snapshot.grant.qty;
  const qty = Math.min(held, grant);
  return qty > 0 ? { apple: qty } : {};
}

/**
 * v14→v15：保留任务/订单/领奖由调用方原样带走。这里不补行动、不发钱、不按余额造窗口。
 * tasks.peaks.level 是组件升级等级的历史峰值：observe 只统计 kind 为 component 的物品，再与已存峰值取最大。
 * 教程维修件是 material，不进这个峰值。卸下后当前等级会变，峰值不退，所以迁移只读峰值。
 */
export function migrateGrowth(state: GameState): GrowthState {
  const growth = initialGrowth({ legacyLifetime: true, introDismissed: true });
  growth.excludedFruit = uncertainTeachingFruit(state);
  if (guideFactsComplete(state)) growth.anchorSeq = state.seq;
  const level = state.tasks?.peaks?.level;
  if (Number.isSafeInteger(level) && level > growth.componentLevelPeak) growth.componentLevelPeak = level;
  return growth;
}

function teachingSpinId(state: GameState): string | null {
  const repair = state.firstRepair;
  if (repair.mode !== 'required' || repair.version !== 2) return null;
  return repair.teachingSpin?.spinId ?? null;
}

export function addBusinessMs(state: GameState, ms: number): GameState {
  if (!Number.isSafeInteger(ms) || ms <= 0) return state;
  const businessMs = state.growth.businessMs + ms;
  if (!Number.isSafeInteger(businessMs)) return state;
  return { ...state, growth: { ...state.growth, businessMs } };
}

/** 可用资金 = 钱包可用金币 + 可退机台分 − 尚未扣除的活动现金义务。 */
export function availableFundsMinor(state: GameState, config: GameConfig): number {
  const spendable = state.wallet.cash - state.wallet.frozen;
  const refundable = creditBalance(state, config)?.refundable ?? 0;
  return spendable + refundable - state.growth.campaignPaymentReservedMinor;
}

export function evaluateGrowthWindow(growth: Pick<GrowthState, 'businessMs' | 'samples'>, fundsMinor: number): GrowthWindowEval {
  const now = growth.businessMs;
  const width = GROWTH_PILOT.r4WindowActiveMs;
  const full = now >= width;
  let producedMinor = 0;
  let soldMinor = 0;
  for (const entry of growth.samples) {
    if (entry.businessMs <= now - width || entry.businessMs > now) continue;
    if (entry.kind === 'produce') producedMinor += entry.valueMinor;
    else soldMinor += entry.valueMinor;
  }
  const flowBp = producedMinor > 0 ? Math.floor((soldMinor * 10_000) / producedMinor) : null;
  const produceMet = full && producedMinor >= GROWTH_PILOT.r4ProducedValueMinor;
  const sellMet = full && soldMinor >= GROWTH_PILOT.r4SoldValueMinor;
  const flowMet = full && flowBp !== null && flowBp >= GROWTH_PILOT.r4MinFlowRatioBp;
  const fundsMet = full && fundsMinor >= GROWTH_PILOT.r4AvailableFundsMinor;
  return {
    businessMs: now,
    full,
    producedMinor,
    soldMinor,
    flowBp,
    fundsMinor,
    produceMet,
    sellMet,
    flowMet,
    fundsMet,
    allMet: produceMet && sellMet && flowMet && fundsMet,
  };
}

function stamp(state: GameState, eventId: string): GrowthFact {
  return { eventId, seq: state.seq, businessMs: state.growth.businessMs };
}

function unitBase(config: GameConfig, fruitId: string): number {
  return config.fruits.find((fruit) => fruit.id === fruitId)?.priceMinor ?? 0;
}

function addExcluded(map: Record<string, number>, fruitId: string, qty: number): Record<string, number> {
  if (qty <= 0) return map;
  return { ...map, [fruitId]: (map[fruitId] ?? 0) + qty };
}

/** 实际扣掉整果时先冲教学排除余额。赠果只冲余额，不记合格销量。 */
export function consumeTeachingFruit(state: GameState, fruitId: string, qty: number): GameState {
  if (!Number.isSafeInteger(qty) || qty <= 0) return state;
  return { ...state, growth: { ...state.growth, excludedFruit: draw(state.growth.excludedFruit, fruitId, qty).map } };
}

/** 付费卖出才计入配装售果。赠送、教学和清算只把已经离开的果从余额里冲掉。 */
function takeEquipped(growth: GrowthState, fruitId: string, qty: number, paid: boolean, price: number): GrowthState {
  if (!Number.isSafeInteger(qty) || qty <= 0) return growth;
  const taken = Math.min(growth.equippedFruit[fruitId] ?? 0, qty);
  const drawn = draw(growth.equippedFruit, fruitId, qty);
  let equippedSaleMinor = growth.equippedSaleMinor;
  if (paid && price > 0 && taken > 0) {
    equippedSaleMinor += taken * price;
  }
  return { ...growth, equippedFruit: drawn.map, equippedSaleMinor };
}

function draw(map: Record<string, number>, fruitId: string, qty: number): { map: Record<string, number>; qualified: number } {
  const have = map[fruitId] ?? 0;
  const used = Math.min(have, qty);
  const next = { ...map };
  const left = have - used;
  if (left > 0) next[fruitId] = left;
  else delete next[fruitId];
  return { map: next, qualified: qty - used };
}

function clampExcluded(map: Record<string, number>, fruits: Record<string, number>): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [fruitId, qty] of Object.entries(map)) {
    const held = fruits[fruitId] ?? 0;
    if (qty > 0 && held > 0) next[fruitId] = Math.min(qty, held);
  }
  return next;
}

/** 配装余额不能占用教学排除，也不能超过手里还在的果。 */
function clampEquipped(map: Record<string, number>, excluded: Record<string, number>, fruits: Record<string, number>): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [fruitId, qty] of Object.entries(map)) {
    const room = Math.max(0, (fruits[fruitId] ?? 0) - (excluded[fruitId] ?? 0));
    if (qty > 0 && room > 0) next[fruitId] = Math.min(qty, room);
  }
  return next;
}

function pushWindow(growth: GrowthState, entry: GrowthWindowEntry): GrowthState {
  if (entry.valueMinor <= 0 || growth.samples.some((row) => row.eventId === entry.eventId)) return growth;
  return { ...growth, samples: [...growth.samples, entry] };
}

function remember(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

function paidBuyerCount(growth: GrowthState): number {
  return Object.keys(growth.paidOpportunities).length;
}

function repeatBuyerCount(growth: GrowthState): number {
  return Object.values(growth.paidOpportunities).filter((ids) => ids.length >= 2).length;
}

function distinctR1(growth: GrowthState): number {
  return [growth.r1Spin, growth.r1Sale, growth.r1Visit, growth.r1Goal].filter((fact) => fact !== null).length;
}

function better(current: GrowthWindowEval | null, next: GrowthWindowEval): GrowthWindowEval {
  if (current === null) return next;
  const score = (row: GrowthWindowEval) => [row.produceMet, row.sellMet, row.flowMet, row.fundsMet].filter(Boolean).length;
  const a = score(current);
  const b = score(next);
  if (b > a) return next;
  if (b < a) return current;
  return next.producedMinor + next.soldMinor > current.producedMinor + current.soldMinor ? next : current;
}

function inWindow(at: number, now: number, width: number): boolean {
  return at > now - width && at <= now;
}

/** 只有时点前移、窗口成员和资金输入都没变时，沿用上次评估。 */
function slideLive(before: GameState, after: GameState, growth: GrowthState): GrowthWindowEval | null {
  const live = growth.live;
  if (live === null || live.businessMs !== before.growth.businessMs) return null;
  const now = growth.businessMs;
  const prev = before.growth.businessMs;
  const width = GROWTH_PILOT.r4WindowActiveMs;
  if ((prev >= width) !== (now >= width)) return null;
  if (before.wallet !== after.wallet || before.machine.credit !== after.machine.credit || before.machine.slots !== after.machine.slots || before.inventory.items !== after.inventory.items) return null;
  if (before.growth.campaignPaymentReservedMinor !== growth.campaignPaymentReservedMinor) return null;
  if (growth.samples !== before.growth.samples) return null;
  for (const entry of growth.samples) {
    if (inWindow(entry.businessMs, prev, width) !== inWindow(entry.businessMs, now, width)) return null;
  }
  return live.businessMs === now ? live : { ...live, businessMs: now };
}

function closeStages(before: GameState, after: GameState, growth: GrowthState, config: GameConfig): GrowthState {
  let next = growth;
  const tutorial = guideFactsComplete(after);
  if (next.anchorSeq === null && tutorial) next = { ...next, anchorSeq: after.seq };
  if (next.stageR1 === null && tutorial && distinctR1(next) >= GROWTH_PILOT.r1RequiredDistinctActions) {
    next = { ...next, stageR1: stamp({ ...after, growth: next }, 'stage:R1') };
  }
  const r2 = next.campaignBuyerIds.length >= 2 && paidBuyerCount(next) >= 5 && repeatBuyerCount(next) >= 2;
  if (next.stageR2 === null && next.stageR1 !== null && r2) next = { ...next, stageR2: stamp({ ...after, growth: next }, 'stage:R2') };
  const r3 = next.machineLevelPeak >= 2 && next.componentLevelPeak >= 2 && next.loadoutSpinIds.length >= 1;
  if (next.stageR3 === null && next.stageR1 !== null && r3) next = { ...next, stageR3: stamp({ ...after, growth: next }, 'stage:R3') };
  const slid = slideLive(before, after, next);
  if (slid !== null) {
    let stamped = slid === next.live ? next : { ...next, live: slid };
    if (stamped.stageR4 === null && stamped.stageR1 !== null && stamped.stageR2 !== null && stamped.stageR3 !== null && slid.allMet) {
      stamped = { ...stamped, stageR4: stamp({ ...after, growth: stamped }, 'stage:R4') };
    }
    return stamped;
  }
  const live = evaluateGrowthWindow(next, availableFundsMinor({ ...after, growth: next }, config));
  if (next.stageR4 === null && next.stageR1 !== null && next.stageR2 !== null && next.stageR3 !== null && live.allMet) {
    next = { ...next, stageR4: stamp({ ...after, growth: next }, 'stage:R4') };
  }
  const width = GROWTH_PILOT.r4WindowActiveMs;
  const samples = next.samples.filter((entry) => inWindow(entry.businessMs, next.businessMs, width));
  return { ...next, live, best: better(next.best, live), samples: samples.length === next.samples.length ? next.samples : samples };
}

function noteSale(growth: GrowthState, after: GameState, countR1: boolean, qualified: number, paid: boolean, eventId: string, fruitQty: Record<string, number>, valueMinor: number): GrowthState {
  let next = growth;
  if (qualified > 0 && paid && valueMinor > 0) {
    const at = { ...after, growth: next };
    const paidFruitBaseMinor = next.paidFruitBaseMinor + valueMinor;
    next = { ...next, paidFruitBaseMinor };
    next = pushWindow(next, { kind: 'sell', valueMinor, businessMs: at.growth.businessMs, eventId, qtyByFruit: fruitQty });
    if (countR1 && next.r1Sale === null) next = { ...next, r1Sale: stamp({ ...after, growth: next }, eventId) };
  }
  return next;
}

function legallyInstalled(state: GameState, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  return ids.every((id) => {
    const item = state.inventory.items[id];
    return item?.kind === 'component' && item.location === 'installed' && item.slot !== null && state.machine.slots[item.slot] === id;
  });
}

function applyHook(growth: GrowthState, event: DomainEvent, countRepeat: boolean): GrowthState {
  if (!('eventId' in event) || typeof event.eventId !== 'string') return growth;
  if (growth.seenHookIds.includes(event.eventId)) return growth;
  const seen = remember(growth.seenHookIds, event.eventId);
  if (event.type === 'MachineLevelReached' && Number.isSafeInteger(event.level) && event.level > growth.machineLevelPeak) {
    return { ...growth, seenHookIds: seen, machineLevelPeak: event.level };
  }
  if (event.type === 'QualifiedLoadoutSpinSettled') {
    return { ...growth, seenHookIds: seen, loadoutSpinIds: remember(growth.loadoutSpinIds, event.spinId) };
  }
  if (event.type === 'CampaignFirstOrderPaid' && event.amountMinor > 0) {
    return { ...growth, seenHookIds: seen, campaignBuyerIds: remember(growth.campaignBuyerIds, event.buyerId) };
  }
  if (event.type === 'CommunityPurchaseFulfilled' && event.amountMinor > 0) {
    const prior = growth.paidOpportunities[event.memberId] ?? [];
    if (prior.includes(event.purchaseOpportunityId)) return { ...growth, seenHookIds: seen };
    const existingBuyerPurchases = countRepeat && prior.length >= 1 ? growth.existingBuyerPurchases + 1 : growth.existingBuyerPurchases;
    return {
      ...growth,
      seenHookIds: seen,
      existingBuyerPurchases,
      paidOpportunities: { ...growth.paidOpportunities, [event.memberId]: [...prior, event.purchaseOpportunityId] },
    };
  }
  if (event.type === 'CampaignPaymentReserved' && Number.isSafeInteger(event.amountMinor) && event.amountMinor >= 0) {
    return { ...growth, seenHookIds: seen, campaignPaymentReservedMinor: event.amountMinor };
  }
  return growth;
}

/** 同一事务里更新成长事实。保存失败时调用方不会发布这份状态。 */
export function updateGrowth(before: GameState, after: GameState, events: readonly DomainEvent[], config: GameConfig): GameState {
  let growth = after.growth;
  const tutorialBefore = guideFactsComplete(before);
  let qualifiedPaidMinor = 0;
  for (const event of events) {
    if (event.type === 'SpinCompleted') {
      const teachingGrant = event.spinId === teachingSpinId(before) || event.spinId === teachingSpinId(after);
      let qualifiedValue = 0;
      const qtyByFruit: Record<string, number> = {};
      for (const [fruitId, qty] of Object.entries(event.fruitGrant)) {
        if (qty <= 0) continue;
        if (teachingGrant) growth = { ...growth, excludedFruit: addExcluded(growth.excludedFruit, fruitId, qty) };
        else {
          const value = qty * unitBase(config, fruitId);
          qualifiedValue += value;
          qtyByFruit[fruitId] = qty;
        }
      }
      if (!teachingGrant && qualifiedValue > 0) {
        growth = pushWindow(growth, { kind: 'produce', valueMinor: qualifiedValue, businessMs: growth.businessMs, eventId: `produce:${event.spinId}`, qtyByFruit });
      }
      if (!teachingGrant) {
        growth = { ...growth, nonTeachingSpins: growth.nonTeachingSpins + 1 };
        const spin = after.machine.lastSpin;
        // 快照里的每一件都要是这份档里拥有、并且现在就装在槽上的插件。快照非空不算数。
        if (spin !== null && spin.spinId === event.spinId && legallyInstalled(after, spin.componentSnapshot)) {
          for (const [fruitId, qty] of Object.entries(event.fruitGrant)) {
            if (qty > 0) growth = { ...growth, equippedFruit: addExcluded(growth.equippedFruit, fruitId, qty) };
          }
        }
      }
      if (tutorialBefore && growth.r1Spin === null) growth = { ...growth, r1Spin: stamp({ ...after, growth }, `spin:${event.spinId}`) };
    }
    if (event.type === 'CalibrationCompleted') {
      growth = { ...growth, excludedFruit: addExcluded(growth.excludedFruit, event.fruitId, event.qty) };
    }
    if (event.type === 'FruitSold') {
      const drawn = draw(growth.excludedFruit, event.fruitId, event.qty);
      growth = { ...growth, excludedFruit: drawn.map };
      const price = unitBase(config, event.fruitId);
      growth = takeEquipped(growth, event.fruitId, drawn.qualified, event.amount > 0, price);
      const qtyByFruit = drawn.qualified > 0 ? { [event.fruitId]: drawn.qualified } : {};
      growth = noteSale(growth, after, tutorialBefore, drawn.qualified, event.amount > 0, `sell:${event.seq}:${event.fruitId}`, qtyByFruit, drawn.qualified * price);
      if (drawn.qualified > 0 && event.amount > 0) qualifiedPaidMinor += drawn.qualified * price;
    }
    if (event.type === 'CommunityGiftFruit') {
      const drawn = draw(growth.excludedFruit, event.fruitId, event.qty);
      growth = takeEquipped({ ...growth, excludedFruit: drawn.map }, event.fruitId, drawn.qualified, false, 0);
    }
    if (event.type === 'GiftSettled') {
      const drawn = draw(growth.excludedFruit, event.fruitId, 1);
      growth = takeEquipped({ ...growth, excludedFruit: drawn.map }, event.fruitId, drawn.qualified, false, 0);
    }
    if (event.type === 'PurchaseSettled' && event.bought) {
      const drawn = draw(growth.excludedFruit, event.fruitId, event.qty);
      growth = { ...growth, excludedFruit: drawn.map };
      const price = unitBase(config, event.fruitId);
      growth = takeEquipped(growth, event.fruitId, drawn.qualified, event.amount > 0, price);
      growth = noteSale(growth, after, tutorialBefore, drawn.qualified, event.amount > 0, `sell:visit:${event.visitId}:${event.seq}`, drawn.qualified > 0 ? { [event.fruitId]: drawn.qualified } : {}, drawn.qualified * price);
      if (drawn.qualified > 0 && event.amount > 0) qualifiedPaidMinor += drawn.qualified * price;
    }
    if (event.type === 'OrderDelivered') {
      const order = before.orders.byId[event.orderId];
      if (order !== undefined) {
        let value = 0;
        const qtyByFruit: Record<string, number> = {};
        let qualified = 0;
        let itemDemand = false;
        const demands = [...order.demands].sort((a, b) => {
          const left = a.kind === 'fruit' ? a.fruitId : a.defId;
          const right = b.kind === 'fruit' ? b.fruitId : b.defId;
          return left < right ? -1 : left > right ? 1 : 0;
        });
        for (const demand of demands) {
          if (demand.kind !== 'fruit') {
            itemDemand = true;
            continue;
          }
          const drawn = draw(growth.excludedFruit, demand.fruitId, demand.qty);
          growth = { ...growth, excludedFruit: drawn.map };
          const price = unitBase(config, demand.fruitId);
          growth = takeEquipped(growth, demand.fruitId, drawn.qualified, event.reward > 0, price);
          if (drawn.qualified > 0) {
            qualified += drawn.qualified;
            value += drawn.qualified * price;
            qtyByFruit[demand.fruitId] = (qtyByFruit[demand.fruitId] ?? 0) + drawn.qualified;
          }
        }
        growth = noteSale(growth, after, tutorialBefore, qualified, event.reward > 0, `sell:order:${event.orderId}`, qtyByFruit, value);
        if (event.reward > 0 && value > 0) qualifiedPaidMinor += value;
        if (event.reward > 0 && (qualified > 0 || itemDemand)) {
          growth = { ...growth, paidOrderCount: growth.paidOrderCount + 1 };
        }
      }
    }
    if (event.type === 'RecoveryClaimed') {
      const fruits = [...event.fruits].sort((a, b) => (a.fruitId < b.fruitId ? -1 : a.fruitId > b.fruitId ? 1 : 0));
      for (const fruit of fruits) {
        const drawn = draw(growth.excludedFruit, fruit.fruitId, fruit.qty);
        growth = takeEquipped({ ...growth, excludedFruit: drawn.map }, fruit.fruitId, drawn.qualified, false, 0);
      }
    }
    if (event.type === 'ItemsSold' || event.type === 'BuybackSold' || event.type === 'LowPriceSold') {
      const sold = surplusSoldQty(before, config, event.itemIds, event.amount);
      if (sold > 0) growth = { ...growth, surplusSoldQty: growth.surplusSoldQty + sold };
    }
    if (event.type === 'ComponentUpgraded') {
      const item = after.inventory.items[event.itemId];
      if (item?.kind === 'component' && event.to > growth.componentLevelPeak) growth = { ...growth, componentLevelPeak: event.to };
    }
    if (event.type === 'VisitConversationCompleted' && tutorialBefore && growth.r1Visit === null) {
      growth = { ...growth, r1Visit: stamp({ ...after, growth }, `visit:${event.visitId}`) };
    }
    if (event.type === 'GrowthStageTracked' && tutorialBefore && growth.r1Goal === null) {
      growth = { ...growth, r1Goal: stamp({ ...after, growth }, `goal:${event.seq}:${event.stage}`) };
    }
    if (event.type === 'MachineLevelReached' || event.type === 'QualifiedLoadoutSpinSettled' || event.type === 'CampaignFirstOrderPaid' || event.type === 'CommunityPurchaseFulfilled' || event.type === 'CampaignPaymentReserved') {
      growth = applyHook(growth, event, event.type === 'CommunityPurchaseFulfilled' && qualifiedPaidMinor > 0);
    }
  }
  growth = { ...growth, excludedFruit: clampExcluded(growth.excludedFruit, after.inventory.fruits) };
  growth = { ...growth, equippedFruit: clampEquipped(growth.equippedFruit, growth.excludedFruit, after.inventory.fruits) };
  growth = closeStages(before, after, growth, config);
  return { ...after, growth };
}

export function growthStageEvents(before: GameState, after: GameState): DomainEvent[] {
  const stages = [
    ['R1', before.growth.stageR1, after.growth.stageR1],
    ['R2', before.growth.stageR2, after.growth.stageR2],
    ['R3', before.growth.stageR3, after.growth.stageR3],
    ['R4', before.growth.stageR4, after.growth.stageR4],
  ] as const;
  return stages.flatMap(([stage, prev, next]) => prev === null && next !== null
    ? [{ type: 'GrowthStageReached' as const, seq: after.seq, stage }]
    : []);
}

export function trackGrowthStage(state: GameState, stage: string): HandlerResult {
  if (!STAGES.includes(stage as GrowthStageId)) return { ok: false, reason: 'E_INVALID_PARAMS' };
  const tracked = stage as GrowthStageId;
  return {
    ok: true,
    state: { ...state, growth: { ...state.growth, tracked } },
    events: [{ type: 'GrowthStageTracked', seq: state.seq + 1, stage: tracked }],
    ref: tracked,
  };
}

export function dismissGrowthIntro(state: GameState): HandlerResult {
  if (state.growth.introDismissed) return { ok: true, state, events: [], ref: null };
  return {
    ok: true,
    state: { ...state, growth: { ...state.growth, introDismissed: true } },
    events: [{ type: 'GrowthIntroDismissed', seq: state.seq + 1 }],
    ref: null,
  };
}

/**
 * 记下「这一阶段的完成提示已经展示过」。
 * 阶段还没写入，或已经记过：状态不变、不报错、不发奖、不动领奖记录。
 * 保存失败时阶段标记会随事务回滚，因此这里不单独判断存档。
 */
export function acknowledgeGrowthStage(state: GameState, stage: string): HandlerResult {
  if (stage !== 'R4' || state.growth.stageR4 === null || state.growth.stageNoticesSeen.includes('R4')) {
    return { ok: true, state, events: [], ref: null };
  }
  return {
    ok: true,
    state: { ...state, growth: { ...state.growth, stageNoticesSeen: [...state.growth.stageNoticesSeen, 'R4'] } },
    events: [{ type: 'GrowthStageAcknowledged', seq: state.seq + 1, stage: 'R4' }],
    ref: 'R4',
  };
}

/** 完成提示的文案。改这里即可，不要把达成时的产出、售出或资金写进来。 */
export const GROWTH_STAGE_NOTICE_COPY = {
  title: '第一阶段完成 · 零售站稳了',
  body: '机台升过级，买过果的客户愿意回头，卖果的钱也接得上了。阿荣看着门口那几筐水果，想得更远了一点。',
  hook: '下一步：筹备一家自己的水果店（后续版本开放）',
  reviewMark: '（回看）',
  ack: '知道了',
  claim: '去领奖励',
  review: '回看',
  close: '关闭',
} as const;

export interface StageNotice {
  /** stageR4 已写入（保存失败时会被回滚）且这份提示还没展示过。 */
  visible: boolean;
  stage: 'R4';
  title: string;
  body: string;
  hook: string;
  /** R4 奖励还没领。提示本身不发奖。 */
  rewardPending: boolean;
}

/** 现在该不该弹出 R4 完成提示，以及卡片上的文字。回看不走这个可见条件。 */
export function stageNoticeFor(state: GameState): StageNotice {
  const reached = state.growth.stageR4 !== null;
  return {
    visible: reached && !state.growth.stageNoticesSeen.includes('R4'),
    stage: 'R4',
    title: GROWTH_STAGE_NOTICE_COPY.title,
    body: GROWTH_STAGE_NOTICE_COPY.body,
    hook: GROWTH_STAGE_NOTICE_COPY.hook,
    rewardPending: reached && !state.growth.claimedFamilies.includes(GROWTH_PILOT.families.R4),
  };
}

export function claimGrowthReward(state: GameState, stage: 'R2' | 'R3' | 'R4', config: GameConfig): HandlerResult {
  const family = GROWTH_PILOT.families[stage];
  const coins = GROWTH_PILOT.rewards[stage];
  const mark = stage === 'R2' ? state.growth.stageR2 : stage === 'R3' ? state.growth.stageR3 : state.growth.stageR4;
  if (mark === null) return { ok: false, reason: 'E_TASK_NOT_READY' };
  if (state.growth.claimedFamilies.includes(family)) return { ok: false, reason: 'E_TASK_ALREADY_CLAIMED' };
  const amount: Money = coins * config.currency.moneyScale;
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(cash)) return { ok: false, reason: 'E_INVALID_PARAMS' };
  const growth: GrowthState = { ...state.growth, claimedFamilies: [...state.growth.claimedFamilies, family] };
  const next = addLedger({ ...state, growth, wallet: { ...state.wallet, cash } }, state.seq + 1, amount, 'task_reward', `growth:${family}`);
  return { ok: true, state: next, events: [{ type: 'GrowthRewardClaimed', seq: state.seq + 1, stage, family, amount }], ref: family };
}

export type GrowthHook =
  | { type: 'MachineLevelReached'; eventId: string; level: number }
  | { type: 'QualifiedLoadoutSpinSettled'; eventId: string; spinId: string; componentIds: readonly string[] }
  | { type: 'CampaignFirstOrderPaid'; eventId: string; buyerId: string; campaignId: string; purchaseOpportunityId: string; amountMinor: number }
  | { type: 'CommunityPurchaseFulfilled'; eventId: string; memberId: string; purchaseOpportunityId: string; amountMinor: number }
  | { type: 'CampaignPaymentReserved'; eventId: string; amountMinor: number };

/** #267 / #268 在自己的事务里调用，或把同名事件放进领域事件数组。现有命令不会走到这里。 */
export function applyGrowthHook(state: GameState, hook: GrowthHook, config: GameConfig): GameState {
  const event = { ...hook, seq: state.seq } as DomainEvent;
  return updateGrowth(state, state, [event], config);
}

/** #269 日任务阶段列。R1 已达成而 R2 未达成时用 R2，即使 R3 已经提前达成。 */
export function growthDailyStage(state: GameState): GrowthStageId {
  if (state.growth.stageR1 === null) return 'R1';
  if (state.growth.stageR2 === null) return 'R2';
  if (state.growth.stageR3 === null) return 'R3';
  return 'R4';
}

export function shownGrowthStage(growth: GrowthState): GrowthStageId {
  if (growth.tracked !== null) return growth.tracked;
  if (growth.stageR1 === null) return 'R1';
  if (growth.stageR2 === null) return 'R2';
  if (growth.stageR3 === null) return 'R3';
  return 'R4';
}

function stageMark(growth: GrowthState, id: GrowthStageId): GrowthFact | null {
  if (id === 'R1') return growth.stageR1;
  if (id === 'R2') return growth.stageR2;
  if (id === 'R3') return growth.stageR3;
  return growth.stageR4;
}

export interface GrowthLine { id: string; title: string; progress: string; done: boolean; note: string; route: string; routeLabel: string }
export interface GrowthBoardStage {
  id: GrowthStageId;
  name: string;
  tracked: boolean;
  achieved: boolean;
  /** 这一阶段现在怎么向玩家说明：窗口进行中，或已经永久完成。 */
  status: string;
  rewardCoins: number;
  claimable: boolean;
  claimed: boolean;
  lines: GrowthLine[];
}
export interface GrowthChrome {
  visible: boolean;
  pilotId: string;
  pilotNotice: string;
  introOpen: boolean;
  stageId: GrowthStageId;
  stageName: string;
  progress: string;
  achieved: boolean;
  /** 当前展示的阶段已经达成时，按任务页顺序给出要写进气泡的任务名。未达成是空的。 */
  achievedTitles: string[];
  gap: string;
  action: string | null;
  actionLabel: string | null;
  lines: GrowthLine[];
}

const NAMES: Record<GrowthStageId, string> = { R1: '开张试卖', R2: '招揽街坊', R3: '机台初成', R4: '生意有起色' };

function counted(current: number, target: number, unit: string): string {
  const left = Math.max(0, target - current);
  const base = `${current}/${target}${unit}`;
  return left === 0 ? base : `${base}，还差 ${left}${unit}`;
}

function coinGap(have: number, need: number, scale: number): string {
  const shown = (value: number) => (value / scale).toFixed(0);
  const left = Math.max(0, need - have);
  const base = `${shown(have)}/${shown(need)} 币`;
  return left === 0 ? base : `${base}，还差 ${shown(left)} 币`;
}
const ROUTE_LABEL: Record<string, string> = {
  // #297：右上角「去机台」在到达机台页后由界面收起。这条路线仍表示任务该去哪，不表示提示是否展开。
  machine: '去机台',
  'machine-upgrade': '去升级整机',
  inventory: '去库存',
  reception: '去接待',
  growth: '去成长目标',
  workshop: '去改装台',
  phone: '去手机社群',
  'phone-campaign': '去老客带新',
  'phone-community': '去社群',
};

function r1Lines(state: GameState, config: GameConfig): GrowthLine[] {
  const g = state.growth;
  const credit = creditBalance(state, config);
  const short = credit !== null && credit.whole < 1;
  const fruit = Object.entries(state.inventory.fruits).some(([id, qty]) => qty > (g.excludedFruit[id] ?? 0));
  const visiting = state.customers.activeVisitId !== null && state.customers.visits[state.customers.activeVisitId]?.status === 'waiting';
  return [
    { id: 'r1-spin', title: '自己开机试一局', progress: counted(g.r1Spin ? 1 : 0, 1, '局'), done: g.r1Spin !== null, route: 'machine', routeLabel: '去机台', note: g.r1Spin ? '已记下一局' : short ? '机台分不够。可以改去和街坊聊聊，或追踪一个成长目标。' : '空奖也算。分不够就换一种行动。' },
    { id: 'r1-sale', title: '做一笔自己的卖果生意', progress: counted(g.r1Sale ? 1 : 0, 1, '笔'), done: g.r1Sale !== null, route: 'inventory', routeLabel: '去库存', note: g.r1Sale ? '已记下卖果' : fruit ? '卖出非教学的付费水果。' : '先出果，或选其他行动。' },
    { id: 'r1-visit', title: '和一位街坊聊聊', progress: counted(g.r1Visit ? 1 : 0, 1, '次'), done: g.r1Visit !== null, route: 'reception', routeLabel: '去接待', note: g.r1Visit ? '已记下这次交流' : visiting ? '接待里点了解偏好或聊聊，不扣果。' : '等下一位街坊。仍可以追踪成长目标。' },
    { id: 'r1-goal', title: '选一个接下来的成长目标', progress: counted(g.r1Goal ? 1 : 0, 1, '次'), done: g.r1Goal !== null, route: 'growth', routeLabel: '去追踪', note: g.r1Goal ? '已记下追踪' : '打开成长页，点一次追踪。只打开页面不算。' },
  ];
}

function gapFor(state: GameState, config: GameConfig, stage: GrowthStageId, lines: GrowthLine[]): string {
  if (stage === 'R1') {
    const done = distinctR1(state.growth);
    if (state.growth.stageR1) return '开张试卖已经记下。可以换着追踪招揽街坊或机台初成。';
    const open = lines.find((line) => !line.done);
    return open ? `还差 ${GROWTH_PILOT.r1RequiredDistinctActions - done} 种不同的行动。${open.note}` : '再完成一种不同的行动。';
  }
  if (stage === 'R2') {
    const referred = state.growth.campaignBuyerIds.length;
    const buyers = paidBuyerCount(state.growth);
    const repeats = repeatBuyerCount(state.growth);
    if (referred < 2) return `老客带新还差 ${2 - referred} 位付费首单。到手机里发布活动后才会记，赠果不算。`;
    if (buyers < 5) return `还差 ${5 - buyers} 位在社群里真实付过钱的成员。人数不等于买家。`;
    if (repeats < 2) return `还差 ${2 - repeats} 位各自买过两次的成员。同一次购买不算两次。`;
    return '招揽街坊的三项都已记下。';
  }
  if (stage === 'R3') {
    const machine = state.growth.machineLevelPeak >= 2;
    const part = state.growth.componentLevelPeak >= 2;
    const trial = state.growth.loadoutSpinIds.length >= 1;
    if (!machine) return '整机还是一级。非教学付费水果的基础价值够了之后，到机台花 36 币升级。首修和插件等级都不算。';
    if (!part) return '还差一件增强插件升到 2 级。教程维修件不算。';
    if (!trial) return '装上一件 2 级或以上的合法插件，再开一局并等它结算。';
    return '三项机台成果都已记下。';
  }
  const live = state.growth.live ?? evaluateGrowthWindow(state.growth, availableFundsMinor(state, config));
  if (state.growth.stageR4) return '生意有起色已经永久记下。当前余额和库存仍会变，奖励不会重发。';
  if (state.growth.stageR1 === null || state.growth.stageR2 === null || state.growth.stageR3 === null) return '要先达成开张试卖、招揽街坊和机台初成。窗口里的数字现在只是预览。';
  if (!live.full) return '有效经营还不满 20 分钟。离线、搜箱和揭晓都不计入，也不会按比例放大。';
  const missing = [
    live.produceMet ? '' : '产出还不够',
    live.sellMet ? '' : '售出还不够',
    live.flowMet ? '' : '销路还没跟上产出',
    live.fundsMet ? '' : '可用本钱还不够',
  ].filter(Boolean);
  return missing.length > 0 ? `${missing.join('，')}。这四项要同一次窗口评估一起满足。` : '这一窗已经同时满足。';
}

export function growthBoard(state: GameState, config: GameConfig): GrowthBoardStage[] {
  const shown = shownGrowthStage(state.growth);
  const r1 = r1Lines(state, config);
  const live = state.growth.live ?? evaluateGrowthWindow(state.growth, availableFundsMinor(state, config));
  const flowLeft = live.flowBp === null ? null : Math.max(0, 60 - Math.floor(live.flowBp / 100));
  const r4: GrowthLine[] = [
    { id: 'r4-produce', title: '让机器形成产出规模', progress: coinGap(live.producedMinor, GROWTH_PILOT.r4ProducedValueMinor, config.currency.moneyScale), done: live.produceMet, route: 'machine', routeLabel: '去机台', note: live.full ? '按基础价，不含教学、赠果和杂物。' : '积累经营记录。窗口没满时不按比例放大。' },
    { id: 'r4-sell', title: '把水果卖出去', progress: coinGap(live.soldMinor, GROWTH_PILOT.r4SoldValueMinor, config.currency.moneyScale), done: live.sellMet, route: 'inventory', routeLabel: '去库存', note: '按水果基础价，不用订单溢价后的货款。没有可售果时先开机出果。' },
    { id: 'r4-flow', title: '让销路跟上产出', progress: live.flowBp === null ? '还没有产出' : flowLeft === 0 ? `${(live.flowBp / 100).toFixed(0)}%/60%` : `${(live.flowBp / 100).toFixed(0)}%/60%，还差 ${flowLeft} 个百分点`, done: live.flowMet, route: 'inventory', routeLabel: '去库存', note: '同一窗口的售出÷产出。可以超过 100%。库存多时先卖，不必继续抽。' },
    { id: 'r4-funds', title: '留足继续经营的本钱', progress: coinGap(live.fundsMinor, GROWTH_PILOT.r4AvailableFundsMinor, config.currency.moneyScale), done: live.fundsMet, route: 'machine', routeLabel: '看资金', note: '可用金币加可退机台分，再减去还没扣的活动费。冻结的保证金不算。' },
  ];
  const blocks: Record<GrowthStageId, GrowthLine[]> = {
    R1: r1,
    R2: [
      { id: 'r2-referral', title: '办成一次老客带新', progress: counted(state.growth.campaignBuyerIds.length, 2, '位'), done: state.growth.campaignBuyerIds.length >= 2, route: 'phone-campaign', routeLabel: '去老客带新', note: '手机群聊里的「推广活动 · 老客带新」。两位不同新客各自完成一笔付费首单。没有付过费的推荐人时，先接待街坊请他入群并买一次。赠果不算。' },
      { id: 'r2-buyers', title: '积累一批买过果的客户', progress: counted(paidBuyerCount(state.growth), 5, '位'), done: paidBuyerCount(state.growth) >= 5, route: 'phone-community', routeLabel: '去社群', note: '社群里真实付费交付才算。人数不等于买家。没有待处理的需求时就等下一单，手头的果仍可以卖掉。' },
      { id: 'r2-repeat', title: '让客户再来买一次', progress: counted(repeatBuyerCount(state.growth), 2, '位'), done: repeatBuyerCount(state.growth) >= 2, route: 'phone-community', routeLabel: '去社群', note: '同一位要有两次付费交付。同一次购买不算两次。没有新需求时不用每天来看。' },
    ],
    R3: [
      { id: 'r3-machine', title: '把整机升到二级', progress: counted(Math.min(2, state.growth.machineLevelPeak), 2, '级'), done: state.growth.machineLevelPeak >= 2, route: 'machine-upgrade', routeLabel: '去升级整机', note: '机台上的整机升级。营业水果的基础价值够了、也有币，才能点升级。首修和插件等级都不算。' },
      { id: 'r3-component', title: '升级一件增强插件', progress: counted(Math.min(2, state.growth.componentLevelPeak), 2, '级'), done: state.growth.componentLevelPeak >= 2, route: 'workshop', routeLabel: '去改装台', note: '改装台里能升级的那一颗才算。材料或币不够时先去淘货或卖果。教程维修件不算。' },
      { id: 'r3-trial', title: '试用自己的配装', progress: counted(Math.min(1, state.growth.loadoutSpinIds.length), 1, '局'), done: state.growth.loadoutSpinIds.length >= 1, route: 'machine', routeLabel: '去机台', note: '开局时的配装里要有一件 2 级或以上的插件，这局结算后才算。还没装上就先去改装台。' },
    ],
    R4: r4,
  };
  const windowMinutes = Math.floor(state.growth.businessMs / 60_000);
  const windowLeft = Math.max(0, 20 - windowMinutes);
  const statusFor = (id: GrowthStageId, achieved: boolean): string => {
    if (id === 'R4') {
      if (achieved) return '永久完成。之后花钱、卸插件、客户离开都不撤销。';
      if (!live.full) return `窗口进行中。有效经营 ${Math.min(20, windowMinutes)}/20 分钟，还差 ${windowLeft} 分钟。离线、搜箱和揭晓不计入。`;
      return '窗口已满。产出、售出、销路和本钱要在这一窗里同时满足。';
    }
    return achieved ? '已永久记下。' : '';
  };
  return STAGES.map((id) => {
    const rewardCoins = GROWTH_PILOT.rewards[id];
    const family = id === 'R1' ? null : GROWTH_PILOT.families[id];
    const achieved = stageMark(state.growth, id) !== null;
    return {
      id,
      name: NAMES[id],
      tracked: shown === id,
      achieved,
      rewardCoins,
      claimable: family !== null && achieved && !state.growth.claimedFamilies.includes(family),
      claimed: family !== null && state.growth.claimedFamilies.includes(family),
      status: statusFor(id, achieved),
      lines: blocks[id],
    };
  });
}

const R1_FACT_LINE: Record<string, 'r1Spin' | 'r1Sale' | 'r1Visit' | 'r1Goal'> = {
  'r1-spin': 'r1Spin',
  'r1-sale': 'r1Sale',
  'r1-visit': 'r1Visit',
  'r1-goal': 'r1Goal',
};

/**
 * 阶段达成后气泡要列出的任务名，顺序与任务页成长页签一致。
 * R2—R4 取该阶段全部任务，不读当前窗口的 line.done。
 * R1 只取存档里已经记下的那几件（r1Spin、r1Sale、r1Visit、r1Goal）。
 */
export function achievedTaskTitles(state: GameState, config: GameConfig, stageId: GrowthStageId): string[] {
  const lines = growthBoard(state, config).find((stage) => stage.id === stageId)?.lines ?? [];
  if (stageId !== 'R1') return lines.map((line) => line.title);
  return lines
    .filter((line) => {
      const key = R1_FACT_LINE[line.id];
      return key !== undefined && state.growth[key] !== null;
    })
    .map((line) => line.title);
}

export function growthChrome(state: GameState, config: GameConfig): GrowthChrome {
  const visible = guideFactsComplete(state);
  const stageId = shownGrowthStage(state.growth);
  const board = growthBoard(state, config).find((stage) => stage.id === stageId)!;
  const open = board.lines.find((line) => !line.done) ?? board.lines[0] ?? null;
  const progress = stageId === 'R1'
    ? `${distinctR1(state.growth)}/${GROWTH_PILOT.r1RequiredDistinctActions}`
    : `${board.lines.filter((line) => line.done).length}/${board.lines.length}`;
  return {
    visible,
    pilotId: GROWTH_PILOT_ID,
    pilotNotice: GROWTH_PILOT_NOTICE,
    introOpen: visible && !state.growth.introDismissed && stageId === 'R1' && !board.achieved,
    stageId,
    stageName: NAMES[stageId],
    progress,
    achieved: board.achieved,
    achievedTitles: board.achieved ? achievedTaskTitles(state, config, stageId) : [],
    gap: visible ? gapFor(state, config, stageId, board.lines) : '',
    action: open?.route ?? null,
    actionLabel: open ? ROUTE_LABEL[open.route] ?? '去看看' : null,
    lines: board.lines,
  };
}

export function growthErrors(state: GameState): string[] {
  const g = state.growth;
  const errors: string[] = [];
  if (!g || g.ruleVersion !== GROWTH_RULE_VERSION || g.pilotConfigId !== GROWTH_PILOT_ID || g.pilot !== true) errors.push('growth 规则版本或试跑标记无效');
  if (g === undefined) return errors;
  const fact = (label: string, row: GrowthFact | null) => {
    if (row === null) return;
    if (!row.eventId || !Number.isSafeInteger(row.seq) || row.seq < 0 || !Number.isSafeInteger(row.businessMs) || row.businessMs < 0) errors.push(`${label} 事实无效`);
  };
  fact('r1-spin', g.r1Spin); fact('r1-sale', g.r1Sale); fact('r1-visit', g.r1Visit); fact('r1-goal', g.r1Goal);
  fact('R1', g.stageR1); fact('R2', g.stageR2); fact('R3', g.stageR3); fact('R4', g.stageR4);
  if ((g.stageR2 !== null || g.stageR3 !== null || g.stageR4 !== null) && g.stageR1 === null) errors.push('成长阶段前置不成立');
  if (g.stageR4 !== null && (g.stageR2 === null || g.stageR3 === null)) errors.push('R4 缺少前置阶段');
  if (g.stageR1 !== null && (!guideFactsComplete(state) || distinctR1(g) < GROWTH_PILOT.r1RequiredDistinctActions)) errors.push('R1 达成与事实不一致');
  if (new Set(g.claimedFamilies).size !== g.claimedFamilies.length || g.claimedFamilies.some((id) => !FAMILIES.has(id))) errors.push('growth 领奖记录无效');
  for (const family of g.claimedFamilies) {
    const stage = family.endsWith(':R2') ? g.stageR2 : family.endsWith(':R3') ? g.stageR3 : g.stageR4;
    if (stage === null) errors.push('未达成阶段却有领奖记录');
  }
  if (g.tracked !== null && !STAGES.includes(g.tracked)) errors.push('growth.tracked 无效');
  if (!Array.isArray(g.stageNoticesSeen) || g.stageNoticesSeen.some((id) => id !== 'R4')) errors.push('growth 完成提示记录无效');
  else if (g.stageNoticesSeen.includes('R4') && g.stageR4 === null) errors.push('未达成 R4 却记过完成提示');
  if (!Number.isSafeInteger(g.businessMs) || g.businessMs < 0) errors.push('growth.businessMs 无效');
  if (!Number.isSafeInteger(g.machineLevelPeak) || g.machineLevelPeak < 1) errors.push('整机等级峰值无效');
  if (!Number.isSafeInteger(g.componentLevelPeak) || g.componentLevelPeak < 0) errors.push('插件等级峰值无效');
  if (!Number.isSafeInteger(g.campaignPaymentReservedMinor) || g.campaignPaymentReservedMinor < 0) errors.push('活动支付义务无效');
  if (!Number.isSafeInteger(g.paidFruitBaseMinor) || g.paidFruitBaseMinor < 0) errors.push('付费水果累计基础价值无效');
  for (const [fruitId, qty] of Object.entries(g.excludedFruit)) {
    const held = state.inventory.fruits[fruitId] ?? 0;
    if (!Number.isSafeInteger(qty) || qty < 0 || qty > held) errors.push(`排除余额 ${fruitId} 无效`);
  }
  for (const [fruitId, qty] of Object.entries(g.equippedFruit)) {
    const held = state.inventory.fruits[fruitId] ?? 0;
    const teaching = g.excludedFruit[fruitId] ?? 0;
    if (!Number.isSafeInteger(qty) || qty < 0 || qty > Math.max(0, held - teaching)) errors.push(`配装产出余额 ${fruitId} 无效`);
  }
  for (const key of ['paidOrderCount', 'existingBuyerPurchases', 'equippedSaleMinor', 'surplusSoldQty', 'nonTeachingSpins'] as const) {
    if (!Number.isSafeInteger(g[key]) || g[key] < 0) errors.push(`日任务计数 ${key} 无效`);
  }
  for (const row of g.samples) {
    if ((row.kind !== 'produce' && row.kind !== 'sell') || !Number.isSafeInteger(row.valueMinor) || row.valueMinor < 0) errors.push('产销窗口记录无效');
  }
  for (const ids of [g.visitConversations, g.loadoutSpinIds, g.campaignBuyerIds, g.seenHookIds, g.claimedFamilies, Array.isArray(g.stageNoticesSeen) ? g.stageNoticesSeen : []]) {
    if (new Set(ids).size !== ids.length) errors.push('growth 身份重复');
  }
  return errors;
}
