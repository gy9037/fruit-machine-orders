// #108 强化升级底座：路径／等级／升级边编译校验、查询、同族互斥与追加扩展差异。
// 全部为虚构测试输入：材料 ID、路径与等级系数都不是候选生产数据，不代表已批准配方。
import { describe, expect, it } from 'vitest';
import { BP_DEN, checkGameConfig, compileUpgradeCatalog, diffUpgradeCatalogs, scaleFloor } from '../src/domain';
import type { ComponentEffect, UpgradeCatalog, UpgradeConfig } from '../src/domain';
import { economy3Config } from './helpers';

// #108 底座以旧组件配置（每局 cost）为效果校验上下文；#120 生产升级模式只接受 credit_cost，另见 upgrades-120。
const config = economy3Config();
/** 注入的虚构材料目录。 */
const ITEM_IDS = ['fx_wire', 'fx_gear', 'fx_chip', 'fx_lens'];
const ctx = { config, itemIds: ITEM_IDS };

const cost = (bp: number): ComponentEffect => ({ kind: 'cost', ratio: { num: bp, den: 10000 } });
const yld = (bp: number): ComponentEffect => ({ kind: 'yield', ratio: { num: bp, den: 10000 } });

/** 旧节能单级（无升级边）与新节能三级同族；bulk 另一族，效果类别与节能相同。 */
function base(): UpgradeConfig {
  return {
    paths: [
      { id: 'efficiency', familyId: 'efficiency', levels: [{ level: 1, effects: [cost(9000), yld(8500)] }] },
      {
        id: 'efficiency_mk2',
        familyId: 'efficiency',
        levels: [
          { level: 1, effects: [cost(9600), yld(9400)] },
          { level: 2, effects: [cost(9400), yld(9200)] },
          { level: 3, effects: [cost(9200), yld(9000)] },
        ],
      },
      {
        id: 'bulk',
        familyId: 'bulk',
        levels: [
          { level: 1, effects: [cost(12000), yld(11500)] },
          { level: 2, effects: [cost(11800), yld(11500)] },
          { level: 3, effects: [cost(11600), yld(11500)] },
        ],
      },
    ],
    edges: [
      { pathId: 'efficiency_mk2', from: 1, to: 2, recipe: [{ itemId: 'fx_wire', qty: 2 }] },
      {
        pathId: 'efficiency_mk2',
        from: 2,
        to: 3,
        recipe: [
          { itemId: 'fx_wire', qty: 3 },
          { itemId: 'fx_chip', qty: 1 },
        ],
      },
      { pathId: 'bulk', from: 1, to: 2, recipe: [{ itemId: 'fx_gear', qty: 2 }] },
      { pathId: 'bulk', from: 2, to: 3, recipe: [{ itemId: 'fx_gear', qty: 4 }] },
    ],
  };
}

function compile(input: UpgradeConfig = base()): UpgradeCatalog {
  const r = compileUpgradeCatalog(input, ctx);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.catalog;
}

function errorsOf(mutate: (c: UpgradeConfig) => void, itemIds: string[] = ITEM_IDS): string[] {
  const input = base();
  mutate(input);
  const r = compileUpgradeCatalog(input, { config, itemIds });
  return r.ok ? [] : r.errors;
}

/** 绕过类型构造非法外部输入。 */
const loose = (value: unknown): never => value as never;

