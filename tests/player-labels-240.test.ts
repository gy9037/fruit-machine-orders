// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { fruitName, itemName, playerDiagnostic, qualityBadge, qualityText, symbolName } from '../src/ui/format';
import { renderBanner } from '../src/ui/views/shell';
import { renderRecovery, renderSessionPage } from '../src/ui/views/system';
import { sampleConfig } from './helpers';
import { bought118, freshV2 } from './first-repair-helpers';
import { mount, newState, openMachine } from './t6-helpers';

/** Deliberately inspect text and accessibility labels, never data-* routing/save IDs. */
function playerText(root: HTMLElement): string {
  return (root.textContent ?? '') + [...root.querySelectorAll('[title],[aria-label],img[alt]')].map(e => [e.getAttribute('title'),e.getAttribute('aria-label'),e.getAttribute('alt')].join(' ')).join(' ');
}
const opaque = /\bit_\d+\b|\bsp_\d+\b|\bm\d+@|fmo:|\b[a-z]+(?:_[a-z0-9]+)+\b/i;
function check(html: string): string {
  const root = document.createElement('div'); root.innerHTML = html;
  const text = playerText(root); expect(text).not.toMatch(opaque); return text;
}

describe('#240 玩家文字不暴露内部标识', () => {
  it('维修原件、保管处与取回确认用名称；取消不改同件身份或存档', async () => {
    for (const state of [freshV2(), bought118().s()]) {
      const h = await mount({state}); openMachine(h);
      check(h.root.innerHTML); const before = structuredClone(h.state());
      h.app.navigate('shop'); check(h.root.innerHTML);
      const d = bought118(); d.ok({type:'SellLowPrice',itemIds:['it_000002']});
      h.app.dispose(); const held = await mount({state:d.s()}); openMachine(held);
      held.click('[data-testid=repair-reclaim-power]');
      expect(check(held.root.innerHTML)).toContain('供电');
      const unchanged = structuredClone(held.state()); held.click('[data-testid=dialog-cancel]');
      expect(held.state()).toEqual(unchanged); expect(h.state()).toEqual(before);
    }
  });
  it('正常玩家页面、title与aria-label只显示名称；路由仍保留内部ID', async () => {
    const h = await mount({state:newState()}); const before = structuredClone(h.state());
    for (const page of ['machine','inventory','workshop','search','shop','settings','recovery','help','scene'] as const) {
      h.app.navigate(page); check(h.root.innerHTML);
    }
    expect(h.state()).toEqual(before);
    expect(h.root.querySelector('[data-action]')).not.toBeNull();
  });
  it('未知字典项和品质提示不用原始ID；诊断仅在展示时脱敏，原始诊断不变', async () => {
    const config = sampleConfig();
    expect([fruitName('fruit_unknown'),symbolName('symbol_unknown'),itemName(config,'it_000002'),qualityText('quality_unknown')].join(' ')).not.toMatch(opaque);
    check(qualityBadge('quality_unknown'));
    const h = await mount(); const ctx = h.ctx();
    const raw = '存档 it_000002 / enclosed_switching_psu / m1@m1-economy-6 / fmo:save:bad 无法读取';
    ctx.status = {...ctx.status,mode:'recovery',lastError:raw,headWarning:raw,corruptBackupKey:'fmo:save:bad',slots:[{slot:'A',raw:'{}',seq:null,failure:'invariants',detail:raw}]};
    const snapshot = structuredClone(ctx.status);
    check(renderSessionPage(ctx)); check(renderRecovery(ctx));
    check(renderBanner({...ctx,status:{...ctx.status,mode:'save-failed'}}));
    expect(ctx.status).toEqual(snapshot); expect(playerDiagnostic('请重试保存')).toBe('请重试保存');
  });
});
