// @vitest-environment happy-dom
// #141 R22：库存按 R18 03 页四果/空库存/禁用/无搜箱空槽的回归锁定；不写规则或示例数值。
import { describe, expect, it } from 'vitest';
import { newState } from './helpers';
import { mount } from './t6-helpers';

describe('#141 R22 库存页四果与空态', () => {
  it('只显示主四果、数量真实；无搜箱任务时不渲染可点空槽', async () => {
    const base = newState();
    const h = await mount({
      state: {
        ...base,
        inventory: {
          ...base.inventory,
          fruits: { ...base.inventory.fruits, apple: 3, orange: 2, papaya: 1, watermelon: 4 },
        },
      },
    });
    h.click('[data-testid=hs-warehouse]');
    expect(h.root.querySelectorAll('.inv-card.fruit-crate')).toHaveLength(4);
    expect(h.text('[data-testid=inv-fruit-apple]')).toContain('3');
    expect(h.text('[data-testid=inv-fruit-watermelon]')).toContain('4');
    expect(h.root.querySelector('[data-testid=inventory-search]')).toBeNull();
    h.click('[data-action=inv-select][data-arg=papaya]');
    expect(h.text('[data-testid=inventory-detail]')).toContain('木瓜');
    expect(h.root.querySelector('[data-testid=inv-qty]')?.textContent?.trim()).toBe('1');
  });

  it('空库存数量为 0、散卖与尾数禁用，并给出真实原因', async () => {
    const h = await mount({ state: newState() });
    h.click('[data-testid=hs-warehouse]');
    expect(h.root.querySelector('[data-testid=inv-qty]')?.textContent?.trim()).toBe('0');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=sell-fruit]')?.disabled).toBe(true);
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=sell-remainder]')?.disabled).toBe(true);
    expect(h.text('[data-testid=inv-sold]')).toContain('暂无库存');
  });
});
