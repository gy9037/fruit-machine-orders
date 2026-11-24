import { legacyPayloadBeforeCustomerPolicy, legacyConfig } from './helpers';
import { withOrderCustomer } from './helpers';
import { expectedMigratedOrders } from './helpers';
// #115 验收：37 项目录掉落、固定尺寸新箱／旧箱快照、周期收购与持久化、停新 salvage、清算与迁移链。
// 证据分类：
// - [单元] 领域纯函数与 Store 驱动，固定种子；期望值按目录分数、手算布局或规则文字独立写出，不从实现反推；
// - [合法前置档] m1-economy-2（四果、目录前）下构造的旧档须先过旧配置不变量，再降为 v6 存档文本；
// - [注入] MemoryStorage 写入故障、短刷新周期或小品种池的配置副本（只改测试副本，不改现行配置）。
import { describe, expect, it } from 'vitest';
import { historicalInitialState as createInitialState } from './helpers';
import {
  apply,
  checkInvariants,
  drawRound,
  liquidationQuote,
  migrateCatalogRules,
  migrateFruitRules,
  offerOrders,
  SCHEMA_VERSION,
} from '../src/domain';
import type { BoxSession, Command, GameConfig, GameState, ItemInstance, Order, ShopState } from '../src/domain';
import { CATALOG } from '../src/domain/catalog';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { asV3Text, asV5Text, buildLegacy } from './fruit-103-helpers';
import { bundledLegacyConfigs, economy2Config, economy3Config, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { makeTab, MockLockManager, saveManager, seedStorage } from './t5-helpers';
import { driver, withItems } from './t4-helpers';
import fixtureV1 from './fixtures/saves/v1-basic.json';

// #115 迁移以其目标配置 m1-economy-3 为当前配置回归（#120 起它是迁往 m1-economy-4 的中间一跳，续跳见 machine-migration-120）。
const config = economy3Config();
// This constructor executes the historical economy-2 public-order program.
const e2 = economy2Config(); e2.features.publicOrders = true;
const legacyConfigs = bundledLegacyConfigs(config);
const ACTIVE = CATALOG.items.map((i) => i.id);
const JUNK = ['junk_gray', 'junk_green', 'junk_blue', 'junk_purple'];
const BOX_IDS = ['scrap', 'workshop', 'premium'] as const;
const COUNT_RANGE: Record<(typeof BOX_IDS)[number], [number, number]> = { scrap: [2, 3], workshop: [3, 4], premium: [4, 5] };
const MIN_ROWS: Record<(typeof BOX_IDS)[number], number> = { scrap: 3, workshop: 4, premium: 5 };

const fresh = (seed: readonly [number, number, number, number] = SEED, cfg: GameConfig = config, sessionId = 'golden-115'): GameState =>
  createInitialState({ sessionId, seed, config: cfg, createdOn: '2026-10-25' });

function buy(state: GameState, boxTypeId: string, cfg: GameConfig = config): GameState {
  const r = apply(state, { type: 'BuyBox', boxTypeId, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config: cfg });
  if (!r.ok) throw new Error(`${r.reason} ${r.detail ?? ''}`);
  return r.state;
}

function described(state: GameState): Array<[string, BoxSession['entries'][number]['cells'], number]> {
  return state.boxes!.entries.map((e) => [state.inventory.items[e.itemId]!.defId, e.cells, e.revealMs]);
}

/** 降为旧程序 v6 存档文本：去掉 v7 字段（收购状态与目录迁移记录）。 */
function asV6Text(state: GameState, seq = 7): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 6;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.shop;
  delete raw.flags.catalogMigration;
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq, savedAt: 1, gameVersion: 'legacy-v6', writer: { writerId: 'old-tab', writerGeneration: 3 } }));
}

function decode(text: string) {
  const d = decodeEnvelope(text, { config, legacyConfigs });
  if (!d.ok) throw new Error(`${d.failure}: ${d.detail}`);
  return d;
}

/** m1-economy-2 下的合法旧档：只改测试状态；须过旧配置不变量。 */
function e2Legal(state: GameState): GameState {
  expect(checkInvariants(state, e2)).toEqual([]);
  return state;
}

/** 旧品质表配置下一只已购旧货箱的快照（旧版布局：灰 1 格、绿 2 格横排、蓝 3 格横排，3 行）。 */
function withLegacyBox(state: GameState, opts: { status: 'opening' | 'revealing'; revealIndex: number; revealElapsedMs: number; openElapsed: number; defs: string[] }): GameState {
  const cellsByQuality: Record<string, number> = { gray: 1, green: 2, blue: 3, purple: 4 };
  const items: Record<string, ItemInstance> = { ...state.inventory.items };
  let counter = state.counters.item;
  let x = 0;
  let y = 0;
  const entries = opts.defs.map((defId) => {
    const def = e2.items.find((d) => d.id === defId)!;
    const n = cellsByQuality[def.qualityId]!;
    if (x + n > 4) {
      x = 0;
      y += 1;
    }
    counter += 1;
    const id = `it_${String(counter).padStart(6, '0')}`;
    items[id] = { id, defId, kind: def.kind, quality: def.qualityId, location: 'box', slot: null, source: { kind: 'box', boxId: 'bx_000001' }, upgrade: null };
    const cells = { x, y, w: n, h: 1 };
    x += n;
    return { itemId: id, cells, revealMs: e2.qualities.find((q) => q.id === def.qualityId)!.revealMs };
  });
  const price = 1200;
  return {
    ...state,
    seq: state.seq + 1,
    wallet: { ...state.wallet, cash: state.wallet.cash - price },
    ledger: [...state.ledger, { seq: state.seq + 1, delta: -price, reason: 'box_purchase', refId: 'bx_000001' }],
    inventory: { ...state.inventory, items },
    counters: { ...state.counters, item: counter, box: 1 },
    stats: { ...state.stats, boxesOpened: state.stats.boxesOpened + 1 },
    boxes: { boxId: 'bx_000001', boxTypeId: 'scrap', pricePaid: price, layout: { w: 4, h: 3 }, entries, revealIndex: opts.revealIndex, revealElapsedMs: opts.revealElapsedMs, status: opts.status },
    timers: { ...state.timers, boxOpenElapsedMs: opts.openElapsed },
  };
}

