// @vitest-environment happy-dom
// #139 Page2 · 商店四页（L04a 首页 / L04b 购箱 / L04c 收购 / 物品回收）构图契约：
// 固定 1586×992 舞台、三入口、三箱价签/按钮、12 行收购、右详情数量/成交、60% 低价变体与真实试算。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { SHOP_LAYOUT, SHOP_SIZE } from '../src/ui/shop-art';
import { historicalInitialState as createInitialState } from './helpers';
import { localDate } from '../src/app/local-date';
import { sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { fixedBox, withItems } from './t4-helpers';
import { key, mountHistorical as mount, openShop, openShopBoxes } from './t6-helpers';

const config = sampleConfig();

function fresh(cfg = config, items: Array<{ defId: string }> = [], cash?: number) {
  const s = createInitialState({ sessionId: 'pc-art-shop', seed: SEED, config: cfg, createdOn: localDate() });
  return withItems(s, cfg, items, cash === undefined ? {} : { cash });
}

describe('#139 商店 L04a 首页', () => {
  it('固定舞台、老板/资金/两入口与第三低价入口；搜箱状态来自真实 state', async () => {
    const h = await mount({ config });
    openShop(h);
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-stage]')).not.toBeNull();
    expect(h.text('[data-testid=shop-owner]')).toContain('老板');
    expect(h.text('[data-testid=shop-funds]')).toContain('💰');
    // R27：首页按 R18 只留老板一句与三入口，搜箱长句移到购箱页。
    expect(h.root.querySelector('[data-testid=shop-search-status]')).toBeNull();
    for (const id of ['shop-browse', 'shop-buyback', 'shop-lowprice']) expect(h.root.querySelector(`[data-testid=${id}]`)).not.toBeNull();
    expect(h.text('[data-testid=shop-buyback]')).toContain(`第 ${h.state().shop!.round} 轮`);
    expect(h.text('[data-testid=shop-lowprice]')).toMatch(/仓库 \d+ 种 \d+ 件/);
  });

  it('R27 按 R18 固定 1586×992：招牌、老板一句、三入口 380/380/300 与上下画外栏', async () => {
    const h = await mount({ config });
    openShop(h);
    expect(SHOP_SIZE).toEqual([1586, 992]);
    const style = (id: string): string | null => h.root.querySelector(`[data-testid=${id}]`)!.getAttribute('style');
    expect(style('shop-browse')).toBe('left:175px;top:717px;width:380px;height:125px');
    expect(style('shop-buyback')).toBe('left:600px;top:717px;width:380px;height:125px');
    expect(style('shop-lowprice')).toBe('left:1070px;top:717px;width:300px;height:125px');
    expect(h.text('[data-testid=shop-sign]')).toBe('杂货铺');
    expect(h.text('[data-testid=shop-owner]')).toBe('老板');
    expect(h.text('[data-testid=shop-owner]')).not.toContain('梁叔');
    expect(h.text('[data-testid=shop-home-rail]')).toContain('箱子都收拾好了。想淘点什么，还是卖些闲置？');
    expect(h.text('[data-testid=shop-browse]')).toContain('淘货');
    expect(h.text('[data-testid=shop-buyback]')).toContain('周期收购');
    expect(h.text('[data-testid=shop-lowprice]')).toContain('低价兜售');
    expect(h.text('.shop-chrome-title')).toBe('旧货铺');
    expect(h.text('.shop-chrome-back')).toContain('返回店铺');
    expect(h.root.querySelector('[data-testid=shop-chrome-top]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-chrome-bottom]')).not.toBeNull();
    for (const id of ['shop-nav-scene', 'shop-nav-machine', 'shop-nav-orders', 'shop-nav-inventory']) {
      expect(h.root.querySelector(`[data-testid=${id}]`)).not.toBeNull();
    }
    // 设计核对：首页不再承载修理/保管与任务长句。
    expect(h.root.querySelector('[data-testid=shop-search-status]')).toBeNull();
    expect(h.root.querySelector('[data-testid=repair-box]')).toBeNull();
    expect(h.root.querySelector('[data-testid=repair-custody]')).toBeNull();
  });

  it('低资金 / 已有箱只换真实状态，不移动三入口；禁用保留同一矩形并写真实原因', async () => {
    const cfg = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const base = await mount({ config: cfg, state: fresh(cfg, [], 10) });
    openShop(base);
    const styles = (h: typeof base): string[] => ['shop-browse', 'shop-buyback', 'shop-lowprice'].map((id) => h.root.querySelector(`[data-testid=${id}]`)!.getAttribute('style')!);
    const baseline = styles(base);
    expect(base.text('[data-testid=shop-funds]')).toContain('0.10');
    expect(styles(base)).toEqual(baseline);

    const active = await mount({ config: cfg, state: fresh(cfg, [], 20000) });
    openShopBoxes(active);
    active.click('[data-action=buy-box][data-arg=scrap]');
    active.click('[data-testid=dialog-confirm]');
    active.click('[data-testid=back-shop-home]');
    expect(styles(active)).toEqual(baseline);
    expect(active.text('[data-testid=shop-browse]')).toContain('已有搜箱任务');

    const off = await mount({ config: { ...cfg, lowPriceSale: null } });
    openShop(off);
    const low = off.root.querySelector<HTMLButtonElement>('[data-testid=shop-lowprice]')!;
    expect(low.disabled).toBe(true);
    expect(low.textContent).toContain('当前配置没有低价兜售');
    expect(low.getAttribute('style')).toBe(baseline[2]);
  });
});

