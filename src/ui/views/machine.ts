// 水果机：24 灯 7×7 外环、8 项下注卡、扣款预览、启动与结算明细（03-ui-ux.md §4；04-art.md §5 跑灯／停灯／水果弹出）。
// 结果只读 pendingSpin／lastSpin；跑灯只是表现，发奖由 CompleteSpin 命令提交。
// #120 机台分账：投币换机台分、押分只扣整数分；余额、可押整数分、还差金额都读领域 creditBalance／coinsNeeded，UI 不另算。

import { betCost, tutorialFacts, coinsNeeded, creditBalance, currentModifiers, scaleFloor, tutorialDriveRepaired, tutorialPhase, tutorialSale, tutorialState, upgradeCostMinor, upgradeSalesNeedMinor, CLASSIC_PROFILE_LABEL, MIXED_PROFILE_LABEL, MIXED_RULE_VERSION, SYSTEMS_PILOT_NOTICE } from '../../domain';
import type { CreditBalance, GameState, PendingSpin, SpinRecord } from '../../domain';
import { assetUrl, fruitIcon, icon, img, inventoryFruitIcon, symbolDrawAsset, symbolDrawId } from '../assets';
import { betPresetTarget } from '../bets';
import { available, dryRun, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, exactMoney, fractionText, fruitName, instanceLabel, money, ratioText, SLOT_NAMES, symbolName } from '../format';
import { BASKET_NAME, fruitList, mainFruits, POINT_REWARD_NAME, symbolFruits, symbolIsPoint, symbolRewardName, visibleFruits } from '../fruits';
import { iconTier, symbolIconTier, topMultiplier } from '../lamp-size';
import { betHitLines, cellReward, LUCK_TOTAL_NOTE, referenceTierLabel, referenceTierLine, rewardJoin, snapshotPoints, symbolTiers } from '../reward-preview';
import type { RewardAmount } from '../reward-preview';
import { renderFirstRepair } from './first-repair';
import { artDigits, coinC2Chute, coinC2Slot, coinChute, pageArt } from '../page-art';
import { guideUiState } from '../guide';

/** 格位序号 → 7×7 外环坐标（顺时针：上 7、右 5、下 7、左 5）。格位排列是项目配置顺序，不代表原机布局。 */
export function ringPosition(i: number): { row: number; col: number } {
  if (i <= 6) return { row: 1, col: i + 1 };
  if (i <= 11) return { row: i - 5, col: 7 };
  if (i <= 18) return { row: 7, col: 7 - (i - 12) };
  return { row: 7 - (i - 18), col: 1 };
}

// #139 PC 整页构图：水果机页是固定 1586×992 设计像素舞台（C-open-space），分层件按 manifest source_rect 原坐标摆放；
// 文字、数值、按钮都是实时 DOM。缺图（公开构建／测试）时同一坐标保留原生回退底色。
type Rect = readonly [number, number, number, number];
const at = ([x, y, w, h]: Rect): string => `style="--x:${x};--y:${y};--w:${w};--h:${h}"`;
/** 同一个 style 属性里追加自定义变量；HTML 不允许两个 style，分开写会让第二个被丢弃。 */
const atVars = ([x, y, w, h]: Rect, extra: string): string => `style="--x:${x};--y:${y};--w:${w};--h:${h};${extra}"`;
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
  // R8：深蓝灯板压掉原画烘焙的 24 个象牙灯格/方框；外框与中央果画仍由后续分层件覆盖。
  'machine-lamp-field': [809, 190, 581, 520],
  'C03-L01-lamp-outer-rim': [809, 190, 581, 520],
  'C03-L01-marquee': [930, 26, 340, 72],
  'C03-L01-readout-rim-left': [832, 124, 246, 65],
  'C03-L01-readout-rim-right': [1114, 124, 247, 65],
  'C03-L01-bet-deck': [783, 800, 624, 166],
  'C03-L01-lower-crossbar': [778, 965, 630, 27],
};
const READOUT_L: Rect = [836, 129, 237, 54];
const READOUT_R: Rect = [1118, 129, 237, 54];
/** #139 R2：正面操作排左端投币；中间两块封闭盖板仅预留空间。 */
const COIN_HIT: Rect = [802, 718, 144, 74];
const FUNC_RECT: Record<string, Rect> = {
  memory: [1150, 718, 88, 74], spin: [1240, 718, 145, 74],
};
/** 押分模块的图案烘焙在原画上，模块位置跟随美术顺序（左→右），不是配置顺序。 */
const BET_ORDER = ['bar', 'seven', 'star', 'watermelon', 'bell', 'papaya', 'orange', 'apple'];
/** R20 净键座八个实体槽的中心（1586×992 设计坐标）。
 * 净件的内槽节距不同于早期整图；减分、输入、窗框、加分必须一起对齐同一槽。 */
export const BET_COLUMN_CENTERS = [838.25, 910.5, 982.75, 1055.25, 1127.75, 1199.75, 1272.25, 1345] as const;
/** 押分模块与场景押分数码的左→右顺序：美术烘焙顺序优先，配置里新增的图案排在后面。 */
export function betOrder(ctx: Ctx): string[] {
  const rank = (id: string) => (BET_ORDER.includes(id) ? BET_ORDER.indexOf(id) : BET_ORDER.length);
  return ctx.config.machine.symbols.map((sym) => sym.id).sort((x, y) => rank(x) - rank(y));
}
/** R17 计数/奖励表顺序：铃铛在西瓜前；与投注键顺序分开，不能共用 betOrder。 */
const AWARD_ORDER = ['bar', 'seven', 'star', 'bell', 'watermelon', 'papaya', 'orange', 'apple'];
export function awardOrder(ctx: Ctx): string[] {
  const rank = (id: string) => (AWARD_ORDER.includes(id) ? AWARD_ORDER.indexOf(id) : AWARD_ORDER.length);
  return ctx.config.machine.symbols.map((sym) => sym.id).sort((x, y) => rank(x) - rank(y));
}
/** 24 灯象牙格（symbol-tile 原坐标）：起点 818,197，节距 79.83×72.25，格 76×69。 */
const lampRect = (row: number, col: number): Rect => [Math.round(818 + (col - 1) * 79.83), Math.round(197 + (row - 1) * 72.25), 76, 69];
/** R35A：R20 机台生产件 ID。整框/键座/三态键/LUCK/灯光与设计同 ID；公开构建缺件时按同一坐标回退。 */
const FRAME_ID = 'R18-PROD-MACHINE-FRAME-CLEAN';
const BET_PANEL_ID = 'R18-PROD-BET-PANEL-CLEAN';
const BET_KEY_STATES = ['NORMAL', 'PRESSED', 'DISABLED'] as const;
type BetKeyState = (typeof BET_KEY_STATES)[number];
const betKeyId = (symbolId: string, state: BetKeyState): string => `R18-PROD-BET-${symbolId.toUpperCase()}-${state}`;
const LUCK_ID = (side: 'LEFT' | 'RIGHT', state: 'NORMAL' | 'LIT'): string => `R18-PROD-LUCK-${side}-${state}`;
const LAMP_ID = (state: 'NORMAL' | 'RUN' | 'STOP' | 'SENT' | 'CONSUMED'): string => `R18-PROD-LAMP-${state}`;
/** R17/R18 的 24 格外环：左右第 4 格是 LUCK 中位，不是投注项；其余 22 格画配置符号。 */
const LUCK_CELLS = new Set([9, 21]);
const LUCK_SIDE: Record<number, 'LEFT' | 'RIGHT'> = { 9: 'RIGHT', 21: 'LEFT' };
/** R18 左侧四块净板的内容区（1586×992 设计坐标）。整框烘焙了纸面/钢板，DOM 只放实时文字。 */
const PANEL_RECT = {
  record: [129, 88, 568, 112] as Rect,
  stock: [111, 260, 596, 105] as Rect,
  counts: [118, 423, 592, 330] as Rect,
  rewards: [111, 823, 596, 125] as Rect,
};
/** R18 顶部两个数码窗口与标签。 */
const READOUT_BOX = {
  left: [844, 123, 248, 60] as Rect,
  right: [1128, 123, 246, 60] as Rect,
  leftLabel: [844, 98, 248, 22] as Rect,
  rightLabel: [1128, 98, 246, 22] as Rect,
};
/** #141 R10：design-r8b 的 8 个透明符号统一 80×80 画布（原像素居中补透明边），按格心绘制 80 设计像素，
 *  可见图案与旧 73—76×69 原尺寸一致；倍率档 --lamp-scale 继续作用在这 80×80 上。 */
export const LAMP_SYMBOL_PX = 80;
const TILE: Record<string, string> = { apple: 'apple', orange: 'orange', papaya: 'papaya', bell: 'bell', watermelon: 'watermelon', star: 'star', seven: 'seven', bar: 'bar' };
/** R11：下注区只用透明抠底符号（同机台灯格），缺件回退矢量符号；绝不再把方形 symbol-tile 盖到圆形键上。 */
const BET_SYMBOL: Record<string, string> = {
  apple: 'symbol-apple', orange: 'symbol-orange', papaya: 'symbol-papaya', bell: 'symbol-bell',
  watermelon: 'symbol-watermelon', star: 'symbol-twin-star', seven: 'symbol-double-seven', bar: 'symbol-bar',
};
const betSymbol = (symbolId: string): string | null => symbolDrawAsset(symbolId, assetUrl) ?? assetUrl(BET_SYMBOL[symbolId] ?? '');

function multipliersOf(ctx: Ctx, symbolId: string): number[] {
  return [...new Set(ctx.config.machine.cells.filter((c) => c.symbolId === symbolId).map((c) => c.multiplier))].sort((a, b) => a - b);
}

/** R18/R19 生产符号优先；公开构建缺件时回退旧透明灯格符号／方形 tile。 */
function symbolCut(symbolId: string): string | null {
  return symbolDrawAsset(symbolId, assetUrl) ?? assetUrl(`symbol-tile-${symbolId}`);
}

/** 这一帧该亮的中奖格。只认已经画出来的主停和送灯，不读还没揭晓的后续落点。
 *  主停要等跑灯停住、mainStop 指向它，并且这一格确实得分。
 *  送灯只算 gifts 里已经出现、结果是押中的格；空灯和被吃的灯不亮。 */
function revealedWinIndexes(
  spin: PendingSpin | SpinRecord | null,
  mainStop: number | null,
  gifts: ReadonlyMap<number, 'payout' | 'empty' | 'eaten'>,
): Set<number> {
  const wins = new Set<number>();
  if (spin === null) return wins;
  if (mainStop !== null && spin.base.some((row) => row.cellIndex === mainStop && row.rawScore > 0)) wins.add(mainStop);
  for (const [index, result] of gifts) if (result === 'payout') wins.add(index);
  return wins;
}

