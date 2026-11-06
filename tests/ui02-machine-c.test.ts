// @vitest-environment happy-dom
// UI-02：L01-C 水果机整页占位。验证右侧水果机、左上短结果卡、左下存货与明细弹层的结构／数据来源；
// 不替代真实浏览器几何、200% 缩放或最终美术验收。
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../src/persistence/storage';
import { forceStop, sampleConfig } from './helpers';
import { MockLockManager, settle } from './t5-helpers';
import { fillCredits, key, mountHistorical as mount, openMachine } from './t6-helpers';

describe('UI-02 水果机 C 布局', () => {
  it('经营更新保留玩家展开的结算详情和焦点，关闭后不自动重开', async () => {
    const h = await mount();
    openMachine(h);
    const details = h.root.querySelector<HTMLDetailsElement>('.mc-side-details')!;
    const summary = details.querySelector('summary')!;
    details.open = true;
    summary.focus();
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.root.querySelector('.mc-side-details')).toBe(details);
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(summary);
    details.open = false;
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(details.open).toBe(false);
  });

  it('水果机在右、左侧依次为短结果卡／反馈／存货；存货含四果主面板（新档无历史水果）、3 槽与三个经营入口及记录入口', async () => {
    const h = await mount();
    openMachine(h);
    const stage = h.root.querySelector<HTMLElement>('.mc-stage')!;
    const side = h.root.querySelector<HTMLElement>('.mc-side')!;
    expect(stage.querySelectorAll('.lamp')).toHaveLength(24);
    expect(stage.querySelectorAll('.bet-card')).toHaveLength(8);
    expect(stage.querySelector('[data-testid=machine-display]')).not.toBeNull();
    expect(stage.querySelector('[data-testid=spin]')).not.toBeNull();
    expect(stage.querySelector('.mc-memory')).not.toBeNull();

    const children = [...side.children].filter(el => !el.classList.contains('page-art')).map((el) => el.className);
    expect(children[0]).toContain('mc-record');
    expect(children[1]).toContain('mc-feedback');
    expect(children[2]).toContain('mc-stock-overview');
    expect(children[3]).toContain('mc-side-details');
    expect(side.querySelector('.mc-side-details .mc-inventory')).not.toBeNull();
    expect(side.querySelector('.mc-record')!.closest('details')).toBeNull();
    expect(side.querySelector('.bet-card')).toBeNull();

    const inventory = side.querySelector<HTMLElement>('[data-testid=mc-inventory]')!;
    expect([...inventory.querySelectorAll('.mc-fruits li')].map((li) => li.getAttribute('data-testid'))).toEqual([
      'mc-fruit-apple',
      'mc-fruit-orange',
      'mc-fruit-papaya',
      'mc-fruit-watermelon',
    ]);
    expect(inventory.querySelectorAll('.mc-slots li')).toHaveLength(3);
    expect(inventory.querySelectorAll('.mc-inv-actions button')).toHaveLength(4);
    const records = inventory.querySelector('[data-testid=machine-calibration]')!;
    expect(records.textContent).toContain('查看修理记录');
    expect([...inventory.querySelectorAll('.mc-inv-actions button')].filter(b => b !== records)).toHaveLength(3);
    expect(h.text('[data-testid=mc-inventory-counts]')).toContain('材料');
    expect(h.text('[data-testid=mc-inventory-counts]')).toContain('未装增强件');
    expect(h.text('[data-testid=mc-inventory-counts]')).toContain('水果');
    // 没有多局历史：只有一张最近一局短卡。
    expect(h.root.querySelectorAll('[data-testid=mc-record]')).toHaveLength(1);
    expect(h.root.querySelector('.mc-history, .mc-log-item')).toBeNull();
  });

  it('待机与待开奖中央屏无数字；待开奖时明细禁用并写明原因', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    expect(h.text('[data-testid=machine-display]')).not.toMatch(/\d/);
    expect(h.text('[data-testid=mc-result-summary]')).toBe('尚无记录');
    expect(h.text('[data-testid=mc-result-points]')).toContain('—');
    // R38 零态：不再重复“上局水果”标签/第二处“尚无记录”，明细键隐藏。
    const rec = h.root.querySelector<HTMLElement>('[data-testid=mc-record]')!;
    expect(rec.classList.contains('is-zero')).toBe(true);
    expect(rec.querySelector('.mc-result-fruits .mc-line-label')).toBeNull();
    expect(rec.querySelector('.m35-record-tag')).toBeNull();
    const disabled = h.root.querySelector<HTMLButtonElement>('[data-testid=machine-detail]')!;
    expect(disabled.hidden).toBe(true);
    expect(disabled.disabled).toBe(true);
    expect(disabled.getAttribute('title')).toContain('尚无开奖记录');

    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    const pending = h.state().machine.pendingSpin!;
    expect(h.text('[data-testid=machine-display]')).not.toMatch(/\d/);
    expect(h.text('[data-testid=mc-result-summary]')).toContain('开奖中');
    expect(h.text('[data-testid=mc-record]')).toContain(pending.spinId);
    const pendingDetail = h.root.querySelector<HTMLButtonElement>('[data-testid=machine-detail]')!;
    expect(pendingDetail.disabled).toBe(true);
    expect(pendingDetail.getAttribute('title')).toContain('停灯后');
    // StartSpin 已从机台扣分（#120），待开奖时写明本局已扣分，不再预测扣后余额。
    expect(h.text('.mc-avail-line')).toContain('扣 1 分');
    expect(h.text('.mc-avail-line')).not.toContain('开奖后');
  });

  it('停灯后短卡显示最近一局；查看明细复用 settlementDetail，Esc 关闭并回到入口', async () => {
    const config = forceStop(sampleConfig(), 'apple_big_1');
    const h = await mount({ config });
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    h.runTimers();
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.text('[data-testid=mc-result-summary]')).toContain('苹果');
    expect(h.text('[data-testid=machine-display]')).not.toMatch(/\d/);

    const btn = h.root.querySelector<HTMLButtonElement>('[data-testid=machine-detail]')!;
    expect(btn.disabled).toBe(false);
    btn.focus();
    btn.click();
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
    const dialog = h.text('[data-testid=dialog]');
    expect(dialog).toContain('最近一局 · 完整结算');
    expect(dialog).not.toContain('交易编号');
    expect(dialog).not.toContain(h.state().machine.lastSpin!.spinId);
    expect(dialog).toContain('押分快照');
    expect(dialog).toContain('奖励价值');
    expect(dialog).toContain('入库');
    key({ key: 'Escape' });
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('只读副本仍保留具体禁用原因；短卡与存货照常显示', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    const writer = await mount({ storage, locks });
    const reader = await mount({ storage, locks });
    openMachine(reader);
    expect(reader.game.status().mode).toBe('readonly');
    expect(reader.text('[data-testid=spin-reason]')).toContain('只读副本');
    expect(reader.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!.disabled).toBe(true);
    expect(reader.text('[data-testid=mc-result-summary]')).toBe('尚无记录');
    expect(reader.root.querySelector('[data-testid=mc-inventory]')).not.toBeNull();
    writer.game.close();
    await settle();
  });
});
