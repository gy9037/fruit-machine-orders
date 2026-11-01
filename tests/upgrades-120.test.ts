// #120 材料三级升级与旧件转换验收：8 路径真实 Lv1→2→3、16 条已批配方、零币费、等级随物品、卸下保级、售出不返材料，
// 已装升级先核组合与结清、同族互斥，以及缺料／重复／箱内／顶级／旧版／开奖中／搜箱中／重放／保存失败等反例。
// 来源：R4 用户决定；APPROVED 第 1 项（rev3/USER-DECISIONS-NOW.md 配方表）；扩展合同 v2 §1—§2、§4。
// 证据分类：[单元] 现行配置 m1-economy-4 + Store 驱动（不变量断言）；物品为 withItems 预置的合法前置档，非自然掉落。
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/app/store';
import { CATALOG } from '../src/domain/catalog';
import { creditBalance, upgradePlan } from '../src/domain';
import type { Command, GameState, ItemInstance } from '../src/domain';
import { newState, sampleConfig } from './helpers';
import { driver, itemId, types, withItems } from './t4-helpers';

const config = sampleConfig();
const PATHS = ['efficiency', 'bulk', 'recycler', 'apple_focus', 'watermelon_focus', 'bar_focus', 'ledger', 'scanner'];

/** 配方材料：按 rev3/USER-DECISIONS-NOW.md 表逐项手写（不从目录读回），用于核对目录与运行时。 */
const APPROVED: Record<string, [Array<[string, number]>, Array<[string, number]>]> = {
  efficiency: [
    [['aluminium_electrolytic_capacitor', 2], ['glass_cartridge_fuse', 2], ['lead_free_solder_wire', 1]],
    [['aluminium_electrolytic_capacitor', 2], ['lead_free_solder_wire', 2], ['no_clean_flux', 1], ['glass_cartridge_fuse', 2]],
  ],
  bulk: [
    [['deep_groove_ball_bearing', 2], ['cable_tie', 2], ['stranded_hookup_wire', 1]],
    [['deep_groove_ball_bearing', 3], ['shaft_coupling', 1], ['braided_sleeve', 1]],
  ],
  recycler: [
    [['stranded_hookup_wire', 2], ['heat_shrink_tube', 2], ['deep_groove_ball_bearing', 1]],
    [['timing_pulley', 1], ['deep_groove_ball_bearing', 2], ['braided_sleeve', 1], ['heat_shrink_tube', 2]],
  ],
  apple_focus: [
    [['stranded_hookup_wire', 1], ['heat_shrink_tube', 3], ['aluminium_electrolytic_capacitor', 1]],
    [['aluminium_electrolytic_capacitor', 2], ['pvc_insulating_tape', 1], ['no_clean_flux', 1], ['heat_shrink_tube', 2]],
  ],
  watermelon_focus: [
    [['stranded_hookup_wire', 1], ['heat_shrink_tube', 3], ['aluminium_electrolytic_capacitor', 1]],
    [['aluminium_electrolytic_capacitor', 2], ['pvc_insulating_tape', 1], ['no_clean_flux', 1], ['heat_shrink_tube', 2]],
  ],
  bar_focus: [
    [['stranded_hookup_wire', 1], ['heat_shrink_tube', 3], ['aluminium_electrolytic_capacitor', 1]],
    [['aluminium_electrolytic_capacitor', 2], ['pvc_insulating_tape', 1], ['no_clean_flux', 1], ['heat_shrink_tube', 2]],
  ],
  scanner: [
    [['aluminium_electrolytic_capacitor', 1], ['glass_cartridge_fuse', 2], ['stranded_hookup_wire', 1]],
    [['aluminium_electrolytic_capacitor', 2], ['no_clean_flux', 1], ['stranded_hookup_wire', 1], ['glass_cartridge_fuse', 2]],
  ],
  ledger: [
    [['cable_tie', 3], ['pvc_insulating_tape', 1]],
    [['cable_tie', 4], ['pvc_insulating_tape', 3]],
  ],
};

const mats = (recipe: Array<[string, number]>): Array<{ defId: string }> => recipe.flatMap(([defId, n]) => Array.from({ length: n }, () => ({ defId })));
const defsOf = (s: GameState, ids: string[]): string[] => ids.map((id) => s.inventory.items[id]!.defId).sort();
const sorted = (recipe: Array<[string, number]>): string[] => mats(recipe).map((m) => m.defId).sort();

