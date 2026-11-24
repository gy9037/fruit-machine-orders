// @vitest-environment happy-dom
// UI-06a 九镜序章容器：演出时钟独立、05 后停点、回看模式分离、去水果机真实交接，且演出全程不提交经营事务。
import { describe, expect, it } from 'vitest';
import { createPrefs, UI_PREFS_KEY } from '../src/app/prefs';
import { apply } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { StoryPlayer, lineMs, readingMs } from '../src/ui/prologue-player';
import type { StoryMode } from '../src/ui/prologue-player';
import { GATE_SHOT, PROLOGUE_SHOTS } from '../src/ui/views/prologue';
import { SEED, forceStop, publicOrderConfig as sampleConfig } from './helpers';
import { MockLockManager, settle } from './t5-helpers';
import { fillCredits, key, mountHistorical, setHidden } from './t6-helpers';
import type { MountOptions } from './t6-helpers';
import type { Harness } from './t6-helpers';

const LATER = PROLOGUE_SHOTS.slice(GATE_SHOT + 1);

/** 可控时钟的播放器夹具：timers 记录排队时长，fire 依次触发。 */
function rig(mode: StoryMode) {
  let clock = 0;
  const timers: Array<{ fn: () => void; ms: number }> = [];
  let changes = 0;
  const p = new StoryPlayer(mode, { now: () => clock, timer: (fn, ms) => timers.push({ fn, ms }), onChange: () => changes++ });
  return {
    p,
    timers,
    changes: () => changes,
    tick: (ms: number) => { clock += ms; },
    /** 按排队顺序触发全部定时器（含触发中新排的），返回经过的演出毫秒。 */
    drain(): number {
      let total = 0;
      for (let i = 0; i < 500 && timers.length > 0; i++) {
        const t = timers.shift()!;
        clock += t.ms;
        total += t.ms;
        t.fn();
      }
      return total;
    },
  };
}

const noFlow = () => {
  const config = sampleConfig();
  config.features.customerFlow = false;
  return config;
};

const slots = (s: MemoryStorage) => [s.peek(SAVE_KEYS.slotA), s.peek(SAVE_KEYS.slotB), s.peek(SAVE_KEYS.head)];

/** 资产、RNG、账本与订单的对照快照（不含随帧推进的计时）。 */
const assets = (h: Harness) => {
  const s = h.state();
  return structuredClone({ wallet: s.wallet, inventory: s.inventory, rng: s.rng, ledger: s.ledger, orders: s.orders, machine: s.machine, customers: s.customers });
};

const visible = (h: Harness, sel: string) => h.root.querySelector(sel) !== null;
const active = () => document.activeElement as HTMLElement | null;

// 首次序章自动播放；隐藏启动时由播放器保持暂停，可见后续播。
async function mount(opts: MountOptions = {}) {
  return mountHistorical(opts);
}

