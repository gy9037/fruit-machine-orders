// #120 组合枚举验收（扩展合同 v2 §3；task-01 验收第 5 条）：本 Issue 明确允许的确定性枚举，不是 FRUIT_SIM_REPORT、不抽样、不跑模拟。
// 25 个变体（新节能 3、旧节能 1、其余 7 族各 3）取 1—3 个不同变体共 2625 种：先按同族分类（626 同族拒绝／1999 待查），
// 再对 1999 种在现行四果基线（m1-economy-4 默认权重）逐一检查成本边界、奖励边界与每个图案押 1—50 的单押 RTP ≤ 0.99；
// 对通过者检查每个非空真子集是否也通过（可卸性）。只报告实际结果，不改已批倍率、不放宽 0.99、不把通过集合当全局平衡结论。
// 设置环境变量 LOADOUT_ENUM_120_OUT=<路径> 时把逐组合明细写成 JSON（供 .local 报告），默认不写文件。
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeModifiers, familyConflict, singleBetRtpOk } from '../src/domain';
import type { GameConfig, InstalledComponent, ItemInstance, Ratio } from '../src/domain';
import { sampleConfig } from './helpers';

const config = sampleConfig();
const rules = config.upgrades!;

interface Variant {
  key: string;
  pathId: string;
  level: number;
  familyId: string;
  defId: string;
}

const VARIANTS: Variant[] = rules.paths.flatMap((p) => p.levels.map((l) => ({ key: `${p.id}@${l.level}`, pathId: p.id, level: l.level, familyId: p.familyId, defId: p.itemDefId })));

function installed(vs: readonly Variant[], cfg: GameConfig = config): InstalledComponent[] {
  const list = vs.map((v, i): InstalledComponent => {
    const item: ItemInstance = { id: `it_${String(i + 1).padStart(6, '0')}`, defId: v.defId, kind: 'component', quality: 'green', location: 'installed', slot: `slot_${i + 1}`, source: { kind: 'tutorial' }, upgrade: { pathId: v.pathId, level: v.level } };
    const def = cfg.items.find((d) => d.id === v.defId)!;
    const effects = rules.paths.find((p) => p.id === v.pathId)!.levels.find((l) => l.level === v.level)!.effects;
    return { item, def, effects };
  });
  // 与运行时 installedComponents 相同的合成顺序：按 defId 再按实例 ID。
  return list.sort((a, b) => (a.def.id < b.def.id ? -1 : a.def.id > b.def.id ? 1 : a.item.id < b.item.id ? -1 : 1));
}

const within = (r: Ratio, b: { min: Ratio; max: Ratio }): boolean =>
  BigInt(b.min.num) * BigInt(r.den) <= BigInt(r.num) * BigInt(b.min.den) && BigInt(r.num) * BigInt(b.max.den) <= BigInt(b.max.num) * BigInt(r.den);

type Verdict =
  | { kind: 'family'; familyId: string }
  | { kind: 'checked'; cost: Ratio; yield: Ratio; costOk: boolean; yieldOk: boolean; rtp: Record<string, number[]> };

function classify(vs: readonly Variant[]): Verdict {
  const parts = installed(vs);
  const fam = familyConflict(parts, config);
  if (fam !== null) return { kind: 'family', familyId: fam.familyId };
  const mods = computeModifiers(parts, config);
  const rtp: Record<string, number[]> = {};
  for (const s of config.machine.symbols) {
    const bad: number[] = [];
    for (let bet = config.machine.bet.min; bet <= config.machine.bet.max; bet++) if (!singleBetRtpOk(config, mods, s.id, bet)) bad.push(bet);
    if (bad.length > 0) rtp[s.id] = bad;
  }
  return { kind: 'checked', cost: mods.creditFactor!, yield: mods.yield, costOk: within(mods.creditFactor!, config.components.costBounds), yieldOk: within(mods.yield, config.components.yieldBounds), rtp };
}

const passes = (v: Verdict): boolean => v.kind === 'checked' && v.costOk && v.yieldOk && Object.keys(v.rtp).length === 0;

function combos(): Variant[][] {
  const out: Variant[][] = [];
  const n = VARIANTS.length;
  for (let a = 0; a < n; a++) {
    out.push([VARIANTS[a]!]);
    for (let b = a + 1; b < n; b++) {
      out.push([VARIANTS[a]!, VARIANTS[b]!]);
      for (let c = b + 1; c < n; c++) out.push([VARIANTS[a]!, VARIANTS[b]!, VARIANTS[c]!]);
    }
  }
  return out;
}

