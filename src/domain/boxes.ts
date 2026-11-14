// 箱子、搜箱、旧常驻出售（目录版关闭）与组件三槽（docs/plan/01-system.md §6—§7；02-economy.md §5—§6；06-tech.md §5.3、§5.6）。
// 纯函数；序号消耗与命令表由 reducer 统一包裹。购买时一次定全部内容，揭晓只推进 revealIndex，整箱完成即原子入库。
// #115：新购买按目录精确概率逐件抽 37 活跃品种，按固定尺寸 layoutBoxV2（4 列按需加高）排布；
// 已购旧箱按存档快照（layout／cells／revealMs）揭晓，不重新布局、不重抽。

import { layoutBoxV2 } from './box-layout';
import type { Command } from './commands';
import { checkLoadout, currentModifiers, installedComponents } from './components';
import { ruleFor } from './machine-rules';
import type { CatalogDrop, GameConfig, ItemDef } from './config';
import { settleOnRateChange } from './credit';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { addLedger, boxBusy } from './machine';
import { scaleFloor } from './math';
import { pickWeighted } from './rng';
import type { RngState } from './rng';
import { familyOf, newInstanceUpgrade } from './upgrade-rules';
import type { BoxEntry, BoxSession, GameState, ItemId, ItemInstance, Money, SlotId } from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

const pad = (n: number): string => String(n).padStart(6, '0');

function lookupItem(state: GameState, itemId: unknown): ItemInstance | null {
  if (typeof itemId !== 'string') return null;
  return Object.hasOwn(state.inventory.items, itemId) ? (state.inventory.items[itemId] ?? null) : null;
}

// ── 购买 ──────────────────────────────────────────────

/** 先按件数等权抽件数，再逐件按目录整数权重抽品种（允许重复）。旧杂物不在掉落表中。 */
function drawContents(rng: RngState, box: GameConfig['boxes']['types'][number], drop: CatalogDrop, config: GameConfig): { rng: RngState; drawn: ItemDef[] } {
  const countDraw = pickWeighted(
    rng,
    box.countWeights.map((c) => c.weight),
  );
  let current = countDraw.rng;
  const count = box.countWeights[countDraw.value]?.count ?? 0;
  const drawn: ItemDef[] = [];
  for (let k = 0; k < count; k++) {
    const pick = pickWeighted(
      current,
      drop.weights.map((w) => w.weight),
    );
    current = pick.rng;
    const defId = drop.weights[pick.value]?.defId;
    const def = config.items.find((d) => d.id === defId);
    if (def === undefined || def.footprint === null) throw new Error(`drawContents: 掉落品种 ${String(defId)} 没有可用定义或占格`);
    drawn.push(def);
  }
  return { rng: current, drawn };
}

