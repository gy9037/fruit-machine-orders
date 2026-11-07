// @vitest-environment happy-dom
// #115 原生 UI：库存三页签、杂货收购清单与卖给老板确认层、箱卡最少行数、目录迁移横幅。
// 证据分类：[happy-dom] 实际 App handler 与渲染；[合法前置档] 本轮清单含指定品种的新档、m1-economy-2 旧档；
// [注入] 短刷新周期配置副本。几何与三宽滚动由浏览器 QA 另验。
import { describe, expect, it } from 'vitest';
import { apply, checkInvariants } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import type { GameState } from '../src/domain';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { buildLegacy } from './fruit-103-helpers';
import { bundledLegacyConfigs, economy2Config, sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { withItems } from './t4-helpers';
import { mountHistorical as mount, openShop, openShopBoxes } from './t6-helpers';
import { localDate } from '../src/app/local-date';

const config = sampleConfig();

function listed(defIds: string[], items: string[], cfg = config): GameState {
  const fresh = createInitialState({ sessionId: 'ui-115', seed: SEED, config: cfg, createdOn: localDate() });
  return withBuybackRows(withItems(fresh, cfg, items.map((defId) => ({ defId }))), cfg, defIds);
}

describe('#115 杂货收购页 [happy-dom]', () => {
  it('本轮 12 行：系数、单价、剩余额度、持有数与刷新倒计时；卖给老板按数量一次成交并更新额度', async () => {
    const h = await mount({ state: listed(['cable_tie'], ['cable_tie', 'cable_tie', 'cable_tie']) });
    openShop(h);
    expect(h.text('[data-testid=shop-buyback]')).toContain(`第 ${h.state().shop!.round} 轮`);
    h.click('[data-testid=shop-buyback]');
    expect(h.root.querySelectorAll('.buyback-row')).toHaveLength(12);
    expect(h.text('[data-testid=buyback-refresh]')).toContain('10:00 后换下一轮');
    const row = '[data-testid=buyback-cable_tie]';
    expect(h.text(`${row} [data-testid=bb-factor]`)).toBe('×1');
    expect(h.text(`${row} [data-testid=bb-price]`)).toBe('1');
    expect(h.text(`${row} [data-testid=bb-remaining]`)).toBe('12');
    expect(h.text(`${row} [data-testid=bb-held]`)).toBe('3');
    // 未持有的品种照常上榜，但按钮禁用并说明原因。
    const other = h.root.querySelectorAll<HTMLButtonElement>('.buyback-row [data-action=buyback-sell]')[1]!;
    expect(other.disabled).toBe(true);

    const cash = h.state().wallet.cash;
    h.click(`${row} [data-action=buyback-sell]`);
    expect(h.text('[data-testid=dialog]')).toContain('本轮还收 12 件');
    h.click('[data-action=qty-inc]');
    h.click('[data-action=qty-inc]');
    h.click('[data-action=qty-inc]'); // 超过持有数时停在 3
    expect(h.text('[data-testid=buyback-qty]')).toBe('3');
    expect(h.text('[data-testid=buyback-quote]')).toBe('3');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(cash + 300);
    expect(h.state().shop!.rows.find((r) => r.defId === 'cable_tie')!.remaining).toBe(9);
    expect(h.text(`${row} [data-testid=bb-remaining]`)).toBe('9');
    expect(h.text(`${row} [data-testid=bb-held]`)).toBe('0');
    expect(h.state().ledger.at(-1)).toMatchObject({ reason: 'shop_buyback', delta: 300 });
  });

  it('确认层打开期间清单刷新：确认被拒并说明须按新报价重新确认，资产不变 [注入：短刷新周期]', async () => {
    const cfg = structuredClone(config);
    cfg.shop!.refreshMs = 2000;
    const h = await mount({ config: cfg, state: listed(['cable_tie'], ['cable_tie'], cfg) });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    h.click('[data-testid=buyback-cable_tie] [data-action=buyback-sell]');
    const before = h.state();
    h.advance(2000);
    expect(h.state().shop!.round).toBe(before.shop!.round + 1);
    expect(h.text('[data-testid=dialog]')).toContain('收购清单已换新一轮');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(before.wallet.cash);
    expect(Object.keys(h.state().inventory.items)).toEqual(Object.keys(before.inventory.items));
  });
});

describe('#115 库存三页签与引导 [happy-dom]', () => {
  it('水果／材料（含旧杂物）／增强件；物品卡没有旧原价常驻出售按钮，显示本轮报价或未上榜并引导去收购（#117 物品回收入口另测）', async () => {
    const h = await mount({ state: listed(['cable_tie'], ['cable_tie', 'toolbox']) });
    h.click('[data-action=nav][data-arg=inventory]');
    const tabs = [...h.root.querySelectorAll('[data-action=inv-tab]')].map((b) => b.textContent);
    expect(tabs).toEqual(['水果', '材料', '增强件']);
    h.click('[data-action=inv-tab][data-arg=materials]');
    expect(h.text('[data-testid=inv-legacy-materials]')).toContain('材料分类包含旧杂物');
    expect(h.text('[data-testid=mat-cable_tie]')).toContain('自锁扎带');
    expect(h.text('[data-testid=inv-buyback-cable_tie]')).toContain('老板本轮收');
    h.click('[data-action=inv-select][data-arg=toolbox]');
    expect(h.text('[data-testid=inv-buyback-toolbox]')).toContain('本轮收购清单没有');
    h.click('[data-action=inv-select][data-arg=cable_tie]');
    expect(h.root.querySelector('[data-action^=sell-junk], [data-action^=sell-component]')).toBeNull();
    h.click('[data-testid=mat-cable_tie] [data-action=go-buyback]');
    expect(h.app.ui.page).toBe('shop');
    expect(h.root.querySelector('[data-testid=shop-buyback-page]')).not.toBeNull();

    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=components]');
    expect(h.text('[data-testid=inventory-ledger]')).toContain('回收分拣器');
    expect(h.root.querySelector('[data-action=sell-component]')).toBeNull();
  });
});

