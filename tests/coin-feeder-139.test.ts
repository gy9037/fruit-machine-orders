// @vitest-environment happy-dom
// R4: 每次点击一笔真实投币，动画队列只消费已到账的竖币，不产生自动交易。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { mount, newState, openMachine, setHidden, type Harness } from './t6-helpers';
// 这组验证旧静态回退，不随工作树是否附带私有 C2 资源改变分支。
vi.mock('../src/ui/assets', async importOriginal => {
  const real = await importOriginal<typeof import('../src/ui/assets')>();
  return { ...real, assetUrl: (id: string) => id.startsWith('C2-COIN-') ? null : real.assetUrl(id) };
});
const button = (h: Harness) => h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!;
async function setup(cash = 8000, reducedMotion = false) {
  const state = newState(); state.wallet.cash = state.ledgerOpeningCash = cash;
  const h = await mount({ state, reducedMotion }); openMachine(h); h.click('[data-testid=machine-coin-slot]'); return h;
}
beforeEach(() => { vi.useFakeTimers(); setHidden(false); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setHidden(false); });
describe('#139 左侧入口与竖币队列', () => {
  it('进入为空槽；点击一枚，向左滑入后恢复空槽且刷新保留到账', async () => {
    const h = await setup(); expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    h.click('[data-testid=credit-one]'); expect(h.state().wallet.cash).toBe(7900);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(1);
    vi.advanceTimersByTime(450); expect(h.root.querySelectorAll('.coin-sliding')).toHaveLength(1);
    vi.advanceTimersByTime(420); expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    expect(h.state().wallet.cash).toBe(7900);
    const again = await mount({ storage: h.storage }); expect(again.state().wallet.cash).toBe(7900);
  });
  it('连续点击六次真实投入六枚，紧贴排队依次滑入，动画不追加扣款', async () => {
    const h = await setup();
    for (let n=1;n<=6;n++) button(h).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: n }));
    expect(h.state().wallet.cash).toBe(7400); expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(6);
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 6 币');
    vi.advanceTimersByTime(870); expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(5);
    vi.advanceTimersByTime(6000); expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    expect(h.state().wallet.cash).toBe(7400);
  });
  it('#187 按住鼠标连续投币，释放后的click不多扣一枚', async () => {
    const h = await setup(); button(h).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
    vi.advanceTimersByTime(650); expect(h.state().wallet.cash).toBe(7800);
    button(h).dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,pointerType:'mouse'}));
    button(h).dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
    vi.advanceTimersByTime(4000); expect(h.state().wallet.cash).toBe(7800);
  });
  it('#187 短鼠标单击仍一枚；touch/右键不产生长按交易', async () => {
    const h=await setup();
    button(h).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
    vi.advanceTimersByTime(150);
    button(h).dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,pointerType:'mouse'}));
    button(h).dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
    expect(h.state().wallet.cash).toBe(7900);
    for(const pointerType of ['touch','mouse']) {
      button(h).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:pointerType==='mouse'?2:0,isPrimary:true,pointerId:2,pointerType}));
      vi.advanceTimersByTime(1000);expect(h.state().wallet.cash).toBe(7900);
    }
    h.app.dispose();
  });
  it('#187 子节点间移动不误停，离开再移入不自动续投', async () => {
    const h=await setup(),b=button(h),child=b.ownerDocument.createElement('span');b.append(child);
    b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
    b.dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerId:1,relatedTarget:child}));
    vi.advanceTimersByTime(650);expect(h.state().wallet.cash).toBe(7800);
    button(h).dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerId:1,relatedTarget:h.root}));
    button(h).dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerId:1,relatedTarget:h.root}));
    vi.advanceTimersByTime(2000);expect(h.state().wallet.cash).toBe(7800);
    button(h).dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,pointerType:'mouse'}));
    button(h).dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
    expect(h.state().wallet.cash).toBe(7800);h.app.dispose();
  });
  it.each(['pointercancel','focusout','blur','hidden','close','dispose'])('#187 %s 停止正在持续投币且不恢复扣款', async cause=>{
    const h=await setup();button(h).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
    vi.advanceTimersByTime(650);expect(h.state().wallet.cash).toBe(7800);
    if(cause==='pointercancel')button(h).dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1}));
    if(cause==='focusout')button(h).dispatchEvent(new FocusEvent('focusout',{bubbles:true,relatedTarget:h.root}));
    if(cause==='blur')window.dispatchEvent(new Event('blur'));
    if(cause==='hidden'){setHidden(true);setHidden(false);}
    if(cause==='close'){h.click('[data-testid=dialog-cancel]');h.click('[data-testid=machine-coin-slot]');}
    if(cause==='dispose')h.app.dispose();
    vi.advanceTimersByTime(2000);expect(h.state().wallet.cash).toBe(7800);h.app.dispose();
  });
  it('#187 长按余额不足或写入失败立即停止，恢复不会自动续投', async()=>{
    const h=await setup(250);button(h).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'}));
    vi.advanceTimersByTime(3000);expect(h.state().wallet.cash).toBe(50);expect(button(h).disabled).toBe(true);h.app.dispose();
    const failed=await setup();button(failed).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:2,pointerType:'mouse'}));
    failed.storage.failWrites=true;vi.advanceTimersByTime(1000);expect(failed.state().wallet.cash).toBe(8000);
    failed.storage.failWrites=false;failed.game.retrySave();vi.advanceTimersByTime(2000);expect(failed.state().wallet.cash).toBe(8000);failed.app.dispose();
  });
  it.each(['close', 'blur', 'hidden', 'dispose'])('%s 清除演出，不追加或撤销已到账投币', async cause => {
    const h = await setup(); for(let n=0;n<3;n++)h.click('[data-testid=credit-one]');
    if(cause==='close')h.click('[data-testid=dialog-cancel]');
    if(cause==='blur')window.dispatchEvent(new Event('blur'));
    if(cause==='hidden')setHidden(true);
    if(cause==='dispose')h.app.dispose();
    vi.advanceTimersByTime(4000);expect(h.state().wallet.cash).toBe(7700);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
  });
  it('关闭再进为空槽及新回执；已有到账不丢失', async () => {
    const h=await setup();h.click('[data-testid=credit-one]');h.click('[data-testid=dialog-cancel]');h.click('[data-testid=machine-coin-slot]');
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);expect(h.text('[data-coin-receipt]')).toContain('每点一次');
    vi.advanceTimersByTime(5000);expect(h.state().wallet.cash).toBe(7900);
  });
  it('余额不足禁用，拒绝点击不生成虚假游戏币', async () => {
    const h=await setup(250);for(let i=0;i<5;i++)h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(50);expect(button(h).disabled).toBe(true);
    expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(2);
  });
  it('保存失败不扣款、不生成币；恢复保存不自动续投', async () => {
    const h=await setup();h.storage.failWrites=true;h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(8000);expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    h.storage.failWrites=false;h.game.retrySave();vi.advanceTimersByTime(5000);expect(h.state().wallet.cash).toBe(8000);
  });
  it.each([' ', 'Enter'])('键盘 %s 按放一次投一枚，系统重复不自动投币', async key => {
    const h=await setup();const k=(type:string,repeat=false)=>button(h).dispatchEvent(new KeyboardEvent(type,{key,repeat,bubbles:true,cancelable:true}));
    k('keydown');k('keydown',true);vi.advanceTimersByTime(3000);expect(h.state().wallet.cash).toBe(8000);
    k('keyup');vi.advanceTimersByTime(3000);expect(h.state().wallet.cash).toBe(7900);
  });
  it('减少动效仍每点一枚，只更新回执', async () => {
    const h=await setup(8000,true);h.click('[data-testid=credit-one]');h.click('[data-testid=credit-one]');
    expect(h.state().wallet.cash).toBe(7800);expect(h.root.querySelectorAll('.coin-token-upright')).toHaveLength(0);
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 2 币');
  });
  it('减少动效时重绘不吞掉一次键盘按放', async () => {
    const h=await setup(8000,true);
    button(h).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    h.app.render();
    button(h).dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',bubbles:true,cancelable:true}));
    expect(h.state().wallet.cash).toBe(7900);
  });
  it('重绘后竖币回退仍有可见子节点，坏图本枚与后续枚均回退', async () => {
    const h=await setup();const real=assets.assetUrl;let read=0;
    vi.spyOn(assets,'assetUrl').mockImplementation(id=>id==='coin-token-upright'?(read++===0?'/test-broken-coin.png':null):real(id));
    h.click('[data-testid=credit-one]');
    const face=h.root.querySelector<HTMLImageElement>('.coin-token-art')!;expect(face).not.toBeNull();
    face.dispatchEvent(new Event('error'));h.app.render();
    expect(h.root.querySelectorAll('.coin-token-fallback')).toHaveLength(1);
    h.click('[data-testid=credit-one]');h.app.render();
    expect(h.root.querySelectorAll('.coin-token-fallback')).toHaveLength(2);expect(h.state().wallet.cash).toBe(7800);
  });

});
