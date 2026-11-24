// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mount, newState } from './t6-helpers';
import { TASKS } from '../src/domain/tasks';

const rows = '[data-testid=quick-orders-dialog] [data-testid=task-row]';
describe('#240 任务框实际文字、领取与共享开关', () => {
  it('全部经营页的原全局订单入口均为任务；三类进度和领取是真实存档值', async () => {
    const s = newState(); s.tasks.guide = true;
    const h = await mount({ state: s });
    for (const page of ['scene', 'machine', 'orders', 'inventory', 'shop', 'search', 'workshop'] as const) {
      h.app.navigate(page);
      const button = h.root.querySelector('[data-testid=quick-order-overlay]')!;
      expect(button.textContent).toBe('任务');
      expect(button.getAttribute('aria-label')).toContain('任务');
    }
    h.click('[data-testid=quick-order-overlay]');
    expect(h.text('[data-testid=quick-orders-dialog] h2')).toBe('任务');
    expect(h.root.querySelectorAll(rows)).toHaveLength(5);
    const guide = h.root.querySelector(`${rows}[data-task=beginner-guide]`)!;
    expect(guide.textContent).toContain('可领取');
    const before = h.state().wallet.cash;
    h.click(`${rows}[data-task=beginner-guide] button`);
    expect(h.state().wallet.cash).toBe(before + 500);
    expect(h.state().ledger.at(-1)).toMatchObject({ reason: 'task_reward', delta: 500 });
    expect(h.text(`${rows}[data-task=beginner-guide]`)).toContain('已领取');
    expect(h.root.querySelector(`${rows}[data-task=beginner-guide] button`)).toBeNull();
    expect(h.state().wallet.cash).toBe(before + 500);
    for (const category of ['daily', 'lifetime'] as const) {
      h.click(`[data-action=task-tab][data-arg=${category}]`);
      expect(h.root.querySelectorAll(rows)).toHaveLength(TASKS.filter(t => t.category === category).length);
      expect(h.text('[data-testid=task-list]')).toContain('0 / ');
      expect(h.text('[data-testid=task-list]')).toContain('还差');
      expect(h.text('[data-testid=task-list]')).not.toContain('未完成');
    }
    h.click('[data-testid=quick-orders-close]');
    expect(h.root.querySelector('[data-testid=task-phone]')).toBeNull();
    h.click('[data-testid=quick-order-overlay]');
    h.click('[data-action=task-tab][data-arg=beginner]');
    expect(h.text(`${rows}[data-task=beginner-guide]`)).toContain('已领取');
  });
  it('键盘切换分类并保留焦点；Escape返回原入口；不出现内部ID文字或可访问标签', async () => {
    const h = await mount({ state: newState() });
    h.click('[data-testid=quick-order-overlay]');
    const tab = h.root.querySelector<HTMLElement>('[data-action=task-tab][data-arg=beginner]')!;
    tab.focus(); tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(h.app.ui.taskTab).toBe('daily');
    expect(document.activeElement?.getAttribute('data-arg')).toBe('daily');
    const modal = h.root.querySelector('[data-testid=quick-orders-dialog]')!;
    const texts = [modal.textContent, ...[...modal.querySelectorAll('*')].flatMap(e => ['title', 'aria-label', 'alt'].map(a => e.getAttribute(a)))].join(' ');
    expect(texts).not.toMatch(/\b(?:it|ord|cu|bx|vs)_\d+\b|daily-spins|beginner-guide/);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.activeElement?.getAttribute('data-testid')).toBe('quick-order-overlay');
  });
  it('键盘领取后焦点落到下一可领取项；没有下一项时落到可滚动任务列表', async () => {
    const s = newState(); s.tasks.guide = true; s.tasks.lifetime.fruitSpins = 10;
    const h = await mount({ state: s }); h.click('[data-testid=quick-order-overlay]');
    const first = h.root.querySelector<HTMLElement>('[data-task=beginner-guide] button')!;
    first.focus(); first.click();
    expect(document.activeElement?.getAttribute('data-arg')).toBe('beginner-fruit-spins');
    h.click('[data-task=beginner-fruit-spins] button');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('task-list');
    expect(document.activeElement?.getAttribute('tabindex')).toBe('0');
  });
  it('日常回拨说明玩家可见并拒绝领奖，刷新后仍已领', async () => {
    const s = newState(); s.tasks.daily.day = '2026-11-07'; s.tasks.daily.counters.spins = 30;
    const h = await mount({ state: s, today: () => '2026-11-06' });
    h.click('[data-testid=quick-order-overlay]'); h.click('[data-action=task-tab][data-arg=daily]');
    expect(h.text('[data-testid=task-help]')).toContain('日期已回拨');
    expect(h.root.querySelector('[data-task=daily-spins-10] button')).toBeNull();
    expect(h.text('[data-task=daily-spins-10]')).toContain('日期');
    h.app.dispose(); h.game.close();
    const normal = newState(); normal.tasks.daily.day = '2026-11-06'; normal.tasks.daily.counters.spins = 10;
    const a = await mount({ state: normal, today: () => '2026-11-06' });
    a.click('[data-testid=quick-order-overlay]'); a.click('[data-action=task-tab][data-arg=daily]');
    a.click('[data-task=daily-spins-10] button');
    a.app.dispose(); a.game.close();
    const b = await mount({ storage: a.storage, today: () => '2026-11-06' });
    b.click('[data-testid=quick-order-overlay]'); b.click('[data-action=task-tab][data-arg=daily]');
    expect(b.text('[data-task=daily-spins-10]')).toContain('已领取');
  });
});
