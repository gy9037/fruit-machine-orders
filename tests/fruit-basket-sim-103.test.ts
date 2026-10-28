// #103 固定种子模拟：变更前（m1-economy-1，八果映射）与变更后（m1-economy-2，四果单果／果篮）对比水果供给与订单可达性。
// [模型] 使用真实 settle／pickWeighted 与配置停格权重；押注策略与“每 12 秒一局”节奏取自 config.simulation 的代理设定。
// 只断言模型自洽（同一随机序列下两份配置的总价值逐局相等）；供给差异与可达性仅输出记录，
// 不构成平衡、趣味或试玩结论。设置 FRUIT_SIM_REPORT=1 时打印表格。
import { describe, expect, it } from 'vitest';
import rawConfig from '../config/m1.config.json';
import { createRng, pickWeighted, settle } from '../src/domain';
import type { GameConfig, OrderTemplate, RngState } from '../src/domain';
import { economy3Config, legacyConfig } from './helpers';

const SEED = [rawConfig.simulation.seed, 103, 0, 1] as const;
const SPINS = 50_000;
const TRIALS = 2_000;
const DECISION_MS = rawConfig.simulation.decision_seconds * 1000;

type Strategy = 'uniform' | 'targeted';

/** 均注：8 个图案各押 1；定向：只押奖励列表与订单需求有交集的图案各 1。 */
function bets(config: GameConfig, strategy: Strategy, template?: OrderTemplate): Record<string, number> {
  const wanted = new Set(template?.demands.flatMap((d) => (d.kind === 'fruit' ? [d.fruitId] : [])) ?? []);
  return Object.fromEntries(
    config.machine.symbols.map((s) => [s.id, strategy === 'uniform' || s.fruits.some((f) => wanted.has(f)) ? 1 : 0]),
  );
}

interface Spin {
  rng: RngState;
  grant: Record<string, number>;
  remainders: Record<string, number>;
  value: number;
}

function spinOnce(config: GameConfig, rng: RngState, b: Record<string, number>, remainders: Record<string, number>): Spin {
  const draw = pickWeighted(rng, config.machine.stopWeights.weights);
  const r = settle(config, b, remainders, draw.value);
  let value = 0;
  for (const [f, total] of Object.entries(r.valueAfterModifiers)) value += total - (remainders[f] ?? 0);
  return { rng: draw.rng, grant: r.fruitGrant, remainders: { ...remainders, ...r.newRemainders }, value };
}

function supply(config: GameConfig): { perFruit: Record<string, number>; values: number[] } {
  let rng = createRng(SEED);
  let remainders: Record<string, number> = {};
  const perFruit: Record<string, number> = Object.fromEntries(config.fruits.map((f) => [f.id, 0]));
  const values: number[] = [];
  const b = bets(config, 'uniform');
  for (let i = 0; i < SPINS; i++) {
    const s = spinOnce(config, rng, b, remainders);
    rng = s.rng;
    remainders = s.remainders;
    values.push(s.value);
    for (const [f, q] of Object.entries(s.grant)) perFruit[f]! += q;
  }
  return { perFruit, values };
}

/** 从空库存起按策略连续开奖，统计在期限内（每 12 秒一局）凑齐该模板水果需求的比例与中位局数。 */
function reach(config: GameConfig, template: OrderTemplate, strategy: Strategy): { withinDeadline: number; medianSpins: number; costPerTrial: number } {
  const limit = Math.floor(template.durationMs / DECISION_MS);
  const b = bets(config, strategy, template);
  const cost = Object.values(b).reduce((a, x) => a + x, 0);
  let rng = createRng([SEED[0], SEED[1], 2, template.id.length]);
  const spinsNeeded: number[] = [];
  let ok = 0;
  for (let t = 0; t < TRIALS; t++) {
    const have: Record<string, number> = {};
    let remainders: Record<string, number> = {};
    let n = 0;
    const done = (): boolean => template.demands.every((d) => d.kind !== 'fruit' || (have[d.fruitId] ?? 0) >= d.qty);
    while (!done() && n < 2000) {
      const s = spinOnce(config, rng, b, remainders);
      rng = s.rng;
      remainders = s.remainders;
      for (const [f, q] of Object.entries(s.grant)) have[f] = (have[f] ?? 0) + q;
      n++;
    }
    spinsNeeded.push(n);
    if (n <= limit) ok++;
  }
  spinsNeeded.sort((a, c) => a - c);
  return { withinDeadline: ok / TRIALS, medianSpins: spinsNeeded[Math.floor(TRIALS / 2)]!, costPerTrial: cost };
}

describe('#103 固定种子新旧配置对比 [模型，不是平衡验收]', () => {
  // #141 R5B 起现行配置把铃／星／7／BAR 改为直接加机台积分（见 tests/r5b-points-141.test.ts）；
  // 这里仍比较最后一代果篮规则（m1-economy-3）与八果映射，保持 #103 的价值守恒模型可复算。
  const before = legacyConfig();
  const after = economy3Config();

  it('同一随机序列下两份配置逐局总价值相等（价值守恒），差异只在水果分布', () => {
    const a = supply(before);
    const b = supply(after);
    expect(b.values).toEqual(a.values);
    // 变更后不再产出退役水果；变更前四种退役水果都有产出。
    for (const f of ['pear', 'grape', 'peach', 'dragonfruit']) {
      expect(b.perFruit[f]).toBe(0);
      expect(a.perFruit[f]).toBeGreaterThan(0);
    }
    const total = (r: Record<string, number>, c: GameConfig): number => c.fruits.reduce((s, f) => s + r[f.id]! * f.priceMinor, 0);
    const reachRows: string[] = [];
    for (const id of ['small', 'medium', 'large']) {
      for (const strategy of ['uniform', 'targeted'] as const) {
        const tb = before.orders.templates.find((t) => t.id === id)!;
        const ta = after.orders.templates.find((t) => t.id === id)!;
        const rb = reach(before, tb, strategy);
        const ra = reach(after, ta, strategy);
        reachRows.push(
          `| ${id} | ${strategy} | ${Math.floor(ta.durationMs / DECISION_MS)} | ${(rb.withinDeadline * 100).toFixed(1)}% / ${rb.medianSpins} 局 / 每局 ${rb.costPerTrial} 注 | ${(ra.withinDeadline * 100).toFixed(1)}% / ${ra.medianSpins} 局 / 每局 ${ra.costPerTrial} 注 |`,
        );
      }
    }
    if (process.env.FRUIT_SIM_REPORT === '1') {
      const rows = after.fruits.map((f) => `| ${f.id} | ${(a.perFruit[f.id]! / SPINS).toFixed(3)} | ${(b.perFruit[f.id]! / SPINS).toFixed(3)} |`);
      console.log(
        [
          `seed=${SEED.join(',')} spins=${SPINS} trials=${TRIALS} 均注每局 8 注；节奏 ${DECISION_MS / 1000}s/局（config.simulation 代理设定）`,
          `整果价值合计：前 ${total(a.perFruit, before)} / 后 ${total(b.perFruit, after)}（另有尾数）；逐局总价值相等`,
          '| 水果 | 变更前 整果/局 | 变更后 整果/局 |',
          '|---|---:|---:|',
          ...rows,
          '',
          '| 订单 | 策略 | 期限内局数 | 变更前 期限内凑齐率 / 中位局数 | 变更后 |',
          '|---|---|---:|---|---|',
          ...reachRows,
        ].join('\n'),
      );
    }
  });
});
