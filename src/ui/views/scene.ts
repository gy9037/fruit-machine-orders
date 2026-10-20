// R1 主画面：E「最后一局·夜」的场景壳（DR-009）。
// 场景只读当前 GameState：资金上收银机、目标上欠租单、订单上霞姐便签、身份上柜台铭牌，
// 屏幕内只留底部独白；所有操作仍走现有领域命令与抽屉里的页面，不在场景里重算规则。
// 概念板中的金额/订单/进度为虚构数据；这里全部换成真实状态或项目叙事目标。

import { ORDER_WARNING_MS } from '../../domain';
import type { GameState, Order } from '../../domain';
import { assetUrl, icon, img, symbolAsset } from '../assets';
import { available } from '../ctx';
import type { Ctx } from '../ctx';
import { duration, esc, fruitName, money, signedMoney, symbolName } from '../format';
import { demandLabel, demandOwned, orderTitle, saveStatus } from './shell';
import { ringPosition } from './machine';
import { renderSessionPage } from './system';

/** DR-009 第一阶段叙事目标：本季欠租 3,000 币（300000 最小单位）。R5 接入里程碑后改为存档值。 */
const RENT_TARGET_MINOR = 300_000;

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

const TEENS_SVG = `<svg viewBox="0 0 86 190" aria-hidden="true">
  <defs>
    <linearGradient id="sc-teen-a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1a1d"/><stop offset="1" stop-color="#050d0f"/></linearGradient>
    <linearGradient id="sc-teen-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1c1e"/><stop offset="1" stop-color="#040a0c"/></linearGradient>
  </defs>
  <ellipse cx="24" cy="186" rx="18" ry="3" fill="#03090a" opacity=".6"/>
  <path d="M15 92c-1-13 4-22 10-22s11 9 10 22l-2 34H17z" fill="url(#sc-teen-a)"/>
  <path d="M14 120h24l3 56h-8l-3-34-2 34h-8l-2-34-2 34H6z" fill="url(#sc-teen-a)"/>
  <circle cx="24" cy="62" r="14" fill="url(#sc-teen-b)"/>
  <path d="M9 60c0-9 7-16 15-16s15 7 15 16v4H9z" fill="#0a1517"/>
  <path d="M14 50h21l3 6H11z" fill="#162225"/>
  <path d="M13 56c1-7 5-11 10-12" stroke="#ff8fae" stroke-width="1.2" opacity=".55" fill="none"/>
  <path d="M38 96c3 8 3 18 1 26" stroke="#5fe0d6" stroke-width="1" opacity=".3" fill="none"/>
  <ellipse cx="65" cy="186" rx="17" ry="3" fill="#03090a" opacity=".6"/>
  <path d="M50 82c0-14 7-24 16-24s16 10 16 24l-2 38H52z" fill="url(#sc-teen-b)"/>
  <path d="M49 118h34l2 60h-9l-3-36-3 36h-9l-2-36-3 36h-9z" fill="url(#sc-teen-b)"/>
  <path d="M66 54c8 0 14 7 14 15 0 9-6 15-14 15-9 0-15-6-15-15 0-8 6-15 15-15z" fill="url(#sc-teen-b)"/>
  <path d="M51 61c0-9 6-15 15-15 8 0 14 6 14 15l-2 7c-3-8-7-12-12-12s-10 4-13 12z" fill="#0a1618"/>
  <path d="M48 88c-3 2-4 7-2 10" stroke="#ff8fae" stroke-width="1" opacity=".4" fill="none"/>
  <path d="M84 90c3 3 4 8 2 12" stroke="#5fe0d6" stroke-width="1" opacity=".3" fill="none"/>
  <path d="M80 130c2 10 1 22-2 30" stroke="#5fe0d6" stroke-width="1" opacity=".22" fill="none"/>
</svg>`;