export function buyBox(state: GameState, cmd: Cmd<'BuyBox'>, config: GameConfig): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (state.boxes !== null) return fail('E_BOX_ACTIVE', state.boxes.boxId);
  if (state.configId !== config.key) return fail('E_CONFIG_MISMATCH', `${state.configId} ≠ ${config.key}`);
  const box = typeof cmd.boxTypeId === 'string' ? config.boxes.types.find((b) => b.id === cmd.boxTypeId) : undefined;
  if (box === undefined) return fail('E_INVALID_PARAMS', `boxTypeId ${String(cmd.boxTypeId)}`);
  // 旧品质表掉落只用于校验旧配置与旧档，不再用于新购买。
  if (box.drop.kind !== 'catalog') return fail('E_CONFIG_MISMATCH', `${box.id} 不是目录掉落`);
  const available = state.wallet.cash - state.wallet.frozen;
  if (available < box.priceMinor) return fail('E_INSUFFICIENT_FUNDS', `available ${available} < price ${box.priceMinor}`);

  const { rng, drawn } = drawContents(state.rng, box, box.drop, config);
  const placed = layoutBoxV2(
    drawn.map((d) => d.footprint ?? { w: 0, h: 0 }),
    box.drop.minRows,
  );
  if (!placed.ok) return fail('E_BOX_LAYOUT', `${box.id}: ${placed.detail}`);

  // 揭晓耗时按品质、购买时锁定（含扫描器），之后换装不追溯。
  const reveal = currentModifiers(state, config).reveal;
  const boxCounter = state.counters.box + 1;
  const boxId = `bx_${pad(boxCounter)}`;
  let itemCounter = state.counters.item;
  const items = { ...state.inventory.items };
  const entries: BoxEntry[] = drawn.map((def, i) => {
    itemCounter += 1;
    const id = `it_${pad(itemCounter)}`;
    // 新掉落增强件走同名新版路径一级（#120）；旧版身份只由迁移标记，不由 defId 推断。
    items[id] = { id, defId: def.id, kind: def.kind, quality: def.qualityId, location: 'box', slot: null, source: { kind: 'box', boxId }, upgrade: newInstanceUpgrade(config, def.id) };
    const qualityMs = config.qualities.find((q) => q.id === def.qualityId)?.revealMs ?? 0;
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
      state: { ...state, inventory: { ...state.inventory, items }, boxes: null, timers: { ...state.timers, boxOpenElapsedMs: 0 },
        firstRepair: state.firstRepair.mode === 'required' && state.firstRepair.box?.boxId === box.boxId
          ? { ...state.firstRepair, box: { ...state.firstRepair.box, completedSeq: seq } } : state.firstRepair },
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

// ── 物品计价与旧常驻出售 ──────────────────────────────

/**
 * 物品基础价（不受回收组件修正）：订单需求价值与 R4 清算共用；无有效价格返回 null。
 * 旧品质表配置下即品质表杂物／组件回收价；目录版为目录基础价，旧四杂物与增强件与旧价相同（#115 清算范围不变）。
 */
export function itemBasePrice(item: ItemInstance, config: GameConfig): Money | null {
  const price = config.items.find((d) => d.id === item.defId)?.basePriceMinor;
  return price === undefined || price <= 0 ? null : price;
}

/**
 * 旧常驻出售：仓库中的杂物或未安装组件按基础价，全部校验后一次删除并入账，不部分成交。
 * 目录版配置关闭此通道（不恢复 100% 常驻出售），物品经周期收购（SellBuyback）或低价兜售（SellLowPrice，#117）出售。
 */
export function sellItem(state: GameState, cmd: Cmd<'SellItem'>, config: GameConfig, ref: string): HandlerResult {
  if (state.machine.pendingSpin !== null) return fail('E_PENDING_SPIN');
  if (config.catalogId !== null) return fail('E_ITEM_CHANNEL_CLOSED');
  if (!config.features.sellItemChannel) return fail('E_RECYCLE_DISABLED');
  if (!Array.isArray(cmd.itemIds) || cmd.itemIds.length === 0) return fail('E_INVALID_PARAMS', 'itemIds');
  if (new Set(cmd.itemIds).size !== cmd.itemIds.length) return fail('E_INVALID_PARAMS', 'itemIds 重复');

  let amount: Money = 0;
  for (const id of cmd.itemIds) {
    const item = lookupItem(state, id);
    if (item === null) return fail('E_ITEM_NOT_FOUND', String(id));
    if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
    if (item.location === 'installed') return fail('E_ITEM_INSTALLED', item.id);
    const price = itemBasePrice(item, config);
    if (price === null) return fail('E_CONFIG_MISMATCH', `${item.id} 无售价`);
    amount += price;
  }
  if (!Number.isSafeInteger(amount)) return fail('E_INVALID_PARAMS', 'amount overflow');
  // 到账后现金与出售计数也须是安全整数：越界整笔拒绝（#121）。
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
  return { ok: true, state: next, events: [{ type: 'ItemsSold', seq, itemIds: [...cmd.itemIds], amount }], ref };
}

// ── 组件三槽 ──────────────────────────────────────────

export function loadoutLocked(state: GameState, config: GameConfig): HandlerResult | null {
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

export type LoadoutCommit = { ok: true; state: GameState; settled: Money; events: DomainEvent[] };

/**
 * 最终组合（安装／替换／卸下／已装升级／旧件转换后）校验并提交；失败不改变任何资产。
 * 升级模式下每分成本改变时，同一事务按原成本结清机台余额（credit.settleOnRateChange）。
 */
export function commitLoadout(
  state: GameState,
  config: GameConfig,
  slots: GameState['machine']['slots'],
  items: Record<ItemId, ItemInstance>,
  ref: string,
): HandlerResult | LoadoutCommit {
  const rule = ruleFor(config, state.machine.ruleProfile === 'mixed' ? 'mixed' : 'classic');
  const violation = checkLoadout(installedComponents(slots, items, config), config, rule);
  // Only removal from an already-invalid saved loadout may be intermediate-invalid.
  // No new item can enter; StartSpin stays gated until the final loadout is legal.
  const removal = Object.keys(slots).some(slot => state.machine.slots[slot] !== null && slots[slot] === null)
    && Object.keys(slots).every(slot => slots[slot] === null || slots[slot] === state.machine.slots[slot]);
  const recoveryRemoval = removal && checkLoadout(installedComponents(state.machine.slots, state.inventory.items, config), config, rule) !== null;
  if (!recoveryRemoval && violation?.kind === 'family') return fail('E_COMPONENT_FAMILY', `${violation.familyId}: ${violation.itemIds.join(' / ')}`);
  if (!recoveryRemoval && violation?.kind === 'bounds') return fail('E_COMPONENT_BOUNDS', `${violation.layer} ${violation.ratio.num}/${violation.ratio.den}`);
  if (!recoveryRemoval && violation?.kind === 'rtp') return fail('E_RTP_CAP', `${violation.symbolId} × ${violation.bet}`);
  const candidate = { ...state, inventory: { ...state.inventory, items }, machine: { ...state.machine, slots } };
  const settled = settleOnRateChange(state, candidate, config, ref);
  if (!settled.ok) return settled.result;
  return { ok: true, state: settled.state, settled: settled.settled, events: settled.events };
}

export function installComponent(state: GameState, cmd: Cmd<'InstallComponent'>, config: GameConfig, ref: string): HandlerResult {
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
  // 升级模式另按互斥族（#120）：同族但不同路径（旧版与新版节能）报同族互斥，同路径仍报同名。
  const family = familyOf(config, item);
  for (const [other, id] of Object.entries(state.machine.slots)) {
    if (other === slotId || id === null) continue;
    const o = state.inventory.items[id];
    if (o === undefined) continue;
    if (family !== null && familyOf(config, o) === family && o.upgrade?.pathId !== item.upgrade?.pathId) {
      return fail('E_COMPONENT_FAMILY', `${family} @ ${other}`);
    }
    if (config.components.stacking === 'unique_by_def' && o.defId === item.defId) return fail('E_COMPONENT_DUPLICATE', `${item.defId} @ ${other}`);
  }

  const replaced = state.machine.slots[slotId] ?? null;
  const items = { ...state.inventory.items };
  if (replaced !== null) {
    const old = items[replaced];
    if (old !== undefined) items[replaced] = { ...old, location: 'warehouse', slot: null };
  }
  items[item.id] = { ...item, location: 'installed', slot: slotId };
  const slots = { ...state.machine.slots, [slotId]: item.id };
  const result = commitLoadout(state, config, slots, items, ref);
  if (!result.ok) return result;
  return {
    ok: true,
    state: state.firstRepair.mode === 'legacy' ? { ...result.state, flags: { ...result.state.flags, firstUpgradeCompleted: true } } : result.state,
    events: [{ type: 'ComponentInstalled', seq: state.seq + 1, slotId, itemId: item.id, replaced }, ...result.events],
    ref: item.id,
  };
}

export function uninstallComponent(state: GameState, cmd: Cmd<'UninstallComponent'>, config: GameConfig, ref: string): HandlerResult {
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
  const result = commitLoadout(state, config, slots, items, ref);
  if (!result.ok) return result;
  return {
    ok: true,
    state: result.state,
    events: [{ type: 'ComponentUninstalled', seq: state.seq + 1, slotId, itemId }, ...result.events],
    ref: itemId,
  };
}
