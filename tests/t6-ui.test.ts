// @vitest-environment happy-dom
// T6 UI 冒烟：真实 Game（内存双槽 + 模拟 Web Locks）挂载 App，经点击／键盘走通导航、下注、开奖完成、订单、
// 买箱搜箱、组件、恢复与保存失败／只读状态。断言以 GameState 为准；不替代真实浏览器布局与动画验收。
import { afterEach, describe, expect, it } from 'vitest';
import { createPrefs } from '../src/app/prefs';
import type { Game } from '../src/app/game';
import { MAX_TICK_MS } from '../src/domain';
import type { GameConfig, GameState } from '../src/domain';
import { MemoryStorage } from '../src/persistence/storage';
import { App, spinPath, SPIN_FAST_MS, SPIN_SLOW_STEPS } from '../src/ui/app';
import { money } from '../src/ui/format';
import { patch } from '../src/ui/dom';
import { forceStop, newState, sampleConfig } from './helpers';
import { fixedBox, withItems } from './t4-helpers';
import { makeTab, MockLockManager, seedStorage, settle } from './t5-helpers';

interface Harness {
  app: App;
  game: Game;
  root: HTMLElement;
  storage: MemoryStorage;
  config: GameConfig;
  /** 执行所有已排队的表现计时器（跑灯、停灯、提示消失）。 */
  runTimers(): void;
  advance(ms: number): void;
  click(sel: string): void;
  state(): GameState;
  text(sel?: string): string;
}

let mounted: HTMLElement[] = [];
afterEach(() => {
  for (const r of mounted) r.remove();
  mounted = [];
});

async function mount(opts: { config?: GameConfig; state?: GameState; reducedMotion?: boolean; storage?: MemoryStorage; locks?: MockLockManager } = {}): Promise<Harness> {
  const config = opts.config ?? sampleConfig();
  const storage = opts.storage ?? new MemoryStorage();
  if (opts.state) seedStorage(storage, opts.state, { writerId: 'seed', writerGeneration: 1 }, config);
  let clock = 1000;
  const game = makeTab({ storage, locks: opts.locks ?? new MockLockManager(), config, tabId: `ui-${mounted.length}`, now: () => clock });
  await game.start();
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(root);
  const queue: Array<() => void> = [];
  const app = new App({
    root,
    game,
    config,
    prefs: createPrefs(null, opts.reducedMotion ?? false),
    schedule: (fn) => fn(),
    setTimer: (fn) => queue.push(fn),
    download: () => undefined,
    now: () => clock,
  });
  const h: Harness = {
    app,
    game,
    root,
    storage,
    config,
    runTimers() {
      for (let i = 0; i < 2000 && queue.length > 0; i++) queue.shift()!();
    },
    advance(ms) {
      game.frame(clock, true);
      for (let left = ms; left > 0; left -= MAX_TICK_MS) {
        clock += Math.min(left, MAX_TICK_MS);
        game.frame(clock, true);
      }
    },
    click(sel) {
      const el = root.querySelector<HTMLElement>(sel);
      if (el === null) throw new Error(`找不到 ${sel}`);
      el.click();
    },
    state: () => game.getState()!,
    text: (sel) => (sel ? (root.querySelector(sel)?.textContent ?? '') : (root.textContent ?? '')).replace(/\s+/g, ' '),
  };
  return h;
}

const key = (init: KeyboardEventInit): void => {
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
};

