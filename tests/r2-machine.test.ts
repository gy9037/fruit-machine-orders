// @vitest-environment happy-dom
// R2 验收（UI-02 更新）：右水果机上部抽奖展示、下部操作区；左侧短结算 + 存货摘要；场景水果机具备实体细节；
// 固定投注策略只设置押分，不启动、不扣款、不改规则。
import { describe, expect, it } from 'vitest';
import { sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { fillCredits, key, mountHistorical as mount, openMachine } from './t6-helpers';

describe('R2 水果机近景布局', () => {
  it('右侧水果机 24 灯/中央屏/8 押分列与六功能键；左侧短结果卡与存货，不重复下注控件', async () => {
    const h = await mount();
    openMachine(h);
    const stage = h.root.querySelector<HTMLElement>('.mc-stage')!;
    const side = h.root.querySelector<HTMLElement>('.mc-side')!;
    expect(stage).not.toBeNull();
    expect(side).not.toBeNull();
    expect(stage.querySelectorAll('.lamp')).toHaveLength(24);
    expect(stage.querySelector('[data-testid=machine-display]')).not.toBeNull();
    expect(stage.querySelector('.mc-deck')).not.toBeNull();
    expect(stage.querySelectorAll('.bet-card')).toHaveLength(8);
    expect(stage.querySelector('[data-testid=spin]')).not.toBeNull();
    expect(stage.querySelector('[data-testid=bets-clear]')).not.toBeNull();
    expect(stage.querySelector('.mc-lever')).toBeNull();
    expect(side.querySelector('.mc-record')).not.toBeNull();
    expect(side.querySelector('[data-testid=mc-inventory]')).not.toBeNull();
    expect(side.querySelector('.bet-card')).toBeNull();
    expect(side.querySelector('[data-testid=spin]')).toBeNull();
  });

  it('场景水果机有投币口、取果口、操作台、钥匙孔、电源线与地面硬币；入口叫“投币开台”', async () => {
    const h = await mount();
    const machine = h.root.querySelector<HTMLElement>('[data-testid=scene-machine]')!;
    expect(machine.querySelector('.sc-deck-slot')).not.toBeNull();
    expect(machine.querySelector('.sc-lower .payout')?.textContent).toContain('取果口');
    expect(machine.querySelector('.sc-deck')).not.toBeNull();
    expect(machine.querySelector('.sc-keyhole')).not.toBeNull();
    expect(machine.querySelector('.sc-coin-return')).not.toBeNull();
    expect(h.root.querySelector('.sc-power-cable')).not.toBeNull();
    expect(h.root.querySelector('.sc-floor-coins')).not.toBeNull();
    expect(h.text('[data-testid=hs-machine]')).toContain('投币开台');
  });

  it('水果机页仍是 8 项下注与既有结算命令入口（T2/T3 行为不重写）', async () => {
    const h = await mount();
    openMachine(h);
    expect(h.root.querySelectorAll('.bet-card')).toHaveLength(8);
    expect(h.root.querySelector('[data-testid=spin]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=bets-clear]')).not.toBeNull();
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果');
    // #141 R5B：特殊符号奖励改为机台积分（不再出果篮）。
    expect(h.text('[data-testid=bet-bar]')).toContain('机台积分');
  });

  it('固定投注策略：均注/水果/高倍/上次押分只改押分，不启动开奖', async () => {
    const h = await mount();
    openMachine(h);
    const min = h.config.machine.bet.min;
    const bets = (): Record<string, number> => h.state().machine.bets;
    const lastSpin = (): unknown => h.state().machine.lastSpin;

    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=preset-last]')!.disabled).toBe(true);
    expect(h.root.querySelector('[data-testid=preset-hint]')).toBeNull();

    h.click('[data-testid=preset-uniform]');
    expect(Object.values(bets()).every((v) => v === min)).toBe(true);
    expect(lastSpin()).toBeNull();

    h.click('[data-testid=preset-fruit]');
    expect(bets().apple).toBe(min);
    expect(bets().orange).toBe(min);
    expect(bets().papaya).toBe(min);
    expect(bets().watermelon).toBe(min);
    expect(bets().bell).toBe(min);
    expect(bets().star).toBe(0);
    expect(bets().seven).toBe(0);
    expect(bets().bar).toBe(0);

    h.click('[data-testid=preset-high]');
    expect(bets().star).toBe(min);
    expect(bets().seven).toBe(min);
    expect(bets().bar).toBe(min);
    expect(bets().apple).toBe(0);
    expect(lastSpin()).toBeNull();

    // 上一次开奖前的押分可恢复；先设置一个非默认组合并开奖。
    h.click('[data-testid=bets-clear]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(lastSpin()).not.toBeNull();
    h.click('[data-testid=preset-uniform]');
    expect(bets().apple).toBe(min);
    h.click('[data-testid=preset-last]');
    expect(bets().apple).toBe(2);
    expect(bets().orange).toBe(0);
  });

  it('会话不可写、开奖中、搜箱中禁用策略并显示原因', async () => {
    const h = await mount();
    openMachine(h);
    h.storage.failWrites = true;
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=preset-uniform]')!.disabled).toBe(true);
    expect(h.text('[data-testid=preset-hint]')).toContain('进度尚未保存');

    const spin = await mount();
    openMachine(spin);
    spin.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(spin);
    spin.click('[data-testid=spin]');
    expect(spin.root.querySelector<HTMLButtonElement>('[data-testid=preset-uniform]')!.disabled).toBe(true);
    expect(spin.text('[data-testid=preset-hint]')).toContain('正在开奖');
    spin.runTimers();

    const config = fixedBox(sampleConfig(), 'scrap', { count: 1, quality: 'green', componentBp: 10000 });
    const box = await mount({ config });
    key({ key: '4', code: 'Digit4', altKey: true });
    box.click('[data-testid=shop-browse]');
    box.click('[data-action=buy-box][data-arg=scrap]');
    box.click('[data-testid=dialog-confirm]');
    key({ key: '1', code: 'Digit1', altKey: true });
    expect(box.root.querySelector<HTMLButtonElement>('[data-testid=preset-uniform]')!.disabled).toBe(true);
    expect(box.text('[data-testid=preset-hint]')).toContain('正在搜箱');
  });

  it('策略保存结果未知：提示待核对，不误报未写入', async () => {
    const h = await mount();
    openMachine(h);
    let writes = 0;
    let fault = false;
    h.storage.onWrite = () => {
      writes += 1;
      if (writes === 3) {
        fault = true;
        return 'throw-after-write';
      }
      return 'ok';
    };
    h.storage.onRead = (key, stored) => {
      if (fault && key.includes(':slot')) throw new Error('readback failed');
      return stored;
    };
    h.click('[data-testid=preset-uniform]');
    const note = h.text('[data-testid=bet-note]');
    expect(note).toContain('待核对');
    expect(note).not.toContain('未写入');
  });

  it('策略中途保存失败：保留已生效项并明确提示，不继续提交', async () => {
    const h = await mount();
    openMachine(h);
    const ids = h.config.machine.symbols.map((x) => x.id);
    let writes = 0;
    h.storage.onWrite = () => {
      writes += 1;
      return writes === 3 ? 'fail' : 'ok';
    };
    h.click('[data-testid=preset-uniform]');
    const bets = h.state().machine.bets;
    const min = h.config.machine.bet.min;
    expect(bets[ids[0]!]).toBe(min);
    expect(bets[ids[1]!]).toBe(0);
    expect(bets[ids[2]!]).toBe(0);
    expect(h.state().machine.lastSpin).toBeNull();
    expect(h.text('[data-testid=bet-note]')).toContain('策略未全部生效');
    expect(h.text('[data-testid=bet-note]')).toContain('已生效');
  });
});
