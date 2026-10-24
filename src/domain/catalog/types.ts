// 37 项目录与纯材料升级配方的数据类型（#111）。只描述数据，不含运行时规则。
// 全部字段深只读，与 index.ts 加载时的深冻结一致；构造字面量可直接赋给这些类型。

import type { Ratio } from '../math';

export type CatalogQualityId = 'gray' | 'green' | 'blue' | 'purple' | 'gold' | 'red';
export type CatalogCategoryId = 'tool' | 'material' | 'electronics' | 'mechanical' | 'storage' | 'stationery';
export type CatalogBoxId = 'scrap' | 'workshop' | 'premium';
/** real_item：真实物品；enhancement：保留稳定 ID 的 8 种游戏改装物（升级路径本体）。 */
export type CatalogOrigin = 'real_item' | 'enhancement';
/** 首修三件的角色：供电／运转／出果。 */
export type FirstRepairRole = 'power' | 'drive' | 'dispense';
export type CatalogRatio = Readonly<Ratio>;

export interface CatalogQualityDef {
  readonly id: CatalogQualityId;
  readonly label: string;
}

export interface CatalogCategoryDef {
  readonly id: CatalogCategoryId;
  readonly label: string;
}

/** 宽×高（格），固定朝向，不随品质改变。 */
export interface Footprint {
  readonly w: number;
  readonly h: number;
}

export interface CatalogItemDef {
  readonly id: string;
  readonly label: string;
  readonly categoryId: CatalogCategoryId;
  readonly qualityId: CatalogQualityId;
  readonly origin: CatalogOrigin;
  readonly footprint: Footprint;
  /** 周期收购报价基准（最小单位，100 = 1 币）；不是随时可成交的固定价。 */
  readonly basePriceMinor: number;
  /** 周期收购上榜时该品种的每轮额度。 */
  readonly purchaseQuota: number;
  /** 普通箱每抽一件恰为该品种的精确概率。 */
  readonly drop: Readonly<Record<CatalogBoxId, CatalogRatio>>;
  readonly firstRepairRole: FirstRepairRole | null;
}

/** 旧四杂物：仅为旧档兼容保留定义，不进入新掉落。 */
export interface LegacyJunkDef {
  readonly id: string;
  readonly label: string;
  readonly qualityId: CatalogQualityId;
  readonly basePriceMinor: number;
  readonly purchaseQuota: number;
}

export interface RecipeMaterial {
  readonly itemId: string;
  readonly qty: number;
}

/** 一条相邻升级边：pathId 为增强件稳定 ID。缺边即不可升级。 */
export interface UpgradeRecipe {
  readonly pathId: string;
  readonly fromLevel: number;
  readonly toLevel: number;
  readonly recipe: readonly RecipeMaterial[];
}

/**
 * 已接受 R4 等级效果表的合同记录。credit_cost 是“每分成本”（机台分账口径），
 * 与现行 ComponentEffect 的每局 cost 折扣不同；接入时须移除旧折扣，不得两者叠算。
 */
export type ContractEffect =
  | { readonly kind: 'credit_cost'; readonly ratio: CatalogRatio }
  | { readonly kind: 'yield'; readonly ratio: CatalogRatio }
  | { readonly kind: 'recycle'; readonly ratio: CatalogRatio }
  | { readonly kind: 'order_reward'; readonly ratio: CatalogRatio }
  | { readonly kind: 'reveal'; readonly ratio: CatalogRatio }
  | { readonly kind: 'weight'; readonly symbolId: string; readonly ratio: CatalogRatio };

export interface PathLevelEffect {
  readonly pathId: string;
  readonly level: number;
  readonly effects: readonly ContractEffect[];
}

export interface CatalogData {
  readonly qualities: readonly CatalogQualityDef[];
  readonly categories: readonly CatalogCategoryDef[];
  readonly boxes: readonly CatalogBoxId[];
  readonly items: readonly CatalogItemDef[];
  readonly legacyJunk: readonly LegacyJunkDef[];
  /** 额度规则：按 origin（或 legacy_junk）+ 品质追溯每品种额度。 */
  readonly quotaRules: Readonly<Record<CatalogOrigin | 'legacy_junk', Readonly<Partial<Record<CatalogQualityId, number>>>>>;
  readonly recipes: readonly UpgradeRecipe[];
  readonly levelEffects: readonly PathLevelEffect[];
}
