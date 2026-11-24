// @vitest-environment happy-dom
// 社群页和领域共用 demandVisible；水果名用界面的显示名。
import { describe, expect, it } from 'vitest';
import { addOrdinaryMember, COMMUNITY_PILOT, createInitialState, demandVisible, fastForward } from '../src/domain';
import type { GameState } from '../src/domain';
import { FRUIT_NAMES } from '../src/ui/format';
import { sampleConfig, SEED } from './helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();

function playable(): GameState {
  const state = createInitialState({ sessionId: 'c268ui', seed: SEED, config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  return state;
}

async function chat(state: GameState): Promise<string> {
  const h = await mount({ config, state });
  h.click('[data-testid=scene-order-note]');
  h.click('#phone-tab-chat');
  return h.text('[data-testid=phone-chat]');
}

describe('社群页可见性和水果名', () => {
  it('demandVisible 为否时不显示、不计可接需求；为是时显示并计入', async () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊甲' });
    if (!added.ok) throw new Error(added.reason);
    const state = fastForward(added.state, config, COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const opp = Object.values(state.community.opportunities).find((item) => item.kind === 'ordinary' && item.status === 'pending');
    if (opp === undefined) throw new Error('没有小篮');
    expect(demandVisible(config, opp)).toBe(true);
    const visible = await chat(state);
    expect(visible).toContain('想买');
    expect(visible).toContain(FRUIT_NAMES.apple);
    expect(visible).toMatch(/可接需求\s*1/);

    const hidden = structuredClone(state);
    hidden.community.opportunities[opp.id] = {
      ...opp,
      demands: [{ kind: 'fruit', fruitId: 'pear', qty: 8 }],
    };
    expect(demandVisible(config, hidden.community.opportunities[opp.id]!)).toBe(false);
    const away = await chat(hidden);
    expect(away).not.toContain('想买');
    expect(away).toMatch(/可接需求\s*0/);
    expect(away).not.toContain('橙子');
  });

  it('离群说明用库存和订单卡的水果显示名', async () => {
    const added = addOrdinaryMember(playable(), { kind: 'fixture', name: '街坊乙' });
    if (!added.ok) throw new Error(added.reason);
    const state = added.state;
    const member = state.community.members[added.memberId]!;
    member.inCommunity = false;
    member.dissatisfaction = 3;
    member.leftNote = '已经离开社群。已经接上的单、还没到期的券和该给的奖励会继续算。';
    member.misses = [
      { fruitId: 'apple', qty: 24 },
      { fruitId: 'orange', qty: 10 },
      { fruitId: 'apple', qty: 8 },
    ];
    const text = await chat(state);
    expect(text).toContain(`3 次没买到：${FRUIT_NAMES.apple} 24 个、${FRUIT_NAMES.orange} 10 个、${FRUIT_NAMES.apple} 8 个`);
    expect(text).not.toContain('橙子');
    for (const word of ['苹果', '橘子', '橙子', '木瓜', '西瓜']) {
      if (text.includes(word)) expect(Object.values(FRUIT_NAMES)).toContain(word);
    }
  });
});
