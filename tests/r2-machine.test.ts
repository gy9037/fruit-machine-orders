// @vitest-environment happy-dom
// R2 验收：机台近景左侧整块展示、右侧结算+操作台；场景机台具备投币/取果/拉杆等实体细节，
// 主画面入口改为“投币开台”。不改变 T2/T3 的结算与命令路径。
import { describe, expect, it } from 'vitest';
import { mount, openMachine } from './t6-helpers';

describe('R2 机台近景布局', () => {
  it('左侧只有 24 灯与中央显示，没有下注/启动控件；右侧是结算记录与操作台', async () => {
    const h = await mount();
    openMachine(h);
    const stage = h.root.querySelector<HTMLElement>('.mc-stage')!;
    const side = h.root.querySelector<HTMLElement>('.mc-side')!;
    expect(stage).not.toBeNull();
    expect(side).not.toBeNull();
    expect(stage.querySelectorAll('.lamp')).toHaveLength(24);
    expect(stage.querySelector('[data-testid=machine-display]')).not.toBeNull();
    expect(stage.querySelectorAll('button')).toHaveLength(0);
    expect(stage.querySelector('.bets')).toBeNull();
    expect(stage.querySelector('.cost-row')).toBeNull();
    expect(side.querySelector('.mc-record')).not.toBeNull();
    expect(side.querySelectorAll('.bet-card')).toHaveLength(8);
    expect(side.querySelector('.cost-row')).not.toBeNull();
    expect(side.querySelector('[data-testid=spin]')).not.toBeNull();
    expect(side.querySelector('[data-action=nav][data-arg=inventory]')).not.toBeNull();
    expect(side.querySelector('[data-action=nav][data-arg=recovery]')).not.toBeNull();
  });

  it('场景机台有投币口、取果口、拉杆、钥匙孔、电源线与地面硬币；入口叫“投币开台”', async () => {
    const h = await mount();
    const machine = h.root.querySelector<HTMLElement>('[data-testid=scene-machine]')!;
    expect(machine.querySelector('.sc-coin-slot')).not.toBeNull();
    expect(machine.querySelector('.sc-lower .payout')?.textContent).toContain('取果口');
    expect(machine.querySelector('.sc-lever .ball')).not.toBeNull();
    expect(machine.querySelector('.sc-keyhole')).not.toBeNull();
    expect(machine.querySelector('.sc-coin-return')).not.toBeNull();
    expect(h.root.querySelector('.sc-power-cable')).not.toBeNull();
    expect(h.root.querySelector('.sc-floor-coins')).not.toBeNull();
    expect(h.text('[data-testid=hs-machine]')).toContain('投币开台');
  });

  it('机台页仍是 8 项下注与既有结算命令入口（T2/T3 行为不重写）', async () => {
    const h = await mount();
    openMachine(h);
    expect(h.root.querySelectorAll('.bet-card')).toHaveLength(8);
    expect(h.root.querySelector('[data-testid=spin]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=bets-clear]')).not.toBeNull();
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果');
    expect(h.text('[data-testid=bet-bar]')).toContain('火龙果');
  });
});
