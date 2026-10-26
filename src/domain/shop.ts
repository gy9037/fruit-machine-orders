// 店铺周期收购（#115；#101 R3 第 3 组、APPROVED 第 3 项与 2026-10-25 统筹落地细则）。纯函数；序号与命令表由 reducer 包裹。
// - 品种池：新档 37；旧档有旧杂物实例／订单时 41，开档或迁移时一次判定并持久化，之后不再变。
// - 牌堆：池的洗牌排列，每轮按顺序取 rows 张；余牌不足时先取完余牌，再洗一副完整新牌补满，
//   跳过本轮已取的品种，被跳过的留在新牌原位。同轮品种不重复。
// - 每行抽系数，成交单价 = 基础价 × 系数（整数最小单位，配置校验保证整除）；额度取物品每轮额度，上一轮剩余不结转。
// - 只在正常经营时间计时（离线、搜箱入场、逐件揭晓暂停，由 tick 分段调用）；一次推进跨多轮时逐轮刷新。
// - 出售只收仓库中、本轮上榜且额度足够的实例；整笔校验后一次扣额度、删除实例并入账。不受回收分拣器影响。
// 低价兜售（#117，DR-012）：常设第二渠道，仓库物品按基础价 × 3/5 成交，不看清单、不动额度／牌堆／计时，不受回收分拣器影响。

import type { Command } from './commands';
import type { GameConfig, ShopBuybackConfig } from './config';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { itemBasePrice } from './boxes';
import { addLedger } from './machine';
import { nextInt, pickWeighted } from './rng';
import type { RngState } from './rng';
import type { BuybackRow, GameState, ItemDefId, Money, ShopState } from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** 收购随机流标签：开档从首批订单后的主 RNG 派生，迁移从迁移时主 RNG 派生；只读不推进主 RNG。 */
export const SHOP_RNG_LABEL = 'shop.buyback';

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

export function shopPool(config: ShopBuybackConfig, pool: ShopState['pool']): readonly ItemDefId[] {
  return pool === 'compat' ? config.compatPool : config.activePool;
}

/** Fisher–Yates：从末位起逐位与 [0, i] 中均匀一位交换。 */
function shuffle(rng: RngState, ids: readonly ItemDefId[]): { rng: RngState; deck: ItemDefId[] } {
  const deck = [...ids];
  let current = rng;
  for (let i = deck.length - 1; i > 0; i--) {
    const draw = nextInt(current, i + 1);
    current = draw.rng;
    const j = draw.value;
    const tmp = deck[i]!;
    deck[i] = deck[j]!;
    deck[j] = tmp;
  }
  return { rng: current, deck };
}

/**
 * 抽下一轮：从余牌顺序取；不足 rows 时取完余牌，再洗完整新牌，按新牌顺序补满并跳过本轮已取品种，
 * 未取的（含被跳过的）按原顺序留作新余牌。随后逐行抽系数。
 */
export function drawRound(shop: ShopState, config: GameConfig): ShopState {
  const buyback = config.shop;
  if (buyback === null) throw new Error('drawRound: 配置没有周期收购');
  let rng = shop.rng;
  const picked = shop.deck.slice(0, buyback.rows);
  let deck = shop.deck.slice(picked.length);
  if (picked.length < buyback.rows) {
    const fresh = shuffle(rng, shopPool(buyback, shop.pool));
    rng = fresh.rng;
    const taken = new Set(picked);
    deck = [];
    for (const id of fresh.deck) {
      if (picked.length < buyback.rows && !taken.has(id)) picked.push(id);
      else deck.push(id);
    }
  }
  const rows: BuybackRow[] = picked.map((defId) => {
    const def = config.items.find((d) => d.id === defId);
    if (def === undefined || def.purchaseQuota === null) throw new Error(`drawRound: ${defId} 没有收购定义`);
    const draw = pickWeighted(
      rng,
      buyback.factors.map((f) => f.weight),
    );
    rng = draw.rng;
    const factor = buyback.factors[draw.value]!.ratio;
    const gross = def.basePriceMinor * factor.num;
    if (!Number.isSafeInteger(gross) || gross % factor.den !== 0) throw new Error(`drawRound: ${defId} 报价不是整数最小单位`);
    return { defId, factor: { ...factor }, unitPrice: gross / factor.den, quota: def.purchaseQuota, remaining: def.purchaseQuota };
  });
  return { ...shop, rng, deck, round: shop.round + 1, rows, elapsedMs: 0 };
}

