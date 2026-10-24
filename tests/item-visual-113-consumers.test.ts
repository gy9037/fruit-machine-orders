// @vitest-environment happy-dom
// #113 真实消费者：库存组件/杂物卡、搜箱已揭晓格与清单、改装槽位/待装列表/详情。
// item-body-* 查询改为虚构 URL（不读本地私有位图）；其余资源与 markAssetFailed 仍走真实 assets.ts。
import { describe, expect, it, vi } from 'vitest';
import { newState, sampleConfig } from './helpers';
import { fixedBox, withItems } from './t4-helpers';
import { mount, openShopBoxes } from './t6-helpers';

const art = vi.hoisted(() => ({ failed: new Set<string>(), lookups: [] as string[] }));

vi.mock('../src/ui/assets', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/ui/assets')>();
  return {
    ...real,
    markAssetFailed: (url: string): void => {
      art.failed.add(url);
      real.markAssetFailed(url);
    },
    assetUrl: (id: string): string | null => {
      if (!id.startsWith('item-body-')) return real.assetUrl(id);
      art.lookups.push(id);
      const url = `/mock-art/${id}.png`;
      return art.failed.has(url) ? null : url;
    },
  };
});

const bodySrc = (el: Element | null): string | null => el?.querySelector('img.item-body')?.getAttribute('src') ?? null;

describe('#113 库存卡', () => {
  it('组件卡显示本体图与品质底框；recycler 与杂物保留原生图标；动作与数据不变', async () => {
    const config = sampleConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'scanner' }, { defId: 'efficiency', slot: 'slot_1' }, { defId: 'recycler' }, { defId: 'junk_gray' }]);
    const items = structuredClone(seeded.inventory.items);
    art.lookups.length = 0;
    const h = await mount({ config, state: seeded });
    h.app.navigate('inventory');
    h.click('[data-action=inv-tab][data-arg=components]');
    const byDef = (defId: string) => Object.values(h.state().inventory.items).find((i) => i.defId === defId)!;
    const scanner = h.root.querySelector(`[data-testid=comp-${byDef('scanner').id}]`)!;
    expect(bodySrc(scanner)).toBe('/mock-art/item-body-scanner.png');
    expect(scanner.querySelector('.item-visual')?.getAttribute('data-quality')).toBe('purple');
    expect(scanner.querySelector('.item-level')).toBeNull();
    expect(scanner.querySelector('h3')?.textContent).toBe('搜箱扫描器');
    expect(scanner.querySelector(`[data-action=sell-component][data-arg=${byDef('scanner').id}]`)).not.toBeNull();
    expect(scanner.querySelector(`[data-action=ws-pick][data-arg=${byDef('scanner').id}]`)).not.toBeNull();
    const installed = h.root.querySelector(`[data-testid=comp-${byDef('efficiency').id}]`)!;
    expect(bodySrc(installed)).toBe('/mock-art/item-body-efficiency.png');
    expect(installed.querySelector('[data-action=nav][data-arg=workshop]')).not.toBeNull();
    const recycler = h.root.querySelector(`[data-testid=comp-${byDef('recycler').id}]`)!;
    expect(recycler.querySelector('.item-visual')).toBeNull();
    expect(recycler.querySelector('img.thumb')).not.toBeNull();
    expect(art.lookups).not.toContain('item-body-recycler');

    h.click('[data-action=inv-tab][data-arg=junk]');
    const junk = h.root.querySelector('[data-testid=junk-junk_gray]')!;
    expect(junk.querySelector('.item-visual')).toBeNull();
    expect(junk.querySelector('img.thumb')).not.toBeNull();
    expect(junk.querySelector('[data-action=sell-junk][data-arg=junk_gray]')).not.toBeNull();
    expect(art.lookups.some((id) => id.includes('junk'))).toBe(false);
    expect(h.text('[data-testid=inventory-ledger]')).not.toContain('Lv');
    expect(h.state().inventory.items).toEqual(items);
  });

  it('本体图加载失败经 markAssetFailed 回到原生图标，卡片动作仍在', async () => {
    const config = sampleConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'bar_focus' }]);
    const h = await mount({ config, state: seeded });
    h.app.navigate('inventory');
    h.click('[data-action=inv-tab][data-arg=components]');
    const id = Object.values(h.state().inventory.items).find((i) => i.defId === 'bar_focus')!.id;
    const img = h.root.querySelector(`[data-testid=comp-${id}] img.item-body`)!;
    img.dispatchEvent(new Event('error'));
    expect(art.failed.has('/mock-art/item-body-bar_focus.png')).toBe(true);
    const card = h.root.querySelector(`[data-testid=comp-${id}]`)!;
    expect(card.querySelector('.item-visual')).toBeNull();
    expect(card.querySelector('img.thumb')).not.toBeNull();
    expect(card.querySelector(`[data-action=sell-component][data-arg=${id}]`)).not.toBeNull();
  });
});