/** 订单只用某些模板的配置副本（生成旧档前置订单用）；不改模板内容。 */
function onlyTemplates(base: GameConfig, ids: string[]): GameConfig {
  const cfg = structuredClone(base);
  for (const t of cfg.orders.templates) t.weight = ids.includes(t.id) ? 1 : 0;
  return cfg;
}

const tickBody = (deltaMs: number, online = true): Omit<Extract<Command, { type: 'Tick' }>, 'meta'> => ({ type: 'Tick', deltaMs, online });

// ── 1. 新档掉落 ────────────────────────────────────────

describe('#115 新档掉落：只出 37 活跃品种，件数分布不变 [单元]', () => {
  it('任意种子三种箱子：件数在原等权区间、两档各约一半；品种只在 37 项中，从不出现 junk_*；状态满足不变量', () => {
    for (const boxId of BOX_IDS) {
      const counts = new Map<number, number>();
      for (let k = 0; k < 300; k++) {
        const s = buy(fresh([k + 1, k * 31 + 7, 5, 9]), boxId);
        expect(checkInvariants(s, config)).toEqual([]);
        const box = s.boxes!;
        counts.set(box.entries.length, (counts.get(box.entries.length) ?? 0) + 1);
        expect(box.layout.w).toBe(4);
        expect(box.layout.h).toBeGreaterThanOrEqual(MIN_ROWS[boxId]);
        for (const e of box.entries) {
          const defId = s.inventory.items[e.itemId]!.defId;
          expect(ACTIVE).toContain(defId);
          expect(JUNK).not.toContain(defId);
        }
      }
      const [lo, hi] = COUNT_RANGE[boxId];
      expect([...counts.keys()].sort()).toEqual([lo, hi]);
      expect(Math.abs((counts.get(lo) ?? 0) / 300 - 0.5)).toBeLessThan(0.1);
    }
  });

  it('固定种子黄金用例：逐件品种、格位、箱高与揭晓时长（布局按固定尺寸手算核对）', () => {
    // 旧货箱：两把螺丝刀 1×2 并排，熔断器 1×1 接在右侧；3 行最少行数不加高。灰品质 3 秒。
    expect(described(buy(fresh(), 'scrap'))).toEqual([
      ['slotted_screwdriver', { x: 0, y: 0, w: 1, h: 2 }, 3000],
      ['phillips_screwdriver', { x: 1, y: 0, w: 1, h: 2 }, 3000],
      ['glass_cartridge_fuse', { x: 2, y: 0, w: 1, h: 1 }, 3000],
    ]);
    expect(buy(fresh(), 'scrap').boxes!.layout).toEqual({ w: 4, h: 3 });
    // 精选箱：零件盒 2×2、热缩管 1×2、导线 2×2 落到第 3 行、导向片 1×1 与剥线钳 1×2 回填右列；最少 5 行。
    const premium = buy(fresh(), 'premium');
    expect(described(premium)).toEqual([
      ['compartment_organizer', { x: 0, y: 0, w: 2, h: 2 }, 3000],
      ['heat_shrink_tube', { x: 2, y: 0, w: 1, h: 2 }, 3000],
      ['stranded_hookup_wire', { x: 0, y: 2, w: 2, h: 2 }, 2000],
      ['watermelon_focus', { x: 3, y: 0, w: 1, h: 1 }, 4000],
      ['automatic_wire_stripper', { x: 3, y: 1, w: 1, h: 2 }, 4000],
    ]);
    expect(premium.boxes!.layout).toEqual({ w: 4, h: 5 });
    // 加高：多抽屉零件柜 3×3 被前两件挡住，落到第 4 行，旧货箱长到 6 行。
    const tall = buy(fresh([15, 7, 11, 13]), 'scrap');
    expect(described(tall)).toEqual([
      ['hex_key', { x: 0, y: 0, w: 1, h: 1 }, 2000],
      ['braided_sleeve', { x: 1, y: 0, w: 1, h: 3 }, 2000],
      ['drawer_parts_cabinet', { x: 0, y: 3, w: 3, h: 3 }, 2000],
    ]);
    expect(tall.boxes!.layout).toEqual({ w: 4, h: 6 });
    expect(checkInvariants(tall, config)).toEqual([]);
  });

  it('金／红品质揭晓 5／6 秒，扫描器 ×0.75 向下取整', () => {
    expect(config.qualities.find((q) => q.id === 'gold')!.revealMs).toBe(5000);
    expect(config.qualities.find((q) => q.id === 'red')!.revealMs).toBe(6000);
    const scanned = withItems(fresh(), config, [{ defId: 'scanner', slot: 'slot_1' }]);
    const cfg = structuredClone(config);
    const scrap = cfg.boxes.types.find((b) => b.id === 'scrap')!;
    scrap.countWeights = [{ count: 2, weight: 1 }];
    if (scrap.drop.kind === 'catalog') scrap.drop.weights = scrap.drop.weights.map((w) => ({ ...w, weight: w.defId === 'rotary_solenoid' ? 1 : 0 }));
    expect(buy(scanned, 'scrap', cfg).boxes!.entries.map((e) => e.revealMs)).toEqual([4500, 4500]);
  });
});

