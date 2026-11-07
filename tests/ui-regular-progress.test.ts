// @vitest-environment happy-dom
// #92 手机熟客只读进度：群聊／客户页与逐人标签同源、成员数与熟客数分开、零态 0/5、
// flag 关闭／state=null 沿现有空态、浏览不写存储、导入替换只读新档。夹具为合法合成测试状态。

import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/domain';
import type { Ctx } from '../src/ui/ctx';
import { renderPhone } from '../src/ui/views/phone';
import { cid, regularConfig, world } from './regular-progress-helpers';
import type { Spec } from './regular-progress-helpers';
import { key, mount } from './t6-helpers';
import type { Harness } from './t6-helpers';

const CHAT = '[data-testid=phone-regular-progress-chat]';
const CUSTOMERS = '[data-testid=phone-regular-progress-customers]';

async function phone(specs: Spec[], customerFlow = true): Promise<Harness> {
  const config = regularConfig(customerFlow);
  const h = await mount({ config, state: world(specs, config) });
  h.click('[data-testid=scene-order-note]');
  return h;
}

const tab = (h: Harness, id: string): void => h.click(`#phone-tab-${id}`);

/** 页面上所有“熟客”逐人标识：群成员小签与客户卡状态。 */
function marks(h: Harness): { chips: number; cards: string[] } {
  tab(h, 'chat');
  const chips = h.root.querySelectorAll('[data-testid=phone-chat-members] .phone-member small').length;
  tab(h, 'customers');
  const cards = [...h.root.querySelectorAll<HTMLElement>('.phone-customer')]
    .filter((card) => card.querySelector('header p')?.textContent?.startsWith('熟客'))
    .map((card) => card.dataset.testid!.replace('phone-customer-', ''));
  return { chips, cards };
}

describe('#92 手机熟客进度：零态与空态', () => {
  it('客户流程开启、无客户：群聊与客户页都给出 0/5', async () => {
    const h = await phone([]);
    tab(h, 'chat');
    expect(h.text(CHAT)).toBe('熟客 0/5 · 还差 5 位');
    expect(h.text('[data-testid=phone-chat]')).toContain('0 位成员');
    expect(h.text('[data-testid=phone-chat]')).toContain('群里还没有客户');
    tab(h, 'customers');
    expect(h.text(CUSTOMERS)).toBe('熟客 0/5 · 还差 5 位');
    expect(h.root.querySelector('[data-testid=phone-customers-empty]')).not.toBeNull();
  });

  it('flag 关闭：沿现有空态，不显示进度，也不泄漏旧档人数', async () => {
    const h = await phone([{ joined: true, delivered: 2 }, { joined: true, delivered: 1 }], false);
    for (const id of ['chat', 'customers']) {
      tab(h, id);
      expect(h.root.querySelector(CHAT)).toBeNull();
      expect(h.root.querySelector(CUSTOMERS)).toBeNull();
    }
    const shell = h.text('[data-testid=phone-shell]');
    expect(shell).not.toMatch(/熟客|老陈|小满/);
    expect(h.text('[data-testid=phone-customers]')).toContain('0 位');
  });

  it('state=null：只显示“进度未加载”', () => {
    const html = renderPhone({ state: null } as unknown as Ctx);
    expect(html).toBe('<p class="empty">进度未加载</p>');
  });
});

