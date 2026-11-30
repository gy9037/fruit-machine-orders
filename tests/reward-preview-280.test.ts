// @vitest-environment happy-dom
// #280：展示换算的个数／积分必须等于真实走一局后的入库和机台积分。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { creditBalance, createInitialState, createRng, currentModifiers, pointsFor, settle } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { localDate } from '../src/app/local-date';
import { buildEnvelope, decodeEnvelope } from '../src/persistence/envelope';
import {
  betHitLines,
  cellReward,
  fruitQty,
  LUCK_TOTAL_NOTE,
  pointGain,
  pointQty,
  referenceTierLine,
  roundGrant,
  snapshotPoints,
  symbolTiers,
} from '../src/ui/reward-preview';
import { bundledLegacyConfigs, economy4Config, forceStop, newState, sampleConfig, seedNextStop, SEED } from './helpers';
import { driver, withItems } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';

const config = sampleConfig();

function cellBy(symbolId: string, multiplier: number) {
  const cell = config.machine.cells.find((item) => item.symbolId === symbolId && item.multiplier === multiplier);
  if (cell === undefined) throw new Error(`${symbolId} ×${multiplier}`);
  return cell;
}

function play(cellId: string, bets: Record<string, number>, state = newState(config), cfg: GameConfig = config) {
  const cell = cfg.machine.cells.find((item) => item.id === cellId);
  if (cell === undefined) throw new Error(cellId);
  const placed: GameState = {
    ...state,
    machine: { ...state.machine, bets: { ...state.machine.bets, ...bets } },
    inventory: { ...state.inventory, remainders: { ...state.inventory.remainders } },
  };
  const seeded = seedNextStop(placed, cfg, cellId);
  const d = driver(cfg, seeded);
  d.fund();
  const funded = d.s();
  const view = cell.symbolId === null ? null : cellReward(cfg, funded, cell.index);
  const beforeFruits = { ...funded.inventory.fruits };
  const beforeWhole = creditBalance(funded, cfg)!.whole;
  const units = Object.values(funded.machine.bets).reduce((sum, bet) => sum + bet, 0);
  d.ok({ type: 'StartSpin' });
  const pending = d.s().machine.pendingSpin!;
  d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
  const after = d.s();
  return { cfg, cell, view, funded, beforeFruits, beforeWhole, units, pending, after };
}

function expectGrant(
  result: ReturnType<typeof play>,
  amounts: { fruits: Record<string, number>; points: number },
) {
  for (const fruit of result.cfg.fruits) {
    const delta = (result.after.inventory.fruits[fruit.id] ?? 0) - (result.beforeFruits[fruit.id] ?? 0);
    expect(delta).toBe(amounts.fruits[fruit.id] ?? 0);
  }
  const wholeDelta = creditBalance(result.after, result.cfg)!.whole - result.beforeWhole;
  expect(wholeDelta + result.units).toBe(amounts.points);
  expect(pointsFor(result.pending.pointGrant, result.pending.credit!.rate)).toBe(amounts.points);
}

