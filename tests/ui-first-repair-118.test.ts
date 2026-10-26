// @vitest-environment happy-dom
// 原生App可信handler＋内存双槽；几何、真实浏览器/Web Locks由统筹取证。
import { describe, expect, it } from 'vitest';
import { tutorialFacts } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { fresh118, bought118, ready118 } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';

describe('#118 native first repair UI', () => {
  it('refunded teaching coin exposes reinsertion in the current card and preserves calibration cancellation', async () => {
    const d = ready118(); d.ok({ type: 'WithdrawCoins' });
    const h = await mount({ state: d.s() }); openMachine(h);
    const current = '.repair-current-action ';
    expect(h.root.querySelector<HTMLButtonElement>(current + '[data-testid=repair-insert]')?.disabled).toBe(false);
    h.click(current + '[data-testid=repair-insert]');
    expect(h.state().machine.credit!.value).toEqual({ num: 100, den: 1 });
    h.click(current + '[data-testid=repair-calibrate]'); h.click('[data-testid=dialog-cancel]');
    expect(tutorialFacts(h.state()).paid).toBe(false);
    expect(h.state().machine.credit!.value).toEqual({ num: 100, den: 1 });
    h.click(current + '[data-testid=repair-calibrate]'); h.click('[data-testid=dialog-confirm]');
    expect(tutorialFacts(h.state())).toMatchObject({ paid: true, completed: false });
    h.game.close();
  });

  it('natural new game → three repairs → real coin → cancelled/confirmed calibration → 06, no07', async () => {
    const h = await mount({ prologueSeen: false });
    expect(h.state().firstRepair.mode).toBe('required');
    h.click('[data-testid=prologue-start]');
    h.runTimers(); h.click('[data-testid=prologue-to-machine]');
    expect(h.state().customers.started).toBe(false);
    h.click('button[data-testid=repair-part-power]');
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-cancel]');
    expect(h.state().wallet.cash).toBe(8000);
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(6800);
    while (h.state().boxes) h.advance(1000);
    openMachine(h);
    h.click('button[data-testid=repair-part-drive]');
    h.click('[data-testid=repair-insert]');
    h.click('button[data-testid=repair-part-dispense]');
    expect(h.state().wallet.cash).toBe(6700); expect(h.state().inventory.fruits.apple).toBe(0);
    h.click('[data-testid=repair-calibrate]'); h.click('[data-testid=dialog-cancel]');
    expect(h.state().machine.credit!.value).toEqual({ num: 100, den: 1 });
    h.click('[data-testid=repair-calibrate]'); h.click('[data-testid=dialog-confirm]');
    expect(tutorialFacts(h.state())).toMatchObject({ paid: true, completed: false });
    h.click('[data-testid=repair-complete]');
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(h.text('#prologue-title')).toBe('真水果');
    expect(h.root.querySelector('[data-testid=prologue-next]')).toBeNull();
    h.runTimers();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.state().inventory.fruits.apple).toBe(20);
    h.game.close();
  });

  it('custody lists an absent inventory original and confirmation cancel costs nothing', async () => {
    const d = bought118(); d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const h = await mount({ state: d.s() }); openMachine(h);
    expect(h.text()).toContain('原件在旧货铺保管');
    h.click('[data-testid=repair-reclaim-power]');
    expect(h.text('[data-testid=dialog]')).toContain('9.60');
    h.click('[data-testid=dialog-cancel]');
    expect(h.state().wallet.cash).toBe(7760); expect(h.state().inventory.items.it_000002).toBeUndefined();
    h.click('[data-testid=repair-reclaim-power]'); h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(6800); expect(h.state().inventory.items.it_000002?.defId).toBe('enclosed_switching_psu');
    h.game.close();
  });

  it('failed calibration never publishes fruit; retry/refresh completes saved pending once', async () => {
    const h = await mount({ state: ready118().s() }); openMachine(h);
    h.storage.onWrite = k => k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB ? 'fail' : 'ok';
    h.click('[data-testid=repair-calibrate]'); h.click('[data-testid=dialog-confirm]');
    expect(tutorialFacts(h.state())).toMatchObject({ paid: false, completed: false });
    expect(h.state().machine.credit!.value.num).toBe(100);
    h.storage.onWrite = null; h.game.retrySave();
    h.click('[data-testid=repair-calibrate]'); h.click('[data-testid=dialog-confirm]');
    const storage = h.storage; h.game.close();
    const b = await mount({ storage }); b.runTimers(); openMachine(b);
    expect(b.state().inventory.fruits.apple).toBe(20); expect(b.text()).toContain('首次校准已提交'); b.game.close();
  });

  it('default fresh required blocks optional direct Game/customer actions', async () => {
    const h = await mount({ state: fresh118() }); openMachine(h);
    expect(h.game.dispatch({ type: 'StartCustomerFlow' })).toMatchObject({ ok: false, reason: 'E_FIRST_REPAIR_REQUIRED' });
    expect(h.game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' })).toMatchObject({ ok: false, reason: 'E_FIRST_REPAIR_REQUIRED' });
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=repair-insert]')!.disabled).toBe(true); h.game.close();
  });

  it('after withdrawing the teaching coin, the quick action asks to insert again', async () => {
    const h = await mount({ state: ready118().s() }); openMachine(h);
    h.click('[data-testid=repair-withdraw]');
    const quick = h.root.querySelector('[data-testid=first-repair] .repair-current-action');
    expect(quick?.querySelector('[data-testid=repair-insert]')).not.toBeNull();
    expect(quick?.querySelector('[data-testid=repair-calibrate]')).toBeNull();
    h.game.close();
  });
});