describe('合法三级路径查询', () => {
  it('按路径与等级查效果表和下一级配方', () => {
    const cat = compile();
    // 系数编译时约分：9400/10000 → 47/50，9200/10000 → 23/25。
    expect(cat.levelEffects({ pathId: 'efficiency_mk2', level: 2 })).toEqual({
      ok: true,
      effects: [
        { kind: 'cost', ratio: { num: 47, den: 50 } },
        { kind: 'yield', ratio: { num: 23, den: 25 } },
      ],
    });
    expect(cat.nextUpgrade({ pathId: 'efficiency_mk2', level: 2 })).toEqual({
      ok: true,
      next: {
        from: { pathId: 'efficiency_mk2', level: 2 },
        to: { pathId: 'efficiency_mk2', level: 3 },
        recipe: [
          { itemId: 'fx_wire', qty: 3 },
          { itemId: 'fx_chip', qty: 1 },
        ],
      },
    });
  });

  it('最高级与旧节能明确不可升级，并与未知路径／等级区分', () => {
    const cat = compile();
    expect(cat.nextUpgrade({ pathId: 'efficiency_mk2', level: 3 })).toEqual({ ok: true, next: null });
    expect(cat.nextUpgrade({ pathId: 'efficiency', level: 1 })).toEqual({ ok: true, next: null });
    expect(cat.nextUpgrade({ pathId: 'efficiency_mk9', level: 1 })).toMatchObject({ ok: false, error: 'unknown_path' });
    expect(cat.nextUpgrade({ pathId: 'efficiency', level: 2 })).toMatchObject({ ok: false, error: 'unknown_level' });
    expect(cat.levelEffects({ pathId: 'bulk', level: 4 })).toMatchObject({ ok: false, error: 'unknown_level' });
    expect(cat.levelEffects({ pathId: 'nope', level: 1 })).toMatchObject({ ok: false, error: 'unknown_path' });
  });

  it('不按公式推算：等级数完全由配置决定', () => {
    const input = base();
    input.paths.push({ id: 'solo', familyId: 'solo', levels: [{ level: 1, effects: [cost(10000)] }] });
    const cat = compile(input);
    expect(cat.nextUpgrade({ pathId: 'solo', level: 1 })).toEqual({ ok: true, next: null });
    expect(cat.levelEffects({ pathId: 'solo', level: 2 })).toMatchObject({ ok: false, error: 'unknown_level' });
  });

  it('不改变输入，返回值与内部索引不可修改', () => {
    const input = base();
    const before = structuredClone(input);
    const cat = compile(input);
    expect(input).toEqual(before);

    // 编译后改输入不影响索引。
    input.paths[1]!.levels[0]!.effects[0] = cost(12000);
    input.edges[0]!.recipe[0]!.qty = 99;
    expect(cat.levelEffects({ pathId: 'efficiency_mk2', level: 1 })).toEqual({
      ok: true,
      effects: [
        { kind: 'cost', ratio: { num: 24, den: 25 } },
        { kind: 'yield', ratio: { num: 47, den: 50 } },
      ],
    });

    const fx = cat.levelEffects({ pathId: 'efficiency_mk2', level: 1 });
    const next = cat.nextUpgrade({ pathId: 'efficiency_mk2', level: 1 });
    if (!fx.ok || !next.ok || next.next === null) throw new Error('unexpected');
    expect(() => {
      (fx.effects as ComponentEffect[]).push(cost(9000));
    }).toThrow(TypeError);
    expect(() => {
      (next.next!.recipe[0] as { qty: number }).qty = 1;
    }).toThrow(TypeError);
    expect(() => {
      (cat.config.paths as unknown[]).length = 0;
    }).toThrow(TypeError);
    expect(Object.isFrozen(cat)).toBe(true);
    expect(cat.nextUpgrade({ pathId: 'efficiency_mk2', level: 1 })).toMatchObject({ next: { recipe: [{ itemId: 'fx_wire', qty: 2 }] } });
  });

  it('编译不改变现有配置校验结果', () => {
    compile();
    expect(checkGameConfig(config)).toEqual([]);
  });
});

