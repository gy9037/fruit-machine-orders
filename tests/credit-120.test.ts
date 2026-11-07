// #120 机台分账验收：投币→精确机台分、整数下注、退币与不足 0.01 币尾数、换装按原成本结清、救济计入水果机价值。
// 来源：R4 用户决定（整数下注、精确余分、尾数保留、换装保原成本价值不重估、旧节能自愿转换）；扩展合同 v2 §4；task-01 验收第 1—3 条。
// 证据分类：[单元] 现行配置 m1-economy-4 + Store 驱动（不变量断言、快照持久化）；期望值按规则手算写出，不从实现反推。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import { apply, balanceAt, coinsNeeded, creditBalance, legacyConversion } from '../src/domain';
import type { Command, GameState, Ratio } from '../src/domain';
import { forceStop, seedNextStop, newState, sampleConfig } from './helpers';
import { publicOrderDriver as driver, itemId, types, withItems } from './t4-helpers';

const config = sampleConfig();
const r = (num: number, den = 1): Ratio => ({ num, den });
const EFF2 = { pathId: 'efficiency', level: 2 };
const LEGACY = { pathId: 'efficiency_legacy', level: 1 };

/** 节能 Lv2（0.97）＋增产 Lv1（1.20）已装：每分成本 0.97 × 1.20 × 1 币 = 1.164 币 = 582/5 最小单位。 */
function eff2Bulk(cash = 8000, cfg = config) {
  const start = withItems(newState(cfg), cfg, [{ defId: 'efficiency', upgrade: EFF2, slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }], { cash });
  return driver(cfg, start);
}

const value = (s: GameState): Ratio => s.machine.credit!.value;

