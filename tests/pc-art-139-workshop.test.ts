// @vitest-environment happy-dom
// #139 Page2 L06：改装整页 1586×992 舞台。净底整页、右夹板三栏同纸（待装零件／开台准备／教程）、
// 主按钮与三槽卡固定源坐标；候选、预览、配方各自内部滚动。这里是结构/坐标/可达性断言，
// 真实像素由 .local/pc-art-139/shots 的 1280/1440 截图核对。
import { describe, expect, it } from 'vitest';
import { WORKSHOP_LAYOUT, WORKSHOP_LAYERS, WORKSHOP_SLOTS } from '../src/ui/workshop-art';
import { sampleConfig } from './helpers';
import { newState } from './helpers';
import { withItems } from './t4-helpers';
import { mount } from './t6-helpers';
import { fresh118 } from './first-repair-helpers';
import type { Harness } from './t6-helpers';

const style = (h: Harness, sel: string): string => h.root.querySelector<HTMLElement>(sel)?.getAttribute('style') ?? '';
const hidden = (h: Harness, sel: string): boolean => h.root.querySelector<HTMLElement>(sel)?.hasAttribute('hidden') ?? false;
const px = (r: readonly number[]): string => `left:${r[0]}px;top:${r[1]}px;width:${r[2]}px;height:${r[3]}px`;

describe('#139 改装 L06：整页舞台与夹板源坐标', () => {
  it('一个 1586×992 舞台；净底整页，夹板/主按钮/三槽卡按 L06 坐标，页底不再追加内容', async () => {
    const h = await mount({ state: fresh118() });
    h.app.navigate('workshop');
    expect(h.root.querySelectorAll('[data-testid=workshop-bench] .ws-stage')).toHaveLength(1);
    expect(h.root.querySelectorAll('.l06-machine .ws-art')).toHaveLength(1);
    // 单测用公开资源（无 workshop-clean）：同坐标回退文字，不改变动作节点。
    expect(h.root.querySelectorAll('.ws-art-base, .ws-art-missing')).toHaveLength(1);
    // 净底已含门背灯板/电路与三槽；C 页四件覆盖层只保留坐标，不再合成（见结果文档偏差 1）。
    expect(h.root.querySelectorAll('.ws-art-layer')).toHaveLength(0);
    expect(WORKSHOP_LAYERS).toHaveLength(4);
    // 页底不再有外部标题、三槽卡行、教程块或进度块。
    expect(h.root.querySelector('.page-head')).toBeNull();
    expect(h.root.querySelector('.ws-layout')).toBeNull();
    expect(h.root.querySelector('.slots-row')).toBeNull();
    expect(h.root.querySelector('.repair-goal')).toBeNull();

    expect(style(h, '.ws-clip-tabs')).toBe(px(WORKSHOP_LAYOUT.tabs));
    expect(style(h, '.cand-col')).toBe(px(WORKSHOP_LAYOUT.candidates));
    expect(style(h, '.preview-col')).toBe(px(WORKSHOP_LAYOUT.preview));
    expect(style(h, '.ws-confirm')).toBe(px(WORKSHOP_LAYOUT.confirm));
    expect(style(h, '.ws-repair-panel')).toBe(px(WORKSHOP_LAYOUT.repairPanel));
    expect(h.root.querySelectorAll('.ws-slot-controls > .slot-card')).toHaveLength(3);
    expect(h.root.querySelectorAll('.slot-card')).toHaveLength(3);
    const chipStyles = [...h.root.querySelectorAll<HTMLElement>('.slot-card')].map((el) => el.getAttribute('style'));
    const [x, y, w, hgt] = WORKSHOP_LAYOUT.chip;
    expect(chipStyles).toEqual([0, 1, 2].map((i) => px([x + i * (w + WORKSHOP_LAYOUT.chipGap), y, w, hgt])));
    expect(h.root.querySelector('.ws-clipboard .page-head')).toBeNull();
  });

  it('三栏同纸切换：默认待装零件，切栏只换纸内栏目并保留焦点', async () => {
    const h = await mount({ state: fresh118() });
    h.app.navigate('workshop');
    expect(hidden(h, '#ws-panel-parts')).toBe(false);
    expect(hidden(h, '#ws-panel-repair')).toBe(true);
    expect(hidden(h, '#ws-panel-tutorial')).toBe(true);
    expect(h.root.querySelector('#ws-tab-parts')?.getAttribute('aria-selected')).toBe('true');

    h.click('[data-action=ws-tab][data-arg=repair]');
    expect(hidden(h, '#ws-panel-parts')).toBe(true);
    expect(hidden(h, '#ws-panel-repair')).toBe(false);
    expect(h.root.querySelector('#ws-tab-repair')?.getAttribute('aria-selected')).toBe('true');
    expect(h.root.querySelector('#ws-tab-parts')?.getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement?.getAttribute('data-arg')).toBe('repair');

    h.click('[data-action=ws-tab][data-arg=tutorial]');
    expect(hidden(h, '#ws-panel-tutorial')).toBe(false);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('tutorial');

    // 键盘 ←→ 同纸换栏（roving tabindex）。
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(hidden(h, '#ws-panel-repair')).toBe(false);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('repair');
  });
});

