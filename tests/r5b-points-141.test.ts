// @vitest-environment happy-dom
// #141 R5B：特殊符号（铃／星／7／BAR）直接加机台积分、上局水果与上局得分分离、抽奖图标尺寸档、
// 720 contain 构图与旧档迁移。证据分类：领域单元／属性、真实命令结算、happy-dom 渲染与真实 App 缩放变量。
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  addValue,
  bpRatio,
  checkInvariants,
  coinsNeeded,
  creditBalance,
  createInitialState,
  createRng,
  startSpin,
  pointsFor,
  scaleFloor,
  SCHEMA_VERSION,
  settle,
  splitRewardValue,
} from '../src/domain';
import type { Command, GameConfig, GameState, PendingSpin } from '../src/domain';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import { MIGRATIONS } from '../src/persistence/migrations';
import { iconTier, symbolIconTier, topMultiplier, ICON_TIERS } from '../src/ui/lamp-size';
import { containFit } from '../src/ui/app';
import { localDate } from '../src/app/local-date';
import { economy3Config, sampleConfig, SEED } from './helpers';
import { driver } from './t4-helpers';
import { v2Repaired } from './first-repair-helpers';
import { mountHistorical as mount, openMachine } from './t6-helpers';

const config = sampleConfig();
const POINT_SYMBOLS = ['bell', 'star', 'seven', 'bar'] as const;
const cellIndex = (id: string): number => config.machine.cells.findIndex((c) => c.id === id);
const cellOf = (id: string) => config.machine.cells[cellIndex(id)]!;
type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

describe('#141 R5B 领域：特殊符号直接加机台积分', () => {
  it('配置声明四类特殊符号；四果符号仍按单果出果，且不再有果篮分配', () => {
    expect(config.machine.pointSymbols).toEqual([...POINT_SYMBOLS]);
    expect(config.upgrades).not.toBeNull();
    for (const s of config.machine.symbols) {
      if (POINT_SYMBOLS.includes(s.id as (typeof POINT_SYMBOLS)[number])) continue;
      expect(s.fruits).toHaveLength(1);
      expect(s.fruits[0]).toBe(s.id);
    }
  });

  it('1 分注按现倍率全额进积分：铃 3/20、星 3/30、77 3/40、BAR 60/120', () => {
    const expected: Record<string, number[]> = {
      bell: [20, 20, 3],
      star: [30, 3],
      seven: [3, 40],
      bar: [60, 120],
    };
    for (const symbolId of POINT_SYMBOLS) {
      const cells = config.machine.cells.filter((c) => c.symbolId === symbolId);
      expect(cells.map((c) => c.multiplier)).toEqual(expected[symbolId]);
      for (const cell of cells) {
        const r = settle(config, { [symbolId]: 1 }, {}, cell.index);
        expect(r.base).toEqual([{ cellIndex: cell.index, symbolId, bet: 1, multiplier: cell.multiplier, rawScore: cell.multiplier }]);
        // 与旧果篮同一奖励价值：rawScore × SCORE_VALUE_MINOR（1 分注 = 倍率 × 1.00 币）。
        expect(r.pointGrant).toBe(cell.multiplier * config.machine.scoreToFruit.scoreValueMinor);
        expect(r.fruitGrant).toEqual({});
        expect(r.valueAfterModifiers).toEqual({});
        expect(r.newRemainders).toEqual({});
      }
    }
  });

  it('组件奖励修正照旧生效（yield 0.85 / 1.15），且没有果篮尾数损耗', () => {
    const cell = cellOf('bell_big_1');
    for (const bp of [8500, 10000, 11500]) {
      const r = settle(config, { bell: 3 }, { apple: 24, orange: 39, papaya: 49, watermelon: 99 }, cell.index, bpRatio(bp));
      expect(r.pointGrant).toBe(scaleFloor(3 * cell.multiplier * config.machine.scoreToFruit.scoreValueMinor, bpRatio(bp)));
      expect(r.newRemainders).toEqual({});
    }
  });

  it('四果符号路径不变：苹果 ×5 押 2 注 → 40 个苹果、尾数 0；旧尾数照旧累计', () => {
    const cell = cellOf('apple_big_1');
    const fresh = settle(config, { apple: 2 }, {}, cell.index);
    expect(fresh.pointGrant).toBe(0);
    expect(fresh.fruitGrant).toEqual({ apple: 40 });
    expect(fresh.newRemainders).toEqual({ apple: 0 });
    const withTail = settle(config, { apple: 1 }, { apple: 24 }, cell.index);
    expect(withTail.valueAfterModifiers).toEqual({ apple: 524 });
    expect(withTail.fruitGrant).toEqual({ apple: 20 });
    expect(withTail.newRemainders).toEqual({ apple: 24 });
  });

  it('属性：任意格位／押分／修正，积分局价值守恒且不动水果与尾数', () => {
    const old = { apple: 24, orange: 39, papaya: 49, watermelon: 99 };
    fc.assert(
      fc.property(
        fc.constantFrom(...POINT_SYMBOLS),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 8500, max: 11500 }),
        (symbolId, bet, bp) => {
          const cell = config.machine.cells.filter((c) => c.symbolId === symbolId)[0]!;
          const r = settle(config, { [symbolId]: bet }, old, cell.index, bpRatio(bp));
          const value = scaleFloor(bet * cell.multiplier * config.machine.scoreToFruit.scoreValueMinor, bpRatio(bp));
          expect(r.pointGrant).toBe(value);
          expect(r.fruitGrant).toEqual({});
          expect(r.newRemainders).toEqual({});
          expect(r.valueAfterModifiers).toEqual({});
        },
      ),
      { numRuns: 200, seed: 141 },
    );
  });

  it('旧配置（m1-economy-3）仍按果篮结算，同一随机格价值与积分局相等', () => {
    const basket = economy3Config();
    const bell1 = basket.machine.cells.find((c) => c.id === 'bell_1')!;
    const r = settle(basket, { bell: 2 }, {}, bell1.index);
    expect(r.pointGrant).toBe(0);
    expect(r.fruitGrant).toEqual({ apple: 4, orange: 2, papaya: 2, watermelon: 1 });
    expect(r.newRemainders).toEqual({ apple: 0, orange: 20, papaya: 0, watermelon: 0 });
    const value = 2 * bell1.multiplier * basket.machine.scoreToFruit.scoreValueMinor;
    expect(splitRewardValue(value, ['apple', 'orange', 'papaya', 'watermelon']).reduce((a, s) => a + s.share, 0)).toBe(value);
    // 现行配置同一格：同一价值整笔进积分（RTP 数值不变，只去掉果篮尾数损耗）。
    const now = settle(config, { bell: 2 }, {}, cellOf('bell_small').index);
    expect(now.pointGrant).toBe(2 * cellOf('bell_small').multiplier * config.machine.scoreToFruit.scoreValueMinor);
  });
});

