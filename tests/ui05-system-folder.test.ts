// @vitest-environment happy-dom
// UI-05 系统资料夹：真实 Game（内存双槽 + 模拟 Web Locks）挂载 App，经点击／键盘验证侧签与焦点、偏好保存重进、
// 手册目录键盘、导入先校验、两次新开不提前清档、只读／无锁／版本过新／两槽损坏／保存失败／核对与校准确认。
// 存储故障、版本过新与损坏槽为测试注入（固定测试档）；不替代真实浏览器布局、缩放与读屏验收。
import { describe, expect, it } from 'vitest';
import { createPrefs } from '../src/app/prefs';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { App } from '../src/ui/app';
import fixtureV1 from './fixtures/saves/v1-basic.json';
import { newState, sampleConfig } from './helpers';
import { makeTab, MockLockManager, settle } from './t5-helpers';
import { key, mount } from './t6-helpers';
import type { Harness } from './t6-helpers';

const slots = (storage: MemoryStorage): Array<string | null> => [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
const backups = (storage: MemoryStorage): string[] => storage.keys().filter((k) => k.startsWith(SAVE_KEYS.backupPrefix));
const btn = (h: Harness, sel: string): HTMLButtonElement | null => h.root.querySelector<HTMLButtonElement>(sel);
const active = (): Element | null => document.activeElement;
/** 在当前焦点元素上按键（冒泡到 document 监听）。 */
const press = (k: string): void => {
  (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
};

function poorState() {
  const base = newState();
  return {
    ...base,
    wallet: { cash: 10, frozen: 0, recoveryOutstanding: 0 },
    ledgerOpeningCash: 10,
    inventory: { ...base.inventory, remainders: { ...base.inventory.remainders, apple: 20 } },
  };
}

describe('UI-05 资料夹壳：侧签、当前页、返回与焦点', () => {
  it('三页共用资料夹；侧签切页标记当前页并聚焦标题；返回店铺／Esc 回到场景 opener', async () => {
    const h = await mount();
    const opener = btn(h, '.sc-sys-settings')!;
    opener.focus();
    opener.click();
    expect(h.root.querySelector('[data-testid=drawer]')?.classList.contains('drawer-system')).toBe(true);
    expect(h.root.querySelector('[data-testid=sys-folder]')?.getAttribute('data-page')).toBe('settings');
    expect(btn(h, '[data-testid=sys-tab-settings]')?.getAttribute('aria-current')).toBe('page');
    expect(active()?.textContent).toBe('设置');

    h.click('[data-testid=sys-tab-recovery]');
    expect(h.app.ui.page).toBe('recovery');
    expect(btn(h, '[data-testid=sys-tab-recovery]')?.getAttribute('aria-current')).toBe('page');
    expect(btn(h, '[data-testid=sys-tab-settings]')?.hasAttribute('aria-current')).toBe(false);
    expect(active()?.textContent).toBe('恢复与存档');

    h.click('[data-testid=sys-tab-help]');
    expect(active()?.textContent).toBe('经营手册');
    h.click('[data-testid=sys-back]');
    expect(h.app.ui.page).toBe('scene');
    expect(active()).toBe(opener);

    opener.click();
    key({ key: 'Escape' });
    expect(h.app.ui.page).toBe('scene');
    expect(active()).toBe(opener);
  });
});

describe('UI-05 显示：真实偏好、键盘与重进', () => {
  it('role=switch 开关写入偏好、Enter 可切换、不改游戏状态；重进后保持', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ storage });
    const before = structuredClone(h.state());
    h.click('[data-action=nav][data-arg=settings]');
    const reduce = h.root.querySelector<HTMLInputElement>('[data-action=pref-reduced]')!;
    const contrast = h.root.querySelector<HTMLInputElement>('[data-action=pref-contrast]')!;
    expect(reduce.getAttribute('role')).toBe('switch');
    expect(reduce.checked).toBe(false);
    reduce.click();
    expect(h.root.querySelector('.app')!.classList.contains('reduce-motion')).toBe(true);
    expect(h.text('[data-testid=pref-reduced] .sys-switch-state')).toBe('开');
    contrast.focus();
    press('Enter');
    expect(contrast.checked).toBe(true);
    expect(h.root.querySelector('.app')!.classList.contains('high-contrast')).toBe(true);
    expect(h.state()).toEqual(before);
    expect(h.root.querySelector('[data-action=pref-sound]')).toBeNull();

    h.game.close();
    await settle();
    const again = await mount({ storage });
    again.click('[data-action=nav][data-arg=settings]');
    expect(again.root.querySelector<HTMLInputElement>('[data-action=pref-reduced]')!.checked).toBe(true);
    expect(again.root.querySelector<HTMLInputElement>('[data-action=pref-contrast]')!.checked).toBe(true);
    expect(again.root.querySelector('.app')!.classList.contains('reduce-motion')).toBe(true);
    expect(createPrefs(storage, false).get()).toMatchObject({ reducedMotion: true, highContrast: true });
  });
});