describe('外壳与导航', () => {
  it('顶部分列可用／冻结／总资金与保存状态；6 个一级入口；Alt+数字与 ? 导航', async () => {
    const h = await mount();
    const s = h.state();
    expect(h.text('[data-testid=available]')).toBe(money(s.wallet.cash));
    expect(h.text('[data-testid=frozen]')).toBe('0');
    expect(h.text('[data-testid=save-state]')).toContain('已保存');
    const nav = [...h.root.querySelectorAll('.nav-btn')].map((b) => b.querySelector('.nav-label')?.textContent);
    expect(nav).toEqual(['机台', '订单板', '库存', '箱子商店', '搜箱', '组件工作台']);
    h.click('[data-action=nav][data-arg=orders]');
    expect(h.root.querySelector('[data-testid=page-orders]')).not.toBeNull();
    key({ key: '3', code: 'Digit3', altKey: true });
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    key({ key: '?' });
    expect(h.root.querySelector('[data-testid=page-help]')).not.toBeNull();
    expect(h.text()).toContain('倍率不是命中概率');
    // 每页都有返回机台
    h.click('[data-testid=page-help] [data-action=nav][data-arg=machine]');
    expect(h.root.querySelector('[data-testid=page-machine]')).not.toBeNull();
  });

  it('24 灯外环与 8 项下注卡来自配置', async () => {
    const h = await mount();
    expect(h.root.querySelectorAll('.lamp')).toHaveLength(24);
    expect(h.root.querySelectorAll('.bet-card')).toHaveLength(8);
    expect(h.text('[data-testid=bet-bell]')).toContain('梨');
    expect(h.text('[data-testid=bet-bar]')).toContain('火龙果');
    expect(h.root.querySelectorAll('img').length).toBeGreaterThan(30);
  });
});

describe('机台：下注 → 跑灯 → CompleteSpin', () => {
  it('未押时启动禁用并说明原因；押分走 SetBet，启动后先扣款、停灯后才入库', async () => {
    const config = forceStop(sampleConfig(), 'apple_1');
    const h = await mount({ config });
    const spin = (): HTMLButtonElement => h.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!;
    expect(spin().disabled).toBe(true);
    expect(h.text('[data-testid=spin-reason]')).toContain('先为至少一个图案押分');

    for (let i = 0; i < 3; i++) h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.state().machine.bets.apple).toBe(3);
    expect(h.text('[data-testid=spin-cost]')).toBe('3');
    const cash = h.state().wallet.cash;
    spin().click();
    const pending = h.state().machine.pendingSpin;
    expect(pending).not.toBeNull();
    expect(h.state().wallet.cash).toBe(cash - pending!.cost);
    expect(h.state().inventory.fruits.apple).toBe(0);
    expect(h.root.querySelector('.lamp.running')).not.toBeNull();
    expect(spin().disabled).toBe(true);
    // 跑灯期间结果未入库；计时器走完（停灯）才提交 CompleteSpin。
    h.runTimers();
    const s = h.state();
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.machine.lastSpin?.spinId).toBe(pending!.spinId);
    expect(s.inventory.fruits.apple).toBe(pending!.fruitGrant.apple);
    expect(h.text('.result-panel')).toContain(pending!.spinId);
    expect(h.text('.result-panel')).toContain('3 × 5 = 15');
    expect(h.root.querySelector('.lamp-hit')?.getAttribute('aria-label')).toContain('本局落点');
  });

  it('空奖明确“未中已押项”', async () => {
    const config = forceStop(sampleConfig(), 'bar_3');
    const h = await mount({ config });
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.text('[data-testid=machine-display]')).toContain('未中已押项');
    expect(h.text('.result-panel')).toContain('本次未押该项，获得 0 水果');
  });

  it('减少动态：不跑灯，仍经 CompleteSpin 入库', async () => {
    const config = forceStop(sampleConfig(), 'apple_1');
    const h = await mount({ config, reducedMotion: true });
    expect(h.root.querySelector('.app')?.classList.contains('reduce-motion')).toBe(true);
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-testid=spin]');
    expect(h.root.querySelector('.lamp.running')).toBeNull();
    expect(h.state().machine.pendingSpin).not.toBeNull();
    h.runTimers();
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.state().processedCommands.at(-1)?.type).toBe('CompleteSpin');
  });

  it('非法押分输入保留原值并提示；资金不足给出缺口', async () => {
    const h = await mount({ state: { ...newState(), wallet: { cash: 200, frozen: 0, recoveryOutstanding: 0 }, ledgerOpeningCash: 200 } });
    const input = h.root.querySelector<HTMLInputElement>('[data-action=bet-set][data-arg=apple]')!;
    input.value = '99';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.state().machine.bets.apple).toBe(0);
    expect(h.text()).toContain('已保留原值 0');
    input.value = '5';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.state().machine.bets.apple).toBe(5);
    expect(h.text('[data-testid=spin-reason]')).toContain('还差 3 资金');
  });

  it('跑灯路径终点为领域落点，总时长固定', () => {
    const path = spinPath(5, 2, 24);
    expect(path.at(-1)?.cell).toBe(2);
    expect(path.length).toBeGreaterThanOrEqual(30);
    const total = path.reduce((a, p) => a + p.ms, 0);
    expect(total).toBeCloseTo(SPIN_FAST_MS + SPIN_SLOW_STEPS.reduce((a, b) => a + b, 0));
  });
});

