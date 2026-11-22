// #297 社群引导文案。只决定气泡什么时候说「让第一位街坊进社群」，不改 R1–R4 的达成条件。
import type { GameState } from '../domain';
import { communityHeadcount } from '../domain/community';
import { shownGrowthStage } from '../domain/growth';

/** 社群还没有人时，替掉过早出现的「招揽街坊」气泡。 */
export const FIRST_JOIN_GUIDE = {
  title: '让第一位街坊进社群',
  step: '接待来客，请他尝一枚整果。送果会邀请对方进社群，对方可能答应，也可能不答应。',
  chip: '首位街坊入群',
} as const;

/** 赠果前后的入群说明。概率仍由领域里的赠尝转化率决定。 */
export const GIFT_JOIN_COPY = {
  invite: '送果会邀请对方进社群，对方可能答应，也可能不答应。',
  joined(name: string): string {
    return `${name}加入了社群`;
  },
  declined(name: string): string {
    return `${name}这次没有加入`;
  },
} as const;

export function giftJoinOutcome(name: string, joined: boolean): string {
  return joined ? GIFT_JOIN_COPY.joined(name) : GIFT_JOIN_COPY.declined(name);
}

/**
 * 当前追踪已经轮到招揽街坊、这一阶段还没记下、店里还没有社群成员。
 * 这时气泡先教玩家怎么请来第一位，而不是直接列招揽任务。
 */
export function showFirstJoinGuide(state: GameState): boolean {
  if (state.growth.stageR2 !== null) return false;
  if (communityHeadcount(state) > 0) return false;
  return shownGrowthStage(state.growth) === 'R2';
}
