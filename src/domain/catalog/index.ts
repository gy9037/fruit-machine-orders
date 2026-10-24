// 37 项目录与纯材料配方的只读查询（#111）。数据在模块加载时深冻结并自检，调用方拿不到可修改的内部引用。
// 尚未接入生产配置、存档、收购清单或升级命令；旧档是否适用 41 池由接入包检测并持久化。

import type { Ratio } from '../math';
import { checkCatalog } from './check';
import { CATALOG_DATA } from './data';
import type {
  CatalogBoxId,
  CatalogData,
  CatalogItemDef,
  LegacyJunkDef,
  PathLevelEffect,
  UpgradeRecipe,
} from './types';

export * from './types';
export * from './check';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const catalogErrors = checkCatalog(CATALOG_DATA);
if (catalogErrors.length > 0) throw new Error(`目录数据无效：\n${catalogErrors.join('\n')}`);

export const CATALOG: CatalogData = deepFreeze(CATALOG_DATA);

const itemById = new Map(CATALOG.items.map((i) => [i.id, i]));
const junkById = new Map(CATALOG.legacyJunk.map((j) => [j.id, j]));
const recipeByKey = new Map(CATALOG.recipes.map((e) => [`${e.pathId}@${e.fromLevel}`, e]));
const effectByKey = new Map(CATALOG.levelEffects.map((e) => [`${e.pathId}@${e.level}`, e]));

const ACTIVE_POOL: readonly string[] = Object.freeze(CATALOG.items.map((i) => i.id));
const LEGACY_COMPAT_POOL: readonly string[] = Object.freeze([...ACTIVE_POOL, ...CATALOG.legacyJunk.map((j) => j.id)]);

export function catalogItem(id: string): CatalogItemDef | null {
  return itemById.get(id) ?? null;
}

export function legacyJunkDef(id: string): LegacyJunkDef | null {
  return junkById.get(id) ?? null;
}

/** 普通箱可掉落的品种：只含 37 活跃品种，旧杂物不新增掉落。 */
export function dropPoolIds(): readonly string[] {
  return ACTIVE_POOL;
}

export function dropProbability(boxId: CatalogBoxId, itemId: string): Ratio | null {
  return itemById.get(itemId)?.drop[boxId] ?? null;
}

/**
 * 周期收购候选池：有旧杂物库存／订单／箱快照的旧档用固定 41 池，其余 37 池。
 * 是否适用由调用方检测存档后传入，本函数不判断存档。
 */
export function purchasePoolIds(hasLegacyJunkData: boolean): readonly string[] {
  return hasLegacyJunkData ? LEGACY_COMPAT_POOL : ACTIVE_POOL;
}

/** 当前等级的下一条升级边；无边即不可升级，返回 null，不插值。 */
export function upgradeRecipe(pathId: string, fromLevel: number): UpgradeRecipe | null {
  return recipeByKey.get(`${pathId}@${fromLevel}`) ?? null;
}

export function pathLevelEffect(pathId: string, level: number): PathLevelEffect | null {
  return effectByKey.get(`${pathId}@${level}`) ?? null;
}
