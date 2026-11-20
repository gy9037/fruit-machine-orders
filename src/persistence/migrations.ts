// 存档结构迁移（docs/plan/06-tech.md §8.5）。MIGRATIONS[n] 把 schemaVersion n 的 payload 迁移到 n+1，纯函数。
// 加载时在副本上顺序执行；缺少任一步骤即失败并保留原档。高于当前版本的存档拒载，不降级。
// v1→v2 只补标记，不补发钱、教程件或其他资产。历史箱来源保持原样。
// v2→v3 只补客户空板、客户／来访计数器与订单来源 public/null；不追认客户或熟客、不补发资源、不重抽 RNG。
// v3→v4 补客户流程启动标记、派生访客流 RNG、来访调度计时与候选身份；旧待接待来访结束为 dismissed，不追认。
// v4→v5 只补客户转化流 RNG（由主 RNG 稳定派生）；资产、订单、主 RNG 与既有随机序列均保持原值。
// v5→v6 只补 flags.fruitRuleMigration = null。跨配置的四果规则迁移（#103）不在此表：见 envelope 与 domain/fruit-migration。
// v6→v7 只补 shop = null 与 flags.catalogMigration = null。收购状态依赖目录配置，由 envelope 在结构迁移后按配置链执行
// 目录迁移（#115，domain/catalog-migration）建立；资产、箱快照、订单与 RNG 不动。
// v7→v8 只补 machine.credit = null、每个物品 upgrade = null、待开奖／最近一局 credit = null 与 flags.machineMigration = null。
// 机台账与组件路径依赖升级配置，由 envelope 按配置链执行机台迁移（#120，domain/machine-migration）建立。
// v8→v9只登记legacy首修资格，不发原件/箱/20苹果，不由旧升级flag推断真实三修。
// v9→v10 只给待开奖与最近一局补 pointGrant = 0（#141 R5B 特殊符号直接积分）；已定结果与旧果篮快照原样保留，不重算、不补发。
// v10→v11 只补 flags.pointRuleMigration = null（#141 R5B 配置 m1-economy-5 的积分规则迁移记录）；记录由加载时的配置链写入。
// v11→v12 补 pendingSpin／lastSpin 的 luck = null、machine.awardCounts = 0 与 flags.luckRuleMigration = null（G-LUCK，m1-economy-6）；
// 旧局按无赠送完成，不补抽；中奖次数从迁移时起累计，不追溯历史。

import { communityFromV16 } from '../domain/community';
import { migrateDailyFields } from '../domain/growth-dailies';
import { migrateGrowth } from '../domain/growth';
import { migrateTasks } from '../domain/tasks';
import { CONVERSION_RNG_LABEL, deriveRng, isRngState, SCHEMA_VERSION, VISITOR_RNG_LABEL } from '../domain';

export type Migration = (raw: unknown) => unknown;
export type MigrationTable = Readonly<Record<number, Migration>>;

const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

function legacyPlay(luck: Record<string, unknown>): Record<string, unknown> {
  if (typeof luck.playId === 'string') return luck;
  const lamps = luck.giftCount;
  const playId = lamps === 0 ? 'eat' : lamps === 1 ? 'gift1' : lamps === 2 ? 'gift2' : 'gift3';
  return { ...luck, playId };
}

function legacySpin(value: unknown, label: string): unknown {
  if (value === null || value === undefined) return value;
  if (!isObject(value)) throw new Error(`v15 ${label} 无效`);
  if (Object.hasOwn(value, 'rule')) {
    const luck = isObject(value.luck) ? legacyPlay(value.luck) : value.luck;
    return luck === value.luck ? value : { ...value, luck };
  }
  const luck = isObject(value.luck) ? legacyPlay(value.luck) : value.luck ?? null;
  const weights = isObject(value.weights) && Array.isArray(value.weights.effective) ? value.weights.effective : [];
  const spinId = typeof value.spinId === 'string' ? value.spinId : '';
  return {
    ...value,
    luck,
    rule: {
      ruleVersion: 'classic',
      profile: 'classic',
      pilot: false,
      weightProfileId: 'legacy',
      mainOutcome: luck === null ? 'normal' : 'luck',
      mainWeights: weights,
      luckWeights: null,
      giftWeights: null,
      trainStartWeights: null,
      train: null,
      settlementId: spinId,
    },
  };
}