// ── 2. 精确概率 ────────────────────────────────────────

describe('#115 精确概率：整数权重与目录分数逐项相等 [单元]', () => {
  it.each(BOX_IDS)('%s：weight/Σweight = 目录分数，合计为 1，权重已约分', (boxId) => {
    const box = config.boxes.types.find((b) => b.id === boxId)!;
    expect(box.drop.kind).toBe('catalog');
    if (box.drop.kind !== 'catalog') return;
    expect(box.drop.weights.map((w) => w.defId)).toEqual(ACTIVE);
    const total = box.drop.weights.reduce((a, w) => a + BigInt(w.weight), 0n);
    let sumNum = 0n;
    let sumDen = 1n;
    for (const w of box.drop.weights) {
      const p = CATALOG.items.find((i) => i.id === w.defId)!.drop[boxId];
      expect(BigInt(w.weight) * BigInt(p.den), w.defId).toBe(BigInt(p.num) * total);
      sumNum = sumNum * BigInt(p.den) + BigInt(p.num) * sumDen;
      sumDen *= BigInt(p.den);
    }
    expect(sumNum).toBe(sumDen);
    const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
    expect(box.drop.weights.reduce((g, w) => gcd(g, BigInt(w.weight)), 0n)).toBe(1n);
  });
});

// ── 3. 旧箱快照 ────────────────────────────────────────

describe('#115 已购旧箱按快照揭晓 [合法前置档]', () => {
  it.each([
    ['未揭晓（入场中）', { status: 'opening' as const, revealIndex: 0, revealElapsedMs: 0, openElapsed: 700 }],
    ['部分揭晓', { status: 'revealing' as const, revealIndex: 1, revealElapsedMs: 500, openElapsed: 0 }],
  ])('%s：内容、格位、高度、进度与揭晓时长不变；只入库一次，不重复扣款', (_name, progress) => {
    const before = e2Legal(withLegacyBox(fresh(SEED, e2), { ...progress, defs: ['junk_gray', 'junk_green', 'apple_focus'] }));
    const migrated = decode(asV6Text(before)).state;
    expect(migrated.configId).toBe(config.key);
    expect(migrated.boxes).toEqual(before.boxes);
    expect(migrated.timers).toEqual(before.timers);
    expect(migrated.wallet).toEqual(before.wallet);
    expect(migrated.inventory.items).toEqual(before.inventory.items);
    const d = driver(config, migrated);
    const total = config.boxes.openMs + before.boxes!.entries.reduce((a, e) => a + e.revealMs, 0);
    const events = d.advance(total);
    expect(events.filter((e) => e.type === 'BoxCompleted')).toHaveLength(1);
    expect(d.s().boxes).toBeNull();
    expect(Object.values(d.s().inventory.items).filter((i) => i.source.kind === 'box').map((i) => [i.defId, i.location])).toEqual([
      ['junk_gray', 'warehouse'],
      ['junk_green', 'warehouse'],
      ['apple_focus', 'warehouse'],
    ]);
    expect(d.s().wallet.cash).toBe(before.wallet.cash);
    d.reload();
    expect(d.advance(5000).filter((e) => e.type === 'BoxCompleted')).toHaveLength(0);
    expect(Object.keys(d.s().inventory.items)).toHaveLength(Object.keys(before.inventory.items).length);
  });
});

// ── 4. 37／41 判定 ────────────────────────────────────

describe('#115 收购池 37／41 一次判定 [合法前置档]', () => {
  const base = (cfg = onlyTemplates(e2, ['small', 'medium', 'large'])): GameState => {
    const s = createInitialState({ sessionId: 'pool-115', seed: SEED, config: cfg, createdOn: '2026-10-25' });
    return { ...s, configId: e2.key };
  };
  const warehouseJunk = (): GameState => e2Legal(withItems(base(), e2, [{ defId: 'junk_gray' }, { defId: 'junk_gray' }]));
  const boxJunk = (): GameState => e2Legal(withLegacyBox(base(), { status: 'revealing', revealIndex: 0, revealElapsedMs: 0, openElapsed: 0, defs: ['junk_blue'] }));
  const historyJunkOrder = (): GameState => {
    // 只有终态历史中的旧杂物单：已拒绝的 salvage 单仍留在存档内。
    let s = base(onlyTemplates(e2, ['salvage']));
    for (const id of [...s.orders.offered]) {
      const r = apply(s, { type: 'RejectOrder', orderId: id, meta: { sessionId: s.sessionId, seq: s.lastCommandSeq + 1 } }, { config: e2 });
      if (!r.ok) throw new Error(r.reason);
      s = r.state;
    }
    expect(s.orders.offered).toEqual([]);
    expect(s.orders.history.length).toBeGreaterThan(0);
    for (const id of s.orders.history) expect(s.orders.byId[id]).toMatchObject({ templateId: 'salvage', status: 'rejected' });
    return e2Legal(s);
  };
  const nothing = (): GameState => e2Legal(base());

  it.each([
    ['只有仓库旧杂物', 'compat', 41, warehouseJunk],
    ['只有箱内旧杂物', 'compat', 41, boxJunk],
    ['只有终态历史中的旧杂物订单', 'compat', 41, historyJunkOrder],
    ['都没有', 'active', 37, nothing],
  ] as const)('%s → %s（%i 种）', (_name, pool, size, build) => {
    const before = build();
    const after = decode(asV6Text(before)).state;
    expect(after.shop!.pool).toBe(pool);
    expect(after.flags.catalogMigration).toMatchObject({ fromConfigId: e2.key, toConfigId: config.key, pool, atSeq: before.seq });
    const poolIds = pool === 'compat' ? config.shop!.compatPool : config.shop!.activePool;
    expect(poolIds).toHaveLength(size);
    expect(new Set([...after.shop!.deck, ...after.shop!.rows.map((r) => r.defId)])).toEqual(new Set(poolIds));
    expect(checkInvariants(after, config)).toEqual([]);
  });

  it('新档一律 37 池', () => {
    for (let k = 0; k < 10; k++) expect(fresh([k, 1, 2, 3]).shop!.pool).toBe('active');
  });

  it('卖光旧杂物后，下一轮仍是 41 池', () => {
    const migrated = decode(asV6Text(warehouseJunk())).state;
    const listed = withBuybackRows(migrated, config, ['junk_gray']);
    const cfg = structuredClone(config);
    cfg.shop!.refreshMs = 1000;
    const d = driver(cfg, listed);
    d.ok({ type: 'SellBuyback', round: listed.shop!.round, itemIds: Object.values(listed.inventory.items).filter((i) => i.defId === 'junk_gray').map((i) => i.id) });
    expect(Object.values(d.s().inventory.items).some((i) => i.kind === 'junk')).toBe(false);
    d.advance(1000);
    expect(d.s().shop!.round).toBe(listed.shop!.round + 1);
    expect(d.s().shop!.pool).toBe('compat');
    // 牌堆与本轮合计仍覆盖 41 种（含旧四杂物）。
    for (let i = 0; i < 6; i++) d.advance(1000);
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      d.advance(1000);
      for (const r of d.s().shop!.rows) seen.add(r.defId);
    }
    expect(JUNK.some((id) => seen.has(id))).toBe(true);
  });
});

