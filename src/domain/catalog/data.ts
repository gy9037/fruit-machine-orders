// 37 项目录、旧四杂物兼容定义与纯材料升级配方（#111）。
// [项目设定] 全部数值为项目自设、用户批准的首轮实现与验证基准，不是原厂参数，经济平衡未验收。
// 品种身份、名称、类别、品质：目录研究稿；基础价、每品种额度、三箱逐品种概率：经济终稿精确有理数；
// 占格与配方：用户批准的完整映射表；等级效果：已接受的 R4 三级效果表。旧固定 +25% 指定价不再沿用。
// 本模块尚未接入生产配置、存档或游戏入口。

import type { Ratio } from '../math';
import type {
  CatalogBoxId,
  CatalogCategoryDef,
  CatalogData,
  CatalogItemDef,
  CatalogQualityDef,
  ContractEffect,
  LegacyJunkDef,
  PathLevelEffect,
  UpgradeRecipe,
} from './types';

const r = (num: number, den: number): Ratio => ({ num, den });
const coins = (n: number): number => n * 100;

export const CATALOG_QUALITIES: readonly CatalogQualityDef[] = [
  { id: 'gray', label: '灰' },
  { id: 'green', label: '绿' },
  { id: 'blue', label: '蓝' },
  { id: 'purple', label: '紫' },
  { id: 'gold', label: '金' },
  { id: 'red', label: '红' },
];

export const CATALOG_CATEGORIES: readonly CatalogCategoryDef[] = [
  { id: 'tool', label: '工具' },
  { id: 'material', label: '材料' },
  { id: 'electronics', label: '电子元器件与电源模块' },
  { id: 'mechanical', label: '机电与机械零件' },
  { id: 'storage', label: '收纳用品' },
  { id: 'stationery', label: '文具' },
];

export const CATALOG_BOXES: readonly CatalogBoxId[] = ['scrap', 'workshop', 'premium'];

// 逐品种每抽概率（旧货箱／工坊箱／精选箱）。同品质同来源的品种等概率，故按组复用。
type Drop = Record<CatalogBoxId, Ratio>;
const drop = (scrap: Ratio, workshop: Ratio, premium: Ratio): Drop => ({ scrap, workshop, premium });
const REAL_GRAY = drop(r(13, 140), r(2, 35), r(1, 35));
const REAL_GREEN = drop(r(161, 5625), r(44, 1125), r(17, 450));
const REAL_BLUE = drop(r(91, 12000), r(39, 2000), r(121, 4000));
const REAL_PURPLE = drop(r(7, 15000), r(49, 30000), r(49, 12000));
const REAL_GOLD = drop(r(1, 1600), r(1, 400), r(7, 800));
const REAL_RED = drop(r(1, 8000), r(1, 2000), r(7, 4000));
const ENH_GREEN = drop(r(14, 1875), r(2, 125), r(1, 50));
const ENH_BLUE = drop(r(13, 2000), r(21, 1000), r(99, 2000));
const ENH_PURPLE = drop(r(21, 20000), r(91, 20000), r(147, 8000));

/** 每品种独立额度：真实物品灰12/绿6/蓝3/紫金红1；增强件绿2/蓝1/紫1；旧四杂物灰12/绿6/蓝3/紫1。 */
export const QUOTA_RULES: CatalogData['quotaRules'] = {
  real_item: { gray: 12, green: 6, blue: 3, purple: 1, gold: 1, red: 1 },
  enhancement: { green: 2, blue: 1, purple: 1 },
  legacy_junk: { gray: 12, green: 6, blue: 3, purple: 1 },
};

type Row = [
  id: string,
  label: string,
  categoryId: CatalogItemDef['categoryId'],
  qualityId: CatalogItemDef['qualityId'],
  w: number,
  h: number,
  basePriceCoins: number,
  drop: Drop,
  firstRepairRole?: CatalogItemDef['firstRepairRole'],
];