describe('UI-06a 字幕版本：第一人称录音目标稿 18 句', () => {
  // 目标稿原文（字幕/录制文本列）；说话人另行显示，不写进字幕。
  const TARGET: Record<string, readonly [string, string]> = {
    V01a: ['旁白', '三年前，我在江边租下了一间小铺。'],
    V01b: ['旁白', '招牌是我自己挂的，手艺也是一点点攒的。'],
    V02a: ['旁白', '哪台电扇闹脾气，哪台收音机接触不好，'],
    V02b: ['旁白', '街坊们总会先来找我。'],
    V03a: ['旁白', '可这几年，买新的越来越方便。'],
    V03b: ['旁白', '我的笔记越记越厚，等修的东西却越来越少。'],
    V04a: ['杂货铺老板', '这台坏了挺久，你还要？'],
    V04b: ['阿荣', '东西没坏透，就还有办法。'],
    V05a: ['旁白', '那天，我又把店里的灯留到了很晚。'],
    V05b: ['旁白', '接好最后一根线，那台旧机器终于亮了。'],
    V06a: ['阿荣', '……真果子？'],
    V07a: ['旁白', '我洗净手，剥开一颗，自己先尝了一瓣。'],
    V07b: ['阿荣', '我修的是游戏机，还是果园？'],
    V08a: ['旁白', '第二天，老陈来取我修好的风扇。'],
    V08b: ['老陈', '阿荣，你这儿怎么还摆起水果了？'],
    V08c: ['阿荣', '帮朋友代卖点尾货。您尝尝？'],
    V09a: ['旁白', '修东西，我熟。'],
    V09b: ['旁白', '可开口做生意，还得练。'],
  };

  it('按镜头顺序逐字对应 18 个 ID；只有 06 开头留白；镜头时长与停点不变', () => {
    const lines = PROLOGUE_SHOTS.flatMap((s) => s.captions.map((c) => ({ shot: s.id, ...c })));
    const voiced = lines.filter((c) => c.id !== null);
    expect(voiced.map((c) => c.id)).toEqual(Object.keys(TARGET));
    for (const c of voiced) expect([c.speaker, c.text]).toEqual([...TARGET[c.id!]!]);
    expect(voiced.every((c) => c.id!.slice(1, 3) === c.shot)).toBe(true);
    expect(lines.filter((c) => c.id === null)).toEqual([{ shot: '06', at: 0, id: null, speaker: null, text: '' }]);
    expect(PROLOGUE_SHOTS.map((s) => s.duration)).toEqual([9, 8, 9, 12, 10, 8, 9, 12, 9]);
    expect(GATE_SHOT).toBe(4);
  });

  it('对白另显示说话人，字幕文本仍为原文；旁白不加标签', async () => {
    const h = await mount({ config: noFlow() });
    h.click('[data-action=nav][data-arg=help]');
    h.click('[data-testid=prologue-replay]');
    for (let i = 0; i < 3; i++) h.click('[data-testid=prologue-next]');
    expect(h.text('#prologue-title')).toBe('淘旧机');
    // 每次只呈现当前一句（字幕安全区），对白带说话人、文本保持原文。
    const rows = () => [...h.root.querySelectorAll('.prologue-line')].map((p) => [p.getAttribute('data-line'), p.querySelector('.prologue-speaker')?.textContent ?? null, p.querySelector('.prologue-text')?.textContent]);
    expect(rows()).toEqual([['V04a', '杂货铺老板：', TARGET.V04a![1]]]);
    // 只触发最新排队的定时器（旧镜头的定时器已因翻镜作废）：04 第一句播完进入第二句。
    h.queue.pop()!();
    expect(rows()).toEqual([['V04b', '阿荣：', TARGET.V04b![1]]]);
    h.click('[data-testid=prologue-prev]');
    expect(h.root.querySelector('.prologue-line .prologue-speaker')).toBeNull();
    expect(h.root.querySelector('.prologue-line')?.getAttribute('data-line')).toBe('V03a');
  });
});

