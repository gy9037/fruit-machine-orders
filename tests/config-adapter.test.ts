// L6：扁平 params → GameConfig 逐字段比对源 JSON（docs/plan/06-tech.md §5.7）。
import { describe, expect, it } from 'vitest';
import rawConfig from '../config/m1.config.json';
import rawLegacyConfig from '../config/legacy/m1-economy-1.config.json';
import rawEconomy3 from '../config/legacy/m1-economy-3.config.json';
import { adaptConfig, bpRatio, validateConfig } from '../src/domain';
import { CATALOG } from '../src/domain/catalog';
import type { GameConfig } from '../src/domain';
import { economy2Config, economy3Config, rawEconomy2Config, rawSampleConfig, sampleConfig } from './helpers';

const params = rawConfig.params;
const config: GameConfig = sampleConfig();

function adapted(mutate: (raw: Record<string, unknown>, p: Record<string, unknown>) => void): GameConfig {
  const raw = rawSampleConfig();
  mutate(raw, raw.params as Record<string, unknown>);
  const r = adaptConfig(raw);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.config;
}

describe('配置适配器：身份与样例标记', () => {
  it('id／version 来自配置文件，key 写入状态', () => {
    expect(config.id).toBe(rawConfig.id);
    expect(config.version).toBe(rawConfig.version);
    expect(config.key).toBe('m1@m1-economy-6');
    expect(config.schemaVersion).toBe(rawConfig.schema_version);
    expect(config.migratesFrom).toEqual(['m1@m1-economy-1', 'm1@m1-economy-2', 'm1@m1-economy-3', 'm1@m1-economy-4', 'm1@m1-economy-5']);
    expect(config.catalogId).toBe('catalog-111');
    expect(config.isSample).toBe(true);
  });

  it('旧配置文件（SYMBOL_FRUIT_MAP）仍可适配为单果列表，且不声明迁移来源', () => {
    const legacy = validateConfig(rawLegacyConfig);
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.config.key).toBe('m1@m1-economy-1');
    expect(legacy.config.migratesFrom).toEqual([]);
    expect(legacy.config.machine.symbols).toEqual(
      Object.entries(rawLegacyConfig.params.SYMBOL_FRUIT_MAP).map(([id, fruitId]) => ({ id, fruits: [fruitId] })),
    );
  });
});

describe('配置适配器：水果机', () => {
  it('SLOT_TABLE → machine.cells，逐格保留 id／图案／倍率与序号', () => {
    expect(config.machine.cells).toHaveLength(params.SLOT_TABLE.length);
    params.SLOT_TABLE.forEach((slot, i) => {
      const symbolId = slot.symbol ?? null;
      const multiplier = slot.multiplier ?? 0;
      const tier = slot.tier ?? (symbolId === null ? 'luck' : multiplier <= 3 ? 'small' : 'big');
      expect(config.machine.cells[i]).toEqual({ index: i, id: slot.id, tier, symbolId, multiplier });
      expect(config.provenance[`machine.cells.${slot.id}.multiplier`]).toBe(slot.source);
    });
  });

  it('SYMBOL_REWARD_MAP／FRUIT_PRICES → symbols／fruits（列表顺序保留）', () => {
    expect(config.machine.symbols).toEqual(
      Object.entries(params.SYMBOL_REWARD_MAP).map(([id, fruits]) => ({ id, fruits })),
    );
    expect(config.fruits).toEqual(Object.entries(params.FRUIT_PRICES).map(([id, priceMinor]) => ({ id, priceMinor })));
  });

  it('PROFILE_TABLE／DEFAULT_PROFILE → profiles／stopWeights，target_rtp 转万分比', () => {
    for (const [id, profile] of Object.entries(params.PROFILE_TABLE)) {
      expect(config.machine.profiles[id]).toEqual({
        id,
        label: profile.label,
        targetRtp: bpRatio(Math.round(profile.target_rtp * 10000)),
        weights: profile.slot_weights,
      });
      expect(config.provenance[`machine.profiles.${id}.weights`]).toBe(profile.source);
    }
    expect(config.machine.stopWeights).toEqual({
      profileId: params.DEFAULT_PROFILE,
      weights: params.PROFILE_TABLE.baseline.slot_weights,
    });
  });

  it('押分、得分价值与尾数策略保持最小单位', () => {
    expect(config.machine.bet).toEqual({ min: params.MIN_BET, max: params.MAX_BET_PER_SYMBOL, coinMinor: params.BET_COIN_MINOR });
    expect(config.machine.scoreToFruit).toEqual({
      scoreValueMinor: params.SCORE_VALUE_MINOR,
      remainderPolicy: params.REWARD_REMAINDER_POLICY,
    });
    expect(config.machine.specialsEnabled).toBe(params.SPECIAL_AWARDS_ENABLED);
    expect(config.currency.moneyScale).toBe(params.MONEY_SCALE);
    expect(config.startingState.cash).toBe(params.START_CASH);
  });

  it('换 DEFAULT_PROFILE 时 stopWeights 跟随', () => {
    const c = adapted((_raw, p) => (p.DEFAULT_PROFILE = 'generous'));
    expect(c.machine.stopWeights.weights).toEqual(params.PROFILE_TABLE.generous.slot_weights);
  });
});

