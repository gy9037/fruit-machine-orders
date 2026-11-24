// #267 全有效插件组合 × 押分档 × 三套试跑权重。经典档不在这张表里。
// 组合先过互斥和系数边界，再按当前规则档的完整期望和整数扣分比较 0.99。

import { checkLoadout, computeModifiers, formatRatio, singleBetRtpFraction, singleBetRtpOk } from './components';
import type { InstalledComponent } from './components';
import type { GameConfig } from './config';
import { componentEffects } from './upgrade-rules';
import { SYSTEMS_PILOT } from './growth-systems-pilot';
import type { SystemsProfileId } from './growth-systems-pilot';
import { MIXED_RULE_VERSION, ruleFor } from './machine-rules';
import type { ItemInstance } from './types';

export interface RtpAuditHit {
  profile: SystemsProfileId;
  parts: string;
  symbolId: string;
  bet: number;
  rtp: string;
  violatingBets: number;
}

export interface RtpAuditReport {
  pilotId: string;
  playProfile: SystemsProfileId;
  profiles: Array<{
    id: SystemsProfileId;
    target: number;
    legalCombos: number;
    restrictedCombos: number;
    bare: Array<{ symbolId: string; bet: number; rtp: string; legal: boolean }>;
  }>;
  /** 不参与 RTP 比较的互斥或系数越界组合。 */
  invalidCombos: number;
  hits: RtpAuditHit[];
  /** 经典档合法、基准试跑档超限，或反过来。空数组表示这批插件没有档位交叉。 */
  crossings: Array<{ parts: string; classic: string; baseline: string }>;
}

interface Choice { familyId: string; pathId: string; itemDefId: string; level: number }

function choicesOf(config: GameConfig): Choice[][] {
  const byFamily = new Map<string, Choice[]>();
  for (const path of config.upgrades?.paths ?? []) {
    const list = byFamily.get(path.familyId) ?? [];
    for (const level of path.levels) list.push({ familyId: path.familyId, pathId: path.id, itemDefId: path.itemDefId, level: level.level });
    byFamily.set(path.familyId, list);
  }
  return [...byFamily.values()];
}

function installed(config: GameConfig, picks: readonly Choice[]): InstalledComponent[] {
  return picks.map((pick, index) => {
    const item: ItemInstance = {
      id: `it_audit_${index}`,
      defId: pick.itemDefId,
      kind: 'component',
      quality: 'blue',
      location: 'installed',
      slot: `slot_${index + 1}`,
      source: { kind: 'box', boxId: 'bx_000000' },
      upgrade: { pathId: pick.pathId, level: pick.level },
    };
    const def = config.items.find((row) => row.id === pick.itemDefId);
    if (def === undefined) throw new Error(`rtp-audit: 没有物品 ${pick.itemDefId}`);
    return { item, def, effects: componentEffects(config, item) };
  });
}

function combos(families: Choice[][]): Choice[][] {
  const out: Choice[][] = [[]];
  const walk = (start: number, taken: Choice[]): void => {
    if (taken.length === 3 || start >= families.length) return;
    for (let i = start; i < families.length; i++) {
      const family = families[i];
      if (family === undefined) continue;
      for (const choice of family) {
        const next = [...taken, choice];
        out.push(next);
        walk(i + 1, next);
      }
    }
  };
  walk(0, []);
  return out;
}