// ── 5. 同轮唯一与持久牌堆 ─────────────────────────────

describe('#115 牌堆：同轮唯一、跨牌补满、重载一致 [单元＋注入]', () => {
  it('连续 80 轮（多次跨过牌堆边界）每轮 12 行品种不重复；每轮都写回存档且重载后牌堆与本轮完全一致', () => {
    const cfg = structuredClone(config);
    cfg.shop!.refreshMs = 1000;
    const d = driver(cfg, fresh());
    let boundaries = 0;
    for (let round = 0; round < 80; round++) {
      if (d.s().shop!.deck.length < 12) boundaries += 1;
      d.advance(1000);
      const shop = d.s().shop!;
      expect(shop.rows).toHaveLength(12);
      expect(new Set(shop.rows.map((r) => r.defId)).size).toBe(12);
      expect(new Set(shop.deck).size).toBe(shop.deck.length);
    }
    expect(d.s().shop!.round).toBe(81);
    expect(boundaries).toBeGreaterThanOrEqual(20);
    const before = d.s().shop;
    d.reload();
    expect(d.s().shop).toEqual(before);
    expect(decode(JSON.stringify(buildEnvelope(d.s(), { seq: 9, savedAt: 1, gameVersion: 't', writer: { writerId: 'w', writerGeneration: 1 } }))).state.shop).toEqual(before);
  });

  it('余牌不足：先取完余牌，再从新牌按顺序补满并跳过本轮已取品种；被跳过的留在新牌里（5 种池、每轮 3 行）', () => {
    const cfg = structuredClone(config);
    const pool = ['phillips_screwdriver', 'slotted_screwdriver', 'hex_key', 'cable_tie', 'heat_shrink_tube'];
    cfg.shop = { ...cfg.shop!, rows: 3, activePool: pool, compatPool: pool };
    let shop: ShopState = { ...fresh().shop!, deck: ['hex_key'], rows: [] };
    for (let i = 0; i < 30; i++) {
      const leftover = shop.deck;
      const next = drawRound(shop, cfg);
      const picked = next.rows.map((r) => r.defId);
      expect(new Set(picked).size).toBe(3);
      // 余牌先取，且按原顺序。
      expect(picked.slice(0, Math.min(3, leftover.length))).toEqual(leftover.slice(0, 3));
      if (leftover.length < 3) {
        // 新牌 = 本轮从新牌取走的 + 新余牌，恰为完整池；本轮取自余牌的品种被跳过，仍在新余牌中。
        const fromFresh = picked.slice(leftover.length);
        expect([...fromFresh, ...next.deck].sort()).toEqual([...pool].sort());
        for (const id of leftover) expect(next.deck).toContain(id);
        expect(next.deck).toHaveLength(pool.length - fromFresh.length);
      } else {
        expect(next.deck).toEqual(leftover.slice(3));
      }
      shop = next;
    }
  });
});

// ── 6. 报价与额度 ─────────────────────────────────────

