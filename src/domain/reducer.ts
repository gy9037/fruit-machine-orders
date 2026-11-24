// 唯一写入口 apply(state, cmd, ctx)：纯函数，不读时间、随机源或存储（docs/plan/06-tech.md §4）。
// 命令身份校验在前（stage:'identity'，不消耗序号）；通过后的规则拒绝（stage:'rule'）由 Store 调用
// recordRejection 生成“消耗序号 + 记录拒绝”的候选状态并持久化。同 ID 重放由 Store 在 apply 之前处理。
// 共用记账容量耗尽（stage:'capacity'，#121）与身份拒绝同样不记录、不消耗序号、不提交。

import { exceedsDailyCeiling } from './daily-ceiling';
import { claimDailyReward, rollDailies } from './growth-dailies';
import { acknowledgeGrowthStage, claimGrowthReward, dismissGrowthIntro, growthStageEvents, trackGrowthStage, updateGrowth } from './growth';
import { claimTask, completeGuide, updateTasks } from './tasks';
import { buyBox, collectBox, installComponent, sellItem, uninstallComponent } from './boxes';
import { COMMAND_TYPES, commandId, paramsHash } from './commands';
import type { Command } from './commands';
import type { GameConfig } from './config';
import { insertCoins, withdrawCoins } from './credit';
import { discoverPreference, dismissVisit, giftTaste, recommend, recommendPurchase, startCustomerFlow } from './customers';
import { grantDailyIncome } from './daily-income';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import { clearBets, completeSpin, eraseAwardCounts, sellFruit, sellRemainder, setBet, setRuleProfile, SPIN_LOCK_ALLOWED, startSpin, upgradeMachine } from './machine';
import type { HandlerResult } from './machine';
import { claimCommunityGift, declineCommunityBasket, fulfillCommunityBasket, publishCampaign, startRevisit, stopCampaign } from './community';
import { acceptOrder, cancelOrder, deliverOrder, rejectOrder, tick } from './orders';
import { claimRecovery } from './recovery';
import { lowPriceQuote, sellBuyback, sellLowPrice } from './shop';
import { buyFirstRepairBox, completeCalibration, firstRepairCommandBlock, protectRepairSale, reclaimRepairItem, recordTeachingInsert, recordTeachingSale, recordTeachingSpin, recordTeachingSpinComplete, repairPart, startCalibration } from './first-repair';
import { PROCESSED_COMMANDS_CAP } from './types';
import type { GameState, ProcessedCommand } from './types';
import { convertLegacyComponent, upgradeComponent } from './workshop';

export interface ApplyContext {
  config: GameConfig;
  today?: string;
  /** 当前选择界面的临时访客上下文，不保存到领域状态。 */
  pausedVisitId?: string | null;
}

export type RejectStage = 'identity' | 'rule' | 'capacity';

export type ApplyResult =
  | { ok: true; state: GameState; events: DomainEvent[] }
  | { ok: false; reason: RejectReason; stage: RejectStage; detail?: string };

function reject(stage: RejectStage, reason: RejectReason, detail?: string): ApplyResult {
  return detail === undefined ? { ok: false, reason, stage } : { ok: false, reason, stage, detail };
}

/** 命令身份：sessionId 一致、seq 为非负安全整数且大于 lastCommandSeq。 */
export function checkCommandIdentity(state: GameState, cmd: Command): ApplyResult | null {
  const { meta } = cmd;
  if (meta.sessionId !== state.sessionId) return reject('identity', 'E_WRONG_SESSION');
  if (!Number.isSafeInteger(meta.seq) || meta.seq < 0) return reject('identity', 'E_INVALID_SEQ', String(meta.seq));
  // 已用或更旧的序号：Store 先查 processedCommands 处理重放；到这里说明已淘汰或从未执行，绝不重新执行。
  if (meta.seq <= state.lastCommandSeq) return reject('identity', 'E_EXPIRED_COMMAND', commandId(meta));
  return null;
}