describe('UI-06a 演出时钟（StoryPlayer）', () => {
  it('每句时长 = 样片间隔与阅读下限取大；每镜不短于样片时长', () => {
    PROLOGUE_SHOTS.forEach((shot, i) => {
      let sum = 0;
      shot.captions.forEach(({ text }, j) => {
        expect(lineMs(i, j)).toBeGreaterThanOrEqual(readingMs(text));
        sum += lineMs(i, j);
      });
      expect(sum).toBeGreaterThanOrEqual(shot.duration * 1000);
    });
    // 02 第一句 18 字：样片间隔 4 秒不足阅读下限，按下限展示。
    expect(lineMs(1, 0)).toBe(readingMs(PROLOGUE_SHOTS[1]!.captions[0]!.text));
    expect(lineMs(1, 0)).toBeGreaterThan(4000);
    expect(readingMs('')).toBe(0);
  });

  it('首次模式自动播放逐句走完 01—05，停在停点，不排后续定时器', () => {
    const r = rig('first');
    const seen: string[] = [];
    for (let i = 0; i < 100 && r.timers.length > 0; i++) {
      const v = r.p.view();
      seen.push(`${v.shot}:${v.line}`);
      const t = r.timers.shift()!;
      r.tick(t.ms);
      t.fn();
    }
    const expected = PROLOGUE_SHOTS.slice(0, GATE_SHOT + 1).flatMap((s, i) => s.captions.map((_, j) => `${i}:${j}`));
    expect(seen).toEqual(expected);
    expect(r.p.view()).toMatchObject({ phase: 'gate', playing: false, shot: GATE_SHOT });
    expect(r.timers).toHaveLength(0);
    r.p.play();
    r.p.next();
    r.p.more();
    expect(r.p.view().phase).toBe('gate');
    expect(r.timers).toHaveLength(0);
  });

  it('快速连按“下一镜”只到停点；上一镜回到 05；首次模式没有后续', () => {
    const r = rig('first');
    for (let i = 0; i < 20; i++) r.p.next();
    expect(r.p.view()).toMatchObject({ phase: 'gate', shot: GATE_SHOT });
    r.p.prev();
    expect(r.p.view()).toMatchObject({ phase: 'play', shot: GATE_SHOT, line: 0 });
    // 旧定时器在翻镜后全部失效：一次性触发也只停在停点。
    r.drain();
    expect(r.p.view().phase).toBe('gate');
  });

  it('暂停记录已播时长，恢复只排剩余；旧回调迟到不推进', () => {
    const r = rig('first');
    const full = lineMs(0, 0);
    expect(r.timers[0]!.ms).toBe(full);
    const stale = r.timers.shift()!;
    r.tick(1500);
    r.p.pause('user');
    stale.fn();
    expect(r.p.view()).toMatchObject({ shot: 0, line: 0, playing: false, pause: 'user' });
    r.tick(60_000);
    r.p.resumeFromHidden();
    expect(r.p.view().playing).toBe(false);
    r.p.toggle();
    expect(r.timers.at(-1)!.ms).toBe(full - 1500);
    r.drain();
    expect(r.p.view().phase).toBe('gate');
  });

  it('隐藏暂停可自动恢复，且从同一句继续，不跳过字幕', () => {
    const r = rig('first');
    r.timers.shift()!.fn();
    expect(r.p.view().line).toBe(1);
    r.tick(800);
    r.p.pause('hidden');
    r.timers.length = 0;
    r.p.resumeFromHidden();
    expect(r.p.view()).toMatchObject({ shot: 0, line: 1, playing: true });
    expect(r.timers[0]!.ms).toBe(lineMs(0, 1) - 800);
  });

  it('创建时已隐藏：不排定时器；恢复可见从 01 首句完整时长开始', () => {
    let clock = 0;
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const p = new StoryPlayer('first', { now: () => clock, timer: (fn, ms) => timers.push({ fn, ms }), onChange: () => {} }, true);
    expect(p.view()).toMatchObject({ shot: 0, line: 0, playing: false, pause: 'hidden' });
    expect(timers).toHaveLength(0);
    clock += 70_000;
    p.resumeFromHidden();
    expect(p.view()).toMatchObject({ shot: 0, line: 0, playing: true, pause: null });
    expect(timers).toEqual([{ fn: expect.any(Function), ms: lineMs(0, 0) }]);
  });

  it('创建时已隐藏期间翻镜仍保持隐藏暂停，可见后从所选镜开始', () => {
    const timers: Array<() => void> = [];
    const p = new StoryPlayer('first', { now: () => 0, timer: (fn) => timers.push(fn), onChange: () => {} }, true);
    p.next();
    expect(p.view()).toMatchObject({ shot: 1, playing: false, pause: 'hidden' });
    expect(timers).toHaveLength(0);
    p.resumeFromHidden();
    expect(p.view()).toMatchObject({ shot: 1, line: 0, playing: true });
  });

  it('暂停中翻镜保持暂停；dispose 后迟到回调与操作都不生效', () => {
    const r = rig('first');
    r.p.pause('user');
    r.p.next();
    expect(r.p.view()).toMatchObject({ shot: 1, playing: false });
    r.p.toggle();
    const pending = r.timers.at(-1)!;
    const before = r.changes();
    r.p.dispose();
    pending.fn();
    r.p.next();
    r.p.play();
    expect(r.changes()).toBe(before);
    expect(r.p.view()).toMatchObject({ shot: 1, playing: false });
  });

  it('回看模式也停在 05 后；显式继续才进入 06—09，播完为结束', () => {
    const r = rig('replay');
    r.drain();
    expect(r.p.view().phase).toBe('gate');
    r.p.more();
    expect(r.p.view()).toMatchObject({ phase: 'play', shot: GATE_SHOT + 1, playing: true });
    r.drain();
    expect(r.p.view()).toMatchObject({ phase: 'end', playing: false });
    r.p.prev();
    expect(r.p.view().shot).toBe(PROLOGUE_SHOTS.length - 1);
  });
});

