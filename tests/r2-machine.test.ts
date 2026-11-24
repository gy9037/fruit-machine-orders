// @vitest-environment happy-dom
// R2 验收（UI-02 更新）：右水果机上部抽奖展示、下部操作区；左侧短结算 + 存货摘要；场景水果机具备实体细节；
// 固定投注策略只设置押分，不启动、不扣款、不改规则。
import { describe, expect, it } from 'vitest';
import { sampleConfig } from './helpers';
import { fixedBox } from './t4-helpers';
import { fillCredits, key, mountHistorical as mount, openMachine } from './t6-helpers';

describe('R2 水果机近景布局', () => {
  it('右侧水果机 24 灯/中央屏/8 押分列与精简操作排；左侧短结果卡与存货，不重复下注控件', async () => {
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
    expect(stage.querySelector('.mc-memory')).not.toBeNull();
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
    expect(h.root.querySelector('.mc-memory')).not.toBeNull();
    expect(h.text('[data-testid=bet-apple]')).toContain('苹果');
    // #141 R5B：特殊符号奖励改为机台积分（不再出果篮）。未押的键不写可得数。
    expect(h.text('[data-testid=bet-bar]')).toContain('未押');
    expect(h.text('[data-testid=bet-bar]')).not.toContain('四果篮');
    expect(h.root.querySelector('.m35-reward-cell[data-award=bar]')?.getAttribute('aria-label')).toContain('机台积分');
  });

  it('只保留上次/清空共用键，两盖板不接受操作，恢复与清空都不扣款或启动', async () => {
    const h = await mount();
    openMachine(h);
    expect(h.root.querySelectorAll('[data-testid=preset-uniform], [data-testid=preset-fruit], [data-testid=preset-high]')).toHaveLength(0);
    expect(h.root.querySelectorAll('.mc-expansion-cover')).toHaveLength(2);
    for (const cover of h.root.querySelectorAll('.mc-expansion-cover')) {
      expect(cover.hasAttribute('data-action')).toBe(false);
      expect(cover.hasAttribute('tabindex')).toBe(false);
    }
    const shared = h.root.querySelector<HTMLButtonElement>('.mc-memory')!;
    expect(shared.textContent).toBe('上次');
    expect(shared.disabled).toBe(true);
    h.click('[data-action=bet-inc][data-arg=apple]');
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.root.querySelector('.mc-memory')).toBe(shared);
    expect(shared.textContent).toBe('清空');
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    const cash = h.state().wallet.cash;
    const lastSpin = h.state().machine.lastSpin;
    shared.focus();
    h.click('[data-testid=bets-clear]');
    expect(Object.values(h.state().machine.bets).every(v => v === 0)).toBe(true);
    expect(shared.textContent).toBe('上次');
    shared.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(Object.values(h.state().machine.bets).every(v => v === 0)).toBe(true);
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    shared.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(shared);
    h.click('[data-testid=preset-last]');
    expect(h.state().machine.bets.apple).toBe(2);
    expect(h.state().machine.bets.orange).toBe(0);
    expect(shared.textContent).toBe('清空');
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.state().machine.lastSpin).toEqual(lastSpin);
    expect(document.activeElement).toBe(shared);
  });

  it('会话不可写、开奖中、搜箱中禁用策略并显示原因', async () => {
    const h = await mount();
    openMachine(h);
    h.storage.failWrites = true;
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    expect(h.root.querySelector<HTMLButtonElement>('.mc-memory')!.disabled).toBe(true);
    expect(h.root.querySelector('.mc-memory')!.getAttribute('title')).toContain('进度尚未保存');

    const spin = await mount();
    openMachine(spin);
    spin.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(spin);
    spin.click('[data-testid=spin]');
    expect(spin.root.querySelector<HTMLButtonElement>('.mc-memory')!.disabled).toBe(true);
    expect(spin.root.querySelector('.mc-memory')!.getAttribute('title')).toContain('正在开奖');
    spin.runTimers();

    const config = fixedBox(sampleConfig(), 'scrap', { count: 1, quality: 'green', componentBp: 10000 });
    const box = await mount({ config });
    key({ key: '4', code: 'Digit4', altKey: true });
    box.click('[data-testid=shop-browse]');
    box.click('[data-action=buy-box][data-arg=scrap]');
    box.click('[data-testid=dialog-confirm]');
    key({ key: '1', code: 'Digit1', altKey: true });
    expect(box.root.querySelector<HTMLButtonElement>('.mc-memory')!.disabled).toBe(true);
    expect(box.root.querySelector('.mc-memory')!.getAttribute('title')).toContain('正在搜箱');
  });

  it('策略保存结果未知：提示待核对，不误报未写入', async () => {
    const h = await mount();
    openMachine(h);
    for (const symbol of h.config.machine.symbols) h.click(`[data-action=bet-inc][data-arg=${symbol.id}]`);
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    h.click('[data-testid=bets-clear]');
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
    h.click('[data-testid=preset-last]');
    const note = h.text('[data-testid=bet-note]');
    expect(note).toContain('待核对');
    expect(note).not.toContain('未写入');
  });

  it('策略中途保存失败：保留已生效项并明确提示，不继续提交', async () => {
    const h = await mount();
    openMachine(h);
    for (const symbol of h.config.machine.symbols) h.click(`[data-action=bet-inc][data-arg=${symbol.id}]`);
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    h.click('[data-testid=bets-clear]');
    const ids = h.config.machine.symbols.map((x) => x.id);
    let writes = 0;
    h.storage.onWrite = () => {
      writes += 1;
      return writes === 3 ? 'fail' : 'ok';
    };
    h.click('[data-testid=preset-last]');
    const bets = h.state().machine.bets;
    const min = h.config.machine.bet.min;
    expect(bets[ids[0]!]).toBe(min);
    expect(bets[ids[1]!]).toBe(0);
    expect(bets[ids[2]!]).toBe(0);
    expect(h.state().machine.lastSpin).not.toBeNull();
    expect(h.text('[data-testid=bet-note]')).toContain('策略未全部生效');
    expect(h.text('[data-testid=bet-note]')).toContain('已生效');
  });
});