describe('16 条已批配方 [单元]', () => {
  it('目录配方与已批表逐项一致；运行时边为 from/to 相邻且零币费', () => {
    for (const path of PATHS) {
      for (const from of [1, 2]) {
        const cat = CATALOG.recipes.find((e) => e.pathId === path && e.fromLevel === from)!;
        expect(cat.recipe.map((m) => [m.itemId, m.qty])).toEqual(APPROVED[path]![from - 1]);
        const edge = config.upgrades!.edges.find((e) => e.pathId === path && e.from === from)!;
        expect(edge).toEqual({ pathId: path, from, to: from + 1, recipe: cat.recipe.map((m) => ({ itemId: m.itemId, qty: m.qty })) });
      }
      expect(config.upgrades!.edges.some((e) => e.pathId === path && e.from === 3)).toBe(false);
    }
  });
});

describe('8 路径真实 Lv1→2→3 [单元]', () => {
  it.each(PATHS)('%s：仓库件逐级升级，消耗恰为配方的材料实例，钱包与账本不变，品质不变', (path) => {
    const [lv2, lv3] = APPROVED[path]!;
    const start = withItems(newState(config), config, [{ defId: path }, ...mats(lv2), ...mats(lv3), { defId: 'cable_tie' }]);
    const d = driver(config, start);
    const cash = d.s().wallet.cash;
    const quality = d.s().inventory.items[itemId(1)]!.quality;
    for (const [to, recipe] of [[2, lv2], [3, lv3]] as const) {
      const plan = upgradePlan(d.s(), config, itemId(1))!;
      expect(plan).toMatchObject({ pathId: path, level: to - 1, next: to, legacy: false });
      expect(defsOf(d.s(), plan.materialIds!)).toEqual(sorted(recipe));
      const events = d.ok({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: plan.materialIds! });
      expect(events).toEqual([{ type: 'ComponentUpgraded', seq: d.s().seq, itemId: itemId(1), pathId: path, from: to - 1, to, consumed: plan.materialIds }]);
      for (const id of plan.materialIds!) expect(d.s().inventory.items[id]).toBeUndefined();
      expect(d.s().inventory.items[itemId(1)]).toMatchObject({ upgrade: { pathId: path, level: to }, quality, location: 'warehouse' });
    }
    expect(d.s().wallet.cash).toBe(cash);
    expect(d.s().ledger).toEqual([]);
    // 只剩多放的一条扎带；顶级没有下一条边。
    expect(Object.values(d.s().inventory.items).map((it) => it.defId)).toEqual([path, 'cable_tie']);
    expect(upgradePlan(d.s(), config, itemId(1))).toMatchObject({ level: 3, next: null, materialIds: null });
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: [] })).toMatchObject({ ok: false, reason: 'E_UPGRADE_UNAVAILABLE' });
  });

  it('账本 Lv1→2 扣扎带 3＋胶带 1，钱包不变；卸下再装仍 Lv2；物品回收按基础价 60%，不返材料', () => {
    const start = withItems(newState(config), config, [{ defId: 'ledger', slot: 'slot_1' }, ...mats(APPROVED.ledger![0])]);
    const d = driver(config, start);
    const cash = d.s().wallet.cash;
    d.ok({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: [itemId(2), itemId(3), itemId(4), itemId(5)] });
    expect(d.s().wallet.cash).toBe(cash);
    expect(Object.keys(d.s().inventory.items)).toEqual([itemId(1)]);
    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
    expect(d.s().inventory.items[itemId(1)]!.upgrade).toEqual({ pathId: 'ledger', level: 2 });
    d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_2' });
    expect(d.s().inventory.items[itemId(1)]!.upgrade).toEqual({ pathId: 'ledger', level: 2 });
    d.ok({ type: 'UninstallComponent', slotId: 'slot_2' });
    const events = d.ok({ type: 'SellLowPrice', itemIds: [itemId(1)] });
    // 履约账本基础价 8 币，60% = 4.80 币；升级投入不返还，实例连同等级消失。
    expect(events[0]).toMatchObject({ type: 'LowPriceSold', amount: 480 });
    expect(d.s().wallet.cash).toBe(cash + 480);
    expect(d.s().inventory.items).toEqual({});
  });
});

