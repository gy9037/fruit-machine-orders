import { migrateLuckRules } from '../src/domain/luck-migration';
import { describe, expect, it } from 'vitest';
import { checkInvariants, firstRepairView, validateConfig } from '../src/domain';
import { sampleConfig, rawSampleConfig, newState, economy5Config } from './helpers';
import { fresh118, freshV2 } from './first-repair-helpers';
import { driver, fixedBox, withItems } from './t4-helpers';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';

const previous = { gray: 3000, green: 2000, blue: 4000, purple: 3000, gold: 5000, red: 6000 } as const;
function oldConfig() {
  const cfg = structuredClone(sampleConfig());
  cfg.boxes.openMs = 2000;
  for (const q of cfg.qualities) q.revealMs = previous[q.id as keyof typeof previous];
  return cfg;
}

describe('#217 用户批准的R5时间与历史购买快照', () => {
  it('旧配置5→6真实解码仍可迁移，保留已买箱时长/资产/RNG；只豁免七个已批时长字段', () => {
    const old = economy5Config(), next = sampleConfig();
    const d = driver(old, newState(old)); d.ok({type:'BuyBox',boxTypeId:'scrap'}); d.advance(500);
    const before = structuredClone(d.s());
    const result = migrateLuckRules(before,old,next); expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.detail);
    expect(result.state.boxes).toEqual(before.boxes); expect(result.state.wallet).toEqual(before.wallet);
    expect(result.state.rng).toEqual(before.rng); expect(result.state.ledger).toEqual(before.ledger);
    const envelope = buildEnvelope(before,{seq:5,savedAt:1,gameVersion:'synthetic',writer:{writerId:'synthetic',writerGeneration:1}});
    const decoded = decodeEnvelope(JSON.stringify(envelope),{config:next,legacyConfigs:[old]});
    expect(decoded.ok).toBe(true); if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.boxes).toEqual(before.boxes);
    const changed = structuredClone(next); changed.startingState.cash += 1;
    expect(migrateLuckRules(before,old,changed).ok).toBe(false);
    const unapproved = structuredClone(next); unapproved.qualities.find(q=>q.id==='green')!.revealMs=1600;
    expect(migrateLuckRules(before,old,unapproved).ok).toBe(false);
  });

  it.each([1000, 1500, 1999])('旧入场%s毫秒的普通/v1/v2箱可实际解码，下一帧只转段不重写逐件快照', elapsed => {
    for (const version of [0, 1, 2]) {
      const old = oldConfig();
      const d = driver(old, version === 0 ? newState(old) : version === 1 ? fresh118() : freshV2());
      if (version === 2) d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
      d.ok(version === 0 ? { type: 'BuyBox', boxTypeId: 'scrap' } : { type: 'BuyFirstRepairBox' });
      d.advance(elapsed);
      expect(d.s().boxes!.status).toBe('opening');
      const before = structuredClone(d.s());
      const envelope = buildEnvelope(before, { seq: 9, savedAt: 1, gameVersion: 'r5-old', writer: { writerId: 'synthetic', writerGeneration: 1 } });
      const decoded = decodeEnvelope(JSON.stringify(envelope), { config: sampleConfig() });
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) throw new Error(decoded.detail);
      expect(decoded.state).toEqual(before);
      const next = driver(sampleConfig(), decoded.state);
      next.advance(1);
      expect(next.s().boxes).toMatchObject({ status: 'revealing', revealIndex: 0, revealElapsedMs: 1 });
      expect(next.s().boxes!.entries).toEqual(before.boxes!.entries);
      expect(next.s().wallet).toEqual(before.wallet);
      const invalid = structuredClone(before); invalid.timers.boxOpenElapsedMs = 2000;
      expect(checkInvariants(invalid, sampleConfig()).some(e => e.includes('入场进度已满'))).toBe(true);
    }
  });

  it.each([1.5, 1.001])('品质秒数%s精确转整数毫秒，其他整数参数不放宽', seconds => {
    const raw = rawSampleConfig();
    const params = raw.params as Record<string, unknown>;
    (params.QUALITY_TABLE as Record<string, { reveal_seconds: number }>).green!.reveal_seconds = seconds;
    const r = validateConfig(raw);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.qualities.find(q => q.id === 'green')!.revealMs).toBe(Math.round(seconds * 1000));
    params.BOX_OPEN_SECONDS = 1.5;
    expect(validateConfig(raw).ok).toBe(false);
  });

  it.each([0.0001, -1, Infinity, NaN, '1.5'])('拒绝非整数毫秒/非法秒数%s', seconds => {
    const raw = rawSampleConfig();
    const params = raw.params as { QUALITY_TABLE: Record<string, { reveal_seconds: unknown }> };
    params.QUALITY_TABLE.green!.reveal_seconds = seconds;
    expect(validateConfig(raw).ok).toBe(false);
  });

  it('扫描器旧已购绿件1500ms锁定，更新配置后不变，搜箱中仍禁卸装；新入场阈值1000ms', () => {
    const old = fixedBox(oldConfig(), 'scrap', { count: 1, quality: 'green' });
    const d = driver(old, withItems(newState(old), old, [{ defId: 'scanner', slot: 'slot_1' }]));
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' }); d.advance(500);
    const snapshot = structuredClone(d.s().boxes!.entries);
    expect(snapshot[0]!.revealMs).toBe(1500);
    const next = driver(fixedBox(sampleConfig(), 'scrap', { count: 1, quality: 'green' }), d.s());
    expect(next.send({ type: 'UninstallComponent', slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(next.s().boxes!.entries).toEqual(snapshot);
    next.advance(499); expect(next.s().boxes!.status).toBe('opening');
    next.advance(1); expect(next.s().boxes!.status).toBe('revealing');
    next.advance(1499); expect(next.s().boxes!.revealIndex).toBe(0);
    next.advance(1); expect(next.s().boxes).toBeNull();
  });

  it.each([1, 2])('v%s旧首修箱保留整表耗时与状态，拒绝新旧混搭和任意值', version => {
    const old = oldConfig();
    const d = driver(old, version === 1 ? fresh118() : freshV2());
    if (version === 2) d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    d.ok({ type: 'BuyFirstRepairBox' });
    const before = structuredClone(d.s());
    const cfg = sampleConfig();
    expect(checkInvariants(before, cfg)).toEqual([]);
    const mixed = structuredClone(before), first = mixed.boxes!.entries[0]!;
    first.revealMs = cfg.qualities.find(q => q.id === mixed.inventory.items[first.itemId]!.quality)!.revealMs;
    expect(checkInvariants(mixed, cfg).some(e => e.includes('品质耗时漂移'))).toBe(true);
    first.revealMs = 1234;
    expect(checkInvariants(mixed, cfg).some(e => e.includes('品质耗时漂移'))).toBe(true);
    const next = driver(cfg, before);
    expect(next.s()).toEqual(before);
    const total = 1000 + before.boxes!.entries.reduce((n, e) => n + e.revealMs, 0);
    next.advance(total - 1); expect(next.s().boxes).not.toBeNull();
    next.advance(1); expect(next.s().boxes).toBeNull();
  });
});
