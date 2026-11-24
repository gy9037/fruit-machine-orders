// R4 A 简单校准（docs/plan/01-system.md §8.3；02-economy.md §7、§9；DR-002）：
// 无履约中订单、无未入库箱、无 pendingSpin、冷却为 0，且 可用资金 + 可清算资产 < 阈值时，
// 一次原子清算全部可清算资产，再补足到 MIN_BET×BET_COIN_MINOR（1 币）；不记欠款，recoveryOutstanding 恒 0。
// 可清算资产：水果整批 × 单价后应用回收修正取整，逐水果尾数同规则；仓库物品（旧杂物／材料／未装组件）按基础价，
// 不看周期收购清单、额度与系数，也不消耗额度（#115：清算范围不变，旧档清算金额与迁移前一致）。
// 已装组件与箱内物品不计入、不清算。B 方案的目标、扣还与限制不读取。纯函数；序号与命令表由 reducer 包裹。
// #120 机台分账：机台可退整分币计入资格资产（不能把钱包金币投进机台再套领救济），但不清算、不改阈值／目标／冷却／清算范围；
// 不足 0.01 币的机台尾数不可退，不计入。

import { itemBasePrice } from './boxes';
import { availableFruit, reservedFruit } from './fruit-reserve';
import { currentModifiers } from './components';
import type { GameConfig } from './config';
import { creditBalance } from './credit';
import type { RejectReason } from './errors';
import type { HandlerResult } from './machine';
import { addLedger } from './machine';
import { scaleFloor } from './math';
import type { FruitId, GameState, ItemId, Money } from './types';

export interface LiquidationQuote {
  /** 每种水果整批清算：数量与回收修正后的金额。 */
  fruits: Array<{ fruitId: FruitId; qty: number; amount: Money }>;
  /** 每种水果尾数清算：原尾数与修正后金额。 */
  remainders: Array<{ fruitId: FruitId; remainder: Money; amount: Money }>;
  /** 仓库中的物品（旧杂物、材料与未安装组件），按基础价。 */
  items: Array<{ itemId: ItemId; amount: Money }>;
  /** 无法定价的仓库物品（配置缺售价）；存在时拒绝领取，不按零价清算。 */
  unpriced: ItemId[];
  total: Money;
}

export type RecoveryCheck =
  /** machine：机台可退整分币（#120，计入资格、不清算）；旧配置为 0。 */
  | { eligible: true; quote: LiquidationQuote; available: Money; machine: Money; grant: Money }
  | { eligible: false; reason: RejectReason; detail: string };

/** 可清算资产报价；水果与尾数与 SellFruit／SellRemainder 的取整一致，物品按基础价。 */
export function liquidationQuote(state: GameState, config: GameConfig): LiquidationQuote {
  const recycle = currentModifiers(state, config).recycle;
  const quote: LiquidationQuote = { fruits: [], remainders: [], items: [], unpriced: [], total: 0 };
  for (const fruit of config.fruits) {
    const qty = availableFruit(state, fruit.id);
    if (qty > 0) {
      const amount = scaleFloor(fruit.priceMinor * qty, recycle);
      quote.fruits.push({ fruitId: fruit.id, qty, amount });
      quote.total += amount;
    }
    const remainder = state.inventory.remainders[fruit.id] ?? 0;
    if (remainder > 0) {
      const amount = scaleFloor(remainder, recycle);
      quote.remainders.push({ fruitId: fruit.id, remainder, amount });
      quote.total += amount;
    }
  }
  const warehouse = Object.values(state.inventory.items)
    .filter((it) => it.location === 'warehouse')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const item of warehouse) {
    const amount = itemBasePrice(item, config);
    if (amount === null) {
      quote.unpriced.push(item.id);
      continue;
    }
    quote.items.push({ itemId: item.id, amount });
    quote.total += amount;
  }
  if (!Number.isSafeInteger(quote.total)) throw new RangeError(`liquidationQuote: ${quote.total} 超出安全整数`);
  return quote;
}

