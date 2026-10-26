// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { completed118 } from './first-repair-helpers';
import { mount, openMachine, setHidden } from './t6-helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { StoryPlayer } from '../src/ui/prologue-player';
import { GATE_SHOT } from '../src/ui/views/prologue';
import { makeTab, MockLockManager, settle } from './t5-helpers';

describe('#118 R2 ongoing first-fruit presentation', () => {
  it.each(['readonly', 'verify', 'save-failed'] as const)('revokes entered06 on %s before manual/timed/hidden continuation', async mode => {
    const locks = new MockLockManager();
    const h = await mount({ state: completed118().s(), locks }); openMachine(h);
    h.click('[data-action=repair-story]');
    expect(h.text('#prologue-title')).toBe('真水果');
    const before = structuredClone(h.state());
    let broken = false;
    let other: ReturnType<typeof makeTab> | null = null;
    if (mode === 'readonly') {
      locks.crash();
      other = makeTab({ storage: h.storage, locks, tabId: 'new-owner' }); await other.start();
      h.game.dispatch({ type: 'Noop' }); // 持久化fencing检测新代次，旧写者正式失权。
    }
    else {
      h.storage.onWrite = k => {
        if (k !== SAVE_KEYS.slotA && k !== SAVE_KEYS.slotB) return 'ok';
        if (mode === 'save-failed') return 'fail';
        broken = true; return 'throw-after-write';
      };
      h.storage.onRead = (k, value) => { if (broken && (k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB)) throw new Error('readback'); return value; };
      h.game.dispatch({ type: 'Noop' });
    }
    expect(h.game.status().mode).toBe(mode);
    expect(h.text('#prologue-title')).not.toBe('真水果');
    h.click('[data-testid=prologue-prev]'); h.click('[data-testid=prologue-next]');
    setHidden(true); setHidden(false); h.runTimers();
    expect(h.text()).not.toContain('首次校准完成');
    expect(h.state().inventory).toEqual(before.inventory);
    expect(h.state().firstRepair).toEqual(before.firstRepair);
    h.storage.onWrite = null; h.storage.onRead = null;
    if (mode === 'readonly') { other!.close(); await settle(); await h.game.requestTakeover(); }
    else if (mode === 'verify') h.game.reconcile();
    else h.game.retrySave();
    expect(h.game.status().mode).toBe('writer');
    h.click('[data-testid=prologue-prev]'); h.click('[data-testid=prologue-next]');
    expect(h.text('#prologue-title')).toBe('真水果'); h.runTimers();
    expect(h.text('#prologue-title')).toBe('首次校准完成');
    expect(h.state().inventory).toEqual(before.inventory);
    expect(h.state().firstRepair).toEqual(before.firstRepair);
    h.game.close();
  });

  it.each(['next', 'prev', 'hidden', 'timer', 'end'] as const)('checks facts independently on %s without an App notification', path => {
    let facts: { fruitLanded: boolean; selfTasted: boolean } | null = { fruitLanded: true, selfTasted: false };
    const timers: Array<() => void> = [];
    const p = new StoryPlayer('first', { facts: () => facts, now: () => 0, timer: fn => timers.push(fn), onChange: () => {} });
    p.resumeFruit(); expect(p.view().shot).toBe(GATE_SHOT + 1);
    if (path === 'end') { p.next(); expect(p.view().phase).toBe('end'); }
    if (path === 'hidden') p.pause('hidden');
    facts = null;
    if (path === 'next') p.next();
    if (path === 'prev') p.prev();
    if (path === 'hidden') p.resumeFromHidden();
    if (path === 'timer') for (const fn of timers.splice(0)) fn();
    expect(p.view()).toMatchObject({ phase: 'gate', shot: GATE_SHOT, playing: false });
    facts = { fruitLanded: true, selfTasted: false }; p.resumeFruit();
    expect(p.view()).toMatchObject({ phase: 'play', shot: GATE_SHOT + 1 });
    facts = { fruitLanded: false, selfTasted: false }; // 合法售空/legacy也撤回，非仅检查null。
    expect(p.view().phase).toBe('gate'); p.dispose();
  });

  it('keeps explicitly labelled replay independent of current first-fruit permission', () => {
    const p = new StoryPlayer('replay', { facts: () => null, now: () => 0, timer: () => {}, onChange: () => {} });
    for (let i = 0; i <= GATE_SHOT; i++) p.next();
    p.more(); expect(p.view()).toMatchObject({ mode: 'replay', shot: GATE_SHOT + 1, phase: 'play' });
    p.next(); expect(p.view().shot).toBe(GATE_SHOT + 3); p.dispose();
  });
});
