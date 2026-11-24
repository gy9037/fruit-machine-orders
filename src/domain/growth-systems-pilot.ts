// #267 整机与混合 LUCK 的集成试跑参数。数值按 m1-growth-systems-candidate-2 手写转录。
// 不导入 docs/plan/growth-262/systems.proposal.json，也不改 config/m1.config.json。
// 经典档继续用正式配置里的主停权重和吃／送灯表。这里的权重是项目自设，不是原厂参数。

export const SYSTEMS_PILOT_ID = 'm1-growth-systems-candidate-2' as const;
export const SYSTEMS_PILOT_NOTICE = '试跑规则档 m1-growth-systems-candidate-2，不是正式配置';

/** 玩家可玩的新档使用基准权重。保守／宽松只进入全配装 RTP 表。 */
export const SYSTEMS_PLAY_PROFILE = 'baseline' as const;

const CONSERVATIVE = [
  19387, 9193, 5908, 3489, 19485, 109998, 12062, 19063, 107615, 30000, 19485, 109441, 19387, 9193, 96605, 8556, 19485, 102141, 12062, 12059, 102113, 30000, 19485, 103788,
] as const;
const BASELINE = [
  24704, 11778, 5394, 4413, 24818, 101115, 15482, 24334, 99143, 30000, 24818, 100654, 24704, 11778, 90035, 11049, 24818, 94615, 15482, 15478, 94592, 30000, 24818, 95978,
] as const;
const GENEROUS = [
  28674, 13718, 5023, 5098, 28797, 94588, 18050, 28274, 92872, 30000, 28797, 94187, 28674, 13718, 84947, 12931, 28797, 88932, 18050, 18046, 88912, 30000, 28797, 90118,
] as const;

/**
 * #268 社群试跑。数值按 m1-growth-systems-candidate-2 的 service／campaign 手写转录。
 * 预约模板的报价、保证金和锁定期限仍读正式配置，不在这里改。
 */
export const COMMUNITY_PILOT = {
  id: SYSTEMS_PILOT_ID,
  notice: '试跑：社群需求用 m1-growth-systems-candidate-2，不是正式配置',
  ordinaryMembersCap: 300,
  ordinaryDemandIntervalMs: 120_000,
  ordinaryPendingCap: 2,
  requestWaitMs: 43_200_000,
  repeatCooldownMs: 600_000,
  fastDeliveryMs: 10_800_000,
  acceptedFulfillMs: 43_200_000,
  fastRelief: 2,
  onTimeRelief: 1,
  leaveAt: 3,
  /** 基础价值 2 币、售价 2.80 币。只从已经会产出的品类里选。 */
  baskets: [
    { fruitId: 'apple', qty: 8 },
    { fruitId: 'orange', qty: 5 },
    { fruitId: 'papaya', qty: 4 },
    { fruitId: 'watermelon', qty: 2 },
  ],
  salePriceBp: 14_000,
} as const;

/** #268 老客带新与回访。数值按 systems proposal 的 campaign 手写转录，不是原厂参数。 */
export const CAMPAIGN_PILOT = {
  feeMinor: 200,
  slots: 3,
  referrerGiftAppleQty: 2,
  inviteIntervalMs: 120_000,
  durationMs: 480_000,
  joinChanceBp: 7_000,
  firstBasketAppleQty: 8,
  normalPriceBp: 14_000,
  discountBp: 1_000,
  couponDurationMs: 43_200_000,
  maxConcurrent: 1,
  cooldownMs: 600_000,
  /** 回访把人请回来时的不满点数。候选值：合同表里 2 是「抱怨」，3 是「离群」。 */
  rejoinDissatisfaction: 2,
} as const;

export const SYSTEMS_PILOT = {
  id: SYSTEMS_PILOT_ID,
  notice: SYSTEMS_PILOT_NOTICE,
  playProfile: SYSTEMS_PLAY_PROFILE,
  upgrade: { coinCost: 36, paidFruitBaseValueCoins: 40 },
  mainLuckProbability: 0.06,
  outcomes: { eat: 21, gift1: 21, gift2: 12, gift3: 6, train: 40 },
  routeStartWeights: [1, 1, 1, 1, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50],
  routeLamps: 3,
  profiles: {
    conservative: { id: 'conservative', target: 0.82, weights: CONSERVATIVE },
    baseline: { id: 'baseline', target: 0.9, weights: BASELINE },
    generous: { id: 'generous', target: 0.96, weights: GENEROUS },
  },
} as const;

export type SystemsProfileId = keyof typeof SYSTEMS_PILOT.profiles;
