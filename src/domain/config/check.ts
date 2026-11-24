// GameConfig 语义校验：范围、引用完整性、权重、S1 倍率、RTP 上限、provenance 覆盖（docs/plan/06-tech.md §5.7）。
// 返回错误列表；非空时游戏不启动，不用等概率、零价格或默认值兜底。

import { BOX_ITEM_SIZES } from '../box-layout';
import { ratioLe } from '../math';
import { singleBetExpectedValue } from '../rtp';
import type { Ratio } from '../math';
import type { ComponentEffect, GameConfig } from './types';
import { POINT_REWARD_KEY } from './types';

export const MACHINE_CELL_COUNT = 24;
export const MACHINE_SYMBOL_COUNT = 8;
export const COMPONENT_SLOT_COUNT = 3;
/** [已确认] 组件改装后单押基础 RTP 上限不超过 99%（02-economy §6）。 */
export const MAX_RTP_CAP: Ratio = { num: 99, den: 100 };

/**
 * [资料] S1 说明书各图案倍率集合（docs/research/fruit-machine.md；02-economy §2.2）。
 * BAR 25／50／100 为旧配置（specialsEnabled=false）的集合；这里只约束倍率取值，格数与权重是项目设定。
 */
export const S1_MULTIPLIERS: Readonly<Record<string, readonly number[]>> = {
  apple: [5],
  orange: [2, 10],
  papaya: [2, 15],
  bell: [2, 20],
  watermelon: [2, 20],
  star: [2, 30],
  seven: [2, 40],
  bar: [25, 50, 100],
};

/**
 * G-LUCK 候选规则（specialsEnabled=true）的倍率集合：7 个图案统一 ×3 小图，取消 BAR25，BAR 只用 60／120。
 * 这是候选配置，不是原厂参数；旧配置仍用 S1_MULTIPLIERS 校验。
 */
export const LUCK_S1_MULTIPLIERS: Readonly<Record<string, readonly number[]>> = {
  apple: [3, 5],
  orange: [3, 10],
  papaya: [3, 15],
  bell: [3, 20],
  watermelon: [3, 20],
  star: [3, 30],
  seven: [3, 40],
  bar: [60, 120],
};

/** provenance 中必须出现的来源标签之一。 */
const SOURCE_TAG = /\[(资料|已确认|项目设定|项目决定|推导|提案|待验证)\]/;

const isPositiveInt = (n: number): boolean => Number.isSafeInteger(n) && n > 0;
const ONE: Ratio = { num: 1, den: 1 };

function duplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) (seen.has(id) ? dup : seen).add(id);
  return [...dup];
}

