// R5：本地日期由应用层提供；领域层不读取时钟，也不补发遗漏日期。
import type { GameConfig } from './config';
import { addLedger } from './machine';
import type { HandlerResult } from './machine';
import type { GameState } from './types';

export const DAILY_INCOME_COINS = 20;

/** 严格校验 YYYY-MM-DD，包括闰年与每月天数，不依赖时区或 Date。 */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year = 0, month = 0, day = 0] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]!;
}

export function grantDailyIncome(state: GameState, date: string, config: GameConfig): HandlerResult {
  if (!isCalendarDate(date)) return { ok: false, reason: 'E_INVALID_PARAMS', detail: 'date 必须为有效日期 YYYY-MM-DD' };
  if (state.flags.dailyIncomeDate === date) return { ok: false, reason: 'E_DAILY_INCOME_ALREADY_GRANTED' };
  // 保存最新已处理日，时钟回拨时不允许往返日期重复领钱。
  if (state.flags.dailyIncomeDate !== null && date < state.flags.dailyIncomeDate) return { ok: false, reason: 'E_DAILY_INCOME_DATE_PASSED' };
  const amount = DAILY_INCOME_COINS * config.currency.moneyScale;
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(cash)) return { ok: false, reason: 'E_INVALID_PARAMS', detail: 'cash overflow' };
  const seq = state.seq + 1;
  const ref = `daily:${date}`;
  const next = addLedger({
    ...state,
    wallet: { ...state.wallet, cash },
    flags: { ...state.flags, dailyIncomeDate: date },
  }, seq, amount, 'daily_income', ref);
  return { ok: true, state: next, events: [{ type: 'DailyIncomeGranted', seq, date, amount }], ref };
}
