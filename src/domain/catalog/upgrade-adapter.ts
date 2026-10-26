// 目录升级数据 → 运行时升级规则的显式适配（#120）。目录记录的是已接受 R4 合同的形状
// （UpgradeRecipe.fromLevel/toLevel、平铺 PathLevelEffect、ContractEffect.credit_cost），升级底座与运行时
// 使用路径／等级／相邻边。这里逐字段转换，不强转类型、不把 credit_cost 当旧每局 cost；校验交 check 与升级底座编译。

import type { ComponentEffect, UpgradePathRule, UpgradeRules } from '../config/types';
import type { CatalogData, ContractEffect } from './types';

/** 配置声明的旧版路径（如旧节能 efficiency_legacy）：只有一级，convertTo 为单向转换目标路径（转为其一级）。 */
export interface LegacyPathInput {
  id: string;
  itemDefId: string;
  familyId: string;
  convertTo: string | null;
  effects: ComponentEffect[];
}

/** 合同效果 → 运行时效果：逐类型复制，分数复制为新对象（目录数据深冻结）。 */
export function contractEffect(e: ContractEffect): ComponentEffect {
  const ratio = { num: e.ratio.num, den: e.ratio.den };
  switch (e.kind) {
    case 'credit_cost':
      return { kind: 'credit_cost', ratio };
    case 'yield':
      return { kind: 'yield', ratio };
    case 'recycle':
      return { kind: 'recycle', ratio };
    case 'order_reward':
      return { kind: 'order_reward', ratio };
    case 'reveal':
      return { kind: 'reveal', ratio };
    case 'weight':
      return { kind: 'weight', symbolId: e.symbolId, ratio };
  }
}

/**
 * 目录 8 条增强件路径：路径 ID = 增强件物品 ID，互斥族 = 路径 ID（扩展合同 v2 §1：8 族，三种导向片各自成族）。
 * 等级效果按路径聚合并按等级升序；升级边 fromLevel/toLevel → from/to。新实例默认走同名新路径一级。
 */
export function catalogUpgradeRules(catalog: CatalogData, catalogId: string, legacy: readonly LegacyPathInput[]): UpgradeRules {
  const byPath = new Map<string, Array<{ level: number; effects: ComponentEffect[] }>>();
  for (const row of catalog.levelEffects) {
    const levels = byPath.get(row.pathId) ?? [];
    levels.push({ level: row.level, effects: row.effects.map(contractEffect) });
    byPath.set(row.pathId, levels);
  }
  const paths: UpgradePathRule[] = [...byPath].map(([id, levels]) => ({
    id,
    familyId: id,
    itemDefId: id,
    legacy: false,
    convertTo: null,
    levels: levels.sort((a, b) => a.level - b.level),
  }));
  for (const l of legacy) {
    paths.push({
      id: l.id,
      familyId: l.familyId,
      itemDefId: l.itemDefId,
      legacy: true,
      convertTo: l.convertTo === null ? null : { pathId: l.convertTo, level: 1 },
      levels: [{ level: 1, effects: l.effects.map((e) => ({ ...e, ratio: { ...e.ratio } })) }],
    });
  }
  const dropPath: Record<string, string> = {};
  for (const item of catalog.items) if (item.origin === 'enhancement' && byPath.has(item.id)) dropPath[item.id] = item.id;
  return {
    catalogId,
    paths,
    edges: catalog.recipes.map((e) => ({
      pathId: e.pathId,
      from: e.fromLevel,
      to: e.toLevel,
      recipe: e.recipe.map((m) => ({ itemId: m.itemId, qty: m.qty })),
    })),
    dropPath,
  };
}
