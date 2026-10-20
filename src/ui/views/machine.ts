// 机台：24 灯 7×7 外环、8 项下注卡、扣款预览、启动与结算明细（03-ui-ux.md §4；04-art.md §5 跑灯／停灯／水果弹出）。
// 结果只读 pendingSpin／lastSpin；跑灯只是表现，发奖由 CompleteSpin 命令提交。

import { betCost, currentModifiers, scaleFloor } from '../../domain';
import type { GameState, SpinRecord } from '../../domain';
import { assetUrl, fruitIcon, icon, img, symbolAsset } from '../assets';
import { betPresetTarget } from '../bets';
import type { BetPresetKind } from '../bets';
import { available, dryRun, trial } from '../ctx';
import type { Ctx } from '../ctx';
import { esc, fruitName, itemName, money, ratioText, SLOT_NAMES, symbolName } from '../format';

/** 格位序号 → 7×7 外环坐标（顺时针：上 7、右 5、下 7、左 5）。格位排列是项目配置顺序，不代表原机布局。 */
export function ringPosition(i: number): { row: number; col: number } {
  if (i <= 6) return { row: 1, col: i + 1 };
  if (i <= 11) return { row: i - 5, col: 7 };
  if (i <= 18) return { row: 7, col: 7 - (i - 12) };
  return { row: 7 - (i - 18), col: 1 };
}

function multipliersOf(ctx: Ctx, symbolId: string): number[] {
  return [...new Set(ctx.config.machine.cells.filter((c) => c.symbolId === symbolId).map((c) => c.multiplier))].sort((a, b) => a - b);
}

function fruitOf(ctx: Ctx, symbolId: string): string {
  return ctx.config.machine.symbols.find((s) => s.id === symbolId)?.fruitId ?? symbolId;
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
      return `<div class="lamp lamp-${state}${running ? ' running' : ''}" data-key="lamp-${cell.index}" style="grid-row:${pos.row};grid-column:${pos.col}" role="img" aria-label="${esc(label)}">
        ${img(assetUrl(`lamp-${state}`), 'lamp-bg')}
        ${img(symbolAsset(cell.symbolId), 'lamp-symbol')}
        <span class="lamp-name">${esc(name)}</span>
        <span class="lamp-mult num">×${cell.multiplier}</span>
      </div>`;
    })
    .join('');
}

function centerDisplay(ctx: Ctx, s: GameState): string {
  const anim = ctx.ui.spin;
  const pending = s.machine.pendingSpin;
  if (pending !== null) {
    const text = anim?.phase === 'land' ? '停灯 · 结果入库中' : anim?.phase === 'static' ? '开奖中（减少动态）' : '开奖中…';
    return `<div class="display" data-testid="machine-display"><span class="display-big">${esc(text)}</span>
      <span class="display-small">本局已扣款 ${money(pending.cost, ctx.scale)} 币 · 离开页面不取消结算</span></div>`;
  }
  const last = s.machine.lastSpin;
  if (last === null) {
    return `<div class="display" data-testid="machine-display"><span class="display-big">待启动</span><span class="display-small">押中对应图案才计奖</span></div>`;
  }
  const hit = last.base[0];
  const fruit = Object.keys(last.fruitGrant)[0];
  const qty = fruit === undefined ? 0 : (last.fruitGrant[fruit] ?? 0);
  const pop =
    ctx.ui.pop?.spinId === last.spinId && fruit !== undefined
      ? `<span class="fruit-pop" data-key="pop-${ctx.ui.pop.key}" aria-hidden="true">${fruitIcon(fruit, fruitName(fruit), 36)}+${qty}</span>`
      : '';
  const body =
    hit === undefined || hit.bet === 0
      ? `<span class="display-big">未中已押项</span><span class="display-small">落在${esc(symbolName(hit?.symbolId ?? ''))}，本次未押该项，获得 0 水果</span>`
      : `<span class="display-big">${esc(symbolName(hit.symbolId))} ×${hit.multiplier}</span><span class="display-small">获得 ${esc(fruitName(fruit ?? ''))} ${qty} 个${Object.values(last.newRemainders).some((r) => r > 0) ? ' ＋尾数' : ''}</span>`;
  return `<div class="display" data-testid="machine-display">${body}${pop}</div>`;
}

