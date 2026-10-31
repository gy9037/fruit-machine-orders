// @vitest-environment happy-dom
// #139/#141 R28 周期收购 / 低价兜售：六品质底色/名称/标签同源、选中金框不是品质、
// 额度/单价/总价/按钮来自真实试算、空态不伪造库存；低价页不继承周期收购轮次/额度文案。
import { describe, expect, it } from 'vitest';
import { historicalInitialState as createInitialState } from './helpers';
import type { GameState } from '../src/domain';
import { localDate } from '../src/app/local-date';
import { sampleConfig, SEED } from './helpers';
import { withBuybackRows } from './shop-115-helpers';
import { withItems } from './t4-helpers';
import { mountHistorical as mount, openShop } from './t6-helpers';

const config = sampleConfig();

const SIX = [
  { defId: 'phillips_screwdriver', quality: 'gray' },
  { defId: 'hex_key', quality: 'green' },
  { defId: 'digital_multimeter', quality: 'blue' },
  { defId: 'ferrule_crimper', quality: 'purple' },
  { defId: 'slotted_optical_sensor', quality: 'gold' },
  { defId: 'incremental_rotary_encoder', quality: 'red' },
] as const;

function fresh(): GameState {
  return createInitialState({ sessionId: 'r28-buyback', seed: SEED, config, createdOn: localDate() });
}

function listed(state: GameState, ids: readonly string[] = SIX.map((x) => x.defId)): GameState {
  return withBuybackRows(state, config, ids);
}

function heldState(ids: readonly string[] = SIX.map((x) => x.defId)): GameState {
  return listed(withItems(fresh(), config, ids.map((defId) => ({ defId }))), ids);
}

describe('#141 R28 周期收购', () => {
  it('六品质逐行用同一品质底色/名称/类别标签；选中另加金框与“查看中”，不是品质', async () => {
    const h = await mount({ state: heldState() });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    expect(h.text('.shop-title-live')).toBe('周期收购');
    const rows = [...h.root.querySelectorAll<HTMLElement>('.buyback-row')].slice(0, 6);
    expect(rows.map((r) => r.getAttribute('data-quality'))).toEqual(['gray', 'green', 'blue', 'purple', 'gold', 'red']);
    for (const row of rows) {
      expect(row.querySelector('.bb-name b')).not.toBeNull();
      expect(row.querySelector('.bb-kind')?.getAttribute('data-quality')).toBe(row.getAttribute('data-quality'));
    }
    // 默认选中第一行有货的灰品质；金品质行不是选中态，也没有“查看中”。
    const selected = h.root.querySelector<HTMLElement>('.buyback-row.is-selected')!;
    expect(selected.getAttribute('data-quality')).toBe('gray');
    expect(selected.querySelector('[data-testid=bb-current]')?.textContent).toBe('查看中');
    const gold = h.root.querySelector<HTMLElement>('.buyback-row[data-quality=gold]')!;
    expect(gold.classList.contains('is-selected')).toBe(false);
    expect(gold.querySelector('[data-testid=bb-current]')).toBeNull();

    // 选中红品质行：金框仍在，品质仍是红；选中态与品质分离。
    h.click('[data-testid=buyback-incremental_rotary_encoder] [data-action=shop-select]');
    const red = h.root.querySelector<HTMLElement>('.buyback-row[data-quality=red]')!;
    expect(red.classList.contains('is-selected')).toBe(true);
    expect(red.querySelector('[data-testid=bb-current]')?.textContent).toBe('查看中');
    expect(h.root.querySelector('[data-testid=shop-detail]')?.getAttribute('data-def')).toBe('incremental_rotary_encoder');
  });

  it('额度、单价与总价读真实字段：单价＝本轮报价，预计获得＝试算成交额，数量上限取持有与剩余额度较小者', async () => {
    const h = await mount({ state: heldState() });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    const row = '[data-testid=buyback-incremental_rotary_encoder]';
    h.click(`${row} [data-action=shop-select]`);
    expect(h.text(`${row} [data-testid=bb-price]`)).toBe('120');
    expect(h.text(`${row} [data-testid=bb-remaining]`)).toBe('1');
    expect(h.text(`${row} [data-testid=bb-quota]`)).toBe('1');
    expect(h.text(`${row} [data-testid=bb-held]`)).toBe('1');
    expect(h.text('[data-testid=shop-buyback-sellable]')).toBe('1');
    expect(h.text('[data-testid=shop-buyback-quote]')).toBe('120');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=shop-qty-inc]')!.disabled).toBe(true);
  });

  it('额度收满：行写“本轮额度已收满”，成交键禁用并给出真实原因，仓库件数不变', async () => {
    const state = heldState();
    state.shop = { ...state.shop!, rows: state.shop!.rows.map((r) => ({ ...r, remaining: 0 })) };
    const h = await mount({ state });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    const row = '[data-testid=buyback-phillips_screwdriver]';
    expect(h.text(`${row} [data-testid=bb-sellable]`)).toContain('本轮额度已收满');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=shop-detail-sell]')!.disabled).toBe(true);
    expect(h.text('[data-testid=shop-detail-reason]')).toContain('本轮额度已收满');
    expect(h.text('[data-testid=shop-buyback-quote]')).toBe('—');
  });

  it('空仓：清单不伪造库存，行写“暂不可售 · 未持有”，详情与成交键都说明仓库里没有', async () => {
    const empty = fresh();
    empty.inventory.items = {};
    empty.counters.item = 0;
    const h = await mount({ state: listed(empty) });
    openShop(h);
    h.click('[data-testid=shop-buyback]');
    const row = '[data-testid=buyback-phillips_screwdriver]';
    expect(h.text(`${row} [data-testid=bb-sellable]`)).toBe('暂不可售 · 未持有');
    expect(h.text(`${row} [data-testid=bb-held]`)).toBe('0');
    expect(h.text('[data-testid=shop-buyback-sellable]')).toBe('0');
    expect(h.text('[data-testid=shop-detail-reason]')).toContain('仓库里没有');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=shop-detail-sell]')!.disabled).toBe(true);
  });
});

