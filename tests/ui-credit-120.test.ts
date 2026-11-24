// @vitest-environment happy-dom
// #120 界面：水果机投币／押分／退币、改装升级与旧件转换、出售等级损失提示、迁移横幅与存档记录。
// 证据分类：[happy-dom 渲染＋真实 Game 与内存双槽]，物品为 withItems 预置的合法前置档（非自然掉落）；
// 不等于浏览器验收（三宽实点由统筹另行 Orca 验证）。显示数字只读领域读模型，期望值按规则手算写出。
import { describe, expect, it } from 'vitest';
import { buildEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import type { GameState } from '../src/domain';
import { economy3Config, forceStop, seedNextStop, newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { dryRun } from '../src/ui/ctx';
import { mount, openMachine } from './t6-helpers';

const config = sampleConfig();
const EFF2 = { pathId: 'efficiency', level: 2 };
const LEGACY = { pathId: 'efficiency_legacy', level: 1 };

/** R55：手动输入区默认折叠；输入前先展开，模拟真实玩家操作。 */
function openManual(h: Awaited<ReturnType<typeof mount>>): HTMLDetailsElement {
  const details = h.root.querySelector<HTMLDetailsElement>('[data-testid=coin-manual]')!;
  if (!details.open) {
    details.open = true;
    // 浏览器会在用户展开时派发 toggle；happy-dom 不自动派发，这里按真实事件路径补上。
    details.dispatchEvent(new Event('toggle'));
  }
  return details;
}

function setAmount(h: Awaited<ReturnType<typeof mount>>, text: string): void {
  openManual(h);
  const input = h.root.querySelector<HTMLInputElement>('[data-testid=credit-amount]')!;
  input.value = text;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('#120 水果机投币、整数押分与退币 [happy-dom＋合法前置档]', () => {
  it('节能 Lv2＋增产：每分 1.164 币；投 11.64 币得 10 分整，可押 10；改押 11 分时提示还需投 1.17 币', async () => {
    const cfg = config;
    const seeded = seedNextStop(withItems(newState(cfg), cfg, [{ defId: 'efficiency', upgrade: EFF2, slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }]), cfg, 'apple_big_1');
    const h = await mount({ config: cfg, state: seeded });
    openMachine(h);
    expect(h.text('[data-testid=credit-rate]')).toBe('1.164');
    expect(h.text('[data-testid=credit-whole]')).toBe('0');
    h.click('[data-testid=credit-insert]');
    setAmount(h, '11.64');
    expect(h.text('[data-testid=credit-after]')).toContain('可押 10 分');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(8000 - 1164);
    expect(h.text('[data-testid=credit-whole]')).toBe('10');
    // 钱包 68.36 币与水果机 10 分不可混用（每分 1.164 币）。
    expect(h.root.querySelector('[data-testid=machine-credit-readout]')!.getAttribute('aria-label')).toBe('机台积分 10 分');
    expect(h.root.querySelector('[data-testid=credit-fraction]')).toBeNull();
    for (let i = 0; i < 11; i++) h.click('[data-action=bet-inc][data-arg=apple]');
    // 11 × 1.164 = 12.804 币；已有 11.64 → 还差 1.164，整分币向上取到 1.17。
    expect(h.text('[data-testid=spin-reason]')).toContain('还需投 1.17 币');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!.disabled).toBe(true);
    h.click('[data-action=bet-dec][data-arg=apple]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!.disabled).toBe(false);
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.state().machine.lastSpin).toMatchObject({ cost: 0, credit: { bet: 10 } });
    // #139：扣分移到结果纸虚线右侧，交易与命中留在 meta。
    expect(h.text('[data-testid=mc-record]')).toContain('扣 10 分（每分 1.164 币）');
    expect(h.text('[data-testid=credit-whole]')).toBe('0');
  });

  it('1.16 币 = 290/291 分：显示余分、启动禁用并与领域拒绝一致；非法金额不提交', async () => {
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', upgrade: EFF2, slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }]);
    const h = await mount({ config, state: seeded });
    openMachine(h);
    h.click('[data-testid=credit-insert]');
    for (const bad of ['1.161', '-1', 'abc', '0']) {
      setAmount(h, bad);
      expect(h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.disabled).toBe(true);
    }
    setAmount(h, '1.16');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=credit-whole]')).toBe('0');
    expect(h.text('[data-testid=credit-fraction]')).toBe('290/291');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!.disabled).toBe(true);
    expect(h.text('[data-testid=spin-reason]')).toContain('可押 0 分，还需投 0.01 币');
  });

  it('0.5 分 × 1.164：退币退 0.58 币，0.002 币尾数留水果机并如实显示；再退按钮禁用', async () => {
    const cfg = config;
    const seeded = seedNextStop(withItems(newState(cfg), cfg, [{ defId: 'efficiency', upgrade: EFF2, slot: 'slot_1' }, { defId: 'bulk', slot: 'slot_2' }]), cfg, 'bar_60');
    const h = await mount({ config: cfg, state: seeded });
    openMachine(h);
    h.click('[data-testid=credit-insert]');
    setAmount(h, '2.91');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.text('[data-testid=credit-fraction]')).toBe('1/2');
    expect(h.text('[data-testid=credit-value]')).toBe('0.582');
    expect(h.text('[data-testid=credit-refundable]')).toBe('0.58');
    const cash = h.state().wallet.cash;
    h.click('[data-testid=credit-withdraw]');
    expect(h.state().wallet.cash).toBe(cash + 58);
    expect(h.text('[data-testid=credit-residue]')).toBe('0.002');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=credit-withdraw]')!.disabled).toBe(true);
    // 刷新（重新挂载同一存储）后余额与尾数保持。
    const again = await mount({ config: cfg, storage: h.storage });
    openMachine(again);
    expect(again.text('[data-testid=credit-residue]')).toBe('0.002');
    expect(again.state().machine.credit?.value).toEqual({ num: 1, den: 5 });
  });
});