describe('升级反例：任何拒绝都不消耗材料、不改等级 [单元]', () => {
  const setup = (extra: Array<{ defId: string; slot?: string; upgrade?: ItemInstance['upgrade'] }> = []) =>
    driver(config, withItems(newState(config), config, [{ defId: 'bulk' }, ...mats(APPROVED.bulk![0]), ...extra]));
  const lv2Ids = [itemId(2), itemId(3), itemId(4), itemId(5), itemId(6)];

  it.each<[string, (d: ReturnType<typeof setup>) => string[], string]>([
    ['缺材料', () => lv2Ids.slice(0, 4), 'E_UPGRADE_MATERIALS'],
    ['多一件材料', () => [...lv2Ids, itemId(7)], 'E_UPGRADE_MATERIALS'],
    ['重复实例', () => [...lv2Ids.slice(0, 4), itemId(2)], 'E_UPGRADE_MATERIALS'],
    ['不存在的实例', () => [...lv2Ids.slice(0, 4), 'it_999999'], 'E_ITEM_NOT_FOUND'],
    ['用被升级件自身凑数', () => [...lv2Ids.slice(0, 4), itemId(1)], 'E_UPGRADE_MATERIALS'],
  ])('%s → %s', (_name, ids, reason) => {
    const d = setup([{ defId: 'cable_tie' }]);
    const before = d.s().inventory;
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: ids(d) })).toMatchObject({ ok: false, reason, recorded: true });
    expect(d.s().inventory).toEqual(before);
  });

  it('开台准备必要原件（开关电源）不在任何配方：作材料提交即与配方不符', () => {
    const d = setup([{ defId: 'enclosed_switching_psu' }]);
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: [...lv2Ids.slice(0, 4), itemId(7)] })).toMatchObject({ ok: false, reason: 'E_UPGRADE_MATERIALS' });
    expect(Object.keys(d.s().inventory.items)).toHaveLength(7);
  });

  it('另一件增强件不能当材料；已装件不能当材料', () => {
    const d = setup([{ defId: 'recycler', slot: 'slot_1' }]);
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: [...lv2Ids.slice(0, 4), itemId(7)] })).toMatchObject({ ok: false, reason: 'E_ITEM_INSTALLED' });
  });

  it('旧版节能没有升级边：提示只能转换', () => {
    const d = driver(config, withItems(newState(config), config, [{ defId: 'efficiency', upgrade: { pathId: 'efficiency_legacy', level: 1 } }]));
    expect(upgradePlan(d.s(), config, itemId(1))).toMatchObject({ legacy: true, next: null });
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: [] })).toMatchObject({ ok: false, reason: 'E_UPGRADE_UNAVAILABLE' });
  });

  it('开奖中、搜箱中不能升级；箱内组件与箱内材料须等入库', () => {
    const d = setup();
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fundAndSpin();
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: lv2Ids })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: lv2Ids })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    // 箱内实例只存在于搜箱会话中：升级它同样先被搜箱锁拒绝（E_BOX_ACTIVE），不会消耗材料。
    const boxed = d.s().boxes!.entries[0]!.itemId;
    expect(d.send({ type: 'UpgradeComponent', itemId: boxed, materialIds: lv2Ids })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
  });

  it('同一命令重放不重复消耗；保存失败整笔不生效', () => {
    const d = setup();
    const cmd = { type: 'UpgradeComponent', itemId: itemId(1), materialIds: lv2Ids, meta: d.store.nextMeta()! } as Command;
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: false });
    const after = d.s();
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(d.s()).toBe(after);

    let fail = true;
    const start = withItems(newState(config), config, [{ defId: 'bulk' }, ...mats(APPROVED.bulk![0])]);
    const store = createStore({ initial: start, config, persist: () => (fail ? 'rejected' : 'committed'), assertInvariants: true });
    const body = { type: 'UpgradeComponent', itemId: itemId(1), materialIds: lv2Ids } as const;
    expect(store.dispatch({ ...body, meta: store.nextMeta()! })).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(store.getState()).toBe(start);
    fail = false;
    expect(store.dispatch({ ...body, meta: store.nextMeta()! })).toMatchObject({ ok: true });
  });
});

