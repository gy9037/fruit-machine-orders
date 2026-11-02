// #118：永久资格与实例保管。所有写入都是 reducer 的候选事务，表现层只消费已提交事实。
// R5A（#141）：新档改为单供电配件教程（version 2）。version 1 的三部位 + 校准流程保留为旧档读取路径，
// 新档不再创建；教学首抽是真实投币开奖，固定苹果 20，不是校准。
import { layoutBoxV2 } from './box-layout';
import { commandId } from './commands';
import type { Command } from './commands';
import type { GameConfig } from './config';
import { afterBet, creditBalance } from './credit';
import type { RejectReason } from './errors';
import type { DomainEvent } from './events';
import { addLedger } from './machine';
import type { HandlerResult } from './machine';
import { tutorialHasDrive, tutorialPhase, tutorialProgress, tutorialPowerRepaired, tutorialState, TUTORIAL_APPLE_QTY, TUTORIAL_BOX_PRICE, TUTORIAL_EXTRA_DEF, TUTORIAL_EXTRA_QUALITY, TUTORIAL_POWER_DEF, TUTORIAL_POWER_QUALITY } from './tutorial';
import type { FirstRepair, GameState, ItemInstance, RepairOrigin, RepairPart, RepairRef, RepairRole, TutorialSale, TutorialSpin } from './types';

export const REPAIR_BOX_ID = 'first-repair';
export const REPAIR_ROLES = ['power', 'drive', 'dispense'] as const;
export const REPAIR_PARTS = {
  power: { defId: TUTORIAL_POWER_DEF, quality: TUTORIAL_POWER_QUALITY, label: '供电' },
  drive: { defId: 'brushed_dc_gearmotor', quality: 'gold', label: '运转' },
  dispense: { defId: 'rotary_solenoid', quality: 'red', label: '出果' },
} as const;
type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;
const fail = (reason: RejectReason): HandlerResult => ({ ok: false, reason });
const reference = (state: GameState, cmd: Command, prefix: string): RepairRef => ({ commandId: commandId(cmd.meta), ref: `${prefix}:${commandId(cmd.meta)}`, seq: state.seq + 1 });
const originOf = (item: ItemInstance): RepairOrigin => ({ itemId: item.id, defId: item.defId, quality: item.quality, source: { ...item.source } });
const part = (item: ItemInstance | null): RepairPart => ({ origin: item === null ? null : originOf(item), holding: item === null ? { status: 'unissued' } : { status: 'owned' }, sales: 0, reclaims: 0, soldMinor: 0, reclaimedMinor: 0, lastReclaim: null });

/**
 * 新档：教学旧马达已发到仓库，供电配件从 12 币旧货箱里固定开出（箱内另有可分隔零件盒）。
 * 不传 drive 时保持未生成，供旧 v2 测试/兼容路径使用。
 */
export function initialFirstRepair(drive: ItemInstance | null = null): Extract<FirstRepair, { mode: 'required'; version: 2 }> {
  return { mode: 'required', version: 2, parts: { power: part(null), drive: part(drive), dispense: part(null) }, box: null, teachingInsert: null, teachingSpin: null, teachingSale: null, selfTaste: 'not-enabled' };
}

/** 新档 v2 的安装顺序：有旧马达时先运转后供电；旧 v2 存档没有旧马达时仍只装供电。 */
function v2Roles(state: GameState): readonly RepairRole[] {
  return tutorialHasDrive(state) ? ['drive', 'power'] : ['power'];
}

/** 旧三部位流程的初始状态，供读取/测试既有 v1 存档；生产新档不调用。 */
export function initialFirstRepairV1(power: ItemInstance): Extract<FirstRepair, { mode: 'required'; version: 1 }> {
  return { mode: 'required', version: 1, parts: { power: part(power), drive: part(null), dispense: part(null) }, box: null, teachingInsert: null, calibration: { status: 'not-started' }, selfTaste: 'not-enabled' };
}

export function firstRepairComplete(state: GameState): boolean {
  const f = state.firstRepair;
  if (f.mode !== 'required') return false;
  if (f.version === 2) return f.parts.power.holding.status === 'consumed';
  return REPAIR_ROLES.every(r => f.parts[r].holding.status === 'consumed');
}

