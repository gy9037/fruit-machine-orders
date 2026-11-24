import { sceneGuestContour } from '../scene-guest-contour';
import { sceneContourButton } from '../scene-contours';
import { workbenchGeometry } from '../workbench-glow';
// 主界面 A 开发灰盒：左接待柜台、右内墙水果机、后方仓库、左侧大门、单果盘。
// 布局来源：PR #56 / 分支 docs/issue-55-main-a-graybox 的 docs/art/main-a-graybox/layout.json；
// 本地交接副本：.local/art-main-handoff-a/layout.json（不入 Git）。
// UI-01：仓库门直达库存；左侧大门先打开目的地遮罩，再进入独立杂货铺，不新增领域旅行或费用。
// 场景只读当前 GameState：资金进柜台账匣、预定进柜台手机、身份进柜台铭牌；
// 所有操作仍走现有领域命令与抽屉页面，不在场景里重算规则。
// 灰盒只固定空间关系与入口；角色外观、水果机近景、材质和最终插画另行替换。

import { creditBalance, ORDER_WARNING_MS } from '../../domain';
import { snapshotPoints } from '../reward-preview';
import type { GameState, Order } from '../../domain';
import { assetUrl, icon, img, symbolDrawAsset } from '../assets';
import { available, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, fruitName, hms, money, signedMoney, symbolName } from '../format';
import { hudWallet } from '../hud';
import { demandLabel, demandOwned, orderTitle, saveStatus } from './shell';
import { BET_COLUMN_CENTERS, betOrder, ringPosition } from './machine';
import { renderSessionPage } from './system';
import { currentVisit, preferenceText } from './visit';
import { artDigits, pageArt, SCENE_PROP } from '../page-art';
import { STAGE_LAYER, stageGuestFigure, stageOwnerFigure, stageSeat, stageTable } from '../stage-art';

/** DR-009 概念角色资产（非像素、平滑背身，无正脸）；R6 替换为最终三视图前沿用。 */
function rongArt(cls: string, opts: { size?: number; label?: string; decorative?: boolean } = {}): string {
  const url = assetUrl('rong-back-hair');
  if (url !== null) {
    const dims = opts.size === undefined ? '' : ` width="${opts.size}" height="${opts.size}"`;
    return `<img class="${esc(cls)}" src="${esc(url)}" alt="${esc(opts.label ?? '')}"${dims} draggable="false">`;
  }
  const label = opts.label ?? '阿荣';
  const a11y = opts.decorative ? 'aria-hidden="true"' : `role="img" aria-label="${esc(label)}"`;
  return `<span class="${esc(cls)} fallback" ${a11y}>荣</span>`;
}

/** 门边来客提醒。客人还在等就给「去接待」；接待页现在不能开就禁用并写原因。人走了整条提醒一起收掉。 */
function sceneArrival(ctx: Ctx, visitId: string): string {
  const reason = ctx.block;
  const go = reason === null
    ? `<button type="button" class="scene-arrival-go" data-action="scene-visit" data-arg="${esc(visitId)}" data-testid="arrival-go">去接待</button>`
    : `<button type="button" class="scene-arrival-go" data-testid="arrival-go" disabled title="${esc(reason)}">去接待</button><span class="scene-arrival-reason" data-testid="arrival-go-reason">${esc(reason)}</span>`;
  return `<span class="scene-arrival" data-testid="scene-arrival" role="status" aria-live="polite">街坊来了 · ${go}</span>`;
}

/** 在店访客层：真实来访优先；开发预览只在 flag 开启且没有真实来访时作为空场占位。 */
function sceneVisitor(ctx: Ctx): string {
  const current = currentVisit(ctx);
  if (current !== null) {
    const { visit, customer } = current;
    const wait = duration(visit.remainingMs ?? 0);
    const pref = preferenceText(customer);
    return `<div class="sc-visitor is-real" data-testid="scene-visitor" data-preview="false" data-visit-id="${esc(visit.id)}">
      <span class="sc-visitor-head"></span><span class="sc-visitor-body"></span>
      <button type="button" class="sc-visitor-hit" data-action="scene-visit" data-arg="${esc(visit.id)}" data-key="hs-visit" data-testid="hs-visit" aria-label="接待${esc(customer.name)}：还剩 ${esc(wait)}；${esc(pref)}">
        <span class="sc-visitor-info"><b>${esc(customer.name)}</b><i>还剩 ${esc(wait)}</i><i>${esc(pref)}</i></span>
      </button>
    </div>`;
  }
  if (!ctx.config.features.customerFlow || !ctx.ui.customerPreview) return '';
  return `<div class="sc-visitor is-preview" data-testid="scene-visitor" data-preview="true" aria-label="来客占位（开发预览，不是真实来访）">
    <span class="sc-visitor-head"></span><span class="sc-visitor-body"></span><span class="sc-visitor-tag">来客</span>
  </div>`;
}

