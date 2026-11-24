// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, openMachine, setHidden } from './t6-helpers';
import { bought118, completed118, fresh118, ready118 } from './first-repair-helpers';
import { makeTab, MockLockManager, settle } from './t5-helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { UI_PREFS_KEY } from '../src/app/prefs';
import { MemoryStorage } from '../src/persistence/storage';
import { sampleConfig } from './helpers';
import type { AudioManifest, BufferLike, ContextLike } from '../src/ui/prologue-audio';

const noFlow = () => { const c = sampleConfig(); c.features.customerFlow = false; return c; };
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (e: Error) => void; const promise = new Promise<T>((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }
class Param { value=1; setValueAtTime(v:number) { this.value=v; } linearRampToValueAtTime(v:number) { this.value=v; } cancelScheduledValues() {} }
class Gain { gain=new Param(); connect() {} disconnect() {} }
class Source {
  buffer: BufferLike|null=null; loop=false; loopStart=0; loopEnd=0; onended: ((ev:Event)=>unknown)|null=null;
  at: number|null=null; offset: number|null=null; connect() {} disconnect() {} stop() {}
  start(at:number, offset=0) { this.at=at; this.offset=offset; }
}
class Context implements ContextLike {
  state='suspended'; currentTime=0; destination={}; onstatechange: ((ev:Event)=>unknown)|null=null;
  sources:Source[]=[]; decoded=deferred<BufferLike>(); resumes=0;
  async resume() { this.resumes++; this.state='running'; }
  async close() { this.state='closed'; }
  createGain() { return new Gain(); }
  createBufferSource() { const s=new Source(); this.sources.push(s); return s; }
  decodeAudioData() { return this.decoded.promise; }
}
const manifest: AudioManifest = {version:'first-line-test',status:'candidate',assets:[{id:'voice-v01a',url:'./v01a.wav'}],cues:[{id:'voice-v01a',asset:'voice-v01a',shot:'01',line:'V01a',speaker:'旁白',layer:'vo',start:0,end:4.3}]};
async function audioHarness() {
  const ctx=new Context(); const loaded=deferred<ArrayBuffer>();
  const h=await mount({config:noFlow(),prologueSeen:false,audio:{manifest,deps:{createContext:()=>ctx,load:()=>loaded.promise,wait:()=>new Promise<void>(()=>{})}}});
  h.click('[data-action=prologue-sound-settings]');
  const target=h.root.querySelector<HTMLElement>('[data-action=prologue-audio-unlock]')!;
  const click=()=> (h.app as unknown as {onClick(e:MouseEvent):void}).onClick({target,isTrusted:true} as unknown as MouseEvent);
  return {h,ctx,loaded,click};
}
afterEach(()=>setHidden(false));

describe('#39 round1 actual entry regressions',()=>{
  it('R1: auto-play never waits for audio; late trusted unlock does not backfill a half-spoken line',async()=>{
    const {h,ctx,loaded,click}=await audioHarness(); click();
    expect(ctx.resumes).toBe(1); await settle();
    h.tick(120); ctx.currentTime=.12; loaded.resolve(new ArrayBuffer(1)); await settle();
    h.tick(189); ctx.currentTime=.309; ctx.decoded.resolve({duration:3.35}); await settle();
    expect(ctx.sources).toHaveLength(0);
    expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    expect(h.text('[data-testid=prologue-captions] .prologue-text')).toBe('三年前，我在江边租下了一间小铺。');
    h.queue.pop()!();
    expect(h.root.querySelector('.prologue-line')?.getAttribute('data-line')).toBe('V01b');
    h.game.close();
  });
  it('R1: repeated unlock and hidden successful decode do not start early or duplicate the first source',async()=>{
    const {h,ctx,loaded,click}=await audioHarness();click();click();await settle();
    setHidden(true);h.tick(309);ctx.currentTime=.309;
    loaded.resolve(new ArrayBuffer(1));await settle();ctx.decoded.resolve({duration:3.35});await settle();
    expect(ctx.sources).toHaveLength(0);expect(ctx.resumes).toBe(1);
    setHidden(false);expect(ctx.sources).toHaveLength(1);expect(ctx.sources[0]?.offset).toBe(0);
    click();h.app.render();expect(ctx.sources).toHaveLength(1);h.game.close();
  });
  it.each(['skip','dispose','failure'] as const)('R1: %s releases audio safely and late decode cannot resurrect the opening',async action=>{
    const {h,ctx,loaded,click}=await audioHarness();click();await settle();
    if(action==='skip')h.click('[data-action=prologue-skip]');
    else if(action==='dispose')h.app.dispose();
    else {loaded.reject(new Error('unavailable'));await settle();}
    h.tick(309);ctx.currentTime=.309;loaded.resolve(new ArrayBuffer(1));await settle();ctx.decoded.resolve({duration:3.35});await settle();
    expect(ctx.sources).toHaveLength(0);
    if(action==='skip')expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    if(action==='failure')expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
    h.game.close();
  });
  it('R2: readonly target explains the session block and focuses an enabled target or stable heading',async()=>{
    const h=await mount({state:ready118().s(),locks:null}); openMachine(h);
    expect(h.text('[data-testid=repair-goal]')).toContain('只读');
    expect(h.text('[data-testid=repair-goal]')).not.toContain('投入1币');
    (h.app as unknown as { focusRepairGoal(): void }).focusRepairGoal();
    expect(document.activeElement?.tagName).toMatch(/^H[12]$/); h.game.close();
  });
  it('R2: sold dispense part with cash parked in machine points to existing refund, without trading',async()=>{
    const d=bought118(); let s=d.s();
    if(s.firstRepair.mode!=='required') throw new Error('required');
    d.ok({type:'RepairPart',role:'power',itemId:s.firstRepair.parts.power.origin!.itemId});
    d.ok({type:'RepairPart',role:'drive',itemId:s.firstRepair.parts.drive.origin!.itemId});
    d.ok({type:'SellLowPrice',itemIds:[s.firstRepair.parts.dispense.origin!.itemId]});
    d.ok({type:'InsertCoins',amountMinor:d.s().wallet.cash});
    const h=await mount({state:d.s(),config:noFlow()}); openMachine(h); const before=h.game.exportSave();
    expect(h.text('[data-testid=repair-goal]')).toContain('退回');
    (h.app as unknown as { focusRepairGoal(): void }).focusRepairGoal();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('repair-withdraw');
    expect(h.game.exportSave()).toEqual(before); h.game.close();
  });
  it.each(['save-failed','verify'] as const)('R2: %s is a storage target, never a missing coin target',async mode=>{
    const h=await mount({state:ready118().s(),config:noFlow()});openMachine(h);let broken=false;
    h.storage.onWrite=k=>{if(k!==SAVE_KEYS.slotA&&k!==SAVE_KEYS.slotB)return 'ok';if(mode==='save-failed')return 'fail';broken=true;return 'throw-after-write';};
    h.storage.onRead=(k,v)=>{if(broken&&(k===SAVE_KEYS.slotA||k===SAVE_KEYS.slotB))throw new Error('readback');return v;};h.game.dispatch({type:'Noop'});
    expect(h.game.status().mode).toBe(mode);expect(h.text('[data-testid=repair-goal]')).not.toContain('投入1币');
    (h.app as unknown as { focusRepairGoal(): void }).focusRepairGoal();expect(document.activeElement?.tagName).toMatch(/^H[12]$/);
    h.storage.onWrite=null;h.storage.onRead=null;h.game.close();
  });
  it('R2: a disabled matched control takes the readable heading fallback',async()=>{
    const h=await mount({state:fresh118(),config:noFlow()});openMachine(h);
    h.root.querySelector<HTMLButtonElement>('[data-testid=repair-part-power]')!.disabled=true;
    (h.app as unknown as {focusRepairTarget():void}).focusRepairTarget();
    expect(document.activeElement?.tagName).toMatch(/^H[12]$/);h.game.close();
  });
  it.each(['save-failed','verify','readonly'] as const)('R3: actual manual06 after automatic completion withdraws on %s and recovers',async mode=>{
    const locks=new MockLockManager(); const h=await mount({state:completed118().s(),locks,config:noFlow()});
    h.runTimers(); expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    openMachine(h); h.click('.m35-details > summary'); h.click('[data-testid=machine-calibration]');
    h.click('[data-action=repair-story]'); expect(h.app.ui.dialog).toBeNull(); expect(h.text('#prologue-title')).toBe('真水果');
    const before=structuredClone(h.state().firstRepair); let broken=false; let other: ReturnType<typeof makeTab>|null=null;
    if(mode==='readonly') { locks.crash(); other=makeTab({storage:h.storage,locks,tabId:'other',config:h.config}); await other.start(); h.game.dispatch({type:'Noop'}); }
    else {
      h.storage.onWrite=k=> {if(k!==SAVE_KEYS.slotA&&k!==SAVE_KEYS.slotB)return 'ok'; if(mode==='save-failed')return 'fail'; broken=true; return 'throw-after-write';};
      h.storage.onRead=(k,v)=>{if(broken&&(k===SAVE_KEYS.slotA||k===SAVE_KEYS.slotB))throw new Error('readback');return v;}; h.game.dispatch({type:'Noop'});
    }
    expect(h.game.status().mode).toBe(mode); expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    h.storage.onWrite=null;h.storage.onRead=null;
    if(other) {other.close();await settle();await h.game.requestTakeover();} else if(mode==='verify')h.game.reconcile();else h.game.retrySave();
    expect(h.text('#prologue-title')).toBe('真水果'); h.runTimers();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.state().inventory.fruits.apple).toBe(20);expect(h.state().firstRepair).toEqual(before);h.game.close();
  });
  it.each([false,true])('E1: seen original save voluntarily enters simplified opening; completed=%s facts remain intact',async completed=>{
    const storage=new MemoryStorage(); storage.put(UI_PREFS_KEY,JSON.stringify({prologueSeen:true,opening:{session:'repair-test',skipped:true,fruitRef:null}}));
    const h=await mount({storage,state:completed?completed118().s():fresh118(),config:noFlow()});
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();const before=h.game.exportSave();
    h.click('[data-action=nav][data-arg=help]');h.click('[data-action=prologue-experience]');
    expect(h.text('#prologue-title')).toBe('挂招牌');expect(h.root.querySelector('[data-action=prologue-next]')).toBeNull();
    h.runTimers();await Promise.resolve();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.app.ui.page).toBe('scene');
    expect(h.game.exportSave()).toEqual(before);expect(JSON.parse(storage.peek(UI_PREFS_KEY)!).prologueSeen).toBe(true);h.game.close();
  });
  it('repair consumption moves focus from each vanished button to a usable next target',async()=>{
    const h=await mount({state:bought118().s(),config:noFlow()});openMachine(h);
    // 原生重绘通常延后；不能只在helper同步schedule下通过。
    const frames:Array<()=>void>=[];
    (h.app as unknown as {opts:{schedule:(fn:()=>void)=>void}}).opts.schedule=fn=>frames.push(fn);
    for(const role of ['power','drive','dispense']) {
      const button=h.root.querySelector<HTMLElement>(`[data-testid=repair-part-${role}]`)!;button.focus();button.click();
      expect(document.activeElement).not.toBe(document.body);expect(document.activeElement?.isConnected).toBe(true);
      expect((document.activeElement as HTMLButtonElement).disabled).not.toBe(true);
      for(const frame of frames.splice(0))frame();
      expect(document.activeElement).not.toBe(document.body);
    }
    h.game.close();
  });
  it('E1: completed original save without whole apples does not ask for repair or replay success',async()=>{
    const d=completed118();d.ok({type:'SellFruit',fruitId:'apple',qty:20});
    const h=await mount({state:d.s(),config:noFlow()});const before=h.game.exportSave();
    h.click('[data-action=nav][data-arg=help]');h.click('[data-action=prologue-experience]');h.runTimers();await Promise.resolve();
    expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
    expect(h.app.ui.page).toBe('scene');
    expect(h.root.querySelector('[data-testid=first-repair]')).toBeNull();
    expect(h.text()).not.toContain('开台准备已完成');
    expect(h.game.exportSave()).toEqual(before);h.game.close();
  });
});
