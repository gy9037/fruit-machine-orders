// 箱子、搜箱、普通出售与组件三槽（docs/plan/01-system.md §6—§7；02-economy.md §5—§6；06-tech.md §5.3、§5.6）。
// 纯函数；序号消耗与命令表由 reducer 统一包裹。购买时一次定全部内容，揭晓只推进 revealIndex，整箱完成即原子入库。

import type { Command } from './commands';
import { checkLoadout, currentModifiers, installedComponents } from './components';
import type { GameConfig, ItemDef } from './config';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { addLedger, boxBusy } from './machine';
import { scaleFloor } from './math';
import { nextInt, pickWeighted } from './rng';
import type { RngState } from './rng';
import type { BoxEntry, BoxSession, GameState, ItemId, ItemInstance, Money, SlotId } from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** 箱内展示网格宽度（技术设定）；高度 = ceil(gridCells / 宽度)，只用于展示，不影响掉落。 */
export const BOX_GRID_WIDTH = 4;

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

const pad = (n: number): string => String(n).padStart(6, '0');

function lookupItem(state: GameState, itemId: unknown): ItemInstance | null {
  if (typeof itemId !== 'string') return null;
  return Object.hasOwn(state.inventory.items, itemId) ? (state.inventory.items[itemId] ?? null) : null;
}

// ── 购买 ──────────────────────────────────────────────

interface DrawnItem {
  def: ItemDef;
  cells: number;
}

/** 按 #5 两表抽内容：件数 → 每件品质 → 组件／杂物 → 同品质组件等概率（允许重复）。 */
function drawContents(rng: RngState, box: GameConfig['boxes']['types'][number], config: GameConfig): { rng: RngState; drawn: DrawnItem[] } {
  const countDraw = pickWeighted(
    rng,
    box.countWeights.map((c) => c.weight),
  );
  let current = countDraw.rng;
  const count = box.countWeights[countDraw.value]?.count ?? 0;
  const drawn: DrawnItem[] = [];
  for (let k = 0; k < count; k++) {
    const qDraw = pickWeighted(
      current,
      box.qualityWeights.map((q) => q.weight),
    );
    current = qDraw.rng;
    const qualityId = box.qualityWeights[qDraw.value]?.qualityId;
    const quality = config.qualities.find((q) => q.id === qualityId);
    if (quality === undefined) throw new Error(`drawContents: 品质 ${String(qualityId)} 不存在`);
    const chance = box.componentChance[quality.id] ?? { num: 0, den: 1 };
    const roll = nextInt(current, chance.den);
    current = roll.rng;
    let def: ItemDef | undefined;
    if (roll.value < chance.num) {
      const pool = config.items.filter((d) => d.kind === 'component' && d.qualityId === quality.id);
      const pick = nextInt(current, pool.length);
      current = pick.rng;
      def = pool[pick.value];
    } else {
      def = config.items.find((d) => d.id === `junk_${quality.id}` && d.kind === 'junk');
    }
    if (def === undefined) throw new Error(`drawContents: 品质 ${quality.id} 没有可用物品定义`);
    drawn.push({ def, cells: quality.cells });
  }
  return { rng: current, drawn };
}

/**
 * 确定排列：每件为 min(占格, 宽)×ceil(占格/宽) 的矩形，按生成顺序 row-major 首个可放位置放入；
 * 不重叠、不越界、不超出 gridCells。放不下返回 null（配置错误，不重抽）。
 */
export function layoutBox(cellsPerItem: readonly number[], gridCells: number): { layout: BoxSession['layout']; cells: Array<BoxEntry['cells']> } | null {
  const W = BOX_GRID_WIDTH;
  const H = Math.ceil(gridCells / W);
  const used = Array.from({ length: W * H }, (_, i) => i >= gridCells);
  const placed: Array<BoxEntry['cells']> = [];
  for (const n of cellsPerItem) {
    const w = Math.min(n, W);
    const h = Math.ceil(n / W);
    let spot: BoxEntry['cells'] | null = null;
    for (let y = 0; y + h <= H && spot === null; y++) {
      for (let x = 0; x + w <= W && spot === null; x++) {
        let free = true;
        for (let dy = 0; dy < h && free; dy++) for (let dx = 0; dx < w && free; dx++) free = !used[(y + dy) * W + x + dx];
        if (free) spot = { x, y, w, h };
      }
    }
    if (spot === null) return null;
    for (let dy = 0; dy < spot.h; dy++) for (let dx = 0; dx < spot.w; dx++) used[(spot.y + dy) * W + spot.x + dx] = true;
    placed.push(spot);
  }
  return { layout: { w: W, h: H }, cells: placed };
}

