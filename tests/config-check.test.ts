// L6：配置语义校验——任何缺参数、缺来源、非法引用都拒绝启动，不默认兜底（docs/plan/06-tech.md §5.7）。
import { describe, expect, it } from 'vitest';
import { checkGameConfig, singleBetRtpWithin, validateConfig } from '../src/domain';
import { economy3Config, rawEconomy2Config, rawEconomy3Config, rawSampleConfig, sampleConfig } from './helpers';

type Raw = Record<string, unknown>;
type Mutation = (raw: Raw, p: Raw) => void;

const list = (p: Raw, key: string): Raw[] => p[key] as Raw[];
const map = (p: Raw, key: string): Record<string, Raw> => p[key] as Record<string, Raw>;

function errorsAfter(mutate: Mutation, base: () => Raw = rawSampleConfig): string[] {
  const raw = base();
  mutate(raw, raw.params as Raw);
  const r = validateConfig(raw);
  return r.ok ? [] : r.errors;
}

describe('样例配置', () => {
  it('通过全部语义校验', () => {
    expect(checkGameConfig(sampleConfig())).toEqual([]);
  });

  it('三组 profile 的单押基础 RTP 均不超过 99%', () => {
    const c = sampleConfig();
    for (const profile of Object.values(c.machine.profiles)) {
      for (const s of c.machine.symbols) {
        expect(singleBetRtpWithin(c, profile.weights, s.id, c.components.rtpCap)).toBe(true);
      }
    }
  });
});