describe('#139 改装 L06：待装零件、预览与配方', () => {
  it('候选限制：同名安装被拒时只在主按钮上方说明原因，主按钮仍只有一个', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'efficiency' }]);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('workshop');
    const cand = Object.values(s.inventory.items).find((i) => i.defId === 'efficiency' && i.location === 'warehouse')!;
    h.click('[data-action=ws-slot][data-arg=slot_2]');
    h.click(`[data-action=ws-select][data-arg=${cand.id}]`);
    expect(h.root.querySelectorAll('[data-action=ws-install]')).toHaveLength(1);
    const install = h.root.querySelector<HTMLButtonElement>('[data-action=ws-install]')!;
    expect(install.disabled).toBe(true);
    expect(h.text('[data-testid=install-reason-slot_2]')).toContain('同名');
    expect(h.text('[data-testid=preview-slot_2]')).toContain('每分成本');
    // 主按钮上方一行承载原因，主按钮本身只保留动作名称。
    expect(install.textContent).toBe('确认安装');
  });

  it('选中候选后预览展示真实对比；升级配方在只读详情内，不撑高舞台', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [
      { defId: 'ledger' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'cable_tie' }, { defId: 'pvc_insulating_tape' },
    ]);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('workshop');
    const ledger = Object.values(s.inventory.items).find((i) => i.defId === 'ledger')!;
    h.click(`[data-action=ws-select][data-arg=${ledger.id}]`);
    expect(h.text('.ws-delta')).toContain('接单报酬');
    expect(h.text('.ws-delta')).toContain('×1.03');
    h.click(`[data-action=ws-part-info][data-arg=${ledger.id}]`);
    expect(h.root.querySelector('[data-testid=upgrade-' + ledger.id + ']')?.closest('[data-testid=ws-part-detail]')).not.toBeNull();
    expect(h.text('[data-testid=upgrade-' + ledger.id + ']')).toContain('不扣金币');
    h.click('[data-testid=dialog-cancel]');
    h.click('[data-action=ws-details]');
    expect(h.text('.all-effects')).toContain('每分成本');
    expect(h.root.querySelector('.all-effects .compare')).not.toBeNull();
  });
});

describe('#139 改装 L06：开台准备／教程同纸栏目', () => {
  it('开台准备在夹板内，主按钮承载当前目标动作而非再排一行', async () => {
    const h = await mount({ state: fresh118() });
    h.app.navigate('workshop');
    h.click('[data-action=ws-tab][data-arg=repair]');
    expect(h.root.querySelector('.ws-repair-panel [data-testid=first-repair]')).not.toBeNull();
    expect(h.root.querySelector('.ws-repair-panel .repair-current-action')).toBeNull();
    // 当前目标动作只在主按钮位上出现一次；纸内仍列其余步骤，不复制同一个命中区。
    expect(h.root.querySelectorAll('[data-testid=repair-part-power]')).toHaveLength(1);
    expect(h.root.querySelector('.ws-confirm-hold [data-testid=repair-part-power]')).not.toBeNull();
    h.click('[data-testid=repair-part-power]');
    expect(h.state().firstRepair.mode).toBe('required');
    expect(h.root.querySelectorAll('[data-testid=first-repair]')).toHaveLength(1);
  });

  it('教程备件同纸可选中；无备件档不出现教程块', async () => {
    const h = await mount({ state: fresh118() });
    h.app.navigate('workshop');
    h.click('[data-action=ws-tab][data-arg=tutorial]');
    expect(h.text('[data-testid=tutorial-spare]')).toContain('教程备件：回收分拣器（0 币安装）');
    expect(h.text('[data-testid=tutorial-spare]')).toContain('未安装');
    expect(h.text('[data-testid=upgrade-progress]')).toBe('三部位开台准备与三个通用增强槽分别记录');
    h.click('[data-action=ws-pick]');
    expect(hidden(h, '#ws-panel-parts')).toBe(false);
    expect(h.root.querySelector('[data-action=ws-install]')).not.toBeNull();
    h.game.close();

    const legacy = await mount({ state: newState() });
    legacy.app.navigate('workshop');
    expect(legacy.root.querySelector('[data-testid=tutorial-spare]')).toBeNull();
    legacy.game.close();
  });
});

describe('#139 改装 L06：三槽本体与槽卡', () => {
  it('已装件本体在机腔源坐标、槽卡显示真实名称与等级；三条命中区仍是三个通用槽', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'efficiency', slot: 'slot_1' }, { defId: 'ledger' }]);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('workshop');
    const body = h.root.querySelector<HTMLElement>('.ws-mounted-body')!;
    expect(body.getAttribute('style')).toBe(px(WORKSHOP_SLOTS.slot_1!.body));
    expect(h.root.querySelectorAll('.ws-slot-hit')).toHaveLength(3);
    expect(h.root.querySelectorAll('.ws-mounted-body img')).toHaveLength(1);
    expect(h.text('[data-testid=slot-slot_1]')).toContain('节能电路 Lv1');
    expect(h.text('[data-testid=slot-slot_1] .item-level')).toContain('Lv1');
    expect(h.text('[data-testid=slot-slot_2]')).toContain('空');
    // 三条命中区不限制部位语义：都是“通用槽”。
    for (const hit of h.root.querySelectorAll('.ws-slot-hit')) expect(hit.getAttribute('aria-label')).toMatch(/槽 \d/);
  });
});