describe('UI-05 经营手册：目录、键盘与配置来源', () => {
  it('默认水果机与水果来自配置；方向键切章节并移动焦点；不写未批准规则；重看序章不改状态', async () => {
    const h = await mount();
    const before = structuredClone(h.state());
    key({ key: '?' });
    const panel = (): Element => h.root.querySelector('[data-testid=help-panel]')!;
    expect(panel().getAttribute('data-topic')).toBe('machine');
    expect(h.text('[data-testid=help-panel]')).toContain(`${h.config.machine.cells.length} 格不代表等概率`);
    expect(panel().querySelectorAll('.sys-map li').length).toBe(h.config.machine.symbols.length);
    expect(h.text('[data-testid=help-panel]')).toContain('BAR → 机台积分（1 分注 ×120 格 = 120 币积分，含组件修正）');
    expect(h.text('[data-testid=help-panel]')).toContain('西瓜 → 西瓜');

    const first = btn(h, '#help-tab-machine')!;
    first.focus();
    press('ArrowDown');
    expect(panel().getAttribute('data-topic')).toBe('orders');
    expect(active()?.id).toBe('help-tab-orders');
    expect(active()?.getAttribute('aria-selected')).toBe('true');
    expect(first.getAttribute('tabindex')).toBe('-1');
    press('End');
    expect(panel().getAttribute('data-topic')).toBe('keys');
    press('ArrowDown');
    expect(panel().getAttribute('data-topic')).toBe('machine');
    h.click('#help-tab-boxes');
    expect(h.text('[data-testid=help-panel]')).toContain(`增强件有 ${h.config.components.slots.length} 个槽`);

    for (const t of ['machine', 'orders', 'boxes', 'keys'] as const) {
      h.app.handle('help-topic', t);
      // 四果篮已由 #83/#103 第 1 项批准并实现；LUCK／指定收购／G1 仍未批准，不得出现。
      expect(h.text('[data-testid=help-panel]')).not.toMatch(/LUCK|指定收购|G1/);
    }
    h.click('[data-testid=prologue-replay]');
    h.click('[data-action=prologue-skip]');
    expect(h.state()).toEqual(before);
  });
});

describe('UI-05 导入：先校验，取消不改，确认才替换', () => {
  it('无效文本只在面板内报错，不打开确认层、不触碰存储', async () => {
    const h = await mount();
    const before = slots(h.storage);
    const state = structuredClone(h.state());
    h.click('[data-action=nav][data-arg=settings]');
    expect(h.root.querySelector('#import-text')).toBeNull();
    h.click('[data-testid=import-open]');
    expect(btn(h, '[data-testid=import-open]')?.getAttribute('aria-expanded')).toBe('true');
    expect(active()?.id).toBe('import-file');
    h.click('[data-testid=import-check]');
    expect(h.text('[data-testid=import-error]')).toContain('请先选择存档文件');
    h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = '{"format":"fmo-save","nope":1}';
    const writes = h.storage.writes;
    h.click('[data-testid=import-check]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.root.querySelector('[data-testid=import-error]')?.getAttribute('role')).toBe('alert');
    expect(h.text('[data-testid=import-error]')).toContain('当前进度未改动');
    expect(h.storage.writes).toBe(writes);
    expect(slots(h.storage)).toEqual(before);
    expect(h.state()).toEqual(state);

    h.click('[data-action=import-close]');
    expect(h.root.querySelector('#import-text')).toBeNull();
    expect(active()?.getAttribute('data-testid')).toBe('import-open');
  });

  it('有效文本：确认层显示候选摘要并先聚焦取消；取消不改；确认后替换并留本地备份', async () => {
    const h = await mount();
    const original = h.state();
    const exported = h.game.exportSave()!;
    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-action=new-game]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-confirm]');
    const fresh = structuredClone(h.state());
    expect(fresh.sessionId).not.toBe(original.sessionId);
    const before = slots(h.storage);
    const backupsBefore = backups(h.storage).length;

    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-testid=import-open]');
    h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = exported;
    h.click('[data-testid=import-check]');
    expect(h.text('[data-testid=dialog]')).toContain('校验已通过');
    expect(h.text('[data-testid=dialog]')).toContain(`履约中订单 ${original.orders.active.length} 张`);
    expect(active()?.getAttribute('data-testid')).toBe('dialog-cancel');
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(active()?.getAttribute('data-testid')).toBe('import-check');
    expect(h.state()).toEqual(fresh);
    expect(slots(h.storage)).toEqual(before);
    expect(backups(h.storage).length).toBe(backupsBefore);

    h.click('[data-testid=import-check]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().sessionId).toBe(original.sessionId);
    expect(backups(h.storage).length).toBe(backupsBefore + 1);
    expect(h.text()).toContain('原存档已自动备份到本地存储');
  });
});