describe('同族互斥', () => {
  const cat = compile();
  it.each<[string, [string, number], [string, number], boolean]>([
    ['旧节能与新节能同族', ['efficiency', 1], ['efficiency_mk2', 1], true],
    ['旧节能与新节能高级同族', ['efficiency', 1], ['efficiency_mk2', 3], true],
    ['同路径不同等级', ['efficiency_mk2', 1], ['efficiency_mk2', 2], true],
    ['同路径同等级两件', ['bulk', 2], ['bulk', 2], true],
    ['节能与增产效果类别相同但不同族', ['efficiency_mk2', 3], ['bulk', 3], false],
    ['旧节能与增产', ['efficiency', 1], ['bulk', 1], false],
  ])('%s', (_name, [ap, al], [bp, bl], expected) => {
    expect(cat.exclusive({ pathId: ap, level: al }, { pathId: bp, level: bl })).toEqual({ ok: true, exclusive: expected });
    expect(cat.exclusive({ pathId: bp, level: bl }, { pathId: ap, level: al })).toEqual({ ok: true, exclusive: expected });
  });

  it('不同导向路径不因同为 weight 类别互斥', () => {
    const input = base();
    const w = (symbolId: string): ComponentEffect => ({ kind: 'weight', symbolId, ratio: { num: 10600, den: 10000 } });
    input.paths.push(
      { id: 'apple_focus', familyId: 'apple_focus', levels: [{ level: 1, effects: [w('apple')] }] },
      { id: 'orange_focus', familyId: 'orange_focus', levels: [{ level: 1, effects: [w('orange')] }] },
    );
    const c = compile(input);
    expect(c.exclusive({ pathId: 'apple_focus', level: 1 }, { pathId: 'orange_focus', level: 1 })).toEqual({ ok: true, exclusive: false });
  });

  it('findConflict 报告第一对冲突，跨族组合无冲突，未知件优先报错', () => {
    expect(
      cat.findConflict([
        { pathId: 'bulk', level: 1 },
        { pathId: 'efficiency', level: 1 },
        { pathId: 'efficiency_mk2', level: 2 },
      ]),
    ).toEqual({ ok: true, conflict: [{ pathId: 'efficiency', level: 1 }, { pathId: 'efficiency_mk2', level: 2 }] });
    expect(cat.findConflict([{ pathId: 'bulk', level: 3 }, { pathId: 'efficiency_mk2', level: 3 }])).toEqual({ ok: true, conflict: null });
    expect(
      cat.findConflict([
        { pathId: 'bulk', level: 1 },
        { pathId: 'bulk', level: 2 },
        { pathId: 'ghost', level: 1 },
      ]),
    ).toMatchObject({ ok: false, error: 'unknown_path' });
    expect(cat.exclusive({ pathId: 'bulk', level: 9 }, { pathId: 'bulk', level: 1 })).toMatchObject({ ok: false, error: 'unknown_level' });
  });
});

describe('扩展兼容', () => {
  /** 新节能追加第 4 级与 3→4 边，另加新方向路径。 */
  function extended(): UpgradeConfig {
    const input = base();
    input.paths[1]!.levels.push({ level: 4, effects: [cost(9000), yld(8800)] });
    input.paths.push({
      id: 'recycler_mk2',
      familyId: 'recycler',
      levels: [
        { level: 1, effects: [{ kind: 'recycle', ratio: { num: 10100, den: 10000 } }] },
        { level: 2, effects: [{ kind: 'recycle', ratio: { num: 10200, den: 10000 } }] },
      ],
    });
    input.edges.push(
      { pathId: 'efficiency_mk2', from: 3, to: 4, recipe: [{ itemId: 'fx_lens', qty: 1 }] },
      { pathId: 'recycler_mk2', from: 1, to: 2, recipe: [{ itemId: 'fx_chip', qty: 2 }] },
    );
    return input;
  }

  it('虚构四级与新方向可用，旧值与已有配方保留，追加不算漂移', () => {
    const prev = compile();
    const next = compile(extended());
    expect(diffUpgradeCatalogs(prev, next)).toEqual([]);
    expect(next.nextUpgrade({ pathId: 'efficiency_mk2', level: 3 })).toMatchObject({
      ok: true,
      next: { to: { pathId: 'efficiency_mk2', level: 4 }, recipe: [{ itemId: 'fx_lens', qty: 1 }] },
    });
    expect(next.nextUpgrade({ pathId: 'efficiency_mk2', level: 4 })).toEqual({ ok: true, next: null });
    for (const level of [1, 2, 3]) {
      expect(next.levelEffects({ pathId: 'efficiency_mk2', level })).toEqual(prev.levelEffects({ pathId: 'efficiency_mk2', level }));
      expect(next.nextUpgrade({ pathId: 'bulk', level })).toEqual(prev.nextUpgrade({ pathId: 'bulk', level }));
    }
    expect(next.exclusive({ pathId: 'recycler_mk2', level: 2 }, { pathId: 'efficiency_mk2', level: 4 })).toEqual({ ok: true, exclusive: false });
  });

  it('同值不同写法与条目重排不误判', () => {
    const input = extended();
    input.paths[1]!.levels[0]!.effects = [yld(9400), { kind: 'cost', ratio: { num: 48, den: 50 } }];
    input.edges[1]!.recipe.reverse();
    input.paths.reverse();
    input.edges.reverse();
    expect(diffUpgradeCatalogs(compile(), compile(input))).toEqual([]);
  });

  it.each<[string, (c: UpgradeConfig) => void, unknown[]]>([
    ['删除旧路径', (c) => c.paths.splice(0, 1), [{ kind: 'path_removed', pathId: 'efficiency' }]],
    [
      '旧路径改族（身份漂移）',
      (c) => (c.paths[0]!.familyId = 'legacy'),
      [{ kind: 'family_changed', pathId: 'efficiency', from: 'efficiency', to: 'legacy' }],
    ],
    [
      '覆盖旧等级效果',
      (c) => (c.paths[1]!.levels[1]!.effects = [cost(9300), yld(9200)]),
      [{ kind: 'effects_changed', pathId: 'efficiency_mk2', level: 2 }],
    ],
    [
      '删除旧等级效果项',
      (c) => c.paths[2]!.levels[0]!.effects.pop(),
      [{ kind: 'effects_changed', pathId: 'bulk', level: 1 }],
    ],
    [
      '删除最高级及其边',
      (c) => {
        c.paths[2]!.levels.pop();
        c.edges.splice(3, 1);
      },
      [
        { kind: 'level_removed', pathId: 'bulk', level: 3 },
        { kind: 'edge_removed', pathId: 'bulk', from: 2 },
      ],
    ],
    [
      '改已有配方数量',
      (c) => (c.edges[2]!.recipe[0]!.qty = 3),
      [{ kind: 'recipe_changed', pathId: 'bulk', from: 1 }],
    ],
    [
      '给已有配方加材料',
      (c) => c.edges[2]!.recipe.push({ itemId: 'fx_chip', qty: 1 }),
      [{ kind: 'recipe_changed', pathId: 'bulk', from: 1 }],
    ],
    [
      '换已有配方材料',
      (c) => (c.edges[0]!.recipe[0]!.itemId = 'fx_gear'),
      [{ kind: 'recipe_changed', pathId: 'efficiency_mk2', from: 1 }],
    ],
  ])('报告漂移：%s', (_name, mutate, expected) => {
    const input = extended();
    mutate(input);
    expect(diffUpgradeCatalogs(compile(extended()), compile(input))).toEqual(expected);
  });

  it('路径改名不等于保留：旧 ID 报删除', () => {
    const input = base();
    input.paths[1]!.id = 'efficiency_v2';
    for (const e of input.edges) if (e.pathId === 'efficiency_mk2') e.pathId = 'efficiency_v2';
    const drift = diffUpgradeCatalogs(compile(), compile(input));
    expect(drift).toContainEqual({ kind: 'path_removed', pathId: 'efficiency_mk2' });
    expect(drift).toContainEqual({ kind: 'edge_removed', pathId: 'efficiency_mk2', from: 1 });
  });
});

