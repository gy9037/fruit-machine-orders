// 不变量检查：返回违反项列表，空数组表示通过（docs/plan/06-tech.md §9.2；01-system §10.1）。
// 属性测试与运行时检查共用。传入 config 时追加配置引用检查（水果、图案、槽、物品定义、上限）。

import type { GameConfig } from './config';
import { isReducedRatio } from './credit';
import { isCalendarDate } from './daily-income';
import { checkFirstRepair } from './first-repair-invariants';
import { REPAIR_BOX_ID } from './first-repair';
import { LEGACY_MIXED_RULE_VERSION, MIXED_RULE_VERSION } from './machine-rules';
import { isSafeNonNegative } from './math';
import { isRngState } from './rng';
import { pathRule } from './upgrade-rules';
import { LEDGER_CAP, ORDER_HISTORY_CAP, PROCESSED_COMMANDS_CAP, TERMINAL_ORDER_STATUSES } from './types';
import type { GameState, OrderStatus, PendingSpin } from './types';

/** 稳定 ID 序号：prefix_ + 至少 6 位补零；返回序号或 null。 */
function stableSerial(id: string, prefix: 'or' | 'cu' | 'vs'): number | null {
  const m = new RegExp(`^${prefix}_(\\d+)$`).exec(id);
  if (m === null) return null;
  const digits = m[1]!;
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  if (digits !== String(n).padStart(6, '0')) return null;
  return n;
}

import { communityErrors } from './community';
import { dailySnapshotErrors } from './growth-dailies';
import { growthErrors } from './growth';
import { taskErrors } from './tasks';

export function checkInvariants(state: GameState, config?: GameConfig): string[] {
  const v: string[] = [...taskErrors(state.tasks), ...dailySnapshotErrors(state, config), ...growthErrors(state), ...communityErrors(state, config)];
  const nonNeg = (path: string, n: unknown): void => {
    if (!isSafeNonNegative(n)) v.push(`${path} 必须是非负安全整数`);
  };

  // 顶层与 RNG
  for (const key of ['schemaVersion', 'seq', 'lastCommandSeq', 'ledgerOpeningCash'] as const) nonNeg(key, state[key]);
  if (!isRngState(state.rng)) v.push('rng 状态无效');
  for (const [k, n] of Object.entries(state.counters)) nonNeg(`counters.${k}`, n);
  for (const [k, n] of Object.entries(state.stats)) nonNeg(`stats.${k}`, n);
  for (const [k, n] of Object.entries(state.timers)) nonNeg(`timers.${k}`, n);
  if (state.flags.dailyIncomeDate !== null && !isCalendarDate(state.flags.dailyIncomeDate)) v.push('flags.dailyIncomeDate 日期无效');

  checkWallet(state, config, v, nonNeg);
  checkInventory(state, config, v, nonNeg);
  checkMachine(state, config, v, nonNeg);
  checkOrders(state, config, v, nonNeg);
  checkCustomers(state, config, v, nonNeg);
  checkBox(state, config, v, nonNeg);
  checkShop(state, config, v, nonNeg);
  checkFruitMigration(state, v, nonNeg);
  checkCatalogMigration(state, v, nonNeg);
  checkMachineMigration(state, v, nonNeg);
  checkPointMigration(state, config, v, nonNeg);
  checkLuckMigration(state, v, nonNeg);
  checkLedger(state, v);
  checkProcessed(state, v);
  v.push(...checkFirstRepair(state, config));

  if (!isJsonRoundTrip(state)) v.push('GameState 不能无损 JSON 往返');
  return v;
}

/** 相邻两个已提交状态之间的单调性：sessionId 不变，seq／lastCommandSeq 不回退。 */
export function checkTransition(prev: GameState, next: GameState): string[] {
  const v: string[] = [];
  if (next.sessionId !== prev.sessionId) v.push('sessionId 在提交之间发生变化');
  if (next.seq < prev.seq) v.push(`seq 回退：${prev.seq} → ${next.seq}`);
  if (next.lastCommandSeq < prev.lastCommandSeq) {
    v.push(`lastCommandSeq 回退：${prev.lastCommandSeq} → ${next.lastCommandSeq}`);
  }
  return v;
}

type NonNeg = (path: string, n: unknown) => void;

function checkWallet(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const { wallet } = state;
  for (const key of ['cash', 'frozen', 'recoveryOutstanding'] as const) nonNeg(`wallet.${key}`, wallet[key]);
  if (wallet.frozen > wallet.cash) v.push('wallet.frozen 不得超过 wallet.cash');
  // R4 已选 A 简单校准：无欠款台账。
  if (wallet.recoveryOutstanding !== 0) v.push('wallet.recoveryOutstanding 在 A 模式下必须为 0');
  if (config && state.timers.recoveryCooldownMs > config.recovery.cooldownMs) v.push('timers.recoveryCooldownMs 超过配置冷却');
  const frozenSum = state.orders.active.reduce((a, id) => a + (state.orders.byId[id]?.frozenAmount ?? 0), 0);
  if (frozenSum !== wallet.frozen) v.push(`wallet.frozen=${wallet.frozen} 与履约中订单冻结之和 ${frozenSum} 不一致`);
}

function checkInventory(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const { fruits, remainders, items } = state.inventory;
  const priceById = config ? new Map(config.fruits.map((f) => [f.id, f.priceMinor])) : null;
  for (const [fruit, qty] of Object.entries(fruits)) {
    nonNeg(`inventory.fruits.${fruit}`, qty);
    if (priceById && !priceById.has(fruit)) v.push(`inventory.fruits.${fruit} 不是配置中的水果`);
  }
  for (const [fruit, rem] of Object.entries(remainders)) {
    nonNeg(`inventory.remainders.${fruit}`, rem);
    if (priceById) {
      const price = priceById.get(fruit);
      if (price === undefined) v.push(`inventory.remainders.${fruit} 不是配置中的水果`);
      else if (rem >= price) v.push(`inventory.remainders.${fruit}=${rem} 必须小于单价 ${price}`);
    }
  }

  const defById = config ? new Map(config.items.map((d) => [d.id, d])) : null;
  for (const [key, item] of Object.entries(items)) {
    const path = `inventory.items.${key}`;
    if (item.id !== key) v.push(`${path} 的 id 与键不一致`);
    if (defById) {
      const def = defById.get(item.defId);
      if (def === undefined) v.push(`${path} 引用了不存在的物品定义 ${item.defId}`);
      else if (def.kind !== item.kind || def.qualityId !== item.quality) v.push(`${path} 的种类／品质与定义不一致`);
    }
    if (item.location === 'installed') {
      if (item.kind !== 'component') v.push(`${path} 不是组件却已安装`);
      if (item.slot === null || state.machine.slots[item.slot] !== item.id) v.push(`${path} 已安装但没有被对应槽引用`);
    } else if (item.slot !== null) {
      v.push(`${path} 未安装但带有槽位 ${item.slot}`);
    }
    if (item.location === 'box' && !state.boxes?.entries.some((e) => e.itemId === item.id)) {
      v.push(`${path} 位于箱内但不在当前搜箱会话中`);
    }
    // 实例 ID 与箱 ID 由计数器单调生成，不复用。
    const serial = /^it_(\d+)$/.exec(key);
    if (serial !== null && Number(serial[1]) > state.counters.item) v.push(`${path} 的序号超过 counters.item`);
    const boxSerial = item.source.kind === 'box' ? /^bx_(\d+)$/.exec(item.source.boxId) : null;
    if (boxSerial !== null && Number(boxSerial[1]) > state.counters.box) v.push(`${path} 的来源箱序号超过 counters.box`);
    // 路径／等级（#120）：升级模式下组件必有且指向本体一致的已知路径与等级；其余物品与旧配置为 null。
    const up = item.upgrade;
    if (up === undefined) {
      v.push(`${path}.upgrade 缺失`);
      continue;
    }
    if (up !== null) {
      if (typeof up.pathId !== 'string' || !isSafeNonNegative(up.level) || up.level < 1) v.push(`${path}.upgrade 路径或等级无效`);
      if (item.kind !== 'component') v.push(`${path}.upgrade 只有组件可以有路径`);
    }
    if (config) {
      if (config.upgrades === null) {
        if (up !== null) v.push(`${path}.upgrade 旧配置下不应有路径`);
      } else if (item.kind === 'component') {
        const rule = up === null ? null : pathRule(config, up.pathId);
        if (up === null) v.push(`${path}.upgrade 升级模式下组件必须有路径与等级`);
        else if (rule === null) v.push(`${path}.upgrade 引用了不存在的路径 ${up.pathId}`);
        else {
          if (rule.itemDefId !== item.defId) v.push(`${path}.upgrade 路径 ${up.pathId} 不属于 ${item.defId}`);
          if (!rule.levels.some((l) => l.level === up.level)) v.push(`${path}.upgrade 路径 ${up.pathId} 没有等级 ${up.level}`);
        }
      }
    }
  }
}