describe('UI-05 新开：两次确认，提交前不清档', () => {
  it('第一次确认只进入第二步；Esc 回到原按钮；整个过程存储与状态不变', async () => {
    const h = await mount();
    const state = structuredClone(h.state());
    const before = slots(h.storage);
    const writes = h.storage.writes;
    h.click('[data-action=nav][data-arg=settings]');
    const trigger = btn(h, '[data-action=new-game]')!;
    trigger.click();
    expect(active()?.getAttribute('data-testid')).toBe('dialog-cancel');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=dialog]')).toContain('再次确认');
    expect(h.storage.writes).toBe(writes);
    expect(slots(h.storage)).toEqual(before);
    expect(h.state()).toEqual(state);
    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(active()).toBe(trigger);
    expect(h.storage.writes).toBe(writes);
    expect(h.state()).toEqual(state);
  });
});

describe('UI-05 恢复与存档：各会话模式保留对应动作', () => {
  it('本页可写：显示真实存档状态与校准原因；导入/新开可用', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('writer');
    expect(h.text('[data-testid=save-mode]')).toBe('本页可写（单写者）');
    expect(btn(h, '[data-testid=page-recovery] [data-action=export-save]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=recovery-reason]')).not.toBeNull();
    expect(btn(h, '[data-action=recovery-claim]')!.disabled).toBe(true);
    expect(h.text('[data-testid=page-recovery]')).toContain('不会自动清档，也不会自动卖货');
  });

  it('只读副本：可接管与刷新；设置页导入/新开禁用并说明原因', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    await mount({ storage, locks });
    const reader = await mount({ storage, locks });
    reader.click('[data-action=nav][data-arg=recovery]');
    expect(reader.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('readonly');
    expect(btn(reader, '[data-testid=page-recovery] [data-action=takeover]')).not.toBeNull();
    expect(btn(reader, '[data-testid=page-recovery] [data-action=refresh]')).not.toBeNull();
    expect(btn(reader, '[data-action=recovery-claim]')!.disabled).toBe(true);
    reader.click('[data-testid=sys-tab-settings]');
    expect(btn(reader, '[data-testid=import-open]')!.disabled).toBe(true);
    expect(btn(reader, '[data-testid=page-settings] [data-action=new-game]')!.disabled).toBe(true);
    expect(reader.text('[data-testid=replace-block]')).toContain('只读副本不能导入或新开');
    await settle();
  });

  it('不支持页面锁：只读、无接管入口并说明原因；强行触发新开也不写入', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ storage, locks: null });
    expect(h.game.status()).toMatchObject({ mode: 'readonly', readonlyReason: 'no-web-locks' });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-action=takeover]')).toBeNull();
    expect(h.text('[data-testid=no-locks-reason]')).toContain('没有接管入口');
    expect(btn(h, '[data-testid=page-recovery] [data-action=refresh]')).not.toBeNull();
    const writes = storage.writes;
    h.app.handle('new-game', '');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(storage.writes).toBe(writes);
    expect(h.text()).toContain('只读页不能新开');
  });

  it('版本过新：资料夹内只提供原文导出；不显示校准；导入/新开禁用；存储原文不变', async () => {
    const storage = new MemoryStorage();
    const raw = JSON.stringify({ ...fixtureV1, schemaVersion: 99 });
    storage.put(SAVE_KEYS.slotA, raw);
    const h = await mount({ storage });
    expect(h.game.status().mode).toBe('too-new');
    h.click('[data-action=nav][data-arg=recovery]');
    const page = h.root.querySelector('[data-testid=page-recovery]')!;
    expect(page.querySelector('[data-testid=sys-folder]')).not.toBeNull();
    expect(page.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('too-new');
    expect([...page.querySelectorAll('.sys-actions button')].map((b) => b.getAttribute('data-action'))).toEqual(['export-raw']);
    expect(page.querySelector('[data-action=recovery-claim], [data-testid=recovery-gross]')).toBeNull();
    page.querySelector<HTMLButtonElement>('[data-action=export-raw]')!.click();
    expect(h.downloads.at(-1)!.text).toContain(JSON.stringify(raw).slice(1, 40));
    h.click('[data-testid=sys-tab-settings]');
    expect(btn(h, '[data-testid=import-open]')!.disabled).toBe(true);
    expect(btn(h, '[data-testid=page-settings] [data-action=new-game]')!.disabled).toBe(true);
    expect(btn(h, '[data-testid=page-settings] [data-action=export-raw]')).not.toBeNull();
    expect(h.text('[data-testid=replace-block]')).toContain('版本高于当前游戏');
    const writes = storage.writes;
    h.app.handle('new-game', '');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(storage.writes).toBe(writes);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(raw);
  });

  it('两槽损坏：显示槽诊断不显示校准；导出原文保留；导入入口切到设置并展开；不自动清档', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken-b');
    const h = await mount({ storage });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('recovery');
    expect(h.text('[data-testid=slots-card]')).toContain('无法加载');
    expect(h.root.querySelector('[data-testid=page-recovery] [data-action=recovery-claim]')).toBeNull();
    h.click('[data-testid=page-recovery] [data-action=export-raw]');
    expect(h.downloads.at(-1)!.text).toContain('{broken-b');
    h.click('[data-testid=recovery-import]');
    expect(h.app.ui.page).toBe('settings');
    expect(h.root.querySelector('#import-text')).not.toBeNull();
    expect(active()?.id).toBe('import-file');
    h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = 'garbage';
    h.click('[data-testid=import-check]');
    expect(h.root.querySelector('[data-testid=import-error]')).not.toBeNull();
    expect(slots(storage)).toEqual(['{broken', '{broken-b']);
  });

  it('无进度会话页：画布外另有原尺寸副本；其“导入存档”直接展开导入面板，有进度时副本为空', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken-b');
    const h = await mount({ storage });
    const region = h.root.querySelector('[data-testid=session-region]')!;
    expect(region.closest('.scene-scale')).toBeNull();
    expect(region.querySelector('[data-testid=session-recovery]')).not.toBeNull();
    region.querySelector<HTMLButtonElement>('[data-action=import-open]')!.click();
    expect(h.app.ui.page).toBe('settings');
    expect(h.root.querySelector('#import-text')).not.toBeNull();
    expect(region.hasAttribute('inert')).toBe(true);
    const fresh = await mount();
    expect(fresh.root.querySelector('[data-testid=session-region]')!.innerHTML).toBe('');
  });

  it('保存失败：重试与导出保留，校准禁用并说明；重试成功后回到可写', async () => {
    const h = await mount({ state: poorState() });
    h.click('[data-action=nav][data-arg=machine]');
    h.storage.failWrites = true;
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('save-failed');
    expect(h.text('[data-testid=save-situation]')).toBe('本次变更尚未保存');
    expect(btn(h, '[data-testid=page-recovery] [data-action=save-retry]')).not.toBeNull();
    expect(btn(h, '[data-testid=page-recovery] [data-action=export-save]')).not.toBeNull();
    expect(btn(h, '[data-action=recovery-claim]')!.disabled).toBe(true);
    expect(h.text('[data-testid=recovery-blocked]')).toContain('当前暂不可用');
    h.storage.failWrites = false;
    h.click('[data-testid=page-recovery] [data-action=save-retry]');
    expect(h.game.status().mode).toBe('writer');
    expect(h.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('writer');
    expect(btn(h, '[data-action=recovery-claim]')!.disabled).toBe(false);
  });

  it('待核对（已有进度）：只提供核对与导出，校准与替换禁用', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=machine]');
    const slotKeys = new Set<string>([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);
    // 故障注入：槽写入落盘后回读持续失败 → 结果未知，核对读不到双槽而停在 verify。
    let failing = false;
    h.storage.onWrite = (k) => {
      if (slotKeys.has(k)) failing = true;
      return 'ok';
    };
    h.storage.onRead = (k, stored) => {
      if (failing && slotKeys.has(k)) throw new Error('read failed');
      return stored;
    };
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('verify');
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('verify');
    expect(btn(h, '[data-testid=page-recovery] [data-action=save-reconcile]')).not.toBeNull();
    expect(btn(h, '[data-action=recovery-claim]')!.disabled).toBe(true);
    h.click('[data-testid=sys-tab-settings]');
    expect(btn(h, '[data-testid=import-open]')!.disabled).toBe(true);
    h.storage.onWrite = null;
    h.storage.onRead = null;
    h.click('[data-testid=sys-tab-recovery]');
    h.click('[data-testid=page-recovery] [data-action=save-reconcile]');
    expect(h.game.status().mode).toBe('writer');
  });

  it('加载中：只说明等待，不显示比例、成功或校准', async () => {
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'starting' });
    const root = document.createElement('div');
    document.body.append(root);
    const prefs = createPrefs(storage, false);
    prefs.set({ prologueSeen: true });
    // 未调用 game.start()：会话停在 starting，state=null。
    const app = new App({ root, game, config: sampleConfig(), prefs, schedule: (fn) => fn(), setTimer: () => undefined, download: () => undefined, guide: false });
    expect(game.status().mode).toBe('starting');
    app.navigate('recovery');
    expect(root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('starting');
    expect(root.querySelector('[data-testid=save-actions-empty]')).not.toBeNull();
    expect(root.querySelector('[data-action=recovery-claim]')).toBeNull();
    expect(root.querySelector('[data-testid=page-recovery]')?.textContent).not.toMatch(/%|已保存/);
    root.remove();
  });
});