/** legacy 是历史资格；v2 在真实教学首抽入库后解锁经营，v1 仍是旧校准完成。 */
export function firstFruitUnlocked(state: GameState): boolean {
  const f = state.firstRepair;
  if (f.mode === 'legacy') return true;
  if (f.version === 2) return f.teachingSpin?.complete != null;
  return f.calibration.status === 'completed';
}

/** reducer 和 UI 共用；身份检查之后执行，不依赖字幕或页面。 */
export function firstRepairCommandBlock(state: GameState, cmd: Pick<Command, 'type'> & { readonly itemIds?: readonly string[] }): RejectReason | null {
  const f = state.firstRepair;
  if (f.mode === 'legacy') return null;
  if (f.version === 2) {
    // 教学旧马达是绑定教程的永久原件：任何出售入口都整笔拒绝，给出真实原因而不是静默移除。
    const driveId = f.parts.drive.origin?.itemId;
    if (driveId !== undefined && ['SellItem', 'SellBuyback', 'SellLowPrice'].includes(cmd.type) && cmd.itemIds?.includes(driveId) === true) return 'E_REPAIR_UNAVAILABLE';
    // 修理完成前只允许查看/调押分与计时；买箱、安装、接单等可选支出仍须教程先完成。
    if (!tutorialPowerRepaired(state)) {
      return ['Tick', 'Noop', 'Debug', 'SetBet', 'ClearBets', 'BuyFirstRepairBox', 'RepairPart', 'ReclaimRepairItem', 'GrantDailyIncome', 'ClaimRecovery', 'SellItem', 'SellBuyback', 'SellLowPrice', 'SellFruit', 'SellRemainder'].includes(cmd.type) ? null : 'E_FIRST_REPAIR_REQUIRED';
    }
    // 修好后开放真实投币、押分、启动、入库与退币；其它支出等教学首抽入库。
    if (f.teachingSpin?.complete == null) {
      return ['SetBet', 'ClearBets', 'InsertCoins', 'WithdrawCoins', 'StartSpin', 'CompleteSpin', 'Tick', 'Noop', 'Debug', 'GrantDailyIncome', 'SellItem', 'SellBuyback', 'SellLowPrice', 'SellFruit', 'SellRemainder'].includes(cmd.type) ? null : 'E_FIRST_REPAIR_REQUIRED';
    }
    return null;
  }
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
  if (state.wallet.cash - state.wallet.frozen < TUTORIAL_BOX_PRICE) return fail('E_INSUFFICIENT_FUNDS');
  // 新 v2 旧货箱两件：供电配件 + 可分隔零件盒；后者不是首修原件，入库后按普通材料处理。
  const specs = f.version === 2 ? [REPAIR_PARTS.power, { defId: TUTORIAL_EXTRA_DEF, quality: TUTORIAL_EXTRA_QUALITY }] : [REPAIR_PARTS.drive, REPAIR_PARTS.dispense];
  if (![state.counters.box + 1, state.counters.item + specs.length, state.stats.boxesOpened + 1].every(Number.isSafeInteger)) return fail('E_COUNTER_EXHAUSTED');
  const defs = specs.map(p => config.items.find(d => d.id === p.defId && d.qualityId === p.quality));
  if (defs.some(d => !d?.footprint)) return fail('E_CONFIG_MISMATCH');
  // 与普通箱相同固定朝向四列排布；按件数给最低行数，不重抽、不推进开奖/箱 RNG。
  const placed = layoutBoxV2(defs.map(d => d!.footprint!), 3);
  if (!placed.ok) return fail('E_BOX_LAYOUT');
  const boxId = `bx_${String(state.counters.box + 1).padStart(6, '0')}`;
  const items = { ...state.inventory.items };
  const ids = defs.map((_, n) => `it_${String(state.counters.item + n + 1).padStart(6, '0')}`);
  const entries = defs.map((def, i) => {
    const id = ids[i]!;
    items[id] = { id, defId: def!.id, kind: def!.kind, quality: def!.qualityId, source: { kind: 'box', boxId }, location: 'box', slot: null, upgrade: null };
    return { itemId: id, cells: placed.cells[i]!, revealMs: config.qualities.find(q => q.id === def!.qualityId)!.revealMs };
  });
  // v2 只把供电件登记为首修原件，第二件零件盒留在库存；旧三部位档仍登记运转/出果。
  const parts = f.version === 2
    ? { ...f.parts, power: part(items[ids[0]!]!) }
    : { ...f.parts, drive: part(items[ids[0]!]!), dispense: part(items[ids[1]!]!) };
  const purchase = reference(state, cmd, 'repair-box');
  const next = addLedger({
    ...state,
    wallet: { ...state.wallet, cash: state.wallet.cash - TUTORIAL_BOX_PRICE },
    inventory: { ...state.inventory, items },
    boxes: { boxId, boxTypeId: REPAIR_BOX_ID, pricePaid: TUTORIAL_BOX_PRICE, layout: placed.layout, entries, status: 'opening', revealIndex: 0, revealElapsedMs: 0 },
    timers: { ...state.timers, boxOpenElapsedMs: 0 },
    counters: { ...state.counters, box: state.counters.box + 1, item: state.counters.item + specs.length },
    stats: { ...state.stats, boxesOpened: state.stats.boxesOpened + 1 },
    firstRepair: { ...f, box: { boxId, purchase, paidMinor: TUTORIAL_BOX_PRICE, itemIds: ids, completedSeq: null }, parts },
  }, purchase.seq, -TUTORIAL_BOX_PRICE, 'box_purchase', purchase.ref);
  return { ok: true, state: next, ref: purchase.ref, events: [{ type: 'BoxBought', seq: purchase.seq, boxId, boxTypeId: REPAIR_BOX_ID, price: TUTORIAL_BOX_PRICE, cells: entries.map(e => e.cells) }] };
}

