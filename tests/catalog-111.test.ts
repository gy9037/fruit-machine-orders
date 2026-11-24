// #111：37 项目录、旧四杂物兼容定义与纯材料配方的数据契约。
// 预期值在本文件按批准表与独立概率模型写出，不从被测数据现算；只验证数据与查询，不代表经济验收。
import { describe, expect, it } from 'vitest';
import {
  CATALOG,
  catalogItem,
  checkCatalog,
  dropPoolIds,
  dropProbability,
  legacyJunkDef,
  pathLevelEffect,
  purchasePoolIds,
  upgradeRecipe,
} from '../src/domain/catalog';
import type { CatalogBoxId, CatalogData } from '../src/domain/catalog';
import { economy2Config } from './helpers';

const sources = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

const BOXES: CatalogBoxId[] = ['scrap', 'workshop', 'premium'];

// ── 独立预期：批准表 ──────────────────────────────────

const REAL_BY_QUALITY: Record<string, string[]> = {
  gray: [
    'phillips_screwdriver',
    'slotted_screwdriver',
    'diagonal_cutters',
    'heat_shrink_tube',
    'cable_tie',
    'glass_cartridge_fuse',
    'compartment_organizer',
  ],
  green: [
    'hex_key',
    'needle_nose_pliers',
    'lead_free_solder_wire',
    'pvc_insulating_tape',
    'braided_sleeve',
    'stranded_hookup_wire',
    'aluminium_electrolytic_capacitor',
    'deep_groove_ball_bearing',
    'drawer_parts_cabinet',
  ],
  blue: [
    'automatic_wire_stripper',
    'digital_multimeter',
    'no_clean_flux',
    'enclosed_switching_psu',
    'shaft_coupling',
    'timing_pulley',
  ],
  purple: ['ferrule_crimper', 'timing_belt', 'toolbox'],
  gold: ['slotted_optical_sensor', 'brushed_dc_gearmotor'],
  red: ['incremental_rotary_encoder', 'rotary_solenoid'],
};
const ENHANCEMENT_BY_QUALITY: Record<string, string[]> = {
  green: ['efficiency', 'bulk', 'recycler'],
  blue: ['apple_focus', 'watermelon_focus', 'ledger'],
  purple: ['bar_focus', 'scanner'],
};
const ENHANCEMENT_IDS = Object.values(ENHANCEMENT_BY_QUALITY).flat();
const REAL_IDS = Object.values(REAL_BY_QUALITY).flat();

/** 已批完整占格表（宽×高）。 */
const FOOTPRINTS: Record<string, string[]> = {
  '1x1': [
    'hex_key',
    'lead_free_solder_wire',
    'no_clean_flux',
    'pvc_insulating_tape',
    'aluminium_electrolytic_capacitor',
    'slotted_optical_sensor',
    'glass_cartridge_fuse',
    'enclosed_switching_psu',
    'incremental_rotary_encoder',
    'apple_focus',
    'watermelon_focus',
    'bar_focus',
    'brushed_dc_gearmotor',
    'rotary_solenoid',
    'deep_groove_ball_bearing',
    'shaft_coupling',
    'timing_pulley',
  ],
  '1x2': [
    'phillips_screwdriver',
    'slotted_screwdriver',
    'needle_nose_pliers',
    'diagonal_cutters',
    'automatic_wire_stripper',
    'ferrule_crimper',
    'digital_multimeter',
    'scanner',
    'heat_shrink_tube',
    'cable_tie',
    'efficiency',
  ],
  '1x3': ['braided_sleeve'],
  '2x2': ['stranded_hookup_wire', 'timing_belt', 'compartment_organizer'],
  '2x3': ['recycler', 'toolbox', 'ledger'],
  '3x3': ['bulk', 'drawer_parts_cabinet'],
};

