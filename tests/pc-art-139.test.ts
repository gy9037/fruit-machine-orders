// @vitest-environment happy-dom
// #139 PC 整页构图：机台页固定 1586×992 设计坐标舞台的结构与命令接线、引导指向设备、新开档重置引导。
// 只验证 DOM 结构／命令与引导目标；真实几何与美术对照见 local 截图，不在 happy-dom 里断言。
import { beforeEach, describe, expect, it } from 'vitest';
import { firstRepairView } from '../src/domain';
import { resetGuide, skipGuide } from '../src/ui/guide';
import { bought118, completed118, fresh118 } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';

type H = Awaited<ReturnType<typeof mount>>;
const step = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.dataset.guideStep ?? null;
const target = (h: H) => h.root.querySelector<HTMLElement>('[data-testid=guide]')?.dataset.guideTarget ?? '';
/** 已完成首修的存档会先播 06 剧情；跳过后再操作经营层。 */
function skipStory(h: H): void {
  if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
}
const x = (el: Element) => Number((el as HTMLElement).style.getPropertyValue('--x'));

/** 三部位已修、尚未教学投币：首修下一步是投币。 */
function repaired() {
  const d = bought118();
  for (const role of ['power', 'drive', 'dispense'] as const) d.ok(firstRepairView(d.s()).parts.find((p) => p.role === role)!.repair!);
  return d;
}

describe('#139 机台整页舞台', () => {
  beforeEach(() => resetGuide());

  it('舞台含返回/资金/投币口/启动键，押分模块按美术左→右顺序摆放，通用抽屉顶条隐藏', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    const board = h.root.querySelector('[data-testid=machine-board]')!;
    expect(board).not.toBeNull();
    expect(h.root.querySelector('.drawer-bar')!.hasAttribute('hidden')).toBe(true);
    expect(board.querySelector('[data-testid=machine-back]')!.getAttribute('data-action')).toBe('drawer-close');
    expect(h.text('[data-testid=machine-funds]')).toContain('可用');
    expect(board.querySelector('[data-testid=machine-coin-slot]')!.getAttribute('data-action')).toBe('credit-insert');
    expect(board.querySelector('[data-testid=machine-start] [data-testid=spin]')).not.toBeNull();
    const cards = [...board.querySelectorAll('.bet-card')];
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual(['bet-bar', 'bet-seven', 'bet-star', 'bet-watermelon', 'bet-bell', 'bet-papaya', 'bet-orange', 'bet-apple']);
    expect(cards.map(x)).toEqual([...cards.map(x)].sort((a, b) => a - b));
    expect([...board.querySelectorAll('.mc-stock-overview [data-action=nav]')].map((b) => b.getAttribute('data-arg'))).toEqual(['inventory', 'workshop', 'recovery']);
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
    expect(h.text('[data-testid=dialog]')).toContain('投币换机台分');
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
    if (h.root.querySelector('[data-testid=credit-fill]')) h.click('[data-testid=credit-fill]');
    h.click('[data-testid=machine-start] [data-testid=spin]');
    expect(h.state().machine.pendingSpin ?? h.state().machine.lastSpin).not.toBeNull();
    h.game.close();
  });
});

describe('#139 引导指向设备', () => {
  beforeEach(() => resetGuide());

  it('打开机台先指场景机台热点，回退顶部“机台”', async () => {
    const h = await mount({ state: fresh118(), guide: true });
    expect(step(h)).toBe('open-machine');
    expect(target(h).split(' || ')).toEqual(['[data-testid=hs-machine]', '[data-testid=quick-machine]']);
    h.click('[data-testid=hs-machine]');
    expect(step(h)).toBe('repair-part');
    h.game.close();
  });

  it('投币步指机台投币口（回退余额区投币），经投币口投币后进入校准', async () => {
    const h = await mount({ state: repaired().s(), guide: true });
    openMachine(h);
    expect(step(h)).toBe('insert');
    expect(target(h).split(' || ')[0]).toBe('[data-testid=machine-coin-slot]');
    expect(target(h)).toContain('[data-testid=credit-insert]');
    h.click('[data-testid=machine-coin-slot]');
    h.click('[data-testid=dialog-confirm]');
    expect(step(h)).toBe('calibrate');
    h.game.close();
  });

  it('押分步先指苹果 + 键，回退输入框', async () => {
    const h = await mount({ state: completed118().s(), guide: true });
    skipStory(h);
    openMachine(h);
    expect(step(h)).toBe('bet');
    expect(target(h).split(' || ')).toEqual(['[data-action="bet-inc"][data-arg="apple"]', '[data-action="bet-set"][data-arg="apple"]']);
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
    const h = await mount({ state: fresh118(), guide: true });
    h.click('[data-action=guide-skip]');
    expect(step(h)).toBeNull();
    h.app.navigate('settings');
    h.click('[data-testid=guide-replay]');
    expect(h.app['ui'].page).toBe('scene');
    expect(step(h)).toBe('open-machine');
    h.game.close();
  });
});
