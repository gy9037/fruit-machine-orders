// 不变量检查：返回违反项列表，空数组表示通过。T1 起随实体补充（docs/plan/06-tech.md §5）。

import { isRngState } from './rng';
import { LEDGER_CAP, PROCESSED_COMMANDS_CAP } from './types';
import type { GameState } from './types';

const isSafeNonNegative = (n: unknown): boolean => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export function checkInvariants(state: GameState): string[] {
  const violations: string[] = [];
  const { wallet } = state;

  for (const key of ['cash', 'frozen', 'recoveryOutstanding'] as const) {
    if (!isSafeNonNegative(wallet[key])) violations.push(`wallet.${key} 必须是非负安全整数`);
  }
  if (wallet.frozen > wallet.cash) violations.push('wallet.frozen 不得超过 wallet.cash');

  for (const key of ['schemaVersion', 'seq', 'lastCommandSeq'] as const) {
    if (!isSafeNonNegative(state[key])) violations.push(`${key} 必须是非负安全整数`);
  }
  if (!isRngState(state.rng)) violations.push('rng 状态无效');

  for (const [fruit, qty] of Object.entries(state.inventory.fruits)) {
    if (!isSafeNonNegative(qty)) violations.push(`inventory.fruits.${fruit} 必须是非负安全整数`);
  }
  for (const [fruit, rem] of Object.entries(state.inventory.remainders)) {
    if (!isSafeNonNegative(rem)) violations.push(`inventory.remainders.${fruit} 必须是非负安全整数`);
  }

  if (state.ledger.length > LEDGER_CAP) violations.push(`ledger 超过 ${LEDGER_CAP} 条`);
  if (state.processedCommands.length > PROCESSED_COMMANDS_CAP) {
    violations.push(`processedCommands 超过 ${PROCESSED_COMMANDS_CAP} 条`);
  }
  const ids = new Set(state.processedCommands.map((p) => p.commandId));
  if (ids.size !== state.processedCommands.length) violations.push('processedCommands 存在重复 commandId');
  for (const p of state.processedCommands) {
    if (p.seq > state.lastCommandSeq) violations.push(`processedCommands ${p.commandId} 的 seq 超过 lastCommandSeq`);
  }

  if (!isJsonRoundTrip(state)) violations.push('GameState 不能无损 JSON 往返');
  return violations;
}

function isJsonRoundTrip(state: GameState): boolean {
  return deepEqual(JSON.parse(JSON.stringify(state)), state);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Object.getPrototypeOf(b) !== Object.prototype && !Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
