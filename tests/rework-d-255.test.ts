// #255 返工：顶栏奖励汇总要算上可领的 R4；当前日常页签不把旧日常待领当成自己的提醒；
// 群聊已读标记要把新生成的普通果篮算进去。
import { describe, expect, it } from 'vitest';
import { checkInvariants, createInitialState } from '../src/domain';
import type { GameState } from '../src/domain';
import { phoneUnread, readPhone } from '../src/app/phone-read';
import type { PhoneRead } from '../src/app/phone-read';
import { renderGlobalChrome } from '../src/ui/global-chrome';
import { renderTasks } from '../src/ui/views/tasks';
import type { Ctx } from '../src/ui/ctx';
import { apply } from '../src/domain';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';
const NEXT = '2026-11-15';

function fact(eventId: string) {
  return { eventId, seq: 1, businessMs: 0 };
}

function r4Ready(): GameState {
  const state = createInitialState({ sessionId: 'rw255-r4', seed: [255, 1, 1, 1], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.inventory.items = {};
  state.counters.item = 0;
  state.growth.introDismissed = true;
  state.growth.stageNoticesSeen = ['R4'];
  state.growth.r1Spin = fact('spin');
  state.growth.r1Goal = fact('goal');
  state.growth.stageR1 = fact('R1');
  state.growth.stageR2 = fact('R2');
  state.growth.stageR3 = fact('R3');
  state.growth.stageR4 = fact('R4');
  state.tasks.guide = false;
  state.tasks.dailies.legacyOpen = true;
  return state;
}

function legacyPendingOnly(): GameState {
  const state = createInitialState({ sessionId: 'rw255-old', seed: [255, 2, 2, 2], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.inventory.items = {};
  state.counters.item = 0;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.tasks.guide = false;
  state.tasks.dailies.legacyOpen = true;
  state.tasks.daily.counters.spins = 10;
  const result = apply(state, { type: 'Noop', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today: NEXT });
  if (!result.ok) throw new Error(result.reason);
  expect(checkInvariants(result.state, config)).toEqual([]);
  expect(result.state.tasks.legacyDailyPending).toEqual([{ day: DAY, taskId: 'daily-spins-10', rewardCoins: 2 }]);
  expect(result.state.growth.legacyLifetime).toBe(false);
  return result.state;
}

function chrome(state: GameState): string {
  return renderGlobalChrome({ state, config, today: NEXT, ui: { page: 'scene' }, prefs: {} } as Ctx);
}

function tasks(state: GameState, tab: 'daily' | 'lifetime' | 'beginner' = 'beginner'): string {
  return renderTasks({ state, config, today: state.tasks.daily.day ?? NEXT, ui: { page: 'scene', taskTab: tab }, prefs: {} } as Ctx);
}

function member(id: string) {
  return {
    id, kind: 'ordinary' as const, originKind: 'fixture' as const, campaignId: null, inviteIndex: null, name: '街坊甲',
    inCommunity: true, paidPurchases: 0, lastOfferedAtBusinessMs: null, dissatisfaction: 0,
    firstDemandProtectionUsed: false, serviceNote: '', leftNote: '', campaignReadyAtBusinessMs: null,
    misses: [], coupons: [], rewards: [],
  };
}

function basket(id: string, kind: 'ordinary' | 'campaign') {
  return {
    id, memberId: 'cu_000001', kind, status: 'pending' as const, orderId: null,
    visibleAtBusinessMs: 0, pendingExpiresAtBusinessMs: 43_200_000, acceptedAtBusinessMs: null,
    fulfillExpiresAtBusinessMs: null, legacy: false, serviceRecorded: false, blockedUntilBusinessMs: null,
    demands: [{ kind: 'fruit' as const, fruitId: 'apple', qty: 1 }], priceMinor: 280, baseValueMinor: 200, couponId: null,
  };
}

function withBasket(state: GameState, id: string, kind: 'ordinary' | 'campaign'): GameState {
  const next = structuredClone(state);
  next.community.members.cu_000001 = member('cu_000001');
  next.community.opportunities[id] = basket(id, kind);
  next.community.openIds = [...next.community.openIds, id];
  next.community.opportunitySerial = Math.max(next.community.opportunitySerial, 1);
  return next;
}

describe('#255 奖励汇总、日常提醒和普通果篮已读', () => {
  it('只有 R4 奖励可领时，顶栏任务入口标出可领', () => {
    const state = r4Ready();
    expect(checkInvariants(state, config)).toEqual([]);
    expect(state.growth.claimedFamilies).toEqual([]);
    const html = chrome(state);
    expect(html).toContain('data-testid="task-entry-dot"');
    expect(html).toContain('有可领取奖励');
  });

  it('旧日常待领只提醒旧版任务，不点亮当前日常页签', () => {
    const state = legacyPendingOnly();
    const daily = tasks(state, 'daily');
    const lifetime = tasks(state, 'lifetime');
    expect(daily).not.toContain('data-testid="task-category-daily-dot"');
    expect(lifetime).toContain('data-testid="task-category-lifetime-dot"');
    expect(chrome(state)).toContain('data-testid="task-entry-dot"');
  });

  it('新生成的普通果篮点亮群聊未读，看过群聊后熄灭；旧标记不误报，活动果篮不顶替普通果篮', () => {
    const state = createInitialState({ sessionId: 'rw255-chat', seed: [255, 3, 3, 3], config, createdOn: DAY });
    const baseline = readPhone(state, undefined);
    expect(phoneUnread(state, baseline).chat).toBe(false);
    const ordinary = withBasket(state, 'po_000001', 'ordinary');
    const marked = readPhone(ordinary, baseline);
    expect(phoneUnread(ordinary, marked).chat).toBe(true);
    expect(phoneUnread(ordinary, marked).orders).toBe(false);
    const seen = readPhone(ordinary, marked, 'chat');
    expect(phoneUnread(ordinary, seen).chat).toBe(false);

    const legacy = structuredClone(baseline) as PhoneRead;
    const parsed = JSON.parse(legacy.latest.chat) as unknown[];
    legacy.latest = { ...legacy.latest, chat: JSON.stringify(parsed.slice(0, 3)) };
    legacy.seen = { ...legacy.seen, chat: legacy.latest.chat };
    const already = withBasket(state, 'po_000002', 'ordinary');
    expect(phoneUnread(already, readPhone(already, legacy)).chat).toBe(false);

    const campaign = withBasket(state, 'po_000003', 'campaign');
    expect(phoneUnread(campaign, readPhone(campaign, baseline)).chat).toBe(false);

    const accepted = structuredClone(ordinary);
    const taken = accepted.community.opportunities.po_000001;
    if (taken) taken.status = 'accepted';
    accepted.community.openIds = accepted.community.openIds.filter((id) => id !== 'po_000001');
    expect(phoneUnread(accepted, readPhone(accepted, seen)).chat).toBe(false);
    const expired = structuredClone(ordinary);
    expired.community.openIds = [];
    expect(phoneUnread(expired, readPhone(expired, seen)).chat).toBe(false);
    const another = withBasket(ordinary, 'po_000004', 'ordinary');
    expect(phoneUnread(another, readPhone(another, seen)).chat).toBe(true);
  });
});
