// L2：T4 箱子、搜箱与出售（docs/plan/05-acceptance-playtest.md AC-030—AC-036；01-system.md §6）。
// #115 起新箱按 #111 目录精确概率逐件抽 37 活跃品种、固定尺寸 4 列按需加高；物品只经周期收购出售（SellBuyback）。
// 金额均为最小单位：100 = 1 币。时长为毫秒；假时钟即 Tick 的 deltaMs。
import { describe, expect, it } from 'vitest';
import { apply, BOX_GRID_WIDTH, checkInvariants, COMMAND_TYPES, layoutBoxV2, MAX_TICK_MS } from '../src/domain';
import type { BoxSession, GameConfig, GameState } from '../src/domain';
import { CATALOG } from '../src/domain/catalog';
import { newState, sampleConfig, withOrderCustomer } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { available, publicOrderDriver as driver, fixedBox, itemId, types, withItems } from './t4-helpers';

const config = sampleConfig();
const { openMs } = config.boxes;
const SCRAP = config.boxes.types.find((b) => b.id === 'scrap')!;
const minRows = (b: (typeof config.boxes.types)[number]): number => (b.drop.kind === 'catalog' ? b.drop.minRows : 0);
const revealOf = (q: string): number => config.qualities.find((x) => x.id === q)!.revealMs;
const footprintOf = (defId: string): { w: number; h: number } => config.items.find((d) => d.id === defId)!.footprint!;

function box(s: GameState): BoxSession {
  if (s.boxes === null) throw new Error('无搜箱会话');
  return s.boxes;
}

