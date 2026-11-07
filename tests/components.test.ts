// L2：T4 组件三槽与效果接入（docs/plan/05-acceptance-playtest.md AC-037—AC-042；01-system.md §7；02-economy.md §6）。
// 金额均为最小单位：100 = 1 币。“固定停 X”用 forceStop 只保留该格权重。
// #120 起生产配置改为三级路径＋机台分账（见 upgrades-120／credit-120 测试）；本文件以随包旧配置 m1-economy-3
// 回归旧组件（每局 cost 折扣、旧节能 0.90／0.85、按 defId 去重）路径，迁移前语义与旧档校验仍依赖它。
import { describe, expect, it } from 'vitest';
import {
  apply,
  checkLoadout,
  computeModifiers,
  createRng,
  effectiveWeights,
  installedComponents,
  nextInt,
  nextIntWide,
  pickWeighted,
  scaleFloor,
  singleBetRtpOk,
} from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { economy3Config, forceStop, newState } from './helpers';
import { publicOrderDriver as driver, itemId, types, withItems } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';

const config = economy3Config();
const SLOTS = config.components.slots;

/** 已装组合的修正（按当前槽位）。 */
const modsOf = (s: GameState, cfg: GameConfig = config) => computeModifiers(installedComponents(s.machine.slots, s.inventory.items, cfg), cfg);

function withProfile(base: GameConfig, profileId: string): GameConfig {
  const cfg = structuredClone(base);
  const profile = cfg.machine.profiles[profileId];
  if (profile === undefined) throw new Error(profileId);
  cfg.machine.stopWeights = { profileId, weights: [...profile.weights] };
  return cfg;
}

