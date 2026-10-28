// 机台：下注、开奖结算、完成入库与普通回收（docs/plan/01-system.md §3—§4；02-economy.md §2—§3；06-tech.md §7.3）。
// 纯函数。处理器只做规则校验与资产变化，序号消耗与命令表由 reducer 统一包裹。
// T4 起组件修正按 components.ts 在执行点取当前槽位：费用（总注费）、落点权重、奖励价值、回收；无组件时与 T2 一致。特殊奖不启用。
// #120 升级模式：开奖从机台余额扣 Σ押分 × 每分成本（整数分），不动钱包、不再二次折扣；旧配置仍从钱包扣注。

import type { Command } from './commands';
import { appliedFor, componentSnapshot, currentModifiers } from './components';
import { addValue, afterBet } from './credit';
import type { GameConfig } from './config';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import { BP_DEN, bpRatio, isSafeNonNegative, scaleFloor } from './math';
import type { Ratio } from './math';
import { pickWeighted } from './rng';
import { tutorialBetProblem, tutorialSpinCell } from './tutorial';
import { LEDGER_CAP } from './types';
import type { BasePayout, FruitId, GameState, LedgerReason, Money, PendingSpin, SymbolId } from './types';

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
  const cell = config.machine.cells[cellIndex];
  if (cell === undefined) throw new RangeError(`settle: 格位 ${cellIndex} 不存在`);
  const bet = bets[cell.symbolId] ?? 0;
  const base: BasePayout[] = [
    { cellIndex: cell.index, symbolId: cell.symbolId, bet, multiplier: cell.multiplier, rawScore: bet * cell.multiplier },
  ];
  const empty = { base, valueAfterModifiers: {}, fruitGrant: {}, newRemainders: {}, pointGrant: 0 };
  const rawScore = base[0]?.rawScore ?? 0;
  if (rawScore === 0) return empty;

  const value = scaleFloor(rawScore * config.machine.scoreToFruit.scoreValueMinor, yieldRatio);
  if (!Number.isSafeInteger(value)) throw new RangeError(`settle: 奖励价值 ${value} 超出安全整数`);
  // 特殊符号直接加机台积分：不铸造水果、不动任何水果尾数（四果路径保持原样）。
  if (config.machine.pointSymbols.includes(cell.symbolId)) {
    return { base, valueAfterModifiers: {}, fruitGrant: {}, newRemainders: {}, pointGrant: value };
  }

  const fruits = config.machine.symbols.find((s) => s.id === cell.symbolId)?.fruits;
  if (fruits === undefined || fruits.length === 0) throw new Error(`settle: 图案 ${cell.symbolId} 映射无效`);
  const valueAfterModifiers: Record<FruitId, Money> = {};
  const fruitGrant: Record<FruitId, number> = {};
  const newRemainders: Record<FruitId, Money> = {};
  for (const { fruitId, share } of splitRewardValue(value, fruits)) {
    const price = config.fruits.find((f) => f.id === fruitId)?.priceMinor;
    if (price === undefined || price <= 0) throw new Error(`settle: 图案 ${cell.symbolId} 映射无效`);
    // 果篮小值时部分水果分不到价值：不进快照，尾数原样。单果保持既有口径（始终记录）。
    if (share === 0 && fruits.length > 1) continue;
    const total = share + (remainders[fruitId] ?? 0);
    if (!Number.isSafeInteger(total)) throw new RangeError(`settle: 奖励价值 ${total} 超出安全整数`);
    valueAfterModifiers[fruitId] = total;
    fruitGrant[fruitId] = Math.floor(total / price);
    newRemainders[fruitId] = total % price;
  }
  return { base, valueAfterModifiers, fruitGrant, newRemainders, pointGrant: 0 };
}

export function startSpin(state: GameState, config: GameConfig): HandlerResult {
  const { machine, wallet } = state;
  if (machine.pendingSpin !== null) return fail('E_PENDING_SPIN', machine.pendingSpin.spinId);
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  // 特殊奖（送灯等）M1 不启用；若配置打开则拒绝，不以普通格代替（系统 §3.4）。
  if (config.machine.specialsEnabled) return fail('E_CONFIG_MISMATCH', 'specialsEnabled');

  for (const s of config.machine.symbols) {
    if (!isValidBet(machine.bets[s.id] ?? 0, config)) return fail('E_INVALID_BET', s.id);
  }
  for (const id of Object.keys(machine.bets)) {
    if (!config.machine.symbols.some((s) => s.id === id)) return fail('E_INVALID_BET', id);
  }
  const baseCost = betCost(machine.bets, config);
  if (baseCost === null) return fail('E_INVALID_BET', 'cost overflow');
  if (baseCost <= 0) return fail('E_NO_BET');
  const mods = currentModifiers(state, config);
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
  const result = settle(config, betSnapshot, state.inventory.remainders, cellIndex, mods.yield);
  const counter = state.counters.spin + 1;
  const spinId = `sp_${String(counter).padStart(6, '0')}`;
  const pending: PendingSpin = {
    spinId,
    cost,
    credit,
    betSnapshot,
    configId: config.key,
    componentSnapshot: componentSnapshot(state, config),
    stops: [cellIndex],
    ...result,
    modifiersApplied: appliedFor(mods, ['cost', 'credit_cost', 'weight', 'yield']),
    weights: mods.weightsModified ? { base: [...config.machine.stopWeights.weights], effective: mods.weights } : null,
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
        base: pending.base,
        fruitGrant: pending.fruitGrant,
        newRemainders: pending.newRemainders,
        pointGrant: pending.pointGrant,
      },
    ],
    ref: spinId,
  };
}

/** 按 pendingSpin 已定结果原子入库；不改现金、不重抽。特殊符号的 pointGrant 同一次提交加到机台积分（不重复发奖）。 */
export function completeSpin(state: GameState, cmd: Cmd<'CompleteSpin'>): HandlerResult {
  const pending = state.machine.pendingSpin;
  if (pending === null) return fail('E_NO_PENDING_SPIN', String(cmd.spinId));
  if (cmd.spinId !== pending.spinId) return fail('E_SPIN_MISMATCH', `${String(cmd.spinId)} ≠ ${pending.spinId}`);

  const fruits = { ...state.inventory.fruits };
  for (const [fruit, qty] of Object.entries(pending.fruitGrant)) fruits[fruit] = (fruits[fruit] ?? 0) + qty;
  const remainders = { ...state.inventory.remainders, ...pending.newRemainders };
  const seq = state.seq + 1;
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
      machine: { ...state.machine, pendingSpin: null, lastSpin: { ...pending, completedSeq: seq }, credit },
    },
    events: [
      {
        type: 'SpinCompleted',
        seq,
        spinId: pending.spinId,
        fruitGrant: pending.fruitGrant,
        newRemainders: pending.newRemainders,
        pointGrant: pending.pointGrant,
        won: Object.keys(pending.valueAfterModifiers).length > 0 || pending.pointGrant > 0,
      },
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
  const owned = state.inventory.fruits[cmd.fruitId] ?? 0;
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
      inventory: { ...state.inventory, fruits: { ...state.inventory.fruits, [cmd.fruitId]: owned - cmd.qty } },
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