describe('#113 搜箱', () => {
  it('未揭晓格不查询本体图也不泄露；已揭晓格与入库清单显示本体图，占格不变', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'blue', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    art.lookups.length = 0;
    h.click('[data-action=buy-box][data-arg=scrap]'); h.click('[data-testid=dialog-confirm]');
    const box = h.state().boxes!;
    const secrets = box.entries.map((e) => h.state().inventory.items[e.itemId]!.defId);
    for (const i of [0, 1]) {
      const html = h.root.querySelector(`[data-testid=box-entry-${i}]`)!.outerHTML;
      expect(html).not.toContain('item-visual');
      expect(html).not.toContain('<img');
      for (const s of secrets) expect(html).not.toContain(s);
    }
    expect(art.lookups).toEqual([]);

    for (let n = 0; n < 200 && h.state().boxes!.revealIndex < 1; n++) h.advance(250);
    expect(h.state().boxes!.revealIndex).toBe(1);
    const first = h.root.querySelector<HTMLElement>('[data-testid=box-entry-0]')!;
    expect(bodySrc(first)).toBe(`/mock-art/item-body-${secrets[0]}.png`);
    expect(first.querySelector('.item-visual')?.getAttribute('data-quality')).toBe('blue');
    expect(first.style.gridColumn).toBe(`${box.entries[0]!.cells.x + 1} / span ${box.entries[0]!.cells.w}`);
    expect(first.style.gridRow).toBe(`${box.entries[0]!.cells.y + 1} / span ${box.entries[0]!.cells.h}`);
    const masked = h.root.querySelector('[data-testid=box-entry-1]')!.outerHTML;
    expect(masked).not.toContain('item-visual');
    expect(art.lookups).not.toContain(`item-body-${secrets[1]}`);

    for (let n = 0; n < 400 && h.state().boxes !== null; n++) h.advance(250);
    expect(h.state().boxes).toBeNull();
    const done = [...h.root.querySelectorAll('[data-testid=box-done] .done-list li')];
    expect(done.map((li) => bodySrc(li))).toEqual(secrets.map((d) => `/mock-art/item-body-${d}.png`));
    expect(h.text('[data-testid=box-done]')).toContain('已入库');
  });
});