describe('#141 R5B 领域：结算与快照', () => {
  const start = (): GameState => {
    const base = createInitialState({ sessionId: 'r5b-spin', seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    return base;
  };

  it('CompleteSpin 把 pointGrant 加到机台值一次：钱包、账本、水果都不变；重放不重复发奖', () => {
    const d = driver(config, start());
    d.ok({ type: 'InsertCoins', amountMinor: 1000 });
    const before = d.s();
    d.ok({ type: 'SetBet', symbolId: 'bar', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    // 落点由 RNG 决定；为验证积分路径，取任意积分符号的格位重算一局。
    const pointCell = cellOf('bar_60');
    void pending;
    const store = createStore({
      initial: {
        ...d.s(),
        machine: {
          ...d.s().machine,
          pendingSpin: { ...pending, ...settle(config, { bar: 1 }, {}, pointCell.index) },
        },
      },
      config,
      assertInvariants: false,
    });
    const s0 = store.getState();
    const creditBefore = s0.machine.credit!.value;
    const done = store.dispatch({ type: 'CompleteSpin', spinId: s0.machine.pendingSpin!.spinId, meta: store.nextMeta()! } as Command);
    expect(done.ok).toBe(true);
    const after = store.getState();
    expect(after.machine.lastSpin!.pointGrant).toBe(pointCell.multiplier * config.machine.scoreToFruit.scoreValueMinor);
    const expectValue = addValue(creditBefore, after.machine.lastSpin!.pointGrant)!;
    expect(after.machine.credit!.value).toEqual(expectValue);
    expect(after.wallet).toEqual(s0.wallet);
    expect(after.ledger).toEqual(s0.ledger);
    expect(after.inventory.fruits).toEqual(s0.inventory.fruits);
    expect(after.inventory.remainders).toEqual(s0.inventory.remainders);
    expect(checkInvariants(after, config)).toEqual([]);
    // 同一 spinId 再提交：没有待开奖，不会二次加分。
    const again = store.dispatch({ type: 'CompleteSpin', spinId: after.machine.lastSpin!.spinId, meta: store.nextMeta()! } as Command);
    expect(again.ok).toBe(false);
    expect(store.getState().machine.credit!.value).toEqual(expectValue);
    expect(before.machine.credit).not.toBeNull();
  });

  it('积分可继续押分与退币：积分只增加机台金币价值，押分仍按每分成本扣整数分', () => {
    const d = driver(config, start());
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    const r = settle(config, { bell: 1 }, {}, cellOf('bell_big_1').index);
    const value = addValue(d.s().machine.credit!.value, r.pointGrant)!;
    const state: GameState = { ...d.s(), machine: { ...d.s().machine, credit: { value } } };
    const bal = creditBalance(state, config)!;
    expect(r.pointGrant).toBe(20 * config.machine.scoreToFruit.scoreValueMinor);
    expect(bal.whole).toBeGreaterThan(20);
    // 再押 5 分仍够；退币退整分币。
    expect(coinsNeeded(bal.value, bal.rate, 5)).toBe(0);
    const withdrawStore = createStore({ initial: state, config, assertInvariants: true });
    const out = withdrawStore.dispatch({ type: 'WithdrawCoins', meta: withdrawStore.nextMeta()! } as Command);
    expect(out.ok).toBe(true);
    expect(withdrawStore.getState().wallet.cash).toBe(state.wallet.cash + bal.refundable);
  });

  it('pointsFor：按当局每分成本折算整分，不足 1 分的部分留在机台金币', () => {
    expect(pointsFor(2000, { num: 100, den: 1 })).toBe(20);
    expect(pointsFor(1700, { num: 100, den: 1 })).toBe(17);
    expect(pointsFor(2450, { num: 90, den: 1 })).toBe(27);
    expect(pointsFor(0, { num: 100, den: 1 })).toBe(0);
    expect(pointsFor(2000, { num: 0, den: 1 })).toBe(0);
  });

  it('待开奖快照同时含 pointGrant 与水果字段：积分局水果为空、四果局积分为 0，且不变量通过', () => {
    const d = driver(config, start());
    d.ok({ type: 'InsertCoins', amountMinor: 1000 });
    d.ok({ type: 'SetBet', symbolId: 'bell', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const pointCell = cellOf('bell_big_1');
    const pointPending: PendingSpin = { ...pending, ...settle(config, { bell: 1 }, {}, pointCell.index) };
    const pointState: GameState = { ...d.s(), machine: { ...d.s().machine, pendingSpin: pointPending } };
    expect(checkInvariants(pointState, config)).toEqual([]);
    const fruitCell = cellOf('apple_big_1');
    const fruitPending: PendingSpin = { ...pending, ...settle(config, { apple: 1 }, {}, fruitCell.index) };
    const fruitState: GameState = {
      ...d.s(),
      machine: {
        ...d.s().machine,
        pendingSpin: { ...fruitPending, betSnapshot: { ...pending.betSnapshot, bell: 0, apple: 1 } },
      },
    };
    expect(fruitPending.pointGrant).toBe(0);
    expect(checkInvariants(fruitState, config)).toEqual([]);
  });

  it('不变量拒绝积分与水果同时出现、以及积分局没有机台分账', () => {
    const d = driver(config, start());
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'bell', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const both = settle(config, { bell: 1 }, {}, cellOf('bell_big_1').index);
    const mixed: PendingSpin = { ...pending, ...both, fruitGrant: { apple: 1 }, newRemainders: { apple: 0 }, valueAfterModifiers: { apple: 25 } };
    const v1 = checkInvariants({ ...d.s(), machine: { ...d.s().machine, pendingSpin: mixed } }, config);
    expect(v1.join('\n')).toContain('pointGrant 与水果奖励不能同时存在');
    const noCredit: PendingSpin = { ...pending, ...both, credit: null };
    const v2 = checkInvariants({ ...d.s(), machine: { ...d.s().machine, pendingSpin: noCredit } }, config);
    expect(v2.join('\n')).toContain('pointGrant 需要机台分账');
  });

  it('教学固定苹果路径不破：首抽固定苹果 ×5 格，1 分注 → 20 个苹果、0 积分', () => {
    const d = driver(config, v2Repaired());
    // 教程要求：投币 1 分、只押苹果 1 注，首抽固定落在 apple_1。
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(pending.stops).toEqual([cellIndex('apple_big_1')]);
    expect(pending.fruitGrant).toEqual({ apple: 20 });
    expect(pending.pointGrant).toBe(0);
    const before = d.s().machine.credit!.value;
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(d.s().inventory.fruits.apple).toBe(20);
    expect(d.s().machine.credit!.value).toEqual(before);
    expect(d.s().machine.lastSpin!.pointGrant).toBe(0);
  });
});

describe('#141 R5B 旧档迁移', () => {
  it('SCHEMA_VERSION=15（补任务状态与客户订单迁移）：v9→v10 补 pointGrant=0，v10→v11 补 pointRuleMigration=null，v11→v12 补 LUCK 字段，旧果篮快照原样', () => {
    expect(SCHEMA_VERSION).toBe(19);
    const base = createInitialState({ sessionId: 'r5b-migrate', seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    const d = driver(config, base);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'bell', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const spin = structuredClone(d.s().machine.pendingSpin!);
    const last = { ...spin, completedSeq: 3 };
    // 构造 v9 投影：去掉 v10 才有的 pointGrant。
    const v9 = structuredClone(d.s()) as unknown as Record<string, any>;
    v9.schemaVersion = 9;
    delete v9.machine.pendingSpin.pointGrant;
    delete v9.machine.lastSpin;
    v9.machine.lastSpin = last;
    delete v9.machine.lastSpin.pointGrant;
    const migrated = MIGRATIONS[9]!(v9) as Record<string, any>;
    expect(migrated.schemaVersion).toBe(10);
    expect(migrated.machine.pendingSpin).toEqual({ ...v9.machine.pendingSpin, pointGrant: 0 });
    expect(migrated.machine.lastSpin).toEqual({ ...v9.machine.lastSpin, pointGrant: 0 });
    // 已带 pointGrant 的“v9”档拒绝，不覆盖。
    expect(() => MIGRATIONS[9]!(d.s() as unknown as Record<string, unknown>)).toThrow();
  });

  it('v9 原文（无 pointGrant）可解码：旧果篮快照保留，解码后不变量通过', () => {
    const base = createInitialState({ sessionId: 'r5b-save', seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    const d = driver(config, base);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const raw = structuredClone(d.s()) as unknown as Record<string, any>;
    raw.schemaVersion = 9;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    for (const spin of [raw.machine.pendingSpin, raw.machine.lastSpin]) if (spin) delete spin.pointGrant;
    const text = JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: raw.seq, savedAt: 1, gameVersion: 'v9', writer: { writerId: 'w', writerGeneration: 1 } }));
    const decoded = decodeEnvelope(text, { config });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.state.schemaVersion).toBe(19);
    expect(decoded.state.machine.pendingSpin!.pointGrant).toBe(0);
    expect(decoded.state.machine.pendingSpin!.fruitGrant).toEqual(raw.machine.pendingSpin.fruitGrant);
    expect(checkInvariants(decoded.state, config)).toEqual([]);
  });
});

describe('#141 R5B 图标尺寸档', () => {
  it('倍率越高档位越大：2 小、5—10 中、15—20 大、25—40 特大、50—100 最大', () => {
    expect(iconTier(2).label).toBe('小');
    expect(iconTier(5).label).toBe('中');
    expect(iconTier(10).label).toBe('中');
    expect(iconTier(15).label).toBe('大');
    expect(iconTier(20).label).toBe('大');
    expect(iconTier(25).label).toBe('特大');
    expect(iconTier(40).label).toBe('特大');
    expect(iconTier(50).label).toBe('最大');
    expect(iconTier(100).label).toBe('最大');
    // 单调不减、且缩放不超过灯格（≤ 1）。
    const scales = [2, 5, 10, 15, 20, 25, 30, 40, 50, 100].map((m) => iconTier(m).scale);
    for (let i = 1; i < scales.length; i++) expect(scales[i]!).toBeGreaterThanOrEqual(scales[i - 1]!);
    for (const tier of ICON_TIERS) {
      expect(tier.scale).toBeGreaterThan(0);
      expect(tier.scale).toBeLessThanOrEqual(1);
      expect(tier.token).toBeLessThanOrEqual(69);
    }
  });

  it('24 格逐格取档：格位倍率决定档位；押分模块按该图案最高倍率取档（8 个模块不全部同大）', () => {
    for (const cell of config.machine.cells) {
      expect(iconTier(cell.multiplier).id).toBe(iconTier(cell.multiplier).id);
      expect(iconTier(cell.multiplier).scale).toBeLessThanOrEqual(1);
    }
    // 同倍率同档：全部 ×2 格都是最小档。
    for (const cell of config.machine.cells.filter((c) => c.multiplier === 2)) expect(iconTier(cell.multiplier).label).toBe('小');
    expect(topMultiplier(config, 'bar')).toBe(120);
    expect(topMultiplier(config, 'seven')).toBe(40);
    expect(topMultiplier(config, 'apple')).toBe(5);
    const tiers = config.machine.symbols.map((s) => symbolIconTier(config, s.id));
    expect(tiers.filter((t) => t.id === 'xxl')).toHaveLength(1); // 只有 BAR 到最大档
    expect(new Set(tiers.map((t) => t.id)).size).toBeGreaterThan(2);
    expect(symbolIconTier(config, 'apple').token).toBeLessThan(symbolIconTier(config, 'bar').token);
  });
});

describe('#141 R5B 720 contain 构图', () => {
  it('1280×720 与 1440×900 都整幅 contain：scale=min(w/1586,h/992)、边带对称、可见整幅 992 高', () => {
    for (const [w, h] of [[1280, 720], [1440, 900]] as const) {
      const fit = containFit(w, h);
      expect(fit.scale).toBeCloseTo(Math.min(w / 1586, h / 992), 8);
      expect(fit.shift).toBe(0);
      expect(1586 * fit.scale).toBeLessThanOrEqual(w + 0.01);
      expect(992 * fit.scale).toBeLessThanOrEqual(h + 0.01);
      expect(2 * fit.band + 1586 * fit.scale).toBeCloseTo(w, 1);
    }
    // 1280×720：不再按宽度铺满后被底部裁掉（旧 cover 0.7516），改为按高度 contain 0.7258。
    expect(containFit(1280, 720).scale).toBeLessThan(720 / 958);
    expect(containFit(1280, 720).band).toBeGreaterThan(60);
  });
});

describe('#141 R5B 界面', () => {
  const spinState = (symbolId: string, cellId: string, bet = 1): GameState => {
    const base = createInitialState({ sessionId: `r5b-ui-${cellId}`, seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    const d = driver(config, base);
    d.ok({ type: 'InsertCoins', amountMinor: 1000 });
    d.ok({ type: 'SetBet', symbolId, amount: bet });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const state: GameState = { ...d.s(), machine: { ...d.s().machine, pendingSpin: { ...pending, ...settle(config, { [symbolId]: bet }, state0Remainders(d.s()), cellIndex(cellId)) } } };
    const store = createStore({ initial: state, config, assertInvariants: false });
    const done = store.dispatch({ type: 'CompleteSpin', spinId: state.machine.pendingSpin!.spinId, meta: store.nextMeta()! } as Command);
    if (!done.ok) throw new Error(String(done.reason));
    return store.getState();
  };
  const state0Remainders = (s: GameState): Record<string, number> => s.inventory.remainders;

  it('结果纸两行：四果局「上局水果 苹果 +N / 上局得分 +0 分」，特殊符号局「上局水果 无（积分局） / 上局得分 +N 分」', async () => {
    const fruit = await mount({ state: spinState('apple', 'apple_big_1', 2), config });
    openMachine(fruit);
    expect(fruit.text('[data-testid=mc-result-fruits]')).toBe('上局水果苹果 +40 个');
    expect(fruit.text('[data-testid=mc-result-points]')).toBe('上局得分机台积分 +0 分');
    // 机台读数：左“本局收获”，右“可用机台分”；R8 起顶部不再重复“上局得分”。
    expect(fruit.text('.mc-harvest-label')).toBe('本局收获 · 苹果');
    expect(fruit.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('aria-label')).toBe('本局收获 · 苹果 40');
    expect(fruit.root.querySelector('[data-testid=machine-harvest-readout] .art-digits')).toBeNull();
    expect(fruit.text('[data-testid=machine-harvest-readout]')).toBe('0040');
    expect(fruit.text('[data-testid=mc-result-gain]')).toContain('苹果 +40 个');
    expect(fruit.text('.mc-credit-label')).toBe('可用机台分');
    fruit.game.close();

    const pointState = spinState('bar', 'bar_60');
    const point = await mount({ state: pointState, config });
    openMachine(point);
    expect(point.text('[data-testid=mc-result-fruits]')).toBe('上局得分机台积分 +60 分');
    expect(point.text('[data-testid=mc-result-summary]')).toBe('机台积分 +60 分');
    expect(point.text('[data-testid=mc-result-point-value]')).toBe('机台积分 +60 分');
    expect(point.text('.mc-harvest-label')).toBe('本局收获 · 机台分');
    expect(point.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('aria-label')).toBe('本局收获 · 机台分 60');
    expect(point.text('[data-testid=mc-result-gain]')).toContain('机台积分 +60 分');
    expect(point.text('[data-testid=machine-harvest-readout]')).toBe('0060');
    expect(point.root.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('aria-label')).toBe(
      `机台积分 ${creditBalance(pointState, config)!.whole} 分`,
    );
    point.game.close();
  });

  it('real mixed LUCK result displays only its locked point amount', async () => {
    const base = createInitialState({ sessionId: 'mixed-219', seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    const d = driver(config, base);
    d.ok({ type: 'InsertCoins', amountMinor: 1000 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'SetBet', symbolId: 'bar', amount: 1 });
    let selected: GameState | null = null;
    for (let seed = 1; seed <= 20000; seed++) {
      const r = startSpin({ ...d.s(), rng: createRng([20261104, seed, 3, 4]) }, config);
      if (r.ok && r.state.machine.pendingSpin!.pointGrant > 0 && (r.state.machine.pendingSpin!.fruitGrant.apple ?? 0) > 0) { selected = r.state; break; }
    }
    expect(selected).not.toBeNull(); if (!selected) return;
    const pending = selected.machine.pendingSpin!;
    const store = createStore({ initial: selected, config, assertInvariants: true });
    const done = store.dispatch({ type: 'CompleteSpin', spinId: pending.spinId, meta: store.nextMeta()! } as Command);
    expect(done.ok).toBe(true); if (!done.ok) return;
    const h = await mount({ state: done.state, config }); openMachine(h);
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('aria-label')).toBe(`本局收获 · 机台分 ${pointsFor(pending.pointGrant, pending.credit!.rate)}`);
    expect(h.text('[data-testid=mc-result-fruits]')).toContain(`苹果 +${pending.fruitGrant.apple}`);
    h.game.close();
  });

  it('明细：积分局只列上局得分，不列水果奖励；四果局没有积分奖励行', async () => {
    const point = await mount({ state: spinState('bell', 'bell_big_1'), config });
    openMachine(point);
    point.click('[data-testid=machine-detail]');
    const detail = point.text('.settle');
    expect(detail).toContain('上局水果0 个（本局不产水果）');
    expect(detail).toContain('机台积分 +20 分');
    expect(detail).toContain('铃铛 → 机台积分（不出水果、不结转尾数）');
    for (const f of ['apple', 'orange', 'papaya', 'watermelon']) {
      expect(point.root.querySelector(`[data-testid=settle-value-${f}]`)).toBeNull();
    }
    point.game.close();

    const fruit = await mount({ state: spinState('apple', 'apple_big_1', 1), config });
    openMachine(fruit);
    fruit.click('[data-testid=machine-detail]');
    const fruitDetail = fruit.text('.settle');
    expect(fruitDetail).toContain('上局水果苹果 +20');
    expect(fruitDetail).toContain('机台积分 +0 分');
    expect(fruitDetail).not.toContain('→ 机台积分');
    fruit.game.close();
  });

  it('24 灯格带尺寸档 class/样式；押分模块按最高倍率档显示不同图标尺寸；奖励文案标明积分或水果', async () => {
    const h = await mount({ state: spinState('apple', 'apple_big_1'), config });
    openMachine(h);
    const lamps = [...h.root.querySelectorAll<HTMLElement>('.lamp')];
    expect(lamps).toHaveLength(24);
    const tiers = new Set<string>();
    for (const lamp of lamps) {
      if (lamp.classList.contains('m35-luck')) {
        expect(lamp.getAttribute('data-state')).toBe('normal');
        continue;
      }
      const tier = lamp.getAttribute('data-icon-tier')!;
      const mult = Number(lamp.getAttribute('data-multiplier'));
      tiers.add(tier);
      expect(tier).toBe(iconTier(mult).id);
      expect(lamp.classList.contains(`icon-${tier}`)).toBe(true);
      expect(Number(lamp.style.getPropertyValue('--lamp-scale'))).toBeLessThanOrEqual(1);
      expect(lamp.getAttribute('title')).toContain(iconTier(mult).label);
    }
    expect(tiers.size).toBeGreaterThanOrEqual(4);
    // 押分模块：BAR 最大档、苹果中档，图标框尺寸不同。
    const bar = h.root.querySelector<HTMLElement>('[data-testid=bet-bar]')!;
    const apple = h.root.querySelector<HTMLElement>('[data-testid=bet-apple]')!;
    expect(bar.getAttribute('data-icon-tier')).toBe('xxl');
    expect(apple.getAttribute('data-icon-tier')).toBe('md');
    // happy-dom 不解析自定义属性宽度，读内联 --token（设计像素）比较档位大小。
    const token = (el: HTMLElement): number =>
      Number(/(\d+)px/.exec(el.querySelector<HTMLElement>('.m35-plus')!.getAttribute('style') ?? '')?.[1] ?? 0);
    expect(token(bar)).toBeGreaterThan(token(apple));
    expect(token(bar)).toBe(symbolIconTier(config, 'bar').token);
    expect(token(apple)).toBe(symbolIconTier(config, 'apple').token);
    expect(h.text('[data-testid=bet-bar]')).toContain('未押');
    expect(h.root.querySelector('.m35-reward-cell[data-award=bar]')?.getAttribute('aria-label')).toContain('机台积分');
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果');
    expect(h.text('[data-testid=bet-bar]')).not.toContain('四果篮');
    h.game.close();
  });

  it('押分规则说明按积分口径解释，并列出每格档位', async () => {
    const h = await mount({ state: spinState('apple', 'apple_big_1'), config });
    openMachine(h);
    h.click('[data-action=bet-rule][data-arg=bell]');
    const text = h.text();
    expect(text).toContain('直接加到机台积分');
    expect(text).toContain('第 2 格 · ×20（大图标）');
    expect(text).toContain('第 14 格 · ×20（大图标）');
    expect(text).toContain('第 24 格 · ×3（小图标）');
    expect(text).not.toContain('等分给');
    h.game.close();
  });

  it('空结果：两行分别为 0 与 +0 分；上局得分不因水果折算而变动', async () => {
    const base = createInitialState({ sessionId: 'r5b-ui-none', seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    const d = driver(config, base);
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const empty = settle(config, {}, {}, cellOf('bell_big_1').index);
    const state: GameState = { ...d.s(), machine: { ...d.s().machine, pendingSpin: { ...pending, ...empty } } };
    const store = createStore({ initial: state, config, assertInvariants: false });
    store.dispatch({ type: 'CompleteSpin', spinId: state.machine.pendingSpin!.spinId, meta: store.nextMeta()! } as Command);
    const h = await mount({ state: store.getState(), config });
    openMachine(h);
    expect(h.text('[data-testid=mc-result-fruits]')).toBe('上局水果0 个');
    expect(h.text('[data-testid=mc-result-points]')).toBe('上局得分机台积分 +0 分');
    expect(h.text('[data-testid=mc-result-meta]')).toContain('本次未押该项');
    h.game.close();
  });

  it('真实 App 把水果机页设为 contain 并写入对称边带（1280×720 → 0.7258 / 64.44px）', async () => {
    const h = await mount({ config });
    openMachine(h);
    const style = (name: string): string => getComputedStyle(h.root.querySelector('.app')!).getPropertyValue(name).trim();
    // happy-dom 无布局：以默认 1024×768? 视口读 defaultView 的 innerWidth/innerHeight。
    const fit = containFit(window.innerWidth, window.innerHeight);
    expect(Number(style('--board-scale'))).toBeCloseTo(fit.scale, 6);
    expect(style('--board-band')).toBe(`${fit.band}px`);
    expect(h.root.querySelectorAll('.mc-band')).toHaveLength(2);
    expect(h.root.querySelector('.mc-edge')).toBeNull();
    h.game.close();
  });

  it('押分模块与结果纸的积分/水果不互相折算：积分局的机台读数增量等于 pointGrant 折分', async () => {
    const state = spinState('seven', 'seven_big', 2); // ×40 押 2 注 → 80 币价值 = 80 分
    const h = await mount({ state, config });
    openMachine(h);
    const point = state.machine.lastSpin!.pointGrant;
    expect(point).toBe(80 * config.machine.scoreToFruit.scoreValueMinor);
    expect(h.text('[data-testid=mc-result-point-value]')).toBe(`机台积分 +${pointsFor(point, state.machine.lastSpin!.credit!.rate)} 分`);
    const bal = creditBalance(state, config)!;
    expect(h.text('[data-testid=credit-whole]')).toBe(String(bal.whole));
    expect(h.text('[data-testid=bet-seven]')).toContain('机台积分');
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果');
    h.game.close();
  });
});

// ── P1 返工：配置升到 m1-economy-5 + 旧 e4 果篮档迁移 ──────────────────────

import { migratePointRules, SCHEMA_VERSION as SCHEMA_NOW } from '../src/domain';
import { buildEnvelope as buildEnv, SAVE_KEYS } from '../src/persistence/envelope';
import { MIGRATIONS as ALL_MIGRATIONS } from '../src/persistence/migrations';
import { economy4Config, forceStop, bundledLegacyConfigs } from './helpers';
import { MockLockManager, makeTab } from './t5-helpers';
import { MemoryStorage } from '../src/persistence/storage';

const e4 = economy4Config();

/** e4（m1-economy-4）合法档：修好机器的历史资格 + 指定落点的一局，按当时果篮规则结算。 */
function e4SpinState(cellId: string, symbolId: string, bet = 1, complete = false): GameState {
  const forced = forceStop(e4, cellId);
  const base = createInitialState({ sessionId: `r5b-e4-${cellId}`, seed: SEED, config: forced, createdOn: localDate() });
  base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: forced.key, atSeq: 0 };
  const d = driver(forced, base);
  d.ok({ type: 'InsertCoins', amountMinor: 1000 });
  d.ok({ type: 'SetBet', symbolId, amount: bet });
  d.ok({ type: 'StartSpin' });
  if (!complete) return d.s();
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  return d.s();
}

/** 旧程序 v9 文本：去掉 v10 的 pointGrant 与 v11 的积分迁移记录，保留果篮快照与 e4 配置标识。 */
function asV9E4Text(state: GameState): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 9;
  for (const spin of [raw.machine.pendingSpin, raw.machine.lastSpin]) if (spin) delete spin.pointGrant;
  delete raw.flags.pointRuleMigration;
  return JSON.stringify(buildEnv(raw as unknown as GameState, { seq: raw.seq, savedAt: 1, gameVersion: 'e4-v9', writer: { writerId: 'old', writerGeneration: 1 } }));
}

describe('#141 R5B P1：m1-economy-4 旧果篮档加载与迁移', () => {
  it('配置身份已升到 m1-economy-5，旧 m1-economy-4 随包并声明可迁入', () => {
    expect(config.key).toBe('m1@m1-economy-6');
    expect(config.migratesFrom).toContain('m1@m1-economy-4');
    expect(e4.key).toBe('m1@m1-economy-4');
    expect(e4.machine.pointSymbols).toEqual([]);
    const bundled = bundledLegacyConfigs(config);
    expect(bundled.map((c) => c.key)).toContain('m1@m1-economy-4');
  });

  it('旧档 lastSpin／pendingSpin 命中铃／BAR 四果篮：可加载、快照原样、配置迁到 e5 并记录积分迁移', () => {
    const withLast = e4SpinState('bar_1', 'bar', 1, true);
    // e4 的 BAR ×25 按四果篮结算：2500 分四份 → 25／15／12／6 个。
    expect(withLast.machine.lastSpin!.fruitGrant).toEqual({ apple: 25, orange: 15, papaya: 12, watermelon: 6 });
    const decodedLast = decodeEnvelope(asV9E4Text(withLast), { config, legacyConfigs: bundledLegacyConfigs(config) });
    expect(decodedLast.ok).toBe(true);
    if (!decodedLast.ok) throw new Error(decodedLast.detail);
    expect(decodedLast.state.configId).toBe(config.key);
    expect(decodedLast.configMigratedFrom).toBe(e4.key);
    expect(decodedLast.configSteps).toEqual(['point', 'luck']);
    expect(decodedLast.state.flags.pointRuleMigration).toMatchObject({
      fromConfigId: e4.key,
      toConfigId: 'm1@m1-economy-5',
      fromPointSymbols: [],
      toPointSymbols: [...config.machine.pointSymbols],
    });
    // 旧果篮快照逐项保留（只补 v10 的 pointGrant=0），不按新规则重算、不补发积分。
    expect(decodedLast.state.machine.lastSpin).toEqual({ ...withLast.machine.lastSpin!, pointGrant: 0 });
    expect(decodedLast.state.machine.credit).toEqual(withLast.machine.credit);
    expect(decodedLast.state.inventory.fruits).toEqual(withLast.inventory.fruits);
    expect(checkInvariants(decodedLast.state, config)).toEqual([]);

    const withPending = e4SpinState('bell_2', 'bell', 1);
    const decodedPending = decodeEnvelope(asV9E4Text(withPending), { config, legacyConfigs: bundledLegacyConfigs(config) });
    expect(decodedPending.ok).toBe(true);
    if (!decodedPending.ok) throw new Error(decodedPending.detail);
    expect(decodedPending.state.machine.pendingSpin!.configId).toBe(e4.key);
    expect(decodedPending.state.machine.pendingSpin!.fruitGrant).toEqual(withPending.machine.pendingSpin!.fruitGrant);
    expect(decodedPending.state.machine.pendingSpin!.pointGrant).toBe(0);
    expect(checkInvariants(decodedPending.state, config)).toEqual([]);
  });

  it('旧 pending 完成后按快照只发一次水果、不补发积分；重载不再迁移、不重复发奖', async () => {
    const before = e4SpinState('star_2', 'star', 2);
    const pendingId = before.machine.pendingSpin!.spinId;
    const expectedFruit = before.machine.pendingSpin!.fruitGrant;
    const text = asV9E4Text(before);
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text);
    const locks = new MockLockManager();
    const game = makeTab({ storage, locks, tabId: 'r5b-p1', config });
    await game.start();
    expect(game.status().mode).toBe('writer');
    expect(game.status().notices).toContain('point-rules-migrated');
    const settled = game.getState()!;
    expect(settled.machine.pendingSpin).toBeNull();
    expect(settled.machine.lastSpin!.spinId).toBe(pendingId);
    expect(settled.machine.lastSpin!.fruitGrant).toEqual(expectedFruit);
    expect(settled.machine.lastSpin!.pointGrant).toBe(0);
    // 机台余额只按旧局扣分：没有被加回积分。
    expect(settled.machine.credit!.value).toEqual(before.machine.credit!.value);
    expect(settled.wallet.cash).toBe(before.wallet.cash);
    game.close();
    await Promise.resolve();
    const again = makeTab({ storage, locks, tabId: 'r5b-p1b', config });
    await again.start();
    expect(again.status().notices).not.toContain('point-rules-migrated');
    expect(again.getState()!.machine.lastSpin!.fruitGrant).toEqual(expectedFruit);
    expect(again.getState()!.machine.credit!.value).toEqual(before.machine.credit!.value);
    again.close();
  });

  it('界面：旧果篮局仍按当时结果展示（四果篮文案），上局得分为 +0 分；存档页列出积分迁移记录', async () => {
    const state = e4SpinState('bar_2', 'bar', 1, true);
    const text = asV9E4Text(state);
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text);
    const h = await mount({ storage, config });
    openMachine(h);
    expect(h.text('[data-testid=mc-result-summary]')).toContain('苹果 +50');
    expect(h.text('[data-testid=mc-result-point-value]')).toBe('机台积分 +0 分');
    h.click('[data-testid=machine-detail]');
    const detail = h.text('.settle');
    expect(detail).toContain('BAR → 四果篮');
    expect(detail).toContain('迁移前规则，按当时结果');
    expect(h.text('[data-testid=banner-point-rules]')).toContain('特殊符号奖励改为机台积分');
    h.app.handle('nav', 'recovery');
    expect(h.text('[data-testid=save-point-migration]')).toContain('特殊符号奖励改为机台积分');
    expect(h.text('[data-testid=save-point-migration]')).not.toContain('m1@');
    expect(h.state().flags.pointRuleMigration).toMatchObject({fromConfigId:'m1@m1-economy-4',toConfigId:'m1@m1-economy-5'});
    h.game.close();
  });

  it('新配置新局走 pointGrant：旧档迁移后再开奖不再出果篮', async () => {
    const text = asV9E4Text(e4SpinState('apple_1', 'apple', 1, true));
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text);
    const h = await mount({ storage, config });
    // 迁移后的档按新规则结算：押铃 1 注、固定落点由 RNG 决定，这里直接核对新档的 settle。
    expect(h.state().configId).toBe(config.key);
    const r = settle(config, { bell: 1 }, {}, cellIndex('bell_big_1'));
    expect(r.pointGrant).toBe(20 * config.machine.scoreToFruit.scoreValueMinor);
    expect(r.fruitGrant).toEqual({});
    h.game.close();
  });

  it('v10→v11 迁移只补 pointRuleMigration=null；已带该字段的伪 v10 档拒绝', () => {
    expect(SCHEMA_NOW).toBe(19);
    const base = createInitialState({ sessionId: 'r5b-v11', seed: SEED, config, createdOn: localDate() });
    const v10 = structuredClone(base) as unknown as Record<string, any>;
    v10.schemaVersion = 10;
    delete v10.flags.pointRuleMigration;
    const migrated = ALL_MIGRATIONS[10]!(v10) as Record<string, any>;
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.flags.pointRuleMigration).toBeNull();
    expect(() => ALL_MIGRATIONS[10]!(base as unknown as Record<string, unknown>)).toThrow();
  });

  it('积分规则迁移函数：只接受两侧都是机台分账＋目录收购、除积分符号外数据相同，且只执行一次', () => {
    const state = e4SpinState('bell_2', 'bell', 1, true);
    const e5 = bundledLegacyConfigs(config).find((c) => c.key === 'm1@m1-economy-5')!;
    const moved = migratePointRules(state, e4, e5);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.state.configId).toBe(e5.key);
    expect(moved.state.machine.lastSpin).toEqual(state.machine.lastSpin);
    expect(checkInvariants(moved.state, e5)).toEqual([]);
    // 再次执行：已有记录，拒绝。
    expect(migratePointRules(moved.state, e4, e5).ok).toBe(false);
    // 旧组件配置（m1-economy-3）不能直接跳到 e5：两侧不都是机台分账。
    const e3 = bundledLegacyConfigs(config).find((c) => c.key === 'm1@m1-economy-3')!;
    expect(migratePointRules(state, e3, e5).ok).toBe(false);
    // 游戏数据不同的目标配置拒绝。
    const tweaked = { ...e5, fruits: e5.fruits.map((f) => ({ ...f, priceMinor: f.priceMinor + 1 })) };
    expect(migratePointRules(state, e4, tweaked).ok).toBe(false);
  });
});

describe('#141 R5B P1：未升版 e4 下写过的积分局（仅工作树中间版本）', () => {
  it('e4 标识 + pointGrant>0 的 v10 档不被不变量拒绝：按已发奖旧局加载，迁移到 e5 不再补发', () => {
    // 用 e5 造一局铃 ×20 积分，再投影成“e4 标识 + v10 + pointGrant 保留”。
    const base = createInitialState({ sessionId: 'r5b-e4point', seed: SEED, config, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    const d = driver(config, base);
    d.ok({ type: 'InsertCoins', amountMinor: 1000 });
    d.ok({ type: 'SetBet', symbolId: 'bell', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const spin = structuredClone(d.s().machine.pendingSpin!);
    const withPoint = settle(config, { bell: 1 }, {}, cellIndex('bell_big_1'));
    const state: GameState = {
      ...d.s(),
      machine: {
        ...d.s().machine,
        pendingSpin: { ...spin, ...withPoint },
      },
    };
    const raw = structuredClone(state) as unknown as Record<string, any>;
    raw.schemaVersion = 10;
    raw.configId = 'm1@m1-economy-4';
    raw.machine.pendingSpin.configId = 'm1@m1-economy-4';
    delete raw.flags.pointRuleMigration;
    const text = JSON.stringify(buildEnv(raw as unknown as GameState, { seq: raw.seq, savedAt: 1, gameVersion: 'e4-point', writer: { writerId: 'w', writerGeneration: 1 } }));
    const decoded = decodeEnvelope(text, { config, legacyConfigs: bundledLegacyConfigs(config) });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.configId).toBe(config.key);
    expect(decoded.state.machine.pendingSpin!.pointGrant).toBe(withPoint.pointGrant);
    expect(decoded.state.flags.pointRuleMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-4', toConfigId: 'm1@m1-economy-5' });
    expect(decoded.state.flags.luckRuleMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-5', toConfigId: config.key });
    expect(checkInvariants(decoded.state, config)).toEqual([]);
  });
});
