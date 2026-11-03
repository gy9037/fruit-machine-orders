// @vitest-environment happy-dom
// 新手引导返工：教学旧马达 + 教学旧货箱第二件（可分隔零件盒）的领域/首修视图闭包。
import { describe, expect, it } from 'vitest';
import {
  checkInvariants,
  firstRepairView,
  initialFirstRepair,
  tutorialHasDrive,
  tutorialPhase,
  tutorialState,
  TUTORIAL_EXTRA_DEF,
  TUTORIAL_POWER_DEF,
} from '../src/domain';
import type { GameState } from '../src/domain';
import { freshV2, v2Driver, v2Repaired } from './first-repair-helpers';
import { sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();
const DRIVE_ID = 'it_000002';

function driveRepaired(): GameState {
  const d = v2Driver();
  d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
  return d.s();
}

function searchedWithPower(): GameState {
  const d = driver(config, driveRepaired());
  d.ok({ type: 'BuyFirstRepairBox' });
  while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 10000 });
  return d.s();
}

function v2SpinDone(): GameState {
  const d = driver(config, v2Repaired());
  d.ok({ type: 'InsertCoins', amountMinor: 100 });
  d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
  d.ok({ type: 'StartSpin' });
  d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
  return d.s();
}

describe('教学旧马达与两件旧货箱', () => {
  it('new game issues exactly one tutorial drive and follows the phase table', () => {
    const s = freshV2();
    expect(s.counters.item).toBe(2);
    expect(s.inventory.items[DRIVE_ID]).toEqual({
      id: DRIVE_ID,
      defId: 'brushed_dc_gearmotor',
      kind: 'material',
      quality: 'gold',
      location: 'warehouse',
      slot: null,
      source: { kind: 'tutorial' },
      upgrade: null,
    });
    const f = tutorialState(s)!;
    expect(f.parts.drive).toMatchObject({
      origin: { itemId: DRIVE_ID, defId: 'brushed_dc_gearmotor', quality: 'gold', source: { kind: 'tutorial' } },
      holding: { status: 'owned' },
      sales: 0,
    });
    expect(firstRepairView(s).parts.map(p => p.role)).toEqual(['drive', 'power']);
    expect(tutorialPhase(s)).toBe('install-drive');
    expect(checkInvariants(s, config)).toEqual([]);
    // 不传 drive 的旧路径仍保持未生成，供旧 v2 存档/测试使用。
    const bare = initialFirstRepair();
    expect(bare.parts.drive).toMatchObject({ origin: null, holding: { status: 'unissued' } });

    const d = driver(config, s);
    expect(tutorialPhase(d.s())).toBe('install-drive');
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    expect(tutorialPhase(d.s())).toBe('buy-box');
    d.ok({ type: 'BuyFirstRepairBox' });
    expect(tutorialPhase(d.s())).toBe('search');
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    expect(tutorialPhase(d.s())).toBe('install-power');
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'power')!.repair!);
    expect(tutorialPhase(d.s())).toBe('spin');
    d.ok({ type: 'InsertCoins', amountMinor: 100 });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    expect(tutorialPhase(d.s())).toBe('sell');
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    expect(tutorialPhase(d.s())).toBe('done');
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('drive is not sellable through any sale entry, while the initial recycler remains sellable', () => {
    const d = driver(config, withBuybackRows(freshV2(), config, ['brushed_dc_gearmotor', 'recycler']));
    expect(d.send({ type: 'SellLowPrice', itemIds: [DRIVE_ID] })).toMatchObject({ ok: false, reason: 'E_REPAIR_UNAVAILABLE' });
    expect(d.send({ type: 'SellBuyback', round: d.s().shop!.round, itemIds: [DRIVE_ID] })).toMatchObject({ ok: false, reason: 'E_REPAIR_UNAVAILABLE' });
    // 混合出售整笔拒绝，旧马达与 recycler 都保留。
    expect(d.send({ type: 'SellLowPrice', itemIds: ['it_000001', DRIVE_ID] })).toMatchObject({ ok: false, reason: 'E_REPAIR_UNAVAILABLE' });
    expect(d.s().wallet.cash).toBe(8000);
    expect(d.s().inventory.items[DRIVE_ID]).toMatchObject({ location: 'warehouse', source: { kind: 'tutorial' } });
    expect(d.s().inventory.items.it_000001).toBeDefined();
    // 初始 recycler 的既有可售行为不变（目录版：低价兜售 60%）。
    d.ok({ type: 'SellLowPrice', itemIds: ['it_000001'] });
    expect(d.s().wallet.cash).toBe(8180);
    expect(d.s().inventory.items.it_000001).toBeUndefined();
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('drive installs first, powers the tuned light, and power cannot install before it', () => {
    const d = driver(config, freshV2());
    // 允许先买箱，但供电安装仍必须等旧马达装好；领域给出真实原因。
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    const f0 = tutorialState(d.s())!;
    const power = firstRepairView(d.s()).parts.find(p => p.role === 'power')!;
    expect(power.repairReason).toBe('E_REPAIR_UNAVAILABLE');
    expect(d.send(power.repair!)).toMatchObject({ ok: false, reason: 'E_REPAIR_UNAVAILABLE' });
    expect(d.s().firstRepair).toEqual(f0);
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
    expect(d.s().machine.slots.slot_1).toBeNull();
    expect(tutorialState(d.s())!.parts.drive).toMatchObject({ holding: { status: 'consumed' } });
    expect(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.reclaim).toBeNull();
    expect(d.s().machine.slots).toEqual({ slot_1: null, slot_2: null, slot_3: null });
    expect(d.s().inventory.items[DRIVE_ID]).toBeUndefined();
    expect(tutorialPhase(d.s())).toBe('install-power');
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('the tutorial box lays out two items, keeps power unique, and makes the organizer sellable', () => {
    const d = driver(config, driveRepaired());
    const before = d.s().counters.item;
    d.ok({ type: 'BuyFirstRepairBox' });
    const box = d.s().boxes!;
    expect(box.entries).toHaveLength(2);
    expect(box.layout).toEqual({ w: 4, h: 3 });
    expect(box.entries.map(e => e.cells)).toEqual([
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 1, y: 0, w: 2, h: 2 },
    ]);
    const [powerId, extraId] = box.entries.map(e => e.itemId);
    expect(d.s().counters.item).toBe(before + 2);
    expect(d.s().inventory.items[powerId!]).toMatchObject({ defId: TUTORIAL_POWER_DEF, quality: 'blue', location: 'box' });
    expect(d.s().inventory.items[extraId!]).toMatchObject({ defId: TUTORIAL_EXTRA_DEF, quality: 'gray', kind: 'material', location: 'box' });
    const f = tutorialState(d.s())!;
    expect(f.box?.itemIds).toEqual([powerId, extraId]);
    expect(f.parts.power.origin?.itemId).toBe(powerId);
    expect(Object.values(f.parts).some(p => p.origin?.itemId === extraId)).toBe(false);
    expect(checkInvariants(d.s(), config)).toEqual([]);

    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    expect(tutorialPhase(d.s())).toBe('install-power');
    expect(d.s().inventory.items[powerId!]).toMatchObject({ location: 'warehouse' });
    expect(d.s().inventory.items[extraId!]).toMatchObject({ location: 'warehouse' });
    expect(Object.values(d.s().inventory.items).filter(it => it.defId === TUTORIAL_POWER_DEF)).toHaveLength(1);
    const cash = d.s().wallet.cash;
    d.ok({ type: 'SellLowPrice', itemIds: [extraId!] });
    expect(d.s().wallet.cash).toBe(cash + 60);
    expect(d.s().inventory.items[extraId!]).toBeUndefined();
    expect(checkInvariants(d.s(), config)).toEqual([]);
  });

  it('old v2 saves without a drive or with a one-item box still read and can finish the single-power path', () => {
    const base = freshV2();
    delete base.inventory.items[DRIVE_ID];
    base.counters.item = 1;
    base.firstRepair = initialFirstRepair();
    expect(tutorialHasDrive(base)).toBe(false);
    expect(firstRepairView(base).parts.map(p => p.role)).toEqual(['power']);
    const d = driver(config, base);
    expect(tutorialPhase(d.s())).toBe('buy-box');
    d.ok({ type: 'BuyFirstRepairBox' });
    while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 1000 });
    expect(tutorialPhase(d.s())).toBe('install-power');
    d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'power')!.repair!);
    expect(tutorialPhase(d.s())).toBe('spin');
    expect(checkInvariants(d.s(), config)).toEqual([]);

    // 旧 v2 箱只有一件供电：去掉第二件与布局条目后仍应被严格校验接受。
    const old = freshV2();
    const oldDriver = driver(config, old);
    oldDriver.ok(firstRepairView(oldDriver.s()).parts.find(p => p.role === 'drive')!.repair!);
    oldDriver.ok({ type: 'BuyFirstRepairBox' });
    const one = structuredClone(oldDriver.s());
    const oneBox = one.boxes!;
    const extra = oneBox.entries[1]!.itemId;
    delete one.inventory.items[extra];
    one.boxes = { ...oneBox, entries: [oneBox.entries[0]!] };
    const oneFirst = one.firstRepair;
    if (oneFirst.mode !== 'required' || oneFirst.version !== 2 || oneFirst.box === null) throw new Error('fixture');
    one.firstRepair = { ...oneFirst, box: { ...oneFirst.box, itemIds: [oneFirst.box.itemIds[0]!] } };
    expect(checkInvariants(one, config)).toEqual([]);
  });

  it('first-repair view shows 运转/供电 rows and the phase labels match real state', async () => {
    const h = await mount({ state: freshV2() });
    expect(h.text('[data-testid=repair-goal]')).toContain('修理机器 · 已修 0/2 · 待装运转');
    h.app.navigate('workshop');
    expect(h.root.querySelector('[data-testid=repair-row-drive]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=repair-row-power]')).not.toBeNull();
    // #147：没有一次性修理键；运转件出现在待装零件里，走普通安装路径。
    expect(h.root.querySelector('[data-testid=repair-part-drive]')).toBeNull();
    expect(h.root.querySelector('[data-testid=ws-repair-cand-drive]')).not.toBeNull();
    h.game.close();

    const driveDone = driveRepaired();
    const h2 = await mount({ state: driveDone });
    expect(h2.text('[data-testid=repair-goal]')).toContain('修理机器 · 已修 1/2 · 缺供电');
    h2.app.navigate('machine');
    expect(h2.root.querySelector('.mc-cabinet.is-tuned')).not.toBeNull();
    h2.game.close();

    const h3 = await mount({ state: v2Repaired() });
    expect(h3.text('[data-testid=repair-goal]')).toContain('试机');
    h3.game.close();

    const h4 = await mount({ state: v2SpinDone() });
    expect(h4.text('[data-testid=repair-goal]')).toContain('第一笔生意');
    h4.game.close();
  });
});
