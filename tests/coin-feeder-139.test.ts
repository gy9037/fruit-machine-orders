// @vitest-environment happy-dom
// 真实 Game/存储验证：长按的每个节拍独立结算，终止手势不能留下后续扣款。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, newState, openMachine, setHidden, type Harness } from './t6-helpers';
const button = (h: Harness) => h.root.querySelector<HTMLButtonElement>('[data-testid=credit-one]')!;
const pointer = (h: Harness, type: string, extra = {}) => button(h).dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, ...extra }));
const tail = (h: Harness) => button(h).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
async function setup(cash = 8000, reducedMotion = false) {
  const state = newState(); state.wallet.cash = state.ledgerOpeningCash = cash;
  const h = await mount({ state, reducedMotion }); openMachine(h); h.click('[data-testid=machine-coin-slot]'); return h;
}
beforeEach(() => { vi.useFakeTimers(); setHidden(false); });
afterEach(() => { vi.useRealTimers(); setHidden(false); });
describe('#139 实体投币槽', () => {
  it('短按只扣一币并出现一枚落币；刷新保留到账', async () => {
    const h = await setup(); pointer(h, 'pointerdown'); vi.advanceTimersByTime(200); pointer(h, 'pointerup'); tail(h);
    expect(h.state().wallet.cash).toBe(7900);
    expect(h.root.querySelectorAll('.coin-token-drop')).toHaveLength(1);
    vi.advanceTimersByTime(2000); expect(h.state().wallet.cash).toBe(7900);
    const again = await mount({ storage: h.storage }); expect(again.state().wallet.cash).toBe(7900);
  });
  it('长按连续三枚且呈排队推进，松手尾随 click 不多扣', async () => {
    const h = await setup(); pointer(h, 'pointerdown'); vi.advanceTimersByTime(499); expect(h.state().wallet.cash).toBe(8000);
    vi.advanceTimersByTime(481); expect(h.state().wallet.cash).toBe(7700);
    expect(h.root.querySelectorAll('.coin-token-feed')).toHaveLength(3);
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 3 币');
    pointer(h, 'pointerup'); tail(h); vi.advanceTimersByTime(4000); expect(h.state().wallet.cash).toBe(7700);
    pointer(h, 'pointerdown'); pointer(h, 'pointerup'); tail(h); expect(h.state().wallet.cash).toBe(7600);
  });
  it.each(['pointercancel', 'pointerleave', 'move', 'blur', 'hidden', 'close', 'dispose'])('%s 立即停止，不产生迟到扣款', async cause => {
    const h = await setup(); pointer(h, 'pointerdown'); vi.advanceTimersByTime(500);
    if (cause === 'move') pointer(h, 'pointermove', { clientX: -100, clientY: -100 });
    else if (cause === 'blur') window.dispatchEvent(new Event('blur'));
    else if (cause === 'hidden') setHidden(true);
    else if (cause === 'close') h.click('[data-testid=dialog-cancel]');
    else if (cause === 'dispose') h.app.dispose();
    else if (cause === 'pointerleave') button(h).dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, pointerId: 1 }));
    else pointer(h, 'pointercancel');
    vi.advanceTimersByTime(4000); expect(h.state().wallet.cash).toBe(7900);
  });
  it('不足一币停止；关闭再开清除本次计数', async () => {
    const h = await setup(250); pointer(h, 'pointerdown'); vi.advanceTimersByTime(5000);
    expect(h.state().wallet.cash).toBe(50); expect(button(h).disabled).toBe(true);
    h.click('[data-testid=dialog-cancel]'); h.click('[data-testid=machine-coin-slot]');
    expect(h.text('[data-coin-receipt]')).toContain('点一下'); vi.advanceTimersByTime(5000); expect(h.state().wallet.cash).toBe(50);
  });
  it('保存失败停止，无虚假落币；恢复保存后也不续扣', async () => {
    const h = await setup(); pointer(h, 'pointerdown'); vi.advanceTimersByTime(500); h.storage.failWrites = true;
    vi.advanceTimersByTime(240); expect(h.state().wallet.cash).toBe(7900);
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 1 币');
    h.storage.failWrites = false; h.game.retrySave(); vi.advanceTimersByTime(5000); expect(h.state().wallet.cash).toBe(7900);
  });
  it.each([' ', 'Enter'])('键盘 %s 短按一币，长按不受系统重复事件影响', async key => {
    const h = await setup();
    const k = (type: string, repeat = false) => button(h).dispatchEvent(new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true }));
    k('keydown'); vi.advanceTimersByTime(100); k('keyup'); expect(h.state().wallet.cash).toBe(7900);
    k('keydown'); k('keydown', true); vi.advanceTimersByTime(980); k('keyup'); vi.advanceTimersByTime(3000); expect(h.state().wallet.cash).toBe(7600);
  });
  it('减少动效模式仍逐枚到账，只显示文字回执', async () => {
    const h = await setup(8000, true); pointer(h, 'pointerdown'); vi.advanceTimersByTime(740); pointer(h, 'pointerup'); tail(h);
    expect(h.state().wallet.cash).toBe(7800); expect(h.root.querySelectorAll('.coin-token')).toHaveLength(0);
    expect(h.text('[data-coin-receipt]')).toBe('本次已投入 2 币');
  });
});
