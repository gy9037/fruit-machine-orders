import { creditBalance, tutorialProgress, tutorialSale, tutorialSpinDone, tutorialState } from '../domain';
import { isSystemPage } from './ctx';
import type { Ctx, PageId } from './ctx';
import { esc } from './format';

const KEY = 'fmo:v1:guide';

interface GuideState {
  skipped?: boolean;
  done?: boolean;
  /** 教程步骤只跟随当前会话；新档重置后旧标记不再生效。 */
  session?: string;
  /** 已到达的教程步骤下限（仅记录“已进过改装台”这类纯导航步骤）。 */
  reached?: number;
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

/** 步骤持久化：进入改装台即完成“0/3 进改装”的导航命令；只推进当前会话，不替玩家执行任何经营命令。 */
export function guideReached(sessionId: string): number {
  const state = read();
  return state.session === sessionId ? state.reached ?? 0 : 0;
}

export function noteGuidePage(ctx: Ctx): void {
  const s = ctx.state;
  if (!s || tutorialState(s) === null || ctx.ui.page !== 'workshop') return;
  const state = read();
  if (state.session !== s.sessionId) {
    write({ ...state, session: s.sessionId, reached: 1 });
    return;
  }
  if ((state.reached ?? 0) < 1) write({ ...state, reached: 1 });
}

export interface GuideStep {
  id: string;
  step: number;
  total: number;
  kicker: string;
  target: string;
  title: string;
  body: string;
  final?: boolean;
}

/** 目标按优先级排列（` || ` 分隔）：先指玩家正常操作用到的设备/实物，不可见或过小时由 syncGuide 回退到后面的等价控件。 */
export const GUIDE_FALLBACK = ' || ';
const MACHINE_HOTSPOT = `[data-testid=hs-machine]${GUIDE_FALLBACK}[data-testid=quick-machine]`;
const COIN_SLOT = `[data-testid=machine-coin-slot]${GUIDE_FALLBACK}[data-testid=credit-insert]`;
const WORKSHOP_NAV = '[data-testid=machine-workshop]';
const SHOP_BOXES = '[data-action="shop-view"][data-arg="boxes"]';
const backTarget = (page: PageId): string =>
  isSystemPage(page) ? '[data-action="nav"][data-arg="scene"]' : page === 'machine' ? '[data-testid=machine-back]' : '[data-testid=drawer-close]';

const mk = (id: string, step: number, target: string, title: string, body: string, kicker = `修理机器 · ${step}/3`, final = false): GuideStep => ({
  id,
  step,
  total: 3,
  kicker,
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
  if (tutorialState(s) === null) return null;
  if (tutorialSale(s) !== null) return null;
  const stored = state.session === s.sessionId ? state.reached ?? 0 : 0;
  const progress = Math.max(tutorialProgress(s), stored);
  const page = ctx.ui.page;

  // 0/3：进改装，先看清缺的是供电配件。
  if (progress < 1) {
    if (page === 'machine') return mk('open-workshop', 0, WORKSHOP_NAV, '先看看水果机缺什么', '点“改装”打开改装台。维修＝修好坏件，改装＝换更好的件。');
    if (page === 'workshop') return mk('open-workshop', 0, '.ws-confirm', '缺一个供电配件', '改装台写明缺供电配件。返回店铺，出门去杂货铺买配件箱。');
    if (page === 'scene') return mk('open-machine', 0, MACHINE_HOTSPOT, '先打开水果机', '点店里右边那台水果机，看看它缺什么。');
    return mk('open-machine', 0, backTarget(page), '先回水果机', '按提示回到水果机，继续修理机器。');
  }

  // 1/3：买 12 币配件箱并搜完，固定出供电配件。
  const box = s.boxes ?? null;
  if (progress < 2) {
    if (box !== null) {
      if (page === 'search') return mk('search-box', 1, '[data-testid=physical-box]', '在箱子里找供电配件', '箱子会逐件亮出来；整箱揭晓后供电配件自动入库，搜箱时订单计时暂停。');
      if (page === 'shop') return mk('search-box', 1, '[data-testid=shop-continue-search]', '继续搜箱', '配件箱已经买好。点“继续搜箱”，把供电配件找出来。');
      if (page === 'scene') return mk('search-box', 1, '[data-testid=repair-goal] button', '继续搜箱', '配件箱已买好。点顶部“前往当前操作”，到搜箱页继续，整箱揭晓后供电配件入库。');
      return mk('search-box', 1, '[data-action="nav"][data-arg="search"]', '先把配件箱搜完', '配件箱已买好。到搜箱页继续，整箱揭晓后供电配件入库。');
    }
    if (page === 'shop') {
      return ctx.ui.shopView === 'boxes'
        ? mk('buy-box', 1, '[data-testid=repair-box]', '买下 12 币配件箱', '水果机缺供电配件。点这个按钮花 12 币买配件箱；箱子固定开出一件供电配件，只此一次。')
        : mk('go-boxes', 1, SHOP_BOXES, '去淘货', '点“淘货”，买 12 币配件箱。');
    }
    if (page === 'scene') return mk('go-shop', 1, '[data-testid=quick-door]', '出门去杂货铺', '点“出门”→街口杂货铺→淘货，买 12 币配件箱。');
    if (page === 'workshop') return mk('go-shop', 1, '[data-testid=repair-go-shop]', '去杂货铺买配件箱', '供电配件在杂货铺的 12 币配件箱里。点这里去淘货。');
    return mk('go-shop', 1, backTarget(page), '先回店铺', '回店铺后再出门去杂货铺买配件箱。');
  }

  // 2/3：回改装台装上刚入库的供电配件。
  if (progress < 3) {
    const custody = tutorialState(s)?.parts.power.holding.status === 'custody';
    const partTarget = custody ? '[data-testid=repair-reclaim-power]' : '[data-testid=repair-part-power]';
    if (page === 'workshop') return mk('repair-part', 2, partTarget, custody ? '按原实收取回供电配件' : '用供电配件修好水果机', custody ? '供电配件在杂货铺保管。点“原物取回”扣回本次实收，取回同一件再修理。' : '点“免费修理供电（消耗原件）”。修理是修好坏件；改装是换更好的件。');
    if (page === 'machine') return mk('go-workshop', 2, WORKSHOP_NAV, custody ? '去改装台取回供电配件' : '去改装台装上配件', custody ? '供电配件在杂货铺保管。到改装台按原实收取回后再修。' : '供电配件已入库。点“改装”→修理机器，用这件配件修好。');
    if (page === 'scene') return mk('go-workshop', 2, '[data-testid=hs-workshop]', custody ? '去改装台取回供电配件' : '去改装台装上配件', custody ? '点改装工作台，按原实收取回供电配件后再修。' : '点改装工作台，用刚入库的供电配件修好水果机。');
    if (page === 'search') return mk('go-workshop', 2, '[data-action="nav"][data-arg="workshop"]', '去改装台装上配件', '供电配件已入库。点“去改装”，用这件配件修好水果机。');
    if (page === 'shop') return mk('go-workshop', 2, '[data-action="nav"][data-arg="scene"]', '先回店铺', custody ? '回店里去改装台取回供电配件。' : '回店里去改装台，用供电配件修好水果机。');
    return mk('go-workshop', 2, backTarget(page), '先回店铺', '回店铺后去改装台装上供电配件。');
  }

  // 3/3：真实投币、押苹果 1 分、启动；教学首抽固定苹果 20。
  if (!tutorialSpinDone(s)) {
    if (page !== 'machine') {
      const target = page === 'scene' ? MACHINE_HOTSPOT : page === 'shop' || page === 'search' || page === 'workshop' ? '[data-action="nav"][data-arg="scene"]' : backTarget(page);
      return mk('go-machine', 3, target, page === 'scene' ? '去水果机试机' : '先回水果机', '供电配件已装好。到水果机投 1 币，押苹果 1 分，按启动。');
    }
    if (s.machine.pendingSpin !== null || ctx.ui.spin !== null) {
      return mk('wait-spin', 3, '[data-testid=spin]', '等灯停', '灯还在转，等它停下来。教学首抽固定苹果 20，结果会写进账本。');
    }
    const insert = s.firstRepair.mode === 'required' ? s.firstRepair.teachingInsert : null;
    const bet = s.machine.bets.apple ?? 0;
    const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
    if (insert === null) {
      return mk('insert', 3, COIN_SLOT, '投入 1 币', '点水果机正面右侧、“启动”键右上方的金属投币口，确认投 1 币；以后开局补币也用它。这枚币可退。');
    }
    if (units !== 1 || bet !== 1) {
      return mk('bet', 3, `[data-action="bet-inc"][data-arg="apple"]${GUIDE_FALLBACK}[data-action="bet-set"][data-arg="apple"]`, '只押苹果 1 分', '在苹果押分模块按一下圆形苹果键（+1），只押苹果 1 分。押分只扣机台分，不动机台外的钱。');
    }
    const credit = creditBalance(s, ctx.config);
    if (credit !== null && credit.whole < 1) {
      return mk('fill-credit', 3, `[data-testid=credit-fill]${GUIDE_FALLBACK}${COIN_SLOT}`, '先投 1 币补够机台分', '这局押 1 分，但水果机里可押 0 分。点投币口（或账单纸上的“补够 1 币”），再按启动。');
    }
    return mk('spin', 3, '[data-testid=spin]', '按启动', '按控制台右边红色“启动”键跑灯。教学首抽固定苹果 20；教学结束后恢复正常随机。');
  }

  // 4/4：第一笔生意——库存散卖 20 个苹果。
  if (page === 'inventory') {
    if (ctx.ui.invTab === 'fruits' && ctx.ui.invSelected === 'apple') {
      return mk('sell-apples', 4, '[data-action="sell-fruit"][data-arg="apple"]', '散卖 20 个苹果', '出售数量已按教程填 20。点“散卖水果”，在确认层确认，钱包即刻到账。', '第一笔生意 · 4/4');
    }
    return mk('pick-apples', 4, '[data-testid=inv-fruit-apple]', '选中苹果', '点苹果那一格，出售数量会自动填 20。', '第一笔生意 · 4/4');
  }
  if (page === 'scene') return mk('go-inventory', 4, '[data-testid=hs-warehouse]', '去库存卖苹果', '点仓库进库存，选中苹果，散卖 20 个，完成第一笔生意。', '第一笔生意 · 4/4');
  const inventoryTarget = page === 'shop' || page === 'search' || page === 'workshop' ? '[data-action="nav"][data-arg="scene"]' : '[data-action="nav"][data-arg="inventory"]';
  return mk('go-inventory', 4, inventoryTarget, '去库存卖苹果', '到库存页选中苹果，散卖 20 个，完成第一笔生意。', '第一笔生意 · 4/4');
}

export function renderGuide(ctx: Ctx): string {
  const step = guideStep(ctx);
  if (step === null) return '';
  return `<div class="guide" data-testid="guide" data-guide-step="${esc(step.id)}" data-guide-target="${esc(step.target)}">
    <div class="guide-spot" data-guide-spot aria-hidden="true"></div>
    <div class="guide-card" data-guide-card role="dialog" aria-label="新手引导">
      <p class="guide-kicker">${esc(step.kicker)}</p>
      <h2>${esc(step.title)}</h2>
      <p>${esc(step.body)}</p>
      ${step.final
        ? '<div class="guide-actions"><button type="button" data-action="guide-go" data-arg="orders">看订单</button><button type="button" data-action="guide-go" data-arg="workshop">去改装</button><button type="button" class="primary" data-action="guide-done">开始经营</button></div>'
        : ''}
    </div>
    <button type="button" class="guide-skip-fixed" data-action="guide-skip" aria-label="跳过新手引导">跳过引导</button>
  </div>`;
}
