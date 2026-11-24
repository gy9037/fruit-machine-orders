import { REPAIR_BOX_ID, REPAIR_PARTS, REPAIR_ROLES } from './first-repair';
import { TUTORIAL_EXTRA_DEF, TUTORIAL_EXTRA_QUALITY } from './tutorial';
import type { GameConfig } from './config';
import type { GameState, LedgerReason, RepairRef } from './types';
import { layoutBoxV2 } from './box-layout';

// #217 R5前已购首修箱没有另存品质表版本；逐件revealMs本身就是锁定快照。
// 只允许整箱匹配当前表或已知旧表，不接受混搭或任意时长，不改存档。
const PRE_R5_REVEAL_MS: Readonly<Record<string, number>> = { gray: 3000, green: 2000, blue: 4000, purple: 3000, gold: 5000, red: 6000 };
function repairBoxTimingMatches(state: GameState, config: GameConfig): boolean {
  const entries = state.boxes?.entries ?? [];
  const quality = (itemId: string) => config.items.find(d => d.id === state.inventory.items[itemId]?.defId)?.qualityId;
  const current = entries.every(e => e.revealMs === config.qualities.find(q => q.id === quality(e.itemId))?.revealMs);
  const historical = config.key === 'm1@m1-economy-6' && entries.every(e => e.revealMs === PRE_R5_REVEAL_MS[quality(e.itemId) ?? '']);
  return current || historical;
}