describe('UI-06a 首次开场：停点、焦点与交接', () => {
  it('九镜内容来自交接；自动播放全程不出现 06—09，播完回店铺并由引导指向机台，不提交任何事务', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ config: noFlow(), storage, prologueSeen: false });
    const before = assets(h);
    const raw = slots(storage);
    expect(PROLOGUE_SHOTS.map((s) => s.title)).toEqual(['挂招牌', '修电扇', '空凳子', '淘旧机', '夜里修', '真水果', '先尝尝', '面对客人', '未发草稿']);
    expect(PROLOGUE_SHOTS.reduce((t, s) => t + s.duration, 0)).toBe(86);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-mode')).toBe('first');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(h.root.querySelector('[data-testid=prologue-start]')).toBeNull();
    expect(h.text('[data-testid=prologue-captions] .prologue-text')).toBe(PROLOGUE_SHOTS[0]!.captions[0]!.text);
    expect(visible(h, '[data-testid=prologue-badge]')).toBe(false);
    expect(h.text('[data-testid=prologue-note]')).toContain('按自己的节奏阅读，可随时跳过或从经营手册重看');
    for (let i = 0; i < 400 && h.queue.length > 0; i++) {
      h.queue.shift()!();
      const text = h.text('[data-testid=prologue]');
      for (const s of LATER) expect(text).not.toContain(s.captions.at(-1)!.text);
    }
    await Promise.resolve();
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    expect(h.app.ui.page).toBe('scene');
    expect(h.text()).not.toMatch(/橘子|已入库|试机完成|教学完成|开始故事/);
    expect(visible(h, '[data-testid=prologue-more]')).toBe(false);
    expect(h.root.querySelector('[data-region=scene]')?.contains(active())).toBe(true);
    expect(assets(h)).toEqual(before);
    expect(slots(storage)).toEqual(raw);
  });

  it('Tab/Shift+Tab 在覆盖层内闭环；经营快捷键不穿透；Esc 退出回场景标题', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ config: noFlow(), storage, prologueSeen: false });
    const buttons = [...h.root.querySelectorAll<HTMLElement>('[data-testid=prologue] button, [data-testid=prologue] input')];
    expect(buttons.map((b) => b.dataset.action)).toEqual(expect.arrayContaining(['prologue-toggle', 'prologue-skip', 'prologue-sound-settings']));
    h.root.querySelector<HTMLElement>('#prologue-title')!.focus();
    key({ key: 'Tab' });
    expect(active()).toBe(buttons[0]);
    buttons.at(-1)!.focus();
    key({ key: 'Tab' });
    expect(active()).toBe(buttons[0]);
    key({ key: 'Tab', shiftKey: true });
    expect(active()).toBe(buttons.at(-1));
    key({ key: '?' });
    key({ altKey: true, key: '1', code: 'Digit1' });
    expect(h.app.ui.page).toBe('scene');
    h.app.handle('nav', 'machine');
    expect(h.app.ui.page).toBe('scene');
    key({ key: 'Escape' });
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(false);
    expect(active()?.tagName).toBe('H1');
    expect(h.root.querySelector('[data-region=scene]')?.contains(active())).toBe(true);
    expect(createPrefs(storage, false).get().prologueSeen).toBe(true);
  });

  it('首次自动播完05回店铺，焦点落在店铺标题；首播不暴露翻镜', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false });
    expect(h.root.querySelector('[data-testid=prologue-next]')).toBeNull();
    h.runTimers();
    await Promise.resolve();
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    expect(h.app.ui.page).toBe('scene');
    expect(active()?.tagName).toBe('H1');
    expect(h.root.querySelector('[data-region=scene]')?.contains(active())).toBe(true);
  });

  it('播完回店铺后从真实机台热点打开既有水果机，不代押分/开奖；之后玩家真实操作才走 StartSpin', async () => {
    const config = forceStop(noFlow(), 'apple_big_1');
    const storage = new MemoryStorage();
    const h = await mount({ config, storage, prologueSeen: false });
    const before = assets(h);
    const raw = slots(storage);
    h.runTimers();
    await Promise.resolve();
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    expect(h.app.ui.page).toBe('scene');
    h.click('[data-testid=hs-machine]');
    expect(h.app.ui.page).toBe('machine');
    expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(false);
    expect(h.root.querySelector('.game-content')?.getAttribute('aria-hidden')).toBe('false');
    expect(active()?.tagName).toBe('H1');
    expect(h.root.querySelector('[data-region=drawer]')?.contains(active())).toBe(true);
    expect(assets(h)).toEqual(before);
    expect(slots(storage)).toEqual(raw);
    expect(h.state().machine.pendingSpin).toBeNull();

    h.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(h);
    h.click('[data-testid=spin]');
    expect(h.state().machine.pendingSpin).not.toBeNull();
    expect(h.state().wallet.cash).toBeLessThan(before.wallet.cash);
    h.runTimers();
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.state().machine.lastSpin?.completedSeq).not.toBeNull();
    key({ key: 'Escape' });
    // 顶部快捷导航现在排在场景热点之前；Escape 回到打开水果机的可见入口，允许顶部/场景之一。
    expect(['hs-machine', 'quick-machine']).toContain(active()?.getAttribute('data-testid'));
  });

  it('偏好写入失败：自动回店铺后仍可进入机台，提示仅本页有效，游戏档原文不变', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ config: noFlow(), storage, prologueSeen: false });
    const raw = slots(storage), readPrefs = storage.peek(UI_PREFS_KEY);
    storage.onWrite = (k) => (k === UI_PREFS_KEY ? 'fail' : 'ok');
    // 只推进到覆盖层撤层，保留“偏好无法保存”提示自己的展示计时给点击后的断言。
    for (let i = 0; i < 500 && h.root.querySelector('[data-testid=prologue]') !== null && h.queue.length > 0; i++) h.queue.shift()!();
    await Promise.resolve();
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    h.click('[data-testid=hs-machine]');
    expect(h.app.ui.page).toBe('machine');
    expect(h.text()).toContain('本地偏好无法保存');
    expect(slots(storage)).toEqual(raw);
    expect(storage.peek(UI_PREFS_KEY)).toBe(readPrefs);
  });

  it('无可用进度（两槽损坏）：自动播完回到无存档店铺，不写槽', async () => {
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, '{broken');
    storage.put(SAVE_KEYS.slotB, '{broken-b');
    const h = await mount({ storage, prologueSeen: false });
    expect(h.game.getState()).toBeNull();
    h.runTimers();
    await Promise.resolve();
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    expect(h.app.ui.page).toBe('scene');
    expect(visible(h, '[data-testid=prologue-to-machine]')).toBe(false);
    expect(storage.peek(SAVE_KEYS.slotA)).toBe('{broken');
    expect(storage.peek(SAVE_KEYS.slotB)).toBe('{broken-b');
  });

  it('只读页：自动回店铺后进入机台只看不提交，原文不变', async () => {
    const storage = new MemoryStorage();
    const locks = new MockLockManager();
    // 已看标记是跨标签共享的界面偏好：两页都未看过才都显示序章。
    await mount({ storage, locks, prologueSeen: false });
    const reader = await mount({ storage, locks, prologueSeen: false });
    expect(reader.game.status().mode).toBe('readonly');
    const raw = slots(storage);
    expect(reader.text('[data-testid=prologue-note]')).not.toContain('正在计时');
    reader.runTimers();
    await Promise.resolve();
    expect(visible(reader, '[data-testid=prologue]')).toBe(false);
    reader.click('[data-testid=hs-machine]');
    expect(reader.app.ui.page).toBe('machine');
    expect(slots(storage)).toEqual(raw);
  });
});

