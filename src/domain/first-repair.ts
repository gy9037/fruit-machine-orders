// #118：永久资格与实例保管。所有写入都是 reducer 的候选事务，表现层只消费已提交事实。
import { layoutBoxV2 } from './box-layout';
import { commandId } from './commands';
import type { Command } from './commands';
import type { GameConfig } from './config';
import { afterBet, creditBalance } from './credit';
import type { RejectReason } from './errors';
import { addLedger } from './machine';
import type { HandlerResult } from './machine';
import type { FirstRepair, GameState, ItemInstance, RepairOrigin, RepairPart, RepairRef, RepairRole } from './types';

export const REPAIR_BOX_ID = 'first-repair';
export const REPAIR_ROLES = ['power', 'drive', 'dispense'] as const;
export const REPAIR_PARTS = {
  power: { defId: 'enclosed_switching_psu', quality: 'blue', label: '供电' },
  drive: { defId: 'brushed_dc_gearmotor', quality: 'gold', label: '运转' },
  dispense: { defId: 'rotary_solenoid', quality: 'red', label: '出果' },
} as const;
type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;
const fail = (reason: RejectReason): HandlerResult => ({ ok: false, reason });
const reference = (state: GameState, cmd: Command, prefix: string): RepairRef => ({ commandId: commandId(cmd.meta), ref: `${prefix}:${commandId(cmd.meta)}`, seq: state.seq + 1 });
const originOf = (item: ItemInstance): RepairOrigin => ({ itemId: item.id, defId: item.defId, quality: item.quality, source: { ...item.source } });
const part = (item: ItemInstance | null): RepairPart => ({ origin: item === null ? null : originOf(item), holding: item === null ? { status: 'unissued' } : { status: 'owned' }, sales: 0, reclaims: 0, soldMinor: 0, reclaimedMinor: 0, lastReclaim: null });

export function initialFirstRepair(power: ItemInstance): FirstRepair {
  return { mode: 'required', version: 1, parts: { power: part(power), drive: part(null), dispense: part(null) }, box: null, teachingInsert: null, calibration: { status: 'not-started' }, selfTaste: 'not-enabled' };
}

export function firstRepairComplete(state: GameState): boolean {
  return state.firstRepair.mode === 'required' && REPAIR_ROLES.every(r => state.firstRepair.mode === 'required' && state.firstRepair.parts[r].holding.status === 'consumed');
}

/** legacy 是历史资格，不是三修或20苹果完成。 */
export function firstFruitUnlocked(state: GameState): boolean {
  return state.firstRepair.mode === 'legacy' || state.firstRepair.calibration.status === 'completed';
}

/** reducer 和 UI 共用；身份检查之后执行，不依赖字幕或页面。 */
export function firstRepairCommandBlock(state: GameState, cmd: Pick<Command, 'type'>): RejectReason | null {
  const f = state.firstRepair;
  if (f.mode === 'legacy') return null;
  if (f.calibration.status === 'pending') {
    return ['CompleteCalibration', 'Tick', 'Noop', 'Debug'].includes(cmd.type) ? null : 'E_PENDING_CALIBRATION';
  }
  if (firstFruitUnlocked(state)) return null;
  if (['BuyBox', 'StartSpin', 'InstallComponent', 'UninstallComponent', 'UpgradeComponent', 'ConvertLegacyComponent', 'AcceptOrder', 'DeliverOrder', 'GiftTaste', 'StartCustomerFlow'].includes(cmd.type)) return 'E_FIRST_REPAIR_REQUIRED';
  if (cmd.type === 'InsertCoins' && f.parts.drive.holding.status !== 'consumed') return 'E_FIRST_REPAIR_REQUIRED';
  return null;
}

function ready(state: GameState, config: GameConfig): RejectReason | null {
  if (state.configId !== config.key || config.upgrades === null) return 'E_CONFIG_MISMATCH';
  if (state.machine.pendingSpin !== null) return 'E_PENDING_SPIN';
  if (state.boxes !== null) return 'E_BOX_ACTIVE';
  return null;
}

