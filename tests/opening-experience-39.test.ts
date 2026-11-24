// @vitest-environment happy-dom
// 真实App/Game/双槽事务。没有浏览器音画听审；可信标志只验证同步调用边界。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrefs, UI_PREFS_KEY } from '../src/app/prefs';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { installRepairPart, mount, openMachine, setHidden } from './t6-helpers';
import { completed118, ready118 } from './first-repair-helpers';
import { settle } from './t5-helpers';
import { preparePrologueFruit, renderPrologue } from '../src/ui/views/prologue';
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
  it('first opening auto-plays without start; public entry has no technical audio; current subtitle and no first-mode seek', async () => {
    const h = await mount({ prologueSeen: false });
    const before = h.game.exportSave();
    expect(h.text('#prologue-title')).toBe('挂招牌');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(privateApp(h.app).audio).toBeNull();
    expect(h.root.querySelector('[data-action=prologue-start]')).toBeNull();
    expect(h.root.querySelector('[data-action=prologue-next]')).toBeNull();
    expect(h.root.querySelector('[data-action=prologue-prev]')).toBeNull();
    expect(h.text('[data-testid=prologue-captions] .prologue-text')).toBe('三年前，我在江边租下了一间小铺。');
    h.queue.pop()!();
    expect(h.root.querySelectorAll('.prologue-line')).toHaveLength(1);
    expect(h.root.querySelector('.prologue-line')?.getAttribute('data-line')).toBe('V01b');
    h.click('[data-action=prologue-sound-settings]');
    h.app.render();
    expect(h.root.querySelector('[data-action=prologue-sound-settings]')?.getAttribute('aria-expanded')).toBe('true');
    expect(h.game.exportSave()).toEqual(before);
    h.game.close();
  });

  it('auto-play does not auto-unlock audio; trusted sound control still unlocks once without blocking subtitles', async () => {
    const h = await mount({ prologueSeen: false, audio: { manifest: TECHNICAL_AUDIO } });
    const audio = privateApp(h.app).audio!;
    const unlock = vi.spyOn(audio, 'unlock').mockResolvedValue(audio.status());
    expect(h.root.querySelector('[data-action=prologue-start]')).toBeNull();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(unlock).not.toHaveBeenCalled();
    h.click('[data-action=prologue-sound-settings]');
    const target = h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]')!;
    privateApp(h.app).onClick({ target, isTrusted: true } as unknown as MouseEvent);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    h.game.close();
  });

  it('05 auto-returns to the scene with machine guide, then real 改装/返回店铺/出门/淘货/修理 controls', async () => {
    const h = await mount({ prologueSeen: false, guide: true });
    h.runTimers(); await Promise.resolve();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=guide]')?.getAttribute('data-guide-target')?.split(' || ')[0]).toBe('[data-testid=hs-machine]');
    h.click('[data-testid=hs-machine]');
    expect(h.app.ui.page).toBe('machine');
    h.click('[data-testid=machine-workshop]');
    expect(h.text('[data-testid=first-repair]')).toContain('旧货箱');
    expect(h.root.querySelector('[data-testid=repair-go-shop]')).toBeNull();
    expect(h.root.querySelector('[data-testid=repair-part-drive]')).toBeNull();
    installRepairPart(h, 'drive');
    h.click('.ws-nav-back');
    (h.root.querySelector<HTMLElement>('[data-testid=hs-door]') ?? h.root.querySelector<HTMLElement>('[data-testid=quick-door]'))!.click();
    h.click('[data-testid=door-destination-shop]');
    h.click('[data-testid=shop-browse]');
    h.click('[data-testid=repair-box]'); h.click('[data-testid=dialog-confirm]');
    expect(h.app.ui.page).toBe('search');
    while (h.state().boxes) h.advance(1000);
    h.click('.search-side-actions [data-action=nav][data-arg=workshop]');
    expect(h.text('[data-testid=first-repair]')).toContain('可分隔零件盒已整箱入库');
    expect(h.root.querySelectorAll('[data-testid=ws-repair-cand-power]')).toHaveLength(1);
    installRepairPart(h, 'power');
    expect(h.text('[data-testid=first-repair]')).toContain('投 1 币');
    h.game.close();
  });

  it('non-button Game completion automatically shows06 once, then reload does not replay or reward', async () => {
    const h = await mount({ state: ready118().s(), config: noFlow() });
    expect(h.game.dispatch({ type: 'StartCalibration' }).ok).toBe(true);
    complete(h);
    expect(h.text('#prologue-title')).toBe('真水果');
    expect(h.root.querySelector('[data-resource-id=prologue-shot-06]')).toBeNull();
    expect(h.root.querySelector('[data-resource-id=outlet-fruit-apple]')).not.toBeNull();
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

  it.each([false, true])('06 layers stay hidden until all images decode; failure=%s', async failure => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="prologue-06-layers"><img><img><img></div>';
    document.body.append(root);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const images = [...root.querySelectorAll('img')];
    images[0]!.decode = () => Promise.resolve();
    images[1]!.decode = () => pending;
    images[2]!.decode = () => failure ? Promise.reject(new Error('decode')) : Promise.resolve();
    preparePrologueFruit(root);
    expect(root.firstElementChild!.classList.contains('ready')).toBe(false);
    finish(); await settle();
    expect(root.firstElementChild!.classList.contains('ready')).toBe(!failure);
    root.remove();
  });

  it.each(['first', 'replay'] as const)('06 %s uses the apple result and distinguishes its meaning', mode => {
    const html = renderPrologue({ mode, phase: 'play', shot: 5, line: 1, playing: true, pause: null }, 'none', true);
    expect(html).toContain('data-resource-id="outlet-fruit-apple"');
    expect(html).toContain(mode === 'first' ? '本次首果的苹果已入库' : '苹果出果口样例，不代表本局进度');
  });
});
