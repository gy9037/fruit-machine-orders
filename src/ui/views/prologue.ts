import { esc } from '../format';

// narrative-spec 六拍摘要：故事开场，不执行试机、试吃、交易或关系事务。
export const PROLOGUE_BEATS = [
  { title: '临江路开店', text: '2015 年，南方临江小城。阿荣在临江路经营着荣记修理铺，手边是待修的电扇，店里多了一台旧机器。' },
  { title: '梁叔的旧机', text: '旧机从梁叔那里淘来，铭牌上写着“金果乐园 1987”。阿荣想把它修好，给铺子添点动静。' },
  { title: '夜里修机', text: '夜里，最后一处接线修好了，灯盘重新亮起。灯停下来时，取果口里竟滚出了真水果。' },
  { title: '自己试吃', text: '阿荣自己尝了一口，还真是水果。修好一台机器，没想到也给店里修出了一门新生意。' },
  { title: '第一笔生意', text: '老陈来修电扇，看见了柜台上的水果。阿荣说是帮朋友代卖尾货，卖果的生意就这样开了头。' },
  { title: '社群第一单', text: '街坊群里传来了预定的需求。先看自己有什么，再决定接不接；接下来，把这门小生意做起来。' },
] as const;

// 序章计时提示：none 无履约单；running 正常计时；其余为实际暂停原因（搜箱／只读／保存／核对／其他不可写）。
export type PrologueTimer = 'none' | 'running' | 'search' | 'readonly' | 'save' | 'verify' | 'unavailable';

const TIMER_NOTE: Record<PrologueTimer, string> = {
  none: '',
  running: '；已接预定正在计时',
  search: '；搜箱中，预定计时暂停',
  readonly: '；本页只读，预定计时暂停',
  save: '；保存暂停，预定计时暂停',
  verify: '；核对中，预定计时暂停',
  unavailable: '；当前不可写，预定计时暂停',
};

export function renderPrologue(step: number | null, timer: PrologueTimer): string {
  if (step === null) return '';
  const beat = PROLOGUE_BEATS[step]!;
  return `<section class="prologue" role="dialog" aria-modal="true" aria-labelledby="prologue-title" aria-describedby="prologue-copy" data-testid="prologue">
    <div class="prologue-card">
      <p class="prologue-brand">荣记修理铺 <span>· M1 试玩版</span></p>
      <div class="prologue-mark" aria-hidden="true">荣</div>
      <p class="prologue-chapter">序章 <span data-testid="prologue-progress">${step + 1} / ${PROLOGUE_BEATS.length}</span></p>
      <h1 id="prologue-title" tabindex="-1">${esc(beat.title)}</h1>
      <p id="prologue-copy">${esc(beat.text)}</p>
      <p class="prologue-note">故事开场 · 翻页与跳过不会改变资金或库存${TIMER_NOTE[timer]}</p>
      <div class="prologue-actions">
        <button type="button" data-action="prologue-skip">跳过</button>
        <button type="button" class="primary" data-action="prologue-next">${step === PROLOGUE_BEATS.length - 1 ? '开始经营' : '下一步'}</button>
      </div>
    </div>
  </section>`;
}
