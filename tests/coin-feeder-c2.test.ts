// @vitest-environment happy-dom
// C2 接入：成功事件才排入视觉队列；失败不排、减少动态不排、关闭重开不重放。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import type { CoinFeeder } from '../src/ui/coin-feeder';
import type { CoinQueue } from '../src/ui/coin-queue';
import { mount, newState, openMachine, setHidden, type Harness } from './t6-helpers';
import timingOracle from './fixtures/coin-queue-30b466ba.json';

const feederOf = (h: Harness): CoinFeeder => (h.app as unknown as { coinFeeder: CoinFeeder }).coinFeeder;

function fakeCanvasContext(): CanvasRenderingContext2D {
  const noop = (): void => {};
  return {
    clearRect: noop, save: noop, restore: noop, scale: noop, translate: noop, rotate: noop,
    beginPath: noop, ellipse: noop, fill: noop, clip: noop, drawImage: noop,
    globalAlpha: 1, fillStyle: '', filter: '',
  } as unknown as CanvasRenderingContext2D;
}

async function setup(cash = 8000, reducedMotion = false): Promise<Harness> {
  const state = newState();
  state.wallet.cash = state.ledgerOpeningCash = cash;
  const h = await mount({ state, reducedMotion });
  openMachine(h);
  h.click('[data-testid=machine-coin-slot]');
  return h;
}

beforeEach(() => {
  vi.stubEnv('VITE_C2_COIN', '1');
  const real = assets.assetUrl;
  vi.spyOn(assets, 'assetUrl').mockImplementation((id) =>
    id === 'C2-COIN-TRAY' ? '/test-c2-tray.png' : id === 'C2-COIN-TOKEN' ? '/test-c2-token.png' : real(id),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => fakeCanvasContext()) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  );
  setHidden(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setHidden(false);
});

describe('C2 投币接入', () => {
  it('#218 十币后规则拒绝再短间隔恢复：输入与C2都回原速，保留全部成功币', async () => {
    vi.useFakeTimers();
    const h = await setup();
    try {
      for (let n = 0; n < 10; n++) h.click('[data-testid=credit-one]');
      vi.spyOn(h.game, 'dispatch').mockReturnValueOnce({ ok: false, reason: 'E_INSUFFICIENT_FUNDS', replayed: false, recorded: false });
      h.click('[data-testid=credit-one]');
      expect(h.state().wallet.cash).toBe(7000);
      expect(feederOf(h).stats().accepted).toBe(10);
      h.click('[data-testid=credit-one]');
      expect(h.state().wallet.cash).toBe(6900);
      const q = (feederOf(h) as unknown as { c2: { queue: CoinQueue } }).c2.queue;
      const releases = new Set<number>();
      for (let now = 0; now < 10000; now += 20) for (const c of q.visuals(now)) releases.add(c.release);
      const times = [...releases].sort((a, b) => a - b);
      expect(times).toHaveLength(11);
      expect(times[10]! - times[9]!).toBe(240);
      expect(q.snapshot()).toMatchObject({ accepted: 11, completed: 11, busy: false });
    } finally { h.app.dispose(); vi.useRealTimers(); }
  });
  it('#218 持续按住前10枚后加速，只按32枚真实成功数追加队列，释放不重复', async () => {
    vi.useFakeTimers();
    const h = await setup();
    try {
      const button=()=>h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!;
      button().dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
      vi.advanceTimersByTime(4000);
      expect(h.state().wallet.cash).toBe(4800);
      expect(feederOf(h).stats()).toMatchObject({accepted:32});
      const stats=feederOf(h).stats();expect(stats.visible).toBeLessThanOrEqual(8);
      expect(stats.accepted).toBe(stats.completed+stats.visible+stats.pending);
      button().dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,pointerType:'mouse'}));
      button().dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
      vi.advanceTimersByTime(2000);expect(h.state().wallet.cash).toBe(4800);expect(feederOf(h).stats().accepted).toBe(32);
    } finally {h.app.dispose();vi.useRealTimers();}
  });
  it('启用本地 C2 时渲染大铜槽 stage，单枚成功只排一次', async () => {
    const h = await setup();
    expect(h.root.querySelector('[data-coin-c2]')).not.toBeNull();
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(7900);
    expect(feederOf(h).stats()).toMatchObject({ accepted: 1, visible: 1, pending: 0 });
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 1 币');
  });

  it('同一稳定事件 ID 只播放一次', async () => {
    const h = await setup();
    const feeder = feederOf(h);
    feeder.accept({ id: 'session:coins:1:100', coins: 1 });
    feeder.accept({ id: 'session:coins:1:100', coins: 1 });
    expect(feeder.stats()).toMatchObject({ accepted: 1, visible: 1 });
  });

  it('连续成功 20 枚：8 枚可见、12 枚排队，不替换已开始的动作', async () => {
    const h = await setup();
    const feeder = feederOf(h);
    for (let n = 0; n < 20; n++) feeder.accept({ id: `evt-${n}`, coins: 1 });
    const stats = feeder.stats();
    expect(stats).toMatchObject({ accepted: 20, visible: 8, pending: 12 });
    expect(stats.accepted).toBe(stats.completed + stats.visible + stats.pending);
  });

  it('保存失败导致投币未成功时不入视觉队列', async () => {
    const h = await setup();
    h.storage.failWrites = true;
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(8000);
    expect(feederOf(h).stats().accepted).toBe(0);
    h.storage.failWrites = false;
    h.game.retrySave();
    h.click('[data-testid=credit-one]');
    expect(feederOf(h).stats().accepted).toBe(1);
  });

  it('减少动态仍到账并更新回执，但不排 C2 队列', async () => {
    const h = await setup(8000, true);
    h.click('[data-testid=credit-one]');
    h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(7800);
    expect(feederOf(h).stats().accepted).toBe(0);
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 2 币');
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
  });

  it('关闭弹窗清空队列；重开为空，只接收新成功事件', async () => {
    const h = await setup();
    h.click('[data-testid=credit-one]');
    expect(feederOf(h).stats().accepted).toBe(1);
    h.click('[data-testid=dialog-cancel]');
    expect(feederOf(h).stats()).toMatchObject({ accepted: 0, completed: 0, pending: 0, visible: 0, busy: false });
    h.click('[data-testid=machine-coin-slot]');
    expect(feederOf(h).stats()).toMatchObject({ accepted: 0, completed: 0, pending: 0, visible: 0, busy: false });
    h.click('[data-testid=credit-one]');
    expect(feederOf(h).stats().accepted).toBe(1);
  });

  it('隐藏/切走时清空展示，不撤销已到账的机台分', async () => {
    const h = await setup();
    h.click('[data-testid=credit-one]');
    setHidden(true);
    expect(feederOf(h).stats().accepted).toBe(0);
    expect(h.state().machine.credit?.value).toEqual({ num: 100, den: 1 });
    setHidden(false);
  });
});


