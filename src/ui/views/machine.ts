// 机台：24 灯 7×7 外环、8 项下注卡、扣款预览、启动与结算明细（03-ui-ux.md §4；04-art.md §5 跑灯／停灯／水果弹出）。
// 结果只读 pendingSpin／lastSpin；跑灯只是表现，发奖由 CompleteSpin 命令提交。
// #120 机台分账：投币换机台分、押分只扣整数分；余额、可押整数分、还差金额都读领域 creditBalance／coinsNeeded，UI 不另算。

import { betCost, coinsNeeded, creditBalance, currentModifiers, scaleFloor } from '../../domain';
import type { CreditBalance, GameState, PendingSpin, SpinRecord } from '../../domain';
import { assetUrl, fruitIcon, icon, img, symbolAsset } from '../assets';
import { betPresetTarget } from '../bets';
import type { BetPresetKind } from '../bets';
import { available, dryRun, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, exactMoney, fractionText, fruitName, instanceLabel, money, ratioText, SLOT_NAMES, symbolName } from '../format';
import { BASKET_NAME, fruitList, mainFruits, symbolFruits, symbolRewardName, visibleFruits } from '../fruits';
import { renderFirstRepair } from './first-repair';
import { artDigits, pageArt } from '../page-art';

/** 格位序号 → 7×7 外环坐标（顺时针：上 7、右 5、下 7、左 5）。格位排列是项目配置顺序，不代表原机布局。 */
export function ringPosition(i: number): { row: number; col: number } {
  if (i <= 6) return { row: 1, col: i + 1 };
  if (i <= 11) return { row: i - 5, col: 7 };
  if (i <= 18) return { row: 7, col: 7 - (i - 12) };
  return { row: 7 - (i - 18), col: 1 };
}

// #139 PC 整页构图：机台页是固定 1586×992 设计像素舞台（C-open-space），分层件按 manifest source_rect 原坐标摆放；
// 文字、数值、按钮都是实时 DOM。缺图（公开构建／测试）时同一坐标保留原生回退底色。
type Rect = readonly [number, number, number, number];
const at = ([x, y, w, h]: Rect): string => `style="--x:${x};--y:${y};--w:${w};--h:${h}"`;
/** 设计坐标层：只输出存在的资源；`at` 由 CSS 换成绝对定位。 */
function layer(id: string, rect: Rect, cls = ''): string {
  const url = assetUrl(id);
  return url === null ? '' : `<img src="${esc(url)}" class="page-art at ${esc(cls)}" ${at(rect)} data-asset-id="${esc(id)}" alt="" aria-hidden="true" draggable="false">`;
}
/** C03-L01／F02-L01 干净层的设计坐标（manifest source_rect）。 */
const LAYERS: Record<string, Rect> = {
  'C03-L01-ivory-rail-left': [773, 194, 20, 510],
  'C03-L01-ivory-rail-right': [1394, 194, 20, 510],
  'C03-L01-blue-rail-left': [793, 194, 20, 510],
  'C03-L01-blue-rail-right': [1374, 194, 20, 510],
  'C03-L01-lamp-outer-rim': [809, 190, 581, 520],
  'C03-L01-marquee': [930, 26, 340, 72],
  'C03-L01-readout-rim-left': [832, 124, 246, 65],
  'C03-L01-readout-rim-right': [1114, 124, 247, 65],
  'C03-L01-control-deck': [785, 709, 625, 90],
  'C03-L01-bet-deck': [783, 800, 624, 166],
  'C03-L01-lower-crossbar': [778, 965, 630, 27],
};
const READOUT_L: Rect = [836, 129, 237, 54];
const READOUT_R: Rect = [1118, 129, 237, 54];
/** #139 投币口嵌入右侧柜板；整幅同机编辑图只显示侧板区域，保持正面结构件。 */
const COIN_HIT: Rect = [1408, 457, 60, 170];
/** 左中账单纸：独立纸纹，避免复制结果纸的钉眼与折痕。 */
const LEDGER: Rect = [138, 347, 543, 162];
const FUNC_RECT: Record<string, Rect> = {
  uniform: [808, 718, 88, 74], fruit: [897, 718, 83, 74], high: [983, 718, 82, 74], last: [1068, 718, 85, 74], clear: [1154, 718, 83, 74], spin: [1240, 718, 145, 74],
};
/** 押分模块的图案烘焙在原画上，模块位置跟随美术顺序（左→右），不是配置顺序。 */
const BET_ORDER = ['bar', 'seven', 'star', 'watermelon', 'bell', 'papaya', 'orange', 'apple'];
/** 押分模块与场景押分数码的左→右顺序：美术烘焙顺序优先，配置里新增的图案排在后面。 */
export function betOrder(ctx: Ctx): string[] {
  const rank = (id: string) => (BET_ORDER.includes(id) ? BET_ORDER.indexOf(id) : BET_ORDER.length);
  return ctx.config.machine.symbols.map((sym) => sym.id).sort((x, y) => rank(x) - rank(y));
}
/** 24 灯象牙格（symbol-tile 原坐标）：起点 818,197，节距 79.83×72.25，格 76×69。 */
const lampRect = (row: number, col: number): Rect => [Math.round(818 + (col - 1) * 79.83), Math.round(197 + (row - 1) * 72.25), 76, 69];
const TILE: Record<string, string> = { apple: 'apple', orange: 'orange', papaya: 'papaya', bell: 'bell', watermelon: 'watermelon', star: 'star', seven: 'seven', bar: 'bar' };

function multipliersOf(ctx: Ctx, symbolId: string): number[] {
  return [...new Set(ctx.config.machine.cells.filter((c) => c.symbolId === symbolId).map((c) => c.multiplier))].sort((a, b) => a - b);
}


