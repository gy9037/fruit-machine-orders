// 命令联合类型（docs/plan/06-tech.md §4.3）。T1 实现 Noop／Debug，T2 实现机台与回收，T3 实现订单与 Tick，T4 实现箱子、出售与组件，T5 实现 ClaimRecovery。

export interface CommandMeta {
  sessionId: string;
  /** 本 sessionId 下单调递增的序号；commandId = `${sessionId}:${seq}`。 */
  seq: number;
}

export type Command =
  | { type: 'ClaimTask'; meta: CommandMeta; taskId: string }
  | { type: 'CompleteGuide'; meta: CommandMeta }
  | { type: 'TrackGrowthStage'; meta: CommandMeta; stage: 'R1' | 'R2' | 'R3' | 'R4' }
  | { type: 'DismissGrowthIntro'; meta: CommandMeta }
  /** 玩家看过某一阶段的完成提示。不发奖，不改领奖记录。 */
  | { type: 'AcknowledgeGrowthStage'; meta: CommandMeta; stage: import('./types').GrowthNoticeStage }
  | { type: 'ClaimGrowthReward'; meta: CommandMeta; stage: 'R2' | 'R3' | 'R4' }
  | { type: 'BuyFirstRepairBox'; meta: CommandMeta }
  | { type: 'RepairPart'; meta: CommandMeta; role: import('./first-repair-types').RepairRole; itemId: string }
  | { type: 'ReclaimRepairItem'; meta: CommandMeta; itemId: string; saleRef: string }
  | { type: 'StartCalibration'; meta: CommandMeta }
  | { type: 'CompleteCalibration'; meta: CommandMeta; calibrationId: string }
  | { type: 'Noop'; meta: CommandMeta }
  | { type: 'Debug'; meta: CommandMeta; note: string }
  // 机台（T2）
  | { type: 'SetBet'; meta: CommandMeta; symbolId: string; amount: number }
  | { type: 'ClearBets'; meta: CommandMeta }
  | { type: 'StartSpin'; meta: CommandMeta }
  | { type: 'CompleteSpin'; meta: CommandMeta; spinId: string }
  /** #267 整机 Lv1→Lv2。txnId 相同只扣一次；扣款和等级一起保存。 */
  | { type: 'UpgradeMachine'; meta: CommandMeta; txnId: string }
  /** #267 在已解锁的经典档和混合试跑档之间切换。超限则保持原状。 */
  | { type: 'SetRuleProfile'; meta: CommandMeta; profile: 'classic' | 'mixed' }
  /** 擦除累计中奖次数；不清余额、库存、押分或结算历史。开奖中不可用（通用 pending 锁）。 */
  | { type: 'EraseAwardCounts'; meta: CommandMeta }
  | { type: 'SellFruit'; meta: CommandMeta; fruitId: string; qty: number }
  | { type: 'SellRemainder'; meta: CommandMeta; fruitId: string }
  // 订单（T3）
  | { type: 'AcceptOrder'; meta: CommandMeta; orderId: string }
  | { type: 'RejectOrder'; meta: CommandMeta; orderId: string }
  | { type: 'CancelOrder'; meta: CommandMeta; orderId: string }
  | { type: 'DeliverOrder'; meta: CommandMeta; orderId: string }
  /** #268 普通社群小篮：确认时立刻查库存、收款、交货。库存不足只拒绝，不接单。 */
  | { type: 'FulfillCommunityBasket'; meta: CommandMeta; opportunityId: string }
  /** #268 收起未接的小篮。服务结果仍要到原来的 12 小时时点才记。 */
  | { type: 'DeclineCommunityBasket'; meta: CommandMeta; opportunityId: string }
  /** #268 老客带新：同一事务扣 2 币并预留 6 个苹果。 */
  | { type: 'PublishCampaign'; meta: CommandMeta; referrerId: string }
  | { type: 'StopCampaign'; meta: CommandMeta }
  /** #268 给已经离开的普通成员发回访券。 */
  | { type: 'StartRevisit'; meta: CommandMeta; memberId: string }
  | { type: 'ClaimCommunityGift'; meta: CommandMeta; rewardId: string }
  // 箱子与组件（T4）
  | { type: 'BuyBox'; meta: CommandMeta; boxTypeId: string }
  | { type: 'CollectBox'; meta: CommandMeta; boxId: string }
  /** 旧常驻物品出售：目录版配置拒绝（E_ITEM_CHANNEL_CLOSED），保留类型供旧命令重放与旧配置。 */
  | { type: 'SellItem'; meta: CommandMeta; itemIds: string[] }
  /** 店铺周期收购（#115）：round 为玩家确认时的轮次，清单已刷新则拒绝。 */
  | { type: 'SellBuyback'; meta: CommandMeta; round: number; itemIds: string[] }
  /** 低价兜售（#117）：仓库物品按基础价 60% 即时成交，不看收购清单与额度。 */
  | { type: 'SellLowPrice'; meta: CommandMeta; itemIds: string[] }
  | { type: 'InstallComponent'; meta: CommandMeta; itemId: string; slotId: string }
  | { type: 'UninstallComponent'; meta: CommandMeta; slotId: string }
  // 机台分账与组件升级（#120）
  /** 钱包可用金币投入机台（最小单位，正整数）；冻结部分不可投。 */
  | { type: 'InsertCoins'; meta: CommandMeta; amountMinor: number }
  /** 退回机台中的整分币，不足 0.01 币尾数留机台。 */
  | { type: 'WithdrawCoins'; meta: CommandMeta }
  /** 纯材料升一级：materialIds 为本次消耗的精确材料实例，必须恰为配方。零币费。 */
  | { type: 'UpgradeComponent'; meta: CommandMeta; itemId: string; materialIds: string[] }
  /** 旧版组件（旧节能）自愿单向转为新版一级。 */
  | { type: 'ConvertLegacyComponent'; meta: CommandMeta; itemId: string }
  // 客户来访（v0.6 2a）
  | { type: 'StartCustomerFlow'; meta: CommandMeta }
  | { type: 'DiscoverPreference'; meta: CommandMeta; visitId: string }
  // 客户转化（v0.6 2b）：赠送消耗 1 枚整果，推介不扣果；两者都只对当前 waiting 来访。
  | { type: 'GiftTaste'; meta: CommandMeta; visitId: string; fruitId: string }
  /** 旧版免费推介（只保留给旧档命令重放；当前 UI 不再发出，改用 RecommendPurchase）。 */
  | { type: 'Recommend'; meta: CommandMeta; visitId: string }
  /**
   * #141 推荐购买：向当前 waiting 来访推荐买 1 枚所选整果，按目录基础价成交；
   * 客户不买则不扣库存、不入账、不入群；成交后才扣 1 枚并收款。
   */
  | { type: 'RecommendPurchase'; meta: CommandMeta; visitId: string; fruitId: string }
  | { type: 'DismissVisit'; meta: CommandMeta; visitId: string }
  // 恢复与计时（T3／T5）
  | { type: 'ClaimRecovery'; meta: CommandMeta }
  | { type: 'GrantDailyIncome'; meta: CommandMeta; date: string }
  | { type: 'Tick'; meta: CommandMeta; deltaMs: number; online: boolean };