describe('配置适配器：订单', () => {
  it('ORDER_* → orders；秒→毫秒，bp→Ratio', () => {
    const { templates, ...rest } = config.orders;
    expect(rest).toEqual({
      poolCap: params.ORDER_POOL_CAP,
      initialCount: params.ORDER_INITIAL_COUNT,
      refillIntervalMs: params.ORDER_REFILL_SECONDS * 1000,
      refillCount: params.ORDER_REFILL_COUNT,
      activeCap: params.ORDER_ACTIVE_CAP,
      offlineRefillCap: params.ORDER_OFFLINE_REFILL_CAP,
      cancelForfeit: bpRatio(params.ORDER_CANCEL_FORFEIT_BP),
      acceptReserveMinor: params.ORDER_ACCEPT_RESERVE,
    });
    params.ORDER_TIERS.forEach((tier, i) => {
      const t = templates[i];
      expect(t?.id).toBe(tier.id);
      expect(t?.weight).toBe(tier.weight);
      expect(t?.reward).toEqual(bpRatio(tier.reward_bp));
      expect(t?.bond).toEqual(bpRatio(tier.bond_bp));
      expect(t?.durationMs).toBe(tier.deadline_seconds * 1000);
      expect(t?.demands.map((d) => [d.kind === 'fruit' ? d.fruitId : d.defId, d.qty])).toEqual(Object.entries(tier.needs));
    });
  });

  it('junk_gray／junk_green 需求映射为 kind:junk 物品，不另造货币', () => {
    const salvage = config.orders.templates.find((t) => t.id === 'salvage');
    expect(salvage?.demands).toEqual([
      { kind: 'item', defId: 'junk_gray', qty: 3 },
      { kind: 'item', defId: 'junk_green', qty: 1 },
    ]);
    // 旧四杂物只作兼容定义：基础价与旧品质表杂物价相同，不定新占格。
    const legacyQualities = rawEconomy2Config().params as { QUALITY_TABLE: Record<string, { junk_price: number }> };
    const gray = config.items.find((i) => i.id === 'junk_gray');
    expect(gray).toMatchObject({ kind: 'junk', qualityId: 'gray', basePriceMinor: legacyQualities.QUALITY_TABLE.gray!.junk_price, footprint: null, purchaseQuota: 12 });
  });

  it('暂停上下文进入 timerPolicy', () => {
    expect(config.timerPolicy).toEqual({
      activeOrdersPausedIn: params.ORDER_TIMER_PAUSE_CONTEXTS,
      refillPausedIn: params.REFILL_TIMER_PAUSE_CONTEXTS,
    });
  });
});

