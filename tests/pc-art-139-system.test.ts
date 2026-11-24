// @vitest-environment happy-dom
// #139 Page2 L11：系统三页共用 1586×992 舞台与外轮廓，三页各自纸面；标题/侧签/按钮/步骤按 P01 源坐标。
// 实时状态优先：警告条不烘焙“保存失败”，开关 checked 与皮肤件同源，声音面板只存偏好不播放。
import { describe, expect, it } from 'vitest';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { mount } from './t6-helpers';
import type { Harness } from './t6-helpers';
import { newState } from './helpers';

const style = (h: Harness, sel: string): string => h.root.querySelector<HTMLElement>(sel)?.getAttribute('style') ?? '';
const hidden = (h: Harness, sel: string): boolean => h.root.querySelector<HTMLElement>(sel)?.hasAttribute('hidden') ?? false;

describe('#139 系统三页：共用舞台与外轮廓', () => {
  it('三页只有一个舞台与一套外框；切页只换纸面、标题与内容', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=settings]');
    const stage = (): HTMLElement => h.root.querySelector<HTMLElement>('.sys-stage')!;
    expect(h.root.querySelectorAll('.sys-stage')).toHaveLength(1);
    expect(stage().getAttribute('data-page')).toBe('settings');
    expect(style(h, '.sysp-title')).toContain('--x:394;--y:163');
    // R19：返回/钱包/页面名移到画外顶栏，舞台内不再重复返回与关闭。
    expect(h.root.querySelector('[data-testid=sys-back]')?.closest('.sys-chrome-top')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=sys-chrome-top] [data-testid=system-wallet]')).not.toBeNull();
    expect(h.root.querySelector('.sys-stage [data-testid=sys-back], .sys-stage [data-testid=sys-close]')).toBeNull();
    expect(h.root.querySelectorAll('[data-testid=sys-chrome-bottom] .sys-chrome-nav-item')).toHaveLength(4);
    expect(h.root.querySelector('[data-testid=sys-gear]')).not.toBeNull();
    expect(h.root.querySelector('.sys-stage-wrap')).not.toBeNull();
    expect(h.root.querySelectorAll('.sys-tab')).toHaveLength(3);

    h.click('[data-testid=sys-tab-recovery]');
    expect(stage().getAttribute('data-page')).toBe('recovery');
    expect(h.text('.sysp-title')).toBe('恢复与存档');
    expect(h.root.querySelector('[data-testid=sys-tab-recovery]')?.getAttribute('aria-current')).toBe('page');
    expect(h.root.querySelectorAll('.sys-stage')).toHaveLength(1);

    h.click('[data-testid=sys-tab-help]');
    expect(stage().getAttribute('data-page')).toBe('help');
    expect(h.text('.sysp-title')).toBe('经营手册');
    expect(h.root.querySelectorAll('.sys-stage')).toHaveLength(1);
  });
});

describe('#139 设置：显示区开关、声音次级面板与存档管理坐标', () => {
  it('两行开关落在 P01 开关位，checked 与皮肤件同源，说明不改变计时', async () => {
    const h = await mount();
    const before = structuredClone(h.state());
    h.click('[data-action=nav][data-arg=settings]');
    expect(style(h, '[data-testid=pref-reduced]')).toContain('--x:420;--y:358');
    expect(style(h, '[data-testid=pref-contrast]')).toContain('--x:420;--y:465');
    expect(h.text('[data-testid=pref-reduced]')).toContain('仅调整显示，不改变游戏计时');
    const input = h.root.querySelector<HTMLInputElement>('[data-action=pref-reduced]')!;
    expect(input.checked).toBe(false);
    input.click();
    expect(input.checked).toBe(true);
    expect(h.text('[data-testid=pref-reduced] .sys-switch-state')).toBe('开');
    expect(h.state()).toEqual(before);
  });

  it('声音设置只作显示区内次级面板：打开盖住显示卡、收起恢复原设计、不触发播放', async () => {
    const h = await mount();
    const before = structuredClone(h.state());
    h.click('[data-action=nav][data-arg=settings]');
    const panel = (): HTMLElement => h.root.querySelector<HTMLElement>('#sys-audio-panel')!;
    expect(panel().hasAttribute('hidden')).toBe(true);
    h.click('[data-testid=audio-open]');
    expect(panel().hasAttribute('hidden')).toBe(false);
    expect(h.text('[data-testid=audio-deferred]')).toContain('本轮暂缓接入新的声音内容');
    expect(style(h, '#sys-audio-panel')).toContain('--x:377;--y:250;--w:950;--h:318');
    expect(hidden(h, '.sysp-links')).toBe(true);
    expect(hidden(h, '.sysp-prefs')).toBe(true);
    expect(document.activeElement?.id).toBe('audio-h');
    // 只存偏好：静音与音量写入本机偏好，不产生故事层/音频层，也不改游戏状态。
    h.root.querySelector<HTMLInputElement>('[data-action=pref-muted]')!.click();
    expect(JSON.parse(h.storage.peek(SAVE_KEYS.settings)!)).toMatchObject({ muted: true });
    expect(h.root.querySelector('[data-action=prologue-start]')).toBeNull();
    expect(h.root.querySelector('audio')).toBeNull();
    expect(h.state()).toEqual(before);
    h.click('[data-testid=audio-close]');
    expect(panel().hasAttribute('hidden')).toBe(true);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('audio-open');
    expect(hidden(h, '.sysp-links')).toBe(false);
    expect(hidden(h, '.sysp-prefs')).toBe(false);
  });

  it('存档管理三键与提示落在 P01 框内；导入展开不撑高整夹', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=settings]');
    expect(style(h, '[data-action=export-save]')).toContain('--x:589;--y:733;--w:236;--h:59');
    expect(style(h, '[data-testid=import-open]')).toContain('--x:863;--y:733;--w:241;--h:59');
    expect(style(h, '[data-action=new-game]')).toContain('--x:683;--y:832;--w:320;--h:57');
    expect(style(h, '.sysp-hint')).toContain('--x:620;--y:897');
    expect(h.text('[data-testid=settings-save-lead]')).toContain('进度会自动保存');
    expect(h.root.querySelector('[data-testid=replace-block]')).toBeNull();
    h.click('[data-testid=import-open]');
    expect(style(h, '[data-testid=import-panel]')).toContain('--x:377;--y:250;--w:950;--h:318');
  });
});