export function buyBox(state: GameState, cmd: Cmd<'BuyBox'>, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (state.boxes !== null) return fail('E_BOX_ACTIVE', state.boxes.boxId);
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  const box = typeof cmd.boxTypeId === 'string' ? config.boxes.types.find((b) => b.id === cmd.boxTypeId) : undefined;
  if (box === undefined) return fail('E_INVALID_PARAMS', `boxTypeId ${String(cmd.boxTypeId)}`);
  const available = state.wallet.cash - state.wallet.frozen;
  if (available < box.priceMinor) return fail('E_INSUFFICIENT_FUNDS', `available ${available} < price ${box.priceMinor}`);

  const { rng, drawn } = drawContents(state.rng, box, config);
  const placed = layoutBox(
    drawn.map((d) => d.cells),
    box.gridCells,
  );
  if (placed === null) return fail('E_BOX_LAYOUT', box.id);

  // 揭晓耗时购买时锁定（含扫描器），之后换装不追溯。
  const reveal = currentModifiers(state, config).reveal;
  const boxCounter = state.counters.box + 1;
  const boxId = `bx_${pad(boxCounter)}`;
  let itemCounter = state.counters.item;
  const items = { ...state.inventory.items };
  const entries: BoxEntry[] = drawn.map((d, i) => {
    itemCounter += 1;
    const id = `it_${pad(itemCounter)}`;
    items[id] = { id, defId: d.def.id, kind: d.def.kind, quality: d.def.qualityId, location: 'box', slot: null, source: { kind: 'box', boxId } };
    const qualityMs = config.qualities.find((q) => q.id === d.def.qualityId)?.revealMs ?? 0;
    const cells = placed.cells[i];
    if (cells === undefined) throw new Error('buyBox: 布局与内容数量不一致');
    return { itemId: id, cells, revealMs: scaleFloor(qualityMs, reveal) };
  });
  const session: BoxSession = {
    boxId,
    boxTypeId: box.id,
    pricePaid: box.priceMinor,
    layout: placed.layout,
    entries,
    revealIndex: 0,
    revealElapsedMs: 0,
    status: 'opening',
  };
  const seq = state.seq + 1;
  const next = addLedger(
    {
      ...state,
      rng,
      wallet: { ...state.wallet, cash: state.wallet.cash - box.priceMinor },
      inventory: { ...state.inventory, items },
      boxes: session,
      timers: { ...state.timers, boxOpenElapsedMs: 0 },
      counters: { ...state.counters, box: boxCounter, item: itemCounter },
      stats: { ...state.stats, boxesOpened: state.stats.boxesOpened + 1 },
    },
    seq,
    -box.priceMinor,
    'box_purchase',
    boxId,
  );
  return {
    ok: true,
    state: next,
    events: [{ type: 'BoxBought', seq, boxId, boxTypeId: box.id, price: box.priceMinor, cells: entries.map((e) => e.cells) }],
    ref: boxId,
  };
}

// ── 推进（由 Tick 调用） ─────────────────────────────

export interface BoxProgress {
  state: GameState;
  events: DomainEvent[];
  /** 本段内入场（search）、揭晓（reveal）消耗的毫秒，以及整箱入库后剩余、归入正常上下文的毫秒。 */
  searchMs: number;
  revealMs: number;
  leftoverMs: number;
}

/**
 * 在线有效时间 ms 推进当前搜箱：入场 → 逐件揭晓（余时顺延下一件）→ 全部揭晓即整箱原子入库并清空会话。
 * 无会话时全部 ms 为 leftover。离线不调用（暂停）。
 */