/** 基础价（币）。 */
const PRICE_COINS: Record<string, number> = {
  phillips_screwdriver: 1,
  slotted_screwdriver: 1,
  hex_key: 2,
  needle_nose_pliers: 5,
  diagonal_cutters: 1,
  automatic_wire_stripper: 8,
  ferrule_crimper: 24,
  digital_multimeter: 16,
  lead_free_solder_wire: 4,
  no_clean_flux: 6,
  heat_shrink_tube: 1,
  cable_tie: 1,
  pvc_insulating_tape: 2,
  braided_sleeve: 3,
  stranded_hookup_wire: 4,
  aluminium_electrolytic_capacitor: 3,
  slotted_optical_sensor: 40,
  glass_cartridge_fuse: 1,
  enclosed_switching_psu: 16,
  incremental_rotary_encoder: 120,
  brushed_dc_gearmotor: 60,
  rotary_solenoid: 80,
  deep_groove_ball_bearing: 5,
  shaft_coupling: 12,
  timing_belt: 30,
  timing_pulley: 14,
  compartment_organizer: 1,
  drawer_parts_cabinet: 8,
  toolbox: 36,
  efficiency: 3,
  bulk: 3,
  recycler: 3,
  apple_focus: 8,
  watermelon_focus: 8,
  ledger: 8,
  bar_focus: 20,
  scanner: 20,
};

const REAL_QUOTA: Record<string, number> = { gray: 12, green: 6, blue: 3, purple: 1, gold: 1, red: 1 };
const ENHANCEMENT_QUOTA: Record<string, number> = { green: 2, blue: 1, purple: 1 };

// ── 独立概率模型 ──────────────────────────────────────
// 每抽品质 = 现行四品质权重，紫按 7/10 留紫、1/4 金、1/20 红拆分；
// 绿/蓝/紫中增强件占比沿现行 component_bp；同品质同来源品种等概率。

type Q = [bigint, bigint];
const q = (n: number | bigint, d: number | bigint = 1): Q => norm([BigInt(n), BigInt(d)]);
function norm([n, d]: Q): Q {
  let a = n < 0n ? -n : n;
  let b = d;
  while (b !== 0n) [a, b] = [b, a % b];
  return [n / a, d / a];
}
const mul = (x: Q, y: Q): Q => norm([x[0] * y[0], x[1] * y[1]]);
const add = (x: Q, y: Q): Q => norm([x[0] * y[1] + y[0] * x[1], x[1] * y[1]]);
const sub = (x: Q, y: Q): Q => add(x, [-y[0], y[1]]);

const BASE_QUALITY_WEIGHTS: Record<CatalogBoxId, Record<string, number>> = {
  scrap: { gray: 650, green: 280, blue: 65, purple: 5 },
  workshop: { gray: 400, green: 400, blue: 180, purple: 20 },
  premium: { gray: 200, green: 400, blue: 330, purple: 70 },
};
const PURPLE_SPLIT: Record<string, Q> = { purple: q(7, 10), gold: q(1, 4), red: q(1, 20) };
const ENHANCEMENT_SHARE_BP: Record<CatalogBoxId, Record<string, number>> = {
  scrap: { green: 800, blue: 3000, purple: 6000 },
  workshop: { green: 1200, blue: 3500, purple: 6500 },
  premium: { green: 1500, blue: 4500, purple: 7500 },
};

function qualityProbability(box: CatalogBoxId, quality: string): Q {
  const w = BASE_QUALITY_WEIGHTS[box];
  const total = Object.values(w).reduce((s, v) => s + v, 0);
  if (quality in PURPLE_SPLIT) return mul(q(w.purple!, total), PURPLE_SPLIT[quality]!);
  return q(w[quality]!, total);
}

function expectedDrop(box: CatalogBoxId, id: string): Q {
  const enhancementQuality = Object.keys(ENHANCEMENT_BY_QUALITY).find((k) => ENHANCEMENT_BY_QUALITY[k]!.includes(id));
  if (enhancementQuality !== undefined) {
    const share = q(ENHANCEMENT_SHARE_BP[box][enhancementQuality]!, 10000);
    return mul(mul(qualityProbability(box, enhancementQuality), share), q(1, ENHANCEMENT_BY_QUALITY[enhancementQuality]!.length));
  }
  const quality = Object.keys(REAL_BY_QUALITY).find((k) => REAL_BY_QUALITY[k]!.includes(id))!;
  const enhancementShare = ENHANCEMENT_SHARE_BP[box][quality];
  const realShare = enhancementShare === undefined ? q(1) : sub(q(1), q(enhancementShare, 10000));
  return mul(mul(qualityProbability(box, quality), realShare), q(1, REAL_BY_QUALITY[quality]!.length));
}

const asQ = (id: string, box: CatalogBoxId): Q => {
  const p = dropProbability(box, id);
  if (p === null) throw new Error(`${id} 缺 ${box} 概率`);
  return [BigInt(p.num), BigInt(p.den)];
};