describe('拒绝启动', () => {
  it.each<[string, Mutation, string]>([
    ['缺 id', (raw) => delete raw.id, 'id:'],
    ['缺 version', (raw) => delete raw.version, 'version:'],
    ['未知参数（拼写错误）', (_r, p) => (p.START_CAHS = 1), 'params.START_CAHS: 未知参数'],
    ['只有 23 格', (_r, p) => list(p, 'SLOT_TABLE').pop(), 'params.SLOT_TABLE: 必须恰好 24 格'],
    [
      '格位 ID 重复',
      (_r, p) => (list(p, 'SLOT_TABLE')[1]!.id = list(p, 'SLOT_TABLE')[0]!.id),
      'params.SLOT_TABLE: 重复 ID',
    ],
    [
      '格位引用不存在的图案',
      (_r, p) => (list(p, 'SLOT_TABLE')[0]!.symbol = 'cherry'),
      'params.SLOT_TABLE[0].symbol',
    ],
    [
      '倍率不在 S1 集合',
      (_r, p) => (list(p, 'SLOT_TABLE')[21]!.multiplier = 30),
      'params.SLOT_TABLE[21].multiplier',
    ],
    [
      '某图案没有格位',
      (_r, p) => {
        for (const cell of list(p, 'SLOT_TABLE').filter((c) => c.symbol === 'apple')) {
          cell.symbol = 'orange';
          cell.multiplier = 2;
        }
      },
      'params.SLOT_TABLE: 图案 apple 没有任何格位',
    ],
    ['只有 7 个图案', (_r, p) => delete map(p, 'SYMBOL_REWARD_MAP').bar, 'params.SYMBOL_REWARD_MAP: 必须恰好 8 个图案'],
    [
      '图案映射到不存在的水果',
      (_r, p) => ((p.SYMBOL_REWARD_MAP as Raw).bell = ['apple', 'durian']),
      'params.SYMBOL_REWARD_MAP.bell: 引用了不存在的水果 durian',
    ],
    ['两个单果图案映射同一水果', (_r, p) => ((p.SYMBOL_REWARD_MAP as Raw).orange = ['apple']), '被多个单果图案映射'],
    ['图案奖励列表为空', (_r, p) => ((p.SYMBOL_REWARD_MAP as Raw).bell = []), 'params.SYMBOL_REWARD_MAP.bell: 至少需要一种奖励水果'],
    ['果篮内水果重复', (_r, p) => ((p.SYMBOL_REWARD_MAP as Raw).bell = ['apple', 'apple']), '在同一图案中重复'],
    [
      '同时提供新旧两种图案映射',
      (_r, p) => (p.SYMBOL_FRUIT_MAP = { apple: 'apple' }),
      '必须恰好提供 SYMBOL_FRUIT_MAP 或 SYMBOL_REWARD_MAP 之一',
    ],
    ['缺少图案映射', (_r, p) => delete p.SYMBOL_REWARD_MAP, '必须恰好提供 SYMBOL_FRUIT_MAP 或 SYMBOL_REWARD_MAP 之一'],
    [
      '订单要求不再产出的历史水果',
      (_r, p) => ((list(p, 'ORDER_TIERS')[1]!.needs as Raw).pear = 15),
      'params.ORDER_TIERS[1].needs.pear: 不是任何图案产出的水果',
    ],
    [
      '候选偏好是不再产出的历史水果',
      (_r, p) => (((p.CUSTOMERS as Raw).candidates as Raw[])[2]!.preference_fruit_id = 'pear'),
      'params.CUSTOMERS.candidates[2].preference_fruit_id: 不是任何图案产出的水果',
    ],
    ['migrates_from 包含自身', (raw) => (raw.migrates_from = ['m1@m1-economy-6']), 'migrates_from: 不得包含当前配置自身'],
    ['水果价格为 0', (_r, p) => ((p.FRUIT_PRICES as Raw).apple = 0), 'params.FRUIT_PRICES.apple'],
    [
      '权重全为 0',
      (_r, p) => (map(p, 'PROFILE_TABLE').baseline!.slot_weights = new Array(24).fill(0)),
      'params.PROFILE_TABLE.baseline.slot_weights: 权重和',
    ],
    [
      '权重长度与格数不符',
      (_r, p) => (map(p, 'PROFILE_TABLE').baseline!.slot_weights as number[]).pop(),
      'params.PROFILE_TABLE.baseline.slot_weights: 长度',
    ],
    [
      'profile 让单押 RTP 超过 99%',
      (_r, p) => {
        const w = map(p, 'PROFILE_TABLE').generous!.slot_weights as number[];
        w[3] = 2_000_000; // BAR120 格大幅加权
      },
      '单押 bar 的基础 RTP 超过上限',
    ],
    ['DEFAULT_PROFILE 不存在', (_r, p) => (p.DEFAULT_PROFILE = 'loose'), 'params.DEFAULT_PROFILE'],
    ['RTP 上限高于 0.99', (_r, p) => (p.COMPONENT_RTP_CAP = 0.995), 'params.COMPONENT_RTP_CAP'],
    ['RTP 上限精度过细', (_r, p) => (p.COMPONENT_RTP_CAP = 0.98765), 'params.COMPONENT_RTP_CAP'],
    ['特殊奖缺赠送表', (_r, p) => delete p.LUCK_AWARDS, 'params.LUCK_AWARDS'],
    ['槽数不是 3', (_r, p) => (p.COMPONENT_SLOTS = 2), 'params.COMPONENT_SLOTS'],
    [
      '订单引用不存在的水果或物品',
      (_r, p) => ((list(p, 'ORDER_TIERS')[0]!.needs as Raw).durian = 3),
      'params.ORDER_TIERS[0].needs.durian',
    ],
    [
      '订单需要组件',
      (_r, p) => ((list(p, 'ORDER_TIERS')[0]!.needs as Raw).scanner = 1),
      'params.ORDER_TIERS[0].needs.scanner: 订单不接收组件',
    ],
    [
      '订单需求数量为 0',
      (_r, p) => ((list(p, 'ORDER_TIERS')[0]!.needs as Raw).apple = 0),
      'params.ORDER_TIERS[0].needs.apple',
    ],
    ['初始订单数超过池上限', (_r, p) => (p.ORDER_INITIAL_COUNT = 5), 'params.ORDER_INITIAL_COUNT'],
    [
      '未知暂停上下文',
      (_r, p) => (p.ORDER_TIMER_PAUSE_CONTEXTS = ['offline', 'spinning']),
      'params.ORDER_TIMER_PAUSE_CONTEXTS[1]',
    ],
    ['箱子件数权重和为 0', (_r, p) => (list(p, 'BOX_TYPES')[0]!.counts = { '2': 0, '3': 0 }), 'params.BOX_TYPES[0].counts'],
    // #115 目录版：物品、品质与掉率来自目录；JSON 只给揭晓秒数、最少行数与收购参数。
    ['目录版箱子最少行数为 0', (_r, p) => (list(p, 'BOX_TYPES')[0]!.min_rows = 0), 'params.BOX_TYPES[0].min_rows: 必须为正'],
    ['目录版箱子带旧品质表字段', (_r, p) => (list(p, 'BOX_TYPES')[0]!.grid_cells = 12), 'params.BOX_TYPES[0].grid_cells: 目录版箱子按目录概率掉落'],
    ['目录版箱型不在目录', (_r, p) => (list(p, 'BOX_TYPES')[0]!.id = 'mystery'), 'params.BOX_TYPES[0].id: 不是目录箱型 mystery'],
    ['目录版品质表带占格', (_r, p) => (map(p, 'QUALITY_TABLE').gray!.cells = 1), 'params.QUALITY_TABLE.gray.cells: 目录版品质表只含 reveal_seconds'],
    ['目录版缺金品质', (_r, p) => delete map(p, 'QUALITY_TABLE').gold, 'items.slotted_optical_sensor.quality: 引用了不存在的品质 gold'],
    ['只有 ITEM_CATALOG 没有 SHOP_BUYBACK', (_r, p) => delete p.SHOP_BUYBACK, 'params.SHOP_BUYBACK: 与 ITEM_CATALOG 必须同时出现'],
    ['目录标识不是随包目录', (_r, p) => ((p.ITEM_CATALOG as Raw).id = 'catalog-999'), 'params.ITEM_CATALOG.id: 只支持随包目录 catalog-111'],
    [
      '收购报价不是整数最小单位',
      (_r, p) => ((p.SHOP_BUYBACK as Raw).factors = [{ num: 1, den: 3, weight: 1 }]),
      '不是整数最小单位',
    ],
    ['每轮行数超过池大小', (_r, p) => ((p.SHOP_BUYBACK as Raw).rows = 38), 'shop.activePool: 每轮 38 行超过池大小 37'],
    ['收购刷新为 0', (_r, p) => ((p.SHOP_BUYBACK as Raw).refresh_seconds = 0), 'params.SHOP_BUYBACK.refresh_seconds: 必须为正'],
    ['收购系数分母为 0', (_r, p) => ((p.SHOP_BUYBACK as Raw).factors = [{ num: 1, den: 0, weight: 1 }]), 'params.SHOP_BUYBACK.factors[0]: 系数分母必须为正'],
    ['收购系数权重和为 0', (_r, p) => ((p.SHOP_BUYBACK as Raw).factors = [{ num: 1, den: 1, weight: 0 }]), 'params.SHOP_BUYBACK.factors: 权重和必须 > 0'],
    ['收购缺 source', (_r, p) => delete (p.SHOP_BUYBACK as Raw).source, 'params.SHOP_BUYBACK.source'],
    ['仓库容量为 0', (_r, p) => (p.WAREHOUSE_CAP = 0), 'params.WAREHOUSE_CAP'],
    ['尾数策略未知', (_r, p) => (p.REWARD_REMAINDER_POLICY = 'round'), 'params.REWARD_REMAINDER_POLICY'],
  ])('%s', (_name, mutate, expected) => {
    const errors = errorsAfter(mutate);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes(expected)), errors.join('\n')).toBe(true);
  });

  // 旧组件格式（m1-economy-3 及更早，COMPONENTS 每局 cost 折扣）仍须完整校验：旧档迁移前按旧配置证明原档自洽（#120）。
  it.each<[string, Mutation, string]>([
    ['组件品质与目录不一致', (_r, p) => (list(p, 'COMPONENTS')[0]!.quality = 'blue'), 'params.COMPONENTS[0].quality: 与目录品质 green 不一致'],
    ['组件名称与目录不一致', (_r, p) => (list(p, 'COMPONENTS')[0]!.label = '省电板'), 'params.COMPONENTS[0].label: 与目录名称 节能电路 不一致'],
    ['组件不是目录增强件', (_r, p) => (list(p, 'COMPONENTS')[0]!.id = 'turbo'), 'params.COMPONENTS[0].id: 不是目录增强件 turbo'],
    ['缺目录增强件的现行效果', (_r, p) => list(p, 'COMPONENTS').splice(7, 1), 'params.COMPONENTS: 缺目录增强件 scanner 的现行效果'],
    [
      '导向组件引用不存在的图案',
      (_r, p) => (list(p, 'COMPONENTS')[3]!.weight_symbol = 'cherry'),
      'items.apple_focus.weight',
    ],
    ['组件费用系数越界', (_r, p) => (list(p, 'COMPONENTS')[1]!.cost_bp = 13000), 'items.bulk.cost'],
    ['组件未知字段', (_r, p) => (list(p, 'COMPONENTS')[0]!.yeild_bp = 1), 'params.COMPONENTS[0].yeild_bp: 未知组件字段'],
    ['组件没有效果', (_r, p) => delete list(p, 'COMPONENTS')[2]!.recycle_bp, 'params.COMPONENTS[2]: 组件没有任何效果字段'],
  ])('旧组件配置：%s', (_name, mutate, expected) => {
    const errors = errorsAfter(mutate, rawEconomy3Config);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes(expected)), errors.join('\n')).toBe(true);
  });

  // 旧品质表格式（m1-economy-1/2）仍须完整校验：旧档迁移前按旧配置证明原档自洽。
  it.each<[string, Mutation, string]>([
    [
      '箱子品质引用不存在',
      (_r, p) => ((list(p, 'BOX_TYPES')[0]!.quality_weights as Raw).gold = 5),
      'params.BOX_TYPES[0].quality_weights.gold',
    ],
    [
      '箱子缺某品质的组件概率',
      (_r, p) => delete (list(p, 'BOX_TYPES')[0]!.component_bp as Raw).blue,
      'params.BOX_TYPES[0].component_bp.blue',
    ],
    [
      '组件概率 > 100%',
      (_r, p) => ((list(p, 'BOX_TYPES')[0]!.component_bp as Raw).blue = 10001),
      'params.BOX_TYPES[0].component_bp.blue',
    ],
    [
      '灰品质有组件概率但没有灰组件',
      (_r, p) => ((list(p, 'BOX_TYPES')[0]!.component_bp as Raw).gray = 100),
      '该品质没有任何组件定义',
    ],
    ['箱格放不下最大件数×最大占格', (_r, p) => (list(p, 'BOX_TYPES')[0]!.grid_cells = 11), 'params.BOX_TYPES[0].grid_cells'],
    ['组件引用不存在的品质', (_r, p) => (list(p, 'COMPONENTS')[0]!.quality = 'gold'), 'items.efficiency.quality'],
    ['旧品质表缺杂物价', (_r, p) => delete map(p, 'QUALITY_TABLE').gray!.junk_price, 'params.QUALITY_TABLE.gray.junk_price'],
    ['只有 SHOP_BUYBACK 没有 ITEM_CATALOG', (_r, p) => (p.SHOP_BUYBACK = {}), 'params.ITEM_CATALOG: 与 SHOP_BUYBACK 必须同时出现'],
  ])('旧品质表配置：%s', (_name, mutate, expected) => {
    const errors = errorsAfter(mutate, rawEconomy2Config);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes(expected)), errors.join('\n')).toBe(true);
  });
});

