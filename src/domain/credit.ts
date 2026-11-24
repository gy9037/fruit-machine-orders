// 机台分账（#120；R4 用户决定“整数下注、精确余分、退币不足 0.01 币尾数保留、换装保原成本价值不重估”；
// 扩展合同 v2 §4；纯材料提案 v2 §3）。纯函数；序号与命令表由 reducer 包裹。
//
// 表示：机台保存金币价值 value（最小单位，约分有理数）。每分成本 rate = BET_COIN_MINOR × Π credit_cost 由当前装配决定。
// - 投币：钱包可用金币 → value += 金额（冻结部分不可投）。
// - 押分：开奖扣 Σ押分 × rate（整数分），不再从钱包扣注、不再二次折扣。
// - 退币：退 floor(value) 最小单位（整分币）到钱包，不足 0.01 币的尾数以金币价值留在机台。
// - 结清：改变 rate 的装卸／已装升级／旧件转换，在同一事务先按原 rate 下的金币价值把整分币退回钱包、尾数留机台，
//   再换新 rate；尾数按新 rate 折算为分（等同于把这点金币重新投入），不按新比例重估已押入的分。rate 不变则不结清。
// 往返不变量：投币、退币、结清只在钱包与 value 之间搬移金币价值，不制造也不吞掉；只有开奖按当局 rate 扣减。
// 跨乘一律 BigInt，结果超出安全整数整笔拒绝，不在 JSON 中存 BigInt、不用浮点容差。

import type { Command } from './commands';
import { currentModifiers } from './components';
import type { GameConfig } from './config';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { addLedger, boxBusy } from './machine';
import { isRatio, isSafeNonNegative } from './math';
import type { Ratio } from './math';
import type { GameState, MachineCredit, Money } from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

export const ZERO_VALUE: Ratio = { num: 0, den: 1 };
const MAX = BigInt(Number.MAX_SAFE_INTEGER);

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** BigInt 分数 → 约分的安全整数分数；负数或超出安全整数返回 null（调用方整笔拒绝）。 */
export function toSafeRatio(num: bigint, den: bigint): Ratio | null {
  if (den <= 0n || num < 0n) return null;
  if (num === 0n) return { num: 0, den: 1 };
  const g = gcd(num, den);
  const n = num / g;
  const d = den / g;
  if (n > MAX || d > MAX) return null;
  return { num: Number(n), den: Number(d) };
}

/** 已约分且为安全整数的非负分数（机台余额的持久化形状）。 */
export function isReducedRatio(r: unknown): r is Ratio {
  if (!isRatio(r)) return false;
  if (r.num === 0) return r.den === 1;
  return gcd(BigInt(r.num), BigInt(r.den)) === 1n;
}

/** floor(num／den)，BigInt 整除（非负），不经浮点。 */
const floorOf = (r: Ratio): number => Number(BigInt(r.num) / BigInt(r.den));

/** value − n（n 为不超过 value 的整数最小单位）。 */
function minusInt(value: Ratio, n: number): Ratio | null {
  return toSafeRatio(BigInt(value.num) - BigInt(n) * BigInt(value.den), BigInt(value.den));
}

/** 仅派生显示：超出 Ratio 安全整数范围时用十进制整数字符串，绝不写回持久化余额。 */
export type CreditFraction = Ratio | { num: string; den: string };

/** 机台余额读模型；域与 UI 共用，不另算。 */
export interface CreditBalance {
  /** 机台金币价值（最小单位）。 */
  value: Ratio;
  /** 当前每分成本（最小单位／分）。 */
  rate: Ratio;
  /** 可押整数分 = floor(value／rate)。 */
  whole: number;
  /** 不足 1 分的余分 = value／rate − whole（约分）。 */
  fraction: CreditFraction;
  /** 可退整分币 = floor(value)（最小单位）。 */
  refundable: Money;
  /** 不足 0.01 币的尾数 = value − refundable（最小单位，< 1）。 */
  residue: Ratio;
}

/** 升级模式下机台余额；旧配置或无机台账返回 null。 */
export function creditBalance(state: GameState, config: GameConfig): CreditBalance | null {
  const credit = state.machine.credit;
  const rate = config.upgrades === null ? null : currentModifiers(state, config).creditRate;
  if (credit === null || rate === null) return null;
  return balanceAt(credit.value, rate);
}