export function buyFirstRepairBox(state: GameState, cmd: Cmd<'BuyFirstRepairBox'>, config: GameConfig): HandlerResult {
  const locked = ready(state, config);
  if (locked !== null) return fail(locked);
  const f = state.firstRepair;
  if (f.mode !== 'required' || f.box !== null) return fail('E_REPAIR_UNAVAILABLE');
  if (state.wallet.cash - state.wallet.frozen < 1200) return fail('E_INSUFFICIENT_FUNDS');
  if (![state.counters.box + 1, state.counters.item + 2, state.stats.boxesOpened + 1].every(Number.isSafeInteger)) return fail('E_COUNTER_EXHAUSTED');
  const defs = [REPAIR_PARTS.drive, REPAIR_PARTS.dispense].map(p => config.items.find(d => d.id === p.defId && d.qualityId === p.quality));
  if (defs.some(d => !d?.footprint)) return fail('E_CONFIG_MISMATCH');
  // 与普通箱相同固定朝向四列排布；首修两件最低3行，不重抽、不推进开奖/箱 RNG。
  const placed = layoutBoxV2(defs.map(d => d!.footprint!), 3);
  if (!placed.ok) return fail('E_BOX_LAYOUT');
  const boxId = `bx_${String(state.counters.box + 1).padStart(6, '0')}`;
  const items = { ...state.inventory.items };
  const ids = [1, 2].map(n => `it_${String(state.counters.item + n).padStart(6, '0')}`) as [string, string];
  const entries = defs.map((def, i) => {
    const id = ids[i]!;
    items[id] = { id, defId: def!.id, kind: def!.kind, quality: def!.qualityId, source: { kind: 'box', boxId }, location: 'box', slot: null, upgrade: null };
    return { itemId: id, cells: placed.cells[i]!, revealMs: config.qualities.find(q => q.id === def!.qualityId)!.revealMs };
  });
  const purchase = reference(state, cmd, 'repair-box');
  const next = addLedger({
    ...state,
    wallet: { ...state.wallet, cash: state.wallet.cash - 1200 },
    inventory: { ...state.inventory, items },
    boxes: { boxId, boxTypeId: REPAIR_BOX_ID, pricePaid: 1200, layout: placed.layout, entries, status: 'opening', revealIndex: 0, revealElapsedMs: 0 },
    timers: { ...state.timers, boxOpenElapsedMs: 0 },
    counters: { ...state.counters, box: state.counters.box + 1, item: state.counters.item + 2 },
    stats: { ...state.stats, boxesOpened: state.stats.boxesOpened + 1 },
    firstRepair: { ...f, box: { boxId, purchase, paidMinor: 1200, itemIds: ids, completedSeq: null }, parts: { ...f.parts, drive: part(items[ids[0]]!), dispense: part(items[ids[1]]!) } },
  }, purchase.seq, -1200, 'box_purchase', purchase.ref);
  return { ok: true, state: next, ref: purchase.ref, events: [{ type: 'BoxBought', seq: purchase.seq, boxId, boxTypeId: REPAIR_BOX_ID, price: 1200, cells: entries.map(e => e.cells) }] };
}

