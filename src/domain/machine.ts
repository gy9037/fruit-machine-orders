// 机台：下注、开奖结算、完成入库与普通回收（docs/plan/01-system.md §3—§4；02-economy.md §2—§3；06-tech.md §7.3）。
// 纯函数。处理器只做规则校验与资产变化，序号消耗与命令表由 reducer 统一包裹。
// T4 起组件修正按 components.ts 在执行点取当前槽位：费用（总注费）、落点权重、奖励价值、回收；无组件时与 T2 一致。特殊奖不启用。
// #120 升级模式：开奖从机台余额扣 Σ押分 × 每分成本（整数分），不动钱包、不再二次折扣；旧配置仍从钱包扣注。

import type { Command } from './commands';
import { appliedFor, checkLoadout, componentSnapshot, computeModifiers, currentModifiers, installedComponents, rtpConflictDetail } from './components';
import { classicPlayId, CLASSIC_PROFILE_LABEL, drawLayeredLuck, MIXED_PROFILE_LABEL, MIXED_RULE_VERSION, ruleFor, upgradeCostMinor, upgradeSalesNeedMinor } from './machine-rules';
import { addValue, afterBet } from './credit';
import type { GameConfig } from './config';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import { availableFruit } from './fruit-reserve';
import { BP_DEN, bpRatio, isSafeNonNegative, scaleFloor } from './math';
import type { Ratio } from './math';
import { pickWeighted } from './rng';
import { tutorialBetProblem, tutorialSpinCell } from './tutorial';
import { LEDGER_CAP } from './types';
import type { AwardCounts, BasePayout, FruitId, GameState, GiftLampResult, LedgerReason, LuckOutcomeWeights, LuckPlayId, LuckSpinResult, Money, PendingSpin, SpinRuleSnapshot, SymbolId } from './types';

export type HandlerResult =
  | { ok: true; state: GameState; events: DomainEvent[]; ref: string | null }
  | { ok: false; reason: RejectReason; detail?: string };

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** 开奖逻辑段（pendingSpin 存在）允许提交的命令；其余一律 E_PENDING_SPIN（系统 §2.3）。 */
export const SPIN_LOCK_ALLOWED: readonly Command['type'][] = ['CompleteSpin', 'Tick', 'Noop', 'Debug'];

/** 无奖励修正：Y = 10000 bp。 */
const BASE_YIELD = bpRatio(BP_DEN);