export function advanceBox(state: GameState, ms: number, config: GameConfig, seq: number): BoxProgress {
  const box = state.boxes;
  if (box === null || box.status === 'done') return { state, events: [], searchMs: 0, revealMs: 0, leftoverMs: ms };
  const events: DomainEvent[] = [];
  let left = ms;
  let searchMs = 0;
  let revealMs = 0;
  let { status, revealIndex, revealElapsedMs } = box;
  let openElapsed = state.timers.boxOpenElapsedMs;

  if (status === 'opening') {
    const used = Math.min(left, Math.max(0, config.boxes.openMs - openElapsed));
    openElapsed += used;
    left -= used;
    searchMs = used;
    if (openElapsed >= config.boxes.openMs) {
      status = 'revealing';
      openElapsed = 0;
      events.push({ type: 'BoxOpened', seq, boxId: box.boxId });
    }
  }

  if (status === 'revealing') {
    while (revealIndex < box.entries.length) {
      const entry = box.entries[revealIndex];
      if (entry === undefined) break;
      const need = entry.revealMs - revealElapsedMs;
      if (left < need) {
        revealElapsedMs += left;
        revealMs += left;
        left = 0;
        break;
      }
      left -= need;
      revealMs += need;
      revealIndex += 1;
      revealElapsedMs = 0;
      const item = state.inventory.items[entry.itemId];
      if (item === undefined) throw new Error(`advanceBox: 箱内实例 ${entry.itemId} 不存在`);
      events.push({ type: 'BoxItemRevealed', seq, boxId: box.boxId, index: revealIndex - 1, itemId: item.id, defId: item.defId, quality: item.quality });
    }
  }

  if (status === 'revealing' && revealIndex >= box.entries.length) {
    // 最后一件揭晓与整箱入库是同一事务；会话清空后不可能再次入库。
    const items = { ...state.inventory.items };
    const itemIds = box.entries.map((e) => e.itemId);
    for (const id of itemIds) {
      const item = items[id];
      if (item !== undefined) items[id] = { ...item, location: 'warehouse', slot: null };
    }
    events.push({ type: 'BoxCompleted', seq, boxId: box.boxId, itemIds });
    return {
      state: { ...state, inventory: { ...state.inventory, items }, boxes: null, timers: { ...state.timers, boxOpenElapsedMs: 0 } },
      events,
      searchMs,
      revealMs,
      leftoverMs: left,
    };
  }

  return {
    state: { ...state, boxes: { ...box, status, revealIndex, revealElapsedMs }, timers: { ...state.timers, boxOpenElapsedMs: openElapsed } },
    events,
    searchMs,
    revealMs,
    leftoverMs: 0,
  };
}

/** 入库只由 Tick 自动完成；CollectBox 仅作幂等入口：无此会话 E_NO_BOX，进行中 E_BOX_ACTIVE，绝不重复入库。 */
export function collectBox(state: GameState, cmd: Cmd<'CollectBox'>): HandlerResult {
  if (state.boxes === null || state.boxes.boxId !== cmd.boxId) return fail('E_NO_BOX', String(cmd.boxId));
  return fail('E_BOX_ACTIVE', state.boxes.boxId);
}

// ── 普通出售 ──────────────────────────────────────────

/** 杂物／未装组件按品质表定价（不受回收组件修正）；无有效售价返回 null。R4 清算与普通出售共用。 */
export function itemSellPrice(item: ItemInstance, config: GameConfig): Money | null {
  const quality = config.qualities.find((q) => q.id === item.quality);
  const price = item.kind === 'junk' ? quality?.junkPriceMinor : quality?.componentPriceMinor;
  return price === undefined || price <= 0 ? null : price;
}

/** 仓库中的杂物或未安装组件按品质表定价；全部校验后一次删除并入账，不部分成交。 */
export function sellItem(state: GameState, cmd: Cmd<'SellItem'>, config: GameConfig, ref: string): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (!config.features.sellItemChannel) return fail('E_RECYCLE_DISABLED');
  if (!Array.isArray(cmd.itemIds) || cmd.itemIds.length === 0) return fail('E_INVALID_PARAMS', 'itemIds');
  if (new Set(cmd.itemIds).size !== cmd.itemIds.length) return fail('E_INVALID_PARAMS', 'itemIds 重复');

  let amount: Money = 0;
  for (const id of cmd.itemIds) {
    const item = lookupItem(state, id);
    if (item === null) return fail('E_ITEM_NOT_FOUND', String(id));
    if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
    if (item.location === 'installed') return fail('E_ITEM_INSTALLED', item.id);
    const price = itemSellPrice(item, config);
    if (price === null) return fail('E_CONFIG_MISMATCH', `${item.id} 无售价`);
    amount += price;
  }
  if (!Number.isSafeInteger(amount)) return fail('E_INVALID_PARAMS', 'amount overflow');

  const items = { ...state.inventory.items };
  for (const id of cmd.itemIds) delete items[id];
  const seq = state.seq + 1;
  const next = addLedger(
    {
      ...state,
      wallet: { ...state.wallet, cash: state.wallet.cash + amount },
      inventory: { ...state.inventory, items },
      stats: { ...state.stats, itemsSold: state.stats.itemsSold + cmd.itemIds.length },
    },
    seq,
    amount,
    'sell_item',
    ref,
  );
  return { ok: true, state: next, events: [{ type: 'ItemsSold', seq, itemIds: [...cmd.itemIds], amount }], ref };
}