function checkMachine(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const { machine } = state;
  for (const [symbol, bet] of Object.entries(machine.bets)) {
    nonNeg(`machine.bets.${symbol}`, bet);
    if (config) {
      if (!config.machine.symbols.some((s) => s.id === symbol)) v.push(`machine.bets.${symbol} 不是配置中的图案`);
      if (bet > config.machine.bet.max) v.push(`machine.bets.${symbol} 超过单项上限`);
    }
  }

  // 累计中奖次数：只含配置图案；未知图案、负数或不安全整数都拒绝。
  const counts = machine.awardCounts;
  if (counts === undefined || counts === null) {
    v.push('machine.awardCounts 缺失');
  } else {
    if (!isSafeNonNegative(counts.luck)) v.push('machine.awardCounts.luck 必须是非负安全整数');
    if (config) {
      for (const s of config.machine.symbols) {
        const row = counts.symbols[s.id];
        if (row === undefined) v.push(`machine.awardCounts.symbols.${s.id} 缺失`);
        else {
          nonNeg(`machine.awardCounts.symbols.${s.id}.small`, row.small);
          nonNeg(`machine.awardCounts.symbols.${s.id}.big`, row.big);
        }
      }
      for (const id of Object.keys(counts.symbols)) {
        if (!config.machine.symbols.some((s) => s.id === id)) v.push(`machine.awardCounts.symbols.${id} 不是配置中的图案`);
      }
      if (counts.luck > state.stats.spins) v.push('machine.awardCounts.luck 不得超过已开奖局数');
    }
  }

  // 机台分账（#120）：升级模式必有约分的非负安全整数余额，旧配置为 null。
  if (machine.level !== 1 && machine.level !== 2) v.push('machine.level 只能是 1 或 2');
  if (machine.ruleProfile !== 'classic' && machine.ruleProfile !== 'mixed') v.push('machine.ruleProfile 无效');
  if (machine.ruleProfile === 'mixed' && machine.level < 2) v.push('未升到二级不能使用混合规则档');
  if (machine.level === 1 && machine.upgradeTxnId !== null) v.push('一级整机不能留下升级事务');
  if (machine.level === 2 && (typeof machine.upgradeTxnId !== 'string' || machine.upgradeTxnId.length === 0)) v.push('二级整机缺少升级事务');
  if (machine.credit !== null && !isReducedRatio(machine.credit.value)) v.push('machine.credit.value 必须是约分的非负安全整数分数');
  if (config && (config.upgrades === null) !== (machine.credit === null)) {
    v.push(config.upgrades === null ? 'machine.credit 旧配置下不应有机台账' : 'machine.credit 升级模式缺少机台账');
  }

  if (config) {
    const expected = [...config.components.slots].sort();
    const actual = Object.keys(machine.slots).sort();
    if (expected.join(',') !== actual.join(',')) v.push(`machine.slots 与配置槽位 ${expected.join('/')} 不一致`);
  }
  const seenItems = new Set<string>();
  const seenDefs = new Set<string>();
  const seenFamilies = new Set<string>();
  for (const [slot, itemId] of Object.entries(machine.slots)) {
    if (itemId === null) continue;
    if (seenItems.has(itemId)) v.push(`machine.slots 多个槽引用同一实例 ${itemId}`);
    seenItems.add(itemId);
    const item = state.inventory.items[itemId];
    if (item === undefined) {
      v.push(`machine.slots.${slot} 引用了不存在的实例 ${itemId}`);
      continue;
    }
    if (item.location !== 'installed' || item.slot !== slot) v.push(`machine.slots.${slot} 与实例 ${itemId} 位置不一致`);
    if (config?.components.stacking !== 'stack') {
      if (seenDefs.has(item.defId)) v.push(`machine.slots 同一组件定义 ${item.defId} 装了多件`);
      seenDefs.add(item.defId);
    }
    const family = config && item.upgrade !== null ? pathRule(config, item.upgrade.pathId)?.familyId : undefined;
    if (family !== undefined) {
      if (seenFamilies.has(family)) v.push(`machine.slots 同一互斥族 ${family} 装了多件`);
      seenFamilies.add(family);
    }
  }

  const pending = machine.pendingSpin;
  if (pending !== null) {
    if (state.boxes !== null) v.push('pendingSpin 与搜箱会话不能同时存在');
    checkSpin('machine.pendingSpin', pending, config, v, nonNeg);
    for (const id of pending.componentSnapshot) {
      const item = state.inventory.items[id];
      if (item === undefined || item.kind !== 'component' || item.location !== 'installed' || item.slot === null || state.machine.slots[item.slot] !== id) {
        v.push(`machine.pendingSpin.componentSnapshot ${id} 不是已合法安装的插件`);
      }
    }
    // 迁移前已定的待开奖保留原配置快照完成（四果 #103、目录 #115），其余必须与存档配置一致。
    // 目录迁移来源还须是当前配置声明可迁入的配置；记录本身由 checkCatalogMigration 校验指向当前配置。
    // 机台迁移（#120）同理：迁移前钱包扣款的待开奖按原快照完成，不再扣机台。
    const declared = (from: string | undefined): boolean => from !== undefined && pending.configId === from && (config === undefined || config.migratesFrom.includes(from));
    const fromCatalog = declared(state.flags.catalogMigration?.fromConfigId);
    const fromMachine = declared(state.flags.machineMigration?.fromConfigId);
    // #141 R5B：m1-economy-4 的待开奖保留原快照完成（特殊符号按当时果篮结果），由积分规则迁移记录声明。
    const fromPoint = declared(state.flags.pointRuleMigration?.fromConfigId);
    const fromLuck = declared(state.flags.luckRuleMigration?.fromConfigId);
    if (pending.configId !== state.configId && pending.configId !== state.flags.fruitRuleMigration?.fromConfigId && !fromCatalog && !fromMachine && !fromPoint && !fromLuck) {
      v.push('machine.pendingSpin.configId 与存档配置不一致');
    }
  }
  if (machine.lastSpin !== null) {
    checkSpin('machine.lastSpin', machine.lastSpin, config, v, nonNeg);
    if (machine.lastSpin.completedSeq > state.seq) v.push('machine.lastSpin.completedSeq 超过 seq');
    if (pending !== null && pending.spinId === machine.lastSpin.spinId) v.push('pendingSpin 与 lastSpin 是同一局');
  }
}