function lamps(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  // 停灯／减少动态：亮最终格；无动画且已入库：保留上局落点；跑灯中只亮路径当前格。
  const landed = anim !== null ? (anim.phase === 'run' ? null : anim.cell) : pending === null ? (last?.stops[0] ?? null) : null;
  const frameDisabled = ctx.block !== null;
  return ctx.config.machine.cells
    .map((cell) => {
      const pos = ringPosition(cell.index);
      const bet = s.machine.bets[cell.symbolId] ?? 0;
      const running = anim?.phase === 'run' && anim.cell === cell.index;
      const hit = landed === cell.index;
      const state = hit ? 'hit' : frameDisabled ? 'disabled' : bet > 0 ? 'selected' : 'default';
      const name = symbolName(cell.symbolId);
      const label = `第 ${cell.index + 1} 格 ${name} ×${cell.multiplier}${bet > 0 ? '，已押' : ''}${hit ? '，本局落点' : ''}`;
      const tile = TILE[cell.symbolId] === undefined ? null : assetUrl(`symbol-tile-${TILE[cell.symbolId]}`);
      return `<div class="lamp at lamp-${state}${running ? ' running' : ''}" data-key="lamp-${cell.index}" ${at(lampRect(pos.row, pos.col))} role="img" aria-label="${esc(label)}" title="${esc(label)}">
        ${tile === null ? `${img(assetUrl(`lamp-${state}`), 'lamp-bg')}${img(symbolAsset(cell.symbolId), 'lamp-symbol')}` : img(tile, 'lamp-tile')}
        <span class="lamp-name">${esc(name)}</span>
        <span class="lamp-mult num">×${cell.multiplier}</span>
      </div>`;
    })
    .join('');
}

function centerDisplay(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  // L01-C：中央只做静态果画与状态，不放金额、押分或结果数字；最近一局在左侧短卡。
  const big =
    pending !== null
      ? anim?.phase === 'land'
        ? '停灯 · 入库中'
        : anim?.phase === 'static'
          ? '开奖中（减少动态）'
          : '开奖中…'
      : last !== null
        ? '本局已入库'
        : '待启动';
  const small = pending !== null ? '结果自动入库 · 明细见左侧' : last !== null ? '最近一局见左侧短卡' : '押中对应图案才计奖';
  const painting = assetUrl('C03-L01-fruit-painting') === null;
  return `${layer('C03-L01-fruit-window-rim', [890, 267, 406, 367])}${layer('C03-L01-fruit-painting', [900, 277, 386, 345])}
  <div class="display at${painting ? ' no-art' : ''}" data-testid="machine-display" ${at([900, 277, 386, 345])}>
    ${painting ? `<span class="display-art" aria-hidden="true">${fruitIcon('apple', fruitName('apple'), 30) + fruitIcon('orange', fruitName('orange'), 30) + fruitIcon('watermelon', fruitName('watermelon'), 30)}</span>` : ''}
    <span class="display-big">${esc(big)}</span>
    <span class="display-small">${esc(small)}</span>
  </div>`;
}

/** L01-C 左上结果纸（138,190,543,147）：只读 pendingSpin／lastSpin；完整字段仍由 settlementDetail 在弹层展示。
 *  左：本局入库水果图标；中：结果主行／状态／交易；虚线右：本次扣分与“查看明细”。 */
function resultCard(ctx: Ctx, s: GameState): string {
  const sc = ctx.scale;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  let tag = '尚无记录';
  let summary = '尚无开奖记录';
  let meta = '押分后启动，停灯后在此显示最近一局。';
  let charge = '';
  let txn = '';
  let mark = '';
  let canDetail = false;
  let disabledReason = '尚无开奖记录';

  if (pending !== null) {
    tag = '待入库';
    summary = '开奖中，等待停灯';
    txn = pending.spinId;
    meta = '停灯后显示本局明细';
    charge = spinCharge(pending, sc);
    disabledReason = '开奖中，停灯后可查看明细';
  } else if (last !== null) {
    tag = '已入库';
    canDetail = true;
    txn = last.spinId;
    charge = spinCharge(last, sc);
    const wins = last.base.filter((h) => h.rawScore > 0);
    if (wins.length === 0) {
      const where = last.base.map((h) => symbolName(h.symbolId)).join('、');
      summary = '未中已押项';
      meta = `落在${esc(where)}，本次未押该项，获得 0 水果`;
      const first = last.base[0];
      mark = first === undefined ? '' : img(symbolAsset(first.symbolId), 'mc-record-symbol');
    } else {
      const grants = Object.entries(last.fruitGrant).filter(([, qty]) => qty > 0);
      summary =
        grants.length > 0
          ? grants.map(([fruit, qty]) => `${fruitName(fruit)} +${qty}`).join(' · ')
          : '本局不足整果，奖励计入尾数';
      const top = [...grants].sort((x, y) => y[1] - x[1])[0];
      mark = top === undefined ? img(symbolAsset(wins[0]!.symbolId), 'mc-record-symbol') : fruitIcon(top[0], fruitName(top[0]), 96);
      const hits = last.base
        .filter((h) => h.bet > 0)
        .map((h) => `第${h.cellIndex + 1}格 ${symbolName(h.symbolId)}×${h.multiplier} · 押${h.bet}注`)
        .join('；');
      meta = esc(hits);
    }
  }
  // 扣分说明拆成“本次扣 N 分”与“（每分 R 币）”两行，适配虚线右侧窄栏；交易号放在扣分下方。
  const cut = charge.indexOf('（');
  const chargeHtml = charge === '' ? '本次未扣分' : cut < 0 ? `本次${esc(charge)}` : `<span>本次${esc(charge.slice(0, cut))}</span><span>${esc(charge.slice(cut))}</span>`;
  return `<section class="mc-record at" data-testid="mc-record" aria-labelledby="result-h" ${at([138, 190, 543, 147])}>
    ${pageArt('machine-result-paper', 'mc-paper-art')}
    <div class="mc-record-mark" aria-hidden="true">${mark}</div>
    <div class="mc-record-main">
      <h2 id="result-h" class="sr-only">本局结算</h2>
      <p class="mc-result-summary${summary.includes(' · ') ? ' multi' : ''}" data-testid="mc-result-summary">${esc(summary)}</p>
      <p class="mc-tag" data-tag="${esc(tag)}">${tag === '已入库' ? icon('check') : ''}${esc(tag)}</p>
      <p class="mc-result-meta" data-testid="mc-result-meta">${meta}</p>
    </div>
    <div class="mc-result-foot">
      <p class="mc-result-charge">${chargeHtml}</p>
      ${txn === '' ? '' : `<p class="mc-result-txn">交易 <span class="num">${esc(txn)}</span></p>`}
      <button type="button" class="mc-detail-btn" data-action="machine-detail" data-testid="machine-detail"${canDetail ? '' : ` disabled title="${esc(disabledReason)}"`}>查看明细 ›</button>
    </div>
  </section>`;
}

/** 本局扣费文字：机台分开奖为“扣 N 分（每分 R 币）”，旧钱包扣注局（含迁移前待开奖）为“已扣款 X 币”。 */
function spinCharge(spin: PendingSpin, sc: number): string {
  if (spin.credit === null) return `扣款 ${money(spin.cost, sc)} 币`;
  return `扣 ${spin.credit.bet} 分（每分 ${exactMoney(spin.credit.rate, sc)} 币）`;
}