// ── 测试 ──────────────────────────────────────────────

describe('#111 目录身份与计数', () => {
  it('内置数据通过一致性检查', () => {
    expect(checkCatalog(CATALOG)).toEqual([]);
  });

  it('37 活跃品种 = 29 真实物品 + 8 增强件，另 4 旧杂物；ID 全局唯一', () => {
    expect(CATALOG.items.map((i) => i.id).sort()).toEqual([...REAL_IDS, ...ENHANCEMENT_IDS].sort());
    expect(CATALOG.items.filter((i) => i.origin === 'real_item').map((i) => i.id).sort()).toEqual([...REAL_IDS].sort());
    expect(CATALOG.legacyJunk.map((j) => j.id)).toEqual(['junk_gray', 'junk_green', 'junk_blue', 'junk_purple']);
    const all = [...CATALOG.items.map((i) => i.id), ...CATALOG.legacyJunk.map((j) => j.id)];
    expect(new Set(all).size).toBe(41);
  });

  it('品质按批准分组：灰7/绿12/蓝9/紫5/金2/红2', () => {
    for (const [quality, ids] of Object.entries(REAL_BY_QUALITY)) {
      for (const id of ids) expect(catalogItem(id)?.qualityId, id).toBe(quality);
    }
    for (const [quality, ids] of Object.entries(ENHANCEMENT_BY_QUALITY)) {
      for (const id of ids) expect(catalogItem(id)?.qualityId, id).toBe(quality);
    }
    const counts: Record<string, number> = {};
    for (const i of CATALOG.items) counts[i.qualityId] = (counts[i.qualityId] ?? 0) + 1;
    expect(counts).toEqual({ gray: 7, green: 12, blue: 9, purple: 5, gold: 2, red: 2 });
  });

  it('八增强件 ID 与品质对应目录前的组件定义（m1-economy-2），旧四杂物对应原 junk_<品质> 及原价', () => {
    const config = economy2Config();
    const components = config.items.filter((d) => d.kind === 'component');
    expect(components.map((c) => c.id).sort()).toEqual([...ENHANCEMENT_IDS].sort());
    for (const c of components) {
      expect(catalogItem(c.id)?.origin).toBe('enhancement');
      expect(catalogItem(c.id)?.qualityId).toBe(c.qualityId);
      expect(catalogItem(c.id)?.label).toBe(c.label);
    }
    for (const junk of config.items.filter((d) => d.kind === 'junk')) {
      const def = legacyJunkDef(junk.id);
      expect(def, junk.id).not.toBeNull();
      expect(def!.qualityId).toBe(junk.qualityId);
      expect(def!.basePriceMinor).toBe(junk.basePriceMinor);
    }
  });

  it('开台准备三件角色为供电/运转/出果，其他品种无开台准备角色', () => {
    const roles = Object.fromEntries(
      CATALOG.items.filter((i) => i.firstRepairRole !== null).map((i) => [i.id, i.firstRepairRole]),
    );
    expect(roles).toEqual({ enclosed_switching_psu: 'power', brushed_dc_gearmotor: 'drive', rotary_solenoid: 'dispense' });
  });
});

describe('#111 占格、价格与额度', () => {
  it('完整 37 项占格按批准表，分布 17/11/1/3/3/2，与品质无关', () => {
    expect(Object.values(FOOTPRINTS).map((ids) => ids.length)).toEqual([17, 11, 1, 3, 3, 2]);
    for (const [size, ids] of Object.entries(FOOTPRINTS)) {
      const [w, h] = size.split('x').map(Number);
      for (const id of ids) expect(catalogItem(id)?.footprint, id).toEqual({ w, h });
    }
    // 同为绿色却占 1×1、1×2、1×3、2×2、3×3：尺寸不由品质推出。
    const greenSizes = new Set(
      CATALOG.items.filter((i) => i.qualityId === 'green').map((i) => `${i.footprint.w}x${i.footprint.h}`),
    );
    expect(greenSizes.size).toBeGreaterThan(1);
  });

  it('基础价为精确整数最小单位', () => {
    for (const [id, price] of Object.entries(PRICE_COINS)) expect(catalogItem(id)?.basePriceMinor, id).toBe(price * 100);
    expect(Object.keys(PRICE_COINS)).toHaveLength(37);
    expect(CATALOG.legacyJunk.map((j) => j.basePriceMinor)).toEqual([100, 400, 1200, 3000]);
  });

  it('每品种独立额度：真实灰12/绿6/蓝3/紫金红1，增强件绿2/蓝1/紫1，旧杂物12/6/3/1', () => {
    for (const [quality, ids] of Object.entries(REAL_BY_QUALITY)) {
      for (const id of ids) expect(catalogItem(id)?.purchaseQuota, id).toBe(REAL_QUOTA[quality]);
    }
    for (const [quality, ids] of Object.entries(ENHANCEMENT_BY_QUALITY)) {
      for (const id of ids) expect(catalogItem(id)?.purchaseQuota, id).toBe(ENHANCEMENT_QUOTA[quality]);
    }
    expect(CATALOG.legacyJunk.map((j) => j.purchaseQuota)).toEqual([12, 6, 3, 1]);
  });
});