describe('UI-05 机器校准：只读真实资格，取消不改，确认只清算一次', () => {
  it('取消不改状态；确认后清算补足一次，按钮转为冷却原因', async () => {
    const h = await mount({ state: poorState() });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-eligible]')).not.toBeNull();
    const before = structuredClone(h.state());
    const claim = btn(h, '[data-action=recovery-claim]')!;
    claim.click();
    h.click('[data-testid=dialog-cancel]');
    expect(h.state()).toEqual(before);
    expect(active()).toBe(claim);
    claim.click();
    const confirm = btn(h, '[data-testid=dialog-confirm]')!;
    confirm.click();
    confirm.click();
    const s = h.state();
    expect(s.wallet.cash).toBe(100);
    expect(s.ledger.filter((e) => e.reason === 'recovery').length).toBe(1);
    expect(btn(h, '[data-action=recovery-claim]')!.disabled).toBe(true);
    expect(h.text('[data-testid=recovery-reason]')).toContain('冷却');
  });
});

// ── 首轮审查修复（5e57da2 后） ─────────────────────────

/** 抽屉内可 Tab 的控件（与 trapFocus 同一筛选：排除 [hidden] 祖先与负 tabindex）。 */
const tabbables = (h: Harness): HTMLElement[] =>
  [...h.root.querySelectorAll<HTMLElement>('[data-region=quicknav] button:not([disabled]), [data-region=drawer] .drawer button:not([disabled]), [data-region=drawer] .drawer input:not([disabled]), [data-region=drawer] .drawer textarea, [data-region=drawer] .drawer [tabindex]:not([tabindex="-1"])')].filter(
    (el) => el.closest('[hidden]') === null && el.tabIndex >= 0,
  );