export function settlementDetail(ctx: Ctx, s: GameState, last: SpinRecord): string {
  const sc = ctx.scale;
  const bets = Object.entries(last.betSnapshot).filter(([, v]) => v > 0);
  const mods = last.modifiersApplied;
  const rows: string[] = [
    `<dt>交易编号</dt><dd class="num">${esc(last.spinId)}</dd>`,
    `<dt>押分快照</dt><dd>${bets.length === 0 ? '无' : bets.map(([sym, v]) => `${esc(symbolName(sym))} ${v} 注`).join('、')}</dd>`,
    `<dt>扣款</dt><dd><span class="num">${money(last.cost, sc)}</span> 币</dd>`,
  ];
  // 逐个命中格展示（当前特殊奖关闭时只有一格；多格时按记录顺序列出，结果仍只读 lastSpin）。
  for (const [i, hit] of last.base.entries()) {
    const tag = last.base.length > 1 ? ` ${i + 1}` : '';
    rows.push(`<dt>命中格${tag}</dt><dd data-testid="hit-${i}">第 ${hit.cellIndex + 1} 格 ${esc(symbolName(hit.symbolId))} ×${hit.multiplier} · ${hit.bet > 0 ? `已押 ${hit.bet} 注` : '<b>未押</b>'}</dd>`);
    rows.push(`<dt>原得分${tag}</dt><dd><span class="num">${hit.bet} × ${hit.multiplier} = ${hit.rawScore}</span> 分</dd>`);
  }
  // 奖励按水果汇总（同一水果的多次命中在领域层已合并为一次铸造）。
  const fruits = [...new Set(last.base.filter((h) => h.rawScore > 0).map((h) => fruitOf(ctx, h.symbolId)))];
  if (fruits.length === 0) {
    const where = last.base.map((h) => symbolName(h.symbolId)).join('、');
    rows.push(`<dt>结果</dt><dd>落在${esc(where)}，本次未押该项，获得 0 水果</dd>`);
  }
  for (const fruit of fruits) {
    const price = ctx.config.fruits.find((f) => f.id === fruit)?.priceMinor ?? 0;
    const grant = last.fruitGrant[fruit] ?? 0;
    const value = last.valueAfterModifiers[fruit] ?? 0;
    const remainder = last.newRemainders[fruit] ?? 0;
    const symbols = last.base.filter((h) => h.rawScore > 0 && fruitOf(ctx, h.symbolId) === fruit).map((h) => symbolName(h.symbolId));
    const name = esc(fruitName(fruit));
    rows.push(`<dt>奖励价值</dt><dd><span class="num">${money(value, sc)}</span> 币（每分 ${money(ctx.config.machine.scoreToFruit.scoreValueMinor, sc)} 币，含组件修正与该水果旧尾数）</dd>`);
    rows.push(`<dt>映射</dt><dd>${esc([...new Set(symbols)].join('、'))} → ${name}，单价 ${money(price, sc)} 币</dd>`);
    rows.push(`<dt>整数处理</dt><dd><span class="num">${grant}</span> 个 ${name} ＋ 尾数 <span class="num">${money(remainder, sc)}</span> 币（尾数可单独回收，不能交订单）</dd>`);
    rows.push(`<dt>入库</dt><dd>+${grant} 个，当前 ${name} <span class="num">${s.inventory.fruits[fruit] ?? 0}</span> 个</dd>`);
  }
  if (mods.length > 0) {
    rows.push(`<dt>组件修正</dt><dd>${mods.map((m) => `${m.layer === 'cost' ? '费用' : m.layer === 'yield' ? '奖励' : `${symbolName(m.symbolId ?? '')}权重`} ${ratioText(m.ratio)}`).join('、')}</dd>`);
  }
  return `<dl class="settle">${rows.join('')}</dl>`;
}