describe('#111 三箱逐品种精确概率', () => {
  it.each(BOXES)('%s：每个品种等于独立模型的最简分数', (box) => {
    for (const id of [...REAL_IDS, ...ENHANCEMENT_IDS]) {
      const got = asQ(id, box);
      expect(got, `${id} 应为最简分数`).toEqual(norm(got));
      expect(got.map(String), `${box}/${id}`).toEqual(expectedDrop(box, id).map(String));
    }
  });

  it.each(BOXES)('%s：逐品种合计恰为 1，旧杂物不新增掉落', (box) => {
    let sum = q(0);
    for (const id of dropPoolIds()) sum = add(sum, asQ(id, box));
    expect(sum.map(String)).toEqual(['1', '1']);
    for (const junk of CATALOG.legacyJunk) expect(dropProbability(box, junk.id)).toBeNull();
  });

  it('来源抽样值逐字核对', () => {
    const literal: Array<[string, CatalogBoxId, string]> = [
      ['phillips_screwdriver', 'scrap', '13/140'],
      ['hex_key', 'scrap', '161/5625'],
      ['no_clean_flux', 'premium', '121/4000'],
      ['ferrule_crimper', 'workshop', '49/30000'],
      ['slotted_optical_sensor', 'premium', '7/800'],
      ['rotary_solenoid', 'scrap', '1/8000'],
      ['efficiency', 'scrap', '14/1875'],
      ['ledger', 'premium', '99/2000'],
      ['scanner', 'workshop', '91/20000'],
    ];
    for (const [id, box, frac] of literal) {
      const p = dropProbability(box, id)!;
      expect(`${p.num}/${p.den}`, `${box}/${id}`).toBe(frac);
    }
  });

  it('按品质汇总等于候选品质概率（紫拆紫/金/红）', () => {
    const want: Record<CatalogBoxId, Record<string, string>> = {
      scrap: { gray: '13/20', green: '7/25', blue: '13/200', purple: '7/2000', gold: '1/800', red: '1/4000' },
      workshop: { gray: '2/5', green: '2/5', blue: '9/50', purple: '7/500', gold: '1/200', red: '1/1000' },
      premium: { gray: '1/5', green: '2/5', blue: '33/100', purple: '49/1000', gold: '7/400', red: '7/2000' },
    };
    for (const box of BOXES) {
      const sums: Record<string, Q> = {};
      for (const i of CATALOG.items) sums[i.qualityId] = add(sums[i.qualityId] ?? q(0), asQ(i.id, box));
      const got = Object.fromEntries(Object.entries(sums).map(([k, [n, d]]) => [k, `${n}/${d}`]));
      expect(got, box).toEqual(want[box]);
    }
  });
});

