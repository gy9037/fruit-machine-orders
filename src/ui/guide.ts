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
  /** 本轮会话已进过改装台并看过缺件说明；离开后才推进到 1/3。 */
  seenWorkshop?: boolean;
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

/** 进入改装台只记录“已看过 0/3”，不产生命令、不发资源；离开改装台后才推进到 1/3。 */
export function noteGuidePage(ctx: Ctx): void {
  const s = ctx.state;
  if (!s || tutorialState(s) === null) return;
  const state = read();
  if (ctx.ui.page === 'workshop') {
    // 先停在 0/3 说明缺件与箱子机制，玩家看完再按真实“返回店铺”出门。
    if (state.session !== s.sessionId) write({ ...state, session: s.sessionId, seenWorkshop: true, reached: 0 });
    else if (state.seenWorkshop !== true) write({ ...state, seenWorkshop: true });
    return;
  }
  if (state.session === s.sessionId && state.seenWorkshop === true && (state.reached ?? 0) < 1) {
    write({ ...state, reached: 1 });
  }
}

export interface GuideStep {
  id: string;
  step: number;
  total: number;
  kicker: string;
  target: string;
  title: string;
  body: string;
}

/** 目标按优先级排列（` || ` 分隔）：先指玩家正常操作用到的设备/实物，不可见或过小时由 syncGuide 回退到后面的等价控件。 */
export const GUIDE_FALLBACK = ' || ';
const MACHINE_HOTSPOT = `[data-testid=hs-machine]${GUIDE_FALLBACK}[data-testid=quick-machine]`;
const COIN_SLOT = `[data-testid=machine-coin-slot]${GUIDE_FALLBACK}[data-testid=credit-insert]`;
const WORKSHOP_NAV = '[data-testid=machine-workshop]';
const WORKSHOP_BACK = '.ws-nav-back';
const SHOP_ENTRY = '[data-testid=shop-browse]';
const INVENTORY_NAV = `[data-testid=machine-inventory]${GUIDE_FALLBACK}[data-testid=quick-inventory]${GUIDE_FALLBACK}[data-testid=hs-warehouse]`;
/** R32：插画主场景的画外栏只留四个入口，出门走画面里的门（hs-door），旧快捷按钮只在灰盒里存在。 */
const DOOR_HOTSPOT = `[data-testid=hs-door]${GUIDE_FALLBACK}[data-testid=quick-door]`;
const TO_SCENE = '[data-action="nav"][data-arg="scene"]';
const backTarget = (page: PageId): string =>
  isSystemPage(page) ? TO_SCENE : page === 'machine' ? '[data-testid=machine-back]' : page === 'shop' || page === 'search' || page === 'workshop' ? TO_SCENE : '[data-testid=drawer-close]';

const mk = (id: string, step: number, target: string, title: string, body: string, kicker = `修理机器 · ${step}/3`): GuideStep => ({
  id,
  step,
  total: 3,
  kicker,
  target,
  title,
  body,
});

