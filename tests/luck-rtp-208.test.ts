// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { checkLoadout, computeModifiers, installedComponents } from '../src/domain/components';
import { singleBetExpectedValue } from '../src/domain/rtp';
import { checkGameConfig, singleBetRtpWithin } from '../src/domain/config/check';
import { startSpin, completeSpin } from '../src/domain/machine';
import { installComponent, uninstallComponent } from '../src/domain/boxes';
import { insertCoins, withdrawCoins } from '../src/domain/credit';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createStore } from '../src/app/store';
import { mount } from './t6-helpers';
import { performance } from 'node:perf_hooks';
import { dryRun } from '../src/ui/ctx';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { createRng, apply, settleStops, checkInvariants } from '../src/domain';
import { newState, sampleConfig, economy3Config } from './helpers';
import type { GameConfig, GameState } from '../src/domain';

const cfg = sampleConfig();
function loadout(paths: Array<[string, number]>, config = cfg): GameState {
  const s = newState(config);
  paths.forEach(([pathId, level], i) => {
    const id = `it_${String(i + 1).padStart(6, '0')}`, slot = `slot_${i + 1}`;
    s.inventory.items[id] = { id, defId: pathId, kind: 'component', quality: config.items.find(d => d.id === pathId)!.qualityId, location: 'installed', slot, source: { kind: 'tutorial' }, upgrade: { pathId, level } };
    s.machine.slots[slot] = id;
  });
  s.counters.item = Math.max(s.counters.item, paths.length);
  s.machine.bets.apple = 1;
  return s;
}
const parts = (s: GameState, config = cfg) => installedComponents(s.machine.slots, s.inventory.items, config);
const numeric = (v: ReturnType<typeof singleBetExpectedValue>) => Number(v!.num * 1_000_000_000_000_000n / v!.den) / 1_000_000_000_000_000;