describe('#111 纯材料升级配方', () => {
  const FOCUS_LV2 = { stranded_hookup_wire: 1, heat_shrink_tube: 3, aluminium_electrolytic_capacitor: 1 };
  const FOCUS_LV3 = { aluminium_electrolytic_capacitor: 2, pvc_insulating_tape: 1, no_clean_flux: 1, heat_shrink_tube: 2 };
  const RECIPES: Record<string, [Record<string, number>, Record<string, number>]> = {
    efficiency: [
      { aluminium_electrolytic_capacitor: 2, glass_cartridge_fuse: 2, lead_free_solder_wire: 1 },
      { aluminium_electrolytic_capacitor: 2, lead_free_solder_wire: 2, no_clean_flux: 1, glass_cartridge_fuse: 2 },
    ],
    bulk: [
      { deep_groove_ball_bearing: 2, cable_tie: 2, stranded_hookup_wire: 1 },
      { deep_groove_ball_bearing: 3, shaft_coupling: 1, braided_sleeve: 1 },
    ],
    recycler: [
      { stranded_hookup_wire: 2, heat_shrink_tube: 2, deep_groove_ball_bearing: 1 },
      { timing_pulley: 1, deep_groove_ball_bearing: 2, braided_sleeve: 1, heat_shrink_tube: 2 },
    ],
    apple_focus: [FOCUS_LV2, FOCUS_LV3],
    watermelon_focus: [FOCUS_LV2, FOCUS_LV3],
    bar_focus: [FOCUS_LV2, FOCUS_LV3],
    scanner: [
      { aluminium_electrolytic_capacitor: 1, glass_cartridge_fuse: 2, stranded_hookup_wire: 1 },
      { aluminium_electrolytic_capacitor: 2, no_clean_flux: 1, stranded_hookup_wire: 1, glass_cartridge_fuse: 2 },
    ],
    ledger: [
      { cable_tie: 3, pvc_insulating_tape: 1 },
      { cable_tie: 4, pvc_insulating_tape: 3 },
    ],
  };

  it.each(Object.entries(RECIPES))('%s：Lv1→2、Lv2→3 按批准表', (pathId, [lv2, lv3]) => {
    const toMap = (from: number) =>
      Object.fromEntries(upgradeRecipe(pathId, from)!.recipe.map((m) => [m.itemId, m.qty] as const));
    expect(toMap(1)).toEqual(lv2);
    expect(toMap(2)).toEqual(lv3);
    expect(upgradeRecipe(pathId, 1)!.toLevel).toBe(2);
    expect(upgradeRecipe(pathId, 2)!.toLevel).toBe(3);
  });

  it('只有 8×2 条边：初装只需本体（无 0→1），首版最高 3 级之后无边', () => {
    expect(CATALOG.recipes).toHaveLength(16);
    expect(new Set(CATALOG.recipes.map((e) => e.pathId))).toEqual(new Set(ENHANCEMENT_IDS));
    for (const pathId of ENHANCEMENT_IDS) {
      expect(upgradeRecipe(pathId, 0)).toBeNull();
      expect(upgradeRecipe(pathId, 3)).toBeNull();
    }
    expect(upgradeRecipe('efficiency_legacy', 1)).toBeNull();
  });

  it('零币费、无专用身份：配方只含物品 ID 与正整数数量，材料都是普通可售真实物品', () => {
    const firstRepair = new Set(['enclosed_switching_psu', 'brushed_dc_gearmotor', 'rotary_solenoid']);
    for (const edge of CATALOG.recipes) {
      expect(Object.keys(edge).sort()).toEqual(['fromLevel', 'pathId', 'recipe', 'toLevel']);
      for (const m of edge.recipe) {
        expect(Object.keys(m).sort()).toEqual(['itemId', 'qty']);
        expect(Number.isSafeInteger(m.qty) && m.qty > 0).toBe(true);
        expect(REAL_IDS).toContain(m.itemId);
        expect(firstRepair.has(m.itemId)).toBe(false);
        const def = catalogItem(m.itemId)!;
        expect(def.purchaseQuota).toBeGreaterThan(0);
        expect(purchasePoolIds(false)).toContain(m.itemId);
      }
    }
  });
});

