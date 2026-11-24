// @vitest-environment happy-dom
// #139/#141 R24：搜箱按 R18 07 行与 R14 放大镜重做。锁定画外上下栏、0/n 与揭晓留格、
// R14 小范围锚定格心循环、暂停冻结/恢复、减少动态静止、离页不遗留；不改搜箱时长与结算。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { SEARCH_DESK_ID, SEARCH_LAYOUT, searchDesk } from '../src/ui/search-art';
import { sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { mountHistorical as mount, openShopBoxes, setHidden } from './t6-helpers';

const boxConfig = (type: 'workshop' | 'scrap' = 'workshop', count = 3) => fixedBox(sampleConfig(), type, { count, quality: 'green', componentBp: 10000 });

async function openSearch(type: 'workshop' | 'scrap' = 'workshop', count = 3) {
  const h = await mount({ config: boxConfig(type, count) });
  openShopBoxes(h);
  h.click(`[data-action=buy-box][data-arg=${type}]`);
  h.click('[data-testid=dialog-confirm]');
  h.click('[data-testid=shop-continue-search]');
  return h;
}

describe('#141 R24 搜箱画外栏与放大镜', () => {
  it('#185 买箱后立即进入搜索反馈，后台暂停及逐件揭晓仍按锁定计时', async () => {
    const h = await openSearch('scrap', 2);
    const box = h.state().boxes!;
    const first = box.entries[0]!;
    expect(box.status).toBe('opening');
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(h.root.querySelector('[data-testid=box-entry-0] .search-lens')).not.toBeNull();
    expect(h.root.querySelectorAll('.box-item.revealed')).toHaveLength(0);
    setHidden(true);
    const hiddenMs = h.config.boxes.openMs + first.revealMs + 1000;
    // advance() 固定传 visible=true；隐藏场景使用实际 frame 的 false 参数。
    h.game.frame(0, false);
    h.tick(hiddenMs);
    h.game.frame(hiddenMs, false);
    expect(h.state().boxes!.status).toBe('opening');
    expect(h.state().boxes!.revealIndex).toBe(0);
    setHidden(false);
    h.advance(h.config.boxes.openMs + first.revealMs - 1);
    expect(h.state().boxes!.revealIndex).toBe(0);
    h.advance(1);
    expect(h.state().boxes!.revealIndex).toBe(1);
    expect(h.root.querySelector('[data-testid=box-entry-1] .search-lens')).not.toBeNull();
  });

  it('固定 1586×992 舞台 + 上下 56px 画外栏；返回/页面名/钱包/关闭固定顶栏', async () => {
    const h = await openSearch();
    expect(h.root.querySelector('.search-stage')).not.toBeNull();
    expect(h.root.querySelector('.search-stage-wrap')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=search-chrome-top]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=search-chrome-bottom]')).not.toBeNull();
    expect(h.text('[data-testid=back-shop]')).toBe('返回杂货铺');
    expect(h.root.querySelector('[data-testid=search-wallet]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=search-close]')).not.toBeNull();
    expect(h.text('.search-chrome-title')).toBe('搜箱');
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    expect(css).toContain('grid-template-rows: 56px minmax(0, 1fr) 56px');
    const app = readFileSync('src/ui/app.ts', 'utf8');
    expect(app).toContain('vh - 112');
    expect(app).toContain('is-page-hidden');
  });

  it('0/n：立即有搜寻反馈，未知格不回显名称/品质/❓/物品图', async () => {
    const h = await openSearch();
    const box = h.state().boxes!;
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(h.root.querySelectorAll('.box-item.masked')).toHaveLength(box.entries.length);
    for (const [i, entry] of box.entries.entries()) {
      const el = h.root.querySelector<HTMLElement>(`[data-testid=box-entry-${i}]`)!;
      const item = h.state().inventory.items[entry.itemId]!;
      expect(el.outerHTML).not.toContain(item.defId);
      expect(el.outerHTML).not.toContain(item.quality);
      expect(el.outerHTML).not.toContain(item.id);
      expect(el.textContent?.trim()).toBe('');
      expect(el.getAttribute('aria-label')).toContain('未揭晓');
      expect(el.getAttribute('aria-label')).toContain(`${entry.cells.w}×${entry.cells.h} 格`);
      expect(el.style.gridColumn).toBe(`${entry.cells.x + 1} / span ${entry.cells.w}`);
      expect(el.style.gridRow).toBe(`${entry.cells.y + 1} / span ${entry.cells.h}`);
    }
    expect(h.root.querySelector('.search-stage')?.getAttribute('data-search-state')).toBe('active');
    expect(h.root.textContent).not.toContain('搜索进度');
    expect(h.text('[data-testid=search-status]')).not.toMatch(/%|秒/);
  });

  it('R59 扫描：放大镜锚当前格中心，1300ms 半径7px平移、手柄不自转；暂停冻结', async () => {
    const h = await openSearch();
    h.advance(h.config.boxes.openMs + 250);
    const current = h.root.querySelector('[data-testid=box-entry-0]')!;
    expect(current.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(current.querySelector('.search-lens svg')).not.toBeNull();
    expect(current.querySelector('.search-lens-orbit')).toBeNull();
    expect(current.classList.contains('masked')).toBe(true);
    expect(current.classList.contains('searching')).toBe(true);
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    for (const token of [
      'animation: search-lens-r14 1300ms linear infinite',
      '@keyframes search-lens-r14',
      'translate(0, -7px)',
      'rotate(0deg) translateY(-7px) rotate(0deg)',
      'rotate(360deg) translateY(-7px) rotate(-360deg)',
      '.is-page-hidden .search-lens { animation-play-state: paused; }',
      '.reduce-motion .search-lens { animation: none; transform: translate(0, -7px); }',
    ]) expect(css).toContain(token);
    setHidden(true);
    expect(h.root.querySelector('.app')?.classList.contains('is-page-hidden')).toBe(true);
    setHidden(false);
    expect(h.root.querySelector('.app')?.classList.contains('is-page-hidden')).toBe(false);
  });

  it('揭晓留格：已揭晓格保留原 cells，放大镜移到下一件；整箱完成后停止', async () => {
    const h = await openSearch('scrap', 2);
    const box = h.state().boxes!;
    const first = box.entries[0]!;
    h.advance(h.config.boxes.openMs + first.revealMs + 50);
    const cell = h.root.querySelector<HTMLElement>('[data-testid=box-entry-0]')!;
    expect(cell.classList.contains('revealed')).toBe(true);
    expect(cell.style.gridColumn).toBe(`${first.cells.x + 1} / span ${first.cells.w}`);
    expect(cell.style.gridRow).toBe(`${first.cells.y + 1} / span ${first.cells.h}`);
    expect(cell.querySelectorAll('.search-lens')).toHaveLength(0);
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    expect(h.text('[data-testid=search-status]')).toContain('第 2 件');
    h.advance(30000);
    expect(h.state().boxes).toBeNull();
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(0);
    expect(h.root.querySelector('.search-stage')?.getAttribute('data-search-state')).toBe('done');
    expect(h.text('[data-testid=box-done]')).toContain('已入库');
  });

  it('离页不遗留放大镜；右栏在箱口之外', async () => {
    const h = await openSearch();
    h.advance(h.config.boxes.openMs + 250);
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    h.click('[data-testid=search-leave]');
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(0);
    expect(h.root.querySelector('.search-stage')).toBeNull();
    expect(SEARCH_LAYOUT.side[0]).toBeGreaterThan(SEARCH_LAYOUT.grid[0] + SEARCH_LAYOUT.grid[2]);
    expect(SEARCH_LAYOUT.leave[1] + SEARCH_LAYOUT.leave[3]).toBeLessThan(SEARCH_LAYOUT.side[3]);
  });
  it('R54：R24 整张搜箱舞台优先，格盘落在箱内衬布；完成态四动作收成 2×2', async () => {
    expect(SEARCH_DESK_ID).toBe('R23-SEARCH-DESK');
    // 公开构建不带 R24 私有净件：必须显式走旧箱壳回退，不伪造整页效果图。
    const desk = searchDesk();
    expect(desk.usesStage).toBe(false);
    expect(desk.html).not.toContain(SEARCH_DESK_ID);
    // 格盘右下角不越过 R24 衬布实测 x1077 / y839。
    expect(SEARCH_LAYOUT.grid[0] + SEARCH_LAYOUT.grid[2]).toBeLessThanOrEqual(1077);
    expect(SEARCH_LAYOUT.grid[1] + SEARCH_LAYOUT.grid[3]).toBeLessThanOrEqual(839);
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    for (const token of [
      '.search-desk-stage',
      '.search-stage.is-r24-desk',
      '.search-side-actions.is-done-grid',
      'grid-template-columns: repeat(2, minmax(0, 1fr))',
    ]) expect(css).toContain(token);

    const h = await openSearch('scrap', 2);
    h.advance(30000);
    const actions = h.root.querySelector('.search-side-actions.is-done-grid')!;
    expect(actions).not.toBeNull();
    expect(actions.querySelectorAll('button')).toHaveLength(4);
    expect(actions.querySelectorAll('button.primary')).toHaveLength(1);
    expect(h.root.querySelectorAll('.search-side-actions.is-done-grid .search-act')).toHaveLength(4);
  });

});
