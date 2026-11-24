// 旧配置存档 → 机台分账与三级升级（#120）。纯函数：输入必须是已按旧配置通过结构与不变量校验的状态。
// 只做三件事：给全部组件实例（仓库、已装、未揭晓箱内）定路径与等级、建立零余额机台账、写迁移记录并换 configId。
// 路径映射按效果证明：旧定义的效果（每局 cost 按每分成本 credit_cost 同值解释）必须与目标路径一级效果逐项相同；
// 旧节能（cost 0.90／yield 0.85）因此只能落到旧版路径 efficiency_legacy，其余 7 种落到同名新路径一级。对不上即失败、原档保留。
// 现金、冻结、水果、尾数、物品身份与品质、槽位、待开奖与最近一局快照（已从钱包扣款，不再扣机台）、箱快照、订单、客户、
// 收购、计时、统计、RNG 与序号全部原样；不重抽、不补发、不按新效果重算历史。

import type { ComponentEffect, GameConfig, UpgradePathRule } from './config';
import type { GameState, ItemInstance, MachineMigration } from './types';

export type MachineMigrationResult = { ok: true; state: GameState } | { ok: false; detail: string };

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** 效果签名：旧每局 cost 视同每分成本 credit_cost；分数约分；按类型（导向按图案）排序。 */
function signature(effects: readonly ComponentEffect[]): string {
  return JSON.stringify(
    effects
      .map((e) => {
        const g = gcd(e.ratio.num, e.ratio.den) || 1;
        const kind = e.kind === 'cost' ? 'credit_cost' : e.kind;
        return JSON.stringify([kind, e.kind === 'weight' ? e.symbolId : null, e.ratio.num / g, e.ratio.den / g]);
      })
      .sort(),
  );
}

/** 旧组件定义 → 目标路径：同本体、一级效果相同；新版优先，旧版其次；同类候选不唯一或没有即无法无损迁移。 */
export function legacyComponentPath(def: { id: string; effects: readonly ComponentEffect[] }, next: GameConfig): UpgradePathRule | string {
  const rules = next.upgrades;
  if (rules === null) return '目标配置没有升级规则';
  const want = signature(def.effects);
  const matches = rules.paths.filter((p) => p.itemDefId === def.id && sameJson(signature(p.levels.find((l) => l.level === 1)?.effects ?? []), want));
  const fresh = matches.filter((p) => !p.legacy);
  const old = matches.filter((p) => p.legacy);
  const pick = fresh.length > 0 ? fresh : old;
  if (pick.length !== 1) return pick.length === 0 ? `组件 ${def.id} 的现行效果在新配置中没有一级效果相同的路径` : `组件 ${def.id} 的目标路径不唯一`;
  return pick[0]!;
}

/** 无损前提：机台、水果、物品身份／品质／基础价、订单模板与箱型原样存在（组件效果由路径映射单独证明）。 */
function compatibilityError(state: GameState, legacy: GameConfig, next: GameConfig): string | null {
  if (!sameJson(legacy.machine.symbols, next.machine.symbols) || !sameJson(legacy.machine.cells, next.machine.cells)) return '机台图案或格位不同';
  if (!sameJson(legacy.machine.stopWeights, next.machine.stopWeights) || !sameJson(legacy.machine.bet, next.machine.bet)) return '机台权重或押分不同';
  for (const f of legacy.fruits) {
    const kept = next.fruits.find((n) => n.id === f.id);
    if (kept === undefined || kept.priceMinor !== f.priceMinor) return `水果 ${f.id} 未以原价保留`;
  }
  for (const def of legacy.items) {
    const kept = next.items.find((n) => n.id === def.id);
    if (kept === undefined || kept.kind !== def.kind || kept.qualityId !== def.qualityId) return `物品 ${def.id} 未以原种类／品质保留`;
    if (kept.basePriceMinor !== def.basePriceMinor) return `物品 ${def.id} 基础价变化，清算、收购与订单价值会改变`;
  }
  for (const t of legacy.orders.templates) {
    if (!next.orders.templates.some((n) => n.id === t.id)) return `订单模板 ${t.id} 未保留`;
  }
  for (const b of legacy.boxes.types) {
    if (!next.boxes.types.some((n) => n.id === b.id)) return `箱型 ${b.id} 未保留`;
  }
  if (state.boxes !== null && legacy.boxes.openMs !== next.boxes.openMs) return '开箱入场时长变化';
  if (!sameJson(legacy.shop, next.shop) || !sameJson(legacy.lowPriceSale, next.lowPriceSale)) return '收购或物品回收规则不同';
  return null;
}

export function migrateMachineRules(state: GameState, legacy: GameConfig, next: GameConfig): MachineMigrationResult {
  if (state.configId !== legacy.key) return { ok: false, detail: `存档配置 ${state.configId} 不是旧配置 ${legacy.key}` };
  if (!next.migratesFrom.includes(legacy.key)) return { ok: false, detail: `当前配置 ${next.key} 未声明可从 ${legacy.key} 迁移` };
  if (legacy.upgrades !== null || next.upgrades === null) return { ok: false, detail: '只能从旧组件配置迁到升级模式配置' };
  if (state.machine.credit !== null) return { ok: false, detail: '旧配置存档不应已有机台账' };
  if (state.flags.machineMigration !== null) return { ok: false, detail: '存档已有机台迁移记录却仍是旧配置' };
  const incompatible = compatibilityError(state, legacy, next);
  if (incompatible !== null) return { ok: false, detail: incompatible };

  const items: Record<string, ItemInstance> = {};
  let components = 0;
  let legacyComponents = 0;
  for (const [id, item] of Object.entries(state.inventory.items)) {
    if (item.upgrade !== null) return { ok: false, detail: `旧配置存档的 ${id} 不应已有路径` };
    if (item.kind !== 'component') {
      items[id] = item;
      continue;
    }
    const def = legacy.items.find((d) => d.id === item.defId);
    if (def === undefined) return { ok: false, detail: `${id} 引用了旧配置中不存在的 ${item.defId}` };
    const path = legacyComponentPath(def, next);
    if (typeof path === 'string') return { ok: false, detail: path };
    components += 1;
    if (path.legacy) legacyComponents += 1;
    items[id] = { ...item, upgrade: { pathId: path.id, level: 1 } };
  }
  const record: MachineMigration = { fromConfigId: legacy.key, toConfigId: next.key, atSeq: state.seq, components, legacyComponents };
  return {
    ok: true,
    state: {
      ...state,
      configId: next.key,
      inventory: { ...state.inventory, items },
      machine: { ...state.machine, credit: { value: { num: 0, den: 1 } } },
      flags: { ...state.flags, machineMigration: record },
    },
  };
}