/**
 * 开奖快照自洽：钱包扣注局费用为正；机台分开奖（#120）钱包费用为 0、扣分 = 押分合计且每分成本为正分数；
 * 每种水果 枚数×单价 + 新尾数 = 铸造前价值，且新尾数 < 单价（经济 §2.3）。
 */
function checkSpin(path: string, spin: PendingSpin, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  nonNeg(`${path}.cost`, spin.cost);
  if (spin.credit === undefined) v.push(`${path}.credit 缺失`);
  else if (spin.credit === null) {
    if (spin.cost === 0) v.push(`${path}.cost 必须为正`);
  } else {
    if (spin.cost !== 0) v.push(`${path}.cost 机台分开奖不应从钱包扣款`);
    const units = Object.values(spin.betSnapshot).reduce((a, b) => a + b, 0);
    if (!isSafeNonNegative(spin.credit.bet) || spin.credit.bet === 0 || spin.credit.bet !== units) v.push(`${path}.credit.bet 必须等于押分合计`);
    if (!isReducedRatio(spin.credit.rate) || spin.credit.rate.num === 0) v.push(`${path}.credit.rate 必须是约分的正分数`);
  }
  if (config && spin.stops.some((i) => config.machine.cells[i] === undefined)) v.push(`${path}.stops 引用了不存在的格位`);
  // G-LUCK 快照：主停 + 送灯顺序、去重、灯数与结果必须自洽；旧局 luck=null 只允许单停。
  if (spin.luck === undefined) v.push(`${path}.luck 缺失`);
  else if (spin.luck === null) {
    if (spin.stops.length !== 1) v.push(`${path}.stops 无 LUCK 结果时只能有一个主停`);
  } else {
    const luck = spin.luck;
    if (luck.triggered !== true) v.push(`${path}.luck.triggered 主停 LUCK 必须为 true`);
    if (!Number.isSafeInteger(luck.giftCount) || luck.giftCount < 0 || luck.giftCount > 3) v.push(`${path}.luck.giftCount 必须在 0—3`);
    if (luck.ateMain !== (luck.giftCount === 0)) v.push(`${path}.luck.ateMain 与赠送灯数不一致`);
    if (luck.lamps.length !== luck.giftCount) v.push(`${path}.luck.lamps 数量与 giftCount 不一致`);
    if (spin.stops.length !== 1 + luck.giftCount) v.push(`${path}.stops 数量与 LUCK 灯数不一致`);
    const trainPlay = luck.playId === 'train';
    if (!trainPlay && new Set(spin.stops).size !== spin.stops.length) v.push(`${path}.stops 同一局格位重复`);
    if (trainPlay && config) {
      const dupes = spin.stops.filter((cell, index) => spin.stops.indexOf(cell) !== index);
      if (dupes.some((cell) => config.machine.cells[cell]?.symbolId !== null)) v.push(`${path}.stops 火车路线重复了普通格`);
    } else if (trainPlay && new Set(spin.stops).size !== spin.stops.length && !config) {
      // 没有配置时无法辨认 LUCK 格，重复格留给有配置的检查。
    }
    if (config) {
      const main = config.machine.cells[spin.stops[0] ?? -1];
      if (main?.symbolId !== null) v.push(`${path}.stops[0] 不是 LUCK 格`);
      luck.lamps.forEach((lamp, i) => {
        if (lamp.cellIndex !== spin.stops[i + 1]) v.push(`${path}.luck.lamps[${i}] 与 stops 顺序不一致`);
        const cell = config.machine.cells[lamp.cellIndex];
        if (cell === undefined) {
          v.push(`${path}.luck.lamps[${i}] 引用了不存在的格位`);
          return;
        }
        if (lamp.result === 'eaten') {
          if (cell.symbolId !== null) v.push(`${path}.luck.lamps[${i}] 被吃灯必须落在 LUCK`);
        } else {
          if (cell.symbolId === null) v.push(`${path}.luck.lamps[${i}] 非被吃灯不能落在 LUCK`);
          const bet = cell.symbolId === null ? 0 : (spin.betSnapshot[cell.symbolId] ?? 0);
          if (lamp.result === 'empty' && bet !== 0) v.push(`${path}.luck.lamps[${i}] 空灯必须是未押图案`);
          if (lamp.result === 'payout' && bet === 0) v.push(`${path}.luck.lamps[${i}] 中奖灯必须已押`);
        }
      });
    }
    // LUCK 与普通格各自一条路径：主停 + 送灯中的 LUCK 不产生 BasePayout。
    if (config) {
      const symbolStops = spin.stops.filter((i) => config.machine.cells[i]?.symbolId !== null);
      if (symbolStops.length !== spin.base.length || symbolStops.some((i, k) => spin.base[k]?.cellIndex !== i)) {
        v.push(`${path}.base 与 stops 的普通格不一致`);
      }
    }
  }
  const rule = spin.rule;
  if (rule === undefined) v.push(`${path}.rule 缺失`);
  else {
    if (rule.profile !== 'classic' && rule.profile !== 'mixed') v.push(`${path}.rule.profile 无效`);
    if (rule.settlementId !== spin.spinId) v.push(`${path}.rule.settlementId 与 spinId 不一致`);
    if (rule.profile === 'mixed') {
      const legacy = rule.ruleVersion === LEGACY_MIXED_RULE_VERSION && rule.pilot === true;
      const official = rule.ruleVersion === MIXED_RULE_VERSION && rule.pilot === false;
      if (!legacy && !official) v.push(`${path}.rule 混合档必须是旧标识且 pilot 为 true，或正式标识且 pilot 为 false`);
    }
    if (rule.profile === 'classic' && rule.pilot !== false) v.push(`${path}.rule 经典档不能标成试跑`);
    if (config && rule.weightProfileId !== 'legacy' && rule.mainWeights.length !== config.machine.cells.length) v.push(`${path}.rule.mainWeights 长度与格数不一致`);
    if (rule.mainWeights.some((w) => !isSafeNonNegative(w))) v.push(`${path}.rule.mainWeights 必须是非负安全整数`);
    if ((rule.mainOutcome === 'luck') !== (spin.luck !== null)) v.push(`${path}.rule.mainOutcome 与 LUCK 结果不一致`);
    if (spin.luck?.playId === 'train') {
      const train = rule.train;
      if (train === null || train.route.length !== 3 || train.route[0] !== train.start) v.push(`${path}.rule.train 路线无效`);
      else if (train.route.some((cell, index) => cell !== (train.start + index) % (config?.machine.cells.length ?? train.route.length + train.start))) {
        if (config && train.route.some((cell, index) => cell !== (train.start + index) % config.machine.cells.length)) v.push(`${path}.rule.train 不是顺时针连续 3 格`);
      }
      if (train !== null && (spin.stops.slice(1).some((cell, index) => cell !== train.route[index]) || spin.luck.lamps.some((lamp, index) => lamp.cellIndex !== train.route[index]))) {
        v.push(`${path}.rule.train 与 stops／lamps 不一致`);
      }
    } else if (rule.train !== null) v.push(`${path}.rule.train 出现在非火车局`);
  }
  if (spin.weights !== null) {
    const { base, effective } = spin.weights;
    if (config && (base.length !== config.machine.cells.length || effective.length !== config.machine.cells.length)) {
      v.push(`${path}.weights 长度与格数不一致`);
    }
    if ([...base, ...effective].some((w) => !isSafeNonNegative(w))) v.push(`${path}.weights 必须是非负安全整数`);
  }
  for (const m of spin.modifiersApplied) {
    if (!spin.componentSnapshot.includes(m.itemId)) v.push(`${path}.modifiersApplied 引用了快照外的组件 ${m.itemId}`);
  }
  for (const b of spin.base) {
    if (b.rawScore !== b.bet * b.multiplier) v.push(`${path}.base 原得分 ≠ 押分 × 倍率`);
    if ((spin.betSnapshot[b.symbolId] ?? 0) !== b.bet) v.push(`${path}.base 押分与快照不一致`);
  }
  const fruits = new Set([...Object.keys(spin.valueAfterModifiers), ...Object.keys(spin.fruitGrant), ...Object.keys(spin.newRemainders)]);
  nonNeg(`${path}.pointGrant`, spin.pointGrant);
  if (spin.pointGrant > 0) {
    // G-LUCK 同一局可同时送出水果灯与积分灯；只有普通单格局仍要求“水果与积分分离”。
    if (fruits.size > 0 && spin.luck === null) v.push(`${path}.pointGrant 与水果奖励不能同时存在（上局水果与上局得分分离）`);
    if (spin.credit === null) v.push(`${path}.pointGrant 需要机台分账`);
  }
  // 与当前配置一致时，特殊符号中奖必须是积分局、四果中奖必须是水果局（旧配置快照按当时规则，不追改）。
  // 例外：m1-economy-4 原文没有积分符号，但 R5B 初版曾在未升版的 e4 下写过 pointGrant 局（未发布、仅工作树）；
  // 这类快照按“已发奖的旧局”接受，不重算、不补发。当前配置有积分符号时仍逐局核对。
  if (config && spin.configId === config.key && config.machine.pointSymbols.length > 0) {
    const pointHit = spin.base.some((b) => b.rawScore > 0 && config.machine.pointSymbols.includes(b.symbolId));
    if (pointHit !== (spin.pointGrant > 0)) v.push(`${path}.pointGrant 与命中图案的奖励方式不一致`);
  }
  for (const fruit of fruits) {
    const value = spin.valueAfterModifiers[fruit];
    const qty = spin.fruitGrant[fruit];
    const rem = spin.newRemainders[fruit];
    nonNeg(`${path}.fruitGrant.${fruit}`, qty);
    nonNeg(`${path}.newRemainders.${fruit}`, rem);
    nonNeg(`${path}.valueAfterModifiers.${fruit}`, value);
    const price = config?.fruits.find((f) => f.id === fruit)?.priceMinor;
    if (config && price === undefined) v.push(`${path} 引用了不存在的水果 ${fruit}`);
    if (price !== undefined && qty !== undefined && rem !== undefined && value !== undefined) {
      if (qty * price + rem !== value) v.push(`${path}.${fruit} 枚数×单价＋尾数 ≠ 铸造前价值`);
      if (rem >= price) v.push(`${path}.newRemainders.${fruit} 必须小于单价`);
    }
  }
}

