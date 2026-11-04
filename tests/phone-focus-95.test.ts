// @vitest-environment happy-dom
// #95：焦点陷阱只循环可见控件。宽屏 phone.css 把库存展开按钮设为 display:none，旧实现仍把它当末项，
// 真实 Tab 会漏到 BODY。这里注入与 phone.css 同规则的样式（DOM 模拟，无布局），验证首尾闭环；
// 另验 Chrome 可键盘聚焦的滚动容器（不在列表内）按文档顺序移到相邻项。
// 真实浏览器的宽度切换与键盘移动另见 .local/phone-focus-qa 的浏览器证据。
import { describe, expect, it } from 'vitest';
import { newState, sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { key, mount } from './t6-helpers';
import type { Harness } from './t6-helpers';

const WIDE_RULE = '.phone-stock-toggle { display: none; } .drawer-phone .drawer-bar { display: none; }';

function injectWide(): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = WIDE_RULE;
  document.head.append(style);
  return style;
}

/** 当前抽屉内的可聚焦控件（与 FOCUSABLE 同选择器的子集：本页面只有按钮）。 */
const buttons = (h: Harness): HTMLElement[] =>
  [...h.root.querySelectorAll<HTMLElement>('[data-region=quicknav] button:not([disabled]), .drawer button:not([disabled])')].filter((el) => el.closest('[hidden]') === null && el.tabIndex >= 0);

const toggle = (h: Harness): HTMLElement => h.root.querySelector<HTMLElement>('[data-action=phone-stock]')!;

describe('#95 焦点陷阱跳过 CSS 隐藏控件', () => {
  it('宽屏群聊页：末项 Tab 回到首项，首项 Shift+Tab 到最后可见项，不落隐藏库存按钮', async () => {
    const style = injectWide();
    try {
      const h = await mount();
      h.click('[data-testid=scene-order-note]');
      h.click('#phone-tab-chat');
      const chat = h.root.querySelector<HTMLElement>('#phone-tab-chat')!;
      expect(document.activeElement).toBe(chat);
      expect(toggle(h).checkVisibility()).toBe(false);
      const visible = buttons(h).filter((el) => el.checkVisibility());
      const navLast = buttons(h).filter(el => el.checkVisibility()).at(-1)!;
      const first = h.root.querySelector<HTMLElement>('[data-testid=global-back]')!;
      // R54：底栏四入口在舞台之后，库存 nav 成为新的最后可见项；页签不再是末项。
      expect(visible.at(-1)).toBe(navLast);

      // 最后可见项 Tab 必须被陷阱接管回首项，而不是交给浏览器漏出抽屉。
      navLast.focus();
      key({ key: 'Tab' });
      expect(document.activeElement).toBe(first);
      key({ key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(navLast);

      // 焦点在列表外（如标题 tabindex=-1）时反向进入也只落可见末项。
      h.root.querySelector<HTMLElement>('.drawer h1')!.focus();
      key({ key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(navLast);
      expect(document.activeElement).not.toBe(toggle(h));
    } finally {
      style.remove();
    }
  });

  it('接待赠尝页水果全禁用：焦点在滚动栅格上时 Tab/Shift+Tab 移到相邻项，不跳项也不来回', async () => {
    // 固定测试档：首访 1s 后到店、库存为 0，赠尝按钮全部禁用；Chrome 此时让栅格本身可 Tab 聚焦（真实浏览器另验）。
    const config = sampleConfig();
    config.customers.firstVisitMs = { min: 1000, max: 1000 };
    const d = driver(config, newState(config));
    d.ok({ type: 'StartCustomerFlow' }); d.advance(1000);
    const h = await mount({ config, state: d.s() });
    h.click('[data-testid=hs-visit]');
    // R11：无整果时接待首页两个入口都禁用；这里直接进入赠尝子页，验证子页水果全禁用时的焦点陷阱。
    h.app.handle('visit-view', 'gift');
    const grid = h.root.querySelector<HTMLElement>('.visit-fruit-grid')!;
    expect(grid.querySelectorAll('button:not([disabled])')).toHaveLength(0);
    const items = buttons(h);
    const before = items.filter((el) => el.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)!;
    const after = items.find((el) => grid.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)!;
    expect(before).not.toBe(after);

    grid.focus();
    expect(document.activeElement).toBe(grid);
    key({ key: 'Tab' });
    expect(document.activeElement).toBe(after);
    grid.focus();
    key({ key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(before);
  });

  it('窄屏等价（无隐藏规则）：库存按钮仍是末项并参与循环，展开后焦点仍在按钮上', async () => {
    const h = await mount();
    h.click('[data-testid=scene-order-note]');
    h.click('#phone-tab-chat');
    const items = buttons(h);
    const navLast = buttons(h).filter(el => el.checkVisibility()).at(-1)!;
    // R54：底栏四入口成为新的末项；库存按钮仍在文档中，且只在窄屏可见。
    expect(items.at(-1)).toBe(toggle(h));
    const toggleEl = toggle(h);
    expect(items.includes(toggleEl)).toBe(true);
    navLast.focus();
    key({ key: 'Tab' });
    expect(document.activeElement).toBe(items[0]);
    key({ key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(navLast);
    toggleEl.click();
    h.advance(250);
    expect(toggleEl.getAttribute('aria-expanded')).toBe('true');
  });
});
