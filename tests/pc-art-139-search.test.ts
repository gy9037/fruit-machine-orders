// @vitest-environment happy-dom
// #139 Page2 · 搜箱 L05 构图契约：固定 1586×992 舞台、真实格位、长箱内部滚动、完成态清单与空态。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { SEARCH_CELL_H, SEARCH_CELL_W, SEARCH_LAYOUT, SEARCH_SIZE } from '../src/ui/search-art';
import { sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { mountHistorical as mount, openShopBoxes } from './t6-helpers';

describe('#139 搜箱 L05 舞台', () => {
  it('活动态：一页 1586×992 舞台，真实 cells 进 717×643 视窗，右信息面与三枚按键在原坐标', async () => {
    const config = fixedBox(sampleConfig(), 'workshop', { count: 3, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=workshop]');
    h.click('[data-testid=dialog-confirm]');

    expect(h.root.querySelector('.search-stage')).not.toBeNull();
    expect(h.root.querySelector('.page-head')).toBeNull();
    expect(h.root.querySelector('[data-testid=physical-box]')).not.toBeNull();
    expect(h.root.querySelector('.search-side')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=back-shop]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=search-leave]')).not.toBeNull();
    const board = h.root.querySelector<HTMLElement>('.box-board')!;
    expect(board.style.getPropertyValue('--box-cols')).toBe('4');
    expect(board.style.getPropertyValue('--box-rows')).toBe(String(h.state().boxes!.layout.h));
    expect(h.root.querySelectorAll('.box-grid-cell')).toHaveLength(h.state().boxes!.layout.w * h.state().boxes!.layout.h);
    // 当前件只有一个固定弧长圈；正文不写倒计时/百分比。
    expect(h.text('[data-testid=search-status]')).not.toMatch(/%|秒/);
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(0);
    h.advance(h.config.boxes.openMs + 250);
    expect(h.root.querySelectorAll('.search-lens')).toHaveLength(1);
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    expect(css).toContain('animation: search-scan 1.6s ease-in-out infinite');
    expect(css).toContain('.reduce-motion .search-lens');
  });

  it('右信息面说明区可交互：只读侧栏回启 notes 的 pointer-events，details 元素在位', async () => {
    const config = fixedBox(sampleConfig(), 'workshop', { count: 2, quality: 'green' });
    const h = await mount({ config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=workshop]');
    h.click('[data-testid=dialog-confirm]');
    const notes = h.root.querySelector<HTMLElement>('.search-side-notes')!;
    expect(notes).not.toBeNull();
    expect(notes.querySelector('details.search-notes > summary')).not.toBeNull();
    // .search-side 整体只读穿透，但 notes 与动作区必须回启；说明可滚动、可展开。
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    const notesRule = /\.search-side-notes \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(notesRule).toContain('pointer-events: auto');
    expect(notesRule).toContain('overflow: auto');
    const sideRule = /\.search-side \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(sideRule).toContain('pointer-events: none');
    h.click('.search-side-notes summary');
    expect(h.root.querySelector('.search-side-notes details')?.hasAttribute('open')).toBe(true);
  });

  it('长箱：4 列按 layout.h，超过 4 行只让格盘视窗内部滚动，箱壳不拉长', async () => {
    const config = fixedBox(sampleConfig(), 'premium', { count: 4, quality: 'green' });
    const h = await mount({ config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=premium]');
    h.click('[data-testid=dialog-confirm]');
    const box = h.state().boxes!;
    expect(box.layout.w).toBe(4);
    expect(box.layout.h).toBeGreaterThanOrEqual(5);
    expect(h.root.querySelector('.search-board.is-tall')).not.toBeNull();
    const board = h.root.querySelector<HTMLElement>('.box-board')!;
    expect(board.style.getPropertyValue('--box-rows')).toBe(String(box.layout.h));
    const boardH = Number.parseFloat(board.style.getPropertyValue('--board-h'));
    expect(boardH).toBeGreaterThan(SEARCH_LAYOUT.grid[3]);
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    expect(css).toContain('.search-board-scroll');
    expect(css).toContain('overflow-y: auto');
    expect(h.text('[data-testid=search-size]')).toContain(`${box.layout.h} 行`);
    expect(h.text('[data-testid=search-size]')).toContain('格盘内滚动');
  });

  it('完成态：同一空箱壳 + 中央清单；没有格位快照就不重建原格位，也不新增领取', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    h.advance(config.boxes.openMs + 30000);
    expect(h.state().boxes).toBeNull();
    const done = h.root.querySelector('[data-testid=box-done]')!;
    expect(done).not.toBeNull();
    expect(h.root.querySelector('.search-stage')).not.toBeNull();
    expect(h.root.querySelector('.search-board-done')).not.toBeNull();
    // 不凭 itemIds 反推格位：完成态没有 .box-item / 网格。
    expect(h.root.querySelectorAll('.box-item')).toHaveLength(0);
    expect(h.root.querySelector('.box-board')).toBeNull();
    expect(h.root.querySelectorAll('.done-list li')).toHaveLength(2);
    expect(h.text('[data-testid=box-done]')).toContain('2 件已揭晓 · 已入库');
    expect(h.text('[data-testid=box-done]')).toContain('不重建原箱位置');
    // 去库存/改装/收购/再买是真实动作；没有领取按钮。
    expect(h.root.querySelector('[data-action=nav][data-arg=inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-action=nav][data-arg=workshop]')).not.toBeNull();
    expect(h.root.querySelector('[data-action=go-buyback]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=search-buy-again]')).not.toBeNull();
    expect(h.text('.search-side-actions')).not.toContain('领取');
  });

  it('无任务：同一舞台与空箱壳，空格盘 + 空态说明，不冒称上一箱仍在', async () => {
    const h = await mount({ config: sampleConfig() });
    h.app.navigate('search');
    expect(h.root.querySelector('.search-board-empty')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=box-done]')).toBeNull();
    expect(h.root.querySelectorAll('.box-item')).toHaveLength(0);
    expect(h.text('.search-side')).toContain('搜箱任务空闲');
    expect(h.root.querySelector('[data-testid=search-go-shop]')).not.toBeNull();
  });

  it('坐标事实源与舞台缩放：箱壳/格盘/信息面/按键与 4×4 基准格', () => {
    expect(SEARCH_SIZE).toEqual([1586, 992]);
    expect(SEARCH_LAYOUT.shell).toEqual([250, 0, 938, 984]);
    expect(SEARCH_LAYOUT.grid).toEqual([361, 212, 717, 643]);
    expect(SEARCH_LAYOUT.back).toEqual([1232, 24, 173, 65]);
    expect(SEARCH_LAYOUT.close).toEqual([1502, 23, 63, 65]);
    expect(SEARCH_LAYOUT.leave).toEqual([1250, 761, 309, 65]);
    expect(SEARCH_CELL_W).toBeCloseTo(179.25, 5);
    expect(SEARCH_CELL_H).toBeCloseTo(160.75, 5);
    const css = readFileSync('src/ui/workshop.css', 'utf8');
    expect(css).toContain('.drawer.drawer-search');
    expect(css).toContain('width: 1586px; height: 992px');
    expect(css).toContain('scale(var(--search-scale, 1))');
    const app = readFileSync('src/ui/app.ts', 'utf8');
    expect(app).toContain("setProperty('--search-scale'");
    expect(app).toContain("drawer-search");
  });
});
