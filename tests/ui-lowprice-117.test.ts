// @vitest-environment happy-dom
// #117 原生 UI：旧货铺第三扇门“低价兜售”、库存物品卡入口、数量确认层、取消与成交、刷新保持、帮助文案与校准链。
// 证据分类：[happy-dom] 实际 App handler 与渲染；[合法前置档] withItems／withBuybackRows 新档。几何与三宽由浏览器 QA 另验。
import { describe, expect, it } from 'vitest';
import { createInitialState } from '../src/domain';
import type { GameState } from '../src/domain';
import { localDate } from '../src/app/local-date';
import { sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { itemId, withItems } from './t4-helpers';
import { key, mount, openShop } from './t6-helpers';

const config = sampleConfig();

function prepared(items: Array<{ defId: string; slot?: string }>, cash = 0, listed: string[] = []): GameState {
  const fresh = createInitialState({ sessionId: 'ui-117', seed: SEED, config, createdOn: localDate() });
  // 新档自带的教程回收分拣器保留在仓库（it_000001）；预置物品从 it_000002 起。
  return withBuybackRows(withItems(fresh, config, items, { cash }), config, listed);
}

describe('#117 旧货铺低价兜售页 [happy-dom]', () => {
  it('第三扇门 → 列出仓库物品的基础价、60% 兜售价与持有数；数量确认、取消不成交、确认后一次成交', async () => {
    const h = await mount({ state: prepared([{ defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'automatic_wire_stripper' }], 0, ['cable_tie']) });
    openShop(h);
    expect(h.text('[data-testid=shop-lowprice]')).toContain('低价兜售');
    expect(h.text('[data-testid=shop-lowprice]')).toContain('仓库 3 种 5 件');
    h.click('[data-testid=shop-lowprice]');
    expect(h.root.querySelector('[data-testid=shop-lowprice-page]')).not.toBeNull();
    const tie = '[data-testid=lowprice-cable_tie]';
    expect(h.text(`${tie} [data-testid=lp-base]`)).toBe('1');
    expect(h.text(`${tie} [data-testid=lp-price]`)).toBe('0.60');
    expect(h.text(`${tie} [data-testid=lp-held]`)).toBe('3');
    expect(h.text('[data-testid=lp-buyback-cable_tie]')).toContain('本轮杂货收购出 1 币');
    expect(h.text('[data-testid=lowprice-automatic_wire_stripper] [data-testid=lp-price]')).toBe('4.80');
    expect(h.text('[data-testid=lowprice-recycler] [data-testid=lp-price]')).toBe('1.80');

    // 取消：资产不变。
    const before = h.state();
    h.click(`${tie} [data-action=lowprice-sell]`);
    expect(h.text('[data-testid=dialog]')).toContain('基础价 1 币 × 60% = 0.60 币／件');
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.state().wallet).toEqual(before.wallet);
    expect(h.state().inventory).toEqual(before.inventory);

    // 数量 +3 次停在持有数 3：3 × 0.60 = 1.80。
    h.click(`${tie} [data-action=lowprice-sell]`);
    h.click('[data-action=qty-inc]');
    h.click('[data-action=qty-inc]');
    h.click('[data-action=qty-inc]');
    expect(h.text('[data-testid=lowprice-qty]')).toBe('3');
    expect(h.text('[data-testid=lowprice-quote]')).toBe('1.80');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(180);
    expect(h.root.querySelector(tie)).toBeNull();
    // 周期收购清单与额度不受影响。
    expect(h.state().shop).toEqual(before.shop);
    expect(h.state().ledger.at(-1)).toMatchObject({ reason: 'sell_item', delta: 180 });
  });

  it('已安装与箱内物品不列出；空仓库给出说明', async () => {
    const h = await mount({ state: prepared([{ defId: 'bulk', slot: 'slot_1' }]) });
    // 先把教程件卖掉，只剩已装件。
    openShop(h);
    h.click('[data-testid=shop-lowprice]');
    expect(h.root.querySelector('[data-testid=lowprice-bulk]')).toBeNull();
    h.click('[data-testid=lowprice-recycler] [data-action=lowprice-sell]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=lowprice-empty]')).toContain('仓库里没有可兜售的物品');
    expect(h.state().inventory.items[itemId(2)]).toMatchObject({ location: 'installed' });
  });
});

describe('#117 库存入口与刷新 [happy-dom]', () => {
  it('材料卡与仓库增强件卡有“低价兜售”，已装增强件没有；成交后刷新保持', async () => {
    const h = await mount({ state: prepared([{ defId: 'cable_tie' }, { defId: 'bulk', slot: 'slot_1' }]) });
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=materials]');
    h.click('[data-testid=mat-cable_tie] [data-action=lowprice-sell]');
    expect(h.text('[data-testid=dialog]')).toContain('低价兜售：自锁扎带');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(60);

    h.click('[data-action=inv-tab][data-arg=components]');
    expect(h.root.querySelector(`[data-testid=comp-${itemId(1)}] [data-action=lowprice-sell]`)).not.toBeNull();
    expect(h.root.querySelector(`[data-testid=comp-${itemId(3)}] [data-action=lowprice-sell]`)).toBeNull();

    // 刷新：从同一存储重新挂载。
    h.game.close();
    const again = await mount({ storage: h.storage });
    expect(again.state().wallet.cash).toBe(60);
    expect(Object.values(again.state().inventory.items).some((i) => i.defId === 'cable_tie')).toBe(false);
  });

  it('帮助文案说明两种卖法；旧原价常驻出售拒绝文案指向收购清单或低价兜售', async () => {
    const h = await mount({ state: prepared([]) });
    key({ key: '?' });
    h.app.handle('help-topic', 'boxes');
    expect(h.text('[data-testid=help-panel]')).toContain('“低价兜售”随时按基础价 60% 成交，不看清单、不占额度');
    h.app.handle('help-topic', 'orders');
    expect(h.text('[data-testid=help-panel]')).toContain('按基础价 60% 低价兜售');
    const r = h.game.dispatch({ type: 'SellItem', itemIds: [itemId(1)] });
    expect(r).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
  });
});

describe('#117 校准连续链 [happy-dom＋合法前置档]', () => {
  it('资金 0＋一件 1 币物品：校准不可用 → 兜售 0.60 → 校准补足到 1 币', async () => {
    const fresh = createInitialState({ sessionId: 'ui-117-cal', seed: SEED, config, createdOn: localDate() });
    // 去掉教程件，只留一件 1 币自锁扎带。
    const bare = { ...fresh, inventory: { ...fresh.inventory, items: {} }, counters: { ...fresh.counters, item: 0 }, flags: { ...fresh.flags, tutorialItemId: null } };
    const h = await mount({ state: withItems(bare, config, [{ defId: 'cable_tie' }], { cash: 0 }) });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=recovery-reason]')).toContain('可用资金 + 可回收资产 1 币，已达 1 币');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=recovery-claim]')!.disabled).toBe(true);

    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=materials]');
    h.click('[data-testid=mat-cable_tie] [data-action=lowprice-sell]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(60);

    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=recovery-grant]')).toBe('0.40 币');
    h.click('[data-action=recovery-claim]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet).toEqual({ cash: 100, frozen: 0, recoveryOutstanding: 0 });
  });
});