describe('AC-037 三槽安装、替换与卸下（系统 §7.1）', () => {
  it('装满三槽，第四件替换，卸下一件：实例唯一位置、旧件回仓、无费', () => {
    const start = withItems(newState(config), config, [{ defId: 'efficiency' }, { defId: 'recycler' }, { defId: 'ledger' }, { defId: 'scanner' }]);
    const d = driver(config, start);
    const cash = d.s().wallet.cash;
    for (const [i, slot] of SLOTS.entries()) {
      const events = d.ok({ type: 'InstallComponent', itemId: itemId(i + 1), slotId: slot });
      expect(events).toEqual([{ type: 'ComponentInstalled', seq: d.s().seq, slotId: slot, itemId: itemId(i + 1), replaced: null }]);
    }
    expect(Object.keys(d.s().machine.slots)).toHaveLength(3);
    expect(d.s().machine.slots).toEqual({ slot_1: itemId(1), slot_2: itemId(2), slot_3: itemId(3) });

    const events = d.ok({ type: 'InstallComponent', itemId: itemId(4), slotId: 'slot_2' });
    expect(events).toEqual([{ type: 'ComponentInstalled', seq: d.s().seq, slotId: 'slot_2', itemId: itemId(4), replaced: itemId(2) }]);
    expect(d.s().inventory.items[itemId(2)]).toMatchObject({ location: 'warehouse', slot: null });
    expect(d.s().inventory.items[itemId(4)]).toMatchObject({ location: 'installed', slot: 'slot_2' });

    expect(types(d.ok({ type: 'UninstallComponent', slotId: 'slot_1' }))).toEqual(['ComponentUninstalled']);
    expect(d.s().machine.slots.slot_1).toBeNull();
    expect(d.s().inventory.items[itemId(1)]).toMatchObject({ location: 'warehouse', slot: null });
    expect(Object.keys(d.s().inventory.items)).toHaveLength(4);
    expect(d.s().wallet.cash).toBe(cash);
    expect(d.s().ledger).toEqual([]);
  });

  it('安装预览（computeModifiers 候选组合）等于提交后实际使用的修正', () => {
    const start = withItems(newState(config), config, [{ defId: 'efficiency' }, { defId: 'bulk' }]);
    const d = driver(config, start);
    const candidate = structuredClone(d.s());
    candidate.machine.slots.slot_1 = itemId(1);
    candidate.machine.slots.slot_2 = itemId(2);
    candidate.inventory.items[itemId(1)] = { ...candidate.inventory.items[itemId(1)]!, location: 'installed', slot: 'slot_1' };
    candidate.inventory.items[itemId(2)] = { ...candidate.inventory.items[itemId(2)]!, location: 'installed', slot: 'slot_2' };
    const preview = modsOf(candidate);
    d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' });
    d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' });
    expect(modsOf(d.s())).toEqual(preview);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['槽不存在', { type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_9' }, 'E_INVALID_SLOT'],
    ['实例不存在', { type: 'InstallComponent', itemId: 'it_999999', slotId: 'slot_1' }, 'E_ITEM_NOT_FOUND'],
    ['杂物不能安装', { type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_1' }, 'E_NOT_COMPONENT'],
    ['已装件不能直接改槽', { type: 'InstallComponent', itemId: itemId(3), slotId: 'slot_2' }, 'E_ITEM_INSTALLED'],
    ['卸下空槽', { type: 'UninstallComponent', slotId: 'slot_2' }, 'E_SLOT_EMPTY'],
    ['卸下非法槽', { type: 'UninstallComponent', slotId: 'x' }, 'E_INVALID_SLOT'],
  ])('%s → 拒绝，资产不变', (_n, body, reason) => {
    const start = withItems(newState(config), config, [{ defId: 'efficiency' }, { defId: 'junk_gray' }, { defId: 'ledger', slot: 'slot_3' }]);
    const d = driver(config, start);
    const before = d.s();
    expect(d.send(body as never)).toMatchObject({ ok: false, reason });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().machine.slots).toEqual(before.machine.slots);
  });

  it('pendingSpin 或未完成箱期间改装被拒；箱内组件须等入库', () => {
    const start = withItems(newState(config), config, [{ defId: 'efficiency' }, { defId: 'bulk', slot: 'slot_1' }]);
    const d = driver(config, start);
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    expect(d.send({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_2' })).toMatchObject({ reason: 'E_PENDING_SPIN' });
    expect(d.send({ type: 'UninstallComponent', slotId: 'slot_1' })).toMatchObject({ reason: 'E_PENDING_SPIN' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(d.send({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_2' })).toMatchObject({ reason: 'E_BOX_ACTIVE' });
    expect(d.send({ type: 'UninstallComponent', slotId: 'slot_1' })).toMatchObject({ reason: 'E_BOX_ACTIVE' });
  });
});

describe('AC-038 同名与已装出售（系统 §7.4 例 N）', () => {
  it('同 defId 装另一槽被拒；已装件不能卖；明确替换同槽可换实例；卸下后才能卖一次', () => {
    // #115：出售走本轮收购清单（合法前置：节能电路在清单内，系数 ×1）；常驻 SellItem 已关闭。
    const start = withBuybackRows(withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'efficiency' }]), config, ['efficiency']);
    const d = driver(config, start);
    const before = d.s();
    const round = before.shop!.round;
    expect(d.send({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' })).toMatchObject({ ok: false, reason: 'E_COMPONENT_DUPLICATE' });
    expect(d.send({ type: 'SellBuyback', round, itemIds: [itemId(1)] })).toMatchObject({ ok: false, reason: 'E_ITEM_INSTALLED' });
    expect(d.send({ type: 'SellItem', itemIds: [itemId(2)] })).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().wallet).toEqual(before.wallet);

    d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_1' });
    expect(d.s().machine.slots.slot_1).toBe(itemId(2));
    expect(d.s().inventory.items[itemId(1)]!.location).toBe('warehouse');
    expect(modsOf(d.s()).cost).toEqual({ num: 9000, den: 10000 }); // 只生效一件

    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
    const cash = d.s().wallet.cash;
    d.ok({ type: 'SellBuyback', round, itemIds: [itemId(2)] });
    expect(d.s().wallet.cash).toBe(cash + 300);
    expect(d.send({ type: 'SellBuyback', round, itemIds: [itemId(2)] })).toMatchObject({ ok: false, reason: 'E_ITEM_NOT_FOUND' });
  });

  it('COMPONENT_DUPLICATE_STACK=true 的配置副本允许同 defId 多槽', () => {
    const cfg = structuredClone(config);
    cfg.components.stacking = 'stack';
    const d = driver(cfg, withItems(newState(cfg), cfg, [{ defId: 'recycler', slot: 'slot_1' }, { defId: 'recycler' }]));
    d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' });
    expect(modsOf(d.s(), cfg).recycle).toEqual({ num: 10609, den: 10000 });
  });
});

describe('AC-039 费用与增产（经济 §6；技术 §7.3）', () => {
  it('合成系数按 defId 字典序逐件取整：节能＋增产 = 费用 1.08、奖励 0.9775', () => {
    const s = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }]);
    const mods = modsOf(s);
    expect(mods.cost).toEqual({ num: 10800, den: 10000 });
    expect(mods.yield).toEqual({ num: 9775, den: 10000 });
    expect(mods.applied.map((m) => [m.defId, m.layer, m.ratio.num])).toEqual([
      ['bulk', 'cost', 12000],
      ['bulk', 'yield', 11500],
      ['efficiency', 'cost', 9000],
      ['efficiency', 'yield', 8500],
    ]);
  });

  it.each([
    // 组合、费用、奖励价值（含旧尾数 10）、苹果、尾数；固定停 apple_1（×5），押苹果 3
    ['无组件', [], 300, 1510, 60, 10],
    ['节能', ['efficiency'], 270, 1285, 51, 10],
    ['增产', ['bulk'], 360, 1735, 69, 10],
    ['节能＋增产', ['efficiency', 'bulk'], 324, 1476, 59, 1],
  ])('%s：费用 %i，价值 %i → %i 枚＋尾数 %i；原倍率与得分不变', (_n, defs, cost, value, apples, rem) => {
    const cfg = forceStop(config, 'apple_1');
    const start = withItems(newState(cfg), cfg, (defs as string[]).map((defId, i) => ({ defId, slot: SLOTS[i]! })));
    start.inventory.remainders.apple = 10;
    const d = driver(cfg, start);
    const cash = d.s().wallet.cash;
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 3 });
    d.ok({ type: 'StartSpin' });
    const p = d.s().machine.pendingSpin!;
    expect(p.cost).toBe(cost);
    expect(d.s().wallet.cash).toBe(cash - cost);
    expect(d.s().ledger.at(-1)).toMatchObject({ delta: -cost, reason: 'bet' });
    expect(p.base).toEqual([{ cellIndex: 0, symbolId: 'apple', bet: 3, multiplier: 5, rawScore: 15 }]);
    expect(p.valueAfterModifiers).toEqual({ apple: value });
    expect(p.fruitGrant).toEqual({ apple: apples });
    expect(p.newRemainders).toEqual({ apple: rem });
    expect(p.componentSnapshot).toEqual((defs as string[]).map((_, i) => itemId(i + 1)));
    expect(p.modifiersApplied.map((m) => m.layer).sort()).toEqual((defs as string[]).flatMap(() => ['cost', 'yield']).sort());
    expect(p.weights).toBeNull();
    d.ok({ type: 'CompleteSpin', spinId: p.spinId });
    expect(d.s().inventory.fruits.apple).toBe(apples);
  });

  it('CompleteSpin 只用 pendingSpin 快照；刷新后补发不重算', () => {
    const cfg = forceStop(config, 'apple_1');
    const d = driver(cfg, withItems(newState(cfg), cfg, [{ defId: 'bulk', slot: 'slot_1' }]));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 2 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    d.reload();
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    expect(d.s().machine.lastSpin).toEqual({ ...pending, completedSeq: d.s().seq });
  });

  it('合成费用／奖励系数越界拒装，不截断', () => {
    const narrow = structuredClone(config);
    narrow.components.costBounds = { min: { num: 9000, den: 10000 }, max: { num: 11000, den: 10000 } };
    narrow.components.yieldBounds = { min: { num: 9000, den: 10000 }, max: { num: 11500, den: 10000 } };
    const d = driver(narrow, withItems(newState(narrow), narrow, [{ defId: 'bulk' }, { defId: 'efficiency' }]));
    const before = d.s();
    expect(d.send({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_COMPONENT_BOUNDS', detail: 'cost 12000/10000' });
    expect(d.send({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_COMPONENT_BOUNDS', detail: 'yield 8500/10000' });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().machine).toEqual(before.machine);
    expect(d.s().rng).toEqual(before.rng);
  });
});

describe('AC-040 导向与回收（经济 §6；系统 §7.3／§7.4 A）', () => {
  it('苹果导向：苹果各格 ×1.06 后精确归一化；倍率不变；记录基础／生效权重', () => {
    const cfg = forceStop(config, 'apple_2');
    const base = config.machine.stopWeights.weights;
    const eff = effectiveWeights(config, base, [{ symbolId: 'apple', ratio: { num: 10600, den: 10000 } }]);
    const isApple = (i: number) => config.machine.cells[i]!.symbolId === 'apple';
    const A = BigInt(base.filter((_, i) => isApple(i)).reduce((a, w) => a + w, 0));
    const O = BigInt(base.filter((_, i) => !isApple(i)).reduce((a, w) => a + w, 0));
    const effApple = BigInt(eff.filter((_, i) => isApple(i)).reduce((a, w) => a + w, 0));
    const effTotal = BigInt(eff.reduce((a, w) => a + w, 0));
    // P(苹果) = 1.06A / (1.06A + O)，交叉相乘精确比较
    expect(effApple * (106n * A + 100n * O)).toBe(106n * A * effTotal);
    // 非苹果各格之间的相对权重不变
    for (let i = 1; i < base.length; i++) {
      if (!isApple(i) && !isApple(i - 1)) expect(BigInt(eff[i]!) * BigInt(base[i - 1]!)).toBe(BigInt(eff[i - 1]!) * BigInt(base[i]!));
    }

    // StartSpin 用生效权重（这里固定停格的副本：生效权重只有 apple_2 非零）并记录
    const d = driver(cfg, withItems(newState(cfg), cfg, [{ defId: 'apple_focus', slot: 'slot_1' }]));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    const p = d.s().machine.pendingSpin!;
    expect(p.weights?.base).toEqual(cfg.machine.stopWeights.weights);
    expect(p.weights?.effective).toEqual(cfg.machine.cells.map((c) => (c.id === 'apple_2' ? 1 : 0)));
    expect(p.modifiersApplied).toEqual([{ itemId: itemId(1), defId: 'apple_focus', layer: 'weight', ratio: { num: 10600, den: 10000 }, symbolId: 'apple' }]);
    expect(p.base[0]).toMatchObject({ symbolId: 'apple', multiplier: 5, rawScore: 5 });
    expect(p.cost).toBe(100);
  });

  it('BAR 导向保留 25／50／100 三格相对权重', () => {
    const base = config.machine.stopWeights.weights;
    const eff = effectiveWeights(config, base, [{ symbolId: 'bar', ratio: { num: 10400, den: 10000 } }]);
    const bars = config.machine.cells.map((c, i) => [c, i] as const).filter(([c]) => c.symbolId === 'bar').map(([, i]) => i);
    for (const i of bars) expect(BigInt(eff[i]!) * BigInt(base[bars[0]!]!)).toBe(BigInt(eff[bars[0]!]!) * BigInt(base[i]!));
  });

  it('三件导向同时装：精确整数权重（约分后）可抽样，频率接近理论值', () => {
    const s = withItems(newState(config), config, [
      { defId: 'apple_focus', slot: 'slot_1' },
      { defId: 'watermelon_focus', slot: 'slot_2' },
      { defId: 'bar_focus', slot: 'slot_3' },
    ]);
    const mods = modsOf(s);
    const total = mods.weights.reduce((a, w) => a + w, 0);
    expect(Number.isSafeInteger(total)).toBe(true);
    const d = driver(config, s);
    d.ok({ type: 'SetBet', symbolId: 'bar', amount: 1 });
    d.ok({ type: 'StartSpin' });
    expect(d.s().machine.pendingSpin!.weights?.effective).toEqual(mods.weights);

    let rng = createRng([7, 7, 7, 7]);
    const N = 100_000;
    let apple = 0;
    for (let i = 0; i < N; i++) {
      const r = pickWeighted(rng, mods.weights);
      rng = r.rng;
      if (config.machine.cells[r.value]!.symbolId === 'apple') apple += 1;
    }
    const expected = mods.weights.filter((_, i) => config.machine.cells[i]!.symbolId === 'apple').reduce((a, w) => a + w, 0) / total;
    expect(Math.abs(apple / N - expected)).toBeLessThan(0.005);
  });

  it('权重和超过 2^32 时改用 53 位均匀抽样：确定、无越界、频率正确', () => {
    const big = 2 ** 40;
    const weights = [big, 3 * big];
    let rng = createRng([9, 9, 9, 9]);
    expect(pickWeighted(rng, weights)).toEqual(pickWeighted(rng, weights));
    let first = 0;
    const N = 40_000;
    for (let i = 0; i < N; i++) {
      const r = pickWeighted(rng, weights);
      rng = r.rng;
      if (r.value === 0) first += 1;
    }
    expect(Math.abs(first / N - 0.25)).toBeLessThan(0.01);
    expect(nextIntWide(createRng([1, 2, 3, 4]), 2 ** 33 + 1).value).toBeLessThan(2 ** 33 + 1);
    expect(nextIntWide(createRng([1, 2, 3, 4]), 6)).toEqual(nextInt(createRng([1, 2, 3, 4]), 6));
  });

  it('回收分拣器：水果整枚与尾数分别 ×1.03 取整；周期收购报价与订单报酬不变', () => {
    // 合法前置：含旧杂物的旧档为 41 池，绿杂物在本轮清单（×1）。
    const start = withBuybackRows(withItems(newState(config), config, [{ defId: 'recycler', slot: 'slot_1' }, { defId: 'junk_green' }]), config, ['junk_green'], { pool: 'compat' });
    start.inventory.fruits.apple = 40;
    start.inventory.remainders.grape = 117;
    const d = driver(config, start);
    const c0 = d.s().wallet.cash;
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 40 }); // 1000 × 1.03
    expect(d.s().wallet.cash).toBe(c0 + 1030);
    d.ok({ type: 'SellRemainder', fruitId: 'grape' }); // floor(117 × 1.03) = 120
    expect(d.s().wallet.cash).toBe(c0 + 1030 + 120);
    d.ok({ type: 'SellBuyback', round: d.s().shop!.round, itemIds: [itemId(2)] });
    expect(d.s().wallet.cash).toBe(c0 + 1030 + 120 + 400);
    const offered = d.s().orders.byId[d.s().orders.offered[0]!]!;
    d.ok({ type: 'AcceptOrder', orderId: offered.id });
    expect(d.s().orders.byId[offered.id]!.reward).toBe(offered.reward);
  });
});

describe('AC-041 履约账本快照（系统 §7.2）', () => {
  it('装后接 A 有加成、卸后接 B 无加成；赔偿与期限不变，交付按各自快照', () => {
    const cfg = structuredClone(config);
    for (const t of cfg.orders.templates) t.weight = t.id === 'small' ? 1 : 0;
    const start = withItems(newState(cfg), cfg, [{ defId: 'ledger' }]);
    start.inventory.fruits.apple = 48;
    start.inventory.fruits.orange = 20;
    const d = driver(cfg, start);
    const [a, b] = d.s().orders.offered as [string, string];
    const offeredA = d.s().orders.byId[a]!;
    d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' });
    expect(d.s().orders.byId[b]!.reward).toBe(1400); // 待接单不受影响
    d.ok({ type: 'AcceptOrder', orderId: a });
    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
    d.ok({ type: 'AcceptOrder', orderId: b });
    const oa = d.s().orders.byId[a]!;
    const ob = d.s().orders.byId[b]!;
    expect(oa).toMatchObject({ reward: scaleFloor(1400, { num: 10300, den: 10000 }), penalty: offeredA.penalty, durationMs: offeredA.durationMs });
    expect(oa.reward).toBe(1442);
    expect(ob).toMatchObject({ reward: 1400, penalty: 200, durationMs: offeredA.durationMs });
    const cash = d.s().wallet.cash;
    d.ok({ type: 'DeliverOrder', orderId: a });
    d.ok({ type: 'DeliverOrder', orderId: b });
    expect(d.s().wallet.cash).toBe(cash + 1442 + 1400);
    expect(d.s().wallet.frozen).toBe(0);
  });
});

describe('AC-042 RTP 99% 拒装（经济 §6；系统 §7.3）', () => {
  it('基准权重：苹果导向＋回收可安装', () => {
    const d = driver(config, withItems(newState(config), config, [{ defId: 'apple_focus' }, { defId: 'recycler' }]));
    d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' });
    d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' });
  });

  it('宽松权重：单独苹果导向超限被拒，拒绝时槽、实例、资金、RNG 原样', () => {
    const cfg = withProfile(config, 'generous');
    const d = driver(cfg, withItems(newState(cfg), cfg, [{ defId: 'apple_focus' }]));
    const before = d.s();
    expect(d.send({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_RTP_CAP', detail: 'apple × 1', recorded: true });
    const after = d.s();
    expect(after.machine).toEqual(before.machine);
    expect(after.inventory).toEqual(before.inventory);
    expect(after.wallet).toEqual(before.wallet);
    expect(after.rng).toEqual(before.rng);
  });

  it('阈值：RTP 恰等于上限可装，上限再低一点即拒', () => {
    // 苹果导向、无费用／奖励修正：单押苹果 RTP = 5 × 53A / (53A + 50O)，与押分无关。
    const base = config.machine.stopWeights.weights;
    const isApple = (i: number) => config.machine.cells[i]!.symbolId === 'apple';
    const A = base.filter((_, i) => isApple(i)).reduce((a, w) => a + w, 0);
    const O = base.filter((_, i) => !isApple(i)).reduce((a, w) => a + w, 0);
    const exact = { num: 5 * 53 * A, den: 53 * A + 50 * O };
    expect(exact.num / exact.den).toBeCloseTo(0.94381, 5);
    for (const [num, ok] of [
      [exact.num, true],
      [exact.num - 1, false],
    ] as const) {
      const cfg = structuredClone(config);
      cfg.components.rtpCap = { num, den: exact.den };
      const r = apply(withItems(newState(cfg), cfg, [{ defId: 'apple_focus' }]), { type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1', meta: { sessionId: 'test-session', seq: 1 } }, { config: cfg });
      expect(r.ok).toBe(ok);
    }
  });

  it('枚举 1—50 注：取整使最低注不是最坏档时仍能拒绝（节能＋增产，苹果第 4 注）', () => {
    // 奖励 0.9775：价值 floor(488.75b)；费用 1.08：108b。b=1..3 被舍掉零头，b=4 才达到 488.75/108。
    const base = config.machine.stopWeights.weights;
    const A = base.filter((_, i) => config.machine.cells[i]!.symbolId === 'apple').reduce((a, w) => a + w, 0);
    const W = base.reduce((a, w) => a + w, 0);
    const cfg = structuredClone(config);
    cfg.components.rtpCap = { num: A * 48870, den: W * 108 * 100 }; // 介于 b=3（488.67）与 b=4（488.75）之间
    const s = withItems(newState(cfg), cfg, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }]);
    const mods = modsOf(s, cfg);
    expect([1, 2, 3].map((b) => singleBetRtpOk(cfg, mods, 'apple', b))).toEqual([true, true, true]);
    expect(singleBetRtpOk(cfg, mods, 'apple', 4)).toBe(false);
    expect(checkLoadout(installedComponents(s.machine.slots, s.inventory.items, cfg), cfg)).toEqual({ kind: 'rtp', symbolId: 'apple', bet: 4 });
  });

  it('卸下／替换也校验最终组合：不能先装降益件再拆除绕过', () => {
    const cfg = withProfile(config, 'generous');
    const d = driver(cfg, withItems(newState(cfg), cfg, [{ defId: 'efficiency' }, { defId: 'apple_focus' }, { defId: 'recycler' }]));
    d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' });
    d.ok({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_2' });
    const before = d.s();
    expect(d.send({ type: 'UninstallComponent', slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    expect(d.send({ type: 'InstallComponent', itemId: itemId(3), slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
    expect(d.s().machine).toEqual(before.machine);
    expect(d.s().inventory).toEqual(before.inventory);
    d.ok({ type: 'UninstallComponent', slotId: 'slot_2' });
    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
  });

  it('多押：可安装组合下随机多押的精确期望回收 ≤ 上限 × 实际费用（解析断言）', () => {
    const loadouts = [
      ['apple_focus', 'recycler'],
      ['bulk', 'watermelon_focus', 'recycler'],
      ['efficiency', 'bulk', 'bar_focus'],
      ['apple_focus', 'watermelon_focus', 'bar_focus'],
    ];
    let rng = createRng([3, 1, 4, 1]);
    const { cells, symbols, scoreToFruit, bet } = config.machine;
    const cap = config.components.rtpCap;
    for (const defs of loadouts) {
      const s = withItems(newState(config), config, defs.map((defId, i) => ({ defId, slot: SLOTS[i]! })));
      const installed = installedComponents(s.machine.slots, s.inventory.items, config);
      expect(checkLoadout(installed, config)).toBeNull();
      const mods = computeModifiers(installed, config);
      const W = BigInt(mods.weights.reduce((a, w) => a + w, 0));
      for (let k = 0; k < 300; k++) {
        const bets: Record<string, number> = {};
        let totalBet = 0;
        for (const sym of symbols) {
          const r = pickWeighted(rng, [3, ...Array.from({ length: 50 }, () => 1)]);
          rng = r.rng;
          bets[sym.id] = r.value;
          totalBet += r.value;
        }
        if (totalBet === 0) continue;
        const cost = BigInt(scaleFloor(totalBet * bet.coinMinor, mods.cost));
        let ev = 0n;
        cells.forEach((c, i) => {
          const b = c.symbolId === null ? 0 : (bets[c.symbolId] ?? 0);
          ev += BigInt(mods.weights[i]!) * BigInt(scaleFloor(b * c.multiplier * scoreToFruit.scoreValueMinor, mods.yield));
        });
        // ev × R / W ≤ cap × cost
        expect(ev * BigInt(mods.recycle.num) * BigInt(cap.den) <= BigInt(cap.num) * W * cost * BigInt(mods.recycle.den)).toBe(true);
      }
    }
  });
});

describe('无组件时与 T2 一致', () => {
  it('同种子同押分：费用、落点、结算、RNG 与无组件基线逐字段一致，modifiersApplied 为空', () => {
    for (let k = 0; k < 30; k++) {
      const s0 = newState(config, `t2-${k}`);
      const s: GameState = { ...s0, rng: createRng([k, k + 1, k + 2, k + 3]), machine: { ...s0.machine, bets: { ...s0.machine.bets, apple: 1 + (k % 5), bar: k % 3 } } };
      const r = apply(s, { type: 'StartSpin', meta: { sessionId: s.sessionId, seq: 1 } }, { config });
      if (!r.ok) throw new Error(r.reason);
      const p = r.state.machine.pendingSpin!;
      const draw = pickWeighted(s.rng, config.machine.stopWeights.weights);
      expect(r.state.rng).toEqual(draw.rng);
      expect(p.stops).toEqual([draw.value]);
      expect(p.cost).toBe((1 + (k % 5) + (k % 3)) * 100);
      expect(p).toMatchObject({ componentSnapshot: [], modifiersApplied: [], weights: null });
    }
  });
});
