// @vitest-environment happy-dom
// T6 双审返工回归：P0 导入／新开备份失败的提示与下载兜底；P1 跑灯代次、离页即完成、订单预计报酬、
// 搜箱中清空押分、损坏槽原文导出、check-dist 白名单、提醒阈值、离线单调时钟、焦点、多命中明细、需求可用量。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { externalRefs } from '../scripts/check-dist-lib.mjs';
import { acceptedReward, apply, demandAvailable, ORDER_WARNING_MS } from '../src/domain';
import type { Command, GameState, ItemInstance, SpinRecord } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { money } from '../src/ui/format';
import { settlementDetail } from '../src/ui/views/machine';
import { demandOwned } from '../src/ui/views/shell';
import { forceStop, newState, sampleConfig, withCustomerOffers } from './helpers';
import { fixedBox, withItems } from './t4-helpers';
import { saveManager } from './t5-helpers';
import { fillCredits, key, mountHistorical as mount, openMachine, openShopBoxes, setHidden } from './t6-helpers';
import type { Harness } from './t6-helpers';

afterEach(() => {
  setHidden(false);
  vi.restoreAllMocks();
});

const backupKeys = (storage: MemoryStorage): string[] => storage.keys().filter((k) => k.startsWith(SAVE_KEYS.backupPrefix));
const completes = (s: GameState): number => s.processedCommands.filter((p) => p.type === 'CompleteSpin').length;

/** 备份键拒写、双槽可写（模拟只剩槽位配额等）。 */
function rejectBackupKeys(storage: MemoryStorage): void {
  storage.onWrite = (k) => (k.startsWith(SAVE_KEYS.backupPrefix) ? 'fail' : 'ok');
}

/** 从下载的 fmo-backup 文本里找出能还原为 expected 的槽原文。 */
function restorableSlot(h: Harness, text: string, expected: GameState): string {
  const backup = JSON.parse(text) as { kind: string; slotA: string | null; slotB: string | null };
  expect(backup.kind).toBe('fmo-backup');
  const sm = saveManager(new MemoryStorage(), h.config);
  for (const raw of [backup.slotA, backup.slotB]) {
    if (raw === null) continue;
    const decoded = sm.validate(raw);
    if (decoded.ok && JSON.stringify(decoded.state) === JSON.stringify(expected)) return raw;
  }
  throw new Error('下载的备份中没有原存档');
}

