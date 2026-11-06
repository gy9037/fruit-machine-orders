// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const viewportCss = readFileSync('src/ui/viewport.css', 'utf8');
import type { Harness } from './t6-helpers';

function expectReadableHistory(h: Harness): void {
  const style = document.createElement('style'); style.textContent = viewportCss; document.head.append(style);
  try {
    const dialog = h.root.querySelector('.repair-history-dialog')!; expect(dialog).not.toBeNull();
    expect(dialog.querySelector('details')?.open).toBe(true);
    const body = dialog.querySelector<HTMLElement>('.repair-details')!;
    const css = getComputedStyle(body);
    expect(css.position).toBe('static'); expect(css.overflow).toBe('visible');
    expect(css.maxHeight).toBe('none'); expect(css.backgroundColor).toBe('transparent');
    expect(body.textContent).toContain('供电'); expect(body.textContent).toContain('运转');
    const replay = dialog.querySelector<HTMLElement>('[data-action=repair-story]')!; expect(replay).not.toBeNull();
    expect(getComputedStyle(replay).color).toBe('#f6ebd2');
    expect(getComputedStyle(replay).backgroundColor).toBe('#2a2432');
  } finally { style.remove(); }
}

import { tutorialFacts } from '../src/domain';
import { renderFirstRepair } from '../src/ui/views/first-repair';
import { v2Repaired, completed118, ready118 } from './first-repair-helpers';
import { sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';

describe('#240 完成引导后机台顶部不再显示修理下拉', () => {
  it('v1旧档完成后顶部无下拉，详情里的只读记录可真正打开，取消/刷新不改原档', async () => {
    const h=await mount({state:completed118().s()});
    if(h.root.querySelector('[data-action=prologue-skip]'))h.click('[data-action=prologue-skip]');
    openMachine(h);expect(h.root.querySelector('.machine-page')).not.toBeNull();
    expect(h.root.querySelector('.machine-page [data-testid=first-repair]')).toBeNull();
    expect(h.text('.machine-page')).not.toContain('开台准备已完成');
    const before=structuredClone(h.state());const slots=h.storage.keys().sort().map(k=>[k,h.storage.peek(k)]);
    h.click('.m35-details > summary');
    const opener=h.root.querySelector<HTMLElement>('[data-testid=machine-calibration]')!;
    expect(opener.closest('.mc-stock-detail')).not.toBeNull();expect(opener.closest('.mc-legacy-copy')).toBeNull();
    h.click('[data-testid=machine-calibration]');
    expect(h.text('[data-testid=dialog]')).toContain('首次校准已提交');expectReadableHistory(h);
    expect(h.root.querySelector('[data-testid=dialog-confirm]')).toBeNull();
    h.click('[data-testid=dialog-cancel]');expect(h.state()).toEqual(before);
    expect(h.storage.keys().sort().map(k=>[k,h.storage.peek(k)])).toEqual(slots);
    h.app.dispose();const again=await mount({storage:h.storage});
    if(again.root.querySelector('[data-action=prologue-skip]'))again.click('[data-action=prologue-skip]');
    openMachine(again);expect(again.root.querySelector('.machine-page')).not.toBeNull();
    expect(again.root.querySelector('.machine-page [data-testid=first-repair]')).toBeNull();
    expect(again.state().firstRepair).toEqual(before.firstRepair);
    expect(again.state().wallet).toEqual(before.wallet);
  });
  it('v1尚未完成校准时仍有当前引导和原展开入口', async () => {
    const h=await mount({state:ready118().s()});openMachine(h);
    expect(h.root.querySelector('.machine-page [data-testid=first-repair]')).not.toBeNull();
    h.click('.m35-details > summary');h.click('[data-testid=machine-calibration]');
    expect(h.root.querySelector('[data-testid=dialog]')).toBeNull();
    expect(h.root.querySelector<HTMLDetailsElement>('[data-testid=first-repair] details')?.open).toBe(true);
  });
  it('未完成第一笔生意仍保留引导；完成后移除顶部卡，历史和资产不删', async () => {
    const d = driver(sampleConfig(), v2Repaired());
    d.ok({type:'InsertCoins',amountMinor:100}); d.ok({type:'SetBet',symbolId:'apple',amount:1});
    d.ok({type:'StartSpin'}); d.ok({type:'CompleteSpin',spinId:d.s().machine.pendingSpin!.spinId});
    const h = await mount({state:d.s()}); openMachine(h);
    expect(h.root.querySelector('[data-testid=first-repair]')).not.toBeNull();
    expect(tutorialFacts(h.state()).completed).toBe(false);
    expect(h.game.dispatch({type:'SellFruit',fruitId:'apple',qty:20}).ok).toBe(true);
    h.app.navigate('scene'); h.app.navigate('machine');
    expect(tutorialFacts(h.state()).completed).toBe(true);
    expect(h.root.querySelector('[data-testid=first-repair]')).toBeNull();
    expect(h.text()).not.toContain('修理机器已完成');
    const after = structuredClone(h.state());
    expect(renderFirstRepair(h.ctx())).toContain('修理机器已完成');
    h.click('.m35-details > summary');h.click('[data-testid=machine-calibration]');
    expect(h.text('[data-testid=dialog]')).toContain('第一笔生意已完成');expectReadableHistory(h);
    expect(h.root.querySelector('[data-testid=dialog-confirm]')).toBeNull();h.click('[data-testid=dialog-cancel]');
    h.app.dispose(); const reloaded = await mount({storage:h.storage}); openMachine(reloaded);
    expect(reloaded.root.querySelector('[data-testid=first-repair]')).toBeNull();
    expect(reloaded.state().firstRepair).toEqual(after.firstRepair);
    expect(reloaded.state().wallet).toEqual(after.wallet);
    expect(reloaded.state().inventory).toEqual(after.inventory);
  });
});