describe('#139 购箱 L04b', () => {
  it('三箱三价签三按钮：价格/件数/最少行数/品质区间来自配置，实时标签不写设计示例箱格', async () => {
    const cfg = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config: cfg });
    openShopBoxes(h);
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=shop-yard] .shop-card')).toHaveLength(3);
    expect(h.root.querySelectorAll('.shop-tag')).toHaveLength(3);
    expect(h.root.querySelectorAll('[data-action=buy-box]')).toHaveLength(3);
    const scrap = h.root.querySelector('[data-testid=shop-scrap]')!;
    expect(scrap.textContent).toContain('12');
    // R21：件数区间也读配置，价签上仍不出现设计图烘焙的“12/16/20 箱格”。
    expect(h.root.querySelectorAll('.shop-tag-count')).toHaveLength(3);
    expect(h.text('[data-testid=shop-scrap] .shop-tag-count')).toMatch(/\d+—\d+ 件/);
    expect(h.text('[data-testid=shop-scrap-size]')).toContain('最少 3 行');
    expect(h.text('[data-testid=shop-workshop-size]')).toContain('最少 4 行');
    expect(h.text('[data-testid=shop-premium-size]')).toContain('最少 5 行');
    expect(h.text('[data-testid=shop-premium]')).toContain('★ 红');
    expect(h.text('[data-testid=shop-premium]')).not.toContain('Q6');
    // 设计样例的“12 箱格/16 箱格/20 箱格”不是当前配置事实，不进入页面。
    expect(h.text('[data-testid=shop-yard]')).not.toMatch(/箱格\s*1[26]|箱格\s*20/);
    expect(h.text('[data-testid=shop-scrap]')).toContain('购买');
  });

  it('低资金三卡不错位：卡片固定矩形，原因“提示＋动作”两行预留位、不改变邻卡几何', async () => {
    const cfg = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config: cfg, state: fresh(cfg, [], 0) });
    openShopBoxes(h);
    const cards = [...h.root.querySelectorAll<HTMLElement>('[data-testid=shop-yard] .shop-card')];
    expect(cards).toHaveLength(3);
    // 三卡同宽、同一顶线与同一高度；原因行不参与外部排布。
    expect(new Set(cards.map((c) => c.style.width))).toEqual(new Set(['285px']));
    expect(cards.map((c) => c.style.top)).toEqual(['584px', '584px', '584px']);
    expect(new Set(cards.map((c) => c.style.height))).toEqual(new Set(['250px']));
    const reasons = [...h.root.querySelectorAll<HTMLElement>('[data-testid=shop-yard] .shop-box-reason')];
    expect(reasons).toHaveLength(3);
    for (const r of reasons) {
      expect(r.style.width).toBe('285px');
      expect(r.style.height).toBe('56px');
      expect(r.querySelector('.shop-reason-line')).not.toBeNull();
      expect(r.querySelector('.shop-reason-actions')).not.toBeNull();
    }
    const css = readFileSync('src/ui/shop.css', 'utf8');
    expect(css).toContain('.shop-reason-line');
    expect(css).toContain('grid-template-rows: minmax(0, 1fr) auto');
  });

  it('缺钱与已有箱拒绝原因在原按钮旁可见，动作仍走真实 BuyBox', async () => {
    const cfg = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const poor = await mount({ config: cfg, state: fresh(cfg, [], 0) });
    openShopBoxes(poor);
    expect(poor.text('[data-testid=shop-scrap-reason]')).toContain('还差');
    expect(poor.root.querySelector('[data-testid=shop-scrap-reason] [data-action=nav][data-arg=inventory]')).not.toBeNull();
    expect(poor.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!.disabled).toBe(true);
    expect(poor.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!.getAttribute('aria-describedby')).toBeNull();

    const h = await mount({ config: cfg, state: fresh(cfg, [], 20000) });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    expect(h.text('[data-testid=shop-search-status]')).toMatch(/开箱中|已揭晓/);
    // R54：购买与“继续搜箱”分开，已有箱原因集中在底部状态带一次；卡内不再重复三份。
    expect(h.text('[data-testid=shop-scrap-reason]')).toBe('');
    expect(h.root.querySelector('[data-testid=shop-search-status]')).not.toBeNull();
    expect(h.text('[data-testid=shop-search-status]')).toContain('整箱入库后才能再买');
    expect(h.root.querySelector('[data-testid=shop-search-status] [data-action=nav][data-arg=search]')).not.toBeNull();
    const activeBtn = h.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!;
    expect(activeBtn.disabled).toBe(true);
    expect(activeBtn.getAttribute('aria-describedby')).toBe('shop-buy-lock');
    expect(document.getElementById('shop-buy-lock')).not.toBeNull();
  });
});

