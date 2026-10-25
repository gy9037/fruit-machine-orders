// R4 A 简单校准（AC-049、AC-050；01-system §8.3 例 Q／R；02-economy §7、§9；DR-002）。
// 金额为最小单位：100 = 1 币。阈值与补足目标均为 MIN_BET×BET_COIN_MINOR = 100；冷却 60 秒有效经营时间。
import { describe, expect, it } from 'vitest';
import { RECOVERY_A, checkInvariants, liquidationQuote, recoveryCheck } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { forceStop, newState, sampleConfig } from './helpers';
import { driver, fixedBox, withItems } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { wall } from './t5-helpers';

const config = sampleConfig();
const COOLDOWN = RECOVERY_A.cooldownMs;

/** 资金耗尽的档：可选水果、尾数与物品（期初现金同步，账本守恒）。 */
function poor(
  cash: number,
  opts: { fruits?: Record<string, number>; remainders?: Record<string, number>; items?: Array<{ defId: string; slot?: string }>; cfg?: GameConfig } = {},
): GameState {
  const cfg = opts.cfg ?? config;
  const base = withItems(newState(cfg), cfg, opts.items ?? [], { cash });
  return {
    ...base,
    inventory: {
      ...base.inventory,
      fruits: { ...base.inventory.fruits, ...opts.fruits },
      remainders: { ...base.inventory.remainders, ...opts.remainders },
    },
  };
}

describe('配置：A 模式参数', () => {
  it('阈值与补足目标 = 1 币，冷却 60 秒，不读取 B 的 1200／180 秒／50%', () => {
    expect(config.recovery).toMatchObject({ mode: 'A', threshold: 100, target: 100, cooldownMs: 60_000, withholdBp: 0, blockSpending: [] });
    expect(config.recovery.target).toBe(config.machine.bet.min * config.machine.bet.coinMinor);
  });
});