describe('#92 手机熟客进度：同源与人数', () => {
  it('仅相识／仅入群不计；成员数与熟客数分开；逐人标签与进度同源', async () => {
    const h = await phone([{ joined: false }, { joined: true }, { joined: true, delivered: 3 }, { joined: true, delivered: 1 }]);
    tab(h, 'chat');
    const chat = h.text('[data-testid=phone-chat]');
    expect(chat).toContain('3 位成员');
    expect(h.text(CHAT)).toBe('熟客 2/5 · 还差 3 位');
    tab(h, 'customers');
    expect(h.text('[data-testid=phone-customers] .phone-section-head')).toContain('4 位 · 3 已入群');
    expect(h.text(CUSTOMERS)).toBe('熟客 2/5 · 还差 3 位');
    expect(h.text(`[data-testid=phone-customer-${cid(1)}] header p`)).toBe('仅相识');
    expect(h.text(`[data-testid=phone-customer-${cid(2)}] header p`)).toBe('已入群');
    expect(h.text(`[data-testid=phone-customer-${cid(3)}]`)).toContain('3 单 · 已是回头客');
    expect(marks(h)).toEqual({ chips: 2, cards: [cid(3), cid(4)].sort((a, b) => a.localeCompare(b)) });
  });

  it('同名不同 ID 分别计', async () => {
    const h = await phone([
      { joined: true, delivered: 1, candidate: null },
      { joined: true, delivered: 2, candidate: null },
    ]);
    tab(h, 'customers');
    expect(h.root.querySelectorAll('.phone-customer')).toHaveLength(2);
    expect(h.text(CUSTOMERS)).toBe('熟客 2/5 · 还差 3 位');
  });

  it.each([
    [4, '熟客 4/5 · 还差 1 位'],
    [5, '熟客 5/5 · 熟客目标已达成'],
    [6, '熟客 6 位 · 目标 5 位 · 熟客目标已达成'],
  ])('%i 位熟客＋2 位未履约成员的长列表', async (n, text) => {
    const specs: Spec[] = [...Array.from({ length: n }, () => ({ joined: true, delivered: 1 })), { joined: true }, { joined: true }];
    const h = await phone(specs);
    tab(h, 'chat');
    expect(h.text(CHAT)).toBe(text);
    expect(h.text('[data-testid=phone-chat]')).toContain(`${n + 2} 位成员`);
    tab(h, 'customers');
    expect(h.text(CUSTOMERS)).toBe(text);
    expect(marks(h).chips).toBe(n);
    expect(marks(h).cards).toHaveLength(n);
    expect(h.text('[data-testid=phone-shell]')).not.toMatch(/阶段已完成|第一阶段/);
  });
});

describe('#92 手机熟客进度：只读与无障碍', () => {
  it('进度行不是可操作目标，也不是实时播报', async () => {
    const h = await phone([{ joined: true, delivered: 1 }]);
    for (const [id, sel] of [['chat', CHAT], ['customers', CUSTOMERS]] as const) {
      tab(h, id);
      const el = h.root.querySelector<HTMLElement>(sel)!;
      expect(el.tagName).toBe('P');
      expect(el.hasAttribute('tabindex')).toBe(false);
      expect(el.hasAttribute('aria-live')).toBe(false);
      expect(el.hasAttribute('role')).toBe(false);
      expect(el.querySelector('button, a, [tabindex]')).toBeNull();
    }
  });

  it('打开手机、点击／方向键切页、Esc 返回：存储零写入，状态不变', async () => {
    const h = await phone([{ joined: true, delivered: 1 }, { joined: true }]);
    const before: GameState = structuredClone(h.state());
    const writes = h.storage.writes;
    for (const id of ['chat', 'customers', 'prices', 'orders', 'customers']) tab(h, id);
    const current = h.root.querySelector<HTMLElement>('#phone-tab-customers')!;
    current.focus();
    current.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(h.app.ui.phoneTab).toBe('orders');
    h.root.querySelector<HTMLElement>('#phone-tab-orders')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(h.app.ui.phoneTab).toBe('chat');
    expect(document.activeElement).toBe(h.root.querySelector('#phone-tab-chat'));
    expect(h.root.querySelector('#phone-tab-chat')?.getAttribute('aria-selected')).toBe('true');
    expect(h.text(CHAT)).toBe('熟客 1/5 · 还差 4 位');
    key({ key: 'Escape' });
    expect(h.app.ui.page).toBe('scene');
    expect(h.storage.writes).toBe(writes);
    expect(h.state()).toEqual(before);
  });

  it('导入替换只读新档：不与导入前进度相加', async () => {
    const config = regularConfig();
    const six = await mount({ config, state: world(Array.from({ length: 6 }, () => ({ joined: true, delivered: 1 })), config, 'six') });
    const exportedSix = six.game.exportSave()!;
    const h = await mount({ config, state: world([{ joined: true, delivered: 1 }, { joined: true }], config, 'one') });
    h.click('[data-testid=scene-order-note]');
    tab(h, 'customers');
    expect(h.text(CUSTOMERS)).toBe('熟客 1/5 · 还差 4 位');
    key({ key: 'Escape' });

    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-testid=import-open]');
    h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = exportedSix;
    h.click('[data-testid=import-check]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().sessionId).toBe('six');
    key({ key: 'Escape' });

    h.click('[data-testid=scene-order-note]');
    tab(h, 'customers');
    expect(h.text(CUSTOMERS)).toBe('熟客 6 位 · 目标 5 位 · 熟客目标已达成');
    tab(h, 'chat');
    expect(h.text('[data-testid=phone-chat]')).toContain('6 位成员');
  });
});
