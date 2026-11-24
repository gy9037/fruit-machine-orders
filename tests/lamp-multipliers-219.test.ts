// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createPrefs, UI_PREFS_KEY } from '../src/app/prefs';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { mount, newState, openMachine } from './t6-helpers';

const toggle = '[data-testid=lamp-multipliers-toggle]';

describe('#219 灯盘外围倍率显示偏好', () => {
  it('小图标内×3常驻：默认仅内标，开启后仅大图标外围增加，切页/刷新后保持', async () => {
    const h = await mount({ state: newState() }); openMachine(h);
    const inside = (root: HTMLElement) => {
      const small = [...root.querySelectorAll('.m35-lamp.icon-sm:not(.m35-luck)')];
      expect(small.length).toBeGreaterThan(0);
      for (const lamp of small) {
        expect(lamp.querySelector('.m35-lamp-inner-mult')?.textContent).toBe('×3');
        expect(lamp.querySelector('.m35-lamp-mult')).toBeNull();
      }
    };
    inside(h.root); expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
    h.click(toggle); inside(h.root); expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(15);
    h.app.navigate('inventory'); h.app.navigate('machine');
    inside(h.root); expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(15);
    h.app.dispose();
    const reload = await mount({ storage: h.storage }); openMachine(reload);
    inside(reload.root); expect(reload.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(15);
    reload.click(toggle); reload.app.navigate('scene'); reload.app.navigate('machine');
    inside(reload.root); expect(reload.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
  });

  it('无收获记录时左读数为0000，显示操作不改游戏状态', async () => {
    const h = await mount({ state: newState() }); openMachine(h);
    const before = structuredClone(h.state());
    expect(h.text('[data-testid=machine-harvest-readout]')).toBe('0000');
    expect(h.root.querySelector('[data-testid=machine-harvest-readout]')?.getAttribute('aria-label')).toBe('尚无收获记录');
    h.click(toggle); expect(h.state()).toEqual(before);
  });
  it('旧/损坏偏好默认隐藏；显式布尔值持久化且不写业务存档', () => {
    for (const raw of [null, '{}', 'broken', '{"showLampMultipliers":"true"}']) {
      const storage = new MemoryStorage();
      if (raw !== null) storage.put(UI_PREFS_KEY, raw);
      const prefs = createPrefs(storage, false);
      expect(prefs.get().showLampMultipliers).toBe(false);
      expect(prefs.set({ showLampMultipliers: true })).toBe(true);
      expect(createPrefs(storage, false).get().showLampMultipliers).toBe(true);
      expect(prefs.set({ music: 'off' })).toBe(true);
      expect(createPrefs(storage, false).get().showLampMultipliers).toBe(true);
      expect(prefs.set({ showLampMultipliers: false })).toBe(true);
      expect(createPrefs(storage, false).get().showLampMultipliers).toBe(false);
      expect(storage.keys()).toEqual([UI_PREFS_KEY]);
    }
  });

  it('黑栏开关默认关闭，开启逐格显示真实倍率，关闭/切页/重挂载保持', async () => {
    const h = await mount({ state: newState() }); openMachine(h);
    const state = structuredClone(h.state());
    const slots = [SAVE_KEYS.slotA, SAVE_KEYS.slotB].map(k => h.storage.peek(k));
    expect(h.root.querySelector('[data-slot=machine-settings]')!.querySelector(toggle)).not.toBeNull();
    expect(h.root.querySelector(toggle)!.getAttribute('aria-pressed')).toBe('false');
    expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
    h.click(toggle);
    expect(h.root.querySelector(toggle)!.getAttribute('aria-pressed')).toBe('true');
    expect(h.root.querySelector(toggle)!.textContent).toBe('显示图标倍率 · 开');
    for (const cell of h.config.machine.cells.filter(c => c.symbolId !== null)) {
      const lamp = h.root.querySelector(`.m35-lamp[data-cell-index="${cell.index}"]`)!;
      if(lamp.classList.contains('icon-sm')) {
        expect(lamp.querySelector('.m35-lamp-mult')).toBeNull();
        expect(lamp.querySelector('.m35-lamp-inner-mult')?.textContent).toBe(`×${cell.multiplier}`);
      } else expect(lamp.querySelector('.m35-lamp-mult')!.textContent).toBe(`×${cell.multiplier}`);
      expect(lamp.getAttribute('aria-label')).toContain(`×${cell.multiplier}`);
    }
    h.app.navigate('inventory'); h.app.navigate('machine');
    expect(h.root.querySelector(toggle)!.getAttribute('aria-pressed')).toBe('true');
    h.click(toggle);
    h.app.navigate('scene'); h.app.navigate('machine');
    expect(h.root.querySelector(toggle)!.getAttribute('aria-pressed')).toBe('false');
    expect(h.root.querySelector(toggle)!.textContent).toBe('显示图标倍率 · 关');
    expect(h.app.ui.toasts).toHaveLength(0);
    expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
    expect(h.state()).toEqual(state);
    expect([SAVE_KEYS.slotA, SAVE_KEYS.slotB].map(k => h.storage.peek(k))).toEqual(slots);
    h.app.dispose();
    const reloaded = await mount({ storage: h.storage }); openMachine(reloaded);
    expect(reloaded.root.querySelector(toggle)!.getAttribute('aria-pressed')).toBe('false');
    expect(reloaded.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
  });

  it('开奖中切换不改pending、押分、RNG、存档或最终结算；运行/中奖灯框保持', async () => {
    const initial = newState();
    const control = await mount({ state: structuredClone(initial) });
    const changed = await mount({ state: structuredClone(initial) });
    for (const h of [control, changed]) {
      openMachine(h);
      h.click('[data-testid=machine-coin-slot]'); h.click('[data-testid=credit-one]'); h.click('[data-testid=dialog-cancel]');
      h.click('[data-action=bet-inc][data-arg=apple]'); h.click('[data-testid=spin]');
      expect(h.state().machine.pendingSpin).not.toBeNull();
    }
    const before = structuredClone(changed.state());
    const slots = [SAVE_KEYS.slotA, SAVE_KEYS.slotB].map(k => changed.storage.peek(k));
    const running = changed.root.querySelectorAll('.lamp.running').length;
    expect(running).toBeGreaterThan(0);
    changed.click(toggle);
    expect(changed.root.querySelectorAll('.lamp.running')).toHaveLength(running);
    changed.click(toggle); changed.click(toggle);
    expect(changed.state()).toEqual(before);
    expect([SAVE_KEYS.slotA, SAVE_KEYS.slotB].map(k => changed.storage.peek(k))).toEqual(slots);
    control.runTimers(); changed.runTimers();
    expect(changed.state().machine.pendingSpin).toBeNull();
    expect(changed.state().machine.lastSpin).not.toBeNull();
    expect(changed.state()).toEqual(control.state());
    expect(changed.root.querySelectorAll('.lamp.is-hit').length).toBeGreaterThan(0);
  });

  it('偏好写入失败只在本页生效且告知，不使游戏进入保存失败', async () => {
    const h = await mount({ state: newState() }); openMachine(h);
    const before = structuredClone(h.state());
    h.storage.onWrite = key => key === UI_PREFS_KEY ? 'fail' : 'ok';
    h.click(toggle);
    expect(h.root.querySelector(toggle)!.getAttribute('aria-pressed')).toBe('true');
    expect(h.text()).toContain('仅本页有效');
    expect(h.state()).toEqual(before);
    expect(h.game.status().mode).toBe('writer');
    expect(createPrefs(h.storage, false).get().showLampMultipliers).toBe(false);
  });
});