const LIST_FOR_STATUS: Record<OrderStatus, 'offered' | 'active' | 'history'> = {
  offered: 'offered',
  active: 'active',
  delivered: 'history',
  expired: 'history',
  rejected: 'history',
  cancelled: 'history',
};

function checkOrders(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const { orders } = state;
  const placement = new Map<string, Array<'offered' | 'active' | 'history'>>();
  for (const list of ['offered', 'active', 'history'] as const) {
    for (const id of orders[list]) placement.set(id, [...(placement.get(id) ?? []), list]);
  }
  for (const [id, lists] of placement) {
    if (lists.length !== 1) v.push(`订单 ${id} 出现在多个列表或重复：${lists.join('/')}`);
    if (orders.byId[id] === undefined) v.push(`订单 ${id} 在列表中但不在 byId`);
  }
  for (const [key, order] of Object.entries(orders.byId)) {
    const path = `orders.byId.${key}`;
    if (order.id !== key) v.push(`${path} 的 id 与键不一致`);
    const lists = placement.get(key);
    if (lists === undefined) v.push(`${path} 不在任何列表中`);
    else if (lists[0] !== LIST_FOR_STATUS[order.status]) v.push(`${path} 状态 ${order.status} 与所在列表 ${lists[0]} 不一致`);
    for (const k of ['reward', 'penalty', 'durationMs', 'frozenAmount'] as const) nonNeg(`${path}.${k}`, order[k]);
    if (config && !config.orders.templates.some((t) => t.id === order.templateId)) v.push(`${path} 引用了不存在的订单模板 ${order.templateId}`);
    if (order.sourceKind !== 'public' && order.sourceKind !== 'customer') {
      v.push(`${path}.sourceKind 非法 ${String(order.sourceKind)}`);
    }
    if (order.sourceKind === 'customer') {
      if (order.customerId === null) {
        v.push(`${path}.customerId 客户单必须引用客户`);
      } else {
        const customer = state.customers.byId[order.customerId];
        if (customer === undefined) v.push(`${path}.customerId 引用了不存在的客户 ${order.customerId}`);
        else if (customer.joined === null) v.push(`${path}.customerId 引用了未入群客户 ${order.customerId}`);
      }
    } else if (order.customerId !== null) {
      v.push(`${path}.customerId 公开单不得引用客户`);
    }
    if (order.demands.length === 0) v.push(`${path} 没有需求`);
    for (const d of order.demands) {
      if (!isSafeNonNegative(d.qty) || d.qty === 0) v.push(`${path} 需求数量必须为正`);
      if (config && d.kind === 'fruit' && !config.fruits.some((f) => f.id === d.fruitId)) v.push(`${path} 需求引用了不存在的水果 ${d.fruitId}`);
      if (config && d.kind === 'item' && !config.items.some((i) => i.id === d.defId && i.kind === 'junk')) {
        v.push(`${path} 需求引用了不存在的杂物定义 ${d.defId}`);
      }
    }
    // 订单 ID 由 counters.order 单调生成，不复用。
    const serial = /^or_(\d+)$/.exec(key);
    if (serial !== null && Number(serial[1]) > state.counters.order) v.push(`${path} 的序号超过 counters.order`);
    if (order.status === 'active' && order.frozenAmount !== order.penalty) v.push(`${path} 履约中冻结额必须等于赔偿`);
    if (order.status === 'active') {
      if (order.remainingMs === null || !isSafeNonNegative(order.remainingMs) || order.remainingMs > order.durationMs) {
        v.push(`${path}.remainingMs 必须在 [0, durationMs]`);
      }
    } else {
      if (order.remainingMs !== null) v.push(`${path} 非履约状态不应有 remainingMs`);
      if (order.frozenAmount !== 0) v.push(`${path} 非履约状态不应有冻结`);
    }
    if (TERMINAL_ORDER_STATUSES.includes(order.status) && order.frozenAmount !== 0) v.push(`${path} 终态仍有冻结`);
  }
  if (orders.history.length > ORDER_HISTORY_CAP) v.push(`orders.history 超过 ${ORDER_HISTORY_CAP} 条`);
  if (config) {
    // Public offers are retained archival records; generation still enforces its
    // eligible pool cap, including public offers when that source is enabled.
    const communityPending = state.community.openIds.filter((id) => {
      const opp = state.community.opportunities[id];
      return opp?.status === 'pending' && opp.orderId === null;
    }).length;
    if (orders.offered.filter(id => orders.byId[id]?.sourceKind !== 'public').length + communityPending > config.orders.poolCap) v.push('待接订单超过 ORDER_POOL_CAP');
    if (orders.active.length > config.orders.activeCap) v.push('履约中订单超过 ORDER_ACTIVE_CAP');
  }
}