const XIA_SVG = `<svg viewBox="0 0 104 176" aria-hidden="true">
  <defs>
    <linearGradient id="sc-xia-body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#263a3a"/><stop offset=".5" stop-color="#16282a"/><stop offset="1" stop-color="#0a1719"/></linearGradient>
    <linearGradient id="sc-xia-warm" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffb37a" stop-opacity=".34"/><stop offset=".55" stop-color="#ffb37a" stop-opacity=".04"/><stop offset="1" stop-color="#ffb37a" stop-opacity="0"/></linearGradient>
  </defs>
  <ellipse cx="52" cy="172" rx="34" ry="4" fill="#020708" opacity=".55"/>
  <path d="M20 84c-9 8-13 20-13 34l-2 52h94l-2-52c0-14-4-26-13-34-12-8-52-8-64 0z" fill="url(#sc-xia-body)"/>
  <path d="M20 84c-9 8-13 20-13 34l-2 52h94l-2-52c0-14-4-26-13-34-12-8-52-8-64 0z" fill="url(#sc-xia-warm)" opacity=".7"/>
  <path d="M84 88c8 10 12 24 12 38l-1 44H82l-2-44c0-12-3-22-9-30z" fill="#1c3031"/>
  <path d="M84 88c8 10 12 24 12 38" stroke="#ff6b9a" stroke-width="1.3" opacity=".45" fill="none"/>
  <circle cx="52" cy="42" r="22" fill="#0b1517"/>
  <g fill="#0b1517">
    <circle cx="34" cy="36" r="9"/><circle cx="42" cy="27" r="10"/><circle cx="54" cy="24" r="10"/>
    <circle cx="65" cy="30" r="9"/><circle cx="72" cy="41" r="8"/><circle cx="32" cy="48" r="8"/><circle cx="70" cy="54" r="7"/>
  </g>
  <path d="M38 42c-6 3-9 8-9 14 0 4 1 7 3 10-2 2-3 4-2 6 1 1 3 1 4 0 0 3 2 5 4 6 2 1 5 1 7-1 2-2 3-5 3-9V54c0-6-4-11-10-12z" fill="#a97550"/>
  <path d="M38 42c-6 3-9 8-9 14" stroke="#ffcf9a" stroke-width="1.5" opacity=".68" fill="none" stroke-linecap="round"/>
  <path d="M29 57c-2 1-2 3-1 4 1 1 2 1 3 0" fill="none" stroke="#ffcf9a" stroke-width="1" opacity=".5"/>
  <path d="M31 67c2 1 4 1 6 0" stroke="#5d3727" stroke-width="1" opacity=".55" fill="none"/>
  <path d="M40 84c4 5 8 7 12 7s8-2 12-7l5 7c-5 8-10 11-17 11s-12-3-17-11z" fill="#0a1517"/>
  <path d="M52 98v26" stroke="#0a1517" stroke-width="2" opacity=".7"/>
  <circle cx="52" cy="110" r="1.6" fill="#c49a5d" opacity=".65"/>
  <circle cx="52" cy="124" r="1.6" fill="#c49a5d" opacity=".55"/>
  <path d="M20 84c-9 8-13 20-13 34l-2 50" stroke="#ffb37a" stroke-width="2" opacity=".65" fill="none" stroke-linecap="round"/>
  <path d="M34 27c5-5 11-7 18-7" stroke="#ffcf9a" stroke-width="1.4" opacity=".5" fill="none" stroke-linecap="round"/>
  <path d="M66 27c5 3 8 7 10 12" stroke="#ff8fae" stroke-width="1.2" opacity=".4" fill="none" stroke-linecap="round"/>
  <circle cx="72" cy="54" r="2.2" fill="none" stroke="#d3a55e" stroke-width="1" opacity=".75"/>
  <path d="M86 90c8 10 12 24 12 38" stroke="#ff8fae" stroke-width="1.2" opacity=".35" fill="none"/>
</svg>`;

const FATHER_PHOTO_SVG = `<svg viewBox="0 0 68 68" aria-hidden="true">
  <defs>
    <linearGradient id="sc-sepia" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a67c4d"/><stop offset="1" stop-color="#4b3320"/></linearGradient>
    <radialGradient id="sc-photo-light"><stop offset="0" stop-color="#f6d7a0" stop-opacity=".55"/><stop offset="1" stop-color="#f6d7a0" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="68" height="68" fill="url(#sc-sepia)"/>
  <rect width="68" height="68" fill="url(#sc-photo-light)"/>
  <rect y="44" width="68" height="24" fill="#2f2013" opacity=".7"/>
  <path d="M10 68c2-13 10-19 24-19s23 6 25 19z" fill="#2c2118"/>
  <path d="M27 49h15v10H27z" fill="#8f6440"/>
  <path d="M22 50c2-7 6-10 12-10s10 3 12 10z" fill="#3a2c1e"/>
  <circle cx="34" cy="35" r="10" fill="#b98558"/>
  <path d="M23 33c0-7 5-11 11-11s11 4 11 11v2H23z" fill="#2b2118"/>
  <path d="M23 33h22l1 3H22z" fill="#1d1611"/>
  <path d="M31 43c2 1 4 1 6 0" stroke="#5f3a28" stroke-width="1" fill="none" opacity=".5"/>
  <rect x="3" y="3" width="62" height="62" fill="none" stroke="#24170d" stroke-width="1" opacity=".5"/>
</svg>`;