const realItem = ([id, label, categoryId, qualityId, w, h, price, d, role = null]: Row): CatalogItemDef => ({
  id,
  label,
  categoryId,
  qualityId,
  origin: 'real_item',
  footprint: { w, h },
  basePriceMinor: coins(price),
  purchaseQuota: QUOTA_RULES.real_item[qualityId]!,
  drop: d,
  firstRepairRole: role,
});

const enhancement = ([id, label, categoryId, qualityId, w, h, price, d]: Row): CatalogItemDef => ({
  ...realItem([id, label, categoryId, qualityId, w, h, price, d]),
  origin: 'enhancement',
  purchaseQuota: QUOTA_RULES.enhancement[qualityId]!,
});

export const CATALOG_ITEMS: readonly CatalogItemDef[] = [
  // 29 项真实物品
  realItem(['phillips_screwdriver', '十字螺丝刀', 'tool', 'gray', 1, 2, 1, REAL_GRAY]),
  realItem(['slotted_screwdriver', '一字螺丝刀', 'tool', 'gray', 1, 2, 1, REAL_GRAY]),
  realItem(['hex_key', '内六角扳手', 'tool', 'green', 1, 1, 2, REAL_GREEN]),
  realItem(['needle_nose_pliers', '尖嘴钳', 'tool', 'green', 1, 2, 5, REAL_GREEN]),
  realItem(['diagonal_cutters', '斜口钳', 'tool', 'gray', 1, 2, 1, REAL_GRAY]),
  realItem(['automatic_wire_stripper', '自动剥线钳', 'tool', 'blue', 1, 2, 8, REAL_BLUE]),
  realItem(['ferrule_crimper', '管形端子压接钳', 'tool', 'purple', 1, 2, 24, REAL_PURPLE]),
  realItem(['digital_multimeter', '数字万用表', 'tool', 'blue', 1, 2, 16, REAL_BLUE]),
  realItem(['lead_free_solder_wire', '无铅焊锡丝', 'material', 'green', 1, 1, 4, REAL_GREEN]),
  realItem(['no_clean_flux', '免洗助焊剂', 'material', 'blue', 1, 1, 6, REAL_BLUE]),
  realItem(['heat_shrink_tube', '热缩套管', 'material', 'gray', 1, 2, 1, REAL_GRAY]),
  realItem(['cable_tie', '自锁扎带', 'material', 'gray', 1, 2, 1, REAL_GRAY]),
  realItem(['pvc_insulating_tape', 'PVC 电气绝缘胶带', 'material', 'green', 1, 1, 2, REAL_GREEN]),
  realItem(['braided_sleeve', '编织线束护套', 'material', 'green', 1, 3, 3, REAL_GREEN]),
  realItem(['stranded_hookup_wire', '多股铜芯绝缘导线', 'material', 'green', 2, 2, 4, REAL_GREEN]),
  realItem(['aluminium_electrolytic_capacitor', '铝电解电容', 'electronics', 'green', 1, 1, 3, REAL_GREEN]),
  realItem(['slotted_optical_sensor', '槽型光电传感器', 'electronics', 'gold', 1, 1, 40, REAL_GOLD]),
  realItem(['glass_cartridge_fuse', '玻璃管熔断器', 'electronics', 'gray', 1, 1, 1, REAL_GRAY]),
  realItem(['enclosed_switching_psu', '封闭式开关电源', 'electronics', 'blue', 1, 1, 16, REAL_BLUE, 'power']),
  realItem(['incremental_rotary_encoder', '增量式旋转编码器', 'electronics', 'red', 1, 1, 120, REAL_RED]),
  realItem(['brushed_dc_gearmotor', '直流有刷减速电机', 'mechanical', 'gold', 1, 1, 60, REAL_GOLD, 'drive']),
  realItem(['rotary_solenoid', '旋转电磁铁', 'mechanical', 'red', 1, 1, 80, REAL_RED, 'dispense']),
  realItem(['deep_groove_ball_bearing', '深沟球轴承', 'mechanical', 'green', 1, 1, 5, REAL_GREEN]),
  realItem(['shaft_coupling', '轴联轴器', 'mechanical', 'blue', 1, 1, 12, REAL_BLUE]),
  realItem(['timing_belt', '同步带', 'mechanical', 'purple', 2, 2, 30, REAL_PURPLE]),
  realItem(['timing_pulley', '同步带轮', 'mechanical', 'blue', 1, 1, 14, REAL_BLUE]),
  realItem(['compartment_organizer', '可分隔零件盒', 'storage', 'gray', 2, 2, 1, REAL_GRAY]),
  realItem(['drawer_parts_cabinet', '多抽屉零件柜', 'storage', 'green', 3, 3, 8, REAL_GREEN]),
  realItem(['toolbox', '工具箱', 'storage', 'purple', 2, 3, 36, REAL_PURPLE]),
  // 8 种增强件：沿用现行组件稳定 ID、名称与品质
  enhancement(['efficiency', '节能电路', 'electronics', 'green', 1, 2, 3, ENH_GREEN]),
  enhancement(['bulk', '增产转鼓', 'mechanical', 'green', 3, 3, 3, ENH_GREEN]),
  enhancement(['recycler', '回收分拣器', 'mechanical', 'green', 2, 3, 3, ENH_GREEN]),
  enhancement(['apple_focus', '苹果导向片', 'electronics', 'blue', 1, 1, 8, ENH_BLUE]),
  enhancement(['watermelon_focus', '西瓜导向片', 'electronics', 'blue', 1, 1, 8, ENH_BLUE]),
  enhancement(['ledger', '履约账本', 'stationery', 'blue', 2, 3, 8, ENH_BLUE]),
  enhancement(['bar_focus', 'BAR 导向片', 'electronics', 'purple', 1, 1, 20, ENH_PURPLE]),
  enhancement(['scanner', '搜箱扫描器', 'tool', 'purple', 1, 2, 20, ENH_PURPLE]),
];