function betCards(ctx: Ctx, s: GameState): string {
  const { min, max } = ctx.config.machine.bet;
  return ctx.config.machine.symbols
    .map((sym) => {
      const bet = s.machine.bets[sym.id] ?? 0;
      const can = trial(ctx, { type: 'SetBet', symbolId: sym.id, amount: bet });
      const disabled = !can.ok || ctx.ui.spin !== null ? ' disabled' : '';
      const name = symbolName(sym.id);
      const fruit = fruitName(sym.fruitId);
      return `<div class="bet-card${bet > 0 ? ' bet-on' : ''}" data-key="bet-${sym.id}" data-testid="bet-${sym.id}">
        <div class="bet-head">${img(symbolAsset(sym.id), 'bet-symbol', 36)}<span class="bet-name">${esc(name)}</span>
          <span class="bet-flag">${bet > 0 ? '✓ 已押' : '未押'}</span></div>
        <div class="bet-info">奖励 <b>${esc(fruit)}</b> · 倍率 <span class="num">${multipliersOf(ctx, sym.id).map((m) => `×${m}`).join(' ')}</span></div>
        <div class="bet-ctl">
          <button type="button" class="step" data-action="bet-dec" data-arg="${sym.id}" aria-label="${esc(name)}减少押分"${disabled || bet === 0 ? ' disabled' : ''}>−</button>
          <input class="bet-input num" type="number" inputmode="numeric" min="0" max="${max}" step="1" value="${bet}" data-action="bet-set" data-arg="${sym.id}" aria-label="${esc(name)}押分（0 或 ${min}—${max}）"${disabled}>
          <button type="button" class="step" data-action="bet-inc" data-arg="${sym.id}" aria-label="${esc(name)}增加押分"${disabled || bet >= max ? ' disabled' : ''}>+</button>
          <button type="button" class="link" data-action="bet-rule" data-arg="${sym.id}">规则</button>
        </div>
      </div>`;
    })
    .join('');
}

function costRow(ctx: Ctx, s: GameState): string {
  const sc = ctx.scale;
  const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
  const base = betCost(s.machine.bets, ctx.config) ?? 0;
  const ratio = currentModifiers(s, ctx.config).cost;
  const cost = scaleFloor(base, ratio);
  const modText = ratio.num === ratio.den ? '' : ` · 组件费用 ${ratioText(ratio)}`;
  const can = trial(ctx, { type: 'StartSpin' });
  const clear = trial(ctx, { type: 'ClearBets' });
  const spinning = ctx.ui.spin !== null || s.machine.pendingSpin !== null;
  let reason = '';
  let extra = '';
  if (spinning) reason = '正在开奖，结果入库后可再次启动';
  else if (!can.ok) {
    reason = can.reason;
    if (can.code === 'E_INSUFFICIENT_FUNDS') {
      reason = `还差 ${money(cost - available(s), sc)} 资金`;
      extra = `<button type="button" data-action="nav" data-arg="inventory">去库存回收</button><button type="button" data-action="nav" data-arg="recovery">查看恢复方式</button>`;
    }
  }
  const ok = can.ok && !spinning;
  // 清空押分的可用性来自领域试算（搜箱中、开奖中、会话不可写等），UI 只额外排除“本来就没有押分”。
  const clearReason = units === 0 ? '尚未押分' : spinning ? '正在开奖，结果入库后可清空' : clear.ok ? null : clear.reason;
  // 清空原因与启动原因相同（如搜箱中）时不重复显示，按钮指向同一行说明。
  const clearShared = clearReason !== null && clearReason === reason && !ctx.ui.betNote;
  const line2 = reason
    ? `<p class="reason" id="spin-reason" data-testid="spin-reason">${icon('info')}${esc(reason)} ${extra}</p>`
    : `<p class="muted">可用 ${money(available(s), sc)} 币 · 扣款后 ${money(available(s) - cost, sc)} 币</p>`;
  return `<div class="cost-row" data-testid="cost-row">
    <div class="cost-text"><p>押分合计 <b class="num">${units}</b> 注 · 基础扣款 <b class="num">${money(base, sc)}</b> 币${esc(modText)} → 本次扣款 <b class="num" data-testid="spin-cost">${money(cost, sc)}</b> 币</p>
      ${ctx.ui.betNote ? `<p class="reason" role="alert" data-testid="bet-note">${esc(ctx.ui.betNote)}</p>` : line2}</div>
    <div class="cost-actions">
      <button type="button" data-action="bets-clear" data-testid="bets-clear"${clearReason === null ? '' : ` disabled title="${esc(clearReason)}" aria-describedby="${clearShared ? 'spin-reason' : 'clear-reason'}"`}>清空押分</button>
      ${clearReason !== null && units > 0 && !clearShared ? `<span class="reason" id="clear-reason" data-testid="clear-reason">${esc(clearReason)}</span>` : ''}
      <button type="button" class="primary spin-btn" data-action="spin" data-testid="spin"${ok ? '' : ' disabled'}>启动 · 扣款 ${money(cost, sc)}</button>
    </div>
  </div>`;
}

