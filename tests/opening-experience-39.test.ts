// @vitest-environment happy-dom
// 真实App/Game/双槽事务。没有浏览器音画听审；可信标志只验证同步调用边界。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrefs, UI_PREFS_KEY } from '../src/app/prefs';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { mount, openMachine, setHidden } from './t6-helpers';
import { completed118, ready118 } from './first-repair-helpers';
import { settle } from './t5-helpers';
import { renderPrologue } from '../src/ui/views/prologue';
import { TECHNICAL_AUDIO } from '../src/ui/prologue-audio-fixture';
import { sampleConfig } from './helpers';
import type { App } from '../src/ui/app';
import type { PrologueAudio } from '../src/ui/prologue-audio';

afterEach(() => { setHidden(false); vi.restoreAllMocks(); });
const privateApp = (app: App) => app as unknown as { audio: PrologueAudio | null; onClick(e: MouseEvent): void };
const noFlow = () => { const config = sampleConfig(); config.features.customerFlow = false; return config; };
function complete(h: Awaited<ReturnType<typeof mount>>) {
  const f = h.state().firstRepair;
  if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending') throw new Error('pending');
  return h.game.dispatch({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
}

describe('#39 first opening experience', () => {
  it('waits for one start; public entry has no technical audio; current subtitle and no first-mode seek', async () => {
    const h = await mount({ prologueSeen: false });
    const before = h.game.exportSave();
    h.runTimers();
    expect(h.text('#prologue-title')).toBe('挂招牌');
    expect(privateApp(h.app).audio).toBeNull();
    expect(h.root.querySelector('[data-action=prologue-next]')).toBeNull();
    expect(h.root.querySelector('[data-action=prologue-prev]')).toBeNull();
    h.click('[data-action=prologue-start]');
    expect(document.activeElement?.getAttribute('data-action')).toBe('prologue-toggle');
    h.queue.pop()!();
    expect(h.root.querySelectorAll('.prologue-line')).toHaveLength(1);
    expect(h.root.querySelector('.prologue-line')?.getAttribute('data-line')).toBe('V01b');
    h.click('[data-action=prologue-sound-settings]');
    h.app.render();
    expect(h.root.querySelector('[data-action=prologue-sound-settings]')?.getAttribute('aria-expanded')).toBe('true');
    expect(h.game.exportSave()).toEqual(before);
    h.game.close();
  });

  it('start unlock is called synchronously only in supplied trusted click; no second start required', async () => {
    const h = await mount({ prologueSeen: false, audio: { manifest: TECHNICAL_AUDIO } });
    const unlock = vi.spyOn(privateApp(h.app).audio!, 'unlock').mockResolvedValue(privateApp(h.app).audio!.status());
    const target = h.root.querySelector<HTMLElement>('[data-action=prologue-start]')!;
    privateApp(h.app).onClick({ target, isTrusted: true } as unknown as MouseEvent);
    expect(unlock).toHaveBeenCalledTimes(1);
    // 该stub没有实际decode；首句等待由正耗时解码入口回归覆盖。
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
    h.game.close();
    const other = await mount({ prologueSeen: false, audio: { manifest: TECHNICAL_AUDIO } });
    const synthetic = vi.spyOn(privateApp(other.app).audio!, 'unlock');
    other.click('[data-action=prologue-start]');
    expect(synthetic).not.toHaveBeenCalled(); other.game.close();
  });

  it('05 auto-hands off to the real machine, then real 改装/返回店铺/出门/淘货/修理 controls', async () => {
    const h = await mount({ prologueSeen: false });
    h.click('[data-action=prologue-start]'); h.runTimers(); await Promise.resolve();
    expect(h.app.ui.page).toBe('machine');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('machine-workshop');
    h.click('[data-testid=machine-workshop]');
    expect(h.text('[data-testid=first-repair]')).toContain('配件箱');
    expect(h.root.querySelector('[data-testid=repair-go-shop]')).toBeNull();
    h.click('.ws-nav-back');
    (h.root.querySelector<HTMLElement>('[data-testid=hs-door]') ?? h.root.querySelector<HTMLElement>('[data-testid=quick-door]'))!.click();
    h.click('[data-testid=door-destination-shop]');
    h.click('[data-testid=shop-browse]');
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=shop-continue-search]');
    while (h.state().boxes) h.advance(1000);
    h.click('.search-side-actions [data-action=nav][data-arg=workshop]');
    expect(h.text('[data-testid=first-repair]')).toContain('供电配件已入库');
    expect(h.root.querySelectorAll('[data-testid=repair-part-power]')).toHaveLength(1);
    h.click('[data-testid=repair-part-power]');
    expect(h.text('[data-testid=first-repair]')).toContain('投 1 币');
    h.game.close();
  });

  it('non-button Game completion automatically shows06 once, then reload does not replay or reward', async () => {
    const h = await mount({ state: ready118().s(), config: noFlow() });
    expect(h.game.dispatch({ type: 'StartCalibration' }).ok).toBe(true);
    complete(h);
    expect(h.text('#prologue-title')).toBe('真水果');
    expect(h.root.querySelector('[data-resource-id=outlet-fruit-apple]')).not.toBeNull();
    expect(h.root.querySelector('[data-resource-id=prologue-shot-06]')).toBeNull();
    expect(h.state().inventory.fruits.apple).toBe(20);
    const before = h.game.exportSave();
    h.app.render(); h.runTimers();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    const ref = createPrefs(h.storage, false).get().opening?.fruitRef;
    expect(ref).toBeTruthy();
    expect(h.game.exportSave()).toEqual(before);
    h.app.dispose(); h.game.close();
    const next = await mount({ storage: h.storage, config: noFlow() });
    expect(next.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(next.state().inventory.fruits.apple).toBe(20); next.game.close();
  });

  it('a transaction dialog defers06 and keeps focus; closing it presents once', async () => {
    const h = await mount({ state: ready118().s() }); openMachine(h);
    h.click('[data-testid=repair-calibrate]');
    const focused = document.activeElement;
    h.game.dispatch({ type: 'StartCalibration' }); complete(h);
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(document.activeElement).toBe(focused);
    h.click('[data-testid=dialog-cancel]');
    expect(h.text('#prologue-title')).toBe('真水果');
    expect(h.root.querySelector('[data-testid=prologue]')?.contains(document.activeElement)).toBe(true);
    h.game.close();
  });

  it.each(['fail', 'unknown-before', 'unknown-after'] as const)('no speculative06 for %s; recovery uses the published result', async fault => {
    const h = await mount({ state: ready118().s() });
    h.game.dispatch({ type: 'StartCalibration' });
    const f = h.state().firstRepair;
    if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending') throw new Error('pending');
    let broken = false;
    h.storage.onRead = (k, text) => { if (broken && (k === SAVE_KEYS.slotA || k === SAVE_KEYS.slotB)) throw new Error('readback'); return text; };
    h.storage.onWrite = k => { if (k !== SAVE_KEYS.slotA && k !== SAVE_KEYS.slotB) return 'ok'; broken = fault !== 'fail'; return fault === 'fail' ? 'fail' : fault === 'unknown-before' ? 'throw' : 'throw-after-write'; };
    h.game.dispatch({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    h.storage.onWrite = null; h.storage.onRead = null;
    if (fault === 'fail') h.game.retrySave(); else h.game.reconcile();
    await settle();
    expect(h.state().inventory.fruits.apple).toBe(20);
    expect(h.text('#prologue-title')).toBe('真水果'); h.game.close();
  });

  it('readonly and hidden do not present success; visible writer resumes actual saved completion', async () => {
    const reader = await mount({ state: completed118().s(), locks: null });
    expect(reader.root.querySelector('[data-testid=prologue]')).toBeNull(); reader.game.close();
    setHidden(true);
    const writer = await mount({ state: completed118().s() });
    expect(writer.root.querySelector('[data-testid=prologue]')).toBeNull();
    setHidden(false);
    expect(writer.text('#prologue-title')).toBe('真水果'); writer.game.close();
  });

  it('skipping suppresses forced06 across reload; a different session is not suppressed', async () => {
    const h = await mount({ state: ready118().s(), prologueSeen: false });
    h.click('[data-action=prologue-skip]'); h.game.dispatch({ type: 'StartCalibration' }); complete(h);
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    h.app.dispose(); h.game.close();
    const b = await mount({ storage: h.storage });
    expect(b.root.querySelector('[data-testid=prologue]')).toBeNull(); b.app.dispose(); b.game.close();
    const different = completed118().s();
    const otherStorage = new MemoryStorage();
    // 完整合法业务快照不篡改引用；让旧呈现偏好属于另一session。
    otherStorage.put(UI_PREFS_KEY, JSON.stringify({ prologueSeen: true, opening: { session: 'previous-session', skipped: true, fruitRef: null } }));
    const c = await mount({ state: different, storage: otherStorage });
    expect(c.text('#prologue-title')).toBe('真水果'); c.game.close();
  });

  it('presentation prefs failure does not alter slots or replay in-page; reload may recover presentation only', async () => {
    const storage = new MemoryStorage();
    storage.onWrite = k => k === UI_PREFS_KEY ? 'fail' : 'ok';
    const h = await mount({ state: completed118().s(), storage, config: noFlow() });
    const before = h.game.exportSave(); h.runTimers();
    for (let i = 0; i < 3; i++) h.app.render();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.game.exportSave()).toEqual(before); expect(h.state().inventory.fruits.apple).toBe(20);
    h.app.dispose(); h.game.close();
    const b = await mount({ storage });
    expect(b.text('#prologue-title')).toBe('真水果'); expect(b.state().inventory.fruits.apple).toBe(20); b.game.close();
  });

  it('06 renderer uses an apple resource even for replay; never uses the orange shot', () => {
    const html = renderPrologue({ mode: 'first', phase: 'play', shot: 5, line: 1, playing: true, pause: null }, 'none', true);
    expect(html).toContain('outlet-fruit-apple'); expect(html).not.toContain('prologue-shot-06');
  });
});