describe('#139 收购 L04c', () => {
  function listed(items: Array<{ defId: string }> = [{ defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }]) {
    return withBuybackRows(fresh(config, items), config, ['cable_tie']);
  }

  it('12 行清单内部滚动、右详情选中真实品种、数量步进与试算成交额', async () => {
    const h = await mount({ state: listed() });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    expect(h.root.querySelector('[data-testid=shop-buyback-page]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-stage]')).not.toBeNull();
    expect(h.root.querySelectorAll('.buyback-row')).toHaveLength(12);
    expect(h.text('[data-testid=buyback-round]')).toContain('第 1 轮');
    expect(h.text('[data-testid=buyback-refresh]')).toContain('10:00 后换下一轮');
    const tie = '[data-testid=buyback-cable_tie]';
    expect(h.text(`${tie} [data-testid=bb-price]`)).toBe('1');
    expect(h.text(`${tie} [data-testid=bb-remaining]`)).toBe('12');
    expect(h.text(`${tie} [data-testid=bb-held]`)).toBe('3');
    expect(h.root.querySelector('[data-testid=shop-detail]')?.getAttribute('data-def')).toBe('cable_tie');
    expect(h.text('[data-testid=shop-buyback-qty]')).toBe('1');
    expect(h.text('[data-testid=shop-buyback-quote]')).toBe('1');
    h.click('[data-testid=shop-qty-inc]');
    expect(h.text('[data-testid=shop-buyback-qty]')).toBe('2');
    expect(h.text('[data-testid=shop-buyback-quote]')).toBe('2');

    const cash = h.state().wallet.cash;
    h.click('[data-action=shop-detail-sell]');
    expect(h.text('[data-testid=dialog]')).toContain('本轮还收 12 件');
    expect(h.text('[data-testid=buyback-qty]')).toBe('2');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(cash + 200);
    expect(h.text(`${tie} [data-testid=bb-held]`)).toBe('1');
  });

  it('选中另一行只改 UI 详情；数量上限取持有数与本轮剩余较小者', async () => {
    const s = withBuybackRows(fresh(config, [{ defId: 'cable_tie' }]), config, ['cable_tie', 'toolbox']);
    const h = await mount({ state: s });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    h.click('[data-testid=buyback-toolbox] [data-action=shop-select]');
    expect(h.root.querySelector('[data-testid=shop-detail]')?.getAttribute('data-def')).toBe('toolbox');
    expect(h.text('[data-testid=shop-buyback-qty]')).toBe('1');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=shop-detail-sell]')!.disabled).toBe(true);
    expect(h.text('[data-testid=shop-detail-reason]')).toContain('仓库里没有');
  });
});

describe('#139 物品回收 L04c 变体', () => {
  it('标题改低价兜售、清单头写 60%/不占额度，详情显示基础价/兜售价/数量/到账且无轮次额度', async () => {
    const s = withBuybackRows(fresh(config, [{ defId: 'cable_tie' }, { defId: 'cable_tie' }]), config, ['cable_tie']);
    const h = await mount({ state: s });
    openShop(h);
    h.click('[data-testid=shop-lowprice]');
    expect(h.root.querySelector('[data-testid=shop-lowprice-page]')).not.toBeNull();
    expect(h.text('[data-testid=shop-stage]')).toContain('低价兜售');
    expect(h.text('[data-testid=lowprice-round]')).toContain('基础价60%');
    expect(h.text('[data-testid=lowprice-round]')).toContain('不占收购额度');
    expect(h.root.querySelector('[data-testid=buyback-round]')).toBeNull();
    const tie = '[data-testid=lowprice-cable_tie]';
    expect(h.text(`${tie} [data-testid=lp-base]`)).toBe('1');
    expect(h.text(`${tie} [data-testid=lp-price]`)).toBe('0.60');
    expect(h.text(`${tie} [data-testid=lp-held]`)).toBe('2');
    h.click('[data-testid=lowprice-cable_tie] [data-action=shop-select]');
    expect(h.text('[data-testid=shop-detail]')).toContain('60%');
    expect(h.text('[data-testid=shop-lowprice-qty]')).toBe('1');
    expect(h.text('[data-testid=shop-lowprice-quote]')).toBe('0.60');
    h.click('[data-testid=shop-qty-inc]');
    expect(h.text('[data-testid=shop-lowprice-qty]')).toBe('2');
    expect(h.text('[data-testid=shop-lowprice-quote]')).toBe('1.20');
    h.click('[data-action=shop-detail-sell]');
    expect(h.text('[data-testid=dialog]')).toContain('基础价 1 币 × 60% = 0.60 币／件');
    expect(h.text('[data-testid=lowprice-qty]')).toBe('2');
  });
});