/** 形状由 envelope 严格检查；这里核永久事实与所有权跨引用，不从裁剪窗口补造历史。 */
export function checkFirstRepair(state: GameState, config?: GameConfig): string[] {
  const errors: string[] = [];
  const bad = (text: string) => errors.push(`firstRepair: ${text}`);
  const safe = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const f = state.firstRepair;
  if (!f || (f.version !== 1 && f.version !== 2)) return ['firstRepair 缺失或版本无效'];
  if (f.mode === 'legacy') {
    if (!safe(f.fromSchema) || f.fromSchema < 1 || f.fromSchema > 8 || !safe(f.atSeq) || f.atSeq > state.seq || !f.fromConfigId) bad('历史来源无效');
    if (state.boxes?.boxTypeId === REPAIR_BOX_ID) bad('历史档不得领取修理机器箱');
    return errors;
  }
  if (f.mode !== 'required') return ['firstRepair.mode 无效'];
  const refs = new Map<string, string>();
  const types: Record<string, string> = { 'repair-box': 'BuyFirstRepairBox', repair: 'RepairPart', 'repair-reclaim': 'ReclaimRepairItem', lowprice: 'SellLowPrice', buyback: 'SellBuyback', credit: 'InsertCoins', calibration: 'StartCalibration', 'calibration-grant': 'CompleteCalibration', 'teaching-spin': 'StartSpin', 'teaching-grant': 'CompleteSpin', sell: 'SellFruit' };
  const ref = (r: RepairRef, prefix: string) => {
    const commandSeq = Number(r.commandId.slice(r.commandId.lastIndexOf(':') + 1));
    if (!safe(r.seq) || r.seq < 1 || r.seq > state.seq || !Number.isSafeInteger(commandSeq) || r.ref !== `${prefix}:${r.commandId}` || !/^.+:[1-9]\d*$/.test(r.commandId)) bad(`${prefix} 提交引用无效`);
    if (r.commandId !== `${state.sessionId}:${commandSeq}` || commandSeq > state.lastCommandSeq) bad('永久引用不属于本局已提交命令');
    // 一笔混售可以涉及多个原件；其他业务不得共用同一永久事务身份。
    const prior = refs.get(r.commandId);
    if (prior && (prior !== prefix || !['lowprice', 'buyback'].includes(prefix))) bad('永久事务引用重复');
    refs.set(r.commandId, prefix);
    const command = state.processedCommands.find(c => c.commandId === r.commandId);
    if (command && (command.type !== types[prefix] || command.resultCode !== 'ok' || command.rejectReason !== null || (!prefix.startsWith('teaching-') && command.resultRef !== r.ref))) bad('永久引用与保留命令矛盾');
  };
  // 只核仍存在的证据，不要求已经裁剪的账本/命令重新出现。
  const ledger = (r: RepairRef, reason: LedgerReason | null, amount: (delta: number) => boolean) => {
    const entries = state.ledger.filter(e => e.refId === r.ref || e.seq === r.seq);
    if (entries.length > 1 || entries.some(e => e.refId !== r.ref || e.seq !== r.seq || e.reason !== reason || !amount(e.delta))) bad('永久引用与保留账本矛盾');
  };
  if (f.version === 2) {
    const dispense = f.parts.dispense;
    if (dispense.origin !== null || dispense.holding.status !== 'unissued' || dispense.sales !== 0 || dispense.reclaims !== 0 || dispense.soldMinor !== 0 || dispense.reclaimedMinor !== 0 || dispense.lastReclaim !== null) bad('出果 不应存在于当前教程');
    // 运转：新档为教程旧马达；旧 v2 存档 origin=null 保持未生成。不可出售/保管，只可安装一次。
    const d = f.parts.drive;
    if (![d.sales, d.reclaims, d.soldMinor, d.reclaimedMinor].every(safe)) bad('运转累计金额/计数越界');
    if (d.reclaims !== 0 || d.lastReclaim !== null) bad('运转不可售回');
    if (d.origin === null) {
      if (d.holding.status !== 'unissued' || d.sales !== 0 || d.soldMinor !== 0) bad('运转未生成状态矛盾');
    } else {
      const o = d.origin;
      const serial = /^it_(\d+)$/.exec(o.itemId);
      if (!serial || !safe(Number(serial[1])) || Number(serial[1]) < 1 || Number(serial[1]) > state.counters.item || o.itemId !== `it_${String(Number(serial[1])).padStart(6, '0')}`) bad('运转 ID 越界');
      if (o.itemId === state.flags.tutorialItemId || o.defId !== REPAIR_PARTS.drive.defId || o.quality !== REPAIR_PARTS.drive.quality || o.source.kind !== 'tutorial') bad('运转原件身份矛盾');
      const inventory = state.inventory.items[o.itemId];
      const held = d.holding;
      const item = held.status === 'owned' ? inventory : null;
      if (held.status === 'unissued') bad('运转有身份却未生成');
      if (held.status === 'custody') bad('运转原件不可售回');
      if (held.status !== 'owned' && inventory) bad('运转重复持有/已耗还在库存');
      if (held.status === 'owned' && !item) bad('运转缺失原件');
      if (item && (item.id !== o.itemId || item.defId !== o.defId || item.quality !== o.quality || item.kind !== 'material' || item.upgrade !== null || item.slot !== null || item.location === 'installed' || item.location === 'box' || item.source.kind !== 'tutorial')) bad('运转原件快照漂移');
      if (held.status === 'consumed') {
        ref(held.repair, 'repair');
        ledger(held.repair, null, () => false);
        if (f.parts.power.holding.status === 'consumed' && f.parts.power.holding.repair.seq <= held.repair.seq) bad('供电修理早于运转');
      }
    }
    const p = f.parts.power;
    const o = p.origin;
    // 新档有运转旧马达时，供电只能在运转消耗后修理；旧 v2 无旧马达时保持单供电路径。
    if (d.origin !== null && p.holding.status === 'consumed' && d.holding.status !== 'consumed') bad('供电修理早于运转');
    if (![p.sales, p.reclaims, p.soldMinor, p.reclaimedMinor].every(safe)) bad('供电累计金额/计数越界');
    if ((p.reclaims === 0) !== (p.lastReclaim === null)) bad('供电最近取回缺失');
    if (p.lastReclaim) { ref(p.lastReclaim, 'repair-reclaim'); ledger(p.lastReclaim, 'repair_reclaim', n => n < 0 && -n <= p.reclaimedMinor); }
    if (o === null) {
      if (f.box !== null || p.holding.status !== 'unissued' || p.sales !== 0 || p.reclaims !== 0 || p.soldMinor !== 0 || p.reclaimedMinor !== 0) bad('供电未生成状态矛盾');
    } else {
      const serial = /^it_(\d+)$/.exec(o.itemId);
      if (!serial || !safe(Number(serial[1])) || Number(serial[1]) < 1 || Number(serial[1]) > state.counters.item || o.itemId !== `it_${String(Number(serial[1])).padStart(6, '0')}`) bad('供电 ID 越界');
      if (o.itemId === state.flags.tutorialItemId || o.defId !== REPAIR_PARTS.power.defId || o.quality !== REPAIR_PARTS.power.quality) bad('供电原件身份矛盾');
      if (!f.box || o.source.kind !== 'box' || o.source.boxId !== f.box.boxId || o.itemId !== f.box.itemIds[0]) bad('供电非唯一箱原件');
      const inventory = state.inventory.items[o.itemId];
      const held = p.holding;
      const item = held.status === 'custody' ? held.receipt.item : held.status === 'owned' ? inventory : null;
      if (held.status === 'unissued') bad('供电有身份却未生成');
      if (held.status !== 'owned' && inventory) bad('供电重复持有/已耗还在库存');
      if (held.status === 'owned' && !item) bad('供电缺失原件');
      if (item && (item.id !== o.itemId || item.defId !== o.defId || item.quality !== o.quality || item.kind !== 'material' || item.upgrade !== null || item.slot !== null || item.location === 'installed' || item.source.kind !== 'box' || (o.source.kind === 'box' && item.source.boxId !== o.source.boxId))) bad('供电原件快照漂移');
      if (item?.location === 'box' && (f.box?.completedSeq !== null || state.boxes?.boxId !== f.box?.boxId)) bad('供电箱位置矛盾');
      if (held.status === 'custody') {
        const c = held.receipt;
        ref(c.sale, c.channel);
        ledger(c.sale, c.channel === 'lowprice' ? 'sell_item' : 'shop_buyback', n => n >= c.receivedMinor);
        if (p.lastReclaim && c.sale.seq <= p.lastReclaim.seq) bad('当前出售早于最近取回');
        if (!safe(c.receivedMinor) || c.receivedMinor === 0 || c.item.location !== 'warehouse' || c.cycle !== p.sales || p.sales !== p.reclaims + 1 || p.soldMinor - p.reclaimedMinor !== c.receivedMinor) bad('供电实收/售回周期矛盾');
        if ((c.channel === 'lowprice' && c.round !== null) || (c.channel === 'buyback' && (c.round === null || !safe(c.round) || c.round < 1 || c.round > (state.shop?.round ?? 0)))) bad('供电出售轮次错误');
      } else if (p.sales !== p.reclaims || p.soldMinor !== p.reclaimedMinor) bad('供电已关闭售回摘要不守恒');
      if (held.status === 'consumed') {
        ref(held.repair, 'repair');
        ledger(held.repair, null, () => false);
        if (p.lastReclaim && held.repair.seq <= p.lastReclaim.seq) bad('修理早于取回');
      }
    }
    const repaired = p.holding.status === 'consumed';
    if (state.flags.firstUpgradeCompleted !== repaired) bad('修理标记与供电消耗不符');
    if (f.box) {
      ref(f.box.purchase, 'repair-box');
      ledger(f.box.purchase, 'box_purchase', n => n === -f.box!.paidMinor);
      const serial = /^bx_(\d+)$/.exec(f.box.boxId);
      if (!serial || !safe(Number(serial[1])) || Number(serial[1]) < 1 || Number(serial[1]) > state.counters.box || f.box.boxId !== `bx_${String(Number(serial[1])).padStart(6, '0')}`) bad('配件箱 ID 越界');
      if (f.box.paidMinor !== 1200 || f.box.itemIds.length < 1 || f.box.itemIds.length > 2 || new Set(f.box.itemIds).size !== f.box.itemIds.length) bad('配件箱内容/付款错误');
      if (o !== null && (o.source.kind !== 'box' || o.source.boxId !== f.box.boxId || o.itemId !== f.box.itemIds[0])) bad('供电来源不是本次配件箱');
      // 新箱第二件是可分隔零件盒：只校验来源与实例快照；入库后允许被收购/低价出售，售出后不再存在。
      if (f.box.itemIds.length === 2) {
        const extraId = f.box.itemIds[1]!;
        const extra = state.inventory.items[extraId];
        if (f.box.completedSeq === null) {
          if (!extra || extra.defId !== TUTORIAL_EXTRA_DEF || extra.quality !== TUTORIAL_EXTRA_QUALITY || extra.kind !== 'material' || extra.location !== 'box' || extra.source.kind !== 'box' || extra.source.boxId !== f.box.boxId) bad('教学箱第二件缺失/漂移');
        } else if (extra) {
          if (extra.defId !== TUTORIAL_EXTRA_DEF || extra.quality !== TUTORIAL_EXTRA_QUALITY || extra.kind !== 'material' || extra.location !== 'warehouse' || extra.source.kind !== 'box' || extra.source.boxId !== f.box.boxId) bad('教学箱第二件入库快照漂移');
        }
      }
      if (f.box.completedSeq === null) {
        const active = state.boxes;
        if (!active || active.boxId !== f.box.boxId || active.boxTypeId !== REPAIR_BOX_ID || active.pricePaid !== 1200 || active.entries.map(e => e.itemId).join() !== f.box.itemIds.join()) bad('配件箱会话缺失/漂移');
        if (p.holding.status !== 'owned' || state.inventory.items[o?.itemId ?? '']?.location !== 'box') bad('未入库供电不在配件箱');
        if (active && config) for (const entry of active.entries) {
          const item = state.inventory.items[entry.itemId];
          const def = config.items.find(d => d.id === item?.defId);
          if (!def || entry.cells.w !== def.footprint?.w || entry.cells.h !== def.footprint?.h) bad('配件箱尺寸漂移');
        }
        if (active && config && !repairBoxTimingMatches(state, config)) bad('配件箱品质耗时漂移');
        if (active && config) {
          const defs = f.box.itemIds.map(id => config.items.find(d => d.id === state.inventory.items[id]?.defId));
          if (defs.every(d => d?.footprint)) {
            const layout = layoutBoxV2(defs.map(d => d!.footprint!), 3);
            if (!layout.ok || JSON.stringify(layout.layout) !== JSON.stringify(active.layout) || JSON.stringify(layout.cells) !== JSON.stringify(active.entries.map(e => e.cells))) bad('配件箱布局漂移');
          }
        }
      } else if (!safe(f.box.completedSeq) || f.box.completedSeq <= f.box.purchase.seq || f.box.completedSeq > state.seq || state.boxes?.boxId === f.box.boxId || (o !== null && state.inventory.items[o.itemId]?.location === 'box')) bad('配件箱完成引用错误');
    } else if (state.boxes?.boxTypeId === REPAIR_BOX_ID) bad('无凭据配件箱');
    if (f.teachingInsert) {
      ref(f.teachingInsert.transaction, 'credit');
      ledger(f.teachingInsert.transaction, 'machine_insert', n => n === -f.teachingInsert!.amountMinor);
      if (!safe(f.teachingInsert.amountMinor) || f.teachingInsert.amountMinor < 1 || !repaired || f.teachingInsert.transaction.seq <= (p.holding.status === 'consumed' ? p.holding.repair.seq : 0)) bad('真实投币引用错误');
    }
    if (f.teachingSpin) {
      const t = f.teachingSpin;
      ref(t.start, 'teaching-spin');
      if (!/^sp_\d{6}$/.test(t.spinId) || t.bet !== 1 || t.rate.num !== 100 || t.rate.den !== 1 || t.grant.fruitId !== 'apple' || t.grant.qty !== 20) bad('教学首抽快照错误');
      if (!repaired || !f.teachingInsert || t.start.seq <= Math.max(p.holding.status === 'consumed' ? p.holding.repair.seq : 0, f.teachingInsert.transaction.seq)) bad('教学首抽早于修理/投币');
      if (t.complete === null) {
        if (state.machine.pendingSpin?.spinId !== t.spinId) bad('教学首抽未完成却无待入库');
      } else {
        ref(t.complete, 'teaching-grant');
        if (t.complete.seq <= t.start.seq || state.stats.spins < 1) bad('教学首抽入库顺序错误');
      }
      if (t.complete === null && (Object.values(state.machine.slots).some(id => id !== null) || state.orders.active.length > 0)) bad('首果前可选支出旁路');
    }
    if (f.teachingSale) {
      ref(f.teachingSale.sale, 'sell');
      ledger(f.teachingSale.sale, 'sell_fruit', n => n === f.teachingSale!.amountMinor && n > 0);
      if (f.teachingSpin?.complete == null || f.teachingSale.fruitId !== 'apple' || f.teachingSale.qty < 20 || !safe(f.teachingSale.amountMinor) || f.teachingSale.amountMinor <= 0) bad('第一笔生意快照错误');
      if (f.teachingSale.sale.seq <= (f.teachingSpin?.complete?.seq ?? 0)) bad('第一笔生意早于教学首抽入库');
    }
    if (f.selfTaste !== 'not-enabled') bad('未批准自食');
    return errors;
  }
  const ids = new Set<string>();
  let lastRepairSeq = 0;
  let allRepaired = true;
  for (const role of REPAIR_ROLES) {
    const p = f.parts[role];
    const spec = REPAIR_PARTS[role];
    const o = p.origin;
    if (![p.sales, p.reclaims, p.soldMinor, p.reclaimedMinor].every(safe)) bad(`${role} 累计金额/计数越界`);
    if ((p.reclaims === 0) !== (p.lastReclaim === null)) bad(`${role} 最近取回缺失`);
    if (p.lastReclaim) { ref(p.lastReclaim, 'repair-reclaim'); ledger(p.lastReclaim, 'repair_reclaim', n => n < 0 && -n <= p.reclaimedMinor); }
    if (o === null) {
      if (role === 'power' || f.box !== null || p.holding.status !== 'unissued' || p.sales !== 0 || p.reclaims !== 0 || p.soldMinor !== 0 || p.reclaimedMinor !== 0) bad(`${role} 未生成状态矛盾`);
      allRepaired = false;
      continue;
    }
    if (ids.has(o.itemId)) bad('原件ID重复');
    ids.add(o.itemId);
    const serial = /^it_(\d+)$/.exec(o.itemId);
    if (!serial || !safe(Number(serial[1])) || Number(serial[1]) < 1 || Number(serial[1]) > state.counters.item || o.itemId !== `it_${String(Number(serial[1])).padStart(6, '0')}`) bad(`${role} ID越界`);
    if (o.itemId === state.flags.tutorialItemId || o.defId !== spec.defId || o.quality !== spec.quality) bad(`${role} 原件身份矛盾`);
    if (role === 'power') { if (o.source.kind !== 'tutorial') bad('供电来源错误'); }
    else if (!f.box || o.source.kind !== 'box' || o.source.boxId !== f.box.boxId || o.itemId !== f.box.itemIds[role === 'drive' ? 0 : 1]) bad(`${role} 非唯一箱原件`);
    const held = p.holding;
    const inventory = state.inventory.items[o.itemId];
    const item = held.status === 'custody' ? held.receipt.item : held.status === 'owned' ? inventory : null;
    if (held.status === 'unissued') bad(`${role} 有身份却未生成`);
    if (held.status !== 'owned' && inventory) bad(`${role} 重复持有/已耗还在库存`);
    if (held.status === 'owned' && !item) bad(`${role} 缺失原件`);
    if (item && (item.id !== o.itemId || item.defId !== o.defId || item.quality !== o.quality || item.kind !== 'material' || item.upgrade !== null || item.slot !== null || item.location === 'installed' || item.source.kind !== o.source.kind || (item.source.kind === 'box' && (o.source.kind !== 'box' || item.source.boxId !== o.source.boxId)))) bad(`${role} 原件快照漂移`);
    if (item?.location === 'box' && (f.box?.completedSeq !== null || state.boxes?.boxId !== f.box?.boxId)) bad(`${role} 箱位置矛盾`);
    if (held.status === 'custody') {
      const c = held.receipt;
      ref(c.sale, c.channel);
      const retainedTotal = REPAIR_ROLES.reduce((sum, r) => { const h = f.parts[r].holding; return sum + (h.status === 'custody' && h.receipt.sale.ref === c.sale.ref ? h.receipt.receivedMinor : 0); }, 0);
      ledger(c.sale, c.channel === 'lowprice' ? 'sell_item' : 'shop_buyback', n => n >= retainedTotal);
      if (p.lastReclaim && c.sale.seq <= p.lastReclaim.seq) bad('当前出售早于最近取回');
      if (role !== 'power' && (!f.box?.completedSeq || c.sale.seq <= f.box.completedSeq)) bad('出售早于整箱入库');
      if (!safe(c.receivedMinor) || c.receivedMinor === 0 || c.item.location !== 'warehouse' || c.cycle !== p.sales || p.sales !== p.reclaims + 1 || p.soldMinor - p.reclaimedMinor !== c.receivedMinor) bad(`${role} 实收/售回周期矛盾`);
      if ((c.channel === 'lowprice' && c.round !== null) || (c.channel === 'buyback' && (c.round === null || !safe(c.round) || c.round < 1 || c.round > (state.shop?.round ?? 0)))) bad(`${role} 出售轮次错误`);
      if (config && safe(c.receivedMinor)) {
        const def = config.items.find(d => d.id === o.defId);
        const ratios = c.channel === 'lowprice' ? (config.lowPriceSale ? [config.lowPriceSale.ratio] : []) : config.shop?.factors.map(x => x.ratio) ?? [];
        if (!def || !ratios.some(r => BigInt(def.basePriceMinor) * BigInt(r.num) === BigInt(c.receivedMinor) * BigInt(r.den))) bad(`${role} 实收不属于对应成交渠道`);
      }
    } else if (p.sales !== p.reclaims || p.soldMinor !== p.reclaimedMinor) bad(`${role} 已关闭售回摘要不守恒`);
    if (held.status === 'consumed') {
      ref(held.repair, 'repair');
      ledger(held.repair, null, () => false);
      if (!allRepaired || held.repair.seq <= lastRepairSeq) bad('三修顺序错误');
      if (role !== 'power' && (!f.box?.completedSeq || held.repair.seq <= f.box.completedSeq)) bad('修理早于整箱入库');
      if (p.lastReclaim && held.repair.seq <= p.lastReclaim.seq) bad('修理早于取回');
      lastRepairSeq = held.repair.seq;
    } else allRepaired = false;
  }
  if (state.flags.firstUpgradeCompleted !== allRepaired) bad('三修标记与原件消耗不符');
  const box = f.box;
  if (box) {
    ref(box.purchase, 'repair-box');
    ledger(box.purchase, 'box_purchase', n => n === -box.paidMinor);
    const serial = /^bx_(\d+)$/.exec(box.boxId);
    if (!serial || !safe(Number(serial[1])) || Number(serial[1]) < 1 || Number(serial[1]) > state.counters.box || box.boxId !== `bx_${String(Number(serial[1])).padStart(6, '0')}`) bad('箱ID越界');
    if (box.paidMinor !== 1200 || box.itemIds.length !== 2 || box.itemIds[0] === box.itemIds[1]) bad('唯一箱内容/付款错误');
    if (box.completedSeq === null) {
      const active = state.boxes;
      if (!active || active.boxId !== box.boxId || active.boxTypeId !== REPAIR_BOX_ID || active.pricePaid !== 1200 || active.entries.map(e => e.itemId).join() !== box.itemIds.join()) bad('唯一箱会话缺失/漂移');
      if (REPAIR_ROLES.slice(1).some(role => f.parts[role].holding.status !== 'owned' || state.inventory.items[f.parts[role].origin?.itemId ?? '']?.location !== 'box')) bad('未入库原件不在唯一箱');
      if (active && config) for (const entry of active.entries) {
        const item = state.inventory.items[entry.itemId];
        const def = config.items.find(d => d.id === item?.defId);
        if (!def || entry.cells.w !== def.footprint?.w || entry.cells.h !== def.footprint?.h) bad('固定箱尺寸漂移');
      }
      if (active && config && !repairBoxTimingMatches(state, config)) bad('固定箱品质耗时漂移');
      if (active && config) {
        const defs = [REPAIR_PARTS.drive, REPAIR_PARTS.dispense].map(p => config.items.find(d => d.id === p.defId));
        if (defs.every(d => d?.footprint)) {
          const layout = layoutBoxV2(defs.map(d => d!.footprint!), 3);
          if (!layout.ok || JSON.stringify(layout.layout) !== JSON.stringify(active.layout) || JSON.stringify(layout.cells) !== JSON.stringify(active.entries.map(e => e.cells))) bad('固定箱布局漂移');
        }
      }
    } else if (!safe(box.completedSeq) || box.completedSeq <= box.purchase.seq || box.completedSeq > state.seq || state.boxes?.boxId === box.boxId) bad('唯一箱完成引用错误');
  } else if (state.boxes?.boxTypeId === REPAIR_BOX_ID) bad('无凭据修理机器箱');
  if (f.teachingInsert) {
    ref(f.teachingInsert.transaction, 'credit');
    ledger(f.teachingInsert.transaction, 'machine_insert', n => n === -f.teachingInsert!.amountMinor);
    const drive = f.parts.drive.holding;
    if (!safe(f.teachingInsert.amountMinor) || f.teachingInsert.amountMinor < 1 || drive.status !== 'consumed' || f.teachingInsert.transaction.seq <= drive.repair.seq) bad('真实投币引用错误');
  }
  const c = f.calibration;
  if (c.status !== 'not-started') {
    const s = c.snapshot;
    ref(s.start, 'calibration');
    ledger(s.start, null, () => false);
    if (!allRepaired || !f.teachingInsert || s.start.seq <= Math.max(lastRepairSeq, f.teachingInsert?.transaction.seq ?? 0) || s.id !== s.start.ref || s.bet !== 1 || s.rate.num !== 100 || s.rate.den !== 1 || s.paidValue.num !== 100 || s.paidValue.den !== 1 || s.grant.fruitId !== 'apple' || s.grant.qty !== 20) bad('校准快照/资格错误');
    if (c.status === 'pending' && (state.machine.pendingSpin !== null || state.boxes !== null || !Number.isSafeInteger((state.inventory.fruits.apple ?? 0) + 20))) bad('校准pending互斥/容量错误');
    if (c.status === 'completed') {
      ref(c.complete, 'calibration-grant');
      ledger(c.complete, null, () => false);
      if (c.complete.seq <= s.start.seq) bad('校准结算顺序错误');
    }
  }
  if (c.status !== 'completed' && (Object.values(state.machine.slots).some(id => id !== null) || state.machine.pendingSpin !== null || state.orders.active.length > 0)) bad('首果前可选支出旁路');
  if (f.selfTaste !== 'not-enabled') bad('未批准自食');
  return errors;
}