describe('#115 报价与额度 [单元＋注入]', () => {
  it('成交单价 = 基础价 × 系数，整数最小单位；固定种子系数序列可复现（黄金第 1 轮）', () => {
    const shop = fresh().shop!;
    expect(shop.rows.map((r) => [r.defId, `${r.factor.num}/${r.factor.den}`, r.unitPrice, r.quota])).toEqual([
      ['drawer_parts_cabinet', '1/1', 800, 6],
      ['bar_focus', '11/10', 2200, 1],
      ['needle_nose_pliers', '1/1', 500, 6],
      ['timing_belt', '1/1', 3000, 1],
      ['automatic_wire_stripper', '5/4', 1000, 3],
      ['incremental_rotary_encoder', '5/4', 15000, 1],
      ['aluminium_electrolytic_capacitor', '5/4', 375, 6],
      ['stranded_hookup_wire', '11/10', 440, 6],
      ['slotted_screwdriver', '5/4', 125, 12],
      ['braided_sleeve', '5/4', 375, 6],
      ['ferrule_crimper', '1/1', 2400, 1],
      ['watermelon_focus', '11/10', 880, 1],
    ]);
    expect(fresh().shop).toEqual(shop);
    for (let k = 0; k < 50; k++) {
      for (const r of fresh([k, 3, 5, 7]).shop!.rows) {
        const base = CATALOG.items.find((i) => i.id === r.defId)!.basePriceMinor;
        expect(Number.isSafeInteger(r.unitPrice)).toBe(true);
        expect(r.unitPrice * r.factor.den).toBe(base * r.factor.num);
        expect(['1/1', '11/10', '5/4']).toContain(`${r.factor.num}/${r.factor.den}`);
      }
    }
  });

  it('系数抽取约为 5:3:2（2000 轮）', () => {
    const tally: Record<string, number> = {};
    let shop = fresh().shop!;
    for (let i = 0; i < 2000; i++) {
      shop = drawRound(shop, config);
      for (const r of shop.rows) tally[`${r.factor.num}/${r.factor.den}`] = (tally[`${r.factor.num}/${r.factor.den}`] ?? 0) + 1;
    }
    const n = 2000 * 12;
    expect(Math.abs(tally['1/1']! / n - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(tally['11/10']! / n - 0.3)).toBeLessThan(0.02);
    expect(Math.abs(tally['5/4']! / n - 0.2)).toBeLessThan(0.02);
  });

  it('满额卖完后拒绝成交且资产不变；下一轮各行额度重设为品种额度，不累加剩余', () => {
    const cfg = structuredClone(config);
    cfg.shop!.refreshMs = 1000;
    const start = withBuybackRows(withItems(fresh(), cfg, Array.from({ length: 13 }, () => ({ defId: 'cable_tie' }))), cfg, ['cable_tie'], { factorIndex: 2 });
    const d = driver(cfg, start);
    const ids = Object.values(start.inventory.items).filter((i) => i.defId === 'cable_tie').map((i) => i.id);
    const round = start.shop!.round;
    const cash0 = d.s().wallet.cash;
    d.ok({ type: 'SellBuyback', round, itemIds: ids.slice(0, 5) });
    d.ok({ type: 'SellBuyback', round, itemIds: ids.slice(5, 12) });
    // 灰材料 1 币 × 1.25 = 1.25 币，12 件 = 15 币。
    expect(d.s().wallet.cash).toBe(cash0 + 12 * 125);
    expect(d.s().shop!.rows.find((r) => r.defId === 'cable_tie')).toMatchObject({ quota: 12, remaining: 0 });
    const before = d.s();
    expect(d.send({ type: 'SellBuyback', round, itemIds: ids.slice(12) })).toMatchObject({ ok: false, reason: 'E_BUYBACK_QUOTA' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().shop).toEqual(before.shop);
    d.advance(1000);
    for (const r of d.s().shop!.rows) expect(r.remaining).toBe(r.quota);
    // 旧轮次报价不能在新轮成交。
    expect(d.send({ type: 'SellBuyback', round, itemIds: ids.slice(12) })).toMatchObject({ ok: false, reason: 'E_BUYBACK_ROUND_CHANGED' });
  });

  it('刷新页面、导出再导入、接管与失败写入都不补额度、不重抽 [注入：MemoryStorage 写入故障／MockLockManager]', async () => {
    const storage = new MemoryStorage();
    const listed = withBuybackRows(withItems(fresh(), config, Array.from({ length: 8 }, () => ({ defId: 'cable_tie' }))), config, ['cable_tie']);
    seedStorage(storage, listed);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: 'quota-a' });
    await a.start();
    const ids = Object.values(listed.inventory.items).filter((i) => i.defId === 'cable_tie').map((i) => i.id);
    expect(a.dispatch({ type: 'SellBuyback', round: listed.shop!.round, itemIds: ids.slice(0, 5) }).ok).toBe(true);
    const shopAfterSale = a.getState()!.shop;
    expect(shopAfterSale!.rows.find((r) => r.defId === 'cable_tie')!.remaining).toBe(7);

    // 写入失败：本次出售回滚，额度保持 7，不回到 12。
    storage.failWrites = true;
    expect(a.dispatch({ type: 'SellBuyback', round: listed.shop!.round, itemIds: ids.slice(5, 6) }).ok).toBe(false);
    expect(a.getState()!.shop).toEqual(shopAfterSale);
    storage.failWrites = false;
    a.retrySave();

    // 刷新（同页重载）：额度与牌堆按存档。
    a.close();
    const b = makeTab({ storage, locks, tabId: 'quota-b' });
    await b.start();
    expect(b.getState()!.shop).toEqual(shopAfterSale);

    // 导出再导入：额度与牌堆按文件原值。
    const text = b.exportSave()!;
    const other = new MemoryStorage();
    const c = makeTab({ storage: other, locks: new MockLockManager(), tabId: 'quota-c' });
    await c.start();
    expect(c.importSave(text)).toMatchObject({ ok: true });
    expect(c.getState()!.shop).toEqual(shopAfterSale);
  });
});

// ── 7. 计时 ────────────────────────────────────────────

