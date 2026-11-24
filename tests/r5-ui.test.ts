// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createPrefs } from '../src/app/prefs';
import { apply } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import { MemoryStorage } from '../src/persistence/storage';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { orderTitle } from '../src/ui/views/shell';
import { GATE_SHOT, PROLOGUE_SHOTS } from '../src/ui/views/prologue';
import { SEED, publicOrderConfig as sampleConfig } from './helpers';
import { key, mountHistorical as mount, newState } from './t6-helpers';

const noCustomerFlow = () => {
  const config = sampleConfig();
  config.features.customerFlow = false;
  return config;
};
import { MockLockManager, settle } from './t5-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { localDate } from '../src/app/local-date';

describe('R5 开场与临时修理铺', () => {
  it('九镜前五镜与键盘焦点；连续到停点、回到店里不改变资产；重进不弹，帮助可重看/结束回看', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ config: noCustomerFlow(), storage, prologueSeen: false });
    const state = structuredClone(h.state());
    expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(true);
    key({ altKey: true, key: '2', code: 'Digit2' });
    expect(h.app.ui.page).toBe('scene');
    key({ key: 'Tab' });
    expect(h.root.querySelector('[data-testid=prologue]')?.contains(document.activeElement)).toBe(true);
    for (const shot of PROLOGUE_SHOTS.slice(0, GATE_SHOT + 1)) {
      expect(h.text('#prologue-title')).toBe(shot.title);
      while (h.text('#prologue-title') === shot.title && h.queue.length) h.queue.pop()!();
    }
    // 05 播完自动回店铺，由聚光引导指向机台；资产不变。05 后先走短淡出，再撤层导航。
    h.runTimers();
    await Promise.resolve();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.app.ui.page).toBe('scene');
    expect(h.state()).toEqual(state);
    expect(createPrefs(storage, false).get().prologueSeen).toBe(true);
    expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(false);
    h.game.close();
    await settle();
    const again = await mount({ config: noCustomerFlow(), storage, prologueSeen: false });
    expect(again.root.querySelector('[data-testid=prologue]')).toBeNull();
    again.click('[data-action=nav][data-arg=help]');
    again.click('[data-testid=prologue-replay]');
    expect(again.text('#prologue-title')).toBe(PROLOGUE_SHOTS[0]!.title);
    again.click('[data-action=prologue-skip]');
    expect(again.state()).toEqual(state);
    // 手册回看结束回到手册本身（入口所在页），焦点回“重看序章”。
    expect(again.app.ui.page).toBe('help');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('prologue-replay');
    again.click('[data-action=drawer-close]');
    expect(again.text()).not.toMatch(/欠租|父亲照片|霞姐|月底|荣记游戏机/);
    expect(again.text('[data-testid=nameplate]')).toContain('阿荣 · 修理铺老板');
  });

  it('已有存档也显示一次，偏好存储不可写时跳过仍可继续经营', async () => {
    const config = noCustomerFlow();
    const h = await mount({ config, state: newState(config), prologueSeen: false });
    h.storage.failWrites = true;
    h.click('[data-action=prologue-skip]');
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.game.status().mode).toBe('writer');
    h.app.render();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
  });

  it('新档当天无收入，下一自然日在线领取一次，刷新同日不领；隔日不累计', async () => {
    let date = '2026-10-21';
    const storage = new MemoryStorage();
    const h = await mount({ storage, today: () => date });
    expect(h.state().wallet.cash).toBe(8000);
    expect(h.state().ledger).toEqual([]);
    date = '2026-10-22';
    h.advance(250);
    await Promise.resolve();
    expect(h.state().wallet.cash).toBe(10000);
    expect(h.text()).toContain('修理铺收入 +20 币');
    h.advance(250);
    await Promise.resolve();
    expect(h.state().ledger.filter((e) => e.reason === 'daily_income')).toHaveLength(1);
    h.game.close();
    await settle();
    const again = await mount({ storage, today: () => date });
    expect(again.state().wallet.cash).toBe(10000);
    date = '2026-10-25';
    again.advance(250);
    await Promise.resolve();
    expect(again.state().wallet.cash).toBe(12000);
  });

  it('旧档日期为空首次进来领一次，不补教程件；只读页不领', async () => {
    const state = newState();
    state.flags.dailyIncomeDate = null;
    const h = await mount({ state, today: () => '2026-10-21' });
    expect(h.state().wallet.cash).toBe(10000);
    expect(h.state().inventory.items).toEqual({});
    h.click('[data-action=nav][data-arg=workshop]');
    expect(h.root.querySelector('[data-testid=tutorial-spare]')).toBeNull();
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const a = await mount({ storage, locks, today: () => '2026-10-21' });
    const b = await mount({ storage, locks, today: () => '2026-10-22' });
    expect(b.game.status().mode).toBe('readonly');
    expect(b.state().wallet.cash).toBe(a.state().wallet.cash);
    a.game.close();
    await settle();
    await b.game.requestTakeover();
    await Promise.resolve();
    expect(b.state().wallet.cash).toBe(10000);
  });

  it('教程件未安装→已安装→卸下→已出售，首次升级保留且不会补发', async () => {
    // 合法前置：新档本轮清单含回收分拣器（×1）；物品只经周期收购出售（#115）。
    const config = sampleConfig();
    const fresh = createInitialState({ sessionId: 'r5-spare', seed: SEED, config, createdOn: localDate() });
    const h = await mount({ state: withBuybackRows(fresh, config, ['recycler']) });
    h.click('[data-action=nav][data-arg=workshop]');
    expect(h.text('[data-testid=tutorial-spare]')).toContain('教程备件：回收分拣器（0 币安装）');
    expect(h.text('[data-testid=tutorial-spare]')).toContain('未安装');
    h.click('[data-action=ws-pick]');
    h.click('[data-action=ws-install][data-arg=slot_1]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=tutorial-spare]')).toContain('已安装');
    expect(h.text('[data-testid=upgrade-progress]')).toBe('历史首次升级权益保留');
    expect(h.state().wallet.cash).toBe(8000);
    h.click('[data-action=ws-uninstall][data-arg=slot_1]');
    expect(h.game.dispatch({ type: 'SellItem', itemIds: ['it_000001'] })).toMatchObject({ ok: false, reason: 'E_ITEM_CHANNEL_CLOSED' });
    h.game.dispatch({ type: 'SellBuyback', round: h.state().shop!.round, itemIds: ['it_000001'] });
    expect(h.text('[data-testid=tutorial-spare]')).toContain('已出售');
    expect(h.state().inventory.items).toEqual({});
    expect(h.state().flags.firstUpgradeCompleted).toBe(true);
  });

  it('公开单固定显示街坊预定，不按订单号编造客户名，也不修改订单数据', () => {
    const state = newState();
    const order = Object.values(state.orders.byId)[0]!;
    const snapshot = structuredClone(order);
    expect(order.sourceKind).toBe('public');
    expect(orderTitle(order, state)).toContain('街坊预定');
    expect(orderTitle(order, state)).not.toContain('的预定');
    expect(orderTitle({ ...order, id: 'od_1' }, state)).toContain('街坊预定');
    expect(order).toEqual(snapshot);
  });

  it('只读页无 Tick 也能立即跳过序章并解除 inert', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    await mount({ storage, locks, prologueSeen: false });
    const reader = await mount({ storage, locks, prologueSeen: false });
    expect(reader.game.status().mode).toBe('readonly');
    reader.click('[data-action=prologue-skip]');
    expect(reader.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(reader.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(false);
  });

  it('旧档收入提示在开场结束后展示，不在覆盖层后过期丢失', async () => {
    const state = newState();
    state.flags.dailyIncomeDate = null;
    const h = await mount({ state, prologueSeen: false });
    // 只推进到覆盖层撤层；提示自己的展示计时留给后续断言，不被一次排空。
    for (let i = 0; i < 500 && h.root.querySelector('[data-testid=prologue]') !== null && h.queue.length > 0; i++) h.queue.shift()!();
    await Promise.resolve();
    // 05 播完自动回店铺，收入提示在覆盖层结束后展示。
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.text()).toContain('修理铺收入 +20 币');
    expect(h.state().wallet.cash).toBe(10000);
  });

  it.each(['fail', 'throw', 'throw-after-write'] as const)('日收入写入 %s：失败/核对后恢复，不漏领、不重复', async (fault) => {
    let date = '2026-10-21';
    const h = await mount({ today: () => date });
    let injected = false;
    let unreadable: string | null = null;
    h.storage.onWrite = (key) => {
      if (!injected && (key === SAVE_KEYS.slotA || key === SAVE_KEYS.slotB)) {
        injected = true;
        if (fault !== 'fail') unreadable = key;
        return fault;
      }
      return 'ok';
    };
    h.storage.onRead = (key, stored) => {
      if (key === unreadable) { unreadable = null; throw new Error('回读失败，提交结果未知'); }
      return stored;
    };
    date = '2026-10-22';
    h.advance(250);
    for (let n = 0; n < 6; n++) await Promise.resolve();
    if (fault === 'fail') {
      expect(h.state().wallet.cash).toBe(8000);
      expect(h.state().flags.dailyIncomeDate).toBe('2026-10-21');
      expect(h.game.status().mode).toBe('save-failed');
      h.click('[data-action=save-retry]');
      for (let n = 0; n < 6; n++) await Promise.resolve();
    }
    expect(h.game.status().mode).toBe('writer');
    expect(h.state().wallet.cash).toBe(10000);
    expect(h.state().ledger.filter((e) => e.reason === 'daily_income')).toHaveLength(1);
    h.advance(250);
    await Promise.resolve();
    expect(h.state().wallet.cash).toBe(10000);
  });

  it('持续 unknown 未落盘最多自动尝试两次；故障恢复后用户操作可再试', async () => {
    let date = '2026-10-21';
    const h = await mount({ today: () => date });
    let writes = 0;
    let rolloverWrites = 0;
    let incomeWrites = 0;
    let unreadable: string | null = null;
    h.storage.onWrite = (key, text) => {
      if (key === SAVE_KEYS.slotA || key === SAVE_KEYS.slotB) {
        writes++;
        const candidate = JSON.parse(JSON.parse(text).payload);
        if (candidate.flags.dailyIncomeDate === date) incomeWrites++;
        else rolloverWrites++;
        unreadable = key; return 'throw';
      }
      return 'ok';
    };
    h.storage.onRead = (key, stored) => {
      if (key === unreadable) { unreadable = null; throw new Error('回读失败'); }
      return stored;
    };
    date = '2026-10-22';
    h.advance(250);
    for (let n = 0; n < 10; n++) await Promise.resolve();
    // #240：跨日高水位先单独尝试立即保存1次；日收入仍最多自动尝试2次。
    expect(rolloverWrites).toBe(1);
    expect(incomeWrites).toBe(2);
    expect(writes).toBe(3);
    expect(h.state().wallet.cash).toBe(8000);
    h.storage.onWrite = null;
    h.app.act({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    for (let n = 0; n < 6; n++) await Promise.resolve();
    expect(h.state().wallet.cash).toBe(10000);
    expect(h.state().ledger.filter((e) => e.reason === 'daily_income')).toHaveLength(1);
  });
});

