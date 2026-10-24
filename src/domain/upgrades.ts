// 组件强化底座：稳定路径／互斥族、等级效果表、相邻升级边与纯材料配方（Issue #108，关联 #101）。
// 纯函数：把外部升级配置编译为只读索引，供后续配置／命令接线使用；本模块未接入运行时装配，不改变玩家行为。
// 等级数、路径与配方数量都来自注入配置，不按公式推算，也不内置待定配方或新品目录。

import { checkComponentEffect } from './config';
import type { ComponentEffect, GameConfig } from './config';

/** 一个等级的完整效果表（不是相对上一级的增量）。 */
export interface UpgradeLevelConfig {
  level: number;
  effects: ComponentEffect[];
}

export interface UpgradePathConfig {
  /** 稳定路径 ID；存档和升级边以此引用，发布后不得改义。 */
  id: string;
  /** 互斥族 ID：同族任意路径、任意等级不可同时安装。与品质、效果类别无关。 */
  familyId: string;
  levels: UpgradeLevelConfig[];
}

export interface RecipeEntry {
  itemId: string;
  qty: number;
}

/** 独立的相邻升级边：from → from + 1，配方只含物品 ID 与正整数数量。 */
export interface UpgradeEdgeConfig {
  pathId: string;
  from: number;
  to: number;
  recipe: RecipeEntry[];
}

export interface UpgradeConfig {
  paths: UpgradePathConfig[];
  edges: UpgradeEdgeConfig[];
}

export interface UpgradeRef {
  pathId: string;
  level: number;
}

export interface UpgradeStep {
  from: UpgradeRef;
  to: UpgradeRef;
  recipe: readonly Readonly<RecipeEntry>[];
}

export type UpgradeLookupError = { ok: false; error: 'unknown_path' | 'unknown_level'; ref: UpgradeRef };

/** 编译后的只读索引。返回值均为冻结对象，调用方无法改动内部数据。 */
export interface UpgradeCatalog {
  /** 冻结的规范化配置（等级升序、边按路径与起点排序），用于扩展差异比对。 */
  readonly config: Readonly<UpgradeConfig>;
  levelEffects(ref: UpgradeRef): { ok: true; effects: readonly Readonly<ComponentEffect>[] } | UpgradeLookupError;
  /** next 为 null 表示该等级没有升级边（最高级或单级旧件），与未知路径／等级区分。 */
  nextUpgrade(ref: UpgradeRef): { ok: true; next: UpgradeStep | null } | UpgradeLookupError;
  /** 两件是否互斥：同一互斥族即互斥（含同路径不同等级）。 */
  exclusive(a: UpgradeRef, b: UpgradeRef): { ok: true; exclusive: boolean } | UpgradeLookupError;
  /** 按顺序找到第一对互斥件；无冲突返回 null。 */
  findConflict(refs: readonly UpgradeRef[]): { ok: true; conflict: readonly [UpgradeRef, UpgradeRef] | null } | UpgradeLookupError;
}

export type UpgradeCompileResult = { ok: true; catalog: UpgradeCatalog } | { ok: false; errors: string[] };

/** 材料与效果引用的外部目录。itemIds 由物品目录注入；效果按 config 的现有组件规则校验。 */
export interface UpgradeCatalogContext {
  config: GameConfig;
  itemIds: Iterable<string>;
}