describe('#139 经营手册：四目录、三步骤、注记、重看坐标', () => {
  it('目录与步骤按 P01 源坐标；四主题都可切，长细则在纸内滚动区', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=help]');
    const toc = [...h.root.querySelectorAll<HTMLElement>('.sysp-toc-item')];
    expect(toc).toHaveLength(4);
    expect(toc.map((b) => b.getAttribute('id'))).toEqual(['help-tab-machine', 'help-tab-orders', 'help-tab-boxes', 'help-tab-keys']);
    expect(toc[0]!.textContent).toBe('机台与水果');
    expect(h.text('.sysp-help-title')).toBe('从机台到水果');
    expect(toc[0]!.getAttribute('style')).toContain('--x:377;--y:308;--w:207;--h:61');
    expect(toc[3]!.getAttribute('style')).toContain('--y:557');

    const steps = [...h.root.querySelectorAll<HTMLElement>('.sysp-step')];
    expect(steps).toHaveLength(3);
    expect(steps[0]!.getAttribute('style')).toContain('--y:11');
    expect(steps[2]!.getAttribute('style')).toContain('--y:247');
    expect(style(h, '.sysp-note')).toContain('--x:4;--y:368;--w:676;--h:82');
    const ctas = [...h.root.querySelectorAll<HTMLElement>('.sys-help-cta')];
    expect(ctas.map((b) => b.getAttribute('data-action'))).toEqual(['prologue-experience', 'prologue-replay']);
    expect(h.root.querySelectorAll('.sys-help-replay')).toHaveLength(1);
    expect(ctas.every((b) => b.closest('.sys-help-replay') !== null)).toBe(true);
    expect(h.root.querySelectorAll('.sys-help-cta[data-skin-id]')).toHaveLength(0);
    expect(style(h, '.sys-help-foot')).toContain('--x:866;--y:827;--w:440;--h:70');

    // 完整规则仍在：四果映射、24 格非等概率、60% 渠道与开台准备升级说明。
    const panel = h.root.querySelector<HTMLElement>('[data-testid=help-panel]')!;
    expect(panel.querySelectorAll('.sys-map li')).toHaveLength(h.config.machine.symbols.length);
    expect(panel.textContent).toContain('24 格不代表等概率');
    h.app.handle('help-topic', 'orders');
    expect(h.text('[data-testid=help-panel]')).toContain('基础价 60% 物品回收');
    h.app.handle('help-topic', 'boxes');
    expect(h.text('[data-testid=help-panel]')).toContain(`增强件有 ${h.config.components.slots.length} 个槽`);
    expect(h.text('[data-testid=help-panel]')).toContain('绿色回收分拣器');
    h.app.handle('help-topic', 'keys');
    expect(h.text('[data-testid=help-panel]')).toContain('打开经营手册');
  });
});

/** 与 ui05 同口径的低资金档：现金 0.10 + 苹果尾数 0.20，低于 1 币阈值；开台准备 legacy、无仓库物品。 */
function poorState() {
  const base = newState();
  return {
    ...base,
    wallet: { cash: 10, frozen: 0, recoveryOutstanding: 0 },
    ledgerOpeningCash: 10,
    inventory: { ...base.inventory, remainders: { ...base.inventory.remainders, apple: 20 } },
  };
}

