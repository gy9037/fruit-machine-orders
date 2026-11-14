// #269 阶段随机每日任务的集成试跑参数。
// 数值按 m1-growth-systems-candidate-2 的 dailies 手写转录，不导入 systems.proposal.json。
// 这是试跑规则，不是正式经济配置，也不改 config/m1.config.json。

export const DAILIES_RULE_VERSION = 'dailies-v1' as const;
export const DAILIES_PILOT_ID = 'm1-growth-systems-candidate-2' as const;
export const DAILIES_PILOT_NOTICE = '试跑：每日任务用 m1-growth-systems-candidate-2，不是正式配置';

export const DAILY_TEMPLATE_IDS = [
  'sell_any',
  'fulfil',
  'revisit',
  'repeat_sale',
  'equipped_sale',
  'clear_surplus',
  'independent_spin',
] as const;

export type DailyTemplateId = (typeof DAILY_TEMPLATE_IDS)[number];

export interface DailyTemplateSpec {
  id: DailyTemplateId;
  /** 进度单位。value 的目标是币，比较时乘 moneyScale。 */
  unit: 'value' | 'count';
  /** R1／R2／R3／R4。0 表示该阶段不出。 */
  targets: readonly [number, number, number, number];
  weights: readonly [number, number, number, number];
}

export const DAILIES_PILOT = {
  id: DAILIES_PILOT_ID,
  notice: DAILIES_PILOT_NOTICE,
  ruleVersion: DAILIES_RULE_VERSION,
  maxCards: 3,
  rewardCoinsByStage: [1, 2, 3, 3] as const,
  /** 最近两天出现过的模板，权重乘这一个数。 */
  recentTemplateWeightMultiplier: 0.5,
  templates: [
    { id: 'sell_any', unit: 'value', targets: [2, 4, 6, 8], weights: [4, 4, 4, 5] },
    { id: 'fulfil', unit: 'count', targets: [1, 1, 2, 2], weights: [1, 4, 3, 4] },
    { id: 'revisit', unit: 'count', targets: [1, 1, 2, 2], weights: [4, 3, 2, 2] },
    { id: 'repeat_sale', unit: 'count', targets: [0, 1, 1, 2], weights: [0, 4, 3, 4] },
    { id: 'equipped_sale', unit: 'value', targets: [0, 0, 4, 6], weights: [0, 0, 4, 4] },
    { id: 'clear_surplus', unit: 'count', targets: [1, 1, 2, 2], weights: [1, 2, 3, 2] },
    { id: 'independent_spin', unit: 'count', targets: [1, 2, 3, 3], weights: [3, 2, 2, 1] },
  ] as const satisfies readonly DailyTemplateSpec[],
} as const;

export const DAILY_STAGE_INDEX = { R1: 0, R2: 1, R3: 2, R4: 3 } as const;
