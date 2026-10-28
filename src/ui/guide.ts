import { creditBalance, firstRepairView } from '../domain';
import { isSystemPage } from './ctx';
import type { Ctx, PageId } from './ctx';
import { esc } from './format';
import { repairGoal } from './views/first-repair';

const KEY = 'fmo:v1:guide';

interface GuideState {
  skipped?: boolean;
  done?: boolean;
}

// happy-dom/禁用存储时保留本页内存态；正常浏览器仍以 localStorage 为准。
let memory: GuideState = {};

function read(): GuideState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) memory = JSON.parse(raw) as GuideState;
  } catch {
    // 忽略存储异常，使用内存态。
  }
  return { ...memory };
}

function write(value: GuideState): void {
  memory = { ...value };
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    // 浏览器禁用 localStorage 时不阻断游戏；引导只在本页有效。
  }
}

export function skipGuide(): void {
  write({ ...read(), skipped: true });
}

export function finishGuide(): void {
  write({ ...read(), done: true });
}

/** 测试/重看入口：清掉本浏览器的引导跳过与完成标记。 */
export function resetGuide(): void {
  write({});
}

export interface GuideStep {
  id: string;
  step: number;
  total: number;
  target: string;
  title: string;
  body: string;
  final?: boolean;
}

const TOTAL = 5;
/** 目标按优先级排列（` || ` 分隔）：先指玩家正常操作用的设备/实物，不可见或过小时由 syncGuide 回退到后面的等价控件。 */
export const GUIDE_FALLBACK = ' || ';
const MACHINE_HOTSPOT = `[data-testid=hs-machine]${GUIDE_FALLBACK}[data-testid=quick-machine]`;
const COIN_SLOT = `[data-testid=machine-coin-slot]${GUIDE_FALLBACK}[data-testid=credit-insert]`;
const backTarget = (page: PageId): string =>
  isSystemPage(page) ? '[data-action="nav"][data-arg="scene"]' : page === 'machine' ? '[data-testid=machine-back]' : '[data-testid=drawer-close]';
const mk = (id: string, step: number, target: string, title: string, body: string, final = false): GuideStep => ({
  id,
  step,
  total: TOTAL,
  target,
  title,
  body,
  ...(final ? { final } : {}),
});