function lamps(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  // 主停：动画中只亮当前格；无动画时优先读 pending，否则读上局首格。
  const trainWalk = anim?.phase === 'train';
  const trainStill = !ctx.prefs.reducedMotion && anim?.phase === 'static' && pending?.luck?.playId === 'train';
  const mainStop = trainWalk ? (pending?.stops[0] ?? null) : anim !== null ? (anim.phase === 'run' ? null : anim.cell) : pending !== null ? null : (last?.stops[0] ?? null);
  // 送灯只在已入库的 lastSpin 上展示。火车演出按已锁定的路线逐格点亮，不重抽。
  const gifts = new Map<number, 'payout' | 'empty' | 'eaten'>();
  if (pending === null && last?.luck !== null && last?.luck !== undefined) {
    for (const lamp of last.luck.lamps) gifts.set(lamp.cellIndex, lamp.result);
  } else if ((trainWalk || trainStill) && pending?.luck != null) {
    const lit = new Set(trainStill ? pending.luck.lamps.map((lamp) => lamp.cellIndex) : (anim?.trainLit ?? []));
    for (const lamp of pending.luck.lamps) if (lit.has(lamp.cellIndex)) gifts.set(lamp.cellIndex, lamp.result);
  }
  const wins = revealedWinIndexes(pending ?? last, mainStop, gifts);
  return ctx.config.machine.cells
    .map((cell) => {
      const pos = ringPosition(cell.index);
      const rect = lampRect(pos.row, pos.col);
      const bet = cell.symbolId === null ? 0 : (s.machine.bets[cell.symbolId] ?? 0);
      const running = (anim?.phase === 'run' || anim?.phase === 'train') && anim.cell === cell.index;
      const hit = mainStop === cell.index;
      const gift = gifts.get(cell.index);
      if (cell.symbolId === null) {
        const side = LUCK_SIDE[cell.index] ?? 'LEFT';
        const lit = hit || gift === 'eaten';
        const artState = lit ? 'LIT' : 'NORMAL';
        const state = running ? 'run' : gift === 'eaten' ? 'consumed' : lit ? 'lit' : 'normal';
        const art = img(assetUrl(LUCK_ID(side, artState)), 'm35-luck-art');
        const frame = running ? img(assetUrl(LAMP_ID('RUN')), 'm35-lamp-frame') : gift === 'eaten' ? img(assetUrl(LAMP_ID('CONSUMED')), 'm35-lamp-frame') : '';
        const label = `LUCK ${side === 'LEFT' ? '左' : '右'}（抽奖格，不可押分，无倍率）。${LUCK_TOTAL_NOTE}${running ? '，跑灯中' : hit ? (pending === null ? '，本局主停' : '，主停') : gift === 'eaten' ? '，送灯被吃' : ''}`;
        const win = wins.has(cell.index) ? ' is-win' : '';
        return `<div class="lamp m35-lamp m35-luck at icon-${iconTier(0).id}${lit ? ' is-hit' : ''}${win}${running ? ' running' : ''}" data-key="lamp-${cell.index}" data-cell-index="${cell.index}" data-state="${state}" data-luck="${state === 'normal' ? 'normal' : lit ? 'lit' : 'normal'}"${gift === 'eaten' ? ' data-gift="eaten"' : ''} data-symbol="" data-multiplier="0" data-icon-tier="${iconTier(0).id}" ${atVars(rect, `--lamp-scale:1;--lamp-symbol:${LAMP_SYMBOL_PX}px`)} role="img" aria-label="${esc(label)}" title="${esc(label)}">
          ${art}
          ${frame}
        </div>`;
      }
      const symbolId = cell.symbolId;
      const frameState = running ? 'RUN' : hit ? 'STOP' : gift === 'payout' ? 'SENT' : gift === 'empty' ? 'SENT' : gift === 'eaten' ? 'CONSUMED' : 'NORMAL';
      const state = frameState.toLowerCase();
      const name = symbolName(symbolId);
      const tier = iconTier(cell.multiplier);
      const labelEdge = pos.row === 1 ? 'top' : pos.row === 7 ? 'bottom' : pos.col === 1 ? 'left' : 'right';
      const reward = cellReward(ctx.config, s, cell.index);
      const giftText = gift === undefined ? '' : gift === 'payout' ? '，送灯押中' : gift === 'empty' ? '，送灯未押' : '，送灯被吃';
      const revealed = pending === null && (hit || gift === 'payout');
      const settled = revealed ? settledCellText(ctx, s, cell.index) : '';
      const live = reward.liveText === null ? '' : `；${reward.liveText}`;
      const label = `第 ${cell.index + 1} 格 ${name} ×${cell.multiplier}（${tier.label}图标）：${reward.referenceText}${settled}${live}${bet > 0 ? '，已押' : ''}${running ? '，跑灯中' : ''}${hit ? (pending === null ? '，本局落点' : '，落点') : ''}${giftText}`;
      const cutId = symbolDrawId(cell.symbolId, assetUrl) ?? (assetUrl(`lamp-symbol-${cell.symbolId}`) === null ? null : `lamp-symbol-${cell.symbolId}`);
      const cut = cutId === null ? null : assetUrl(cutId);
      const tile = cut !== null || TILE[cell.symbolId] === undefined ? null : assetUrl(`symbol-tile-${TILE[cell.symbolId]}`);
      const symbol = cut !== null
        ? `<img src="${esc(cut)}" class="lamp-symbol lamp-symbol-cut m35-lamp-symbol" alt="" aria-hidden="true" draggable="false" data-asset-id="${esc(cutId!)}">`
        : tile !== null
          ? `<img src="${esc(tile)}" class="lamp-tile m35-lamp-tile" alt="" aria-hidden="true" draggable="false" data-asset-id="${esc(`symbol-tile-${cell.symbolId}`)}">`
          : `<span class="m35-lamp-glyph" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
      const face = assetUrl('R18-PROD-LAMP-FACE');
      const faceArt = face === null ? '' : `<img src="${esc(face)}" class="m35-lamp-face-art" alt="" aria-hidden="true" draggable="false" data-asset-id="R18-PROD-LAMP-FACE">`;
      const faceAttrs = face === null ? ' data-missing-id="R18-PROD-LAMP-FACE(缺件)"' : ' data-asset-id="R18-PROD-LAMP-FACE"';
      const win = wins.has(cell.index) ? ' is-win' : '';
      return `<div class="lamp m35-lamp at icon-${tier.id} lamp-${state}${hit ? ' is-hit' : ''}${win}${running ? ' running' : ''}${gift === undefined ? '' : ` is-gift gift-${gift}`}" data-key="lamp-${cell.index}" data-cell-index="${cell.index}" data-state="${state}"${gift === undefined ? '' : ` data-gift="${gift}"`} data-multiplier="${cell.multiplier}" data-icon-tier="${tier.id}" ${atVars(rect, `--lamp-scale:${tier.scale};--lamp-symbol:${LAMP_SYMBOL_PX}px`)} role="img" aria-label="${esc(label)}" title="${esc(label)}">
        <span class="m35-lamp-face"${faceAttrs} aria-hidden="true">${faceArt}</span>
        ${symbol}
        ${img(assetUrl(LAMP_ID(frameState)), 'm35-lamp-frame')}
        ${tier.id === 'sm' ? `<span class="m35-lamp-inner-mult num" aria-hidden="true">×${cell.multiplier}</span>` : ''}
        ${ctx.prefs.showLampMultipliers && tier.id !== 'sm' ? `<span class="m35-lamp-mult num" data-edge="${labelEdge}" aria-hidden="true">×${cell.multiplier}</span>` : ''}
        ${lampYieldMarkup(ctx, s, cell.index, reward.live)}
      </div>`;
    })
    .join('');
}

interface SettledYield {
  parts: string[];
  residue: string;
  round: boolean;
}

/** 已经入库的落点或送灯。只读 lastSpin 快照，不按当前图案类型推断，也不读当前余额。揭晓未完成时不写。 */
function settledYield(ctx: Ctx, s: GameState, cellIndex: number): SettledYield | null {
  if (s.machine.pendingSpin !== null) return null;
  const spin = s.machine.lastSpin;
  if (spin === null) return null;
  const hit = spin.base.find((row) => row.cellIndex === cellIndex && row.rawScore > 0);
  if (hit === undefined) return null;
  const same = spin.base.filter((row) => row.rawScore > 0 && row.symbolId === hit.symbolId).length;
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const fruit of ctx.config.fruits) {
    const qty = spin.fruitGrant[fruit.id] ?? 0;
    if (qty <= 0) continue;
    parts.push(`${fruitName(fruit.id)} ${qty} 个`);
    seen.add(fruit.id);
  }
  for (const [id, qty] of Object.entries(spin.fruitGrant)) {
    if (qty <= 0 || seen.has(id)) continue;
    parts.push(`${fruitName(id)} ${qty} 个`);
  }
  let residue = '';
  if (spin.pointGrant > 0 && spin.credit !== null) {
    const snap = snapshotPoints(spin.pointGrant, spin.credit.rate, ctx.scale);
    parts.push(`${POINT_REWARD_NAME} ${snap.points} 分`);
    residue = snap.residue;
  }
  if (parts.length === 0) return null;
  return { parts, residue, round: same > 1 };
}

/**
 * 押分还是上局开转时的样子（逐项与 lastSpin.betSnapshot 相同，缺项按 0）。这时灯面中奖格写上局实得；
 * 加押、减押、清押之后为 false，灯面一律写下一局按当前押分的所得，上局实得只留在结果卡和读屏的「上局得」。
 */
function betsAsLastSpin(s: GameState): boolean {
  const spin = s.machine.lastSpin;
  if (spin === null) return false;
  const ids = new Set([...Object.keys(s.machine.bets), ...Object.keys(spin.betSnapshot)]);
  for (const id of ids) if ((s.machine.bets[id] ?? 0) !== (spin.betSnapshot[id] ?? 0)) return false;
  return true;
}

function settledCellText(ctx: Ctx, s: GameState, cellIndex: number): string {
  const got = settledYield(ctx, s, cellIndex);
  if (got === null) return '';
  const when = betsAsLastSpin(s) ? '本局' : '上局';
  const prefix = got.round ? `；${when}整局得` : `；${when}得`;
  return `${prefix}${got.parts.join('、')}${got.residue === '' ? '' : `，${got.residue}`}`;
}

/** 灯上可见的所得数字写法。口径与 #280 展示换算相同：押分未改时已揭晓的落点读本局快照，其余已押灯位读当前押分、组件和旧尾数。开奖过程中不写。 */
function compactYield(parts: readonly string[]): string {
  return parts.map((part) => {
    const matched = /^(.*)\s+(\d+)\s+(个|分)$/.exec(part);
    if (matched === null) return part.replace(/\s+/g, '');
    const name = matched[1] ?? '';
    const qty = matched[2] ?? '';
    const unit = matched[3] ?? '';
    if (parts.length === 1 || name === POINT_REWARD_NAME) return `${qty}${unit}`;
    return `${name}${qty}${unit}`;
  }).join('、');
}

function lampProducesFruit(ctx: Ctx, symbolId: string, fruitId: string): boolean {
  if (symbolIsPoint(ctx.config, symbolId)) return false;
  return symbolFruits(ctx.config, symbolId).includes(fruitId);
}

/**
 * 这盏已揭晓灯自己的可见所得。快照只有整局 fruitGrant／pointGrant，没有逐灯个数。
 * 一种水果只归到第一盏产出它的灯；一种积分只归到第一盏积分灯。一盏灯凑不齐单一数量时留空，合计仍在结果卡。
 * 返回 null 表示这格不是已揭晓的得分灯。
 */
function settledLampYield(ctx: Ctx, s: GameState, cellIndex: number): string | null {
  if (s.machine.pendingSpin !== null) return null;
  const spin = s.machine.lastSpin;
  if (spin === null) return null;
  const winners = spin.base.filter((row) => row.rawScore > 0);
  if (!winners.some((row) => row.cellIndex === cellIndex)) return null;
  const parts: string[] = [];
  const fruitIds = [
    ...ctx.config.fruits.map((fruit) => fruit.id),
    ...Object.keys(spin.fruitGrant).filter((id) => !ctx.config.fruits.some((fruit) => fruit.id === id)),
  ];
  const seen = new Set<string>();
  for (const id of fruitIds) {
    const qty = spin.fruitGrant[id] ?? 0;
    if (qty <= 0 || seen.has(id)) continue;
    seen.add(id);
    const owners = winners.filter((row) => lampProducesFruit(ctx, row.symbolId, id));
    if (owners[0]?.cellIndex !== cellIndex) continue;
    parts.push(`${fruitName(id)} ${qty} 个`);
  }
  if (spin.pointGrant > 0 && spin.credit !== null) {
    const owners = winners.filter((row) => symbolIsPoint(ctx.config, row.symbolId));
    if (owners[0]?.cellIndex === cellIndex) {
      const snap = snapshotPoints(spin.pointGrant, spin.credit.rate, ctx.scale);
      parts.push(`${POINT_REWARD_NAME} ${snap.points} 分`);
    }
  }
  return parts.length === 1 ? compactYield(parts) : '';
}

type LampYieldKind = 'settled' | 'preview';

/**
 * 灯面数字只有一种口径：押分仍是上局原样时，中奖格写上局实得（settled），其余已押灯写下一局预览（preview）；
 * 押分改过以后，中奖格也只写下一局预览，不再报上局数。
 */
function lampYield(ctx: Ctx, s: GameState, cellIndex: number, live: readonly RewardAmount[]): { text: string; kind: LampYieldKind } | null {
  if (s.machine.pendingSpin !== null) return null;
  if (betsAsLastSpin(s)) {
    const settled = settledLampYield(ctx, s, cellIndex);
    if (settled !== null) return settled === '' ? null : { text: settled, kind: 'settled' };
  }
  const labels = live.filter((amount) => amount.qty > 0).map((amount) => amount.label);
  return labels.length === 1 ? { text: compactYield(labels), kind: 'preview' } : null;
}

/** 灯面正显示着上局实得（深底数字）。 */
function settledYieldShown(ctx: Ctx, s: GameState): boolean {
  if (s.machine.pendingSpin !== null || !betsAsLastSpin(s)) return false;
  const spin = s.machine.lastSpin;
  if (spin === null) return false;
  return spin.base.some((row) => row.rawScore > 0 && (settledLampYield(ctx, s, row.cellIndex) ?? '') !== '');
}

function lampYieldMarkup(ctx: Ctx, s: GameState, cellIndex: number, live: readonly RewardAmount[]): string {
  const shown = lampYield(ctx, s, cellIndex, live);
  if (shown === null) return '';
  const text = esc(shown.text);
  return `<span class="m35-lamp-yield num is-${shown.kind}" data-yield="${text}" data-yield-kind="${shown.kind}" aria-hidden="true">${text}</span>`;
}

function centerDisplay(ctx: Ctx, s: GameState, ui: SpinUi): string {
  if (ui.rtpBlocked) return `<div class="display m35-display m35-rtp-notice at" id="machine-rtp-reason" data-testid="machine-rtp-reason" aria-live="polite" ${at([902, 330, 382, 230])}>
    <strong>暂不能启动</strong>
    <p>当前装配回收率超过上限 ${esc(ratioText(ctx.config.components.rtpCap).replace(/^×/, ''))}</p>
    <p>原装配与资产保留</p>
    <p>返回店铺 → 改装台，卸下或调整组件</p>
  </div>`;
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  // L01-C／R18：中央果画烘焙在整框净件上；DOM 只在画底压一条状态，不放金额、押分或结果数字。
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
  const playLabel = pending?.luck?.playId === 'train' ? 'LUCK · 火车' : pending?.luck?.playId === 'eat' ? 'LUCK · 吃灯' : pending?.luck?.playId === 'gift1' ? 'LUCK · 送1灯' : pending?.luck?.playId === 'gift2' ? 'LUCK · 送2灯' : pending?.luck?.playId === 'gift3' ? 'LUCK · 送3灯' : '';
  const showPlay = !ctx.prefs.reducedMotion && playLabel !== '' && (anim?.phase === 'train' || anim?.phase === 'land' || anim?.phase === 'static');
  const small = pending !== null ? '结果自动入库 · 明细见左侧' : last !== null ? '最近一局见左侧短卡' : '押中对应图案才计奖';
  return `<div class="display m35-display at" data-testid="machine-display" ${at([902, 586, 382, 36])} title="${esc(small)}">
    <span class="display-big">${esc(showPlay ? playLabel : big)}</span>
    <span class="display-small">${esc(small)}</span>
  </div>`;
}

function luckBanner(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  const play = pending?.luck?.playId;
  if (ctx.prefs.reducedMotion || play === undefined || (anim?.phase !== 'train' && anim?.phase !== 'land' && anim?.phase !== 'static')) return '';
  const label = play === 'train' ? 'LUCK · 火车' : play === 'eat' ? 'LUCK · 吃灯' : play === 'gift1' ? 'LUCK · 送1灯' : play === 'gift2' ? 'LUCK · 送2灯' : 'LUCK · 送3灯';
  const skip = anim?.phase === 'train' ? '<button type="button" data-action="spin-skip" data-testid="spin-skip">跳过</button>' : '';
  return `<div class="luck-banner" data-testid="luck-play-banner" data-play="${play}"><strong>${esc(label)}</strong>${skip}</div>`;
}

function machineGrowthPanel(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '';
  const need = upgradeSalesNeedMinor(ctx.scale);
  const cost = upgradeCostMinor(ctx.scale);
  const sales = s.growth.paidFruitBaseMinor;
  const salesMet = sales >= need;
  const availableCash = s.wallet.cash - s.wallet.frozen;
  const gap = Math.max(0, cost - availableCash);
  const level = s.machine.level;
  const profile = s.machine.ruleProfile === 'mixed' ? 'mixed' : 'classic';
  const profileName = profile === 'mixed' ? MIXED_PROFILE_LABEL : CLASSIC_PROFILE_LABEL;
  const target = profile === 'mixed' ? 'classic' : 'mixed';
  const switched = level >= 2 ? trial(ctx, { type: 'SetRuleProfile', profile: target }) : null;
  const pending = s.machine.pendingSpin !== null;
  const upgradeNote = pending && level < 2
    ? '开奖中，结束后再升级。'
    : level >= 2 ? '整机已经是二级。' : salesMet ? (gap > 0 ? `还差 ${money(gap, ctx.scale)} 币。升级花 ${money(cost, ctx.scale)} 币，不耗材料。` : `可以花 ${money(cost, ctx.scale)} 币升级，不耗材料。`) : `营业水果还差 ${money(need - sales, ctx.scale)} 币基础价值。`;
  const switchNote = level < 2
    ? '升到二级后可以换到试跑规则档，也可以再换回经典档。'
    : pending
      ? '开奖中，结束后再换档。'
      : switched?.ok ? (target === 'mixed' ? '可以换到试跑规则档。默认仍是经典档。' : '可以换回经典档。') : (switched?.reason ?? '');
  const summary = level < 2
    ? (!salesMet ? `整机 一级 · 营业还差 ${money(need - sales, ctx.scale)} 币` : gap > 0 ? `整机 一级 · 还差 ${money(gap, ctx.scale)} 币` : '整机 一级 · 可升到二级')
    : `整机 二级 · ${profileName}`;
  const upgradeButton = level >= 2 || !salesMet || pending ? '' : `<button type="button" data-action="upgrade-machine" data-testid="upgrade-machine">升到二级 · ${money(cost, ctx.scale)} 币</button>`;
  const switchButton = level < 2 || pending ? '' : `<button type="button" data-action="rule-profile" data-arg="${target}" data-testid="rule-profile">${target === 'mixed' ? '换到试跑规则档' : '换回经典档'}</button>`;
  const pendingPlay = s.machine.pendingSpin?.luck?.playId ?? s.machine.lastSpin?.luck?.playId ?? 'none';
  const open = ctx.ui.machineGrowthOpen === true;
  // #297：标识跟在机台名称旁边。展开的说明从名称下沿落下，不再贴在存货标题旁。
  return `<section class="mc-growth" data-testid="machine-growth" data-open="${open ? 'true' : 'false'}" data-pending-play="${pendingPlay}">
    <button type="button" class="mc-growth-toggle" data-action="machine-growth-toggle" data-testid="machine-growth-toggle" aria-expanded="${open ? 'true' : 'false'}">
      <span data-testid="machine-level">${esc(summary)}</span>
    </button>
    ${open ? `<div class="mc-growth-body">
      <p data-testid="machine-upgrade-progress">营业水果 ${esc(money(sales, ctx.scale))} / ${esc(money(need, ctx.scale))} 币</p>
      <p>${esc(upgradeNote)}</p>
      ${upgradeButton}
      <p data-testid="machine-rule">${esc(switchNote)}</p>
      ${profile === 'mixed' || level >= 2 ? `<p class="mc-pilot" data-testid="machine-pilot">${esc(SYSTEMS_PILOT_NOTICE)}</p>` : ''}
      ${switchButton}
    </div>` : ''}
  </section>`;
}

/** 一盏灯的玩家文字：图案、大小和倍率，以及押中、未押或被吃。不写程序格位。 */
function luckLampText(ctx: Ctx, cellIndex: number, result: 'payout' | 'empty' | 'eaten'): string {
  const cell = ctx.config.machine.cells[cellIndex];
  const mark = result === 'payout' ? '押中' : result === 'eaten' ? '被吃' : '未押';
  if (cell === undefined || cell.symbolId === null) return 'LUCK · 被吃';
  const size = cell.tier === 'small' || cell.tier === 'bar60' ? '小' : '大';
  return `${symbolName(cell.symbolId)}${size} ×${cell.multiplier} ${mark}`;
}

/** L01-C 左上结果纸（138,190,543,147）：只读 pendingSpin／lastSpin；完整字段仍由 settlementDetail 在弹层展示。
 *  #141 R8：左侧结果纸只显示本局/上局水果个数与得分；扣分、交易号、查看明细保留在 DOM 但不再上屏。 */
function resultCard(ctx: Ctx, s: GameState): string {
  const sc = ctx.scale;
  const pending = s.machine.pendingSpin;
  const last = s.machine.lastSpin;
  /** 无 pending/last 的干净空态：只保留标题、一处“尚无记录”和右侧“得分 —”。 */
  const empty = pending === null && last === null;
  let tag = '尚无记录';
  let fruitLine = '尚无记录';
  /** 结果纸上的水果行 HTML：多种水果时每项单独不可断行，避免“西瓜／+12”被拆开。 */
  let fruitHtml = esc(fruitLine);
  let summaryLabel = '上局水果';
  let summaryClass = '';
  let pointLine = '—';
  let meta = '押分后启动，停灯后在此显示最近一局。';
  let charge = '';
  let txn = '';
  let mark = '';
  let lastLuckLine = '';
  let canDetail = false;
  let disabledReason = '尚无开奖记录';

  if (pending !== null) {
    tag = '待入库';
    fruitLine = '开奖中…';
    fruitHtml = esc(fruitLine);
    pointLine = '—';
    txn = pending.spinId;
    meta = '停灯后显示明细';
    charge = spinCharge(pending, sc);
    disabledReason = '开奖中，停灯后可查看明细';
  } else if (last !== null) {
    tag = '已入库';
    canDetail = true;
    txn = last.spinId;
    charge = spinCharge(last, sc);
    const wins = last.base.filter((h) => h.rawScore > 0);
    const grants = Object.entries(last.fruitGrant).filter(([, qty]) => qty > 0);
    pointLine = lastSpinPoints(last, sc);
    if (wins.length === 0) {
      const where = last.base.map((h) => symbolName(h.symbolId)).join('、');
      fruitLine = '0 个';
      fruitHtml = esc(fruitLine);
      meta = `落在${esc(where)}，本次未押该项，获得 0 水果、0 积分`;
      const first = last.base[0];
      mark = first === undefined ? '' : img(symbolCut(first.symbolId), 'mc-record-symbol');
    } else {
      const pointSnap = last.pointGrant > 0 && last.credit !== null ? snapshotPoints(last.pointGrant, last.credit.rate, sc) : null;
      const pointText = pointSnap === null ? '' : `机台积分 +${pointSnap.points} 分`;
      const fruitSpans = grants.map(([fruit, qty]) => `<span class="mc-gain">${esc(`${fruitName(fruit)} +${qty} 个`)}</span>`).join('');
      if (grants.length > 0 && pointText !== '') {
        fruitLine = `${grants.map(([fruit, qty]) => `${fruitName(fruit)} +${qty} 个`).join(' · ')} · ${pointText}`;
        fruitHtml = `${fruitSpans}<span class="mc-gain">${esc(pointText)}</span>`;
        summaryLabel = '上局所得';
        summaryClass = ' has-both';
      } else if (pointText !== '') {
        fruitLine = pointText;
        fruitHtml = esc(pointText);
        summaryLabel = '上局得分';
        summaryClass = ' is-point';
      } else if (grants.length > 0) {
        fruitLine = grants.map(([fruit, qty]) => `${fruitName(fruit)} +${qty} 个`).join(' · ');
        fruitHtml = fruitSpans;
        summaryClass = grants.length > 1 ? ' multi' : '';
      } else {
        fruitLine = '0 个';
        fruitHtml = esc(fruitLine);
      }
      const top = [...grants].sort((x, y) => y[1] - x[1])[0];
      const pointSymbol = wins.find((h) => symbolIsPoint(ctx.config, h.symbolId))?.symbolId;
      mark = top === undefined ? img(symbolCut(pointSymbol ?? wins[0]!.symbolId), 'mc-record-symbol') : inventoryFruitIcon(top[0], fruitName(top[0]), 70);
      const hits = last.base
        .filter((h) => h.bet > 0)
        .map((h) => `第${h.cellIndex + 1}格 ${symbolName(h.symbolId)}×${h.multiplier} · 押${h.bet}注`)
        .join('；');
      meta = esc(hits);
    }
    // G-LUCK 短卡：吃灯／1—3 灯与每个送灯的“中奖／空灯／被吃”。只读 lastSpin.luck，不按当前配置重抽。
    if (last.luck !== null && last.luck !== undefined) {
      const luck = last.luck;
      const pilot = last.rule?.pilot === true ? '试跑规则档 · ' : '';
      if (luck.playId === 'train') {
        tag = 'LUCK · 火车';
        const detail = luck.lamps.map((lamp) => luckLampText(ctx, lamp.cellIndex, lamp.result)).join(' · ');
        meta = esc(detail);
        lastLuckLine = `${pilot}火车：${detail}`;
      } else if (luck.giftCount === 0) {
        tag = '吃灯';
        meta = '停中 LUCK，本次没有送出灯';
        lastLuckLine = `${pilot}LUCK · 吃灯：本次没有送出灯`;
      } else {
        tag = `LUCK · 送${luck.giftCount}灯`;
        const detail = luck.lamps.map((lamp) => luckLampText(ctx, lamp.cellIndex, lamp.result)).join(' · ');
        meta = esc(detail);
        lastLuckLine = `${pilot}送${luck.giftCount}灯：${detail}`;
      }
      if (wins.length === 0) {
        fruitLine = '0 个';
        fruitHtml = esc(fruitLine);
      }
      if (luck.giftCount === 0 && grants.length === 0) {
        const side = LUCK_SIDE[last.stops[0] ?? -1] ?? 'LEFT';
        mark = img(assetUrl(LUCK_ID(side, 'LIT')), 'mc-record-symbol');
      }
    }
  }
  // 扣分说明拆成“本次扣 N 分”与“（每分 R 币）”两行，适配虚线右侧窄栏；交易号放在扣分下方。
  const cut = charge.indexOf('（');
  const chargeHtml = charge === '' ? '本次未扣分' : cut < 0 ? `本次${esc(charge)}` : `<span>本次${esc(charge.slice(0, cut))}</span><span>${esc(charge.slice(cut))}</span>`;
  const luckAttr = last?.luck == null ? 'none' : last.luck.playId === 'train' ? 'train' : last.luck.giftCount === 0 ? 'ate' : String(last.luck.giftCount);
  const residue = pending === null && last !== null && last.pointGrant > 0 && last.credit !== null ? snapshotPoints(last.pointGrant, last.credit.rate, sc).residue : '';
  return `<section class="mc-record m35-record at${empty ? ' is-zero' : ''}" data-testid="mc-record" data-luck="${luckAttr}" aria-labelledby="result-h" ${at(PANEL_RECT.record)}>
    <div class="mc-record-mark" aria-hidden="true">${mark}</div>
    <div class="mc-record-main">
      <h2 id="result-h" class="m35-panel-title">上局收获</h2>
      ${empty
        ? `<p class="mc-result-line fruits is-empty" data-testid="mc-result-fruits"><b data-testid="mc-result-summary">尚无记录</b></p>`
        : `<p class="mc-result-line fruits${summaryClass}" data-testid="mc-result-fruits"><span class="mc-line-label">${pending !== null ? '水果' : summaryLabel}</span><b data-testid="mc-result-summary">${fruitHtml}</b></p>`}
      ${lastLuckLine === '' ? '' : `<p class="mc-result-luck" data-testid="mc-result-luck">${esc(lastLuckLine)}</p>`}
      <p class="mc-result-line points" data-testid="mc-result-points"><span class="mc-line-label">${pending !== null ? '得分' : '上局得分'}</span><b data-testid="mc-result-point-value">${esc(pointLine)}</b></p>
      ${residue === '' ? '' : `<p class="mc-residue" data-testid="mc-result-residue">${esc(residue)}</p>`}
      <p class="mc-tag mc-legacy-copy" data-tag="${esc(tag)}">${tag === '已入库' ? icon('check') : ''}${esc(tag)}</p>
      <p class="mc-result-meta mc-legacy-copy" data-testid="mc-result-meta">${meta}</p>
    </div>
    <div class="mc-result-foot mc-legacy-copy">
      <p class="mc-result-charge">${chargeHtml}</p>
      ${txn === '' ? '' : `<p class="mc-result-txn">交易 <span class="num">${esc(txn)}</span></p>`}
    </div>
    <div class="m35-record-side">
      ${empty ? '' : `<span class="m35-record-tag" data-tag="${esc(tag)}">${tag === '已入库' ? icon('check') : ''}${esc(tag)}</span>`}
      <span class="m35-record-point" data-testid="mc-result-gain"><small>${pending !== null ? '所得' : '本局所得'}</small><b class="num">${gainHtml(last, pending !== null, sc)}</b></span>
      <button type="button" class="mc-detail-btn" data-action="machine-detail" data-testid="machine-detail"${empty ? ' hidden' : ''}${canDetail ? '' : ` disabled title="${esc(disabledReason)}"`}>查看明细 ›</button>
    </div>
  </section>`;
}

/** 收获卡右侧：水果写个数，积分写快照整分，空奖写未中。只读快照，不读当前余额。 */
function gainHtml(last: SpinRecord | null, pending: boolean, scale: number): string {
  if (pending) return '开奖中';
  if (last === null) return '—';
  const parts = Object.entries(last.fruitGrant)
    .filter(([, qty]) => qty > 0)
    .map(([id, qty]) => `<span>${esc(`${fruitName(id)} +${qty} 个`)}</span>`);
  if (last.pointGrant > 0 && last.credit !== null) {
    const snap = snapshotPoints(last.pointGrant, last.credit.rate, scale);
    parts.push(`<span>${esc(`机台积分 +${snap.points} 分`)}</span>`);
  }
  if (parts.length === 0) return '未中';
  return parts.join('');
}

/** 数码屏只放数字。有积分显示快照整分；否则显示入库个数；空奖为 0。零头不写进数字。 */
function harvestView(s: GameState, scale: number): { digits: string; label: string; aria: string; residue: string } {
  if (s.machine.pendingSpin !== null) return { digits: '0000', label: '收获', aria: '开奖中，尚未入库', residue: '' };
  const last = s.machine.lastSpin;
  if (last === null) return { digits: '0000', label: '本局收获', aria: '尚无收获记录', residue: '' };
  const fruits = Object.entries(last.fruitGrant).filter(([, qty]) => qty > 0);
  if (last.pointGrant > 0 && last.credit !== null) {
    const snap = snapshotPoints(last.pointGrant, last.credit.rate, scale);
    const aria = snap.residue === '' ? `本局收获 · 机台分 ${snap.points}` : `本局收获 · 机台分 ${snap.points}，${snap.residue}`;
    return { digits: String(snap.points).padStart(4, '0'), label: '本局收获 · 机台分', aria, residue: snap.residue };
  }
  if (fruits.length > 0) {
    const total = fruits.reduce((sum, [, qty]) => sum + qty, 0);
    const names = fruits.map(([id]) => fruitName(id)).join('、');
    return { digits: String(total).padStart(4, '0'), label: `本局收获 · ${names}`, aria: `本局收获 · ${names} ${total}`, residue: '' };
  }
  return { digits: '0000', label: '本局收获 · 未中', aria: '未中', residue: '' };
}

/** 上局积分文案：整分只读该局 pointGrant 与 rate。零头另写一句，不回读当前余额。 */
function lastSpinPoints(spin: SpinRecord, sc: number): string {
  if (spin.pointGrant <= 0) return '机台积分 +0 分';
  if (spin.credit === null) return `+${money(spin.pointGrant, sc)} 币（旧钱包扣注局无积分）`;
  const snap = snapshotPoints(spin.pointGrant, spin.credit.rate, sc);
  return snap.residue === '' ? `机台积分 +${snap.points} 分` : `机台积分 +${snap.points} 分，${snap.residue}`;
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
    `<dt>押分快照</dt><dd>${bets.length === 0 ? '无' : bets.map(([sym, v]) => `${esc(symbolName(sym))} ${v} 注`).join('、')}</dd>`,
    charge,
  ];
  if (last.luck !== null && last.luck !== undefined) {
    const play = last.luck.playId === 'train' ? '火车' : last.luck.giftCount === 0 ? '吃灯（0 灯）' : `送${last.luck.giftCount}灯`;
    const pilot = last.rule?.pilot === true ? ` · ${MIXED_RULE_VERSION}` : '';
    rows.push(`<dt>LUCK 触发</dt><dd data-testid="settle-luck">主停 LUCK · ${play}${pilot}</dd>`);
    for (const [i, lamp] of last.luck.lamps.entries()) {
      const title = last.luck.playId === 'train' ? `火车 ${i + 1}` : `送灯 ${i + 1}`;
      rows.push(`<dt>${title}</dt><dd data-testid="settle-gift-${i}">${esc(luckLampText(ctx, lamp.cellIndex, lamp.result))}</dd>`);
    }
  }
  const teaching = tutorialState(s)?.teachingSpin;
  if (teaching?.spinId === last.spinId && teaching.complete !== null) rows.push(`<dt>来源</dt><dd data-testid="settle-source">教学首抽：固定苹果落点，使用本局押分与真实结算；不是额外赠果或旧版校准。</dd>`);
  // 逐个命中格展示（多格时按记录顺序列出，结果仍只读 lastSpin）。
  for (const [i, hit] of last.base.entries()) {
    const tag = last.base.length > 1 ? ` ${i + 1}` : '';
    rows.push(`<dt>命中格${tag}</dt><dd data-testid="hit-${i}">第 ${hit.cellIndex + 1} 格 ${esc(symbolName(hit.symbolId))} ×${hit.multiplier} · ${hit.bet > 0 ? `已押 ${hit.bet} 注` : '<b>未押</b>'}</dd>`);
    rows.push(`<dt>原得分${tag}</dt><dd><span class="num">${hit.bet} × ${hit.multiplier} = ${hit.rawScore}</span> 分</dd>`);
  }
  // #141 R5B：上局水果与上局积分分两行，单位不互换；水果只读 fruitGrant，积分只读 pointGrant。
  const fruitRows = ctx.config.fruits.map((f) => f.id).filter((id) => Object.hasOwn(last.fruitGrant, id) && (last.fruitGrant[id] ?? 0) > 0);
  const fruitTotal = Object.values(last.fruitGrant).reduce((a, b) => a + b, 0);
  const fruitText = fruitTotal > 0
    ? esc(fruitRows.map((f) => `${fruitName(f)} +${last.fruitGrant[f]} 个`).join('、'))
    : Object.keys(last.valueAfterModifiers).length > 0
      ? '0 个（本局价值记入尾数）'
      : '0 个（本局不产水果）';
  rows.push(`<dt>上局水果</dt><dd data-testid="settle-fruits">${fruitText}</dd>`);
  const pointSnap = last.pointGrant > 0 && last.credit !== null ? snapshotPoints(last.pointGrant, last.credit.rate, sc) : null;
  const pointText = last.pointGrant <= 0
    ? '机台积分 +0 分'
    : last.credit === null
      ? `+${money(last.pointGrant, sc)} 币（旧钱包扣注局无积分）`
      : `机台积分 +${pointSnap?.points ?? 0} 分（机台金币 +${money(last.pointGrant, sc)} 币）`;
  const pointResidue = pointSnap !== null && pointSnap.residue !== '' ? `<small class="mc-gain-residue">${esc(pointSnap.residue)}</small>` : '';
  rows.push(`<dt>上局得分</dt><dd data-testid="settle-points">${esc(pointText)}${pointResidue}</dd>`);
  // 奖励只读本局快照（#103）：水果来自 valueAfterModifiers／fruitGrant，不按当前图案映射推导，
  // 因此迁移前旧局（如铃铛→梨）与旧果篮快照都按当时结果展示；#141 R5B 的积分局没有水果记录。
  const fruits = ctx.config.fruits.map((f) => f.id).filter((id) => Object.hasOwn(last.valueAfterModifiers, id) || Object.hasOwn(last.fruitGrant, id));
  const winning = [...new Set(last.base.filter((h) => h.rawScore > 0).map((h) => symbolName(h.symbolId)))];
  if (last.pointGrant > 0) {
    rows.push(`<dt>映射</dt><dd data-testid="settle-map">${esc(winning.join('、'))} → 机台积分（不出水果、不结转尾数）</dd>`);
  } else if (fruits.length === 0) {
    const where = last.base.map((h) => symbolName(h.symbolId)).join('、');
    rows.push(`<dt>结果</dt><dd>${where === '' ? '停中 LUCK，吃灯' : `落在${esc(where)}，本次未押该项，获得 0 水果`}</dd>`);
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
    const grant = last.fruitGrant[fruit] ?? 0;
    const value = last.valueAfterModifiers[fruit] ?? 0;
    const remainder = last.newRemainders[fruit] ?? 0;
    const name = esc(fruitName(fruit));
    const price = grant > 0 ? (value - remainder) / grant : null;
    rows.push(`<dt>奖励价值</dt><dd data-testid="settle-value-${esc(fruit)}">${name} <span class="num">${money(value, sc)}</span> 币（本局所得＋该水果旧尾数）${price === null ? '' : `，当局单价 ${money(price, sc)} 币`}</dd>`);
    if (price !== null) rows.push(`<dt>换算入库</dt><dd data-testid="settle-conversion-${esc(fruit)}">${remainder > 0 ? `⌊${money(value, sc)} ÷ ${money(price, sc)}⌋` : `${money(value, sc)} ÷ ${money(price, sc)}`} = ${grant} 个${name}${remainder > 0 ? `，余 ${money(remainder, sc)} 币（向下取整）` : ''}（按当局结算记录）</dd>`);
    rows.push(`<dt>整数处理</dt><dd><span class="num">${grant}</span> 个 ${name} ＋ 尾数 <span class="num">${money(remainder, sc)}</span> 币（尾数可单独回收，不能交订单）</dd>`);
    rows.push(`<dt>入库</dt><dd>+${grant} 个，当前 ${name} <span class="num">${s.inventory.fruits[fruit] ?? 0}</span> 个</dd>`);
  }
  if (mods.length > 0) {
    rows.push(`<dt>组件修正</dt><dd>${mods.map((m) => `${LAYER_NAMES[m.layer] ?? `${symbolName(m.symbolId ?? '')}权重`} ${ratioText(m.ratio)}`).join('、')}</dd>`);
  }
  return `<dl class="settle">${rows.join('')}</dl>`;
}

/** 押分模块（F02-L01-bet-module，75×157）：顶部“−”条＝减，数码玻璃＝押分输入，圆形图案键＝加；文字/数值为实时层。
 *  #141 R5B：圆形键上按该图案最高倍率档显示尺寸不同的现有符号图（同一套图，只等比缩放），奖励文案标出积分或水果。 */
function betCards(ctx: Ctx, s: GameState): string {
  const { min, max } = ctx.config.machine.bet;
  return betOrder(ctx)
    .map((id) => ctx.config.machine.symbols.find((sym) => sym.id === id)!)
    .map((sym) => {
      const bet = s.machine.bets[sym.id] ?? 0;
      const can = trial(ctx, { type: 'SetBet', symbolId: sym.id, amount: bet });
      const locked = !can.ok || ctx.ui.spin !== null;
      const name = symbolName(sym.id);
      const mults = multipliersOf(ctx, sym.id).map((m) => `×${m}`).join(' ');
      const tier = symbolIconTier(ctx.config, sym.id);
      const top = topMultiplier(ctx.config, sym.id);
      const hit = bet > 0 ? betHitLines(ctx.config, s, [sym.id])[0]?.text ?? '未押' : '未押';
      const reward = bet > 0 ? `${hit}，倍率 ${mults}` : `${name}：未押`;
      const decOff = locked || bet === 0;
      const incOff = locked || bet >= max;
      const state: BetKeyState = incOff ? 'DISABLED' : bet > 0 ? 'PRESSED' : 'NORMAL';
      const keyArt = (which: BetKeyState, extra = '') => {
        const url = assetUrl(betKeyId(sym.id, which));
        return url === null ? '' : `<img src="${esc(url)}" class="m35-key-art m35-key-${which.toLowerCase()}${extra}" alt="" aria-hidden="true" draggable="false" data-asset-id="${esc(betKeyId(sym.id, which))}">`;
      };
      const minusArt = (which: BetKeyState) => {
        const id = `R18-PROD-BET-MINUS-${which}`;
        const url = assetUrl(id);
        return url === null ? '' : `<img src="${esc(url)}" class="m35-minus-art m35-minus-${which.toLowerCase()}" alt="" aria-hidden="true" draggable="false" data-asset-id="${id}">`;
      };
      const bezelUrl = assetUrl('R18-PROD-BET-READOUT-BEZEL');
      const bezel = bezelUrl === null ? '' : `<img src="${esc(bezelUrl)}" class="m35-bezel-art" alt="" aria-hidden="true" draggable="false" data-asset-id="R18-PROD-BET-READOUT-BEZEL">`;
      const index = betOrder(ctx).indexOf(sym.id);
      const x = assetUrl(BET_PANEL_ID) === null ? 790 + 75.5 * index : (BET_COLUMN_CENTERS[index] ?? 826 + 75.5 * index) - 36;
      return `<div class="bet-card m35-bet at${bet > 0 ? ' bet-on' : ''}${keyArt('NORMAL') === '' ? '' : ' has-module'}" data-key="bet-${sym.id}" data-testid="bet-${sym.id}" data-icon-tier="${tier.id}" data-top-multiplier="${top}" data-key-state="${state}" ${at([x, 800, 72, 169])}>
        <button type="button" class="m35-minus" data-action="bet-dec" data-arg="${sym.id}" aria-label="${esc(name)}减少押分" title="${esc(name)}减少押分"${decOff ? ' disabled' : ''}>
          ${minusArt('NORMAL')}${minusArt('PRESSED')}${minusArt('DISABLED')}<span class="m35-minus-glyph" aria-hidden="true">−</span>
        </button>
        ${bezel}
        <input class="m35-bet-input num" type="number" inputmode="numeric" min="0" max="${max}" step="1" value="${bet}" data-action="bet-set" data-arg="${sym.id}" aria-label="${esc(name)}押分（0 或 ${min}—${max}）"${locked ? ' disabled' : ''}>
        <button type="button" class="m35-plus m35-plus-${state.toLowerCase()}" data-action="bet-inc" data-arg="${sym.id}" aria-label="${esc(name)}增加押分" title="${esc(`${name}：${reward}，倍率 ${mults}`)}" style="--token:${tier.token}px"${incOff ? ' disabled' : ''}>
          ${keyArt('NORMAL')}${keyArt('PRESSED')}${keyArt('DISABLED')}
          <span class="m35-key-fallback" aria-hidden="true">${esc(name.slice(0, 1))}</span>
        </button>
        <span class="bet-flag">${bet > 0 ? '✓ 已押' : '未押'}</span>
        <span class="bet-info">${bet > 0 ? `${esc(hit)} <span class="bet-mult num">${mults}</span>` : '未押'}</span>
        <button type="button" class="bet-rule-label" data-action="bet-rule" data-arg="${sym.id}" aria-label="${esc(name)}奖励与倍率规则">${img(betSymbol(sym.id), 'bet-symbol', 22)}<span class="bet-name">${esc(name)}</span></button>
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
  rtpBlocked: boolean;
  extra: string;
  ok: boolean;
  clearReason: string | null;
  clearShared: boolean;
  /** 机台分账（#120）余额读模型；旧配置为 null（钱包扣注）。 */
  credit: CreditBalance | null;
  /** 押满本次押分还需投入的整分币（最小单位）；够了为 0。 */
  need: number;
}

/** 扣款与禁用原因的唯一来源：均来自领域试算，短卡下的反馈行与水果机启动/清空共用。 */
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
      extra = `<button type="button" data-action="nav" data-arg="inventory">去库存出售</button><button type="button" data-action="nav" data-arg="recovery">查看恢复方式</button>`;
    } else if (can.code === 'E_INSUFFICIENT_CREDITS' && credit !== null) {
      reason = `机台分不足：本次押 ${units} 分，可押 ${credit.whole} 分，还需投 ${money(need, ctx.scale)} 币`;
      // 能补够时账单纸右侧已有“补够”键，这里不再放第二个同义按钮。
      extra = need <= available(s)
        ? ''
        : `<button type="button" data-action="nav" data-arg="inventory">去库存出售</button><button type="button" data-action="nav" data-arg="recovery">查看恢复方式</button>`;
    }
  }
  const ok = can.ok && !spinning;
  // 清空押分的可用性来自领域试算（搜箱中、开奖中、会话不可写等），UI 只额外排除“本来就没有押分”。
  const clearReason = units === 0 ? '尚未押分' : spinning ? '正在开奖，结果入库后可清空' : clear.ok ? null : clear.reason;
  // 清空原因与启动原因相同（如搜箱中）时不重复显示，按钮指向同一行说明。
  const clearShared = clearReason !== null && clearReason === reason && !ctx.ui.betNote;
  return { units, base, cost, modText, spinning, reason, rtpBlocked: !spinning && !can.ok && can.code === 'E_RTP_CAP', extra, ok, clearReason, clearShared, credit, need };
}