/**
 * 客户与来访（系统 §3、§8.3）：人物记录、偏好证据、入群证据与履约摘要互相一致；
 * 来访引用人物，最多一个在店；订单归属只指向已入群客户。关闭 feature 时空板自然通过。
 */
function checkCustomers(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const { byId, visits, activeVisitId, started, nextVisitAtMs, rng } = state.customers;
  const customerIds = new Set(Object.keys(byId));
  const waiting: string[] = [];
  /** 首／末履约订单摘要不能被多个客户重复声称；存在订单时由订单归属再校验。 */
  const claimedFulfillmentOrders = new Set<string>();
  /** 同一候选只能对应一位稳定客户；再访沿用原 ID，不复制人物。 */
  const seenCandidateKeys = new Set<string>();

  if (!isRngState(rng?.visitor)) v.push('customers.rng.visitor 状态无效');
  if (!isRngState(rng?.conversion)) v.push('customers.rng.conversion 状态无效');
  nonNeg('customers.nextVisitAtMs', nextVisitAtMs);

  for (const [key, customer] of Object.entries(byId)) {
    const path = `customers.byId.${key}`;
    if (customer.id !== key) v.push(`${path} 的 id 与键不一致`);
    if (typeof customer.name !== 'string' || customer.name === '') v.push(`${path}.name 不能为空`);
    nonNeg(`${path}.cooldownUntilMs`, customer.cooldownUntilMs);
    if (config && customer.cooldownUntilMs > state.timers.visitElapsedMs + config.customers.revisitCooldownMs) {
      v.push(`${path}.cooldownUntilMs 超过再访冷却上限`);
    }
    if (customer.candidateKey !== null) {
      if (typeof customer.candidateKey !== 'string' || customer.candidateKey === '') {
        v.push(`${path}.candidateKey 必须为空或非空字符串`);
      } else {
        if (seenCandidateKeys.has(customer.candidateKey)) v.push(`${path}.candidateKey 与另一客户重复`);
        seenCandidateKeys.add(customer.candidateKey);
        if (config) {
          const candidate = config.customers.candidates.find((item) => item.key === customer.candidateKey);
          if (candidate === undefined) {
            v.push(`${path}.candidateKey 不是配置中的候选 ${customer.candidateKey}`);
          } else if (candidate.preferenceFruitId !== customer.preference.fruitId) {
            v.push(`${path}.preference.fruitId 与候选 ${candidate.key} 的偏好不一致`);
          }
        }
      }
    }

    const pref = customer.preference;
    if (config && !config.fruits.some((f) => f.id === pref.fruitId)) {
      v.push(`${path}.preference.fruitId 不是配置中的水果 ${pref.fruitId}`);
    }
    if (pref.discovered !== (pref.discoveredByVisitId !== null)) {
      v.push(`${path}.preference 发现状态与发现来访不一致`);
    }
    if (pref.discoveredByVisitId !== null) {
      const visit = visits[pref.discoveredByVisitId];
      if (visit === undefined) v.push(`${path}.preference.discoveredByVisitId 引用了不存在的来访`);
      else if (visit.customerId !== key) v.push(`${path}.preference.discoveredByVisitId 不是该客户的来访`);
    }

    const joined = customer.joined;
    if (joined !== null) {
      nonNeg(`${path}.joined.seq`, joined.seq);
      if (joined.seq > state.seq) v.push(`${path}.joined.seq 超过 seq`);
      const visit = visits[joined.visitId];
      if (visit === undefined) {
        v.push(`${path}.joined.visitId 引用了不存在的来访`);
      } else {
        if (visit.customerId !== key) v.push(`${path}.joined.visitId 不是该客户的来访`);
        if (visit.endReason !== 'converted') v.push(`${path}.joined.visitId 的来访未以转化结束`);
        if (visit.interaction === null || !visit.interaction.converted) {
          v.push(`${path}.joined.visitId 的互动未成功`);
        } else if (visit.interaction.kind !== joined.method) {
          v.push(`${path}.joined.method 与互动方式不一致`);
        }
      }
      // 入群证据必须是该客户最早的成功转化；同一客户再访成功不能覆盖首次证据。
      let firstConverted: { id: string; serial: number } | null = null;
      for (const [visitId, candidate] of Object.entries(visits)) {
        if (candidate.customerId !== key || candidate.endReason !== 'converted' || candidate.interaction?.converted !== true) continue;
        const serial = stableSerial(visitId, 'vs');
        if (serial === null) continue;
        if (firstConverted === null || serial < firstConverted.serial) firstConverted = { id: visitId, serial };
      }
      if (firstConverted !== null && joined.visitId !== firstConverted.id) {
        v.push(`${path}.joined 不是该客户首次成功转化`);
      }
    }

    const f = customer.fulfillment;
    nonNeg(`${path}.fulfillment.deliveredOrders`, f.deliveredOrders);
    if (f.deliveredOrders > state.counters.order) {
      v.push(`${path}.fulfillment.deliveredOrders 超过已生成订单总数`);
    }
    const presentDelivered = Object.values(state.orders.byId).filter(
      (o) => o.status === 'delivered' && o.sourceKind === 'customer' && o.customerId === key,
    ).length;
    if (f.deliveredOrders < presentDelivered) {
      v.push(`${path}.fulfillment.deliveredOrders 少于现存已交付订单数`);
    }
    const fulfilledIds = new Set<string>();
    for (const [id, o] of Object.entries(state.orders.byId)) {
      if (o.status === 'delivered' && o.sourceKind === 'customer' && o.customerId === key) fulfilledIds.add(id);
    }
    if (f.firstDeliveredOrderId !== null) fulfilledIds.add(f.firstDeliveredOrderId);
    if (f.lastDeliveredOrderId !== null) fulfilledIds.add(f.lastDeliveredOrderId);
    if (f.deliveredOrders < fulfilledIds.size) {
      v.push(`${path}.fulfillment.deliveredOrders 少于可核对交付订单数`);
    }
    if (f.deliveredOrders === 0) {
      if (f.firstDeliveredOrderId !== null || f.lastDeliveredOrderId !== null) {
        v.push(`${path}.fulfillment 无交付却记录了履约订单`);
      }
    } else {
      if (joined === null) v.push(`${path}.fulfillment 有交付但客户未入群`);
      if (f.firstDeliveredOrderId === null || f.lastDeliveredOrderId === null) {
        v.push(`${path}.fulfillment 有交付却缺少首／末订单`);
      } else if (f.deliveredOrders === 1 && f.firstDeliveredOrderId !== f.lastDeliveredOrderId) {
        v.push(`${path}.fulfillment 只有一次交付但首／末订单不同`);
      } else if (f.deliveredOrders > 1 && f.firstDeliveredOrderId === f.lastDeliveredOrderId) {
        v.push(`${path}.fulfillment 多次交付却首／末订单相同`);
      }
    }
    const claimedByThisCustomer = new Set<string>();
    for (const field of ['firstDeliveredOrderId', 'lastDeliveredOrderId'] as const) {
      const orderId = f[field];
      if (orderId === null) continue;
      const orderSerial = stableSerial(orderId, 'or');
      if (orderSerial === null) {
        v.push(`${path}.fulfillment.${field} 订单 ID 必须为 or_000000 形式`);
        continue;
      }
      if (orderSerial > state.counters.order) {
        v.push(`${path}.fulfillment.${field} 引用了从未生成的订单 ${orderId}`);
        continue;
      }
      if (!claimedByThisCustomer.has(orderId)) {
        if (claimedFulfillmentOrders.has(orderId)) {
          v.push(`${path}.fulfillment.${field} 与其他客户重复引用 ${orderId}`);
        }
        claimedFulfillmentOrders.add(orderId);
        claimedByThisCustomer.add(orderId);
      }
      const order = state.orders.byId[orderId];
      // 订单历史会裁剪；序号已在 counters 内的缺失订单可视为已裁剪的合法引用。
      if (order === undefined) continue;
      if (order.status !== 'delivered') v.push(`${path}.fulfillment.${field} 不是已交付订单`);
      if (order.sourceKind !== 'customer' || order.customerId !== key) {
        v.push(`${path}.fulfillment.${field} 不属于该客户`);
      }
    }

    const customerSerial = stableSerial(key, 'cu');
    if (customerSerial === null) {
      v.push(`${path} 的客户 ID 必须为 cu_000000 形式`);
    } else if (customerSerial > state.counters.customer) {
      v.push(`${path} 的序号超过 counters.customer`);
    }
  }

  for (const [key, visit] of Object.entries(visits)) {
    const path = `customers.visits.${key}`;
    if (visit.id !== key) v.push(`${path} 的 id 与键不一致`);
    if (!customerIds.has(visit.customerId)) v.push(`${path} 引用了不存在的客户 ${visit.customerId}`);

    if (visit.status === 'waiting') {
      waiting.push(key);
      if (visit.remainingMs === null) v.push(`${path} 待接待却没有等候时间`);
      else {
        nonNeg(`${path}.remainingMs`, visit.remainingMs);
        if (config && visit.remainingMs > config.customers.waitMs) {
          v.push(`${path}.remainingMs 超过配置等候上限`);
        }
      }
      if (visit.interaction !== null) v.push(`${path} 待接待不应已有结算互动`);
      if (visit.endReason !== null) v.push(`${path} 待接待不应有结束原因`);
    } else {
      if (visit.remainingMs !== null) v.push(`${path} 已结束不应保留等候时间`);
      if (visit.endReason === null) v.push(`${path} 已结束必须记录结束原因`);
      const interaction = visit.interaction;
      if (visit.endReason === 'converted' || visit.endReason === 'declined') {
        if (interaction === null) {
          v.push(`${path} 互动结束却没有结算记录`);
        } else {
          if (interaction.converted !== (visit.endReason === 'converted')) {
            v.push(`${path} 互动结果与结束原因不一致`);
          }
          if (interaction.kind === 'gift') {
            nonNeg(`${path}.interaction.qty`, interaction.qty);
            if (interaction.qty === 0) v.push(`${path}.interaction.qty 必须为正`);
            if (config && !config.fruits.some((f) => f.id === interaction.fruitId)) {
              v.push(`${path}.interaction.fruitId 不是配置中的水果 ${interaction.fruitId}`);
            }
          }
          if (interaction.kind === 'purchase') {
            nonNeg(`${path}.interaction.qty`, interaction.qty);
            if (interaction.qty !== 1) v.push(`${path}.interaction.qty 必须为 1`);
            if (config && !config.fruits.some((f) => f.id === interaction.fruitId)) {
              v.push(`${path}.interaction.fruitId 不是配置中的水果 ${interaction.fruitId}`);
            }
            if (!Number.isSafeInteger(interaction.priceMinor) || interaction.priceMinor <= 0) {
              v.push(`${path}.interaction.priceMinor 必须为正整数`);
            }
            // 没成交就不可能形成入群结果；成交后是否入群仍由 joined 证据与结束原因核对。
            if (!interaction.bought && interaction.converted) {
              v.push(`${path}.interaction 未成交却记录为转化成功`);
            }
          }
        }
      } else if (interaction !== null) {
        v.push(`${path} 未结算互动却记录为 ${String(visit.endReason)}`);
      }
    }

    if (visit.endReason === 'converted') {
      const customer = byId[visit.customerId];
      // 入群证据是首次成功入群；已入群者再访可再次成功互动，但不要求覆盖或重复记录。
      if (customer !== undefined && customer.joined === null) {
        v.push(`${path} 转化来访缺少该客户的入群证据`);
      }
    }

    const visitSerial = stableSerial(key, 'vs');
    if (visitSerial === null) {
      v.push(`${path} 的来访 ID 必须为 vs_000000 形式`);
    } else if (visitSerial > state.counters.visit) {
      v.push(`${path} 的序号超过 counters.visit`);
    }
  }

  if (waiting.length > 1) v.push('customers 同时存在多个待接待来访');
  if (activeVisitId !== null) {
    const active = visits[activeVisitId];
    if (active === undefined) v.push('customers.activeVisitId 引用了不存在的来访');
    else if (active.status !== 'waiting') v.push('customers.activeVisitId 不是待接待来访');
  }
  if (waiting.length === 1 && activeVisitId !== waiting[0]) {
    v.push('customers.activeVisitId 与唯一待接待来访不一致');
  }

  if (!started) {
    if (waiting.length > 0 || activeVisitId !== null) v.push('客户流程未启动却有待接待来访');
    if (nextVisitAtMs !== 0) v.push('客户流程未启动却安排了下次来访');
  } else if (waiting.length === 0) {
    if (nextVisitAtMs <= 0) v.push('客户流程已启动却没有安排下次来访');
  } else if (nextVisitAtMs !== 0) {
    v.push('有待接待来访时不应安排下次来访');
  }

  if (config) {
    const joinedCount = Object.values(byId).filter((c) => c.joined !== null).length;
    if (joinedCount > config.customers.capacity) {
      v.push(`已入群客户 ${joinedCount} 超过容量 ${config.customers.capacity}`);
    }
  }
}

