// @vitest-environment happy-dom
// #190（PR #303 Codex 审查小修）：库存纸板有活动预留时，「其中预留 N 个」的 N 也用 A 稿马善政，
// 与库存数量同样走 `.phone-stock-list li .num` 选择器；「个」与其余说明文字不在本单范围内。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  apply,
  CAMPAIGN_PILOT,
  checkInvariants,
  createInitialState,
  ensureNamedMember,
  reservedFruit,
} from '../src/domain';
import { createRng, nextInt } from '../src/domain/rng';
import type { Command, GameState, RngState } from '../src/domain';
import { sampleConfig, SEED } from './helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();

function rngFor(want: boolean[]): RngState {
  for (let seed = 1; seed < 8000; seed++) {
    let rng = createRng([seed, 2, 3, 4]);
    let ok = true;
    for (const accept of want) {
      const draw = nextInt(rng, 10_000);
      if ((draw.value < CAMPAIGN_PILOT.joinChanceBp) !== accept) { ok = false; break; }
      rng = draw.rng;
    }
    if (ok) return createRng([seed, 2, 3, 4]);
  }
  throw new Error('找不到对应的邀请随机序列');
}

/** 已付费熟客发起老客带新：苹果 80 个，其中预留若干个。 */
function reservedState(): GameState {
  const state = createInitialState({ sessionId: 'rw190-reserve', seed: SEED, config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  const candidate = config.customers.candidates[0]!;
  state.customers.byId.cu_000001 = {
    id: 'cu_000001',
    candidateKey: candidate.key,
    name: candidate.name,
    preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 1, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
  state.customers.visits.vs_000001 = {
    id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
    interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted',
  };
  state.counters.customer = Math.max(state.counters.customer, 1);
  state.counters.visit = Math.max(state.counters.visit, 1);
  const named = ensureNamedMember(state, 'cu_000001');
  named.community.members.cu_000001!.paidPurchases = 1;
  named.community.inviteRng = rngFor([true, true, true]);
  const result = apply(
    named,
    { type: 'PublishCampaign', referrerId: 'cu_000001', meta: { sessionId: named.sessionId, seq: named.lastCommandSeq + 1 } } as Command,
    { config },
  );
  if (!result.ok) throw new Error(`PublishCampaign ${result.reason} ${result.detail ?? ''}`);
  expect(checkInvariants(result.state, config)).toEqual([]);
  return result.state;
}

describe('#190 库存纸板：预留数也用马善政', () => {
  it('「其中预留 N 个」的 N 是 .num，与库存数量同走毛笔字选择器', async () => {
    const state = reservedState();
    const reserved = reservedFruit(state, 'apple');
    expect(reserved).toBeGreaterThan(0);
    const h = await mount({ config, state });
    h.click('[data-testid=scene-order-note]');
    const row = h.root.querySelector<HTMLElement>('[data-testid=phone-page] [data-testid=phone-stock-apple]')!;
    expect(row).not.toBeNull();
    expect(row.textContent?.replace(/\s+/g, ' ')).toContain(`其中预留 ${reserved} 个`);
    const nums = [...row.querySelectorAll('.num')].map((el) => el.textContent?.trim());
    expect(nums).toEqual([String(state.inventory.fruits.apple), String(reserved)]);
  });

  // 私图验收（#190 issuecomment-7454468983）：「，其中预留 6 个」与库存数挤在同一行、不换行，
  // 桌面果名栏被挤到 6–8px、两字纵排。预留说明改到库存数下面单独一行。
  it('预留说明单独成块，放在库存数下一行，不再与库存数同行挤占果名栏', async () => {
    const state = reservedState();
    const reserved = reservedFruit(state, 'apple');
    const h = await mount({ config, state });
    h.click('[data-testid=scene-order-note]');
    const row = h.root.querySelector<HTMLElement>('[data-testid=phone-page] [data-testid=phone-stock-apple]')!;
    const note = row.querySelector<HTMLElement>(':scope > span > .phone-stock-reserve');
    expect(note, '预留说明应是库存数 span 内的 .phone-stock-reserve').not.toBeNull();
    expect(note!.textContent?.replace(/\s+/g, ' ').trim()).toBe(`其中预留 ${reserved} 个`);
    expect(note!.querySelector('.num')?.textContent).toBe(String(reserved));
    const plain = h.root.querySelector<HTMLElement>('[data-testid=phone-page] [data-testid=phone-stock-orange]')!;
    expect(plain.querySelector('.phone-stock-reserve'), '没有预留的行不出说明').toBeNull();

    const css = readFileSync('src/ui/phone.css', 'utf8');
    const rule = css.match(/\.phone-stock-list li \.phone-stock-reserve\s*\{([^}]*)\}/);
    expect(rule, 'phone.css 应有 .phone-stock-list li .phone-stock-reserve 规则').not.toBeNull();
    expect(rule![1]).toMatch(/display\s*:\s*block/);
  });
});