export type CommandType = Command['type'];

export const COMMAND_TYPES: readonly CommandType[] = [
  'ClaimTask',
  'CompleteGuide',
  'TrackGrowthStage',
  'DismissGrowthIntro',
  'AcknowledgeGrowthStage',
  'ClaimGrowthReward',
  'BuyFirstRepairBox', 'RepairPart', 'ReclaimRepairItem', 'StartCalibration', 'CompleteCalibration',
  'Noop',
  'Debug',
  'SetBet',
  'ClearBets',
  'StartSpin',
  'CompleteSpin',
  'UpgradeMachine',
  'SetRuleProfile',
  'EraseAwardCounts',
  'SellFruit',
  'SellRemainder',
  'AcceptOrder',
  'RejectOrder',
  'CancelOrder',
  'DeliverOrder',
  'FulfillCommunityBasket',
  'DeclineCommunityBasket',
  'PublishCampaign',
  'StopCampaign',
  'StartRevisit',
  'ClaimCommunityGift',
  'BuyBox',
  'CollectBox',
  'SellItem',
  'SellBuyback',
  'SellLowPrice',
  'InstallComponent',
  'UninstallComponent',
  'InsertCoins',
  'WithdrawCoins',
  'UpgradeComponent',
  'ConvertLegacyComponent',
  'StartCustomerFlow',
  'DiscoverPreference',
  'GiftTaste',
  'Recommend',
  'RecommendPurchase',
  'DismissVisit',
  'ClaimRecovery',
  'GrantDailyIncome',
  'Tick',
];

export function commandId(meta: CommandMeta): string {
  return `${meta.sessionId}:${meta.seq}`;
}

/** 命令类型与规范化参数的 FNV-1a 32 位摘要；同 ID 换参数时用于识别。 */
export function paramsHash(cmd: Command): string {
  const { meta: _meta, ...params } = cmd;
  const text = canonicalJson(params);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