export function checkGameConfig(config: GameConfig): string[] {
  const errors: string[] = [];
  const err = (path: string, message: string): void => {
    errors.push(`${path}: ${message}`);
  };
  const uniq = (path: string, ids: readonly string[]): void => {
    for (const id of duplicates(ids)) err(path, `重复 ID ${id}`);
  };
  const { machine, orders, boxes, components, recovery } = config;

  // 金额与单位
  if (!isPositiveInt(config.currency.moneyScale)) err('params.MONEY_SCALE', '必须为正');
  if (!isPositiveInt(machine.bet.min)) err('params.MIN_BET', '必须为正');
  if (machine.bet.max < machine.bet.min) err('params.MAX_BET_PER_SYMBOL', '不得小于 MIN_BET');
  if (!isPositiveInt(machine.bet.coinMinor)) err('params.BET_COIN_MINOR', '必须为正');
  if (!isPositiveInt(machine.scoreToFruit.scoreValueMinor)) err('params.SCORE_VALUE_MINOR', '必须为正');
  if (isPositiveInt(machine.scoreToFruit.scoreValueMinor) && isPositiveInt(machine.bet.max) && machine.cells.some(cell => isPositiveInt(cell.multiplier) && BigInt(machine.bet.max) * BigInt(cell.multiplier) * BigInt(machine.scoreToFruit.scoreValueMinor) > BigInt(Number.MAX_SAFE_INTEGER))) {
    err('params.SCORE_VALUE_MINOR', '最大押分与格位倍率的奖励乘积超出安全整数，无法安全结算');
  }
  const luckMode = machine.specialsEnabled;
  const multipliers = luckMode ? LUCK_S1_MULTIPLIERS : S1_MULTIPLIERS;

  // 水果与图案
  const fruitIds = new Set(config.fruits.map((f) => f.id));
  uniq('params.FRUIT_PRICES', config.fruits.map((f) => f.id));
  for (const f of config.fruits) if (!isPositiveInt(f.priceMinor)) err(`params.FRUIT_PRICES.${f.id}`, '回收价必须 > 0');

  const symbolIds = new Set(machine.symbols.map((s) => s.id));
  if (machine.symbols.length !== MACHINE_SYMBOL_COUNT) {
    err('params.SYMBOL_REWARD_MAP', `必须恰好 ${MACHINE_SYMBOL_COUNT} 个图案，实际 ${machine.symbols.length}`);
  }
  for (const s of machine.symbols) {
    const path = `params.SYMBOL_REWARD_MAP.${s.id}`;
    if (s.fruits.length === 0) err(path, '至少需要一种奖励水果');
    for (const fid of s.fruits) if (!fruitIds.has(fid)) err(path, `引用了不存在的水果 ${fid}`);
    for (const fid of duplicates(s.fruits)) err(path, `水果 ${fid} 在同一图案中重复`);
    if (!(s.id in multipliers)) err(path, '不是 S1 图案');
  }
  // 单果图案之间不得共用水果；果篮可与单果图案共享水果（#103 等价值果篮）。
  for (const fid of duplicates(machine.symbols.filter((s) => s.fruits.length === 1).map((s) => s.fruits[0] ?? ''))) {
    err('params.SYMBOL_REWARD_MAP', `水果 ${fid} 被多个单果图案映射`);
  }
  // #141 R5B：特殊符号直接加机台积分——必须是有机台分账的模式；只能列多果（特殊）图案，四果单果不得改为积分。
  uniq(`params.${POINT_REWARD_KEY}`, machine.pointSymbols);
  for (const sid of machine.pointSymbols) {
    const path = `params.${POINT_REWARD_KEY}.${sid}`;
    const symbol = machine.symbols.find((s) => s.id === sid);
    if (symbol === undefined) err(path, `引用了不存在的图案 ${sid}`);
    else if (symbol.fruits.length < 2) err(path, '四果单果图案必须继续出果，不能直接加积分');
    if (config.upgrades === null) err(path, '直接加机台积分需要机台分账（升级模式配置）');
  }
  const produced = producedFruitIds(config);
  for (const key of config.migratesFrom) if (key === config.key) err('migrates_from', '不得包含当前配置自身');
  for (const key of duplicates(config.migratesFrom)) err('migrates_from', `重复 ${key}`);

  // 24 格
  if (machine.cells.length !== MACHINE_CELL_COUNT) {
    err('params.SLOT_TABLE', `必须恰好 ${MACHINE_CELL_COUNT} 格，实际 ${machine.cells.length}`);
  }
  uniq('params.SLOT_TABLE', machine.cells.map((c) => c.id));
  const luckCells = machine.cells.filter((c) => c.symbolId === null);
  for (const c of machine.cells) {
    const path = `params.SLOT_TABLE[${c.index}]`;
    const symbolId = c.symbolId;
    if (symbolId === null) {
      if (c.tier !== 'luck') err(`${path}.tier`, '无图案格必须是 LUCK');
      if (c.multiplier !== 0) err(`${path}.multiplier`, 'LUCK 格不得有倍率');
      continue;
    }
    if (c.tier === 'luck') err(`${path}.tier`, '有图案格不能标为 LUCK');
    if (!symbolIds.has(symbolId)) err(`${path}.symbol`, `引用了不存在的图案 ${symbolId}`);
    const allowed = multipliers[symbolId];
    if (allowed !== undefined && !allowed.includes(c.multiplier)) {
      err(`${path}.multiplier`, `${c.multiplier} 不在${luckMode ? ' G-LUCK' : ' S1'} ${symbolId} 倍率集合 ${allowed.join('/')}`);
    }
    if (symbolId === 'bar' && luckMode) {
      const want = c.multiplier === 60 ? 'bar60' : c.multiplier === 120 ? 'bar120' : null;
      if (want !== c.tier) err(`${path}.tier`, `BAR 倍率 ${c.multiplier} 与档位 ${c.tier} 不一致`);
    } else if (c.tier !== 'big' && c.tier !== 'small') {
      err(`${path}.tier`, `普通图案档位必须是 big／small，实际 ${c.tier}`);
    } else if (luckMode && (c.multiplier === 3) !== (c.tier === 'small')) {
      err(`${path}.tier`, `倍率 ${c.multiplier} 与档位 ${c.tier} 不一致（小图统一 ×3）`);
    }
  }
  if (luckMode) {
    if (luckCells.length !== 2) err('params.SLOT_TABLE', `G-LUCK 必须恰好 2 个 LUCK 格，实际 ${luckCells.length}`);
    if (machine.cells.length - luckCells.length !== 22) err('params.SLOT_TABLE', 'G-LUCK 必须恰好 22 个普通格');
  } else if (luckCells.length > 0) {
    err('params.SLOT_TABLE', 'SPECIAL_AWARDS_ENABLED=false 的旧配置不得含 LUCK 格');
  }
  for (const s of machine.symbols) {
    if (!machine.cells.some((c) => c.symbolId === s.id)) err('params.SLOT_TABLE', `图案 ${s.id} 没有任何格位`);
  }
  // G-LUCK 赠送表：开关与配置必须一致；旧配置不得残留，新配置必须完整。
  if (luckMode) {
    const luck = machine.luck;
    if (luck === null) {
      err('params.LUCK_AWARDS', 'SPECIAL_AWARDS_ENABLED=true 时必须提供赠送表');
    } else {
      if (luck.profileId === '') err('params.LUCK_AWARDS.profile', '必须指定赠送权重档位');
      if (luck.giftCounts.length === 0) err('params.LUCK_AWARDS.gift_count_weights', '至少需要一档灯数');
      const seen = new Set<number>();
      for (const item of luck.giftCounts) {
        if (!Number.isSafeInteger(item.lamps) || item.lamps < 0 || item.lamps > 3) err('params.LUCK_AWARDS.gift_count_weights', `灯数 ${item.lamps} 必须在 0—3`);
        if (seen.has(item.lamps)) err('params.LUCK_AWARDS.gift_count_weights', `灯数 ${item.lamps} 重复`);
        seen.add(item.lamps);
        if (!Number.isSafeInteger(item.weight) || item.weight <= 0) err('params.LUCK_AWARDS.gift_count_weights', '权重必须为正整数');
      }
      if (luck.giftCounts.reduce((a, b) => a + b.weight, 0) <= 0) err('params.LUCK_AWARDS.gift_count_weights', '权重和必须 > 0');
      const giftIds = Object.keys(luck.giftWeights);
      const maxLamps = Math.max(0, ...luck.giftCounts.map((g) => g.lamps));
      if (!giftIds.includes(luck.profileId)) err('params.LUCK_AWARDS.profile', `赠送权重缺少档位 ${luck.profileId}`);
      for (const pid of giftIds) {
        const weights = luck.giftWeights[pid] ?? [];
        if (weights.length !== machine.cells.length) err(`params.LUCK_AWARDS.gift_weights.${pid}`, `长度 ${weights.length} 与格数 ${machine.cells.length} 不一致`);
        if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) err(`params.LUCK_AWARDS.gift_weights.${pid}`, '权重必须是非负整数');
        if (weights.reduce((a, b) => a + b, 0) <= 0) err(`params.LUCK_AWARDS.gift_weights.${pid}`, '权重和必须 > 0');
        if (weights.filter((w) => w > 0).length < maxLamps) err(`params.LUCK_AWARDS.gift_weights.${pid}`, `正权重格位少于最大灯数 ${maxLamps}`);
        if (!(pid in machine.profiles)) err(`params.LUCK_AWARDS.gift_weights.${pid}`, `引用了不存在的 profile ${pid}`);
      }
      // 送灯不重复：最多 3 灯，池中至少留 20 格。
      if (maxLamps >= machine.cells.length - 1) err('params.LUCK_AWARDS.gift_count_weights', '最大灯数必须小于格数−1');
    }
  } else if (machine.luck !== null) {
    err('params.LUCK_AWARDS', 'SPECIAL_AWARDS_ENABLED=false 的旧配置不得提供赠送表');
  }

  // 停格权重与基础 RTP
  if (!isRatioWithin(components.rtpCap, MAX_RTP_CAP) || components.rtpCap.num === 0) {
    err('params.COMPONENT_RTP_CAP', '必须在 (0, 0.99]');
  }
  const profiles = Object.values(machine.profiles);
  if (profiles.length === 0) err('params.PROFILE_TABLE', '至少需要一组权重');
  for (const profile of profiles) {
    const path = `params.PROFILE_TABLE.${profile.id}`;
    if (profile.weights.length !== machine.cells.length) {
      err(`${path}.slot_weights`, `长度 ${profile.weights.length} 与格数 ${machine.cells.length} 不一致`);
      continue;
    }
    const total = profile.weights.reduce((a, b) => a + b, 0);
    if (!Number.isSafeInteger(total) || total <= 0 || total > 0x1_0000_0000) {
      err(`${path}.slot_weights`, `权重和必须在 (0, 2^32]，实际 ${total}`);
      continue;
    }
    for (const s of machine.symbols) {
      if (!singleBetRtpWithin(config, profile.weights, s.id, components.rtpCap)) {
        err(`${path}.slot_weights`, `单押 ${s.id} 的基础 RTP 超过上限 ${components.rtpCap.num}/${components.rtpCap.den}`);
      }
    }
  }

  // 品质与物品
  const catalogMode = config.catalogId !== null;
  const qualityIds = new Set(config.qualities.map((q) => q.id));
  uniq('params.QUALITY_TABLE', config.qualities.map((q) => q.id));
  for (const q of config.qualities) {
    const path = `params.QUALITY_TABLE.${q.id}`;
    if (!isPositiveInt(q.revealMs)) err(`${path}.reveal_seconds`, '必须为正');
    if (q.legacy === null) {
      if (!catalogMode) err(path, '旧品质表必须含占格与回收价');
      continue;
    }
    if (catalogMode) err(path, '目录版品质表不含占格与回收价');
    if (!isPositiveInt(q.legacy.cells)) err(`${path}.cells`, '必须为正');
    if (!isPositiveInt(q.legacy.junkPriceMinor)) err(`${path}.junk_price`, '杂物回收价必须 > 0');
  }
  uniq('items', config.items.map((i) => i.id));
  const itemById = new Map(config.items.map((i) => [i.id, i]));
  for (const item of config.items) {
    const path = `items.${item.id}`;
    if (!qualityIds.has(item.qualityId)) err(`${path}.quality`, `引用了不存在的品质 ${item.qualityId}`);
    if (item.kind === 'component' && !isPositiveInt(item.basePriceMinor)) {
      err(path, `品质 ${item.qualityId} 的组件回收价必须 > 0`);
    }
    if (item.kind !== 'component' && item.effects.length > 0) err(path, '只有组件可以带效果');
    if (item.kind === 'material' && !catalogMode) err(path, '材料只存在于目录版配置');
    if (catalogMode) {
      if (!isPositiveInt(item.basePriceMinor)) err(`${path}.basePriceMinor`, '目录基础价必须 > 0');
      if (item.purchaseQuota === null || !isPositiveInt(item.purchaseQuota)) err(`${path}.purchaseQuota`, '必须为正整数');
      // 旧四杂物只作兼容定义，占格沿旧实例快照；可掉落的材料与组件必须是六种已批尺寸之一。
      if (item.kind === 'junk') {
        if (item.footprint !== null) err(`${path}.footprint`, '旧杂物兼容定义不定新占格');
      } else if (item.footprint === null || !BOX_ITEM_SIZES.some((s) => s.w === item.footprint?.w && s.h === item.footprint.h)) {
        err(`${path}.footprint`, '必须是六种已批尺寸之一');
      }
    } else if (item.footprint !== null || item.purchaseQuota !== null) {
      err(path, '旧品质表配置不含目录占格或收购额度');
    }
    for (const effect of item.effects) errors.push(...checkComponentEffect(config, effect, `${path}.${effect.kind}`));
  }

  // 组件槽
  if (components.slots.length !== COMPONENT_SLOT_COUNT) {
    err('params.COMPONENT_SLOTS', `R2 已确认 ${COMPONENT_SLOT_COUNT} 槽，实际 ${components.slots.length}`);
  }
  for (const [name, b] of [
    ['COMPONENT_COST_BP_BOUNDS', components.costBounds],
    ['COMPONENT_YIELD_BP_BOUNDS', components.yieldBounds],
  ] as const) {
    if (b.min.num === 0 || !ratioLe(b.min, b.max)) err(`params.${name}`, '必须 0 < min ≤ max');
  }

  // 订单
  if (!isPositiveInt(orders.poolCap)) err('params.ORDER_POOL_CAP', '必须为正');
  if (orders.initialCount > orders.poolCap) err('params.ORDER_INITIAL_COUNT', '不得超过 ORDER_POOL_CAP');
  if (!isPositiveInt(orders.refillIntervalMs)) err('params.ORDER_REFILL_SECONDS', '必须为正');
  if (!isPositiveInt(orders.refillCount)) err('params.ORDER_REFILL_COUNT', '必须为正');
  if (!isPositiveInt(orders.activeCap)) err('params.ORDER_ACTIVE_CAP', '必须为正');
  if (!ratioLe(orders.cancelForfeit, ONE)) err('params.ORDER_CANCEL_FORFEIT_BP', '不得超过 10000');
  if (orders.templates.length === 0) err('params.ORDER_TIERS', '至少需要一档订单');
  uniq('params.ORDER_TIERS', orders.templates.map((t) => t.id));
  if (orders.templates.reduce((a, t) => a + t.weight, 0) <= 0) err('params.ORDER_TIERS', '权重和必须 > 0');
  orders.templates.forEach((t, i) => {
    const path = `params.ORDER_TIERS[${i}]`;
    if (!isPositiveInt(t.durationMs)) err(`${path}.deadline_seconds`, '必须为正');
    if (t.demands.length === 0) err(`${path}.needs`, '至少需要一项需求');
    for (const d of t.demands) {
      const key = d.kind === 'fruit' ? d.fruitId : d.defId;
      if (!isPositiveInt(d.qty)) err(`${path}.needs.${key}`, '数量必须为正');
      // 新订单只要求开奖仍会产出的水果；只保留兼容定义的历史水果不能再成为需求。
      if (d.kind === 'fruit' && !produced.has(d.fruitId)) err(`${path}.needs.${key}`, '不是任何图案产出的水果');
      if (d.kind === 'item') {
        const def = itemById.get(d.defId);
        if (def === undefined) err(`${path}.needs.${key}`, '引用了不存在的水果或物品');
        else if (def.kind !== 'junk') err(`${path}.needs.${key}`, '订单不接收组件');
      }
    }
  });

  // 箱子
  if (boxes.types.length === 0) err('params.BOX_TYPES', '至少需要一种箱子');
  uniq('params.BOX_TYPES', boxes.types.map((b) => b.id));
  boxes.types.forEach((box, i) => {
    const path = `params.BOX_TYPES[${i}]`;
    if (!isPositiveInt(box.priceMinor)) err(`${path}.price`, '必须 > 0');
    if (box.countWeights.length === 0 || box.countWeights.reduce((a, c) => a + c.weight, 0) <= 0) {
      err(`${path}.counts`, '权重和必须 > 0');
    }
    for (const c of box.countWeights) if (!isPositiveInt(c.count)) err(`${path}.counts.${c.count}`, '件数必须为正');
    const { drop } = box;
    if (drop.kind === 'catalog') {
      if (!catalogMode) err(path, '旧品质表配置不能使用目录掉落');
      if (!isPositiveInt(drop.minRows)) err(`${path}.min_rows`, '必须为正');
      if (drop.weights.length === 0) err(path, '目录掉落没有品种');
      uniq(`${path}.drop`, drop.weights.map((w) => w.defId));
      for (const w of drop.weights) {
        const def = itemById.get(w.defId);
        if (def === undefined) err(`${path}.drop.${w.defId}`, '引用了不存在的物品');
        else if (def.kind === 'junk') err(`${path}.drop.${w.defId}`, '旧杂物不新增掉落');
        if (!isPositiveInt(w.weight)) err(`${path}.drop.${w.defId}`, '权重必须为正整数');
      }
      const total = drop.weights.reduce((a, w) => a + w.weight, 0);
      if (!Number.isSafeInteger(total) || total <= 0) err(`${path}.drop`, `权重和必须是正安全整数，实际 ${total}`);
      return;
    }
    if (catalogMode) err(path, '目录版配置不能使用旧品质表掉落');
    if (drop.qualityWeights.reduce((a, q) => a + q.weight, 0) <= 0) err(`${path}.quality_weights`, '权重和必须 > 0');
    for (const q of drop.qualityWeights) {
      if (!qualityIds.has(q.qualityId)) err(`${path}.quality_weights.${q.qualityId}`, '引用了不存在的品质');
      const chance = drop.componentChance[q.qualityId];
      if (chance === undefined) {
        err(`${path}.component_bp.${q.qualityId}`, '缺少该品质的组件概率');
      } else if (chance.num > 0 && q.weight > 0) {
        if (!config.items.some((it) => it.kind === 'component' && it.qualityId === q.qualityId)) {
          err(`${path}.component_bp.${q.qualityId}`, '该品质没有任何组件定义');
        }
      }
    }
    for (const [qid, chance] of Object.entries(drop.componentChance)) {
      if (!qualityIds.has(qid)) err(`${path}.component_bp.${qid}`, '引用了不存在的品质');
      if (!ratioLe(chance, ONE)) err(`${path}.component_bp.${qid}`, '不得超过 10000');
    }
    const maxCount = Math.max(0, ...box.countWeights.filter((c) => c.weight > 0).map((c) => c.count));
    const maxCells = Math.max(
      0,
      ...drop.qualityWeights
        .filter((q) => q.weight > 0)
        .map((q) => config.qualities.find((d) => d.id === q.qualityId)?.legacy?.cells ?? 0),
    );
    if (maxCount * maxCells > drop.gridCells) {
      err(`${path}.grid_cells`, `最大件数 ${maxCount} × 最大占格 ${maxCells} 超过展示格上限 ${drop.gridCells}`);
    }
  });

  // 周期收购（#115）：每轮行数不超过池大小（同轮品种唯一），报价必须是整数最小单位，不取整。
  const { shop } = config;
  if (catalogMode !== (shop !== null)) err('params.SHOP_BUYBACK', '目录版必须且只能与周期收购同时启用');
  if (shop !== null) {
    if (!isPositiveInt(shop.refreshMs)) err('params.SHOP_BUYBACK.refresh_seconds', '必须为正');
    if (!isPositiveInt(shop.rows)) err('params.SHOP_BUYBACK.rows', '必须为正');
    if (shop.factors.length === 0) err('params.SHOP_BUYBACK.factors', '至少需要一个系数');
    if (shop.factors.reduce((a, f) => a + f.weight, 0) <= 0) err('params.SHOP_BUYBACK.factors', '权重和必须 > 0');
    for (const [poolName, pool] of [['activePool', shop.activePool], ['compatPool', shop.compatPool]] as const) {
      const path = `shop.${poolName}`;
      uniq(path, pool);
      if (shop.rows > pool.length) err(path, `每轮 ${shop.rows} 行超过池大小 ${pool.length}，同轮不能唯一`);
      for (const id of pool) {
        const def = itemById.get(id);
        if (def === undefined) {
          err(path, `引用了不存在的物品 ${id}`);
          continue;
        }
        for (const f of shop.factors) {
          if (f.ratio.num === 0) err('params.SHOP_BUYBACK.factors', '系数必须 > 0');
          else if ((def.basePriceMinor * f.ratio.num) % f.ratio.den !== 0) {
            err(`${path}.${id}`, `基础价 ${def.basePriceMinor} × ${f.ratio.num}/${f.ratio.den} 不是整数最小单位`);
          }
        }
      }
    }
    for (const def of config.items) {
      if (def.kind !== 'junk' && !shop.activePool.includes(def.id)) err('shop.activePool', `缺少可掉落品种 ${def.id}`);
      if (!shop.compatPool.includes(def.id)) err('shop.compatPool', `缺少品种 ${def.id}`);
    }
  }
  if (catalogMode && config.features.sellItemChannel) err('features.sellItemChannel', '目录版不设 100% 常驻道具收购');

  // 低价兜售（#117，DR-012）：目录版必有且固定基础价 60%；每种物品的成交价必须是整数最小单位，不取整。
  const { lowPriceSale } = config;
  if (catalogMode !== (lowPriceSale !== null)) err('params.LOW_PRICE_SALE', '目录版必须且只能与物品回收同时启用');
  if (lowPriceSale !== null) {
    const { num, den } = lowPriceSale.ratio;
    if (num !== 3 || den !== 5) err('params.LOW_PRICE_SALE', `已批准固定 60%（3/5），配置为 ${num}/${den}`);
    for (const def of config.items) {
      if ((def.basePriceMinor * num) % den !== 0) err(`params.LOW_PRICE_SALE.${def.id}`, `基础价 ${def.basePriceMinor} × ${num}/${den} 不是整数最小单位`);
    }
  }

  // 恢复：A 模式
  if (recovery.mode !== 'A') err('recovery.mode', 'M1 只支持 A');
  if (!isPositiveInt(recovery.threshold)) err('params.RECOVERY_THRESHOLD', '必须为正');
  if (recovery.target !== machine.bet.min * machine.bet.coinMinor) err('recovery.target', '必须等于 MIN_BET×BET_COIN_MINOR');
  if (recovery.withholdBp !== 0 || recovery.blockSpending.length !== 0) err('recovery', 'A 模式不得扣还或限制支出');
  if (!isPositiveInt(recovery.cooldownMs)) err('recovery.cooldownMs', '必须为正');
  // 资格阈值不得高于补足目标，否则合格时补助可能为零或负。
  if (recovery.threshold > recovery.target) err('params.RECOVERY_THRESHOLD', '不得高于 MIN_BET×BET_COIN_MINOR');

  if (config.features.warehouseCap !== null && !isPositiveInt(config.features.warehouseCap)) {
    err('params.WAREHOUSE_CAP', '必须为 null（无上限）或正整数');
  }

  // 客户域（NS §2.5 项目默认候选）：本阶段只做范围、正数、权重、候选与容量校验。
  const { customers } = config;
  if (!isPositiveInt(customers.capacity)) err('params.CUSTOMERS.capacity', '必须为正');
  if (customers.candidates.length === 0) err('params.CUSTOMERS.candidates', '至少需要一位候选');
  const candidateKeys = new Set<string>();
  const candidateNames = new Set<string>();
  for (const [index, candidate] of customers.candidates.entries()) {
    const path = `params.CUSTOMERS.candidates[${index}]`;
    if (candidateKeys.has(candidate.key)) err(`${path}.key`, `候选键重复：${candidate.key}`);
    candidateKeys.add(candidate.key);
    if (candidateNames.has(candidate.name)) err(`${path}.name`, `候选名重复：${candidate.name}`);
    candidateNames.add(candidate.name);
    if (!config.fruits.some((fruit) => fruit.id === candidate.preferenceFruitId)) {
      err(`${path}.preference_fruit_id`, `不是配置中的水果：${candidate.preferenceFruitId}`);
    } else if (!produced.has(candidate.preferenceFruitId)) {
      err(`${path}.preference_fruit_id`, `不是任何图案产出的水果：${candidate.preferenceFruitId}`);
    }
  }
  for (const [name, range] of [
    ['first_visit_seconds', customers.firstVisitMs],
    ['repeat_visit_seconds', customers.repeatVisitMs],
  ] as const) {
    if (!isPositiveInt(range.min) || !isPositiveInt(range.max)) {
      err(`params.CUSTOMERS.${name}`, '必须为两个正整数秒');
    } else if (range.min > range.max) {
      err(`params.CUSTOMERS.${name}`, 'min 不得大于 max');
    }
  }
  if (!isPositiveInt(customers.waitMs)) err('params.CUSTOMERS.wait_seconds', '必须为正');
  if (!isPositiveInt(customers.revisitCooldownMs)) err('params.CUSTOMERS.revisit_cooldown_seconds', '必须为正');
  for (const [name, rate] of [
    ['recommend_bp', customers.conversion.recommend],
    ['purchase_bp', customers.conversion.purchase],
    ['purchase_matched_bp', customers.conversion.purchaseMatched],
    ['gift_bp', customers.conversion.gift],
    ['gift_matched_bp', customers.conversion.giftMatched],
  ] as const) {
    if (rate.num <= 0 || !ratioLe(rate, ONE)) err(`params.CUSTOMERS.${name}`, '必须在 (0, 10000]');
  }
  // 匹配偏好只应提高成功率：85% = 70% + 15pp（NS §2.5），不得反向。
  if (!ratioLe(customers.conversion.gift, customers.conversion.giftMatched)) {
    err('params.CUSTOMERS.gift_matched_bp', '不得低于 gift_bp');
  }
  // #141 推荐购买：匹配偏好同样只应提高成交率（80% ≥ 60%）。
  if (!ratioLe(customers.conversion.purchase, customers.conversion.purchaseMatched)) {
    err('params.CUSTOMERS.purchase_matched_bp', '不得低于 purchase_bp');
  }
  for (const [name, weight] of Object.entries(customers.attributionWeights)) {
    if (!isPositiveInt(weight)) err(`params.CUSTOMERS.attribution_weights.${name}`, '必须为正整数');
  }

  errors.push(...checkProvenance(config));
  return errors;
}