function fail(reason: RejectReason, detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

/** 未完成的搜箱会话禁止启动／编辑下注、买箱与改装（系统 §2.3、§6.1、§7.1）。 */
export function boxBusy(state: GameState): boolean {
  return state.boxes !== null && state.boxes.status !== 'done';
}

/** 合法押分：0（未押）或 [min, max] 内的安全整数（系统 §3.1，不自动截断）。 */
export function isValidBet(amount: unknown, config: GameConfig): amount is number {
  const { min, max } = config.machine.bet;
  return isSafeNonNegative(amount) && (amount === 0 || (amount >= min && amount <= max));
}

/** 基础费用 = Σ 押分 × 单位注费；超出安全整数时返回 null。 */
export function betCost(bets: Record<SymbolId, number>, config: GameConfig): Money | null {
  let total = 0;
  for (const amount of Object.values(bets)) total += amount;
  const cost = total * config.machine.bet.coinMinor;
  return Number.isSafeInteger(cost) ? cost : null;
}

/** 追加账本条目；超出 LEDGER_CAP 时把截掉的 delta 并入 ledgerOpeningCash，保持守恒。 */
export function addLedger(state: GameState, seq: number, delta: Money, reason: LedgerReason, refId: string): GameState {
  const ledger = [...state.ledger, { seq, delta, reason, refId }];
  const dropped = ledger.length - LEDGER_CAP;
  if (dropped <= 0) return { ...state, ledger };
  const carried = ledger.slice(0, dropped).reduce((a, e) => a + e.delta, 0);
  return { ...state, ledger: ledger.slice(dropped), ledgerOpeningCash: state.ledgerOpeningCash + carried };
}

export function setBet(state: GameState, cmd: Cmd<'SetBet'>, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (typeof cmd.symbolId !== 'string' || !config.machine.symbols.some((s) => s.id === cmd.symbolId)) {
    return fail('E_INVALID_BET', `symbolId ${String(cmd.symbolId)}`);
  }
  if (!isValidBet(cmd.amount, config)) return fail('E_INVALID_BET', `amount ${String(cmd.amount)}`);
  const previous = state.machine.bets[cmd.symbolId] ?? 0;
  return {
    ok: true,
    state: { ...state, machine: { ...state.machine, bets: { ...state.machine.bets, [cmd.symbolId]: cmd.amount } } },
    events: [{ type: 'BetPlaced', seq: state.seq + 1, symbolId: cmd.symbolId, amount: cmd.amount, previous }],
    ref: null,
  };
}

export function clearBets(state: GameState, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  const bets = Object.fromEntries(config.machine.symbols.map((s) => [s.id, 0]));
  return {
    ok: true,
    state: { ...state, machine: { ...state.machine, bets } },
    events: [{ type: 'BetsCleared', seq: state.seq + 1 }],
    ref: null,
  };
}

/** 擦除累计中奖次数：只清计数，不动余额、库存、押分、上局快照与结算历史。 */
export function eraseAwardCounts(state: GameState, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  const symbols = Object.fromEntries(config.machine.symbols.map((s) => [s.id, { small: 0, big: 0 }]));
  const total = Object.values(state.machine.awardCounts.symbols).reduce((a, row) => a + row.small + row.big, 0);
  return {
    ok: true,
    state: { ...state, machine: { ...state.machine, awardCounts: { symbols, luck: 0 } } },
    events: [{ type: 'AwardCountsErased', seq: state.seq + 1, luck: state.machine.awardCounts.luck, symbols: total }],
    ref: null,
  };
}

/**
 * 本局修正后新增价值按图案奖励列表分配（#103）：每项 floor(value/n)，余数 value mod n 按列表顺序各补 1。
 * 单果图案 n = 1 即全额。返回与列表同序；份额为 0 的项也保留，由调用方决定是否写入快照。
 */
export function splitRewardValue(value: Money, fruits: readonly FruitId[]): Array<{ fruitId: FruitId; share: Money }> {
  if (fruits.length === 0) throw new RangeError('splitRewardValue: 奖励列表为空');
  const each = Math.floor(value / fruits.length);
  const extra = value % fruits.length;
  return fruits.map((fruitId, i) => ({ fruitId, share: each + (i < extra ? 1 : 0) }));
}

/**
 * 结算管线第 3—5 层：原得分 → 本局奖励价值（×Y，不含旧尾数）→ 按图案奖励列表分配 → 每果加该果旧尾数一次
 * → 整数水果＋新尾数。valueAfterModifiers 记录每果“份额＋旧尾数”，与既有快照口径一致。份额为 0 的水果不写入快照，
 * 其尾数保持不变（单果图案始终记录）。空奖返回空记录。
 * #141 R5B：pointSymbols 中的特殊符号不铸造水果／果篮，把同一奖励价值记为 pointGrant（CompleteSpin 加到机台积分），
 * 尾数原样不动；RTP 数值不变（奖励价值与旧果篮相同）。
 */
export function settle(
  config: GameConfig,
  bets: Record<SymbolId, number>,
  remainders: Record<FruitId, Money>,
  cellIndex: number,
  yieldRatio: Ratio = BASE_YIELD,
): Pick<PendingSpin, 'base' | 'valueAfterModifiers' | 'fruitGrant' | 'newRemainders' | 'pointGrant'> {
  return settleStops(config, bets, remainders, [cellIndex], yieldRatio);
}

/**
 * 多格结算（G-LUCK）：stops 顺序为主停 + 送灯。LUCK 格不产生 BasePayout、不派奖；
 * 每个普通格按押分×倍率折算同一奖励价值，积分符号累加 pointGrant，四果按份额累加后加一次旧尾数。
 * 同一图案不同格位分别计算；同图案多灯不会互相覆盖。
 */
export function settleStops(
  config: GameConfig,
  bets: Record<SymbolId, number>,
  remainders: Record<FruitId, Money>,
  stops: readonly number[],
  yieldRatio: Ratio = BASE_YIELD,
): Pick<PendingSpin, 'base' | 'valueAfterModifiers' | 'fruitGrant' | 'newRemainders' | 'pointGrant'> {
  const base: BasePayout[] = [];
  const shares: Record<FruitId, Money> = {};
  let pointGrant = 0;
  for (const cellIndex of stops) {
    const cell = config.machine.cells[cellIndex];
    if (cell === undefined) throw new RangeError(`settleStops: 格位 ${cellIndex} 不存在`);
    if (cell.symbolId === null) continue;
    const symbolId = cell.symbolId;
    const bet = bets[symbolId] ?? 0;
    const rawScore = bet * cell.multiplier;
    base.push({ cellIndex: cell.index, symbolId, bet, multiplier: cell.multiplier, rawScore });
    if (rawScore === 0) continue;
    const value = scaleFloor(rawScore * config.machine.scoreToFruit.scoreValueMinor, yieldRatio);
    if (!Number.isSafeInteger(value)) throw new RangeError(`settleStops: 奖励价值 ${value} 超出安全整数`);
    // 特殊符号直接加机台积分：不铸造水果、不动任何水果尾数（四果路径保持原样）。
    if (config.machine.pointSymbols.includes(symbolId)) {
      pointGrant += value;
      if (!Number.isSafeInteger(pointGrant)) throw new RangeError(`settleStops: 积分奖励 ${pointGrant} 超出安全整数`);
      continue;
    }
    const fruits = config.machine.symbols.find((s) => s.id === symbolId)?.fruits;
    if (fruits === undefined || fruits.length === 0) throw new Error(`settleStops: 图案 ${symbolId} 映射无效`);
    for (const { fruitId, share } of splitRewardValue(value, fruits)) {
      if (share === 0) continue;
      shares[fruitId] = (shares[fruitId] ?? 0) + share;
      if (!Number.isSafeInteger(shares[fruitId])) throw new RangeError(`settleStops: 奖励价值 ${shares[fruitId]} 超出安全整数`);
    }
  }

  const valueAfterModifiers: Record<FruitId, Money> = {};
  const fruitGrant: Record<FruitId, number> = {};
  const newRemainders: Record<FruitId, Money> = {};
  for (const [fruitId, share] of Object.entries(shares)) {
    const price = config.fruits.find((f) => f.id === fruitId)?.priceMinor;
    if (price === undefined || price <= 0) throw new Error(`settleStops: 水果 ${fruitId} 价格无效`);
    // 旧尾数只加一次；多格的新增价值先累加，再统一换整果。
    const total = share + (remainders[fruitId] ?? 0);
    if (!Number.isSafeInteger(total)) throw new RangeError(`settleStops: 奖励价值 ${total} 超出安全整数`);
    valueAfterModifiers[fruitId] = total;
    fruitGrant[fruitId] = Math.floor(total / price);
    newRemainders[fruitId] = total % price;
  }
  return { base, valueAfterModifiers, fruitGrant, newRemainders, pointGrant };
}

/** 主停 LUCK 后：抽赠送灯数，再从“全部格位减已用格位”中按赠送权重复位抽取，不放回。 */
function drawLuckGifts(
  rng: StateRng,
  config: GameConfig,
  mainCell: number,
  bets: Record<SymbolId, number>,
): { rng: StateRng; luck: LuckSpinResult; stops: number[]; playId: LuckPlayId; giftWeights: number[] } {
  const luck = config.machine.luck;
  if (luck === null) throw new Error('drawLuckGifts: 配置缺少 LUCK 赠送表');
  const countDraw = pickWeighted(rng, luck.giftCounts.map((g) => g.weight));
  rng = countDraw.rng;
  const gift = luck.giftCounts[countDraw.value];
  if (gift === undefined) throw new Error('drawLuckGifts: 赠送灯数索引无效');
  const used = new Set<number>([mainCell]);
  const lamps: LuckSpinResult['lamps'] = [];
  const stops: number[] = [];
  const weights = luck.giftWeights[luck.profileId] ?? [];
  for (let i = 0; i < gift.lamps; i++) {
    const pool = weights.map((w, index) => (used.has(index) ? 0 : w));
    const draw = pickWeighted(rng, pool);
    rng = draw.rng;
    const picked = draw.value;
    const cell = config.machine.cells[picked];
    if (cell === undefined) throw new Error('drawLuckGifts: 落点格位无效');
    used.add(picked);
    stops.push(picked);
    let result: GiftLampResult;
    if (cell.symbolId === null) result = 'eaten';
    else if ((bets[cell.symbolId] ?? 0) === 0) result = 'empty';
    else result = 'payout';
    lamps.push({ cellIndex: picked, result });
  }
  const playId = classicPlayId(gift.lamps);
  return { rng, luck: { triggered: true, giftCount: gift.lamps, ateMain: gift.lamps === 0, lamps, playId }, stops, playId, giftWeights: [...weights] };
}

function classicOutcomeWeights(config: GameConfig): LuckOutcomeWeights {
  const luck = config.machine.luck;
  const weight = (lamps: number): number => luck?.giftCounts.find((row) => row.lamps === lamps)?.weight ?? 0;
  return { eat: weight(0), gift1: weight(1), gift2: weight(2), gift3: weight(3), train: 0 };
}

type StateRng = GameState['rng'];

export function startSpin(state: GameState, config: GameConfig): HandlerResult {
  const { machine, wallet } = state;
  if (machine.pendingSpin !== null) return fail('E_PENDING_SPIN', machine.pendingSpin.spinId);
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  // This LUCK expectation correction gates affected LUCK configurations, including zero-gift profiles.
  // No-LUCK legacy configurations retain their pre-existing StartSpin policy. Existing items are never removed.
  // Pending completion is intentionally handled separately using its locked snapshot.
  const profile = machine.ruleProfile === 'mixed' ? 'mixed' : 'classic';
  if (profile === 'mixed' && machine.level < 2) return fail('E_INVALID_PARAMS', '混合规则档尚未解锁');
  const activeRule = ruleFor(config, profile);
  const installed = installedComponents(machine.slots, state.inventory.items, config);
  if (config.machine.luck !== null && Object.values(machine.slots).some(id => id !== null) && checkLoadout(installed, config, activeRule)?.kind === 'rtp') return fail('E_RTP_CAP', '请到改装工作台卸下或调整组件');
  // 特殊奖开启由 checkGameConfig 保证 LUCK 格与赠送表完整；这里不再拒绝，按锁定结果一次抽完。

  for (const s of config.machine.symbols) {
    if (!isValidBet(machine.bets[s.id] ?? 0, config)) return fail('E_INVALID_BET', s.id);
  }
  for (const id of Object.keys(machine.bets)) {
    if (!config.machine.symbols.some((s) => s.id === id)) return fail('E_INVALID_BET', id);
  }
  const baseCost = betCost(machine.bets, config);
  if (baseCost === null) return fail('E_INVALID_BET', 'cost overflow');
  if (baseCost <= 0) return fail('E_NO_BET');
  const mods = computeModifiers(installed, config, activeRule.baseWeights);
  const units = Object.values(machine.bets).reduce((a, b) => a + b, 0);
  let cost: Money = 0;
  let credit: PendingSpin['credit'] = null;
  let machineCredit = machine.credit;
  if (mods.creditRate !== null) {
    // 机台分账（#120）：整数分 × 当局每分成本从机台价值扣除；钱包不变。
    if (machine.credit === null) return fail('E_CONFIG_MISMATCH', '没有机台分账');
    const value = afterBet(machine.credit.value, mods.creditRate, units);
    if (value === null) return fail('E_INSUFFICIENT_CREDITS', `${units} 分`);
    credit = { bet: units, rate: mods.creditRate };
    machineCredit = { value };
  } else {
    // 旧配置费用层：对整次总注应用合成费用系数后取整（系统 §7.3），从钱包扣。
    cost = scaleFloor(baseCost, mods.cost);
    if (cost <= 0) return fail('E_NO_BET', 'cost after modifiers');
    const available = wallet.cash - wallet.frozen;
    if (available < cost) return fail('E_INSUFFICIENT_FUNDS', `available ${available} < cost ${cost}`);
  }

  // 校验全部通过后才耗随机数：抽取顺序固定为一次普通停格（无送灯）；导向件时按生效权重抽。
  // R5A 教学首抽：固定落在第一个苹果 ×5 格，不耗主 RNG；只允许苹果押 1 分，结算正好 20 个苹果。
  const tutorialCell = tutorialSpinCell(state, config);
  let rng = state.rng;
  let cellIndex: number;
  if (tutorialCell !== null) {
    const problem = tutorialBetProblem(state, config);
    if (problem !== null) return fail('E_INVALID_BET', problem);
    cellIndex = tutorialCell;
  } else {
    const draw = pickWeighted(state.rng, mods.weights);
    rng = draw.rng;
    cellIndex = config.machine.cells[draw.value]?.index ?? draw.value;
  }
  const betSnapshot = { ...machine.bets };
  // 主停 LUCK 时一次锁定内部玩法和全部落点；刷新/存读档只读快照，不重抽。
  const mainCell = config.machine.cells[cellIndex];
  let luck: LuckSpinResult | null = null;
  let stops = [cellIndex];
  let luckWeights: LuckOutcomeWeights | null = null;
  let giftWeights: number[] | null = null;
  let trainStartWeights: number[] | null = null;
  let train: SpinRuleSnapshot['train'] = null;
  const hitLuck = mainCell?.symbolId === null && config.machine.luck !== null && tutorialCell === null;
  if (hitLuck && profile === 'mixed') {
    const layered = drawLayeredLuck(rng, config, cellIndex, betSnapshot);
    rng = layered.rng;
    luck = { triggered: true, giftCount: layered.lamps.length, ateMain: layered.playId === 'eat', lamps: layered.lamps, playId: layered.playId };
    stops = [cellIndex, ...layered.stops];
    luckWeights = layered.luckWeights;
    giftWeights = layered.giftWeights;
    trainStartWeights = layered.trainStartWeights;
    train = layered.train;
  } else if (hitLuck) {
    const gifts = drawLuckGifts(rng, config, cellIndex, betSnapshot);
    rng = gifts.rng;
    luck = gifts.luck;
    stops = [cellIndex, ...gifts.stops];
    luckWeights = classicOutcomeWeights(config);
    giftWeights = gifts.giftWeights;
  }
  const result = settleStops(config, betSnapshot, state.inventory.remainders, stops, mods.yield);
  const counter = state.counters.spin + 1;
  const spinId = `sp_${String(counter).padStart(6, '0')}`;
  const baseWeights = activeRule.baseWeights ?? config.machine.stopWeights.weights;
  const pending: PendingSpin = {
    spinId,
    cost,
    credit,
    betSnapshot,
    configId: config.key,
    componentSnapshot: componentSnapshot(state, config),
    stops,
    luck,
    ...result,
    modifiersApplied: appliedFor(mods, ['cost', 'credit_cost', 'weight', 'yield']),
    weights: profile === 'mixed' || mods.weightsModified ? { base: [...baseWeights], effective: [...mods.weights] } : null,
    rule: {
      ruleVersion: profile === 'mixed' ? MIXED_RULE_VERSION : 'classic',
      profile,
      pilot: profile === 'mixed',
      weightProfileId: profile === 'mixed' ? 'baseline' : config.machine.stopWeights.profileId,
      mainOutcome: hitLuck ? 'luck' : 'normal',
      mainWeights: [...mods.weights],
      luckWeights,
      giftWeights,
      trainStartWeights,
      train,
      settlementId: spinId,
    },
  };
  const seq = state.seq + 1;
  const spun: GameState = {
    ...state,
    rng,
    wallet: { ...wallet, cash: wallet.cash - cost },
    machine: { ...machine, pendingSpin: pending, credit: machineCredit },
    counters: { ...state.counters, spin: counter },
    stats: { ...state.stats, spins: state.stats.spins + 1 },
  };
  // 机台分开奖不动钱包，不记钱包账本；旧钱包扣注照记 bet。
  const next = credit === null ? addLedger(spun, seq, -cost, 'bet', spinId) : spun;
  return {
    ok: true,
    state: next,
    events: [
      {
        type: 'SpinResolved',
        seq,
        spinId,
        cost,
        credits: credit?.bet ?? null,
        stops: pending.stops,
        luck: pending.luck,
        base: pending.base,
        fruitGrant: pending.fruitGrant,
        newRemainders: pending.newRemainders,
        pointGrant: pending.pointGrant,
      },
    ],
    ref: spinId,
  };
}

/** 中奖次数档位：小图 ×3 为 small；BAR60/120 分 small/big；其余有奖格为 big。 */
function awardTier(symbolId: SymbolId, multiplier: number): 'small' | 'big' {
  if (symbolId === 'bar') return multiplier >= 120 ? 'big' : 'small';
  return multiplier <= 3 ? 'small' : 'big';
}

/** 本局中奖次数增量：同一局同一图案同一档只 +1；LUCK 触发单独 +1（吃灯也算）。 */
function nextAwardCounts(counts: AwardCounts, pending: PendingSpin): AwardCounts | null {
  const symbols: AwardCounts['symbols'] = Object.fromEntries(
    Object.entries(counts.symbols).map(([id, row]) => [id, { ...row }]),
  );
  const seen = new Set<string>();
  for (const hit of pending.base) {
    if (hit.rawScore <= 0) continue;
    const tier = awardTier(hit.symbolId, hit.multiplier);
    const key = `${hit.symbolId}:${tier}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = symbols[hit.symbolId] ?? { small: 0, big: 0 };
    const next = row[tier] + 1;
    if (!Number.isSafeInteger(next)) return null;
    symbols[hit.symbolId] = { ...row, [tier]: next };
  }
  let luck = counts.luck;
  if (pending.luck?.triggered === true) {
    luck += 1;
    if (!Number.isSafeInteger(luck)) return null;
  }
  return { symbols, luck };
}

/** 按 pendingSpin 已定结果原子入库；不改现金、不重抽。特殊符号的 pointGrant 同一次提交加到机台积分（不重复发奖）。 */
export function completeSpin(state: GameState, cmd: Cmd<'CompleteSpin'>): HandlerResult {
  const pending = state.machine.pendingSpin;
  if (pending === null) return fail('E_NO_PENDING_SPIN', String(cmd.spinId));
  if (cmd.spinId !== pending.spinId) return fail('E_SPIN_MISMATCH', `${String(cmd.spinId)} ≠ ${pending.spinId}`);

  const fruits = { ...state.inventory.fruits };
  for (const [fruit, qty] of Object.entries(pending.fruitGrant)) fruits[fruit] = (fruits[fruit] ?? 0) + qty;
  const remainders = { ...state.inventory.remainders, ...pending.newRemainders };
  const awardCounts = nextAwardCounts(state.machine.awardCounts, pending);
  if (awardCounts === null) return fail('E_COUNTER_EXHAUSTED', 'awardCounts');
  const seq = state.seq + 1;
  const qualifiedIds = qualifiedLoadoutIds(state, pending);
  // #141 R5B：特殊符号的奖励价值在这一次提交加到机台积分；钱包与账本不变。
  let credit = state.machine.credit;
  if (pending.pointGrant > 0) {
    if (credit === null) throw new RangeError('completeSpin: 没有机台分账，无法发放积分');
    const value = addValue(credit.value, pending.pointGrant);
    if (value === null) throw new RangeError('completeSpin: 机台积分溢出');
    credit = { value };
  }
  return {
    ok: true,
    state: {
      ...state,
      inventory: { ...state.inventory, fruits, remainders },
      machine: { ...state.machine, pendingSpin: null, lastSpin: { ...pending, completedSeq: seq }, awardCounts, credit },
    },
    events: [
      {
        type: 'SpinCompleted',
        seq,
        spinId: pending.spinId,
        fruitGrant: pending.fruitGrant,
        newRemainders: pending.newRemainders,
        pointGrant: pending.pointGrant,
        luck: pending.luck,
        won: Object.keys(pending.valueAfterModifiers).length > 0 || pending.pointGrant > 0,
      },
      ...(qualifiedIds === null ? [] : [{
        type: 'QualifiedLoadoutSpinSettled' as const,
        seq,
        eventId: `loadout:${pending.spinId}`,
        spinId: pending.spinId,
        componentIds: qualifiedIds,
      }]),
    ],
    ref: pending.spinId,
  };
}

function fruitPrice(config: GameConfig, fruitId: unknown): Money | null {
  return config.fruits.find((f) => f.id === fruitId)?.priceMinor ?? null;
}

function sellLocked(state: GameState, config: GameConfig): HandlerResult | null {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (!config.features.normalRecycle) return fail('E_RECYCLE_DISABLED');
  return null;
}

/** 卖出整数水果：基础回收价 × 数量，再应用合成回收系数取整（系统 §7.3）。 */
export function sellFruit(state: GameState, cmd: Cmd<'SellFruit'>, config: GameConfig, ref: string): HandlerResult {
  const locked = sellLocked(state, config);
  if (locked !== null) return locked;
  const price = fruitPrice(config, cmd.fruitId);
  if (price === null) return fail('E_INVALID_PARAMS', `fruitId ${String(cmd.fruitId)}`);
  if (!isSafeNonNegative(cmd.qty) || cmd.qty === 0) return fail('E_INVALID_PARAMS', `qty ${String(cmd.qty)}`);
  const owned = availableFruit(state, cmd.fruitId);
  if (owned < cmd.qty) return fail('E_INSUFFICIENT_FRUIT', `${cmd.fruitId} ${owned} < ${cmd.qty}`);
  const gross = price * cmd.qty;
  if (!Number.isSafeInteger(gross)) return fail('E_INVALID_PARAMS', 'amount overflow');
  const amount = scaleFloor(gross, currentModifiers(state, config).recycle);
  // 到账后现金须是安全整数：越界整笔拒绝，不截断、不依赖提交前断言（#121）。
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');

  const seq = state.seq + 1;
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, cash },
      inventory: { ...state.inventory, fruits: { ...state.inventory.fruits, [cmd.fruitId]: (state.inventory.fruits[cmd.fruitId] ?? 0) - cmd.qty } },
    },
    seq,
    amount,
    'sell_fruit',
    ref,
  );
  return { ok: true, state: next, events: [{ type: 'FruitSold', seq, fruitId: cmd.fruitId, qty: cmd.qty, amount }], ref };
}

/** 清零单一水果的奖励尾数，按基础价值应用回收系数后入账；不跨水果合并。 */
export function sellRemainder(state: GameState, cmd: Cmd<'SellRemainder'>, config: GameConfig, ref: string): HandlerResult {
  const locked = sellLocked(state, config);
  if (locked !== null) return locked;
  if (fruitPrice(config, cmd.fruitId) === null) return fail('E_INVALID_PARAMS', `fruitId ${String(cmd.fruitId)}`);
  const remainder = state.inventory.remainders[cmd.fruitId] ?? 0;
  if (remainder <= 0) return fail('E_NO_REMAINDER', cmd.fruitId);
  const amount = scaleFloor(remainder, currentModifiers(state, config).recycle);
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');

  const seq = state.seq + 1;
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, cash },
      inventory: { ...state.inventory, remainders: { ...state.inventory.remainders, [cmd.fruitId]: 0 } },
    },
    seq,
    amount,
    'sell_remainder',
    ref,
  );
  return { ok: true, state: next, events: [{ type: 'RemainderSold', seq, fruitId: cmd.fruitId, amount }], ref };
}

function isTeachingSpin(state: GameState, spinId: string): boolean {
  const repair = state.firstRepair;
  if (repair.mode !== 'required' || repair.version !== 2) return false;
  return repair.teachingSpin?.spinId === spinId;
}

/** 非教学、且快照里有一件已装的 Lv2+ 插件时，返回这份配装的组件 id。 */
function qualifiedLoadoutIds(state: GameState, pending: PendingSpin): string[] | null {
  if (isTeachingSpin(state, pending.spinId)) return null;
  const components = pending.componentSnapshot.flatMap((id) => {
    const item = state.inventory.items[id];
    return item?.kind === 'component' ? [item] : [];
  });
  if (!components.some((item) => (item.upgrade?.level ?? 0) >= 2)) return null;
  return components.map((item) => item.id);
}

function validTxnId(txnId: unknown): txnId is string {
  return typeof txnId === 'string' && txnId.length > 0 && txnId.length <= 80 && /^[A-Za-z0-9:_-]+$/.test(txnId);
}

/** 整机 Lv1→Lv2。扣款和等级在同一份返回状态里；调用方整份保存，失败则两样都没有。 */
export function upgradeMachine(state: GameState, cmd: Cmd<'UpgradeMachine'>, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (!validTxnId(cmd.txnId)) return fail('E_INVALID_PARAMS', '事务 ID 无效');
  const { machine } = state;
  if (machine.level >= 2) {
    if (machine.upgradeTxnId === cmd.txnId) return { ok: true, state, events: [], ref: cmd.txnId };
    return fail('E_INVALID_PARAMS', '整机已经是二级，不会再次扣款');
  }
  const scale = config.currency.moneyScale;
  const need = upgradeSalesNeedMinor(scale);
  const sales = state.growth.paidFruitBaseMinor;
  if (!Number.isSafeInteger(sales) || sales < need) {
    return fail('E_INVALID_PARAMS', `营业水果基础价值 ${sales}/${need}，还没达到升级条件`);
  }
  const cost = upgradeCostMinor(scale);
  const available = state.wallet.cash - state.wallet.frozen;
  if (!Number.isSafeInteger(cost) || available < cost) {
    const gap = Math.max(0, cost - Math.max(0, available));
    return fail('E_INSUFFICIENT_FUNDS', `还差 ${gap}，升级需要 ${cost}`);
  }
  const cash = state.wallet.cash - cost;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');
  const seq = state.seq + 1;
  const eventId = `machine-level:${cmd.txnId}`;
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, cash },
      machine: { ...machine, level: 2, upgradeTxnId: cmd.txnId },
    },
    seq,
    -cost,
    'machine_upgrade',
    eventId,
  );
  return {
    ok: true,
    state: next,
    events: [{ type: 'MachineLevelReached', seq, eventId, level: 2 }],
    ref: eventId,
  };
}

/** 只切换已解锁的规则档。超限时原档位和配装都不改，也不扣款。 */
export function setRuleProfile(state: GameState, cmd: Cmd<'SetRuleProfile'>, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (cmd.profile !== 'classic' && cmd.profile !== 'mixed') return fail('E_INVALID_PARAMS', '规则档无效');
  if (cmd.profile === 'mixed' && state.machine.level < 2) return fail('E_INVALID_PARAMS', '整机还是一级，不能使用试跑规则档');
  if (cmd.profile === state.machine.ruleProfile) return { ok: true, state, events: [], ref: cmd.profile };
  const installed = installedComponents(state.machine.slots, state.inventory.items, config);
  const target = ruleFor(config, cmd.profile);
  const violation = checkLoadout(installed, config, target);
  if (violation?.kind === 'family') return fail('E_COMPONENT_FAMILY', `${violation.familyId}: ${violation.itemIds.join(' / ')}`);
  if (violation?.kind === 'bounds') return fail('E_COMPONENT_BOUNDS', `${violation.layer} ${violation.ratio.num}/${violation.ratio.den}`);
  if (violation?.kind === 'rtp') {
    const from = state.machine.ruleProfile === 'mixed' ? MIXED_PROFILE_LABEL : CLASSIC_PROFILE_LABEL;
    const to = cmd.profile === 'mixed' ? MIXED_PROFILE_LABEL : CLASSIC_PROFILE_LABEL;
    return fail('E_RTP_CAP', `不能从${from}换到${to}：${rtpConflictDetail(installed, config, target, violation.symbolId, violation.bet)}。原档位和配装保持不变`);
  }
  return {
    ok: true,
    state: { ...state, machine: { ...state.machine, ruleProfile: cmd.profile } },
    events: [],
    ref: cmd.profile,
  };
}
