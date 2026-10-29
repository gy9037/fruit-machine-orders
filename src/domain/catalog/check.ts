// 目录与配方数据的一致性检查（#111）。返回错误列表；非空表示数据不可用，不以默认值兜底。
// 只核对数据本身，不编译升级图，也不执行装配、收购或掉落规则。

import { isRatio } from '../math';
import type { CatalogData, CatalogQualityId } from './types';

/** 已批准的数据规模合同：37 活跃品种（29 真实 + 8 增强件）＋ 4 旧杂物。 */
export const ACTIVE_ITEM_COUNT = 37;
export const REAL_ITEM_COUNT = 29;
export const ENHANCEMENT_COUNT = 8;
export const LEGACY_JUNK_COUNT = 4;
/** 已批准完整占格映射的尺寸分布（宽×高 → 品种数）。 */
export const APPROVED_FOOTPRINT_COUNTS: Readonly<Record<string, number>> = {
  '1x1': 17,
  '1x2': 11,
  '1x3': 1,
  '2x2': 3,
  '2x3': 3,
  '3x3': 2,
};
/** 首版每条路径至少须完整的等级（下限，不是上限）；扩展时同时追加效果行与升级边，不改写已有行。 */
export const FIRST_RELEASE_MAX_LEVEL = 3;

const isPositiveInt = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

function duplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) (seen.has(id) ? dup : seen).add(id);
  return [...dup];
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