/** 沿用现行 junk_<quality> 物品 ID；只供旧档收购兼容，占格沿旧实例快照，不在此重定。 */
export const LEGACY_JUNK: readonly LegacyJunkDef[] = (
  [
    ['gray', '灰', 1],
    ['green', '绿', 4],
    ['blue', '蓝', 12],
    ['purple', '紫', 30],
  ] as const
).map(([qualityId, label, price]) => ({
  id: `junk_${qualityId}`,
  label: `旧杂物（${label}）`,
  qualityId,
  basePriceMinor: coins(price),
  purchaseQuota: QUOTA_RULES.legacy_junk[qualityId]!,
}));

type Mat = [itemId: string, qty: number];
const edge = (pathId: string, fromLevel: number, mats: readonly Mat[]): UpgradeRecipe => ({
  pathId,
  fromLevel,
  toLevel: fromLevel + 1,
  recipe: mats.map(([itemId, qty]) => ({ itemId, qty })),
});

const CAP = 'aluminium_electrolytic_capacitor';
const FUSE = 'glass_cartridge_fuse';
const SOLDER = 'lead_free_solder_wire';
const FLUX = 'no_clean_flux';
const BEARING = 'deep_groove_ball_bearing';
const TIE = 'cable_tie';
const WIRE = 'stranded_hookup_wire';
const COUPLING = 'shaft_coupling';
const SLEEVE = 'braided_sleeve';
const SHRINK = 'heat_shrink_tube';
const PULLEY = 'timing_pulley';
const TAPE = 'pvc_insulating_tape';

const FOCUS_LV2: readonly Mat[] = [[WIRE, 1], [SHRINK, 3], [CAP, 1]];
const FOCUS_LV3: readonly Mat[] = [[CAP, 2], [TAPE, 1], [FLUX, 1], [SHRINK, 2]];