const LAYER_NAMES: Record<string, string> = { cost: '费用', credit_cost: '每分成本', yield: '奖励' };

export function settlementDetail(ctx: Ctx, s: GameState, last: SpinRecord): string {
  const sc = ctx.scale;
  const bets = Object.entries(last.betSnapshot).filter(([, v]) => v > 0);
  const mods = last.modifiersApplied;
  const charge =
    last.credit === null
      ? `<dt>扣款</dt><dd><span class="num">${money(last.cost, sc)}</span> 币（从钱包扣注）</dd>`
      : `<dt>机台扣分</dt><dd data-testid="settle-credit"><span class="num">${last.credit.bet}</span> 分 × 每分 <span class="num">${exactMoney(last.credit.rate, sc)}</span> 币 = <span class="num">${exactMoney({ num: last.credit.bet * last.credit.rate.num, den: last.credit.rate.den }, sc)}</span> 币机台金币（钱包不变）</dd>`;
  const rows: string[] = [
    `<dt>交易编号</dt><dd class="num">${esc(last.spinId)}</dd>`,
    `<dt>押分快照</dt><dd>${bets.length === 0 ? '无' : bets.map(([sym, v]) => `${esc(symbolName(sym))} ${v} 注`).join('、')}</dd>`,
    charge,
  ];
  // 逐个命中格展示（当前特殊奖关闭时只有一格；多格时按记录顺序列出，结果仍只读 lastSpin）。
  for (const [i, hit] of last.base.entries()) {
    const tag = last.base.length > 1 ? ` ${i + 1}` : '';
    rows.push(`<dt>命中格${tag}</dt><dd data-testid="hit-${i}">第 ${hit.cellIndex + 1} 格 ${esc(symbolName(hit.symbolId))} ×${hit.multiplier} · ${hit.bet > 0 ? `已押 ${hit.bet} 注` : '<b>未押</b>'}</dd>`);
    rows.push(`<dt>原得分${tag}</dt><dd><span class="num">${hit.bet} × ${hit.multiplier} = ${hit.rawScore}</span> 分</dd>`);
  }
  // 奖励只读本局快照（#103）：水果来自 valueAfterModifiers／fruitGrant，不按当前图案映射推导，
  // 因此迁移前旧局（如铃铛→梨）与四果篮新局都按当时结果展示。
  const fruits = ctx.config.fruits.map((f) => f.id).filter((id) => Object.hasOwn(last.valueAfterModifiers, id) || Object.hasOwn(last.fruitGrant, id));
  const winning = [...new Set(last.base.filter((h) => h.rawScore > 0).map((h) => symbolName(h.symbolId)))];
  if (fruits.length === 0) {
    const where = last.base.map((h) => symbolName(h.symbolId)).join('、');
    rows.push(`<dt>结果</dt><dd>落在${esc(where)}，本次未押该项，获得 0 水果</dd>`);
  } else {
    const legacy = last.configId !== ctx.config.key;
    const basket = fruits.length > 1 || (!legacy && last.base.some((h) => h.rawScore > 0 && symbolFruits(ctx.config, h.symbolId).length > 1));
    const target = basket ? `${BASKET_NAME}（${fruitList(fruits)}）` : fruitList(fruits);
    rows.push(`<dt>映射</dt><dd data-testid="settle-map">${esc(winning.join('、'))} → ${esc(target)}${legacy ? '（迁移前规则，按当时结果）' : ''}</dd>`);
    if (basket) {
      const hit = last.base.find((h) => h.rawScore > 0);
      const order = (hit === undefined ? [] : symbolFruits(ctx.config, hit.symbolId)).map(fruitName).join('→');
      rows.push(`<dt>果篮分配</dt><dd>本局新增价值（每分 ${money(ctx.config.machine.scoreToFruit.scoreValueMinor, sc)} 币，含组件修正）等分；不能整除时余数按${esc(order)}顺序各补 ${money(1, sc)} 币，未分到价值的水果不列出</dd>`);
    }
  }
  for (const fruit of fruits) {
    const price = ctx.config.fruits.find((f) => f.id === fruit)?.priceMinor ?? 0;
    const grant = last.fruitGrant[fruit] ?? 0;
    const value = last.valueAfterModifiers[fruit] ?? 0;
    const remainder = last.newRemainders[fruit] ?? 0;
    const name = esc(fruitName(fruit));
    rows.push(`<dt>奖励价值</dt><dd data-testid="settle-value-${esc(fruit)}">${name} <span class="num">${money(value, sc)}</span> 币（本局所得＋该水果旧尾数），单价 ${money(price, sc)} 币</dd>`);
    rows.push(`<dt>整数处理</dt><dd><span class="num">${grant}</span> 个 ${name} ＋ 尾数 <span class="num">${money(remainder, sc)}</span> 币（尾数可单独回收，不能交订单）</dd>`);
    rows.push(`<dt>入库</dt><dd>+${grant} 个，当前 ${name} <span class="num">${s.inventory.fruits[fruit] ?? 0}</span> 个</dd>`);
  }
  if (mods.length > 0) {
    rows.push(`<dt>组件修正</dt><dd>${mods.map((m) => `${LAYER_NAMES[m.layer] ?? `${symbolName(m.symbolId ?? '')}权重`} ${ratioText(m.ratio)}`).join('、')}</dd>`);
  }
  return `<dl class="settle">${rows.join('')}</dl>`;
}

