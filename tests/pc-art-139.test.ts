// @vitest-environment happy-dom
// #139 PC 整页构图：水果机页固定 1586×992 设计坐标舞台的结构与命令接线、引导指向设备、新开档重置引导。
// 只验证 DOM 结构／命令与引导目标；真实几何与美术对照见 local 截图，不在 happy-dom 里断言。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { firstRepairView } from '../src/domain';
import { resetGuide, skipGuide } from '../src/ui/guide';
import { bought118, completed118, fresh118, freshV2, v2Inserted, v2Repaired } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';
import { containFit } from '../src/ui/app';

type H = Awaited<ReturnType<typeof mount>>;
const step = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.dataset.guideStep ?? null;
const target = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.dataset.guideTarget ?? '';
/** 已完成开台准备的存档会先播 06 剧情；跳过后再操作经营层。 */
function skipStory(h: H): void {
  if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
}
const x = (el: Element) => Number((el as HTMLElement).style.getPropertyValue('--x'));

/** 三部位已修、尚未教学投币：开台准备下一步是投币。 */
function repaired() {
  const d = bought118();
  for (const role of ['power', 'drive', 'dispense'] as const) d.ok(firstRepairView(d.s()).parts.find((p) => p.role === role)!.repair!);
  return d;
}

describe('#139 水果机整页舞台', () => {
  beforeEach(() => resetGuide());

  it('舞台含返回/资金/投币口/启动键，押分模块按美术左→右顺序摆放，通用抽屉顶条隐藏', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    const board = h.root.querySelector('[data-testid=machine-board]')!;
    expect(board).not.toBeNull();
    expect(h.root.querySelector('.drawer-bar')!.hasAttribute('hidden')).toBe(true);
    expect(h.root.querySelector('[data-testid=global-back]')!.getAttribute('data-action')).toBe('chrome-back');
    expect(h.text('[data-testid=machine-funds]')).toContain('余额');
    expect(h.text('[data-testid=machine-funds]')).not.toContain('💰');
    expect(board.querySelector('[data-testid=machine-coin-slot]')!.getAttribute('data-action')).toBe('credit-insert');
    expect(board.querySelector('[data-testid=machine-start] [data-testid=spin]')).not.toBeNull();
    const cards = [...board.querySelectorAll('.bet-card')];
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual(['bet-bar', 'bet-seven', 'bet-star', 'bet-watermelon', 'bet-bell', 'bet-papaya', 'bet-orange', 'bet-apple']);
    expect(cards.map(x)).toEqual([...cards.map(x)].sort((a, b) => a - b));
    expect([...board.querySelectorAll('.mc-stock-overview [data-action=nav]')].map((b) => b.getAttribute('data-arg'))).toEqual(['inventory', 'workshop']);
    // 第三入口“校准”不再落到恢复与存档。
    expect(board.querySelector('.mc-stock-detail [data-testid=machine-calibration]')!.getAttribute('data-action')).toBe('machine-calibration');
    // 投币口位于正面操作排左端，与启动键、押分区分开。
    const slot = board.querySelector<HTMLElement>('[data-testid=machine-coin-slot]')!;
    expect([x(slot), Number(slot.style.getPropertyValue('--y'))]).toEqual([802, 718]);
    expect(Number(slot.style.getPropertyValue('--w')) * (720 / 958)).toBeGreaterThanOrEqual(44);
    expect(board.querySelectorAll('.lamp[tabindex]')).toHaveLength(0);
    expect(slot.closest('.mc-credit')).toBeNull();
    expect(slot.querySelector('[data-testid=machine-credit-readout]')).toBeNull();
    // 24 灯与 8 押分仍是真实控件；每张押分卡都有 −／输入／+。
    expect(board.querySelectorAll('.lamp')).toHaveLength(24);
    for (const c of cards) expect(c.querySelectorAll('[data-action=bet-dec],[data-action=bet-set],[data-action=bet-inc]')).toHaveLength(3);
    h.game.close();
  });

  it('投币口与余额区“投币”是同一命令：打开投币确认层，确认后机台分增加、钱包减少', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    const before = h.state();
    h.click('[data-testid=machine-coin-slot]');
    expect(h.text('[data-testid=dialog]')).toContain('机台投币');
    h.click('[data-testid=dialog-confirm]');
    const after = h.state();
    expect(after.wallet.cash).toBeLessThan(before.wallet.cash);
    expect(h.text('[data-testid=machine-credit-readout]')).not.toBe('');
    h.game.close();
  });

  it('启动键在 machine-start 里：押 1 分 + 补够后按启动开始开奖', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.root.querySelector('[data-testid=credit-fill]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=credit-panel] [data-action=credit-insert]')).toBeNull();
    if (h.root.querySelector('[data-testid=credit-fill]')) h.click('[data-testid=credit-fill]');
    h.click('[data-testid=machine-start] [data-testid=spin]');
    expect(h.state().machine.pendingSpin ?? h.state().machine.lastSpin).not.toBeNull();
    h.game.close();
  });
});