describe('#111 等级效果合同（已接受 R4 表）', () => {
  const bp = (id: string, level: number) =>
    pathLevelEffect(id, level)!.effects.map((e) => `${e.kind}${'symbolId' in e ? `:${e.symbolId}` : ''}=${e.ratio.num}/${e.ratio.den}`);

  it('三级数值逐项核对，节能用每分成本口径而非现行每局折扣', () => {
    const want: Record<string, string[][]> = {
      efficiency: [['credit_cost=9900/10000'], ['credit_cost=9700/10000'], ['credit_cost=9500/10000']],
      bulk: [
        ['credit_cost=12000/10000', 'yield=11500/10000'],
        ['credit_cost=12000/10000', 'yield=11800/10000'],
        ['credit_cost=12000/10000', 'yield=12200/10000'],
      ],
      recycler: [['recycle=10300/10000'], ['recycle=10400/10000'], ['recycle=10500/10000']],
      apple_focus: [['weight:apple=10600/10000'], ['weight:apple=10800/10000'], ['weight:apple=11000/10000']],
      watermelon_focus: [
        ['weight:watermelon=10600/10000'],
        ['weight:watermelon=10800/10000'],
        ['weight:watermelon=11000/10000'],
      ],
      bar_focus: [['weight:bar=10400/10000'], ['weight:bar=10600/10000'], ['weight:bar=10800/10000']],
      ledger: [['order_reward=10300/10000'], ['order_reward=10400/10000'], ['order_reward=10500/10000']],
      scanner: [['reveal=7500/10000'], ['reveal=6500/10000'], ['reveal=5500/10000']],
    };
    for (const [id, rows] of Object.entries(want)) {
      rows.forEach((row, i) => expect(bp(id, i + 1), `${id} Lv${i + 1}`).toEqual(row));
      expect(pathLevelEffect(id, 4)).toBeNull();
    }
    for (const row of CATALOG.levelEffects) {
      for (const e of row.effects) expect(e.kind).not.toBe('cost');
    }
  });
});

describe('#111 收购池与旧档兼容常量', () => {
  it('无旧杂物数据用 37 池，有旧杂物数据用固定 41 池；掉落池只含 37', () => {
    expect(purchasePoolIds(false)).toHaveLength(37);
    expect(purchasePoolIds(true)).toHaveLength(41);
    expect(purchasePoolIds(true).slice(0, 37)).toEqual(purchasePoolIds(false));
    expect(purchasePoolIds(true).slice(37)).toEqual(['junk_gray', 'junk_green', 'junk_blue', 'junk_purple']);
    expect(dropPoolIds()).toEqual(purchasePoolIds(false));
    for (const junk of CATALOG.legacyJunk) expect(catalogItem(junk.id)).toBeNull();
  });
});

describe('#111 只读与一致性检查反例', () => {
  it('查询结果深冻结，不能改写内部数据', () => {
    const item = catalogItem('cable_tie')!;
    expect(() => {
      (item as { purchaseQuota: number }).purchaseQuota = 99;
    }).toThrow();
    expect(() => {
      (item.drop.scrap as { num: number }).num = 1;
    }).toThrow();
    expect(() => (purchasePoolIds(true) as string[]).push('x')).toThrow();
    expect(() => (upgradeRecipe('ledger', 1)!.recipe as unknown[]).pop()).toThrow();
    expect(catalogItem('cable_tie')!.purchaseQuota).toBe(12);
  });

  const mutate = (fn: (d: CatalogData & Record<string, any>) => void): string[] => {
    // JSON 往返拆开同组品种共享的概率对象，使每例只改一处。
    const copy = JSON.parse(JSON.stringify(CATALOG)) as CatalogData & Record<string, any>;
    fn(copy);
    return checkCatalog(copy);
  };

  it.each<[string, (d: any) => void, RegExp]>([
    ['重复 ID', (d) => (d.items[1].id = d.items[0].id), /重复 ID phillips_screwdriver/],
    ['旧杂物与活跃品种撞 ID', (d) => (d.legacyJunk[0].id = 'cable_tie'), /重复 ID cable_tie/],
    ['少一个品种', (d) => d.items.pop(), /活跃品种应为 37/],
    ['旧杂物数量', (d) => d.legacyJunk.pop(), /旧杂物应为 4/],
    ['尺寸分布改变', (d) => (d.items[0].footprint = { w: 1, h: 1 }), /1x1 应为 17 项，实为 18/],
    ['非整数尺寸', (d) => (d.items[0].footprint = { w: 1.5, h: 1 }), /宽高必须为正整数/],
    ['价格非正', (d) => (d.items[0].basePriceMinor = 0), /basePriceMinor: 必须为正整数/],
    ['额度不可追溯', (d) => (d.items[0].purchaseQuota = 6), /应为额度规则值 12/],
    ['旧杂物额度', (d) => (d.legacyJunk[3].purchaseQuota = 2), /旧杂物额度规则值 1/],
    ['概率合计不为 1', (d) => (d.items[0].drop.scrap = { num: 14, den: 140 }), /drop\.scrap: 逐品种概率合计为 141\/140/],
    ['概率为零', (d) => (d.items[0].drop.workshop = { num: 0, den: 1 }), /必须为正的精确分数/],
    ['未知箱型', (d) => (d.items[0].drop.mystery = { num: 1, den: 2 }), /未知箱型/],
    ['未知品质', (d) => (d.items[0].qualityId = 'rainbow'), /未知品质 rainbow/],
    ['配方引用未知物品', (d) => (d.recipes[0].recipe[0].itemId = 'unobtainium'), /未知或非活跃物品/],
    ['配方引用旧杂物', (d) => (d.recipes[0].recipe[0].itemId = 'junk_gray'), /未知或非活跃物品/],
    ['配方含增强件', (d) => (d.recipes[0].recipe[0].itemId = 'scanner'), /增强件不能作材料/],
    ['配方含开台准备件', (d) => (d.recipes[0].recipe[0].itemId = 'rotary_solenoid'), /修理机器必要件不能作材料/],
    ['数量为零', (d) => (d.recipes[0].recipe[0].qty = 0), /数量必须为正整数/],
    ['数量非整数', (d) => (d.recipes[0].recipe[0].qty = 1.5), /数量必须为正整数/],
    ['重复材料', (d) => d.recipes[0].recipe.push({ ...d.recipes[0].recipe[0] }), /重复材料/],
    ['空配方', (d) => (d.recipes[0].recipe = []), /纯材料配方不能为空/],
    ['跳级', (d) => (d.recipes[0].toLevel = 3), /相邻正整数等级/],
    ['重复升级边', (d) => d.recipes.push(structuredClone(d.recipes[0])), /重复升级边 efficiency@1/],
    ['缺升级边', (d) => d.recipes.splice(1, 1), /recipes\.efficiency: 缺 2→3/],
    ['路径不是增强件', (d) => (d.recipes[0].pathId = 'cable_tie'), /不是增强件 cable_tie/],
    ['缺等级效果', (d) => d.levelEffects.splice(0, 1), /levelEffects\.efficiency: 缺 Lv1/],
    ['增强件带开台准备角色', (d) => (d.items.find((i: any) => i.id === 'ledger').firstRepairRole = 'power'), /增强件不是修理机器件/],
  ])('%s 被拒绝', (_name, fn, pattern) => {
    const errors = mutate(fn);
    expect(errors.join('\n')).toMatch(pattern);
  });
});