describe('AC-049 资格、清算与补足', () => {
  it('只有现金不足：补足到 1 币，无欠款，账本与统计单列补助', () => {
    const d = driver(config, poor(30));
    const events = d.ok({ type: 'ClaimRecovery' });
    const s = d.s();
    expect(s.wallet).toEqual({ cash: 100, frozen: 0, recoveryOutstanding: 0 });
    expect(s.timers.recoveryCooldownMs).toBe(COOLDOWN);
    expect(s.stats).toMatchObject({ recoveryClaims: 1, recoveryGranted: 70 });
    expect(s.ledger.at(-1)).toMatchObject({ delta: 70, reason: 'recovery' });
    expect(events).toEqual([expect.objectContaining({ type: 'RecoveryClaimed', liquidated: 0, grant: 70, cooldownMs: COOLDOWN })]);
  });

  it('清算水果／尾数按当前实际回收价（含回收分拣器、逐项取整）；已装组件保留且不计入', () => {
    // recycler +3%：apple 3×25=75→77，grape 尾数 10→10；5+77+10=92 → 补 8。
    const start = poor(5, { fruits: { apple: 3 }, remainders: { grape: 10 }, items: [{ defId: 'recycler', slot: 'slot_1' }] });
    const quote = liquidationQuote(start, config);
    expect(quote).toMatchObject({ total: 87, fruits: [{ fruitId: 'apple', qty: 3, amount: 77 }], remainders: [{ fruitId: 'grape', remainder: 10, amount: 10 }], items: [] });
    const d = driver(config, start);
    d.ok({ type: 'ClaimRecovery' });
    const s = d.s();
    expect(s.wallet.cash).toBe(100);
    expect(s.inventory.fruits.apple).toBe(0);
    expect(s.inventory.remainders.grape).toBe(0);
    expect(s.machine.slots.slot_1).not.toBeNull();
    expect(s.stats.recoveryGranted).toBe(8);
    expect(s.ledger.slice(-3).map((e) => [e.reason, e.delta])).toEqual([
      ['sell_fruit', 77],
      ['sell_remainder', 10],
      ['recovery', 8],
    ]);
  });

  it('同样的组件卸下后进入仓库即计入资格资产（green 组件 3 币）→ 不需要校准', () => {
    const installed = poor(5, { items: [{ defId: 'recycler', slot: 'slot_1' }] });
    expect(recoveryCheck(installed, config).eligible).toBe(true);
    const d = driver(config, installed);
    d.ok({ type: 'UninstallComponent', slotId: 'slot_1' });
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED', recorded: true });
  });

  it('多种水果尾数逐项清算，不跨水果拼枚', () => {
    const d = driver(config, poor(0, { remainders: { apple: 24, orange: 39 } }));
    d.ok({ type: 'ClaimRecovery' });
    expect(d.s().wallet.cash).toBe(100);
    expect(d.s().stats.recoveryGranted).toBe(37);
    expect(d.s().inventory.fruits).toMatchObject({ apple: 0, orange: 0 });
  });

  it('仓库物品按基础价清算入账（M1 最低基础价已达 1 币，此处用 gray 杂物 0.30 币的配置副本）', () => {
    const cheap = structuredClone(config);
    cheap.items.find((d) => d.id === 'junk_gray')!.basePriceMinor = 30;
    const d = driver(cheap, poor(10, { cfg: cheap, items: [{ defId: 'junk_gray' }] }));
    const events = d.ok({ type: 'ClaimRecovery' });
    expect(events[0]).toMatchObject({ liquidated: 30, grant: 60, itemIds: ['it_000001'] });
    expect(d.s().inventory.items).toEqual({});
    expect(d.s().stats.itemsSold).toBe(1);
    expect(d.s().ledger.slice(-2).map((e) => [e.reason, e.delta])).toEqual([
      ['sell_item', 30],
      ['recovery', 60],
    ]);
  });

  it('M1 配置下任一仓库物品都使资产达阈值', () => {
    for (const def of config.items) {
      expect(def.basePriceMinor).toBeGreaterThanOrEqual(100);
      expect(recoveryCheck(poor(0, { items: [{ defId: def.id }] }), config)).toMatchObject({ eligible: false, reason: 'E_RECOVERY_NOT_NEEDED' });
    }
  });

  it('例 Q：green 杂物使资产达阈值 → 拒绝；先卖掉后重新校验仍拒绝（不按出售前现金判贫困）', () => {
    // 合法前置：含旧杂物的旧档为 41 池，绿杂物在本轮清单（×1）；物品只经周期收购出售（#115）。
    const d = driver(config, withBuybackRows(poor(10, { items: [{ defId: 'junk_green' }] }), config, ['junk_green'], { pool: 'compat' }));
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' });
    d.ok({ type: 'SellBuyback', round: d.s().shop!.round, itemIds: [Object.keys(d.s().inventory.items)[0]!] });
    expect(d.s().wallet.cash).toBe(410);
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' });
    expect(d.s().stats.recoveryClaims).toBe(0);
  });

  it('例 R：尾数 r 与现金不足 → 清 r 再补差额；先独立回收 r 后领取只补新差额，不再清 r', () => {
    const a = driver(config, poor(20, { remainders: { grape: 60 } }));
    a.ok({ type: 'ClaimRecovery' });
    expect(a.s().wallet.cash).toBe(100);
    expect(a.s().stats.recoveryGranted).toBe(20);
    expect(a.s().inventory.remainders.grape).toBe(0);

    const b = driver(config, poor(20, { remainders: { grape: 60 } }));
    b.ok({ type: 'SellRemainder', fruitId: 'grape' });
    const events = b.ok({ type: 'ClaimRecovery' });
    expect(events[0]).toMatchObject({ type: 'RecoveryClaimed', liquidated: 0, grant: 20, remainders: [] });
    expect(b.s().wallet.cash).toBe(100);
  });

  it('重复请求（同 commandId）不再发钱；同 ID 换命令拒绝', () => {
    const d = driver(config, poor(0));
    const meta = d.store.nextMeta()!;
    expect(d.store.dispatch({ type: 'ClaimRecovery', meta })).toMatchObject({ ok: true, replayed: false });
    const after = d.s();
    expect(d.store.dispatch({ type: 'ClaimRecovery', meta })).toMatchObject({ ok: true, replayed: true });
    expect(d.store.dispatch({ type: 'Noop', meta })).toMatchObject({ ok: false, reason: 'E_COMMAND_ID_CONFLICT' });
    expect(d.s()).toBe(after);
    expect(d.s().stats).toMatchObject({ recoveryClaims: 1, recoveryGranted: 100 });
  });

  it('冷却中拒绝并记录；冷却不因刷新清零', () => {
    const lose = forceStop(config, 'orange_1');
    const d = driver(lose, poor(0, { cfg: lose }));
    d.ok({ type: 'ClaimRecovery' });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    expect(d.s().wallet.cash).toBe(0);
    d.advance(20_000);
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_COOLDOWN', recorded: true });
    const remaining = d.s().timers.recoveryCooldownMs;
    expect(remaining).toBe(COOLDOWN - 20_000);
    d.reload();
    expect(d.s().timers.recoveryCooldownMs).toBe(remaining);
    // 双槽存档往返同样保留。
    const storage = new MemoryStorage();
    const sm = new SaveManager({ storage, config: lose, gameVersion: 't', now: wall });
    sm.save(d.s(), { writerId: 'w', writerGeneration: 1 });
    const loaded = new SaveManager({ storage, config: lose, gameVersion: 't', now: wall }).load();
    expect(loaded.kind === 'ok' && loaded.state.timers.recoveryCooldownMs).toBe(remaining);
    d.advance(remaining);
    d.ok({ type: 'ClaimRecovery' });
    expect(d.s().stats).toMatchObject({ recoveryClaims: 2, recoveryGranted: 200 });
  });

  it('有履约中订单（冻结）拒绝', () => {
    const d = driver(config, poor(400));
    d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered.find((id) => d.s().orders.byId[id]!.penalty <= 300)! });
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_BLOCKED' });
  });

  it('有未入库箱拒绝（不能用箱子藏资产）', () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
    const d = driver(cfg, poor(1200, { cfg }));
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(d.s().wallet.cash).toBe(0);
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
  });

  it('pendingSpin 期间拒绝（开奖白名单）', () => {
    const d = driver(config, poor(100));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    expect(d.send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
  });

  it('每次领取后不变量成立，recoveryOutstanding 恒 0', () => {
    const d = driver(config, poor(0, { fruits: { apple: 1 }, remainders: { peach: 30 } }));
    d.ok({ type: 'ClaimRecovery' });
    expect(checkInvariants(d.s(), config)).toEqual([]);
    expect(d.s().wallet.recoveryOutstanding).toBe(0);
  });
});