/** 全 8 路径两级升级：纯材料、零币费；初装只需本体，故无 0→1 边。 */
export const UPGRADE_RECIPES: readonly UpgradeRecipe[] = [
  edge('efficiency', 1, [[CAP, 2], [FUSE, 2], [SOLDER, 1]]),
  edge('efficiency', 2, [[CAP, 2], [SOLDER, 2], [FLUX, 1], [FUSE, 2]]),
  edge('bulk', 1, [[BEARING, 2], [TIE, 2], [WIRE, 1]]),
  edge('bulk', 2, [[BEARING, 3], [COUPLING, 1], [SLEEVE, 1]]),
  edge('recycler', 1, [[WIRE, 2], [SHRINK, 2], [BEARING, 1]]),
  edge('recycler', 2, [[PULLEY, 1], [BEARING, 2], [SLEEVE, 1], [SHRINK, 2]]),
  edge('apple_focus', 1, FOCUS_LV2),
  edge('apple_focus', 2, FOCUS_LV3),
  edge('watermelon_focus', 1, FOCUS_LV2),
  edge('watermelon_focus', 2, FOCUS_LV3),
  edge('bar_focus', 1, FOCUS_LV2),
  edge('bar_focus', 2, FOCUS_LV3),
  edge('scanner', 1, [[CAP, 1], [FUSE, 2], [WIRE, 1]]),
  edge('scanner', 2, [[CAP, 2], [FLUX, 1], [WIRE, 1], [FUSE, 2]]),
  edge('ledger', 1, [[TIE, 3], [TAPE, 1]]),
  edge('ledger', 2, [[TIE, 4], [TAPE, 3]]),
];

const bp = (n: number): Ratio => r(n, 10000);
const creditCost = (v: number): ContractEffect => ({ kind: 'credit_cost', ratio: bp(v) });
const yieldOf = (v: number): ContractEffect => ({ kind: 'yield', ratio: bp(v) });
const recycle = (v: number): ContractEffect => ({ kind: 'recycle', ratio: bp(v) });
const orderReward = (v: number): ContractEffect => ({ kind: 'order_reward', ratio: bp(v) });
const reveal = (v: number): ContractEffect => ({ kind: 'reveal', ratio: bp(v) });
const weight = (symbolId: string, v: number): ContractEffect => ({ kind: 'weight', symbolId, ratio: bp(v) });
const levels = (pathId: string, perLevel: readonly (readonly ContractEffect[])[]): PathLevelEffect[] =>
  perLevel.map((effects, i) => ({ pathId, level: i + 1, effects }));

/** 已接受 R4 三级效果表（合同记录，未接运行时；四果全组合核验待完成，越界不暗改）。 */
// efficiency 复用旧 defId 表示新版节能：旧档节能实例必须先按旧版身份识别／迁移并保留原效果权益，
// 再查本表；不能按 defId 直接套用新版效果。迁移不在本包实现。
export const LEVEL_EFFECTS: readonly PathLevelEffect[] = [
  ...levels('efficiency', [[creditCost(9900)], [creditCost(9700)], [creditCost(9500)]]),
  ...levels('bulk', [
    [creditCost(12000), yieldOf(11500)],
    [creditCost(12000), yieldOf(11800)],
    [creditCost(12000), yieldOf(12200)],
  ]),
  ...levels('recycler', [[recycle(10300)], [recycle(10400)], [recycle(10500)]]),
  ...levels('apple_focus', [[weight('apple', 10600)], [weight('apple', 10800)], [weight('apple', 11000)]]),
  ...levels('watermelon_focus', [
    [weight('watermelon', 10600)],
    [weight('watermelon', 10800)],
    [weight('watermelon', 11000)],
  ]),
  ...levels('bar_focus', [[weight('bar', 10400)], [weight('bar', 10600)], [weight('bar', 10800)]]),
  ...levels('ledger', [[orderReward(10300)], [orderReward(10400)], [orderReward(10500)]]),
  ...levels('scanner', [[reveal(7500)], [reveal(6500)], [reveal(5500)]]),
];

export const CATALOG_DATA: CatalogData = {
  qualities: CATALOG_QUALITIES,
  categories: CATALOG_CATEGORIES,
  boxes: CATALOG_BOXES,
  items: CATALOG_ITEMS,
  legacyJunk: LEGACY_JUNK,
  quotaRules: QUOTA_RULES,
  recipes: UPGRADE_RECIPES,
  levelEffects: LEVEL_EFFECTS,
};