describe('#218 actual player clicks preserve baseline appearance times',()=>{
  for(const scenario of timingOracle.cases.filter(s=>s.events.length===8||s.name==='hold4s-32')) {
    it(scenario.name+' via real App input, with images ready, matches baseline birth/release times and balances',async()=>{
      vi.useFakeTimers();
      vi.spyOn(window,'requestAnimationFrame').mockReturnValue(1);
      vi.spyOn(window,'cancelAnimationFrame').mockImplementation(()=>{});
      const create=document.createElement.bind(document),images:HTMLImageElement[]=[];
      vi.spyOn(document,'createElement').mockImplementation(((tag:string,options?:ElementCreationOptions)=>{
        const node=create(tag,options);if(tag==='img')images.push(node as HTMLImageElement);return node;
      }) as typeof document.createElement);
      const h=await setup();
      try {
        for(const img of images.filter(i=>i.src.includes('/test-c2-')))img.dispatchEvent(new Event('load'));
        for(let n=0;n<5;n++)await Promise.resolve();
        expect(h.root.querySelector<HTMLElement>('[data-coin-c2]')!.dataset.c2Ready).toBe('1');
        const feeder=feederOf(h),q=(feeder as unknown as {c2:{queue:CoinQueue}}).c2.queue;
        const started=performance.now(),seen=new Set<string>(),actual:Array<{at:number;born:number;release:number;slot:number}>=[];
        const held=scenario.name==='hold4s-32';let next=0;
        const pointer=(type:string)=>h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
        if(held)pointer('pointerdown');
        for(let now=0;now<=12000;now++) {
          if(now)vi.advanceTimersByTime(1);
          if(!held&&next<scenario.events.length&&scenario.events[next]!.at===now){h.click('[data-testid=credit-one]');next++;}
          if(held&&now===4000){pointer('pointerup');h.root.querySelector('[data-testid=credit-one]')!.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));}
          for(const v of q.visuals(performance.now()))if(!seen.has(v.id)){
            seen.add(v.id);actual.push({at:now,born:v.born-started,release:v.release-started,slot:v.slot});
          }
        }
        expect(actual).toEqual(scenario.firstVisible.map(({at,born,release,slot})=>({at,born,release,slot})));
        expect(feeder.stats()).toMatchObject({accepted:scenario.events.length,completed:scenario.events.length,busy:false});
        expect(h.state().wallet.cash).toBe(8000-scenario.events.length*100);
        expect(h.state().machine.credit?.value).toEqual({num:scenario.events.length*100,den:1});
      } finally {h.app.dispose();vi.useRealTimers();}
    });
  }
});