function sceneLamps(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  const landed = anim !== null ? (anim.phase === 'run' ? null : anim.cell) : pending === null ? (last?.stops[0] ?? null) : null;
  return ctx.config.machine.cells
    .map((cell) => {
      const pos = ringPosition(cell.index);
      const bet = s.machine.bets[cell.symbolId] ?? 0;
      const running = anim?.phase === 'run' && anim.cell === cell.index;
      const hit = landed === cell.index;
      const cls = ['sc-lamp', bet > 0 ? 'on' : '', hit ? 'hot' : '', running ? 'run' : ''].filter(Boolean).join(' ');
      const art = img(symbolAsset(cell.symbolId), 'sc-lamp-img') || `<span class="sc-lamp-fallback">${esc(symbolName(cell.symbolId).slice(0, 1))}</span>`;
      return `<i class="${cls}" style="grid-area:${pos.row}/${pos.col}">${art}${bet > 0 ? '<b class="sc-lamp-dot"></b>' : ''}</i>`;
    })
    .join('');
}

function sceneDisplay(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  if (pending !== null) {
    const label = anim?.phase === 'land' ? '停灯' : anim?.phase === 'static' ? '开奖中' : '灯在转';
    return `<span class="sc-screen-big">${esc(label)}</span><span class="sc-screen-small">本局 ${money(pending.cost, ctx.scale)} 币 · 结果入库中</span>`;
  }
  const last = s.machine.lastSpin;
  if (last === null) {
    return '<span class="sc-screen-big">待启动</span><span class="sc-screen-small">点机台 · 先押分</span>';
  }
  const hit = last.base[0];
  const fruit = Object.keys(last.fruitGrant)[0];
  const qty = fruit === undefined ? 0 : (last.fruitGrant[fruit] ?? 0);
  const body =
    hit === undefined || hit.bet === 0
      ? `<span class="sc-screen-big">未中</span><span class="sc-screen-small">落在${esc(symbolName(hit?.symbolId ?? ''))}，未押</span>`
      : `<span class="sc-screen-big">${esc(symbolName(hit.symbolId))} ×${hit.multiplier}</span><span class="sc-screen-small">${esc(fruitName(fruit ?? ''))} +${qty}</span>`;
  return body;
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
    return { who: '订单板', ask: '进度未加载', plead: '先恢复存档', aria: '订单板：进度未加载', cls: 'muted' };
  }
  const active = activeOrder(s);
  if (active !== null) {
    const ready = active.demands.every((d) => demandOwned(s, d) >= d.qty);
    const near = (active.remainingMs ?? 0) <= ORDER_WARNING_MS;
    const lines = active.demands.slice(0, 2).map((d) => `${esc(demandLabel(ctx, d))} ${demandOwned(s, d)}/${d.qty}`);
    const more = active.demands.length > 2 ? ` 等 ${active.demands.length} 项` : '';
    const ask = `${lines.join(' · ')}${more}`;
    const pleading = `${ready ? '够了，可以交单' : '还没凑齐'} · 剩 ${duration(active.remainingMs ?? 0)}${near ? ' · 快到期' : ''}${s.boxes !== null ? ' · 搜箱暂停' : ''}`;
    const others = s.orders.active.length - 1;
    const moreAria = others > 0 ? `；另有 ${others} 单履约中` : '';
    return {
      who: orderTitle(active),
      ask,
      plead: pleading,
      aria: `${orderTitle(active)}：${ask}；${pleading}${moreAria}。打开订单板`,
      cls: `${ready ? 'ok' : 'short'}${near ? ' near' : ''}`,
    };
  }
  const offered = s.orders.offered.length;
  if (offered > 0) {
    return { who: '订单板', ask: `有 ${offered} 张单子等着`, plead: '接一张，今晚就有活干', aria: `订单板：有 ${offered} 张待接订单。打开订单板`, cls: 'idle' };
  }
  return { who: '订单板', ask: '今晚还没有单子', plead: '先开一局，等客人上门', aria: '订单板：今晚还没有单子。打开订单板', cls: 'idle' };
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
  if (s === null) return { who: '阿荣', line: '进度还没加载。', hint: status.mode === 'recovery' ? '先看看恢复页' : '等一等' };
  if (status.mode === 'save-failed') return { who: '阿荣', line: '账本没能落笔——先让进度存下来。', hint: '在横幅里重试保存' };
  if (status.mode === 'readonly') return { who: '阿荣', line: '这一页只是账本的副本。', hint: '另一个标签页正在经营' };
  if (status.mode === 'verify') return { who: '阿荣', line: '先核对账本，别急着开下一局。', hint: '在横幅里核对存档' };
  const active = activeOrder(s);
  if (active !== null) {
    const ready = active.demands.every((d) => demandOwned(s, d) >= d.qty);
    if ((active.remainingMs ?? 0) <= ORDER_WARNING_MS) return { who: '阿荣', line: '这单快到期了，先把货凑齐。', hint: '点门口的便签' };
    if (ready) return { who: '阿荣', line: '货齐了，可以交单。', hint: '点门口的便签' };
    return { who: '阿荣', line: '先把这单的货凑齐。', hint: '点门口的便签看缺口' };
  }
  if (s.boxes !== null) return { who: '阿荣', line: '箱子还开着，履约计时停着。', hint: '去搜箱' };
  if (s.machine.pendingSpin !== null) return { who: '阿荣', line: '灯还在转，等它停。', hint: '离开机台也不会取消结算' };
  const fruits = Object.values(s.inventory.fruits).reduce((a, b) => a + b, 0);
  if (fruits > 0 && s.orders.offered.length === 0) return { who: '阿荣', line: `今天收了 ${fruits} 个水果。`, hint: '留着交单，或去库存回收' };
  return { who: '阿荣', line: '再一次，就能把欠老陈的钱还上。', hint: '先给机台押分' };
}

