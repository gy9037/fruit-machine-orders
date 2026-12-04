// #209 收束：R4 完成提示只弹一次。走真实命令和真实存档读写。
import { describe, expect, it } from 'vitest';
import { advancePersistPolicy } from '../src/app/game';
import { createStore } from '../src/app/store';
import {
  GROWTH_PILOT,
  GROWTH_STAGE_NOTICE_COPY,
  applyGrowthHook,
  checkInvariants,
  growthBoard,
  stageNoticeFor,
  updateGrowth,
} from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, readHeader, SAVE_KEYS } from '../src/persistence/envelope';
import { migratePayload } from '../src/persistence/migrations';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import type { Ctx } from '../src/ui/ctx';
import { regularProgress, regularProgressText } from '../src/ui/regular-progress';
import { renderGrowthBoard, renderGrowthSummary } from '../src/ui/views/growth';
import { renderLiveStageNotice, renderStageNoticeReview } from '../src/ui/views/stage-notice';
import { newState, sampleConfig } from './helpers';

const config = sampleConfig();
const COPY = GROWTH_STAGE_NOTICE_COPY;

function readyForR4(): GameState {
  let ready = newState(config);
  ready.flags.firstUpgradeCompleted = true;
  ready.growth.r1Spin = { eventId: 'spin:ready', seq: ready.seq, businessMs: 0 };
  ready.growth.r1Goal = { eventId: 'goal:ready', seq: ready.seq, businessMs: 0 };
  ready.growth.componentLevelPeak = 2;
  ready = applyGrowthHook(ready, { type: 'MachineLevelReached', eventId: 'machine', level: 2 }, config);
  ready = applyGrowthHook(ready, { type: 'QualifiedLoadoutSpinSettled', eventId: 'loadout', spinId: 'sp_000099', componentIds: ['it_000001'] }, config);
  ready = applyGrowthHook(ready, { type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 }, config);
  ready = applyGrowthHook(ready, { type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 }, config);
  for (let i = 0; i < 5; i += 1) {
    ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 }, config);
  }
  ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 }, config);
  ready = applyGrowthHook(ready, { type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 }, config);
  ready.growth.businessMs = GROWTH_PILOT.r4WindowActiveMs - 1;
  ready.growth.samples = [
    { kind: 'produce', valueMinor: 12_000, businessMs: 1, eventId: 'produce:ready', qtyByFruit: { apple: 480 } },
    { kind: 'sell', valueMinor: 10_000, businessMs: 1, eventId: 'sell:ready', qtyByFruit: { apple: 400 } },
  ];
  ready.wallet = { ...ready.wallet, cash: 20_000 };
  ready.ledgerOpeningCash = 20_000;
  ready.ledger = [];
  ready = updateGrowth(ready, ready, [], config);
  return ready;
}

function commitReach(ready: GameState, persist: () => 'committed' | 'rejected' = () => 'committed') {
  return createStore({
    initial: structuredClone(ready),
    config,
    assertInvariants: true,
    advancePolicy: advancePersistPolicy,
    persist,
  });
}

function must<T extends { ok: boolean; reason?: string }>(result: T): asserts result is T & { ok: true } {
  if (!result.ok) throw new Error(result.reason ?? 'command failed');
}

function envelopeText(state: GameState, writerId: string): string {
  return JSON.stringify(buildEnvelope(state, {
    seq: Math.max(1, state.seq),
    savedAt: 1,
    gameVersion: 'test',
    writer: { writerId, writerGeneration: 1 },
  }));
}

function loadText(text: string): GameState {
  const decoded = decodeEnvelope(text, { config });
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) throw new Error(decoded.detail);
  return decoded.state;
}

function asSchema18(state: GameState): string {
  const copy = structuredClone(state);
  copy.schemaVersion = 18;
  delete (copy.growth as { stageNoticesSeen?: unknown }).stageNoticesSeen;
  return envelopeText(copy, 'schema-18');
}

function view(state: GameState, ui: Partial<Ctx['ui']> = {}): Ctx {
  return { state, config, ui: ui as Ctx['ui'] } as Ctx;
}

function business(state: GameState) {
  return {
    orders: state.orders,
    tasks: state.tasks,
    wallet: state.wallet,
    claimedFamilies: state.growth.claimedFamilies,
    opportunities: Object.keys(state.community.opportunities).length,
  };
}

function piece(html: string, testid: string): string {
  const matched = html.match(new RegExp(`data-testid="${testid}"[^>]*>([\\s\\S]*?)</`));
  return matched?.[1] ?? '';
}