export function repairPart(state: GameState, cmd: Cmd<'RepairPart'>, config: GameConfig): HandlerResult {
  const locked = ready(state, config);
  if (locked !== null) return fail(locked);
  const f = state.firstRepair;
  if (f.mode !== 'required' || !REPAIR_ROLES.includes(cmd.role)) return fail('E_REPAIR_UNAVAILABLE');
  const p = f.parts[cmd.role];
  const preceding = REPAIR_ROLES.slice(0, REPAIR_ROLES.indexOf(cmd.role));
  if (preceding.some(r => f.parts[r].holding.status !== 'consumed') || p.holding.status !== 'owned' || p.origin?.itemId !== cmd.itemId) return fail('E_REPAIR_UNAVAILABLE');
  const item = state.inventory.items[cmd.itemId];
  if (!item || item.location !== 'warehouse') return fail('E_ITEM_NOT_FOUND');
  const items = { ...state.inventory.items };
  delete items[item.id];
  const repair = reference(state, cmd, 'repair');
  const next: GameState = { ...state, inventory: { ...state.inventory, items }, firstRepair: { ...f, parts: { ...f.parts, [cmd.role]: { ...p, holding: { status: 'consumed', repair } } } } };
  if (firstRepairComplete(next)) next.flags = { ...next.flags, firstUpgradeCompleted: true };
  return { ok: true, state: next, ref: repair.ref, events: [{ type: 'RepairCompleted', seq: repair.seq, role: cmd.role, itemId: item.id }] };
}

/** 在出售候选内保管原实例；普通件不登记。失败候选从不发布。 */
export function protectRepairSale(before: GameState, result: HandlerResult, cmd: Cmd<'SellLowPrice'> | Cmd<'SellBuyback'>, prices: ReadonlyMap<string, number>): HandlerResult {
  const f = before.firstRepair;
  if (!result.ok || f.mode !== 'required') return result;
  const parts = { ...f.parts };
  const sale = reference(before, cmd, cmd.type === 'SellLowPrice' ? 'lowprice' : 'buyback');
  for (const role of REPAIR_ROLES) {
    const p = parts[role];
    if (p.origin === null || !cmd.itemIds.includes(p.origin.itemId)) continue;
    const item = before.inventory.items[p.origin.itemId];
    const receivedMinor = item ? prices.get(item.defId) : undefined;
    if (p.holding.status !== 'owned' || !item || !receivedMinor) return fail('E_REPAIR_UNAVAILABLE');
    if (![p.sales + 1, p.soldMinor + receivedMinor].every(Number.isSafeInteger)) return fail('E_COUNTER_EXHAUSTED');
    parts[role] = { ...p, sales: p.sales + 1, soldMinor: p.soldMinor + receivedMinor, holding: { status: 'custody', receipt: { item: structuredClone(item), sale, receivedMinor, channel: cmd.type === 'SellLowPrice' ? 'lowprice' : 'buyback', round: cmd.type === 'SellBuyback' ? cmd.round : null, cycle: p.sales + 1 } } };
  }
  return { ...result, state: { ...result.state, firstRepair: { ...f, parts } } };
}

export function reclaimRepairItem(state: GameState, cmd: Cmd<'ReclaimRepairItem'>, config: GameConfig): HandlerResult {
  const locked = ready(state, config);
  if (locked !== null) return fail(locked);
  const f = state.firstRepair;
  if (f.mode !== 'required') return fail('E_REPAIR_UNAVAILABLE');
  const role = REPAIR_ROLES.find(r => f.parts[r].origin?.itemId === cmd.itemId);
  if (!role) return fail('E_REPAIR_UNAVAILABLE');
  const p = f.parts[role];
  if (p.holding.status !== 'custody' || p.holding.receipt.sale.ref !== cmd.saleRef) return fail('E_REPAIR_RECEIPT_CHANGED');
  const receipt = p.holding.receipt;
  if (state.wallet.cash - state.wallet.frozen < receipt.receivedMinor) return fail('E_INSUFFICIENT_FUNDS');
  if (![p.reclaims + 1, p.reclaimedMinor + receipt.receivedMinor].every(Number.isSafeInteger)) return fail('E_COUNTER_EXHAUSTED');
  const reclaim = reference(state, cmd, 'repair-reclaim');
  const next = addLedger({ ...state,
    wallet: { ...state.wallet, cash: state.wallet.cash - receipt.receivedMinor },
    inventory: { ...state.inventory, items: { ...state.inventory.items, [cmd.itemId]: structuredClone(receipt.item) } },
    firstRepair: { ...f, parts: { ...f.parts, [role]: { ...p, holding: { status: 'owned' }, reclaims: p.reclaims + 1, reclaimedMinor: p.reclaimedMinor + receipt.receivedMinor, lastReclaim: reclaim } } },
  }, reclaim.seq, -receipt.receivedMinor, 'repair_reclaim', reclaim.ref);
  return { ok: true, state: next, ref: reclaim.ref, events: [{ type: 'RepairItemReclaimed', seq: reclaim.seq, itemId: cmd.itemId, amount: receipt.receivedMinor }] };
}

