// @vitest-environment happy-dom
// R54 05/06/08 美术与布局合同：
// 05 行回到大图+名称+关键价格，额度/系数只留读屏；recycler 不回落扳手。
// 06 价签只留价格/件数/容量，首修锁定集中一处，购买与继续搜箱分开。
// 08 recycler 候选/预览/槽位共用同一身份与同一回退剪影。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { localDate } from '../src/app/local-date';
import type { GameState } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import { sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { withItems } from './t4-helpers';
import { mountHistorical as mount, openShop, openShopBoxes } from './t6-helpers';
import { freshV2, v2Repaired } from './first-repair-helpers';
import { knownVisualWithRecycler, recyclerFallback, recyclerVisual } from '../src/ui/recycler-art';
import { newState } from './helpers';
import { mount as mountModern } from './t6-helpers';

const config = sampleConfig();
const fresh = (): GameState => createInitialState({ sessionId: 'r54-shop-art', seed: SEED, config, createdOn: localDate() });
const recycler = { id: 'it_view_recycler', defId: 'recycler', kind: 'component' as const, quality: 'green', location: 'warehouse' as const, slot: null, source: { kind: 'tutorial' as const }, upgrade: { pathId: 'recycler', level: 1 } };

describe('R54 05 收购/低价：行层级与 recycler 身份', () => {
  it('行只显示名称/类别 + 关键价格/可售；额度与系数留在读屏，不再铺品质底色', async () => {
    const s = withBuybackRows(withItems(fresh(), config, [{ defId: 'recycler' }, { defId: 'cable_tie' }]), config, ['recycler', 'cable_tie']);
    const h = await mount({ state: s });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    const row = h.root.querySelector<HTMLElement>('[data-testid=buyback-cable_tie]')!;
    expect(row.querySelector('.bb-quota')?.classList.contains('is-sr')).toBe(true);
    expect(row.querySelector('[data-testid=bb-remaining]')).not.toBeNull();
    expect(row.querySelector('[data-testid=bb-facts]')).toBeNull();
    expect(row.querySelector('.bb-price')?.textContent).toContain('收购价');
    expect(row.querySelector('.bb-avail')?.textContent).toContain('可售');
    const css = readFileSync('src/ui/shop.css', 'utf8');
    expect(css).not.toContain('--bb-tint');
  });

  it('recycler 行/详情用分拣器净件或原生剪影，不出现扳手缩略图', async () => {
    const s = withBuybackRows(withItems(fresh(), config, [{ defId: 'recycler' }]), config, ['recycler']);
    const h = await mount({ state: s });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    h.click('[data-testid=buyback-recycler] [data-action=shop-select]');
    expect(h.root.querySelector('[data-testid=buyback-recycler] .recycler-visual')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=shop-detail] .recycler-visual')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=buyback-recycler] img.thumb')).toBeNull();
  });

  it('recycler 净件存在时用同一 alpha 外接框；缺图时原生剪影不是扳手', () => {
    const visual = recyclerVisual(recycler, 32);
    if (visual !== null) {
      expect(visual).toContain('component-recycler');
      expect(visual).toContain('recycler-visual');
      expect(visual).toContain('left:-2.938%');
    }
    const fallback = recyclerFallback(recycler, 32);
    expect(fallback).toContain('recycler-glyph');
    expect(fallback).not.toContain('icon-wrench');
    const known = knownVisualWithRecycler('recycler', 'green', 'component', 32);
    expect(known).toContain('recycler-visual');
    expect(known).not.toContain('icon-wrench');
    expect(knownVisualWithRecycler('cable_tie', 'gray', 'material', 32)).not.toContain('recycler-glyph');
  });
});