describe('#113 改装', () => {
  it('槽位、待装列表与详情显示本体图；空槽与 recycler 保留原生；安装仍免费并回焦槽位', async () => {
    const config = sampleConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'scanner' }, { defId: 'recycler' }]);
    const h = await mount({ config, state: seeded });
    const cash = h.state().wallet.cash;
    const items = Object.values(h.state().inventory.items);
    const scanner = items.find((i) => i.defId === 'scanner')!;
    const recycler = items.find((i) => i.defId === 'recycler')!;
    h.app.navigate('workshop');

    const slot1 = h.root.querySelector('[data-testid=slot-slot_1]')!;
    expect(bodySrc(slot1)).toBe('/mock-art/item-body-efficiency.png');
    expect(slot1.querySelector('.item-visual')?.getAttribute('style')).toContain('--iv-size:56px');
    expect(slot1.querySelector('[data-action=ws-slot]')?.getAttribute('aria-label')).toBe('选择槽 1，节能电路');
    const slot2 = h.root.querySelector('[data-testid=slot-slot_2]')!;
    expect(slot2.querySelector('.item-visual')).toBeNull();
    expect(slot2.querySelector('img.slot-img')).not.toBeNull();
    expect(bodySrc(h.root.querySelector('.installed-detail'))).toBe('/mock-art/item-body-efficiency.png');

    const cand = (id: string) => h.root.querySelector(`[data-action=ws-select][data-arg=${id}]`)!;
    expect(bodySrc(cand(scanner.id))).toBe('/mock-art/item-body-scanner.png');
    expect(cand(recycler.id).querySelector('.item-visual')).toBeNull();
    expect(cand(recycler.id).querySelector('img.thumb')).not.toBeNull();

    h.click(`[data-action=ws-select][data-arg=${scanner.id}]`);
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    const preview = h.root.querySelector('.preview-col')!;
    expect(preview.firstElementChild?.classList.contains('ws-detail-art')).toBe(true);
    expect(preview.firstElementChild?.firstElementChild?.classList.contains('item-visual')).toBe(true);
    expect(bodySrc(preview.firstElementChild)).toBe('/mock-art/item-body-scanner.png');
    expect(preview.querySelector('h2')?.textContent).toContain('搜箱扫描器');
    expect(h.root.querySelector('.workshop-bench')?.textContent).not.toContain('Lv');

    h.click('[data-action=ws-install][data-arg=slot_2]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots.slot_2).toBe(scanner.id);
    expect(h.state().wallet.cash).toBe(cash);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('slot_2');
    expect(bodySrc(h.root.querySelector('[data-testid=slot-slot_2]'))).toBe('/mock-art/item-body-scanner.png');
    expect(art.lookups).not.toContain('item-body-recycler');
  });

  it('选中组件大图异步坏图：已聚焦的卸下按钮保持同一节点与焦点，卸下只动当前槽', async () => {
    const config = sampleConfig();
    // apple_focus 只在本用例使用，坏图标记不影响其他用例。
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'apple_focus' }]);
    const h = await mount({ config, state: seeded });
    const cash = h.state().wallet.cash;
    const items = Object.values(h.state().inventory.items);
    const installed = items.find((i) => i.defId === 'efficiency')!;
    const chosen = items.find((i) => i.defId === 'apple_focus')!;
    h.app.navigate('workshop');
    h.click('[data-action=ws-slot][data-arg=slot_1]');
    h.click(`[data-action=ws-select][data-arg=${chosen.id}]`);

    const preview = h.root.querySelector('.preview-col')!;
    const bigImg = preview.querySelector<HTMLImageElement>('.ws-detail-art img.item-body')!;
    expect(bigImg.getAttribute('src')).toBe('/mock-art/item-body-apple_focus.png');
    const uninstall = preview.querySelector<HTMLButtonElement>('.installed-detail [data-action=ws-uninstall][data-arg=slot_1]')!;
    expect(uninstall.disabled).toBe(false);
    uninstall.focus();
    expect(document.activeElement).toBe(uninstall);

    bigImg.dispatchEvent(new Event('error'));
    await Promise.resolve();
    expect(art.failed.has('/mock-art/item-body-apple_focus.png')).toBe(true);
    // 已重渲染：大图外壳仍在但为空，名称与已装说明保留。
    expect(preview.querySelector('.ws-detail-art')).not.toBeNull();
    expect(preview.querySelector('.ws-detail-art')?.childElementCount).toBe(0);
    expect(preview.querySelector('h2')?.textContent).toContain('苹果导向片');
    expect(bodySrc(preview.querySelector('.installed-detail'))).toBe('/mock-art/item-body-efficiency.png');
    expect(uninstall.isConnected).toBe(true);
    expect(h.root.querySelector('[data-action=ws-uninstall][data-arg=slot_1]')).toBe(uninstall);
    expect(document.activeElement).toBe(uninstall);

    uninstall.click();
    expect(h.state().machine.slots.slot_1).toBeNull();
    expect(h.state().inventory.items[installed.id]!.location).toBe('warehouse');
    expect(h.state().inventory.items[chosen.id]).toEqual(chosen);
    expect(Object.values(h.state().machine.slots)).not.toContain(chosen.id);
    expect(h.state().wallet.cash).toBe(cash);
  });
});