describe('#120 25 变体 × 1—3 件组合枚举 [单元：确定性全枚举]', () => {
  const all = combos();
  const results = all.map((vs) => ({ vs, verdict: classify(vs) }));
  const key = (vs: readonly Variant[]): string => vs.map((v) => v.key).sort().join('+');
  const byKey = new Map(results.map((r) => [key(r.vs), r.verdict]));

  it('变体 25 个；组合 2625 = 25 + 300 + 2300；同族拒绝 626，待查 1999（不含旧节能 1788、含旧节能 211）', () => {
    expect(VARIANTS).toHaveLength(25);
    expect(all).toHaveLength(2625);
    expect([1, 2, 3].map((k) => all.filter((c) => c.length === k).length)).toEqual([25, 300, 2300]);
    const family = results.filter((r) => r.verdict.kind === 'family');
    const checked = results.filter((r) => r.verdict.kind === 'checked');
    expect(family).toHaveLength(626);
    expect(checked).toHaveLength(1999);
    const withLegacy = checked.filter((r) => r.vs.some((v) => v.pathId === 'efficiency_legacy'));
    expect(withLegacy).toHaveLength(211);
    expect(checked.length - withLegacy.length).toBe(1788);
  });

  // 实际分类结果（现行配置计算所得，作为回归锁定；数值变化须先说明来源再改）。
  const checked = results.filter((r): r is { vs: Variant[]; verdict: Extract<Verdict, { kind: 'checked' }> } => r.verdict.kind === 'checked');
  const passing = checked.filter((r) => passes(r.verdict));
  const costReject = checked.filter((r) => !r.verdict.costOk);
  const yieldReject = checked.filter((r) => !r.verdict.yieldOk);
  const rtpReject = checked.filter((r) => Object.keys(r.verdict.rtp).length > 0);

  it('成本与奖励边界：1999 种全部在 0.90—1.20／0.85—1.22 内（旧节能 0.90 恰在成本下界）', () => {
    expect(costReject).toHaveLength(0);
    expect(yieldReject).toHaveLength(0);
    const legacyAlone = byKey.get('efficiency_legacy@1') as Extract<Verdict, { kind: 'checked' }>;
    expect(legacyAlone.cost).toEqual({ num: 9, den: 10 });
  });

  it('RTP 0.99 拒绝与通过的实际数量（逐组合明细见报告）', () => {
    expect({ pass: passing.length, rtpReject: rtpReject.length }).toEqual(SNAPSHOT_COUNTS);
    expect(passing.length + rtpReject.length).toBe(1999);
  });

  it('单件：25 个变体单装全部通过（含新节能 Lv3 0.95、增产 Lv3 1.22、导向 Lv3）', () => {
    expect(VARIANTS.filter((v) => !passes(byKey.get(v.key)!)).map((v) => v.key)).toEqual([]);
  });

  it('真子集冲突回归快照：含赠灯期望有 75 条关系，不表示任意卸件合法或产品验收通过', () => {
    const conflicts: string[] = [];
    for (const r of passing) {
      if (r.vs.length === 1) continue;
      const subsets = r.vs.length === 2 ? r.vs.map((v) => [v]) : [...r.vs.map((v) => [v]), [r.vs[0]!, r.vs[1]!], [r.vs[0]!, r.vs[2]!], [r.vs[1]!, r.vs[2]!]];
      for (const sub of subsets) if (!passes(byKey.get(key(sub))!)) conflicts.push(`${key(r.vs)} ⊃ ${key(sub)}`);
    }
    expect(conflicts.length).toBe(SNAPSHOT_SUBSET_CONFLICTS);
    const out = process.env.LOADOUT_ENUM_120_OUT;
    if (out !== undefined && out !== '') {
      const rows = results.map((r) => ({ combo: key(r.vs), ...(r.verdict.kind === 'family' ? { verdict: 'family', familyId: r.verdict.familyId } : { verdict: passes(r.verdict) ? 'pass' : 'rtp', cost: r.verdict.cost, yield: r.verdict.yield, rtp: r.verdict.rtp }) }));
      writeFileSync(out, JSON.stringify({ config: config.key, rtpCap: config.components.rtpCap, counts: { total: all.length, family: 626, checked: 1999, pass: passing.length, rtpReject: rtpReject.length, costReject: costReject.length, yieldReject: yieldReject.length }, subsetConflicts: conflicts, rows }, null, 1));
    }
  });
});

// 含LUCK赠灯精确期望后的现行配置（RTP 上限仍0.99）下本测试计算后锁定的实际结果；明细与卸装冲突清单见 .local/RESULT-120.md。
const SNAPSHOT_COUNTS = { pass: 1654, rtpReject: 345 };
const SNAPSHOT_SUBSET_CONFLICTS = 75;
