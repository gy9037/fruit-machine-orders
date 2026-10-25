// 组件材料升级与旧件转换（#120；R4 用户决定：纯材料零币费、相邻一级、等级随物品、卸下保级、旧节能自愿单向转换；
// APPROVED 第 1 项 16 条配方；扩展合同 v2 §2 有边才能升级、§4 成本变化的操作）。纯函数；序号与命令表由 reducer 包裹。
// - 升级只走已配置的相邻边，消耗命令指定的精确材料实例（恰为配方多重集），不扣金币；无边（最高级、旧版路径）拒绝。
// - 待装（仓库）件直接升级；已装件先按升级后的组合核同族／边界／RTP，每分成本改变时原子结清机台余额。
// - 旧版转换只对带 convertTo 的旧版路径，转为目标新版一级；已装件同样核组合并结清。
// 任何拒绝都不消耗材料、不改等级与余额。

import { commitLoadout, loadoutLocked } from './boxes';
import type { Command } from './commands';
import type { GameConfig } from './config';
import type { DomainEvent } from './events';
import type { HandlerResult } from './machine';
import { nextUpgradeStep, pathRule } from './upgrade-rules';
import type { GameState, ItemId, ItemInstance } from './types';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

function fail(reason: Extract<HandlerResult, { ok: false }>['reason'], detail?: string): HandlerResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

function lookup(state: GameState, itemId: unknown): ItemInstance | null {
  if (typeof itemId !== 'string' || !Object.hasOwn(state.inventory.items, itemId)) return null;
  return state.inventory.items[itemId] ?? null;
}

const byId = (a: ItemInstance, b: ItemInstance): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 升级读模型：下一条边、配方逐项持有／需要、默认消耗的材料实例（每种取编号最小者）与缺口。域与 UI 共用。 */
export interface UpgradePlan {
  itemId: ItemId;
  pathId: string;
  level: number;
  /** 下一等级；null 为最高级或旧版路径。 */
  next: number | null;
  legacy: boolean;
  lines: Array<{ itemId: string; qty: number; owned: number }>;
  /** 齐料时的默认实例（按配方顺序、每种按实例编号）；缺料为 null。 */
  materialIds: ItemId[] | null;
}

export function upgradePlan(state: GameState, config: GameConfig, itemId: ItemId): UpgradePlan | null {
  const item = lookup(state, itemId);
  if (item === null || item.upgrade === null || config.upgrades === null) return null;
  const rule = pathRule(config, item.upgrade.pathId);
  const step = nextUpgradeStep(config, item.upgrade);
  const base = { itemId: item.id, pathId: item.upgrade.pathId, level: item.upgrade.level, legacy: rule?.legacy ?? false };
  if (step === null) return { ...base, next: null, lines: [], materialIds: null };
  const warehouse = Object.values(state.inventory.items)
    .filter((it) => it.location === 'warehouse' && it.kind === 'material')
    .sort(byId);
  const picked: ItemId[] = [];
  let complete = true;
  const lines = step.recipe.map((r) => {
    const owned = warehouse.filter((it) => it.defId === r.itemId);
    if (owned.length < r.qty) complete = false;
    else picked.push(...owned.slice(0, r.qty).map((it) => it.id));
    return { itemId: r.itemId, qty: r.qty, owned: owned.length };
  });
  return { ...base, next: step.to.level, lines, materialIds: complete ? picked : null };
}