/** 只读领域状态，给出“现在该点哪个真实控件”的下一步；不写存档、不替玩家执行命令。 */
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

  // 0/3：点机器页真实“改装”按钮；进改装台后先讲清缺件与箱子机制，再由真实“返回店铺”离开。
  if (progress < 1) {
    if (page === 'machine') return mk('open-workshop', 0, WORKSHOP_NAV, '先看看水果机缺什么', '点下方金属牌上的“改装”，打开改装台。维修＝修好坏件，改装＝换更好的件。');
    if (page === 'workshop') return mk('open-workshop', 0, WORKSHOP_BACK, '缺一件供电配件', '机器缺一件供电配件。配件要从杂货铺买箱子获得：箱子在购买时定下件数、品质和分类，内容随机，不预告具体物品，整箱揭晓后自动入库。看明白后按“返回店铺”出门。');
    if (page === 'scene') return mk('open-machine', 0, MACHINE_HOTSPOT, '先打开水果机', '点店里右边那台水果机，看看它缺什么。');
    return mk('open-machine', 0, backTarget(page), '先回水果机', '按提示回到水果机，继续修理机器。');
  }

  // 1/3：真实“返回店铺”→“出门”→“杂货铺”→“淘货”→“购买”买箱，再由“继续搜箱”进入搜箱。
  const box = s.boxes ?? null;
  if (progress < 2) {
    if (box !== null) {
      if (page === 'search') return mk('search-box', 1, '[data-testid=physical-box]', '在箱子里找供电配件', '箱子会逐件亮出来；整箱揭晓后供电配件自动入库，搜箱时订单计时暂停。');
      if (page === 'shop') return mk('search-box', 1, '[data-testid=shop-continue-search]', '继续搜箱', '配件箱已经买好。点“继续搜箱”，逐件揭晓；整箱入库后供电配件自动进库存。');
      if (page === 'scene') return mk('search-box', 1, '[data-testid=quick-inventory]', '去库存查看搜箱', '配件箱已买好。点“库存”，再点任务条上的“查看搜箱”。');
      if (page === 'inventory') return mk('search-box', 1, '[data-testid=inventory-search]', '继续搜箱', '点任务条上的“查看搜箱”，把供电配件找出来。');
      if (page === 'machine') return mk('search-box', 1, INVENTORY_NAV, '去库存查看搜箱', '配件箱已买好。点“库存”，再点“查看搜箱”。');
      return mk('search-box', 1, backTarget(page), '先把配件箱搜完', '回店铺或库存，打开搜箱页继续。');
    }
    if (page === 'workshop') return mk('go-shop', 1, WORKSHOP_BACK, '先返回店铺', '供电配件在杂货铺的配件箱里。普通箱子购买时定件数、品质与分类，内容随机，不预告具体物品。先按“返回店铺”，再出门。');
    if (page === 'machine') return mk('go-shop', 1, '[data-testid=machine-back]', '先返回店铺', '点左上“← 返回店铺”，再出门去杂货铺。');
    if (page === 'scene') return mk('go-shop', 1, DOOR_HOTSPOT, '出门去杂货铺', '点画面左侧的大门，在门口选“街口杂货铺”。');
    if (page === 'shop') {
      return ctx.ui.shopView === 'boxes'
        ? mk('buy-box', 1, '[data-testid=repair-box]', '买下 12 币配件箱', '机器缺一件供电配件，配件在杂货铺的箱子里。教学配件箱只保底这次修理要用的供电配件；普通旧货箱购买时一次定件数、品质与分类，内容随机，不预告具体物品，整箱揭晓后自动入库。点“购买”买下，再用下一步“继续搜箱”逐件揭晓。')
        : mk('go-boxes', 1, SHOP_ENTRY, '去淘货', '点“淘货”，买 12 币配件箱。');
    }
    return mk('go-shop', 1, backTarget(page), '先回店铺', '回店铺后再出门去杂货铺买配件箱。');
  }

  // 2/3：回改装台，点“修理机器”页里真实的修理/取回控件。
  if (progress < 3) {
    const custody = tutorialState(s)?.parts.power.holding.status === 'custody';
    const partTarget = custody ? '[data-testid=repair-reclaim-power]' : '[data-testid=repair-part-power]';
    if (page === 'workshop') return mk('repair-part', 2, partTarget, custody ? '按原实收取回供电配件' : '用供电配件修好水果机', custody ? '供电配件在杂货铺保管。点“原物取回”扣回本次实收，取回同一件再修理。' : '点“修理供电（消耗原件）”。修理是修好坏件；改装是换更好的件。');
    if (page === 'machine') return mk('go-workshop', 2, WORKSHOP_NAV, custody ? '去改装台取回供电配件' : '去改装台装上配件', custody ? '供电配件在杂货铺保管。点“改装”→“修理机器”，按原实收取回后再修。' : '供电配件已入库。点“改装”→“修理机器”，用这件配件修好。');
    if (page === 'scene') return mk('go-workshop', 2, '[data-testid=hs-workshop]', custody ? '去改装台取回供电配件' : '去改装台装上配件', custody ? '点改装工作台，按原实收取回供电配件后再修。' : '点改装工作台，用刚入库的供电配件修好水果机。');
    if (page === 'search') return mk('go-workshop', 2, '[data-action="nav"][data-arg="workshop"]', '去改装台装上配件', '供电配件已入库。点“去改装”，用这件配件修好水果机。');
    if (page === 'shop') return mk('go-workshop', 2, TO_SCENE, '先回店铺', custody ? '回店里去改装台取回供电配件。' : '回店里去改装台，用供电配件修好水果机。');
    return mk('go-workshop', 2, backTarget(page), '先回店铺', '回店铺后去改装台装上供电配件。');
  }

  // 3/3：高亮真实投币口、真实苹果押分卡、真实启动。
  if (!tutorialSpinDone(s)) {
    if (page !== 'machine') {
      const target = page === 'scene' ? MACHINE_HOTSPOT : page === 'workshop' ? WORKSHOP_BACK : page === 'shop' || page === 'search' ? TO_SCENE : backTarget(page);
      return mk('go-machine', 3, target, page === 'scene' ? '去水果机试机' : '先回水果机', '供电配件已装好。到水果机投 1 币，押苹果 1 分，按启动。');
    }
    if (s.machine.pendingSpin !== null || ctx.ui.spin !== null) {
      return mk('wait-spin', 3, '[data-testid=spin]', '等灯停', '灯还在转，等它停下来。教学首抽固定苹果 20，结果会写进账本。');
    }
    const insert = s.firstRepair.mode === 'required' ? s.firstRepair.teachingInsert : null;
    const bet = s.machine.bets.apple ?? 0;
    const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
    if (insert === null) {
      return mk('insert', 3, COIN_SLOT, '投入 1 币', '点水果机正面操作排最左侧的铜色长条投币口，再点“投入 1 币”；投好后点“完成”。以后开局补币也用它，这枚币可退。');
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

  // 4/4：高亮真实库存入口、苹果卡与“散卖水果”。
  if (page === 'inventory') {
    if (ctx.ui.invTab === 'fruits' && ctx.ui.invSelected === 'apple') {
      return mk('sell-apples', 4, '[data-action="sell-fruit"][data-arg="apple"]', '散卖 20 个苹果', '出售数量已按教程填 20。点“散卖水果”，在确认层确认，钱包即刻到账。', '第一笔生意 · 4/4');
    }
    return mk('pick-apples', 4, '[data-testid=inv-fruit-apple]', '选中苹果', '点苹果那一格，出售数量会自动填 20。', '第一笔生意 · 4/4');
  }
  if (page === 'scene') return mk('go-inventory', 4, '[data-testid=quick-inventory]', '去库存卖苹果', '点“库存”进入库存，选中苹果，散卖 20 个。', '第一笔生意 · 4/4');
  if (page === 'machine') return mk('go-inventory', 4, INVENTORY_NAV, '去库存卖苹果', '点下方“库存”，选中苹果，散卖 20 个。', '第一笔生意 · 4/4');
  return mk('go-inventory', 4, backTarget(page), '去库存卖苹果', '回店铺后到库存页选中苹果，散卖 20 个，完成第一笔生意。', '第一笔生意 · 4/4');
}

/** 引导层只渲染说明、聚光与右上跳过；除跳过外不输出任何 data-action，不替玩家执行命令。 */
export function renderGuide(ctx: Ctx): string {
  const step = guideStep(ctx);
  if (step === null) return '';
  return `<div class="guide" data-testid="guide" data-guide-step="${esc(step.id)}" data-guide-target="${esc(step.target)}">
    <div class="guide-spot" data-guide-spot aria-hidden="true"></div>
    <div class="guide-card" data-guide-card role="dialog" aria-label="新手引导">
      <p class="guide-kicker">${esc(step.kicker)}</p>
      <h2>${esc(step.title)}</h2>
      <p>${esc(step.body)}</p>
    </div>
    <button type="button" class="guide-skip-fixed" data-action="guide-skip" aria-label="跳过新手引导">跳过引导</button>
  </div>`;
}