describe('provenance 覆盖概率与倍率', () => {
  it.each<[string, Mutation, string]>([
    ['格位缺 source', (_r, p) => delete list(p, 'SLOT_TABLE')[5]!.source, 'params.SLOT_TABLE[5].source'],
    [
      '格位 source 无来源标签',
      (_r, p) => (list(p, 'SLOT_TABLE')[5]!.source = '原厂倍率'),
      'provenance.machine.cells.apple_small.multiplier: 来源缺少标签',
    ],
    [
      'profile 缺 source',
      (_r, p) => delete map(p, 'PROFILE_TABLE').baseline!.source,
      'params.PROFILE_TABLE.baseline.source',
    ],
    ['升级规则缺 source', (_r, p) => delete (p.COMPONENT_UPGRADES as Raw).source, 'params.COMPONENT_UPGRADES.source'],
    ['旧版路径缺 source', (_r, p) => delete ((p.COMPONENT_UPGRADES as Raw).legacy_paths as Raw[])[0]!.source, 'params.COMPONENT_UPGRADES.legacy_paths[0].source'],
    [
      '缺 default_numeric（箱子、订单、杂物权重无来源）',
      (raw) => delete (raw.source_policy as Raw).default_numeric,
      'provenance.source_policy.default_numeric',
    ],
    ['缺 source_policy', (raw) => delete raw.source_policy, 'source_policy: 必须是对象'],
  ])('%s → 拒绝', (_name, mutate, expected) => {
    const errors = errorsAfter(mutate);
    expect(errors.some((e) => e.includes(expected)), errors.join('\n')).toBe(true);
  });

  it('旧组件配置：组件缺 source → 拒绝', () => {
    const errors = errorsAfter((_r, p) => delete list(p, 'COMPONENTS')[0]!.source, rawEconomy3Config);
    expect(errors.some((e) => e.includes('params.COMPONENTS[0].source')), errors.join('\n')).toBe(true);
  });
});

