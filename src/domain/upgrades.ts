// 组件强化底座：稳定路径／互斥族、等级效果表、相邻升级边与纯材料配方（Issue #108，关联 #101）。
// 纯函数：把外部升级配置编译为只读索引。运行时规则（#120）经 upgrade-rules.ts 把配置中的路径／边交本模块编译校验。
// 等级数、路径与配方数量都来自注入配置，不按公式推算，也不内置待定配方或新品目录。
// 编译边界只读取已校验字段并重建规范数据，不透传输入对象；系数统一约分，查询、执行与兼容比较用同一表示。

import { checkComponentEffect } from './config/check';
import type { ComponentEffect, GameConfig } from './config/types';
import { BP_DEN, isRatio } from './math';
import type { Ratio } from './math';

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

/** 编译后的只读索引。成功查询返回的数据均为冻结的内部副本，调用方无法改动索引。 */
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
const RATIO_KEYS = ['num', 'den'];
/** 每种效果允许的字段；类型为 Record 以随 ComponentEffect 同步，新效果类型需要程序支持才可编译。 */
const EFFECT_KEYS: Record<ComponentEffect['kind'], readonly string[]> = {
  cost: ['kind', 'ratio'],
  credit_cost: ['kind', 'ratio'],
  yield: ['kind', 'ratio'],
  recycle: ['kind', 'ratio'],
  order_reward: ['kind', 'ratio'],
  reveal: ['kind', 'ratio'],
  weight: ['kind', 'ratio', 'symbolId'],
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const edgeKey = (pathId: string, from: number): string => JSON.stringify([pathId, from]);

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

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
  /** 报告未知字段，返回是否全部字段都允许。 */
  const onlyKeys = (path: string, obj: Record<string, unknown>, keys: readonly string[]): boolean => {
    let ok = true;
    for (const key of Object.keys(obj)) {
      if (!keys.includes(key)) {
        err(`${path}.${key}`, '未知字段');
        ok = false;
      }
    }
    return ok;
  };
  /** 按下标遍历（稀疏数组的空洞同样报错），非数组或空数组按 emptyMessage 报告。 */
  const objects = (path: string, value: unknown, emptyMessage?: string): Array<[string, Record<string, unknown>]> => {
    if (!Array.isArray(value)) {
      err(path, '必须是数组');
      return [];
    }
    if (value.length === 0 && emptyMessage !== undefined) err(path, emptyMessage);
    const out: Array<[string, Record<string, unknown>]> = [];
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i];
      if (isObject(item)) out.push([`${path}[${i}]`, item]);
      else err(`${path}[${i}]`, '必须是对象');
    }
    return out;
  };
  /** 读取 {num, den}，约分后返回；标量效果另须能被现有万分比合成安全执行。 */
  const readRatio = (path: string, value: unknown, scalar: boolean): Ratio | null => {
    if (!isObject(value)) {
      err(path, '必须是对象 {num, den}');
      return null;
    }
    if (!onlyKeys(path, value, RATIO_KEYS)) return null;
    const raw = { num: value.num, den: value.den };
    if (!isRatio(raw)) {
      err(path, `必须是分母为正的非负安全整数分数，实际为 ${JSON.stringify(raw)}`);
      return null;
    }
    const g = gcd(raw.num, raw.den);
    const ratio = { num: raw.num / g, den: raw.den / g };
    // components.compose 自 BP_DEN 起逐件 scaleFloor；单件即溢出的系数无法执行，编译时拒绝。
    if (scalar && !Number.isSafeInteger(BP_DEN * ratio.num)) {
      err(path, `约分后 ${ratio.num}/${ratio.den} 超出现有结算的安全整数范围`);
      return null;
    }
    return ratio;
  };
  const readEffect = (path: string, value: unknown): ComponentEffect | null => {
    if (!isObject(value)) {
      err(path, '效果必须是对象');
      return null;
    }
    const kind = value.kind;
    if (typeof kind !== 'string' || !Object.hasOwn(EFFECT_KEYS, kind)) {
      err(path, `未知效果类型 ${JSON.stringify(kind)}`);
      return null;
    }
    const k = kind as ComponentEffect['kind'];
    const keysOk = onlyKeys(path, value, EFFECT_KEYS[k]);
    const ratio = readRatio(`${path}.ratio`, value.ratio, k !== 'weight');
    let effect: ComponentEffect | null = null;
    if (k === 'weight') {
      if (!isId(value.symbolId)) err(`${path}.symbolId`, `必须是非空字符串，实际为 ${JSON.stringify(value.symbolId)}`);
      else if (ratio !== null) effect = { kind: k, symbolId: value.symbolId, ratio };
    } else if (ratio !== null) {
      effect = { kind: k, ratio };
    }
    if (effect === null || !keysOk) return null;
    const found = checkComponentEffect(context.config, effect, path);
    errors.push(...found);
    return found.length === 0 ? effect : null;
  };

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
    for (const [lpath, l] of objects(`${path}.levels`, p.levels, '至少需要一个等级')) {
      onlyKeys(lpath, l, LEVEL_KEYS);
      if (!isPositiveInt(l.level)) {
        err(`${lpath}.level`, `必须是正整数，实际为 ${JSON.stringify(l.level)}`);
        continue;
      }
      if (seen.has(l.level)) err(`${lpath}.level`, `重复等级 ${l.level}`);
      seen.add(l.level);
      const effects: ComponentEffect[] = [];
      const effectKeys = new Set<string>();
      const rawEffects = l.effects;
      if (!Array.isArray(rawEffects)) err(`${lpath}.effects`, '必须是数组');
      else if (rawEffects.length === 0) err(`${lpath}.effects`, '至少需要一条效果');
      else {
        for (let k = 0; k < rawEffects.length; k++) {
          const epath = `${lpath}.effects[${k}]`;
          const effect = readEffect(epath, rawEffects[k]);
          if (effect === null) continue;
          // 现有组件每类效果至多一条（导向按图案）；重复会让合成口径含糊，直接拒绝。
          const key = effect.kind === 'weight' ? `weight:${effect.symbolId}` : effect.kind;
          if (effectKeys.has(key)) err(epath, `同一等级重复效果 ${key}`);
          effectKeys.add(key);
          effects.push(effect);
        }
      }
      levels.push({ level: l.level, effects });
    }
    // 等级必须从 1 起连续；不限定最高级。按已提供条目找缺口，复杂度只随条目数增长。
    let prev = 0;
    for (const level of [...seen].sort((a, b) => a - b)) {
      if (level > prev + 1) err(`${path}.levels`, level - 1 === prev + 1 ? `缺少等级 ${prev + 1}` : `缺少等级 ${prev + 1}—${level - 1}`);
      prev = level;
    }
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
    for (const [rpath, r] of objects(`${path}.recipe`, e.recipe, '至少需要一种材料')) {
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
  return { ok: true, catalog: buildCatalog({ paths, edges: sortedEdges }) };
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
            // 只复制自身字段：调用方对象上的附加数据不进入结果，也不被冻结。
            const a = refs[i]!;
            const b = refs[j]!;
            const pair = deepFreeze([{ pathId: a.pathId, level: a.level }, { pathId: b.pathId, level: b.level }] as const);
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

/** 效果按类型（导向按图案）排序后结构化比较；系数编译时已约分，9000/10000 与 9/10 表示相同。 */
function effectsSignature(effects: readonly ComponentEffect[]): string {
  const tuples = effects.map((e) => JSON.stringify([e.kind, e.kind === 'weight' ? e.symbolId : null, e.ratio.num, e.ratio.den]));
  return JSON.stringify(tuples.sort(byString));
}

/** 配方按条目结构化序列化后排序比较；ID 中的分隔符不会造成两份不同配方签名相同。 */
function recipeSignature(recipe: readonly RecipeEntry[]): string {
  return JSON.stringify(recipe.map((r) => JSON.stringify([r.itemId, r.qty])).sort(byString));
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