describe('配置适配器：箱子、品质、组件', () => {
  it('QUALITY_TABLE → qualities；目录版只读 reveal_seconds×1000（六品质）', () => {
    expect(config.qualities).toEqual(
      Object.entries(params.QUALITY_TABLE).map(([id, q]) => ({ id, revealMs: q.reveal_seconds * 1000, legacy: null })),
    );
    expect(config.qualities.map((q) => [q.id, q.revealMs])).toEqual([
      ['gray', 1000],
      ['green', 1500],
      ['blue', 2000],
      ['purple', 3000],
      ['gold', 4000],
      ['red', 5000],
    ]);
  });

  it('旧品质表配置（m1-economy-2）仍按旧字段读取占格与回收价', () => {
    const legacyRaw = rawEconomy2Config().params as { QUALITY_TABLE: Record<string, { cells: number; reveal_seconds: number; junk_price: number; component_price: number }> };
    expect(economy2Config().qualities).toEqual(
      Object.entries(legacyRaw.QUALITY_TABLE).map(([id, q]) => ({
        id,
        revealMs: q.reveal_seconds * 1000,
        legacy: { cells: q.cells, junkPriceMinor: q.junk_price, componentPriceMinor: q.component_price },
      })),
    );
    expect(economy2Config().shop).toBeNull();
    expect(economy2Config().boxes.types.every((b) => b.drop.kind === 'quality')).toBe(true);
  });

  it('BOX_TYPES → boxes.types：价格、件数、最少行数；掉落为 37 活跃品种目录权重；BOX_OPEN_SECONDS×1000', () => {
    expect(config.boxes.openMs).toBe(params.BOX_OPEN_SECONDS * 1000);
    params.BOX_TYPES.forEach((box, i) => {
      const def = config.boxes.types[i]!;
      expect({ id: def.id, label: def.label, priceMinor: def.priceMinor, countWeights: def.countWeights }).toEqual({
        id: box.id,
        label: box.label,
        priceMinor: box.price,
        countWeights: Object.entries(box.counts).map(([count, weight]) => ({ count: Number(count), weight })),
      });
      expect(def.drop.kind).toBe('catalog');
      if (def.drop.kind !== 'catalog') return;
      expect(def.drop.minRows).toBe(box.min_rows);
      expect(def.drop.weights.map((w) => w.defId)).toEqual(CATALOG.items.map((item) => item.id));
    });
    expect(config.boxes.types.map((b) => (b.drop.kind === 'catalog' ? b.drop.minRows : 0))).toEqual([3, 4, 5]);
  });

  it('旧组件配置（m1-economy-3）COMPONENTS → items(kind:component)，效果字段逐项转换，基础价取目录（与旧品质表组件价相同）', () => {
    const legacy = economy2Config();
    const config = economy3Config();
    for (const c of rawEconomy3.params.COMPONENTS) {
      const def = config.items.find((i) => i.id === c.id);
      expect(def?.kind).toBe('component');
      expect(def?.label).toBe(c.label);
      expect(def?.qualityId).toBe(c.quality);
      expect(def?.basePriceMinor).toBe(CATALOG.items.find((item) => item.id === c.id)?.basePriceMinor);
      expect(def?.basePriceMinor).toBe(legacy.items.find((i) => i.id === c.id)?.basePriceMinor);
      expect(config.provenance[`items.${c.id}`]).toBe(c.source);
    }
    expect(config.items.find((i) => i.id === 'efficiency')?.effects).toEqual([
      { kind: 'cost', ratio: bpRatio(9000) },
      { kind: 'yield', ratio: bpRatio(8500) },
    ]);
    expect(config.items.find((i) => i.id === 'bar_focus')?.effects).toEqual([
      { kind: 'weight', symbolId: 'bar', ratio: bpRatio(10400) },
    ]);
    expect(config.items.find((i) => i.id === 'scanner')?.effects).toEqual([{ kind: 'reveal', ratio: bpRatio(7500) }]);
    expect(config.upgrades).toBeNull();
  });

  it('COMPONENT_UPGRADES（#120）→ 组件定义无逐件效果；路径／边从目录显式适配，旧节能为旧版路径', () => {
    for (const id of ['efficiency', 'bulk', 'recycler', 'apple_focus', 'watermelon_focus', 'ledger', 'bar_focus', 'scanner']) {
      const def = config.items.find((i) => i.id === id);
      expect(def).toMatchObject({ kind: 'component', effects: [] });
      expect(def?.basePriceMinor).toBe(CATALOG.items.find((item) => item.id === id)?.basePriceMinor);
      expect(config.provenance[`items.${id}`]).toBe(params.COMPONENT_UPGRADES.source);
    }
    const rules = config.upgrades!;
    expect(rules.catalogId).toBe('catalog-111');
    expect(rules.paths.map((p) => [p.id, p.familyId, p.itemDefId, p.legacy, p.levels.length])).toEqual([
      ['efficiency', 'efficiency', 'efficiency', false, 3],
      ['bulk', 'bulk', 'bulk', false, 3],
      ['recycler', 'recycler', 'recycler', false, 3],
      ['apple_focus', 'apple_focus', 'apple_focus', false, 3],
      ['watermelon_focus', 'watermelon_focus', 'watermelon_focus', false, 3],
      ['bar_focus', 'bar_focus', 'bar_focus', false, 3],
      ['ledger', 'ledger', 'ledger', false, 3],
      ['scanner', 'scanner', 'scanner', false, 3],
      ['efficiency_legacy', 'efficiency', 'efficiency', true, 1],
    ]);
    // 目录 fromLevel/toLevel → from/to：16 条边，逐条对应。
    expect(rules.edges.map((e) => [e.pathId, e.from, e.to])).toEqual(CATALOG.recipes.map((r) => [r.pathId, r.fromLevel, r.toLevel]));
    expect(rules.edges).toHaveLength(16);
    // credit_cost 保持每分成本语义，不改名为旧 cost。
    expect(rules.paths.find((p) => p.id === 'efficiency')!.levels.map((l) => l.effects)).toEqual([
      [{ kind: 'credit_cost', ratio: { num: 9900, den: 10000 } }],
      [{ kind: 'credit_cost', ratio: { num: 9700, den: 10000 } }],
      [{ kind: 'credit_cost', ratio: { num: 9500, den: 10000 } }],
    ]);
    expect(rules.paths.find((p) => p.id === 'efficiency_legacy')).toMatchObject({
      convertTo: { pathId: 'efficiency', level: 1 },
      levels: [{ level: 1, effects: [{ kind: 'credit_cost', ratio: bpRatio(9000) }, { kind: 'yield', ratio: bpRatio(8500) }] }],
    });
    expect(rules.dropPath).toEqual(Object.fromEntries(['efficiency', 'bulk', 'recycler', 'apple_focus', 'watermelon_focus', 'ledger', 'bar_focus', 'scanner'].map((id) => [id, id])));
  });

  it('COMPONENT_* → components', () => {
    expect(config.components).toEqual({
      slots: ['slot_1', 'slot_2', 'slot_3'],
      stacking: 'unique_by_def',
      installFeeMinor: params.COMPONENT_INSTALL_FEE,
      rtpCap: bpRatio(9900),
      costBounds: { min: bpRatio(9000), max: bpRatio(12000) },
      yieldBounds: { min: bpRatio(8500), max: bpRatio(12200) },
    });
    // 旧组件配置保持原上界 1.15（旧档按原配置校验）。
    expect(economy3Config().components.yieldBounds).toEqual({ min: bpRatio(8500), max: bpRatio(11500) });
  });

  it('NORMAL_RECYCLE_ENABLED／WAREHOUSE_CAP／CUSTOMER_FLOW_ENABLED → features；null 表示无上限', () => {
    // 目录版：水果普通回收开启，物品常驻出售关闭（#115）。
    expect(config.features).toEqual({ normalRecycle: true, sellItemChannel: false, warehouseCap: null, customerFlow: true, publicOrders: false });
    expect(economy2Config().features).toMatchObject({ normalRecycle: true, sellItemChannel: true });
    expect(adapted((_r, p) => (p.WAREHOUSE_CAP = 40)).features.warehouseCap).toBe(40);
    expect(adapted((_r, p) => (p.NORMAL_RECYCLE_ENABLED = false)).features.normalRecycle).toBe(false);
    expect(adapted((_r, p) => (p.CUSTOMER_FLOW_ENABLED = true)).features.customerFlow).toBe(true);
  });
});