describe('#115 刷新计时：只计正常经营时间 [单元＋注入短周期]', () => {
  it('离线、搜箱入场与逐件揭晓暂停；正常经营推进', () => {
    const d = driver(config, fresh());
    d.advance(5000);
    expect(d.s().shop!.elapsedMs).toBe(5000);
    d.advance(30_000, false);
    expect(d.s().shop!.elapsedMs).toBe(5000);
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const box = d.s().boxes!;
    const searchTotal = config.boxes.openMs + box.entries.reduce((a, e) => a + e.revealMs, 0);
    d.advance(searchTotal - 1);
    expect(d.s().boxes).not.toBeNull();
    expect(d.s().shop!.elapsedMs).toBe(5000);
    d.advance(1 + 250);
    expect(d.s().boxes).toBeNull();
    expect(d.s().shop!.elapsedMs).toBe(5250);
  });

  it('到点刷新：600 秒有效经营换一轮；一次推进跨多轮时逐轮刷新，不跳过、不重复', () => {
    const d = driver(config, fresh());
    d.advance(599_000);
    expect(d.s().shop!.round).toBe(1);
    const events = d.advance(1000);
    expect(events.filter((e) => e.type === 'BuybackRefreshed')).toEqual([{ type: 'BuybackRefreshed', seq: d.s().seq, round: 2 }]);
    expect(d.s().shop!.elapsedMs).toBe(0);

    const cfg = structuredClone(config);
    cfg.shop!.refreshMs = 300;
    const once = driver(cfg, fresh());
    const burst = once.ok(tickBody(1000));
    expect(burst.filter((e) => e.type === 'BuybackRefreshed').map((e) => (e as { round: number }).round)).toEqual([2, 3, 4]);
    expect(once.s().shop).toMatchObject({ round: 4, elapsedMs: 100 });
    // 逐轮抽取：等于从开档状态手动连抽三轮。
    let manual = fresh().shop!;
    for (let i = 0; i < 3; i++) manual = drawRound(manual, cfg);
    expect(once.s().shop).toEqual({ ...manual, elapsedMs: 100 });
  });
});

// ── 8. 出售路径 ────────────────────────────────────────

describe('#115 出售路径 [单元]', () => {
  it('旧 SellItem 拒绝；装机中、箱内、不在清单的物品不能卖；资产不变', () => {
    const start = withBuybackRows(withItems(fresh(), config, [{ defId: 'cable_tie' }, { defId: 'bulk', slot: 'slot_1' }, { defId: 'toolbox' }]), config, ['cable_tie', 'bulk']);
    const d = driver(config, start);
    const ids = Object.keys(start.inventory.items).filter((id) => id !== 'it_000001');
    const [tie, bulk, toolbox] = ids as [string, string, string];
    d.ok({ type: 'BuyBox', boxTypeId: 'scrap' });
    const boxed = d.s().boxes!.entries[0]!.itemId;
    const before = d.s();
    const round = before.shop!.round;
    expect(d.send({ type: 'SellItem', itemIds: [tie] })).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
    expect(d.send({ type: 'SellBuyback', round, itemIds: [tie, bulk] })).toMatchObject({ ok: false, reason: 'E_ITEM_INSTALLED' });
    expect(d.send({ type: 'SellBuyback', round, itemIds: [tie, boxed] })).toMatchObject({ ok: false, reason: 'E_ITEM_IN_BOX' });
    expect(d.send({ type: 'SellBuyback', round, itemIds: [tie, toolbox] })).toMatchObject({ ok: false, reason: 'E_BUYBACK_NOT_LISTED' });
    expect(d.s().wallet).toEqual(before.wallet);
    expect(d.s().inventory).toEqual(before.inventory);
    expect(d.s().shop).toEqual(before.shop);
    // 回收分拣器不影响收购报价；同一出售重放不重复成交。
    const cmd = { type: 'SellBuyback' as const, round, itemIds: [tie], meta: d.store.nextMeta()! };
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true });
    const after = d.s();
    expect(after.wallet.cash).toBe(before.wallet.cash + 100);
    expect(d.store.dispatch(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(d.s()).toBe(after);
  });

  it('水果与尾数回收结果与目录前（m1-economy-2）相同', () => {
    const shape = (cfg: GameConfig): GameState => {
      const s = fresh(SEED, cfg);
      return { ...s, inventory: { ...s.inventory, fruits: { ...s.inventory.fruits, apple: 7, watermelon: 3 }, remainders: { ...s.inventory.remainders, papaya: 37 } } };
    };
    const run = (cfg: GameConfig) => {
      const s = shape(cfg);
      const meta = (seq: number) => ({ sessionId: s.sessionId, seq });
      const a = apply(s, { type: 'SellFruit', fruitId: 'apple', qty: 7, meta: meta(1) }, { config: cfg });
      const b = apply(s, { type: 'SellFruit', fruitId: 'watermelon', qty: 3, meta: meta(1) }, { config: cfg });
      const c = apply(s, { type: 'SellRemainder', fruitId: 'papaya', meta: meta(1) }, { config: cfg });
      return [a, b, c].map((r) => (r.ok ? r.events : r.reason));
    };
    expect(run(config)).toEqual(run(e2));
  });
});

// ── 9. 订单 ────────────────────────────────────────────