describe('#115 箱卡与搜箱 [happy-dom]', () => {
  it('箱卡显示最少行数与六品质中实际可能出现的品质；买后搜箱板高度来自快照', async () => {
    const h = await mount();
    openShopBoxes(h);
    expect(h.text('[data-testid=shop-scrap-size]')).toContain('最少 3 行');
    expect(h.text('[data-testid=shop-workshop-size]')).toContain('最少 4 行');
    expect(h.text('[data-testid=shop-premium-size]')).toContain('最少 5 行');
    expect(h.text('[data-testid=shop-premium]')).toContain('★ 红');
    expect(h.text('[data-testid=shop-premium]')).not.toContain('Q6');
    h.click('[data-action=buy-box][data-arg=premium]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    const box = h.state().boxes!;
    const board = h.root.querySelector<HTMLElement>('[data-testid=box-board]')!;
    expect(board.getAttribute('style')).toContain(`--box-rows:${box.layout.h}`);
    expect(h.text('[data-testid=search-size]')).toContain(`4 列 × ${box.layout.h} 行`);
  });
});

describe('#115 目录迁移横幅 [happy-dom＋合法前置档]', () => {
  it('m1-economy-2 旧档加载：横幅说明收购池与原样保留，可直达收购清单；存档页常驻记录', async () => {
    const e2 = economy2Config(); e2.features.publicOrders = true; // Historical accepted public contract.
    const old = withItems(createInitialState({ sessionId: 'ui-115-old', seed: SEED, config: e2, createdOn: localDate() }), e2, [{ defId: 'junk_gray' }]);
    const raw = structuredClone(old) as unknown as Record<string, any>;
    raw.schemaVersion = 6;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair;
    delete raw.shop;
    delete raw.flags.catalogMigration;
    for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 3, savedAt: 1, gameVersion: 'old', writer: { writerId: 'old', writerGeneration: 1 } })));
    const h = await mount({ storage });
    const banner = h.text('[data-testid=banner-catalog-rules]');
    expect(banner).toContain('杂货铺改为周期收购');
    expect(banner).toContain('旧杂物 1 件');
    expect(banner).toContain('41 种');
    h.click('[data-testid=banner-catalog-rules] [data-action=go-buyback]');
    expect(h.root.querySelector('[data-testid=shop-buyback-page]')).not.toBeNull();
    expect(h.text('[data-testid=buyback-round]')).toContain('第 1 轮');
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=save-catalog-migration]')).toContain('已接入目录与周期收购');
    expect(h.text('[data-testid=save-catalog-migration]')).not.toContain('m1@');
    expect(h.state().flags.catalogMigration).toMatchObject({fromConfigId:'m1@m1-economy-2',toConfigId:'m1@m1-economy-3'});
  });
});

// ── 首轮审查修复（Claude P2-1／P2-2） ──────────────────

function v6Text(state: GameState): string {
  const raw = structuredClone(state) as unknown as Record<string, any>;
  raw.schemaVersion = 6;
  if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
  delete raw.firstRepair;
  delete raw.shop;
  delete raw.flags.catalogMigration;
  for (const spin of [raw.machine?.pendingSpin, raw.machine?.lastSpin]) if (spin) delete spin.pointGrant; // v10
  return JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 3, savedAt: 1, gameVersion: 'old', writer: { writerId: 'old', writerGeneration: 1 } }));
}