describe('R54 06 购箱：价签压缩与锁定集中', () => {
  it('价签只留价格 + 件数/容量；品质进读屏，不占第三行', async () => {
    const h = await mount({ config });
    openShopBoxes(h);
    for (const id of ['scrap', 'workshop', 'premium']) {
      const card = h.root.querySelector(`[data-testid=shop-${id}]`)!;
      expect(card.querySelector('.shop-tag-facts')).not.toBeNull();
      expect(card.querySelector('.shop-tag-qual.is-sr')).not.toBeNull();
      expect(card.querySelectorAll('.shop-tag-text > .shop-price, .shop-tag-text > .shop-tag-facts, .shop-tag-text > .shop-tag-qual')).toHaveLength(3);
    }
    expect(h.text('[data-testid=shop-scrap-size]')).toContain('最少 3 行');
    expect(h.text('[data-testid=shop-scrap]')).toContain('12');
    const css = readFileSync('src/ui/shop.css', 'utf8');
    expect(css).toContain('.shop-tag-facts');
    expect(css).toContain('.shop-tag-qual.is-sr');
  });

  it('首修锁定时只在底部状态带说一次；卡片按钮禁用但不再重复原因', async () => {
    const h = await mount({ config, state: freshV2() });
    openShopBoxes(h);
    expect(h.root.querySelectorAll('.shop-search-lock')).toHaveLength(1);
    expect(h.text('[data-testid=shop-search-status]')).toContain('先买下教学旧货箱');
    expect(h.text('[data-testid=shop-search-status]')).toContain('首次试机');
    expect(h.text('[data-testid=shop-scrap-reason]')).toBe('');
    expect(h.text('[data-testid=shop-workshop-reason]')).toBe('');
    expect(h.root.querySelectorAll('[data-testid=shop-yard] [data-action=nav][data-arg=machine]')).toHaveLength(1);
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!.disabled).toBe(true);
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!.getAttribute('aria-describedby')).toBe('shop-buy-lock');
  });

  it('教学箱已入库、首次试机前：锁定条仍可见，aria-describedby 目标存在，上一箱入口保留', async () => {
    const h = await mount({ config, state: v2Repaired() });
    openShopBoxes(h);
    const lock = h.root.querySelector<HTMLElement>('#shop-buy-lock');
    expect(lock).not.toBeNull();
    expect(lock!.textContent).toContain('教学旧货箱已入库');
    expect(lock!.textContent).toContain('首次试机');
    expect(lock!.querySelector('[data-testid=shop-lock-repair]')).not.toBeNull();
    expect(lock!.querySelector('[data-testid=shop-last-box]')).not.toBeNull();
    for (const id of ['scrap', 'workshop', 'premium']) {
      const btn = h.root.querySelector<HTMLButtonElement>(`[data-action=buy-box][data-arg=${id}]`)!;
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute('aria-describedby')).toBe('shop-buy-lock');
      expect(document.getElementById(btn.getAttribute('aria-describedby')!)).not.toBeNull();
      expect(h.text(`[data-testid=shop-${id}-reason]`)).toBe('');
    }
  });

  it('普通阶段没有锁定条，购买按钮不指向不存在的 aria-describedby', async () => {
    const h = await mount({ config, state: newState(config) });
    openShopBoxes(h);
    expect(h.root.querySelector('#shop-buy-lock')).toBeNull();
    for (const id of ['scrap', 'workshop', 'premium']) {
      const btn = h.root.querySelector<HTMLButtonElement>(`[data-action=buy-box][data-arg=${id}]`)!;
      expect(btn.disabled).toBe(false);
      expect(btn.getAttribute('aria-describedby')).toBeNull();
    }
  });

  it('修理机器/保管浮层：点空白或 Esc 收起，收起后购买按钮仍可点', async () => {
    const h = await mount({ config, state: newState(config) });
    openShopBoxes(h);
    const more = h.root.querySelector<HTMLDetailsElement>('.shop-rail-boxes .shop-more')!;
    const summary = more.querySelector<HTMLElement>('summary')!;
    expect(more.open).toBe(false);

    h.click('.shop-rail-boxes summary');
    expect(more.open).toBe(true);
    h.click('[data-testid=shop-stage]');
    expect(more.open).toBe(false);

    h.click('.shop-rail-boxes summary');
    expect(more.open).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(more.open).toBe(false);
    expect(document.activeElement).toBe(summary);

    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    const css = readFileSync('src/ui/shop.css', 'utf8');
    expect(css).toContain('.shop-rail-boxes .shop-more { position: static; }');
    expect(css).toContain('bottom: calc(100% + 278px)');
    expect(css).toContain('max-height: 400px');
  });

  it('已有搜箱：继续搜箱只在底部状态带，卡内不出现第二个入口', async () => {
    const s = withItems(fresh(), config, [], { cash: 20000 });
    const h = await mount({ state: s, config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.root.querySelectorAll('[data-testid=shop-search-status] [data-testid=shop-continue-search]')).toHaveLength(1);
    for (const id of ['scrap', 'workshop', 'premium']) {
      expect(h.text(`[data-testid=shop-${id}-reason]`)).toBe('');
      expect(h.root.querySelector(`[data-testid=shop-${id}-reason] [data-action=nav][data-arg=search]`)).toBeNull();
    }
  });
});

describe('R54 08 改装：recycler 候选/预览/槽位同一身份', () => {
  it('候选、预览与目标槽都渲染同一分拣器回退，不是扳手', async () => {
    const s = withItems(newState(config), config, [{ defId: 'recycler' }]);
    const h = await mountModern({ config, state: s });
    h.app.navigate('workshop');
    const id = Object.values(s.inventory.items).find((i) => i.defId === 'recycler' && i.location === 'warehouse')!.id;
    const cand = h.root.querySelector(`[data-action=ws-part-info][data-arg=${id}]`)!;
    expect(cand.querySelector('.recycler-visual')).not.toBeNull();
    expect(cand.querySelector('img.thumb')).toBeNull();
    h.click(`[data-action=ws-select][data-arg=${id}]`);
    h.click(`[data-action=ws-part-info][data-arg=${id}]`);
    expect(h.root.querySelector('[data-testid=ws-part-detail] .recycler-visual')).not.toBeNull();
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector('[data-testid=slot-body-slot_1] .recycler-visual')).not.toBeNull();
  });

  it('已装 recycler 的槽本体与槽卡用同一分拣器回退；可升级状态仍读真实配方', async () => {
    const s = withItems(newState(config), config, [
      { defId: 'recycler', slot: 'slot_1' },
      { defId: 'stranded_hookup_wire' }, { defId: 'stranded_hookup_wire' },
      { defId: 'heat_shrink_tube' }, { defId: 'heat_shrink_tube' },
      { defId: 'deep_groove_ball_bearing' },
    ]);
    const h = await mountModern({ config, state: s });
    h.app.navigate('workshop');
    const installed = Object.values(s.inventory.items).find((i) => i.defId === 'recycler')!;
    expect(h.root.querySelector('[data-testid=slot-body-slot_1] .recycler-visual')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=slot-slot_1] .recycler-visual')).not.toBeNull();
    expect(h.text('[data-testid=slot-slot_1]')).toContain('可升级');
    expect(h.root.querySelector(`[data-testid=ws-upgrade-${installed.id}]`)?.hasAttribute('disabled')).toBe(false);
  });
});