describe('#139 恢复与存档：警告条换真实状态，按钮固定、事实滚动', () => {
  it('可申请校准：右卡命中区使用专用 enabled 底片（offset 0），不再跨位复用 retry', async () => {
    const h = await mount({ state: poorState() });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.text('[data-testid=recovery-eligible]')).toContain('可申请校准');
    const claim = h.root.querySelector<HTMLButtonElement>('[data-testid=page-recovery] [data-action=recovery-claim]')!;
    expect(claim.disabled).toBe(false);
    expect(claim.getAttribute('data-skin-id')).toBe('C01-L11-recovery-button-claim-enabled');
    expect(claim.getAttribute('data-skin-rect')).toBe('1014,747,282,87');
    expect(claim.getAttribute('data-skin-id')).not.toBe('C01-L11-recovery-button-retry');
    expect(h.state().stats.recoveryClaims).toBe(0);
  });

  it('公开构建缺开关键皮肤时仍有可见轨道与开/关状态兜底', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=settings]');
    const fallbacks = [...h.root.querySelectorAll<HTMLElement>('.sysp-switch-fallback')];
    expect(fallbacks).toHaveLength(2);
    expect(fallbacks.map((f) => f.textContent)).toEqual(['关', '关']);
    for (const f of fallbacks) expect(f.getAttribute('aria-hidden')).toBe('true');
    h.root.querySelector<HTMLInputElement>('[data-action=pref-reduced]')!.click();
    expect(h.root.querySelectorAll<HTMLElement>('.sysp-switch-fallback')[0]!.textContent).toBe('开');
  });

  it('可写时用中性状态条，不出现警告皮肤或“保存失败”假值', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=recovery]');
    const strip = h.root.querySelector('[data-testid=recovery-mode]')!;
    expect(strip.getAttribute('data-mode')).toBe('writer');
    expect(strip.classList.contains('ok')).toBe(true);
    expect(h.root.querySelector('img[data-asset-id=C01-L11-recovery-warning]')).toBeNull();
    expect(h.text('[data-testid=page-recovery]')).not.toContain('保存失败');
    // R19：正常态不显示重试，也不显示“失败/报警”动作。
    expect(h.root.querySelector('[data-testid=page-recovery] [data-action=save-retry]')).toBeNull();
    expect(h.root.querySelector('[data-testid=page-recovery] [data-action=migration-backup-retry]')).toBeNull();
    expect(h.root.querySelector('.sysp-warning')?.classList.contains('ok')).toBe(true);
    expect(h.text('[data-testid=save-mode]')).toBe('本页可写（单写者）');
    expect(style(h, '.sysp-save-facts')).toContain('--x:410;--y:526;--w:528;--h:208');
    expect(style(h, '.sysp-cal-body')).toContain('--x:1015;--y:600;--w:286;--h:140');
    expect(style(h, '.sysp-action-wrap')).toContain('--x:403;--y:744;--w:540;--h:94');
    const actions = h.root.querySelector<HTMLElement>('.sys-actions')!;
    expect(actions.querySelector('[data-action=export-save]')).not.toBeNull();
  });

  it('保存失败：警告皮肤 + 重试/导出固定按钮，校准禁用给真实原因', async () => {
    const h = await mount();
    h.click('[data-action=nav][data-arg=machine]');
    h.storage.failWrites = true;
    h.click('[data-action=bet-inc][data-arg=apple]');
    expect(h.game.status().mode).toBe('save-failed');
    h.click('[data-action=nav][data-arg=recovery]');
    const strip = h.root.querySelector('[data-testid=recovery-mode]')!;
    expect(strip.getAttribute('data-mode')).toBe('save-failed');
    expect(strip.classList.contains('error')).toBe(true);
    expect(h.text('[data-testid=recovery-mode]')).toContain('保存失败，经营操作已暂停');
    expect(h.root.querySelector('[data-testid=page-recovery] [data-action=save-retry]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=page-recovery] [data-action=export-save]')).not.toBeNull();
    expect(h.root.querySelector<HTMLButtonElement>('[data-action=recovery-claim]')!.disabled).toBe(true);
    expect(h.text('[data-testid=recovery-blocked]')).toContain('当前暂不可用');
  });

  it('两槽损坏：只列槽诊断、不伪造校准；导入/新开按真实门槛禁用或开放', async () => {
    const { MemoryStorage } = await import('../src/persistence/storage');
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken-b');
    const h = await mount({ storage });
    h.click('[data-action=nav][data-arg=recovery]');
    expect(h.root.querySelector('[data-testid=recovery-mode]')?.getAttribute('data-mode')).toBe('recovery');
    expect(h.text('[data-testid=slots-card]')).toContain('无法加载');
    expect(h.root.querySelector('[data-testid=page-recovery] [data-action=recovery-claim]')).toBeNull();
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=recovery-import]')).not.toBeNull();
    expect(style(h, '.sysp-cal-body')).toContain('--x:1015;--y:600');
  });
});
