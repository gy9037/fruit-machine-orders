// 场景壳共用：订单文案（与领域同源）、存档状态与异常横幅。
// 主画面在 scene.ts；这里不再输出顶栏／左导航／右经营栏。

import { demandAvailable } from '../../domain';
import type { Customer, GameState, Order, OrderDemand } from '../../domain';
import type { Ctx } from '../ctx';
import { awayLength, clock, esc, fruitName, hms, itemName, playerDiagnostic } from '../format';
import { catalogMigrationText, corruptHold, fruitMigrationText, machineMigrationText, migrationLabel, pointMigrationText, slotBackupText } from './system';

export const TEMPLATE_NAMES: Record<string, string> = { small: '小单', medium: '中单', large: '大单', salvage: '回收单' };

/** 档位全名从简称推出来：小单→小型订单，中单→中型订单，回收单→回收型订单。 */
export function templateOrderName(templateId: string): string {
  const short = TEMPLATE_NAMES[templateId];
  if (short === undefined) return '预定';
  const stem = short.endsWith('单') ? short.slice(0, -1) : short;
  return `${stem}型订单`;
}

/** 切到后台再回来时的横幅。离开时长用玩家能读的「3 分钟」「1 小时 5 分钟」。离开期间不计时；回到前台后已经接着计时，按钮只关掉横幅。 */
export function welcomeBackText(hiddenMs: number): string {
  return `欢迎回来。你离开了 ${awayLength(hiddenMs)}，这段时间订单不计时、不补新单、搜箱也暂停了。回来后已经接着计时。`;
}

/** 客户单只读取已入群客户记录；公开单不编造客户名。 */
export function orderCustomer(order: Order, state: GameState | null | undefined): Customer | null {
  if (order.sourceKind !== 'customer' || order.customerId === null) return null;
  return state?.customers.byId[order.customerId] ?? null;
}

/** 订单来源：客户单显示真实客户；缺失客户记录时如实标为“客户预定”，不回退到虚构姓名。 */
export function orderSource(order: Order, state: GameState | null | undefined): string {
  if (order.sourceKind !== 'customer') return '来源：街坊预定';
  const customer = orderCustomer(order, state);
  return customer === null ? '来源：客户预定' : `来源：客户预定 · ${customer.name}`;
}

export function orderTitle(order: Order, state?: GameState | null): string {
  const n = Number(order.id.replace(/\D/g, ''));
  const serial = Number.isFinite(n) ? n : '待核对';
  const customer = order.sourceKind === 'customer' ? orderCustomer(order, state) : null;
  const who = order.sourceKind === 'customer' ? (customer === null ? '客户预定' : `${customer.name}的预定`) : '街坊预定';
  return `${who} · 第 ${serial} 号订单（${templateOrderName(order.templateId)}）`;
}

/** 需求“已有”数量：领域 demandAvailable（与交单校验同源），UI 不自行判断实例可用性。 */
export const demandOwned = (state: GameState, d: OrderDemand): number => demandAvailable(state, d);

export function demandLabel(ctx: Ctx, d: OrderDemand): string {
  return d.kind === 'fruit' ? fruitName(d.fruitId) : itemName(ctx.config, d.defId);
}

/** “苹果 已有6／需要8（还缺2）”。只用于接单确认。 */
export function demandLine(ctx: Ctx, state: GameState, d: OrderDemand): string {
  const owned = demandOwned(state, d);
  const short = Math.max(0, d.qty - owned);
  const tail = short > 0 ? `<span class="short">还缺 ${short}</span>` : '<span class="enough">够</span>';
  return `<span class="demand"><b>${esc(demandLabel(ctx, d))}</b> 已有 <span class="num">${owned}</span>／需要 <span class="num">${d.qty}</span> ${tail}</span>`;
}

export function saveStatus(ctx: Ctx): { text: string; cls: string } {
  const { status } = ctx;
  switch (status.mode) {
    case 'writer': {
      if (status.lastSave === null) return { text: '尚未保存', cls: 'warn' };
      const pending = ctx.unsaved ? ' · 计时待写入' : '';
      return { text: `已保存 ${clock(status.lastSave.savedAt)}${pending}`, cls: 'ok' };
    }
    case 'save-failed':
      return { text: '保存失败 · 未落盘', cls: 'error' };
    case 'verify':
      return { text: '正在核对存档…', cls: 'warn' };
    case 'readonly':
      return { text: '只读副本', cls: 'warn' };
    case 'starting':
      return { text: '加载中…', cls: 'warn' };
    case 'recovery':
      return { text: '存档无法加载', cls: 'error' };
    case 'too-new':
      return { text: '存档版本过新', cls: 'error' };
    case 'migration-paused':
      return { text: '旧存档迁移暂缓 · 未改动', cls: 'error' };
    case 'migration-backup-failed':
      return { text: '原档备份失败 · 未写入', cls: 'error' };
  }
}