/** 押分模块（F02-L01-bet-module，75×157）：顶部“−”条＝减，数码玻璃＝押分输入，圆形图案键＝加；文字/数值为实时层。 */
function betCards(ctx: Ctx, s: GameState): string {
  const { min, max } = ctx.config.machine.bet;
  return betOrder(ctx)
    .map((id) => ctx.config.machine.symbols.find((sym) => sym.id === id)!)
    .map((sym, k) => {
      const bet = s.machine.bets[sym.id] ?? 0;
      const can = trial(ctx, { type: 'SetBet', symbolId: sym.id, amount: bet });
      const disabled = !can.ok || ctx.ui.spin !== null ? ' disabled' : '';
      const name = symbolName(sym.id);
      const fruit = symbolRewardName(ctx.config, sym.id);
      const mults = multipliersOf(ctx, sym.id).map((m) => `×${m}`).join(' ');
      const module = assetUrl(`F02-L01-bet-module-${sym.id}`) !== null;
      return `<div class="bet-card at${bet > 0 ? ' bet-on' : ''}${module ? ' has-module' : ''}" data-key="bet-${sym.id}" data-testid="bet-${sym.id}" ${at([791 + 76 * k, 805, 75, 157])}>
        ${pageArt(`F02-L01-bet-module-${sym.id}`, 'bet-module-art')}${pageArt(`F02-L01-bet-glass-${sym.id}`, 'bet-glass-art')}
        <div class="bet-head"><button type="button" class="bet-rule-label" data-action="bet-rule" data-arg="${sym.id}" aria-label="${esc(name)}奖励与倍率规则">${img(symbolAsset(sym.id), 'bet-symbol', 36)}<span class="bet-name">${esc(name)}</span></button>
          <span class="bet-flag">${bet > 0 ? '✓ 已押' : '未押'}</span></div>
        <div class="bet-info">奖励 <b>${esc(fruit)}</b> · 倍率 <span class="num">${mults}</span></div>
        <div class="bet-ctl">
          <button type="button" class="step step-dec" data-action="bet-dec" data-arg="${sym.id}" aria-label="${esc(name)}减少押分"${disabled || bet === 0 ? ' disabled' : ''}><span aria-hidden="true">−</span></button>
          <input class="bet-input num" type="number" inputmode="numeric" min="0" max="${max}" step="1" value="${bet}" data-action="bet-set" data-arg="${sym.id}" aria-label="${esc(name)}押分（0 或 ${min}—${max}）"${disabled}>
          <button type="button" class="step step-inc" data-action="bet-inc" data-arg="${sym.id}" aria-label="${esc(name)}增加押分" title="${esc(`${name}：奖励${fruit}，倍率 ${mults}`)}"${disabled || bet >= max ? ' disabled' : ''}>${module ? '' : `${img(symbolAsset(sym.id), 'bet-key-symbol', 28)}`}<span aria-hidden="true">+</span></button>
        </div>
      </div>`;
    })
    .join('');
}

interface SpinUi {
  units: number;
  base: number;
  cost: number;
  modText: string;
  spinning: boolean;
  reason: string;
  extra: string;
  ok: boolean;
  clearReason: string | null;
  clearShared: boolean;
  /** 机台分账（#120）余额读模型；旧配置为 null（钱包扣注）。 */
  credit: CreditBalance | null;
  /** 押满本次押分还需投入的整分币（最小单位）；够了为 0。 */
  need: number;
}

/** 扣款与禁用原因的唯一来源：均来自领域试算，短卡下的反馈行与机台启动/清空共用。 */
function spinUi(ctx: Ctx, s: GameState): SpinUi {
  const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
  const base = betCost(s.machine.bets, ctx.config) ?? 0;
  const mods = currentModifiers(s, ctx.config);
  const credit = creditBalance(s, ctx.config);
  const ratio = mods.creditFactor ?? mods.cost;
  const cost = credit === null ? scaleFloor(base, ratio) : 0;
  const modText = ratio.num === ratio.den ? '' : credit === null ? ` · 组件费用 ${ratioText(ratio)}` : ` · 组件每分成本 ${ratioText(ratio)}`;
  const need = credit === null ? 0 : coinsNeeded(credit.value, credit.rate, units);
  const can = trial(ctx, { type: 'StartSpin' });
  const clear = trial(ctx, { type: 'ClearBets' });
  const spinning = ctx.ui.spin !== null || s.machine.pendingSpin !== null;
  let reason = '';
  let extra = '';
  if (spinning) reason = '正在开奖，结果入库后可再次启动';
  else if (!can.ok) {
    reason = can.reason;
    if (can.code === 'E_INSUFFICIENT_FUNDS') {
      reason = `还差 ${money(cost - available(s), ctx.scale)} 资金`;
      extra = `<button type="button" data-action="nav" data-arg="inventory">去库存散卖</button><button type="button" data-action="nav" data-arg="recovery">查看恢复方式</button>`;
    } else if (can.code === 'E_INSUFFICIENT_CREDITS' && credit !== null) {
      reason = `机台分不足：本次押 ${units} 分，可押 ${credit.whole} 分，还需投 ${money(need, ctx.scale)} 币`;
      // 能补够时账单纸右侧已有“补够”键，这里不再放第二个同义按钮。
      extra = need <= available(s)
        ? ''
        : `<button type="button" data-action="nav" data-arg="inventory">去库存散卖</button><button type="button" data-action="nav" data-arg="recovery">查看恢复方式</button>`;
    }
  }
  const ok = can.ok && !spinning;
  // 清空押分的可用性来自领域试算（搜箱中、开奖中、会话不可写等），UI 只额外排除“本来就没有押分”。
  const clearReason = units === 0 ? '尚未押分' : spinning ? '正在开奖，结果入库后可清空' : clear.ok ? null : clear.reason;
  // 清空原因与启动原因相同（如搜箱中）时不重复显示，按钮指向同一行说明。
  const clearShared = clearReason !== null && clearReason === reason && !ctx.ui.betNote;
  return { units, base, cost, modText, spinning, reason, extra, ok, clearReason, clearShared, credit, need };
}