describe('#115 订单：停新 salvage，已有旧杂物单照常交付 [单元＋合法前置档]', () => {
  it('新订单不再出现 salvage；水果模板 45/25/10 在剩余模板内归一', () => {
    let s = withOrderCustomer(fresh(), config);
    s = { ...s, orders: { offered: [], active: [], byId: {}, history: [] } };
    const tally: Record<string, number> = {};
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const made = offerOrders({ ...s, orders: { offered: [], active: [], byId: {}, history: [] } }, config, 1, 0);
      s = { ...s, rng: made.state.rng, counters: made.state.counters };
      const order = Object.values(made.state.orders.byId)[0]!;
      tally[order.templateId] = (tally[order.templateId] ?? 0) + 1;
    }
    expect(tally.salvage).toBeUndefined();
    expect(Math.abs(tally.small! / N - 45 / 80)).toBeLessThan(0.025);
    expect(Math.abs(tally.medium! / N - 25 / 80)).toBeLessThan(0.025);
    expect(Math.abs(tally.large! / N - 10 / 80)).toBeLessThan(0.025);
  });

  it('迁移保留已接旧杂物单的快照与冻结：用原 junk_* 交付成功；只有新材料时拒绝且资产不变', () => {
    let old = createInitialState({ sessionId: 'salvage-115', seed: SEED, config: onlyTemplates(e2, ['salvage']), createdOn: '2026-10-25' });
    old = { ...old, configId: e2.key };
    const orderId = old.orders.offered[0]!;
    const accepted = apply(old, { type: 'AcceptOrder', orderId, meta: { sessionId: old.sessionId, seq: 1 } }, { config: e2 });
    if (!accepted.ok) throw new Error(accepted.reason);
    const snapshot: Order = accepted.state.orders.byId[orderId]!;

    // 只有新材料（同品质灰／绿真实物品）：不能冒充旧杂物。
    const materialsOnly = e2Legal(accepted.state);
    const m = decode(asV6Text(materialsOnly)).state;
    expect(m.orders.byId[orderId]).toEqual(snapshot);
    expect(m.wallet.frozen).toBe(snapshot.frozenAmount);
    const dm = driver(config, withItems(m, config, [{ defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'heat_shrink_tube' }, { defId: 'hex_key' }]));
    const before = dm.s();
    expect(dm.send({ type: 'DeliverOrder', orderId })).toMatchObject({ ok: false, reason: 'E_ORDER_INSUFFICIENT' });
    expect(dm.s().wallet).toEqual(before.wallet);
    expect(dm.s().inventory).toEqual(before.inventory);

    // 持有原旧杂物：照旧交付，报酬与解冻按快照。
    const withJunk = e2Legal(withItems(accepted.state, e2, [{ defId: 'junk_gray' }, { defId: 'junk_gray' }, { defId: 'junk_gray' }, { defId: 'junk_green' }]));
    const j = decode(asV6Text(withJunk)).state;
    expect(j.shop!.pool).toBe('compat');
    const dj = driver(config, j);
    const cash = dj.s().wallet.cash;
    dj.ok({ type: 'DeliverOrder', orderId });
    expect(dj.s().wallet).toMatchObject({ cash: cash + snapshot.reward, frozen: 0 });
    expect(Object.values(dj.s().inventory.items).some((i) => i.kind === 'junk')).toBe(false);
  });
});

// ── 10. 清算 ───────────────────────────────────────────

describe('#115 校准清算：原范围、按基础价、不占额度 [单元＋合法前置档]', () => {
  it('清算报价按基础价之和，不看本轮系数；现行 1 币阈值下任一材料即达阈值（与旧档同口径）', () => {
    // 新档教程件（回收分拣器 3 币）也在仓库；清单把其中两种排为 ×1.25 上榜，报价仍按基础价。
    const s = withBuybackRows(withItems(fresh(), config, [{ defId: 'cable_tie' }, { defId: 'glass_cartridge_fuse' }], { cash: 0 }), config, ['cable_tie', 'recycler'], { factorIndex: 2 });
    const quote = liquidationQuote(s, config);
    expect(quote.items.map((i) => i.amount)).toEqual([300, 100, 100]);
    expect(quote.total).toBe(500);
    expect(driver(config, s).send({ type: 'ClaimRecovery' })).toMatchObject({ ok: false, reason: 'E_RECOVERY_NOT_NEEDED' });
  });

  it('只持新材料、资产不足阈值时可以校准：一次清算全部材料（基础价之和，非报价）并补足；清单与额度不变 [注入：阈值 5 币]', () => {
    const cfg = structuredClone(config);
    cfg.recovery = { ...cfg.recovery, threshold: 500, target: 500 };
    const s = withBuybackRows(withItems({ ...fresh(), inventory: { ...fresh().inventory, items: {} } }, cfg, [{ defId: 'cable_tie' }, { defId: 'glass_cartridge_fuse' }], { cash: 0 }), cfg, ['cable_tie'], { factorIndex: 2 });
    const d = driver(cfg, s);
    const events = d.ok({ type: 'ClaimRecovery' });
    expect(events[0]).toMatchObject({ type: 'RecoveryClaimed', liquidated: 200, grant: 300 });
    expect(d.s().inventory.items).toEqual({});
    expect(d.s().shop).toEqual(s.shop);
  });

  it('旧档清算金额与迁移前一致（旧杂物、增强件、水果与尾数）', () => {
    const old = e2Legal(withItems(fresh(SEED, e2), e2, [{ defId: 'junk_gray' }, { defId: 'junk_purple' }, { defId: 'ledger' }, { defId: 'scanner' }]));
    const legacyQuote = liquidationQuote(old, e2);
    const migrated = decode(asV6Text(old)).state;
    expect(liquidationQuote(migrated, config)).toEqual(legacyQuote);
    expect(legacyQuote.total).toBe(100 + 3000 + 800 + 2000 + 300);
  });
});

// ── 11. 迁移链 ─────────────────────────────────────────

