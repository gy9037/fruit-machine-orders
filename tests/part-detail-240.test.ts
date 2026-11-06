// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { withItems } from './t4-helpers';
import { sampleConfig } from './helpers';
import { mount, newState } from './t6-helpers';

describe('#240 分区零件只读详情', () => {
  it('概况、效果、安装、升级都有独立区域，真实配方不丢；关闭不安装、不升级且回焦', async () => {
    const config = sampleConfig(), s = withItems(newState(config),config,[{defId:'ledger'},{defId:'cable_tie'}]);
    const item = Object.values(s.inventory.items).find(i=>i.defId==='ledger')!;
    const h = await mount({config,state:s}); h.app.navigate('workshop');
    const opener = h.root.querySelector<HTMLButtonElement>(`[data-action=ws-part-info][data-arg=${item.id}]`)!;
    const before = structuredClone(h.state()); opener.focus(); opener.click();
    expect(h.root.querySelector('[role=dialog]')?.classList.contains('part-detail-dialog')).toBe(true);
    const detail = h.root.querySelector('[data-testid=ws-part-detail]')!;
    for (const label of ['零件概况','当前效果','安装规则','升级条件']) expect(detail.querySelector(`section[aria-label="${label}"]`)).not.toBeNull();
    expect(detail.textContent).toContain('接单报酬'); expect(detail.textContent).toContain('×1.03');
    expect(detail.textContent).toContain('升级 Lv1 → Lv2'); expect(detail.textContent).toContain('不扣金币');
    expect(detail.querySelector('[data-action]')).toBeNull();
    expect(h.root.querySelector('[data-testid=dialog-confirm]')).toBeNull();
    h.click('[data-testid=dialog-cancel]'); expect(h.state()).toEqual(before);
    expect(document.activeElement?.getAttribute('data-action')).toBe('ws-part-info');
    h.app.navigate('scene'); h.click('[data-testid=quick-machine]');
    h.click('[data-testid=machine-coin-slot]');
    expect(h.root.querySelector('[role=dialog]')?.classList.contains('part-detail-dialog')).toBe(false);
  });
});