/** 只读领域状态，给出“现在该点哪里”的下一步；不写存档、不替玩家执行命令。 */
export function guideStep(ctx: Ctx): GuideStep | null {
  const s = ctx.state;
  if (!s || ctx.block || ctx.ui.dialog !== null) return null;
  const state = read();
  if (state.skipped === true || state.done === true) return null;
  const v = firstRepairView(s);
  if (v.mode === 'legacy' || s.firstRepair.mode !== 'required') return null;
  const page = ctx.ui.page;

  if (!v.completed) {
    const goal = repairGoal(ctx);
    if (!goal) return null;
    if (page !== goal.page) {
      let target: string;
      let title: string;
      let body: string;
      if (page === 'scene') {
        if (goal.page === 'search' && s.boxes !== null) {
          target = '[data-testid=repair-goal] button';
          title = '去把箱子搜完';
          body = '点顶部“前往当前操作”，到搜箱页继续找原件。';
        } else {
          target = goal.page === 'machine' ? MACHINE_HOTSPOT : `.scene-quicknav [data-arg="${goal.page}"]`;
          title = '先打开水果机';
          body = '点店里右边那台水果机。水果机现在缺原件，先看看它要什么。';
        }
      } else if (page === 'machine' && goal.page === 'search') {
        target = '[data-testid=repair-search]';
        title = '去搜箱';
        body = '箱子已经买好。点“继续搜箱”，把原件找出来。';
      } else {
        target = backTarget(page);
        title = page === 'machine' ? '回水果机继续修' : '先回场景';
        body = '按提示回到水果机/搜箱，继续当前开台准备。';
      }
      return mk(page === 'scene' ? 'open-machine' : 'return-current', page === 'scene' ? 1 : 2, target, title, body);
    }
    if (s.boxes !== null && page === 'search') {
      return mk('search-box', 2, '[data-testid=physical-box]', '在箱子里找原件', '箱子会逐件亮出来；找到的原件自动入库。搜箱时订单和收购计时暂停。');
    }
    const sel = goal.selector;
    if (sel.includes('repair-box')) return mk('buy-box', 2, sel, '买下唯一配件箱', '水果机缺原件。点这个按钮花 12 币买箱；箱子里有两件开台准备原件，只此一次。');
    if (sel.includes('repair-part')) return mk('repair-part', 2, sel, goal.text, '原件已经入库。点这个按钮免费修好当前部位；不会额外扣钱。');
    if (sel.includes('repair-reclaim')) return mk('reclaim', 2, sel, goal.text, '原件在杂货铺保管。按原实收取回同一件，再继续修。');
    // 投币教学指向以后正常投币用的水果机投币口（同 credit-insert 命令），开台准备卡上的一次性按钮只作最后回退。
    if (sel.includes('repair-insert')) return mk('insert', 3, `${COIN_SLOT}${GUIDE_FALLBACK}${sel}`, '投入 1 币', '点水果机正面右侧、“启动”键右上方的金属投币口，确认投 1 币；以后开局补币也用它。这枚币可退。');
    if (sel.includes('repair-calibrate')) return mk('calibrate', 3, sel, '确认教学校准', '点这个按钮，水果机会跑一次教学结算，给你 20 个苹果。');
    if (sel.includes('repair-complete')) return mk('calibrate-complete', 3, sel, '完成已保存的校准', '1 币已经扣过。点这个按钮只结算，不会重复扣款。');
    return mk('goal', 2, sel, goal.text, '按提示完成当前开台准备操作。');
  }

  if (s.machine.pendingSpin !== null) {
    if (page === 'machine') return mk('wait-spin', 4, '[data-testid=machine]', '等灯停', '灯还在转，等它停下来。结果会写进账本，离开水果机也不会取消。');
    if (page === 'scene') return mk('wait-spin', 4, MACHINE_HOTSPOT, '回水果机看开奖', '灯还在转；回水果机等它停，结果会写进账本。');
    return mk('wait-spin', 4, backTarget(page), '先回场景', '灯还在转；回水果机看结果。');
  }
  if (s.machine.lastSpin === null) {
    if (page !== 'machine') {
      const target = page === 'scene' ? MACHINE_HOTSPOT : backTarget(page);
      return mk('go-machine', 4, target, page === 'scene' ? '去水果机，自己开一局' : '先回场景，再去水果机', '这次不是校准，是你自己押分、按启动。');
    }
    const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
    if (units === 0) {
      return mk('bet', 4, `[data-action="bet-inc"][data-arg="apple"]${GUIDE_FALLBACK}[data-action="bet-set"][data-arg="apple"]`, '先押 1 分', '按一下苹果押分模块下面的圆形苹果键（+1），押 1 分；也可以在它上面的数码窗直接输入。押分只从机台金币扣，不动机台外的钱。');
    }
    const credit = creditBalance(s, ctx.config);
    if (credit !== null && credit.whole < units) {
      return mk('fill-credit', 4, `[data-testid=credit-fill]${GUIDE_FALLBACK}${COIN_SLOT}`, '先投 1 币补够机台分', '这次押 1 分，但水果机里只有 0 分。点左边账单纸上的“补够 1 币”（或水果机投币口），再按启动。');
    }
    return mk('spin', 4, '[data-testid=spin]', '按启动', '按控制台右边红色“启动”键跑灯。灯停在哪一格，就按那一格的图案和倍率结算。');
  }
  return mk('next', 5, '', '接下来可以做什么', '水果可以交订单、在库存散卖；有材料去改装台升级；接待来客会带来订单。', true);
}

export function renderGuide(ctx: Ctx): string {
  const step = guideStep(ctx);
  if (step === null) return '';
  return `<div class="guide" data-testid="guide" data-guide-step="${esc(step.id)}" data-guide-target="${esc(step.target)}">
    <div class="guide-spot" data-guide-spot aria-hidden="true"></div>
    <div class="guide-card" data-guide-card role="dialog" aria-label="新手引导">
      <p class="guide-kicker">新手引导 · 第 ${step.step} / ${step.total} 步</p>
      <h2>${esc(step.title)}</h2>
      <p>${esc(step.body)}</p>
      ${step.final
        ? '<div class="guide-actions"><button type="button" data-action="guide-go" data-arg="orders">看订单</button><button type="button" data-action="guide-go" data-arg="inventory">去库存</button><button type="button" data-action="guide-go" data-arg="workshop">去改装</button><button type="button" class="primary" data-action="guide-done">开始经营</button></div>'
        : ''}
    </div>
    ${step.final ? '' : '<button type="button" class="guide-skip-fixed" data-action="guide-skip" aria-label="跳过新手引导">跳过引导</button>'}
  </div>`;
}