/**
 * 单条组件效果的系数、引用与 cost/yield 边界规则；组件定义与强化等级效果共用。
 * 只做语义检查，假定效果已是合法形状（adapter 或强化编译边界负责形状与未知字段）。
 */
export function checkComponentEffect(config: GameConfig, effect: ComponentEffect, path: string): string[] {
  const errors: string[] = [];
  const { components } = config;
  if (effect.ratio.num === 0) errors.push(`${path}: 系数必须 > 0`);
  if (effect.kind === 'weight' && !config.machine.symbols.some((s) => s.id === effect.symbolId)) {
    errors.push(`${path}: 引用了不存在的图案 ${effect.symbolId}`);
  }
  if (effect.kind === 'cost' && !inBounds(effect.ratio, components.costBounds)) errors.push(`${path}: 超出 COMPONENT_COST_BP_BOUNDS`);
  // 每分成本（#120）与旧每局 cost 共用成本边界：0.90—1.20 约束单件与组合后的成本乘数。
  if (effect.kind === 'credit_cost' && !inBounds(effect.ratio, components.costBounds)) errors.push(`${path}: 超出 COMPONENT_COST_BP_BOUNDS`);
  // 两种成本语义不能并存：升级模式只有每分成本，旧配置只有每局折扣。
  if (effect.kind === 'cost' && config.upgrades !== null) errors.push(`${path}: 升级模式不接受旧每局 cost，须为 credit_cost`);
  if (effect.kind === 'credit_cost' && config.upgrades === null) errors.push(`${path}: 旧配置不接受 credit_cost`);
  if (effect.kind === 'yield' && !inBounds(effect.ratio, components.yieldBounds)) errors.push(`${path}: 超出 COMPONENT_YIELD_BP_BOUNDS`);
  return errors;
}

