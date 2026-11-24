// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mount, openMachine, key } from './t6-helpers';
import type { Harness } from './t6-helpers';
import { completed118 } from './first-repair-helpers';
import { makeTab, MockLockManager, settle } from './t5-helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { sampleConfig } from './helpers';

const config = () => { const c = sampleConfig(); c.features.customerFlow = false; return c; };
const absent = (h: Harness) => expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
function experience(h: Harness) {
  h.click('[data-action=nav][data-arg=help]');
  h.click('[data-action=prologue-experience]');
  expect(h.text('#prologue-title')).toBe('挂招牌');
}
/** 推进到 05 停点即停：自动交接会在短淡出后回店铺，停点卡片仍按真实事实核对。 */
function toGate(h: Harness) {
  for (let i = 0; i < 500; i++) {
    if (h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase') === 'gate') return;
    if (h.queue.length === 0) break;
    h.queue.shift()!();
  }
}
function manualFromRecord(h: Harness): void {
  const detail = h.root.querySelector<HTMLDetailsElement>('.m35-details')!;
  if (!detail.open) h.click('.m35-details > summary');
  h.click('[data-testid=machine-calibration]');
  expect(h.text('[data-testid=dialog]')).toContain('首次校准已提交');
  h.click('[data-action=repair-story]');
  expect(h.app.ui.dialog).toBeNull(); // No retained modal may block fact recovery after 06 withdraws.
}
async function manual() {
  const h = await mount({ state: completed118().s(), config: config() });
  h.runTimers(); absent(h); // 已播自动06，再走真实手动按钮。
  openMachine(h); manualFromRecord(h);
  expect(h.text('#prologue-title')).toBe('真水果');
  return h;
}
function fail(h: Harness) {
  h.storage.onWrite = k => k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB ? 'fail' : 'ok';
  h.game.dispatch({ type: 'Noop' });
  expect(h.game.status().mode).toBe('save-failed'); absent(h);
}
function recover(h: Harness) {
  h.storage.onWrite = null; h.game.retrySave();
  expect(h.game.status().mode).toBe('writer');
}

describe('#39 round2 cancellation and eligibility explanation', () => {
  it.each(['button', 'escape'] as const)('new explicit skip (%s) cancels withdrawn manual06, but voluntary replay remains possible', async how => {
    const h = await manual(); const before = structuredClone(h.state()); fail(h);
    experience(h);
    if (how === 'button') h.click('[data-action=prologue-skip]'); else key({ key: 'Escape' });
    absent(h); recover(h); absent(h); h.runTimers(); absent(h);
    expect(h.state()).toEqual(before);
    openMachine(h); manualFromRecord(h);
    expect(h.text('#prologue-title')).toBe('真水果');
    h.runTimers(); absent(h); expect(h.state()).toEqual(before); h.game.close();
  });
  it('an uncancelled manual06 still resumes after save recovery despite already-seen preference', async () => {
    const h = await manual(); const before = structuredClone(h.state()); fail(h); recover(h);
    expect(h.text('#prologue-title')).toBe('真水果'); h.runTimers(); absent(h);
    expect(h.state()).toEqual(before); h.game.close();
  });
  it('replacement story owns the next presentation; returning from its gate cannot revive older manual06', async () => {
    const h = await manual(); const before = structuredClone(h.state()); fail(h);
    experience(h); toGate(h);
    expect(h.text('#prologue-title')).toBe('开台准备已完成');
    h.click('[data-action=prologue-exit]'); recover(h); absent(h);
    expect(h.state()).toEqual(before); h.game.close();
  });
  it('a different session invalidates withdrawn intent even if the old save later returns', async () => {
    const locks = new MockLockManager();
    const h = await mount({ state: completed118().s(), config: config(), locks });
    h.runTimers(); openMachine(h); manualFromRecord(h);
    const old = h.game.exportSave()!;
    locks.crash(); const other = makeTab({ storage: h.storage, locks, config: h.config, tabId: 'replacement' });
    await other.start(); h.game.dispatch({ type: 'Noop' });
    expect(h.game.status().mode).toBe('readonly'); absent(h);
    expect(other.startNewGame({ confirmed: true }).outcome).toBe('committed');
    h.game.refresh(); expect(h.state().sessionId).not.toBe('repair-test');
    expect(other.importSave(old).outcome).toBe('committed'); h.game.refresh();
    expect(h.state().sessionId).toBe('repair-test');
    other.close(); await settle(); await h.game.requestTakeover(); absent(h);
    openMachine(h); manualFromRecord(h); expect(h.text('#prologue-title')).toBe('真水果');
    h.game.close();
  });
  it.each(['readonly', 'save-failed', 'verify'] as const)('20 apples with %s explains the session block, retains safe exit and never requests repair', async mode => {
    const h = await mount({ state: completed118().s(), config: config(), ...(mode === 'readonly' ? { locks: null } : {}) });
    h.runTimers();
    if (mode !== 'readonly') {
      let broken = false;
      h.storage.onWrite = k => {
        if (k !== SAVE_KEYS.slotA && k !== SAVE_KEYS.slotB) return 'ok';
        if (mode === 'save-failed') return 'fail';
        broken = true; return 'throw-after-write';
      };
      h.storage.onRead = (k, v) => { if (broken && (k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB)) throw new Error('readback'); return v; };
      h.game.dispatch({ type: 'Noop' });
    }
    expect(h.game.status().mode).toBe(mode); const before = structuredClone(h.state());
    experience(h); toGate(h);
    expect(h.text('#prologue-title')).toBe('开台准备已完成');
    expect(h.text('[data-testid=prologue-gate]')).toContain('20');
    expect(h.text('[data-testid=prologue-gate]')).toContain(h.ctx().block);
    expect(h.text('[data-testid=prologue-gate]')).not.toContain('没有可用于');
    expect(h.root.querySelector('[data-action=prologue-to-machine]')).toBeNull();
    h.click('[data-action=prologue-exit]'); absent(h); expect(h.state()).toEqual(before);
    h.storage.onRead = null; h.storage.onWrite = null; h.game.close();
  });
  it.each([0, 20])('writer with %i apples distinguishes empty stock from eligible06', async apples => {
    const d = completed118(); if (!apples) d.ok({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    const h = await mount({ state: d.s(), config: config() }); h.runTimers();
    const before = structuredClone(h.state()); experience(h);
    for (let i = 0; i < 200; i++) {
      const p = h.root.querySelector<HTMLElement>('[data-testid=prologue]');
      if (p === null || p.getAttribute('data-shot') === '06' || p.getAttribute('data-phase') === 'gate' || h.queue.length === 0) break;
      h.queue.shift()!();
    }
    if (apples) expect(h.text('#prologue-title')).toBe('真水果');
    else {
      expect(h.text('#prologue-title')).toBe('开台准备已完成');
      expect(h.text('[data-testid=prologue-gate]')).toContain('没有可用于');
      expect(h.root.querySelector('[data-action=prologue-to-machine]')).toBeNull();
    }
    expect(h.state()).toEqual(before); h.game.close();
  });
});
