// @vitest-environment happy-dom
// #139/#141 R35B G-LUCK 行为：22 普通格 + 2 LUCK、赠送表、按格位去重、送灯落 LUCK 只吃不连锁、
// 多格结算、pending 锁定／刷新、累计计数与擦除、结果卡与灯态。规则仍是候选，不是原厂参数。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import {
  checkGameConfig,
  checkInvariants,
  LUCK_S1_MULTIPLIERS,
  S1_MULTIPLIERS,
  settleStops,
  validateConfig,
} from '../src/domain';
import type { Command, GameConfig, GameState, PendingSpin } from '../src/domain';
import { economy5Config, newState, sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';

const config = sampleConfig();
const LUCK_CELLS = [9, 21] as const;
/** 只改测试副本：主停固定到一格、赠送灯数与送灯落点固定，用于可复现的强制结算。 */
function forcedLuck(main = 9, lamps: readonly number[] = [], count = lamps.length): GameConfig {
  const cfg = structuredClone(config);
  cfg.machine.stopWeights.weights = cfg.machine.cells.map((c) => (c.index === main ? 1 : 0));
  const luck = cfg.machine.luck!;
  luck.giftCounts = [{ lamps: count, weight: 1 }];
  luck.giftWeights[luck.profileId] = cfg.machine.cells.map((c) => (lamps.includes(c.index) ? 2 : 0));
  return cfg;
}

/** 真实命令开一局并完成；返回完成后的状态。 */
function spinWith(cfg: GameConfig, bets: Array<{ symbolId: string; amount: number }>, state?: GameState): GameState {
  const d = driver(cfg, state ?? newState(cfg));
  for (const b of bets) d.ok({ type: 'SetBet', symbolId: b.symbolId, amount: b.amount });
  d.fund();
  d.ok({ type: 'StartSpin' });
  const pending = d.s().machine.pendingSpin!;
  d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
  return d.s();
}

describe('R35B 配置：22 普通格 + 2 LUCK、8 符号、BAR60/120、小图×3', () => {
  it('新配置 specialsEnabled=true，24 格 = 22 普通 + 2 LUCK，权重和 10000', () => {
    expect(config.machine.specialsEnabled).toBe(true);
    expect(config.machine.specialsEnabled).toBe(true);
    expect(config.machine.cells).toHaveLength(24);
    expect(config.machine.cells.filter((c) => c.symbolId === null).map((c) => c.index)).toEqual([...LUCK_CELLS]);
    expect(config.machine.cells.filter((c) => c.symbolId !== null)).toHaveLength(22);
    expect(config.machine.symbols).toHaveLength(8);
    expect(config.machine.stopWeights.weights.reduce((a, b) => a + b, 0)).toBe(10000);
    expect(config.machine.stopWeights.weights.filter((w) => !Number.isSafeInteger(w) || w < 0)).toEqual([]);
    // 左右 LUCK 各 300，共 6%。
    expect(LUCK_CELLS.map((i) => config.machine.stopWeights.weights[i])).toEqual([300, 300]);
    expect(checkGameConfig(config)).toEqual([]);
  });

  it('倍率：7 个符号小图统一 ×3，BAR 只有 60/120；不再有 BAR25/50/100 或 ×2 小图', () => {
    for (const [symbolId, allowed] of Object.entries(LUCK_S1_MULTIPLIERS)) {
      const mults = [...new Set(config.machine.cells.filter((c) => c.symbolId === symbolId).map((c) => c.multiplier))].sort((a, b) => a - b);
      expect(mults).toEqual([...allowed].sort((a, b) => a - b));
    }
    expect(config.machine.cells.filter((c) => c.symbolId === 'bar').map((c) => c.multiplier).sort((a, b) => a - b)).toEqual([60, 120]);
    expect(config.machine.cells.some((c) => c.symbolId === 'bar' && [25, 50, 100].includes(c.multiplier))).toBe(false);
    expect(config.machine.cells.some((c) => c.multiplier === 2)).toBe(false);
    // 旧配置仍用旧倍率集合，不被新规则改写。
    const old = economy5Config();
    expect(old.machine.specialsEnabled).toBe(false);
    expect(old.machine.cells).toHaveLength(24);
    expect(old.machine.cells.filter((c) => c.symbolId === 'bar').map((c) => c.multiplier).sort((a, b) => a - b)).toEqual([25, 50, 100]);
    for (const [symbolId, allowed] of Object.entries(S1_MULTIPLIERS)) {
      const mults = [...new Set(old.machine.cells.filter((c) => c.symbolId === symbolId).map((c) => c.multiplier))].sort((a, b) => a - b);
      expect(mults).toEqual([...allowed].sort((a, b) => a - b));
    }
  });

  it('赠送表 35/35/20/10（期望 1.05 灯），赠送权重独立于主停且不是同一数组引用', () => {
    const luck = config.machine.luck!;
    expect(luck.giftCounts.map((g) => [g.lamps, g.weight])).toEqual([
      [0, 35],
      [1, 35],
      [2, 20],
      [3, 10],
    ]);
    expect(luck.giftCounts.reduce((a, g) => a + g.lamps * g.weight, 0) / 100).toBe(1.05);
    expect(luck.profileId).toBe(config.machine.stopWeights.profileId);
    expect(luck.giftWeights[luck.profileId]).toEqual(config.machine.stopWeights.weights);
    expect(luck.giftWeights[luck.profileId]).not.toBe(config.machine.stopWeights.weights);
    // 改赠送权重不影响主停。
    const tweaked = structuredClone(config);
    tweaked.machine.luck!.giftWeights[tweaked.machine.luck!.profileId] = tweaked.machine.cells.map((c, i) => (i === 0 ? 1 : 0));
    expect(tweaked.machine.stopWeights.weights).toEqual(config.machine.stopWeights.weights);
  });

  it('LUCK 不可押分：SetBet 返回 E_INVALID_BET，押分符号仍只有 8 个', () => {
    const d = driver(config, newState(config));
    expect(d.send({ type: 'SetBet', symbolId: 'luck', amount: 1 })).toMatchObject({ ok: false, reason: 'E_INVALID_BET' });
    expect(config.machine.symbols.map((s) => s.id)).toEqual(['apple', 'orange', 'papaya', 'bell', 'watermelon', 'star', 'seven', 'bar']);
  });
});

describe('R35B 经济：基线总 RTP 约 0.9004（候选）', () => {
  const mainRtp = (): number => {
    const weights = config.machine.stopWeights.weights;
    const sum = weights.reduce((a, w, i) => a + w * (config.machine.cells[i]?.multiplier ?? 0), 0);
    return sum / 10000 / 8;
  };
  const giftRtp = (): number => {
    const luck = config.machine.luck!;
    const weights = luck.giftWeights[luck.profileId]!;
    const mult = config.machine.cells.map((c) => c.multiplier);
    const expected = (k: number): number => {
      let states: Array<{ used: Set<number>; prob: number; sum: number }> = [{ used: new Set([9]), prob: 1, sum: 0 }];
      for (let i = 0; i < k; i++) {
        const next: typeof states = [];
        for (const st of states) {
          const pool = weights.map((w, index) => (st.used.has(index) ? 0 : w));
          const total = pool.reduce((a, b) => a + b, 0);
          pool.forEach((w, index) => {
            if (w === 0) return;
            next.push({ used: new Set([...st.used, index]), prob: (st.prob * w) / total, sum: st.sum + (mult[index] ?? 0) });
          });
        }
        states = next;
      }
      return states.reduce((a, st) => a + st.prob * st.sum, 0);
    };
    const countTotal = luck.giftCounts.reduce((a, g) => a + g.weight, 0);
    const perLuck = luck.giftCounts.reduce((a, g) => a + (g.weight / countTotal) * expected(g.lamps), 0);
    return (600 / 10000) * perLuck / 8;
  };
  it('主停 RTP 0.8446、赠送 RTP 约 0.0558、总 RTP 约 0.9004；每个符号单押在 0.99 上限内', () => {
    expect(mainRtp()).toBeCloseTo(0.8446, 3);
    expect(giftRtp()).toBeCloseTo(0.0558, 3);
    expect(mainRtp() + giftRtp()).toBeCloseTo(0.9004, 3);
    for (const profit of Object.values(config.machine.profiles)) {
      expect(profit.weights.reduce((a, b) => a + b, 0)).toBe(10000);
    }
  });
});

describe('R35B 结算：强制 stops 的 F1—F10 语义', () => {
  const value = (stops: number[], bets: Record<string, number>) => settleStops(config, bets, {}, stops);

  it('主停 LUCK 吃灯：无普通 payout、无水果、无积分', () => {
    const r = value([9], { apple: 1 });
    expect(r).toMatchObject({ base: [], valueAfterModifiers: {}, fruitGrant: {}, newRemainders: {}, pointGrant: 0 });
  });

  it('1 灯落苹果大图：苹果 20 个；送灯不额外扣押分', () => {
    const r = value([9, 4], { apple: 1 });
    expect(r.base).toEqual([{ cellIndex: 4, symbolId: 'apple', bet: 1, multiplier: 5, rawScore: 5 }]);
    expect(r.fruitGrant).toEqual({ apple: 20 });
    expect(r.newRemainders).toEqual({ apple: 0 });
  });

  it('2 灯落苹果／橘子大图：按格分别计；尾数跨格累计', () => {
    const r = value([9, 4, 12], { apple: 1, orange: 1 });
    expect(r.fruitGrant).toEqual({ apple: 20, orange: 25 });
    expect(r.newRemainders).toEqual({ apple: 0, orange: 0 });
  });

  it('3 灯落 BAR60/BAR120/双星：特殊符号按同一奖励价值直接加机台积分（非 LUCK 经济不变）', () => {
    const r = value([9, 2, 3, 19], { bar: 1, star: 1 });
    expect(r.base.map((b) => [b.cellIndex, b.multiplier, b.rawScore])).toEqual([
      [2, 60, 60],
      [3, 120, 120],
      [19, 30, 30],
    ]);
    expect(r.pointGrant).toBe(21000);
    expect(r.fruitGrant).toEqual({});
    expect(r.valueAfterModifiers).toEqual({});
  });

  it('送灯落另一 LUCK：只吃该灯，不连锁；其余灯照常', () => {
    const r = value([9, 21, 7], { watermelon: 1 });
    expect(r.base).toEqual([{ cellIndex: 7, symbolId: 'watermelon', bet: 1, multiplier: 20, rawScore: 20 }]);
    expect(r.fruitGrant).toEqual({ watermelon: 20 });
  });

  it('只押苹果，送灯落未押橘子：空灯无奖', () => {
    const r = value([9, 11], { apple: 1 });
    expect(r.base).toEqual([{ cellIndex: 11, symbolId: 'orange', bet: 0, multiplier: 3, rawScore: 0 }]);
    expect(r.fruitGrant).toEqual({});
    expect(r.pointGrant).toBe(0);
  });

  it('同一图案不同格位可先后命中（按格位去重，不是按图案）', () => {
    const r = value([9, 4, 5], { apple: 1 });
    expect(r.base.map((b) => b.multiplier)).toEqual([5, 3]);
    expect(r.fruitGrant).toEqual({ apple: 32 });
  });

  it('主停普通图案不触发赠送', () => {
    const r = value([5], { apple: 1 });
    expect(r.base.map((b) => b.multiplier)).toEqual([3]);
    expect(r.fruitGrant).toEqual({ apple: 12 });
  });

  it('3 灯中 1 灯被 LUCK 吃掉，其余两灯正常', () => {
    const r = value([9, 21, 4, 7], { apple: 1, watermelon: 1 });
    expect(r.fruitGrant).toEqual({ apple: 20, watermelon: 20 });
    expect(r.pointGrant).toBe(0);
  });
});

describe('R35B 开奖：StartSpin 一次锁定、按格位去重、送灯 LUCK 不连锁', () => {
  it('主停 LUCK 吃灯：pending.stops=[9]、luck.giftCount=0，CompleteSpin 后 LUCK 触发 +1', () => {
    const cfg = forcedLuck(9, [], 0);
    const d = driver(cfg, newState(cfg));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(pending.stops).toEqual([9]);
    expect(pending.luck).toEqual({ triggered: true, giftCount: 0, ateMain: true, lamps: [], playId: 'eat' });
    expect(pending.base).toEqual([]);
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(d.s().machine.awardCounts.luck).toBe(1);
    expect(Object.values(d.s().machine.awardCounts.symbols).every((r) => r.small + r.big === 0)).toBe(true);
  });

  it('3 灯：stops 主停在前、送灯在后且格位不重复；送灯落 LUCK 只记录被吃', () => {
    const cfg = forcedLuck(9, [4, 5, 21], 3);
    const d = driver(cfg, newState(cfg));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(pending.stops[0]).toBe(9);
    expect([...pending.stops].sort((a, b) => a - b)).toEqual([4, 5, 9, 21]);
    expect(new Set(pending.stops).size).toBe(4);
    expect(pending.luck).toMatchObject({ giftCount: 3, ateMain: false });
    const byCell = new Map(pending.luck!.lamps.map((l) => [l.cellIndex, l.result]));
    expect(byCell.get(4)).toBe('payout');
    expect(byCell.get(5)).toBe('payout');
    expect(byCell.get(21)).toBe('eaten');
    expect(pending.fruitGrant).toEqual({ apple: 32 });
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
  });

  it('送灯落未押图案记为 empty；空灯不影响已押灯', () => {
    const cfg = forcedLuck(9, [11], 1);
    const d = driver(cfg, newState(cfg));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(pending.luck!.lamps).toEqual([{ cellIndex: 11, result: 'empty' }]);
    expect(pending.base[0]).toMatchObject({ symbolId: 'orange', bet: 0, rawScore: 0 });
    expect(pending.fruitGrant).toEqual({});
  });

  it('送灯落 LUCK 只吃该灯、不产生第 4 灯、不影响其他灯', () => {
    const cfg = forcedLuck(9, [21, 4, 7], 3);
    const d = driver(cfg, newState(cfg));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'SetBet', symbolId: 'watermelon', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(pending.stops).toHaveLength(4);
    const byCell = new Map(pending.luck!.lamps.map((l) => [l.cellIndex, l.result]));
    expect(byCell.get(21)).toBe('eaten');
    expect(byCell.get(4)).toBe('payout');
    expect(byCell.get(7)).toBe('payout');
    expect(pending.fruitGrant).toEqual({ apple: 20, watermelon: 20 });
  });

  it('同一局同一图案同一档只计一次，多灯不同档分别计', () => {
    const cfg = forcedLuck(9, [4, 5, 4], 3);
    // 上面 giftWeights 对 4 只给一个权重，抽不到两次；改用两个苹果格加一个橘子格。
    const cfg2 = forcedLuck(9, [4, 5, 11], 3);
    const d = driver(cfg2, newState(cfg2));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'SetBet', symbolId: 'orange', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const p3: PendingSpin = { ...pending, fruitGrant: { apple: 32, orange: 7 }, newRemainders: { apple: 0, orange: 20 }, valueAfterModifiers: { apple: 800, orange: 300 } };
    const state: GameState = { ...d.s(), machine: { ...d.s().machine, pendingSpin: p3 } };
    const store = createStore({ initial: state, config: cfg2, assertInvariants: true });
    store.dispatch({ type: 'CompleteSpin', spinId: p3.spinId, meta: store.nextMeta()! } as Command);
    const counts = store.getState().machine.awardCounts;
    expect(counts.symbols.apple).toEqual({ small: 1, big: 1 });
    expect(counts.symbols.orange).toEqual({ small: 1, big: 0 });
  });
});

describe('R35B 刷新、存档与旧格式兼容', () => {
  it('pending 可 JSON 往返；读档后 CompleteSpin 结果一致，不重抽', () => {
    const cfg = forcedLuck(9, [4, 7], 2);
    const d = driver(cfg, newState(cfg));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'SetBet', symbolId: 'watermelon', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const state = d.s();
    const pending = state.machine.pendingSpin!;
    const restored = JSON.parse(JSON.stringify(state)) as GameState;
    expect(restored.machine.pendingSpin).toEqual(pending);
    const store = createStore({ initial: restored, config: cfg, assertInvariants: true });
    store.dispatch({ type: 'CompleteSpin', spinId: pending.spinId, meta: store.nextMeta()! } as Command);
    expect(store.getState().inventory.fruits).toMatchObject({ apple: 20, watermelon: 20 });
    expect(store.getState().machine.pendingSpin).toBeNull();
  });

  it('旧 pending 没有 luck 字段：按无赠送完成，不补抽、不改 stops', () => {
    const d = driver(config, newState(config));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const old: PendingSpin = { ...pending, stops: [pending.stops[0]!], luck: null, base: pending.base.slice(0, 1), valueAfterModifiers: { apple: 500 }, fruitGrant: { apple: 20 }, newRemainders: { apple: 0 }, pointGrant: 0 };
    const state: GameState = { ...d.s(), machine: { ...d.s().machine, pendingSpin: old } };
    expect(checkInvariants(state, config)).toEqual([]);
    const store = createStore({ initial: state, config, assertInvariants: true });
    store.dispatch({ type: 'CompleteSpin', spinId: old.spinId, meta: store.nextMeta()! } as Command);
    expect(store.getState().inventory.fruits.apple).toBe(20);
    expect(store.getState().machine.awardCounts.luck).toBe(0);
  });

  it('旧配置 e5 仍为 24 普通格、specialsEnabled=false，可正常开局（不被新规则替换）', () => {
    const old = economy5Config();
    const state = newState(old, 'r35b-old');
    const d = driver(old, state);
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fund();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(pending.stops).toHaveLength(1);
    expect(pending.luck).toBeNull();
    expect(old.machine.cells.filter((c) => c.symbolId === null)).toHaveLength(0);
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
  });
});

describe('R35B 计数与擦除', () => {
  it('累计 LUCK 触发；擦除只清计数，不动余额、库存、押分与上局快照', () => {
    const cfg = forcedLuck(9, [4], 1);
    let state = newState(cfg);
    state = spinWith(cfg, [{ symbolId: 'apple', amount: 1 }], state);
    expect(state.machine.awardCounts.luck).toBe(1);
    expect(state.machine.awardCounts.symbols.apple).toEqual({ small: 0, big: 1 });
    const before = state;
    const d = driver(cfg, state);
    d.ok({ type: 'EraseAwardCounts' });
    const after = d.s();
    expect(after.machine.awardCounts.luck).toBe(0);
    expect(after.machine.awardCounts.symbols.apple).toEqual({ small: 0, big: 0 });
    expect(after.wallet).toEqual(before.wallet);
    expect(after.inventory).toEqual(before.inventory);
    expect(after.machine.bets).toEqual(before.machine.bets);
    expect(after.machine.lastSpin).toEqual(before.machine.lastSpin);
  });
});

describe('R35B 界面：灯态、结果短卡、计数与擦除', () => {
  const render = async (state: GameState) => {
    const h = await mount({ state, config });
    openMachine(h);
    return h;
  };

  it('24 灯中 22 普通 + 2 LUCK；LUCK 不可押分，没有第 9 个押分卡', async () => {
    const h = await render(newState(config));
    const lamps = [...h.root.querySelectorAll<HTMLElement>('.lamp')];
    expect(lamps).toHaveLength(24);
    expect(lamps.filter((l) => l.classList.contains('m35-luck'))).toHaveLength(2);
    expect(h.root.querySelectorAll('.m35-bet')).toHaveLength(8);
    expect(h.text('[data-testid=mc-luck-count]')).toContain('LUCK 触发');
    expect(h.root.querySelector('[data-testid=mc-count-erase]')).not.toBeNull();
    h.game.close();
  });

  it('吃灯：短卡 tag=吃灯、LUCK 灯 lit；不伪造水果', async () => {
    const cfg = forcedLuck(9, [], 0);
    const state = spinWith(cfg, [{ symbolId: 'apple', amount: 1 }]);
    const h = await render(state);
    expect(h.text('[data-testid=mc-result-meta]')).toContain('停中 LUCK，本次没有送出灯');
    expect(h.root.querySelector('[data-testid=mc-record]')?.getAttribute('data-luck')).toBe('ate');
    const luck = h.root.querySelector<HTMLElement>('.m35-luck[data-cell-index="9"]')!;
    expect(luck.getAttribute('data-state')).toBe('lit');
    expect(h.text('[data-testid=mc-result-summary]')).toBe('0 个');
    h.game.close();
  });

  it('2 灯一空一被吃：短卡列出空灯／被吃，LUCK 灯 consumed，普通送灯 sent', async () => {
    const cfg = forcedLuck(9, [11, 21], 2);
    const state = spinWith(cfg, [{ symbolId: 'apple', amount: 1 }]);
    const h = await render(state);
    const meta = h.text('[data-testid=mc-result-meta]');
    expect(meta).toContain('未押');
    expect(meta).toContain('被吃');
    expect(h.root.querySelector('[data-testid=mc-record]')?.getAttribute('data-luck')).toBe('2');
    expect(h.root.querySelector<HTMLElement>('.m35-luck[data-cell-index="21"]')?.getAttribute('data-state')).toBe('consumed');
    const orange = h.root.querySelector<HTMLElement>('.lamp[data-cell-index="11"]')!;
    expect(orange.getAttribute('data-state')).toBe('sent');
    expect(orange.getAttribute('data-gift')).toBe('empty');
    h.game.close();
  });

  it('3 灯中奖：普通灯 sent、LUCK 主停 lit；短卡列出每个送灯结果', async () => {
    const cfg = forcedLuck(9, [4, 7, 5], 3);
    const state = spinWith(cfg, [{ symbolId: 'apple', amount: 1 }, { symbolId: 'watermelon', amount: 1 }]);
    const h = await render(state);
    expect(h.root.querySelector<HTMLElement>('.m35-luck[data-cell-index="9"]')?.getAttribute('data-state')).toBe('lit');
    for (const id of ['4', '5', '7']) {
      expect(h.root.querySelector<HTMLElement>(`.lamp[data-cell-index="${id}"]`)?.getAttribute('data-state')).toBe('sent');
    }
    expect(h.text('[data-testid=mc-result-meta]')).toContain('押中');
    expect(h.root.querySelector('[data-testid=mc-record]')?.getAttribute('data-luck')).toBe('3');
    h.game.close();
  });

  it('累计计数读 awardCounts；擦除按钮提交命令后归零', async () => {
    const cfg = forcedLuck(9, [4], 1);
    const state = spinWith(cfg, [{ symbolId: 'apple', amount: 1 }]);
    const h = await render(state);
    expect(h.text('[data-testid=mc-luck-count]')).toContain('1');
    expect(h.text('[data-testid=mc-count-apple]')).toContain('1');
    h.click('[data-testid=mc-count-erase]');
    expect(h.state().machine.awardCounts.luck).toBe(0);
    expect(h.text('[data-testid=mc-luck-count]')).toContain('0');
    h.game.close();
  });
});