// ── 组件三槽 ──────────────────────────────────────────

function loadoutLocked(state: GameState, config: GameConfig): HandlerResult | null {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (boxBusy(state)) return fail('E_BOX_ACTIVE');
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  // COMPONENT_INSTALL_FEE 已确认为 0；非零时没有对应账本口径，拒绝而不是静默免费。
  if (config.components.installFeeMinor !== 0) return fail('E_CONFIG_MISMATCH', 'installFee');
  return null;
}

function validSlot(config: GameConfig, slotId: unknown): slotId is SlotId {
  return typeof slotId === 'string' && config.components.slots.includes(slotId);
}

/** 最终组合（安装／替换／卸下后）校验；失败不改变任何资产。 */
function commitLoadout(
  state: GameState,
  config: GameConfig,
  slots: GameState['machine']['slots'],
  items: Record<ItemId, ItemInstance>,
): HandlerResult | GameState {
  const violation = checkLoadout(installedComponents(slots, items, config), config);
  if (violation?.kind === 'bounds') return fail('E_COMPONENT_BOUNDS', `${violation.layer} ${violation.ratio.num}/${violation.ratio.den}`);
  if (violation?.kind === 'rtp') return fail('E_RTP_CAP', `${violation.symbolId} × ${violation.bet}`);
  return { ...state, inventory: { ...state.inventory, items }, machine: { ...state.machine, slots } };
}

export function installComponent(state: GameState, cmd: Cmd<'InstallComponent'>, config: GameConfig): HandlerResult {
  const locked = loadoutLocked(state, config);
  if (locked !== null) return locked;
  if (!validSlot(config, cmd.slotId)) return fail('E_INVALID_SLOT', String(cmd.slotId));
  const item = lookupItem(state, cmd.itemId);
  if (item === null) return fail('E_ITEM_NOT_FOUND', String(cmd.itemId));
  if (item.kind !== 'component') return fail('E_NOT_COMPONENT', item.id);
  if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
  if (item.location === 'installed') return fail('E_ITEM_INSTALLED', item.id);
  const slotId = cmd.slotId;
  // 同名按 defId：目标槽以外已有同 defId 则拒绝；明确替换目标槽中的同 defId 件允许（系统 §7.4 例 N）。
  if (config.components.stacking === 'unique_by_def') {
    for (const [other, id] of Object.entries(state.machine.slots)) {
      if (other !== slotId && id !== null && state.inventory.items[id]?.defId === item.defId) {
        return fail('E_COMPONENT_DUPLICATE', `${item.defId} @ ${other}`);
      }
    }
  }

  const replaced = state.machine.slots[slotId] ?? null;
  const items = { ...state.inventory.items };
  if (replaced !== null) {
    const old = items[replaced];
    if (old !== undefined) items[replaced] = { ...old, location: 'warehouse', slot: null };
  }
  items[item.id] = { ...item, location: 'installed', slot: slotId };
  const slots = { ...state.machine.slots, [slotId]: item.id };
  const result = commitLoadout(state, config, slots, items);
  if ('ok' in result) return result;
  return {
    ok: true,
    state: { ...result, flags: { ...result.flags, firstUpgradeCompleted: true } },
    events: [{ type: 'ComponentInstalled', seq: state.seq + 1, slotId, itemId: item.id, replaced }],
    ref: item.id,
  };
}

export function uninstallComponent(state: GameState, cmd: Cmd<'UninstallComponent'>, config: GameConfig): HandlerResult {
  const locked = loadoutLocked(state, config);
  if (locked !== null) return locked;
  if (!validSlot(config, cmd.slotId)) return fail('E_INVALID_SLOT', String(cmd.slotId));
  const slotId = cmd.slotId;
  const itemId = state.machine.slots[slotId] ?? null;
  if (itemId === null) return fail('E_SLOT_EMPTY', slotId);
  const item = state.inventory.items[itemId];
  if (item === undefined) return fail('E_ITEM_NOT_FOUND', itemId);

  const items = { ...state.inventory.items, [itemId]: { ...item, location: 'warehouse' as const, slot: null } };
  const slots = { ...state.machine.slots, [slotId]: null };
  const result = commitLoadout(state, config, slots, items);
  if ('ok' in result) return result;
  return {
    ok: true,
    state: result,
    events: [{ type: 'ComponentUninstalled', seq: state.seq + 1, slotId, itemId }],
    ref: itemId,
  };
}
