// 恢复（存档状态 + R4 A 机器校准）、设置、帮助与无进度时的会话页（03-ui-ux.md §10—§11）。
// 校准资格与清算报价只读领域 recoveryCheck／liquidationQuote；不自动卖货、不自动补钱。

import { liquidationQuote, ORDER_WARNING_MS, recoveryCheck } from '../../domain';
import { icon } from '../assets';
import { available } from '../ctx';
import type { Ctx } from '../ctx';
import { clock, duration, esc, fruitName, itemName, money, rejectText, seconds, symbolName } from '../format';

const MODE_TEXT: Record<string, string> = {
  starting: '加载中',
  writer: '本页可写（单写者）',
  readonly: '只读副本',
  'save-failed': '保存失败，经营操作已暂停',
  verify: '保存结果待核对',
  recovery: '两个存档槽都无法加载，原文已保留',
  'too-new': '存档版本高于当前游戏，未加载',
};

function saveSection(ctx: Ctx): string {
  const st = ctx.status;
  const last = st.lastSave ? `${clock(st.lastSave.savedAt)} · 槽 ${st.lastSave.slot} · 保存序号 ${st.lastSave.seq}` : '尚无成功保存';
  const actions: string[] = [];
  if (st.mode === 'save-failed') actions.push('<button type="button" class="primary" data-action="save-retry">重试保存</button>');
  if (st.mode === 'verify') actions.push('<button type="button" class="primary" data-action="save-reconcile">核对存档</button>');
  if (st.mode === 'readonly') {
    if (st.readonlyReason !== 'no-web-locks') actions.push('<button type="button" class="primary" data-action="takeover">在本页继续经营</button>');
    actions.push('<button type="button" data-action="refresh">刷新查看</button>');
  }
  if (ctx.state !== null) actions.push('<button type="button" data-action="export-save">导出存档</button>');
  if (st.corruptBackupKey !== null) actions.push('<button type="button" data-action="export-corrupt" data-testid="export-corrupt">导出损坏槽原文</button>');
  else if (st.notices.includes('backup-slot-used')) actions.push('<button type="button" data-action="export-raw">导出两槽原文</button>');
  return `<section class="panel" aria-labelledby="save-h"><h2 id="save-h">${icon('lock')}存档状态</h2>
    <dl class="settle"><dt>状态</dt><dd data-testid="save-mode">${esc(MODE_TEXT[st.mode] ?? st.mode)}</dd>
    <dt>最近成功保存</dt><dd class="num">${esc(last)}</dd>
    ${ctx.unsaved && st.mode === 'writer' ? '<dt>待写入</dt><dd>计时进度（资产变化已立即保存），稍后自动写入</dd>' : ''}
    ${st.lastError ? `<dt>最近错误</dt><dd>${esc(st.lastError)}</dd>` : ''}
    ${st.headWarning ? `<dt>提示</dt><dd>${esc(st.headWarning)}</dd>` : ''}
    ${st.notices.includes('backup-slot-used') ? `<dt>加载</dt><dd>已从备份槽恢复，可能损失最近一次保存；${st.corruptBackupKey !== null ? '损坏槽原文已备份，可点“导出损坏槽原文”' : '损坏槽原文未能另行备份，可能已被后续保存覆盖；可尝试导出两槽现存原文'}</dd>` : ''}</dl>
    ${st.mode === 'readonly' ? '<p class="muted">本页是只读副本：显示读取时的进度，不计时、不保存；关闭另一页面或点击“在本页继续经营”后可写。</p>' : ''}
    <div class="card-actions">${actions.join('')}</div></section>`;
}