describe('UI-06a 演出与经营计时分离', () => {
  it('暂停演出不暂停已接预定：订单照常倒计时，提示如实说明', async () => {
    const config = noFlow();
    const base = createInitialState({ config, seed: SEED, sessionId: 'ui06-order', createdOn: '2026-10-21' });
    const orderId = base.orders.offered[0]!;
    const accepted = apply(base, { type: 'AcceptOrder', orderId, meta: { sessionId: base.sessionId, seq: base.lastCommandSeq + 1 } }, { config });
    if (!accepted.ok) throw new Error(accepted.reason);
    const h = await mount({ config, state: accepted.state, prologueSeen: false, today: () => '2026-10-21' });
    h.click('[data-testid=prologue-toggle]');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
    expect(h.text('[data-testid=prologue-note]')).toContain('暂停故事不会停下预定');
    expect(h.text('[data-testid=prologue-state]')).toContain('已暂停');
    const left = h.state().orders.byId[orderId]!.remainingMs!;
    h.advance(5000);
    expect(h.state().orders.byId[orderId]!.remainingMs).toBe(left - 5000);
    expect(h.text('#prologue-title')).toBe('挂招牌');
  });

  it('页面隐藏暂停演出（不漏过停点），可见后从同一句续播；玩家暂停不被自动恢复', async () => {
    const h = await mount({ config: noFlow(), prologueSeen: false });
    h.queue.shift()!();
    expect(h.text('[data-testid=prologue-captions] .prologue-text')).toContain(PROLOGUE_SHOTS[0]!.captions[1]!.text);
    setHidden(true);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
    h.runTimers();
    expect(h.text('#prologue-title')).toBe('挂招牌');
    expect(h.text('[data-testid=prologue-state]')).toContain('页面离开');
    setHidden(false);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(h.text('[data-testid=prologue-captions] .prologue-text')).toContain(PROLOGUE_SHOTS[0]!.captions[1]!.text);
    h.click('[data-testid=prologue-toggle]');
    setHidden(true);
    setHidden(false);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
    h.click('[data-testid=prologue-toggle]');
    // 逐条推进到停点就停，不把自动交接的淡出和导航一起排空。
    for (let i = 0; i < 500; i++) {
      if (h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase') === 'gate') break;
      if (h.queue.length === 0) break;
      h.queue.shift()!();
    }
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase')).toBe('gate');
  });

  it('启动前页面已隐藏：首次序章保持暂停、不漏过 01—05；可见后从 01 首句自动续播', async () => {
    setHidden(true);
    try {
      const h = await mount({ config: noFlow(), prologueSeen: false });
      const first = PROLOGUE_SHOTS[0]!.captions[0]!.text;
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
      expect(h.root.querySelector('[data-testid=prologue-start]')).toBeNull();
      h.advance(70_000);
      h.runTimers();
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase')).toBe('play');
      expect(h.text('#prologue-title')).toBe('挂招牌');
      expect(h.text('[data-testid=prologue-captions] .prologue-text')).toBe(first);
      setHidden(false);
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
      expect(h.text('[data-testid=prologue-captions] .prologue-text')).toBe(first);
      // 续播后正常推进到第二句，再到 05 后自动回店铺。
      h.queue.pop()!();
      expect(h.text('[data-testid=prologue-captions] .prologue-text')).toContain(PROLOGUE_SHOTS[0]!.captions[1]!.text);
      h.runTimers();
      await Promise.resolve();
      expect(visible(h, '[data-testid=prologue]')).toBe(false);
      expect(h.app.ui.page).toBe('scene');
    } finally {
      setHidden(false);
    }
  });

  it('隐藏时开启手册回看同样以隐藏暂停开始；可见后从 01 播放；玩家暂停仍不被可见恢复', async () => {
    const h = await mount({ config: noFlow() });
    h.click('[data-action=nav][data-arg=help]');
    try {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      h.app.handle('prologue-replay', '');
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-mode')).toBe('replay');
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
      h.runTimers();
      expect(h.text('#prologue-title')).toBe('挂招牌');
      setHidden(false);
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
      h.click('[data-testid=prologue-toggle]');
      setHidden(true);
      setHidden(false);
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('false');
      // 仍是玩家暂停（不是“页面离开”）。
      expect(h.text('[data-testid=prologue-state]').trim()).toBe('· 已暂停');
    } finally {
      setHidden(false);
    }
  });

  it('客户流程开启：序章中不启动；退出只启动一次；再回看/退出不再提交', async () => {
    const config = sampleConfig();
    config.features.customerFlow = true;
    const storage = new MemoryStorage();
    let starts = 0;
    storage.onWrite = (_k, v) => {
      if (v.includes('StartCustomerFlow')) starts++;
      return 'ok';
    };
    const h = await mount({ config, storage, prologueSeen: false });
    h.runTimers();
    await Promise.resolve();
    // 05 播完自动回店铺并交引导，等于首次开场结束，允许启动客户流程一次。
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.state().customers.started).toBe(true);
    const once = starts;
    expect(once).toBeGreaterThanOrEqual(1);
    h.click('[data-action=nav][data-arg=help]');
    h.click('[data-testid=prologue-replay]');
    h.click('[data-testid=prologue-skip]');
    await Promise.resolve();
    expect(starts).toBe(once);
  });

  it('序章前留下的待开奖：加载时由既有恢复只完成一次；看序章、去水果机不重放、不再扣款', async () => {
    const config = forceStop(noFlow(), 'apple_big_1');
    const storage = new MemoryStorage();
    const a = await mount({ config, storage });
    a.click('[data-action=nav][data-arg=machine]');
    a.click('[data-action=bet-inc][data-arg=apple]');
    fillCredits(a);
    a.click('[data-testid=spin]');
    const spinId = a.state().machine.pendingSpin!.spinId;
    const charged = a.state().wallet.cash;
    a.game.close();
    await settle();
    // 模拟未看过序章的同一存档（界面偏好与游戏档分键）。
    storage.remove(UI_PREFS_KEY);
    const h = await mount({ config, storage, prologueSeen: false });
    expect(visible(h, '[data-testid=prologue]')).toBe(true);
    expect(h.state().machine.pendingSpin).toBeNull();
    expect(h.state().machine.lastSpin?.spinId).toBe(spinId);
    const done = assets(h);
    expect(done.wallet.cash).toBeGreaterThanOrEqual(charged);
    h.runTimers();
    await Promise.resolve();
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    h.click('[data-testid=hs-machine]');
    h.runTimers();
    expect(assets(h)).toEqual(done);
  });
});