describe('审查修复：资料夹焦点陷阱不含隐藏顶条', () => {
  for (const page of ['settings', 'recovery', 'help'] as const) {
    it(`${page}：标题 Tab 进入首个可见控件，首项 Shift+Tab 回末项，末项 Tab 回首项；确认层取消后仍循环`, async () => {
      const h = await mount();
      h.click(`[data-action=nav][data-arg=${page}]`);
      const bar = h.root.querySelector('.drawer-bar')!;
      expect(bar.hasAttribute('hidden')).toBe(true);
      expect(active()?.tagName).toBe('H1');
      press('Tab');
      expect(active()?.getAttribute('data-testid')).toBe('global-back');
      press('Tab');
      // happy-dom 不做原生 Tab 移动；陷阱只在边界接管，这里确认没有被拉回隐藏按钮或标题。
      expect(active()?.getAttribute('data-testid')).toBe('global-back');
      const items = tabbables(h);
      expect(items.some((el) => el.closest('.drawer-bar'))).toBe(false);
      items[0]!.focus();
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
      expect(active()).toBe(items.at(-1));
      press('Tab');
      expect(active()).toBe(items[0]);
      if (page === 'settings') {
        btn(h, '[data-testid=page-settings] [data-action=new-game]')!.click();
        h.click('[data-testid=dialog-cancel]');
        expect(active()?.getAttribute('data-action')).toBe('new-game');
        const again = tabbables(h);
        again.at(-1)!.focus();
        press('Tab');
        expect(active()).toBe(again[0]);
      }
    });
  }
});