describe('P0 导入／新开：备份失败不宣称已备份，提供下载兜底', () => {
  async function playedGame(): Promise<{ h: Harness; exported: string; old: GameState }> {
    const h = await mount();
    const exported = h.game.exportSave()!;
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    return { h, exported, old: h.state() };
  }

  async function replace(h: Harness, how: 'import' | 'new', exported: string): Promise<void> {
    h.click('[data-action=nav][data-arg=settings]');
    if (how === 'import') {
      h.click('[data-action=import-open]');
      h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = exported;
      h.click('[data-action=import-save]');
      h.click('[data-testid=dialog-confirm]');
    } else {
      h.click('[data-action=new-game]');
      h.click('[data-testid=dialog-confirm]');
      h.click('[data-testid=dialog-confirm]');
    }
  }

  for (const how of ['import', 'new'] as const) {
    it(`${how === 'import' ? '导入' : '新开'}：备份键拒写时立即下载、横幅保留入口；后续轮换后仍可从下载恢复旧档`, async () => {
      const { h, exported, old } = await playedGame();
      rejectBackupKeys(h.storage);
      await replace(h, how, exported);
      expect(h.state().machine.bets.apple ?? 0).toBe(0);
      expect(backupKeys(h.storage)).toEqual([]);
      expect(h.text()).not.toContain('已自动备份');
      expect(h.text()).toContain('未能写入本地备份');
      expect(h.downloads).toHaveLength(1);
      const banner = h.root.querySelector('[data-testid=banner-replace-backup]');
      expect(banner?.getAttribute('role')).toBe('alert');

      // 轮换保存两次：两槽都被新档覆盖，存储里已无旧档。
      openMachine(h);
      h.click('[data-action=bet-inc][data-arg=bell]');
      h.click('[data-action=bet-inc][data-arg=bell]');
      const sm = saveManager(new MemoryStorage(), h.config);
      for (const raw of [h.storage.peek(SAVE_KEYS.slotA), h.storage.peek(SAVE_KEYS.slotB)]) {
        const decoded = raw === null ? null : sm.validate(raw);
        expect(decoded?.ok && JSON.stringify(decoded.state) === JSON.stringify(old)).toBe(false);
      }
      expect(h.state().machine.bets.apple ?? 0).toBe(0);

      // 横幅仍可再次下载同一份文本；下载内容可导入还原旧档。
      h.click('[data-action=backup-download]');
      expect(h.downloads).toHaveLength(2);
      expect(h.downloads[1]!.text).toBe(h.downloads[0]!.text);
      const raw = restorableSlot(h, h.downloads[0]!.text, old);
      h.storage.onWrite = null;
      const r = h.game.importSave(raw);
      expect(r.ok).toBe(true);
      expect(h.state()).toEqual(old);
      h.click('[data-action=backup-dismiss]');
      expect(h.root.querySelector('[data-testid=banner-replace-backup]')).toBeNull();
    });

    it(`${how === 'import' ? '导入' : '新开'}：备份写入成功时如实提示已备份，不额外下载`, async () => {
      const { h, exported } = await playedGame();
      await replace(h, how, exported);
      expect(backupKeys(h.storage)).toHaveLength(1);
      expect(h.text()).toContain('原存档已自动备份到本地存储');
      expect(h.downloads).toHaveLength(0);
      expect(h.root.querySelector('[data-testid=banner-replace-backup]')).toBeNull();
    });
  }
});

describe('P1 跑灯回调绑定会话与动画代次', () => {
  for (const how of ['import', 'new'] as const) {
    it(`旧局停灯保持中${how === 'import' ? '导入' : '新开'}，新局同编号 spinId：旧回调不提前完成、不改落点表现`, async () => {
      const config = forceStop(sampleConfig(), 'apple_big_1');
      const h = await mount({ config });
      const exported = h.game.exportSave()!;
      openMachine(h);
      h.click('[data-action=bet-inc][data-arg=apple]');
      fillCredits(h);
      h.click('[data-testid=spin]');
      const oldId = h.state().machine.pendingSpin!.spinId;
      // 走到停灯：下一个排队回调就是“提交 CompleteSpin”的保持回调。
      while (h.app.ui.spin?.phase !== 'land') h.queue.shift()!();
      const stale = h.queue.splice(0);

      if (how === 'import') {
        expect(h.game.importSave(exported).ok).toBe(true);
      } else {
        expect(h.game.startNewGame({ confirmed: true }).ok).toBe(true);
        // 新档走教学旧马达＋单供电教程：装运转→买箱→搜箱→修供电→投币→押苹果1分→真实首抽。
        const f0 = h.state().firstRepair;
        if (f0.mode !== 'required' || f0.version !== 2) throw new Error('v2');
        expect(h.game.dispatch({ type: 'RepairPart', role: 'drive', itemId: f0.parts.drive.origin!.itemId }).ok).toBe(true);
        expect(h.game.dispatch({ type: 'BuyFirstRepairBox' }).ok).toBe(true);
        while (h.state().boxes) h.advance(1000);
        const f1 = h.state().firstRepair;
        if (f1.mode !== 'required' || f1.version !== 2) throw new Error('v2');
        expect(h.game.dispatch({ type: 'RepairPart', role: 'power', itemId: f1.parts.power.origin!.itemId }).ok).toBe(true);
        expect(h.game.dispatch({ type: 'InsertCoins', amountMinor: 100 }).ok).toBe(true);
        expect(h.game.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 }).ok).toBe(true);
        expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
        h.runTimers();
        openMachine(h);
      }
      expect(h.app.ui.spin).toBeNull();
      h.queue.splice(0);
      h.click('[data-action=bet-inc][data-arg=apple]');
      fillCredits(h);
      h.click('[data-testid=spin]');
      const pending = h.state().machine.pendingSpin!;
      expect(pending.spinId).toBe(how === 'new' ? 'sp_000002' : oldId);
      const shown = { ...h.app.ui.spin! };
      expect(shown.phase).toBe('run');
      const before = completes(h.state());

      for (const fn of stale) fn();
      expect(h.state().machine.pendingSpin).toEqual(pending);
      expect(completes(h.state())).toBe(before);
      expect(h.app.ui.spin).toEqual(shown);

      h.runTimers();
      expect(h.state().machine.pendingSpin).toBeNull();
      expect(completes(h.state())).toBe(before + 1);
      expect(h.state().machine.lastSpin?.stops).toEqual(pending.stops);
    });
  }
});

