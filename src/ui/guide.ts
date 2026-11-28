import { sceneContourForTestId } from './scene-contours';
import { creditBalance, tutorialPhase, tutorialSale, tutorialSpinDone, tutorialState } from '../domain';
import { assetUrl } from './assets';
import { guideOutlineMeta, guideOutlineUrl } from './guide-art';
import type { GuideOutline } from './guide-art';
import { REPAIR_BAY } from './workshop-art';
import { isSystemPage } from './ctx';
import type { Ctx, PageId } from './ctx';
import { esc } from './format';

const KEY = 'fmo:v1:guide';

/** 只属于本浏览器的引导状态；绝不写经营命令、钱包、库存或领域进度。 */
interface GuideState {
  skipped?: boolean;
  done?: boolean;
  /** 教程步骤只跟随当前会话；新档重置后旧标记不再生效。 */
  session?: string;
  /** 玩家已经在引导里试过“启动”，知道机器还启动不了。 */
  machineStartTried?: boolean;
  /** 杂货铺老板介绍已推进的步数（0—3）；到 3 后才高亮“淘货”。 */
  shopIntro?: number;
  /** 第一次投币弹窗已经真正投入过 1 币。 */
  coinIntroSeen?: boolean;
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

/** 会话作用域：换档后旧档的“试过启动/老板介绍进度”不沿用。 */
function readFor(sessionId: string): GuideState {
  const raw = read();
  if (raw.session === sessionId) return raw;
  const scoped: GuideState = { session: sessionId, machineStartTried: false, shopIntro: 0, coinIntroSeen: false };
  if (raw.skipped === true) scoped.skipped = true;
  if (raw.done === true) scoped.done = true;
  return scoped;
}

function writeFor(sessionId: string, patch: Partial<GuideState>): void {
  write({ ...readFor(sessionId), ...patch, session: sessionId });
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

export interface GuideUi {
  machineStartTried: boolean;
  shopIntro: number;
  coinIntroSeen: boolean;
}

/** 只读当前会话的 UI 引导状态；视图用它决定弹窗内的静态说明是否还该出现。 */
export function guideUiState(sessionId: string): GuideUi {
  const s = readFor(sessionId);
  return { machineStartTried: s.machineStartTried === true, shopIntro: s.shopIntro ?? 0, coinIntroSeen: s.coinIntroSeen === true };
}

/** 老板介绍逐项推进；只写 localStorage，返回后仍停在同一项。 */
export function advanceGuideIntro(sessionId: string): void {
  const s = readFor(sessionId);
  writeFor(sessionId, { shopIntro: Math.min(3, (s.shopIntro ?? 0) + 1) });
}

/** 玩家在引导层点了“启动”命中区：记录已试过，不提交 StartSpin。 */
export function markMachineStartTried(sessionId: string): void {
  writeFor(sessionId, { machineStartTried: true });
}

/** 玩家真正投入过第一枚教学币；投币弹窗内的静态引导随后收起。 */
export function markCoinIntroSeen(sessionId: string): void {
  writeFor(sessionId, { coinIntroSeen: true });
}

export interface GuideStep {
  id: string;
  step: number;
  total: number;
  kicker: string;
  target: string;
  title: string;
  body: string;
  /** 卡片必须避让的真实读数/动作区（每步只列当前页关键项，避免卡片压住下一个按钮或数量）。 */
  keepClear?: string;
  /** 目标在 DOM 里找不到时给玩家的真实原因，不伪造“已完成”。 */
  missing?: string;
  /** 老板等说话人；卡片显示现有资产头像，缺图时退回名字。 */
  speaker?: string;
  /** 聚光效果按目标类型取光，不再所有目标共用同一方框。 */
  kind?: 'machine' | 'door' | 'workshop' | 'coin' | 'box' | 'shop';
  /** R25 设计轮廓光；按 1586×992 舞台注册，缺图时回退 CSS 细金线。 */
  outline?: GuideOutline;
  /** 多步介绍（老板三问）才显示“继续”；推进只写本地引导状态。 */
  next?: boolean;
  /** 引导层透明命中动作：目前只用于“试着启动”，不执行领域命令。 */
  hit?: 'guide-try-start';
  /** 点击前不显示禁用原因，保留“先试试看”的发现感（试启动步骤）。 */
  muteReason?: boolean;
}

/** 目标按优先级排列（` || ` 分隔）：先指玩家正常操作用到的设备/实物，不可见或过小时由 syncGuide 回退到后面的等价控件。 */
export const GUIDE_FALLBACK = ' || ';

/**
 * 真实目标清单：只登记页面上已经存在的热点/按钮/箱卡，不造临时按钮。
 * 维修入口、供电行、搜箱完成后的“去改装台装供电”都复用玩家真实会点的控件。
 */
export const GUIDE_TARGETS = {
  machine: `[data-testid=hs-machine]${GUIDE_FALLBACK}[data-testid=quick-machine]`,
  door: `[data-testid=hs-door]${GUIDE_FALLBACK}[data-testid=quick-door]`,
  phone: `[data-testid=scene-order-note]${GUIDE_FALLBACK}[data-testid=quick-orders]`,
  /** #147：改装只从店铺场景里的真实工作台（常显“机台改装”牌）进，不再指机台页的一次性浮动入口。 */
  repair: `[data-testid=hs-workshop]${GUIDE_FALLBACK}[data-testid=quick-workshop]`,
  search: `[data-testid=physical-box] .box-item.searching${GUIDE_FALLBACK}[data-testid=box-board] .box-item${GUIDE_FALLBACK}[data-testid=shop-continue-search]${GUIDE_FALLBACK}[data-testid=inventory-search]${GUIDE_FALLBACK}[data-testid=box-board]${GUIDE_FALLBACK}[data-testid=physical-box]`,
  box: `[data-testid=repair-box]${GUIDE_FALLBACK}[data-action="buy-box"]`,
  /** 搜箱完成页的总结按钮；缺按钮时回退到画外“机台”入口，仍是一条真实可走的路。 */
  searchDone: `[data-testid=search-go-workshop]${GUIDE_FALLBACK}[data-testid=search-nav-machine]${GUIDE_FALLBACK}[data-testid=quick-machine]`,
  /** 供电配件在杂货铺保管时的取回键（修理页真实控件）。 */
  powerReclaim: `[data-testid=repair-reclaim-power]${GUIDE_FALLBACK}[data-testid=repair-row-power]`,
  /** 改装页左上“返回店铺”（真实、常驻）。 */
  workshopToScene: `[data-testid=drawer-close]${GUIDE_FALLBACK}.ws-nav-back${GUIDE_FALLBACK}[data-testid=global-back]`,
  /** 装好供电后改装页左上“返回水果机”，一步回机台。 */
  workshopToMachine: `[data-testid=workshop-to-machine]${GUIDE_FALLBACK}.ws-nav-back${GUIDE_FALLBACK}[data-testid=quick-machine]`,
  /** 杂货铺老板对话纸（现有 shop-boss-paper）。 */
  boss: `[data-testid=shop-home-rail]${GUIDE_FALLBACK}[data-testid=shop-owner]`,
} as const;

const MACHINE_HOTSPOT = GUIDE_TARGETS.machine;
const COIN_SLOT = `[data-testid=machine-coin-slot]${GUIDE_FALLBACK}[data-testid=credit-insert]`;
const SHOP_ENTRY = '[data-testid=shop-browse]';

/** R32：插画主场景的画外栏只留四个入口，出门走画面里的门（hs-door），旧快捷按钮只在灰盒里存在。 */
const DOOR_HOTSPOT = GUIDE_TARGETS.door;
const TO_SCENE = '[data-action="nav"][data-arg="scene"]';
const backTarget = (page: PageId): string =>
  isSystemPage(page) ? TO_SCENE : page === 'machine' ? '[data-testid=global-back]' : page === 'shop' || page === 'search' || page === 'workshop' ? TO_SCENE : '[data-testid=global-back]';

/** 杂货铺画外栏：首页有机台入口；淘货/收购页先回首页。 */
const shopToMachine = (shopView: Ctx['ui']['shopView']): string =>
  shopView === 'home' ? `[data-testid=shop-nav-machine]${GUIDE_FALLBACK}[data-testid=quick-machine]` : `[data-testid=back-shop-home]${GUIDE_FALLBACK}[data-testid=drawer-close]`;

const mk = (
  id: string,
  step: number,
  target: string,
  title: string,
  body: string,
  extra: Partial<Pick<GuideStep, 'keepClear' | 'missing' | 'speaker' | 'kind' | 'outline' | 'next' | 'hit' | 'kicker' | 'total' | 'muteReason'>> = {},
): GuideStep => ({
  id,
  step,
  total: extra.total ?? 4,
  kicker: extra.kicker ?? '修理机器',
  target,
  title,
  body,
  ...extra,
});

/** 场景页卡片要避开柜台对话、钱包与底栏；读数/按钮属于玩家正在看的真实信息。 */
const SCENE_KEEP = '.sc-dialogue, [data-testid=scene-wallet], [data-testid=scene-chrome-bottom]';
const MACHINE_KEEP = '.mc-top, [data-testid=credit-panel], [data-testid=mc-record], [data-testid=mc-result-luck], [data-testid=mc-count-erase], [data-testid=machine-start], .mc-deck .bets, [data-testid=repair-goal]';
const WORKSHOP_KEEP = '.ws-clip-tabs, .ws-cost, .ws-slot-controls, .ws-confirm-hold, .ws-confirm, .ws-slot-hit, .ws-repair-bay, .ws-part-card, .ws-chrome-bottom';
const SEARCH_KEEP = '.search-side-type, .search-side-reveal, .search-side-notes, .search-side-actions, [data-testid=search-status], [data-testid=search-size], [data-testid=search-chrome-top], [data-testid=search-chrome-bottom]';
const SHOP_KEEP = '.shop-rail, .shop-chrome-top, .shop-chrome-bottom, .shop-box-reason, .shop-tag';
/** 老板介绍三步要避让三个真实入口，不能把“淘货/周期收购/低价兜售”压住。 */
const SHOP_HOME_KEEP = `${SHOP_KEEP}, .shop-entry`;
const INV_KEEP = '[data-testid=inv-qty], .inv-detail, .inv-tabs';

/** 老板逐项介绍：每步指向对应真实入口，对白条同步一句，再让玩家自己点“淘货”。 */
export const SHOP_INTRO: ReadonlyArray<{ target: string; title: string; body: string; bossLine: string }> = [
  { target: '[data-testid=shop-browse]', title: '淘货：买旧货箱', body: '旧货箱买下时定好件数和分类，里面随机装材料、零件。你这次修理要用的供电配件，就在教学旧货箱里。', bossLine: '先看淘货：旧货箱里能翻出材料和零件。' },
  { target: '[data-testid=shop-buyback]', title: '周期收购：按清单卖回', body: '老板每轮有一张收购清单：清单上的旧货按报价卖回。修理要用的原件先留着，别急着卖。', bossLine: '周期收购：我每轮列一张清单，按清单卖给我。' },
  { target: '[data-testid=shop-lowprice]', title: '低价兜售：随时换钱', body: '仓库里不想要的旧货，可以按基础价 60% 随时卖给老板；不占收购额度，也不用等清单。', bossLine: '低价兜售：不想要的旧货，按基础价六成随时收。' },
];

/** 引导卡片落点：先保证不压目标、跳过、音乐和本步读数，再在零交叠候选里选离目标最近的。 */
export interface GuideRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GuidePlacement {
  left: number;
  top: number;
  clean: boolean;
}

const overlap = (a: GuideRect, b: GuideRect, pad = 0): number => {
  const w = Math.min(a.left + a.width, b.left + b.width + pad) - Math.max(a.left, b.left - pad);
  const h = Math.min(a.top + a.height, b.top + b.height + pad) - Math.max(a.top, b.top - pad);
  return w > 0 && h > 0 ? w * h : 0;
};

const edgeDistance = (a: GuideRect, b: GuideRect): number => {
  const dx = Math.max(0, Math.max(a.left - (b.left + b.width), b.left - (a.left + a.width)));
  const dy = Math.max(0, Math.max(a.top - (b.top + b.height), b.top - (a.top + a.height)));
  return Math.hypot(dx, dy);
};

export function placeGuideCard(args: {
  cardW: number;
  cardH: number;
  safe: GuideRect;
  target: GuideRect | null;
  blockers: readonly GuideRect[];
  gap?: number;
}): GuidePlacement {
  const { cardW, cardH, safe, target, blockers } = args;
  const gap = args.gap ?? 12;
  const clampX = (x: number): number => Math.min(Math.max(safe.left, x), Math.max(safe.left, safe.left + safe.width - cardW));
  const clampY = (y: number): number => Math.min(Math.max(safe.top, y), Math.max(safe.top, safe.top + safe.height - cardH));
  const anchorX = target === null ? safe.left + (safe.width - cardW) / 2 : clampX(target.left + target.width / 2 - cardW / 2);
  const anchorY = target === null ? safe.top + (safe.height - cardH) / 2 : clampY(target.top + target.height / 2 - cardH / 2);
  const raw: Array<[number, number]> = target === null
    ? [[anchorX, anchorY]]
    : [
      [target.left - cardW - gap, target.top],
      [target.left + target.width + gap, target.top],
      [target.left, target.top - cardH - gap],
      [target.left, target.top + target.height + gap],
      [anchorX, anchorY],
      [safe.left, safe.top],
      [safe.left + safe.width - cardW, safe.top],
      [safe.left, safe.top + safe.height - cardH],
      [safe.left + safe.width - cardW, safe.top + safe.height - cardH],
    ];
  const seen = new Set<string>();
  const candidates: Array<{ left: number; top: number }> = [];
  for (const [x, y] of raw) {
    const left = Math.round(clampX(x));
    const top = Math.round(clampY(y));
    const key = `${left}:${top}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ left, top });
  }
  const scored = candidates.map((c, index) => {
    const box: GuideRect = { ...c, width: cardW, height: cardH };
    const targetHit = target === null ? 0 : overlap(box, target, 8);
    const blocked = blockers.reduce((sum, b) => sum + overlap(box, b, 6), 0);
    const clean = targetHit === 0 && blocked === 0;
    const dist = target === null ? 0 : edgeDistance(box, target);
    // 候选顺序即偏好：左侧 → 右侧 → 上方 → 下方 → 居中 → 四角；只有明显更近才改选后面的方向。
    return { ...c, clean, score: (clean ? 0 : 1e7) + targetHit * 10 + blocked * 10 + dist + index * 24 };
  });
  scored.sort((a, b) => a.score - b.score);
  const best = scored[0]!;
  return { left: best.left, top: best.top, clean: best.clean };
}

/**
 * #184：顶部「返回店铺」在画外栏，不在机台舞台安全区里。
 * 卡片贴在按钮下沿（默认空隙 8px，最短距离不超过 16），宽度收到右侧真实热点之前，不盖住按钮。
 */
export function fitGuideCardBeside(args: {
  cardW: number;
  cardH: number;
  viewport: { width: number; height: number };
  target: GuideRect;
  blockers: readonly GuideRect[];
  gap?: number;
  margin?: number;
  minCardW?: number;
}): { left: number; top: number; width: number; height: number; distance: number; ok: boolean } {
  const gap = args.gap ?? 8;
  const margin = args.margin ?? 8;
  const minCardW = args.minCardW ?? 180;
  const { target, blockers, viewport, cardH } = args;
  const top = target.top + target.height + gap;
  const maxRight = viewport.width - margin;
  let left = Math.max(margin, target.left);
  if (left > maxRight - minCardW) left = Math.max(margin, maxRight - minCardW);
  const bandBottom = top + cardH;
  let limit = maxRight;
  let blockedOnLeft = false;
  for (const blocker of blockers) {
    if (blocker.width <= 0 || blocker.height <= 0) continue;
    const vertical = Math.min(bandBottom, blocker.top + blocker.height) - Math.max(top, blocker.top);
    if (vertical <= 0) continue;
    if (blocker.left >= left + 1) limit = Math.min(limit, blocker.left - gap);
    else if (blocker.left + blocker.width > left + 1) blockedOnLeft = true;
  }
  const width = Math.min(args.cardW, Math.max(0, limit - left));
  const box: GuideRect = { left, top, width, height: cardH };
  const distance = edgeDistance(box, target);
  const overlapsTarget = overlap(box, target) > 0;
  const inside = top >= 0 && left >= margin - 0.5 && left + width <= viewport.width - margin + 0.5 && top + cardH <= viewport.height - margin + 0.5;
  const ok = !blockedOnLeft && !overlapsTarget && width + 0.5 >= minCardW && distance <= 16 && inside;
  return { left, top, width, height: cardH, distance, ok };
}

/** 禁用按钮的真实原因：先读 title/aria-describedby，再读同一张卡里的原因行；读不到才用中性提示。 */
export function guideDisabledReason(el: HTMLElement): string {
  const clean = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const direct = clean(el.getAttribute('title'));
  if (direct !== '') return direct.slice(0, 140);
  const described = clean(el.getAttribute('aria-describedby'));
  if (described !== '') {
    const doc = el.ownerDocument;
    const text = described.split(/\s+/).map((id) => clean(doc.getElementById(id)?.textContent)).filter((t) => t !== '').join(' ');
    if (text !== '') return text.slice(0, 140);
  }
  const holder = el.closest('[data-testid=shop-first-repair], [data-testid=shop-tutorial-box], .card, section, article, li, form');
  const note = holder?.querySelector<HTMLElement>('.reason, .shop-tutorial-reason, .shop-box-reason, [role=status], .mc-deck-status');
  const reason = clean(note?.textContent);
  if (reason !== '') return reason.slice(0, 140);
  return '这个按钮现在不可用，原因见页面提示。';
}

/** 目标元素当前状态：ok / missing / disabled（disabled 用于把真实原因告诉玩家）。 */
export function guideTargetState(el: Element | null): 'ok' | 'missing' | 'disabled' {
  if (el === null) return 'missing';
  const button = el as HTMLButtonElement;
  if (button.disabled === true || el.getAttribute('aria-disabled') === 'true' || (el as HTMLInputElement).readOnly === true) return 'disabled';
  return 'ok';
}

/**
 * #147：首修原件在改装台走真实安装路径：待装零件选中 → 点机芯修理位 → 主按钮“确认安装”。
 * 每一步都指玩家以后修/改装同样会点的控件。
 */
function workshopRepairStep(ctx: Ctx, role: 'drive' | 'power', step: number, kicker: string, name: string): GuideStep {
  const extra = { kicker, kind: 'workshop' as const, outline: 'button' as const, keepClear: WORKSHOP_KEEP };
  if (ctx.ui.workshopTab !== 'parts') {
    return mk(`${role}-open-parts`, step, '#ws-tab-parts', '打开“待装零件”', `修机器和换零件用同一张夹板。点上方“待装零件”，找到${name}。`, {
      ...extra, missing: '夹板没有“待装零件”页签；按 Esc 回店铺再进机台改装。',
    });
  }
  const tut = ctx.state === null ? null : tutorialState(ctx.state);
  const itemId = tut?.parts[role].origin?.itemId;
  if (itemId === undefined || ctx.ui.selectedComponent !== itemId) {
    return mk(`${role}-pick`, step, `[data-testid=ws-repair-cand-${role}]`, `选中${name}`, `在“待装零件”里点${name}。它是修理件，装进机芯，不占三个增强槽。`, {
      kicker, kind: 'workshop', keepClear: WORKSHOP_KEEP, missing: `待装零件里没有${name}；确认它已在仓库。`,
    });
  }
  if (ctx.ui.selectedSlot !== REPAIR_BAY) {
    return mk(`${role}-bay`, step, '[data-testid=ws-repair-bay]', '点机芯修理位', '点机柜顶部虚线框的“机芯修理位”，选好安装位置。', {
      ...extra, outline: 'workshop', missing: '机柜上没有机芯修理位；先在待装零件里选中修理件。',
    });
  }
  return mk(`${role}-confirm`, step, '[data-testid=ws-confirm]', '确认安装', `按夹板下方“确认安装”，在弹出的确认里再点一次。装好后${role === 'drive' ? '机器会亮起调校灯' : '水果机就修好了'}。`, {
    ...extra, outline: 'button', missing: '夹板没有“确认安装”；先选中修理件和机芯修理位。',
  });
}

/**
 * 只读领域状态，按 `tutorialPhase` 给出“现在该点哪个真实控件”的下一步。
 * 不写存档、不替玩家执行命令；多步介绍只推进本地 UI 引导状态。
 */
export function guideStep(ctx: Ctx): GuideStep | null {
  const s = ctx.state;
  if (!s || ctx.block || ctx.ui.dialog !== null) return null;
  const state = read();
  if (state.skipped === true || state.done === true) return null;
  if (tutorialState(s) === null) return null;
  if (tutorialSale(s) !== null) {
    if (isSystemPage(ctx.ui.page) || ctx.ui.page === 'visit' || ctx.ui.page === 'orders') return null;
    if (ctx.ui.page !== 'scene') return mk('finish-return', 4, ctx.ui.page === 'inventory' ? '[data-testid=global-back]' : backTarget(ctx.ui.page), '第一笔生意完成了！', '机器修好了，也赚到了第一笔钱。点“返回店铺”，回去看看自己的小店吧。', { kicker: '新手引导 · 完成', outline: 'button' });
    return mk('finish-welcome', 4, '', '小店可以开张了', '接下来，可以开机出果、去淘货找零件，也可以接待街坊。按自己的节奏经营吧。', { kicker: '新手引导 · 完成', next: true, keepClear: SCENE_KEEP });
  }
  const phase = tutorialPhase(s);
  if (phase === null || phase === 'done') return null;
  const page = ctx.ui.page;
  // 引导只在有真实目标的流程页出现。系统页、来访/手机不打断玩家；库存只在出售步骤出现。
  if (isSystemPage(page) || page === 'visit' || page === 'orders') return null;
  if (page === 'inventory' && phase !== 'sell') return null;
  const ui = readFor(s.sessionId);

  if (phase === 'install-drive') {
    const kicker = '修理机器 · 运转';
    if (page === 'machine') {
      if (!ui.machineStartTried) {
        return mk('machine-start-try', 1, '[data-testid=spin]', '启动一下试试', '按红色启动键，看看这台旧机器能不能开起来。', {
          kicker, kind: 'machine', outline: 'start', keepClear: MACHINE_KEEP, hit: 'guide-try-start', muteReason: true,
          missing: '机台没有启动键；先回到水果机操作页。',
        });
      }
      return mk('machine-needs-open', 1, '[data-testid=global-back]', '还有些问题，需要再拆开看看', '点左上“返回店铺”，到店里右边亮起轮廓光的工作台，把机器拆开看看。', {
        kicker, outline: 'button',
        missing: '水果机页没有“返回店铺”；按 Esc 回店铺。',
      });
    }
    if (page === 'workshop') return workshopRepairStep(ctx, 'drive', 1, kicker, '教学旧马达');
    if (page === 'scene') {
      if (ui.machineStartTried) {
        return mk('open-workshop', 1, GUIDE_TARGETS.repair, '去“机台改装”拆开看看', '点店里右边亮起轮廓光的工作台。以后修机器、换零件都从这里进。', {
          kicker, kind: 'workshop', outline: 'workbench', keepClear: SCENE_KEEP,
          missing: '画面里没有改装工作台；先回到店铺主场景。',
        });
      }
      return mk('open-machine', 1, MACHINE_HOTSPOT, '先打开水果机', '点店里右边那台水果机，看看它缺什么。', {
        kicker, kind: 'machine', outline: 'machine', keepClear: SCENE_KEEP,
        missing: '画面里没有水果机热点；先回到店铺主场景。',
      });
    }
    return mk('back-to-scene', 1, backTarget(page), '先回店铺', '回到店铺，再去“机台改装”工作台继续修理机器。', {
      kicker, missing: '找不到返回按钮；按 Esc 关闭当前页面后回店铺。',
    });
  }

  if (phase === 'buy-box') {
    if (page === 'workshop') {
      return mk('workshop-needs-power', 2, GUIDE_TARGETS.workshopToScene, '供电还缺一件', '旧马达装好了，但启动还得有供电。供电在杂货铺 12 币旧货箱里：点左上“返回店铺”，再出门去杂货铺。', {
        kicker: '修理机器 · 供电', kind: 'workshop', outline: 'button', keepClear: WORKSHOP_KEEP,
        missing: '改装台没有“返回店铺”；按 Esc 回店铺。',
      });
    }
    if (page === 'scene') {
      return mk('go-shop', 2, DOOR_HOTSPOT, '出门去杂货铺', '点画面左侧的大门，选“街口杂货铺”。老板会先介绍淘货、周期收购和低价兜售。', {
        kicker: '修理机器 · 供电', kind: 'door', outline: 'door', keepClear: SCENE_KEEP,
        missing: '画面里没有大门热点；先回到店铺主场景。',
      });
    }
    if (page === 'shop') {
      if (ctx.ui.shopView === 'home') {
        const introIndex = ui.shopIntro ?? 0;
        if (introIndex < 3) {
          const intro = SHOP_INTRO[Math.min(introIndex, 2)]!;
          return mk(`shop-intro-${introIndex + 1}`, 2, intro.target, intro.title, intro.body, {
            kicker: `老板介绍 · ${introIndex + 1}/3`, total: 3, speaker: '老板', kind: 'shop', next: true, keepClear: SHOP_HOME_KEEP,
            missing: '老板没有看到这个入口；先回到杂货铺首页。',
          });
        }
        return mk('go-boxes', 2, SHOP_ENTRY, '现在点“淘货”', '介绍完了。点“淘货”，买下 12 币旧货箱；箱卡上会写价格和件数。', {
          kicker: '修理机器 · 供电', kind: 'shop', keepClear: SHOP_HOME_KEEP,
          missing: '杂货铺首页没有“淘货”入口；按 Esc 回店铺重进。',
        });
      }
      if (ctx.ui.shopView === 'boxes') {
        return mk('buy-box', 2, '[data-testid=repair-box]', '购买旧货箱', '箱卡上写着 12 币、2 件；点箱卡上的“购买”。', {
          kicker: '修理机器 · 供电', kind: 'box', outline: 'box', keepClear: SHOP_KEEP,
          missing: '淘货页没有旧货箱卡；先确认进入的是“淘货”页。',
        });
      }
      return mk('go-boxes', 2, '[data-testid=back-shop-home]', '先回淘货页', '点左上返回杂货铺首页，再点“淘货”买旧货箱。', {
        kicker: '修理机器 · 供电', kind: 'shop', keepClear: SHOP_KEEP,
        missing: '没有返回杂货铺首页的按钮；按 Esc 回店铺重进。',
      });
    }
    if (page === 'machine') {
      return mk('go-shop', 2, '[data-testid=global-back]', '先回店铺', '点左上“返回店铺”，再出门去杂货铺买旧货箱。', {
        kicker: '修理机器 · 供电', kind: 'workshop', outline: 'button', keepClear: MACHINE_KEEP,
        missing: '水果机页没有“返回店铺”；按 Esc 回店铺。',
      });
    }
    return mk('go-shop', 2, backTarget(page), '先回店铺', '回店铺后出门去杂货铺买旧货箱。', {
      kicker: '修理机器 · 供电', missing: '找不到返回按钮；按 Esc 关闭当前页面。',
    });
  }

  if (phase === 'search') {
    if (page === 'search') {
      return mk('search-box', 2, GUIDE_TARGETS.search, '在箱子里找供电配件', '箱子会逐件亮出来；整箱揭晓后，供电配件和可分隔零件盒一起入库。搜箱时订单计时暂停。', {
        kicker: '修理机器 · 供电', kind: 'box', keepClear: SEARCH_KEEP,
        missing: '搜箱格盘还没渲染；先回杂货铺点“继续搜箱”。',
      });
    }
    if (page === 'shop') {
      if (ctx.ui.shopView === 'boxes') {
        return mk('continue-search', 2, '[data-testid=shop-continue-search]', '继续搜箱', '旧货箱已经买好。点“继续搜箱”，逐件揭晓；整箱入库后供电配件会自动进仓库。', {
          kicker: '修理机器 · 供电', kind: 'shop', keepClear: SHOP_KEEP,
          missing: '淘货页没有“继续搜箱”；先确认旧货箱已经买好。',
        });
      }
      return mk('go-boxes', 2, SHOP_ENTRY, '回“淘货”继续搜箱', '点“淘货”，再点“继续搜箱”。', {
        kicker: '修理机器 · 供电', kind: 'shop', keepClear: SHOP_KEEP,
        missing: '杂货铺首页没有“淘货”入口；按 Esc 回店铺重进。',
      });
    }
    if (page === 'scene') {
      return mk('go-search', 2, DOOR_HOTSPOT, '回杂货铺继续搜箱', '点大门，选“街口杂货铺”，再点“淘货”→“继续搜箱”。', {
        kicker: '修理机器 · 供电', kind: 'door', outline: 'door', keepClear: SCENE_KEEP,
        missing: '画面里没有大门热点；先回到店铺主场景。',
      });
    }
    if (page === 'machine') {
      return mk('go-search', 2, '[data-testid=global-back]', '先回店铺', '箱子还没搜完。点左上“返回店铺”，再出门去杂货铺继续搜箱。', {
        kicker: '修理机器 · 供电', kind: 'workshop', outline: 'button', keepClear: MACHINE_KEEP,
        missing: '水果机页没有“返回店铺”；按 Esc 回店铺。',
      });
    }
    if (page === 'workshop') {
      return mk('go-search', 2, '.ws-nav-back', '先回店铺', '箱子还没搜完。点左上“返回店铺”，再出门去杂货铺点“继续搜箱”。', {
        kicker: '修理机器 · 供电', kind: 'workshop', outline: 'button', keepClear: WORKSHOP_KEEP,
        missing: '改装台没有“返回店铺”；按 Esc 回店铺。',
      });
    }
    return mk('go-search', 2, backTarget(page), '先把旧货箱搜完', '回店铺或库存，打开搜箱页继续。', {
      kicker: '修理机器 · 供电', missing: '找不到返回按钮；按 Esc 关闭当前页面。',
    });
  }

  if (phase === 'install-power') {
    if (page === 'workshop') {
      const custody = tutorialState(s)?.parts.power.holding.status === 'custody';
      if (custody) {
        if (ctx.ui.workshopTab !== 'repair') {
          return mk('power-open-repair', 2, '#ws-tab-repair', '打开“修理机器”', '供电配件被卖到了杂货铺保管处。点上方“修理机器”，按原实收取回同一件。', {
            kicker: '修理机器 · 供电', kind: 'workshop', keepClear: WORKSHOP_KEEP,
            missing: '夹板没有“修理机器”页签；按 Esc 回店铺再进机台改装。',
          });
        }
        return mk('reclaim-power', 2, GUIDE_TARGETS.powerReclaim, '按原实收取回供电配件', '点“原物取回”扣回本次实收，取回同一件，再到“待装零件”装上。', {
          kicker: '修理机器 · 供电', kind: 'workshop', keepClear: WORKSHOP_KEEP,
          missing: '修理页没有“原物取回”；确认旧货箱已在杂货铺揭晓。',
        });
      }
      return workshopRepairStep(ctx, 'power', 2, '修理机器 · 供电', '供电配件');
    }
    if (page === 'search') {
      const tutorial = ctx.ui.lastBox?.boxTypeId === 'first-repair' && ctx.ui.lastBox.itemIds.length === 2;
      return mk('search-summary', 2, GUIDE_TARGETS.searchDone, tutorial ? '箱里两件：供电 + 可分隔零件盒' : '去装供电', tutorial
        ? '供电配件是这次修理要用的原件；可分隔零件盒是材料，入库后能留用、收购或低价卖。看明白后点“去装供电”，到机台改装把它装上。'
        : '供电配件已入库。点“去装供电”，到机台改装把它装上。', {
        kicker: '修理机器 · 供电', kind: 'box', outline: 'button', keepClear: SEARCH_KEEP,
        missing: '搜箱完成页没有“去装供电”；回淘货页点“继续搜箱”。',
      });
    }
    if (page === 'scene') {
      return mk('go-workshop', 2, GUIDE_TARGETS.repair, '去“机台改装”装供电', '点店里右边亮起轮廓光的工作台，在待装零件里把供电配件装进机芯修理位。', {
        kicker: '修理机器 · 供电', kind: 'workshop', outline: 'workbench', keepClear: SCENE_KEEP,
        missing: '画面里没有改装工作台热点；先回到店铺主场景。',
      });
    }
    if (page === 'machine') {
      return mk('go-workshop', 2, '[data-testid=global-back]', '先回店铺', '供电配件已入库。点左上“返回店铺”，再去“机台改装”工作台装上它。', {
        kicker: '修理机器 · 供电', kind: 'workshop', outline: 'button', keepClear: MACHINE_KEEP,
        missing: '水果机页没有“返回店铺”；按 Esc 回店铺。',
      });
    }
    if (page === 'shop') {
      return mk('go-workshop', 2, ctx.ui.shopView === 'home' ? '[data-testid=quick-scene]' : `[data-testid=back-shop-home]${GUIDE_FALLBACK}[data-testid=drawer-close]`, '回店铺去改装', ctx.ui.shopView === 'home'
        ? '点底部“店铺”回店里，再点“机台改装”工作台装上供电配件。'
        : '先回杂货铺首页，再点底部“店铺”，到“机台改装”工作台装供电。', {
        kicker: '修理机器 · 供电', kind: 'shop', keepClear: SHOP_KEEP,
        missing: '杂货铺没有回店铺的入口；按 Esc 回店铺。',
      });
    }
    return mk('go-workshop', 2, backTarget(page), '先回店铺', '回店铺后去“机台改装”工作台装上供电配件。', {
      kicker: '修理机器 · 供电', missing: '找不到返回按钮；按 Esc 关闭当前页面。',
    });
  }

  if (phase === 'spin') {
    if (page === 'workshop') {
      return mk('workshop-to-machine', 3, GUIDE_TARGETS.workshopToMachine, '装上供电了，回水果机试机', '你刚买旧货箱、搜出供电、装上，机器现在能启动了。点左上“返回水果机”，投 1 币、押苹果 1 分、按启动。', {
        kicker: '投币试机', kind: 'workshop', keepClear: WORKSHOP_KEEP,
        missing: '改装台没有“返回水果机”；按 Esc 回店铺再进机台。',
      });
    }
    if (page !== 'machine') {
      const target = page === 'scene' ? MACHINE_HOTSPOT : page === 'search' ? '[data-testid=quick-machine]' : page === 'shop' ? shopToMachine(ctx.ui.shopView) : backTarget(page);
      const extra: Parameters<typeof mk>[5] = { kicker: '投币试机', missing: '找不到回水果机的按钮；按 Esc 回店铺再进机台。' };
      if (page === 'scene') { extra.kind = 'machine'; extra.outline = 'machine'; extra.keepClear = SCENE_KEEP; }
      else if (page === 'shop') { extra.kind = 'shop'; extra.keepClear = SHOP_KEEP; }
      else if (page === 'search') extra.kind = 'box';
      return mk('go-machine', 3, target, page === 'scene' ? '去水果机试机' : '先回水果机', '供电配件已装好。到水果机投 1 币，押苹果 1 分，按启动。', extra);
    }
    if (s.machine.pendingSpin !== null || ctx.ui.spin !== null) {
      return mk('wait-spin', 3, '[data-testid=spin]', '等灯停', '灯还在转，等它停下来。教学首抽固定苹果 20，结果会写进账本。', {
        kicker: '投币试机', kind: 'machine', keepClear: MACHINE_KEEP,
        missing: '控制台没有启动键；按 Esc 回店铺再进机台。',
      });
    }
    const insert = s.firstRepair.mode === 'required' ? s.firstRepair.teachingInsert : null;
    const bet = s.machine.bets.apple ?? 0;
    const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
    if (insert === null) {
      return mk('insert', 3, COIN_SLOT, '先投 1 币', ui.coinIntroSeen
        ? '刚才已经看过说明。再点铜槽，点“投入 1 币”，再点“完成”；这枚币可退。'
        : '点机台正面操作排最左侧的铜色长条投币口，打开投币弹窗；先点“投入 1 币”，再点“完成”。投币换机台分，押分只扣机台分。', {
        kicker: '投币试机', kind: 'coin', outline: 'coin', keepClear: MACHINE_KEEP,
        missing: '机台没有投币口；先确认机台分账面板已加载。',
      });
    }
    if (units !== 1 || bet !== 1) {
      return mk('bet', 3, `[data-action="bet-inc"][data-arg="apple"]${GUIDE_FALLBACK}[data-action="bet-set"][data-arg="apple"]`, '只押苹果 1 分', '在苹果押分模块按一下圆形苹果键（+1），只押苹果 1 分。押分只扣机台分，不动机台外的钱。', {
        kicker: '投币试机', kind: 'machine', keepClear: MACHINE_KEEP,
        missing: '机台没有苹果押分键；先回机台操作页。',
      });
    }
    const credit = creditBalance(s, ctx.config);
    if (credit !== null && credit.whole < 1) {
      return mk('fill-credit', 3, `[data-testid=credit-fill]${GUIDE_FALLBACK}${COIN_SLOT}`, '先投 1 币补够机台分', '这局押 1 分，但水果机里可押 0 分。点投币口（或账单纸上的“补够 1 币”），再按启动。', {
        kicker: '投币试机', kind: 'coin', keepClear: MACHINE_KEEP,
      });
    }
    return mk('spin', 3, '[data-testid=spin]', '按启动', '按控制台右边红色“启动”键跑灯。教学首抽固定苹果 20；教学结束后恢复正常随机。', {
      kicker: '投币试机', kind: 'machine', outline: 'start', keepClear: MACHINE_KEEP,
      missing: '控制台没有启动键；按 Esc 回店铺再进机台。',
    });
  }

  // sell：高亮真实库存入口、苹果卡与“出售”。
  if (page === 'inventory') {
    if (ctx.ui.invTab !== 'fruits') {
      return mk('choose-fruits-tab', 4, '[data-testid=inv-tab-fruits]', '先切到水果页签', '点库存上方的“水果”页签，再选中苹果。出售不扣额度，也不影响订单需求。', {
        kicker: '第一笔生意 · 4/4', keepClear: INV_KEEP,
        missing: '库存页没有“水果”页签；按 Esc 回店铺再进库存。',
      });
    }
    if (ctx.ui.invSelected === 'apple') {
      return mk('sell-apples', 4, '[data-action="sell-fruit"][data-arg="apple"]', '出售 20 个苹果', '出售数量已按教程填 20。点“出售”，在确认层确认，钱包即刻到账。', {
        kicker: '第一笔生意 · 4/4', keepClear: INV_KEEP,
        missing: '库存页没有“出售”；先选中苹果 20 个。',
      });
    }
    return mk('pick-apples', 4, '[data-testid=inv-fruit-apple]', '选中苹果', '点苹果那一格，出售数量会自动填 20。', {
      kicker: '第一笔生意 · 4/4', keepClear: INV_KEEP,
      missing: '库存页没有苹果格；先确认教学首抽的苹果已入库。',
    });
  }
  if (page === 'scene') {
    return mk('go-inventory', 4, '[data-testid=hs-warehouse]', '去仓库卖苹果', '点场景仓库进入库存，选中苹果，出售 20 个。', {
      kicker: '第一笔生意 · 4/4', keepClear: SCENE_KEEP,
      missing: '画面里没有仓库入口；先回到店铺主场景。',
    });
  }
  if (page === 'machine') {
    return mk('go-inventory', 4, '[data-testid=global-back]', '先回店铺', '点左上“返回店铺”，再点场景仓库，选中苹果，出售 20 个。', {
      // 当前动作是离开机台；沿用试启动后的返回卡，不用整块机台内容把卡片推到底部。
      kicker: '第一笔生意 · 4/4', outline: 'button',
      missing: '机台没有“返回店铺”；按 Esc 回店铺再进库存。',
    });
  }
  return mk('go-inventory', 4, backTarget(page), '去仓库卖苹果', '回店铺后点场景仓库，选中苹果，出售 20 个，完成第一笔生意。', {
    kicker: '第一笔生意 · 4/4', missing: '找不到返回按钮；按 Esc 关闭当前页面。',
  });
}

/** 现有老板资产（若构建里有）或纸面名字回退；不新造美术。 */
function speakerAvatar(name: string): string {
  const url = assetUrl('shop-boss') ?? assetUrl('shop-owner-person');
  const art = url === null
    ? `<span class="guide-speaker-fallback" aria-hidden="true">${esc(name.slice(0, 1))}</span>`
    : `<img src="${esc(url)}" class="guide-speaker-img" alt="" aria-hidden="true" draggable="false">`;
  return `<div class="guide-speaker" data-testid="guide-speaker"><span class="guide-speaker-avatar">${art}</span><span class="guide-speaker-name">${esc(name)}</span></div>`;
}

/**
 * 引导层只渲染说明、聚光、右上跳过/开声与“继续”；除“试着启动”的透明命中区外，
 * 不输出任何经营命令，不替玩家执行 StartSpin/InsertCoins 等动作。
 */
export function renderGuide(ctx: Ctx, musicReady = false): string {
  const step = guideStep(ctx);
  if (step === null) return '';
  const nextArg = step.id === 'finish-welcome' ? 'finish' : step.id.startsWith('shop-intro') ? 'shop-intro' : step.id.startsWith('coin-intro') ? 'coin-intro' : '';
  const next = step.next === true
    ? `<div class="guide-actions"><button type="button" class="guide-next" data-action="guide-next" data-arg="${esc(nextArg)}" data-testid="guide-next">${step.id === 'finish-welcome' ? '开始经营' : '继续'}</button></div>`
    : '';
  const hit = step.hit === 'guide-try-start'
    ? '<button type="button" class="guide-target-hit" data-guide-hit data-action="guide-try-start" aria-label="按启动试试（引导，不会真的开奖）"></button>'
    : '';
  const music = musicReady
    ? ''
    : `<div class="guide-audio" data-testid="guide-audio"><button type="button" class="guide-music" data-action="music-play" data-testid="guide-music" title="浏览器需要一次点击才能开声">♪ 开启背景音乐</button><span class="guide-audio-note">浏览器需要一次点击才能开声</span></div>`;
  const welcome = step.id === 'finish-welcome';
  const contour = ctx.ui.page === 'scene' ? sceneContourForTestId(/\[data-testid=([^\]]+)\]/.exec(step.target)?.[1]) : null;
  const outlineMeta = contour ? { mode: 'canvas' as const, bbox: undefined } : guideOutlineMeta(step.outline);
  const outline = contour ? assetUrl(contour.assetId) : guideOutlineUrl(step.outline);
  const outlineHtml = outline === null || outlineMeta === null
    ? ''
    : `<div class="guide-outline" data-guide-outline data-guide-outline-mode="${esc(outlineMeta.mode)}"${outlineMeta.bbox === undefined ? '' : ` data-guide-outline-bbox="${outlineMeta.bbox.join(',')}"`} aria-hidden="true"><img src="${esc(outline)}" alt="" draggable="false"></div>`;
  return `<div class="guide" data-testid="guide" data-guide-step="${esc(step.id)}" data-guide-kind="${esc(step.kind ?? 'generic')}" data-guide-target="${esc(step.target)}"${step.keepClear === undefined ? '' : ` data-guide-keep="${esc(step.keepClear)}"`}${step.missing === undefined ? '' : ` data-guide-missing="${esc(step.missing)}"`}${step.muteReason === true ? ' data-guide-mute-reason="true"' : ''} data-guide-state="ok">
    ${welcome ? '<div class="guide-welcome-shade" aria-hidden="true"></div>' : `<svg class="guide-dim" data-guide-dim aria-hidden="true"><defs><mask id="guide-spot-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%"><rect width="100%" height="100%" fill="white"/><path data-guide-dim-path fill="black" fill-rule="evenodd"/></mask></defs><rect width="100%" height="100%" fill="rgba(9,14,16,.58)" mask="url(#guide-spot-mask)"/></svg>`}
    ${outlineHtml}
    ${welcome ? '' : `<div class="guide-spot" data-guide-spot data-guide-kind="${esc(step.kind ?? 'generic')}" aria-hidden="true"></div>`}
    ${hit}
    <div class="guide-card" data-guide-card role="dialog" aria-label="新手引导">
      ${step.speaker === undefined ? '' : speakerAvatar(step.speaker)}
      <p class="guide-kicker"><span class="guide-eyebrow">操作引导</span><span class="guide-step">${esc(step.kicker)}</span></p>
      <h2>${esc(step.title)}</h2>
      <p class="guide-body">${esc(step.body)}</p>
      <p class="guide-reason" data-guide-reason role="status" aria-live="polite" hidden></p>
      ${next}
    </div>
    ${music}
    <button type="button" class="guide-skip-fixed" data-action="guide-skip" aria-label="跳过新手引导">跳过引导</button>
  </div>`;
}
