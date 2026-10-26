// 升级模式运行时规则（#120）：把 GameConfig.upgrades 交升级底座（upgrades.ts）编译校验，并提供实例路径／等级、
// 效果、互斥族与下一条升级边的查询。纯函数；编译结果按配置对象缓存，配置对象不可变。
// 品质不是等级：实例的 quality 不随升级改变；等级与路径身份写在 ItemInstance.upgrade。

import type { ComponentEffect, GameConfig, UpgradePathRule, UpgradeRules } from './config/types';
import type { ItemInstance } from './types';
import { compileUpgradeCatalog } from './upgrades';
import type { UpgradeCatalog, UpgradeConfig, UpgradeRef, UpgradeStep } from './upgrades';

/** 升级底座的输入形状：路径（含族与等级效果）与相邻边。 */
export function upgradeConfigOf(rules: UpgradeRules): UpgradeConfig {
  return {
    paths: rules.paths.map((p) => ({ id: p.id, familyId: p.familyId, levels: p.levels.map((l) => ({ level: l.level, effects: l.effects })) })),
    edges: rules.edges.map((e) => ({ pathId: e.pathId, from: e.from, to: e.to, recipe: e.recipe })),
  };
}

const compiled = new WeakMap<UpgradeRules, UpgradeCatalog>();

/** 配置中的升级规则编译结果；配置未通过 checkUpgradeRules 时抛错（启动前已拒绝，运行时不应发生）。 */
export function upgradeCatalog(config: GameConfig): UpgradeCatalog | null {
  const rules = config.upgrades;
  if (rules === null) return null;
  const hit = compiled.get(rules);
  if (hit !== undefined) return hit;
  const result = compileUpgradeCatalog(upgradeConfigOf(rules), { config, itemIds: config.items.map((d) => d.id) });
  if (!result.ok) throw new Error(`升级规则无效：${result.errors.join('；')}`);
  compiled.set(rules, result.catalog);
  return result.catalog;
}

/**
 * 升级规则的配置校验（validateConfig 调用）：底座编译（等级连续、相邻边、材料存在、效果白名单与边界），
 * 再核路径本体、旧版路径与转换目标、新实例默认路径与配方材料种类。
 */
export function checkUpgradeRules(config: GameConfig): string[] {
  const rules = config.upgrades;
  if (rules === null) return [];
  const errors: string[] = [];
  const err = (path: string, message: string): void => {
    errors.push(`${path}: ${message}`);
  };
  if (config.catalogId === null) err('params.COMPONENT_UPGRADES', '升级模式只能与目录版同时启用');
  if (rules.catalogId !== config.catalogId) err('params.COMPONENT_UPGRADES.catalog', `与 ITEM_CATALOG ${String(config.catalogId)} 不一致`);
  const result = compileUpgradeCatalog(upgradeConfigOf(rules), { config, itemIds: config.items.map((d) => d.id) });
  if (!result.ok) errors.push(...result.errors);
  const defById = new Map(config.items.map((d) => [d.id, d]));
  const pathById = new Map(rules.paths.map((p) => [p.id, p]));
  for (const p of rules.paths) {
    const path = `upgrades.paths.${p.id}`;
    const def = defById.get(p.itemDefId);
    if (def === undefined || def.kind !== 'component') err(path, `本体 ${p.itemDefId} 不是组件定义`);
    if (p.legacy) {
      if (p.levels.length !== 1) err(path, '旧版路径只能有一级');
      if (rules.edges.some((e) => e.pathId === p.id)) err(path, '旧版路径不能有升级边（转换另走单独命令）');
      if (p.convertTo !== null) {
        const target = pathById.get(p.convertTo.pathId);
        if (target === undefined || target.legacy) err(`${path}.convertTo`, `转换目标 ${p.convertTo.pathId} 不是新版路径`);
        else {
          if (target.familyId !== p.familyId) err(`${path}.convertTo`, '转换目标必须与旧版同族');
          if (target.itemDefId !== p.itemDefId) err(`${path}.convertTo`, '转换目标必须是同一本体');
          if (!target.levels.some((l) => l.level === p.convertTo?.level)) err(`${path}.convertTo`, `目标没有等级 ${p.convertTo.level}`);
        }
      }
    } else if (p.convertTo !== null) {
      err(path, '只有旧版路径可以转换（单向）');
    }
  }
  for (const def of config.items) {
    if (def.kind !== 'component') continue;
    const pathId = rules.dropPath[def.id];
    const target = pathId === undefined ? undefined : pathById.get(pathId);
    if (target === undefined || target.legacy || target.itemDefId !== def.id) err(`upgrades.dropPath.${def.id}`, '组件必须有同本体的新版默认路径');
    if (def.effects.length > 0) err(`items.${def.id}`, '升级模式下组件效果只来自路径等级表');
  }
  for (const e of rules.edges) {
    for (const m of e.recipe) {
      if (defById.get(m.itemId)?.kind !== 'material') err(`upgrades.edges.${e.pathId}@${e.from}`, `配方材料 ${m.itemId} 不是材料`);
    }
  }
  return errors;
}

export function pathRule(config: GameConfig, pathId: string): UpgradePathRule | null {
  return config.upgrades?.paths.find((p) => p.id === pathId) ?? null;
}

/** 新掉落／教程组件实例的路径与等级；非升级模式或非组件为 null。 */
export function newInstanceUpgrade(config: GameConfig, defId: string): ItemInstance['upgrade'] {
  const rules = config.upgrades;
  if (rules === null) return null;
  if (config.items.find((d) => d.id === defId)?.kind !== 'component') return null;
  const pathId = rules.dropPath[defId];
  if (pathId === undefined) throw new Error(`newInstanceUpgrade: ${defId} 没有默认路径`);
  return { pathId, level: 1 };
}

/** 实例当前生效效果：升级模式按 upgrade 路径／等级；旧配置按定义。引用无效时抛错（不变量会先拦）。 */
export function componentEffects(config: GameConfig, item: ItemInstance): readonly ComponentEffect[] {
  if (config.upgrades === null) return config.items.find((d) => d.id === item.defId)?.effects ?? [];
  const ref = item.upgrade;
  if (ref === null) throw new Error(`componentEffects: 组件 ${item.id} 没有路径／等级`);
  const found = upgradeCatalog(config)?.levelEffects(ref);
  if (found === undefined || !found.ok) throw new Error(`componentEffects: ${item.id} 引用了不存在的 ${ref.pathId} Lv${ref.level}`);
  return found.effects;
}

/** 实例的互斥族；旧配置或非组件为 null（旧配置只按 defId 去重）。 */
export function familyOf(config: GameConfig, item: ItemInstance): string | null {
  if (item.upgrade === null) return null;
  return pathRule(config, item.upgrade.pathId)?.familyId ?? null;
}

/** 下一条相邻升级边；最高级或旧版路径为 null。 */
export function nextUpgradeStep(config: GameConfig, ref: UpgradeRef): UpgradeStep | null {
  const found = upgradeCatalog(config)?.nextUpgrade(ref);
  return found !== undefined && found.ok ? found.next : null;
}