describe('#115 修复：两条迁移横幅各自关闭 [happy-dom＋合法前置档]', () => {
  it('m1-economy-1 档逐跳迁移同时显示四果与目录横幅；关闭一条不影响另一条，存档页记录常驻', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, v6Text(buildLegacy({ liangDiscovered: false, pending: false }).state));
    const h = await mount({ storage });
    const has = (id: string): boolean => h.root.querySelector(`[data-testid=${id}]`) !== null;
    expect(has('banner-fruit-rules')).toBe(true);
    expect(has('banner-catalog-rules')).toBe(true);
    h.click('[data-testid=banner-catalog-rules] [data-action=catalog-notice-dismiss]');
    expect(has('banner-catalog-rules')).toBe(false);
    expect(has('banner-fruit-rules')).toBe(true);
    h.click('[data-testid=banner-fruit-rules] [data-action=fruit-notice-dismiss]');
    expect(has('banner-fruit-rules')).toBe(false);
    expect(has('banner-catalog-rules')).toBe(false);
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=save-catalog-migration]')).toContain('已接入目录与周期收购');
    expect(h.text('[data-testid=save-catalog-migration]')).not.toContain('m1@');
    expect(h.state().flags.catalogMigration).toMatchObject({fromConfigId:'m1@m1-economy-2',toConfigId:'m1@m1-economy-3'});
  });

  it('反向：先关四果横幅，目录横幅仍在', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, v6Text(buildLegacy({ liangDiscovered: false, pending: false }).state));
    const h = await mount({ storage });
    h.click('[data-testid=banner-fruit-rules] [data-action=fruit-notice-dismiss]');
    expect(h.root.querySelector('[data-testid=banner-fruit-rules]')).toBeNull();
    expect(h.root.querySelector('[data-testid=banner-catalog-rules]')).not.toBeNull();
  });
});

describe('#115 修复：卖给老板确认层按卖后剩余写出订单缺口 [happy-dom＋合法前置档]', () => {
  it('已接旧杂物单：卖后仍够不提示；不够时逐单写“将缺 N 件”；只提示不拦截', async () => {
    const e2 = economy2Config(); e2.features.publicOrders = true; // Historical accepted public contract.
    const salvageOnly = structuredClone(e2);
    for (const t of salvageOnly.orders.templates) t.weight = t.id === 'salvage' ? 1 : 0;
    const old = createInitialState({ sessionId: 'ui-115-short', seed: SEED, config: salvageOnly, createdOn: localDate() });
    const start = { ...old, configId: e2.key };
    const orderId = start.orders.offered[0]!;
    const accepted = apply(start, { type: 'AcceptOrder', orderId, meta: { sessionId: start.sessionId, seq: 1 } }, { config: e2 });
    if (!accepted.ok) throw new Error(accepted.reason);
    const order = accepted.state.orders.byId[orderId]!;
    const demand = order.demands.find((d) => d.kind === 'item')!;
    if (demand.kind !== 'item') throw new Error('salvage 单应需要旧杂物');
    // 持有比需求多 1 件：卖 1 件仍够，卖 2 件缺 1 件。
    const held = demand.qty + 1;
    const withJunk = withItems(accepted.state, e2, Array.from({ length: held }, () => ({ defId: demand.defId })));
    expect(checkInvariants(withJunk, e2)).toEqual([]);
    const migrated = decodeEnvelope(v6Text(withJunk), { config, legacyConfigs: bundledLegacyConfigs(config) });
    if (!migrated.ok) throw new Error(migrated.detail);
    expect(migrated.state.shop!.pool).toBe('compat');
    const h2 = await mount({ state: withBuybackRows(migrated.state, config, [demand.defId]) });
    openShop(h2);
    h2.click('[data-testid=shop-buyback]');
    h2.click(`[data-testid=buyback-${demand.defId}] [data-action=buyback-sell]`);
    expect(h2.text('[data-testid=buyback-qty]')).toBe('1');
    expect(h2.root.querySelector('[data-testid=buyback-shortfall]')).toBeNull();
    h2.click('[data-action=qty-inc]');
    expect(h2.text('[data-testid=buyback-qty]')).toBe('2');
    expect(h2.text('[data-testid=buyback-shortfall]')).toContain('将缺 1 件');
    expect(h2.text('[data-testid=buyback-shortfall]')).toContain('（仍可继续）');
    const confirm = h2.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    expect(confirm.disabled).toBe(false);
  });
});
