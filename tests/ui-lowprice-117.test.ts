// @vitest-environment happy-dom
// #117 原生 UI：杂货铺第三扇门“低价兜售”、库存物品卡入口、数量确认层、取消与成交、刷新保持、帮助文案与校准链。
// 证据分类：[happy-dom] 实际 App handler 与渲染；[合法前置档] withItems／withBuybackRows 新档；[注入] MemoryStorage 结果未知。几何与三宽由浏览器 QA 另验。
import { describe, expect, it } from 'vitest';
import { historicalInitialState as createInitialState } from './helpers';
import type { GameState } from '../src/domain';
import { localDate } from '../src/app/local-date';
import { sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { renderShopBuyback } from '../src/ui/views/buyback';
import { fixedBox, itemId, withItems } from './t4-helpers';
import { key, mount, openShop, openShopBoxes } from './t6-helpers';

const config = sampleConfig();

function prepared(items: Array<{ defId: string; slot?: string }>, cash = 0, listed: string[] = []): GameState {
  const fresh = createInitialState({ sessionId: 'ui-117', seed: SEED, config, createdOn: localDate() });
  // 新档自带的教程回收分拣器保留在仓库（it_000001）；预置物品从 it_000002 起。
  return withBuybackRows(withItems(fresh, config, items, { cash }), config, listed);
}

describe('#117 杂货铺低价兜售页 [happy-dom]', () => {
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
    // R28：低价页不继承周期收购的轮次/额度文案；只保留低价自己的基础价与售出价。
    expect(h.root.querySelector('[data-testid^=lp-buyback-]')).toBeNull();
    expect(h.text('[data-testid=shop-lowprice-page]')).not.toContain('本轮还收');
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

  it('已安装物品不列出；空仓库给出说明（箱内见下一用例）', async () => {
    const h = await mount({ state: prepared([{ defId: 'bulk', slot: 'slot_1' }]) });
    // 先把教程件卖掉，只剩已装件。
    openShop(h);
    h.click('[data-testid=shop-lowprice]');
    expect(h.root.querySelector('[data-testid=lowprice-bulk]')).toBeNull();
    h.click('[data-testid=lowprice-recycler] [data-action=lowprice-sell]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=lowprice-empty]')).toContain('仓库里没有可回收的物品');
    expect(h.state().inventory.items[itemId(2)]).toMatchObject({ location: 'installed' });
  });
});

describe('#117 箱内快照不列出 [happy-dom＋真实买箱]', () => {
  it('搜箱中：同品种箱内件不计入持有、数量不越过仓库件、成交不动箱内件；整箱入库后才出现在兜售列表', async () => {
    // 前置档只放 1 件仓库扎带与现金；箱子经真实 UI 买入，固定掉 2 件同品种扎带（箱内快照）。
    const boxCfg = fixedBox(config, 'scrap', { count: 2, defId: 'cable_tie' });
    const h = await mount({ config: boxCfg, state: prepared([{ defId: 'cable_tie' }], 4000) });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    const boxed = h.state().boxes!.entries.map((e) => e.itemId);
    expect(boxed).toHaveLength(2);
    for (const id of boxed) expect(h.state().inventory.items[id]).toMatchObject({ defId: 'cable_tie', location: 'box' });

    key({ key: '4', code: 'Digit4', altKey: true });
    expect(h.text('[data-testid=shop-lowprice]')).toContain('仓库 2 种 2 件'); // 教程件＋1 件扎带，不含箱内 2 件
    h.click('[data-testid=shop-lowprice]');
    const tie = '[data-testid=lowprice-cable_tie]';
    expect(h.text(`${tie} [data-testid=lp-held]`)).toBe('1');
    const cash = h.state().wallet.cash;
    h.click(`${tie} [data-action=lowprice-sell]`);
    h.click('[data-action=qty-inc]');
    h.click('[data-action=qty-inc]');
    expect(h.text('[data-testid=lowprice-qty]')).toBe('1');
    expect(h.text('[data-testid=lowprice-quote]')).toBe('0.60');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(cash + 60);
    expect(h.root.querySelector(tie)).toBeNull();
    for (const id of boxed) expect(h.state().inventory.items[id]).toMatchObject({ location: 'box' });

    // 库存材料页同样不出现箱内件的兜售入口。
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=materials]');
    expect(h.root.querySelector('[data-testid=mat-cable_tie] [data-action=lowprice-sell]')).toBeNull();

    h.advance(boxCfg.boxes.openMs + 60_000);
    expect(h.state().boxes).toBeNull();
    for (const id of boxed) expect(h.state().inventory.items[id]).toMatchObject({ location: 'warehouse' });
    key({ key: '4', code: 'Digit4', altKey: true });
    h.click('[data-testid=shop-lowprice]');
    expect(h.text(`${tie} [data-testid=lp-held]`)).toBe('2');
  });
});