/** 开档或迁移建立收购状态：洗首副牌并抽第 1 轮。 */
export function createShop(rng: RngState, pool: ShopState['pool'], config: GameConfig): ShopState {
  return drawRound({ pool, rng, deck: [], round: 0, rows: [], elapsedMs: 0 }, config);
}

/** 正常经营时间推进刷新计时；到点逐轮刷新并保留余时，一次跨多轮也逐轮抽取、不跳过。 */
export function advanceShop(state: GameState, ms: number, config: GameConfig, seq: number): { state: GameState; events: DomainEvent[] } {
  const shop = state.shop;
  if (shop === null || config.shop === null || ms <= 0) return { state, events: [] };
  const events: DomainEvent[] = [];
  let next = shop;
  let elapsed = shop.elapsedMs + ms;
  while (elapsed >= config.shop.refreshMs) {
    elapsed -= config.shop.refreshMs;
    next = drawRound(next, config);
    events.push({ type: 'BuybackRefreshed', seq, round: next.round });
  }
  return { state: { ...state, shop: { ...next, elapsedMs: elapsed } }, events };
}

/** 本轮剩余刷新时间（有效经营毫秒）。 */
export function buybackRemainingMs(state: GameState, config: GameConfig): number | null {
  if (state.shop === null || config.shop === null) return null;
  return Math.max(0, config.shop.refreshMs - state.shop.elapsedMs);
}

export function sellBuyback(state: GameState, cmd: Cmd<'SellBuyback'>, config: GameConfig, ref: string): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  const shop = state.shop;
  if (shop === null || config.shop === null) return fail('E_CONFIG_MISMATCH', '没有周期收购');
  if (!Number.isSafeInteger(cmd.round)) return fail('E_INVALID_PARAMS', `round ${String(cmd.round)}`);
  if (!Array.isArray(cmd.itemIds) || cmd.itemIds.length === 0) return fail('E_INVALID_PARAMS', 'itemIds');
  if (new Set(cmd.itemIds).size !== cmd.itemIds.length) return fail('E_INVALID_PARAMS', 'itemIds 重复');
  // 报价以玩家确认时的轮次为准：清单已刷新则整笔拒绝，不按新价成交。
  if (cmd.round !== shop.round) return fail('E_BUYBACK_ROUND_CHANGED', `${cmd.round} ≠ ${shop.round}`);

  const wanted = new Map<ItemDefId, number>();
  let amount: Money = 0;
  for (const id of cmd.itemIds) {
    const item = typeof id === 'string' && Object.hasOwn(state.inventory.items, id) ? state.inventory.items[id] : undefined;
    if (item === undefined) return fail('E_ITEM_NOT_FOUND', String(id));
    if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
    if (item.location === 'installed') return fail('E_ITEM_INSTALLED', item.id);
    const row = shop.rows.find((r) => r.defId === item.defId);
    if (row === undefined) return fail('E_BUYBACK_NOT_LISTED', item.defId);
    const qty = (wanted.get(item.defId) ?? 0) + 1;
    if (qty > row.remaining) return fail('E_BUYBACK_QUOTA', `${item.defId} ${qty} > ${row.remaining}`);
    wanted.set(item.defId, qty);
    amount += row.unitPrice;
  }
  if (!Number.isSafeInteger(amount)) return fail('E_INVALID_PARAMS', 'amount overflow');
  // 成交后资金与计数仍须是安全整数（既有表示合同，不是经济上限）；越界在动资产前整笔拒绝。
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');
  const itemsSold = state.stats.itemsSold + cmd.itemIds.length;
  if (!Number.isSafeInteger(itemsSold)) return fail('E_INVALID_PARAMS', 'itemsSold overflow');

  const items = { ...state.inventory.items };
  for (const id of cmd.itemIds) delete items[id];
  const rows = shop.rows.map((r) => (wanted.has(r.defId) ? { ...r, remaining: r.remaining - (wanted.get(r.defId) ?? 0) } : r));
  const seq = state.seq + 1;
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, cash },
      inventory: { ...state.inventory, items },
      shop: { ...shop, rows },
      stats: { ...state.stats, itemsSold },
    },
    seq,
    amount,
    'shop_buyback',
    ref,
  );
  return {
    ok: true,
    state: next,
    events: [
      {
        type: 'BuybackSold',
        seq,
        round: shop.round,
        itemIds: [...cmd.itemIds],
        lines: [...wanted].map(([defId, qty]) => ({ defId, qty, unitPrice: shop.rows.find((r) => r.defId === defId)?.unitPrice ?? 0 })),
        amount,
      },
    ],
    ref,
  };
}