/** 写入命令表并消耗序号；表按 PROCESSED_COMMANDS_CAP 截断最旧记录。 */
function consume(
  state: GameState,
  cmd: Command,
  record: Pick<ProcessedCommand, 'resultCode' | 'rejectReason'>,
  resultRef: string | null = null,
): GameState {
  const entry: ProcessedCommand = {
    commandId: commandId(cmd.meta),
    type: String(cmd.type),
    seq: cmd.meta.seq,
    paramsHash: paramsHash(cmd),
    resultCode: record.resultCode,
    resultRef,
    rejectReason: record.rejectReason,
  };
  return {
    ...state,
    seq: state.seq + 1,
    lastCommandSeq: cmd.meta.seq,
    processedCommands: [...state.processedCommands, entry].slice(-PROCESSED_COMMANDS_CAP),
  };
}

function accept(state: GameState, cmd: Command, resultRef: string | null = null): GameState {
  const next = consume(state, cmd, { resultCode: 'ok', rejectReason: null }, resultRef);
  return { ...next, stats: { ...next.stats, commandsApplied: next.stats.commandsApplied + 1 } };
}

/**
 * 规则拒绝的持久化记录：消耗序号、写入 resultCode:'rejected'，经营资产不变；仅在跨日时同步任务日期高水位并清除过期日常进度。
 * 纯函数；只对已通过身份校验的命令调用。
 */
export function recordRejection(state: GameState, cmd: Command, reason: RejectReason, today: string | undefined, config: GameConfig): { state: GameState; events: DomainEvent[] } {
  const next = consume(state, cmd, { resultCode: 'rejected', rejectReason: reason });
  const recorded = rollDailies({ ...next, stats: { ...next.stats, commandsRejected: next.stats.commandsRejected + 1 } }, today, config);
  const events: DomainEvent[] = [{ type: 'CommandRejected', seq: recorded.seq, commandType: String(cmd.type), reason }];
  if (recorded.tasks.daily.day !== null && recorded.tasks.daily.day !== state.tasks.daily.day) events.push({ type: 'TaskDayChanged', seq: recorded.seq, date: recorded.tasks.daily.day });
  return { state: recorded, events };
}

/** 领域处理器结果 → ApplyResult：成功时在处理器产出的状态上消耗序号并写入命令表。 */
function wrap(cmd: Command, result: HandlerResult): ApplyResult {
  if (!result.ok) return reject('rule', result.reason, result.detail);
  return { ok: true, state: accept(result.state, cmd, result.ref), events: result.events };
}

/**
 * 内部计时推进（帧循环、命令前结清）：与 Tick 同一领域规则，但不是玩家命令——不校验、不消耗命令序号，
 * 不写命令表，也不计入 commandsApplied；只推进状态 seq（事件序号）。玩家预分配的命令身份因此跨帧仍有效。
 */
export function advanceClock(state: GameState, deltaMs: number, online: boolean, ctx: ApplyContext): ApplyResult {
  if (!Number.isSafeInteger(state.seq + 1)) return reject('capacity', 'E_COUNTER_EXHAUSTED', 'seq');
  const cmd: Command = { type: 'Tick', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq }, deltaMs, online };
  const result = tick(state, cmd, ctx.config, ctx.pausedVisitId ?? null);
  if (!result.ok) return reject('rule', result.reason, result.detail);
  return { ok: true, ...trackTasks(state, { ...result.state, seq: result.state.seq + 1 }, result.events, ctx.today, ctx.config) };
}

/**
 * 身份通过后执行；成功与规则拒绝分别核对各自要增长的共用计数（#121）：成功需 seq 与 commandsApplied +1 安全，
 * 记录拒绝需 seq 与 commandsRejected +1 安全。只挡实际增长的字段，无关计数到上界不影响另一条路径。
 */
