// 组件效果：合成系数、导向权重归一化与 RTP 安装上限（docs/plan/01-system.md §7.3；02-economy.md §6；06-tech.md §7.3）。
// 纯函数。只读槽位与实例，不改状态；机台、回收、订单、搜箱在各自执行点调用并快照结果。
// #120 升级模式：效果按实例路径／等级（upgrade-rules），每分成本 credit_cost 精确有理合成（不走逐件万分比 floor），
// 同族互斥另判；yield／recycle／order_reward／reveal 仍按既有逐件 floor 合成，权重仍精确归一。

import type { ComponentEffect, GameConfig, ItemDef } from './config';
import { BP_DEN, bpRatio, scaleFloor } from './math';
import { componentEffects, familyOf } from './upgrade-rules';
import type { Ratio } from './math';
import type { AppliedModifier, GameState, ItemId, ItemInstance, ModifierLayer, SlotId, SymbolId } from './types';

/** 当前或候选槽位下的生效组件，按 defId 字典序（同 defId 再按实例 ID）排列。 */
export interface InstalledComponent {
  item: ItemInstance;
  def: ItemDef;
  /** 该实例当前生效效果：升级模式按路径／等级，旧配置按定义。 */
  effects: readonly ComponentEffect[];
}

export interface Modifiers {
  /** 万分比合成系数：每乘一件以 scaleFloor 向下取整。cost 只在旧配置出现（升级模式恒 1）。 */
  cost: Ratio;
  /**
   * 升级模式（#120）的每分成本乘数 Π credit_cost 与每分成本 BET_COIN_MINOR × 乘数（最小单位／分），
   * 均为 BigInt 精确约分的有理数；旧配置为 null。
   */
  creditFactor: Ratio | null;
  creditRate: Ratio | null;
  yield: Ratio;
  recycle: Ratio;
  orderReward: Ratio;
  reveal: Ratio;
  /** 与 machine.cells 对应的生效整数权重（无导向件时为基础权重本身）。 */
  weights: number[];
  /** 是否有导向件改变了落点权重。 */
  weightsModified: boolean;
  /** 本组合中每件组件的每条效果，按合成顺序。 */
  applied: AppliedModifier[];
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function installedComponents(
  slots: Record<SlotId, ItemId | null>,
  items: Record<ItemId, ItemInstance>,
  config: GameConfig,
): InstalledComponent[] {
  const out: InstalledComponent[] = [];
  for (const itemId of Object.values(slots)) {
    if (itemId === null) continue;
    const item = items[itemId];
    const def = config.items.find((d) => d.id === item?.defId);
    if (item === undefined || def === undefined || def.kind !== 'component') {
      throw new Error(`installedComponents: 槽引用 ${itemId} 不是有效组件`);
    }
    out.push({ item, def, effects: componentEffects(config, item) });
  }
  return out.sort((a, b) => byString(a.def.id, b.def.id) || byString(a.item.id, b.item.id));
}

/** 本局生效组件实例快照，按槽位配置顺序。 */
export function componentSnapshot(state: GameState, config: GameConfig): ItemId[] {
  return config.components.slots.map((slot) => state.machine.slots[slot] ?? null).filter((id): id is ItemId => id !== null);
}

type ScalarLayer = Exclude<ModifierLayer, 'weight' | 'credit_cost'>;

function compose(installed: readonly InstalledComponent[], layer: ScalarLayer): Ratio {
  let bp = BP_DEN;
  for (const { effects } of installed) {
    for (const e of effects) if (e.kind === layer) bp = scaleFloor(bp, e.ratio);
  }
  return bpRatio(bp);
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** BigInt 约分后转安全整数分数；超出安全整数抛错（配置／组合错误，不近似）。 */
function exactRatio(num: bigint, den: bigint, what: string): Ratio {
  const g = num === 0n ? den : gcd(num, den);
  const n = num / g;
  const d = den / g;
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || d > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`${what}: ${n}/${d} 超出安全整数`);
  return { num: Number(n), den: Number(d) };
}

/** 每分成本乘数 Π credit_cost（精确）；没有 credit_cost 效果时为 1。 */
function creditFactorOf(installed: readonly InstalledComponent[]): Ratio {
  let num = 1n;
  let den = 1n;
  for (const { effects } of installed) {
    for (const e of effects) {
      if (e.kind !== 'credit_cost') continue;
      num *= BigInt(e.ratio.num);
      den *= BigInt(e.ratio.den);
    }
  }
  return exactRatio(num, den, 'creditFactor');
}

/** 每分成本（最小单位／分）= BET_COIN_MINOR × 乘数，精确约分。 */
export function creditRateFor(config: GameConfig, factor: Ratio): Ratio {
  return exactRatio(BigInt(config.machine.bet.coinMinor) * BigInt(factor.num), BigInt(factor.den), 'creditRate');
}

/**
 * 导向权重：每格 = 基础权重 × 命中该格图案的因子分子 × 其余因子分母（补齐公分母），再约去全体公因子。
 * 不逐步取整，概率精确等于 base × Π ratio 归一化；结果超出安全整数时抛错（配置错误），不近似。
 */
export function effectiveWeights(
  config: GameConfig,
  base: readonly number[],
  factors: ReadonlyArray<{ symbolId: SymbolId; ratio: Ratio }>,
): number[] {
  if (factors.length === 0) return [...base];
  const raw = config.machine.cells.map((cell, i) => {
    let w = BigInt(base[i] ?? 0);
    for (const f of factors) w *= BigInt(f.symbolId === cell.symbolId ? f.ratio.num : f.ratio.den);
    return w;
  });
  const g = raw.reduce((acc, w) => gcd(acc, w), 0n);
  const reduced = g === 0n ? raw : raw.map((w) => w / g);
  const total = reduced.reduce((a, w) => a + w, 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`effectiveWeights: 权重和 ${total} 超出安全整数`);
  return reduced.map(Number);
}

export function computeModifiers(installed: readonly InstalledComponent[], config: GameConfig): Modifiers {
  const applied: AppliedModifier[] = [];
  const factors: Array<{ symbolId: SymbolId; ratio: Ratio }> = [];
  for (const { item, def, effects } of installed) {
    for (const e of effects) {
      applied.push({ itemId: item.id, defId: def.id, layer: e.kind, ratio: { num: e.ratio.num, den: e.ratio.den }, symbolId: weightTarget(e) });
      if (e.kind === 'weight') factors.push({ symbolId: e.symbolId, ratio: e.ratio });
    }
  }
  const creditFactor = config.upgrades === null ? null : creditFactorOf(installed);
  return {
    cost: compose(installed, 'cost'),
    creditFactor,
    creditRate: creditFactor === null ? null : creditRateFor(config, creditFactor),
    yield: compose(installed, 'yield'),
    recycle: compose(installed, 'recycle'),
    orderReward: compose(installed, 'order_reward'),
    reveal: compose(installed, 'reveal'),
    weights: effectiveWeights(config, config.machine.stopWeights.weights, factors),
    weightsModified: factors.length > 0,
    applied,
  };
}

function weightTarget(e: ComponentEffect): SymbolId | null {
  return e.kind === 'weight' ? e.symbolId : null;
}

/** 当前已装组件的修正（StartSpin／SellFruit／AcceptOrder／BuyBox 的执行点）。 */
export function currentModifiers(state: GameState, config: GameConfig): Modifiers {
  return computeModifiers(installedComponents(state.machine.slots, state.inventory.items, config), config);
}

/** 只保留某层的修正记录。 */
export function appliedFor(mods: Modifiers, layers: readonly ModifierLayer[]): AppliedModifier[] {
  return mods.applied.filter((m) => layers.includes(m.layer));
}

// ── 安装校验 ──────────────────────────────────────────

export type LoadoutViolation =
  /** 升级模式（#120）：同一互斥族两件（如旧版与新版节能）。 */
  | { kind: 'family'; familyId: string; itemIds: [ItemId, ItemId] }
  | { kind: 'bounds'; layer: 'cost' | 'yield'; ratio: Ratio }
  | { kind: 'rtp'; symbolId: SymbolId; bet: number };

function within(r: Ratio, b: { min: Ratio; max: Ratio }): boolean {
  return BigInt(b.min.num) * BigInt(r.den) <= BigInt(r.num) * BigInt(b.min.den) && BigInt(r.num) * BigInt(b.max.den) <= BigInt(b.max.num) * BigInt(r.den);
}

/**
 * 单押 symbolId、押分 bet 的普通回收理论 RTP ≤ cap：
 *   Σ_格 w×floor(bet×倍率×SCORE_VALUE_MINOR×Y) × R ／ (W × 本局成本) ≤ cap。
 * 本局成本：旧配置为 floor(bet×BET_COIN_MINOR×C)；升级模式（#120）为 bet × 每分成本（精确有理数，两边同乘其分母）。
 * 奖励价值按铸造前（含尾数，尾数可独立回收）计；回收系数 R 不取整，作保守上界（经济 §6；系统 §7.3）。BigInt 精确比较。
 */
export function singleBetRtpOk(config: GameConfig, mods: Modifiers, symbolId: SymbolId, bet: number): boolean {
  const { cells, scoreToFruit, bet: betCfg } = config.machine;
  let hit = 0n;
  let total = 0n;
  cells.forEach((cell, i) => {
    const w = BigInt(mods.weights[i] ?? 0);
    total += w;
    if (cell.symbolId === symbolId) hit += w * BigInt(scaleFloor(bet * cell.multiplier * scoreToFruit.scoreValueMinor, mods.yield));
  });
  const { rtpCap: cap } = config.components;
  const r = mods.recycle;
  if (mods.creditRate !== null) {
    const rate = mods.creditRate;
    return hit * BigInt(r.num) * BigInt(cap.den) * BigInt(rate.den) <= BigInt(cap.num) * total * BigInt(bet) * BigInt(rate.num) * BigInt(r.den);
  }
  const cost = BigInt(scaleFloor(bet * betCfg.coinMinor, mods.cost));
  return hit * BigInt(r.num) * BigInt(cap.den) <= BigInt(cap.num) * total * cost * BigInt(r.den);
}

/** 升级模式（#120）：按顺序找第一对同族组件；旧配置只按 defId 去重，返回 null。 */
export function familyConflict(installed: readonly InstalledComponent[], config: GameConfig): Extract<LoadoutViolation, { kind: 'family' }> | null {
  if (config.upgrades === null) return null;
  const seen = new Map<string, ItemId>();
  for (const { item } of installed) {
    const family = familyOf(config, item);
    if (family === null) continue;
    const other = seen.get(family);
    if (other !== undefined) return { kind: 'family', familyId: family, itemIds: [other, item.id] };
    seen.set(family, item.id);
  }
  return null;
}

/**
 * 最终组合校验：同族互斥（升级模式），费用／奖励系数在边界内（越界拒绝，不截断），且所有图案、MIN_BET—MAX_BET 每档单押 RTP ≤ 上限。
 *
 * 多押不另枚举：一局只停一格，多押期望回收 = Σ_s 单押 s 的期望回收(b_s) ≤ cap × Σ_s floor(b_s×coin×C)
 * ≤ cap × floor(Σ_s b_s×coin×C) = cap × 多押实际费用（floor 超可加：Σfloor ≤ floor(Σ)）。故单押全档通过即多押通过。
 * 升级模式的成本 Σ_s b_s×每分成本 精确可加，同一论证成立；成本边界按每分成本乘数 Π credit_cost 判。
 */
export function checkLoadout(installed: readonly InstalledComponent[], config: GameConfig): LoadoutViolation | null {
  const family = familyConflict(installed, config);
  if (family !== null) return family;
  const mods = computeModifiers(installed, config);
  const costFactor = mods.creditFactor ?? mods.cost;
  if (!within(costFactor, config.components.costBounds)) return { kind: 'bounds', layer: 'cost', ratio: costFactor };
  if (!within(mods.yield, config.components.yieldBounds)) return { kind: 'bounds', layer: 'yield', ratio: mods.yield };
  const { min, max } = config.machine.bet;
  for (const s of config.machine.symbols) {
    for (let bet = min; bet <= max; bet++) {
      if (!singleBetRtpOk(config, mods, s.id, bet)) return { kind: 'rtp', symbolId: s.id, bet };
    }
  }
  return null;
}