describe('冷却只计有效经营时间', () => {
  const withCooldown = (s: GameState, ms: number): GameState => ({ ...s, timers: { ...s.timers, recoveryCooldownMs: ms } });

  it('离线不计', () => {
    const d = driver(config, withCooldown(poor(0), 30_000));
    d.advance(10_000, false);
    expect(d.s().timers.recoveryCooldownMs).toBe(30_000);
    d.advance(10_000);
    expect(d.s().timers.recoveryCooldownMs).toBe(20_000);
  });

  it('单次大间隔只计 MAX_TICK_MS', () => {
    const d = driver(config, withCooldown(poor(0), 30_000));
    d.tick(10_000);
    expect(d.s().timers.recoveryCooldownMs).toBe(29_000);
  });

  it('搜箱入场与逐件揭晓不计；整箱入库后的余时计入', () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'gray' });
    const d = driver(cfg, withCooldown(poor(1200, { cfg }), 30_000));
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    // 入场 2 秒 + 两件 gray 各 3 秒 = 8 秒。
    d.advance(8_000);
    expect(d.s().boxes).toBeNull();
    expect(d.s().timers.recoveryCooldownMs).toBe(30_000);
    d.advance(1_000);
    expect(d.s().timers.recoveryCooldownMs).toBe(29_000);
  });

  it('开奖动画期间计入（不暂停）', () => {
    const d = driver(config, withCooldown(poor(100), 30_000));
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.advance(1_000);
    expect(d.s().timers.recoveryCooldownMs).toBe(29_000);
  });
});

describe('AC-050 领取后收入边界', () => {
  it('回收与订单收入全额入账、无扣还；买箱／接单不受周转限制', () => {
    const win = forceStop(config, 'apple_1');
    const d = driver(win, poor(0, { cfg: win }));
    d.ok({ type: 'ClaimRecovery' });
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.ok({ type: 'StartSpin' });
    d.ok({ type: 'CompleteSpin', spinId: d.s().machine.pendingSpin!.spinId });
    const apples = d.s().inventory.fruits.apple!;
    expect(apples).toBe(20);
    d.ok({ type: 'SellFruit', fruitId: 'apple', qty: apples });
    expect(d.s().ledger.at(-1)).toMatchObject({ reason: 'sell_fruit', delta: 500 });
    expect(d.s().wallet).toEqual({ cash: 500, frozen: 0, recoveryOutstanding: 0 });
    const order = d.s().orders.offered.find((id) => d.s().orders.byId[id]!.penalty + 100 <= 500)!;
    d.ok({ type: 'AcceptOrder', orderId: order });
    const buy = d.send({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(buy).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS' });
  });

  it('领取后交付订单：报酬全额入账、冻结本金全额解冻，无扣还', () => {
    const base = poor(0);
    const orderId = base.orders.offered.find((id) => base.orders.byId[id]!.demands.every((x) => x.kind === 'fruit'))!;
    expect(orderId).toBeDefined();
    const order = base.orders.byId[orderId]!;
    const fruits = Object.fromEntries(order.demands.map((x) => [x.kind === 'fruit' ? x.fruitId : '', x.qty]));
    const d = driver(config, base);
    d.ok({ type: 'ClaimRecovery' });
    expect(d.s().stats.recoveryClaims).toBe(1);
    // 领取后再获得货物与资金（模拟后续经营收入），接单冻结后交付。
    const funded = { ...d.s(), wallet: { ...d.s().wallet, cash: 100 + order.penalty }, ledgerOpeningCash: d.s().ledgerOpeningCash + order.penalty, inventory: { ...d.s().inventory, fruits: { ...d.s().inventory.fruits, ...fruits } } };
    const e = driver(config, funded);
    e.ok({ type: 'AcceptOrder', orderId });
    e.ok({ type: 'DeliverOrder', orderId });
    const reward = e.s().orders.byId[orderId]!.reward;
    expect(e.s().wallet).toEqual({ cash: 100 + order.penalty + reward, frozen: 0, recoveryOutstanding: 0 });
    expect(e.s().ledger.slice(-2).map((x) => [x.reason, x.delta])).toEqual([
      ['unfreeze', 0],
      ['order_reward', reward],
    ]);
  });
});