function calibrationSection(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '';
  const sc = ctx.scale;
  const rc = ctx.config.recovery;
  const check = recoveryCheck(s, ctx.config);
  const quote = check.eligible ? check.quote : liquidationQuote(s, ctx.config);
  const assets = available(s) + quote.total;
  const lines = [
    ...quote.fruits.map((f) => `${fruitName(f.fruitId)} ${f.qty} 个 → ${money(f.amount, sc)} 币`),
    ...quote.remainders.map((r) => `${fruitName(r.fruitId)}尾数 → ${money(r.amount, sc)} 币`),
    ...quote.items.map((it) => {
      const item = s.inventory.items[it.itemId];
      return `${item ? itemName(ctx.config, item.defId) : it.itemId} → ${money(it.amount, sc)} 币`;
    }),
  ];
  let state: string;
  if (check.eligible) {
    state = `<p class="enough" data-testid="recovery-eligible">可申请校准：清算后补足到 ${money(rc.target, sc)} 币。</p>`;
  } else {
    let why = rejectText(check.reason);
    if (check.reason === 'E_RECOVERY_COOLDOWN') why = `校准冷却中，还需有效经营 ${duration(s.timers.recoveryCooldownMs)}`;
    if (check.reason === 'E_RECOVERY_NOT_NEEDED') why = `可用资金 + 可回收资产 ${money(assets, sc)} 币，已达 ${money(rc.threshold, sc)} 币，先回收或继续经营`;
    state = `<p class="reason" data-testid="recovery-reason">${icon('info')}${esc(why)}</p>`;
  }
  const blocked = ctx.block !== null ? `<p class="reason">${esc(ctx.block)}</p>` : '';
  return `<section class="panel" aria-labelledby="cal-h"><h2 id="cal-h">${icon('recycle')}机器校准（低资金恢复）</h2>
    <p>条件：无履约中订单、无未入库箱子、不在开奖中、冷却结束，且可用资金 + 可回收资产低于 ${money(rc.threshold, sc)} 币。领取时一次清算下列可售物（已装组件不清算），再补足到 ${money(rc.target, sc)} 币（最低一注）。不记欠款；之后 ${seconds(rc.cooldownMs)}有效经营时间内不能再次领取。</p>
    <dl class="settle"><dt>可用资金</dt><dd class="num">${money(available(s), sc)} 币</dd>
    <dt>清算物</dt><dd>${lines.length === 0 ? '无' : `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`}</dd>
    <dt>清算毛收入</dt><dd class="num" data-testid="recovery-gross">${money(quote.total, sc)} 币</dd>
    <dt>补助</dt><dd class="num" data-testid="recovery-grant">${check.eligible ? `${money(check.grant, sc)} 币` : '—'}</dd>
    <dt>冷却</dt><dd class="num">${s.timers.recoveryCooldownMs > 0 ? `剩余 ${duration(s.timers.recoveryCooldownMs)}` : '无'}</dd></dl>
    ${state}${blocked}
    <div class="card-actions"><button type="button" class="primary" data-action="recovery-claim"${check.eligible && ctx.block === null ? '' : ' disabled'}>申请校准</button>
    <button type="button" data-action="nav" data-arg="inventory">去库存散卖</button></div>
    <p class="muted">不会自动卖货或自动补钱；只有点击并确认后才清算。</p></section>`;
}

export function recoveryBody(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '';
  const check = recoveryCheck(s, ctx.config);
  if (!check.eligible) return `<p class="reason">${esc(rejectText(check.reason))}</p>`;
  const sc = ctx.scale;
  return `<p>将一次清算全部可售水果、尾数、杂物与未装组件，获得 <b class="num">${money(check.quote.total, sc)}</b> 币；再补助 <b class="num">${money(check.grant, sc)}</b> 币。</p>
    <p>完成后可用资金为 <b class="num">${money(check.available + check.quote.total + check.grant, sc)}</b> 币，进入 ${seconds(ctx.config.recovery.cooldownMs)}冷却。此操作不可撤销。</p>`;
}

export function renderRecovery(ctx: Ctx): string {
  return `<div class="page-head"><h1 tabindex="-1">恢复与存档</h1><button type="button" data-action="nav" data-arg="scene">返回场景</button></div>
    <div class="two-col">${saveSection(ctx)}${calibrationSection(ctx)}</div>`;
}