describe('P1 离页／隐藏／关页／开启减少动态：立即完成已定开奖', () => {
  const ways: Record<string, (h: Harness) => void> = {
    离开水果机: (h) => h.click('[data-action=nav][data-arg=orders]'),
    页面隐藏: () => setHidden(true),
    pagehide: () => window.dispatchEvent(new Event('pagehide')),
    运行中开启减少动态: (h) => {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('data-action', 'pref-reduced');
      input.checked = true;
      h.root.append(input);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
  };
  for (const [name, leave] of Object.entries(ways)) {
    it(`${name}：pending 立即完成、水果入库一次、不重抽`, async () => {
      const config = forceStop(sampleConfig(), 'apple_big_1');
      const h = await mount({ config });
      openMachine(h);
      h.click('[data-action=bet-inc][data-arg=apple]');
      fillCredits(h);
      h.click('[data-testid=spin]');
      const pending = h.state().machine.pendingSpin!;
      expect(h.app.ui.spin?.phase).toBe('run');
      leave(h);
      const s = h.state();
      expect(s.machine.pendingSpin).toBeNull();
      expect(completes(s)).toBe(1);
      expect(s.machine.lastSpin).toMatchObject({ spinId: pending.spinId, stops: pending.stops, fruitGrant: pending.fruitGrant, cost: pending.cost });
      expect(s.inventory.fruits.apple).toBe(pending.fruitGrant.apple);
      expect(h.app.ui.spin).toBeNull();
      // 旧动画回调全部失效：不再提交、不再入库。
      h.runTimers();
      expect(completes(h.state())).toBe(1);
      expect(h.state().inventory.fruits.apple).toBe(pending.fruitGrant.apple);
    });
  }

  it('离开时保存失败：保留真实失败状态（pending 未入库、横幅），重试后按快照完成', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    const pending = h.state().machine.pendingSpin!;
    h.storage.failWrites = true;
    h.click('[data-action=nav][data-arg=orders]');
    expect(h.game.status().mode).toBe('save-failed');
    expect(h.state().machine.pendingSpin).toEqual(pending);
    expect(h.state().inventory.fruits.apple ?? 0).toBe(0);
    expect(h.root.querySelector('[data-testid=banner-save-failed]')).not.toBeNull();
    expect(h.text('[data-testid=save-state]')).not.toContain('已保存');
    h.runTimers();
    expect(h.state().machine.pendingSpin).toEqual(pending);
    h.storage.failWrites = false;
    h.click('[data-action=save-retry]');
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(completes(h.state())).toBe(1);
    expect(h.state().machine.lastSpin?.stops).toEqual(pending.stops);
    expect(h.state().inventory.fruits.apple).toBe(pending.fruitGrant.apple);
  });
});

