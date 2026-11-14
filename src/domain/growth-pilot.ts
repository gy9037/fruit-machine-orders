// #209 集成试跑参数。数值按 m1-goals-proposal-1 手写转录。
// 游戏不得导入 docs/plan/growth-262/retail-goals.proposal.json。
// 这不是正式经济配置，也不替换 config/m1.config.json 或既有任务表金额。

export const GROWTH_RULE_VERSION = 'retail-v1' as const;
export const GROWTH_PILOT_ID = 'm1-goals-proposal-1' as const;
export const GROWTH_PILOT_NOTICE = '试跑配置 m1-goals-proposal-1，不是正式上线配置';

export const GROWTH_PILOT = {
  id: GROWTH_PILOT_ID,
  ruleVersion: GROWTH_RULE_VERSION,
  notice: GROWTH_PILOT_NOTICE,
  r1RequiredDistinctActions: 2,
  r4WindowActiveMs: 1_200_000,
  r4ProducedValueMinor: 12_000,
  r4SoldValueMinor: 10_000,
  r4MinFlowRatioBp: 6_000,
  r4AvailableFundsMinor: 12_000,
  rewards: { R1: 0, R2: 12, R3: 18, R4: 24 },
  families: { R2: 'retail-v1:R2', R3: 'retail-v1:R3', R4: 'retail-v1:R4' },
} as const;

export const GROWTH_TASKS = [
  { id: 'r1-spin', stage: 'R1', title: '自己开机试一局', target: 1, unit: '局', route: 'machine' },
  { id: 'r1-sale', stage: 'R1', title: '做一笔自己的卖果生意', target: 1, unit: '笔', route: 'inventory' },
  { id: 'r1-visit', stage: 'R1', title: '和一位街坊聊聊', target: 1, unit: '次', route: 'reception' },
  { id: 'r1-goal', stage: 'R1', title: '选一个接下来的成长目标', target: 1, unit: '个', route: 'growth' },
  { id: 'r2-referral', stage: 'R2', title: '办成一次老客带新', target: 2, unit: '位', route: 'phone' },
  { id: 'r2-buyers', stage: 'R2', title: '积累一批买过果的客户', target: 5, unit: '位', route: 'phone' },
  { id: 'r2-repeat', stage: 'R2', title: '让客户再来买一次', target: 2, unit: '位', route: 'phone' },
  { id: 'r3-machine', stage: 'R3', title: '把整机升到二级', target: 2, unit: '级', route: 'growth' },
  { id: 'r3-component', stage: 'R3', title: '升级一件增强插件', target: 2, unit: '级', route: 'workshop' },
  { id: 'r3-trial', stage: 'R3', title: '试用自己的配装', target: 1, unit: '局', route: 'machine' },
  { id: 'r4-produce', stage: 'R4', title: '让机器形成产出规模', route: 'machine' },
  { id: 'r4-sell', stage: 'R4', title: '把水果卖出去', route: 'inventory' },
  { id: 'r4-flow', stage: 'R4', title: '让销路跟上产出', route: 'inventory' },
  { id: 'r4-funds', stage: 'R4', title: '留足继续经营的本钱', route: 'machine' },
] as const;