/** 机台余额区（#120）：可押整数分、不足 1 分的余分、机台金币（可退整分币与不足 0.01 币尾数），以及投币／补够／退币。 */
function creditPanel(ctx: Ctx, s: GameState, ui: SpinUi, credit: CreditBalance): string {
  const sc = ctx.scale;
  const insert = trial(ctx, { type: 'InsertCoins', amountMinor: 1 });
  const withdraw = trial(ctx, { type: 'WithdrawCoins' });
  const fill = ui.need > 0 ? trial(ctx, { type: 'InsertCoins', amountMinor: ui.need }) : null;
  const residue = credit.residue.num === 0 ? '' : `，尾数 <span class="num" data-testid="credit-residue">${exactMoney(credit.residue, sc)}</span> 币（不足 0.01 币，留在机台）`;
  const frac = credit.fraction.num === 0 ? '' : ` · 余 <span class="num" data-testid="credit-fraction">${fractionText(credit.fraction)}</span> 分`;
  const withdrawReason = withdraw.ok ? '' : withdraw.code === 'E_CREDIT_EMPTY' ? '没有可退的整分币' : withdraw.reason;
  // 账单纸（LEDGER）上的余额：左上一行是可押分，虚线右侧是投币／补够／退币；按钮字面短、完整说明在 aria-label。
  const withdrawLabel = withdraw.ok ? `退币，退 ${money(credit.refundable, sc)} 币` : '退币';
  return `<section class="mc-credit-panel" data-testid="credit-panel" aria-labelledby="credit-h">
    <h2 id="credit-h" class="sr-only">机台余额</h2>
    <p class="mc-credit-line at" ${at([168, 357, 326, 32])}>机台可押 <b class="num" data-testid="credit-whole">${credit.whole}</b> 分${frac} · 每分 <b class="num" data-testid="credit-rate">${exactMoney(credit.rate, sc)}</b> 币</p>
    <details class="mc-balance-detail at" ${at([508, 459, 166, 40])}><summary aria-label="机台金币与可退余额">余额明细 ›</summary><p class="mc-credit-line">机台金币 <span class="num" data-testid="credit-value">${exactMoney(credit.value, sc)}</span> 币：可退 <span class="num" data-testid="credit-refundable">${money(credit.refundable, sc)}</span> 币${residue}</p></details>
    <div class="mc-credit-actions at" ${at([508, 357, 166, 98])}>
      ${fill === null ? '' : `<button type="button" class="mc-ink-btn primary" data-action="credit-fill" data-testid="credit-fill" aria-label="投 ${money(ui.need, sc)} 币补够本次押分"${fill.ok && !ui.spinning ? '' : ' disabled'}>补够 ${money(ui.need, sc)} 币</button>`}
      ${fill !== null ? '' : `<button type="button" class="mc-ink-btn" data-action="credit-insert" data-testid="credit-insert"${insert.ok && !ui.spinning ? '' : ' disabled'}${insert.ok ? '' : ` title="${esc(insert.reason)}"`}>投币</button>`}
      <button type="button" class="mc-ink-btn" data-action="credit-withdraw" data-testid="credit-withdraw" aria-label="${esc(withdrawLabel)}"${withdraw.ok && !ui.spinning ? '' : ' disabled'}${withdrawReason === '' ? '' : ` title="${esc(withdrawReason)}"`}>退币</button>
    </div>
    ${insert.ok || ui.spinning ? '' : `<p class="reason at${ui.reason === '' ? '' : ' sr-only'}" ${at([168, 474, 326, 30])} data-testid="credit-reason">${esc(insert.code === 'E_INSUFFICIENT_FUNDS' ? '可用资金不足 0.01 币，不能投币' : insert.reason)}</p>`}
  </section>`;
}

/** 投币确认层（#120）：金额以币输入（最多两位小数），预填补够本次押分；换算只读领域余额与每分成本。 */
export function insertCoinsBody(ctx: Ctx, amountMinor: number): string {
  const s = ctx.state;
  if (s === null) return '';
  const sc = ctx.scale;
  const credit = creditBalance(s, ctx.config);
  if (credit === null) return '<p>当前配置没有机台分账。</p>';
  const t = amountMinor > 0 ? trial(ctx, { type: 'InsertCoins', amountMinor }) : null;
  const after = t?.ok ? creditBalance(t.state, ctx.config) : null;
  const one = trial(ctx, { type: 'InsertCoins', amountMinor: sc });
  return `<div class="coin-operation">
    <div class="coin-balances" aria-live="polite"><span>钱包可用 <b class="num" data-testid="coin-wallet">${money(available(s), sc)}</b> 币</span><span>机台可押 <b class="num" data-testid="coin-credits">${credit.whole}</b> 分</span></div>
    <section class="coin-quick" aria-labelledby="coin-quick-title">
      <div><h3 id="coin-quick-title">单枚投币</h3><p>每点一次，投入 1 币</p></div>
      <button type="button" class="coin-one primary" data-action="credit-one" data-testid="credit-one"${one.ok ? '' : ' disabled'} aria-describedby="coin-one-help">${icon('coin')}投入 1 币</button>
      <p id="coin-one-help" class="${one.ok ? 'muted' : 'reason'}">${one.ok ? '立即从钱包投入，可连续点击。' : esc(one.reason)}</p>
    </section>
    <section class="coin-manual" aria-labelledby="coin-manual-title">
      <h3 id="coin-manual-title">手动投币</h3>
      <label class="coin-input" for="coin-amount">投币数量（币）</label>
      <div class="coin-manual-row"><input id="coin-amount" class="num" type="text" inputmode="decimal" autocomplete="off" data-action="credit-amount" data-testid="credit-amount" value="${amountMinor > 0 ? money(amountMinor, sc).replace(/,/g, '') : ''}" aria-describedby="credit-amount-help"${t?.ok ? '' : ' aria-invalid="true"'}>
      <button type="button" class="primary" data-action="dialog-confirm" data-testid="dialog-confirm"${t?.ok ? '' : ' disabled'}>确认投币</button></div>
      <p id="credit-amount-help" class="muted">输入大于 0 的数量，最多两位小数。</p>
      ${after === null ? '' : `<p class="coin-preview" data-testid="credit-after">投入后：可押 <b class="num">${after.whole}</b> 分${after.fraction.num === 0 ? '' : `（余 ${fractionText(after.fraction)} 分）`}，机台金币 ${exactMoney(after.value, sc)} 币</p>`}
      ${t !== null && !t.ok ? `<p class="reason" data-testid="credit-amount-reason">${esc(t.reason)}</p>` : ''}
      ${amountMinor <= 0 ? '<p class="reason" data-testid="credit-amount-reason">请输入大于 0 的金额（最多两位小数）</p>' : ''}
    </section>
    <p class="coin-exchange muted">每分 ${exactMoney(credit.rate, sc)} 币。余分保留在机台；冻结赔偿不能投入。</p>
  </div>`;
}