describe('P1 订单列表预计报酬含组件修正', () => {
  it('安装履约账本：列表、确认层与接取结果一致', async () => {
    const config = sampleConfig();
    const seeded = withItems(withCustomerOffers(newState(config), config), config, [{ defId: 'ledger', slot: 'slot_1' }]);
    const h = await mount({ config, state: seeded });
    h.click('[data-action=nav][data-arg=orders]');
    h.click('#phone-tab-chat');
    const id = h.state().orders.offered[0]!;
    const base = h.state().orders.byId[id]!.reward;
    const expected = Math.floor((base * 10300) / 10000);
    expect(expected).toBeGreaterThan(base);
    expect(h.text(`[data-testid=chat-request-${id}] .pay b`)).toBe(money(expected));
    expect(h.text(`[data-testid=chat-request-${id}]`)).toContain('含组件修正');
    h.click(`[data-action=order-accept][data-arg=${id}]`);
    expect(h.text('[data-testid=accept-reward]')).toBe(money(expected));
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().orders.byId[id]!.reward).toBe(expected);
  });

  it('14 → 14.42：领域预览与接取锁定同源', () => {
    const config = sampleConfig();
    const s0 = withItems(withCustomerOffers(newState(config), config), config, [{ defId: 'ledger', slot: 'slot_1' }]);
    const id = s0.orders.offered[0]!;
    const s = { ...s0, orders: { ...s0.orders, byId: { ...s0.orders.byId, [id]: { ...s0.orders.byId[id]!, reward: 1400 } } } };
    expect(acceptedReward(s, s.orders.byId[id]!, config)).toBe(1442);
    expect(money(1442)).toBe('14.42');
    const r = apply(s, { type: 'AcceptOrder', orderId: id, meta: { sessionId: s.sessionId, seq: s.lastCommandSeq + 1 } } as Command, { config });
    expect(r.ok && r.state.orders.byId[id]!.reward).toBe(1442);
  });
});

describe('P1 搜箱期间清空押分禁用', () => {
  it('买箱后回水果机：ClearBets 与押分编辑禁用，原因可读', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 2, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-testid=drawer-close]');
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().boxes).not.toBeNull();
    key({ key: '1', code: 'Digit1', altKey: true });
    const clear = h.root.querySelector<HTMLButtonElement>('[data-testid=bets-clear]')!;
    expect(clear.disabled).toBe(true);
    expect(clear.getAttribute('title')).toContain('正在搜箱');
    const describedBy = clear.getAttribute('aria-describedby')!;
    expect(h.text(`#${describedBy}`)).toContain('正在搜箱');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=bet-inc][data-arg=apple]')!.disabled).toBe(true);
    clear.click();
    expect(h.state().machine.bets.apple).toBe(1);
  });
});

describe('P1 备份槽恢复：损坏原文可导出', () => {
  function tornLatest(storage: MemoryStorage): void {
    const sm = saveManager(storage);
    sm.save(newState(), { writerId: 'x', writerGeneration: 1 });
    sm.save(newState(), { writerId: 'x', writerGeneration: 1 });
    storage.put(SAVE_KEYS.slotB, 'torn-slot-b');
  }

  it('一槽损坏 → backup-slot-used → 恢复页导出损坏原文', async () => {
    const storage = new MemoryStorage();
    tornLatest(storage);
    const h = await mount({ storage });
    expect(h.game.status().notices).toContain('backup-slot-used');
    expect(h.game.status().corruptBackupKey).not.toBeNull();
    expect(h.text('[data-testid=banner-backup]')).toContain('可在“恢复”页导出');
    h.click('[data-testid=banner-backup] [data-action=nav][data-arg=recovery]');
    h.click('[data-testid=export-corrupt]');
    expect(h.downloads).toHaveLength(1);
    const backup = JSON.parse(h.downloads[0]!.text) as { kind: string; slots: Array<{ slot: string; raw: string }> };
    expect(backup.kind).toBe('fmo-corrupt');
    expect(backup.slots.find((x) => x.slot === 'B')?.raw).toBe('torn-slot-b');
  });

  it('损坏原文备份写入失败：横幅不承诺可导出备份', async () => {
    const storage = new MemoryStorage();
    tornLatest(storage);
    storage.onWrite = (k) => (k.startsWith(SAVE_KEYS.corruptPrefix) ? 'fail' : 'ok');
    const h = await mount({ storage });
    expect(h.game.status().corruptBackupKey).toBeNull();
    expect(h.text('[data-testid=banner-backup]')).toContain('仍在原槽、未被覆盖');
    expect(h.text('[data-testid=banner-backup]')).not.toContain('可能已被后续保存覆盖');
    expect(h.text('[data-testid=banner-backup]')).not.toContain('可在“恢复”页导出');
    expect(h.root.querySelector('[data-testid=export-corrupt]')).toBeNull();
  });
});