describe('#120 改装：材料升级与旧件转换 [happy-dom＋合法前置档]', () => {
  it('账本 Lv1→2：配方逐项显示持有，确认后扣扎带 3＋胶带 1、钱包不变，名称显示 Lv2', async () => {
    const seeded = withItems(newState(config), config, [{ defId: 'ledger' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'pvc_insulating_tape' }]);
    const h = await mount({ config, state: seeded });
    const ledger = Object.values(h.state().inventory.items).find((it) => it.defId === 'ledger')!.id;
    h.app.navigate('workshop');
    h.click(`[data-action=ws-select][data-arg=${ledger}]`);
    h.click(`[data-action=ws-part-info][data-arg=${ledger}]`);
    expect(h.text(`[data-testid=upgrade-${ledger}]`)).toContain('自锁扎带 × 3（仓库 3）');
    expect(h.text(`[data-testid=upgrade-${ledger}]`)).toContain('不扣金币');
    h.click('[data-testid=dialog-cancel]');
    h.click(`[data-testid=ws-upgrade-${ledger}]`);
    expect(h.text('[data-testid=dialog]')).toContain('不扣金币');
    const cash = h.state().wallet.cash;
    const beforeCancel = structuredClone(h.state());
    h.click('[data-testid=dialog-cancel]');
    expect(h.state()).toEqual(beforeCancel);
    h.click(`[data-testid=ws-upgrade-${ledger}]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[ledger]!.upgrade).toEqual({ pathId: 'ledger', level: 2 });
    expect(Object.keys(h.state().inventory.items)).toEqual([ledger]);
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.text('.cand-list')).toContain('履约账本 Lv2');
    h.click(`[data-action=ws-part-info][data-arg=${ledger}]`);
    expect(h.text(`[data-testid=upgrade-${ledger}]`)).toContain('自锁扎带 × 4（仓库 0）');
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector<HTMLButtonElement>(`[data-testid=ws-upgrade-${ledger}]`)!.disabled).toBe(true);
  });

  it('已装旧节能：只能转换；确认层写明前后效果与按 0.90 结清退回的金额；转换后为新版 Lv1', async () => {
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', upgrade: LEGACY, slot: 'slot_1' }]);
    const h = await mount({ config, state: seeded });
    openMachine(h);
    h.click('[data-testid=credit-insert]');
    setAmount(h, '9.05');
    h.click('[data-testid=dialog-confirm]');
    expect(h.text('[data-testid=credit-whole]')).toBe('10');
    const id = h.state().machine.slots.slot_1!;
    h.app.navigate('workshop');
    expect(h.text('[data-testid=slot-slot_1]')).toContain('节能电路（旧版）');
    h.click(`[data-testid=ws-convert-${id}]`);
    expect(h.text('[data-testid=convert-from]')).toContain('每分成本 ×0.9');
    expect(h.text('[data-testid=convert-from]')).toContain('奖励价值 ×0.85');
    expect(h.text('[data-testid=convert-to]')).toContain('每分成本 ×0.99');
    expect(h.text('[data-testid=convert-cost]')).toContain('每分成本变高');
    expect(h.text('[data-testid=settle-note]')).toContain('退回 9.05 币');
    const cash = h.state().wallet.cash;
    const beforeCancel = structuredClone(h.state());
    h.click('[data-testid=dialog-cancel]');
    expect(h.state()).toEqual(beforeCancel);
    h.click(`[data-testid=ws-convert-${id}]`);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().inventory.items[id]!.upgrade).toEqual({ pathId: 'efficiency', level: 1 });
    expect(h.state().wallet.cash).toBe(cash + 905);
    expect(h.text('[data-testid=slot-slot_1]')).toContain('节能电路 Lv1');
  });

  it('同族拒绝原因可读：旧版已装时新版节能装另一槽被拒', async () => {
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', upgrade: LEGACY, slot: 'slot_1' }, { defId: 'efficiency' }]);
    const h = await mount({ config, state: seeded });
    const fresh = Object.values(h.state().inventory.items).find((it) => it.location === 'warehouse')!.id;
    h.app.navigate('workshop');
    h.click(`[data-action=ws-select][data-arg=${fresh}]`);
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    expect(h.text('[data-testid=install-reason-slot_2]')).toContain('同族');
  });
});

describe('#120 收尾提示与取消 [happy-dom；非浏览器]', () => {
  it('既有超限装配允许纯卸件恢复，预览不扣资产', async () => {
    const seeded = withItems(newState(config), config, [
      { defId: 'bulk', slot: 'slot_1' },
      { defId: 'efficiency', upgrade: EFF2, slot: 'slot_2' },
      { defId: 'apple_focus', upgrade: { pathId: 'apple_focus', level: 3 }, slot: 'slot_3' },
    ]);
    const tight = { ...config, components: { ...config.components, rtpCap: { num: 88, den: 100 } } };
    const h = await mount({ config: tight, state: seeded });
    h.app.navigate('workshop');
    const before = structuredClone(h.state());
    expect(h.text('.installed-detail')).not.toContain('不能卸下');
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=ws-uninstall]')!.disabled).toBe(false);
    expect(h.state()).toEqual(before);
    const cfg = structuredClone(tight);
    const t = dryRun(seeded, cfg, { type: 'UninstallComponent', slotId: 'slot_1' });
    expect(t).toMatchObject({ ok: true });
  });

  it('转换拒绝显示转换与首个超限图案，不误称安装', async () => {
    const seeded = withItems(newState(config), config, [
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_1' },
      { defId: 'efficiency', upgrade: LEGACY, slot: 'slot_2' },
      { defId: 'watermelon_focus', upgrade: { pathId: 'watermelon_focus', level: 3 }, slot: 'slot_3' },
    ]);
    const tight = { ...config, components: { ...config.components, rtpCap: { num: 88, den: 100 } } };
    const h = await mount({ config: tight, state: seeded });
    h.app.navigate('workshop');
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    h.click('[data-action=ws-part-info][data-arg=it_000002]');
    expect(h.text('[data-testid=ws-part-detail]')).toContain('不能转换：最终组合回收率超过配置上限 0.88（触发：苹果押 1 分）');
  });

  it('升级拒绝显示升级与图案押分，不误称安装', () => {
    const seeded = withItems(newState(config), config, [
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_1' },
      { defId: 'recycler', upgrade: { pathId: 'recycler', level: 2 }, slot: 'slot_2' },
      { defId: 'efficiency', upgrade: EFF2, slot: 'slot_3' },
      ...['aluminium_electrolytic_capacitor', 'aluminium_electrolytic_capacitor', 'lead_free_solder_wire', 'lead_free_solder_wire', 'no_clean_flux', 'glass_cartridge_fuse', 'glass_cartridge_fuse'].map(defId => ({ defId })),
    ]);
    const tight = { ...config, components: { ...config.components, rtpCap: { num: 88, den: 100 } } };
    const t = dryRun(seeded, tight, { type: 'UpgradeComponent', itemId: 'it_000003', materialIds: Object.keys(seeded.inventory.items).slice(3) });
    expect(t).toMatchObject({ ok: false, reason: '不能升级：最终组合回收率超过配置上限 0.88（触发：苹果押 1 分）；原装配与资产保留。' });
  });

  it('只有 0.002 币尾数时换成本也显示预览；替换取消和投币取消均不提交', async () => {
    const seeded = withItems(newState(config), config, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'bulk' }]);
    seeded.machine.credit = { value: { num: 1, den: 5 } };
    const h = await mount({ config, state: seeded });
    openMachine(h);
    h.click('[data-testid=credit-insert]');
    setAmount(h, '1');
    const before = structuredClone(h.state());
    h.click('[data-testid=dialog-cancel]');
    expect(h.state()).toEqual(before);
    h.app.navigate('workshop');
    h.click('[data-action=ws-select][data-arg=it_000002]');
    expect(h.text('[data-testid=preview-slot_1]')).toContain('尾数 0.002 币留在水果机');
    h.click('[data-action=ws-install][data-arg=slot_1]');
    h.click('[data-testid=dialog-cancel]');
    expect(h.state()).toEqual(before);
  });
});

describe('#120 两个售卖渠道的等级损失提示 [happy-dom＋合法前置档]', () => {
  it('同品种先卖未升级的；选到 Lv3 时提示升级材料不返还、售出失级；库存卡写明', async () => {
    const seeded = withItems(newState(config), config, [{ defId: 'recycler', upgrade: { pathId: 'recycler', level: 3 } }, { defId: 'recycler' }]);
    const h = await mount({ config, state: seeded });
    h.click('[data-action=nav][data-arg=inventory]');
    h.click('[data-action=inv-tab][data-arg=components]');
    expect(h.text()).toContain('回收分拣器 Lv3');
    expect(h.text('[data-testid=comp-loss]')).toContain('升级材料不返还');
    h.click('[data-action=lowprice-sell][data-arg=recycler]');
    expect(h.root.querySelector('[data-testid=sale-loss]')).toBeNull();
    h.click('[data-action=qty-inc]');
    expect(h.text('[data-testid=sale-loss]')).toContain('回收分拣器 Lv3 × 1');
    expect(h.text('[data-testid=sale-loss]')).toContain('等级随物品消失');
  });
});

describe('#120 迁移横幅与存档记录 [happy-dom＋合法前置档]', () => {
  it('m1-economy-3 旧档：横幅说明旧节能保留且可自愿转换、水果机从 0 开始；存档页常驻记录', async () => {
    const e3 = economy3Config();
    const before = withItems(newState(e3), e3, [{ defId: 'efficiency', slot: 'slot_1' }]);
    const raw = structuredClone(before) as unknown as Record<string, any>;
    raw.schemaVersion = 7;
    if (raw.flags) { delete raw.flags.pointRuleMigration; } // v11
    delete raw.firstRepair; // v9
    delete raw.machine.credit;
    delete raw.flags.machineMigration;
    for (const it of Object.values(raw.inventory.items) as Array<Record<string, unknown>>) delete it.upgrade;
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, JSON.stringify(buildEnvelope(raw as unknown as GameState, { seq: 5, savedAt: 1, gameVersion: 'legacy-v7', writer: { writerId: 'old', writerGeneration: 2 } })));
    const h = await mount({ config, storage });
    expect(h.text('[data-testid=banner-machine-rules]')).toContain('旧版节能电路 1 件保留原效果');
    expect(h.text('[data-testid=banner-machine-rules]')).toContain('机台余额从 0 开始');
    h.click('[data-action=machine-notice-dismiss]');
    expect(h.root.querySelector('[data-testid=banner-machine-rules]')).toBeNull();
    h.app.navigate('recovery');
    expect(h.text('[data-testid=save-machine-migration]')).toContain('已接入机台分账与三级升级');
    expect(h.text('[data-testid=save-machine-migration]')).not.toContain('m1@');
    expect(h.state().flags.machineMigration).toMatchObject({fromConfigId:'m1@m1-economy-3',toConfigId:'m1@m1-economy-4'});
  });
});


describe('#139 双方式投币操作', () => {
  it('手动输入区默认折叠；展开后输入并确认，重绘后仍保持展开', async () => {
    const h = await mount({ config, state: newState(config) });
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    expect(h.root.ownerDocument.activeElement?.getAttribute('data-testid')).toBe('credit-one');
    const closed = h.root.querySelector<HTMLDetailsElement>('[data-testid=coin-manual]')!;
    expect(closed.open).toBe(false);
    expect(closed.querySelector('[data-testid=credit-amount]')).not.toBeNull();
    expect(closed.querySelector('[data-testid=dialog-confirm]')).not.toBeNull();
    openManual(h);
    setAmount(h, '2.50');
    const opened = h.root.querySelector<HTMLDetailsElement>('[data-testid=coin-manual]')!;
    expect(opened.open).toBe(true);
    expect(h.text('[data-testid=credit-after]')).toContain('可押 2 分');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.credit?.value).toEqual({ num: 250, den: 1 });
  });

  it('减少动态下折叠/展开与手动确认同样可用', async () => {
    const h = await mount({ config, state: newState(config), reducedMotion: true });
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    expect(h.root.querySelector<HTMLDetailsElement>('[data-testid=coin-manual]')!.open).toBe(false);
    openManual(h);
    setAmount(h, '1.25');
    expect(h.root.querySelector<HTMLDetailsElement>('[data-testid=coin-manual]')!.open).toBe(true);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().machine.credit?.value).toEqual({ num: 125, den: 1 });
  });

  it('每次单枚直接投 1 币，保留弹窗与手动数量；刷新恢复真实余额', async () => {
    const h = await mount({ config, state: newState(config) });
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    expect(h.root.ownerDocument.activeElement?.getAttribute('data-testid')).toBe('credit-one');
    setAmount(h, '3.25');
    const cash = h.state().wallet.cash;
    h.click('[data-testid=credit-one]');
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(cash - 200);
    expect(h.state().machine.credit?.value).toEqual({ num: 200, den: 1 });
    expect(h.text('[data-testid=coin-credits]')).toBe('2');
    expect(h.root.querySelector<HTMLInputElement>('[data-testid=credit-amount]')!.value).toBe('3.25');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(cash - 525);
    expect(h.state().machine.credit?.value).toEqual({ num: 525, den: 1 });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    const again = await mount({ config, storage: h.storage });
    expect(again.state().wallet.cash).toBe(cash - 525);
    expect(again.state().machine.credit?.value).toEqual({ num: 525, den: 1 });
  });

  it('钱包不足 1 币禁用单枚，但可手动投余额；耗尽后两种操作均不扣款', async () => {
    const state = newState(config);
    state.wallet.cash = state.ledgerOpeningCash = 50;
    const h = await mount({ config, state });
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!.disabled).toBe(true);
    expect(h.root.ownerDocument.activeElement?.getAttribute('data-testid')).toBe('coin-manual-summary');
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(50);
    setAmount(h, '0.50');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.disabled).toBe(false);
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().wallet.cash).toBe(0);
    expect(h.state().machine.credit?.value).toEqual({ num: 50, den: 1 });
  });

  it('非法手动输入不影响单枚；关闭不提交手动值；余额不足后不能超投', async () => {
    const state = newState(config);
    state.wallet.cash = state.ledgerOpeningCash = 100;
    const h = await mount({ config, state });
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    setAmount(h, 'abc');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!.disabled).toBe(true);
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(0);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!.disabled).toBe(true);
    h.click('[data-testid=credit-one]');
    setAmount(h, '1');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-cancel]');
    expect(h.state().wallet.cash).toBe(0);
    expect(h.state().machine.credit?.value).toEqual({ num: 100, den: 1 });
  });

  it('投币弹窗提供可见补够/退币；补够到本次押分，退币只退一次并刷新余额', async () => {
    const cfg = forceStop(config, 'apple_big_1');
    const h = await mount({ config: cfg, state: newState(cfg) });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.state().machine.bets.apple).toBe(1);
    h.click('[data-testid=machine-coin-slot]');
    const fill = h.root.querySelector<HTMLButtonElement>('[data-testid=credit-fill-visible]')!;
    expect(fill).not.toBeNull();
    expect(fill.disabled).toBe(false);
    const cash = h.state().wallet.cash;
    h.click('[data-testid=credit-fill-visible]');
    expect(h.state().wallet.cash).toBe(cash - 100);
    expect(h.state().machine.credit?.value).toEqual({ num: 100, den: 1 });
    expect(h.text('[data-testid=coin-credits]')).toBe('1');
    // 补够后不再显示补够键；退币可见且只退一次。
    expect(h.root.querySelector('[data-testid=credit-fill-visible]')).toBeNull();
    const withdraw = h.root.querySelector<HTMLButtonElement>('[data-testid=credit-withdraw-visible]')!;
    expect(withdraw.disabled).toBe(false);
    expect(withdraw.textContent).toContain('退回 1 币');
    h.click('[data-testid=credit-withdraw-visible]');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().machine.credit?.value).toEqual({ num: 0, den: 1 });
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=credit-withdraw-visible]')!.disabled).toBe(true);
  });
});


describe('#139 单枚投币保存失败', () => {
  it('保存失败时不改变钱包或机台余额，并禁止再次扣款', async () => {
    const h = await mount({ config, state: newState(config) });
    openMachine(h);
    h.click('[data-testid=machine-coin-slot]');
    const cash = h.state().wallet.cash;
    const credit = structuredClone(h.state().machine.credit);
    h.storage.failWrites = true;
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().machine.credit).toEqual(credit);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!.disabled).toBe(true);
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(cash);
  });
});

// #208 visible recovery instruction is sourced from real StartSpin rejection, never a title-only hint.
it('#208 shows a central recovery reason only while the old loadout is RTP blocked', async () => {
  const state = withItems(newState(config), config, [
    { defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency', level: 3 } },
    { defId: 'apple_focus', slot: 'slot_2', upgrade: { pathId: 'apple_focus', level: 3 } },
  ]);
  const h = await mount({ config, state }); openMachine(h);
  const notice = h.root.querySelector('[data-testid=machine-rtp-reason]');
  expect(notice?.textContent).toContain('暂不能启动');
  expect(notice?.textContent).toContain('0.99');
  expect(notice?.textContent).toContain('原装配与资产保留');
  expect(notice?.textContent).toContain('返回店铺 → 改装台，卸下或调整组件');
  expect(notice?.querySelector('button')).toBeNull(); // #147: retain the real shop/workbench route.
  expect(h.root.querySelector('[data-testid=spin]')?.getAttribute('aria-describedby')).toBe('machine-rtp-reason');
  const before = structuredClone(h.state()); h.app.render();
  expect(h.state()).toEqual(before);
  expect(h.game.dispatch({ type: 'UninstallComponent', slotId: 'slot_2' }).ok).toBe(true);
  h.app.render();
  expect(h.root.querySelector('[data-testid=machine-rtp-reason]')).toBeNull();
  expect(h.root.querySelector('[data-testid=machine-display]')).not.toBeNull();
  h.app.dispose(); h.game.close();
});