describe('审查修复：导入候选只来自可见文本框，回焦稳定', () => {
  it('无效导入 → 改为合法文本 → 确认层 Esc，焦点回“校验并导入”，存储不变', async () => {
    const h = await mount();
    const exported = h.game.exportSave()!;
    const before = slots(h.storage);
    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-testid=import-open]');
    const area = h.root.querySelector<HTMLTextAreaElement>('#import-text')!;
    area.value = '{invalid';
    h.click('[data-testid=import-check]');
    expect(h.root.querySelector('[data-testid=import-error]')).not.toBeNull();
    area.value = exported;
    const check = btn(h, '[data-testid=import-check]')!;
    check.click();
    expect(h.root.querySelector('[data-testid=import-error]')).toBeNull();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(active()?.getAttribute('data-testid')).toBe('import-check');
    expect(slots(h.storage)).toEqual(before);
  });

  function deferredFile(): { file: { text(): Promise<string> }; resolve(t: string): void; reject(e: Error): void } {
    let resolve!: (t: string) => void;
    let reject!: (e: Error) => void;
    const p = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
    return { file: { text: () => p }, resolve, reject };
  }
  function choose(h: Harness, files: Array<{ text(): Promise<string> }>): void {
    const input = h.root.querySelector<HTMLInputElement>('#import-file')!;
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('读文件后清空文本框再提交：不复用旧文件内容；读取期间禁用提交', async () => {
    const h = await mount();
    const exported = h.game.exportSave()!;
    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-testid=import-open]');
    const d = deferredFile();
    choose(h, [d.file]);
    expect(btn(h, '[data-testid=import-check]')!.disabled).toBe(true);
    expect(h.root.querySelector('[data-testid=import-reading]')).not.toBeNull();
    d.resolve(exported);
    await flush();
    const area = h.root.querySelector<HTMLTextAreaElement>('#import-text')!;
    expect(area.value).toBe(exported);
    expect(btn(h, '[data-testid=import-check]')!.disabled).toBe(false);
    area.value = '';
    h.click('[data-testid=import-check]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.text('[data-testid=import-error]')).toContain('请先选择');
  });

  it('收起后迟到的读取结果作废；先选后到的旧文件不覆盖新文件；取消选择不改文本；读取失败如实报错', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-testid=import-open]');
    const late = deferredFile();
    choose(h, [late.file]);
    h.click('[data-action=import-close]');
    h.click('[data-testid=import-open]');
    late.resolve('OLD-FILE');
    await flush();
    const area = (): HTMLTextAreaElement => h.root.querySelector<HTMLTextAreaElement>('#import-text')!;
    expect(area().value).toBe('');
    expect(btn(h, '[data-testid=import-check]')!.disabled).toBe(false);

    const first = deferredFile();
    const second = deferredFile();
    choose(h, [first.file]);
    choose(h, [second.file]);
    second.resolve('SECOND');
    await flush();
    first.resolve('FIRST');
    await flush();
    expect(area().value).toBe('SECOND');

    choose(h, []);
    expect(area().value).toBe('SECOND');
    expect(btn(h, '[data-testid=import-check]')!.disabled).toBe(false);

    const bad = deferredFile();
    choose(h, [bad.file]);
    bad.reject(new Error('NotReadableError'));
    await flush();
    expect(area().value).toBe('SECOND');
    expect(h.text('[data-testid=import-error]')).toContain('读取文件失败');
    expect(btn(h, '[data-testid=import-check]')!.disabled).toBe(false);
  });
});