export function apply(state: GameState, cmd: Command, ctx: ApplyContext): ApplyResult {
  const identity = checkCommandIdentity(state, cmd);
  if (identity !== null) return identity;
  if (!Number.isSafeInteger(state.seq + 1)) return reject('capacity', 'E_COUNTER_EXHAUSTED', 'seq');
  const result = run(state, cmd, ctx);
  if (result.ok) {
    if (!Number.isSafeInteger(state.stats.commandsApplied + 1)) return reject('capacity', 'E_COUNTER_EXHAUSTED', 'commandsApplied');
  } else if (result.stage === 'rule' && !Number.isSafeInteger(state.stats.commandsRejected + 1)) {
    return reject('capacity', 'E_COUNTER_EXHAUSTED', 'commandsRejected');
  }
  if (!result.ok) return result;
  const tracked = trackTasks(state, result.state, result.events, ctx.today, ctx.config);
  const overflow = dailyCeilingBreach(state, tracked.state, ctx.config);
  if (overflow !== null) return reject('rule', 'E_INVALID_PARAMS', overflow);
  return { ...result, state: tracked.state, events: tracked.events };
}

function dailyCeilingBreach(before: GameState, after: GameState, config: GameConfig): string | null {
  const metrics: Array<[Parameters<typeof exceedsDailyCeiling>[1], number, number]> = [
    ['sell_any', before.growth.paidFruitBaseMinor, after.growth.paidFruitBaseMinor],
    ['equipped_sale', before.growth.equippedSaleMinor, after.growth.equippedSaleMinor],
    ['fulfil', before.growth.paidOrderCount, after.growth.paidOrderCount],
    ['repeat_sale', before.growth.existingBuyerPurchases, after.growth.existingBuyerPurchases],
    ['clear_surplus', before.growth.surplusSoldQty, after.growth.surplusSoldQty],
    ['independent_spin', before.growth.nonTeachingSpins, after.growth.nonTeachingSpins],
    ['revisit', before.growth.visitConversations.length, after.growth.visitConversations.length],
  ];
  for (const [template, prev, next] of metrics) {
    if (next !== prev && exceedsDailyCeiling(next, template, config)) return `${template} overflow`;
  }
  for (const card of after.tasks.dailies.cards) {
    if (!exceedsDailyCeiling(card.baseline, card.template, config) && !exceedsDailyCeiling(card.goal, card.template, config)) continue;
    const old = before.tasks.dailies.cards.find((row) => row.id === card.id);
    if (old === undefined || old.baseline !== card.baseline || old.goal !== card.goal) return `${card.template} goal overflow`;
  }
  return null;
}

function dailyBoardMoved(before: GameState, after: GameState): boolean {
  return before.tasks.dailies !== after.tasks.dailies
    || before.tasks.daily !== after.tasks.daily
    || before.tasks.legacyDailyPending !== after.tasks.legacyDailyPending
    || before.tasks.legacyDailyClaimed !== after.tasks.legacyDailyClaimed
    || before.tasks.claimed !== after.tasks.claimed;
}

function trackTasks(before: GameState, after: GameState, events: DomainEvent[], today: string | undefined, config: GameConfig): { state: GameState; events: DomainEvent[] } {
  // 领奖命令自己已经分配过。其他命令用命令前的资源和累计值分配，这条命令里的合格事件记在分配之后。
  const base = dailyBoardMoved(before, after)
    ? after
    : { ...after, tasks: rollDailies({ ...before, tasks: after.tasks }, today, config).tasks };
  const state = updateGrowth(before, updateTasks(before, base, events, today), events, config);
  const reached = growthStageEvents(before, state);
  const dated = state.tasks.daily.day !== null && state.tasks.daily.day !== before.tasks.daily.day
    ? [{ type: 'TaskDayChanged' as const, seq: state.seq, date: state.tasks.daily.day }]
    : [];
  return { state, events: reached.length === 0 && dated.length === 0 ? events : [...events, ...reached, ...dated] };
}