describe('#111 修复1：升级边与等级效果双向关联', () => {
  type Edge = CatalogData['recipes'][number];
  type Row = CatalogData['levelEffects'][number];
  const edge = (pathId: string, fromLevel: number, toLevel = fromLevel + 1): Edge => ({
    pathId,
    fromLevel,
    toLevel,
    recipe: [{ itemId: 'cable_tie', qty: 1 }],
  });
  const row = (pathId: string, level: number): Row => ({
    pathId,
    level,
    effects: [{ kind: 'order_reward', ratio: { num: 10600, den: 10000 } }],
  });
  /** 以类型化输入追加，不改正式数据。 */
  const extend = (edges: Edge[], rows: Row[]): string[] =>
    checkCatalog({ ...CATALOG, recipes: [...CATALOG.recipes, ...edges], levelEffects: [...CATALOG.levelEffects, ...rows] });

  it('合法虚构扩展：Lv4 效果 + 3→4 边可通过；正式数据仍无 Lv4', () => {
    expect(extend([edge('ledger', 3)], [row('ledger', 4)])).toEqual([]);
    expect(extend([edge('ledger', 3), edge('ledger', 4)], [row('ledger', 4), row('ledger', 5)])).toEqual([]);
    expect(pathLevelEffect('ledger', 4)).toBeNull();
    expect(upgradeRecipe('ledger', 3)).toBeNull();
  });

  it.each<[string, Edge[], Row[], string[]]>([
    ['只有边、无目标效果', [edge('ledger', 3)], [], ['recipes[16]: ledger 缺 Lv4 等级效果']],
    ['只有效果、无来源边', [], [row('ledger', 4)], ['levelEffects[24]: ledger Lv4 缺来自 Lv3 的升级边']],
    [
      '缺中间等级',
      [edge('ledger', 4)],
      [row('ledger', 5)],
      ['recipes[16]: ledger 缺 Lv4 等级效果', 'levelEffects.ledger: 等级须从 Lv1 连续，Lv5 前缺 Lv4'],
    ],
    [
      '超大等级',
      [edge('scanner', 1e15)],
      [row('scanner', 1e15 + 1)],
      [
        'recipes[16]: scanner 缺 Lv1000000000000000 等级效果',
        'levelEffects.scanner: 等级须从 Lv1 连续，Lv1000000000000001 前缺 Lv4',
      ],
    ],
  ])('%s：结构化拒绝', (_name, edges, rows, want) => {
    expect(extend(edges, rows)).toEqual(want);
  });

  it('安全整数上界的等级被有界拒绝，不按等级数值循环', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const start = performance.now();
    const errors = extend([edge('bulk', max, max + 1)], [row('bulk', max)]);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.length).toBeLessThan(10);
    expect(errors.join('\n')).toMatch(/相邻正整数等级/);
    expect(errors.join('\n')).toMatch(/levelEffects\.bulk: 等级须从 Lv1 连续/);
  });

  it('正式数据每条边两端都有效果行，每个 Lv>1 都有来自前一级的边', () => {
    for (const e of CATALOG.recipes) {
      expect(pathLevelEffect(e.pathId, e.fromLevel), `${e.pathId}@${e.fromLevel}`).not.toBeNull();
      expect(pathLevelEffect(e.pathId, e.toLevel), `${e.pathId}@${e.toLevel}`).not.toBeNull();
    }
    for (const r of CATALOG.levelEffects) {
      if (r.level > 1) expect(upgradeRecipe(r.pathId, r.level - 1)?.toLevel, `${r.pathId} Lv${r.level}`).toBe(r.level);
    }
  });
});