describe('AC-030 买箱固定内容（系统 §6.1）', () => {
  it('一次扣箱价、记账、生成箱内实例并进入入场；事件只给件数与占格', () => {
    const d = driver(config);
    const before = d.s();
    const events = d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const s = d.s();
    const b = box(s);
    expect(s.wallet.cash).toBe(before.wallet.cash - SCRAP.priceMinor);
    expect(s.ledger.at(-1)).toMatchObject({ delta: -SCRAP.priceMinor, reason: 'box_purchase', refId: 'bx_000001' });
    expect(b).toMatchObject({ boxId: 'bx_000001', boxTypeId: 'scrap', pricePaid: SCRAP.priceMinor, status: 'opening', revealIndex: 0, revealElapsedMs: 0 });
    expect(b.layout.w).toBe(BOX_GRID_WIDTH);
    expect(b.layout.h).toBeGreaterThanOrEqual(minRows(SCRAP));
    expect([2, 3]).toContain(b.entries.length);
    expect(s.counters).toMatchObject({ box: 1, item: b.entries.length });
    expect(s.stats.boxesOpened).toBe(1);
    expect(s.rng).not.toEqual(before.rng);
    for (const e of b.entries) {
      const item = s.inventory.items[e.itemId]!;
      expect(item).toMatchObject({ location: 'box', slot: null, source: { kind: 'box', boxId: 'bx_000001' } });
      expect(e.revealMs).toBe(revealOf(item.quality));
      // 固定朝向的目录占格，不随品质改变。
      expect({ w: e.cells.w, h: e.cells.h }).toEqual(footprintOf(item.defId));
    }
    expect(types(events)).toEqual(['BoxBought']);
    const bought = events[0]!;
    expect(bought).toEqual({ type: 'BoxBought', seq: s.seq, boxId: 'bx_000001', boxTypeId: 'scrap', price: SCRAP.priceMinor, cells: b.entries.map((e) => e.cells) });
    expect(JSON.stringify(bought)).not.toMatch(/junk_|defId|quality/);
  });

  it('同种子同状态得到同一内容；揭晓中刷新后沿已存结果继续，不重抽', () => {
    const a = apply(newState(), { type: 'BuyBox', boxTypeId: 'premium', meta: { sessionId: 'test-session', seq: 1 } }, { config });
    const b = apply(newState(), { type: 'BuyBox', boxTypeId: 'premium', meta: { sessionId: 'test-session', seq: 1 } }, { config });
    expect(a.ok && b.ok && a.state).toEqual(b.ok && b.state);

    const d = driver(config);
    d.ok({ type: 'BuyBox', boxTypeId: 'premium' });
    const hidden = structuredClone(d.s());
    const sessionAtBuy = box(hidden);
    d.advance(openMs + (sessionAtBuy.entries[0]!.revealMs + 500));
    expect(box(d.s()).revealIndex).toBe(1);
    const rngMid = d.s().rng;
    d.reload();
    expect(d.s().rng).toEqual(rngMid);
    expect(box(d.s()).entries).toEqual(sessionAtBuy.entries);
    const total = sessionAtBuy.entries.reduce((a2, e) => a2 + e.revealMs, 0);
    const events = d.advance(total);
    const done = d.s();
    expect(done.boxes).toBeNull();
    expect(done.rng).toEqual(hidden.rng);
    for (const e of sessionAtBuy.entries) {
      expect(done.inventory.items[e.itemId]).toEqual({ ...hidden.inventory.items[e.itemId], location: 'warehouse' });
    }
    expect(types(events).filter((t) => t === 'BoxCompleted')).toHaveLength(1);
  });

  it('同一 BuyBox 重放不再扣款，返回原结果', () => {
    const d = driver(config);
    const cmd = { type: 'BuyBox' as const, boxTypeId: 'scrap', meta: d.store.nextMeta()! };
    d.store.dispatch(cmd);
    const after = d.s();
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(d.s()).toBe(after);
    expect(after.processedCommands.at(-1)).toMatchObject({ resultCode: 'ok', resultRef: 'bx_000001' });
  });

  it('未知箱型、已有未完成箱、配置版本不符 → 拒绝且状态不变', () => {
    const s = newState();
    const meta = (seq: number) => ({ sessionId: s.sessionId, seq });
    expect(apply(s, { type: 'BuyBox', boxTypeId: 'gold', meta: meta(1) }, { config })).toMatchObject({ ok: false, reason: 'E_INVALID_PARAMS' });
    expect(apply({ ...s, configId: 'm1@old' }, { type: 'BuyBox', boxTypeId: 'scrap', meta: meta(1) }, { config })).toMatchObject({
      ok: false,
      reason: 'E_CONFIG_MISMATCH',
    });
    const first = apply(s, { type: 'BuyBox', boxTypeId: 'scrap', meta: meta(1) }, { config });
    if (!first.ok) throw new Error(first.reason);
    expect(apply(first.state, { type: 'BuyBox', boxTypeId: 'scrap', meta: meta(2) }, { config })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
  });

  it('pendingSpin 期间买箱被拒（开奖与搜箱不重叠）', () => {
    const d = driver(config);
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fundAndSpin();
    const before = d.s();
    expect(d.send({ type: 'BuyBox', boxTypeId: 'scrap' })).toMatchObject({ ok: false, reason: 'E_PENDING_SPIN' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().boxes).toBeNull();
  });

  it('搜箱期间禁止下注／开奖／改装，允许订单与周期收购出售；买第二箱被拒且 A 不变（例 J）', () => {
    // 合法前置：持旧杂物的旧档为 41 池，灰杂物在本轮清单（×1）。
    const d = driver(config, withBuybackRows(withItems(newState(), config, [{ defId: 'junk_gray' }, { defId: 'efficiency' }]), config, ['junk_gray'], { pool: 'compat' }));
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const a = available(d.s());
    expect(d.send({ type: 'BuyBox', boxTypeId: 'workshop' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(d.send({ type: 'SetBet', symbolId: 'apple', amount: 1 })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(d.send({ type: 'StartSpin' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(d.send({ type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(available(d.s())).toBe(a);
    d.ok({ type: 'SellBuyback', round: d.s().shop!.round, itemIds: [itemId(1)] });
    expect(available(d.s())).toBe(a + 100);
  });
});

describe('AC-031 箱格与顺序（系统 §6.2）', () => {
  it('固定尺寸 first-fit、4 列按需加高：手算排列', () => {
    // 3×3 放 (0,0)；1×2 放 (3,0)；2×2 首行剩余放不下，放到 (0,3)；1×1 回填 (3,2)。
    expect(layoutBoxV2([{ w: 3, h: 3 }, { w: 1, h: 2 }, { w: 2, h: 2 }, { w: 1, h: 1 }], 3)).toEqual({
      ok: true,
      layout: { w: 4, h: 5 },
      cells: [
        { x: 0, y: 0, w: 3, h: 3 },
        { x: 3, y: 0, w: 1, h: 2 },
        { x: 0, y: 3, w: 2, h: 2 },
        { x: 3, y: 2, w: 1, h: 1 },
      ],
    });
    // 小件放得下时不加高，按最少行数显示。
    expect(layoutBoxV2([{ w: 1, h: 1 }], 4)).toMatchObject({ ok: true, layout: { w: 4, h: 4 } });
  });

  it('三种箱型 × 多个种子：先知数量与占格，按目录尺寸 first-fit，无重叠、越界、漏件，只出现 37 活跃品种', () => {
    const active = new Set(CATALOG.items.map((i) => i.id));
    for (const type of config.boxes.types) {
      for (let k = 0; k < 40; k++) {
        const base = newState(config, `layout-${type.id}-${k}`);
        const s0 = { ...base, rng: { ...base.rng, s: [k + 1, k * 7 + 3, 99, k * 13] as [number, number, number, number] } };
        const r = apply(s0, { type: 'BuyBox', boxTypeId: type.id, meta: { sessionId: s0.sessionId, seq: 1 } }, { config });
        if (!r.ok) throw new Error(r.reason);
        const b = box(r.state);
        expect(checkInvariants(r.state, config)).toEqual([]);
        const defs = b.entries.map((e) => r.state.inventory.items[e.itemId]!.defId);
        for (const defId of defs) {
          expect(active.has(defId), defId).toBe(true);
          expect(defId.startsWith('junk_')).toBe(false);
        }
        const laid = layoutBoxV2(defs.map(footprintOf), minRows(type));
        expect(laid).toMatchObject({ ok: true, layout: b.layout });
        if (laid.ok) expect(laid.cells).toEqual(b.entries.map((e) => e.cells));
        expect(b.entries.map((e) => e.itemId)).toEqual(b.entries.map((_, i) => itemId(i + 1)));
      }
    }
  });

  it('逐件揭晓事件按序号依次发出，未揭晓件不出现在事件中', () => {
    const cfg = fixedBox(config, 'premium', { count: 5, quality: 'green', componentBp: 5000 });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'premium' });
    const entries = box(d.s()).entries;
    d.advance(openMs);
    const first = d.advance(2000);
    expect(first.filter((e) => e.type === 'BoxItemRevealed')).toEqual([
      { type: 'BoxItemRevealed', seq: d.s().seq, boxId: 'bx_000001', index: 0, itemId: entries[0]!.itemId, defId: d.s().inventory.items[entries[0]!.itemId]!.defId, quality: 'green' },
    ]);
    expect(JSON.stringify(first)).not.toContain(entries[1]!.itemId);
    const rest = d.advance(4 * 2000);
    expect(rest.filter((e) => e.type === 'BoxItemRevealed').map((e) => (e as { index: number }).index)).toEqual([1, 2, 3, 4]);
  });

  it('内容无法排列（配置错误：非六种已批尺寸）时购买被拒：不扣钱、不改 RNG', () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, defId: 'toolbox' });
    cfg.items.find((d) => d.id === 'toolbox')!.footprint = { w: 3, h: 2 };
    const s = newState(cfg);
    const r = apply(s, { type: 'BuyBox', boxTypeId: 'scrap', meta: { sessionId: s.sessionId, seq: 1 } }, { config: cfg });
    expect(r).toMatchObject({ ok: false, reason: 'E_BOX_LAYOUT' });
  });

  it('大件按需加高：两件 3×3 工具柜在最少 3 行的旧货箱里排成 6 行', () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, defId: 'drawer_parts_cabinet' });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const b = box(d.s());
    expect(b.layout).toEqual({ w: 4, h: 6 });
    expect(b.entries.map((e) => e.cells)).toEqual([
      { x: 0, y: 0, w: 3, h: 3 },
      { x: 0, y: 3, w: 3, h: 3 },
    ]);
    expect(checkInvariants(d.s(), cfg)).toEqual([]);
  });
});

describe('AC-032 品质耗时与扫描器（经济 §5.1、§6）', () => {
  it.each([
    // 品质、无扫描器揭晓毫秒、扫描器 ×0.75 后（向下取整）
    ['gray', 1000, 750],
    ['green', 1500, 1125],
    ['blue', 2000, 1500],
    ['purple', 3000, 2250],
    ['gold', 4000, 3000],
    ['red', 5000, 3750],
  ])('%s：入场与揭晓在阈值前 1ms 未完成、到阈值完成（%i／%i ms）', (quality, plain, scanned) => {
    for (const [withScanner, ms] of [
      [false, plain],
      [true, scanned],
    ] as const) {
      const cfg = fixedBox(config, 'scrap', { count: 1, quality });
      const start = withScanner ? withItems(newState(cfg), cfg, [{ defId: 'scanner', slot: 'slot_1' }]) : newState(cfg);
      const d = driver(cfg, start);
      d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
      expect(box(d.s()).entries[0]!.revealMs).toBe(ms);
      expect(openMs).toBe(1000);
      d.advance(openMs - 1);
      expect(box(d.s()).status).toBe('opening');
      expect(types(d.ok({ type: 'Tick', deltaMs: 1, online: true }))).toEqual(['BoxOpened']);
      expect(box(d.s())).toMatchObject({ status: 'revealing', revealIndex: 0, revealElapsedMs: 0 });
      d.advance(ms - 1);
      expect(box(d.s())).toMatchObject({ revealIndex: 0, revealElapsedMs: ms - 1 });
      expect(types(d.ok({ type: 'Tick', deltaMs: 1, online: true }))).toEqual(['BoxItemRevealed', 'BoxCompleted']);
      expect(d.s().boxes).toBeNull();
    }
  });

  it('扫描器只改逐件揭晓，不改入场耗时、箱价与掉落', () => {
    const plain = apply(newState(), { type: 'BuyBox', boxTypeId: 'workshop', meta: { sessionId: 'test-session', seq: 1 } }, { config });
    const scannedStart = withItems(newState(), config, [{ defId: 'scanner', slot: 'slot_1' }]);
    const scanned = apply(scannedStart, { type: 'BuyBox', boxTypeId: 'workshop', meta: { sessionId: 'test-session', seq: 1 } }, { config });
    if (!plain.ok || !scanned.ok) throw new Error('买箱失败');
    const p = box(plain.state);
    const q = box(scanned.state);
    expect(q.pricePaid).toBe(p.pricePaid);
    expect(q.entries.map((e) => e.cells)).toEqual(p.entries.map((e) => e.cells));
    expect(q.entries.map((e) => scanned.state.inventory.items[e.itemId]!.defId)).toEqual(p.entries.map((e) => plain.state.inventory.items[e.itemId]!.defId));
    expect(q.entries.map((e) => e.revealMs)).toEqual(p.entries.map((e) => Math.floor((e.revealMs * 7500) / 10000)));
  });
});

describe('跨 Tick 切段与订单暂停（系统 §9.3；技术 §6.2）', () => {
  /** small 单模板、已接一张订单、池未满的局面。 */
  function withActiveOrder(cfg: GameConfig) {
    const forced = structuredClone(cfg);
    for (const t of forced.orders.templates) t.weight = t.id === 'small' ? 1 : 0;
    const d = driver(forced, withOrderCustomer(newState(forced), forced));
    const orderId = d.s().orders.offered[0]!;
    d.ok({ type: 'AcceptOrder', orderId });
    return { d, orderId };
  }

  it('入场余时进入第一件、逐件余时顺延下一件', () => {
    const cfg = fixedBox(config, 'scrap', { count: 3, quality: 'green' }); // 每件 1500ms
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.tick(400);
    d.tick(400);
    expect(d.s().timers.boxOpenElapsedMs).toBe(800);
    expect(types(d.ok({ type: 'Tick', deltaMs: 300, online: true }))).toEqual(['BoxOpened']);
    expect(box(d.s())).toMatchObject({ status: 'revealing', revealIndex: 0, revealElapsedMs: 100 });
    expect(d.s().timers.boxOpenElapsedMs).toBe(0);
    d.tick(700);
    expect(types(d.ok({ type: 'Tick', deltaMs: 700, online: true }))).toEqual(['BoxItemRevealed']);
    expect(box(d.s())).toMatchObject({ revealIndex: 1, revealElapsedMs: 0 });
    d.tick(750);
    d.tick(1);
    expect(types(d.ok({ type: 'Tick', deltaMs: 750, online: true }))).toEqual(['BoxItemRevealed']);
    expect(box(d.s())).toMatchObject({ revealIndex: 2, revealElapsedMs: 1 });
    d.advance(1498);
    expect(types(d.ok({ type: 'Tick', deltaMs: 1, online: true }))).toEqual(['BoxItemRevealed', 'BoxCompleted']);
  });

  it('整箱完成前的时长不推进订单／补单，完成后的余时按正常上下文推进', () => {
    const cfg = fixedBox(config, 'scrap', { count: 1, quality: 'green' });
    const { d, orderId } = withActiveOrder(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const before = d.s();
    const remaining0 = before.orders.byId[orderId]!.remainingMs!;
    const refill0 = before.timers.refillElapsedMs;
    d.advance(openMs + 1100);
    expect(d.s().orders.byId[orderId]!.remainingMs).toBe(remaining0);
    expect(d.s().timers.refillElapsedMs).toBe(refill0);
    // 本 Tick 1000ms：400ms 揭晓完成并入库，余 600ms 归入正常上下文。
    expect(types(d.ok({ type: 'Tick', deltaMs: 1000, online: true }))).toEqual(['BoxItemRevealed', 'BoxCompleted']);
    expect(d.s().boxes).toBeNull();
    expect(d.s().orders.byId[orderId]!.remainingMs).toBe(remaining0 - 600);
    expect(d.s().timers.refillElapsedMs).toBe(refill0 + 600);
    d.tick(MAX_TICK_MS);
    expect(d.s().orders.byId[orderId]!.remainingMs).toBe(remaining0 - 1600);
  });

  it('恰在边界完成时余时为 0，订单不推进；下一 Tick 恢复', () => {
    const cfg = fixedBox(config, 'scrap', { count: 1, quality: 'green' });
    const { d, orderId } = withActiveOrder(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const remaining0 = d.s().orders.byId[orderId]!.remainingMs!;
    d.advance(openMs + 1500);
    expect(d.s().boxes).toBeNull();
    expect(d.s().orders.byId[orderId]!.remainingMs).toBe(remaining0);
    d.tick(250);
    expect(d.s().orders.byId[orderId]!.remainingMs).toBe(remaining0 - 250);
  });

  it('开奖动画（pendingSpin）期间订单照常推进', () => {
    const { d, orderId } = withActiveOrder(config);
    const remaining0 = d.s().orders.byId[orderId]!.remainingMs!;
    d.ok({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    d.fundAndSpin();
    d.tick(1000);
    expect(d.s().orders.byId[orderId]!.remainingMs).toBe(remaining0 - 1000);
  });
});

describe('AC-033 离开搜箱与隐藏暂停（系统 §6.3）', () => {
  it('在线（任何页面）继续；隐藏／离线时入场与揭晓都不推进，返回从原进度继续', () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'green' });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.advance(500);
    d.advance(10_000, false);
    expect(d.s().timers.boxOpenElapsedMs).toBe(500);
    expect(box(d.s()).status).toBe('opening');
    d.advance(500 + 1500 + 300);
    const mid = box(d.s());
    expect(mid).toMatchObject({ revealIndex: 1, revealElapsedMs: 300 });
    const offline = d.advance(30_000, false);
    expect(offline).toEqual([]);
    expect(box(d.s())).toEqual(mid);
    d.reload();
    expect(box(d.s())).toEqual(mid);
    expect(d.s().inventory.items[mid.entries[0]!.itemId]!.location).toBe('box');
    expect(d.send({ type: 'SellBuyback', round: d.s().shop!.round, itemIds: [mid.entries[0]!.itemId] })).toMatchObject({ ok: false, reason: 'E_ITEM_IN_BOX' });
    expect(d.send({ type: 'BuyBox', boxTypeId: 'scrap' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    expect(types(d.advance(1200))).toEqual(['BoxItemRevealed', 'BoxCompleted']);
  });
});

describe('AC-034 入库防重（系统 §6.3 例 K）', () => {
  it('整箱只入库一次；CollectBox、重复 Tick 与连续刷新都不复制实例', () => {
    const cfg = fixedBox(config, 'scrap', { count: 2, quality: 'green', componentBp: 5000 });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(d.send({ type: 'CollectBox', boxId: 'bx_000001' })).toMatchObject({ ok: false, reason: 'E_BOX_ACTIVE' });
    // 揭晓第一件后库存仍无该件
    d.advance(openMs + 1500);
    const firstId = itemId(1);
    expect(d.s().inventory.items[firstId]!.location).toBe('box');
    const events = d.advance(1500);
    expect(types(events)).toEqual(['BoxItemRevealed', 'BoxCompleted']);
    const done = d.s();
    expect(events.at(-1)).toEqual({ type: 'BoxCompleted', seq: done.seq, boxId: 'bx_000001', itemIds: [itemId(1), itemId(2)] });
    const snapshot = done.inventory.items;
    expect(Object.values(snapshot).filter((i) => i.location === 'warehouse')).toHaveLength(2);
    expect(d.send({ type: 'CollectBox', boxId: 'bx_000001' })).toMatchObject({ ok: false, reason: 'E_NO_BOX' });
    d.reload();
    d.reload();
    expect(types(d.advance(5000))).toEqual([]);
    expect(d.s().inventory.items).toEqual(snapshot);
    expect(d.s().counters.item).toBe(2);
    expect(d.s().stats.boxesOpened).toBe(1);
  });
});

describe('AC-035 买箱不足（异常）', () => {
  it('可用资金差一最小单位：拒绝，RNG、资金、任务与物品都不变；恰好够则成功', () => {
    const short = withItems(newState(), config, [], { cash: SCRAP.priceMinor - 1 });
    const d = driver(config, short);
    const before = d.s();
    expect(d.send({ type: 'BuyBox', boxTypeId: 'scrap' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS', recorded: true });
    const after = d.s();
    expect(after.rng).toEqual(before.rng);
    expect(after.wallet).toEqual(before.wallet);
    expect(after.boxes).toBeNull();
    expect(after.inventory).toEqual(before.inventory);
    expect(after.counters).toEqual(before.counters);

    const exact = driver(config, withItems(newState(), config, [], { cash: SCRAP.priceMinor }));
    exact.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    expect(exact.s().wallet.cash).toBe(0);
  });

  it('冻结部分不能用于买箱（按 cash − frozen）', () => {
    const cfg = structuredClone(config);
    for (const t of cfg.orders.templates) t.weight = t.id === 'small' ? 1 : 0;
    const start = withItems(newState(cfg), cfg, [], { cash: SCRAP.priceMinor + 200 - 1 });
    const d = driver(cfg, start);
    d.ok({ type: 'AcceptOrder', orderId: d.s().orders.offered[0]! }); // 冻结 200
    expect(d.s().wallet.cash).toBeGreaterThanOrEqual(SCRAP.priceMinor);
    expect(d.send({ type: 'BuyBox', boxTypeId: 'scrap' })).toMatchObject({ ok: false, reason: 'E_INSUFFICIENT_FUNDS' });
  });
});

describe('AC-036 无组件箱与周期收购出售（系统 §6.4；#115）', () => {
  it('全灰材料箱正常入库，常驻出售关闭，只按本轮清单出售；不补送组件，无直接买组件入口', () => {
    const cfg = fixedBox(config, 'scrap', { count: 3, quality: 'gray' });
    const d = driver(cfg);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    d.advance(openMs + 3 * 3000);
    const items = Object.values(d.s().inventory.items);
    expect(items).toHaveLength(3);
    for (const it of items) expect(it).toMatchObject({ kind: 'material', quality: 'gray', location: 'warehouse' });
    expect(d.send({ type: 'SellItem', itemIds: [itemId(1)] })).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
    // 合法前置：把第 1、3 件的品种排进本轮清单（×1，灰材料基础价 1 币）。
    const listed = [...new Set([items[0]!.defId, items[2]!.defId])];
    const d2 = driver(cfg, withBuybackRows(d.s(), cfg, listed));
    const cash = d2.s().wallet.cash;
    const events = d2.ok({ type: 'SellBuyback', round: d2.s().shop!.round, itemIds: [itemId(1), itemId(3)] });
    expect(events).toMatchObject([{ type: 'BuybackSold', itemIds: [itemId(1), itemId(3)], amount: 200 }]);
    expect(d2.s().wallet.cash).toBe(cash + 200);
    expect(d2.s().ledger.at(-1)).toMatchObject({ delta: 200, reason: 'shop_buyback' });
    expect(d2.s().stats.itemsSold).toBe(2);
    expect(Object.keys(d2.s().inventory.items)).toEqual([itemId(2)]);
    // #120 新增的升级／旧件转换只改已有实例等级，不产出组件；仍没有直接买组件的命令。
    expect(COMMAND_TYPES.filter((t) => /Component/.test(t))).toEqual(['InstallComponent', 'UninstallComponent', 'UpgradeComponent', 'ConvertLegacyComponent']);
  });

  it('旧杂物出货竞争（例 L）：先卖后交单失败，先交后卖失败', () => {
    const cfg = structuredClone(config);
    // 已有旧杂物单的旧档：模板定义保留，测试副本恢复其权重以生成同类旧单（现行配置权重 0，不再新发）。
    for (const t of cfg.orders.templates) t.weight = t.id === 'salvage' ? 1 : 0;
    const start = withBuybackRows(
      withItems(newState(cfg), cfg, [{ defId: 'junk_gray' }, { defId: 'junk_gray' }, { defId: 'junk_gray' }, { defId: 'junk_green' }]),
      cfg,
      ['junk_green'],
      { pool: 'compat' },
    );
    const d = driver(cfg, start);
    const round = start.shop!.round;
    const [o1, o2] = d.s().orders.offered as [string, string];
    d.ok({ type: 'AcceptOrder', orderId: o1 });
    d.ok({ type: 'SellBuyback', round, itemIds: [itemId(4)] });
    expect(d.send({ type: 'DeliverOrder', orderId: o1 })).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT' });
    expect(d.send({ type: 'SellBuyback', round, itemIds: [itemId(4)] })).toMatchObject({ ok: false, reason: 'E_ITEM_NOT_FOUND' });

    const d2 = driver(cfg, start);
    d2.ok({ type: 'AcceptOrder', orderId: o2 });
    d2.ok({ type: 'DeliverOrder', orderId: o2 });
    expect(d2.send({ type: 'SellBuyback', round, itemIds: [itemId(4)] })).toMatchObject({ ok: false, reason: 'E_ITEM_NOT_FOUND' });
  });

  it.each<[string, string[], string]>([
    ['空数组', [], 'E_INVALID_PARAMS'],
    ['重复 ID', [itemId(1), itemId(1)], 'E_INVALID_PARAMS'],
    ['未知实例', [itemId(1), 'it_999999'], 'E_ITEM_NOT_FOUND'],
    ['已安装组件', [itemId(1), itemId(2)], 'E_ITEM_INSTALLED'],
    ['箱内物品', [itemId(1), itemId(4)], 'E_ITEM_IN_BOX'],
  ])('SellBuyback %s → 拒绝，不部分成交', (_n, ids, reason) => {
    const start = withBuybackRows(withItems(newState(), config, [{ defId: 'junk_blue' }, { defId: 'bulk', slot: 'slot_1' }, { defId: 'ledger' }]), config, ['junk_blue', 'bulk', 'ledger'], { pool: 'compat' });
    const d = driver(config, start);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' }); // 箱内实例从 it_000004 起
    const before = d.s();
    expect(d.send({ type: 'SellBuyback', round: before.shop!.round, itemIds: ids })).toMatchObject({ ok: false, reason });
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().shop).toEqual(before.shop);
  });

  it('未安装增强件与旧杂物按本轮报价出售，不受回收分拣器加价', () => {
    const start = withBuybackRows(
      withItems(newState(), config, [{ defId: 'recycler', slot: 'slot_1' }, { defId: 'bulk' }, { defId: 'scanner' }, { defId: 'junk_purple' }]),
      config,
      ['bulk', 'scanner', 'junk_purple'],
      { pool: 'compat' },
    );
    const d = driver(config, start);
    const cash = d.s().wallet.cash;
    d.ok({ type: 'SellBuyback', round: start.shop!.round, itemIds: [itemId(2), itemId(3), itemId(4)] });
    expect(d.s().wallet.cash).toBe(cash + 300 + 2000 + 3000);
  });
});

describe('#115 目录掉落期望（解析＋抽样）', () => {
  /** 每件基础价期望的精确分数：Σ p_i × 基础价_i（BigInt 通分，不经浮点）。 */
  function perItemBase(boxId: 'scrap' | 'workshop' | 'premium'): { num: bigint; den: bigint } {
    let num = 0n;
    let den = 1n;
    for (const item of CATALOG.items) {
      const p = item.drop[boxId];
      num = num * BigInt(p.den) + BigInt(p.num * item.basePriceMinor) * den;
      den *= BigInt(p.den);
    }
    return { num, den };
  }

  it('抽样：20000 只旧货箱的平均件数为 2.5、每件基础价均值接近解析值，从不出现旧杂物', () => {
    const N = 20_000;
    const base = newState();
    let rng = base.rng;
    let items = 0;
    let value = 0;
    for (let i = 0; i < N; i++) {
      const s0: GameState = { ...base, rng };
      const r = apply(s0, { type: 'BuyBox', boxTypeId: 'scrap', meta: { sessionId: s0.sessionId, seq: 1 } }, { config });
      if (!r.ok) throw new Error(r.reason);
      rng = r.state.rng;
      const entries = box(r.state).entries.map((e) => r.state.inventory.items[e.itemId]!);
      items += entries.length;
      for (const it of entries) {
        expect(it.kind).not.toBe('junk');
        value += config.items.find((d) => d.id === it.defId)!.basePriceMinor;
      }
    }
    expect(items / N).toBeCloseTo(2.5, 1);
    const ev = perItemBase('scrap');
    const expected = Number(ev.num) / Number(ev.den);
    expect(Math.abs(value / items - expected) / expected).toBeLessThan(0.03);
  });
});