/** 主画面。`data-phase` 是 R5 三阶段亮度的视觉钩子；R1 固定为 1，不接经济状态。 */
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
  const rentText = (RENT_TARGET_MINOR / sc).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const session = s === null ? `<div class="sc-session" data-testid="scene-session">${renderSessionPage(ctx)}</div>` : '';

  return `<div class="scene" id="scene-main" data-testid="scene" data-art-placeholder="scene" role="main" tabindex="-1" data-phase="1" aria-label="荣记游戏机 · 雨夜">
    <div class="sc-bg">
      <div class="sc-wall"></div>
      <div class="sc-seams"></div>
      <div class="sc-damp d1"></div><div class="sc-damp d2"></div><div class="sc-damp d3"></div>

      <div class="sc-ceiling"></div>
      <div class="sc-beam b1"></div><div class="sc-beam b2"></div>
      <div class="sc-pipe p1"></div><div class="sc-pipe p2"></div>
      <div class="sc-wire w1"></div><div class="sc-wire w2"></div>

      <div class="sc-fan" aria-hidden="true"><div class="rod"></div><div class="blades"></div><div class="canopy"></div><div class="hub"></div></div>

      <div class="sc-floor"></div>
      <div class="sc-floor-grid"></div>
      <div class="sc-floor-shadow"></div>
      <div class="sc-floor-warm"></div>
      <div class="sc-floor-wet"></div>

      <div class="sc-door" aria-label="玻璃门口，外面在下雨">
        <div class="sc-street">
          <div class="sc-bldg b1"></div><div class="sc-bldg b2"></div><div class="sc-bldg b3"></div><div class="sc-bldg b4"></div>
          <i class="sc-lit lw1"></i><i class="sc-lit lw2"></i><i class="sc-lit lw3"></i><i class="sc-lit lw4"></i>
          <div class="sc-street-lamp"></div>
          <div class="sc-street-neon">夜<br>宵</div>
          <div class="sc-street-neon cool">冰<br>室</div>
          <div class="sc-stall" aria-hidden="true"><div class="awning"></div><div class="win"></div><div class="bulbs"></div><div class="crates"><i></i><i></i><i></i></div></div>
          <div class="sc-teens" aria-label="门口两个围观少年剪影">${TEENS_SVG}</div>
          <div class="sc-rain"></div><div class="sc-rain far"></div><div class="sc-fog"></div>
        </div>
        <div class="sc-glass"></div>
        <div class="sc-glass-neon"></div><div class="sc-glass-neon cool"></div>
        <div class="sc-mullion"></div><div class="sc-rail"></div><div class="sc-kick"></div><div class="sc-handle"></div>
        <div class="sc-open">营业中</div>
      </div>
      <div class="sc-threshold"></div>
      <div class="sc-neon-spill"></div>

      <div class="sc-neon" aria-label="荣记游戏机霓虹招牌">
        <div class="sc-neon-text">荣记游戏机</div>
        <div class="sc-neon-sub">RONG KEE · GAME CENTER</div>
      </div>

      <div class="sc-rent-glow"></div>
      <div class="sc-rent" data-testid="rent-notice" role="note" aria-label="催缴通知：本季欠租 ${esc(rentText)} 币，月底前结清，否则收回铺面">
        <h2>催缴通知</h2>
        <p class="to">荣记游戏机 · 陈记物业</p>
        <p class="row"><span>本季欠租</span><b>${esc(rentText)} 币</b></p>
        <p class="due">月底前结清，<br>否则收回铺面。</p>
        <span class="stamp">欠</span>
      </div>

      <div class="sc-photo" aria-label="父亲照片，爸 · 1987">
        <div class="pic">${FATHER_PHOTO_SVG}</div>
        <div class="cap">爸 · 1987</div>
      </div>

      <div class="sc-poster" aria-label="金果乐园旧海报，1994">
        <h3>金果乐园</h3>
        <div class="yr">1994 · 荣记</div>
        <div class="art"><div class="sun"></div>${img(symbolAsset('apple'), 'poster-apple')}<div class="mini-cab"></div></div>
        <div class="tagline">一晚八局，局局有果</div>
        <div class="tear"></div>
      </div>

      <div class="sc-shelf" aria-label="架子上两台不再亮的旧机柜">
        <div class="dead-cab c1"><span class="btn"></span></div>
        <div class="dead-cab c2"><span class="btn"></span></div>
        <div class="tin"></div>
        <div class="shelf-board"></div>
        <div class="sc-ledger-book" aria-hidden="true"><span>账本</span></div>
      </div>
      <button type="button" class="sc-shelf-hit" data-action="nav" data-arg="inventory" data-key="hs-inventory" data-testid="hs-inventory" aria-label="打开库存账本">
        <span>库存账本</span>
      </button>

      <div class="sc-counter" aria-label="收银台">
        <div class="counter-top"></div>
        <div class="counter-front"></div>
      </div>

      <div class="sc-register" aria-label="收银机">
        <div class="reg-body"></div>
        <div class="sc-reg-screen">
          <b class="num" data-testid="available">${esc(funds.available)}</b>
          <span class="sc-reg-label">可用</span>
          <small class="sc-reg-sub">冻结 <i class="num" data-testid="frozen">${esc(funds.frozen)}</i> · 总 <i class="num" data-testid="cash">${esc(funds.cash)}</i></small>
        </div>
        ${coin === null ? '' : `<span class="sc-coin-fx ${coin.delta > 0 ? 'gain' : 'loss'}" data-key="coin-${coin.key}" aria-hidden="true">${esc(signedMoney(coin.delta, sc))}</span>`}
        <div class="reg-keys">${'<i></i>'.repeat(14)}</div>
        <div class="reg-brand">荣记 · 收银</div>
        <div class="roll"></div>
      </div>
      <div class="sc-coins" aria-hidden="true"><i></i><i></i><i></i></div>

      <div class="sc-jar" aria-label="贴着房租标签的硬币罐">
        <div class="jar-lid"></div>
        <div class="jar-glass"><div class="jar-coins"></div><div class="jar-shine"></div></div>
        <div class="jar-label">房租</div>
      </div>

      <div class="sc-banker" aria-hidden="true"><div class="glow"></div><div class="shade"></div><div class="stem"></div><div class="base"></div></div>

      <div class="sc-nameplate" data-testid="nameplate" aria-label="柜台铜牌：阿荣 · 修机师">
        <span class="avatar"><span class="sc-avatar-mark" aria-hidden="true">荣</span></span>
        <span class="id"><b>阿荣 · 修机师</b><i class="stamp">荣记</i></span>
        <i class="rivet r1"></i><i class="rivet r2"></i><i class="rivet r3"></i><i class="rivet r4"></i>
      </div>

      <div class="sc-stool" aria-label="一张红色塑料凳"><div class="seat"></div><div class="leg l1"></div><div class="leg l2"></div><div class="leg l3"></div></div>

      <div class="sc-machine${tuned ? ' is-tuned' : ''}" data-testid="scene-machine" data-art-placeholder="cabinet" aria-hidden="true">
        <div class="sc-machine-halo"></div>
        <div class="sc-cab-side"></div>
        <div class="sc-cab-face">
          <div class="sc-cab-wear"></div>
          <span class="sc-tuned-led" aria-hidden="true"></span>
          <div class="sc-marquee">
            <span class="sc-credit-window"><b class="num">${String(units).padStart(2, '0')}</b><small>押分</small></span>
            <div class="mq-text"><span class="mq-title">荣记</span><span class="mq-sub">FRUIT · 01</span></div>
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
            <div class="sc-deck-label">押分 · 开始</div>
          </div>
          <div class="sc-lower">
            <span class="sc-keyhole" aria-hidden="true"></span>
            <div class="payout">取果口</div>
            <span class="sc-coin-return" aria-hidden="true"></span>
            <div class="plate"><span>荣记游戏机</span><span>01</span></div>
          </div>
          <div class="sc-cab-base"></div>
        </div>
      </div>
      <div class="sc-power-cable" aria-hidden="true"></div>
      <div class="sc-floor-coins" aria-hidden="true"><i></i><i></i><i></i></div>

      <div class="sc-char-rim"></div>
      <div class="sc-char-shadow"></div>
      <div class="sc-char" data-art-placeholder="character" aria-label="阿荣，背身站在机台前">
        ${rongArt('sc-char-img', { label: '阿荣，修机师，背身站在机台前' })}
      </div>

      <div class="sc-pendant" aria-hidden="true"><div class="cable"></div><div class="halo"></div><div class="shade"></div><div class="bulb"></div></div>
      <div class="sc-light-cone"></div>
      <div class="sc-dust"></div>

      <div class="sc-xia-glow"></div>
      <div class="sc-xia" aria-label="霞姐，五十岁上下，短卷发，开衫，站在门口">${XIA_SVG}</div>

      <button type="button" class="sc-note ${note.cls}" data-action="nav" data-arg="orders" data-key="hs-orders" data-testid="scene-order-note" aria-label="${esc(note.aria)}">
        <span class="note-who">${esc(note.who)}</span>
        <span class="note-ask">${note.ask}</span>
        <span class="note-plead">${esc(note.plead)}</span>
        ${orderCount > 1 ? `<span class="note-more">另有 ${orderCount - 1} 单履约中</span>` : ''}
        <span class="note-ring"></span><span class="note-fold"></span>
      </button>

      <div class="sc-puddle"></div><div class="sc-wet-track"></div><div class="sc-reflect"></div>
    </div>

    <div class="sc-vignette"></div>
    <div class="sc-scanlines"></div>
    <div class="sc-grain"></div>

    <h1 class="sr-only" tabindex="-1">荣记游戏机 · 机台</h1>

    <div class="sc-corner">
      <span class="sc-save ${save.cls}">${icon(save.cls === 'ok' ? 'check' : 'lock')}<span data-testid="save-state">${esc(save.text)}</span></span>
      <nav class="sc-system" aria-label="系统">
        <button type="button" data-action="nav" data-arg="recovery" data-key="sys-recovery">${icon('recycle')}恢复</button>
        <button type="button" data-action="nav" data-arg="settings" data-key="sys-settings">设置</button>
        <button type="button" data-action="nav" data-arg="help" data-key="sys-help" aria-keyshortcuts="?">${icon('info')}帮助</button>
      </nav>
    </div>

    <button type="button" class="sc-machine-hit" data-action="nav" data-arg="machine" data-key="hs-machine" data-testid="hs-machine" aria-label="打开机台操作：${near ? '有订单快到期，' : ''}${pending !== null ? '正在开奖，' : ''}押分 ${units} 注">
      <span class="sc-machine-label">${pending !== null ? '开奖中…' : `${icon('coin')}投币开台`}</span>
    </button>

    <nav class="sc-counter-menu" aria-label="经营">
      <button type="button" data-action="nav" data-arg="shop" data-key="hs-shop" data-testid="hs-shop">${icon('plus')}箱子</button>
      <button type="button" data-action="nav" data-arg="search" data-key="hs-search" data-testid="hs-search">${icon('info')}搜箱${box !== null ? `<b>${box.status === 'opening' ? '开箱' : `${box.revealIndex}/${box.entries.length}`}</b>` : ''}</button>
      <button type="button" data-action="nav" data-arg="workshop" data-key="hs-workshop" data-testid="hs-workshop">${icon('wrench')}改装</button>
    </nav>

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

    ${session}
  </div>`;
}