export function balanceAt(value: Ratio, rate: Ratio): CreditBalance {
  // credits = value／rate = value.num×rate.den ／ (value.den×rate.num)
  const num = BigInt(value.num) * BigInt(rate.den);
  const den = BigInt(value.den) * BigInt(rate.num);
  const whole = num / den;
  const remainder = num - whole * den;
  const divisor = gcd(remainder, den);
  const fraction: CreditFraction = toSafeRatio(remainder, den)
    ?? { num: String(remainder / divisor), den: String(den / divisor) };
  const refundable = floorOf(value);
  const residue = minusInt(value, refundable) ?? ZERO_VALUE;
  return { value, rate, whole: Number(whole), fraction, refundable, residue };
}

/** 押 bet 分后的机台价值；不足或越界返回 null。 */
export function afterBet(value: Ratio, rate: Ratio, bet: number): Ratio | null {
  // value − bet×rate = (value.num×rate.den − bet×rate.num×value.den) ／ (value.den×rate.den)
  const num = BigInt(value.num) * BigInt(rate.den) - BigInt(bet) * BigInt(rate.num) * BigInt(value.den);
  return toSafeRatio(num, BigInt(value.den) * BigInt(rate.den));
}

/**
 * 机台价值 + 整数最小单位（#141 R5B 特殊符号积分）：value + amount = (num + amount×den)／den，约分后返回；
 * 越界返回 null。与投币同一口径：只加金币价值，不动钱包、不重估已押的分。
 */
export function addValue(value: Ratio, amount: Money): Ratio | null {
  if (!isSafeNonNegative(amount)) return null;
  return toSafeRatio(BigInt(value.num) + BigInt(amount) * BigInt(value.den), BigInt(value.den));
}

/**
 * 一局积分奖励折算成机台整分数（只用于表现，按当局每分成本）：floor(amount／rate)。不足 1 分的部分随金币价值留在机台。
 * rate 为当局快照的每分成本（最小单位／分）。
 */
export function pointsFor(amount: Money, rate: Ratio): number {
  if (!isSafeNonNegative(amount) || rate.num <= 0) return 0;
  return Number((BigInt(amount) * BigInt(rate.den)) / BigInt(rate.num));
}

/** 押 bet 分需要再投入的最少整分币（最小单位）；已够为 0。供“还差多少”提示与预填投币金额。 */
export function coinsNeeded(value: Ratio, rate: Ratio, bet: number): Money {
  // 需 value + x ≥ bet×rate，x 为整数：x = ceil(bet×rate − value)，不小于 0。
  const num = BigInt(bet) * BigInt(rate.num) * BigInt(value.den) - BigInt(value.num) * BigInt(rate.den);
  if (num <= 0n) return 0;
  const den = BigInt(value.den) * BigInt(rate.den);
  return Number((num + den - 1n) / den);
}

function machineLocked(state: GameState, config: GameConfig): HandlerResult | null {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  if (config.upgrades === null || state.machine.credit === null) return fail('E_CONFIG_MISMATCH', '没有机台分账');
  return null;
}

/** 投币：只从可用金币（cash − frozen）投入；金额为正安全整数最小单位，结果越界整笔拒绝。 */
export function insertCoins(state: GameState, cmd: Cmd<'InsertCoins'>, config: GameConfig, ref: string): HandlerResult {
  const locked = machineLocked(state, config);
  if (locked !== null) return locked;
  const amount = cmd.amountMinor;
  if (!isSafeNonNegative(amount) || amount === 0) return fail('E_INVALID_PARAMS', `amountMinor ${String(amount)}`);
  const available = state.wallet.cash - state.wallet.frozen;
  if (amount > available) return fail('E_INSUFFICIENT_FUNDS', `available ${available} < ${amount}`);
  const credit = state.machine.credit as MachineCredit;
  const value = toSafeRatio(BigInt(credit.value.num) + BigInt(amount) * BigInt(credit.value.den), BigInt(credit.value.den));
  if (value === null) return fail('E_INVALID_PARAMS', 'machine value overflow');
  const seq = state.seq + 1;
  const next = addLedger(
    { ...state, wallet: { ...state.wallet, cash: state.wallet.cash - amount }, machine: { ...state.machine, credit: { value } } },
    seq,
    -amount,
    'machine_insert',
    ref,
  );
  return { ok: true, state: next, events: [{ type: 'CoinsInserted', seq, amount, value }], ref };
}