describe('#208 total RTP and existing-save recovery', () => {
  it('includes real baseline gifts and rejects the previously allowed two-item counterexample', () => {
    expect(numeric(singleBetExpectedValue(cfg, cfg.machine.stopWeights.weights, 'apple', 1)) / 100).toBeCloseTo(.8999956570710522, 12);
    const s = loadout([['efficiency', 3], ['apple_focus', 3]]), mods = computeModifiers(parts(s), cfg);
    expect(numeric(singleBetExpectedValue(cfg, mods.weights, 'apple', 1)) / 95).toBeCloseTo(1.0143799411260062, 12);
    expect(checkLoadout(parts(s), cfg)).toEqual({ kind: 'rtp', symbolId: 'apple', bet: 1 });
    expect(checkInvariants(s, cfg)).toEqual([]); // Old saved items remain loadable, not silently removed.
    const before = structuredClone(s);
    expect(startSpin(s, cfg)).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    expect(s).toEqual(before);
    expect(checkLoadout(parts(loadout([['efficiency', 3]])), cfg)).toBeNull();
    expect(checkLoadout(parts(loadout([['apple_focus', 3]])), cfg)).toBeNull();
  });

  it('uses exclusion, no replacement and a second LUCK as one eaten draw, with mutation-safe cache keys', () => {
    const c = structuredClone(cfg);
    c.machine.cells = [
      { ...c.machine.cells[9]!, index: 0 },
      { ...c.machine.cells[4]!, index: 1, multiplier: 1 },
      { ...c.machine.cells[21]!, index: 2 },
    ];
    c.machine.luck!.profileId = 'test';
    c.machine.luck!.giftWeights.test = [100, 1, 1];
    c.machine.luck!.giftCounts = [{ lamps: 1, weight: 1 }];
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1))).toBe(50);
    c.machine.luck!.giftCounts[0]!.lamps = 2;
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1))).toBe(100);
    c.machine.luck!.giftCounts[0]!.lamps = 0;
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1))).toBe(0);
    c.machine.luck!.giftCounts[0]!.lamps = 1;
    c.machine.luck!.giftWeights.test = [100, 3, 1];
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1))).toBe(75);
    // Different gift profile and main weights affect the result independently.
    c.machine.luck!.giftWeights.other = [100, 1, 3];
    c.machine.luck!.profileId = 'other';
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1))).toBe(25);
    expect(numeric(singleBetExpectedValue(c, [0, 1, 0], 'apple', 1))).toBe(100);
    expect(singleBetRtpWithin(c, [1, 0, 0], 'apple', { num: 1, den: 4 })).toBe(true);
    expect(singleBetRtpWithin(c, [1, 0, 0], 'apple', { num: 24, den: 100 })).toBe(false);
    c.machine.pointSymbols = ['apple'];
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1, { num: 1, den: 1 }, { num: 2, den: 1 }))).toBe(25);
    c.machine.pointSymbols = [];
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0], 'apple', 1, { num: 1, den: 1 }, { num: 2, den: 1 }))).toBe(50);
  });

  it('preserves no-LUCK historical expectation', () => {
    const c = economy3Config();
    expect(singleBetExpectedValue(c, c.machine.stopWeights.weights, 'apple', 1)).not.toBeNull();
    const w = c.machine.stopWeights.weights, main = c.machine.cells.reduce((a, cell, i) => a + (cell.symbolId === 'apple' ? w[i]! * cell.multiplier * c.machine.scoreToFruit.scoreValueMinor : 0), 0) / w.reduce((a, b) => a + b, 0);
    expect(numeric(singleBetExpectedValue(c, w, 'apple', 1))).toBe(main);
  });

  it('allows only removal recovery even if the intermediate old loadout remains above cap', () => {
    const s = loadout([['efficiency', 3], ['apple_focus', 3], ['bulk', 3]]);
    expect(checkLoadout(parts(s), cfg)?.kind).toBe('rtp');
    const r = uninstallComponent(s, { type: 'UninstallComponent', slotId: 'slot_3', meta: { sessionId: 'test', seq: 1 } }, cfg, 'test');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.inventory.items.it_000003!.location).toBe('warehouse');
    expect(checkLoadout(parts(r.state), cfg)?.kind).toBe('rtp');
    expect(startSpin(r.state, cfg)).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    const legal = uninstallComponent(r.state, { type: 'UninstallComponent', slotId: 'slot_2', meta: { sessionId: 'test2', seq: 2 } }, cfg, 'test2');
    expect(legal.ok).toBe(true);
    if (legal.ok) expect(checkLoadout(parts(legal.state), cfg)).toBeNull();
  });

  it('gates all affected LUCK profiles even at zero gifts, with no UI-flag escape', () => {
    const c = structuredClone(cfg);
    c.machine.luck!.giftCounts = [{ lamps: 0, weight: 1 }];
    c.machine.luck!.profileId = 'alternate';
    c.machine.luck!.giftWeights.alternate = c.machine.cells.map(() => 1);
    c.machine.stopWeights.weights = c.machine.cells.map(cell => cell.symbolId === 'apple' ? 1 : 0);
    const s = loadout([['efficiency', 3]], c);
    expect(startSpin(s, c)).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    // Neither switches the production predicate: only validated machine.luck controls it.
    c.machine.specialsEnabled = false;
    expect(startSpin(s, c)).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
  });

  it('keeps deposits/refunds available but rejects a new over-cap installation without spending', () => {
    const s = loadout([['efficiency', 3], ['apple_focus', 3]]);
    const deposit = insertCoins(s, { type: 'InsertCoins', amountMinor: 100, meta: { sessionId: 'deposit', seq: 1 } }, cfg, 'deposit:1');
    expect(deposit.ok).toBe(true);
    if (deposit.ok) expect(withdrawCoins(deposit.state, cfg, 'refund:1').ok).toBe(true);
    s.inventory.items.it_000002!.location = 'warehouse';
    s.inventory.items.it_000002!.slot = null;
    s.machine.slots.slot_2 = null;
    const before = structuredClone(s);
    expect(installComponent(s, { type: 'InstallComponent', itemId: 'it_000002', slotId: 'slot_2', meta: { sessionId: 'install', seq: 1 } }, cfg, 'install:1')).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    expect(s).toEqual(before);
  });

  it('does not gate CompleteSpin or rewrite its saved result for an already-started old loadout', () => {
    const permissive = structuredClone(cfg); permissive.components.rtpCap = { num: 2, den: 1 };
    const s = loadout([['efficiency', 3], ['apple_focus', 3]], permissive);
    s.machine.credit = { value: { num: 1000, den: 1 } };
    // Fixture generation only: recreate an old allowed StartSpin before enforcing the cap.
    const started = startSpin(s, permissive); expect(started.ok).toBe(true);
    if (!started.ok) return;
    const pending = started.state.machine.pendingSpin!;
    const done = completeSpin(started.state, { type: 'CompleteSpin', spinId: pending.spinId, meta: { sessionId: 'done', seq: 1 } });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.state.rng).toEqual(started.state.rng);
    expect(done.state.wallet).toEqual(started.state.wallet);
    expect(done.state.machine.lastSpin).toMatchObject(pending);
    expect(startSpin(done.state, cfg)).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
  });
});