describe('P1 check-dist 只放行 SVG xmlns 属性', () => {
  const NS = 'http://www.w3.org/2000/svg';
  it('放行：SVG／HTML 中的 xmlns 声明', () => {
    expect(externalRefs('a.svg', `<svg xmlns="${NS}" width="4"></svg>`)).toEqual([]);
    expect(externalRefs('index.html', `<body><svg xmlns='${NS}'></svg></body>`)).toEqual([]);
  });
  it('报错：同一地址出现在 src／href／CSS／JS／fetch，或其他命名空间', () => {
    expect(externalRefs('a.svg', `<svg xmlns="${NS}"><image href="${NS}"/></svg>`)).toEqual([NS]);
    expect(externalRefs('index.html', `<img src="${NS}">`)).toEqual([NS]);
    expect(externalRefs('a.css', `.x{background:url(${NS})}`)).toEqual([NS]);
    expect(externalRefs('a.js', `fetch("${NS}")`)).toEqual([NS]);
    expect(externalRefs('a.js', `const s='<svg xmlns="${NS}">'`)).toEqual([NS]);
    expect(externalRefs('a.svg', `<svg xmlns="${NS}x"></svg>`)).toEqual([`${NS}x`]);
    expect(externalRefs('a.svg', `<svg xmlns:xlink="http://www.w3.org/1999/xlink"></svg>`)).toEqual(['http://www.w3.org/1999/xlink']);
    expect(externalRefs('a.svg', `<svg data-xmlns="${NS}"></svg>`)).toEqual([NS]);
    expect(externalRefs('a.html', `<a href="https://example.com/x">`)).toEqual(['https://example.com/x']);
  });
});

describe('P1 提醒阈值来自领域常量', () => {
  it('UI 不硬编码 30 秒；跨过 ORDER_WARNING_MS 才标记即将超时', async () => {
    for (const file of ['src/ui/views/shell.ts', 'src/ui/views/orders.ts', 'src/ui/views/system.ts', 'src/ui/app.ts']) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/30_?000|30 秒/);
    }
    const h = await mount({ state: withCustomerOffers(newState()) });
    h.click('[data-action=nav][data-arg=orders]');
    h.click('#phone-tab-chat');
    const id = h.state().orders.offered[0]!;
    h.click(`[data-action=order-accept][data-arg=${id}]`);
    h.click('[data-testid=dialog-confirm]');
    h.click('#phone-tab-orders');
    const duration = h.state().orders.byId[id]!.durationMs;
    h.advance(duration - ORDER_WARNING_MS - 1000);
    h.app.render();
    expect(h.root.querySelector(`[data-testid=order-${id}] .timer.near`)).toBeNull();
    h.advance(1000);
    h.app.render();
    expect(h.root.querySelector(`[data-testid=order-${id}] .timer.near`)).not.toBeNull();
    expect(h.text()).toContain(`剩余 ${ORDER_WARNING_MS / 1000} 秒内`);
  });
});

describe('P1 离线横幅使用单调时钟', () => {
  it('默认 performance.now：墙钟跳变不影响离线时长', async () => {
    let mono = 50_000;
    vi.spyOn(performance, 'now').mockImplementation(() => mono);
    const h = await mount({ defaultNow: true });
    vi.spyOn(Date, 'now').mockReturnValue(1);
    setHidden(true);
    mono += 7_000;
    vi.spyOn(Date, 'now').mockReturnValue(10 * 3_600_000);
    setHidden(false);
    expect(h.app.ui.offline?.hiddenMs).toBe(7_000);
    expect(h.root.querySelector('[data-testid=banner-offline]')).not.toBeNull();
  });
});