/** 退币：退 floor(value) 整分币，尾数留机台；没有整分币可退时拒绝。 */
export function withdrawCoins(state: GameState, config: GameConfig, ref: string): HandlerResult {
  const locked = machineLocked(state, config);
  if (locked !== null) return locked;
  const credit = state.machine.credit as MachineCredit;
  const amount = floorOf(credit.value);
  if (amount <= 0) return fail('E_CREDIT_EMPTY');
  const settled = refund(state, credit.value, state.seq + 1, ref, 'withdraw');
  if (!settled.ok) return settled.result;
  return { ok: true, state: settled.state, events: settled.events, ref };
}

type CoinsWithdrawn = Extract<DomainEvent, { type: 'CoinsWithdrawn' }>;

type Refund = { ok: true; state: GameState; amount: Money; events: CoinsWithdrawn[] } | { ok: false; result: HandlerResult };

/** 把 floor(value) 退回钱包，尾数留机台；同一事务记 machine_withdraw。 */
function refund(state: GameState, value: Ratio, seq: number, ref: string, cause: 'withdraw' | 'settle'): Refund {
  const amount = floorOf(value);
  const rest = minusInt(value, amount);
  const cash = state.wallet.cash + amount;
  if (rest === null || !Number.isSafeInteger(cash)) return { ok: false, result: fail('E_INVALID_PARAMS', 'cash overflow') };
  if (amount === 0) return { ok: true, state: { ...state, machine: { ...state.machine, credit: { value: rest } } }, amount, events: [] };
  const next = addLedger(
    { ...state, wallet: { ...state.wallet, cash }, machine: { ...state.machine, credit: { value: rest } } },
    seq,
    amount,
    'machine_withdraw',
    ref,
  );
  return { ok: true, state: next, amount, events: [{ type: 'CoinsWithdrawn', seq, amount, residue: rest, cause }] };
}

export type Settlement = { ok: true; state: GameState; settled: Money; events: CoinsWithdrawn[] } | { ok: false; result: HandlerResult };

/**
 * 装配变化的余额结清：`before` 为变化前状态（原 rate），`after` 为已改好槽位／实例的候选状态。
 * rate 改变且机台有余额时，按原 rate 下的金币价值退回整分币，尾数留机台；rate 不变或无余额原样返回。
 * 旧配置（无机台账）直接返回候选状态。
 */
export function settleOnRateChange(before: GameState, after: GameState, config: GameConfig, ref: string): Settlement {
  const credit = before.machine.credit;
  if (config.upgrades === null || credit === null) return { ok: true, state: after, settled: 0, events: [] };
  const oldRate = currentModifiers(before, config).creditRate;
  const newRate = currentModifiers(after, config).creditRate;
  const same = oldRate !== null && newRate !== null && oldRate.num === newRate.num && oldRate.den === newRate.den;
  if (same || credit.value.num === 0) return { ok: true, state: after, settled: 0, events: [] };
  const done = refund(after, credit.value, before.seq + 1, ref, 'settle');
  if (!done.ok) return done;
  return { ok: true, state: done.state, settled: done.amount, events: done.events };
}

/** 本次装配变化是否会结清（UI 预览用）：返回将退回的整分币与留机台尾数；不结清为 null。 */
export function settlementPreview(before: GameState, after: GameState, config: GameConfig): { refund: Money; residue: Ratio; from: Ratio; to: Ratio } | null {
  const credit = before.machine.credit;
  if (config.upgrades === null || credit === null || credit.value.num === 0) return null;
  const from = currentModifiers(before, config).creditRate;
  const to = currentModifiers(after, config).creditRate;
  if (from === null || to === null || (from.num === to.num && from.den === to.den)) return null;
  const refundAmount = floorOf(credit.value);
  return { refund: refundAmount, residue: minusInt(credit.value, refundAmount) ?? ZERO_VALUE, from, to };
}