const config = sampleConfig();

/** 新档接第一张预定单：用于序章计时提示测试。 */
function activeOrderState() {
  const base = createInitialState({ config, seed: SEED, sessionId: 'r5-ui-active', createdOn: '2026-10-21' });
  const orderId = base.orders.offered[0]!;
  const accepted = apply(base, { type: 'AcceptOrder', orderId, meta: { sessionId: base.sessionId, seq: base.lastCommandSeq + 1 } }, { config });
  if (!accepted.ok) throw new Error(`接单失败：${accepted.reason}`);
  return accepted.state;
}

describe('R5 日收入安全点', () => {
  it('跨日遇搜箱：opening/revealing 期间不入账，整箱结束后只按当前日入账一次', async () => {
    const base = createInitialState({ config, seed: SEED, sessionId: 'r5-box-income', createdOn: '2026-10-21' });
    let date = '2026-10-21';
    const h = await mount({ config, state: base, today: () => date });
    expect(h.state().wallet.cash).toBe(8000);
    expect(h.game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' }).ok).toBe(true);
    const cash = h.state().wallet.cash;
    expect(h.state().boxes?.status).toBe('opening');

    date = '2026-10-22';
    h.advance(250);
    await Promise.resolve();
    expect(h.state().boxes?.status).toBe('opening');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().flags.dailyIncomeDate).toBe('2026-10-21');

    h.advance(config.boxes.openMs + 100);
    await Promise.resolve();
    expect(h.state().boxes?.status).toBe('revealing');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().flags.dailyIncomeDate).toBe('2026-10-21');

    // 整箱揭晓完成会发布新状态；下一次微任务按当前自然日（2026-10-22）补结算一次，不补中间日。
    h.advance(60_000);
    for (let n = 0; n < 6; n++) await Promise.resolve();
    expect(h.state().boxes).toBeNull();
    expect(h.state().wallet.cash).toBe(cash + 2000);
    expect(h.state().flags.dailyIncomeDate).toBe('2026-10-22');
    expect(h.state().ledger.filter((e) => e.reason === 'daily_income')).toHaveLength(1);

    h.advance(250);
    await Promise.resolve();
    expect(h.state().ledger.filter((e) => e.reason === 'daily_income')).toHaveLength(1);
  });
});

