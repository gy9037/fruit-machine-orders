// L3 属性测试（T5；#117 加入低价兜售动作）：存档往返与故障下的提交语义、R4 A 资产守恒与幂等、冷却不被刷新清零、
// pendingSpin 恢复幂等、无 Web Locks 全只读。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_TICK_MS, checkInvariants, liquidationQuote, recoveryCheck } from '../src/domain';
import type { Command, GameState } from '../src/domain';
import type { WriteFault } from '../src/persistence/storage';
import { MemoryStorage } from '../src/persistence/storage';
import { newState, sampleConfig } from './helpers';
import { driver, withItems } from './t4-helpers';
import type { Body } from './t4-helpers';
import { MockLockManager, makeTab, saveManager, seedStorage } from './t5-helpers';

const config = sampleConfig();
const symbols = config.machine.symbols.map((s) => s.id);
const fruits = config.fruits.map((f) => f.id);

/** 随机经营动作；参数可能非法，规则拒绝同样被记录。 */
const bodyArb: fc.Arbitrary<Body> = fc.oneof(
  fc.record({ type: fc.constant('SetBet' as const), symbolId: fc.constantFrom(...symbols), amount: fc.integer({ min: 0, max: 5 }) }),
  fc.constant({ type: 'StartSpin' as const }),
  fc.constant({ type: 'CompleteSpin' as const, spinId: '__pending__' }),
  fc.record({ type: fc.constant('SellFruit' as const), fruitId: fc.constantFrom(...fruits), qty: fc.integer({ min: 1, max: 5 }) }),
  fc.record({ type: fc.constant('SellRemainder' as const), fruitId: fc.constantFrom(...fruits) }),
  fc.record({ type: fc.constant('AcceptOrder' as const), orderId: fc.constant('__offered__') }),
  fc.record({ type: fc.constant('DeliverOrder' as const), orderId: fc.constant('__active__') }),
  fc.record({ type: fc.constant('BuyBox' as const), boxTypeId: fc.constantFrom('scrap', 'workshop') }),
  fc.record({ type: fc.constant('SellBuyback' as const), round: fc.constant(-1), itemIds: fc.constant<string[]>(['__listed__']) }),
  fc.record({ type: fc.constant('SellLowPrice' as const), itemIds: fc.constant<string[]>(['__warehouse__']) }),
  fc.constant({ type: 'ClaimRecovery' as const }),
  fc.record({ type: fc.constant('Tick' as const), deltaMs: fc.integer({ min: 0, max: 3000 }), online: fc.boolean() }),
);

function concretize(body: Body, s: GameState): Body {
  if (body.type === 'CompleteSpin') return { ...body, spinId: s.machine.pendingSpin?.spinId ?? 'none' };
  if (body.type === 'AcceptOrder') return { ...body, orderId: s.orders.offered[0] ?? 'none' };
  if (body.type === 'DeliverOrder') return { ...body, orderId: s.orders.active[0] ?? 'none' };
  if (body.type === 'SellBuyback') {
    // 仓库中第一件本轮上榜的物品；没有时给出不存在的实例（规则拒绝同样被记录）。
    const listed = new Set(s.shop?.rows.map((r) => r.defId));
    const item = Object.values(s.inventory.items).find((i) => i.location === 'warehouse' && listed.has(i.defId));
    return { ...body, round: s.shop?.round ?? 0, itemIds: [item?.id ?? 'it_none'] };
  }
  if (body.type === 'SellLowPrice') {
    // #117：仓库中第一件物品（不看收购清单）；没有时给出不存在的实例。
    const item = Object.values(s.inventory.items).find((i) => i.location === 'warehouse');
    return { ...body, itemIds: [item?.id ?? 'it_none'] };
  }
  return body;
}