// Bounded instrumentation in the existing test runner, not a new benchmark entry.
it('#208 measures exact cold configuration validation and repeated real UI trial workloads', async () => {
  const c = structuredClone(cfg);
  // Same probabilities, a fresh value-key: forces a cold gift-coefficient calculation.
  c.machine.luck!.giftWeights[c.machine.luck!.profileId] = c.machine.luck!.giftWeights[c.machine.luck!.profileId]!.map(w => w * 2);
  const measure = (run: () => void, n = 1) => { const t = performance.now(); for (let i = 0; i < n; i++) run(); return (performance.now() - t) / n; };
  let errors: string[] = [];
  const coldConfig = measure(() => { errors = checkGameConfig(c); });
  expect(errors).toEqual([]);
  const state = loadout([['efficiency', 2], ['bulk', 1]], c);
  state.machine.credit = { value: { num: 1000, den: 1 } };
  const hotConfig = measure(() => { checkGameConfig(c); }, 20);
  const loadoutMs = measure(() => { checkLoadout(parts(state, c), c); }, 100);
  const spinMs = measure(() => { startSpin(state, c); }, 100);
  // Full legal preview candidates call real dryRun/commitLoadout, including each available slot.
  const candidate = loadout([['efficiency', 2], ['bulk', 1]], c);
  candidate.inventory.items.it_000003 = { ...candidate.inventory.items.it_000002!, id: 'it_000003', defId: 'apple_focus', quality: 'blue', slot: null, location: 'warehouse', upgrade: { pathId: 'apple_focus', level: 3 } };
  candidate.counters.item = 3;
  const workshopThreeTrials = measure(() => { for (const slotId of c.components.slots) dryRun(candidate, c, { type: 'InstallComponent', itemId: 'it_000003', slotId }); }, 20);
  const h = await mount({ config: c, state: candidate });
  h.app.navigate('workshop');
  h.click('[data-action=ws-select][data-arg=it_000003]');
  const workshopRender = measure(() => h.app.render(), 20);
  h.app.dispose(); h.game.close();
  const timing = { coldConfig, hotConfig, loadoutMs, spinMs, workshopThreeTrials, workshopRender };
  const out = process.env.RTP208_TIMING_OUT;
  if (out) writeFileSync(out, JSON.stringify(timing, null, 2));
});

it('#208 agrees with independent ordered-path settlement enumeration through all three draws', () => {
  const c = structuredClone(cfg);
  c.machine.cells = [c.machine.cells[9]!, c.machine.cells[21]!, c.machine.cells[4]!, c.machine.cells[0]!, c.machine.cells[5]!].map((cell, index) => ({ ...cell, index }));
  c.machine.cells[2] = { ...c.machine.cells[2]!, symbolId: 'apple', multiplier: 1 };
  c.machine.cells[3] = { ...c.machine.cells[3]!, symbolId: 'orange', multiplier: 1 };
  c.machine.cells[4] = { ...c.machine.cells[4]!, symbolId: 'apple', multiplier: 2 };
  const weights = [7, 2, 2, 5, 5];
  c.machine.luck!.giftWeights[c.machine.luck!.profileId] = weights;
  for (let lamps = 0; lamps <= 3; lamps++) {
    c.machine.luck!.giftCounts = [{ lamps, weight: 1 }];
    let expected = 0;
    const enumerate = (used: number[], probability: number): void => {
      if (used.length === lamps + 1) { expected += probability * (settleStops(c, { apple: 1 }, {}, used).valueAfterModifiers.apple ?? 0); return; }
      const total = weights.reduce((sum, w, i) => sum + (used.includes(i) ? 0 : w), 0);
      weights.forEach((w, i) => { if (!used.includes(i)) enumerate([...used, i], probability * w / total); });
    };
    enumerate([0], 1);
    // Floating point is only the independent small-space test oracle, never a cap decision.
    expect(numeric(singleBetExpectedValue(c, [1, 0, 0, 0, 0], 'apple', 1))).toBeCloseTo(expected, 11);
  }
});