describe('#117 保存结果未知 [happy-dom＋MemoryStorage 注入]', () => {
  it('确认兜售时写入已落盘但回读失败：不弹成功提示，核对后按存储显示，再兜售不重复收款', async () => {
    const h = await mount({ state: prepared([{ defId: 'cable_tie' }]) });
    const slots: ReadonlySet<string> = new Set([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);
    let broken = false;
    h.storage.onRead = (k, stored) => {
      if (broken && slots.has(k)) throw new Error('slot readback failed');
      return stored;
    };
    h.storage.onWrite = (k) => {
      if (slots.has(k)) broken = true;
      return slots.has(k) ? 'throw-after-write' : 'ok';
    };
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=materials]');
    h.click('[data-testid=mat-cable_tie] [data-action=lowprice-sell]');
    h.click('[data-testid=dialog-confirm]');

    expect(h.game.status().mode).toBe('verify');
    expect(h.app.ui.toasts.map((t) => t.text).join('\n')).not.toContain('物品回收');
    expect(h.state().wallet.cash).toBe(0);
    expect(h.root.querySelector('[data-testid=banner-verify]')).not.toBeNull();

    h.storage.onRead = null;
    h.storage.onWrite = null;
    h.click('[data-action=save-reconcile]');
    expect(h.game.status().mode).toBe('writer');
    expect(h.state().wallet.cash).toBe(60);
    expect(h.state().inventory.items[itemId(2)]).toBeUndefined();
    expect(h.app.ui.toasts.map((t) => t.text).join('\n')).not.toContain('物品回收 1 件');
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=materials]');
    expect(h.root.querySelector('[data-testid=mat-cable_tie]')).toBeNull();
    expect(h.state().ledger.filter((e) => e.refId.startsWith('lowprice:'))).toHaveLength(1);
  });
});

describe('#117 周期收购页渠道说明 [happy-dom]', () => {
  it('按实际配置说明未上榜／额度收满时可物品回收，不再写“物品不设常驻回收”', async () => {
    const h = await mount({ state: prepared([{ defId: 'cable_tie' }]) });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    const page = h.text('[data-testid=shop-buyback-page]');
    expect(page).toContain('未上榜或额度已满的物品可回老板处“低价兜售”，按基础价 60% 随时成交、不占额度；没有原价常驻出售，也没有单独的物品回收页。');
    expect(page).not.toContain('物品不设常驻回收');
    // 无兜售配置（旧口径）时才保留原句。
    expect(renderShopBuyback({ ...h.ctx(), config: { ...h.ctx().config, lowPriceSale: null } })).toContain('物品不设常驻回收');
  });
});

describe('#117 库存入口与刷新 [happy-dom]', () => {
  it('材料卡与仓库增强件卡有“物品回收”，已装增强件没有；成交后刷新保持', async () => {
    const h = await mount({ state: prepared([{ defId: 'cable_tie' }, { defId: 'bulk', slot: 'slot_1' }]) });
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=materials]');
    h.click('[data-testid=mat-cable_tie] [data-action=lowprice-sell]');
    expect(h.text('[data-testid=dialog]')).toContain('物品回收：自锁扎带');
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

  it('帮助文案说明两种卖法；旧原价常驻出售拒绝文案指向收购清单或物品回收', async () => {
    const h = await mount({ state: prepared([]) });
    key({ key: '?' });
    h.app.handle('help-topic', 'boxes');
    expect(h.text('[data-testid=help-panel]')).toContain('“物品回收”随时按基础价 60% 成交，不看清单、不占额度');
    h.app.handle('help-topic', 'orders');
    expect(h.text('[data-testid=help-panel]')).toContain('按基础价 60% 物品回收');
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
    expect(h.text('[data-testid=recovery-reason]')).toContain('可用资金 + 可回收资产 + 机台可退金币 1 币，已达 1 币');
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