describe('非法配置拒绝', () => {
  it.each<[string, (c: UpgradeConfig) => void, string]>([
    // 路径与族
    ['重复路径 ID', (c) => c.paths.push(structuredClone(c.paths[0]!)), 'upgrades.paths[3].id: 重复路径 ID efficiency'],
    ['空路径 ID', (c) => (c.paths[0]!.id = ''), 'upgrades.paths[0].id: 必须是非空字符串'],
    ['缺互斥族', (c) => delete (c.paths[0] as Partial<UpgradePathShape>).familyId, 'upgrades.paths[0].familyId: 必须是非空字符串'],
    ['路径未知字段', (c) => Object.assign(c.paths[0]!, { quality: 'green' }), 'upgrades.paths[0].quality: 未知字段'],
    ['顶层未知字段', (c) => Object.assign(c, { formula: 'linear' }), 'upgrades.formula: 未知字段'],
    ['paths 不是数组', (c) => (c.paths = loose({})), 'upgrades.paths: 必须是数组'],
    // 等级
    ['没有等级', (c) => (c.paths[0]!.levels = []), 'upgrades.paths[0].levels: 至少需要一个等级'],
    ['等级为 0', (c) => (c.paths[0]!.levels[0]!.level = 0), 'upgrades.paths[0].levels[0].level: 必须是正整数'],
    ['等级为小数', (c) => (c.paths[1]!.levels[1]!.level = 1.5), 'upgrades.paths[1].levels[1].level: 必须是正整数'],
    ['等级为字符串', (c) => (c.paths[1]!.levels[1]!.level = loose('2')), 'upgrades.paths[1].levels[1].level: 必须是正整数'],
    ['重复等级', (c) => (c.paths[1]!.levels[2]!.level = 2), 'upgrades.paths[1].levels[2].level: 重复等级 2'],
    ['缺级', (c) => c.paths[1]!.levels.splice(1, 1), 'upgrades.paths[1].levels: 缺少等级 2'],
    ['不从 1 起', (c) => (c.paths[0]!.levels[0]!.level = 2), 'upgrades.paths[0].levels: 缺少等级 1'],
    // 效果：复用现有组件效果规则
    ['等级无效果', (c) => (c.paths[0]!.levels[0]!.effects = []), 'upgrades.paths[0].levels[0].effects: 至少需要一条效果'],
    [
      '未知效果类型',
      (c) => (c.paths[0]!.levels[0]!.effects = [loose({ kind: 'luck', ratio: { num: 1, den: 1 } })]),
      'upgrades.paths[0].levels[0].effects[0]: 未知效果类型 "luck"',
    ],
    [
      '效果多余字段',
      (c) => (c.paths[0]!.levels[0]!.effects = [loose({ kind: 'cost', ratio: { num: 9000, den: 10000 }, symbolId: 'apple' })]),
      'upgrades.paths[0].levels[0].effects[0].symbolId: 未知字段',
    ],
    [
      '导向引用不存在的图案',
      (c) => (c.paths[0]!.levels[0]!.effects = [{ kind: 'weight', symbolId: 'cherry', ratio: { num: 10600, den: 10000 } }]),
      'upgrades.paths[0].levels[0].effects[0]: 引用了不存在的图案 cherry',
    ],
    ['系数为 0', (c) => (c.paths[0]!.levels[0]!.effects = [cost(0)]), 'upgrades.paths[0].levels[0].effects[0]: 系数必须 > 0'],
    [
      '系数分母为 0',
      (c) => (c.paths[0]!.levels[0]!.effects = [{ kind: 'recycle', ratio: { num: 1, den: 0 } }]),
      'upgrades.paths[0].levels[0].effects[0].ratio: 必须是分母为正的非负安全整数分数',
    ],
    ['费用越界', (c) => (c.paths[2]!.levels[2]!.effects = [cost(12001)]), 'upgrades.paths[2].levels[2].effects[0]: 超出 COMPONENT_COST_BP_BOUNDS'],
    ['产出越界', (c) => (c.paths[1]!.levels[2]!.effects = [yld(8499)]), 'upgrades.paths[1].levels[2].effects[0]: 超出 COMPONENT_YIELD_BP_BOUNDS'],
    [
      '同级重复效果',
      (c) => c.paths[0]!.levels[0]!.effects.push(cost(9500)),
      'upgrades.paths[0].levels[0].effects[2]: 同一等级重复效果 cost',
    ],
    // 升级边
    ['边引用未知路径', (c) => (c.edges[0]!.pathId = 'ghost'), 'upgrades.edges[0].pathId: 引用了不存在的路径 "ghost"'],
    ['跳级 1→3', (c) => (c.edges[0]!.to = 3), 'upgrades.edges[0].to: 只允许相邻升级 1→2，实际 1→3'],
    ['降级 2→1', (c) => Object.assign(c.edges[1]!, { from: 2, to: 1 }), 'upgrades.edges[1].to: 只允许相邻升级 2→3，实际 2→1'],
    [
      '多出边指向不存在等级',
      (c) => c.edges.push({ pathId: 'bulk', from: 3, to: 4, recipe: [{ itemId: 'fx_gear', qty: 1 }] }),
      'upgrades.edges[4].to: 路径 bulk 没有目标等级 4',
    ],
    [
      '旧节能多出边',
      (c) => c.edges.push({ pathId: 'efficiency', from: 1, to: 2, recipe: [{ itemId: 'fx_gear', qty: 1 }] }),
      'upgrades.edges[4].to: 路径 efficiency 没有目标等级 2',
    ],
    ['边起点非法', (c) => (c.edges[0]!.from = 0), 'upgrades.edges[0].from: 必须是正整数'],
    [
      '重复升级边',
      (c) => c.edges.push(structuredClone(c.edges[0]!)),
      'upgrades.edges[4]: 重复升级边 efficiency_mk2 1→2',
    ],
    ['断链', (c) => c.edges.splice(1, 1), 'upgrades.edges: 路径 efficiency_mk2 缺少升级边 2→3'],
    ['边未知字段', (c) => Object.assign(c.edges[0]!, { cost: 100 }), 'upgrades.edges[0].cost: 未知字段'],
    // 配方
    ['空配方', (c) => (c.edges[0]!.recipe = []), 'upgrades.edges[0].recipe: 至少需要一种材料'],
    ['未知材料', (c) => (c.edges[0]!.recipe[0]!.itemId = 'fx_unobtainium'), 'upgrades.edges[0].recipe[0].itemId: 引用了不存在的物品 fx_unobtainium'],
    [
      '重复材料',
      (c) => c.edges[1]!.recipe.push({ itemId: 'fx_wire', qty: 1 }),
      'upgrades.edges[1].recipe[2].itemId: 重复材料 fx_wire',
    ],
    ['数量为 0', (c) => (c.edges[0]!.recipe[0]!.qty = 0), 'upgrades.edges[0].recipe[0].qty: 必须是正整数'],
    ['数量为负', (c) => (c.edges[0]!.recipe[0]!.qty = -1), 'upgrades.edges[0].recipe[0].qty: 必须是正整数'],
    ['数量为小数', (c) => (c.edges[0]!.recipe[0]!.qty = 1.5), 'upgrades.edges[0].recipe[0].qty: 必须是正整数'],
    ['数量超出安全整数', (c) => (c.edges[0]!.recipe[0]!.qty = 2 ** 53), 'upgrades.edges[0].recipe[0].qty: 必须是正整数'],
    [
      '配方含金额字段',
      (c) => Object.assign(c.edges[0]!.recipe[0]!, { priceMinor: 100 }),
      'upgrades.edges[0].recipe[0].priceMinor: 未知字段',
    ],
  ])('%s', (_name, mutate, expected) => {
    const errors = errorsOf(mutate);
    expect(errors.some((e) => e.startsWith(expected)), errors.join('\n')).toBe(true);
  });

  it('材料引用以注入目录为准，不内置物品', () => {
    expect(errorsOf(() => {}, ['fx_wire', 'fx_gear'])).toEqual(['upgrades.edges[1].recipe[1].itemId: 引用了不存在的物品 fx_chip']);
    // 现有配置物品 ID 同样只在注入时可用。
    const withJunk = base();
    withJunk.edges[0]!.recipe = [{ itemId: 'junk_green', qty: 1 }];
    expect(compileUpgradeCatalog(withJunk, ctx).ok).toBe(false);
    expect(compileUpgradeCatalog(withJunk, { config, itemIds: [...ITEM_IDS, ...config.items.map((i) => i.id)] }).ok).toBe(true);
  });

  it('非对象输入直接拒绝', () => {
    expect(compileUpgradeCatalog(loose(null), ctx)).toEqual({ ok: false, errors: ['upgrades: 必须是对象'] });
    expect(compileUpgradeCatalog(loose([]), ctx)).toEqual({ ok: false, errors: ['upgrades: 必须是对象'] });
  });

  it('多处错误一次全部报告，任一错误都不产出索引', () => {
    const r = compileUpgradeCatalog(
      (() => {
        const c = base();
        c.edges[0]!.recipe[0]!.qty = 0;
        c.paths[2]!.levels[0]!.effects = [cost(1)];
        return c;
      })(),
      ctx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toHaveLength(2);
  });
});

interface UpgradePathShape {
  id: string;
  familyId: string;
}

// ── 首轮双审回归（FIX-108-ROUND1）────────────────────────

describe('审查回归：缺级检查有界', () => {
  const single = (level: number): UpgradeConfig => ({
    paths: [{ id: 'x', familyId: 'x', levels: [{ level, effects: [cost(10000)] }] }],
    edges: [],
  });

  it('中等等级号只报一条缺口区间', () => {
    const r = compileUpgradeCatalog(single(1_000_000), ctx);
    expect(r).toEqual({ ok: false, errors: ['upgrades.paths[0].levels: 缺少等级 1—999999'] });
  });

  it('MAX_SAFE_INTEGER 单条等级快速结构化拒绝', () => {
    const started = performance.now();
    const r = compileUpgradeCatalog(single(Number.MAX_SAFE_INTEGER), ctx);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(r).toEqual({ ok: false, errors: [`upgrades.paths[0].levels: 缺少等级 1—${Number.MAX_SAFE_INTEGER - 1}`] });
  });

  it('多个缺口逐段报告', () => {
    const input = base();
    input.paths[1]!.levels = [
      { level: 2, effects: [cost(9600)] },
      { level: 5, effects: [cost(9600)] },
    ];
    input.edges = input.edges.filter((e) => e.pathId !== 'efficiency_mk2');
    const r = compileUpgradeCatalog(input, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toContain('upgrades.paths[1].levels: 缺少等级 1');
      expect(r.errors).toContain('upgrades.paths[1].levels: 缺少等级 3—4');
    }
  });

  it('追加新等级但没有对应升级边被拒绝', () => {
    const input = base();
    input.paths[1]!.levels.push({ level: 4, effects: [cost(9000)] });
    const r = compileUpgradeCatalog(input, ctx);
    expect(r).toEqual({ ok: false, errors: ['upgrades.edges: 路径 efficiency_mk2 缺少升级边 3→4'] });
  });
});

describe('审查回归：规范数据重建', () => {
  it('ratio 内未知字段拒绝', () => {
    const errors = errorsOf((c) => {
      c.paths[0]!.levels[0]!.effects = [loose({ kind: 'cost', ratio: { num: 9000, den: 10000, bp: 9500 } })];
    });
    expect(errors).toContain('upgrades.paths[0].levels[0].effects[0].ratio.bp: 未知字段');
  });

  it.each<[string, (c: UpgradeConfig) => void, string]>([
    ['稀疏 effects 只有空洞', (c) => (c.paths[0]!.levels[0]!.effects = loose(new Array(1))), 'upgrades.paths[0].levels[0].effects[0]: 效果必须是对象'],
    ['稀疏 recipe 只有空洞', (c) => (c.edges[0]!.recipe = loose(new Array(1))), 'upgrades.edges[0].recipe[0]: 必须是对象'],
    ['稀疏 levels 只有空洞', (c) => (c.paths[0]!.levels = loose(new Array(1))), 'upgrades.paths[0].levels[0]: 必须是对象'],
    ['稀疏 edges 空洞', (c) => (c.edges = loose([c.edges[0], , c.edges[1], c.edges[2], c.edges[3]])), 'upgrades.edges[1]: 必须是对象'],
  ])('%s → 不跳过', (_name, mutate, expected) => {
    expect(errorsOf(mutate)).toContain(expected);
  });

  it('非 JSON 值返回错误而不是抛异常', () => {
    const fnRatio = (): unknown =>
      compileUpgradeCatalog(
        (() => {
          const c = base();
          c.paths[0]!.levels[0]!.effects = [loose({ kind: 'cost', ratio: { num: 9000, den: 10000, f: () => 0 } })];
          return c;
        })(),
        ctx,
      );
    expect(fnRatio).not.toThrow();
    expect(fnRatio()).toMatchObject({ ok: false, errors: ['upgrades.paths[0].levels[0].effects[0].ratio.f: 未知字段'] });

    const fnLevel = base();
    Object.assign(fnLevel.paths[0]!.levels[0]!, { hook: () => 0 });
    expect(compileUpgradeCatalog(fnLevel, ctx)).toEqual({ ok: false, errors: ['upgrades.paths[0].levels[0].hook: 未知字段'] });
  });

  it('数组上的附加属性不进入编译结果，也不导致 clone 异常', () => {
    const input = base();
    Object.assign(input.paths[1]!.levels[0]!.effects, { note: () => 0 });
    Object.assign(input.edges[0]!.recipe, { note: () => 0 });
    const cat = compile(input);
    const fx = cat.levelEffects({ pathId: 'efficiency_mk2', level: 1 });
    const next = cat.nextUpgrade({ pathId: 'efficiency_mk2', level: 1 });
    if (!fx.ok || !next.ok || next.next === null) throw new Error('unexpected');
    expect(Object.keys(fx.effects)).toEqual(['0', '1']);
    expect(Object.keys(next.next.recipe)).toEqual(['0']);
  });

  it('非法 to 值单独拒绝', () => {
    for (const to of [0, 1.5, '2', null]) {
      expect(errorsOf((c) => (c.edges[0]!.to = loose(to)))).toContain(`upgrades.edges[0].to: 必须是正整数，实际为 ${JSON.stringify(to)}`);
    }
  });
});

describe('审查回归：findConflict 不冻结调用方数据', () => {
  it('类型合法的附加 metadata 仍可修改，结果只含自身字段', () => {
    const cat = compile();
    const metadata = { selected: false };
    const a = { pathId: 'bulk', level: 1, metadata };
    const b = { pathId: 'bulk', level: 2 };
    const r = cat.findConflict([a, b]);
    expect(r).toEqual({ ok: true, conflict: [{ pathId: 'bulk', level: 1 }, { pathId: 'bulk', level: 2 }] });
    if (r.ok && r.conflict !== null) expect(Object.keys(r.conflict[0])).toEqual(['pathId', 'level']);
    expect(Object.isFrozen(metadata)).toBe(false);
    expect(Object.isFrozen(a)).toBe(false);
    metadata.selected = true;
    a.level = 3;
    expect(metadata.selected).toBe(true);
  });
});

describe('审查回归：系数执行与兼容比较同一契约', () => {
  const singleCost = (ratio: { num: number; den: number }): UpgradeConfig => ({
    paths: [{ id: 'p', familyId: 'p', levels: [{ level: 1, effects: [{ kind: 'cost', ratio }] }] }],
    edges: [],
  });
  const executeCost = (cat: UpgradeCatalog): number => {
    const fx = cat.levelEffects({ pathId: 'p', level: 1 });
    if (!fx.ok) throw new Error('unexpected');
    return scaleFloor(BP_DEN, fx.effects[0]!.ratio);
  };

  it('1/1 与 1e12/1e12 兼容且都能真实执行', () => {
    const small = compile(singleCost({ num: 1, den: 1 }));
    const big = compile(singleCost({ num: 1e12, den: 1e12 }));
    expect(diffUpgradeCatalogs(small, big)).toEqual([]);
    expect(executeCost(small)).toBe(10000);
    expect(executeCost(big)).toBe(10000);
  });

  it('9000/10000 与 9/10 编译为同一表示与同一执行结果', () => {
    const a = compile(singleCost({ num: 9000, den: 10000 }));
    const b = compile(singleCost({ num: 9, den: 10 }));
    expect(a.levelEffects({ pathId: 'p', level: 1 })).toEqual(b.levelEffects({ pathId: 'p', level: 1 }));
    expect(diffUpgradeCatalogs(a, b)).toEqual([]);
    expect(executeCost(a)).toBe(9000);
    expect(executeCost(b)).toBe(9000);
  });

  it('约分后仍无法安全执行的系数在编译时拒绝，而不是 diff 兼容后执行抛错', () => {
    const ratio = { num: 1e12 + 1, den: 1e12 };
    expect(() => scaleFloor(BP_DEN, ratio)).toThrow(RangeError);
    expect(compileUpgradeCatalog(singleCost(ratio), ctx)).toEqual({
      ok: false,
      errors: [`upgrades.paths[0].levels[0].effects[0].ratio: 约分后 ${ratio.num}/${ratio.den} 超出现有结算的安全整数范围`],
    });
  });

  it('合法夹具全部标量效果都可被 scaleFloor 执行', () => {
    const cat = compile();
    for (const path of cat.config.paths) {
      for (const level of path.levels) {
        for (const e of level.effects) if (e.kind !== 'weight') expect(() => scaleFloor(BP_DEN, e.ratio)).not.toThrow();
      }
    }
  });
});

describe('审查回归：签名无拼接碰撞', () => {
  const ids = ['a', 'b', 'a\u00001|b'];
  const withRecipe = (recipe: UpgradeConfig['edges'][number]['recipe']): UpgradeCatalog => {
    const r = compileUpgradeCatalog(
      {
        paths: [{ id: 'p', familyId: 'p', levels: [{ level: 1, effects: [cost(10000)] }, { level: 2, effects: [cost(9500)] }] }],
        edges: [{ pathId: 'p', from: 1, to: 2, recipe }],
      },
      { config, itemIds: ids },
    );
    if (!r.ok) throw new Error(r.errors.join('\n'));
    return r.catalog;
  };

  it('NUL／竖线 ID 构成的不同配方报告改动', () => {
    const prev = withRecipe([
      { itemId: 'a', qty: 1 },
      { itemId: 'b', qty: 2 },
    ]);
    const next = withRecipe([{ itemId: 'a\u00001|b', qty: 2 }]);
    expect(diffUpgradeCatalogs(prev, next)).toEqual([{ kind: 'recipe_changed', pathId: 'p', from: 1 }]);
  });

  it('普通重排仍等价', () => {
    const prev = withRecipe([
      { itemId: 'a', qty: 1 },
      { itemId: 'a\u00001|b', qty: 2 },
    ]);
    const next = withRecipe([
      { itemId: 'a\u00001|b', qty: 2 },
      { itemId: 'a', qty: 1 },
    ]);
    expect(diffUpgradeCatalogs(prev, next)).toEqual([]);
  });
});