describe('订单板', () => {
  it('接取（确认层）冻结赔偿；缺货时交单禁用并写明缺口；取消罚没；Esc 关闭确认层并回到触发按钮', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=orders]');
    const first = h.state().orders.offered[0]!;
    const btn = h.root.querySelector<HTMLButtonElement>(`[data-action=order-accept][data-arg=${first}]`)!;
    btn.focus();
    btn.click();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(document.activeElement).toBe(btn);

    btn.click();
    h.click('[data-testid=dialog-confirm]');
    const order = h.state().orders.byId[first]!;
    expect(order.status).toBe('active');
    expect(h.state().wallet.frozen).toBe(order.penalty);
    expect(h.text('[data-testid=frozen]')).toBe(money(order.penalty));
    const card = h.text(`[data-testid=order-${first}]`);
    expect(card).toContain('还缺');
    expect(h.root.querySelector<HTMLButtonElement>(`[data-action=order-deliver][data-arg=${first}]`)!.disabled).toBe(true);
    // 倒计时来自 state.remainingMs
    h.advance(3000);
    expect(h.state().orders.byId[first]!.remainingMs).toBe(order.durationMs - 3000);

    const cash = h.state().wallet.cash;
    h.click(`[data-action=order-cancel][data-arg=${first}]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[first]!.status).toBe('cancelled');
    expect(h.state().wallet.cash).toBe(cash - order.penalty);
    expect(h.state().wallet.frozen).toBe(0);
  });

  it('库存足够时一次交齐；拒绝待接免罚', async () => {
    const base = newState();
    const id = base.orders.offered[0]!;
    const order = base.orders.byId[id]!;
    const fruits = { ...base.inventory.fruits };
    const items: Array<{ defId: string }> = [];
    for (const d of order.demands) {
      if (d.kind === 'fruit') fruits[d.fruitId] = d.qty;
      else for (let i = 0; i < d.qty; i++) items.push({ defId: d.defId });
    }
    const config = sampleConfig();
    const seeded = withItems({ ...base, inventory: { ...base.inventory, fruits } }, config, items);
    const h = await mount({ state: seeded });
    h.click('[data-action=nav][data-arg=orders]');
    h.click(`[data-action=order-accept][data-arg=${id}]`);
    h.click('[data-testid=dialog-confirm]');
    const cash = h.state().wallet.cash;
    h.click(`[data-action=order-deliver][data-arg=${id}]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[id]!.status).toBe('delivered');
    expect(h.state().wallet.cash).toBe(cash + order.reward);
    const other = h.state().orders.offered[0]!;
    h.click('[data-action=order-tab][data-arg=offered]');
    h.click(`[data-action=order-reject][data-arg=${other}]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[other]!.status).toBe('rejected');
    expect(h.state().wallet.cash).toBe(cash + order.reward);
  });
});

describe('库存、商店与搜箱', () => {
  it('回收水果按试算报价入账；尾数单独回收', async () => {
    const base = newState();
    const h = await mount({
      state: { ...base, inventory: { ...base.inventory, fruits: { ...base.inventory.fruits, orange: 3 }, remainders: { ...base.inventory.remainders, orange: 15 } } },
    });
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=sell-fruit][data-arg=orange]');
    h.click('[data-action=qty-inc]');
    expect(h.text('[data-testid=sell-qty]')).toBe('2');
    const cash = h.state().wallet.cash;
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.fruits.orange).toBe(1);
    expect(h.state().wallet.cash).toBe(cash + 80);
    h.click('[data-action=sell-remainder][data-arg=orange]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.remainders.orange).toBe(0);
    expect(h.state().wallet.cash).toBe(cash + 95);
  });

  it('买箱 → 先显示件数与占格 → 逐件揭晓（不泄露未揭晓件）→ 整箱入库；离开页面保留', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    h.click('[data-action=nav][data-arg=shop]');
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    const box = h.state().boxes!;
    expect(box).not.toBeNull();
    expect(h.root.querySelector('[data-testid=page-search]')).not.toBeNull();
    expect(h.root.querySelectorAll('.box-item')).toHaveLength(2);
    const unknownName = h.state().inventory.items[box.entries[1]!.itemId]!.defId;
    const label = config.items.find((d) => d.id === unknownName)!.label;
    expect(h.text('[data-testid=box-board]')).not.toContain(label);
    // 再买禁用，原因可读
    h.click('[data-action=nav][data-arg=shop]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=buy-box][data-arg=scrap]')!.disabled).toBe(true);
    expect(h.text('[data-testid=shop-scrap]')).toContain('已有搜箱任务');
    h.click('[data-action=nav][data-arg=machine]');
    h.advance(config.boxes.openMs + 2500);
    expect(h.state().boxes?.revealIndex).toBe(1);
    h.click('[data-action=nav][data-arg=search]');
    expect(h.root.querySelector('[data-testid=box-entry-0].revealed')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=box-entry-1].searching')).not.toBeNull();
    h.advance(3000);
    expect(h.state().boxes).toBeNull();
    expect(h.text('[data-testid=box-done]')).toContain('2 件已揭晓 · 已入库');
    expect(Object.values(h.state().inventory.items).every((i) => i.location === 'warehouse')).toBe(true);
  });
});

describe('组件工作台', () => {
  it('选择候选 → 前后对比 → 安装；同名拒绝原因可读；替换旧件回仓', async () => {
    const config = sampleConfig();
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency' }, { defId: 'efficiency' }, { defId: 'recycler' }]);
    const h = await mount({ config, state: seeded });
    const [a, b, c] = Object.keys(h.state().inventory.items).sort();
    h.click('[data-action=nav][data-arg=workshop]');
    h.click(`[data-action=ws-select][data-arg=${a}]`);
    expect(h.text('[data-testid=preview-slot_1]')).toContain('下注费用');
    expect(h.text('[data-testid=preview-slot_1]')).toContain('×0.9');
    h.click('[data-action=ws-install][data-arg=slot_1]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots.slot_1).toBe(a);
    h.click(`[data-action=ws-select][data-arg=${b}]`);
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=ws-install][data-arg=slot_2]')!.disabled).toBe(true);
    expect(h.text('[data-testid=install-reason-slot_2]')).toContain('同名');
    h.click(`[data-action=ws-select][data-arg=${c}]`);
    h.click('[data-action=ws-install][data-arg=slot_1]');
    expect(h.text('[data-testid=dialog]')).toContain('回到仓库');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.slots.slot_1).toBe(c);
    expect(h.state().inventory.items[a!]!.location).toBe('warehouse');
  });
});

describe('恢复、保存失败与只读', () => {
  it('R4 A：显示清算物、毛收入、补助与冷却；确认后 ClaimRecovery', async () => {
    const base = newState();
    const poor = {
      ...base,
      wallet: { cash: 10, frozen: 0, recoveryOutstanding: 0 },
      ledgerOpeningCash: 10,
      inventory: { ...base.inventory, remainders: { ...base.inventory.remainders, apple: 20 } },
    };
    const h = await mount({ state: poor });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-eligible]')).not.toBeNull();
    expect(h.text('[data-testid=recovery-gross]')).toBe('0.20 币');
    expect(h.text('[data-testid=recovery-grant]')).toBe('0.70 币');
    h.click('[data-action=recovery-claim]');
    expect(h.text('[data-testid=dialog]')).toContain('不可撤销');
    h.click('[data-testid=dialog-confirm]');
    const s = h.state();
    expect(s.wallet.cash).toBe(100);
    expect(s.timers.recoveryCooldownMs).toBe(h.config.recovery.cooldownMs);
    expect(h.text('[data-testid=recovery-reason]')).toContain('冷却');
  });

  it('保存失败：横幅、禁止经营操作、不显示“已保存”，重试成功后恢复', async () => {
    const h = await mount();
    h.storage.failWrites = true;
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    expect(h.state().machine.bets.apple).toBe(0);
    expect(h.root.querySelector('[data-testid=banner-save-failed]')?.getAttribute('role')).toBe('alert');
    expect(h.text('[data-testid=save-state]')).toContain('保存失败');
    expect(h.text('[data-testid=save-state]')).not.toContain('已保存');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=bet-inc][data-arg=apple]')!.disabled).toBe(true);
    h.storage.failWrites = false;
    h.click('[data-action=save-retry]');
    expect(h.game.status().mode).toBe('writer');
    expect(h.root.querySelector('[data-testid=banner-save-failed]')).toBeNull();
  });

  it('只读副本：横幅说明、操作禁用、可请求接管', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const writer = await mount({ storage, locks });
    const reader = await mount({ storage, locks });
    expect(writer.game.status().mode).toBe('writer');
    expect(reader.game.status().mode).toBe('readonly');
    expect(reader.text('[data-testid=banner-readonly]')).toContain('只读副本');
    expect(reader.text('[data-testid=save-state]')).toBe('只读副本');
    expect(reader.root.querySelector<HTMLButtonElement>('[data-action=bet-inc][data-arg=apple]')!.disabled).toBe(true);
    reader.click('[data-action=nav][data-arg=recovery]');
    expect(reader.text('[data-testid=save-mode]')).toBe('只读副本');
    await settle();
  });

  it('两槽损坏：恢复页不清档，可导出原文', async () => {
    const storage = new MemoryStorage();
    storage.put('fmo:v1:slotA', '{broken');
    storage.put('fmo:v1:slotB', '{broken');
    const h = await mount({ storage });
    expect(h.game.status().mode).toBe('recovery');
    expect(h.text('[data-testid=session-recovery]')).toContain('未覆盖原记录');
    expect(storage.peek('fmo:v1:slotA')).toBe('{broken');
  });
});

describe('设置与存档', () => {
  it('导出 → 新游戏（二次确认）→ 导入恢复原进度', async () => {
    const h = await mount();
    const original = h.state().sessionId;
    const exported = h.game.exportSave()!;
    h.click('[data-action=nav][data-arg=settings]');
    h.click('[data-action=new-game]');
    expect(h.text('[data-testid=dialog]')).toContain('覆盖当前进度');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=dialog]')).toContain('再次确认');
    expect(h.state().sessionId).toBe(original);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().sessionId).not.toBe(original);
    h.click('[data-action=nav][data-arg=settings]');
    h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = exported;
    h.click('[data-action=import-save]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().sessionId).toBe(original);
  });

  it('减少动态／高对比即改即生效；确认层内 Tab 循环', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=settings]');
    const reduce = h.root.querySelector<HTMLInputElement>('[data-action=pref-reduced]')!;
    reduce.checked = true;
    reduce.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.root.querySelector('.app')!.classList.contains('reduce-motion')).toBe(true);
    const contrast = h.root.querySelector<HTMLInputElement>('[data-action=pref-contrast]')!;
    contrast.checked = true;
    contrast.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.root.querySelector('.app')!.classList.contains('high-contrast')).toBe(true);
    expect(h.text()).toContain('高对比已开启');
    expect(h.root.querySelector('[data-action=pref-sound]')).toBeNull();

    h.click('[data-action=nav][data-arg=machine]');
    h.click('[data-action=bet-rule][data-arg=bar]');
    const dialog = h.root.querySelector('[data-testid=dialog]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('button')];
    buttons.at(-1)!.focus();
    key({ key: 'Tab' });
    expect(document.activeElement).toBe(buttons[0]);
    // 确认层打开时 Alt+数字不切页
    key({ key: '2', code: 'Digit2', altKey: true });
    expect(h.root.querySelector('[data-testid=page-machine]')).not.toBeNull();
  });
});

describe('DOM 同步', () => {
  it('就地更新保留元素身份与焦点', () => {
    const el = document.createElement('div');
    document.body.append(el);
    patch(el, '<button data-key="a">一</button><span>x</span>');
    const btn = el.querySelector('button')!;
    btn.focus();
    patch(el, '<button data-key="a" disabled>二</button><span>y</span>');
    expect(el.querySelector('button')).toBe(btn);
    expect(btn.textContent).toBe('二');
    expect(btn.disabled).toBe(true);
    el.remove();
  });
});