export function checkCatalog(data: CatalogData): string[] {
  const errors: string[] = [];
  const err = (path: string, message: string): void => {
    errors.push(`${path}: ${message}`);
  };
  const qualityIds = new Set<string>(data.qualities.map((q) => q.id));
  const boxIds = new Set<string>(data.boxes);
  const categoryIds = new Set<string>(data.categories.map((c) => c.id));

  // 身份与计数
  for (const id of duplicates(data.qualities.map((q) => q.id))) err('qualities', `重复 ID ${id}`);
  for (const id of duplicates(data.categories.map((c) => c.id))) err('categories', `重复 ID ${id}`);
  for (const id of duplicates([...data.items.map((i) => i.id), ...data.legacyJunk.map((j) => j.id)])) {
    err('items', `重复 ID ${id}`);
  }
  const realCount = data.items.filter((i) => i.origin === 'real_item').length;
  const enhancementCount = data.items.filter((i) => i.origin === 'enhancement').length;
  if (data.items.length !== ACTIVE_ITEM_COUNT) err('items', `活跃品种应为 ${ACTIVE_ITEM_COUNT}，实为 ${data.items.length}`);
  if (realCount !== REAL_ITEM_COUNT) err('items', `真实物品应为 ${REAL_ITEM_COUNT}，实为 ${realCount}`);
  if (enhancementCount !== ENHANCEMENT_COUNT) err('items', `增强件应为 ${ENHANCEMENT_COUNT}，实为 ${enhancementCount}`);
  if (data.legacyJunk.length !== LEGACY_JUNK_COUNT) {
    err('legacyJunk', `旧杂物应为 ${LEGACY_JUNK_COUNT}，实为 ${data.legacyJunk.length}`);
  }

  // 逐品种字段
  const footprintCounts: Record<string, number> = {};
  for (const item of data.items) {
    const path = `items.${item.id}`;
    if (!qualityIds.has(item.qualityId)) err(`${path}.qualityId`, `未知品质 ${item.qualityId}`);
    if (!categoryIds.has(item.categoryId)) err(`${path}.categoryId`, `未知类别 ${item.categoryId}`);
    if (item.label.trim() === '') err(`${path}.label`, '不能为空');
    const { w, h } = item.footprint;
    if (!isPositiveInt(w) || !isPositiveInt(h)) err(`${path}.footprint`, '宽高必须为正整数');
    else footprintCounts[`${w}x${h}`] = (footprintCounts[`${w}x${h}`] ?? 0) + 1;
    if (!isPositiveInt(item.basePriceMinor)) err(`${path}.basePriceMinor`, '必须为正整数');
    const quota = data.quotaRules[item.origin][item.qualityId];
    if (quota === undefined) err(`${path}.purchaseQuota`, `额度规则缺 ${item.origin}/${item.qualityId}`);
    else if (item.purchaseQuota !== quota) err(`${path}.purchaseQuota`, `应为额度规则值 ${quota}，实为 ${item.purchaseQuota}`);
    if (!isPositiveInt(item.purchaseQuota)) err(`${path}.purchaseQuota`, '必须为正整数');
    if (item.origin === 'enhancement' && item.firstRepairRole !== null) err(`${path}.firstRepairRole`, '增强件不是修理机器件');
    for (const box of data.boxes) {
      const p = item.drop[box];
      if (!isRatio(p) || p.num === 0) err(`${path}.drop.${box}`, '必须为正的精确分数');
    }
    for (const box of Object.keys(item.drop)) {
      if (!boxIds.has(box)) err(`${path}.drop.${box}`, '未知箱型');
    }
  }
  for (const key of new Set([...Object.keys(APPROVED_FOOTPRINT_COUNTS), ...Object.keys(footprintCounts)])) {
    const want = APPROVED_FOOTPRINT_COUNTS[key] ?? 0;
    const got = footprintCounts[key] ?? 0;
    if (want !== got) err('items.footprint', `${key} 应为 ${want} 项，实为 ${got}`);
  }

  // 每箱逐品种精确概率合计为 1（有理数逐项通分，不经浮点）
  for (const box of data.boxes) {
    let num = 0n;
    let den = 1n;
    for (const item of data.items) {
      const p = item.drop[box];
      if (!isRatio(p)) continue;
      num = num * BigInt(p.den) + BigInt(p.num) * den;
      den *= BigInt(p.den);
      const g = gcd(num, den);
      num /= g;
      den /= g;
    }
    if (num !== den) err(`drop.${box}`, `逐品种概率合计为 ${num}/${den}，应为 1`);
  }

  // 旧四杂物：仅兼容定义，额度可追溯
  for (const junk of data.legacyJunk) {
    const path = `legacyJunk.${junk.id}`;
    if (!qualityIds.has(junk.qualityId)) err(`${path}.qualityId`, `未知品质 ${junk.qualityId}`);
    if (!isPositiveInt(junk.basePriceMinor)) err(`${path}.basePriceMinor`, '必须为正整数');
    const quota = data.quotaRules.legacy_junk[junk.qualityId as CatalogQualityId];
    if (quota === undefined || junk.purchaseQuota !== quota) {
      err(`${path}.purchaseQuota`, `应为旧杂物额度规则值 ${quota}，实为 ${junk.purchaseQuota}`);
    }
  }

  // 升级配方：路径为增强件，相邻边唯一且连续，材料只引用普通活跃物品
  const itemById = new Map(data.items.map((i) => [i.id, i]));
  const pathIds = data.items.filter((i) => i.origin === 'enhancement').map((i) => i.id);
  const pathSet = new Set(pathIds);
  const edgeKeys = new Set<string>();
  for (const [index, edge] of data.recipes.entries()) {
    const path = `recipes[${index}]`;
    if (!pathSet.has(edge.pathId)) err(`${path}.pathId`, `不是增强件 ${edge.pathId}`);
    if (!isPositiveInt(edge.fromLevel) || !isPositiveInt(edge.toLevel) || edge.toLevel !== edge.fromLevel + 1) {
      err(path, `必须是相邻正整数等级，实为 ${edge.fromLevel}→${edge.toLevel}`);
    }
    const key = `${edge.pathId}@${edge.fromLevel}`;
    if (edgeKeys.has(key)) err(path, `重复升级边 ${key}`);
    edgeKeys.add(key);
    if (edge.recipe.length === 0) err(`${path}.recipe`, '纯材料配方不能为空');
    for (const id of duplicates(edge.recipe.map((m) => m.itemId))) err(`${path}.recipe`, `重复材料 ${id}`);
    for (const m of edge.recipe) {
      const def = itemById.get(m.itemId);
      if (def === undefined) err(`${path}.recipe.${m.itemId}`, '未知或非活跃物品');
      else if (def.origin === 'enhancement') err(`${path}.recipe.${m.itemId}`, '增强件不能作材料');
      else if (def.firstRepairRole !== null) err(`${path}.recipe.${m.itemId}`, '修理机器必要件不能作材料');
      if (!isPositiveInt(m.qty)) err(`${path}.recipe.${m.itemId}`, `数量必须为正整数，实为 ${m.qty}`);
    }
  }
  for (const pathId of pathIds) {
    for (let from = 1; from < FIRST_RELEASE_MAX_LEVEL; from++) {
      if (!edgeKeys.has(`${pathId}@${from}`)) err(`recipes.${pathId}`, `缺 ${from}→${from + 1} 升级边`);
    }
  }

  // 等级效果合同：每条路径 1..首版最高级各一行
  const levelKeys = new Set<string>();
  for (const [index, row] of data.levelEffects.entries()) {
    const path = `levelEffects[${index}]`;
    if (!pathSet.has(row.pathId)) err(`${path}.pathId`, `不是增强件 ${row.pathId}`);
    if (!isPositiveInt(row.level)) err(`${path}.level`, '必须为正整数');
    const key = `${row.pathId}@${row.level}`;
    if (levelKeys.has(key)) err(path, `重复等级效果 ${key}`);
    levelKeys.add(key);
    if (row.effects.length === 0) err(`${path}.effects`, '不能为空');
    for (const e of row.effects) if (!isRatio(e.ratio) || e.ratio.num === 0) err(`${path}.effects`, `${e.kind} 系数无效`);
  }
  for (const pathId of pathIds) {
    for (let level = 1; level <= FIRST_RELEASE_MAX_LEVEL; level++) {
      if (!levelKeys.has(`${pathId}@${level}`)) err(`levelEffects.${pathId}`, `缺 Lv${level}`);
    }
  }

  // 边与效果双向关联：边两端都有效果行；每路径等级从 Lv1 连续；Lv>1 必有来自前一级的边。
  // 只按实际条目遍历，不按等级数值循环，超大等级也有界。
  for (const [index, edge] of data.recipes.entries()) {
    for (const level of [edge.fromLevel, edge.toLevel]) {
      if (!levelKeys.has(`${edge.pathId}@${level}`)) err(`recipes[${index}]`, `${edge.pathId} 缺 Lv${level} 等级效果`);
    }
  }
  const levelsByPath = new Map<string, number[]>();
  for (const row of data.levelEffects) {
    if (!isPositiveInt(row.level)) continue;
    levelsByPath.set(row.pathId, [...(levelsByPath.get(row.pathId) ?? []), row.level]);
  }
  for (const [pathId, levels] of levelsByPath) {
    const sorted = [...new Set(levels)].sort((a, b) => a - b);
    const gap = sorted.findIndex((level, i) => level !== i + 1);
    if (gap >= 0) err(`levelEffects.${pathId}`, `等级须从 Lv1 连续，Lv${sorted[gap]} 前缺 Lv${gap + 1}`);
  }
  for (const [index, row] of data.levelEffects.entries()) {
    if (!isPositiveInt(row.level) || row.level === 1) continue;
    if (!edgeKeys.has(`${row.pathId}@${row.level - 1}`)) {
      err(`levelEffects[${index}]`, `${row.pathId} Lv${row.level} 缺来自 Lv${row.level - 1} 的升级边`);
    }
  }

  return errors;
}