/** 机台余额区（#120）：可押整数分、不足 1 分的余分、机台金币（可退整分币与不足 0.01 币尾数），以及投币／补够／退币。 */
function creditPanel(ctx: Ctx, s: GameState, ui: SpinUi, credit: CreditBalance): string {
  const sc = ctx.scale;
  const insert = trial(ctx, { type: 'InsertCoins', amountMinor: 1 });
  const withdraw = trial(ctx, { type: 'WithdrawCoins' });
  const fill = ui.need > 0 ? trial(ctx, { type: 'InsertCoins', amountMinor: ui.need }) : null;
  const residue = credit.residue.num === 0 ? '' : `，尾数 <span class="num" data-testid="credit-residue">${exactMoney(credit.residue, sc)}</span> 币（不足 0.01 币，留在水果机）`;
  const frac = credit.fraction.num === 0 ? '' : ` · 余 <span class="num" data-testid="credit-fraction">${fractionText(credit.fraction)}</span> 分`;
  const withdrawReason = withdraw.ok ? '' : withdraw.code === 'E_CREDIT_EMPTY' ? '没有可退的整分币' : withdraw.reason;
  // R8：余额/投币块只保留在 DOM（既有测试与试算入口），CSS 不再在左栏上屏；投币统一走机台铜槽。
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
  // R40：隐藏的 creditPanel 之外，在投币弹窗里给出可见的补够/退币路径；动作仍复用同一领域命令。
  const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
  const need = coinsNeeded(credit.value, credit.rate, units);
  const fill = need > 0 ? trial(ctx, { type: 'InsertCoins', amountMinor: need }) : null;
  const withdraw = trial(ctx, { type: 'WithdrawCoins' });
  const spinning = ctx.ui.spin !== null || s.machine.pendingSpin !== null;
  const withdrawReason = withdraw.ok ? '' : withdraw.code === 'E_CREDIT_EMPTY' ? '没有可退的整分币' : withdraw.reason;
  const fillReason = spinning ? '正在开奖，停灯后再操作' : fill !== null && !fill.ok ? fill.reason : '';
  // 新手投币说明：投币前讲清机台分、可退与“先投 1 币”；投完后保留“点完成”提示。
  const tut = tutorialState(s);
  const teachingPhase = tut !== null && tutorialPhase(s) === 'spin';
  const coinInserted = teachingPhase && tut.teachingInsert !== null;
  const teachingCoin = teachingPhase && !coinInserted;
  const guideBlock = teachingCoin
    ? `<section class="coin-guide" data-testid="coin-guide" aria-label="新手投币引导">
        <b class="coin-guide-title">新手引导 · 先投 1 币</b>
        <p>投币换的是<strong>机台分</strong>，押分只扣机台分，不动机台外的钱。整分币可以退；不足 0.01 币的尾数会留在水果机。</p>
        <p class="coin-guide-steps"><span><i aria-hidden="true">1</i>点下面铜槽“投入 1 币”</span><span><i aria-hidden="true">2</i>点“完成”关掉弹窗</span><span><i aria-hidden="true">3</i>回机台押苹果 1 分</span></p>
        <span class="coin-guide-pointer" aria-hidden="true">↓ 先投这里 ↓</span>
      </section>`
    : '';
  const doneBlock = coinInserted
    ? `<section class="coin-guide coin-guide-done" data-testid="coin-guide-done" aria-label="投币完成提示">
        <b class="coin-guide-title">已投 1 币</b>
        <p>点底部“完成”关掉弹窗，再去押苹果 1 分。</p>
      </section>`
    : '';
  return `<div class="coin-operation">
    ${guideBlock}${doneBlock}
    <p class="coin-tip" data-testid="coin-tip">点铜槽“投入 1 币”，每点一次进 1 币，可连续点击；也可在下面手动输入数量，或在这里补够/退币，或点“完成”。</p>
    <div class="coin-balances" aria-live="polite"><span><small>钱包可用</small><strong><b class="num" data-testid="coin-wallet">${money(available(s), sc)}</b> <em>币</em></strong></span><span><small>机台可押</small><strong><b class="num" data-testid="coin-credits">${credit.whole}</b> <em>分</em></strong></span></div>
    <section class="coin-credit-actions" data-testid="coin-credit-actions" aria-labelledby="coin-credit-actions-title">
      <h3 id="coin-credit-actions-title">机台分操作</h3>
      <div class="coin-credit-row">
        ${need > 0 ? `<button type="button" class="primary" data-action="credit-fill" data-testid="credit-fill-visible"${fill?.ok && !spinning ? '' : ' disabled'}${fillReason === '' ? '' : ` title="${esc(fillReason)}"`}>补够本次押分 ${money(need, sc)} 币</button>` : ''}
        <button type="button" data-action="credit-withdraw" data-testid="credit-withdraw-visible"${withdraw.ok && !spinning ? '' : ' disabled'}${withdrawReason === '' ? '' : ` title="${esc(withdrawReason)}"`}>${withdraw.ok ? `退币，退回 ${money(credit.refundable, sc)} 币` : '退币'}</button>
      </div>
      <p class="coin-credit-note" data-testid="coin-credit-note">${esc(withdrawReason !== '' ? withdrawReason : fillReason !== '' ? fillReason : '补够只投入本次押注缺口；退币只退整分币。')}</p>
    </section>
    <section class="coin-quick coin-quick-feeder${teachingCoin ? ' is-guided' : ''}" aria-labelledby="coin-quick-title">
      <h3 id="coin-quick-title">投入金币</h3>
      ${teachingCoin ? '<span class="coin-guide-tag" aria-hidden="true">先投这里</span>' : ''}
      <button type="button" class="coin-feeder" data-key="coin-feeder" data-action="credit-one" data-testid="credit-one"${one.ok ? '' : ' disabled'} aria-label="投币：每次点击放入1币，可连续点击" aria-describedby="coin-one-help">
        ${coinC2Chute('coin-chute-scene') ?? coinChute('coin-chute-scene', '<span class="coin-fx-stage" data-coin-fx data-key="coin-fx" data-keep></span>')}
        <span class="coin-feeder-label">投 入 1 币</span>
      </button>
      <p class="coin-receipt" data-coin-receipt data-key="coin-receipt" data-keep role="status">每点一次放入 1 币 · 可连续点击</p>
      <p id="coin-one-help" class="${one.ok ? 'muted' : 'reason'}">${one.ok ? '游戏币竖放入槽，依次滑入左侧开口' : esc(one.reason)}</p>
    </section>
    <details class="coin-manual" data-testid="coin-manual" aria-labelledby="coin-manual-title"${ctx.ui.creditManualOpen ? ' open' : ''}>
      <summary class="coin-manual-summary" data-testid="coin-manual-summary"><span class="coin-manual-title" id="coin-manual-title">手动输入数量</span><span class="coin-manual-hint" aria-hidden="true">${ctx.ui.creditManualOpen ? '收起' : '展开'}</span></summary>
      <div class="coin-manual-body">
        <label class="coin-input" for="coin-amount">投币数量（币）</label>
        <div class="coin-manual-row"><input id="coin-amount" class="num" type="text" inputmode="decimal" autocomplete="off" data-action="credit-amount" data-testid="credit-amount" value="${amountMinor > 0 ? money(amountMinor, sc).replace(/,/g, '') : ''}" aria-describedby="credit-amount-help"${t?.ok ? '' : ' aria-invalid="true"'}>
        <button type="button" class="primary" data-action="dialog-confirm" data-testid="dialog-confirm"${t?.ok ? '' : ' disabled'}>确认投币</button></div>
        <p id="credit-amount-help" class="muted">输入大于 0 的数量，最多两位小数。</p>
        <div class="coin-manual-feedback" aria-live="polite">${after === null ? '' : `<p class="coin-preview" data-testid="credit-after">投入后：可押 <b class="num">${after.whole}</b> 分${after.fraction.num === 0 ? '' : `（余 ${fractionText(after.fraction)} 分）`}，机台金币 ${exactMoney(after.value, sc)} 币</p>`}
        ${t !== null && !t.ok ? `<p class="reason" data-testid="credit-amount-reason">${esc(t.reason)}</p>` : ''}
        ${amountMinor <= 0 ? '<p class="reason" data-testid="credit-amount-reason">请输入大于 0 的金额（最多两位小数）</p>' : ''}</div>
      </div>
    </details>
    <p class="coin-exchange muted">兑换：${exactMoney(credit.rate, sc)} 币 / 分 · 余分保留，冻结资金不可用。</p>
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
    <p class="mc-avail-line">可用 ${money(available(s), sc)} 币 · ${pending === null ? `扣款后 ${money(after, sc)} 币` : `已扣 ${money(pending.cost, sc)} 币`}</p>`
      : `<p class="mc-cost-line" data-testid="cost-row" title="${esc(`约 ${exactMoney({ num: ui.units * ui.credit.rate.num, den: ui.credit.rate.den }, sc)} 币机台金币`)}">押 <b class="num" data-testid="bet-units">${ui.units}</b> 注${esc(ui.modText)} → 扣水果机 <b class="num" data-testid="spin-cost">${ui.units}</b> 分 · 钱包不扣</p>
    <p class="mc-avail-line">钱包可用 ${money(available(s), sc)} 币${pending === null ? (ui.credit.whole >= ui.units ? ` · 开奖后可押 ${ui.credit.whole - ui.units} 分` : '') : ` · ${esc(spinCharge(pending, sc))}`}</p>`;
  return `<section class="mc-feedback at" data-testid="mc-feedback" aria-live="polite" ${at(ui.credit === null ? [168, 357, 326, 144] : [168, 391, 326, 112])}>
    ${costLine}
    ${ui.reason === '' ? '' : `<p class="reason" id="spin-reason" data-testid="spin-reason">${icon('info')}${esc(ui.reason).replace(/([\d,.]+) (分|币)/g, '<span class="mc-quantity">$1 $2</span>')} ${ui.extra}</p>`}
    ${ctx.ui.betNote === null ? '' : `<p class="reason" role="alert" data-testid="bet-note">${esc(ctx.ui.betNote)}</p>`}
    ${presetHint === null ? '' : `<p class="mc-preset-hint" data-testid="preset-hint">${esc(presetHint)}</p>`}
    ${ui.clearReason !== null && ui.units > 0 && !ui.clearShared ? `<p class="reason" id="clear-reason" data-testid="clear-reason">${esc(ui.clearReason)}</p>` : ''}
  </section>`;
}