// #108 抽出 checkComponentEffect 后，checkGameConfig 原有直接调用与 adapter 路径行为、错误文本与顺序不变。
// 逐件效果只存在于旧组件配置（#120 起生产组件效果来自路径等级表），故以 m1-economy-3 回归。
describe('组件效果校验抽取回归', () => {
  const itemErrors = (errors: string[]): string[] => errors.filter((e) => e.startsWith('items.'));

  it('直接调用：效果对象带附加 label 仍接受（新严格形状检查只在强化编译边界）', () => {
    const c = economy3Config();
    const def = c.items.find((i) => i.id === 'recycler')!;
    const e = { kind: 'recycle' as const, ratio: { num: 1, den: 1 }, label: 'annotation' };
    def.effects = [e];
    expect(checkGameConfig(c)).toEqual([]);
  });

  it('直接调用：非 adapter 形状的负分子保持原接受行为', () => {
    const c = economy3Config();
    c.items.find((i) => i.id === 'recycler')!.effects = [{ kind: 'reveal', ratio: { num: -1, den: 1 } }];
    expect(checkGameConfig(c)).toEqual([]);
  });

  it('直接调用：零系数、越界与引用错误按原文本与顺序报告', () => {
    const c = economy3Config();
    c.items.find((i) => i.id === 'efficiency')!.effects = [
      { kind: 'cost', ratio: { num: 0, den: 10000 } },
      { kind: 'yield', ratio: { num: 20000, den: 10000 } },
      { kind: 'weight', symbolId: 'cherry', ratio: { num: 0, den: 10000 } },
    ];
    expect(itemErrors(checkGameConfig(c))).toEqual([
      'items.efficiency.cost: 系数必须 > 0',
      'items.efficiency.cost: 超出 COMPONENT_COST_BP_BOUNDS',
      'items.efficiency.yield: 超出 COMPONENT_YIELD_BP_BOUNDS',
      'items.efficiency.weight: 系数必须 > 0',
      'items.efficiency.weight: 引用了不存在的图案 cherry',
    ]);
  });

  it.each<[string, Mutation, string[]]>([
    ['零系数', (_r, p) => (list(p, 'COMPONENTS')[2]!.recycle_bp = 0), ['items.recycler.recycle: 系数必须 > 0']],
    ['产出越界', (_r, p) => (list(p, 'COMPONENTS')[1]!.yield_bp = 11501), ['items.bulk.yield: 超出 COMPONENT_YIELD_BP_BOUNDS']],
    ['费用越界', (_r, p) => (list(p, 'COMPONENTS')[0]!.cost_bp = 8999), ['items.efficiency.cost: 超出 COMPONENT_COST_BP_BOUNDS']],
    [
      '导向引用不存在',
      (_r, p) => (list(p, 'COMPONENTS')[3]!.weight_symbol = 'cherry'),
      ['items.apple_focus.weight: 引用了不存在的图案 cherry'],
    ],
  ])('adapter 路径：%s', (_name, mutate, expected) => {
    expect(itemErrors(errorsAfter(mutate, rawEconomy3Config))).toEqual(expected);
  });
});

// #208 abnormal but adapter-accepted safe integers must be diagnosed, never escape validation.
it('#208 reports an unsafe payout product instead of throwing from validateConfig', () => {
  const raw = rawSampleConfig();
  (raw.params as Raw).SCORE_VALUE_MINOR = Number.MAX_SAFE_INTEGER;
  expect(() => validateConfig(raw)).not.toThrow();
  const result = validateConfig(raw);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.errors.some(e => e.includes('SCORE_VALUE_MINOR') && e.includes('安全整数'))).toBe(true);
});

it('#208 safely rejects unsafe yield products in the shared expectation kernel', async () => {
  const { singleBetExpectedValue } = await import('../src/domain/rtp');
  const c = sampleConfig();
  expect(singleBetExpectedValue(c, c.machine.stopWeights.weights, 'apple', 1, { num: Number.MAX_SAFE_INTEGER, den: Number.MAX_SAFE_INTEGER })).toBeNull();
});