export function recordTeachingInsert(before: GameState, result: HandlerResult, cmd: Cmd<'InsertCoins'>): HandlerResult {
  const f = before.firstRepair;
  if (!result.ok || f.mode !== 'required' || f.teachingInsert !== null || f.parts.drive.holding.status !== 'consumed') return result;
  // 每笔合法可退投币均记录真实金额；不截断/强制重投。校准另外核足额。
  return { ...result, state: { ...result.state, firstRepair: { ...f, teachingInsert: { transaction: reference(before, cmd, 'credit'), amountMinor: cmd.amountMinor } } } };
}

export function startCalibration(state: GameState, cmd: Cmd<'StartCalibration'>, config: GameConfig): HandlerResult {
  const locked = ready(state, config);
  if (locked !== null) return fail(locked);
  const f = state.firstRepair;
  if (f.mode !== 'required' || !firstRepairComplete(state) || f.teachingInsert === null || f.calibration.status !== 'not-started') return fail('E_REPAIR_UNAVAILABLE');
  const balance = creditBalance(state, config);
  if (!balance || balance.rate.num !== 100 || balance.rate.den !== 1 || Object.values(state.machine.slots).some(id => id !== null)) return fail('E_REPAIR_UNAVAILABLE');
  const value = afterBet(balance.value, { num: 100, den: 1 }, 1);
  if (value === null) return fail('E_INSUFFICIENT_CREDITS');
  if (!Number.isSafeInteger((state.inventory.fruits.apple ?? 0) + 20)) return fail('E_INVALID_PARAMS');
  const start = reference(state, cmd, 'calibration');
  const next: GameState = { ...state, machine: { ...state.machine, credit: { value } }, firstRepair: { ...f, calibration: { status: 'pending', snapshot: { id: start.ref, start, paidValue: { num: 100, den: 1 }, bet: 1, rate: { num: 100, den: 1 }, grant: { fruitId: 'apple', qty: 20 } } } } };
  return { ok: true, state: next, ref: start.ref, events: [{ type: 'CalibrationStarted', seq: start.seq, calibrationId: start.ref }] };
}

export function completeCalibration(state: GameState, cmd: Cmd<'CompleteCalibration'>): HandlerResult {
  const f = state.firstRepair;
  if (f.mode !== 'required' || f.calibration.status !== 'pending' || f.calibration.snapshot.id !== cmd.calibrationId) return fail('E_REPAIR_UNAVAILABLE');
  const qty = (state.inventory.fruits.apple ?? 0) + 20;
  if (!Number.isSafeInteger(qty)) return fail('E_INVALID_PARAMS');
  const complete = reference(state, cmd, 'calibration-grant');
  const next: GameState = { ...state, inventory: { ...state.inventory, fruits: { ...state.inventory.fruits, apple: qty } }, firstRepair: { ...f, calibration: { ...f.calibration, status: 'completed', complete } } };
  return { ok: true, state: next, ref: complete.ref, events: [{ type: 'CalibrationCompleted', seq: complete.seq, calibrationId: cmd.calibrationId, fruitId: 'apple', qty: 20 }] };
}