function checkBox(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const box = state.boxes;
  if (box === null) {
    if (state.timers.boxOpenElapsedMs !== 0) v.push('无搜箱会话时 timers.boxOpenElapsedMs 必须为 0');
    return;
  }
  nonNeg('boxes.pricePaid', box.pricePaid);
  nonNeg('boxes.revealElapsedMs', box.revealElapsedMs);
  // 全部揭晓与整箱入库同一事务并清空会话，不保存 done。
  if (box.status === 'done') v.push('boxes 不应以 done 状态保存');
  if (!isSafeNonNegative(box.revealIndex) || box.revealIndex > box.entries.length) {
    v.push('boxes.revealIndex 必须在 [0, entries.length]');
  }
  if (box.status === 'opening') {
    if (box.revealIndex !== 0 || box.revealElapsedMs !== 0) v.push('boxes 入场阶段不应有揭晓进度');
    // #217同配置版本从2秒改为1秒：保留旧档1～2秒的合法进度，下一Tick按新阈值转段。
    // 新命令不会产生此区间；仅兼容本次已知旧上限，不接受超出旧2秒或其他配置。
    const openingLimit = config?.key === 'm1@m1-economy-6' && config.boxes.openMs === 1000 ? 2000 : config?.boxes.openMs;
    if (openingLimit !== undefined && state.timers.boxOpenElapsedMs >= openingLimit) v.push('boxes 入场进度已满却仍在 opening');
  }
  if (box.status === 'revealing') {
    if (state.timers.boxOpenElapsedMs !== 0) v.push('boxes 揭晓阶段 timers.boxOpenElapsedMs 必须为 0');
    const current = box.entries[box.revealIndex];
    if (current !== undefined && box.revealElapsedMs >= current.revealMs) v.push('boxes 当前件已到揭晓阈值却未揭晓');
  }
  const serial = /^bx_(\d+)$/.exec(box.boxId);
  if (serial !== null && Number(serial[1]) > state.counters.box) v.push('boxes.boxId 的序号超过 counters.box');
  if (config && box.boxTypeId !== REPAIR_BOX_ID && !config.boxes.types.some((t) => t.id === box.boxTypeId)) v.push(`boxes.boxTypeId ${box.boxTypeId} 不是配置中的箱型`);

  const used = new Set<number>();
  const ids = new Set<string>();
  for (const entry of box.entries) {
    if (ids.has(entry.itemId)) v.push(`boxes.entries 重复实例 ${entry.itemId}`);
    ids.add(entry.itemId);
    nonNeg(`boxes.entries.${entry.itemId}.revealMs`, entry.revealMs);
    const item = state.inventory.items[entry.itemId];
    // 整箱入库与会话完成是同一事务：未完成的会话中实例必须仍在箱内。
    if (box.status !== 'done' && item?.location !== 'box') v.push(`boxes.entries.${entry.itemId} 不是箱内实例`);
    if (item !== undefined && (item.source.kind !== 'box' || item.source.boxId !== box.boxId)) v.push(`boxes.entries.${entry.itemId} 的来源箱不是当前会话`);
    const { x, y, w, h } = entry.cells;
    if (![x, y].every(isSafeNonNegative) || ![w, h].every((n) => isSafeNonNegative(n) && n > 0) || x + w > box.layout.w || y + h > box.layout.h) {
      v.push(`boxes.entries.${entry.itemId}.cells 越界`);
      continue;
    }
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const cell = (y + dy) * box.layout.w + x + dx;
        if (used.has(cell)) v.push(`boxes.entries.${entry.itemId}.cells 与其他件重叠`);
        used.add(cell);
      }
    }
  }
}