it('#208 imports old over-cap items and locked pending without rewriting either', () => {
  const old = loadout([['efficiency', 3], ['apple_focus', 3]]);
  const funded = apply(old, { type: 'InsertCoins', amountMinor: 1000, meta: { sessionId: old.sessionId, seq: 1 } }, { config: cfg });
  expect(funded.ok).toBe(true); if (!funded.ok) return;
  // Old StartSpin did not enforce loadout RTP. A permissive test-only cap recreates its snapshot
  // with unchanged weights, price, seed and outcomes; no such config is exported or used by the app.
  const previous = structuredClone(cfg); previous.components.rtpCap = { num: 2, den: 1 };
  const started = apply(funded.state, { type: 'StartSpin', meta: { sessionId: old.sessionId, seq: 2 } }, { config: previous });
  expect(started.ok).toBe(true); if (!started.ok) return;
  const envelopes = [funded.state, started.state].map(state => buildEnvelope(state, { seq: state.seq, savedAt: 1793721600000, gameVersion: 'synthetic-rtp208', writer: { writerId: 'fictional-rtp208', writerGeneration: 1 } }));
  envelopes.forEach((envelope, i) => {
    const decoded = decodeEnvelope(JSON.stringify(envelope), { config: cfg });
    expect(decoded.ok).toBe(true); if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state).toEqual(i === 0 ? funded.state : started.state);
  });
  const spinId = started.state.machine.pendingSpin!.spinId;
  const done = apply(started.state, { type: 'CompleteSpin', spinId, meta: { sessionId: old.sessionId, seq: 3 } }, { config: cfg });
  expect(done.ok).toBe(true); if (!done.ok) return;
  expect(done.state.machine.lastSpin).toMatchObject(started.state.machine.pendingSpin!);
  expect(done.state.rng).toEqual(started.state.rng);
  expect(done.state.wallet).toEqual(started.state.wallet);
  expect(startSpin(done.state, cfg)).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
  // Explicit synthetic preboot seed search, never an injected pending/result or changed probability.
  let rewarding: GameState | null = null, rewardSeed = 0;
  for (let seed = 1; seed <= 10_000; seed++) {
    const candidate = { ...funded.state, rng: createRng([20261019, seed, 2, 3]) };
    const trial = apply(candidate, { type: 'StartSpin', meta: { sessionId: old.sessionId, seq: 2 } }, { config: previous });
    if (!trial.ok) throw new Error(trial.reason);
    const pending = trial.state.machine.pendingSpin!;
    if (pending.stops.length > 1 && Object.values(pending.fruitGrant).some(qty => qty > 0)) { rewarding = trial.state; rewardSeed = seed; break; }
  }
  expect(rewarding).not.toBeNull(); if (!rewarding) return;
  const rewardEnvelope = buildEnvelope(rewarding, { seq: rewarding.seq, savedAt: 1793721600000, gameVersion: 'synthetic-rtp208', writer: { writerId: 'fictional-rtp208', writerGeneration: 1 } });
  const decodedReward = decodeEnvelope(JSON.stringify(rewardEnvelope), { config: cfg });
  expect(decodedReward).toMatchObject({ ok: true, state: rewarding });
  const pendingReward = rewarding.machine.pendingSpin!;
  const completeCommand = { type: 'CompleteSpin' as const, spinId: pendingReward.spinId, meta: { sessionId: old.sessionId, seq: 3 } };
  const rewardStore = createStore({ initial: rewarding, config: cfg, assertInvariants: true });
  const paid = rewardStore.dispatch(completeCommand);
  expect(paid.ok).toBe(true); if (!paid.ok) return;
  for (const [fruit, qty] of Object.entries(pendingReward.fruitGrant)) expect((paid.state.inventory.fruits[fruit] ?? 0) - (rewarding.inventory.fruits[fruit] ?? 0)).toBe(qty);
  expect(paid.state.wallet).toEqual(rewarding.wallet);
  expect(paid.state.rng).toEqual(rewarding.rng);
  expect(paid.state.machine.lastSpin).toMatchObject(pendingReward);
  expect(rewardStore.dispatch(completeCommand)).toMatchObject({ ok: true, replayed: true, state: paid.state });
  const out = process.env.RTP208_FIXTURE_DIR;
  if (out) {
    mkdirSync(out, { recursive: true });
    ['overcap-installed.json', 'overcap-pending.json'].forEach((name, i) => writeFileSync(`${out}/${name}`, JSON.stringify(envelopes[i], null, 2)));
    writeFileSync(`${out}/overcap-pending-reward.json`, JSON.stringify(rewardEnvelope, null, 2));
    writeFileSync(`${out}/overcap-pending-reward-source.json`, JSON.stringify({ seed: [20261019, rewardSeed, 2, 3], source: 'synthetic preboot; actual apply StartSpin; test-only cap bypass recreates old no-gate policy; original weights/cost/settlement', pending: pendingReward, before: { wallet: rewarding.wallet, credit: rewarding.machine.credit, inventory: rewarding.inventory.fruits, rng: rewarding.rng }, after: { wallet: paid.state.wallet, credit: paid.state.machine.credit, inventory: paid.state.inventory.fruits, rng: paid.state.rng } }, null, 2));
  }
});