function run(state: GameState, cmd: Command, ctx: ApplyContext): ApplyResult {
  const repairBlock = firstRepairCommandBlock(state, cmd);
  if (repairBlock !== null) return reject('rule', repairBlock);

  // 开奖逻辑段命令白名单（系统 §2.3）：优先于各命令自身校验，伪造命令同样被拒。
  if (state.machine.pendingSpin !== null && COMMAND_TYPES.includes(cmd.type) && !SPIN_LOCK_ALLOWED.includes(cmd.type)) {
    return reject('rule', 'E_PENDING_SPIN', String(cmd.type));
  }

  const { config } = ctx;
  switch (cmd.type) {
    case 'ClaimTask': {
      const rolled = rollDailies(state, ctx.today, config);
      const daily = claimDailyReward(rolled, cmd.taskId, ctx.today, config);
      if (daily !== null) return wrap(cmd, daily);
      return wrap(cmd, claimTask(rolled, cmd.taskId, ctx.today, config));
    }
    case 'CompleteGuide': return wrap(cmd, completeGuide(state));
    case 'TrackGrowthStage': return wrap(cmd, trackGrowthStage(state, cmd.stage));
    case 'DismissGrowthIntro': return wrap(cmd, dismissGrowthIntro(state));
    case 'AcknowledgeGrowthStage': return wrap(cmd, acknowledgeGrowthStage(state, cmd.stage));
    case 'ClaimGrowthReward': return wrap(cmd, claimGrowthReward(state, cmd.stage, config));
    case 'BuyFirstRepairBox': return wrap(cmd, buyFirstRepairBox(state, cmd, config));
    case 'RepairPart': return wrap(cmd, repairPart(state, cmd, config));
    case 'ReclaimRepairItem': return wrap(cmd, reclaimRepairItem(state, cmd, config));
    case 'StartCalibration': return wrap(cmd, startCalibration(state, cmd, config));
    case 'CompleteCalibration': return wrap(cmd, completeCalibration(state, cmd));
    case 'Noop': {
      const next = accept(state, cmd);
      return { ok: true, state: next, events: [{ type: 'NoopApplied', seq: next.seq }] };
    }
    case 'Debug': {
      if (typeof cmd.note !== 'string') return reject('rule', 'E_INVALID_PARAMS', 'note');
      const next = { ...accept(state, cmd), flags: { ...state.flags, debugTainted: true } };
      return { ok: true, state: next, events: [{ type: 'DebugNoted', seq: next.seq, note: cmd.note }] };
    }
    case 'SetBet':
      return wrap(cmd, setBet(state, cmd, config));
    case 'ClearBets':
      return wrap(cmd, clearBets(state, config));
    case 'StartSpin':
      return wrap(cmd, recordTeachingSpin(state, startSpin(state, config), cmd));
    case 'CompleteSpin':
      return wrap(cmd, recordTeachingSpinComplete(state, completeSpin(state, cmd), cmd));
    case 'UpgradeMachine':
      return wrap(cmd, upgradeMachine(state, cmd, config));
    case 'SetRuleProfile':
      return wrap(cmd, setRuleProfile(state, cmd, config));
    case 'EraseAwardCounts':
      return wrap(cmd, eraseAwardCounts(state, config));
    case 'SellFruit':
      return wrap(cmd, recordTeachingSale(state, sellFruit(state, cmd, config, `sell:${commandId(cmd.meta)}`), cmd));
    case 'SellRemainder':
      return wrap(cmd, sellRemainder(state, cmd, config, `sell:${commandId(cmd.meta)}`));
    case 'AcceptOrder':
      return wrap(cmd, acceptOrder(state, cmd, config));
    case 'RejectOrder':
      return wrap(cmd, rejectOrder(state, cmd, config));
    case 'DeliverOrder':
      return wrap(cmd, deliverOrder(state, cmd));
    case 'FulfillCommunityBasket':
      return wrap(cmd, fulfillCommunityBasket(state, cmd, config));
    case 'DeclineCommunityBasket':
      return wrap(cmd, declineCommunityBasket(state, cmd));
    case 'PublishCampaign':
      return wrap(cmd, publishCampaign(state, cmd, config));
    case 'StopCampaign':
      return wrap(cmd, stopCampaign(state, cmd));
    case 'StartRevisit':
      return wrap(cmd, startRevisit(state, cmd, config));
    case 'ClaimCommunityGift':
      return wrap(cmd, claimCommunityGift(state, cmd));
    case 'CancelOrder':
      return wrap(cmd, cancelOrder(state, cmd, config));
    case 'BuyBox':
      return wrap(cmd, buyBox(state, cmd, config));
    case 'CollectBox':
      return wrap(cmd, collectBox(state, cmd));
    case 'SellItem':
      return wrap(cmd, sellItem(state, cmd, config, `sell:${commandId(cmd.meta)}`));
    case 'SellBuyback':
      return wrap(cmd, protectRepairSale(state, sellBuyback(state, cmd, config, `buyback:${commandId(cmd.meta)}`), cmd, new Map(state.shop?.rows.map(r => [r.defId, r.unitPrice]) ?? [])));
    case 'SellLowPrice':
      return wrap(cmd, protectRepairSale(state, sellLowPrice(state, cmd, config, `lowprice:${commandId(cmd.meta)}`), cmd, new Map(config.items.map(d => [d.id, lowPriceQuote(config, d.id)?.unitPrice ?? 0]))));
    // 装配变化的结清记账 refId 为 settle:<commandId>；投退币为 credit:<commandId>（#120，供首修等后续包引用）。
    case 'InstallComponent':
      return wrap(cmd, installComponent(state, cmd, config, `settle:${commandId(cmd.meta)}`));
    case 'UninstallComponent':
      return wrap(cmd, uninstallComponent(state, cmd, config, `settle:${commandId(cmd.meta)}`));
    case 'InsertCoins':
      return wrap(cmd, recordTeachingInsert(state, insertCoins(state, cmd, config, `credit:${commandId(cmd.meta)}`), cmd));
    case 'WithdrawCoins':
      return wrap(cmd, withdrawCoins(state, config, `credit:${commandId(cmd.meta)}`));
    case 'UpgradeComponent':
      return wrap(cmd, upgradeComponent(state, cmd, config, `settle:${commandId(cmd.meta)}`));
    case 'ConvertLegacyComponent':
      return wrap(cmd, convertLegacyComponent(state, cmd, config, `settle:${commandId(cmd.meta)}`));
    case 'StartCustomerFlow':
      return wrap(cmd, startCustomerFlow(state, config));
    case 'DiscoverPreference':
      return wrap(cmd, discoverPreference(state, cmd, config));
    case 'GiftTaste':
      return wrap(cmd, giftTaste(state, cmd, config));
    case 'Recommend':
      return wrap(cmd, recommend(state, cmd, config));
    case 'RecommendPurchase':
      return wrap(cmd, recommendPurchase(state, cmd, config));
    case 'DismissVisit':
      return wrap(cmd, dismissVisit(state, cmd, config));
    case 'ClaimRecovery':
      return wrap(cmd, claimRecovery(state, config, `recovery:${commandId(cmd.meta)}`));
    case 'GrantDailyIncome':
      return wrap(cmd, grantDailyIncome(state, cmd.date, config));
    case 'Tick':
      return wrap(cmd, tick(state, cmd, config, ctx.pausedVisitId ?? null));
    default: {
      // 来自导入或外部输入的命令类型；已定义但未实现的玩法命令与未知类型分开报告。
      const type = (cmd as { type?: unknown }).type;
      if (COMMAND_TYPES.some((t) => t === type)) return reject('rule', 'E_NOT_IMPLEMENTED', String(type));
      return reject('rule', 'E_UNKNOWN_COMMAND', String(type));
    }
  }
}