/** 四果迁移记录自洽（#103）：指向当前配置；撤销单已离开订单板且只来自待接／履约；释放额等于撤销履约单冻结之和。 */
function checkFruitMigration(state: GameState, v: string[], nonNeg: NonNeg): void {
  const record = state.flags.fruitRuleMigration;
  if (record === null) return;
  const path = 'flags.fruitRuleMigration';
  // 四果迁移后又经目录迁移（#115）、机台迁移（#120）时，四果记录指向下一跳的来源配置，形成连续链。
  const expectedTarget =
    state.flags.catalogMigration?.fromConfigId ??
    state.flags.machineMigration?.fromConfigId ??
    state.flags.pointRuleMigration?.fromConfigId ??
    state.flags.luckRuleMigration?.fromConfigId ??
    state.configId;
  if (record.toConfigId !== expectedTarget) v.push(`${path}.toConfigId 与存档配置不一致`);
  if (record.fromConfigId === record.toConfigId) v.push(`${path} 来源与目标配置相同`);
  nonNeg(`${path}.atSeq`, record.atSeq);
  if (record.atSeq > state.seq) v.push(`${path}.atSeq 超过 seq`);
  nonNeg(`${path}.releasedFrozen`, record.releasedFrozen);
  let released = 0;
  const ids = new Set<string>();
  for (const order of record.withdrawnOrders) {
    if (ids.has(order.id)) v.push(`${path}.withdrawnOrders 重复 ${order.id}`);
    ids.add(order.id);
    if (order.status !== 'offered' && order.status !== 'active') v.push(`${path}.withdrawnOrders.${order.id} 不是待接或履约单`);
    if (order.status === 'active') released += order.frozenAmount;
    else if (order.frozenAmount !== 0) v.push(`${path}.withdrawnOrders.${order.id} 待接单不应有冻结`);
    if (Object.hasOwn(state.orders.byId, order.id)) v.push(`${path}.withdrawnOrders.${order.id} 仍在订单板`);
    const serial = /^or_(\d+)$/.exec(order.id);
    if (serial !== null && Number(serial[1]) > state.counters.order) v.push(`${path}.withdrawnOrders.${order.id} 的序号超过 counters.order`);
  }
  if (released !== record.releasedFrozen) v.push(`${path}.releasedFrozen=${record.releasedFrozen} 与撤销履约单冻结之和 ${released} 不一致`);
  const updated = new Set<string>();
  for (const update of record.preferenceUpdates) {
    if (updated.has(update.customerId)) v.push(`${path}.preferenceUpdates 重复客户 ${update.customerId}`);
    updated.add(update.customerId);
    const customer = state.customers.byId[update.customerId];
    if (customer === undefined) v.push(`${path}.preferenceUpdates 引用了不存在的客户 ${update.customerId}`);
    else if (customer.candidateKey !== update.candidateKey) v.push(`${path}.preferenceUpdates.${update.customerId} 候选不一致`);
    if (update.from === update.to) v.push(`${path}.preferenceUpdates.${update.customerId} 偏好未变化`);
  }
}

/**
 * 周期收购（#115）：目录版配置必须有收购状态，旧品质表配置必须没有；本轮行数、品种唯一且属于持久池，
 * 系数取自配置、成交单价 = 基础价 × 系数、额度 = 品种额度且剩余在 [0, 额度]；牌堆是池的无重复子集；计时未到点。
 */
function checkShop(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const shop = state.shop;
  if (config && (config.shop === null) !== (shop === null)) {
    v.push(config.shop === null ? 'shop 旧品质表配置下不应有收购状态' : 'shop 目录版配置缺少收购状态');
  }
  if (shop === null) return;
  if (shop.pool !== 'active' && shop.pool !== 'compat') v.push(`shop.pool 非法 ${String(shop.pool)}`);
  if (!isRngState(shop.rng)) v.push('shop.rng 状态无效');
  nonNeg('shop.elapsedMs', shop.elapsedMs);
  if (!isSafeNonNegative(shop.round) || shop.round < 1) v.push('shop.round 必须是正整数');
  const rowIds = new Set<string>();
  for (const row of shop.rows) {
    if (rowIds.has(row.defId)) v.push(`shop.rows 同轮重复品种 ${row.defId}`);
    rowIds.add(row.defId);
    for (const k of ['unitPrice', 'quota', 'remaining'] as const) nonNeg(`shop.rows.${row.defId}.${k}`, row[k]);
    if (row.remaining > row.quota) v.push(`shop.rows.${row.defId}.remaining 超过额度`);
  }
  const deckIds = new Set(shop.deck);
  if (deckIds.size !== shop.deck.length) v.push('shop.deck 有重复牌');
  if (!config?.shop) return;
  const buyback = config.shop;
  const pool = new Set(shop.pool === 'compat' ? buyback.compatPool : buyback.activePool);
  if (shop.elapsedMs >= buyback.refreshMs) v.push('shop.elapsedMs 已到刷新点却未刷新');
  if (shop.rows.length !== buyback.rows) v.push(`shop.rows 应为 ${buyback.rows} 行，实为 ${shop.rows.length}`);
  for (const id of shop.deck) if (!pool.has(id)) v.push(`shop.deck 含池外品种 ${id}`);
  for (const row of shop.rows) {
    const path = `shop.rows.${row.defId}`;
    if (!pool.has(row.defId)) v.push(`${path} 不在收购池`);
    const def = config.items.find((d) => d.id === row.defId);
    if (def === undefined || def.purchaseQuota === null) {
      v.push(`${path} 引用了不存在的收购品种`);
      continue;
    }
    if (!buyback.factors.some((f) => f.ratio.num === row.factor.num && f.ratio.den === row.factor.den)) v.push(`${path}.factor 不是配置系数`);
    else if (row.unitPrice * row.factor.den !== def.basePriceMinor * row.factor.num) v.push(`${path}.unitPrice 不等于基础价 × 系数`);
    if (row.quota !== def.purchaseQuota) v.push(`${path}.quota 与品种额度不一致`);
  }
}

