// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { itemName } from '../src/ui/format';
import { newState, sampleConfig } from './helpers';
import { fixedBox, withItems } from './t4-helpers';
import { key, mountHistorical as mount, openShopBoxes } from './t6-helpers';
import { MockLockManager } from './t5-helpers';

const boxConfig = () => fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });

describe('UI-03 淘货与实体搜箱', () => {
  it('取消购买不扣款，确认仅提交一次；成功后跳转并可返回店铺', async () => {
    const h = await mount({ config: boxConfig() });
    openShopBoxes(h);
    expect(h.root.querySelectorAll('.shop-card')).toHaveLength(3);
    const before = h.state().wallet.cash;
    const buy = h.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!;
    buy.focus(); buy.click();
    key({ key: 'Escape' });
    expect(document.activeElement).toBe(buy);
    expect(h.state().wallet.cash).toBe(before);
    buy.click();
    const confirm = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    confirm.click(); confirm.click();
    expect(h.state().wallet.cash).toBe(before - h.config.boxes.types.find(b => b.id === 'scrap')!.priceMinor);
    expect(h.state().counters.box).toBe(1);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('shop-continue-search');
    h.click('[data-testid=shop-continue-search]');
    expect(h.root.querySelector('[data-testid=physical-box]')).not.toBeNull();
    expect(document.activeElement?.textContent).toBe('搜箱');
    h.click('[data-testid=back-shop]');
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    h.click('[data-testid=back-shop-home]');
    expect(h.root.querySelector('[data-testid=shop-home]')).not.toBeNull();
  });

  it('未知件在所有 DOM 属性/文字均不泄露名称品质；格位取自真实 cells；固定圈不随耗时改写', async () => {
    const h = await mount({ config: boxConfig() });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]'); h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    const box = h.state().boxes!;
    expect(h.text('[data-testid=search-status]')).not.toMatch(/%|秒/);
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(h.root.querySelectorAll('.box-grid-cell')).toHaveLength(box.layout.w * box.layout.h);
    for (const [i, entry] of box.entries.entries()) {
      const el = h.root.querySelector<HTMLElement>(`[data-testid=box-entry-${i}]`)!;
      const item = h.state().inventory.items[entry.itemId]!;
      for (const secret of [item.defId, item.quality, itemName(h.config, item.defId), item.id]) expect(el.outerHTML).not.toContain(secret);
      expect(el.textContent?.trim()).toBe('');
      expect(el.getAttribute('aria-label')).toContain(`${entry.cells.w}×${entry.cells.h} 格`);
      expect(el.style.gridColumn).toBe(`${entry.cells.x + 1} / span ${entry.cells.w}`);
      expect(el.style.gridRow).toBe(`${entry.cells.y + 1} / span ${entry.cells.h}`);
    }
    h.advance(h.config.boxes.openMs + 250);
    const current = h.root.querySelector('[data-testid=box-entry-0]')!;
    expect(current.querySelectorAll('.search-lens')).toHaveLength(1);
    const markup = current.outerHTML;
    h.advance(250);
    expect(h.root.querySelector('[data-testid=box-entry-0]')).toBe(current);
    expect(current.outerHTML).toBe(markup);
    expect(current.textContent?.trim()).toBe('');
    expect(current.querySelector('.search-lens svg')).not.toBeNull();
    expect(current.querySelector('[aria-valuenow]')).toBeNull();
    // Advance just beyond the actual first-item boundary, keeping the second hidden.
    h.advance(box.entries[0]!.revealMs - h.state().boxes!.revealElapsedMs + 1);
    expect(h.root.querySelector('[data-testid=box-entry-0]')?.getAttribute('data-quality')).toBe('green');
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(h.root.querySelector('[data-testid=box-entry-1]')?.getAttribute('data-quality')).toBeNull();
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    expect(css).toContain('animation: search-lens-r14 1300ms linear infinite');
    expect(css).toContain('translate(0, -7px)');
    expect(css).toContain('.is-page-hidden .search-lens');
    expect(css).toContain('.reduce-motion .search-lens');
  });

  it('离页继续、隐藏暂停、存档恢复与整箱入库不会重复发物品', async () => {
    const config = boxConfig();
    const h = await mount({ config });
    openShopBoxes(h); h.click('[data-action=buy-box][data-arg=scrap]'); h.click('[data-testid=dialog-confirm]');
    h.click('[data-action=nav][data-arg=scene]');
    h.advance(config.boxes.openMs + 250);
    const elapsed = h.state().boxes!.revealElapsedMs;
    expect(elapsed).toBeGreaterThan(0);
    h.game.setVisible(false); h.tick(30000); h.game.frame(31000, false); h.game.setVisible(true);
    expect(h.state().boxes!.revealElapsedMs).toBe(elapsed);
    h.game.pageHide(); h.game.close();
    const resumed = await mount({ config, storage: h.storage });
    expect(resumed.state().boxes!.revealElapsedMs).toBe(elapsed);
    resumed.app.navigate('search');
    const ids = resumed.state().boxes!.entries.map(e => e.itemId);
    resumed.advance(20000);
    expect(resumed.state().boxes).toBeNull();
    expect(ids.every(id => resumed.state().inventory.items[id]!.location === 'warehouse')).toBe(true);
    expect(resumed.text('[data-testid=box-done]')).toContain('已入库');
    const items = structuredClone(resumed.state().inventory.items);
    resumed.game.pageHide(); resumed.game.close();
    const again = await mount({ config, storage: resumed.storage });
    again.advance(10000);
    expect(again.state().boxes).toBeNull();
    expect(again.state().inventory.items).toEqual(items);
  });

  it('保存失败不进入搜箱、不扣款；只读时展示原因并禁购', async () => {
    const locks = new MockLockManager();
    const h = await mount({ config: boxConfig(), locks });
    openShopBoxes(h); h.click('[data-action=buy-box][data-arg=scrap]');
    const before = h.state().wallet.cash;
    h.storage.failWrites = true;
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(before);
    expect(h.state().boxes).toBeNull();
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    expect(h.text('[data-testid=shop-scrap]')).toContain('进度尚未保存');
    h.storage.failWrites = false; h.game.retrySave();
    const reader = await mount({ config: h.config, storage: h.storage, locks });
    openShopBoxes(reader);
    expect(reader.text('[data-testid=shop-scrap]')).toContain('只读');
    expect(reader.root.querySelector<HTMLButtonElement>('[data-action=buy-box]')!.disabled).toBe(true);
    // R21：只读/保存失败只给真实会话原因，不挂与原因无关的“看收购”出口。
    expect(reader.root.querySelector('[data-testid=shop-scrap-reason] [data-action=shop-view]')).toBeNull();
  });
});