describe('#115 迁移：先备份原文、可重入、每个旧版本都实测 [合法前置档＋注入]', () => {
  /** 目录迁移只新增这些字段；其余与迁移前逐字段相同。 */
  const stripCatalog = (s: GameState) => {
    const { shop: _shop, schemaVersion: _v, configId: _c, flags, ...rest } = structuredClone(s);
    const { catalogMigration: _m, ...flagRest } = flags;
    return { ...rest, flags: flagRest };
  };

  it('m1-economy-2 v6 档：资产、水果机、订单、客户、尾数、已装效果全部不变，只补收购状态与记录', () => {
    const old = e2Legal(withItems(fresh(SEED, e2), e2, [{ defId: 'ledger', slot: 'slot_2' }, { defId: 'junk_green' }]));
    const d = decode(asV6Text(old));
    expect(d).toMatchObject({ migratedFrom: 6, configMigratedFrom: e2.key, configSteps: ['catalog'] });
    expect(d.state.schemaVersion).toBe(SCHEMA_VERSION);
    expect(stripCatalog(d.state)).toEqual(stripCatalog({ ...old, orders: expectedMigratedOrders(old.orders), timers: { ...old.timers, refillElapsedMs: Object.values(old.customers.byId).some(c => c.joined !== null) ? old.timers.refillElapsedMs : 0 } }));
    expect(checkInvariants(d.state, config)).toEqual([]);
  });

  it('m1-economy-1 v6／v5／v3／v1 档：逐跳四果 → 目录收购，结果等于先四果迁移再目录迁移', () => {
    // 未了解偏好的梁叔：v3 降格成无候选“街坊”后也不触发暂缓（受影响档的暂缓另见 #103 测试）。
    const built = buildLegacy({ liangDiscovered: false, pending: true });
    for (const text of [asV6Text(built.state), asV5Text(built.state), asV3Text(built.state)]) {
      const chain = decode(text);
      expect(chain).toMatchObject({ configMigratedFrom: 'm1@m1-economy-1', configSteps: ['fruit', 'catalog'] });
      expect(chain.state.flags.fruitRuleMigration).toMatchObject({ fromConfigId: 'm1@m1-economy-1', toConfigId: e2.key });
      expect(chain.state.flags.catalogMigration).toMatchObject({ fromConfigId: e2.key, toConfigId: config.key });
      // 对照：当前配置为 m1-economy-2 时的四果迁移结果，再单独做目录迁移。
      const fruitOnly = migrateFruitRules(legacyPayloadBeforeCustomerPolicy(text, legacyConfig()), legacyConfig(), e2);
      if (!fruitOnly.ok) throw new Error(fruitOnly.detail);
      const stepwise = migrateCatalogRules(fruitOnly.state, e2, config);
      if (!stepwise.ok) throw new Error(stepwise.detail);
      expect(chain.state).toEqual({ ...stepwise.state, orders: expectedMigratedOrders(stepwise.state.orders), timers: { ...stepwise.state.timers, refillElapsedMs: Object.values(stepwise.state.customers.byId).some(c => c.joined !== null) ? stepwise.state.timers.refillElapsedMs : 0 } });
      expect(checkInvariants(chain.state, config)).toEqual([]);
    }
    const v1 = decode(JSON.stringify(fixtureV1));
    expect(v1).toMatchObject({ migratedFrom: 1, configMigratedFrom: 'm1@m1-economy-1', configSteps: ['fruit', 'catalog'] });
    expect(v1.state.configId).toBe(config.key);
    expect(checkInvariants(v1.state, config)).toEqual([]);
  });

  it('可重入：同一原文重复解码结果相同；迁移档写回后再加载不再迁移', () => {
    const text = asV6Text(e2Legal(withItems(fresh(SEED, e2), e2, [{ defId: 'junk_blue' }])));
    const a = decode(text);
    const b = decode(text);
    expect(a.state).toEqual(b.state);
    const again = decode(JSON.stringify(buildEnvelope(a.state, { seq: 8, savedAt: 2, gameVersion: 't', writer: { writerId: 'w', writerGeneration: 4 } })));
    expect(again).toMatchObject({ configMigratedFrom: null, configSteps: [] });
    expect(again.state).toEqual(a.state);
  });

  it('写者加载：先写入带标记的迁移前原文备份，再写新规则存档；原文可原样导出 [注入：写入顺序记录]', async () => {
    const storage = new MemoryStorage();
    const old = e2Legal(withItems(fresh(SEED, e2), e2, [{ defId: 'junk_gray' }]));
    const text = asV6Text(old, 7);
    storage.put(SAVE_KEYS.slotA, text);
    const order: string[] = [];
    storage.onWrite = (key) => {
      order.push(key.startsWith(SAVE_KEYS.backupPrefix) ? 'backup' : key);
      return 'ok';
    };
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'mig-115' });
    await game.start();
    expect(game.status().mode).toBe('writer');
    expect(game.status().notices).toContain('catalog-rules-migrated');
    expect(game.status().fruitMigrationUnsaved).toBe(false);
    const firstSlotWrite = order.findIndex((k) => k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB);
    expect(order.indexOf('backup')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('backup')).toBeLessThan(firstSlotWrite);
    const backupKey = game.status().legacyBackupKey!;
    expect(JSON.parse(storage.peek(backupKey)!)).toMatchObject({ kind: 'fmo-backup', slotA: text });
    expect(game.getState()!.shop!.pool).toBe('compat');
    expect(saveManager(storage).load()).toMatchObject({ kind: 'ok', notices: [] });
  });

  it('回退边界：旧程序（v6 上限）读到迁移后的 v7 档 → too-new 拒载，不覆盖 [模拟旧程序版本上限]', () => {
    const migrated = decode(asV6Text(e2Legal(fresh(SEED, e2)))).state;
    const text = JSON.stringify(buildEnvelope(migrated, { seq: 9, savedAt: 1, gameVersion: 't', writer: { writerId: 'w', writerGeneration: 1 } }));
    expect(decodeEnvelope(text, { config: e2, currentVersion: 6 })).toMatchObject({ ok: false, failure: 'too-new' });
  });
});