describe('R5 序章计时提示', () => {
  it('无履约单不提示；正常写者提示计时；搜箱 opening/revealing 提示暂停', async () => {
    const idle = await mount({ config, prologueSeen: false, today: () => '2026-10-21' });
    expect(idle.text('.prologue-note')).not.toContain('预定计时');
    idle.game.close();

    const h = await mount({ config, state: activeOrderState(), prologueSeen: false, today: () => '2026-10-21' });
    expect(h.text('.prologue-note')).toContain('已接预定正在计时');
    expect(h.game.dispatch({ type: 'BuyBox', boxTypeId: 'scrap' }).ok).toBe(true);
    expect(h.text('.prologue-note')).toContain('搜箱中，预定计时暂停');
    h.advance(config.boxes.openMs + 100);
    expect(h.state().boxes?.status).toBe('revealing');
    expect(h.text('.prologue-note')).toContain('搜箱中，预定计时暂停');
  });

  it('只读页提示暂停', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const writer = await mount({ config, state: activeOrderState(), storage, locks, prologueSeen: false, today: () => '2026-10-21' });
    const reader = await mount({ config, storage, locks, prologueSeen: false, today: () => '2026-10-21' });
    expect(reader.game.status().mode).toBe('readonly');
    expect(reader.text('.prologue-note')).toContain('本页只读，预定计时暂停');
    writer.game.close();
  });

  it('保存失败时提示保存暂停', async () => {
    const h = await mount({ config, state: activeOrderState(), prologueSeen: false, today: () => '2026-10-21' });
    h.storage.failWrites = true;
    h.game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    expect(h.game.status().mode).toBe('save-failed');
    expect(h.text('.prologue-note')).toContain('保存暂停，预定计时暂停');
  });

  it('核对中时提示核对暂停', async () => {
    const h = await mount({ config, state: activeOrderState(), prologueSeen: false, today: () => '2026-10-21' });
    let wrote = false;
    h.storage.onWrite = () => { wrote = true; return 'throw-after-write'; };
    h.storage.onRead = (key, stored) => {
      if (wrote) throw new Error('回读失败');
      return stored;
    };
    h.game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    expect(h.game.status().mode).toBe('verify');
    expect(h.text('.prologue-note')).toContain('核对中，预定计时暂停');
  });
});