/** 领取资格；只读，供 UI 选择器与 ClaimRecovery 共用。 */
export function recoveryCheck(state: GameState, config: GameConfig): RecoveryCheck {
  const no = (reason: RejectReason, detail: string): RecoveryCheck => ({ eligible: false, reason, detail });
  if (state.machine.pendingSpin !== null) return no('E_PENDING_SPIN', state.machine.pendingSpin.spinId);
  if (state.boxes !== null) return no('E_BOX_ACTIVE', state.boxes.boxId);
  if (state.orders.active.length > 0 || state.wallet.frozen > 0) {
    return no('E_RECOVERY_BLOCKED', `active ${state.orders.active.length}, frozen ${state.wallet.frozen}`);
  }
  if (state.timers.recoveryCooldownMs > 0) return no('E_RECOVERY_COOLDOWN', `${state.timers.recoveryCooldownMs}ms`);
  if (state.configId !== config.key) return no('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  const quote = liquidationQuote(state, config);
  if (quote.unpriced.length > 0) return no('E_CONFIG_MISMATCH', `无售价：${quote.unpriced.join(',')}`);
  const available = state.wallet.cash - state.wallet.frozen;
  const machine = creditBalance(state, config)?.refundable ?? 0;
  const assets = available + quote.total + machine;
  if (assets >= config.recovery.threshold) return no('E_RECOVERY_NOT_NEEDED', `${assets} ≥ ${config.recovery.threshold}`);
  return { eligible: true, quote, available, machine, grant: config.recovery.target - assets };
}

/** 原子清算 + 补足；冷却按有效经营时间重置为 RECOVERY_A 冷却。 */
export function claimRecovery(state: GameState, config: GameConfig, ref: string): HandlerResult {
  const check = recoveryCheck(state, config);
  if (!check.eligible) return { ok: false, reason: check.reason, detail: check.detail };
  const { quote, grant } = check;
  // 关联计数须是安全整数：越界整笔拒绝，不清算、不补助、不进冷却（#121）；资格与额度不变。
  const itemsSold = state.stats.itemsSold + quote.items.length;
  if (!Number.isSafeInteger(itemsSold)) return { ok: false, reason: 'E_INVALID_PARAMS', detail: 'itemsSold overflow' };
  const recoveryClaims = state.stats.recoveryClaims + 1;
  if (!Number.isSafeInteger(recoveryClaims)) return { ok: false, reason: 'E_INVALID_PARAMS', detail: 'recoveryClaims overflow' };
  const recoveryGranted = state.stats.recoveryGranted + grant;
  if (!Number.isSafeInteger(recoveryGranted)) return { ok: false, reason: 'E_INVALID_PARAMS', detail: 'recoveryGranted overflow' };
  const seq = state.seq + 1;

  const fruits = { ...state.inventory.fruits };
  for (const f of quote.fruits) fruits[f.fruitId] = reservedFruit(state, f.fruitId);
  const remainders = { ...state.inventory.remainders };
  for (const r of quote.remainders) remainders[r.fruitId] = 0;
  const items = { ...state.inventory.items };
  for (const it of quote.items) delete items[it.itemId];

  let next: GameState = {
    ...state,
    wallet: { ...state.wallet, cash: state.wallet.cash + quote.total + grant },
    inventory: { ...state.inventory, fruits, remainders, items },
    timers: { ...state.timers, recoveryCooldownMs: config.recovery.cooldownMs },
    stats: { ...state.stats, itemsSold, recoveryClaims, recoveryGranted },
  };
  // 清算与补助分列账本：清算算回收收入，补助单列 recovery，不计经营盈利（01-system §8.3）。
  const fruitAmount = quote.fruits.reduce((a, f) => a + f.amount, 0);
  const remainderAmount = quote.remainders.reduce((a, r) => a + r.amount, 0);
  const itemAmount = quote.items.reduce((a, it) => a + it.amount, 0);
  if (quote.fruits.length > 0) next = addLedger(next, seq, fruitAmount, 'sell_fruit', ref);
  if (quote.remainders.length > 0) next = addLedger(next, seq, remainderAmount, 'sell_remainder', ref);
  if (quote.items.length > 0) next = addLedger(next, seq, itemAmount, 'sell_item', ref);
  next = addLedger(next, seq, grant, 'recovery', ref);

  return {
    ok: true,
    state: next,
    events: [
      {
        type: 'RecoveryClaimed',
        seq,
        liquidated: quote.total,
        grant,
        fruits: quote.fruits.map((f) => ({ fruitId: f.fruitId, qty: f.qty })),
        remainders: quote.remainders.map((r) => r.fruitId),
        itemIds: quote.items.map((it) => it.itemId),
        cooldownMs: config.recovery.cooldownMs,
      },
    ],
    ref,
  };
}