describe('#209 完成提示', () => {
  it('保存成功后显示一次；确认后不再显示；再次确认无变化；领奖前后都不发这份钱', () => {
    const ready = readyForR4();
    expect(ready.growth.stageR4).toBeNull();
    expect(stageNoticeFor(ready).visible).toBe(false);
    const store = commitReach(ready);
    const reached = store.advance(1, true);
    must(reached);
    expect(reached.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'GrowthStageReached', stage: 'R4' })]));
    const shown = store.getState();
    expect(shown.growth.stageR4).not.toBeNull();
    expect(stageNoticeFor(shown).visible).toBe(true);
    expect(renderLiveStageNotice(view(shown))).toContain(COPY.title);
    expect(renderLiveStageNotice(view(shown))).toContain('data-action="growth-stage-ack"');
    expect(renderLiveStageNotice(view(shown))).toContain('data-stage="R4"');
    expect(renderLiveStageNotice(view(shown))).toContain('去领奖励');
    const beforeAck = business(shown);
    const cash = shown.wallet.cash;
    const ack = store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! });
    must(ack);
    expect(ack.events).toEqual([expect.objectContaining({ type: 'GrowthStageAcknowledged', stage: 'R4' })]);
    const acked = store.getState();
    expect(stageNoticeFor(acked).visible).toBe(false);
    expect(renderLiveStageNotice(view(acked))).toBe('');
    expect(acked.growth.stageNoticesSeen).toEqual(['R4']);
    expect(acked.wallet.cash).toBe(cash);
    expect(acked.growth.claimedFamilies).toEqual([]);
    expect(business(acked).orders).toEqual(beforeAck.orders);
    expect(business(acked).tasks).toEqual(beforeAck.tasks);
    expect(business(acked).opportunities).toBe(beforeAck.opportunities);
    const again = store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! });
    must(again);
    expect(again.events).toEqual([]);
    expect(store.getState().growth.stageNoticesSeen).toEqual(['R4']);
    expect(store.getState().wallet.cash).toBe(cash);
    expect(business(store.getState()).orders).toEqual(beforeAck.orders);
    expect(business(store.getState()).tasks).toEqual(beforeAck.tasks);
    const claim = store.dispatch({ type: 'ClaimGrowthReward', stage: 'R4', meta: store.nextMeta()! });
    must(claim);
    expect(store.getState().wallet.cash - cash).toBe(GROWTH_PILOT.rewards.R4 * config.currency.moneyScale);
    expect(store.getState().growth.claimedFamilies).toEqual(['retail-v1:R4']);
    expect(stageNoticeFor(store.getState()).visible).toBe(false);
    const afterClaim = store.getState().wallet.cash;
    const repeat = store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! });
    must(repeat);
    expect(repeat.events).toEqual([]);
    expect(store.getState().wallet.cash).toBe(afterClaim);
    expect(store.getState().growth.claimedFamilies).toEqual(['retail-v1:R4']);
    expect(checkInvariants(store.getState(), config)).toEqual([]);
  });

  it('先领 R4 奖励再确认提示：提示仍可关，确认不发钱', () => {
    const store = commitReach(readyForR4());
    must(store.advance(1, true));
    const cash = store.getState().wallet.cash;
    const claim = store.dispatch({ type: 'ClaimGrowthReward', stage: 'R4', meta: store.nextMeta()! });
    must(claim);
    const paid = store.getState().wallet.cash;
    expect(paid - cash).toBe(GROWTH_PILOT.rewards.R4 * config.currency.moneyScale);
    expect(stageNoticeFor(store.getState()).visible).toBe(true);
    expect(stageNoticeFor(store.getState()).rewardPending).toBe(false);
    expect(renderLiveStageNotice(view(store.getState()))).not.toContain('去领奖励');
    const kept = business(store.getState());
    const ack = store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! });
    must(ack);
    expect(stageNoticeFor(store.getState()).visible).toBe(false);
    expect(store.getState().wallet.cash).toBe(paid);
    expect(store.getState().growth.claimedFamilies).toEqual(kept.claimedFamilies);
    expect(store.getState().orders).toEqual(kept.orders);
    expect(store.getState().tasks).toEqual(kept.tasks);
  });

  it('还没达成时确认提示：不报错、不记、不发钱', () => {
    const ready = newState(config);
    const store = createStore({ initial: ready, config, assertInvariants: true, persist: () => 'committed' });
    const cash = store.getState().wallet.cash;
    const result = store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! });
    must(result);
    expect(result.events).toEqual([]);
    expect(store.getState().growth.stageNoticesSeen).toEqual([]);
    expect(store.getState().growth.stageR4).toBeNull();
    expect(store.getState().wallet.cash).toBe(cash);
    expect(stageNoticeFor(store.getState()).visible).toBe(false);
  });

  it('保存失败时不显示；同一档重试保存成功后才显示', () => {
    const ready = readyForR4();
    let reject = true;
    const store = commitReach(ready, () => (reject ? 'rejected' : 'committed'));
    expect(store.advance(1, true).ok).toBe(false);
    expect(store.getState().growth.stageR4).toBeNull();
    expect(stageNoticeFor(store.getState()).visible).toBe(false);
    expect(renderLiveStageNotice(view(store.getState()))).toBe('');
    expect(renderGrowthSummary(view(store.getState()))).not.toContain(COPY.title);
    reject = true;
    const failedOnly = commitReach(ready, () => 'rejected');
    expect(failedOnly.advance(1, true).ok).toBe(false);
    expect(renderGrowthSummary(view(failedOnly.getState()))).not.toContain('已达成');
    reject = false;
    const reached = store.advance(1, true);
    must(reached);
    expect(store.getState().growth.stageR4).not.toBeNull();
    expect(stageNoticeFor(store.getState()).visible).toBe(true);
    expect(renderLiveStageNotice(view(store.getState()))).toContain(COPY.body);
    const refreshed = createStore({ initial: structuredClone(ready), config, persist: () => 'committed' });
    expect(refreshed.getState().growth.stageR4).toBeNull();
    expect(stageNoticeFor(refreshed.getState()).visible).toBe(false);
  });

  it('确认之前存档再读档仍显示；确认之后存档再读档不显示', () => {
    const store = commitReach(readyForR4());
    must(store.advance(1, true));
    const before = loadText(envelopeText(store.getState(), 'before-ack'));
    expect(before.growth.stageNoticesSeen).toEqual([]);
    expect(stageNoticeFor(before).visible).toBe(true);
    expect(checkInvariants(before, config)).toEqual([]);
    must(store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! }));
    const after = loadText(envelopeText(store.getState(), 'after-ack'));
    expect(after.growth.stageNoticesSeen).toEqual(['R4']);
    expect(stageNoticeFor(after).visible).toBe(false);
    expect(after.wallet.cash).toBe(store.getState().wallet.cash);
    expect(after.growth.claimedFamilies).toEqual(store.getState().growth.claimedFamilies);
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('schema 18 已达成 R4 的旧档，奖励已领或未领，迁移后都补弹一次；未达成的不弹', () => {
    const store = commitReach(readyForR4());
    must(store.advance(1, true));
    const unclaimed = store.getState();
    const unclaimedCash = unclaimed.wallet.cash;
    const migrated = loadText(asSchema18(unclaimed));
    expect(migrated.schemaVersion).toBe(19);
    expect(migrated.growth.stageNoticesSeen).toEqual([]);
    expect(migrated.growth.stageR4).toEqual(unclaimed.growth.stageR4);
    expect(stageNoticeFor(migrated).visible).toBe(true);
    expect(migrated.wallet.cash).toBe(unclaimedCash);
    expect(migrated.growth.claimedFamilies).toEqual([]);
    const ackStore = createStore({ initial: migrated, config, assertInvariants: true, persist: () => 'committed' });
    must(ackStore.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: ackStore.nextMeta()! }));
    expect(stageNoticeFor(ackStore.getState()).visible).toBe(false);
    expect(ackStore.getState().wallet.cash).toBe(unclaimedCash);
    expect(ackStore.getState().growth.claimedFamilies).toEqual([]);

    const paid = createStore({ initial: structuredClone(unclaimed), config, assertInvariants: true, persist: () => 'committed' });
    must(paid.dispatch({ type: 'ClaimGrowthReward', stage: 'R4', meta: paid.nextMeta()! }));
    const claimed = paid.getState();
    const claimedLoad = loadText(asSchema18(claimed));
    expect(stageNoticeFor(claimedLoad).visible).toBe(true);
    expect(claimedLoad.growth.claimedFamilies).toEqual(['retail-v1:R4']);
    expect(claimedLoad.wallet.cash).toBe(claimed.wallet.cash);
    const claimedAck = createStore({ initial: claimedLoad, config, assertInvariants: true, persist: () => 'committed' });
    const cash = claimedAck.getState().wallet.cash;
    must(claimedAck.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: claimedAck.nextMeta()! }));
    expect(stageNoticeFor(claimedAck.getState()).visible).toBe(false);
    expect(claimedAck.getState().wallet.cash).toBe(cash);
    expect(claimedAck.getState().growth.claimedFamilies).toEqual(['retail-v1:R4']);

    const fresh = newState(config);
    const untouched = loadText(asSchema18(fresh));
    expect(untouched.growth.stageR4).toBeNull();
    expect(untouched.growth.stageNoticesSeen).toEqual([]);
    expect(stageNoticeFor(untouched).visible).toBe(false);
    expect(checkInvariants(untouched, config)).toEqual([]);

    const bad = structuredClone(fresh);
    bad.schemaVersion = 18;
    (bad.growth as { stageNoticesSeen?: unknown }).stageNoticesSeen = 'nope';
    expect(migratePayload(bad, 18, 19).ok).toBe(false);
  });

  it('旧版本读到 19 版存档是 too-new，不写槽', () => {
    const store = commitReach(readyForR4());
    must(store.advance(1, true));
    const storage = new MemoryStorage();
    const saves = new SaveManager({ storage, config, gameVersion: 'test', now: () => 1 });
    expect(saves.save(store.getState(), { writerId: 'v19', writerGeneration: 1 }).outcome).toBe('committed');
    const slot = storage.peek(SAVE_KEYS.slotA) ?? storage.peek(SAVE_KEYS.slotB);
    const head = storage.peek(SAVE_KEYS.head);
    expect(slot).toContain('"schemaVersion":19');
    const header = readHeader(slot, 18);
    expect(header.ok).toBe(false);
    if (!header.ok) expect(header.failure).toBe('too-new');
    const old = new SaveManager({ storage, config, gameVersion: 'test', now: () => 2, currentVersion: 18 });
    expect(old.load().kind).toBe('too-new');
    expect(storage.peek(SAVE_KEYS.slotA) ?? storage.peek(SAVE_KEYS.slotB)).toBe(slot);
    expect(storage.peek(SAVE_KEYS.head)).toBe(head);
  });

  it('回看只渲染卡片，不改状态、不发奖', () => {
    const store = commitReach(readyForR4());
    must(store.advance(1, true));
    must(store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! }));
    const state = store.getState();
    const before = structuredClone(state);
    const html = renderStageNoticeReview(view(state, { growthStageReview: true }));
    const board = renderGrowthBoard(view(state, { growthStageOpen: 'R2' }));
    expect(state).toEqual(before);
    expect(html).toContain('（回看）');
    expect(html).toContain(COPY.close);
    expect(html).toContain('data-action="growth-stage-review"');
    expect(html).toContain('data-stage="R4"');
    expect(html).not.toContain(COPY.ack);
    expect(html).not.toContain('去领奖励');
    expect(html).not.toContain('growth-stage-notice-hook');
    expect(html).not.toContain('growth-stage-notice-review-hook');
    expect(html).not.toContain('下一步');
    expect(html).not.toContain('筹备');
    expect(html).not.toContain('后续版本开放');
    expect(board).toContain('data-action="growth-stage-review"');
    expect(board).toContain('买过果的客户');
    expect(growthBoard(state, config).find((stage) => stage.id === 'R2')?.lines.map((line) => line.title)).toEqual([
      '办成一次老客带新',
      '积累一批买过果的客户',
      '让客户再来买一次',
    ]);
    expect(regularProgressText(regularProgress(state))).toMatch(/熟客 \d+\/5/);
    expect(state.wallet.cash).toBe(before.wallet.cash);
    expect(state.growth.claimedFamilies).toEqual(before.growth.claimedFamilies);
  });

  it('完成卡不出现下一步钩子，正文没有阿拉伯数字，确认不生成任务或订单', () => {
    expect(COPY.body).not.toMatch(/\d/);
    expect(COPY.title).not.toMatch(/\d/);
    expect(COPY).not.toHaveProperty('hook');
    const store = commitReach(readyForR4());
    must(store.advance(1, true));
    const notice = stageNoticeFor(store.getState());
    expect(notice).not.toHaveProperty('hook');
    const html = renderLiveStageNotice(view(store.getState()));
    expect(piece(html, 'growth-stage-notice-body')).toBe(COPY.body);
    expect(piece(html, 'growth-stage-notice-body')).not.toMatch(/\d/);
    expect(html).toContain(COPY.title);
    expect(html).not.toContain('growth-stage-notice-hook');
    expect(html).not.toContain('下一步');
    expect(html).not.toContain('筹备');
    expect(html).not.toContain('后续版本开放');
    expect(html).not.toContain('12000');
    expect(html).not.toContain('10000');
    expect(html).not.toContain('20000');
    const before = business(store.getState());
    must(store.dispatch({ type: 'AcknowledgeGrowthStage', stage: 'R4', meta: store.nextMeta()! }));
    const after = business(store.getState());
    expect(after.orders).toEqual(before.orders);
    expect(after.tasks).toEqual(before.tasks);
    expect(after.opportunities).toBe(before.opportunities);
    expect(after.wallet).toEqual(before.wallet);
    expect(Object.keys(after.orders.byId)).toHaveLength(Object.keys(before.orders.byId).length);
  });
});