/**
 * 开奖会产出的水果（任一图案奖励列表中出现），按配置水果顺序。其余配置水果只为旧库存、尾数与历史记录保留定义与价格。
 */
export function producedFruitIds(config: GameConfig): Set<string> {
  const produced = new Set(config.machine.symbols.flatMap((s) => s.fruits));
  return new Set(config.fruits.map((f) => f.id).filter((id) => produced.has(id)));
}

/** 概率与倍率字段必须带来源标签；缺失即拒绝启动，防止把项目设定当作原厂参数。 */
export function requiredProvenanceKeys(config: GameConfig): string[] {
  return [
    'source_policy.default_numeric',
    ...config.machine.cells.map((c) => `machine.cells.${c.id}.multiplier`),
    ...Object.keys(config.machine.profiles).map((id) => `machine.profiles.${id}.weights`),
    ...(config.machine.luck === null ? [] : ['machine.luck.giftWeights']),
    ...config.items.map((i) => `items.${i.id}`),
    ...config.orders.templates.map((t) => `orders.templates.${t.id}`),
    ...config.boxes.types.map((b) => `boxes.types.${b.id}`),
    'customers.params',
    ...(config.shop === null ? [] : ['shop.buyback']),
    ...(config.upgrades === null ? [] : ['components.upgrades', ...config.upgrades.paths.filter((p) => p.legacy).map((p) => `components.upgrades.${p.id}`)]),
  ];
}

function checkProvenance(config: GameConfig): string[] {
  const errors: string[] = [];
  for (const key of requiredProvenanceKeys(config)) {
    const source = config.provenance[key];
    if (source === undefined || source === '') errors.push(`provenance.${key}: 缺少来源`);
    else if (!SOURCE_TAG.test(source)) errors.push(`provenance.${key}: 来源缺少标签，实际为 ${JSON.stringify(source)}`);
  }
  return errors;
}

function inBounds(r: Ratio, b: { min: Ratio; max: Ratio }): boolean {
  return ratioLe(b.min, r) && ratioLe(r, b.max);
}

function isRatioWithin(r: Ratio, cap: Ratio): boolean {
  return BigInt(r.num) * BigInt(cap.den) <= BigInt(cap.num) * BigInt(r.den);
}

/** Main and LUCK gifts share the same exact expectation as runtime loadout checks. */
export function singleBetRtpWithin(config: GameConfig, weights: readonly number[], symbolId: string, cap: Ratio): boolean {
  const payout = singleBetExpectedValue(config, weights, symbolId, 1);
  return payout !== null && payout.num * BigInt(cap.den) <= BigInt(cap.num) * payout.den * BigInt(config.machine.bet.coinMinor);
}