describe('#139 Round2：校准入口与舞台适配', () => {
  beforeEach(() => resetGuide());

  it('“校准”打开开台准备/首次校准记录，不进入恢复与存档', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    h.click('[data-testid=machine-calibration]');
    expect(h.app['ui'].page).toBe('machine');
    const rec = h.root.querySelector<HTMLDetailsElement>('[data-testid=dialog] [data-testid=first-repair]')!;
    expect(rec.tagName).toBe('DETAILS');
    expect(rec.open).toBe(true);
    expect(rec.textContent).toContain('首次校准已提交');
    h.game.close();
  });

  it('开台准备进行中：“校准”展开开台准备卡的详情（含校准步骤）', async () => {
    const h = await mount({ state: repaired().s() });
    openMachine(h);
    h.click('[data-testid=machine-calibration]');
    expect(h.app['ui'].page).toBe('machine');
    const details = h.root.querySelector<HTMLDetailsElement>('[data-testid=first-repair] details.repair-history')!;
    expect(details.open).toBe(true);
    expect(details.textContent).toContain('校准');
    h.game.close();
  });

  it('R32：主场景 1586×992 在 56px 画外栏之间整幅 contain；水果机页仍整幅 contain 不裁控件', () => {
    for (const [w, h] of [[1280, 720], [1440, 900]] as const) {
      // R32／R18：场景画外上下栏各 56 屏幕像素，壳高 h-112；舞台等比 contain，不裁主体也不留滚动。
      const scene = containFit(w, h - 112);
      expect(scene.scale).toBeCloseTo(Math.min(w / 1586, (h - 112) / 992), 6);
      expect(1586 * scene.scale).toBeLessThanOrEqual(w + 0.01);
      expect(992 * scene.scale).toBeLessThanOrEqual(h - 112 + 0.01);
      expect(scene.shift).toBe(0);
      // #141 R5B：水果机页 contain（min(w/1586,h/992)），整幅 1586×992 可见；剩余宽度平均分成两条边带。
      const board = containFit(w, h);
      expect(board.scale).toBeCloseTo(Math.min(w / 1586, h / 992), 6);
      expect(1586 * board.scale).toBeLessThanOrEqual(w + 0.01);
      expect(992 * board.scale).toBeLessThanOrEqual(h + 0.01);
      expect(board.shift).toBe(0);
      expect(2 * board.band + 1586 * board.scale).toBeCloseTo(w, 1);
    }
    // 1280×720：场景按高度缩放（608/992 ≈ 0.6129），与 R18 设计图 972.1×608 一致。
    expect(containFit(1280, 720 - 112).scale).toBeCloseTo(608 / 992, 6);
    expect(1586 * containFit(1280, 720 - 112).scale).toBeCloseTo(972.1, 1);
    // 1440×900：1259.8×788。
    expect(1586 * containFit(1440, 900 - 112).scale).toBeCloseTo(1259.8, 1);
    // 1280×720 机台页：按高度缩放（720/992），左右各约 64.4px 边带，底部动作不被裁。
    expect(containFit(1280, 720).scale).toBeCloseTo(720 / 992, 6);
    expect(containFit(1280, 720).band).toBeCloseTo((1280 - (1586 * 720) / 992) / 2, 1);
    expect(containFit(1440, 900).scale).toBeCloseTo(900 / 992, 6);
  });
});

