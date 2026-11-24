// @vitest-environment happy-dom
// 原生App可信handler＋内存双槽；几何、真实浏览器/Web Locks由统筹取证。
import { describe, expect, it } from 'vitest';
import { tutorialFacts } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { fresh118, bought118, ready118 } from './first-repair-helpers';
import { installRepairPart, mount, openMachine } from './t6-helpers';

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

  it('natural new game → 05 auto scene guide → machine → 12币配件箱 → 修理供电 → real coin/bet/spin 20 apples, no auto 06', async () => {
    const h = await mount({ prologueSeen: false, guide: true });
    expect(h.state().firstRepair.mode).toBe('required');
    h.runTimers();
    await Promise.resolve();
    // 05 播完自动回店铺，聚光引导指向机台；玩家点机台后再显示修理机器 0/3。
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')?.split(' || ')[0]).toBe('[data-testid=hs-machine]');
    h.click('[data-testid=hs-machine]');
    expect(h.app.ui.page).toBe('machine');
    expect(h.text('[data-testid=first-repair]')).toContain('修理机器 · 已修 0/2 · 待装运转');
    expect(h.state().customers.started).toBe(false);
    h.click('[data-testid=machine-workshop]');
    installRepairPart(h, 'drive');
    h.click('.ws-nav-back');
    (h.root.querySelector<HTMLElement>('[data-testid=hs-door]') ?? h.root.querySelector<HTMLElement>('[data-testid=quick-door]'))!.click();
    h.click('[data-testid=door-destination-shop]');
    h.click('[data-testid=shop-browse]');
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-cancel]');
    expect(h.state().wallet.cash).toBe(8000);
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(6800);
    expect(h.app.ui.page).toBe('search');
    while (h.state().boxes) h.advance(1000);
    h.click('.search-side-actions [data-action=nav][data-arg=workshop]');
    installRepairPart(h, 'power');
    expect(h.state().inventory.fruits.apple).toBe(0);
    h.click('.ws-nav-back');
    h.click('[data-testid=quick-machine]');
    h.click('[data-testid=machine-coin-slot]'); h.click('[data-testid=dialog-confirm]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(tutorialFacts(h.state())).toMatchObject({ paid: true, completed: false, fruitLanded: true });
    // 新教程首果不自动打断 4/4；06 只在主动回看时出现。
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    h.game.close();
  });

  it('custody lists an absent inventory original and confirmation cancel costs nothing', async () => {
    const d = bought118(); d.ok({ type: 'SellLowPrice', itemIds: ['it_000002'] });
    const h = await mount({ state: d.s() }); openMachine(h);
    expect(h.text()).toContain('原件在杂货铺保管');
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
    expect(b.state().inventory.fruits.apple).toBe(20);
    expect(b.root.querySelector('.machine-page [data-testid=first-repair]')).toBeNull();
    b.click('.m35-details > summary'); b.click('[data-testid=machine-calibration]');
    expect(b.text('[data-testid=dialog]')).toContain('首次校准已提交'); b.game.close();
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
