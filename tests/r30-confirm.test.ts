// @vitest-environment happy-dom
// #139/#141 R30 / R18-UI-22：通用确认弹窗的唯一实现契约。
// 只断言结构、状态与焦点语义（真实 App/Game），像素与设计并排由 .local 截图验收。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { key, mount, openMachine } from './t6-helpers';
import type { Harness } from './t6-helpers';
import { withBuybackRows } from './shop-115-helpers';

const dlg = (h: Harness): HTMLElement => h.root.querySelector<HTMLElement>('.dialog.confirm-dialog')!;
const active = (): HTMLElement | null => document.activeElement as HTMLElement | null;

function openBuyBox(h: Harness): void {
  h.app.navigate('shop');
  h.click('[data-testid=shop-browse]');
  h.click('[data-action=buy-box][data-arg=scrap]');
}

describe('R30 通用确认弹窗（R18-UI-22）', () => {
  it('双钮普通：取消/确认同排，普通键不是危险色，焦点默认在取消', async () => {
    const h = await mount({ state: newState(sampleConfig()) });
    openBuyBox(h);
    const d = dlg(h);
    expect(d.classList.contains('is-double')).toBe(true);
    expect(d.classList.contains('is-danger')).toBe(false);
    expect(d.getAttribute('data-state')).toBe('default');
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.getAttribute('aria-labelledby')).toBe('dialog-title');
    const actions = [...d.querySelectorAll('.dialog-actions button')];
    expect(actions.map((b) => b.getAttribute('data-action'))).toEqual(['dialog-cancel', 'dialog-confirm']);
    expect(actions[0]!.className).toContain('secondary');
    expect(actions[1]!.className).toContain('primary');
    expect(actions[1]!.className).not.toContain('danger');
    expect(active()).toBe(actions[0]);
    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    h.game.close();
  });

  it('双钮危险：危险键单独色，取消仍是默认焦点，Esc 退出且不写存档', async () => {
    const h = await mount({ state: newState(sampleConfig()) });
    const before = structuredClone(h.state());
    const writes = h.storage.writes;
    h.app.navigate('settings');
    h.click('[data-action=new-game]');
    const d = dlg(h);
    expect(d.classList.contains('is-danger')).toBe(true);
    expect(d.querySelector('[data-testid=dialog-confirm]')!.className).toContain('danger');
    // R55：危险的新游戏确认写明动作，不用泛化的“继续”。
    expect(d.querySelector('[data-testid=dialog-confirm]')!.textContent).toBe('确认开始新游戏');
    expect(active()).toBe(d.querySelector('[data-testid=dialog-cancel]'));
    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.state()).toEqual(before);
    expect(h.storage.writes).toBe(writes);
    h.game.close();
  });

  it('单钮：只剩取消/关闭，不留确认空槽', async () => {
    const h = await mount({ state: newState(sampleConfig()) });
    openMachine(h);
    h.click('[data-action=bet-rule][data-arg=apple]');
    const d = dlg(h);
    expect(d.classList.contains('is-single')).toBe(true);
    expect(d.querySelector('[data-testid=dialog-confirm]')).toBeNull();
    const buttons = [...d.querySelectorAll('.dialog-actions button')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.getAttribute('data-testid')).toBe('dialog-cancel');
    expect(buttons[0]!.className).toContain('secondary');
    expect(active()).toBe(buttons[0]);
    h.game.close();
  });

  it('长文：正文与按钮是兄弟节点，正文独立滚动；按钮不被正文挤出框', async () => {
    const h = await mount({ state: newState(sampleConfig()) });
    openBuyBox(h);
    const d = dlg(h);
    const body = d.querySelector<HTMLElement>('.dialog-body')!;
    const actions = d.querySelector<HTMLElement>('.dialog-actions')!;
    expect(body.parentElement).toBe(d);
    expect(actions.parentElement).toBe(d);
    expect(body.contains(actions)).toBe(false);
    expect(body.querySelector('[data-testid=dialog-confirm]')).toBeNull();
    expect(body.textContent).toContain('搜箱');
    const css = readFileSync('src/ui/style.css', 'utf8');
    expect(css).toContain('max-height: min(calc(700px * var(--cd-u)), calc(100vh - 24px))');
    expect(css).toContain('.confirm-dialog .dialog-body {');
    expect(css).toMatch(/\.confirm-dialog \.dialog-body \{[^}]*overflow: auto;/);
    expect(css).toMatch(/\.confirm-dialog \.dialog-actions \{[^}]*flex: none;/);
    h.game.close();
  });

  it('禁用：确认键按真实原因变灰并保留原因，不提交任何状态', async () => {
    const cfg = sampleConfig();
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'ledger' }]), cfg, ['ledger']);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('shop');
    h.click('[data-testid=shop-buyback]');
    h.click('[data-testid=buyback-ledger] [data-action=buyback-sell]');
    const before = structuredClone(h.state());
    // 收购轮次在确认层打开期间刷新：确认键按真实试算原因禁用，点击不关层、不结算。
    h.advance(cfg.shop!.refreshMs);
    const afterAdvance = structuredClone(h.state());
    expect(afterAdvance.wallet).toEqual(before.wallet);
    const d = dlg(h);
    const confirm = d.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    expect(confirm.disabled).toBe(true);
    expect(d.getAttribute('data-state')).toBe('blocked');
    expect(d.querySelector('.reason')!.textContent!.trim()).not.toBe('');
    confirm.click();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.state()).toEqual(afterAdvance);
    h.game.close();
  });

  it('执行中：两端按钮禁用并提供 aria-busy，点击不提交；确认只执行一次', async () => {
    const cfg = sampleConfig();
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'ledger' }, { defId: 'ledger' }]), cfg, ['ledger']);
    const h = await mount({ config: cfg, state: s });
    const before = structuredClone(h.state());
    h.app.openDialog({
      id: 'r30-pending',
      title: '正在提交测试',
      body: () => '<p>执行中不可重复提交。</p>',
      confirmLabel: '确认',
      pending: true,
      onConfirm: () => { throw new Error('pending 状态不应执行确认动作'); },
    });
    const d = h.root.querySelector<HTMLElement>('.dialog.confirm-dialog')!;
    expect(d.getAttribute('data-state')).toBe('busy');
    expect(d.getAttribute('aria-busy')).toBe('true');
    expect(d.querySelector<HTMLButtonElement>('[data-testid=dialog-cancel]')!.disabled).toBe(true);
    expect(d.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.disabled).toBe(true);
    expect(d.querySelector('.reason')!.textContent).toContain('正在执行');
    d.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.click();
    d.querySelector<HTMLButtonElement>('[data-testid=dialog-cancel]')!.click();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    expect(h.state()).toEqual(before);
    h.app.closeDialog();

    // 真实动作：同一确认被点两次也只结算一次。
    h.app.navigate('shop');
    h.click('[data-testid=shop-buyback]');
    h.click('[data-testid=buyback-ledger] [data-action=buyback-sell]');
    const button = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    button.click();
    button.click();
    expect(h.state().wallet.cash).toBe(before.wallet.cash + 800);
    expect(Object.values(h.state().inventory.items).filter((i) => i.defId === 'ledger')).toHaveLength(1);
    h.game.close();
  });

  it('预览/打开确认不当成新游戏授权；确认层内 Tab 留在框内', async () => {
    const h = await mount({ state: newState(sampleConfig()) });
    const before = structuredClone(h.state());
    h.app.navigate('settings');
    h.click('[data-action=new-game]');
    expect(h.state().sessionId).toBe(before.sessionId);
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    const items = [...dlg(h).querySelectorAll<HTMLElement>('button:not([disabled])')];
    items.at(-1)!.focus();
    key({ key: 'Tab' });
    expect(items.includes(active() as HTMLElement)).toBe(true);
    key({ key: 'Tab', shiftKey: true });
    expect(items.includes(active() as HTMLElement)).toBe(true);
    // 打开并浏览确认层不写存档、不换会话。
    expect(h.state()).toEqual(before);
    h.game.close();
  });
});
