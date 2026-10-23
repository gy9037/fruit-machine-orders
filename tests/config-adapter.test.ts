// L6：扁平 params → GameConfig 逐字段比对源 JSON（docs/plan/06-tech.md §5.7）。
import { describe, expect, it } from 'vitest';
import rawConfig from '../config/m1.config.json';
import rawLegacyConfig from '../config/legacy/m1-economy-1.config.json';
import { adaptConfig, bpRatio, validateConfig } from '../src/domain';
import type { GameConfig } from '../src/domain';
import { rawSampleConfig, sampleConfig } from './helpers';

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
    expect(config.key).toBe('m1@m1-economy-2');
    expect(config.schemaVersion).toBe(rawConfig.schema_version);
    expect(config.migratesFrom).toEqual(['m1@m1-economy-1']);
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

describe('配置适配器：机台', () => {
  it('SLOT_TABLE → machine.cells，逐格保留 id／图案／倍率与序号', () => {
    expect(config.machine.cells).toHaveLength(params.SLOT_TABLE.length);
    params.SLOT_TABLE.forEach((slot, i) => {
      expect(config.machine.cells[i]).toEqual({ index: i, id: slot.id, symbolId: slot.symbol, multiplier: slot.multiplier });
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
    const gray = config.items.find((i) => i.id === 'junk_gray');
    expect(gray).toMatchObject({ kind: 'junk', qualityId: 'gray', sellPriceMinor: params.QUALITY_TABLE.gray.junk_price });
  });

  it('暂停上下文进入 timerPolicy', () => {
    expect(config.timerPolicy).toEqual({
      activeOrdersPausedIn: params.ORDER_TIMER_PAUSE_CONTEXTS,
      refillPausedIn: params.REFILL_TIMER_PAUSE_CONTEXTS,
    });
  });
});

describe('配置适配器：箱子、品质、组件', () => {
  it('QUALITY_TABLE → qualities；reveal_seconds×1000', () => {
    expect(config.qualities).toEqual(
      Object.entries(params.QUALITY_TABLE).map(([id, q]) => ({
        id,
        cells: q.cells,
        revealMs: q.reveal_seconds * 1000,
        junkPriceMinor: q.junk_price,
        componentPriceMinor: q.component_price,
      })),
    );
  });

  it('BOX_TYPES → boxes.types；BOX_OPEN_SECONDS×1000', () => {
    expect(config.boxes.openMs).toBe(params.BOX_OPEN_SECONDS * 1000);
    params.BOX_TYPES.forEach((box, i) => {
      expect(config.boxes.types[i]).toEqual({
        id: box.id,
        label: box.label,
        priceMinor: box.price,
        gridCells: box.grid_cells,
        countWeights: Object.entries(box.counts).map(([count, weight]) => ({ count: Number(count), weight })),
        qualityWeights: Object.entries(box.quality_weights).map(([qualityId, weight]) => ({ qualityId, weight })),
        componentChance: Object.fromEntries(Object.entries(box.component_bp).map(([q, bp]) => [q, bpRatio(bp)])),
      });
    });
  });

  it('COMPONENTS → items(kind:component)，效果字段逐项转换，售价取品质表', () => {
    for (const c of params.COMPONENTS) {
      const def = config.items.find((i) => i.id === c.id);
      expect(def?.kind).toBe('component');
      expect(def?.label).toBe(c.label);
      expect(def?.qualityId).toBe(c.quality);
      const quality = c.quality as keyof typeof params.QUALITY_TABLE;
      expect(def?.sellPriceMinor).toBe(params.QUALITY_TABLE[quality].component_price);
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
  });

  it('COMPONENT_* → components', () => {
    expect(config.components).toEqual({
      slots: ['slot_1', 'slot_2', 'slot_3'],
      stacking: 'unique_by_def',
      installFeeMinor: params.COMPONENT_INSTALL_FEE,
      rtpCap: bpRatio(9900),
      costBounds: { min: bpRatio(9000), max: bpRatio(12000) },
      yieldBounds: { min: bpRatio(8500), max: bpRatio(11500) },
    });
  });

  it('NORMAL_RECYCLE_ENABLED／WAREHOUSE_CAP／CUSTOMER_FLOW_ENABLED → features；null 表示无上限', () => {
    expect(config.features).toEqual({ sellItemChannel: true, warehouseCap: null, customerFlow: true });
    expect(adapted((_r, p) => (p.WAREHOUSE_CAP = 40)).features.warehouseCap).toBe(40);
    expect(adapted((_r, p) => (p.NORMAL_RECYCLE_ENABLED = false)).features.sellItemChannel).toBe(false);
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
      items: config.items.map((i) => i.id),
    }).toMatchInlineSnapshot(`
      {
        "cells": 24,
        "durations": [
          180000,
          300000,
          480000,
          240000,
        ],
        "items": [
          "junk_gray",
          "junk_green",
          "junk_blue",
          "junk_purple",
          "efficiency",
          "bulk",
          "recycler",
          "apple_focus",
          "watermelon_focus",
          "ledger",
          "bar_focus",
          "scanner",
        ],
        "key": "m1@m1-economy-2",
        "openMs": 2000,
        "recovery": [
          100,
          100,
          60000,
        ],
        "refillIntervalMs": 90000,
        "revealMs": [
          3000,
          2000,
          4000,
          3000,
        ],
        "startCash": 8000,
      }
    `);
  });

  it('GameConfig 只含 JSON 值，可无损往返', () => {
    expect(JSON.parse(JSON.stringify(config))).toEqual(config);
  });
});