describe('P1 路由切换焦点', () => {
  it('点击导航后焦点落到新页主标题；水果机页落到水果机标题；确认层关闭回到触发控件', async () => {
    const h = await mount({ state: withCustomerOffers(newState()) });
    const opener = h.root.querySelector<HTMLElement>('[data-action=nav][data-arg=orders]')!;
    opener.focus();
    opener.click();
    expect(document.activeElement?.tagName).toBe('H1');
    expect(document.activeElement?.textContent).toBe('订单');
    h.click('[data-testid=drawer-close]');
    expect(document.activeElement).toBe(opener);
    h.click('[data-action=nav][data-arg=machine]');
    expect(document.activeElement?.textContent).toBe('水果机');
    h.click('[data-action=nav][data-arg=workshop]');
    expect(document.activeElement?.textContent).toBe('改装');
    h.click('[data-action=nav][data-arg=orders]');
    h.click('#phone-tab-chat');
    const btn = h.root.querySelector<HTMLButtonElement>('#phone-panel-chat [data-action=order-reject]')!;
    btn.focus();
    btn.click();
    h.click('[data-action=dialog-cancel]');
    expect(document.activeElement).toBe(btn);
  });

  it('确认购买后留在淘货页并聚焦“继续搜箱”，再进入搜箱', async () => {
    const config = fixedBox(sampleConfig(), 'scrap', { count: 1, quality: 'green', componentBp: 10000 });
    const h = await mount({ config });
    openShopBoxes(h);
    h.click('[data-action=buy-box][data-arg=scrap]');
    h.click('[data-testid=dialog-confirm]');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('shop-continue-search');
    h.click('[data-testid=shop-continue-search]');
    expect(document.activeElement?.textContent).toBe('搜箱');
  });
});

describe('P1 结算明细列出全部命中格', () => {
  it('多命中记录：逐格展示，按水果汇总', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    const last = h.state().machine.lastSpin!;
    const bell = config.machine.cells.find((c) => c.symbolId === 'bell')!;
    const record: SpinRecord = {
      ...last,
      stops: [...last.stops, bell.index],
      base: [...last.base, { cellIndex: bell.index, symbolId: 'bell', bet: 2, multiplier: bell.multiplier, rawScore: 2 * bell.multiplier }],
      fruitGrant: { ...last.fruitGrant, pear: 3 },
      valueAfterModifiers: { ...last.valueAfterModifiers, pear: 300 },
      newRemainders: { ...last.newRemainders, pear: 0 },
    };
    const root = document.createElement('div');
    root.innerHTML = settlementDetail(h.ctx(), h.state(), record);
    expect(root.querySelectorAll('[data-testid^=hit-]')).toHaveLength(2);
    const text = root.textContent ?? '';
    expect(text).toContain(`第 ${bell.index + 1} 格`);
    expect(text).toContain(`2 × ${bell.multiplier} = ${2 * bell.multiplier}`);
    expect(text).toContain('苹果');
    expect(text).toContain('梨');
  });
});

describe('P1 订单需求可用量来自领域', () => {
  it('仓库杂物计入；箱内物品、组件与已安装实例不计；与交单校验一致', () => {
    const config = sampleConfig();
    const base = withItems(newState(config), config, [{ defId: 'junk_gray' }, { defId: 'junk_gray' }]);
    const extra = (id: string, patch: Partial<ItemInstance>): ItemInstance => ({
      id,
      defId: 'junk_gray',
      kind: 'junk',
      quality: 'gray',
      location: 'warehouse',
      slot: null,
      source: { kind: 'box', boxId: 'bx_x' },
      upgrade: null,
      ...patch,
    });
    const s: GameState = {
      ...base,
      inventory: {
        ...base.inventory,
        items: {
          ...base.inventory.items,
          it_900001: extra('it_900001', { location: 'box' }),
          it_900002: extra('it_900002', { kind: 'component' }),
          it_900003: extra('it_900003', { location: 'installed', slot: 'slot_1' }),
        },
      },
    };
    const d = { kind: 'item', defId: 'junk_gray', qty: 3 } as const;
    expect(demandAvailable(s, d)).toBe(2);
    expect(demandOwned(s, d)).toBe(2);
  });
});