describe('存档属性', () => {
  it('任意经营序列后保存 → 加载深等，且通过不变量', () => {
    fc.assert(
      fc.property(fc.array(bodyArb, { maxLength: 40 }), (bodies) => {
        const d = driver(config);
        const storage = new MemoryStorage();
        const sm = saveManager(storage);
        sm.save(d.s(), { writerId: 'w', writerGeneration: 1 });
        for (const body of bodies) {
          d.send(concretize(body, d.s()));
          expect(sm.save(d.s(), { writerId: 'w', writerGeneration: 1 }).outcome).toBe('committed');
        }
        const loaded = saveManager(storage).load();
        expect(loaded.kind === 'ok' ? loaded.state : null).toEqual(d.s());
        if (loaded.kind === 'ok') expect(checkInvariants(loaded.state, config)).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });

  it('写入故障下：加载结果总是最后一次 committed 的状态，从不拼接或丢失已提交档', () => {
    const faultArb = fc.constantFrom<WriteFault | 'head'>('ok', 'ok', 'fail', 'throw', 'throw-after-write', 'head');
    fc.assert(
      fc.property(fc.array(fc.tuple(bodyArb, faultArb), { minLength: 1, maxLength: 25 }), (steps) => {
        const d = driver(config);
        const storage = new MemoryStorage();
        const sm = saveManager(storage);
        sm.save(d.s(), { writerId: 'w', writerGeneration: 1 });
        let committed = d.s();
        for (const [body, fault] of steps) {
          d.send(concretize(body, d.s()));
          storage.onWrite = (key) => (fault === 'head' ? (key.endsWith(':head') ? 'throw' : 'ok') : key.endsWith(':head') ? 'ok' : fault);
          const r = sm.save(d.s(), { writerId: 'w', writerGeneration: 1 });
          storage.onWrite = null;
          expect(r.outcome).not.toBe('unknown');
          if (r.outcome === 'committed') committed = d.s();
          const loaded = saveManager(storage).load();
          expect(loaded.kind === 'ok' ? loaded.state : loaded.kind).toEqual(committed);
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('R4 A 属性', () => {
  const poorArb = fc.record({
    cash: fc.integer({ min: 0, max: 150 }),
    apple: fc.integer({ min: 0, max: 4 }),
    orange: fc.integer({ min: 0, max: 2 }),
    remApple: fc.integer({ min: 0, max: 24 }),
    remGrape: fc.integer({ min: 0, max: 124 }),
    recycler: fc.constantFrom('none', 'installed', 'warehouse'),
    cooldown: fc.constantFrom(0, 0, 0, 1, 30_000),
  });

  type PoorSpec = typeof poorArb extends fc.Arbitrary<infer T> ? T : never;

  function build(p: PoorSpec): GameState {
    const items = p.recycler === 'none' ? [] : [p.recycler === 'installed' ? { defId: 'recycler', slot: 'slot_1' } : { defId: 'recycler' }];
    const base = withItems(newState(config), config, items, { cash: p.cash });
    return {
      ...base,
      inventory: {
        ...base.inventory,
        fruits: { ...base.inventory.fruits, apple: p.apple, orange: p.orange },
        remainders: { ...base.inventory.remainders, apple: p.remApple, grape: p.remGrape },
      },
      timers: { ...base.timers, recoveryCooldownMs: p.cooldown },
    };
  }

  it('资产守恒：领取后 cash = 原 cash + 清算 + 补助 = 1 币；不合格时资产确实 ≥ 阈值或被阻断；从不产生欠款', () => {
    fc.assert(
      fc.property(poorArb, (p) => {
        const start = build(p);
        const check = recoveryCheck(start, config);
        const quote = liquidationQuote(start, config);
        const d = driver(config, start);
        const r = d.send({ type: 'ClaimRecovery' });
        const s = d.s();
        expect(s.wallet.recoveryOutstanding).toBe(0);
        expect(checkInvariants(s, config)).toEqual([]);
        if (check.eligible) {
          expect(r.ok).toBe(true);
          expect(check.grant).toBeGreaterThan(0);
          expect(s.wallet.cash).toBe(start.wallet.cash + quote.total + check.grant);
          expect(s.wallet.cash).toBe(config.recovery.target);
          const ledgerDelta = s.ledger.reduce((a, e) => a + e.delta, 0) - start.ledger.reduce((a, e) => a + e.delta, 0);
          expect(ledgerDelta).toBe(s.wallet.cash - start.wallet.cash);
          expect(s.stats.recoveryGranted).toBe(check.grant);
          // 已装组件保留。
          if (p.recycler === 'installed') expect(s.machine.slots.slot_1).not.toBeNull();
        } else {
          expect(r).toMatchObject({ ok: false, reason: check.reason });
          if (check.reason === 'E_RECOVERY_NOT_NEEDED') expect(start.wallet.cash + quote.total).toBeGreaterThanOrEqual(config.recovery.threshold);
          if (check.reason === 'E_RECOVERY_COOLDOWN') expect(p.cooldown).toBeGreaterThan(0);
          expect(s.wallet.cash).toBe(start.wallet.cash);
          expect(s.inventory).toEqual(start.inventory);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('幂等：同一 commandId 重复提交任意次，只有第一次改变资产', () => {
    fc.assert(
      fc.property(poorArb, fc.integer({ min: 1, max: 5 }), (p, repeats) => {
        const d = driver(config, build(p));
        const meta = d.store.nextMeta()!;
        const cmd: Command = { type: 'ClaimRecovery', meta };
        d.store.dispatch(cmd);
        const after = d.s();
        for (let i = 0; i < repeats; i++) expect(d.store.dispatch(cmd).replayed).toBe(true);
        expect(d.s()).toBe(after);
      }),
      { numRuns: 100 },
    );
  });

  it('冷却不被刷新清零：只按在线正常 Tick 递减，跨重载保持', () => {
    const stepArb = fc.oneof(
      fc.record({ kind: fc.constant('tick' as const), ms: fc.integer({ min: 0, max: 2500 }), online: fc.boolean() }),
      fc.constant({ kind: 'reload' as const }),
    );
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 60 }), (steps) => {
        const d = driver(config, build({ cash: 0, apple: 0, orange: 0, remApple: 0, remGrape: 0, recycler: 'none', cooldown: 0 }));
        d.ok({ type: 'ClaimRecovery' });
        let expected = config.recovery.cooldownMs;
        for (const step of steps) {
          if (step.kind === 'reload') d.reload();
          else {
            d.ok({ type: 'Tick', deltaMs: step.ms, online: step.online });
            if (step.online) expected = Math.max(0, expected - Math.min(step.ms, MAX_TICK_MS));
          }
          expect(d.s().timers.recoveryCooldownMs).toBe(expected);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('恢复与多标签属性', () => {
  it('pendingSpin 恢复幂等：任意次重启只补发一次', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 5 }), fc.constantFrom(...symbols), fc.integer({ min: 1, max: 3 }), async (restarts, symbolId, amount) => {
        const d = driver(config);
        d.ok({ type: 'SetBet', symbolId, amount });
        d.ok({ type: 'StartSpin' });
        const pending = d.s();
        const storage = new MemoryStorage();
        seedStorage(storage, pending);
        let first: GameState | null = null;
        for (let i = 0; i < restarts; i++) {
          const game = makeTab({ storage, locks: new MockLockManager(), tabId: `t${i}` });
          await game.start();
          first ??= game.getState();
          expect(game.getState()).toEqual(first);
          game.close();
        }
        const granted = Object.values(first!.inventory.fruits).reduce((a, b) => a + b, 0);
        const expectedGrant = Object.values(pending.machine.pendingSpin!.fruitGrant).reduce((a, b) => a + b, 0);
        expect(granted).toBe(expectedGrant);
        expect(first!.wallet).toEqual(pending.wallet);
      }),
      { numRuns: 30 },
    );
  });

  it('无 Web Locks：任意数量标签全部只读，命令全被拒，存储不被写入', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.boolean(), async (n, seeded) => {
        const storage = new MemoryStorage();
        if (seeded) seedStorage(storage, newState());
        const writes = storage.writes;
        const tabs = Array.from({ length: n }, (_, i) => makeTab({ storage, locks: null, tabId: `n${i}` }));
        await Promise.all(tabs.map((t) => t.start()));
        for (const t of tabs) {
          expect(t.status().mode).toBe('readonly');
          expect(t.dispatch({ type: 'ClaimRecovery' }).ok).toBe(false);
          t.frame(0, true);
          t.frame(1000, true);
        }
        expect(storage.writes).toBe(writes);
      }),
      { numRuns: 30 },
    );
  });

  it('有 Web Locks：任意数量标签同时启动恰好一个写者', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), async (n) => {
        const storage = new MemoryStorage();
        const locks = new MockLockManager();
        const tabs = Array.from({ length: n }, (_, i) => makeTab({ storage, locks, tabId: `w${i}` }));
        await Promise.all(tabs.map((t) => t.start()));
        expect(tabs.filter((t) => t.status().mode === 'writer')).toHaveLength(1);
        for (const t of tabs) t.close();
      }),
      { numRuns: 30 },
    );
  });
});