/** 低价兜售单价：目录基础价与其 60%；无兜售配置、未知品种或缺价时为 null。UI 与 sellLowPrice 共用，不另算。 */
export function lowPriceQuote(config: GameConfig, defId: ItemDefId): { basePrice: Money; unitPrice: Money } | null {
  const sale = config.lowPriceSale;
  const basePrice = config.items.find((d) => d.id === defId)?.basePriceMinor;
  if (sale === null || basePrice === undefined || basePrice <= 0) return null;
  const gross = basePrice * sale.ratio.num;
  // 配置校验保证整除；这里仍拒绝而不是取整，避免隐性增减。
  if (!Number.isSafeInteger(gross) || gross % sale.ratio.den !== 0) return null;
  return { basePrice, unitPrice: gross / sale.ratio.den };
}

/**
 * 低价兜售：仓库中的材料、旧杂物与未安装增强件，整笔校验后一次删除实例并入账，不部分成交。
 * 账本沿用物品出售口径 sell_item（refId 前缀 lowprice: 区分），不新增持久化枚举。
 * 将来接入点：首修误售取回按本事件 unitPrice 实际到账回购；增强件已投入的升级材料不返还——两者由各自后续包实现，此处不读写。
 */
export function sellLowPrice(state: GameState, cmd: Cmd<'SellLowPrice'>, config: GameConfig, ref: string): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  if (config.lowPriceSale === null) return fail('E_CONFIG_MISMATCH', '没有低价兜售');
  if (!Array.isArray(cmd.itemIds) || cmd.itemIds.length === 0) return fail('E_INVALID_PARAMS', 'itemIds');
  if (new Set(cmd.itemIds).size !== cmd.itemIds.length) return fail('E_INVALID_PARAMS', 'itemIds 重复');

  const lines = new Map<ItemDefId, { qty: number; basePrice: Money; unitPrice: Money }>();
  let amount: Money = 0;
  for (const id of cmd.itemIds) {
    const item = typeof id === 'string' && Object.hasOwn(state.inventory.items, id) ? state.inventory.items[id] : undefined;
    if (item === undefined) return fail('E_ITEM_NOT_FOUND', String(id));
    if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
    if (item.location === 'installed') return fail('E_ITEM_INSTALLED', item.id);
    if (itemBasePrice(item, config) === null) return fail('E_CONFIG_MISMATCH', `${item.id} 无售价`);
    const quote = lowPriceQuote(config, item.defId);
    if (quote === null) return fail('E_CONFIG_MISMATCH', `${item.defId} 兜售价不是整数最小单位`);
    const line = lines.get(item.defId) ?? { qty: 0, ...quote };
    lines.set(item.defId, { ...line, qty: line.qty + 1 });
    amount += quote.unitPrice;
  }
  if (!Number.isSafeInteger(amount)) return fail('E_INVALID_PARAMS', 'amount overflow');
  // 到账后现金与出售计数也须是安全整数：越界整笔拒绝，不截断、不依赖提交前断言。
  const cash = state.wallet.cash + amount;
  if (!Number.isSafeInteger(cash)) return fail('E_INVALID_PARAMS', 'cash overflow');
  const itemsSold = state.stats.itemsSold + cmd.itemIds.length;
  if (!Number.isSafeInteger(itemsSold)) return fail('E_INVALID_PARAMS', 'itemsSold overflow');

  const items = { ...state.inventory.items };
  for (const id of cmd.itemIds) delete items[id];
  const seq = state.seq + 1;
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, cash },
      inventory: { ...state.inventory, items },
      stats: { ...state.stats, itemsSold },
    },
    seq,
    amount,
    'sell_item',
    ref,
  );
  return {
    ok: true,
    state: next,
    events: [{ type: 'LowPriceSold', seq, itemIds: [...cmd.itemIds], lines: [...lines].map(([defId, l]) => ({ defId, ...l })), amount }],
    ref,
  };
}