/** L01-C 短卡下方的扣款/禁用原因行：无底色，只转述现有 bets／available／cost 与试算原因。 */
function feedbackPanel(ctx: Ctx, s: GameState, ui: SpinUi, presetHint: string | null): string {
  const sc = ctx.scale;
  const after = available(s) - ui.cost;
  const pending = s.machine.pendingSpin;
  const costLine =
    ui.credit === null
      ? `<p class="mc-cost-line" data-testid="cost-row">押分合计 <b class="num">${ui.units}</b> 注 · 基础扣款 <b class="num">${money(ui.base, sc)}</b> 币${esc(ui.modText)} → 本次扣款 <b class="num" data-testid="spin-cost">${money(ui.cost, sc)}</b> 币</p>
    <p class="mc-avail-line">可用 ${money(available(s), sc)} 币 · ${pending === null ? `扣款后 ${money(after, sc)} 币` : `本局已扣 ${money(pending.cost, sc)} 币`}</p>`
      : `<p class="mc-cost-line" data-testid="cost-row" title="${esc(`约 ${exactMoney({ num: ui.units * ui.credit.rate.num, den: ui.credit.rate.den }, sc)} 币机台金币`)}">押 <b class="num" data-testid="bet-units">${ui.units}</b> 注${esc(ui.modText)} → 扣机台 <b class="num" data-testid="spin-cost">${ui.units}</b> 分 · 钱包不扣</p>
    <p class="mc-avail-line">钱包可用 ${money(available(s), sc)} 币${pending === null ? (ui.credit.whole >= ui.units ? ` · 开奖后可押 ${ui.credit.whole - ui.units} 分` : '') : ` · ${esc(spinCharge(pending, sc))}`}</p>`;
  return `<section class="mc-feedback at" data-testid="mc-feedback" aria-live="polite" ${at(ui.credit === null ? [168, 357, 326, 144] : [168, 391, 326, 112])}>
    ${costLine}
    ${ui.reason === '' ? '' : `<p class="reason" id="spin-reason" data-testid="spin-reason">${icon('info')}${esc(ui.reason).replace(/([\d,.]+) (分|币)/g, '<span class="mc-quantity">$1 $2</span>')} ${ui.extra}</p>`}
    ${ctx.ui.betNote === null ? '' : `<p class="reason" role="alert" data-testid="bet-note">${esc(ctx.ui.betNote)}</p>`}
    ${presetHint === null ? '' : `<p class="mc-preset-hint" data-testid="preset-hint">${esc(presetHint)}</p>`}
    ${ui.clearReason !== null && ui.units > 0 && !ui.clearShared ? `<p class="reason" id="clear-reason" data-testid="clear-reason">${esc(ui.clearReason)}</p>` : ''}
  </section>`;
}

/** 机台六功能键中的清空与启动；保留既有 data-action／data-testid 与禁用原因关联。 */
function machineActions(ui: SpinUi, ctx: Ctx): string {
  const clearDesc = ui.clearReason === null ? '' : ui.clearShared ? 'spin-reason' : ui.units > 0 ? 'clear-reason' : '';
  return `<button type="button" class="mc-func at func-clear" data-action="bets-clear" data-testid="bets-clear" aria-label="清空押分" ${at(FUNC_RECT.clear!)}${ui.clearReason === null ? '' : ` disabled title="${esc(ui.clearReason)}"${clearDesc === '' ? '' : ` aria-describedby="${clearDesc}"`}`}>${pageArt('C03-L01-clear', 'control-art')}<span>清空</span></button>
    <div class="mc-start at" data-testid="machine-start" ${at(FUNC_RECT.spin!)}><button type="button" class="primary spin-btn mc-func" data-action="spin" data-testid="spin" aria-label="${ui.credit === null ? `启动，扣款 ${money(ui.cost, ctx.scale)} 币` : `启动，扣机台 ${ui.units} 分`}"${ui.ok ? '' : ' disabled'}${ui.reason === '' ? '' : ' aria-describedby="spin-reason"'}>${pageArt('C03-L01-spin', 'control-art')}<span>启动</span></button></div>`;
}

/** 左下存货栏：只读库存与已装组件；操作仍走库存/改装页。 */
function inventoryPanel(ctx: Ctx, s: GameState): string {
  const names = SLOT_NAMES(ctx.config);
  // 主面板四果；历史水果只在仍有整果或尾数时列出。合计包含全部水果。
  const fruits = visibleFruits(ctx.config, s);
  const totalFruits = ctx.config.fruits.reduce((sum, f) => sum + (s.inventory.fruits[f.id] ?? 0), 0);
  const warehouse = Object.values(s.inventory.items).filter((it) => it.location === 'warehouse');
  const materials = warehouse.filter((it) => it.kind === 'junk' || it.kind === 'material').length;
  const comps = warehouse.filter((it) => it.kind === 'component').length;
  const slots = ctx.config.components.slots
    .map((slot) => {
      const id = s.machine.slots[slot] ?? null;
      const item = id === null ? undefined : s.inventory.items[id];
      return `<li data-testid="mc-slot-${slot}"><span>${esc(names[slot] ?? slot)}</span><b>${item ? esc(instanceLabel(ctx.config, item)) : '空'}</b></li>`;
    })
    .join('');
  const main = new Set(mainFruits(ctx.config).map((f) => f.id));
  const fruitRows = `<ul class="mc-fruits">${fruits
    .map((f) => {
      const qty = s.inventory.fruits[f.id] ?? 0;
      const legacy = !main.has(f.id);
      return `<li class="${qty === 0 ? 'zero' : ''}${legacy ? ' legacy' : ''}" data-testid="mc-fruit-${f.id}">${fruitIcon(f.id, fruitName(f.id), 22)}<span>${esc(fruitName(f.id))}${legacy ? '<small>（历史）</small>' : ''}</span><b class="num">${qty}</b></li>`;
    })
    .join('')}</ul>`;
  return `<section class="mc-inventory" data-testid="mc-inventory" aria-labelledby="mc-inv-h">
    <div class="mc-inv-head"><h2 id="mc-inv-h">存货</h2><span>入库后更新</span></div>
    ${fruitRows}
    ${totalFruits === 0 ? '<p class="muted">押中后水果会入库。</p>' : ''}
    <p class="mc-inv-line" data-testid="mc-inventory-counts">水果 <b class="num">${totalFruits}</b> 个 · 材料 <b class="num">${materials}</b> 件 · 未装增强件 <b class="num">${comps}</b> 件</p>
    <ul class="mc-slots" aria-label="机台组件槽">${slots}</ul>
    <div class="mc-inv-actions">
      <button type="button" data-action="nav" data-arg="inventory">${icon('inventory')}去库存</button>
      <button type="button" data-action="nav" data-arg="workshop">${icon('wrench')}去改装</button>
      <button type="button" data-action="nav" data-arg="recovery">${icon('recycle')}机器校准</button>
    </div>
  </section>`;
}

type PresetKind = BetPresetKind;

function presetReason(ctx: Ctx, s: GameState, target: Record<string, number>): string | null {
  if (ctx.block !== null) return ctx.block;
  if (ctx.ui.spin !== null || s.machine.pendingSpin !== null) return '正在开奖，停灯后再设置押分';
  let projected = s;
  for (const [id, amount] of Object.entries(target)) {
    if ((projected.machine.bets[id] ?? 0) === amount) continue;
    const t = dryRun(projected, ctx.config, { type: 'SetBet', symbolId: id, amount });
    if (!t.ok) return t.reason;
    projected = t.state;
  }
  return null;
}