/** 回来后仍列出履约剩余和搜箱进度；剩余时间用时:分:秒，不再写「仍剩 N 秒」。 */
function offlineReturnDetails(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '';
  const lines: string[] = [];
  for (const id of s.orders.active) {
    const order = s.orders.byId[id];
    if (order) lines.push(`${orderTitle(order, s)} 还剩 ${hms(order.remainingMs ?? 0)}`);
  }
  if (s.boxes !== null) lines.push(`搜箱已揭晓 ${s.boxes.revealIndex}/${s.boxes.entries.length}，回来后继续`);
  return lines.map((line) => `<span class="detail">${esc(line)}</span>`).join('');
}

/** 异常横幅：保存失败、核对、只读、备份、离线等；主画面顶部临时出现，不常驻面板。 */
export function renderBanner(ctx: Ctx): string {
  const { status } = ctx;
  const parts: string[] = [];
  const detail = status.lastError ? `<span class="detail">${esc(playerDiagnostic(status.lastError))}</span>` : '';
  if (status.mode === 'save-failed') {
    // #172: keep the global alert compact; the recovery page retains the complete error.
    // Count Unicode code points so truncation cannot split a surrogate pair.
    const errorChars = Array.from(playerDiagnostic(status.lastError ?? ''));
    const summarized = errorChars.length > 60;
    const saveDetail = summarized
      ? `<span class="detail">${esc(errorChars.slice(0, 60).join(''))}… 完整错误请查看恢复页。</span>`
      : detail;
    const message = '<b>进度尚未保存，请保持页面打开。</b> 经营操作已暂停，仍可浏览。';
    parts.push(`<div class="banner error${summarized ? ' has-error-summary' : ''}" role="alert" data-testid="banner-save-failed">
      ${summarized ? `<span class="banner-message">${message}</span>` : message}${saveDetail}
      <span class="banner-actions"><button type="button" class="primary" data-action="save-retry">重试保存</button>
      <button type="button" data-action="nav" data-arg="recovery">查看恢复</button></span></div>`);
  } else if (status.mode === 'verify') {
    parts.push(`<div class="banner warn" role="alert" data-testid="banner-verify">
      <b>正在核对进度：保存结果未知。</b> 核对完成前不能操作，请勿重复提交。${detail}
      <span class="banner-actions"><button type="button" class="primary" data-action="save-reconcile">核对存档</button></span></div>`);
  } else if (status.mode === 'readonly') {
    const why: Record<string, string> = {
      'other-tab': '另一个标签页正在经营此存档',
      'handed-over': '经营权已交给另一个标签页',
      'stale-writer': '存档已被更新的页面写入，本页失去写入资格',
      'no-web-locks': '此浏览器不支持标签页互斥锁，为防止覆盖进度只读打开',
    };
    const canTake = status.readonlyReason !== 'no-web-locks';
    parts.push(`<div class="banner warn" role="status" data-testid="banner-readonly">
      <b>当前是只读副本。</b> ${esc(why[status.readonlyReason ?? ''] ?? '本页不持有写入权')}；显示的是读取时的进度，不会计时或保存。${detail}
      <span class="banner-actions">${canTake ? '<button type="button" class="primary" data-action="takeover">在本页继续经营</button>' : ''}
      <button type="button" data-action="refresh">刷新查看</button></span></div>`);
  }
  if (ctx.ui.replaceBackup !== null) {
    const rb = ctx.ui.replaceBackup;
    const head =
      rb.reason === 'unknown'
        ? `<b>${rb.label}写入结果未知，存档可能已被替换。</b> 已尝试下载${rb.label}前的原存档备份；它可能是原存档的唯一副本，后续保存会覆盖旧槽。`
        : `<b>${rb.label}前的原存档未能写入本地备份。</b> 已尝试下载备份文件；它是原存档的唯一副本，后续保存会覆盖旧槽。`;
    parts.push(`<div class="banner error" role="alert" data-testid="banner-replace-backup" data-reason="${rb.reason}">
      ${head}请确认文件已保存；需要找回时在“设置”中导入该文件即可。
      <span class="banner-actions"><button type="button" class="primary" data-action="backup-download">再次下载原存档备份</button>
      <button type="button" data-action="backup-dismiss">我已保存备份</button></span></div>`);
  }
  if (status.notices.includes('backup-slot-used')) {
    // 原文去向（#121 S3）：损坏备份／迁移前原档备份已确认时去恢复页导出，否则导出两槽现存原文。
    const kept = status.corruptBackupKey !== null || status.legacyBackupKey !== null;
    parts.push(`<div class="banner info" role="status" data-testid="banner-backup">已从备份槽恢复，可能损失最近一次保存。${esc(slotBackupText(status))}。${
      kept
        ? '<span class="banner-actions"><button type="button" data-action="nav" data-arg="recovery">去恢复页</button></span>'
        : '<span class="banner-actions"><button type="button" data-action="export-raw">导出两槽原文</button></span>'
    }</div>`);
  }
  const migration = ctx.state?.flags.fruitRuleMigration ?? null;
  if (status.mode === 'migration-backup-failed' && corruptHold(status)) {
    parts.push(`<div class="banner error" role="alert" data-testid="banner-migration-backup-failed" data-hold="corrupt">
      <b>损坏槽原文备份失败，两个存档槽未改动。</b> 当前显示的是回落的有效槽进度，不计时、不保存；损坏槽原文另存成功后才会继续写入。${detail}
      <span class="banner-actions"><button type="button" class="primary" data-action="migration-backup-retry">重试备份</button>
      <button type="button" data-action="export-raw">导出两槽原文</button></span></div>`);
  } else if (status.mode === 'migration-backup-failed') {
    parts.push(`<div class="banner error" role="alert" data-testid="banner-migration-backup-failed" data-hold="migration">
      <b>迁移前原档备份失败，原存档未改动。</b> 当前只是${migrationLabel(status)}预览，不计时、不保存；备份成功后才会写入新规则存档。${detail}
      <span class="banner-actions"><button type="button" class="primary" data-action="migration-backup-retry">重试备份并迁移</button>
      <button type="button" data-action="export-raw">导出两槽原文</button></span></div>`);
  } else if (status.notices.includes('fruit-rules-migrated') && migration !== null && !ctx.ui.fruitNoticeDismissed) {
    // 只读预览／写入失败时说“预览、尚未写入”；写入成功后才说“已更新”。
    const saved = !status.fruitMigrationUnsaved;
    const backup = saved && status.legacyBackups.length > 0 ? '迁移前原存档已在本机另存备份，可在“存档”页导出。' : '';
    parts.push(`<div class="banner info" role="status" data-testid="banner-fruit-rules" data-saved="${saved}">
      <b>${saved ? '水果规则已更新为四果。' : '四果规则预览，尚未写入存档。'}</b> ${esc(fruitMigrationText(ctx, migration))}。${backup}
      <span class="banner-actions"><button type="button" data-action="nav" data-arg="recovery">查看存档记录</button><button type="button" data-action="fruit-notice-dismiss">知道了</button></span></div>`);
  }
  const catalog = ctx.state?.flags.catalogMigration ?? null;
  if (status.mode !== 'migration-backup-failed' && status.notices.includes('catalog-rules-migrated') && catalog !== null && !ctx.ui.catalogNoticeDismissed) {
    const saved = !status.fruitMigrationUnsaved;
    parts.push(`<div class="banner info" role="status" data-testid="banner-catalog-rules" data-saved="${saved}">
      <b>${saved ? '杂货铺改为周期收购。' : '目录收购规则预览，尚未写入存档。'}</b> ${esc(catalogMigrationText(ctx, catalog))}。
      <span class="banner-actions"><button type="button" data-action="go-buyback">看收购清单</button><button type="button" data-action="catalog-notice-dismiss">知道了</button></span></div>`);
  }
  const machine = ctx.state?.flags.machineMigration ?? null;
  if (status.mode !== 'migration-backup-failed' && status.notices.includes('machine-rules-migrated') && machine !== null && !ctx.ui.machineNoticeDismissed) {
    const saved = !status.fruitMigrationUnsaved;
    parts.push(`<div class="banner info" role="status" data-testid="banner-machine-rules" data-saved="${saved}">
      <b>${saved ? '水果机改为投币换分，增强件可用材料升级。' : '机台分账与升级规则预览，尚未写入存档。'}</b> ${esc(machineMigrationText(ctx, machine))}。
      <span class="banner-actions"><button type="button" data-action="nav" data-arg="workshop">去改装</button><button type="button" data-action="machine-notice-dismiss">知道了</button></span></div>`);
  }
  const point = ctx.state?.flags.pointRuleMigration ?? null;
  if (status.mode !== 'migration-backup-failed' && status.notices.includes('point-rules-migrated') && point !== null && !ctx.ui.pointNoticeDismissed) {
    const saved = !status.fruitMigrationUnsaved;
    parts.push(`<div class="banner info" role="status" data-testid="banner-point-rules" data-saved="${saved}">
      <b>${saved ? '铃／星／77／BAR 改为直接加机台积分。' : '特殊符号积分规则预览，尚未写入存档。'}</b> ${esc(pointMigrationText(ctx, point))}。
      <span class="banner-actions"><button type="button" data-action="nav" data-arg="machine">去水果机</button><button type="button" data-action="point-notice-dismiss">知道了</button></span></div>`);
  }
  if (ctx.ui.offline !== null) {
    parts.push(`<div class="banner info" role="status" data-testid="banner-offline">
      ${esc(welcomeBackText(ctx.ui.offline.hiddenMs))}
      ${offlineReturnDetails(ctx)}
      <span class="banner-actions"><button type="button" data-action="offline-dismiss">继续经营</button></span></div>`);
  }
  return parts.join('');
}
