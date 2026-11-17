// @vitest-environment happy-dom
// #280：展示换算的个数／积分必须等于真实走一局后的入库和机台积分。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { creditBalance, currentModifiers, pointsFor, settle } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import {
  betHitLines,
  cellReward,
  fruitQty,
  LUCK_TOTAL_NOTE,
  pointGain,
  pointQty,
  referenceTierLine,
  roundGrant,
  settledPointGain,
  symbolTiers,
} from '../src/ui/reward-preview';
import { newState, sampleConfig, seedNextStop } from './helpers';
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
    expect(big.view!.referenceText).toBe('每押 1 分得机台积分 20 分');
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
    expect(h.text('[data-testid=bet-reward-preview]')).toContain('尚未押分');
    expect(h.text('[data-testid=bet-reward-preview]')).toContain(LUCK_TOTAL_NOTE);
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.text('[data-testid=bet-reward-preview]')).toContain('苹果 命中可得 12～20 个');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.text('[data-testid=bet-reward-preview]')).toContain('苹果 命中可得 24～40 个');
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
    const preview = spinning.text('[data-testid=bet-reward-preview]');
    expect(preview).toContain('苹果 命中可得 12～20 个');
    expect(preview).toContain('铃铛 命中可得 机台积分 6～40 分');
    expect(preview).toContain(LUCK_TOTAL_NOTE);
    expect(preview).not.toContain(`第 ${pending.stops[0]! + 1} 格`);
    spinning.game.close();
  });

  it('结算后落点格的本局所得读快照：橘子 7 个，不用新尾数重算成 8', async () => {
    const result = play('orange_small', { orange: 1 });
    expect(result.after.inventory.fruits.orange).toBe(7);
    expect(result.pending.newRemainders.orange).toBe(20);
    const h = await mount({ config, state: result.after });
    openMachine(h);
    const label = h.root.querySelector(`.m35-lamp[data-cell-index="${result.cell.index}"]`)?.getAttribute('aria-label') ?? '';
    expect(label).toContain('本局得橘子 7 个');
    expect(label).not.toContain('本局得橘子 8 个');
    expect(label).not.toContain('本局押 1 分得橘子 8 个');
    expect(label).toContain('下一局押 1 分得橘子 8 个');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('橘子 +7 个');
    expect(h.text('.mc-harvest-label')).toBe('本局收获 · 橘子');
    expect(h.text('[data-testid=machine-harvest-readout]')).toBe('0007');
    h.game.close();
  });

  it('积分进位：节能三级、投 185、铃铛 ×20，显示的整分差是 22 不是 21', async () => {
    const base = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } }]);
    const cell = config.machine.cells.find((item) => item.id === 'bell_big_1')!;
    let state: GameState = { ...base, machine: { ...base.machine, bets: { ...base.machine.bets, bell: 1 } } };
    state = seedNextStop(state, config, 'bell_big_1');
    const d = driver(config, state);
    d.ok({ type: 'InsertCoins', amountMinor: 185 });
    const beforeWhole = creditBalance(d.s(), config)!.whole;
    d.ok({ type: 'StartSpin' });
    const pending = d.s().machine.pendingSpin!;
    const afterBetWhole = creditBalance(d.s(), config)!.whole;
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const after = d.s();
    expect(creditBalance(after, config)!.whole - afterBetWhole).toBe(22);
    expect(creditBalance(after, config)!.whole - beforeWhole + 1).toBe(22);
    expect(settledPointGain(after.machine.credit!.value, pending.pointGrant, pending.credit!.rate)).toBe(22);
    const h = await mount({ config, state: after });
    openMachine(h);
    const label = h.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"]`)?.getAttribute('aria-label') ?? '';
    expect(label).toContain('本局得机台积分 22 分');
    expect(label).not.toContain('本局得机台积分 21 分');
    expect(h.text('[data-testid=mc-result-gain]')).toContain('机台积分 +22 分');
    expect(h.text('[data-testid=settle-points]')).not.toBeTruthy();
    h.click('[data-testid=machine-detail]');
    expect(h.text('[data-testid=settle-points]')).toContain('机台积分 +22 分');
    expect(h.text('.mc-harvest-label')).toBe('本局收获 · 机台分');
    expect(h.text('[data-testid=machine-harvest-readout]')).toBe('0022');
    h.game.close();
  });

  it('LUCK 同一种水果中两次时，整局显示等于共用一份旧尾数后的入库数', async () => {
    const oranges = config.machine.cells.filter((cell) => cell.symbolId === 'orange' && cell.multiplier === 10);
    expect(oranges).toHaveLength(2);
    const cfg = structuredClone(config);
    const luck = cfg.machine.luck!;
    luck.giftCounts = [{ lamps: 2, weight: 1 }];
    luck.giftWeights[luck.profileId] = cfg.machine.cells.map((cell) => (oranges.some((item) => item.index === cell.index) ? 2 : 0));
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
    d.ok({ type: 'CompleteSpin', spinId: pending.spinId });
    const after = d.s();
    const stored = (after.inventory.fruits.orange ?? 0) - (funded.inventory.fruits.orange ?? 0);
    expect(stored).toBe(grant.fruits.orange ?? 0);
    expect(stored).toBe(after.machine.lastSpin?.fruitGrant.orange ?? 0);
    const h = await mount({ config: cfg, state: after });
    openMachine(h);
    expect(h.text('[data-testid=mc-result-gain]')).toContain(`橘子 +${stored} 个`);
    expect(h.text('[data-testid=machine-harvest-readout]')).toBe(String(stored).padStart(4, '0'));
    const doubled = oranges.reduce((sum, cell) => sum + fruitQty(cellReward(cfg, funded, cell.index).live, 'orange'), 0);
    expect(doubled).toBeGreaterThanOrEqual(stored);
    for (const cell of oranges) {
      const lamp = h.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"]`)?.getAttribute('aria-label') ?? '';
      expect(lamp).toContain(`本局整局得橘子 ${stored} 个`);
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
    const gained = settledPointGain(point.after.machine.credit!.value, point.pending.pointGrant, point.pending.credit!.rate);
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