describe('审查修复：两槽损坏但本页未持写入锁', () => {
  async function corrupt(locks: MockLockManager | null, storage = new MemoryStorage()): Promise<Harness> {
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken-b');
    return mount({ storage, locks });
  }

  it('不支持页面锁：资料夹先给原因并禁用导入/新开；强行触发仍由 Game 拒绝且原文不变', async () => {
    const h = await corrupt(null);
    expect(h.game.status().mode).toBe('recovery');
    h.click('[data-action=nav][data-arg=recovery]');
    expect(btn(h, '[data-testid=recovery-import]')!.disabled).toBe(true);
    expect(btn(h, '[data-testid=page-recovery] [data-action=new-game]')!.disabled).toBe(true);
    expect(h.text('[data-testid=recovery-replace-block]')).toContain('不支持页面锁');
    expect(h.text('[data-testid=recovery-mode]')).toContain('本页不能替换存档');
    expect(btn(h, '.session-page [data-action=new-game]')!.disabled).toBe(true);
    h.click('[data-testid=sys-tab-settings]');
    expect(btn(h, '[data-testid=import-open]')!.disabled).toBe(true);
    const writes = h.storage.writes;
    h.app.handle('new-game', '');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text()).toContain('只读页不能新开');
    expect(h.storage.writes).toBe(writes);
    expect(slots(h.storage)).toEqual(['{broken', '{broken-b']);
  });

  it('另一页持锁：说明另一页持有写入锁；持锁页仍可替换', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const owner = await corrupt(locks, storage);
    const other = await mount({ storage, locks });
    expect(other.game.status().mode).toBe('recovery');
    other.click('[data-action=nav][data-arg=recovery]');
    expect(btn(other, '[data-testid=recovery-import]')!.disabled).toBe(true);
    expect(other.text('[data-testid=recovery-replace-block]')).toContain('另一个页面正持有');
    owner.click('[data-action=nav][data-arg=recovery]');
    expect(btn(owner, '[data-testid=recovery-import]')!.disabled).toBe(false);
    expect(owner.root.querySelector('[data-testid=recovery-replace-block]')).toBeNull();
    await settle();
  });
});

describe('审查修复：跨断点后退出资料夹回到可见入口', () => {
  it('原入口仍在 DOM 但已隐藏：Esc 回到当前可见的同一入口，不落 BODY', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken-b');
    const h = await mount({ storage });
    const proto = HTMLElement.prototype as unknown as { checkVisibility?: () => boolean };
    const original = proto.checkVisibility;
    // 渲染夹具：happy-dom 无布局；模拟“窄屏 → 1280”后画布外会话副本被 CSS 隐藏、画布内会话卡可见。
    let hideRegion = false;
    proto.checkVisibility = function (this: HTMLElement) {
      return !(hideRegion && this.closest('[data-testid=session-region]'));
    };
    try {
      const opener = h.root.querySelector<HTMLButtonElement>('[data-testid=session-region] [data-action=import-open]')!;
      opener.focus();
      opener.click();
      expect(h.app.ui.page).toBe('settings');
      hideRegion = true;
      key({ key: 'Escape' });
      expect(h.app.ui.page).toBe('scene');
      expect(active()).not.toBe(document.body);
      expect(active()?.getAttribute('data-action')).toBe('import-open');
      expect(active()?.closest('[data-testid=scene-session]')).not.toBeNull();
    } finally {
      if (original === undefined) delete proto.checkVisibility;
      else proto.checkVisibility = original;
    }
  });
});

describe('审查修复：手册尾数文案与现行规则一致', () => {
  it('说明同种尾数与后续同种奖励累计可凑整、不同水果不混算', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=help]');
    const t = h.text('[data-testid=help-panel]');
    expect(t).toContain('同种水果的奖励会与它累计');
    expect(t).toContain('不同水果的尾数不混算');
    expect(t).not.toContain('不会凑成整枚');
  });
});
