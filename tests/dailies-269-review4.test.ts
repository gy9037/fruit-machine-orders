// #269 续 4：G1。日键都为空时，已领编号仍不能晚于存档里的日期高水位。在 da6fe49 上应当失败。
import { describe, expect, it } from 'vitest';
import { createInitialState } from '../src/domain';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const DAY = '2026-11-14';

function fresh(): GameState {
  const state = createInitialState({ sessionId: 'rev269d', seed: [269, 7, 4, 1], config, createdOn: DAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.tasks.guide = false;
  state.growth.legacyLifetime = false;
  state.growth.introDismissed = true;
  state.inventory.items = {};
  state.counters.item = 0;
  state.wallet = { cash: 5_000, frozen: 0, recoveryOutstanding: 0 };
  state.ledgerOpeningCash = 5_000;
  state.ledger = [];
  return state;
}

function envelope(state: GameState) {
  return JSON.stringify(buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: 1, gameVersion: 'test',
    writer: { writerId: 'rev269d', writerGeneration: 1 },
  }));
}

function noTaskDay(state: GameState) {
  state.tasks.daily.day = null;
  state.tasks.dailies.day = null;
  state.tasks.dailies.cards = [];
  state.tasks.dailies.claimed = [];
  state.tasks.dailies.stage = null;
  state.tasks.dailies.seed = null;
  state.tasks.dailies.recentDays = [];
}

describe('#269 复核续 4', () => {
  it('G1 日键为空时，已领编号不能晚于日期高水位；没有任何日期参照时不能有 dy 编号；高水位之前的历史已领可以导入', () => {
    const future = fresh();
    noTaskDay(future);
    future.tasks.carriedClaimed = ['dy:2026-11-15:1'];
    expect(decodeEnvelope(envelope(future), { config }).ok).toBe(false);

    const nextYear = fresh();
    noTaskDay(nextYear);
    nextYear.tasks.carriedClaimed = ['dy:2027-01-01:1'];
    expect(decodeEnvelope(envelope(nextYear), { config }).ok).toBe(false);

    const nowhere = fresh();
    noTaskDay(nowhere);
    nowhere.flags.dailyIncomeDate = null;
    nowhere.tasks.carriedClaimed = ['dy:2026-11-13:1'];
    expect(decodeEnvelope(envelope(nowhere), { config }).ok).toBe(false);

    const history = fresh();
    noTaskDay(history);
    history.tasks.carriedClaimed = ['dy:2026-11-13:1'];
    expect(decodeEnvelope(envelope(history), { config }).ok).toBe(true);
  });
});