export function renderSettings(ctx: Ctx): string {
  const p = ctx.prefs;
  const can = ctx.status.mode === 'writer' || ctx.status.mode === 'save-failed' || ctx.status.mode === 'recovery';
  return `<div class="page-head"><h1 tabindex="-1">设置</h1><button type="button" data-action="nav" data-arg="scene">返回场景</button></div>
    <div class="two-col"><section class="panel" aria-labelledby="disp-h"><h2 id="disp-h">显示</h2>
      <label class="check"><input type="checkbox" data-action="pref-reduced"${p.reducedMotion ? ' checked' : ''}> 减少动态</label>
      <p class="muted">关闭跑灯、弹出与位移动画，直接显示结果；不改变结算、搜箱等待或订单计时。默认跟随系统设置。</p>
      <label class="check"><input type="checkbox" data-action="pref-contrast"${p.highContrast ? ' checked' : ''}> 高对比文字</label>
      <p class="muted">提高文字与边框对比度。本版本无音效，因此不显示声音开关。</p></section>
    <section class="panel" aria-labelledby="data-h"><h2 id="data-h">存档</h2>
      <div class="card-actions"><button type="button" data-action="export-save"${ctx.state === null ? ' disabled' : ''}>导出存档文件</button></div>
      <label for="import-text">导入存档（选择文件或粘贴文本）</label>
      <input type="file" id="import-file" accept=".json,application/json,text/plain" data-action="import-file">
      <textarea id="import-text" rows="3" data-keep placeholder="粘贴导出的存档文本"></textarea>
      <div class="card-actions"><button type="button" data-action="import-save"${can ? '' : ' disabled'}>导入并替换当前进度</button>
      <button type="button" class="danger" data-action="new-game"${can ? '' : ' disabled'}>开始新游戏</button></div>
      ${can ? '' : `<p class="reason">${esc(ctx.block ?? '当前状态不能导入或新开')}</p>`}
      <p class="muted">导入与新开前会尝试把当前存档备份到本地存储；备份写入失败时会立即下载备份文件。导入失败不覆盖当前进度。</p></section></div>`;
}

export function renderHelp(ctx: Ctx): string {
  const map = ctx.config.machine.symbols.map((s) => `${esc(symbolName(s.id))} → ${esc(fruitName(s.fruitId))}`).join('；');
  return `<div class="page-head"><h1 tabindex="-1">帮助</h1><button type="button" data-action="nav" data-arg="scene">返回场景</button></div>
    <p><button type="button" data-action="prologue-replay" data-testid="prologue-replay">重看序章</button></p>
    <div class="two-col help"><section class="panel"><h2>下注与结算</h2>
      <p>为 8 个图案押分（每项 0 或 ${ctx.config.machine.bet.min}—${ctx.config.machine.bet.max} 注），启动后先扣款，灯停在哪一格由系统决定。押中对应图案才计奖：得分 = 押分 × 该格倍率，按每分价值换成对应水果，不足一个的部分记为尾数。</p>
      <p><b>倍率不是命中概率。24 格不代表等概率。</b>格位排列与权重是项目设定，不是原厂参数。</p>
      <p>图案 → 奖励水果：${map}。</p>
      <h2>订单</h2><p>拒绝待接订单免罚；接单冻结赔偿，一次交齐获得报酬（已含货款）并解冻；超时或主动取消罚没冻结赔偿。剩余 ${ORDER_WARNING_MS / 1000} 秒提醒一次。离线、搜箱与逐件揭晓时履约计时暂停。</p>
      <h2>箱子与组件</h2><p>同时只能搜一个箱子；购买时即定内容，先显示件数与占格，再逐件揭晓，整箱揭晓后自动入库。组件有 3 个槽，同名只装一件，替换的旧件回仓库。</p>
      <h2>低资金</h2><p>资金不足时先到库存散卖；仍不足一注可在“恢复”页申请机器校准。</p></section>
    <section class="panel"><h2>修理铺收入与改装</h2><p>每个本地自然日首次进入，修理铺收入 +20 币；新档创建当天不发，不补过去日。新档仓库有一件绿色回收分拣器，可免费安装完成首次升级；出售后不补发，旧档不补教程件。</p></section>
    <section class="panel"><h2>快捷键</h2><table class="keys"><tbody>
      <tr><th scope="row"><kbd>Alt</kbd>+<kbd>1</kbd>…<kbd>6</kbd></th><td>机台／手机（街坊预定）／库存／箱子商店／搜箱／改装</td></tr>
      <tr><th scope="row"><kbd>Alt</kbd>+<kbd>0</kbd></th><td>回到主画面（场景）</td></tr>
      <tr><th scope="row"><kbd>Tab</kbd>／<kbd>Shift</kbd>+<kbd>Tab</kbd></th><td>顺序遍历控件；抽屉与确认层内循环</td></tr>
      <tr><th scope="row"><kbd>Enter</kbd>／<kbd>空格</kbd></th><td>激活当前按钮（不绑定全局下注）</td></tr>
      <tr><th scope="row"><kbd>Esc</kbd></th><td>关闭抽屉回到场景；关闭确认层并回到原按钮；不取消已提交操作</td></tr>
      <tr><th scope="row"><kbd>?</kbd></th><td>打开帮助</td></tr></tbody></table>
      <h2>规则来源</h2><p class="muted">玩法依据项目已确认需求与 S1 公开资料；概率、经济参数、箱子与组件为项目设定，配置 ${esc(ctx.config.key)}${ctx.config.isSample ? '（样例）' : ''}。未核实的原厂参数保持未知。</p></section></div>`;
}