describe('已装升级与同族 [单元]', () => {
  it('已装节能 Lv1→2：每分成本 0.99→0.97，机台余额按原 0.99 结清退整分币，尾数留水果机', () => {
    const d = driver(config, withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, ...mats(APPROVED.efficiency![0])]));
    d.ok({ type: 'InsertCoins', amountMinor: 250 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    // 250 − 2 × 99 = 52。
    expect(creditBalance(d.s(), config)).toMatchObject({ value: { num: 52, den: 1 }, rate: { num: 99, den: 1 } });
    const cash = d.s().wallet.cash;
    const plan = upgradePlan(d.s(), config, itemId(1))!;
    const events = d.ok({ type: 'UpgradeComponent', itemId: itemId(1), materialIds: plan.materialIds! });
    expect(types(events)).toEqual(['ComponentUpgraded', 'CoinsWithdrawn']);
    expect(d.s().wallet.cash).toBe(cash + 52);
    expect(creditBalance(d.s(), config)).toMatchObject({ value: { num: 0, den: 1 }, rate: { num: 97, den: 1 } });
  });

  it('已装件升级后组合超测试上限 0.90：拒绝，不吃材料、不改等级与余额（增产 Lv3＋回收 Lv2＋节能 Lv2→3）', () => {
    const start = withItems(newState(config), config, [
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_1' },
      { defId: 'recycler', upgrade: { pathId: 'recycler', level: 2 }, slot: 'slot_2' },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 2 }, slot: 'slot_3' },
      ...mats(APPROVED.efficiency![1]),
    ]);
    // 生产上限仍是 0.99；本场景改用测试副本 0.90 以覆盖“升级后超上限”的拒绝路径（G-LUCK 权重降低了基础 RTP）。
    const tight = { ...config, components: { ...config.components, rtpCap: { num: 90, den: 100 } } };
    const d = driver(tight, start);
    d.ok({ type: 'InsertCoins', amountMinor: 333 });
    const before = d.s();
    const plan = upgradePlan(before, tight, itemId(3))!;
    expect(plan.materialIds).not.toBeNull();
    expect(d.send({ type: 'UpgradeComponent', itemId: itemId(3), materialIds: plan.materialIds! })).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().machine).toEqual(before.machine);
    expect(d.s().wallet).toEqual(before.wallet);
    // 同一件在仓库里可以升级（不影响水果机）；装回去时再按组合拒绝。
    d.ok({ type: 'UninstallComponent', slotId: 'slot_3' });
    d.ok({ type: 'UpgradeComponent', itemId: itemId(3), materialIds: plan.materialIds! });
    expect(d.send({ type: 'InstallComponent', itemId: itemId(3), slotId: 'slot_3' })).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
  });

  it('旧版与新版节能同族互斥；同槽替换允许；新节能、增产与导向片可同装', () => {
    const d = driver(config, withItems(newState(config), config, [
      { defId: 'efficiency', upgrade: { pathId: 'efficiency_legacy', level: 1 }, slot: 'slot_1' },
      { defId: 'efficiency' },
      { defId: 'bulk' },
      { defId: 'apple_focus' },
    ]));
    expect(d.send({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' })).toMatchObject({ ok: false, reason: 'E_COMPONENT_FAMILY' });
    expect(d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_1' })).toMatchObject([{ type: 'ComponentInstalled', replaced: itemId(1) }]);
    d.ok({ type: 'InstallComponent', itemId: itemId(3), slotId: 'slot_2' });
    d.ok({ type: 'InstallComponent', itemId: itemId(4), slotId: 'slot_3' });
    expect(Object.values(d.s().machine.slots)).toEqual([itemId(2), itemId(3), itemId(4)]);
  });

  it('同 defId 同路径两件（节能 Lv1 与 Lv3）：按同名拒绝装第二槽', () => {
    const d = driver(config, withItems(newState(config), config, [
      { defId: 'efficiency', slot: 'slot_1' },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 3 } },
    ]));
    expect(d.send({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' })).toMatchObject({ ok: false, reason: 'E_COMPONENT_DUPLICATE' });
  });

  it('仓库旧节能转换不动水果机；转换后可装且只能单向', () => {
    const d = driver(config, withItems(newState(config), config, [{ defId: 'efficiency', upgrade: { pathId: 'efficiency_legacy', level: 1 } }]));
    d.ok({ type: 'InsertCoins', amountMinor: 123 });
    expect(types(d.ok({ type: 'ConvertLegacyComponent', itemId: itemId(1) }))).toEqual(['ComponentConverted']);
    expect(d.s().machine.credit!.value).toEqual({ num: 123, den: 1 });
    expect(d.send({ type: 'ConvertLegacyComponent', itemId: itemId(1) })).toMatchObject({ ok: false, reason: 'E_NOT_LEGACY' });
    expect(upgradePlan(d.s(), config, itemId(1))).toMatchObject({ pathId: 'efficiency', level: 1, next: 2 });
  });
});

describe('新实例路径 [单元]', () => {
  it('新档教程件与新掉落增强件为同名新版一级（节能不会被当成旧版）', () => {
    const s = newState(config);
    expect(s.machine.credit).toEqual({ value: { num: 0, den: 1 } });
    const d = driver(config);
    d.ok({ type: 'BuyBox', boxTypeId: 'premium' });
    for (const e of d.s().boxes!.entries) {
      const it = d.s().inventory.items[e.itemId]!;
      expect(it.upgrade).toEqual(it.kind === 'component' ? { pathId: it.defId, level: 1 } : null);
    }
  });
});