describe('配置适配器：R4 A 模式', () => {
  it('A：target = MIN_BET×BET_COIN_MINOR，60 秒冷却，无扣还、无支出限制', () => {
    expect(config.recovery).toEqual({
      mode: 'A',
      threshold: params.RECOVERY_THRESHOLD,
      target: params.MIN_BET * params.BET_COIN_MINOR,
      cooldownMs: 60_000,
      withholdBp: 0,
      blockSpending: [],
      includeInstalled: params.RECOVERY_INCLUDE_INSTALLED,
    });
    expect(config.recovery.target).not.toBe(params.RECOVERY_TARGET);
  });

  it('B 的 1200／180s／50%／限制支出改动不影响 A 结果', () => {
    const c = adapted((_r, p) => {
      p.RECOVERY_TARGET = 99999;
      p.RECOVERY_COOLDOWN_SECONDS = 1;
      p.RECOVERY_WITHHOLD_BP = 1;
      p.RECOVERY_BLOCK_SPENDING = ['anything'];
    });
    expect(c.recovery).toEqual(config.recovery);
  });

  it('B 参数仍须存在（保持与经济模拟同一契约）', () => {
    const raw = rawSampleConfig();
    delete (raw.params as Record<string, unknown>).RECOVERY_TARGET;
    expect(validateConfig(raw).ok).toBe(false);
  });
});