export function auditSystemsRtp(config: GameConfig): RtpAuditReport {
  const families = choicesOf(config);
  const all = combos(families);
  const profiles = (Object.keys(SYSTEMS_PILOT.profiles) as SystemsProfileId[]);
  const summary = new Map<SystemsProfileId, { legal: Set<string>; restricted: Set<string> }>();
  for (const id of profiles) summary.set(id, { legal: new Set(), restricted: new Set() });
  const hits: RtpAuditHit[] = [];
  const crossings: RtpAuditReport['crossings'] = [];
  let invalidCombos = 0;
  for (const picks of all) {
    const parts = installed(config, picks);
    const key = picks.map((pick) => `${pick.pathId}@${pick.level}`).sort().join('+') || '裸机';
    let invalid = false;
    for (const id of profiles) {
      const rule = ruleFor(config, 'mixed', id);
      const violation = checkLoadout(parts, config, rule);
      if (violation?.kind === 'family' || violation?.kind === 'bounds') {
        invalid = true;
        continue;
      }
      if (violation === null) {
        summary.get(id)?.legal.add(key);
        continue;
      }
      summary.get(id)?.restricted.add(key);
      const mods = computeModifiers(parts, config, rule.baseWeights);
      let worst: RtpAuditHit | null = null;
      let violatingBets = 0;
      const { min, max } = config.machine.bet;
      for (const symbol of config.machine.symbols) {
        for (let bet = min; bet <= max; bet++) {
          if (singleBetRtpOk(config, mods, symbol.id, bet, rule.mixed ?? null)) continue;
          violatingBets += 1;
          const fraction = singleBetRtpFraction(config, mods, symbol.id, bet, rule.mixed ?? null);
          const rtp = fraction === null ? '无效' : formatRatio(fraction.num, fraction.den);
          const candidate = { profile: id, parts: key, symbolId: symbol.id, bet, rtp, violatingBets: 0 };
          if (worst === null || rtp > worst.rtp) worst = candidate;
        }
      }
      if (worst !== null) hits.push({ ...worst, violatingBets });
    }
    if (invalid) invalidCombos += 1;
    else {
      const classic = checkLoadout(parts, config, ruleFor(config, 'classic'));
      const baseline = checkLoadout(parts, config, ruleFor(config, 'mixed', 'baseline'));
      const classicText = classic === null ? '合法' : classic.kind;
      const baselineText = baseline === null ? '合法' : baseline.kind;
      if (classicText !== baselineText) crossings.push({ parts: key, classic: classicText, baseline: baselineText });
    }
  }
  return {
    pilotId: SYSTEMS_PILOT.id,
    playProfile: SYSTEMS_PILOT.playProfile,
    invalidCombos,
    profiles: profiles.map((id) => {
      const rule = ruleFor(config, 'mixed', id);
      const mods = computeModifiers([], config, rule.baseWeights);
      const bare = config.machine.symbols.map((symbol) => {
        const fraction = singleBetRtpFraction(config, mods, symbol.id, config.machine.bet.min, rule.mixed ?? null);
        const legal = singleBetRtpOk(config, mods, symbol.id, config.machine.bet.min, rule.mixed ?? null);
        return { symbolId: symbol.id, bet: config.machine.bet.min, rtp: fraction === null ? '无效' : formatRatio(fraction.num, fraction.den), legal };
      });
      return {
        id,
        target: SYSTEMS_PILOT.profiles[id].target,
        legalCombos: summary.get(id)?.legal.size ?? 0,
        restrictedCombos: summary.get(id)?.restricted.size ?? 0,
        bare,
      };
    }),
    hits: hits.sort((a, b) => a.profile.localeCompare(b.profile) || b.rtp.localeCompare(a.rtp) || a.parts.localeCompare(b.parts)),
    crossings,
  };
}

export function formatAudit(report: RtpAuditReport): string {
  const lines = [
    `正式档 ${MIXED_RULE_VERSION} 使用 ${report.playProfile}；conservative、generous 仅作审计对照。`,
    `互斥或系数越界、未进入 RTP 比较的组合：${report.invalidCombos}`,
  ];
  for (const profile of report.profiles) {
    lines.push(`${profile.id} 目标 ${profile.target}：合法 ${profile.legalCombos}，受限 ${profile.restrictedCombos}`);
    for (const row of profile.bare) lines.push(`  裸机 ${row.symbolId} 押 ${row.bet} 期望 ${row.rtp} ${row.legal ? '合法' : '受限'}`);
  }
  lines.push(report.crossings.length === 0 ? '经典档与基准档没有合法/超限交叉。' : `档位交叉 ${report.crossings.length} 组`);
  for (const row of report.crossings) lines.push(`交叉 ${row.parts} 经典 ${row.classic} / 基准 ${row.baseline}`);
  if (report.hits.length === 0) lines.push('没有受限组合。');
  for (const hit of report.hits) {
    lines.push(`受限 ${hit.profile} ${hit.parts} ${hit.symbolId} 押 ${hit.bet} 期望 ${hit.rtp}（该组合超限押分档 ${hit.violatingBets} 个）`);
  }
  return lines.join('\n');
}