export function upgradeComponent(state: GameState, cmd: Cmd<'UpgradeComponent'>, config: GameConfig, ref: string): HandlerResult {
  const locked = loadoutLocked(state, config);
  if (locked !== null) return locked;
  if (config.upgrades === null) return fail('E_CONFIG_MISMATCH', '没有组件升级');
  const item = lookup(state, cmd.itemId);
  if (item === null) return fail('E_ITEM_NOT_FOUND', String(cmd.itemId));
  if (item.kind !== 'component' || item.upgrade === null) return fail('E_NOT_COMPONENT', item.id);
  if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
  const step = nextUpgradeStep(config, item.upgrade);
  if (step === null) {
    const legacy = pathRule(config, item.upgrade.pathId)?.legacy === true;
    return fail('E_UPGRADE_UNAVAILABLE', legacy ? `${item.upgrade.pathId} 旧版只能转换` : `${item.upgrade.pathId} Lv${item.upgrade.level} 已是最高级`);
  }

  // 材料：命令给出的精确实例，必须全在仓库、不重复，按品种计数恰等于配方。
  const ids: unknown = cmd.materialIds;
  if (!Array.isArray(ids)) return fail('E_INVALID_PARAMS', 'materialIds');
  if (new Set(ids).size !== ids.length) return fail('E_UPGRADE_MATERIALS', 'materialIds 重复');
  const counts = new Map<string, number>();
  for (const id of ids) {
    const m = lookup(state, id);
    if (m === null) return fail('E_ITEM_NOT_FOUND', String(id));
    if (m.id === item.id) return fail('E_UPGRADE_MATERIALS', `${m.id} 是被升级的组件`);
    if (m.location === 'box') return fail('E_ITEM_IN_BOX', m.id);
    if (m.location === 'installed') return fail('E_ITEM_INSTALLED', m.id);
    if (m.kind !== 'material') return fail('E_UPGRADE_MATERIALS', `${m.id} 不是材料`);
    counts.set(m.defId, (counts.get(m.defId) ?? 0) + 1);
  }
  const want = new Map(step.recipe.map((r) => [r.itemId, r.qty]));
  const mismatch = [...new Set([...want.keys(), ...counts.keys()])].filter((defId) => (want.get(defId) ?? 0) !== (counts.get(defId) ?? 0));
  if (mismatch.length > 0) {
    return fail('E_UPGRADE_MATERIALS', mismatch.map((d) => `${d} ${counts.get(d) ?? 0}/${want.get(d) ?? 0}`).join('，'));
  }

  const items = { ...state.inventory.items };
  for (const id of ids as ItemId[]) delete items[id];
  const upgraded: ItemInstance = { ...item, upgrade: { pathId: item.upgrade.pathId, level: step.to.level } };
  items[item.id] = upgraded;
  const event: DomainEvent = {
    type: 'ComponentUpgraded',
    seq: state.seq + 1,
    itemId: item.id,
    pathId: item.upgrade.pathId,
    from: item.upgrade.level,
    to: step.to.level,
    consumed: [...(ids as ItemId[])],
  };
  if (item.location !== 'installed') {
    return { ok: true, state: { ...state, inventory: { ...state.inventory, items } }, events: [event], ref: item.id };
  }
  const result = commitLoadout(state, config, state.machine.slots, items, ref);
  if (!result.ok) return result;
  return { ok: true, state: result.state, events: [event, ...result.events], ref: item.id };
}

/** 旧版转换读模型：可转换时给出目标路径／等级；不可转换为 null。 */
export function legacyConversion(state: GameState, config: GameConfig, itemId: ItemId): { from: { pathId: string; level: number }; to: { pathId: string; level: number } } | null {
  const item = lookup(state, itemId);
  if (item === null || item.upgrade === null) return null;
  const rule = pathRule(config, item.upgrade.pathId);
  if (rule === null || !rule.legacy || rule.convertTo === null) return null;
  return { from: { ...item.upgrade }, to: { ...rule.convertTo } };
}

export function convertLegacyComponent(state: GameState, cmd: Cmd<'ConvertLegacyComponent'>, config: GameConfig, ref: string): HandlerResult {
  const locked = loadoutLocked(state, config);
  if (locked !== null) return locked;
  if (config.upgrades === null) return fail('E_CONFIG_MISMATCH', '没有组件升级');
  const item = lookup(state, cmd.itemId);
  if (item === null) return fail('E_ITEM_NOT_FOUND', String(cmd.itemId));
  if (item.kind !== 'component' || item.upgrade === null) return fail('E_NOT_COMPONENT', item.id);
  if (item.location === 'box') return fail('E_ITEM_IN_BOX', item.id);
  const conv = legacyConversion(state, config, item.id);
  if (conv === null) return fail('E_NOT_LEGACY', `${item.upgrade.pathId}`);
  const items = { ...state.inventory.items, [item.id]: { ...item, upgrade: { ...conv.to } } };
  const event: DomainEvent = { type: 'ComponentConverted', seq: state.seq + 1, itemId: item.id, from: conv.from, to: conv.to };
  if (item.location !== 'installed') {
    return { ok: true, state: { ...state, inventory: { ...state.inventory, items } }, events: [event], ref: item.id };
  }
  const result = commitLoadout(state, config, state.machine.slots, items, ref);
  if (!result.ok) return result;
  return { ok: true, state: result.state, events: [event, ...result.events], ref: item.id };
}