/** 目录迁移记录自洽（#115）：指向当前配置、池与收购状态一致、序号不超前。 */
function checkCatalogMigration(state: GameState, v: string[], nonNeg: NonNeg): void {
  const record = state.flags.catalogMigration;
  if (record === null) return;
  const path = 'flags.catalogMigration';
  // 之后又经机台迁移（#120）／积分迁移（#141）／LUCK 迁移时，目录记录指向下一跳的来源配置。
  const nextFrom = state.flags.machineMigration?.fromConfigId ?? state.flags.pointRuleMigration?.fromConfigId ?? state.flags.luckRuleMigration?.fromConfigId ?? state.configId;
  if (record.toConfigId !== nextFrom) v.push(`${path}.toConfigId 与存档配置不一致`);
  if (record.fromConfigId === record.toConfigId) v.push(`${path} 来源与目标配置相同`);
  nonNeg(`${path}.atSeq`, record.atSeq);
  if (record.atSeq > state.seq) v.push(`${path}.atSeq 超过 seq`);
  nonNeg(`${path}.legacyJunkItems`, record.legacyJunkItems);
  nonNeg(`${path}.legacyJunkOrders`, record.legacyJunkOrders);
  const expected = record.legacyJunkItems > 0 || record.legacyJunkOrders > 0 ? 'compat' : 'active';
  if (record.pool !== expected) v.push(`${path}.pool 与判定依据不一致`);
  if (state.shop === null) v.push(`${path} 存在但没有收购状态`);
  else if (state.shop.pool !== record.pool) v.push(`${path}.pool 与收购状态不一致`);
}

/** 机台迁移记录自洽（#120）：指向当前配置、来源不同、计数非负且旧版数不超过组件数、序号不超前、机台账存在。 */
function checkMachineMigration(state: GameState, v: string[], nonNeg: NonNeg): void {
  const record = state.flags.machineMigration;
  if (record === null) return;
  const path = 'flags.machineMigration';
  // 之后又经特殊符号积分迁移（#141 R5B）／LUCK 迁移时，机台记录指向下一跳的来源配置。
  if (record.toConfigId !== (state.flags.pointRuleMigration?.fromConfigId ?? state.flags.luckRuleMigration?.fromConfigId ?? state.configId)) v.push(`${path}.toConfigId 与存档配置不一致`);
  if (record.fromConfigId === record.toConfigId) v.push(`${path} 来源与目标配置相同`);
  nonNeg(`${path}.atSeq`, record.atSeq);
  if (record.atSeq > state.seq) v.push(`${path}.atSeq 超过 seq`);
  nonNeg(`${path}.components`, record.components);
  nonNeg(`${path}.legacyComponents`, record.legacyComponents);
  if (record.legacyComponents > record.components) v.push(`${path}.legacyComponents 超过组件数`);
  if (state.machine.credit === null) v.push(`${path} 存在但没有机台账`);
}

/**
 * 特殊符号积分规则迁移记录自洽（#141 R5B）：指向当前配置、来源不同、序号不超前；记录的目标积分符号与当前配置一致。
 * 旧局快照不因该记录被追改：pendingSpin／lastSpin 的 configId 与果篮结果按原样保留。
 */
function checkPointMigration(state: GameState, config: GameConfig | undefined, v: string[], nonNeg: NonNeg): void {
  const record = state.flags.pointRuleMigration;
  if (record === null || record === undefined) return;
  const path = 'flags.pointRuleMigration';
  if (record.toConfigId !== (state.flags.luckRuleMigration?.fromConfigId ?? state.configId)) v.push(`${path}.toConfigId 与存档配置不一致`);
  if (record.fromConfigId === record.toConfigId) v.push(`${path} 来源与目标配置相同`);
  nonNeg(`${path}.atSeq`, record.atSeq);
  if (record.atSeq > state.seq) v.push(`${path}.atSeq 超过 seq`);
  for (const id of record.fromPointSymbols) if (typeof id !== 'string' || id === '') v.push(`${path}.fromPointSymbols 含无效图案`);
  if (record.toPointSymbols.length === 0) v.push(`${path}.toPointSymbols 不能为空`);
  if (config !== undefined && record.toPointSymbols.join(',') !== config.machine.pointSymbols.join(',')) {
    v.push(`${path}.toPointSymbols 与当前配置的积分符号不一致`);
  }
}

/**
 * G-LUCK 规则迁移记录自洽：指向当前配置、来源不同、序号不超前；只记录 5→6 的开关变化。
 * 旧局快照按原 configId 保留，不因该记录重抽或追改。
 */
function checkLuckMigration(state: GameState, v: string[], nonNeg: NonNeg): void {
  const record = state.flags.luckRuleMigration;
  if (record === null || record === undefined) return;
  const path = 'flags.luckRuleMigration';
  if (record.toConfigId !== state.configId) v.push(`${path}.toConfigId 与存档配置不一致`);
  if (record.fromConfigId === record.toConfigId) v.push(`${path} 来源与目标配置相同`);
  nonNeg(`${path}.atSeq`, record.atSeq);
  if (record.atSeq > state.seq) v.push(`${path}.atSeq 超过 seq`);
  if (record.fromSpecialsEnabled !== false || record.toSpecialsEnabled !== true) v.push(`${path} 特殊奖开关记录无效`);
}

function checkLedger(state: GameState, v: string[]): void {
  if (state.ledger.length > LEDGER_CAP) v.push(`ledger 超过 ${LEDGER_CAP} 条`);
  let sum = state.ledgerOpeningCash;
  let lastSeq = 0;
  let unsafeBalance = false;
  for (const entry of state.ledger) {
    if (!Number.isSafeInteger(entry.delta)) v.push(`ledger 条目 ${entry.refId} 的 delta 不是安全整数`);
    if (entry.seq < lastSeq || entry.seq > state.seq) v.push(`ledger 条目 ${entry.refId} 的 seq 不单调或超前`);
    lastSeq = entry.seq;
    sum += entry.delta;
    // 每条之后的余额即当时现金：真实历史中恒为非负安全整数（#121）。只总和守恒的历史在满账本截断时
    // 会把越界前缀并入期初、写出重载被拒的档；只报首条，不钳制、不改写。前缀均安全时累加精确。
    if (!unsafeBalance && !isSafeNonNegative(sum)) {
      unsafeBalance = true;
      v.push(`ledger 条目 ${entry.refId} 之后余额 ${sum} 不是非负安全整数`);
    }
  }
  if (sum !== state.wallet.cash) v.push(`资金不守恒：期初 ${state.ledgerOpeningCash} + 账本 Σdelta ≠ cash ${state.wallet.cash}`);
}

function checkProcessed(state: GameState, v: string[]): void {
  const list = state.processedCommands;
  if (list.length > PROCESSED_COMMANDS_CAP) v.push(`processedCommands 超过 ${PROCESSED_COMMANDS_CAP} 条`);
  const ids = new Set(list.map((p) => p.commandId));
  if (ids.size !== list.length) v.push('processedCommands 存在重复 commandId');
  let prev = -1;
  for (const p of list) {
    if (p.seq > state.lastCommandSeq) v.push(`processedCommands ${p.commandId} 的 seq 超过 lastCommandSeq`);
    if (p.seq <= prev) v.push(`processedCommands ${p.commandId} 的 seq 未严格递增`);
    prev = p.seq;
    if (p.commandId !== `${state.sessionId}:${p.seq}`) v.push(`processedCommands ${p.commandId} 与 sessionId／seq 不符`);
    if ((p.resultCode === 'rejected') !== (p.rejectReason !== null)) {
      v.push(`processedCommands ${p.commandId} 的 rejectReason 与 resultCode 不一致`);
    }
  }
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