/** v15 窗口里还留着的合格卖果。窗口外已裁掉的不补，也不读余额。 */
function provedSalesMinor(growth: Record<string, unknown>): number {
  if (!Array.isArray(growth.samples)) return 0;
  let total = 0;
  for (const row of growth.samples) {
    if (!isObject(row) || row.kind !== 'sell') continue;
    if (!Number.isSafeInteger(row.valueMinor) || (row.valueMinor as number) < 0) throw new Error('v15 卖果 valueMinor 无效');
    total += row.valueMinor as number;
    if (!Number.isSafeInteger(total)) throw new Error('v15 卖果累计超出安全整数');
  }
  return total;
}

function readBudget(value: unknown, label: string, max: number | null): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${label} 无效`);
  if (max !== null && (value as number) > max) throw new Error(`${label} 超出一次窗口`);
  return value as number;
}

function readMisses(value: unknown, id: string): Array<{ fruitId: string; qty: number }> {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 3) throw new Error(`${id} 落空记录无效`);
  return value.map((row, index) => {
    if (!isObject(row) || typeof row.fruitId !== 'string' || !Number.isSafeInteger(row.qty) || (row.qty as number) <= 0) {
      throw new Error(`${id} 落空记录第 ${index + 1} 条无效`);
    }
    return { fruitId: row.fruitId, qty: row.qty as number };
  });
}

function normalizeImportedCommunity(community: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(community.members)) throw new Error('v16 members 无效');
  const members: Record<string, unknown> = {};
  for (const [id, member] of Object.entries(community.members)) {
    if (!isObject(member)) throw new Error(`v16 成员 ${id} 无效`);
    members[id] = { ...member, misses: readMisses(member.misses, id) };
  }
  return {
    ...community,
    reservationBudget: readBudget(community.reservationBudget, 'reservationBudget', null),
    ordinaryBudget: readBudget(community.ordinaryBudget, 'ordinaryBudget', 1),
    members,
  };
}

export const MIGRATIONS: MigrationTable = {
  // v18 补阶段随机日任务快照、配装产出余额，以及日切后仍可领的新日任务。不重抽、不补发、不改初心和维修计数。
  // 当天已经打开的旧固定日任务留到日切。完成未领的在日切时收成待领权益，迁移当时不预写，避免和当天旧领奖各付一次。
  // 字段已在则保留。缺了才补。类型不对就拒绝整份。
  17: (raw) => {
    if (!isObject(raw) || !isObject(raw.tasks) || !isObject(raw.growth)) throw new Error('v17 tasks／growth 缺失或无效');
    const tasks = { ...raw.tasks };
    const growth = { ...raw.growth };
    if (!Object.hasOwn(tasks, 'dailies')) {
      const migrated = migrateDailyFields(tasks as never);
      tasks.dailies = migrated.dailies;
      tasks.legacyDailyPending = migrated.legacyDailyPending;
      tasks.legacyDailyClaimed = migrated.legacyDailyClaimed;
    } else if (!isObject(tasks.dailies)) throw new Error('v17 dailies 无效');
    if (!Object.hasOwn(growth, 'equippedFruit')) growth.equippedFruit = {};
    else if (!isObject(growth.equippedFruit)) throw new Error('v17 equippedFruit 无效');
    for (const key of ['paidOrderCount', 'existingBuyerPurchases', 'equippedSaleMinor', 'surplusSoldQty', 'nonTeachingSpins']) {
      if (!Object.hasOwn(growth, key)) growth[key] = 0;
      else if (!Number.isSafeInteger(growth[key]) || (growth[key] as number) < 0) throw new Error(`v17 ${key} 无效`);
    }
    if (!Object.hasOwn(tasks, 'carriedDailies')) tasks.carriedDailies = [];
    else if (!Array.isArray(tasks.carriedDailies)) throw new Error('v17 carriedDailies 无效');
    if (!Object.hasOwn(tasks, 'carriedClaimed')) tasks.carriedClaimed = [];
    else if (!Array.isArray(tasks.carriedClaimed)) throw new Error('v17 carriedClaimed 无效');
    return { ...raw, schemaVersion: 18, tasks, growth };
  },
  // v19 补「完成提示已展示」记录。旧档一律写成空数组：已经永久达成 R4 的会补弹一次。
  // 不发奖，不改领奖记录，也不按当前资产补数字。类型不是数组就拒绝整份。
  18: (raw) => {
    if (!isObject(raw) || !isObject(raw.growth)) throw new Error('v18 growth 缺失或无效');
    if (Object.hasOwn(raw.growth, 'stageNoticesSeen') && !Array.isArray(raw.growth.stageNoticesSeen)) {
      throw new Error('v18 stageNoticesSeen 无效');
    }
    return { ...raw, schemaVersion: 19, growth: { ...raw.growth, stageNoticesSeen: [] } };
  },
  // v17 补社群成员、购买机会、落空记录和报价预算。旧订单、保证金、承诺和领奖原样。
  // 并发报价标成旧单，不追罚，不造普通成员。字段缺失才补默认值；类型不对就拒绝整份存档。
  16: (raw) => {
    if (!isObject(raw)) throw new Error('v16 状态无效');
    if (Object.hasOwn(raw, 'community') && !isObject(raw.community)) throw new Error('v16 不应已有 community');
    const community = isObject(raw.community) ? raw.community : communityFromV16(raw);
    return { ...raw, schemaVersion: 17, community };
  },
  // v16 补整机等级、规则档和付费水果累计。旧局补经典快照，不重抽、不补发。
  // 累计取 v15 growth.samples 里仍留着的 kind:sell 的 valueMinor 之和，作为已知记录的下限。
  // 窗口外已裁掉的卖果不补，也不从余额、订单或其他字段倒推。没有 sell 条目时从 0 起算。字段已在则保留。
  15: (raw) => {
    if (!isObject(raw) || !isObject(raw.machine) || !isObject(raw.growth)) throw new Error('v15 machine／growth 缺失或无效');
    const machine = { ...raw.machine };
    if (!Object.hasOwn(machine, 'level')) machine.level = 1;
    if (!Object.hasOwn(machine, 'ruleProfile')) machine.ruleProfile = 'classic';
    if (!Object.hasOwn(machine, 'upgradeTxnId')) machine.upgradeTxnId = null;
    if ('pendingSpin' in machine) machine.pendingSpin = legacySpin(machine.pendingSpin, 'pendingSpin');
    if ('lastSpin' in machine) machine.lastSpin = legacySpin(machine.lastSpin, 'lastSpin');
    const growth = { ...raw.growth };
    if (!Object.hasOwn(growth, 'paidFruitBaseMinor')) growth.paidFruitBaseMinor = provedSalesMinor(growth);
    return { ...raw, schemaVersion: 16, machine, growth };
  },
  // v15 补成长事实。不补行动、不发钱、不按余额造产销窗口。旧长期任务资格留给 legacyLifetime。
  14: (raw) => {
    if (!isObject(raw)) throw new Error('v14 状态无效');
    // 真实 v14 没有 growth。测试夹具若从新状态降版本，字段已在则保留，不覆盖成另一份迁移结果。
    if (Object.hasOwn(raw, 'growth')) return { ...raw, schemaVersion: 15 };
    const growth = migrateGrowth({ ...raw, schemaVersion: 14 } as never);
    return { ...raw, schemaVersion: 15, growth };
  },
  // v14 records the retained-hidden-public pool semantics; order data is untouched.
  13: (raw) => {
    if (!isObject(raw)) throw new Error('v13 状态无效');
    // Policy cleanup happens in decodeEnvelope AFTER old-shape/config invariants.
    return { ...raw, schemaVersion: 14 };
  },
  12: (raw) => {
    if (!isObject(raw)) throw new Error('v12 状态无效');
    return { ...raw, schemaVersion: 13, tasks: Object.hasOwn(raw, 'tasks') ? raw.tasks : migrateTasks(raw) };
  },
  11: (raw) => {
    if (!isObject(raw) || !isObject(raw.machine) || !isObject(raw.flags)) throw new Error('v11 machine／flags 缺失或无效');
    const bets = isObject(raw.machine.bets) ? raw.machine.bets : {};
    const symbols: Record<string, { small: number; big: number }> = {};
    for (const id of Object.keys(bets)) symbols[id] = { small: 0, big: 0 };
    const spin = (value: unknown, label: string): unknown => {
      if (value === null || value === undefined) return value;
      if (!isObject(value)) throw new Error(`v11 ${label} 无效`);
      // 测试夹具可能由当前状态降版本得到，已带 luck 时保留；真实 v11 档缺省补 null。
      return Object.hasOwn(value, 'luck') ? value : { ...value, luck: null };
    };
    return {
      ...raw,
      schemaVersion: 12,
      machine: {
        ...raw.machine,
        pendingSpin: spin(raw.machine.pendingSpin, 'pendingSpin'),
        lastSpin: spin(raw.machine.lastSpin, 'lastSpin'),
        awardCounts: Object.hasOwn(raw.machine, 'awardCounts') ? raw.machine.awardCounts : { symbols, luck: 0 },
      },
      flags: { ...raw.flags, luckRuleMigration: Object.hasOwn(raw.flags, 'luckRuleMigration') ? raw.flags.luckRuleMigration : null },
    };
  },
  10: (raw) => {
    if (!isObject(raw) || !isObject(raw.flags)) throw new Error('v10 flags 缺失或无效');
    // v10 不可能已有积分规则迁移记录；已有说明存档被改写，拒绝而不是覆盖。
    if (Object.hasOwn(raw.flags, 'pointRuleMigration')) throw new Error('v10 不应已有 pointRuleMigration');
    return { ...raw, schemaVersion: 11, flags: { ...raw.flags, pointRuleMigration: null } };
  },
  9: (raw) => {
    if (!isObject(raw) || !isObject(raw.machine)) throw new Error('v9 machine 缺失或无效');
    // v9 不可能已有 pointGrant；已有该字段说明存档被改写，拒绝而不是覆盖（与 v7→v8 同口径）。
    const present = (o: Record<string, unknown>, k: string): boolean => Object.hasOwn(o, k);
    const spin = (value: unknown, label: string): unknown => {
      if (value === null || value === undefined) return value;
      if (!isObject(value)) throw new Error(`v9 ${label} 无效`);
      if (present(value, 'pointGrant')) throw new Error(`v9 ${label} 不应已有 pointGrant`);
      return { ...value, pointGrant: 0 };
    };
    return {
      ...raw,
      schemaVersion: 10,
      machine: { ...raw.machine, pendingSpin: spin(raw.machine.pendingSpin, 'pendingSpin'), lastSpin: spin(raw.machine.lastSpin, 'lastSpin') },
    };
  },
  8: (raw) => {
    if (!isObject(raw) || typeof raw.configId !== 'string' || !Number.isSafeInteger(raw.seq)) throw new Error('v8 修理机器迁移前态无效');
    if (Object.hasOwn(raw, 'firstRepair')) throw new Error('v8 不应已有 firstRepair');
    return { ...raw, schemaVersion: 9, firstRepair: { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: raw.configId, atSeq: raw.seq } };
  },
  1: (raw) => {
    if (!isObject(raw) || !isObject(raw.flags)) throw new Error('v1 flags 缺失或无效');
    const slots = isObject(raw.machine) && isObject(raw.machine.slots) ? raw.machine.slots : {};
    return {
      ...raw,
      schemaVersion: 2,
      flags: { ...raw.flags, dailyIncomeDate: null, tutorialItemId: null, firstUpgradeCompleted: Object.values(slots).some((id) => typeof id === 'string') },
    };
  },
  2: (raw) => {
    if (!isObject(raw) || !isObject(raw.orders) || !isObject(raw.orders.byId)) throw new Error('v2 orders 缺失或无效');
    if (!isObject(raw.counters)) throw new Error('v2 counters 缺失或无效');
    const byId: Record<string, unknown> = {};
    for (const [id, order] of Object.entries(raw.orders.byId)) {
      if (!isObject(order)) throw new Error(`v2 订单 ${id} 缺失或无效`);
      // 旧合同保持需求、金额与终态；来源一律视为公开，不随机重新归属。
      byId[id] = { ...order, sourceKind: 'public', customerId: null };
    }
    return {
      ...raw,
      schemaVersion: 3,
      orders: { ...raw.orders, byId },
      customers: { byId: {}, visits: {}, activeVisitId: null },
      counters: { ...raw.counters, customer: 0, visit: 0 },
    };
  },
  3: (raw) => {
    if (!isObject(raw) || !isObject(raw.customers)) throw new Error('v3 customers 缺失或无效');
    if (!isObject(raw.customers.byId) || !isObject(raw.customers.visits)) throw new Error('v3 客户板缺失或无效');
    if (!isObject(raw.timers)) throw new Error('v3 timers 缺失或无效');
    if (!isRngState(raw.rng)) throw new Error('v3 rng 缺失或无效');
    if (!Object.hasOwn(raw.customers, 'activeVisitId')) throw new Error('v3 activeVisitId 缺失');
    const activeVisitId = raw.customers.activeVisitId;
    if (activeVisitId !== null && typeof activeVisitId !== 'string') throw new Error('v3 activeVisitId 无效');
    const rawById = raw.customers.byId as Record<string, unknown>;
    const rawVisits = raw.customers.visits as Record<string, unknown>;
    const waiting: string[] = [];
    const byId: Record<string, unknown> = {};
    for (const [id, customer] of Object.entries(rawById)) {
      if (!isObject(customer)) throw new Error(`v3 客户 ${id} 缺失或无效`);
      // 旧档没有候选身份，不追认到 8 位候选；保持记录但不参与来访调度。
      byId[id] = { ...customer, name: '街坊', candidateKey: null, cooldownUntilMs: 0 };
    }
    const visits: Record<string, unknown> = {};
    for (const [id, visit] of Object.entries(rawVisits)) {
      if (!isObject(visit)) throw new Error(`v3 来访 ${id} 缺失或无效`);
      if (visit.id !== id) throw new Error(`v3 来访 ${id} 的 id 与键不一致`);
      if (typeof visit.customerId !== 'string' || !Object.hasOwn(rawById, visit.customerId)) {
        throw new Error(`v3 来访 ${id} 引用了不存在的客户`);
      }
      if (visit.status === 'waiting') {
        // 迁移会把这些旧字段改写为 dismissed；改写前必须确认旧档本身可解释。
        if (typeof visit.remainingMs !== 'number' || !Number.isSafeInteger(visit.remainingMs) || visit.remainingMs < 0) {
          throw new Error(`v3 待接待来访 ${id} 的 remainingMs 无效`);
        }
        if (visit.endReason !== null) throw new Error(`v3 待接待来访 ${id} 不应有 endReason`);
        if (visit.interaction !== null) throw new Error(`v3 待接待来访 ${id} 不应有 interaction`);
        waiting.push(id);
        visits[id] = { ...visit, status: 'ended', remainingMs: null, endReason: 'dismissed' };
      } else if (visit.status === 'ended') {
        if (visit.remainingMs !== null) throw new Error(`v3 已结束来访 ${id} 不应保留 remainingMs`);
        if (visit.endReason !== 'converted' && visit.endReason !== 'declined' && visit.endReason !== 'dismissed' && visit.endReason !== 'expired') {
          throw new Error(`v3 已结束来访 ${id} 的 endReason 无效`);
        }
        visits[id] = visit;
      } else {
        throw new Error(`v3 来访 ${id} 的 status 无效`);
      }
    }
    if (waiting.length > 1) throw new Error('v3 同时存在多个待接待来访');
    if (activeVisitId === null) {
      if (waiting.length > 0) throw new Error('v3 activeVisitId 为空但存在待接待来访');
    } else {
      const active = rawVisits[activeVisitId];
      if (!isObject(active) || active.status !== 'waiting') throw new Error('v3 activeVisitId 未指向待接待来访');
      if (waiting.length !== 1 || waiting[0] !== activeVisitId) throw new Error('v3 activeVisitId 与唯一待接待来访不一致');
    }
    return {
      ...raw,
      schemaVersion: 4,
      customers: {
        ...raw.customers,
        started: false,
        rng: { visitor: deriveRng(raw.rng, VISITOR_RNG_LABEL) },
        nextVisitAtMs: 0,
        byId,
        visits,
        activeVisitId: null,
      },
      timers: { ...raw.timers, visitElapsedMs: 0 },
    };
  },
  4: (raw) => {
    if (!isObject(raw) || !isObject(raw.customers)) throw new Error('v4 customers 缺失或无效');
    if (!isObject(raw.customers.rng)) throw new Error('v4 customers.rng 缺失或无效');
    if (!isRngState(raw.customers.rng.visitor)) throw new Error('v4 customers.rng.visitor 缺失或无效');
    if (!isRngState(raw.rng)) throw new Error('v4 rng 缺失或无效');
    // 只补 conversion；visitor 与主 RNG 原样保留，不重抽已发生的调度或转化。
    return {
      ...raw,
      schemaVersion: 5,
      customers: {
        ...raw.customers,
        rng: { ...raw.customers.rng, conversion: deriveRng(raw.rng, CONVERSION_RNG_LABEL) },
      },
    };
  },
  5: (raw) => {
    if (!isObject(raw) || !isObject(raw.flags)) throw new Error('v5 flags 缺失或无效');
    // v5 不可能带有迁移记录；已有非空记录说明存档被改写，拒绝而不是覆盖。
    if (Object.hasOwn(raw.flags, 'fruitRuleMigration') && raw.flags.fruitRuleMigration !== null) throw new Error('v5 不应已有 fruitRuleMigration');
    // 只补空记录；四果规则迁移依赖配置，由 envelope 在结构迁移后按旧／新配置执行。
    return { ...raw, schemaVersion: 6, flags: { ...raw.flags, fruitRuleMigration: null } };
  },
  6: (raw) => {
    if (!isObject(raw) || !isObject(raw.flags)) throw new Error('v6 flags 缺失或无效');
    // v6 不可能带有收购状态或目录迁移记录；已有非空值说明存档被改写，拒绝而不是覆盖。
    if (Object.hasOwn(raw, 'shop') && raw.shop !== null) throw new Error('v6 不应已有 shop');
    if (Object.hasOwn(raw.flags, 'catalogMigration') && raw.flags.catalogMigration !== null) throw new Error('v6 不应已有 catalogMigration');
    return { ...raw, schemaVersion: 7, shop: null, flags: { ...raw.flags, catalogMigration: null } };
  },
  7: (raw) => {
    if (!isObject(raw) || !isObject(raw.flags)) throw new Error('v7 flags 缺失或无效');
    if (!isObject(raw.machine)) throw new Error('v7 machine 缺失或无效');
    if (!isObject(raw.inventory) || !isObject(raw.inventory.items)) throw new Error('v7 inventory.items 缺失或无效');
    // v7 不可能带有机台账、路径或机台迁移记录；已有非空值说明存档被改写，拒绝而不是覆盖（与 v6→v7 同口径）。
    const present = (o: Record<string, unknown>, k: string): boolean => Object.hasOwn(o, k) && o[k] !== null;
    if (present(raw.machine, 'credit')) throw new Error('v7 不应已有 machine.credit');
    if (present(raw.flags, 'machineMigration')) throw new Error('v7 不应已有 machineMigration');
    const items: Record<string, unknown> = {};
    for (const [id, item] of Object.entries(raw.inventory.items)) {
      if (!isObject(item)) throw new Error(`v7 物品 ${id} 缺失或无效`);
      if (present(item, 'upgrade')) throw new Error(`v7 物品 ${id} 不应已有 upgrade`);
      items[id] = { ...item, upgrade: null };
    }
    const spin = (value: unknown, label: string): unknown => {
      if (value === null || value === undefined) return value;
      if (!isObject(value)) throw new Error(`v7 ${label} 无效`);
      if (present(value, 'credit')) throw new Error(`v7 ${label} 不应已有 credit`);
      return { ...value, credit: null };
    };
    return {
      ...raw,
      schemaVersion: 8,
      inventory: { ...raw.inventory, items },
      machine: { ...raw.machine, pendingSpin: spin(raw.machine.pendingSpin, 'pendingSpin'), lastSpin: spin(raw.machine.lastSpin, 'lastSpin'), credit: null },
      flags: { ...raw.flags, machineMigration: null },
    };
  },
};

export const CURRENT_SCHEMA_VERSION = SCHEMA_VERSION;

export type MigrationResult = { ok: true; value: unknown; steps: number } | { ok: false; detail: string };

export function migratePayload(raw: unknown, from: number, to: number, table: MigrationTable = MIGRATIONS): MigrationResult {
  if (!Number.isSafeInteger(from) || from < 1) return { ok: false, detail: `schemaVersion ${String(from)} 无效` };
  if (from > to) return { ok: false, detail: `schemaVersion ${from} 高于当前 ${to}` };
  let value: unknown = structuredClone(raw);
  for (let v = from; v < to; v++) {
    const step = table[v];
    if (step === undefined) return { ok: false, detail: `缺少 v${v}→v${v + 1} 迁移` };
    try {
      if (v === 16 && from === 16 && isObject(value) && Object.hasOwn(value, 'community')) {
        throw new Error('v16 不应已有 community');
      }
      value = step(value);
    } catch (e) {
      return { ok: false, detail: `v${v}→v${v + 1} 迁移失败：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  return { ok: true, value, steps: to - from };
}
