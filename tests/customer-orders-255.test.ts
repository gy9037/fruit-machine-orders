import { describe, expect, it } from 'vitest';
import { createInitialState, checkInvariants, apply, MAX_TICK_MS, demandValue, scaleFloor, validateConfig } from '../src/domain';
import type { GameState, GameConfig, Command } from '../src/domain';
import { offerOrders, offeredPoolSize } from '../src/domain/orders';
import { sampleConfig, rawSampleConfig, SEED, newState } from './helpers';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { bpRatio } from '../src/domain';

function send(s: GameState, cfg: GameConfig, body: Omit<Command, 'meta'>): GameState {
  const r = apply(s, { ...body, meta: { sessionId: s.sessionId, seq: s.lastCommandSeq + 1 } } as Command, { config: cfg });
  if (!r.ok) throw Error(JSON.stringify(r)); expect(checkInvariants(r.state, cfg)).toEqual([]); return r.state;
}
function advance(s: GameState, cfg: GameConfig, ms: number): GameState {
  for (let left = ms; left > 0; left -= MAX_TICK_MS) s = send(s, cfg, { type: 'Tick', deltaMs: Math.min(left, MAX_TICK_MS), online: true } as Omit<Command,'meta'>);
  return s;
}
/** Legitimate current customer precondition, no offered orders are forged. */
export function withJoined(s: GameState, cfg: GameConfig): GameState {
  const c = cfg.customers.candidates[0]!; s.counters.customer = s.counters.visit = 1; s.seq = Math.max(s.seq, 1);
  s.customers.byId.cu_000001 = { id: 'cu_000001', candidateKey: c.key, name: c.name,
    preference: { fruitId: c.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 1, method: 'gift' }, fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0 };
  s.customers.visits.vs_000001 = { id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
    interaction: { kind: 'gift', fruitId: c.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted' };
  return s;
}
function oldEnvelope(s: GameState): string { return JSON.stringify(buildEnvelope(s, { seq: s.seq, savedAt: 1, gameVersion: 'v13-synthetic', writer: { writerId: 'fixture', writerGeneration: 1 } })); }
const fresh = (config = sampleConfig()) => createInitialState({ sessionId: 'source255', seed: SEED, config });

describe('#255 customer-only order generation, cadence and legacy preservation', () => {
  it('public source is default-off, accepts explicit true, and rejects a malformed switch', () => {
    const raw = rawSampleConfig(), params = raw.params as Record<string, unknown>;
    delete params.PUBLIC_ORDERS_ENABLED;
    const missing = validateConfig(raw); expect(missing.ok && missing.config.features.publicOrders).toBe(false);
    params.PUBLIC_ORDERS_ENABLED = true;
    const on = validateConfig(raw); expect(on.ok && on.config.features.publicOrders).toBe(true);
    params.PUBLIC_ORDERS_ENABLED = 'true'; expect(validateConfig(raw).ok).toBe(false);
  });
  it('a full old public pool remains intact and never blocks customer refills or consumes their cap', () => {
    const cfg = sampleConfig(), old = withJoined(newState(cfg), cfg), original = structuredClone(old.orders);
    expect(old.orders.offered).toHaveLength(cfg.orders.poolCap);
    const advanced = advance(old, cfg, cfg.orders.refillIntervalMs * 2);
    expect(offeredPoolSize(advanced, cfg)).toBe(cfg.orders.poolCap);
    expect(advanced.orders.offered).toHaveLength(cfg.orders.poolCap * 2);
    for (const [id, order] of Object.entries(original.byId)) expect(advanced.orders.byId[id]).toEqual(order);
    const added = Object.values(advanced.orders.byId).filter(o => !Object.hasOwn(original.byId, o.id));
    expect(added).toHaveLength(cfg.orders.poolCap);
    expect(added.every(o => o.sourceKind === 'customer' && o.customerId !== null)).toBe(true);
    expect(checkInvariants(advanced, cfg)).toEqual([]);
    const enabled = structuredClone(cfg); enabled.features.publicOrders = true;
    expect(checkInvariants(advanced, enabled)).toEqual([]);
    expect(offerOrders(advanced, enabled, 2, advanced.seq).state.orders).toEqual(advanced.orders);
    const oldVersion = structuredClone(advanced); oldVersion.schemaVersion = 13;
    const rejected = decodeEnvelope(oldEnvelope(oldVersion), { config: cfg });
    expect(rejected).toMatchObject({ ok: false, failure: 'invariants' });
    // The same legitimate retained archive is readable under its actual new version.
    expect(decodeEnvelope(oldEnvelope(advanced), { config: cfg }).ok).toBe(true);
  });
  it('new save has zero orders; no joined customers never refills, consumes no template RNG, even over many periods', () => {
    const cfg = sampleConfig(), start = fresh(cfg), rng = start.rng;
    expect(start.orders).toEqual({ byId: {}, offered: [], active: [], history: [] });
    const after = advance(start, cfg, cfg.orders.refillIntervalMs * 4);
    expect(after.orders.offered).toEqual([]); expect(after.rng).toEqual(rng); expect(after.timers.refillElapsedMs).toBe(0);
  });
  it('first real joined customer receives an order after the existing refill interval, not stuck at zero forever', () => {
    const cfg = sampleConfig(); let s = fresh(cfg);
    // The first customer enters from the real scheduler, learns preference and converts via real gift.
    s.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: cfg.key, atSeq: 0 };
    s.inventory.fruits.apple = s.inventory.fruits.orange = s.inventory.fruits.papaya = s.inventory.fruits.watermelon = 100;
    s = send(s, cfg, { type: 'StartCustomerFlow' });
    for (let i = 0; i < 600 && s.customers.activeVisitId === null; i++) s = advance(s, cfg, 1000);
    let joined = false;
    for (let i = 0; i < 100 && !joined; i++) {
      const v = s.customers.visits[s.customers.activeVisitId!]!; expect(v).toBeDefined();
      s = send(s, cfg, { type: 'DiscoverPreference', visitId: v.id } as Omit<Command,'meta'>);
      const c = s.customers.byId[v.customerId]!;
      s = send(s, cfg, { type: 'GiftTaste', visitId: v.id, fruitId: c.preference.fruitId } as Omit<Command,'meta'>);
      joined = Object.values(s.customers.byId).some(c => c.joined !== null);
      if (!joined) for (let j = 0; j < 600 && s.customers.activeVisitId === null; j++) s = advance(s, cfg, 1000);
    }
    expect(joined).toBe(true); expect(s.orders.offered).toEqual([]);
    s = advance(s, cfg, cfg.orders.refillIntervalMs - 1); expect(s.orders.offered).toEqual([]);
    s = advance(s, cfg, 1); expect(s.orders.offered.length).toBe(cfg.orders.refillCount);
    for (const o of Object.values(s.orders.byId)) expect(o.customerId).not.toBeNull();
  });
  it('all templates, including no preference match and item requests, belong to joined customers without changing template snapshots', () => {
    const cfg = sampleConfig(), s = withJoined(fresh(cfg), cfg);
    for (const template of cfg.orders.templates) {
      const forced = structuredClone(cfg); forced.orders.templates = [{ ...template, weight: 1 }];
      const r = offerOrders(s, forced, 1, s.seq + 1); const o = r.state.orders.byId[r.state.orders.offered[0]!]!;
      expect(o).toMatchObject({ templateId: template.id, demands: template.demands, sourceKind: 'customer', customerId: 'cu_000001', durationMs: template.durationMs });
      expect(o.reward).toBe(scaleFloor(demandValue(template.demands, cfg), template.reward));
      expect(o.penalty).toBe(scaleFloor(demandValue(template.demands, cfg), template.bond));
      expect(r.events.map(e => e.type)).toEqual(['OrderOffered', 'CustomerOrderAttributed']);
      expect(checkInvariants(r.state, forced)).toEqual([]);
    }
  });
  it('v13 retains and hides unaccepted public offers without penalty; active public contract still delivers', () => {
    const cfg = sampleConfig(); let s = withJoined(fresh(cfg), cfg);
    s.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: cfg.key, atSeq: 0 };
    s.wallet.cash = s.ledgerOpeningCash = 100000;
    s = offerOrders(s, cfg, 3, s.seq).state;
    const [unaccepted, active, customer] = s.orders.offered;
    for (const id of [unaccepted!, active!]) { s.orders.byId[id]!.sourceKind = 'public'; s.orders.byId[id]!.customerId = null; }
    const oldConfig = structuredClone(cfg); oldConfig.features.publicOrders = true;
    s = send(s, oldConfig, { type: 'AcceptOrder', orderId: active! } as Omit<Command,'meta'>);
    const raw = structuredClone(s) as unknown as Record<string, unknown>; raw.schemaVersion = 13;
    const migrated = decodeEnvelope(oldEnvelope(raw as unknown as GameState), { config: cfg }); if (!migrated.ok) throw Error(migrated.detail);
    const after = migrated.state;
    expect(after.orders).toEqual(s.orders);
    for (const type of ['AcceptOrder', 'RejectOrder'] as const) {
      const refused = apply(after, { type, orderId: unaccepted!, meta: { sessionId: after.sessionId, seq: after.lastCommandSeq + 1 } }, { config: cfg });
      expect(refused).toMatchObject({ ok: false, reason: 'E_ORDER_NOT_OFFERED' });
    }
    expect(after.orders.offered).toContain(customer);
    expect(after.orders.active).toContain(active); expect(after.orders.byId[active!]).toEqual(s.orders.byId[active!]);
    for (const key of ['wallet','ledger','rng','tasks','inventory','counters'] as const) expect(after[key]).toEqual(s[key]);
    for (const d of after.orders.byId[active!]!.demands) if (d.kind === 'fruit') after.inventory.fruits[d.fruitId] = d.qty;
    const done = send(after, cfg, { type: 'DeliverOrder', orderId: active! } as Omit<Command,'meta'>);
    expect(done.orders.byId[active!]!.status).toBe('delivered'); expect(done.wallet.frozen).toBe(0);
  });
  it('old unjoined save near refill does not grant immediate orders after first joining, including real double-slot reload', () => {
    const cfg = sampleConfig(); cfg.customers.conversion.gift = cfg.customers.conversion.giftMatched = bpRatio(10000);
    let s = withJoined(newState(cfg), cfg); s.schemaVersion = 13;
    const c = s.customers.byId.cu_000001!; c.joined = null;
    s.customers.started = true; s.customers.activeVisitId = 'vs_000001';
    s.customers.visits.vs_000001 = { id: 'vs_000001', customerId: c.id, status: 'waiting', remainingMs: cfg.customers.waitMs, interaction: null, endReason: null };
    s.inventory.fruits[c.preference.fruitId] = 10; s.timers.refillElapsedMs = cfg.orders.refillIntervalMs - 1;
    const storage = new MemoryStorage(); const original = oldEnvelope(s);
    storage.put(SAVE_KEYS.slotA, original); storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: s.seq }));
    const sm = new SaveManager({ storage, config: cfg, gameVersion: 'test', now: () => 2 });
    const loaded = sm.load(); if (loaded.kind !== 'ok') throw Error(JSON.stringify(loaded));
    expect(loaded.state.timers.refillElapsedMs).toBe(cfg.orders.refillIntervalMs - 1);
    expect(loaded.state.orders).toEqual(s.orders); expect(offeredPoolSize(loaded.state, cfg)).toBe(0);
    s = send(loaded.state, cfg, { type: 'GiftTaste', visitId: 'vs_000001', fruitId: c.preference.fruitId } as Omit<Command,'meta'>);
    expect(s.customers.byId[c.id]!.joined).not.toBeNull();
    expect(s.timers.refillElapsedMs).toBe(0);
    s = advance(s, cfg, cfg.orders.refillIntervalMs - 1); expect(offeredPoolSize(s, cfg)).toBe(0);
    s = advance(s, cfg, 1); expect(offeredPoolSize(s, cfg)).toBe(2);
    expect(sm.save(s, { writerId: 'test', writerGeneration: 2 }).outcome).toBe('committed');
    const reopened = sm.load(); if (reopened.kind !== 'ok') throw Error(JSON.stringify(reopened));
    expect(reopened.state.orders).toEqual(s.orders); expect(reopened.state.schemaVersion).toBe(15);
  });
  it.each(['negative-reward', 'missing-demands', 'unknown-template'])('corrupt old public offer %s is rejected without hiding corruption and both raw slots remain intact', kind => {
    const cfg = sampleConfig(), s = newState(cfg); s.schemaVersion = 13;
    const o = s.orders.byId[s.orders.offered[0]!]!;
    if (kind === 'negative-reward') o.reward = -1;
    if (kind === 'missing-demands') delete (o as unknown as Record<string, unknown>).demands;
    if (kind === 'unknown-template') o.templateId = 'nonexistent';
    const text = oldEnvelope(s), storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text); storage.put(SAVE_KEYS.slotB, text);
    storage.put(SAVE_KEYS.head, JSON.stringify({ slot: 'A', seq: s.seq }));
    expect(decodeEnvelope(text, { config: cfg }).ok).toBe(false);
    const sm = new SaveManager({ storage, config: cfg, gameVersion: 'test', now: () => 2 });
    expect(sm.load().kind).not.toBe('ok');
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(text); expect(storage.peek(SAVE_KEYS.slotB)).toBe(text);
  });

});