function presetButtons(ctx: Ctx, s: GameState): { buttons: string; hint: string | null } {
  const min = ctx.config.machine.bet.min;
  const defs: Array<{ kind: PresetKind; label: string; title: string; testid: string }> = [
    { kind: 'uniform', label: `均注 ${min}`, title: `每个图案都押 ${min} 注`, testid: 'preset-uniform' },
    { kind: 'fruit', label: `水果 ${min}`, title: `苹果、橘子、木瓜、西瓜、铃铛各押 ${min} 注`, testid: 'preset-fruit' },
    { kind: 'high', label: `高倍 ${min}`, title: `双子星、双七、BAR 各押 ${min} 注`, testid: 'preset-high' },
    { kind: 'last', label: '上次', title: '恢复上一次开奖前的押分', testid: 'preset-last' },
  ];
  let hint: string | null = null;
  const buttons = defs.map((def) => {
    const target = betPresetTarget(ctx.config, s, def.kind);
    const shared = ctx.block ?? (ctx.ui.spin !== null || s.machine.pendingSpin !== null ? '正在开奖，停灯后再设置押分' : null);
    const reason = shared ?? (target === null ? '还没有可重复的开奖记录' : presetReason(ctx, s, target));
    if (def.kind !== 'last' && reason !== null && hint === null) hint = reason;
    const aria = reason === null ? def.title : `${def.label}：${reason}`;
    return `<button type="button" class="mc-func at func-${def.kind}" data-action="bets-preset" data-arg="${def.kind}" data-testid="${def.testid}" ${at(FUNC_RECT[def.kind]!)} title="${esc(aria)}" aria-label="${esc(aria)}"${reason === null ? '' : ' disabled'}>${pageArt(`C03-L01-preset-${def.kind}`, 'control-art')}<span>${esc(def.label)}</span></button>`;
  });
  return { buttons: buttons.join(''), hint };
}

/** 左下存货（标题牌 64,518；绿木板 62,574,654,189；信息条 62,773；三入口 833）：四果、材料/增强件/三槽为实时值。 */
function stockOverview(ctx: Ctx, s: GameState): string {
  const names = SLOT_NAMES(ctx.config);
  const warehouse = Object.values(s.inventory.items).filter((it) => it.location === 'warehouse');
  const materials = warehouse.filter((it) => it.kind === 'junk' || it.kind === 'material').length;
  const comps = warehouse.filter((it) => it.kind === 'component').length;
  // 设计图是 8 果两行（木板中线 y≈660 是两行分隔）；当前规则四果，按 2×2 填满两行，果图放大到 80。
  const fruits = mainFruits(ctx.config)
    .map((f, i) => `<li class="at" data-testid="mc-stock-${f.id}" ${at([78 + (i % 2) * 320, 579 + Math.floor(i / 2) * 89, 300, 80])}><span class="mc-field">${fruitIcon(f.id, fruitName(f.id), 80)}</span><span>${esc(fruitName(f.id))}</span><b class="num">${s.inventory.fruits[f.id] ?? 0}</b></li>`)
    .join('');
  // 信息条原画右侧三块空金属牌（F02-L01-inventory-info）＝三个增强槽，逐块对位。
  const SLOT_PLATES: Rect[] = [[283, 778, 122, 29], [430, 778, 123, 29], [579, 778, 121, 29]];
  const slots = ctx.config.components.slots
    .map((slot, i) => {
      const id = s.machine.slots[slot] ?? null;
      const item = id === null ? undefined : s.inventory.items[id];
      const label = `${names[slot] ?? slot} ${item ? instanceLabel(ctx.config, item) : '空'}`;
      const plate = SLOT_PLATES[i];
      return `<span class="mc-info-slot${plate === undefined ? '' : ' at'}"${plate === undefined ? '' : ` ${at(plate)}`} title="${esc(label)}">${esc(names[slot] ?? slot)} <b>${item ? esc(instanceLabel(ctx.config, item)) : '空'}</b></span>`;
    })
    .join('');
  const nav = (rect: Rect, art: string, arg: string, label: string, ico: string) =>
    `<button type="button" class="mc-nav at" data-action="nav" data-arg="${arg}" ${at(rect)}>${pageArt(art, 'mc-nav-art')}<span>${icon(ico)}${esc(label)}</span></button>`;
  return `<section class="mc-stock-overview" aria-labelledby="mc-stock-h">
    ${layer('machine-stock-heading', [64, 518, 155, 57], 'mc-stock-heading-art')}${layer('machine-stock-surface', [62, 574, 654, 189], 'mc-stock-surface-art')}${layer('F02-L01-inventory-info', [62, 773, 645, 44], 'mc-info-art')}
    <h2 id="mc-stock-h" class="at mc-stock-heading" ${at([64, 518, 155, 57])}>存货</h2>
    <ul class="mc-stock-fruits" aria-label="当前四果存货">${fruits}</ul>
    <p class="mc-stock-info" data-testid="mc-stock-info"><span class="mc-info-counts at" ${at([68, 778, 162, 32])}>材料 <b class="num">${materials}</b> · 未装 <b class="num">${comps}</b></span>${slots}</p>
    ${nav([89, 833, 178, 57], 'F02-L01-nav-inventory', 'inventory', '库存', 'inventory')}${nav([299, 833, 173, 57], 'F02-L01-nav-workshop', 'workshop', '改装', 'wrench')}
    <button type="button" class="mc-nav at" data-action="machine-calibration" data-testid="machine-calibration" aria-label="校准：首修与首次校准记录" ${at([496, 833, 180, 57])}>${pageArt('F02-L01-nav-recovery', 'mc-nav-art')}<span>${icon('recycle')}校准</span></button>
  </section>`;
}