/** 设计像素矩形 → 内联 left/top/width/height（热点用，与道具层同坐标）。 */
const rectStyle = ([x, y, w, h]: readonly [number, number, number, number]): string =>
  `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;

/** 远景 24 格里的两个 LUCK 中位：9=右中、21=左中；只做显示，不接 LUCK 规则。 */
const SCENE_LUCK_SIDE: Record<number, 'LEFT' | 'RIGHT'> = { 9: 'RIGHT', 21: 'LEFT' };

function sceneLamps(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  const landed = anim !== null ? (anim.phase === 'run' ? null : anim.cell) : pending === null ? (last?.stops[0] ?? null) : null;
  return ctx.config.machine.cells
    .map((cell) => {
      const pos = ringPosition(cell.index);
      const bet = cell.symbolId === null ? 0 : (s.machine.bets[cell.symbolId] ?? 0);
      const running = anim?.phase === 'run' && anim.cell === cell.index;
      const hit = landed === cell.index;
      const cls = ['sc-lamp', bet > 0 ? 'on' : '', hit ? 'hot' : '', running ? 'run' : '', cell.symbolId === null ? 'luck' : ''].filter(Boolean).join(' ');
      let art: string;
      let luckSide = '';
      if (cell.symbolId === null) {
        luckSide = SCENE_LUCK_SIDE[cell.index] ?? 'LEFT';
        const artId = `R18-PROD-LUCK-${luckSide}-NORMAL`;
        const url = assetUrl(artId);
        art = url === null
          ? '<span class="sc-lamp-fallback">LUCK</span>'
          : `<img src="${esc(url)}" class="sc-lamp-luck-art" data-asset-id="${esc(artId)}" alt="" aria-hidden="true" draggable="false">`;
      } else {
        art = img(symbolDrawAsset(cell.symbolId, assetUrl), 'sc-lamp-img') || `<span class="sc-lamp-fallback">${esc(symbolName(cell.symbolId).slice(0, 1))}</span>`;
      }
      const sideAttr = luckSide === '' ? '' : ` data-luck-side="${luckSide}"`;
      return `<i class="${cls}" style="grid-area:${pos.row}/${pos.col}" data-cell-index="${cell.index}"${cell.symbolId === null ? ' data-symbol=""' : ` data-symbol="${esc(cell.symbolId)}"`}${sideAttr}>${art}${bet > 0 ? '<b class="sc-lamp-dot"></b>' : ''}</i>`;
    })
    .join('');
}

/** 远景机台底部下注排：R22 空底已清掉烘焙键面，按 R20/R22 同批资产重建实时八组（BAR→苹果）。 */
function sceneDeck(ctx: Ctx, s: GameState): string {
  const minus = assetUrl('R18-PROD-BET-MINUS-NORMAL');
  const bezel = assetUrl('R18-PROD-BET-READOUT-BEZEL');
  return betOrder(ctx)
    .map((id, i) => {
      const bet = s.machine.bets[id] ?? 0;
      const keyId = `R18-PROD-BET-${id.toUpperCase()}-${bet > 0 ? 'PRESSED' : 'NORMAL'}`;
      const key = assetUrl(keyId);
      return `<span class="sc-deck-col" style="--deck-x:${(BET_COLUMN_CENTERS[i] ?? 826 + 75.5 * i) - 785 - 36}" data-symbol="${esc(id)}" data-bet="${bet}">
        ${img(minus, 'sc-deck-minus')}
        <span class="sc-deck-window">${img(bezel, 'sc-deck-bezel')}<b class="num">${artDigits(String(bet).padStart(2, '0'))}</b></span>
        ${img(key, 'sc-deck-key')}
      </span>`;
    })
    .join('');
}

function sceneDisplay(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  if (pending !== null) {
    const label = anim?.phase === 'land' ? '停灯' : anim?.phase === 'static' ? '开奖中' : '灯在转';
    return `<span class="sc-screen-big">${esc(label)}</span><span class="sc-screen-small">已扣 ${money(pending.cost, ctx.scale)} 币 · 结果入库中</span>`;
  }
  const last = s.machine.lastSpin;
  if (last === null) {
    return '<span class="sc-screen-big">待启动</span><span class="sc-screen-small">点水果机 · 先押分</span>';
  }
  const wins = last.base.filter((hit) => hit.rawScore > 0);
  const grants = Object.entries(last.fruitGrant).filter(([, qty]) => qty > 0).map(([id, qty]) => `${fruitName(id)} +${qty} 个`);
  const snap = last.pointGrant > 0 && last.credit !== null ? snapshotPoints(last.pointGrant, last.credit.rate, ctx.scale) : null;
  if (snap !== null) grants.push(`机台积分 +${snap.points} 分`);
  const residue = snap !== null && snap.residue !== '' ? ` · ${snap.residue}` : '';
  if (wins.length === 0) {
    const where = last.base.map((hit) => symbolName(hit.symbolId)).join('、');
    return `<span class="sc-screen-big">未中</span><span class="sc-screen-small">落在${esc(where)}，未押${esc(residue)}</span>`;
  }
  const mult = wins.map((hit) => `${symbolName(hit.symbolId)} ×${hit.multiplier}`).join(' · ');
  return `<span class="sc-screen-big">${esc(grants.length > 0 ? grants.join(' · ') : '0 个')}</span><span class="sc-screen-small">${esc(`${mult}${residue}`)}</span>`;
}

function activeOrder(s: GameState): Order | null {
  const list = s.orders.active
    .map((id) => s.orders.byId[id])
    .filter((o): o is Order => o !== undefined)
    .sort((a, b) => (a.remainingMs ?? 0) - (b.remainingMs ?? 0));
  return list[0] ?? null;
}

function orderNote(ctx: Ctx, s: GameState | null): { who: string; ask: string; plead: string; aria: string; cls: string } {
  if (s === null) {
    return { who: '街坊预定', ask: '进度未加载', plead: '先恢复存档', aria: '柜台手机 · 街坊预定：进度未加载', cls: 'muted' };
  }
  const active = activeOrder(s);
  if (active !== null) {
    const ready = active.demands.every((d) => demandOwned(s, d) >= d.qty);
    const near = (active.remainingMs ?? 0) <= ORDER_WARNING_MS;
    const lines = active.demands.slice(0, 2).map((d) => `${esc(demandLabel(ctx, d))} ${demandOwned(s, d)}/${d.qty}`);
    const more = active.demands.length > 2 ? ` 等 ${active.demands.length} 项` : '';
    const ask = `${lines.join(' · ')}${more}`;
    const pleading = `${ready ? '够了，可以交单' : '还没凑齐'} · 剩 ${hms(active.remainingMs ?? 0)}${near ? ' · 快到期' : ''}${s.boxes !== null ? ' · 搜箱暂停' : ''}`;
    const others = s.orders.active.length - 1;
    const moreAria = others > 0 ? `；另有 ${others} 单履约中` : '';
    return {
      who: orderTitle(active, s),
      ask,
      plead: pleading,
      aria: `柜台手机 · ${orderTitle(active, s)}：${ask}；${pleading}${moreAria}。打开街坊预定`,
      cls: `${ready ? 'ok' : 'short'}${near ? ' near' : ''}`,
    };
  }
  const offered = ctx.config.features.customerFlow ? s.orders.offered.filter(id => s.orders.byId[id]?.sourceKind === 'customer').length : 0;
  if (offered > 0) {
    return { who: '街坊预定', ask: `有 ${offered} 张单子等着`, plead: '去群聊查看请求，再决定接不接', aria: `柜台手机 · 街坊预定：有 ${offered} 张待接订单。打开街坊预定`, cls: 'idle' };
  }
  return { who: '街坊预定', ask: '暂时没有新预定', plead: '先接待街坊入群，群里会收到订单', aria: '柜台手机 · 街坊预定：暂时没有新预定。打开街坊预定', cls: 'idle' };
}

function totalBets(s: GameState | null): number {
  return s === null ? 0 : Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
}

function sceneFunds(ctx: Ctx, s: GameState | null): { available: string; frozen: string; cash: string } {
  if (s === null) return { available: '—', frozen: '—', cash: '—' };
  return {
    available: money(available(s), ctx.scale),
    frozen: money(s.wallet.frozen, ctx.scale),
    cash: money(s.wallet.cash, ctx.scale),
  };
}

export interface Monologue {
  who: string;
  line: string;
  hint: string;
}

/** 底部独白：只根据真实状态给一句人话，不承载操作说明或规则。 */
export function monologue(ctx: Ctx): Monologue {
  const s = ctx.state;
  const status = ctx.status;
  if (s === null) return { who: '阿荣 · 修理铺老板', line: '进度还没加载。', hint: status.mode === 'recovery' ? '先看看恢复页' : '等一等' };
  if (status.mode === 'save-failed') return { who: '阿荣 · 修理铺老板', line: '账本没能落笔——先让进度存下来。', hint: '在横幅里重试保存' };
  if (status.mode === 'readonly') return { who: '阿荣 · 修理铺老板', line: '这一页只是账本的副本。', hint: '另一个标签页正在经营' };
  if (status.mode === 'verify') return { who: '阿荣 · 修理铺老板', line: '先核对账本，别急着开下一局。', hint: '在横幅里核对存档' };
  const visitor = currentVisit(ctx);
  if (visitor !== null) {
    return { who: '阿荣 · 修理铺老板', line: `${visitor.customer.name}在柜台前等着。`, hint: '点访客或接待区，先招呼一声' };
  }
  const active = activeOrder(s);
  if (active !== null) {
    const ready = active.demands.every((d) => demandOwned(s, d) >= d.qty);
    if ((active.remainingMs ?? 0) <= ORDER_WARNING_MS) return { who: '阿荣 · 修理铺老板', line: '这单快到期了，先把货凑齐。', hint: '看柜台手机' };
    if (ready) return { who: '阿荣 · 修理铺老板', line: '货齐了，可以交单。', hint: '看柜台手机' };
    return { who: '阿荣 · 修理铺老板', line: '先把这单的货凑齐。', hint: '看柜台手机上的缺口' };
  }
  if (s.boxes !== null) return { who: '阿荣 · 修理铺老板', line: '箱子还开着，履约计时停着。', hint: '去库存看搜箱' };
  if (s.machine.pendingSpin !== null) return { who: '阿荣 · 修理铺老板', line: '灯还在转，等它停。', hint: '离开水果机也不会取消结算' };
  const fruits = Object.values(s.inventory.fruits).reduce((a, b) => a + b, 0);
  if (fruits > 0 && (!ctx.config.features.customerFlow || !s.orders.offered.some(id => s.orders.byId[id]?.sourceKind === 'customer'))) return { who: '阿荣 · 修理铺老板', line: `今天收了 ${fruits} 个水果。`, hint: '留着交预定，或去库存出售' };
  return { who: '阿荣 · 修理铺老板', line: '店开着，果子也能卖。把这门小生意做起来。', hint: '先给水果机押分' };
}

/** 窄屏等价入口：不随 1280 画布一起缩小，每个按钮保持 44px 以上。 */
export function renderSceneQuickNav(ctx: Ctx): string {
  const visitor = currentVisit(ctx);
  const items: Array<{ key: string; label: string; action: string; arg: string }> = [
    { key: 'quick-machine', label: '水果机', action: 'nav', arg: 'machine' },
    {
      key: 'quick-reception',
      label: visitor === null ? '接待' : `接待·${visitor.customer.name}`,
      action: visitor === null ? 'scene-reception' : 'scene-visit',
      arg: visitor?.visit.id ?? '',
    },
    { key: 'quick-orders', label: '手机', action: 'nav', arg: 'orders' },
    { key: 'quick-inventory', label: '库存', action: 'nav', arg: 'inventory' },
    { key: 'quick-door', label: '出门', action: 'door-open', arg: '' },
    { key: 'quick-workshop', label: '改装', action: 'nav', arg: 'workshop' },
    { key: 'quick-settings', label: '设置', action: 'nav', arg: 'settings' },
    { key: 'quick-recovery', label: '恢复', action: 'nav', arg: 'recovery' },
    { key: 'quick-help', label: '帮助', action: 'nav', arg: 'help' },
  ];
  const button = (it: (typeof items)[number]) =>
    `<button type="button" data-action="${esc(it.action)}"${it.arg === '' ? '' : ` data-arg="${esc(it.arg)}"`} data-key="${esc(it.key)}" data-testid="${esc(it.key)}">${esc(it.label)}</button>`;
  if (assetUrl('R18-PROD-SCENE-BG') === null) return items.map(button).join('');
  // R32／R18-UI-01：主场景改为画外上下栏（各 56 屏幕像素）＋中间 1586×992 contain 舞台。
  // 顶栏：当前位置／页面名／余额／设置；底栏：店铺／机台／手机／库存四个真实导航。
  // 场景内的接待、出门、改装仍走画面热点（hs-*），不在画外栏重复一遍。
  const nav = [
    { key: 'quick-machine', label: '机台', icon: SCENE_NAV_ICON.machine, action: 'nav', arg: 'machine' },
    { key: 'quick-orders', label: '手机', icon: SCENE_NAV_ICON.phone, action: 'nav', arg: 'orders' },
    { key: 'quick-inventory', label: '库存', icon: SCENE_NAV_ICON.inventory, action: 'nav', arg: 'inventory' },
  ]
    .map(
      (it) => `<button type="button" class="scene-chrome-nav-item" data-action="${esc(it.action)}" data-arg="${esc(it.arg)}" data-key="${esc(it.key)}" data-testid="${esc(it.key)}">${it.icon}<span>${esc(it.label)}</span></button>`,
    )
    .join('');
  return `<header class="scene-chrome scene-chrome-top" data-testid="scene-chrome-top">
      <span class="scene-chrome-crumb" aria-current="page"><span aria-hidden="true">‹</span>店铺</span>
      <span class="scene-chrome-rule" aria-hidden="true"></span>
      <span class="scene-chrome-title" aria-hidden="true">主场景</span>
      <div class="scene-chrome-right">
        <span class="scene-chrome-wallet-wrap"><span class="scene-chrome-wallet-label" aria-hidden="true">余额</span>${hudWallet(ctx, { cls: 'scene-chrome-wallet', testid: 'scene-wallet', compact: true })}<span class="scene-chrome-wallet-unit" aria-hidden="true">币</span></span>
        <button type="button" class="scene-chrome-gear" data-action="nav" data-arg="settings" data-key="quick-settings" data-testid="quick-settings" aria-label="打开设置"><span aria-hidden="true">⚙</span></button>
      </div>
    </header>
    <footer class="scene-chrome scene-chrome-bottom" data-testid="scene-chrome-bottom">
      <nav class="scene-chrome-nav" aria-label="快捷入口">
        <span class="scene-chrome-nav-item is-home" aria-current="page">${SCENE_NAV_ICON.shop}<span>店铺</span></span>${nav}
      </nav>
    </footer>`;
}

/** 底栏四入口图标：与系统页同一套原生线条，不引整页图。 */
const SCENE_NAV_ICON = {
  shop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"/></svg>',
  machine: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 15 9l5.5 3L15 15l-3 5.5L9 15l-5.5-3L9 9z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10.5 18.5h3"/></svg>',
  inventory: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5 12 4l8 4.5V19l-8 1.5L4 19z"/><path d="M4 8.5 12 10l8-1.5M12 10v10"/></svg>',
} as const;

/**
 * 柜台后的阿荣。R33：场景与接待共用 `stage-art` 的同一套第三批层。
 * - 修理态：R21 本体／前臂／螺丝刀，完整画布原位叠加；前臂在桌沿与手机／码牌之下。
 * - 交谈态：R21 本体／围裙／脸／眼／前臂，下面用同源 R12 接待净件补缝；眼层同属 ARONG-EYES-OPEN。
 * - 缺层：修理整组退回 R12 `arong-repair-v2`；交谈退回 R12 接待净件，并在 DOM 上标出缺的 ID。
 */
function sceneOwner(activity: string, label: string): string {
  return stageOwnerFigure({
    activity: activity === 'repair' ? 'repair' : 'talk',
    dataActivity: activity === 'repair' ? 'repair' : 'greeting',
    label,
    className: activity === 'repair' ? 'scene-owner-art' : 'scene-owner-art is-greeting',
    testid: 'scene-character',
  });
}

/** 主画面。`data-phase` 保留为旧皮肤的亮度钩子，不新增阶段系统。 */
export function renderScene(ctx: Ctx): string {
  const s = ctx.state;
  const sc = ctx.scale;
  const funds = sceneFunds(ctx, s);
  const note = orderNote(ctx, s);
  const say = monologue(ctx);
  const save = saveStatus(ctx);
  const units = totalBets(s);
  const coin = ctx.ui.coin;
  const lamps = s === null ? '' : sceneLamps(ctx, s);
  const display = s === null ? '<span class="sc-screen-big">—</span><span class="sc-screen-small">等待进度</span>' : sceneDisplay(ctx, s);
  const orderCount = s?.orders.active.length ?? 0;
  const box = s?.boxes ?? null;
  const active = s === null ? null : activeOrder(s);
  const near = active !== null && (active.remainingMs ?? 0) <= ORDER_WARNING_MS;
  const pending = s?.machine.pendingSpin ?? null;
  const tuned = s !== null && Object.values(s.machine.slots).some((id) => id !== null);
  const session = s === null ? `<div class="sc-session" data-testid="scene-session">${renderSessionPage(ctx)}</div>` : '';
  // 灰盒回退仍用 rongPose 选中/站姿；插画场景固定 L13-idle 坐姿，不再消费 machine 站姿。
  const pose = ctx.ui.rongPose;
  // 主场景固定 L13-idle 坐姿：阿荣在柜台后，脚/腰落点由 L13 坐标与柜台前沿决定。
  // 旧实现把 arong-standing 塞进场景（离开水果机后 rongPose 仍为 machine），会出现悬空巨人；
  // 这里不再让场景消费 machine 姿势，站姿只属于机台页。
  const activity = currentVisit(ctx) ? 'greeting' : 'repair';
  const poseLabel = currentVisit(ctx) ? '阿荣，坐在柜台后看向来访街坊' : '阿荣，坐在柜台后维修';
  const inventoryStatus = box === null ? '库存 · 搜箱' : box.status === 'opening' ? '搜箱：开箱中' : `搜箱：已揭晓 ${box.revealIndex}/${box.entries.length}`;
  const visitorView = currentVisit(ctx);
  const visitor = sceneVisitor(ctx);
  const receptionAction = visitorView === null ? 'scene-reception' : 'scene-visit';
  const receptionArg = visitorView === null ? '' : ` data-arg="${esc(visitorView.visit.id)}"`;
  const receptionSub =
    visitorView === null ? '暂无来客' : `${visitorView.customer.name} · 还剩 ${duration(visitorView.visit.remainingMs ?? 0)}`;
  const receptionAria =
    visitorView === null
      ? '接待区：现在没有街坊在等'
       : `接待${visitorView.customer.name}：还剩 ${duration(visitorView.visit.remainingMs ?? 0)}；${preferenceText(visitorView.customer)}`;

  const credit = s === null ? null : creditBalance(s, ctx.config);
  // 手机热点跟第三批手机层同坐标；缺层时退回 R12 空位（不让命中区落在空桌上）。
  const phoneHit = assetUrl(STAGE_LAYER.phone) === null ? SCENE_PROP.phoneHit : SCENE_PROP.phoneHitR21;
  // 与近景一致：最近已入库水果 / 钱包可用现金；机台分只在操作账单中展示。
  const harvest = s === null || s.machine.lastSpin === null ? 0 : Object.values(s.machine.lastSpin.fruitGrant).reduce((a, b) => a + b, 0);
  const insert = s === null ? null : trial(ctx, { type: 'InsertCoins', amountMinor: 1 });
  const coinOk = credit !== null && insert?.ok && ctx.ui.spin === null && pending === null;
  const sceneStatus = display.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (assetUrl('R18-PROD-SCENE-BG') !== null) return `<div class="scene scene-illustrated" id="scene-main" data-testid="scene" data-layout="main-approved-art" role="main" tabindex="-1" aria-label="荣记修理铺 · 店内">
    ${pageArt('R18-PROD-SCENE-BG', 'scene-backdrop')}
    <span class="scene-door-sign" style="left:721px;top:21px;width:99px;height:40px" aria-hidden="true">仓库</span>
    ${stageSeat('scene', true, visitorView?.customer.candidateKey)}
    ${sceneOwner(activity, poseLabel)}
    ${stageTable('scene')}
    ${visitorView ? (() => {
      // R33：8 位来客用 R21 BODY／FOREARM（R7 背向源补缝）原位落座；缺层退回 R7 净件。
      const fig = stageGuestFigure(visitorView.customer.candidateKey, 'scene', 'scene-customer-art');
      return fig === null ? '' : (fig.shadow ?? '') + fig.html + (fig.foreground ?? '');
    })() : ''}
    <div class="scene-machine-face" role="img" aria-label="${esc(`水果机：上局收获 ${harvest} 个水果，机台积分 ${credit?.whole ?? 0} 分；${sceneStatus}`)}">
      <span class="scene-live-readout sc-at" style="--x:1000;--y:135;--w:84;--h:20" aria-label="${esc(`上局收获 ${harvest} 个水果`)}"><b class="num">${artDigits(String(harvest).padStart(4, '0'))}</b></span>
      <span class="scene-live-readout sc-at" data-testid="scene-funds-readout" style="--x:1105;--y:135;--w:85;--h:20" aria-label="${esc(`机台积分 ${credit?.whole ?? 0} 分`)}"><b class="num">${artDigits(String(credit?.whole ?? 0).padStart(4, '0'))}</b></span>
      <div class="scene-live-lamps" data-testid="scene-lamps">${lamps}</div>
      <div class="scene-live-deck" data-testid="scene-live-deck">${s === null ? '' : sceneDeck(ctx, s)}</div>
      <span class="scene-fn-label sc-at" style="--x:1116;--y:373;--w:33;--h:28" aria-hidden="true">上次</span>
      <span class="scene-fn-label is-start sc-at" style="--x:1154;--y:375;--w:36;--h:28" aria-hidden="true">启动</span>
    </div>
    <h1 class="sr-only" tabindex="-1">荣记修理铺 · 店内</h1>
    ${sceneContourButton('machine', `<button type="button" class="sc-hotspot art-hotspot art-machine" data-action="nav" data-arg="machine" data-testid="hs-machine" data-key="hs-machine" aria-label="打开水果机操作"><span class="sc-hit-tag">水果机 · ${pending ? '开奖中' : '投币开台'}</span></button>`)}
    ${credit === null ? '' : `<button type="button" class="scene-coin-slot sc-at" style="--x:982;--y:372;--w:61;--h:24" data-action="credit-insert" data-testid="scene-coin-slot" aria-label="投币口：投币换机台分，现可押 ${credit.whole} 分" title="${esc(insert?.ok ? '投币口' : insert?.reason ?? '进度未加载')}"${coinOk ? '' : ' disabled'}></button>`}
    ${sceneContourButton('door', `<button type="button" class="sc-hotspot art-hotspot art-door" data-action="door-open" data-testid="hs-door" data-key="hs-door" aria-label="打开大门，去杂货铺"><span class="sc-hit-tag">大门 · 杂货铺</span></button>`)}
    ${sceneContourButton('warehouse', `<button type="button" class="sc-hotspot art-hotspot art-warehouse" data-action="nav" data-arg="inventory" data-testid="hs-warehouse" data-key="hs-warehouse" aria-label="打开仓库，查看库存与搜箱状态"><span class="sc-hit-tag">仓库 · ${esc(inventoryStatus)}</span></button>`)}
    ${sceneContourButton('reception', `<button type="button" class="sc-hotspot art-hotspot art-reception" data-action="${receptionAction}"${receptionArg} data-testid="hs-reception" data-key="hs-reception" aria-label="${esc(receptionAria)}"><span class="sc-hit-tag">接待 · ${esc(receptionSub)}</span></button>`)}
    ${sceneContourButton('phone', `<button type="button" class="sc-hotspot art-hotspot art-phone" style="${rectStyle(phoneHit)}" data-action="nav" data-arg="orders" data-testid="scene-order-note" data-key="hs-orders" aria-label="${esc(note.aria)}"><span class="sc-hit-tag">手机 · ${orderCount}单</span></button>`)}
    <button type="button" class="sc-hotspot art-hotspot art-workshop${workbenchGeometry() === null ? '' : ' has-design-glow'}"${workbenchGeometry() === null ? '' : ` style="left:0;top:0;width:1586px;height:992px;clip-path:path('${esc(workbenchGeometry()!.hitD)}')"`} data-action="nav" data-arg="workshop" data-testid="hs-workshop" data-key="hs-workshop" aria-label="机台改装：打开改装工作台"><span class="sc-hit-tag">改装工作台</span></button>
    ${workbenchGeometry() === null ? '' : img(assetUrl('R18-PROD-GUIDE-WORKBENCH'), 'scene-workbench-outline')}
    ${visitorView === null ? '' : (() => {
      const key = visitorView.customer.candidateKey;
      const figure = stageGuestFigure(key, 'scene', 'scene-customer-art');
      return key && figure ? sceneGuestContour(key, figure.html, `<button type="button" class="sc-hotspot art-hotspot art-guest" data-action="scene-visit" data-arg="${esc(visitorView.visit.id)}" data-testid="hs-visit" data-key="hs-visit" aria-label="${esc(receptionAria)}"></button>`) : '';
    })()}
    ${visitorView === null ? '' : sceneArrival(ctx, visitorView.visit.id)}
    ${session}
  </div>`;

  return `<div class="scene" id="scene-main" data-testid="scene" data-art-placeholder="scene" data-layout="main-a-graybox-v1" role="main" tabindex="-1" data-phase="1" aria-label="荣记修理铺 · 店内（A 布局灰盒）">
    <div class="sc-bg">
      <div class="sc-room"></div>
      <div class="sc-backwall"></div>
      <div class="sc-rightwall"></div>
      <div class="sc-shop-sign" aria-hidden="true"><span>荣记修理铺</span><small>RONG KEE · REPAIR SHOP</small></div>
      <div class="sc-floor" aria-hidden="true"></div>
      <div class="sc-floor-grid" aria-hidden="true"></div>
      <div class="sc-floor-shadow" aria-hidden="true"></div>

      <div class="sc-entry" data-testid="scene-entry" aria-label="最左侧大门，门外是街口">
        <div class="sc-entry-street"></div>
        <div class="sc-entry-glow"></div>
        <div class="sc-entry-rain"></div>
        <div class="sc-entry-frame"></div>
        <span class="sc-entry-word">大门</span>
      </div>

      <div class="sc-toolwall" aria-hidden="true">
        <div class="sc-toolwall-board"></div>
        <i class="tool t1"></i><i class="tool t2"></i><i class="tool t3"></i><i class="tool t4"></i>
        <div class="sc-toolwall-shelf"></div>
      </div>

      <div class="sc-warehouse" data-testid="scene-warehouse" aria-hidden="true">
        <div class="sc-wh-sign"><b>仓库</b><small>WAREHOUSE</small></div>
        <div class="sc-wh-frame"></div>
        <div class="sc-wh-interior">
          <div class="sc-wh-beam b1"></div><div class="sc-wh-beam b2"></div>
          <div class="sc-wh-shelf s1"></div><div class="sc-wh-shelf s2"></div><div class="sc-wh-shelf s3"></div><div class="sc-wh-shelf s4"></div>
          <i class="crate c1"></i><i class="crate c2"></i><i class="crate c3"></i><i class="crate c4"></i><i class="crate c5"></i>
          <div class="sc-wh-lamp"></div>
        </div>
        <div class="sc-wh-spill"></div>
      </div>

      <div class="sc-machine${tuned ? ' is-tuned' : ''}" data-testid="scene-machine" data-art-placeholder="cabinet" aria-hidden="true">
        <div class="sc-machine-halo"></div>
        <div class="sc-cab-side"></div>
        <div class="sc-cab-face">
          <div class="sc-cab-wear"></div>
          <span class="sc-tuned-led" aria-hidden="true"></span>
          <div class="sc-marquee">
            <span class="sc-credit-window"><b class="num">${String(units).padStart(2, '0')}</b><small>押分</small></span>
            <div class="mq-text"><span class="mq-title">金果乐园</span><span class="mq-sub">1987</span></div>
            <span class="sc-credit-window"><b class="num">${esc(funds.available)}</b><small>可用</small></span>
          </div>
          <div class="sc-housing">
            <div class="sc-lamps" data-testid="scene-lamps">${lamps}</div>
            <div class="sc-screen" data-testid="scene-display">${display}</div>
          </div>
          <div class="sc-deck" aria-hidden="true">
            <div class="sc-deck-buttons">${'<i></i>'.repeat(8)}</div>
            <div class="sc-deck-side">
              <span class="sc-deck-start">开始</span>
              <span class="sc-deck-slot"><i></i>投币</span>
            </div>
          </div>
          <div class="sc-lower">
            <span class="sc-keyhole" aria-hidden="true"></span>
            <div class="payout">取果口</div>
            <span class="sc-coin-return" aria-hidden="true"></span>
            <div class="plate"><span>金果乐园</span><span>1987</span></div>
          </div>
          <div class="sc-cab-base"></div>
        </div>
      </div>
      <div class="sc-power-cable" aria-hidden="true"></div>
      <div class="sc-floor-coins" aria-hidden="true"><i></i><i></i><i></i></div>

      <div class="sc-bench" data-testid="scene-bench" aria-hidden="true">
        <div class="sc-bench-top"></div>
        <div class="sc-bench-leg l1"></div><div class="sc-bench-leg l2"></div>
        <div class="sc-bench-drawers"><i></i><i></i><i></i></div>
        <div class="sc-bench-mat"></div>
        <div class="sc-bench-tools"><i class="wrench"></i><i class="driver"></i><i class="box"></i></div>
      </div>

      <div class="sc-pegboard" aria-hidden="true">
        ${'<i></i>'.repeat(6)}
      </div>

      <div class="sc-counter" aria-label="接待柜台">
        <div class="sc-counter-top"></div>
        <div class="sc-counter-front"></div>
        <div class="sc-counter-edge"></div>
      </div>

      <div class="sc-char sc-char-${pose}" data-testid="scene-character" data-pose="${pose}" data-activity="${activity}" data-facing="${activity === 'greeting' ? 'customer' : pose === 'machine' ? 'machine' : 'workbench'}" aria-label="${esc(poseLabel)}">
        ${rongArt('sc-char-img', { label: poseLabel })}
      </div>
      ${visitor}

      <div class="sc-fruit-dish" data-testid="scene-fruit-dish" aria-label="柜台上的一只装饰果盘" aria-hidden="true">
        <span class="dish"></span><i class="fruit f1"></i><i class="fruit f2"></i><i class="fruit f3"></i>
      </div>

      <div class="sc-till" data-testid="scene-till">
        <span class="sc-till-label">可用</span>
        <b class="num" data-testid="available">${esc(funds.available)}</b>
        <small>冻结 <i class="num" data-testid="frozen">${esc(funds.frozen)}</i> · 总 <i class="num" data-testid="cash">${esc(funds.cash)}</i></small>
        ${coin === null ? '' : `<span class="sc-coin-fx ${coin.delta > 0 ? 'gain' : 'loss'}" data-key="coin-${coin.key}" aria-hidden="true">${esc(signedMoney(coin.delta, sc))}</span>`}
      </div>

      <div class="sc-nameplate" data-testid="nameplate" aria-label="柜台铜牌：阿荣 · 修理铺老板">
        <span class="avatar"><span class="sc-avatar-mark" aria-hidden="true">荣</span></span>
        <span class="id"><b>阿荣 · 修理铺老板</b><i class="stamp">荣记</i></span>
        <i class="rivet r1"></i><i class="rivet r2"></i><i class="rivet r3"></i><i class="rivet r4"></i>
      </div>

      <div class="sc-vignette"></div>
      <div class="sc-scanlines"></div>
      <div class="sc-grain"></div>
    </div>

    <h1 class="sr-only" tabindex="-1">荣记修理铺 · 店内</h1>

    <button type="button" class="sc-hotspot sc-machine-hit" data-action="nav" data-arg="machine" data-key="hs-machine" data-testid="hs-machine" data-rect="808,112,244,434" aria-label="打开水果机操作：${near ? '有订单快到期，' : ''}${pending !== null ? '正在开奖，' : ''}押分 ${units} 注">
      <span class="sc-hit-tag">01 水果机</span>
      <span class="sc-hit-sub">${pending !== null ? '开奖中…' : `${icon('coin')}投币开台`}</span>
    </button>

    <button type="button" class="sc-hotspot sc-door-hit" data-action="door-open" data-key="hs-door" data-testid="hs-door" data-rect="16,110,100,540" aria-label="打开大门：选择出门目的地">
      <span class="sc-hit-tag">00 大门</span>
      <span class="sc-hit-sub">街口杂货铺</span>
    </button>

    <button type="button" class="sc-hotspot sc-warehouse-hit" data-action="nav" data-arg="inventory" data-key="hs-warehouse" data-testid="hs-warehouse" data-rect="542,112,162,340" aria-label="打开库存：仓库门直达库存与搜箱状态">
      <span class="sc-hit-tag">02 仓库</span>
      <span class="sc-hit-sub">${esc(inventoryStatus)}</span>
    </button>

    <button type="button" class="sc-hotspot sc-reception-hit${visitorView === null ? '' : ' has-visitor'}" data-action="${receptionAction}"${receptionArg} data-key="hs-reception" data-testid="hs-reception" data-rect="292,245,170,120" aria-label="${esc(receptionAria)}">
      <span class="sc-hit-tag">03 接待</span>
      <span class="sc-hit-sub">${esc(receptionSub)}</span>
    </button>

    <!-- 稳定测试标识沿用 scene-order-note；入口已从门口便签迁到柜台手机，语义以 aria-label 为准。 -->
    <button type="button" class="sc-hotspot sc-phone ${note.cls}" data-action="nav" data-arg="orders" data-key="hs-orders" data-testid="scene-order-note" data-rect="470,356,64,88" aria-label="${esc(note.aria)}">
      <span class="sc-phone-body" aria-hidden="true">
        <span class="sc-phone-screen"><b>04</b><i></i></span>
        <span class="sc-phone-home"></span>
      </span>
      ${orderCount > 0 ? `<span class="sc-phone-badge" aria-hidden="true">${orderCount}</span>` : ''}
      <span class="sc-phone-label" aria-hidden="true">04 手机</span>
      <span class="sc-phone-bubble" aria-hidden="true"><b>${esc(note.who)}</b><span>${note.ask}</span><span>${esc(note.plead)}</span></span>
    </button>

    <button type="button" class="sc-hotspot sc-workshop-hit" data-action="nav" data-arg="workshop" data-key="hs-workshop" data-testid="hs-workshop" data-rect="1110,288,144,260" aria-label="机台改装：打开改装工作台">
      <span class="sc-hit-tag">05 改装</span>
      <span class="sc-hit-sub">${icon('wrench')}修理台</span>
    </button>

    <div class="sc-hud">
      <div class="sc-dialogue" data-testid="monologue">
        <span class="sc-portrait" aria-hidden="true"><svg class="sc-portrait-mark" viewBox="0 0 52 52" aria-hidden="true"><rect width="52" height="52" fill="#102224"/><circle cx="26" cy="19" r="9" fill="#d9a078" opacity=".85"/><path d="M8 52c2-13 10-20 18-20s16 7 18 20" fill="#1d312f"/><path d="M17 19c0-7 4-12 9-12s9 5 9 12" fill="#0f0d0c" opacity=".85"/></svg></span>
        <span class="sc-say">
          <span class="sc-who">${esc(say.who)}</span>
          <span class="sc-line">${esc(say.line)}</span>
          <span class="sc-hint">${esc(say.hint)}</span>
        </span>
      </div>
    </div>

    <div class="sc-corner">
      <span class="sc-save ${save.cls}">${icon(save.cls === 'ok' ? 'check' : 'lock')}<span data-testid="save-state">${esc(save.text)}</span></span>
      <nav class="sc-system" aria-label="系统">
        <button type="button" class="sc-sys sc-sys-settings" data-action="nav" data-arg="settings" data-key="sys-settings">设置</button>
        <button type="button" class="sc-sys sc-sys-recovery" data-action="nav" data-arg="recovery" data-key="sys-recovery">恢复</button>
        <button type="button" class="sc-sys sc-sys-help" data-action="nav" data-arg="help" data-key="sys-help" aria-keyshortcuts="?">帮助</button>
      </nav>
    </div>
    ${visitorView === null ? '' : sceneArrival(ctx, visitorView.visit.id)}

    ${session}
  </div>`;
}