describe('R55 购箱“修理机器 / 保管”浮层', () => {
  it('舞台内居中、宽度/高度受限，底边停在购买键上方', () => {
    const css = readFileSync('src/ui/shop.css', 'utf8');
    const block = /\.shop-rail \.shop-more-body \{([^}]*)\}/s.exec(css)?.[1] ?? '';
    expect(block).toContain('position: fixed');
    expect(block).toContain('left: 50%');
    expect(block).toContain('bottom: 320px');
    expect(block).toContain('width: min(900px, calc(100% - 40px))');
    expect(block).toContain('max-height: min(520px, calc(100% - 120px))');
    // 购买键顶 702；浮层底 = 992 - 320 = 672，留 30 设计像素。
    expect(992 - 320).toBeLessThan(SHOP_LAYOUT.boxesButtons[0]![1] - 20);
  });

  it('点购买键先收起浮层并打开确认层；空白与 Esc 只关浮层，不关杂货铺', async () => {
    const h = await mount({ config });
    openShopBoxes(h);
    const more = (): HTMLDetailsElement => h.root.querySelector<HTMLDetailsElement>('.shop-more')!;
    more().open = true;
    h.click('[data-action=buy-box][data-arg=scrap]');
    expect(more().open).toBe(false);
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();

    more().open = true;
    h.click('[data-testid=shop-stage]');
    expect(more().open).toBe(false);
    expect(h.root.querySelector('[data-testid=shop-stage]')).not.toBeNull();

    more().open = true;
    key({ key: 'Escape' });
    expect(more().open).toBe(false);
    expect(h.root.querySelector('[data-testid=shop-stage]')).not.toBeNull();
  });
});

describe('#139 商店舞台坐标与缩放', () => {
  it('1586×992、四页坐标事实源、抽屉与内部滚动', () => {
    expect(SHOP_SIZE).toEqual([1586, 992]);
    expect(SHOP_LAYOUT.back).toEqual([8, 12, 260, 65]);
    expect(SHOP_LAYOUT.close).toEqual([1466, 12, 68, 65]);
    expect(SHOP_LAYOUT.homeEntries).toHaveLength(3);
    expect(SHOP_LAYOUT.boxesTags).toHaveLength(3);
    expect(SHOP_LAYOUT.boxesButtons).toHaveLength(3);
    // R21：R18 06 行三购买键 D[201,702,285,70]，步长 448；价签 196×106 落在箱脚。
    expect(SHOP_LAYOUT.boxesTags[0]).toEqual([246, 584, 196, 106]);
    expect(SHOP_LAYOUT.boxesTags[1]![0] - SHOP_LAYOUT.boxesTags[0]![0]).toBe(448);
    expect(SHOP_LAYOUT.boxesButtons[0]).toEqual([201, 702, 285, 70]);
    expect(SHOP_LAYOUT.boxesButtons[1]![0] - SHOP_LAYOUT.boxesButtons[0]![0]).toBe(448);
    expect(SHOP_LAYOUT.boxesReasons[0]![1]).toBeGreaterThan(SHOP_LAYOUT.boxesButtons[0]![1] + SHOP_LAYOUT.boxesButtons[0]![3]);
    expect(SHOP_LAYOUT.ledgerList).toEqual([609, 282, 570, 563]);
    expect(SHOP_LAYOUT.ledgerDetail).toEqual([1187, 241, 369, 653]);
    expect(SHOP_LAYOUT.detailSell).toEqual([1210, 767, 325, 98]);
    const css = readFileSync('src/ui/shop.css', 'utf8');
    expect(css).toContain('.drawer.drawer-shop');
    expect(css).toContain('width: 1586px; height: 992px');
    expect(css).toContain('scale(var(--shop-scale, 1))');
    expect(css).toContain('height: 563px');
    expect(css).toContain('overflow-y: auto');
    const app = readFileSync('src/ui/app.ts', 'utf8');
    expect(app).toContain("setProperty('--shop-scale'");
    expect(app).toContain('drawer-shop');
  });
});