export function repairPart(state: GameState, cmd: Cmd<'RepairPart'>, config: GameConfig): HandlerResult {
  const locked = ready(state, config);
  if (locked !== null) return fail(locked);
  const f = state.firstRepair;
  if (f.mode !== 'required') return fail('E_REPAIR_UNAVAILABLE');
  const roles: readonly RepairRole[] = f.version === 2 ? v2Roles(state) : REPAIR_ROLES;
  if (!roles.includes(cmd.role)) return fail('E_REPAIR_UNAVAILABLE');
  const p = f.parts[cmd.role];
  const preceding = roles.slice(0, roles.indexOf(cmd.role));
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
  // 教学旧马达不可转卖；即便出售处理器先算出成交，也整笔拒绝并保留原实例。
  const driveId = f.version === 2 ? f.parts.drive.origin?.itemId : undefined;
  if (driveId !== undefined && cmd.itemIds.includes(driveId)) return fail('E_REPAIR_UNAVAILABLE');
  const parts = { ...f.parts };
  const roles = f.version === 2 ? (['power'] as const) : REPAIR_ROLES;
  const sale = reference(before, cmd, cmd.type === 'SellLowPrice' ? 'lowprice' : 'buyback');
  for (const role of roles) {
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
  const roles = f.version === 2 ? (['power'] as const) : REPAIR_ROLES;
  const role = roles.find(r => f.parts[r].origin?.itemId === cmd.itemId);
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
  if (!result.ok || f.mode !== 'required' || f.teachingInsert !== null) return result;
  if (f.version === 2 ? !tutorialPowerRepaired(before) : f.parts.drive.holding.status !== 'consumed') return result;
  // 每笔合法可退投币均记录真实金额；不截断/强制重投。校准另外核足额。
  return { ...result, state: { ...result.state, firstRepair: { ...f, teachingInsert: { transaction: reference(before, cmd, 'credit'), amountMinor: cmd.amountMinor } } } };
}

/** 真实教学首抽：只登记 StartSpin 的永久快照，不改扣款与开奖结果。 */
export function recordTeachingSpin(before: GameState, result: HandlerResult, cmd: Cmd<'StartSpin'>): HandlerResult {
  const f = tutorialState(before);
  if (!result.ok || f === null || f.teachingSpin !== null || !tutorialPowerRepaired(before)) return result;
  const pending = result.state.machine.pendingSpin;
  if (pending === null || pending.base[0]?.symbolId !== 'apple' || (pending.fruitGrant.apple ?? 0) !== TUTORIAL_APPLE_QTY) return result;
  const snapshot: TutorialSpin = { start: reference(before, cmd, 'teaching-spin'), spinId: pending.spinId, bet: 1, rate: pending.credit?.rate ?? { num: 100, den: 1 }, grant: { fruitId: 'apple', qty: TUTORIAL_APPLE_QTY }, complete: null };
  return { ...result, state: { ...result.state, firstRepair: { ...f, teachingSpin: snapshot } } };
}

/** CompleteSpin 后核对真实入库的苹果数与教学快照；不成立则整笔拒绝，不发布假 20 果。 */
export function recordTeachingSpinComplete(before: GameState, result: HandlerResult, cmd: Cmd<'CompleteSpin'>): HandlerResult {
  const f = tutorialState(before);
  if (!result.ok || f === null || f.teachingSpin === null || f.teachingSpin.complete !== null || cmd.spinId !== f.teachingSpin.spinId) return result;
  const last = result.state.machine.lastSpin;
  if (last?.spinId !== cmd.spinId || (last.fruitGrant.apple ?? 0) !== TUTORIAL_APPLE_QTY) return fail('E_INVALID_PARAMS');
  const complete = reference(before, cmd, 'teaching-grant');
  return { ...result, state: { ...result.state, firstRepair: { ...f, teachingSpin: { ...f.teachingSpin, complete } } } };
}

/** 第一笔生意：真实 SellFruit 成交后登记永久证据，只用于引导收尾与存档核对。 */
export function recordTeachingSale(before: GameState, result: HandlerResult, cmd: Cmd<'SellFruit'>): HandlerResult {
  const f = tutorialState(before);
  if (!result.ok || f === null || f.teachingSpin?.complete == null || f.teachingSale !== null) return result;
  if (cmd.fruitId !== 'apple' || cmd.qty < TUTORIAL_APPLE_QTY) return result;
  const sold = result.events.find((e): e is Extract<DomainEvent, { type: 'FruitSold' }> => e.type === 'FruitSold');
  if (sold === undefined) return result;
  const snapshot: TutorialSale = { sale: reference(before, cmd, 'sell'), fruitId: 'apple', qty: cmd.qty, amountMinor: sold.amount };
  return { ...result, state: { ...result.state, firstRepair: { ...f, teachingSale: snapshot } } };
}

export function startCalibration(state: GameState, cmd: Cmd<'StartCalibration'>, config: GameConfig): HandlerResult {
  const locked = ready(state, config);
  if (locked !== null) return fail(locked);
  const f = state.firstRepair;
  if (f.mode !== 'required' || f.version !== 1 || !firstRepairComplete(state) || f.teachingInsert === null || f.calibration.status !== 'not-started') return fail('E_REPAIR_UNAVAILABLE');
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
  if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending' || f.calibration.snapshot.id !== cmd.calibrationId) return fail('E_REPAIR_UNAVAILABLE');
  const qty = (state.inventory.fruits.apple ?? 0) + 20;
  if (!Number.isSafeInteger(qty)) return fail('E_INVALID_PARAMS');
  const complete = reference(state, cmd, 'calibration-grant');
  const next: GameState = { ...state, inventory: { ...state.inventory, fruits: { ...state.inventory.fruits, apple: qty } }, firstRepair: { ...f, calibration: { ...f.calibration, status: 'completed', complete } } };
  return { ok: true, state: next, ref: complete.ref, events: [{ type: 'CalibrationCompleted', seq: complete.seq, calibrationId: cmd.calibrationId, fruitId: 'apple', qty: 20 }] };
}

export function tutorialFacts(state: GameState) {
  const f = state.firstRepair;
  const visitOpen = state.customers.activeVisitId !== null && state.customers.visits[state.customers.activeVisitId]?.status === 'waiting';
  if (f.mode === 'required' && f.version === 2) {
    const spin = f.teachingSpin;
    const landed = spin?.complete != null;
    const availableWhole = landed ? state.inventory.fruits.apple ?? 0 : 0;
    return { firstRepairCompleted: firstRepairComplete(state), calibrationStatus: spin === null ? 'not-started' : landed ? 'completed' : 'pending', calibrationRef: spin?.start.ref ?? null,
      paid: spin !== null, completed: f.teachingSale !== null, grantQty: landed ? TUTORIAL_APPLE_QTY : 0, availableWhole,
      fruitLanded: landed && availableWhole > 0, fruit: landed ? 'apple' : null, selfTaste: 'not-enabled' as const, selfTasted: false, selfTasteRef: null,
      visitOpen };
  }
  const c = f.mode === 'required' && f.version === 1 ? f.calibration : null;
  const landed = c?.status === 'completed';
  const availableWhole = landed ? state.inventory.fruits.apple ?? 0 : 0;
  return { firstRepairCompleted: firstRepairComplete(state), calibrationStatus: c?.status ?? 'legacy', calibrationRef: c && c.status !== 'not-started' ? c.snapshot.id : null,
    paid: c !== null && c.status !== 'not-started', completed: landed, grantQty: landed ? 20 : 0, availableWhole,
    fruitLanded: landed && availableWhole > 0, fruit: landed ? 'apple' : null, selfTaste: 'not-enabled' as const, selfTasted: false, selfTasteRef: null,
    visitOpen };
}

/** 同品种出售确认的只读说明；unitPrice来自本次渠道报价，不写保管凭据。 */
export function repairSalePreview(state: GameState, ids: readonly string[], unitPrice: number | null) {
  const f = state.firstRepair;
  if (f.mode !== 'required' || unitPrice === null) return [];
  const roles = f.version === 2 ? (['power'] as const) : REPAIR_ROLES;
  return roles.flatMap(role => {
    const p = f.parts[role];
    return p.holding.status === 'owned' && p.origin && ids.includes(p.origin.itemId)
      ? [{ role, label: REPAIR_PARTS[role].label, origin: structuredClone(p.origin), receivedMinor: unitPrice }]
      : [];
  });
}

/** 未揭晓物不向资源消费者暴露 origin；必要材料配方说明可独立显示。 */
export function firstRepairView(state: GameState) {
  const f = state.firstRepair;
  const roles: readonly RepairRole[] = f.mode === 'required' && f.version === 2 ? v2Roles(state) : REPAIR_ROLES;
  const parts = f.mode === 'legacy' ? [] : roles.map(role => {
    const p = f.parts[role];
    const item = p.origin ? state.inventory.items[p.origin.itemId] : undefined;
    const index = state.boxes?.entries.findIndex(e => e.itemId === p.origin?.itemId) ?? -1;
    const hidden = item?.location === 'box' && index >= (state.boxes?.revealIndex ?? 0);
    const previousIncomplete = roles.slice(0, roles.indexOf(role)).some(r => f.parts[r].holding.status !== 'consumed');
    const pendingCalibration = f.version === 1 && f.calibration.status === 'pending';
    const repairReason: RejectReason | null = pendingCalibration ? 'E_PENDING_CALIBRATION' : state.boxes !== null ? 'E_BOX_ACTIVE' : previousIncomplete || p.holding.status !== 'owned' ? 'E_REPAIR_UNAVAILABLE' : item?.location !== 'warehouse' ? 'E_ITEM_NOT_FOUND' : null;
    const reclaimReason: RejectReason | null = p.holding.status !== 'custody' ? 'E_REPAIR_UNAVAILABLE' : pendingCalibration ? 'E_PENDING_CALIBRATION' : state.boxes !== null ? 'E_BOX_ACTIVE' : state.wallet.cash - state.wallet.frozen < p.holding.receipt.receivedMinor ? 'E_INSUFFICIENT_FUNDS' : null;
    return { role, label: REPAIR_PARTS[role].label, status: p.holding.status, location: p.holding.status === 'owned' ? item?.location ?? 'missing' : p.holding.status,
      origin: hidden ? null : p.origin === null ? null : structuredClone(p.origin), hidden, repairReason, reclaimReason,
      repair: p.holding.status === 'owned' && item?.location === 'warehouse' ? { type: 'RepairPart' as const, role, itemId: item.id } : null,
      reclaim: p.holding.status === 'custody' ? { type: 'ReclaimRepairItem' as const, itemId: p.holding.receipt.item.id, saleRef: p.holding.receipt.sale.ref } : null,
      reclaimMinor: p.holding.status === 'custody' ? p.holding.receipt.receivedMinor : null };
  });
  const progress = f.mode === 'required' && f.version === 2 ? tutorialProgress(state) : parts.filter(p => p.status === 'consumed').length;
  return { mode: f.mode, version: f.version, parts, progress, phase: f.mode === 'required' && f.version === 2 ? tutorialPhase(state) : null,
    boxBought: f.mode === 'required' && f.box !== null, boxCompleted: f.mode === 'required' && f.box?.completedSeq != null,
    complete: firstRepairComplete(state), unlocked: firstFruitUnlocked(state), ...tutorialFacts(state) };
}