describe('#280 奖励按实际所得', () => {
  it('展示模块不复制得分、果价或奖励价值公式', () => {
    const source = readFileSync('src/ui/reward-preview.ts', 'utf8');
    expect(source).not.toMatch(/scoreValueMinor|priceMinor|rawScore/);
    expect(source).toMatch(/settleStops|pointsFor|currentModifiers/);
  });

  it('单果：苹果大格押 1 分入库 20 个，小格入库 12 个', () => {
    const big = play('apple_big_1', { apple: 1 });
    expect(fruitQty(big.view!.live, 'apple')).toBe(20);
    expect(fruitQty(big.view!.reference, 'apple')).toBe(20);
    expect(big.view!.referenceText).toContain('每押 1 分');
    expectGrant(big, { fruits: { apple: 20 }, points: 0 });

    const small = play('apple_small', { apple: 1 });
    expect(fruitQty(small.view!.live, 'apple')).toBe(12);
    expectGrant(small, { fruits: { apple: 12 }, points: 0 });
  });

  it('积分图案：铃铛大格 20 分、小格 3 分，加到机台而不是水果', () => {
    const big = play('bell_big_1', { bell: 1 });
    expect(pointQty(big.view!.live)).toBe(20);
    expect(pointQty(big.view!.reference)).toBe(20);
    expect(fruitQty(big.view!.live, 'apple')).toBe(0);
    expect(big.view!.referenceText).toBe('每押 1 分（不含组件和尾数）得机台积分 20 分');
    expectGrant(big, { fruits: {}, points: 20 });

    const small = play('bell_small', { bell: 1 });
    expect(pointQty(small.view!.live)).toBe(3);
    expectGrant(small, { fruits: {}, points: 3 });
  });

  it('LUCK 多灯合计等于真实入库，预览仍只报单格范围', () => {
    const apple = cellBy('apple', 5);
    const bell = cellBy('bell', 20);
    const cfg = structuredClone(config);
    cfg.machine.stopWeights.weights = cfg.machine.cells.map((cell) => (cell.index === 9 ? 1 : 0));
    const luck = cfg.machine.luck!;
    luck.giftCounts = [{ lamps: 2, weight: 1 }];
    luck.giftWeights[luck.profileId] = cfg.machine.cells.map((cell) => (cell.index === apple.index || cell.index === bell.index ? 2 : 0));
    const state = newState(cfg);
    state.machine.bets.apple = 1;
    state.machine.bets.bell = 1;
    const d = driver(cfg, state);
    d.fund();
    const funded = d.s();
    const lines = betHitLines(cfg, funded, ['apple', 'bell']);
    expect(lines.map((line) => line.text)).toEqual([
      '苹果 命中可得 12～20 个',
      '铃铛 命中可得 机台积分 3～20 分',
    ]);
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(betHitLines(cfg, d.s(), ['apple', 'bell'])).toEqual(lines);
    expect(lines.some((line) => line.text.includes(`第 ${pending.stops[0]! + 1} 格`))).toBe(false);
    const grant = roundGrant(cfg, funded, pending.stops);
    const beforeFruits = { ...funded.inventory.fruits };
    const beforeWhole = creditBalance(funded, cfg)!.whole;
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const after = d.s();
    expect((after.inventory.fruits.apple ?? 0) - (beforeFruits.apple ?? 0)).toBe(grant.fruits.apple ?? 0);
    expect((after.inventory.fruits.orange ?? 0) - (beforeFruits.orange ?? 0)).toBe(0);
    const units = 2;
    expect(creditBalance(after, cfg)!.whole - beforeWhole + units).toBe(grant.points);
    expect(grant.points).toBe(pointsFor(pending.pointGrant, pending.credit!.rate));
    expect(grant.fruits.apple).toBe(pending.fruitGrant.apple);
  });

  it('增产组件（yield≠1）改变入库个数，固定参考仍按无组件', () => {
    const base = withItems(newState(config), config, [{ defId: 'bulk', slot: 'slot_1', upgrade: { pathId: 'bulk', level: 1 } }]);
    expect(currentModifiers(base, config).yield).not.toEqual({ num: 1, den: 1 });
    base.inventory.remainders.apple = 24;
    base.machine.bets.apple = 1;
    const cell = cellBy('apple', 5);
    const view = cellReward(config, base, cell.index);
    expect(fruitQty(view.reference, 'apple')).toBe(20);
    expect(fruitQty(view.live, 'apple')).not.toBe(20);
    const result = play('apple_big_1', { apple: 1 }, base);
    expectGrant(result, { fruits: { apple: fruitQty(view.live, 'apple') }, points: 0 });
  });

  it('每分成本组件（creditRate≠1 币）改变机台积分，不改变固定参考的 1 币口径', () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    const rate = currentModifiers(base, config).creditRate!;
    expect(rate.num).not.toBe(config.machine.bet.coinMinor * rate.den);
    const yieldRatio = currentModifiers(base, config).yield;
    expect(yieldRatio.num).toBe(yieldRatio.den);
    const cell = cellBy('bell', 20);
    const view = cellReward(config, { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } }, cell.index);
    expect(pointQty(view.reference)).toBe(20);
    expect(pointQty(view.live)).not.toBe(20);
    const result = play('bell_big_1', { bell: 1 }, base);
    expect(pointQty(result.view!.live)).toBe(pointQty(view.live));
    expectGrant(result, { fruits: {}, points: pointQty(view.live) });
  });

  it('旧尾数进位：橘子 ×3 押 1 分本来 7 个，旧尾数 0.20 币后入库 8 个', () => {
    const plain = play('orange_small', { orange: 1 });
    expect(fruitQty(plain.view!.live, 'orange')).toBe(7);
    expect(plain.pending.newRemainders.orange).toBe(20);
    expectGrant(plain, { fruits: { orange: 7 }, points: 0 });

    const carried = newState(config);
    carried.inventory.remainders.orange = 20;
    const result = play('orange_small', { orange: 1 }, carried);
    expect(fruitQty(result.view!.live, 'orange')).toBe(8);
    expect(fruitQty(result.view!.reference, 'orange')).toBe(7);
    expectGrant(result, { fruits: { orange: 8 }, points: 0 });
  });

  it('押分为 0 时预览数量是 0，启动被拒绝，库存和机台分不变', () => {
    const state = newState(config);
    const cell = cellBy('apple', 5);
    const view = cellReward(config, state, cell.index);
    expect(fruitQty(view.live, 'apple')).toBe(0);
    expect(pointQty(view.live)).toBe(0);
    expect(view.liveText).toBeNull();
    expect(fruitQty(view.reference, 'apple')).toBe(20);
    const d = driver(config, state);
    const before = d.s();
    expect(d.send({ type: 'StartSpin' }).ok).toBe(false);
    expect(d.s().inventory.fruits).toEqual(before.inventory.fruits);
    expect(d.s().machine.credit).toEqual(before.machine.credit);
  });

  it('押分变化后预览跟着变，并且按新押分真实入库', () => {
    const cell = cellBy('apple', 5);
    const once = newState(config);
    once.machine.bets.apple = 1;
    const one = cellReward(config, once, cell.index);
    const twice = newState(config);
    twice.machine.bets.apple = 2;
    const two = cellReward(config, twice, cell.index);
    expect(fruitQty(one.live, 'apple')).toBe(20);
    expect(fruitQty(two.live, 'apple')).toBe(40);
    const result = play('apple_big_1', { apple: 2 });
    expectGrant(result, { fruits: { apple: 40 }, points: 0 });
  });

  it('24 格押 1 分的固定参考与 settle 直接结果一致', () => {
    const state = newState(config);
    const bare = currentModifiers(state, config);
    for (const cell of config.machine.cells) {
      const view = cellReward(config, state, cell.index);
      if (cell.symbolId === null) {
        expect(view.reference).toEqual([]);
        expect(view.referenceText).toContain('每押 1 分');
        continue;
      }
      const settled = settle(config, { [cell.symbolId]: 1 }, {}, cell.index, bare.yield);
      const fruits = Object.fromEntries(view.reference.filter((amount) => amount.unit === '个').map((amount) => [amount.id, amount.qty]));
      expect(fruits).toEqual(settled.fruitGrant);
      const points = settled.pointGrant > 0 && bare.creditRate !== null ? pointsFor(settled.pointGrant, bare.creditRate) : 0;
      expect(pointQty(view.reference)).toBe(points);
      expect(view.referenceText.startsWith('每押 1 分')).toBe(true);
    }
  });

  it('奖品一览、押分预览和跑灯中的预览只报单格，不指向锁定落点', async () => {
    const h = await mount();
    openMachine(h);
    expect(h.text('[data-testid=mc-rewards]')).toContain('奖品一览');
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('不是水果个数');
    const appleTiers = symbolTiers(h.config, h.state(), 'apple');
    const bellTiers = symbolTiers(h.config, h.state(), 'bell');
    const barTiers = symbolTiers(h.config, h.state(), 'bar');
    expect(h.text('.m35-reward-cell[data-award=apple]')).toContain(referenceTierLine(appleTiers));
    expect(h.text('.m35-reward-cell[data-award=bell]')).toContain(referenceTierLine(bellTiers));
    expect(h.text('.m35-reward-cell[data-award=bar]')).toContain(referenceTierLine(barTiers));
    expect(h.root.querySelector('[data-testid=bet-reward-preview]')).toBeNull();
    const luckLabels = [...h.root.querySelectorAll('.m35-luck')].map((el) => el.getAttribute('aria-label') ?? '').join('\n');
    expect(luckLabels).toContain(LUCK_TOTAL_NOTE);
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.root.querySelector('[data-testid=bet-reward-preview]')).toBeNull();
    expect(h.root.querySelector('.m35-lamp.is-bet')).toBeNull();
    expect(h.root.querySelector<HTMLInputElement>('[data-testid=bet-apple] .m35-bet-input')?.value).toBe('1');
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果 命中可得 12～20 个');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果 命中可得 24～40 个');
    expect(h.text('[data-testid=bet-bell]')).toBeTruthy();
    expect(h.text('[data-testid=bet-bell]')).toContain('未押');
    expect(h.text('[data-testid=bet-bell]')).not.toMatch(/\d+ 分/);
    h.game.close();

    const apple = cellBy('apple', 5);
    const state = seedNextStop(newState(config), config, apple.id);
    state.machine.bets.apple = 1;
    state.machine.bets.bell = 2;
    const d = driver(config, state);
    d.fund();
    const before = betHitLines(config, d.s(), ['apple', 'bell']);
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    expect(betHitLines(config, d.s(), ['apple', 'bell'])).toEqual(before);
    const spinning = await mount({ config, state: d.s() });
    openMachine(spinning);
    expect(spinning.root.querySelector('[data-testid=bet-reward-preview]')).toBeNull();
    const appleCard = spinning.text('[data-testid=bet-apple]');
    const bellCard = spinning.text('[data-testid=bet-bell]');
    expect(appleCard).toContain('苹果 命中可得 12～20 个');
    expect(bellCard).toContain('铃铛 命中可得 机台积分 6～40 分');
    expect(`${appleCard}\n${bellCard}`).not.toContain(`第 ${pending.stops[0]! + 1} 格`);
    const luckWhileSpinning = [...spinning.root.querySelectorAll('.m35-luck')].map((el) => el.getAttribute('aria-label') ?? '').join('\n');
    expect(luckWhileSpinning).toContain(LUCK_TOTAL_NOTE);
    spinning.game.close();
  });

  it('结算后落点格的本局所得读快照：橘子 7 个，不用新尾数重算成 8', async () => {
    const result = play('orange_small', { orange: 1 });
    expect(result.after.inventory.fruits.orange).toBe(7);
    expect(result.pending.newRemainders.orange).toBe(20);
    const h = await mount({ config, state: result.after });
    openMachine(h);
    const label = h.root.querySelector(`.m35-lamp[data-cell-index="${result.cell.index}"]`)?.getAttribute('aria-label') ?? '';
    expect(h.root.querySelector('[data-testid=bet-reward-preview]')).toBeNull();
    expect(h.root.querySelector('.m35-lamp.is-bet')).toBeNull();
    expect(h.root.querySelector<HTMLInputElement>('[data-testid=bet-orange] .m35-bet-input')?.value).toBe('1');
    const won = h.root.querySelector(`.m35-lamp[data-cell-index="${result.cell.index}"]`);
    expect(won?.classList.contains('is-win')).toBe(true);
    expect(label).toContain('上局得橘子 7 个');
    expect(label).not.toContain('上局得橘子 8 个');
    expect(label).not.toContain('本局押 1 分得橘子 8 个');
    expect(label).toContain('下一局押 1 分得橘子 8 个');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('橘子 +7 个');
    expect(h.text('.mc-harvest-label')).toBe('本局收获 · 橘子');
    expect(h.text('[data-testid=machine-harvest-readout]')).toBe('0007');
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe('0007');
    expect(h.text('[data-testid=mc-rewards]')).toContain('每押 1 分 · 不含组件和尾数');
    expect(h.text('[data-testid=mc-rewards]')).not.toContain('装了组件后实际以押分预览为准');
    expect(label).toContain('不含组件和尾数');
    h.game.close();
  });

  it('上局积分只读快照：21 分加零头 0.05 币，之后投币、退币都不改这句话', async () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    const cell = config.machine.cells.find((item) => item.id === 'bell_big_1')!;
    let state: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } };
    state = seedNextStop(state, config, 'bell_big_1');
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 185 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const snap = snapshotPoints(pending.pointGrant, pending.credit!.rate, 100);
    expect(snap.points).toBe(21);
    expect(snap.residue).toBe('另有零头 0.05 币存进机台');
    expect(pending.pointGrant * pending.credit!.rate.den - snap.points * pending.credit!.rate.num).toBe(5);
    const sentence = '上局得机台积分 21 分，另有零头 0.05 币存进机台';
    const show = async (current: GameState) => {
      const view = await mount({ config, state: current });
      openMachine(view);
      return view;
    };
    const settled = await show(d.s());
    const labelOf = (view: Awaited<ReturnType<typeof show>>) => view.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"]`)?.getAttribute('aria-label') ?? '';
    expect(labelOf(settled)).toContain(sentence);
    expect(settled.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');
    expect(settled.text('[data-testid=mc-result-residue]')).toBe('另有零头 0.05 币存进机台');
    expect(settled.text('[data-testid=harvest-residue]')).toBe('另有零头 0.05 币存进机台');
    expect(settled.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe('0021');
    expect(settled.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('aria-label')).toContain('另有零头 0.05 币存进机台');
    expect(settled.root.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('data-value')).toBe('0022');
    expect(settled.text('[data-testid=mc-rewards]')).not.toContain('押分预览');
    expect(settled.text('[data-testid=mc-rewards]')).toContain('灯上数字是按现在押分命中可得');
    // #311：灯面写下一次押 1 分命中可得（含新零头），上局 21 分只在读屏、上局收获和明细。
    expect(settled.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"] .m35-lamp-yield`)?.textContent).toBe(`${pointQty(cellReward(config, d.s(), cell.index).live)}分`);
    settled.click('[data-testid=machine-detail]');
    expect(settled.text('[data-testid=settle-points]')).toContain('机台积分 +21 分');
    expect(settled.text('[data-testid=settle-points]')).toContain('另有零头 0.05 币存进机台');
    settled.game.close();

    d.ok({ type: 'InsertCoins', amountMinor: 5 });
    const inserted = await show(d.s());
    expect(labelOf(inserted)).toContain(sentence);
    expect(inserted.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');
    expect(inserted.text('[data-testid=mc-result-residue]')).toBe('另有零头 0.05 币存进机台');
    expect(inserted.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe('0021');
    inserted.game.close();

    d.ok({ type: 'WithdrawCoins' });
    const withdrawn = await show(d.s());
    expect(labelOf(withdrawn)).toContain(sentence);
    expect(withdrawn.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');
    expect(withdrawn.text('[data-testid=mc-result-residue]')).toBe('另有零头 0.05 币存进机台');
    expect(withdrawn.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe('0021');
    expect(withdrawn.root.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('data-value')).toBe(String(creditBalance(d.s(), config)!.whole).padStart(4, '0'));
    expect(withdrawn.root.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('data-value')).not.toBe('0021');
    withdrawn.game.close();
  });

  it('同果两格各 ×3、旧尾数 35：整局显示等于只加一次尾数的入库数，比分格各带尾数少 1', async () => {
    const cfg = structuredClone(config);
    const pair = cfg.machine.cells.filter((cell) => cell.symbolId === 'orange').slice(0, 2);
    expect(pair).toHaveLength(2);
    for (const cell of pair) cell.multiplier = 3;
    const luck = cfg.machine.luck!;
    luck.giftCounts = [{ lamps: 2, weight: 1 }];
    luck.giftWeights[luck.profileId] = cfg.machine.cells.map((cell) => (pair.some((item) => item.index === cell.index) ? 2 : 0));
    const base = newState(cfg);
    base.inventory.remainders.orange = 35;
    base.machine.bets.orange = 1;
    const luckCell = cfg.machine.cells.find((cell) => cell.symbolId === null)!;
    const seeded = seedNextStop(base, cfg, luckCell.id);
    const d = driver(cfg, seeded);
    d.fund();
    const funded = d.s();
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const grant = roundGrant(cfg, funded, pending.stops);
    const separate = pair.reduce((sum, cell) => sum + (settle(cfg, funded.machine.bets, funded.inventory.remainders, cell.index).fruitGrant.orange ?? 0), 0);
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const after = d.s();
    const stored = (after.inventory.fruits.orange ?? 0) - (funded.inventory.fruits.orange ?? 0);
    expect(stored).toBe(15);
    expect(stored).toBe(grant.fruits.orange ?? 0);
    expect(stored).toBe(after.machine.lastSpin?.fruitGrant.orange ?? 0);
    expect(separate).toBe(stored + 1);
    const h = await mount({ config: cfg, state: after });
    openMachine(h);
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${stored} 个`);
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe(String(stored).padStart(4, '0'));
    for (const cell of pair) {
      const lamp = h.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"]`)?.getAttribute('aria-label') ?? '';
      expect(lamp).toContain(`上局整局得橘子 ${stored} 个`);
      expect(lamp).not.toContain(`橘子 ${separate} 个`);
    }
    h.game.close();
  });

  it('上局收获和数码屏：水果局写个数，积分局写分，空奖写未中', async () => {
    const fruit = play('apple_big_1', { apple: 1 });
    const fruitUi = await mount({ config, state: fruit.after });
    openMachine(fruitUi);
    expect(fruitUi.text('[data-testid=mc-result-gain]')).toContain('苹果 +20 个');
    expect(fruitUi.text('[data-testid=mc-result-gain]')).not.toContain('机台积分 +0');
    expect(fruitUi.text('.mc-harvest-label')).toBe('本局收获 · 苹果');
    expect(fruitUi.text('[data-testid=machine-harvest-readout]')).toBe('0020');
    fruitUi.game.close();

    const point = play('bell_big_1', { bell: 1 });
    const pointUi = await mount({ config, state: point.after });
    openMachine(pointUi);
    const gained = pointsFor(point.pending.pointGrant, point.pending.credit!.rate);
    expect(pointUi.text('[data-testid=mc-result-gain]')).toContain(`机台积分 +${gained} 分`);
    expect(pointUi.text('.mc-harvest-label')).toBe('本局收获 · 机台分');
    expect(pointUi.text('[data-testid=machine-harvest-readout]')).toBe(String(gained).padStart(4, '0'));
    pointUi.game.close();

    const empty = play('bar_120', { apple: 1 });
    const emptyUi = await mount({ config, state: empty.after });
    openMachine(emptyUi);
    expect(emptyUi.text('[data-testid=mc-result-gain]')).toContain('未中');
    expect(emptyUi.text('.mc-harvest-label')).toBe('本局收获 · 未中');
    expect(emptyUi.text('[data-testid=machine-harvest-readout]')).toBe('0000');
    emptyUi.game.close();
  });

  it('旧四果局迁移后，灯格按快照写四果，不按现行积分图案写成 0 分', async () => {
    const e4 = economy4Config();
    const forced = forceStop(e4, 'bar_2');
    const cell = forced.machine.cells.find((item) => item.id === 'bar_2')!;
    expect(cell.index).toBe(22);
    expect(cell.multiplier).toBe(50);
    const base = createInitialState({ sessionId: 'r280-e4-bar', seed: SEED, config: forced, createdOn: localDate() });
    base.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: forced.key, atSeq: 0 };
    const d = driver(forced, base);
    d.ok({ type: 'InsertCoins', amountMinor: 1000 });
    d.ok({ type: 'SetBet', symbolId: 'bar', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    const played = d.s();
    expect(played.machine.lastSpin?.fruitGrant).toEqual({ apple: 50, orange: 31, papaya: 25, watermelon: 12 });
    const raw = structuredClone(played) as unknown as Record<string, any>;
    raw.schemaVersion = 9;
    for (const spin of [raw.machine.pendingSpin, raw.machine.lastSpin]) if (spin) delete spin.pointGrant;
    delete raw.flags.pointRuleMigration;
    const text = JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: raw.seq, savedAt: 1, gameVersion: 'e4-v9', writer: { writerId: 'old', writerGeneration: 1 } }));
    const decoded = decodeEnvelope(text, { config, legacyConfigs: bundledLegacyConfigs(config) });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state.machine.lastSpin?.pointGrant).toBe(0);
    expect(decoded.state.machine.lastSpin?.fruitGrant).toEqual({ apple: 50, orange: 31, papaya: 25, watermelon: 12 });
    const h = await mount({ config, state: decoded.state });
    openMachine(h);
    const label = h.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"]`)?.getAttribute('aria-label') ?? '';
    expect(label).toContain('上局得苹果 50 个、橘子 31 个、木瓜 25 个、西瓜 12 个');
    expect(label).not.toContain('机台积分');
    const gain = h.text('[data-testid=mc-result-gain]');
    expect(gain).toContain('苹果 +50 个');
    expect(gain).toContain('橘子 +31 个');
    expect(gain).toContain('木瓜 +25 个');
    expect(gain).toContain('西瓜 +12 个');
    expect(gain).not.toContain('机台积分 0');
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe('0118');
    h.game.close();
  });

  it('第二局开奖中不显示上局零头，完成后按第二局快照', async () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    let state: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } };
    state = seedNextStop(state, config, 'bell_big_1');
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 185 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    d.ok({ type: 'ClearBets' });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    const apple = config.machine.cells.find((item) => item.index === 4)!;
    expect(apple.symbolId).toBe('apple');
    const live = d.s();
    live.rng = seedNextStop(live, config, apple.id).rng;
    const h = await mount({ config, state: live });
    openMachine(h);
    expect(h.text('[data-testid=mc-result-residue]')).toBe('另有零头 0.05 币存进机台');
    expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
    h.app.render();
    const pending = h.state().machine.pendingSpin!;
    expect(pending.stops[0]).toBe(4);
    expect(h.text('[data-testid=mc-result-summary]')).toContain('开奖中');
    expect(h.root.querySelector('[data-testid=mc-result-residue]')).toBeNull();
    expect(h.root.querySelector('[data-testid=harvest-residue]')).toBeNull();
    expect(h.text('[data-testid=mc-record]')).not.toContain('另有零头');
    expect(h.game.dispatch({ type: 'CompleteSpin', spinId: pending.spinId }).ok).toBe(true);
    h.app.ui.spin = null;
    h.app.render();
    expect(h.state().machine.lastSpin?.fruitGrant.apple).toBe(20);
    expect(h.state().machine.lastSpin?.pointGrant).toBe(0);
    expect(h.root.querySelector('[data-testid=mc-result-residue]')).toBeNull();
    expect(h.text('[data-testid=mc-record]')).not.toContain('另有零头');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('苹果 +20 个');
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('data-value')).toBe('0020');
    h.game.close();
  });

  it('火车只亮第一格时不写本局合计，全部入库后才写', async () => {
    const state = newState(config);
    state.machine = {
      ...state.machine,
      level: 2,
      upgradeTxnId: 'train-280',
      ruleProfile: 'mixed',
      bets: { ...state.machine.bets, apple: 1 },
    };
    state.growth = { ...state.growth, machineLevelPeak: 2 };
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 500 });
    const ready = d.s();
    ready.rng = createRng([123, 267, 3, 1]);
    const h = await mount({ config, state: ready });
    openMachine(h);
    expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
    const pending = h.state().machine.pendingSpin!;
    expect(pending.stops[0]).toBe(9);
    expect(pending.rule?.train?.route).toEqual([4, 5, 6]);
    h.app.ui.spin = { spinId: pending.spinId, cell: 4, phase: 'train', trainLit: [4], trainLabel: 'LUCK · 火车' };
    h.app.render();
    expect(h.state().machine.pendingSpin).not.toBeNull();
    const lamps = [...h.root.querySelectorAll('.m35-lamp')].map((el) => el.getAttribute('aria-label') ?? '');
    expect(lamps.join('\n')).not.toContain('本局');
    expect(h.text('[data-testid=mc-result-gain]')).not.toContain('本局');
    expect(h.text('[data-testid=mc-result-summary]')).not.toContain('苹果');
    expect(h.text('.mc-harvest-label')).not.toContain('本局');
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('aria-label') ?? '').not.toContain('本局');
    const total = pending.fruitGrant.apple ?? 0;
    expect(total).toBe(32);
    expect(lamps.join('\n')).not.toContain(`苹果 ${total} 个`);
    expect(h.game.dispatch({ type: 'CompleteSpin', spinId: pending.spinId }).ok).toBe(true);
    h.app.ui.spin = null;
    h.app.render();
    const stored = h.state().machine.lastSpin?.fruitGrant.apple;
    const first = h.root.querySelector('.m35-lamp[data-cell-index="4"]')?.getAttribute('aria-label') ?? '';
    const second = h.root.querySelector('.m35-lamp[data-cell-index="5"]')?.getAttribute('aria-label') ?? '';
    expect(first).toContain(`上局整局得苹果 ${stored} 个`);
    expect(second).toContain(`上局整局得苹果 ${stored} 个`);
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`苹果 +${stored} 个`);
    h.game.close();
  });

  it('混合火车入库后每盏灯只写自己单灯命中可得：整局苹果 32、木瓜 30 只在上局收获', async () => {
    const state = newState(config);
    state.machine = {
      ...state.machine,
      level: 2,
      upgradeTxnId: 'train-mixed-280',
      ruleProfile: 'mixed',
      bets: { ...state.machine.bets, apple: 1, papaya: 1 },
    };
    state.growth = { ...state.growth, machineLevelPeak: 2 };
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 500 });
    const ready = d.s();
    ready.rng = createRng([123, 267, 3, 1]);
    const h = await mount({ config, state: ready });
    openMachine(h);
    expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
    const pending = h.state().machine.pendingSpin!;
    expect(pending.rule?.train?.route).toEqual([4, 5, 6]);
    expect(h.game.dispatch({ type: 'CompleteSpin', spinId: pending.spinId }).ok).toBe(true);
    h.app.ui.spin = null;
    h.app.render();
    const grant = h.state().machine.lastSpin?.fruitGrant ?? {};
    expect(grant.apple).toBe(32);
    expect(grant.papaya).toBe(30);
    const textAt = (index: number) => h.root.querySelector(`.m35-lamp[data-cell-index="${index}"] .m35-lamp-yield`)?.textContent ?? '';
    const single = (index: number) => {
      const live = cellReward(config, h.state(), index).live.filter((amount) => amount.qty > 0);
      expect(live).toHaveLength(1);
      return `${live[0]!.qty}${live[0]!.unit}`;
    };
    expect(textAt(4)).toBe('20个');
    for (const index of [4, 5, 6]) expect(textAt(index)).toBe(single(index));
    const painted = [...h.root.querySelectorAll('.m35-lamp-yield')].map((el) => el.textContent ?? '');
    expect(painted).not.toContain('32个');
    expect(painted.some((text) => text.includes('、'))).toBe(false);
    // 灯格几何在 scripts/capture-machine-280.mjs 的「混合火车」场景里用 getClientRects 核对。这里的 DOM 不排版。
    expect(h.text('[data-testid=mc-result-gain]')).toContain('苹果 +32 个');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('木瓜 +30 个');
    h.game.close();
  });

  it('旧尾数 0.20 币、小橘子押 1 分：开转前灯上写 8 个、真入库 8 个，不只是 ×3；入库后改写下一次命中可得', async () => {
    const carried = newState(config);
    carried.inventory.remainders.orange = 20;
    carried.machine.bets.orange = 1;
    const cell = cellBy('orange', 3);
    const preview = cellReward(config, carried, cell.index);
    expect(fruitQty(preview.live, 'orange')).toBe(8);
    const before = await mount({ config, state: structuredClone(carried) });
    openMachine(before);
    const shown = before.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"] .m35-lamp-yield`)?.textContent ?? '';
    const mult = before.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"] .m35-lamp-inner-mult`)?.textContent ?? '';
    expect(mult).toBe('×3');
    expect(shown).toBe('8个');
    before.game.close();

    const result = play('orange_small', { orange: 1 }, carried);
    expect(result.after.inventory.fruits.orange).toBe(8);
    const settled = await mount({ config, state: result.after });
    openMachine(settled);
    const won = settled.root.querySelector(`.m35-lamp[data-cell-index="${result.cell.index}"]`);
    expect(won?.querySelector('.m35-lamp-inner-mult')?.textContent).toBe('×3');
    const next = fruitQty(cellReward(config, result.after, result.cell.index).live, 'orange');
    expect(next).toBe(7);
    expect(won?.querySelector('.m35-lamp-yield')?.textContent ?? '').toBe(`${next}个`);
    expect(won?.getAttribute('aria-label') ?? '').toContain('上局得橘子 8 个');
    expect(settled.text('[data-testid=mc-result-gain]')).toContain('橘子 +8 个');
    settled.game.close();
  });

  it('装了组件后奖表不再指向已移除的押分预览，图例指向灯上的当前命中可得；上局 21 分在上局收获', async () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    const cell = config.machine.cells.find((item) => item.id === 'bell_big_1')!;
    let state: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } };
    state = seedNextStop(state, config, 'bell_big_1');
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 185 });
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const snap = snapshotPoints(pending.pointGrant, pending.credit!.rate, 100);
    expect(snap.points).toBe(21);
    expect(snap.residue).toBe('另有零头 0.05 币存进机台');
    const h = await mount({ config, state: d.s() });
    openMachine(h);
    expect(h.root.querySelector('[data-testid=bet-reward-preview]')).toBeNull();
    const head = h.text('[data-testid=mc-rewards]');
    expect(head).not.toContain('押分预览');
    expect(head).toContain('灯上数字是按现在押分命中可得，上局所得看上局收获');
    expect(h.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"] .m35-lamp-yield`)?.textContent).toBe(`${pointQty(cellReward(config, h.state(), cell.index).live)}分`);
    expect(h.text('[data-testid=mc-result-gain]')).toContain('机台积分 +21 分');
    h.game.close();
  });

  it('预览的积分按当前机台价值加奖励后的整分差，含原有零头', () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    const cell = config.machine.cells.find((item) => item.id === 'bell_big_1')!;
    const d = driver(config, { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } });
    d.ok({ type: 'InsertCoins', amountMinor: 185 });
    const state = d.s();
    const view = cellReward(config, state, cell.index);
    const rate = currentModifiers(state, config).creditRate!;
    expect(pointQty(view.live)).toBe(pointGain(state.machine.credit!.value, 2000, rate));
    expect(pointQty(view.live)).toBe(22);
  });
});
