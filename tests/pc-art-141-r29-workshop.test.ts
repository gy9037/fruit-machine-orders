// @vitest-environment happy-dom
// #139/#141 R29 改装：R18 画外栏 + R12 净件原位；三槽同位空/预览/已装/升级/禁用；
// 选中才连线；预览与实物同 ID；禁用原因与升级材料全部读领域试算。
import { describe, expect, it } from 'vitest';
import { WORKSHOP_SLOTS } from '../src/ui/workshop-art';
import { newState, sampleConfig } from './helpers';
import { withItems } from './t4-helpers';
import { mount } from './t6-helpers';

const cfg = sampleConfig();
const itemOf = (state: ReturnType<typeof newState>, defId: string): string =>
  Object.values(state.inventory.items).find((i) => i.defId === defId)!.id;
const warehouseOf = (state: ReturnType<typeof newState>, defId: string): string =>
  Object.values(state.inventory.items).find((i) => i.defId === defId && i.location === 'warehouse')!.id;

describe('#141 R29 改装：画外栏与三槽同位', () => {
  it('1586×992 舞台在 56px 画外栏之间；画内返回/X 已移除，底栏保留四入口', async () => {
    const h = await mount({ state: newState(cfg) });
    h.app.navigate('workshop');
    expect(h.root.querySelector('[data-testid=workshop-chrome-top]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=workshop-chrome-bottom]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=workshop-gear]')).not.toBeNull();
    expect(h.root.querySelectorAll('[data-testid=workshop-nav-scene], [data-testid=workshop-nav-machine], [data-testid=workshop-nav-orders], [data-testid=workshop-nav-inventory]')).toHaveLength(4);
    expect(h.root.querySelector('.ws-nav, .ws-nav-close')).toBeNull();
    expect(h.root.querySelectorAll('.ws-stage-wrap > .ws-stage')).toHaveLength(1);
    for (const id of ['slot_1', 'slot_2', 'slot_3']) {
      expect(h.root.querySelector(`[data-testid=slot-body-${id}]`)?.getAttribute('data-state')).toBe('empty');
      expect(h.root.querySelector(`[data-testid=slot-${id}]`)?.getAttribute('data-state')).toBe('empty');
      expect(h.root.querySelector<HTMLElement>(`[data-testid=slot-body-${id}]`)?.getAttribute('style')).toBe(
        `left:${WORKSHOP_SLOTS[id]!.body[0]}px;top:${WORKSHOP_SLOTS[id]!.body[1]}px;width:${WORKSHOP_SLOTS[id]!.body[2]}px;height:${WORKSHOP_SLOTS[id]!.body[3]}px`,
      );
    }
  });

  it('未选中不预览；选中后只在目标槽出现同 ID 预览连线，切槽不串', async () => {
    const s = withItems(newState(cfg), cfg, [{ defId: 'ledger' }]);
    const h = await mount({ state: s });
    h.app.navigate('workshop');
    const ledger = warehouseOf(s, 'ledger');
    expect(h.root.querySelector('[data-testid=workshop-preview-link]')).toBeNull();
    expect(h.root.querySelector('[data-testid=slot-body-slot_1]')?.getAttribute('data-state')).toBe('empty');

    h.click(`[data-action=ws-select][data-arg=${ledger}]`);
    expect(h.root.querySelector('[data-testid=workshop-preview-link]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=slot-body-slot_1]')?.getAttribute('data-state')).toBe('preview');
    expect(h.root.querySelector('[data-testid=slot-slot_1]')?.getAttribute('data-state')).toBe('preview');
    expect(h.text('[data-testid=slot-slot_1]')).toContain('预览');
    expect(h.text('[data-testid=slot-slot_2]')).toContain('空');

    // 实物与预览都用同一件实例图和等级，不是另造一张“示例零件”。
    const previewSrc = h.root.querySelector('[data-testid=slot-body-slot_1] img.item-body')?.getAttribute('src');
    const cardSrc = h.root.querySelector('[data-testid=slot-slot_1] .slot-dot img.item-body')?.getAttribute('src');
    expect(previewSrc).not.toBeNull();
    expect(cardSrc).toBe(previewSrc);
    expect(h.root.querySelector('[data-testid=slot-body-slot_1] .ws-slot-tag')?.textContent).toBe('待安装');

    h.click('[data-action=ws-slot][data-arg=slot_2]');
    expect(h.root.querySelector('[data-testid=slot-body-slot_1]')?.getAttribute('data-state')).toBe('empty');
    expect(h.root.querySelector('[data-testid=slot-body-slot_2]')?.getAttribute('data-state')).toBe('preview');
    expect(h.text('[data-testid=slot-slot_2]')).toContain('预览');
    expect(h.root.querySelector('[data-testid=workshop-preview-link]')).not.toBeNull();
  });

  it('同名禁用一眼可辨：目标槽写不可安装，主按钮真实禁用并给出领域原因', async () => {
    const s = withItems(newState(cfg), cfg, [{ defId: 'ledger', slot: 'slot_1' }, { defId: 'ledger' }]);
    const h = await mount({ state: s });
    h.app.navigate('workshop');
    const spare = warehouseOf(s, 'ledger');
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    h.click(`[data-action=ws-select][data-arg=${spare}]`);
    expect(h.root.querySelector('[data-testid=slot-body-slot_2]')?.getAttribute('data-state')).toBe('blocked');
    expect(h.root.querySelector('[data-testid=slot-slot_2]')?.getAttribute('data-state')).toBe('blocked');
    expect(h.text('[data-testid=slot-slot_2]')).toContain('禁用');
    expect(h.root.querySelector('[data-testid=slot-slot_2] .slot-pick')?.getAttribute('aria-label')).toContain('禁用');
    expect(h.root.querySelector('[data-testid=slot-body-slot_2] .ws-slot-tag')?.textContent).toBe('不可安装');
    expect(h.root.querySelector('[data-action=ws-install]')?.hasAttribute('disabled')).toBe(true);
    expect(h.text('[data-testid=install-reason-slot_2]')).toContain('同名');
    expect(h.root.querySelector(`[data-action=ws-select][data-arg=${spare}]`)?.classList.contains('is-blocked')).toBe(true);
  });

  it('已装槽显示真实名称和可升级；材料前置与升级后效果可核对', async () => {
    const s = withItems(newState(cfg), cfg, [
      { defId: 'ledger', slot: 'slot_1' },
      { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' },
      { defId: 'pvc_insulating_tape' },
    ]);
    const h = await mount({ state: s });
    h.app.navigate('workshop');
    expect(h.root.querySelector('[data-testid=slot-body-slot_1]')?.getAttribute('data-state')).toBe('installed');
    expect(h.root.querySelector('[data-testid=slot-slot_1]')?.getAttribute('data-state')).toBe('upgrade');
    expect(h.root.querySelector('[data-testid=slot-slot_1] .slot-pick')?.getAttribute('aria-label')).toContain('履约账本 Lv1');
    expect(h.text('[data-testid=slot-slot_1]')).toContain('可升级');
    const ledger = itemOf(s, 'ledger');
    h.click(`[data-action=ws-part-info][data-arg=${ledger}]`);
    expect(h.root.querySelector(`[data-testid=upgrade-${ledger}]`)).not.toBeNull();
    expect(h.text(`[data-testid=upgrade-${ledger}]`)).toContain('自锁扎带 × 3（仓库 3）');
    expect(h.text(`[data-testid=upgrade-${ledger}]`)).toContain('PVC 电气绝缘胶带 × 1（仓库 1）');
    expect(h.text(`[data-testid=upgrade-result-${ledger}]`)).toContain('接单报酬');
    expect(h.text(`[data-testid=upgrade-result-${ledger}]`)).toContain('×1.04');
    h.click('[data-testid=dialog-cancel]');
    expect(h.root.querySelector(`[data-testid=ws-upgrade-${ledger}]`)?.hasAttribute('disabled')).toBe(false);
  });

  it('三个槽全装时给出“替换而非新增”的真实说明，槽 2/3 仍可选并预览替换', async () => {
    const s = withItems(newState(cfg), cfg, [
      { defId: 'ledger', slot: 'slot_1' },
      { defId: 'efficiency', slot: 'slot_2' },
      { defId: 'bulk', slot: 'slot_3' },
      { defId: 'scanner' },
    ]);
    const h = await mount({ state: s });
    h.app.navigate('workshop');
    expect(h.text('[data-testid=slot-slot_2]')).toContain('节能电路 Lv1');
    expect(h.text('[data-testid=slot-slot_3]')).toContain('增产转鼓 Lv1');
    expect(h.root.querySelector('[data-testid=workshop-bench]')?.textContent).toContain('三槽已满');
    const scanner = itemOf(s, 'scanner');
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    h.click(`[data-action=ws-select][data-arg=${scanner}]`);
    expect(h.root.querySelector('[data-testid=slot-body-slot_2]')?.getAttribute('data-state')).toBe('preview');
    expect(h.text('[data-testid=slot-slot_2]')).toContain('替换预览');
    expect(h.root.querySelector('[data-testid=slot-slot_2] .slot-pick')?.getAttribute('aria-label')).toContain('搜箱扫描器 Lv1');
    expect(h.root.querySelector('[data-action=ws-install]')?.hasAttribute('disabled')).toBe(false);
    expect(h.root.querySelector('[data-testid=workshop-bench]')?.textContent).toContain('替换免费；旧件回仓并保留等级');
  });
});
