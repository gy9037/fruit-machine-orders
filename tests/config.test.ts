import { describe, expect, it } from 'vitest';
import { INTEGER_PARAM_KEYS, nextConfigHops, STRUCTURED_PARAM_KEYS, validateConfig } from '../src/domain';
import { loadBundledConfig, loadBundledLegacyConfigs } from '../src/app/config';
import { rawSampleConfig } from './helpers';

function params(raw: Record<string, unknown>): Record<string, unknown> {
  return raw.params as Record<string, unknown>;
}

describe('配置校验骨架', () => {
  it('打包的样例配置通过校验并标记为样例', () => {
    const r = loadBundledConfig();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.isSample).toBe(true);
    expect(r.config.key).toBe('m1@m1-economy-6');
  });

  it('随包旧配置与当前配置的 migrates_from 一致；缺失时拒绝启动', () => {
    const r = loadBundledConfig();
    if (!r.ok) throw new Error(r.errors.join('\n'));
    const legacy = loadBundledLegacyConfigs(r.config);
    expect(legacy.ok).toBe(true);
    if (legacy.ok) expect(legacy.configs.map((c) => c.key)).toEqual(['m1@m1-economy-1', 'm1@m1-economy-2', 'm1@m1-economy-3', 'm1@m1-economy-4', 'm1@m1-economy-5']);
    // m1-economy-3 原文声明可从 1、2 迁入；从 1 出发的最近下一跳仍唯一（2），链为 1→2→3→4→5→6（#120／#141 R5B／G-LUCK）。
    if (legacy.ok) expect(nextConfigHops(legacy.configs, 'm1@m1-economy-1').map((c) => c.key)).toEqual(['m1@m1-economy-2']);
    // 组件效果来源恰好其一：两者都缺或同时出现都拒绝启动。
    const both = rawSampleConfig();
    params(both).COMPONENTS = [];
    expect(validateConfig(both)).toMatchObject({ ok: false });
    const none = rawSampleConfig();
    delete params(none).COMPONENT_UPGRADES;
    expect(validateConfig(none)).toMatchObject({ ok: false, errors: expect.arrayContaining(['params.COMPONENTS: 必须恰好提供 COMPONENTS 或 COMPONENT_UPGRADES 之一']) });
    const missing = loadBundledLegacyConfigs({ ...r.config, migratesFrom: ['m1@m1-economy-0'] });
    expect(missing.ok).toBe(false);
    // 逐跳链：只声明 m1-economy-2 时，它的来源 m1-economy-1 未被当前配置列出，同样拒绝启动。
    const gap = loadBundledLegacyConfigs({ ...r.config, migratesFrom: ['m1@m1-economy-2'] });
    expect(gap).toMatchObject({ ok: false, errors: ['旧配置 m1@m1-economy-2 的迁移来源未随包：m1@m1-economy-1'] });
  });

  it.each([...INTEGER_PARAM_KEYS, ...STRUCTURED_PARAM_KEYS])('缺少 %s 时拒绝启动', (key) => {
    const raw = rawSampleConfig();
    delete params(raw)[key];
    const r = validateConfig(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain(`params.${key}: 缺失`);
  });

  it.each([
    ['START_CASH 为小数', (p: Record<string, unknown>) => (p.START_CASH = 80.5), 'params.START_CASH'],
    ['BET_COIN_MINOR 为负', (p: Record<string, unknown>) => (p.BET_COIN_MINOR = -1), 'params.BET_COIN_MINOR'],
    ['MIN_BET 为字符串', (p: Record<string, unknown>) => (p.MIN_BET = '1'), 'params.MIN_BET'],
    [
      '水果价格为小数',
      (p: Record<string, unknown>) => ((p.FRUIT_PRICES as Record<string, unknown>).apple = 2.5),
      'params.FRUIT_PRICES.apple',
    ],
    [
      '停格权重为负',
      (p: Record<string, unknown>) => {
        const table = p.PROFILE_TABLE as Record<string, { slot_weights: number[] }>;
        table.baseline!.slot_weights[0] = -5;
      },
      'params.PROFILE_TABLE.baseline.slot_weights[0]',
    ],
    [
      '订单权重为小数',
      (p: Record<string, unknown>) => ((p.ORDER_TIERS as Array<Record<string, unknown>>)[0]!.weight = 0.5),
      'params.ORDER_TIERS[0].weight',
    ],
    [
      '箱子价格为负',
      (p: Record<string, unknown>) => ((p.BOX_TYPES as Array<Record<string, unknown>>)[0]!.price = -1200),
      'params.BOX_TYPES[0].price',
    ],
    [
      '最少行数为小数',
      (p: Record<string, unknown>) => ((p.BOX_TYPES as Array<Record<string, unknown>>)[0]!.min_rows = 3.5),
      'params.BOX_TYPES[0].min_rows',
    ],
    [
      '揭晓时长不足整毫秒精度',
      (p: Record<string, unknown>) => (((p.QUALITY_TABLE as Record<string, Record<string, unknown>>).gold!.reveal_seconds = 4.0001)),
      'params.QUALITY_TABLE.gold.reveal_seconds',
    ],
  ])('拒绝：%s', (_name, mutate, path) => {
    const raw = rawSampleConfig();
    mutate(params(raw));
    const r = validateConfig(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.startsWith(`${path}:`))).toBe(true);
  });

  it('根或 params 缺失时拒绝', () => {
    expect(validateConfig(null).ok).toBe(false);
    expect(validateConfig({ schema_version: 'x' }).ok).toBe(false);
  });
});