export function renderMachine(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
  const tuned = Object.values(s.machine.slots).some((id) => id !== null);
  const ui = spinUi(ctx, s);
  const presets = presetButtons(ctx, s);
  const credit = ui.credit;
  const right = money(available(s), ctx.scale);
  const coinTrial = trial(ctx, { type: 'InsertCoins', amountMinor: 1 });
  const coinOk = credit !== null && coinTrial.ok && !ui.spinning;
  const backdrop = assetUrl('machine-clean') !== null;
  const last = s.machine.lastSpin;
  // 最近一局已入库水果；新一局开奖中仍保留最近已结算记录。右窗始终显示钱包可用现金。
  const harvest = last === null ? 0 : Object.values(last.fruitGrant).reduce((a, b) => a + b, 0);
  const coinPlate = assetUrl('machine-coin-side') !== null;
  return `<div class="machine-page">
    <div class="mc-compact-readout" data-testid="mc-compact-readout"><span>押分 <b class="num">${artDigits(String(units).padStart(2, '0'))}</b></span><span>可用 <b class="num">${esc(money(available(s), ctx.scale))}</b></span></div>
    <div class="mc-board${backdrop ? ' has-backdrop' : ''}" data-testid="machine-board">
    ${layer('machine-clean', [0, 0, 1586, 992], 'mc-backdrop')}
    ${backdrop ? `<span class="mc-edge mc-edge-l" aria-hidden="true">${pageArt('machine-clean')}</span><span class="mc-edge mc-edge-r" aria-hidden="true">${pageArt('machine-clean')}</span>` : ''}
    <header class="mc-top">
      <button type="button" class="mc-back at" data-action="drawer-close" data-testid="machine-back" ${at([15, 8, 165, 54])}><span>← 返回店铺</span></button>
      <h1 class="sr-only" tabindex="-1">机台</h1>
      <p class="mc-title at" aria-hidden="true" ${at([200, 8, 270, 54])}>荣记修理铺</p>
      <p class="mc-funds at${money(available(s), ctx.scale).length > 4 ? ' long' : ''}" data-testid="machine-funds" ${at(backdrop ? [1396, 19, 116, 32] : [1350, 10, 168, 50])}>${backdrop ? '' : icon('coin')}<span>可用 <b class="num">${esc(money(available(s), ctx.scale))}</b> 币</span></p>
      <button type="button" class="mc-settings at" data-action="nav" data-arg="settings" aria-label="设置" ${at([1522, 10, 50, 50])}><span aria-hidden="true">⚙</span></button>
    </header>
    ${renderFirstRepair(ctx)}
    <div class="mc-layout">
      <section class="mc-stage" aria-label="水果机展示区">
         <div class="mc-cabinet${tuned ? ' is-tuned' : ''}" data-testid="machine"><span class="mc-tuned-led" aria-hidden="true"></span>
          ${Object.entries(LAYERS).map(([id, rect]) => layer(id, rect)).join('')}
          <div class="mc-marquee">
            <span class="mc-readout-label mc-harvest-label at" aria-hidden="true" ${at([832, 101, 246, 24])}>上局收获（个）</span>
            <span class="mc-readout-label at" aria-hidden="true" ${at([1114, 101, 247, 24])}>可用资金</span>
            <div class="mc-credit at" ${at(READOUT_L)}>${pageArt('C03-L01-readout-left', 'readout-art')}<b class="num" role="img" data-testid="machine-harvest-readout" aria-label="上局收获 ${harvest} 个水果"><span aria-hidden="true">${artDigits(String(harvest).padStart(4, '0'))}</span></b></div>
            <div class="mc-credit at" ${at(READOUT_R)}>${pageArt('C03-L01-readout-right', 'readout-art')}<b class="num" data-testid="machine-credit-readout" aria-label="${esc(`可用资金 ${right} 币`)}">${artDigits(right.padStart(4, '0'))}</b></div>
            ${credit === null ? '' : `${layer('machine-coin-side', [0, 0, 1586, 992], 'mc-coin-side')}<button type="button" class="mc-coin-slot at${coinPlate ? ' has-plate' : ''}" data-action="credit-insert" data-testid="machine-coin-slot" ${at(COIN_HIT)} aria-label="投币口：投币换机台分，现可押 ${credit.whole} 分" title="${esc(coinTrial.ok ? '投币口' : coinTrial.reason)}"${coinOk ? '' : ' disabled'}>${coinPlate ? '' : '<span aria-hidden="true">投币</span>'}</button>`}
          </div>
          <div class="lamp-grid">${lamps(ctx, s)}<div class="lamp-center">${centerDisplay(ctx, s)}</div></div>
          <div class="mc-deck" aria-label="操作区">
            <div class="mc-funcs" role="group" aria-label="投注与开奖">
              ${presets.buttons}
              ${machineActions(ui, ctx)}
            </div>
            <div class="bets" role="group" aria-label="下注">${betCards(ctx, s)}</div>
          </div>
        </div>
        ${credit ? creditPanel(ctx, s, ui, credit) : ''}
      </section>
      <aside class="mc-side">
        ${resultCard(ctx, s)}
        <div class="page-art mc-ledger-art at" ${at(LEDGER)} aria-hidden="true">${pageArt('material-paper')}</div>
        ${feedbackPanel(ctx, s, ui, presets.hint)}
        ${stockOverview(ctx, s)}
        <details class="mc-side-details at" ${at([232, 778, 44, 32])}><summary aria-label="存货与组件详情">详情</summary><div class="mc-stock-detail">${s.firstRepair.mode === 'legacy' ? `<div class="mc-legacy-detail">${renderFirstRepair(ctx)}</div>` : ''}${inventoryPanel(ctx, s)}</div></details>
      </aside>
    </div>
    </div>
  </div>`;
}

export function betRuleBody(ctx: Ctx, symbolId: string): string {
  const cells = ctx.config.machine.cells.filter((c) => c.symbolId === symbolId);
  const fruits = symbolFruits(ctx.config, symbolId);
  const reward = symbolRewardName(ctx.config, symbolId);
  const convert =
    fruits.length > 1
      ? `<p>得分 = 押分 × 该格倍率；按每分价值换算后，把本局价值四等分给 ${esc(fruitList(fruits))}（不能整除时余数按此顺序各补 ${money(1, ctx.scale)} 币），每种水果再加上自己的旧尾数换成整果，不足一个的部分记为该水果尾数。果篮与单果同价值，不代表同样容易凑齐订单。</p>`
      : `<p>得分 = 押分 × 该格倍率；按每分价值换算成 ${esc(reward)}，不足一个的部分记为尾数。</p>`;
  return `<p>押 <b>${esc(symbolName(symbolId))}</b>：灯停在该图案的格上才计奖；奖励为 <b>${esc(reward)}</b>${fruits.length > 1 ? `（${esc(fruitList(fruits))}）` : ''}。</p>
    <ul>${cells.map((c) => `<li>第 ${c.index + 1} 格 · ×${c.multiplier}</li>`).join('')}</ul>
    ${convert}
    <p class="muted">倍率不是命中概率；24 格不代表等概率。格位排列与权重是项目设定，不是原厂参数。</p>`;
}