describe('UI-03 正面开门三通用槽', () => {
  it('选择槽位只预览；安装、替换回仓、卸下资产一致且焦点回槽位', async () => {
    const config = sampleConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency' }, { defId: 'recycler' }]);
    const h = await mount({ config, state: seeded });
    const [a, b] = Object.keys(h.state().inventory.items).sort();
    h.app.navigate('workshop');
    expect(h.root.querySelectorAll('.l06-machine .ws-art')).toHaveLength(1);
    expect(h.root.querySelectorAll('.ws-slot-controls .slot-card')).toHaveLength(3);
    h.click(`[data-action=ws-select][data-arg=${a}]`); h.click('[data-action=ws-slot][data-arg=slot_3]');
    expect(h.state().machine.slots.slot_3).toBeNull();
    h.click('[data-action=ws-details]'); h.advance(250);
    expect(h.root.querySelector('[data-action=ws-details]')?.getAttribute('aria-expanded')).toBe('true');
    expect(h.text('.all-effects')).toContain('每分成本');
    h.click('[data-action=ws-install][data-arg=slot_3]');
    const confirm = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    confirm.click(); confirm.click();
    expect(h.state().machine.slots.slot_3).toBe(a);
    expect(document.activeElement?.getAttribute('data-action')).toBe('ws-slot');
    expect(document.activeElement?.getAttribute('data-arg')).toBe('slot_3');
    h.click(`[data-action=ws-select][data-arg=${b}]`); h.click('[data-action=ws-install][data-arg=slot_3]');
    expect(h.text('[data-testid=dialog]')).toContain('回到仓库');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[a!]!.location).toBe('warehouse');
    expect(h.state().machine.slots.slot_3).toBe(b);
    h.click('[data-action=ws-uninstall][data-arg=slot_3]');
    expect(h.state().machine.slots.slot_3).toBeNull();
    expect(Object.values(h.state().inventory.items).every(i => i.location === 'warehouse')).toBe(true);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('slot_3');
    expect(h.state().wallet.cash).toBe(seeded.wallet.cash);
  });

  it('搜箱时选装/卸下仍显示真实拒绝原因，保存失败不改变槽位资产', async () => {
    const config = boxConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'recycler' }]);
    const h = await mount({ config, state: seeded });
    const spare = Object.values(h.state().inventory.items).find(i => i.defId === 'recycler')!;
    openShopBoxes(h); h.click('[data-action=buy-box][data-arg=scrap]'); h.click('[data-testid=dialog-confirm]');
    h.app.navigate('workshop'); h.click(`[data-action=ws-select][data-arg=${spare.id}]`);
    expect(h.text('[data-testid=install-reason-slot_1]')).toContain('搜箱');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=ws-uninstall]')!.disabled).toBe(true);
    h.advance(20000);
    h.click('[data-action=ws-install][data-arg=slot_1]');
    const slots = structuredClone(h.state().machine.slots);
    h.storage.failWrites = true; h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots).toEqual(slots);
    expect(h.state().inventory.items[spare.id]!.location).toBe('warehouse');
    expect(h.text('[data-testid=install-reason-slot_1]')).toContain('进度尚未保存');
  });
});