const CONFIG_KEYS = ['paths', 'edges'];
const PATH_KEYS = ['id', 'familyId', 'levels'];
const LEVEL_KEYS = ['level', 'effects'];
const EDGE_KEYS = ['pathId', 'from', 'to', 'recipe'];
const RECIPE_KEYS = ['itemId', 'qty'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const edgeKey = (pathId: string, from: number): string => `${pathId}\u0000${from}`;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** 校验并编译升级配置。任一错误即整体拒绝，不跳过坏条目、不补默认值。 */
export function compileUpgradeCatalog(input: UpgradeConfig, context: UpgradeCatalogContext): UpgradeCompileResult {
  const errors: string[] = [];
  const err = (path: string, message: string): void => {
    errors.push(`${path}: ${message}`);
  };
  const onlyKeys = (path: string, obj: Record<string, unknown>, keys: readonly string[]): void => {
    for (const key of Object.keys(obj)) if (!keys.includes(key)) err(`${path}.${key}`, '未知字段');
  };
  const list = (path: string, value: unknown): unknown[] => {
    if (Array.isArray(value)) return value;
    err(path, '必须是数组');
    return [];
  };
  const objects = (path: string, value: unknown): Array<[string, Record<string, unknown>]> =>
    list(path, value).flatMap((item, i): Array<[string, Record<string, unknown>]> => {
      if (isObject(item)) return [[`${path}[${i}]`, item]];
      err(`${path}[${i}]`, '必须是对象');
      return [];
    });

  const raw: unknown = input;
  if (!isObject(raw)) return { ok: false, errors: ['upgrades: 必须是对象'] };
  onlyKeys('upgrades', raw, CONFIG_KEYS);
  const itemIds = new Set(context.itemIds);

  // 路径与等级
  const pathLevels = new Map<string, Set<number>>();
  const paths: UpgradePathConfig[] = [];
  for (const [path, p] of objects('upgrades.paths', raw.paths)) {
    onlyKeys(path, p, PATH_KEYS);
    if (!isId(p.id)) err(`${path}.id`, `必须是非空字符串，实际为 ${JSON.stringify(p.id)}`);
    if (!isId(p.familyId)) err(`${path}.familyId`, `必须是非空字符串，实际为 ${JSON.stringify(p.familyId)}`);
    const levels: UpgradeLevelConfig[] = [];
    const seen = new Set<number>();
    for (const [lpath, l] of objects(`${path}.levels`, p.levels)) {
      onlyKeys(lpath, l, LEVEL_KEYS);
      if (!isPositiveInt(l.level)) {
        err(`${lpath}.level`, `必须是正整数，实际为 ${JSON.stringify(l.level)}`);
        continue;
      }
      if (seen.has(l.level)) err(`${lpath}.level`, `重复等级 ${l.level}`);
      seen.add(l.level);
      const effects = list(`${lpath}.effects`, l.effects) as ComponentEffect[];
      if (Array.isArray(l.effects) && effects.length === 0) err(`${lpath}.effects`, '至少需要一条效果');
      const effectKeys = new Set<string>();
      effects.forEach((effect, k) => {
        const epath = `${lpath}.effects[${k}]`;
        const found = checkComponentEffect(context.config, effect, epath);
        errors.push(...found);
        if (found.length > 0) return;
        // 现有组件每类效果至多一条（导向按图案）；重复会让合成口径含糊，直接拒绝。
        const key = effect.kind === 'weight' ? `weight:${effect.symbolId}` : effect.kind;
        if (effectKeys.has(key)) err(epath, `同一等级重复效果 ${key}`);
        effectKeys.add(key);
      });
      levels.push({ level: l.level, effects });
    }
    if (Array.isArray(p.levels) && p.levels.length === 0) err(`${path}.levels`, '至少需要一个等级');
    // 等级必须从 1 起连续；不限定最高级，扩展只追加更高等级。
    const max = Math.max(0, ...seen);
    for (let k = 1; k <= max; k++) if (!seen.has(k)) err(`${path}.levels`, `缺少等级 ${k}`);
    if (!isId(p.id) || !isId(p.familyId)) continue;
    if (pathLevels.has(p.id)) {
      err(`${path}.id`, `重复路径 ID ${p.id}`);
      continue;
    }
    pathLevels.set(p.id, seen);
    paths.push({ id: p.id, familyId: p.familyId, levels: levels.sort((a, b) => a.level - b.level) });
  }

  // 升级边与配方
  const edges = new Map<string, UpgradeEdgeConfig>();
  for (const [path, e] of objects('upgrades.edges', raw.edges)) {
    onlyKeys(path, e, EDGE_KEYS);
    const levels = isId(e.pathId) ? pathLevels.get(e.pathId) : undefined;
    if (levels === undefined) err(`${path}.pathId`, `引用了不存在的路径 ${JSON.stringify(e.pathId)}`);
    const from = isPositiveInt(e.from) ? e.from : null;
    const to = isPositiveInt(e.to) ? e.to : null;
    if (from === null) err(`${path}.from`, `必须是正整数，实际为 ${JSON.stringify(e.from)}`);
    if (to === null) err(`${path}.to`, `必须是正整数，实际为 ${JSON.stringify(e.to)}`);
    if (from !== null && to !== null) {
      if (to !== from + 1) err(`${path}.to`, `只允许相邻升级 ${from}→${from + 1}，实际 ${from}→${to}`);
      if (levels !== undefined && !levels.has(from)) err(`${path}.from`, `路径 ${String(e.pathId)} 没有等级 ${from}`);
      if (levels !== undefined && !levels.has(to)) err(`${path}.to`, `路径 ${String(e.pathId)} 没有目标等级 ${to}`);
    }
    const recipe: RecipeEntry[] = [];
    const materials = new Set<string>();
    for (const [rpath, r] of objects(`${path}.recipe`, e.recipe)) {
      onlyKeys(rpath, r, RECIPE_KEYS);
      if (!isId(r.itemId)) err(`${rpath}.itemId`, `必须是非空字符串，实际为 ${JSON.stringify(r.itemId)}`);
      else if (!itemIds.has(r.itemId)) err(`${rpath}.itemId`, `引用了不存在的物品 ${r.itemId}`);
      else if (materials.has(r.itemId)) err(`${rpath}.itemId`, `重复材料 ${r.itemId}`);
      if (!isPositiveInt(r.qty)) err(`${rpath}.qty`, `必须是正整数，实际为 ${JSON.stringify(r.qty)}`);
      if (isId(r.itemId) && isPositiveInt(r.qty)) {
        materials.add(r.itemId);
        recipe.push({ itemId: r.itemId, qty: r.qty });
      }
    }
    if (Array.isArray(e.recipe) && e.recipe.length === 0) err(`${path}.recipe`, '至少需要一种材料');
    if (levels === undefined || from === null || to === null) continue;
    const pathId = e.pathId as string;
    const key = edgeKey(pathId, from);
    if (edges.has(key)) {
      err(path, `重复升级边 ${pathId} ${from}→${to}`);
      continue;
    }
    edges.set(key, { pathId, from, to, recipe });
  }

  // 断链：除最高级外每一级都必须有通往下一级的边，否则更高等级不可达。
  for (const p of paths) {
    const top = p.levels.length;
    for (let k = 1; k < top; k++) {
      if (!edges.has(edgeKey(p.id, k))) err('upgrades.edges', `路径 ${p.id} 缺少升级边 ${k}→${k + 1}`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  const sortedEdges = [...edges.values()].sort((a, b) => byString(a.pathId, b.pathId) || a.from - b.from);
  return { ok: true, catalog: buildCatalog(structuredClone({ paths, edges: sortedEdges })) };
}

function buildCatalog(data: UpgradeConfig): UpgradeCatalog {
  const config = deepFreeze(data);
  const pathById = new Map(config.paths.map((p) => [p.id, p]));
  const edgeByKey = new Map(config.edges.map((e) => [edgeKey(e.pathId, e.from), e]));

  const lookup = (ref: UpgradeRef): { ok: true; path: UpgradePathConfig; level: UpgradeLevelConfig } | UpgradeLookupError => {
    const path = pathById.get(ref.pathId);
    if (path === undefined) return { ok: false, error: 'unknown_path', ref };
    const level = path.levels.find((l) => l.level === ref.level);
    if (level === undefined) return { ok: false, error: 'unknown_level', ref };
    return { ok: true, path, level };
  };

  const exclusive: UpgradeCatalog['exclusive'] = (a, b) => {
    const la = lookup(a);
    if (!la.ok) return la;
    const lb = lookup(b);
    if (!lb.ok) return lb;
    return { ok: true, exclusive: la.path.familyId === lb.path.familyId };
  };

  return Object.freeze({
    config,
    levelEffects(ref: UpgradeRef) {
      const found = lookup(ref);
      return found.ok ? { ok: true as const, effects: found.level.effects } : found;
    },
    nextUpgrade(ref: UpgradeRef) {
      const found = lookup(ref);
      if (!found.ok) return found;
      const edge = edgeByKey.get(edgeKey(ref.pathId, ref.level));
      if (edge === undefined) return { ok: true as const, next: null };
      const next: UpgradeStep = {
        from: { pathId: edge.pathId, level: edge.from },
        to: { pathId: edge.pathId, level: edge.to },
        recipe: edge.recipe,
      };
      return { ok: true as const, next: deepFreeze(next) };
    },
    exclusive,
    findConflict(refs: readonly UpgradeRef[]) {
      // 先确认全部引用有效，未知件不被已发现的冲突掩盖。
      for (const ref of refs) {
        const found = lookup(ref);
        if (!found.ok) return found;
      }
      for (let i = 0; i < refs.length; i++) {
        for (let j = i + 1; j < refs.length; j++) {
          const r = exclusive(refs[i]!, refs[j]!);
          if (!r.ok) return r;
          if (r.exclusive) {
            const pair = deepFreeze([{ ...refs[i]! }, { ...refs[j]! }] as const);
            return { ok: true as const, conflict: pair };
          }
        }
      }
      return { ok: true as const, conflict: null };
    },
  });
}

// ── 扩展兼容 ──────────────────────────────────────────

/** 新配置相对已发布配置的不兼容改动。追加路径、等级和边不算漂移。 */
export type UpgradeDrift =
  | { kind: 'path_removed'; pathId: string }
  | { kind: 'family_changed'; pathId: string; from: string; to: string }
  | { kind: 'level_removed'; pathId: string; level: number }
  | { kind: 'effects_changed'; pathId: string; level: number }
  | { kind: 'edge_removed'; pathId: string; from: number }
  | { kind: 'recipe_changed'; pathId: string; from: number };

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** 效果按类型（导向按图案）排序、系数约分后比较；同值不同写法（9000/10000 与 9/10）不算改动。 */
function effectsSignature(effects: readonly ComponentEffect[]): string {
  return effects
    .map((e) => {
      const g = gcd(e.ratio.num, e.ratio.den) || 1;
      return `${e.kind}:${e.kind === 'weight' ? e.symbolId : ''}:${e.ratio.num / g}/${e.ratio.den / g}`;
    })
    .sort(byString)
    .join('|');
}

function recipeSignature(recipe: readonly RecipeEntry[]): string {
  return recipe
    .map((r) => `${r.itemId}\u0000${r.qty}`)
    .sort(byString)
    .join('|');
}

/** 对比两份已编译配置：旧路径身份、等级效果、已有边与配方必须原样保留。 */
export function diffUpgradeCatalogs(previous: UpgradeCatalog, next: UpgradeCatalog): UpgradeDrift[] {
  const drift: UpgradeDrift[] = [];
  const nextPaths = new Map(next.config.paths.map((p) => [p.id, p]));
  for (const old of previous.config.paths) {
    const cur = nextPaths.get(old.id);
    if (cur === undefined) {
      drift.push({ kind: 'path_removed', pathId: old.id });
      continue;
    }
    if (cur.familyId !== old.familyId) drift.push({ kind: 'family_changed', pathId: old.id, from: old.familyId, to: cur.familyId });
    for (const level of old.levels) {
      const found = cur.levels.find((l) => l.level === level.level);
      if (found === undefined) drift.push({ kind: 'level_removed', pathId: old.id, level: level.level });
      else if (effectsSignature(found.effects) !== effectsSignature(level.effects)) {
        drift.push({ kind: 'effects_changed', pathId: old.id, level: level.level });
      }
    }
  }
  const nextEdges = new Map(next.config.edges.map((e) => [edgeKey(e.pathId, e.from), e]));
  for (const old of previous.config.edges) {
    const cur = nextEdges.get(edgeKey(old.pathId, old.from));
    if (cur === undefined) drift.push({ kind: 'edge_removed', pathId: old.pathId, from: old.from });
    else if (recipeSignature(cur.recipe) !== recipeSignature(old.recipe)) {
      drift.push({ kind: 'recipe_changed', pathId: old.pathId, from: old.from });
    }
  }
  return drift;
}
