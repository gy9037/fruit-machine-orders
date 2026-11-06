// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { tutorialFacts } from '../src/domain';
import { renderFirstRepair } from '../src/ui/views/first-repair';
import { v2Repaired } from './first-repair-helpers';
import { sampleConfig } from './helpers';
import { driver } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';

describe('#240 完成引导后机台顶部不再显示修理下拉', () => {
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
    expect(renderFirstRepair(h.ctx())).toContain('修理机器已完成'); // explicit history renderer kept
    h.app.dispose(); const reloaded = await mount({storage:h.storage}); openMachine(reloaded);
    expect(reloaded.root.querySelector('[data-testid=first-repair]')).toBeNull();
    expect(reloaded.state().firstRepair).toEqual(after.firstRepair);
    expect(reloaded.state().wallet).toEqual(after.wallet);
    expect(reloaded.state().inventory).toEqual(after.inventory);
  });
});