describe('#141 R28 低价兜售', () => {
  it('标题与清单头是低价兜售，不显示周期轮次/额度文案；单价、基础价与总价读真实报价', async () => {
    const state = heldState();
    const h = await mount({ state });
    openShop(h);
    h.click('[data-testid=shop-lowprice]');
    expect(h.text('.shop-title-live')).toBe('低价兜售');
    expect(h.text('[data-testid=lowprice-round]')).toContain('按基础价60%出售');
    expect(h.text('[data-testid=lowprice-round]')).toContain('不占收购额度');
    expect(h.root.querySelector('[data-testid=buyback-round]')).toBeNull();
    const page = h.text('[data-testid=shop-lowprice-page]');
    expect(page).not.toContain('本轮还收');
    expect(page).not.toContain('第 1 轮');

    const row = '[data-testid=lowprice-incremental_rotary_encoder]';
    expect(h.text(`${row} [data-testid=lp-base]`)).toBe('120');
    expect(h.text(`${row} [data-testid=lp-price]`)).toBe('72');
    expect(h.text(`${row} [data-testid=lp-held]`)).toBe('1');
    h.click(`${row} [data-action=shop-select]`);
    expect(h.text('[data-testid=shop-lowprice-base]')).toBe('120');
    expect(h.text('[data-testid=shop-lowprice-unit]')).toBe('72');
    expect(h.text('[data-testid=shop-lowprice-quote]')).toBe('72');
  });

  it('空仓：不列出任何行，页面写仓库里没有可回收的物品，不继承收购清单', async () => {
    const empty = fresh();
    empty.inventory.items = {};
    empty.counters.item = 0;
    const h = await mount({ state: listed(empty) });
    openShop(h);
    h.click('[data-testid=shop-lowprice]');
    expect(h.root.querySelectorAll('.buyback-row')).toHaveLength(0);
    expect(h.text('[data-testid=lowprice-empty]')).toContain('仓库里没有可回收的物品');
    expect(h.root.querySelector('[data-testid=shop-detail-empty]')).not.toBeNull();
  });
});