describe('#139 引导指向设备', () => {
  beforeEach(() => resetGuide());

  it('打开水果机先指场景水果机热点；进机台后先试启动，再指常驻改装入口', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    expect(step(h)).toBe('open-machine');
    expect(target(h).split(' || ')).toEqual(['[data-testid=hs-machine]', '[data-testid=quick-machine]']);
    h.click('[data-testid=hs-machine]');
    expect(step(h)).toBe('machine-start-try');
    expect(target(h)).toBe('[data-testid=spin]');
    h.click('[data-action=guide-try-start]');
    expect(step(h)).toBe('machine-needs-open');
    expect(target(h)).toBe('[data-testid=global-back]');
    h.click('[data-testid=global-back]');
    expect(step(h)).toBe('open-workshop');
    expect(target(h).split(' || ')[0]).toBe('[data-testid=hs-workshop]');
    h.click('[data-testid=hs-workshop]');
    expect(step(h)).toBe('drive-pick');
    expect(target(h)).toBe('[data-testid=ws-repair-cand-drive]');
    h.click('[data-testid=ws-repair-cand-drive]');
    h.click('[data-testid=ws-repair-bay]');
    h.click('[data-testid=ws-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(step(h)).toBe('workshop-needs-power');
    expect(target(h)).toContain('[data-testid=drawer-close]');
    h.click('[data-testid=drawer-close]');
    expect(step(h)).toBe('go-shop');
    expect(target(h)).toBe('[data-testid=hs-door] || [data-testid=quick-door]');
    h.game.close();
  });

  it('投币步指水果机投币口（回退余额区投币），经投币口投币后进入押苹果 1 分', async () => {
    const h = await mount({ state: v2Repaired(), guide: true });
    openMachine(h);
    expect(step(h)).toBe('insert');
    expect(target(h).split(' || ')[0]).toBe('[data-testid=machine-coin-slot]');
    expect(target(h)).toContain('[data-testid=credit-insert]');
    h.click('[data-testid=machine-coin-slot]');
    h.click('[data-testid=dialog-confirm]');
    expect(step(h)).toBe('bet');
    h.game.close();
  });

  it('R6：引导投币步也可经新铜槽 hit 单击投 1 币，按“完成”后进入押苹果 1 分；投币口无可见文字', async () => {
    const h = await mount({ state: v2Repaired(), guide: true });
    openMachine(h);
    expect(step(h)).toBe('insert');
    const slot = h.root.querySelector<HTMLElement>('[data-testid=machine-coin-slot]')!;
    expect(['--x', '--y', '--w', '--h'].map((k) => Number(slot.style.getPropertyValue(k)))).toEqual([802, 718, 144, 74]);
    expect(slot.textContent!.trim()).toBe('');
    expect(slot.getAttribute('aria-label')).toContain('投币口');
    expect(slot.querySelector('.mc-coin-chute')).not.toBeNull();
    expect(h.text('[data-testid=guide]')).toContain('操作排最左侧');
    const cash = h.state().wallet.cash;
    h.click('[data-testid=machine-coin-slot]');
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(cash - 100);
    expect(h.root.querySelector('[data-coin-receipt]')!.textContent).toContain('本次已投入 1 币');
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(step(h)).toBe('bet');
    h.game.close();
  });

  it('押分步先指苹果 + 键，回退输入框；押好指启动', async () => {
    const h = await mount({ state: v2Inserted(), guide: true });
    openMachine(h);
    expect(step(h)).toBe('bet');
    expect(target(h).split(' || ')).toEqual(['[data-action="bet-inc"][data-arg="apple"]', '[data-action="bet-set"][data-arg="apple"]']);
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(step(h)).toBe('spin');
    h.game.close();
  });

  it('新开档重置引导：跳过后新开，引导从第 1 步重来', async () => {
    const h = await mount({ state: completed118().s(), guide: true });
    skipStory(h);
    skipGuide();
    h.app.navigate('settings');
    expect(step(h)).toBeNull();
    h.click('[data-action=new-game]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-confirm]');
    expect(h.state().firstRepair.mode).toBe('required');
    expect(step(h)).toBe('open-machine');
    h.game.close();
  });

  it('设置页“重看新手引导”清掉跳过标记并回店里', async () => {
    const h = await mount({ state: freshV2(), guide: true });
    h.click('[data-action=guide-skip]');
    expect(step(h)).toBeNull();
    h.app.navigate('settings');
    h.click('[data-testid=guide-replay]');
    expect(h.app['ui'].page).toBe('scene');
    expect(step(h)).toBe('open-machine');
    h.game.close();
  });

  it('R6/R20：大门弹层用 L02 原位层，店名/标题/副标题实时，去掉画内 X，玩家文案不出现“旧货铺”', async () => {
    const real = assets.assetUrl;
    const urls: Record<string, string> = {
      'door-modal-clean': '/test-door-modal-clean.png', 'door-modal-live': '/test-door-modal.png',
      'door-thumbnail': '/test-door-thumb.png', 'door-stay': '/test-door-stay.png',
    };
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => urls[id] ?? real(id));
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    h.click('[data-testid=hs-door]');
    const dlg = h.root.querySelector<HTMLElement>('[data-testid=dialog]')!;
    expect(dlg.className).toContain('door-dialog');
    expect(dlg.querySelector('.door-skin')!.getAttribute('src')).toBe('/test-door-modal-clean.png');
    expect(dlg.querySelector('.door-thumb-art')).not.toBeNull();
    expect(dlg.querySelector('.door-stay')).not.toBeNull();
    // R18-DOOR-CLEAN 去掉画内 X：不再渲染第二套关闭按钮；关闭走留店/遮罩/Esc。
    expect(dlg.querySelector('.door-close')).toBeNull();
    expect(h.text('[data-testid=dialog]')).toContain('出门去哪里');
    expect(h.text('[data-testid=dialog]')).toContain('街口杂货铺');
    expect(h.text('[data-testid=dialog]')).toContain('物品回收');
    expect(h.text('[data-testid=dialog]')).not.toContain('旧货铺');
    expect(h.root.querySelector('[data-testid=dialog-cancel]')!.getAttribute('data-action')).toBe('dialog-cancel');
    const before = structuredClone(h.state());
    h.click('[data-testid=door-destination-shop]');
    expect(h.root.querySelector('[data-testid=page-shop]')).not.toBeNull();
    expect(h.state()).toEqual(before);
    spy.mockRestore();
    h.game.close();
  });

  it('R30：通用确认弹窗是 R18 原生纸本框（局部纸纹可选），缺图仍保留同一结构与确认/取消语义', async () => {
    const real = assets.assetUrl;
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    h.click('[data-action=bet-rule][data-arg=apple]');
    // R18-UI-22 由原生框实现：纸本结构常驻，不再依赖旧整页净件。
    expect(h.root.querySelector('.dialog.confirm-dialog')).not.toBeNull();
    expect(h.root.querySelector('.dialog-skin')).toBeNull();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    h.click('[data-testid=dialog-cancel]');
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => (id === 'R18-CONFIRM-PAPER' ? '/test-paper.png' : real(id)));
    try {
      h.click('[data-action=bet-rule][data-arg=apple]');
      const dlg = h.root.querySelector<HTMLElement>('.dialog.confirm-dialog')!;
      expect(dlg).not.toBeNull();
      expect(dlg.querySelector('.dialog-paper')!.getAttribute('src')).toBe('/test-paper.png');
      expect(dlg.querySelector('[data-testid=dialog-cancel]')).not.toBeNull();
      h.click('[data-testid=dialog-cancel]');
      expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});
