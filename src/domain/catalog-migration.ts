// 旧品质表配置存档 → 目录与周期收购（#115）。纯函数：输入必须是已按旧配置通过结构与不变量校验的状态。
// 只做三件事：一次判定收购池（37／41）并建立收购状态（独立派生随机流、首副牌与第 1 轮）、写迁移记录、换 configId。
// 现金、水果、尾数、物品实例（旧杂物与组件原样）、组件槽、开奖快照、箱快照（layout／cells／revealMs 与进度）、订单（含已有
// 旧杂物单的快照、交付资格与罚则）、客户、计时、统计、主 RNG 与序号全部原样；不重抽、不重排、不补发。

import type { GameConfig } from './config';
import { createShop, SHOP_RNG_LABEL } from './shop';
import { deriveRng } from './rng';
import type { CatalogMigration, GameState, Order } from './types';

export type CatalogMigrationResult = { ok: true; state: GameState } | { ok: false; detail: string };

/**
 * 41 池判定依据（APPROVED 第 3 项；统筹细则：不缩为 offered/active）：
 * 存档中任何旧杂物实例（仓库、箱内快照；旧杂物不可安装），或存档保留的任何需要旧杂物的订单——
 * 待接、履约、仍在 byId 的终态历史，以及四果迁移记录中的撤销单快照。
 */
export function legacyJunkEvidence(state: GameState, config: GameConfig): { items: number; orders: number } {
  const junk = new Set(config.items.filter((d) => d.kind === 'junk').map((d) => d.id));
  const isJunk = (defId: string): boolean => junk.has(defId) || defId.startsWith('junk_');
  const needsJunk = (order: Order): boolean => order.demands.some((d) => d.kind === 'item' && isJunk(d.defId));
  const items = Object.values(state.inventory.items).filter((it) => it.kind === 'junk' || isJunk(it.defId)).length;
  const kept = [...Object.values(state.orders.byId), ...(state.flags.fruitRuleMigration?.withdrawnOrders ?? [])];
  return { items, orders: kept.filter(needsJunk).length };
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** 无损前提：旧档引用的规则定义在新配置中原样存在，否则不能保证“迁移后机台、订单、尾数与已装效果都不变”。 */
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
    if (kept.basePriceMinor !== def.basePriceMinor) return `物品 ${def.id} 基础价变化，清算与订单价值会改变`;
    if (!sameJson(kept.effects, def.effects)) return `组件 ${def.id} 效果变化`;
  }
  for (const t of legacy.orders.templates) {
    if (!next.orders.templates.some((n) => n.id === t.id)) return `订单模板 ${t.id} 未保留`;
  }
  for (const b of legacy.boxes.types) {
    if (!next.boxes.types.some((n) => n.id === b.id)) return `箱型 ${b.id} 未保留`;
  }
  // 已购旧箱按快照继续揭晓：入场时长必须一致，否则进度含义会变。
  if (state.boxes !== null && legacy.boxes.openMs !== next.boxes.openMs) return '开箱入场时长变化';
  return null;
}

export function migrateCatalogRules(state: GameState, legacy: GameConfig, next: GameConfig): CatalogMigrationResult {
  if (state.configId !== legacy.key) return { ok: false, detail: `存档配置 ${state.configId} 不是旧配置 ${legacy.key}` };
  if (!next.migratesFrom.includes(legacy.key)) return { ok: false, detail: `当前配置 ${next.key} 未声明可从 ${legacy.key} 迁移` };
  if (legacy.shop !== null || next.shop === null) return { ok: false, detail: '只能从旧品质表配置迁到目录版配置' };
  if (state.shop !== null) return { ok: false, detail: '旧配置存档不应已有收购状态' };
  if (state.flags.catalogMigration !== null) return { ok: false, detail: '存档已有目录迁移记录却仍是旧配置' };
  const incompatible = compatibilityError(state, legacy, next);
  if (incompatible !== null) return { ok: false, detail: incompatible };

  const evidence = legacyJunkEvidence(state, next);
  const pool = evidence.items > 0 || evidence.orders > 0 ? 'compat' : 'active';
  const record: CatalogMigration = {
    fromConfigId: legacy.key,
    toConfigId: next.key,
    atSeq: state.seq,
    pool,
    legacyJunkItems: evidence.items,
    legacyJunkOrders: evidence.orders,
  };
  return {
    ok: true,
    state: {
      ...state,
      configId: next.key,
      shop: createShop(deriveRng(state.rng, SHOP_RNG_LABEL), pool, next),
      flags: { ...state.flags, catalogMigration: record },
    },
  };
}
