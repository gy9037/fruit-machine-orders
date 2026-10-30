// @vitest-environment happy-dom
// R4 验收：箱子商店/搜箱/改装以木箱与修水果机呈现；安装组件后水果机灯光/柜体状态变化；
// 既有购买、搜箱、安装行为仍走原命令与页面。
import { describe, expect, it } from 'vitest';
import { newState, sampleConfig } from './helpers';
import { fixedBox, withItems } from './t4-helpers';
import { mountHistorical as mount, openMachine, openShopBoxes } from './t6-helpers';

describe('R4 箱子、搜箱与改装场景化（临时资源）', () => {
  it('杂货铺以木箱货架呈现，购买后进入搜箱工作台', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    expect(h.root.querySelector('[data-testid=shop-yard]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=shop-yard] .shop-card').length).toBeGreaterThan(0);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    expect(h.root.querySelector('[data-testid=page-search]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=search-bench]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=box-board] .box-item')).toHaveLength(2);
  });

  it('改装页以修水果机呈现；安装组件后场景与水果机柜体出现调校灯光', async () => {
    const config = sampleConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency' }]);
    const h = await mount({ config, state: seeded });
    expect(h.root.querySelector('.sc-machine.is-tuned')).toBeNull();
    h.click('[data-action=nav][data-arg=workshop]');
    expect(h.root.querySelector('[data-testid=workshop-bench]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=workshop-bench] .slot-card')).toHaveLength(3);
    const itemId = Object.values(h.state().inventory.items).find((it) => it.defId === 'efficiency')!.id;
    h.click(`[data-action=ws-select][data-arg=${itemId}]`);
    h.click('[data-action=ws-install][data-arg=slot_1]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots.slot_1).toBe(itemId);
    h.click('[data-testid=drawer-close]');
    expect(h.root.querySelector('.sc-machine.is-tuned')).not.toBeNull();
    expect(h.root.querySelector('.sc-tuned-led')).not.toBeNull();
    openMachine(h);
    expect(h.root.querySelector('.mc-cabinet.is-tuned')).not.toBeNull();
    expect(h.root.querySelector('.mc-tuned-led')).not.toBeNull();
  });
});