/** 没有可用进度时的会话页（损坏／版本过新／加载中／核对中）。 */
export function renderSessionPage(ctx: Ctx): string {
  const st = ctx.status;
  if (st.mode === 'starting') return '<div class="session-page"><h1 tabindex="-1">正在加载进度…</h1></div>';
  const slots = (st.slots ?? [])
    .map((d) => `<li>槽 ${d.slot}：${d.raw === null ? '空' : d.failure === null ? `有效（序号 ${d.seq ?? '?'}）` : `无法加载（${esc(d.failure)}${d.detail ? `：${esc(d.detail)}` : ''}）`}</li>`)
    .join('');
  if (st.mode === 'recovery') {
    return `<div class="session-page" role="alert" data-testid="session-recovery"><h1 tabindex="-1">无法读取当前进度，未覆盖原记录</h1>
      <ul>${slots}</ul>${st.corruptBackupKey ? `<p>原文已备份到 <code>${esc(st.corruptBackupKey)}</code>。</p>` : ''}
      <div class="card-actions"><button type="button" class="primary" data-action="export-raw">导出两槽原文</button>
      <button type="button" data-action="nav" data-arg="settings">导入存档</button>
      <button type="button" class="danger" data-action="new-game">确认后新开游戏</button></div>
      <p class="muted">不会自动清档。新开前请先导出原文，并联系测试负责人。</p></div>`;
  }
  if (st.mode === 'too-new') {
    return `<div class="session-page" role="alert" data-testid="session-too-new"><h1 tabindex="-1">存档版本高于当前游戏，未加载</h1><ul>${slots}</ul>
      <p>为避免覆盖新版存档，本页不会写入。请使用更新的游戏版本打开。</p>
      <div class="card-actions"><button type="button" data-action="export-raw">导出两槽原文</button></div></div>`;
  }
  if (st.mode === 'verify') {
    return `<div class="session-page" role="alert"><h1 tabindex="-1">正在核对进度…</h1><p>${esc(st.lastError ?? '')}</p>
      <button type="button" class="primary" data-action="save-reconcile">核对存档</button></div>`;
  }
  return `<div class="session-page"><h1 tabindex="-1">进度未加载</h1><p>${esc(st.lastError ?? '')}</p></div>`;
}