describe('UI-06a 手册回看', () => {
  it('回看持续标明“不代表本局进度”；06—09 需显式继续；退出回手册并回焦，不写偏好与游戏档', async () => {
    const storage = new MemoryStorage();
    const h = await mount({ config: noFlow(), storage });
    const before = assets(h);
    const raw = slots(storage);
    const prefsRaw = storage.peek(UI_PREFS_KEY);
    h.click('[data-action=nav][data-arg=help]');
    h.click('[data-testid=prologue-replay]');
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-mode')).toBe('replay');
    expect(h.text('[data-testid=prologue-badge]')).toBe('故事回看 · 不代表本局进度');
    expect(h.root.querySelector('[data-testid=prologue-skip]')?.getAttribute('aria-label')).toBe('结束回看');
    h.runTimers();
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase')).toBe('gate');
    expect(h.text('[data-testid=prologue-gate]')).toContain('不代表这一局已经转出水果');
    expect(visible(h, '[data-testid=prologue-to-machine]')).toBe(false);
    h.click('[data-testid=prologue-more]');
    expect(h.text('#prologue-title')).toBe('真水果');
    expect(h.text('[data-testid=prologue-badge]')).toBe('故事样例 · 不代表本局进度');
    expect(h.text('[data-testid=prologue-desc]')).not.toContain('橘子');
    for (const s of LATER) {
      expect(h.text('#prologue-title')).toBe(s.title);
      h.click('[data-testid=prologue-next]');
    }
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-phase')).toBe('end');
    expect(h.text('[data-testid=prologue]')).not.toMatch(/已发送|已入群|成交|订单已/);
    h.click('[data-testid=prologue-exit]');
    expect(h.app.ui.page).toBe('help');
    expect(active()?.getAttribute('data-testid')).toBe('prologue-replay');
    expect(assets(h)).toEqual(before);
    expect(slots(storage)).toEqual(raw);
    expect(storage.peek(UI_PREFS_KEY)).toBe(prefsRaw);
  });

  it('回看中 Esc 同样回手册；首次停点在回看中不出现', async () => {
    const h = await mount({ config: noFlow() });
    h.click('[data-action=nav][data-arg=help]');
    h.click('[data-testid=prologue-replay]');
    h.click('[data-testid=prologue-next]');
    key({ key: 'Escape' });
    expect(visible(h, '[data-testid=prologue]')).toBe(false);
    expect(h.app.ui.page).toBe('help');
    expect(h.root.querySelector('.game-content')?.hasAttribute('inert')).toBe(false);
  });
});