/** 上次／清空共用一个实体键：有押分时清空，零押分时恢复上次。 */
function machineActions(ui: SpinUi, ctx: Ctx): string {
  const s = ctx.state!;
  const clearing = ui.units > 0;
  const target = betPresetTarget(ctx.config, s, 'last');
  const edit = trial(ctx, { type: 'ClearBets' });
  const shared = ctx.block ?? (ui.spinning ? '正在开奖，停灯后再设置押分' : !edit.ok ? edit.reason : null);
  const reason = clearing ? ui.clearReason : shared ?? (target === null ? '还没有可重复的开奖记录' : presetReason(ctx, s, target));
  const desc = clearing && reason !== null ? (ui.clearShared ? 'spin-reason' : 'clear-reason') : '';
  const title = reason ?? (clearing ? '清空当前押分；清空后可恢复上次' : '恢复上一次开奖前的押分');
  return `<button type="button" class="mc-func mc-memory m35-memory at" data-key="bet-memory" data-action="${clearing ? 'bets-clear' : 'bets-preset'}"${clearing ? '' : ' data-arg="last"'} data-testid="${clearing ? 'bets-clear' : 'preset-last'}" aria-label="${clearing ? '清空' : '上次'}：${esc(title)}" title="${esc(title)}" ${at(FUNC_RECT.memory!)}${reason === null ? '' : ' disabled'}${desc === '' ? '' : ` aria-describedby="${desc}"`}><span>${clearing ? '清空' : '上次'}</span></button>
    <div class="mc-start m35-start at" data-testid="machine-start" ${at(FUNC_RECT.spin!)}><button type="button" class="primary spin-btn mc-func" data-action="spin" data-testid="spin" aria-label="${ui.credit === null ? `启动，扣款 ${money(ui.cost, ctx.scale)} 币` : `启动，扣水果机 ${ui.units} 分`}"${ui.ok ? '' : ' disabled'}${ui.reason === '' ? '' : ` aria-describedby="${ui.rtpBlocked ? 'machine-rtp-reason' : 'mc-deck-status'}"`}><span>启动</span></button></div>`;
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
      return `<li data-testid="mc-slot-${slot}"><span>${esc(names[slot] ?? '增强槽')}</span><b>${item ? esc(instanceLabel(ctx.config, item)) : '空'}</b></li>`;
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
    <ul class="mc-slots" aria-label="水果机组件槽">${slots}</ul>
    <div class="mc-inv-actions">
      <button type="button" data-action="nav" data-arg="inventory">${icon('inventory')}去库存</button>
      <button type="button" data-action="nav" data-arg="workshop">${icon('wrench')}去改装</button>
      <button type="button" data-action="nav" data-arg="recovery">${icon('recycle')}机器校准</button>
      <button type="button" data-action="machine-calibration" data-testid="machine-calibration">查看修理记录</button>
    </div>
  </section>`;
}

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

/** 左下存货（标题牌 64,518；绿木板 62,574,654,189；信息条 62,773；三入口 833）：四果、材料/增强件/三槽为实时值。 */
const COUNT_NAME: Record<string, string> = { bar: 'BAR', seven: '77', star: '双星', bell: '铃铛', watermelon: '西瓜', papaya: '木瓜', orange: '橘子', apple: '苹果' };

function rewardTierMarkup(line: string): string {
  const parts = line.split(' · ');
  const main = (text: string, primary: boolean): string => {
    const matched = /^(大|小)?\s*(\d+)\s*(个|分)$/.exec(text.trim());
    if (matched === null) return primary ? `<b class="m35-reward-main">${esc(text)}</b>` : `<small>${esc(text)}</small>`;
    const rank = matched[1] ?? '';
    const num = matched[2] ?? '';
    const unit = matched[3] ?? '';
    if (!primary) return `<small> · ${esc(`${rank} ${num} ${unit}`.trim())}</small>`;
    const rankHtml = rank === '' ? '' : `<i class="m35-reward-rank">${esc(rank)}</i> `;
    return `<b class="m35-reward-main">${rankHtml}<span class="m35-reward-num">${esc(num)}</span> <em class="m35-reward-unit">${esc(unit)}</em></b>`;
  };
  const high = parts[0] ?? line;
  const low = parts[1];
  return low === undefined ? main(high, true) : `${main(high, true)}${main(low, false)}`;
}

/** 装了改产量或每分成本的组件时，固定参考不再等于实际所得。 */
function rewardOutputModified(ctx: Ctx, s: GameState): boolean {
  const mods = currentModifiers(s, ctx.config);
  if (mods.yield.num !== mods.yield.den) return true;
  const rate = mods.creditRate;
  const coin = ctx.config.machine.bet.coinMinor;
  return rate !== null && rate.num !== coin * rate.den;
}

/** R18 左侧净板：上局收获 → 存货 → 中奖次数 → 奖品一览。所得读展示换算，不写概率。 */
function stockOverview(ctx: Ctx, s: GameState): string {
  const names = SLOT_NAMES(ctx.config);
  const warehouse = Object.values(s.inventory.items).filter((it) => it.location === 'warehouse');
  const materials = warehouse.filter((it) => it.kind === 'junk' || it.kind === 'material').length;
  const comps = warehouse.filter((it) => it.kind === 'component').length;
  const fruits = mainFruits(ctx.config)
    .map((f) => `<li class="m35-stock-item" data-testid="mc-stock-${f.id}"><span class="m35-stock-icon">${inventoryFruitIcon(f.id, fruitName(f.id), 48)}</span><span class="m35-stock-name">${esc(fruitName(f.id))}</span><b class="num">${s.inventory.fruits[f.id] ?? 0}</b></li>`)
    .join('');
  const order = awardOrder(ctx);
  const counts = s.machine.awardCounts;
  const countCards = order
    .map((id) => {
      const row = counts.symbols[id] ?? { small: 0, big: 0 };
      const total = row.small + row.big;
      const bar = id === 'bar';
      return `<div class="m35-count-card" data-award="${esc(id)}" data-testid="mc-count-${esc(id)}">
        <span class="m35-count-name">${img(symbolCut(id), 'm35-count-symbol', 34)}${esc(COUNT_NAME[id] ?? symbolName(id))}</span>
        <span class="m35-count-total"><b class="num">${total}</b><small>次</small></span>
        <span class="m35-count-tiers"><span>${bar ? '60' : '小'} <b class="num">${row.small}</b></span><span>${bar ? '120' : '大'} <b class="num">${row.big}</b></span></span>
      </div>`;
    })
    .join('');
  const erase = trial(ctx, { type: 'EraseAwardCounts' });
  const anyCount = counts.luck > 0 || Object.values(counts.symbols).some((r) => r.small + r.big > 0);
  const eraseReason = anyCount ? (erase.ok ? null : erase.reason) : '还没有可擦除的中奖次数';
  const modified = rewardOutputModified(ctx, s);
  const rewardPointsAtLamps = modified && Object.values(s.machine.bets).some((amount) => amount > 0);
  const lampNote = settledYieldShown(ctx, s) ? '装了组件后看灯上的数字，深底是上局实得' : '装了组件后看灯上的数字';
  const rewardCards = order
    .map((id) => {
      const tiers = symbolTiers(ctx.config, s, id);
      const line = referenceTierLine(tiers);
      const amounts = rewardTierMarkup(line);
      const label = referenceTierLabel(ctx.config, s, id);
      return `<button type="button" class="m35-reward-cell" data-award="${esc(id)}" data-action="bet-rule" data-arg="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}">
        <span class="m35-reward-symbol">${img(symbolCut(id), 'm35-reward-symbol-img', 28)}</span>
        <span class="m35-reward-amounts num">${amounts}</span>
      </button>`;
    })
    .join('');
  return `<section class="mc-stock-overview m35-left" aria-labelledby="mc-stock-h">
    <div class="m35-panel m35-stock at" ${at(PANEL_RECT.stock)}>
      <div class="m35-panel-head"><h2 id="mc-stock-h">存货</h2><span></span></div>
      <ul class="m35-stock-grid" aria-label="当前四果存货">${fruits}</ul>
    </div>
    <div class="m35-panel m35-counts at" ${at(PANEL_RECT.counts)} data-testid="mc-win-counts">
      <div class="m35-panel-head"><h2>中奖次数</h2><button type="button" class="m35-count-erase" data-action="machine-erase-counts" data-testid="mc-count-erase"${eraseReason === null ? '' : ` disabled title="${esc(eraseReason)}"`}>擦除</button></div>
      <div class="m35-count-grid">${countCards}</div>
      <div class="m35-count-foot"><span data-testid="mc-luck-count">LUCK 触发 <b class="num">${counts.luck}</b> 次 <small>候选规则</small></span><span>中奖次数 · 未中为 0</span></div>
    </div>
    <div class="m35-panel m35-rewards at${rewardPointsAtLamps ? ' is-modified' : ''}" ${at(rewardPointsAtLamps ? [111, 823, 596, 156] : PANEL_RECT.rewards)} data-testid="mc-rewards">
      <div class="m35-panel-head"><h2>奖品一览</h2><span class="m35-reward-note">每押 1 分 · 不含组件和尾数${rewardPointsAtLamps ? `<small class="m35-reward-mod">${esc(lampNote)}</small>` : ''}</span></div>
      <div class="m35-reward-grid">${rewardCards}</div>
    </div>
    <div class="mc-legacy-copy">
      <p data-testid="mc-stock-info">材料 <b>${materials}</b> · 未装 <b>${comps}</b></p>
      ${ctx.config.components.slots.map((slot) => `<span title="${esc(`${names[slot] ?? '增强槽'} ${s.machine.slots[slot] ? '已装' : '空'}`)}">${esc(names[slot] ?? '增强槽')}</span>`).join('')}
      <button type="button" data-action="nav" data-arg="inventory" data-testid="machine-inventory">库存</button>
      <button type="button" data-action="nav" data-arg="workshop" data-testid="machine-workshop">改装</button>
    </div>
  </section>`;
}

/** 机台操作排下方细条：只说明本次押注/扣分或启动禁用原因；不承载投币、钱包或明细。 */
function deckStatusText(ui: SpinUi, ctx: Ctx): string {
  if (ui.spinning) return '正在开奖，停灯后自动入库';
  if (ui.units === 0) return '先押分，再按启动';
  return ui.credit === null
    ? `本次押 ${ui.units} 注 · 扣 ${money(ui.cost, ctx.scale)} 币`
    : `本次押 ${ui.units} 注 · 扣机台 ${ui.units} 分`;
}

/** 画外黑栏的显示设置插槽；倍率事实仍由各灯格提供可访问描述。 */
export function renderMachineDisplaySettings(ctx: Ctx): string {
  return `<button type="button" data-action="lamp-multipliers-toggle" data-testid="lamp-multipliers-toggle" aria-pressed="${ctx.prefs.showLampMultipliers}" title="仅显示或隐藏灯盘图标外围倍率，不改变抽奖结果">显示图标倍率 · ${ctx.prefs.showLampMultipliers ? '开' : '关'}</button>`;
}

export function renderMachine(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const ui = spinUi(ctx, s);
  const credit = ui.credit;
  const coinTrial = trial(ctx, { type: 'InsertCoins', amountMinor: 1 });
  const coinOk = credit !== null && coinTrial.ok && !ui.spinning;
  const frame = assetUrl(FRAME_ID) !== null;
  const last = s.machine.lastSpin;
  // 有 pending/last 时，结果纸是主信息；开台准备的“第一笔生意”大卡不能再压住它。
  const hasResult = last !== null || s.machine.pendingSpin !== null;
  const harvest = harvestView(s, ctx.scale);
  // 缺件不冒充生产件：R22 已补减分键三态、灯面与押分窗框，本轮不再列这三项。
  const missing = [
    'G-LUCK 特殊奖为候选规则，待用户确认；不是原厂参数',
  ];
  // #147：机台页不再浮一个“改装工作台”一次性入口；改装统一从店铺场景里的真实工作台（hs-workshop）进。
  const tut = tutorialState(s);
  const tutPhase = tut === null ? null : tutorialPhase(s);
  const tutActive = tut !== null && tutorialSale(s) === null;
  const tunedDrive = tutActive && tutorialDriveRepaired(s);
  // 试启动步骤在点击前不把“请先完成修理任务”当作可见失败原因。
  const startTryQuiet = tutActive && tutPhase === 'install-drive' && !guideUiState(s.sessionId).machineStartTried;
  return `<div class="machine-page">
    ${luckBanner(ctx, s)}
    <span class="mc-band mc-band-l" aria-hidden="true">${frame ? pageArt(FRAME_ID) : ''}</span><span class="mc-band mc-band-r" aria-hidden="true">${frame ? pageArt(FRAME_ID) : ''}</span>
    <div class="mc-compact-readout" data-testid="mc-compact-readout"><span>押分 <b class="num">${artDigits(String(Object.values(s.machine.bets).reduce((a, b) => a + b, 0)).padStart(2, '0'))}</b></span><span>余额 <b class="num">${esc(money(available(s), ctx.scale))}</b></span></div>
    <div class="mc-board m35-board${frame ? ' has-backdrop has-frame' : ''}${hasResult ? ' m35-has-result' : ''}" data-testid="machine-board">
    ${frame ? layer(FRAME_ID, [0, 0, 1586, 992], 'mc-backdrop m35-frame') : '<span class="m35-frame-fallback" aria-hidden="true"></span>'}
    <header class="mc-top">
      <button type="button" class="mc-back at" data-action="drawer-close" data-testid="machine-back" ${at([15, 10, 180, 56])}><span>← 返回店铺</span></button>
      <div class="m35-machine-info at" data-testid="machine-info" ${at([210, 12, 530, 52])}>
        <span class="m35-title">水果机台</span>
        ${machineGrowthPanel(ctx)}
      </div>
      <h1 class="sr-only" tabindex="-1">水果机</h1>
      <p class="mc-funds at" data-testid="machine-funds" ${at([1360, 12, 158, 54])} aria-label="${esc(`余额 ${money(available(s), ctx.scale)} 币，冻结 ${money(s.wallet.frozen, ctx.scale)}，总 ${money(s.wallet.cash, ctx.scale)}`)}"><span class="mc-funds-amount">${icon('coin', 'mc-funds-coin')}<span class="mc-funds-label">余额</span> <b class="num">${esc(money(available(s), ctx.scale))}</b><small>币</small></span><span class="mc-funds-sub" aria-hidden="true">冻结 ${esc(money(s.wallet.frozen, ctx.scale))} · 总 ${esc(money(s.wallet.cash, ctx.scale))}</span></p>
      <button type="button" class="mc-settings at" data-action="nav" data-arg="settings" aria-label="设置" ${at([1524, 8, 62, 62])}><span class="m35-gear" aria-hidden="true">⚙</span></button>
    </header>
    ${tunedDrive ? `<p class="mc-tuned-note at" data-testid="machine-tuned-note" ${at([520, 64, 220, 26])}>运转已装 · 调校灯亮</p><span class="mc-tuned-band at" data-testid="machine-tuned-band" ${at([760, 190, 18, 600])} aria-hidden="true"></span>` : ''}
    ${!tutorialFacts(s).completed ? renderFirstRepair(ctx) : ''}
    <div class="mc-layout">
      <section class="mc-stage" aria-label="水果机展示区">
         <div class="mc-cabinet m35-cabinet${Object.values(s.machine.slots).some((id) => id !== null) || tutorialDriveRepaired(s) ? ' is-tuned' : ''}" data-testid="machine"><span class="mc-tuned-led" aria-hidden="true"></span>
          ${layer(BET_PANEL_ID, [785, 800, 616, 169], 'm35-bet-panel-art')}
          <span class="mc-expansion-cover m35-cover at" ${at([964, 718, 74, 74])} aria-hidden="true"></span><span class="mc-expansion-cover m35-cover at" ${at([1050, 718, 74, 74])} aria-hidden="true"></span>
          <div class="mc-marquee">
            <span class="mc-readout-label mc-harvest-label m35-readout-label at${harvest.residue === '' ? '' : ' has-residue'}" aria-hidden="true" ${at(harvest.residue === '' ? READOUT_BOX.leftLabel : [820, 70, 300, 50])}>${esc(harvest.label)}${harvest.residue === '' ? '' : `<small class="mc-harvest-residue" data-testid="harvest-residue">${esc(harvest.residue)}</small>`}</span>
            <span class="mc-readout-label mc-credit-label m35-readout-label at" aria-hidden="true" ${at(READOUT_BOX.rightLabel)}>可用机台分</span>
            <div class="mc-credit m35-readout at" ${at(READOUT_BOX.left)}><b class="num" role="img" data-testid="machine-harvest-readout" data-value="${esc(harvest.digits)}" aria-label="${esc(harvest.aria)}"><span aria-hidden="true">${artDigits(harvest.digits)}</span></b></div>
            <div class="mc-credit m35-readout at" ${at(READOUT_BOX.right)}><b class="num" data-testid="machine-credit-readout" data-value="${esc(String(credit === null ? 0 : credit.whole).padStart(4, '0'))}" aria-label="${esc(`机台积分 ${credit === null ? 0 : credit.whole} 分`)}">${artDigits(String(credit === null ? 0 : credit.whole).padStart(4, '0'))}</b></div>
            ${credit === null ? '' : `<button type="button" class="mc-coin-slot m35-coin-slot at" data-action="credit-insert" data-testid="machine-coin-slot" ${at(COIN_HIT)} aria-label="投币口：投币换机台分，现可押 ${credit.whole} 分" title="${esc(coinTrial.ok ? '投币口' : coinTrial.reason)}"${coinOk ? '' : ' disabled'}>${coinC2Slot('mc-coin-chute') ?? coinChute('mc-coin-chute')}</button>`}
          </div>
          <div class="lamp-grid">${lamps(ctx, s)}<div class="lamp-center">${centerDisplay(ctx, s, ui)}</div></div>
          <div class="mc-deck" aria-label="操作区">
            <div class="mc-funcs" role="group" aria-label="投注与开奖">
              ${machineActions(ui, ctx)}
            </div>
            <div class="bets" role="group" aria-label="下注">${betCards(ctx, s)}</div>
          </div>
          <p class="mc-deck-status m35-deck-status at${ui.reason === '' || startTryQuiet ? '' : ' is-reason'}" id="mc-deck-status" data-testid="mc-deck-status" aria-live="polite" title="${esc(startTryQuiet ? '按一下启动，看看能不能开起来' : ui.reason === '' ? deckStatusText(ui, ctx) : ui.reason)}" ${at([790, 972, 600, 18])}>${esc(startTryQuiet ? '按一下启动，看看能不能开起来' : ui.reason === '' ? deckStatusText(ui, ctx) : ui.reason)}</p>
        </div>
        ${credit ? creditPanel(ctx, s, ui, credit) : ''}
      </section>
      <aside class="mc-side">
        ${resultCard(ctx, s)}
        ${feedbackPanel(ctx, s, ui, null)}
        ${stockOverview(ctx, s)}
        <details class="mc-side-details m35-details at" ${at([608, 263, 88, 20])}><summary aria-label="存货与组件详情">详情</summary><div class="mc-stock-detail">${s.firstRepair.mode === 'legacy' ? `<div class="mc-legacy-detail">${!tutorialFacts(s).completed ? renderFirstRepair(ctx) : ''}</div>` : ''}${inventoryPanel(ctx, s)}</div></details>
      </aside>
    </div>
    <p class="m35-missing" aria-hidden="true">${missing.map(esc).join(' · ')}</p>
    </div>
  </div>`;
}

export function betRuleBody(ctx: Ctx, symbolId: string): string {
  const cells = ctx.config.machine.cells.filter((c) => c.symbolId === symbolId);
  const fruits = symbolFruits(ctx.config, symbolId);
  const reward = symbolRewardName(ctx.config, symbolId);
  const tiers = [...new Set(cells.map((c) => iconTier(c.multiplier).label))].join('／');
  const state = ctx.state;
  const examples = [...new Map(cells.map((c) => [c.multiplier, c])).values()];
  const preview = state === null ? '' : examples.map((c) => {
    const view = cellReward(ctx.config, state, c.index);
    const bet = state.machine.bets[symbolId] ?? 0;
    const fixed = `押 1 分停在 ×${c.multiplier} 格 → ${rewardJoin(view.reference) || '0'}`;
    const live = bet <= 0
      ? '<br>本局未押'
      : `<br>下一局押 ${bet} 分停在 ×${c.multiplier} 格 → ${esc(rewardJoin(view.live) || '0')}`;
    return `<li>${esc(fixed)}${live}</li>`;
  }).join('');
  const rate = state === null ? null : currentModifiers(state, ctx.config).creditRate;
  const perBet = rate === null ? money(ctx.config.machine.bet.coinMinor, ctx.scale) : exactMoney(rate, ctx.scale);
  const perScore = money(ctx.config.machine.scoreToFruit.scoreValueMinor, ctx.scale);
  const prices = fruits.length === 0 ? '' : fruits.map((id) => `${esc(fruitName(id))}单价 ${money(ctx.config.fruits.find((f) => f.id === id)!.priceMinor, ctx.scale)} 币`).join('，');
  const convert = symbolIsPoint(ctx.config, symbolId)
    ? '<p>这类图案不再出水果，按同一奖励价值<b>直接加到机台积分</b>，可继续押分或退币，不产生水果，也不记尾数。</p>'
    : fruits.length > 1
      ? `<p>多果图案把本局价值等分给 ${esc(fruitList(fruits))}（不能整除时余数按此顺序各补 ${money(1, ctx.scale)} 币），每种水果再加上自己的旧尾数换成整果。果篮与单果同价值，不代表同样容易凑齐订单。</p>`
      : `<p>停在该图案的格上，奖励价值换成 ${esc(reward)}。</p>`;
  const fruitNote = symbolIsPoint(ctx.config, symbolId) ? '' : fruits.length > 1 ? `（${esc(fruitList(fruits))}）` : '';
  return `<p>押 <b>${esc(symbolName(symbolId))}</b>：灯停在该图案的格上才计奖；奖励为 <b>${esc(reward)}</b>${fruitNote}。</p>
    <h3>每押 1 分与本局试算</h3>
    <ul data-testid="reward-conversions">${preview}</ul>
    <p>每押 1 分花 ${perBet} 币（当前每分成本），每 1 得分值 ${perScore} 币奖励价值，奖励价值 ÷ 果价 = 个数，不足一个记尾数。${prices === '' ? '' : `${prices}。`}</p>
    <p>上面的「押 1 分」不计组件、不计旧尾数。下一局一行按当前押分、组件、旧尾数和机台里已有的零头试算，只说明单独命中该格。${esc(LUCK_TOTAL_NOTE)}。</p>
    ${convert}
    <ul>${cells.map((c) => `<li>第 ${c.index + 1} 格 · ×${c.multiplier}（${iconTier(c.multiplier).label}图标）</li>`).join('')}</ul>
    <p class="muted">图标大小按倍率分档（${esc(tiers)}），只影响显示，不改变概率；倍率不是命中概率，24 格不代表等概率。格位排列与权重是项目设定，不是原厂参数。</p>`;
}