describe('配置适配器：快照锁定单位换算', () => {
  it('关键换算结果', () => {
    expect({
      key: config.key,
      refillIntervalMs: config.orders.refillIntervalMs,
      durations: config.orders.templates.map((t) => t.durationMs),
      revealMs: config.qualities.map((q) => q.revealMs),
      openMs: config.boxes.openMs,
      startCash: config.startingState.cash,
      recovery: [config.recovery.threshold, config.recovery.target, config.recovery.cooldownMs],
      cells: config.machine.cells.length,
      items: config.items.length,
      shop: config.shop && [config.shop.refreshMs, config.shop.rows, config.shop.factors, config.shop.activePool.length, config.shop.compatPool.length],
    }).toMatchInlineSnapshot(`
      {
        "cells": 24,
        "durations": [
          180000,
          300000,
          480000,
          240000,
        ],
        "items": 41,
        "key": "m1@m1-economy-6",
        "openMs": 1000,
        "recovery": [
          100,
          100,
          60000,
        ],
        "refillIntervalMs": 90000,
        "revealMs": [
          1000,
          1500,
          2000,
          3000,
          4000,
          5000,
        ],
        "shop": [
          600000,
          12,
          [
            {
              "ratio": {
                "den": 1,
                "num": 1,
              },
              "weight": 5,
            },
            {
              "ratio": {
                "den": 10,
                "num": 11,
              },
              "weight": 3,
            },
            {
              "ratio": {
                "den": 4,
                "num": 5,
              },
              "weight": 2,
            },
          ],
          37,
          41,
        ],
        "startCash": 8000,
      }
    `);
  });

  it('GameConfig 只含 JSON 值，可无损往返', () => {
    expect(JSON.parse(JSON.stringify(config))).toEqual(config);
  });
});