export function tutorialFacts(state: GameState) {
  const f = state.firstRepair;
  const c = f.mode === 'required' ? f.calibration : null;
  const landed = c?.status === 'completed';
  const availableWhole = landed ? state.inventory.fruits.apple ?? 0 : 0;
  return { firstRepairCompleted: firstRepairComplete(state), calibrationStatus: c?.status ?? 'legacy', calibrationRef: c && c.status !== 'not-started' ? c.snapshot.id : null,
    paid: c !== null && c.status !== 'not-started', completed: landed, grantQty: landed ? 20 : 0, availableWhole,
    fruitLanded: landed && availableWhole > 0, fruit: landed ? 'apple' : null, selfTaste: 'not-enabled' as const, selfTasted: false, selfTasteRef: null,
    visitOpen: state.customers.activeVisitId !== null && state.customers.visits[state.customers.activeVisitId]?.status === 'waiting' };
}

/** 同品种出售确认的只读说明；unitPrice来自本次渠道报价，不写保管凭据。 */
export function repairSalePreview(state: GameState, ids: readonly string[], unitPrice: number | null) {
  const f = state.firstRepair;
  if (f.mode !== 'required' || unitPrice === null) return [];
  return REPAIR_ROLES.flatMap(role => {
    const p = f.parts[role];
    return p.holding.status === 'owned' && p.origin && ids.includes(p.origin.itemId)
      ? [{ role, label: REPAIR_PARTS[role].label, origin: structuredClone(p.origin), receivedMinor: unitPrice }]
      : [];
  });
}

/** 未揭晓物不向资源消费者暴露 origin；必要材料配方说明可独立显示。 */
export function firstRepairView(state: GameState) {
  const f = state.firstRepair;
  const parts = f.mode === 'legacy' ? [] : REPAIR_ROLES.map(role => {
    const p = f.parts[role];
    const item = p.origin ? state.inventory.items[p.origin.itemId] : undefined;
    const index = state.boxes?.entries.findIndex(e => e.itemId === p.origin?.itemId) ?? -1;
    const hidden = item?.location === 'box' && index >= (state.boxes?.revealIndex ?? 0);
    const previousIncomplete = REPAIR_ROLES.slice(0, REPAIR_ROLES.indexOf(role)).some(r => f.parts[r].holding.status !== 'consumed');
    const repairReason: RejectReason | null = f.calibration.status === 'pending' ? 'E_PENDING_CALIBRATION' : state.boxes !== null ? 'E_BOX_ACTIVE' : previousIncomplete || p.holding.status !== 'owned' ? 'E_REPAIR_UNAVAILABLE' : item?.location !== 'warehouse' ? 'E_ITEM_NOT_FOUND' : null;
    const reclaimReason: RejectReason | null = p.holding.status !== 'custody' ? 'E_REPAIR_UNAVAILABLE' : f.calibration.status === 'pending' ? 'E_PENDING_CALIBRATION' : state.boxes !== null ? 'E_BOX_ACTIVE' : state.wallet.cash - state.wallet.frozen < p.holding.receipt.receivedMinor ? 'E_INSUFFICIENT_FUNDS' : null;
    return { role, label: REPAIR_PARTS[role].label, status: p.holding.status, location: p.holding.status === 'owned' ? item?.location ?? 'missing' : p.holding.status,
      origin: hidden ? null : p.origin === null ? null : structuredClone(p.origin), hidden, repairReason, reclaimReason,
      repair: p.holding.status === 'owned' && item?.location === 'warehouse' ? { type: 'RepairPart' as const, role, itemId: item.id } : null,
      reclaim: p.holding.status === 'custody' ? { type: 'ReclaimRepairItem' as const, itemId: p.holding.receipt.item.id, saleRef: p.holding.receipt.sale.ref } : null,
      reclaimMinor: p.holding.status === 'custody' ? p.holding.receipt.receivedMinor : null };
  });
  return { mode: f.mode, parts, boxBought: f.mode === 'required' && f.box !== null, boxCompleted: f.mode === 'required' && f.box?.completedSeq != null,
    complete: firstRepairComplete(state), unlocked: firstFruitUnlocked(state), ...tutorialFacts(state) };
}