/** 右侧存货摘要：只读库存与已装组件；操作仍走库存/改装页。 */
function inventoryPanel(ctx: Ctx, s: GameState): string {
  const names = SLOT_NAMES(ctx.config);
  const fruits = ctx.config.fruits;
  const totalFruits = fruits.reduce((sum, f) => sum + (s.inventory.fruits[f.id] ?? 0), 0);
  const warehouse = Object.values(s.inventory.items).filter((it) => it.location === 'warehouse');
  const junk = warehouse.filter((it) => it.kind === 'junk').length;
  const comps = warehouse.filter((it) => it.kind === 'component').length;
  const slots = ctx.config.components.slots
    .map((slot) => {
      const id = s.machine.slots[slot] ?? null;
      const item = id === null ? undefined : s.inventory.items[id];
      return `<li><span>${esc(names[slot] ?? slot)}</span><b>${item ? esc(itemName(ctx.config, item.defId)) : '空'}</b></li>`;
    })
    .join('');
  const fruitList = `<ul class="mc-fruits">${fruits
    .map((f) => {
      const qty = s.inventory.fruits[f.id] ?? 0;
      return `<li class="${qty === 0 ? 'zero' : ''}">${fruitIcon(f.id, fruitName(f.id), 22)}<span>${esc(fruitName(f.id))}</span><b class="num">${qty}</b></li>`;
    })
    .join('')}</ul>`;
  return `<section class="mc-inventory" data-testid="mc-inventory" aria-labelledby="mc-inv-h">
    <h2 id="mc-inv-h">存货</h2>
    ${fruitList}
    ${totalFruits === 0 ? '<p class="muted">押中后水果会入库。</p>' : ''}
    <p class="mc-inv-line">水果 <b class="num">${totalFruits}</b> 个 · 杂物 <b class="num">${junk}</b> 件 · 未装组件 <b class="num">${comps}</b> 件</p>
    <ul class="mc-slots">${slots}</ul>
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

function presetButtons(ctx: Ctx, s: GameState): string {
  const min = ctx.config.machine.bet.min;
  const defs: Array<{ kind: PresetKind; label: string; title: string; testid: string }> = [
    { kind: 'uniform', label: `均注 ${min}`, title: `每个图案都押 ${min} 注`, testid: 'preset-uniform' },
    { kind: 'fruit', label: `水果 ${min}`, title: `苹果、橘子、木瓜、西瓜、铃铛各押 ${min} 注`, testid: 'preset-fruit' },
    { kind: 'high', label: `高倍 ${min}`, title: `双子星、双七、BAR 各押 ${min} 注`, testid: 'preset-high' },
    { kind: 'last', label: '上次押分', title: '恢复上一次开奖前的押分', testid: 'preset-last' },
  ];
  let hint: string | null = null;
  const buttons = defs.map((def) => {
    const target = betPresetTarget(ctx.config, s, def.kind);
    const shared = ctx.block ?? (ctx.ui.spin !== null || s.machine.pendingSpin !== null ? '正在开奖，停灯后再设置押分' : null);
    const reason = shared ?? (target === null ? '还没有可重复的开奖记录' : presetReason(ctx, s, target));
    if (def.kind !== 'last' && reason !== null && hint === null) hint = reason;
    const aria = reason === null ? def.title : `${def.label}：${reason}`;
    return `<button type="button" data-action="bets-preset" data-arg="${def.kind}" data-testid="${def.testid}" title="${esc(aria)}" aria-label="${esc(aria)}"${reason === null ? '' : ' disabled'}>${esc(def.label)}</button>`;
  });
  return `<div class="mc-presets" role="group" aria-label="固定投注策略">${buttons.join('')}</div>${
    hint === null ? '' : `<p class="mc-preset-hint" data-testid="preset-hint">${esc(hint)}</p>`
  }`;
}

export function renderMachine(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '<p>进度未加载</p>';
  const last = s.machine.pendingSpin === null ? s.machine.lastSpin : null;
  const detail =
    last === null
      ? `<p class="muted">${s.machine.pendingSpin !== null ? '开奖中，停灯后显示本局明细。' : '尚无开奖记录。押分后启动，停灯后在此显示逐项结算。'}</p>`
      : settlementDetail(ctx, s, last);
  const units = Object.values(s.machine.bets).reduce((a, b) => a + b, 0);
  const tuned = Object.values(s.machine.slots).some((id) => id !== null);
  return `<div class="machine-page">
    <h1 class="sr-only" tabindex="-1">机台</h1>
    <div class="mc-layout">
      <section class="mc-stage" aria-label="水果机展示区">
        <div class="mc-cabinet${tuned ? ' is-tuned' : ''}" data-testid="machine" data-art-placeholder="cabinet"><span class="mc-tuned-led" aria-hidden="true"></span>
          <div class="mc-marquee">
            <div class="mc-credit"><b class="num">${String(units).padStart(2, '0')}</b><small>押分</small></div>
            <div class="mc-mq-text"><span class="mc-mq-title">荣记</span><span class="mc-mq-sub">FRUIT · 01</span></div>
            <div class="mc-credit"><b class="num">${esc(money(available(s), ctx.scale))}</b><small>可用</small></div>
          </div>
          <div class="mc-housing">
            <div class="lamp-grid">${lamps(ctx, s)}<div class="lamp-center">${centerDisplay(ctx, s)}</div></div>
          </div>
          <div class="mc-deck" aria-label="操作区">
            <div class="mc-deck-head"><span>操作区</span><span>押分合计 <b class="num" data-testid="bet-units">${units}</b> 注</span></div>
            ${presetButtons(ctx, s)}
            <div class="bets" role="group" aria-label="下注">${betCards(ctx, s)}</div>
            ${costRow(ctx, s)}
          </div>
          <div class="mc-tray"><span>取果口</span><span>投币 1 币</span></div>
          <div class="mc-base"></div>
        </div>
      </section>
      <aside class="mc-side">
        <section class="mc-record" aria-labelledby="result-h">
          <h2 id="result-h">本局结算</h2>
          <div class="mc-record-body">${detail}</div>
          <p class="rule-note">${icon('info')}押中对应图案才计奖。倍率不是命中概率；24 格不代表等概率。</p>
        </section>
        ${inventoryPanel(ctx, s)}
      </aside>
    </div>
  </div>`;
}

export function betRuleBody(ctx: Ctx, symbolId: string): string {
  const cells = ctx.config.machine.cells.filter((c) => c.symbolId === symbolId);
  const fruit = fruitOf(ctx, symbolId);
  return `<p>押 <b>${esc(symbolName(symbolId))}</b>：灯停在该图案的格上才计奖；奖励为 <b>${esc(fruitName(fruit))}</b>。</p>
    <ul>${cells.map((c) => `<li>第 ${c.index + 1} 格 · ×${c.multiplier}</li>`).join('')}</ul>
    <p>得分 = 押分 × 该格倍率；按每分价值换算成 ${esc(fruitName(fruit))}，不足一个的部分记为尾数。</p>
    <p class="muted">倍率不是命中概率；24 格不代表等概率。格位排列与权重是项目设定，不是原厂参数。</p>`;
}