describe('#111 修复2：公开查询静态深只读', () => {
  it('嵌套字段写入在编译期被拒绝，运行时冻结仍生效', () => {
    const item = catalogItem('cable_tie')!;
    const ratio = dropProbability('scrap', 'cable_tie')!;
    const edge = upgradeRecipe('ledger', 1)!;
    const effect = pathLevelEffect('ledger', 1)!;
    // 每条 @ts-expect-error 若类型不再只读，tsc 会因“未使用的指令”失败。
    expect(() => {
      // @ts-expect-error 品种字段只读
      item.purchaseQuota = 99;
    }).toThrow();
    expect(() => {
      // @ts-expect-error 嵌套占格只读
      item.footprint.w = 2;
    }).toThrow();
    expect(() => {
      // @ts-expect-error 嵌套概率只读
      item.drop.scrap.num = 1;
    }).toThrow();
    expect(() => {
      // @ts-expect-error 查询返回的分数只读
      ratio.den = 1;
    }).toThrow();
    expect(() => {
      // @ts-expect-error 配方数组只读
      edge.recipe.pop();
    }).toThrow();
    expect(() => {
      // @ts-expect-error 配方材料只读
      edge.recipe[0]!.qty = 0;
    }).toThrow();
    expect(() => {
      // @ts-expect-error 效果系数只读
      effect.effects[0]!.ratio.num = 1;
    }).toThrow();
    expect(() => {
      // @ts-expect-error 顶层目录只读
      CATALOG.items = [];
    }).toThrow();
    expect(() => {
      // @ts-expect-error 额度规则只读
      CATALOG.quotaRules.real_item.gray = 1;
    }).toThrow();
    expect(catalogItem('cable_tie')!.footprint).toEqual({ w: 1, h: 2 });
  });
});

describe('#111 接入边界与不含内部来源', () => {
  const catalogFiles = Object.entries(sources).filter(([p]) => p.includes('/domain/catalog/'));

  it('目录模块只经配置适配器接入运行时（#115）；其他模块只读 GameConfig，不直接引用目录', () => {
    const consumers = Object.entries(sources)
      .filter(([path]) => !path.includes('/domain/catalog/'))
      .filter(([, text]) => /from\s+['"][^'"]*\/catalog['"/]/.test(text))
      .map(([path]) => path.replace(/^.*\/src\//, 'src/'));
    expect(consumers).toEqual(['src/domain/config/adapter.ts']);
  });

  it('公共源码不含本地路径、外部链接或内部原稿名', () => {
    expect(catalogFiles.length).toBeGreaterThan(0);
    for (const [path, text] of catalogFiles) {
      expect(text, path).not.toMatch(/\.local|\/Users\/|https?:\/\/|catalog-draft|economy-final|USER-DECISIONS/);
    }
  });
});