describe('每分成本与投币换分 [单元]', () => {
  it('无组件 1 币／分；节能 Lv2＋增产：1.164 币／分（精确 582/5），投 11.64 币得 10 分整', () => {
    const plain = driver(config, newState(config));
    expect(creditBalance(plain.s(), config)).toMatchObject({ value: r(0), rate: r(100), whole: 0 });
    const d = eff2Bulk();
    expect(creditBalance(d.s(), config)!.rate).toEqual(r(582, 5));
    const events = d.ok({ type: 'InsertCoins', amountMinor: 1164 });
    expect(events).toEqual([{ type: 'CoinsInserted', seq: d.s().seq, amount: 1164, value: r(1164) }]);
    expect(d.s().wallet.cash).toBe(8000 - 1164);
    expect(d.s().ledger.at(-1)).toMatchObject({ delta: -1164, reason: 'machine_insert' });
    expect(creditBalance(d.s(), config)).toMatchObject({ whole: 10, fraction: r(0), refundable: 1164, residue: r(0) });
  });

  it('十次押 1 分与一次押 10 分的机台余额逐位相同（12 币起）', () => {
    const ten = eff2Bulk();
    ten.ok({ type: 'InsertCoins', amountMinor: 1200 });
    ten.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    for (let k = 0; k < 10; k++) {
      ten.ok({ type: 'StartSpin' });
      ten.ok({ type: 'CompleteSpin', spinId: ten.s().machine.pendingSpin!.spinId });
    }
    const once = eff2Bulk();
    once.ok({ type: 'InsertCoins', amountMinor: 1200 });
    once.ok({ type: 'SetBet', symbolId: 'apple', amount: 10 });
    once.ok({ type: 'StartSpin' });
    once.ok({ type: 'CompleteSpin', spinId: once.s().machine.pendingSpin!.spinId });
    // 1200 − 10 × 582/5 = 36（最小单位），两种节奏一致；钱包只在投币时扣过一次。
    expect(value(ten.s())).toEqual(r(36));
    expect(value(once.s())).toEqual(r(36));
    expect(ten.s().wallet.cash).toBe(8000 - 1200);
    expect(once.s().wallet.cash).toBe(8000 - 1200);
    expect(once.s().machine.lastSpin).toMatchObject({ cost: 0, credit: { bet: 10, rate: r(582, 5) } });
  });

  it('1.16 币 = 290/291 分：拒绝押 1 分，状态只多一条拒绝记录；领域读模型与之一致', () => {
    const d = eff2Bulk();
    d.ok({ type: 'InsertCoins', amountMinor: 116 });
    expect(creditBalance(d.s(), config)).toMatchObject({ whole: 0, fraction: r(290, 291), refundable: 116 });
    expect(coinsNeeded(value(d.s()), creditBalance(d.s(), config)!.rate, 1)).toBe(1);
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    const before = d.s();
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_CREDITS', recorded: true });
    expect(d.s().machine).toEqual(before.machine);
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().rng).toEqual(before.rng);
    // 补 0.01 币即够（116.4 ≤ 117）。
    d.ok({ type: 'InsertCoins', amountMinor: 1 });
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: true });
    expect(value(d.s())).toEqual(r(3, 5));
  });

  it('0.5 分 × 1.164 = 0.582 币：退 0.58 币，0.002 币尾数以金币价值留水果机；反复退币不制造也不吞掉尾数', () => {
    const d = eff2Bulk();
    d.ok({ type: 'InsertCoins', amountMinor: 291 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    // 291 − 2 × 116.4 = 58.2 最小单位 = 0.5 分。
    expect(creditBalance(d.s(), config)).toMatchObject({ value: r(291, 5), whole: 0, fraction: r(1, 2), refundable: 58, residue: r(1, 5) });
    const cash = d.s().wallet.cash;
    const events = d.ok({ type: 'WithdrawCoins' });
    expect(events).toEqual([{ type: 'CoinsWithdrawn', seq: d.s().seq, amount: 58, residue: r(1, 5), cause: 'withdraw' }]);
    expect(d.s().wallet.cash).toBe(cash + 58);
    expect(d.s().ledger.at(-1)).toMatchObject({ delta: 58, reason: 'machine_withdraw', refId: d.s().processedCommands.at(-1)!.resultRef });
    expect(value(d.s())).toEqual(r(1, 5));
    expect(d.send({ type: 'WithdrawCoins' })).toMatchObject({ ok: false, reason: 'E_CREDIT_EMPTY', recorded: true });
    expect(value(d.s())).toEqual(r(1, 5));
    // 再投 1 币后退回：退整 1 币，0.002 币尾数仍在（不并入、不丢失）。
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'WithdrawCoins' });
    expect(d.s().wallet.cash).toBe(cash + 58);
    expect(value(d.s())).toEqual(r(1, 5));
  });

  it('分批投币与一次投币等价；非法金额与近 MAX_SAFE 越界整笔拒绝且不损状态', () => {
    const a = eff2Bulk();
    a.ok({ type: 'InsertCoins', amountMinor: 500 });
    a.ok({ type: 'InsertCoins', amountMinor: 664 });
    const b = eff2Bulk();
    b.ok({ type: 'InsertCoins', amountMinor: 1164 });
    expect(a.s().machine.credit).toEqual(b.s().machine.credit);
    expect(a.s().wallet.cash).toBe(b.s().wallet.cash);
    for (const amountMinor of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(a.send({ type: 'InsertCoins', amountMinor })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    }
    expect(a.send({ type: 'InsertCoins', amountMinor: Number.MAX_SAFE_INTEGER })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS' });
    // 余额分母为 5 时，接近上限的投入使分子越出安全整数：整笔拒绝，钱包与水果机不变。
    const big = eff2Bulk(Number.MAX_SAFE_INTEGER - 10);
    big.ok({ type: 'InsertCoins', amountMinor: 291 });
    big.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    big.ok({ type: 'StartSpin' });
    big.ok({ type: 'CompleteSpin', spinId: big.s().machine.pendingSpin!.spinId });
    expect(value(big.s()).den).toBe(5);
    const before = big.s();
    const huge = Math.floor(Number.MAX_SAFE_INTEGER / 4);
    expect(big.send({ type: 'InsertCoins', amountMinor: huge })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(big.s().machine).toEqual(before.machine);
    expect(big.s().wallet).toEqual(before.wallet);
  });

  it('冻结资金不能投：可投 = cash − frozen', () => {
    const base = newState(config);
    const order = base.orders.byId[base.orders.offered[0]!]!;
    const d = driver(config, { ...base, wallet: { ...base.wallet, cash: order.penalty + 150 }, ledgerOpeningCash: order.penalty + 150 });
    d.ok({ type: 'AcceptOrder', orderId: order.id });
    const available = d.s().wallet.cash - d.s().wallet.frozen;
    expect(d.send({ type: 'InsertCoins', amountMinor: available + 1 })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS' });
    expect(d.send({ type: 'InsertCoins', amountMinor: available })).toMatchObject({ ok: true });
    expect(d.s().wallet.cash).toBe(d.s().wallet.frozen);
  });

  it('开奖中、搜箱中拒绝投退币；押分不足时 StartSpin 也不动钱包', () => {
    const d = driver(config, newState(config));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_CREDITS' });
    expect(d.s().wallet.cash).toBe(8000);
    d.ok({ type: 'InsertCoins', amountMinor: 300 });
    d.ok({ type: 'StartSpin' });
    expect(d.send({ type: 'InsertCoins', amountMinor: 100 })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    expect(d.send({ type: 'WithdrawCoins' })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(d.send({ type: 'InsertCoins', amountMinor: 100 })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(d.send({ type: 'WithdrawCoins' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
  });
});

describe('奖励与旧节能 [单元]', () => {
  it('奖励仍按本局押分 × 倍率 × yield：新节能不减产；旧节能 0.90 每分成本、0.85 奖励（投 9 币得 10 分）', () => {
    const cfg = config;
    const run = (spec: Parameters<typeof withItems>[2], coins: number) => {
      const d = driver(cfg, seedNextStop(withItems(newState(cfg), cfg, spec), cfg, 'apple_big_1'));
      d.ok({ type: 'InsertCoins', amountMinor: coins });
      d.ok({ type: 'SetBet', symbolId: 'apple', amount: 10 });
      d.ok({ type: 'StartSpin' });
      return { d, pending: d.s().machine.pendingSpin! };
    };
    const legacy = run([{ defId: 'efficiency', upgrade: LEGACY, slot: 'slot_1' }], 900);
    expect(creditBalance(legacy.d.s(), cfg)).toMatchObject({ rate: r(90), value: r(0) });
    expect(legacy.pending).toMatchObject({ cost: 0, credit: { bet: 10, rate: r(90) }, valueAfterModifiers: { apple: 4250 }, fruitGrant: { apple: 170 } });
    const fresh = run([{ defId: 'efficiency', slot: 'slot_1' }], 990);
    expect(creditBalance(fresh.d.s(), cfg)).toMatchObject({ rate: r(99), value: r(0) });
    expect(fresh.pending).toMatchObject({ valueAfterModifiers: { apple: 5000 }, fruitGrant: { apple: 200 } });
    const none = run([], 1000);
    expect(none.pending).toMatchObject({ valueAfterModifiers: { apple: 5000 }, fruitGrant: { apple: 200 } });
    expect(none.pending.modifiersApplied).toEqual([]);
    // 快照记录升级底座编译后的约分系数（0.90 = 9/10，0.85 = 17/20）。
    expect(legacy.pending.modifiersApplied.map((m) => [m.layer, m.ratio.num, m.ratio.den])).toEqual([
      ['credit_cost', 9, 10],
      ['yield', 17, 20],
    ]);
  });

  it('转换前展示代价、不自动转换；已装旧节能转新版一级：原余额按 0.90 结清退整分币，之后 0.99 币／分、奖励系数 1', () => {
    const d = driver(config, withItems(newState(config), config, [{ defId: 'efficiency', upgrade: LEGACY, slot: 'slot_1' }]));
    d.ok({ type: 'InsertCoins', amountMinor: 905 });
    // 10 分 + 5 最小单位（5/90 分），钱包 8000 − 905。
    expect(creditBalance(d.s(), config)).toMatchObject({ whole: 10, fraction: r(1, 18) });
    expect(legacyConversion(d.s(), config, itemId(1))).toEqual({ from: LEGACY, to: { pathId: 'efficiency', level: 1 } });
    expect(d.s().inventory.items[itemId(1)]!.upgrade).toEqual(LEGACY);
    const events = d.ok({ type: 'ConvertLegacyComponent', itemId: itemId(1) });
    expect(types(events)).toEqual(['ComponentConverted', 'CoinsWithdrawn']);
    expect(events[1]).toMatchObject({ amount: 905, residue: r(0), cause: 'settle' });
    expect(d.s().wallet.cash).toBe(8000);
    expect(d.s().ledger.at(-1)).toMatchObject({ delta: 905, reason: 'machine_withdraw', refId: `settle:${d.s().processedCommands.at(-1)!.commandId}` });
    expect(d.s().inventory.items[itemId(1)]!.upgrade).toEqual({ pathId: 'efficiency', level: 1 });
    expect(creditBalance(d.s(), config)).toMatchObject({ rate: r(99), value: r(0) });
    d.ok({ type: 'InsertCoins', amountMinor: 99 });
    expect(creditBalance(d.s(), config)!.whole).toBe(1);
    // 单向：新版不能再转换。
    expect(d.send({ type: 'ConvertLegacyComponent', itemId: itemId(1) })).toMatchObject({ ok: false, reason: 'E_NOT_LEGACY' });
  });
});

describe('换装结清与往返不变量 [单元]', () => {
  it('卸下增产改变每分成本：58.2 最小单位按原 1.164 结清，退 0.58 币，0.002 币尾数按新 0.97 折为 1/485 分', () => {
    const d = eff2Bulk();
    d.ok({ type: 'InsertCoins', amountMinor: 291 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    const cash = d.s().wallet.cash;
    const events = d.ok({ type: 'UninstallComponent', slotId: 'slot_2' });
    expect(types(events)).toEqual(['ComponentUninstalled', 'CoinsWithdrawn']);
    expect(d.s().wallet.cash).toBe(cash + 58);
    expect(creditBalance(d.s(), config)).toMatchObject({ value: r(1, 5), rate: r(97), whole: 0, fraction: r(1, 485), refundable: 0 });
    // 再装回：成本又变，但水果机只有尾数（无整分币可退），尾数原样保留。
    const back = d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' });
    expect(types(back)).toEqual(['ComponentInstalled']);
    expect(value(d.s())).toEqual(r(1, 5));
  });

  it('不改变每分成本的装卸（回收分拣器）不结清，机台分原样', () => {
    const d = driver(config, withItems(newState(config), config, [{ defId: 'recycler' }]));
    d.ok({ type: 'InsertCoins', amountMinor: 500 });
    expect(types(d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' }))).toEqual(['ComponentInstalled']);
    expect(value(d.s())).toEqual(r(500));
    expect(d.s().wallet.cash).toBe(7500);
  });

  it('保存失败：结清与装配一起不生效（同一事务）', () => {
    let fail = false;
    const start = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }]);
    const store = createStore({ initial: start, config, persist: () => (fail ? 'rejected' : 'committed'), assertInvariants: true });
    const send = (body: Omit<Command, 'meta'>) => store.dispatch({ ...body, meta: store.nextMeta()! } as Command);
    expect(send({ type: 'InsertCoins', amountMinor: 1000 } as never).ok).toBe(true);
    const before = store.getState();
    fail = true;
    expect(send({ type: 'UninstallComponent', slotId: 'slot_1' } as never)).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(store.getState()).toBe(before);
    expect(before.machine.credit!.value).toEqual(r(1000));
  });

  it('属性：任意投／退／押／装卸序列，钱包 + 水果机价值 + 已押分价值 ≡ 期初（精确有理数，不制造不吞掉）', () => {
    const op = fc.oneof(
      fc.record({ k: fc.constant('insert' as const), n: fc.integer({ min: 1, max: 400 }) }),
      fc.record({ k: fc.constant('withdraw' as const) }),
      fc.record({ k: fc.constant('spin' as const), n: fc.integer({ min: 1, max: 3 }) }),
      fc.record({ k: fc.constant('toggle' as const), n: fc.integer({ min: 0, max: 1 }) }),
    );
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), (ops) => {
        const start = withItems(newState(config), config, [{ defId: 'efficiency', upgrade: EFF2, slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }]);
        let s = start;
        let seq = s.lastCommandSeq;
        // 已押分价值：Σ 押分 × 当局每分成本（分数累加，用 BigInt 通分）。
        let spentNum = 0n;
        let spentDen = 1n;
        const run = (body: Omit<Command, 'meta'>): void => {
          seq += 1;
          const res = apply(s, { ...body, meta: { sessionId: s.sessionId, seq } } as Command, { config });
          if (res.ok) s = res.state;
          else seq -= 1;
        };
        for (const o of ops) {
          if (o.k === 'insert') run({ type: 'InsertCoins', amountMinor: o.n } as never);
          else if (o.k === 'withdraw') run({ type: 'WithdrawCoins' } as never);
          else if (o.k === 'toggle') {
            const slot = o.n === 0 ? 'slot_1' : 'slot_2';
            const id = o.n === 0 ? itemId(1) : itemId(2);
            run(s.machine.slots[slot] === null ? ({ type: 'InstallComponent', itemId: id, slotId: slot } as never) : ({ type: 'UninstallComponent', slotId: slot } as never));
          } else {
            run({ type: 'SetBet', symbolId: 'apple', amount: o.n } as never);
            const before = s.machine.pendingSpin;
            run({ type: 'StartSpin' } as never);
            const p = s.machine.pendingSpin;
            if (p !== null && p !== before) {
              const c = p.credit!;
              spentNum = spentNum * BigInt(c.rate.den) + BigInt(c.bet) * BigInt(c.rate.num) * spentDen;
              spentDen *= BigInt(c.rate.den);
              run({ type: 'CompleteSpin', spinId: p.spinId } as never);
            }
          }
        }
        const v = s.machine.credit!.value;
        // cash + v + spent = START，两边乘 v.den × spentDen 比较。
        const lhs = BigInt(s.wallet.cash) * BigInt(v.den) * spentDen + BigInt(v.num) * spentDen + spentNum * BigInt(v.den);
        expect(lhs).toBe(BigInt(start.wallet.cash) * BigInt(v.den) * spentDen);
        const bal = balanceAt(v, creditBalance(s, config)!.rate);
        expect(bal.residue.num < bal.residue.den).toBe(true);
      }),
      { numRuns: 120, seed: 120 },
    );
  });
});

describe('救济资格计入机台可退价值 [单元]', () => {
  it('钱包投空进水果机不能套领：机台可退 5 币、钱包 0 → 不需校准（未计入前会被判可领）', () => {
    const base = newState(config);
    const s0 = { ...base, orders: { ...base.orders, offered: [], byId: {} }, wallet: { ...base.wallet, cash: 500 }, ledgerOpeningCash: 500 };
    const d = driver(config, s0);
    d.ok({ type: 'InsertCoins', amountMinor: 500 });
    expect(d.s().wallet.cash).toBe(0);
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' });
    expect(value(d.s())).toEqual(r(500));
  });

  it('只看可退整分币：水果机 0.5 币＋钱包 0：补助 0.5 币、机台余额不动', () => {
    const base = newState(config);
    const s0: GameState = {
      ...base,
      orders: { ...base.orders, offered: [], byId: {} },
      wallet: { ...base.wallet, cash: 0 },
      ledgerOpeningCash: 0,
      machine: { ...base.machine, credit: { value: r(101, 2) } },
    };
    const d = driver(config, s0);
    const events = d.ok({ type: 'ClaimRecovery' });
    // 可退 floor(50.5) = 50；资产 0 + 50 < 100 → 补 50；水果机 50.5 不清算。
    expect(events[0]).toMatchObject({ type: 'RecoveryClaimed', liquidated: 0, grant: 50 });
    expect(d.s().wallet.cash).toBe(50);
    expect(value(d.s())).toEqual(r(101, 2));
  });
});
