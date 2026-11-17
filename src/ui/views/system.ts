// UI-05 系统资料夹：设置（显示）、恢复与存档、经营手册三页共用 1586×992 设计舞台与外轮廓；
// 三页各自纸面（C02）、侧签／扣件／按钮／开关按 P01 源坐标，不重排整夹（#139 Page2 §12）。
// 校准资格与清算报价只读领域 recoveryCheck／liquidationQuote；不自动卖货、不自动补钱。state=null 时不产生校准区域。
// 导入／新开的可用性只是与 Game 拒绝条件同向的提示，最终以 Game.importSave／startNewGame 的结果为准。
// 设计图的假“保存失败”、假数值与示例库存不上屏：警告条文案、存档事实与开关 checked 都来自实时状态。

import { creditBalance, currentModifiers, liquidationQuote, ORDER_WARNING_MS, recoveryCheck } from '../../domain';
import { BACKUP_KEEP_CAP } from '../../app/game';
import type { GameStatus } from '../../app/game';
import { MUSIC_TRACKS, musicTrack } from '../../app/music';
import type { CatalogMigration, FruitRuleMigration, GameState, MachineMigration, PointRuleMigration } from '../../domain';
import { DAILY_INCOME_COINS } from '../../domain/daily-income';
import { assetUrl, icon } from '../assets';
import { pageArt } from '../page-art';
import { hudWallet } from '../hud';
import { available } from '../ctx';
import type { Ctx, HelpTopic, PageId } from '../ctx';
import { clock, duration, esc, exactMoney, fruitName, itemName, money, playerDiagnostic, rejectText, seconds, symbolName } from '../format';
import { referenceTierLine, symbolTiers } from '../reward-preview';
import { BASKET_NAME, fruitList, symbolIsPoint, symbolRewardName } from '../fruits';

const MODE_TEXT: Record<string, string> = {
  starting: '加载中',
  writer: '本页可写（单写者）',
  readonly: '只读副本',
  'save-failed': '保存失败，经营操作已暂停',
  verify: '保存结果待核对',
  recovery: '两个存档槽都无法加载，原文已保留',
  'too-new': '存档版本高于当前游戏，未加载',
  'migration-paused': '旧规则存档迁移暂缓，未加载、未改动',
  'migration-backup-failed': '迁移前原档备份失败，原存档未改动',
};

/** 存档状态文字；备份失败保护态按原因区分迁移与坏槽（#121 S3）。 */
function modeText(st: Pick<GameStatus, 'mode' | 'fruitMigrationUnsaved'>): string {
  return corruptHold(st) ? '损坏槽原文备份失败，两个存档槽未改动' : (MODE_TEXT[st.mode] ?? st.mode);
}

/**
 * 备份失败保护态的原因（#121 S3）：mode 复用 migration-backup-failed；保护态下只有规则迁移尚未写入时
 * fruitMigrationUnsaved 为 true，否则是坏槽原文的损坏备份未确认（原文仍在原槽、未被覆盖）。
 */
export function corruptHold(st: Pick<GameStatus, 'mode' | 'fruitMigrationUnsaved'>): boolean {
  return st.mode === 'migration-backup-failed' && !st.fruitMigrationUnsaved;
}

/** 回落备份槽时坏槽原文的去向：已另存损坏备份、含在已确认的迁移前原档备份中、保护态下仍在原槽，或本页未另存。 */
export function slotBackupText(st: Pick<GameStatus, 'mode' | 'fruitMigrationUnsaved' | 'corruptBackupKey' | 'legacyBackupKey'>): string {
  if (st.corruptBackupKey !== null) return '损坏的槽原文已另行备份，可在“恢复”页导出';
  if (st.legacyBackupKey !== null) return '损坏的槽原文已包含在迁移前原档备份中，可在“恢复”页导出迁移前原档';
  if (corruptHold(st)) return '损坏的槽原文仍在原槽、未被覆盖，但尚未另行备份；备份成功前本页不写入，可导出两槽原文';
  return '损坏的槽原文本页未另行备份；可导出两槽现存原文';
}

const READONLY_WHY: Record<string, string> = {
  'other-tab': '另一个标签页正在经营此存档',
  'handed-over': '经营权已交给另一个标签页',
  'stale-writer': '存档已被更新的页面写入，本页失去写入资格',
  'no-web-locks': '此浏览器不支持页面锁，为防止覆盖进度只读打开；本页不能接管',
};

/**
 * 导入／新开的会话门槛（与 Game.importSave／startNewGame 的拒绝条件同向）；null 表示可尝试。
 * 版本过新一律禁止，避免覆盖新版存档；只读与核对中不提供替换入口。
 */
export function replaceBlock(ctx: Ctx): string | null {
  const st = ctx.status;
  switch (st.mode) {
    case 'writer':
    case 'save-failed':
      return null;
    case 'recovery':
      // 两槽损坏时未取得写者锁也会进入 recovery；Game 仍会最终拒绝，这里先说明真实原因。
      if (ctx.lock.held) return null;
      return ctx.lock.supported
        ? '另一个页面正持有此存档的写入锁：本页不能导入或新开；请关闭其他页面后刷新本页'
        : '此浏览器不支持页面锁，本页只读：不能导入或新开，只能导出原文';
    case 'too-new':
      return '存档版本高于当前游戏：为避免覆盖新版存档，本页不导入、不新开、不写入，只能导出原文';
    case 'migration-paused':
      return '旧规则存档迁移暂缓：为保护原档，本页不导入、不新开、不写入，只能导出原文';
    case 'migration-backup-failed':
      return corruptHold(st)
        ? '损坏槽原文备份尚未成功：为保护原文，本页不导入、不新开；请重试备份或导出两槽原文'
        : '迁移前原档备份尚未成功：为保护原档，本页不导入、不新开；请重试备份或导出两槽原文';
    case 'readonly':
      return st.readonlyReason === 'no-web-locks'
        ? '此浏览器不支持页面锁，本页只读：不能导入或新开，也没有接管入口'
        : '只读副本不能导入或新开；可先在“存档”页点“在本页继续经营”';
    case 'verify':
      return rejectText('E_VERIFYING');
    case 'starting':
      return '正在加载进度…';
  }
}

// ── 舞台与外轮廓 ────────────────────────────────────

/** 设计像素（1px = 1 设计像素），由 .sys-stage 统一等比缩放。 */
const at = (x: number, y: number, w: number, h: number): string => `--x:${x};--y:${y};--w:${w};--h:${h}`;

type Rect = readonly [number, number, number, number];

/** 皮肤件按源矩形回贴到命中区：偏移 = 皮肤源矩形 − 命中区原点。 */
function face(id: string, rect: Rect, hit: Rect, width?: number): string {
  const url = assetUrl(id);
  if (url === null) return '';
  const w = width ?? rect[2];
  return `<img src="${esc(url)}" class="page-art sysp-btn-face" data-asset-id="${esc(id)}" alt="" aria-hidden="true" draggable="false" style="--fx:${rect[0] - hit[0]}px;--fy:${rect[1] - hit[1]}px;--fw:${w}px;--fh:${rect[3]}px">`;
}

interface BtnSpec {
  action: string;
  label: string;
  hit: Rect;
  skin?: { id: string; rect: Rect; width?: number };
  testid?: string;
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
  /** 深色皮肤上的标签用米色；浅色纸按钮用墨色。 */
  dark?: boolean;
  /** 展开型入口的 aria-expanded 与 aria-controls。 */
  expanded?: { value: boolean; controls: string };
  /** 说明文字（sr-only）的 id。 */
  describedby?: string;
}

/** 舞台内绝对定位按钮：命中区取设计 M 框，皮肤件按源矩形回贴，文字是实时 DOM。 */
function stageButton(b: BtnSpec): string {
  const [x, y, w, h] = b.hit;
  const faceHtml = b.skin === undefined ? '' : face(b.skin.id, b.skin.rect, b.hit, b.skin.width);
  const cls = `sysp-btn at${b.danger === true ? ' danger' : ''}${b.primary === true ? ' primary' : ''}${b.dark === true ? ' on-dark' : ''}`;
  const idAttr = b.testid === undefined ? '' : ` data-testid="${b.testid}"`;
  const aria = b.expanded === undefined ? '' : ` aria-expanded="${b.expanded.value}" aria-controls="${esc(b.expanded.controls)}"`;
  const desc = b.describedby === undefined ? '' : ` aria-describedby="${esc(b.describedby)}"`;
  const skinAttr = b.skin === undefined ? '' : ` data-skin-id="${esc(b.skin.id)}" data-skin-rect="${b.skin.rect.join(',')}"`;
  return `<button type="button" class="${cls}" style="${at(x, y, w, h)}" data-action="${b.action}"${idAttr}${aria}${desc}${skinAttr}${b.disabled === true ? ' disabled' : ''}>${faceHtml}<span>${esc(b.label)}</span></button>`;
}

/** 左卡动作条内的按钮：宽度按设计 M 框，超出时横向滚动，按钮尺寸不缩。 */
function actionButton(b: Omit<BtnSpec, 'hit'> & { width: number }): string {
  const faceHtml = b.skin === undefined ? '' : face(b.skin.id, b.skin.rect, b.skin.rect, b.skin.width);
  const cls = `sysp-btn${b.danger === true ? ' danger' : ''}${b.primary === true ? ' primary' : ''}${b.dark === true ? ' on-dark' : ''}`;
  const idAttr = b.testid === undefined ? '' : ` data-testid="${b.testid}"`;
  const skinAttr = b.skin === undefined ? '' : ` data-skin-id="${esc(b.skin.id)}" data-skin-rect="${b.skin.rect.join(',')}"`;
  return `<button type="button" class="${cls}" style="flex:0 0 ${b.width}px;height:87px" data-action="${b.action}"${idAttr}${skinAttr}${b.disabled === true ? ' disabled' : ''}>${faceHtml}<span>${esc(b.label)}</span></button>`;
}

interface TabSpec {
  id: PageId;
  label: string;
  asset: string;
  rect: Rect;
}

/** 三张侧签按当前页的干净层切片取：settings 与 help/recovery 是两套源矩形与选中底片。 */
const TABS: Record<'settings' | 'recovery' | 'help', ReadonlyArray<TabSpec>> = {
  settings: [
    { id: 'settings', label: '显示', asset: 'C01-L11-tab-display', rect: [207, 263, 143, 103] },
    { id: 'recovery', label: '存档', asset: 'C01-L11-tab-save', rect: [208, 370, 128, 100] },
    { id: 'help', label: '帮助', asset: 'C01-L11-tab-help', rect: [208, 475, 128, 100] },
  ],
  help: [
    { id: 'settings', label: '显示', asset: 'C01-L11-help-tab-display', rect: [207, 265, 140, 102] },
    { id: 'recovery', label: '存档', asset: 'C01-L11-help-tab-save', rect: [207, 367, 140, 102] },
    { id: 'help', label: '帮助', asset: 'C01-L11-help-tab-help', rect: [207, 475, 140, 102] },
  ],
  recovery: [
    { id: 'settings', label: '显示', asset: 'C01-L11-recovery-tab-display', rect: [207, 265, 140, 102] },
    { id: 'recovery', label: '存档', asset: 'C01-L11-recovery-tab-save', rect: [207, 367, 140, 102] },
    { id: 'help', label: '帮助', asset: 'C01-L11-recovery-tab-help', rect: [207, 475, 140, 102] },
  ],
};

/** 底部快捷入口图标：只用原生线条，不引用含字整页图。 */
const NAV_ICON = {
  shop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"/></svg>',
  machine: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 15 9l5.5 3L15 15l-3 5.5L9 15l-5.5-3L9 9z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10.5 18.5h3"/></svg>',
  inventory: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5 12 4l8 4.5V19l-8 1.5L4 19z"/><path d="M4 8.5 12 10l8-1.5M12 10v10"/></svg>',
} as const;

/** 底栏四入口：与 R18 系统页一致，只做页间导航，不新增功能。current 只标当前页，不改动作。 */
export function systemNav(current: string | null = null): string {
  const items = [
    { id: 'scene', label: '店铺', icon: NAV_ICON.shop, testid: 'sys-nav-scene' },
    { id: 'machine', label: '机台', icon: NAV_ICON.machine, testid: 'sys-nav-machine' },
    { id: 'orders', label: '手机', icon: NAV_ICON.phone, testid: 'sys-nav-orders' },
    { id: 'inventory', label: '库存', icon: NAV_ICON.inventory, testid: 'sys-nav-inventory' },
  ];
  return items
    .map(
      (it) => `<button type="button" class="sys-chrome-nav-item${it.id === 'scene' ? ' is-home' : ''}${it.id === current ? ' is-current' : ''}" data-action="nav" data-arg="${it.id}" data-testid="${it.testid}"${it.id === current ? ' aria-current="page"' : ''}>${it.icon}<span>${it.label}</span></button>`,
    )
    .join('');
}

/**
 * 三页共用的外轮廓：画外上下栏（各 56 屏幕像素）＋ 1586×992 舞台 contain。
 * 舞台内是 C02 纸布底板（含静态分隔线与非选中页签轮廓）＋三侧签／上下扣／右扣＋原位标题。
 * 页外背景留给实时主场景压暗；返回、钱包与页面名固定在画外栏，避免与舞台内标题重复。
 * 系统页不铺 R18-SYSTEM-CLEAN 整页图（它是含场景的 RGB 效果页），只沿用其清底坐标与 R12 C02/C01 净件。
 */
function frame(ctx: Ctx, page: 'settings' | 'recovery' | 'help', title: string, body: string): string {
  const prefix = page === 'settings' ? 'C01-L11-' : `C01-L11-${page}-`;
  const tabs = TABS[page]
    .map(
      (t) => `<button type="button" class="sys-tab at" style="${at(...t.rect)}" data-action="nav" data-arg="${t.id}" data-testid="sys-tab-${t.id}"${t.id === page ? ' aria-current="page"' : ''}>
        ${pageArt(t.asset, 'sys-tab-face')}<span class="sys-tab-label">${esc(t.label)}</span></button>`,
    )
    .join('');
  const decor = (id: string, cls: string, rect: Rect): string => {
    const art = pageArt(id, cls);
    return art === '' ? '' : art.replace('class="', `style="${at(...rect)}" class="`);
  };
  return `<div class="sys-page">
    <div class="sys-stage-wrap">
      <div class="sys-stage" data-testid="sys-folder" data-page="${page}">
        ${decor(`C02-L11-${page}-paper-cloth`, 'sysp-plate at', [203, 120, 1175, 830])}
        ${decor(`${prefix}clip-upper`, 'sysp-clip at', [203, 185, 36, 66])}
        ${decor(`${prefix}clip-lower`, 'sysp-clip at', [203, 818, 36, 70])}
        ${decor(`${prefix}clasp-right`, 'sysp-clasp at', [1329, 421, 49, 91])}
        <nav class="sys-tabs" aria-label="资料夹分页">${tabs}</nav>
        <header class="sys-head">
          <h1 class="sysp-title at" style="${at(394, 163, 700, 86)}" tabindex="-1">${esc(title)}</h1>
        </header>
        <div class="sys-body">${body}</div>
      </div>
    </div>
    <header class="sys-chrome sys-chrome-top" data-testid="sys-chrome-top">
      <button type="button" class="sys-chrome-back" data-action="nav" data-arg="scene" data-testid="sys-back" aria-label="返回店铺"><span aria-hidden="true">‹</span> 返回店铺</button>
      <span class="sys-chrome-rule" aria-hidden="true"></span>
      <span class="sys-chrome-title" aria-hidden="true">${esc(title)}</span>
      <div class="sys-chrome-right">
        <div class="sys-chrome-wallet-wrap"><span class="sys-chrome-wallet-label" aria-hidden="true">余额</span>${hudWallet(ctx, { cls: 'sys-chrome-wallet', testid: 'system-wallet', compact: true })}<span class="sys-chrome-wallet-unit" aria-hidden="true">币</span></div>
        <button type="button" class="sys-chrome-gear" data-action="nav" data-arg="settings" data-testid="sys-gear" aria-label="打开设置"${page === 'settings' ? ' aria-current="page"' : ''}><span aria-hidden="true">⚙</span></button>
      </div>
    </header>
    <div class="sys-chrome sys-chrome-bottom" data-testid="sys-chrome-bottom">
      <nav class="sys-chrome-nav" aria-label="快捷入口">${systemNav()}</nav>
    </div></div>`;
}

/** 扣件与底板的坐标是固定父图切片，必须同位摆放。 */

// ── 恢复与存档 ──────────────────────────────────────

/** 顶部状态条：每种会话模式一条，文案只转述真实状态，不显示比例或提前宣称成功。 */
function warning(ctx: Ctx): string {
  const st = ctx.status;
  const loaded = ctx.state !== null;
  let tone: 'info' | 'ok' | 'warn' | 'error' = 'info';
  let head: string;
  let sub: string;
  switch (st.mode) {
    case 'starting':
      head = '正在加载进度';
      sub = '请稍候；加载完成前不显示保存结果。';
      break;
    case 'writer':
      tone = 'ok';
      head = ctx.unsaved ? '进度已保存（计时待写入）' : '进度已保存';
      sub = ctx.unsaved
        ? '资金、库存等资产变化已保存；计时进度稍后自动写入。'
        : '所有变更已保存，以最近一次成功保存为准。';
      break;
    case 'save-failed':
      tone = 'error';
      head = '保存失败，经营操作已暂停';
      sub = '请先重试保存，或导出当前进度备份；请保持页面打开。';
      break;
    case 'verify':
      tone = 'warn';
      head = '保存结果待核对';
      sub = loaded ? '核对完成前不能操作，请勿重复提交。' : '进度尚未加载；核对后按存储中最新有效档继续。';
      break;
    case 'readonly':
      tone = 'warn';
      head = st.readonlyReason === 'no-web-locks' ? '只读副本 · 不支持页面锁' : '只读副本';
      sub = `${READONLY_WHY[st.readonlyReason ?? ''] ?? '本页不持有写入权'}；显示读取时的进度，不计时、不保存。`;
      break;
    case 'recovery':
      tone = 'error';
      head = '两个存档槽都无法加载';
      sub = replaceBlock(ctx) === null ? '原文已保留，未覆盖；可导出原文、导入存档，或两次确认后新开。' : '原文已保留，未覆盖；本页不能替换存档，只能导出原文。';
      break;
    case 'too-new':
      tone = 'error';
      head = '存档版本高于当前游戏，未加载';
      sub = '为避免覆盖新版存档，本页不写入、不导入、不新开；只能导出两槽原文。';
      break;
    case 'migration-paused':
      tone = 'error';
      head = '旧规则存档迁移暂缓，未加载';
      sub = '存档中有已入群客户的已知偏好是不再产出的水果，续接方案尚未确定。原存档未改动，本页不写入、不导入、不新开；可导出两槽原文。';
      break;
    case 'migration-backup-failed':
      tone = 'error';
      if (corruptHold(st)) {
        head = '损坏槽原文备份失败，两个存档槽未改动';
        sub = '显示的是回落的有效槽进度，不计时、不保存；损坏槽原文仍在原槽，另存成功后才继续写入。可重试备份，或先导出两槽原文。';
      } else {
        head = '迁移前原档备份失败，原存档未改动';
        sub = `显示的是按${migrationLabel(st)}的内存预览，尚未写入；备份成功后才会写入新规则存档。可重试备份，或先导出两槽原文。`;
      }
      break;
  }
  const skin = tone === 'error' ? pageArt('C01-L11-recovery-warning', 'sysp-warning-face') : '';
  const headIcon = tone === 'ok' ? icon('check', 'sysp-warning-check') : tone === 'warn' ? icon('info', 'sysp-warning-check') : '';
  return `<div class="sysp-warning ${tone} at" style="${at(371, 273, 952, 147)}" role="status" data-testid="recovery-mode" data-mode="${st.mode}" data-loaded="${loaded}">
    ${skin}<b class="sysp-warning-head${head.length > 12 ? ' long' : ''}">${headIcon}<span>${esc(head)}</span></b>
    <span class="sysp-warning-sub">${esc(sub)}</span></div>`;
}

function situation(ctx: Ctx): string {
  const st = ctx.status;
  switch (st.mode) {
    case 'writer':
      return ctx.unsaved ? '计时进度待写入（资产变化已立即保存）' : '没有待写入的进度';
    case 'save-failed':
      return '本次变更尚未保存';
    case 'verify':
      return ctx.state === null ? '进度未加载，等待核对' : '保存结果未知，核对前不能操作';
    case 'readonly':
      return '只显示读取时的进度，不计时、不保存';
    case 'recovery':
      return '没有已加载的进度；原文未改动';
    case 'too-new':
    case 'migration-paused':
      return '没有已加载的进度；不写入任何存档';
    case 'migration-backup-failed':
      return corruptHold(st) ? '只显示回落的有效槽进度，不计时、不保存；损坏槽原文仍在原槽' : '只显示内存预览，不计时、不保存；两槽仍是迁移前原档';
    case 'starting':
      return '正在读取存档';
  }
}

/**
 * 四果规则迁移对账摘要（#103）：只转述存档记录，不另算。内存迁移尚未写入（只读预览、备份或写入失败）时
 * 用“预览／将”的说法，写入成功后才说“已更新／已释放”。不写出未了解客户的具体偏好。
 */
export function fruitMigrationText(ctx: Ctx, record: FruitRuleMigration): string {
  const unsaved = ctx.status.fruitMigrationUnsaved;
  const withdrawn = record.withdrawnOrders;
  const active = withdrawn.filter((o) => o.status === 'active').length;
  const will = unsaved ? '将' : '';
  const orders =
    withdrawn.length === 0
      ? '没有需要撤销的订单'
      : `${will}免罚撤销含旧水果需求的订单 ${withdrawn.length} 份（待接 ${withdrawn.length - active}、履约 ${active}），${will}释放冻结 ${money(record.releasedFrozen, ctx.scale)} 币，现金不变、不发报酬`;
  const known = record.preferenceUpdates.filter((u) => u.discovered).length;
  const prefs = record.preferenceUpdates.length === 0 ? '' : `；${record.preferenceUpdates.length} 位客户偏好${will}按新规则同步${known > 0 ? `（${known} 位已了解的在客户卡说明）` : ''}`;
  const head = unsaved ? `四果规则预览（尚未写入存档）` : `已按四果规则更新`;
  return `${head}：${orders}${prefs}；旧水果库存与尾数保留`;
}

/** 本次加载触发的规则迁移名称：四果（#103）、目录收购（#115）、机台分账（#120）与特殊积分（#141 R5B）可逐跳发生。 */
export function migrationLabel(status: Pick<GameStatus, 'notices'>): string {
  const names = [
    status.notices.includes('fruit-rules-migrated') ? '四果' : null,
    status.notices.includes('catalog-rules-migrated') ? '目录收购' : null,
    status.notices.includes('machine-rules-migrated') ? '机台分账' : null,
    status.notices.includes('point-rules-migrated') ? '特殊积分' : null,
    status.notices.includes('luck-rules-migrated') ? 'G-LUCK 特殊奖' : null,
  ].filter((n): n is string => n !== null);
  if (names.length === 0) return '四果规则';
  const last = names.pop()!;
  return `${names.length === 0 ? '' : `${names.join('、')}与`}${last}规则`;
}

/**
 * 机台分账与升级迁移对账摘要（#120）：只转述存档记录。旧节能保留旧版效果、不自动转换；机台余额从 0 开始。
 */
export function machineMigrationText(ctx: Ctx, record: MachineMigration): string {
  const unsaved = ctx.status.fruitMigrationUnsaved;
  const head = unsaved ? `机台分账与升级规则预览（尚未写入存档）` : `已接入机台分账与三级升级`;
  const legacy = record.legacyComponents === 0 ? '' : `；其中旧版节能电路 ${record.legacyComponents} 件保留原效果（每分成本 ×0.9、奖励 ×0.85），可在改装页自愿单向转为新版一级`;
  return `${head}：${record.components} 件增强件按原效果定为一级${legacy}；现金、冻结、库存、订单与已购箱子保持原样，已扣款的待开奖按原快照完成；之后开奖先投币换机台分，机台余额从 0 开始`;
}

/**
 * 特殊符号积分规则迁移摘要（#141 R5B）：只转述存档记录。旧局按当时果篮结果完成、不补发；之后的新局直接加机台积分。
 */
export function pointMigrationText(ctx: Ctx, record: PointRuleMigration): string {
  const unsaved = ctx.status.fruitMigrationUnsaved;
  const head = unsaved
    ? `特殊符号积分规则预览（尚未写入存档）`
    : `特殊符号奖励改为机台积分`;
  const before = record.fromPointSymbols.length === 0 ? '原先按四果篮出果' : `原先积分符号 ${record.fromPointSymbols.map(symbolName).join('、')}`;
  return `${head}：${record.toPointSymbols.map(symbolName).join('、')} 现在把同一奖励价值直接加到机台积分（${before}）；旧局按当时结果完成、不重复发奖，四果单果、机台分账、资产与账本不变`;
}

/**
 * 目录收购迁移对账摘要（#115）：只转述存档记录。未写入时说“预览／将”，写入后说“已”。
 */
export function catalogMigrationText(ctx: Ctx, record: CatalogMigration): string {
  const unsaved = ctx.status.fruitMigrationUnsaved;
  const pool = ctx.config.shop === null ? null : (record.pool === 'compat' ? ctx.config.shop.compatPool : ctx.config.shop.activePool).length;
  const why =
    record.pool === 'compat'
      ? `存档有旧杂物 ${record.legacyJunkItems} 件、需要旧杂物的订单 ${record.legacyJunkOrders} 份，收购池固定含旧杂物`
      : '存档没有旧杂物或旧杂物订单，收购池为目录品种';
  const head = unsaved ? `目录收购规则预览（尚未写入存档）` : `已接入目录与周期收购`;
  return `${head}：${why}${pool === null ? '' : `（${pool} 种）`}；资产、订单、已购箱子与已装增强件保持原样，物品改为按本轮收购清单出售${ctx.config.lowPriceSale === null ? '' : '或物品回收'}`;
}

/**
 * “重试备份”的结果说明（#103；#121 S3）：只按重试后的 GameStatus 事实表述——是否已有迁移前备份、
 * 内存迁移是否已写入（fruitMigrationUnsaved）与当前模式；不从“不是写者”推断原存档未改动。
 * corrupt：重试前是坏槽原文备份失败（corruptHold），按损坏备份去向表述，不说迁移。
 */
export function migrationRetryOutcome(status: GameStatus, corrupt = false): { kind: 'ok' | 'warn' | 'error'; text: string } {
  const why = status.lastError ? `（${playerDiagnostic(status.lastError)}）` : '';
  if (corrupt) {
    const kept = slotBackupText(status);
    switch (status.mode) {
      case 'writer':
        return { kind: 'ok', text: `${kept}；本页已恢复写入` };
      case 'migration-backup-failed':
        return { kind: 'error', text: `损坏槽原文备份仍未成功，两个存档槽未改动${why}` };
      default:
        return { kind: 'error', text: `${kept}；当前：${modeText(status)}${why}` };
    }
  }
  const backup = status.legacyBackups.length > 0 ? '迁移前原档已备份' : '本机未找到迁移前原档备份';
  switch (status.mode) {
    case 'writer':
      // 写者模式不等于已落盘：只有迁移已提交（fruitMigrationUnsaved=false）才说已写入；不猜具体原因。
      return status.fruitMigrationUnsaved
        ? { kind: 'warn', text: `${backup}；${migrationLabel(status)}迁移目前只在本页内存中，尚未写入存档${why}` }
        : { kind: 'ok', text: `迁移前原档已备份，已按${migrationLabel(status)}写入存档` };
    case 'migration-backup-failed':
      return { kind: 'error', text: `迁移前原档备份仍未成功，两个存档槽未改动${why}` };
    case 'migration-paused':
      return { kind: 'error', text: `旧规则存档迁移暂缓，存档未改动${why}` };
    case 'save-failed':
      return status.fruitMigrationUnsaved
        ? { kind: 'error', text: `${backup}；新规则存档写入失败，尚未写入，可在“存档”页重试保存${why}` }
        : { kind: 'error', text: `${backup}；新规则存档已写入，但后续保存（如补发开奖）失败，可在“存档”页重试保存${why}` };
    case 'verify':
      return { kind: 'warn', text: `${backup}；存档写入结果未知，正在核对，完成前不能操作${why}` };
    case 'readonly':
      return { kind: 'warn', text: `${backup}；本页已不持有写入权，请刷新查看最新进度${why}` };
    default:
      return { kind: 'error', text: `${backup}；当前：${modeText(status)}${why}` };
  }
}

/**
 * 迁移前原档备份：刷新后仍按本机现存键列出并可导出。沿用与导入前备份共用的三份轮换，不另设永久保留。
 */
function legacyBackupRows(ctx: Ctx): string {
  const st = ctx.status;
  const hasRecord = ctx.state?.flags.fruitRuleMigration != null;
  if (st.legacyBackups.length === 0) {
    return hasRecord || (st.mode === 'migration-backup-failed' && !corruptHold(st))
      ? '<dt>迁移前原档</dt><dd class="sys-long" data-testid="legacy-backup-none">本机未找到迁移前原档备份（未写入成功，或已被后续备份轮换挤掉）；可导出当前两槽原文。</dd>'
      : '';
  }
  const items = st.legacyBackups
    .map((b) => `<li>${esc(clock(b.at))} <button type="button" class="sysp-inline" data-action="export-legacy-backup" data-arg="${esc(b.key)}" data-testid="export-legacy-${esc(b.key)}">导出迁移前原档</button></li>`)
    .join('');
  return `<dt>迁移前原档</dt><dd class="sys-long" data-testid="legacy-backups"><ul>${items}</ul><small>与导入前备份共用本机最多 ${BACKUP_KEEP_CAP} 份备份，之后的导入或迁移可能挤掉最旧一份；需要长期保留请导出文件。导出文件可在“显示”页导入恢复。</small></dd>`;
}

/** 左卡动作条：命中框按设计 M 框（278／250×87），多于两项时横向滚动，不与正文抢高度。 */
function saveActions(ctx: Ctx): { html: string; count: number } {
  const st = ctx.status;
  const actions: string[] = [];
  const retrySkin = { id: 'C01-L11-recovery-button-retry', rect: [403, 747, 278, 87] as Rect };
  const exportSkin = { id: 'C01-L11-recovery-button-export', rect: [693, 747, 250, 87] as Rect };
  const push = (b: Omit<BtnSpec, 'hit'> & { width: number }): void => {
    actions.push(actionButton(b));
  };
  if (st.mode === 'save-failed') push({ action: 'save-retry', label: '重试保存', width: 278, skin: retrySkin, primary: true, dark: true });
  if (st.mode === 'migration-backup-failed') push({ action: 'migration-backup-retry', label: corruptHold(st) ? '重试备份' : '重试备份并迁移', width: 278, skin: retrySkin, primary: true, dark: true, testid: 'migration-backup-retry' });
  if (st.mode === 'verify') push({ action: 'save-reconcile', label: '核对存档', width: 278, skin: retrySkin, primary: true, dark: true });
  if (st.mode === 'readonly') {
    if (st.readonlyReason !== 'no-web-locks') push({ action: 'takeover', label: '在本页继续经营', width: 278, skin: retrySkin, primary: true, dark: true });
    push({ action: 'refresh', label: '刷新查看', width: 250, skin: exportSkin });
  }
  // 备份失败时内存是未写入的预览：只导出两槽原文，不导出预览档，避免误当成已保存进度。
  if (ctx.state !== null && st.mode !== 'migration-backup-failed') push({ action: 'export-save', label: '导出存档', width: 250, skin: exportSkin });
  const rawOnly = st.mode === 'recovery' || st.mode === 'too-new' || st.mode === 'migration-paused' || st.mode === 'migration-backup-failed';
  if (rawOnly) push({ action: 'export-raw', label: '导出两槽原文', width: 250, skin: exportSkin, testid: 'export-raw', primary: st.mode === 'too-new' || st.mode === 'migration-paused' });
  if (st.corruptBackupKey !== null) push({ action: 'export-corrupt', label: '导出损坏槽原文', width: 250, testid: 'export-corrupt' });
  else if (!rawOnly && st.notices.includes('backup-slot-used')) push({ action: 'export-raw', label: '导出两槽原文', width: 250 });
  const block = st.mode === 'recovery' ? replaceBlock(ctx) : null;
  if (st.mode === 'recovery') {
    const dis = block !== null;
    push({ action: 'import-open', label: '导入存档', width: 250, testid: 'recovery-import', disabled: dis });
    push({ action: 'new-game', label: '确认后新开游戏', width: 250, danger: true, disabled: dis });
  }
  const empty = actions.length === 0 ? `<p class="muted sysp-action-empty" data-testid="save-actions-empty">${st.mode === 'starting' ? '加载完成前暂无可用操作。' : '当前没有可用的存档操作。'}</p>` : '';
  const more = actions.length > 2 ? '<span class="sysp-action-more" aria-hidden="true">›</span>' : '';
  return { html: `<div class="sysp-action-wrap at" style="${at(403, 744, 540, 94)}"><div class="sys-actions sysp-actions${actions.length > 2 ? ' more' : ''}" tabindex="0" aria-label="存档操作；可横向滚动查看全部">${actions.join('')}</div>${more}</div>${empty}`, count: actions.length };
}

function saveCard(ctx: Ctx): string {
  const st = ctx.status;
  const last = st.lastSave ? `${clock(st.lastSave.savedAt)} · 槽 ${st.lastSave.slot} · 保存序号 ${st.lastSave.seq}` : '尚无成功保存';
  const actions = saveActions(ctx);
  const block = st.mode === 'recovery' ? replaceBlock(ctx) : null;
  return `<section class="sysp-card sysp-save" aria-labelledby="save-h">
    <h2 id="save-h" class="sysp-h at" style="${at(415, 452, 300, 58)}">存档状态</h2>
    <p class="sysp-card-status at" style="${at(700, 466, 230, 30)}" data-testid="save-mode">${esc(modeText(st))}</p>
    <div class="sysp-scroll sysp-save-facts at" style="${at(410, 526, 528, 208)}" tabindex="0" aria-label="存档事实；可滚动查看迁移与备份记录">
      <p class="sysp-fact-label">最近成功保存</p>
      <p class="sysp-fact-value num">${esc(last)}</p>
      <p class="sysp-fact-label gap">当前情况</p>
      <p class="sysp-fact-value" data-testid="save-situation">${esc(situation(ctx))}</p>
      <dl class="sys-facts sysp-extra">
        ${st.lastError && st.mode !== 'recovery' ? `<dt>最近错误</dt><dd class="sys-long">${esc(playerDiagnostic(st.lastError))}</dd>` : ''}
        ${st.headWarning ? `<dt>提示</dt><dd class="sys-long">${esc(playerDiagnostic(st.headWarning))}</dd>` : ''}
        ${st.notices.includes('backup-slot-used') ? `<dt>加载</dt><dd data-testid="save-slot-backup">已从备份槽恢复，可能损失最近一次保存；${esc(slotBackupText(st))}</dd>` : ''}
        ${ctx.state?.flags.fruitRuleMigration ? `<dt>规则迁移</dt><dd class="sys-long" data-testid="save-fruit-migration">${esc(fruitMigrationText(ctx, ctx.state.flags.fruitRuleMigration))}</dd>` : ''}
        ${ctx.state?.flags.catalogMigration ? `<dt>收购迁移</dt><dd class="sys-long" data-testid="save-catalog-migration">${esc(catalogMigrationText(ctx, ctx.state.flags.catalogMigration))}</dd>` : ''}
        ${ctx.state?.flags.machineMigration ? `<dt>水果机迁移</dt><dd class="sys-long" data-testid="save-machine-migration">${esc(machineMigrationText(ctx, ctx.state.flags.machineMigration))}</dd>` : ''}
        ${ctx.state?.flags.pointRuleMigration ? `<dt>奖励规则</dt><dd class="sys-long" data-testid="save-point-migration">${esc(pointMigrationText(ctx, ctx.state.flags.pointRuleMigration))}</dd>` : ''}
        ${legacyBackupRows(ctx)}</dl>
      ${st.mode === 'readonly' && st.readonlyReason !== 'no-web-locks' ? '<p class="muted sysp-small">关闭另一页面或点击“在本页继续经营”后可写。</p>' : ''}
      ${st.mode === 'readonly' && st.readonlyReason === 'no-web-locks' ? '<p class="reason sysp-small" data-testid="no-locks-reason">此浏览器不支持页面锁，无法安全判断其他页面是否在写入，因此没有接管入口；可点“刷新查看”读取最新进度。</p>' : ''}
      ${block === null ? '' : `<p class="reason sysp-small" data-testid="recovery-replace-block">${esc(block)}</p>`}
    </div>
    ${actions.html}</section>`;
}

/** 未加载进度：只列两槽诊断，不生成校准卡或报价。 */
function slotsCard(ctx: Ctx): string {
  const st = ctx.status;
  const slots = (st.slots ?? [])
    .map((d) => `<li>槽 ${d.slot}：${d.raw === null ? '空' : d.failure === null ? `有效（序号 ${d.seq ?? '?'}）` : `无法加载（${esc(playerDiagnostic(d.failure))}${d.detail ? `：${esc(playerDiagnostic(d.detail))}` : ''}）`}</li>`)
    .join('');
  return `<section class="sysp-card sysp-cal" aria-labelledby="slots-h" data-testid="slots-card">
    <h2 id="slots-h" class="sysp-h at" style="${at(1010, 452, 280, 58)}">存档槽</h2>
    <p class="sysp-lead at" style="${at(1023, 536, 270, 30)}">两个槽的读取结果</p>
    <div class="sysp-scroll sysp-cal-body at" style="${at(1015, 600, 286, 140)}" tabindex="0" aria-label="存档槽诊断；可滚动查看">
      ${slots === '' ? `<p class="muted">${st.mode === 'starting' ? '正在读取两个存档槽…' : '没有可显示的槽位诊断。'}</p>` : `<ul class="sys-slots sys-long">${slots}</ul>`}
      ${st.corruptBackupKey ? `<p class="sys-long">损坏槽原文已在本地另行备份，可用导出原文保留。</p>` : ''}
      <p class="muted sysp-small">没有已加载的进度，因此不显示机器校准与报价。</p></div></section>`;
}

function calibrationCard(ctx: Ctx, s: GameState): string {
  const sc = ctx.scale;
  const rc = ctx.config.recovery;
  const check = recoveryCheck(s, ctx.config);
  const quote = check.eligible ? check.quote : liquidationQuote(s, ctx.config);
  // #120：机台可退整分币计入资格（不清算）；与 recoveryCheck 同口径。
  const machine = creditBalance(s, ctx.config)?.refundable ?? null;
  const assets = available(s) + quote.total + (machine ?? 0);
  const lines = [
    ...quote.fruits.map((f) => `${fruitName(f.fruitId)} ${f.qty} 个 → ${money(f.amount, sc)} 币`),
    ...quote.remainders.map((r) => `${fruitName(r.fruitId)}尾数 → ${money(r.amount, sc)} 币`),
    ...quote.items.map((it) => {
      const item = s.inventory.items[it.itemId];
      return `${item ? itemName(ctx.config, item.defId) : '未知物品'} → ${money(it.amount, sc)} 币`;
    }),
  ];
  let state: string;
  if (ctx.block !== null) {
    state = `<p class="sysp-cal-head blocked" data-testid="recovery-blocked">当前暂不可用</p><p class="sysp-cal-why">${icon('info')}${esc(ctx.block)}</p>`;
  } else if (check.eligible) {
    state = `<p class="sysp-cal-head ok" data-testid="recovery-eligible">可申请校准：清算后补足到 ${money(rc.target, sc)} 币。</p>`;
  } else {
    let why = rejectText(check.reason);
    if (check.reason === 'E_RECOVERY_COOLDOWN') why = `校准冷却中，还需有效经营 ${duration(s.timers.recoveryCooldownMs)}`;
    if (check.reason === 'E_RECOVERY_NOT_NEEDED') why = `可用资金 + 可回收资产${machine === null ? '' : ' + 机台可退金币'} ${money(assets, sc)} 币，已达 ${money(rc.threshold, sc)} 币，先${machine !== null && machine > 0 ? '退币、' : ''}回收或继续经营`;
    state = `<p class="sysp-cal-head">当前暂不可申请</p><p class="sysp-cal-why" data-testid="recovery-reason">${icon('info')}${esc(why)}</p>`;
  }
  // 会话不可写时仍显示真实资格原因，便于玩家判断异常处理后能否领取。
  const ruleWhy = ctx.block !== null && !check.eligible ? `<p class="sysp-cal-why" data-testid="recovery-reason">${esc(rejectText(check.reason))}</p>` : '';
  const claimable = check.eligible && ctx.block === null;
  const claim = stageButton({
    action: 'recovery-claim',
    label: '申请校准',
    hit: [1014, 747, 282, 87],
    // 可申请态用右卡命中区的专用 enabled 底片（offset 0）；不再把 retry 切片跨位回贴（P1）。
    // 正式同图件 L11-recovery-eligible-button.png 尚未交付，派生底片见 assemble.py 的 private map。
    skin: claimable
      ? { id: 'C01-L11-recovery-button-claim-enabled', rect: [1014, 747, 282, 87] }
      : { id: 'C01-L11-recovery-button-disabled', rect: [1014, 747, 282, 87] },
    disabled: !claimable,
    primary: claimable,
    dark: claimable,
  });
  return `<section class="sysp-card sysp-cal" aria-labelledby="cal-h">
    <h2 id="cal-h" class="sysp-h at" style="${at(1010, 452, 280, 58)}">机器校准</h2>
    <p class="sysp-lead at" style="${at(1023, 536, 270, 30)}">低资金时的恢复途径</p>
    <div class="sysp-scroll sysp-cal-body at" style="${at(1015, 600, 286, 140)}" tabindex="0" aria-label="机器校准条件与报价；可滚动查看">
      ${state}${ruleWhy}
      <dl class="sys-facts">
        <dt>可用资金</dt><dd class="num">${money(available(s), sc)} 币</dd>
        ${machine === null ? '' : `<dt>机台可退</dt><dd class="num" data-testid="recovery-machine">${money(machine, sc)} 币（只计资格）</dd>`}
        <dt>清算物</dt><dd>${lines.length === 0 ? '无' : `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`}</dd>
        <dt>清算毛收入</dt><dd class="num" data-testid="recovery-gross">${money(quote.total, sc)} 币</dd>
        <dt>补助</dt><dd class="num" data-testid="recovery-grant">${check.eligible ? `${money(check.grant, sc)} 币` : '—'}</dd>
        <dt>冷却</dt><dd class="num">${s.timers.recoveryCooldownMs > 0 ? `剩余 ${duration(s.timers.recoveryCooldownMs)}` : '无'}</dd></dl>
      <button type="button" class="sysp-inline" data-action="nav" data-arg="inventory">去库存出售</button>
      <p class="muted sysp-small">条件：无履约中订单、无未入库箱子、不在开奖中、冷却结束，且可用资金 + 可回收资产${ctx.config.upgrades === null ? '' : ' + 机台可退金币'}低于 ${money(rc.threshold, sc)} 币。领取时一次清算上列可售物（已装组件${ctx.config.upgrades === null ? '' : '与机台余额'}不清算），再补足到 ${money(rc.target, sc)} 币（最低一注）。不记欠款；之后 ${seconds(rc.cooldownMs)}有效经营时间内不能再次领取。只有点击并确认后才清算。</p>
    </div>${claim}</section>`;
}

export function recoveryBody(ctx: Ctx): string {
  const s = ctx.state;
  if (s === null) return '';
  const check = recoveryCheck(s, ctx.config);
  if (!check.eligible) return `<p class="reason">${esc(rejectText(check.reason))}</p>`;
  const sc = ctx.scale;
  return `<p>将一次清算全部水果、尾数、仓库材料（含旧杂物）与未装增强件（物品按基础价，不占收购额度），获得 <b class="num">${money(check.quote.total, sc)}</b> 币；再补助 <b class="num">${money(check.grant, sc)}</b> 币。</p>
    <p>完成后可用资金为 <b class="num">${money(check.available + check.quote.total + check.grant, sc)}</b> 币${check.machine > 0 ? `（水果机另有可退 ${money(check.machine, sc)} 币，已计入、不清算）` : ''}，进入 ${seconds(ctx.config.recovery.cooldownMs)}冷却。此操作不可撤销。</p>`;
}

export function renderRecovery(ctx: Ctx): string {
  const side = ctx.state === null ? slotsCard(ctx) : calibrationCard(ctx, ctx.state);
  return frame(
    ctx,
    'recovery',
    '恢复与存档',
    `${warning(ctx)}<div class="sysp-cols">${saveCard(ctx)}${side}</div>
    <p class="sysp-foot at" style="${at(520, 884, 680, 30)}">不会自动清档，也不会自动卖货。</p>`,
  );
}

// ── 设置 ────────────────────────────────────────────

/** 显示开关：原生复选框（role=switch）盖在设计开关位上；皮肤件按 checked 取开／关底片。 */
function stageSwitch(action: 'pref-reduced' | 'pref-contrast', id: string, label: string, desc: string, on: boolean, row: 1 | 2, longId?: string): string {
  const top = row === 1 ? 358 : 465;
  const skin = action === 'pref-reduced' ? (on ? 'C01-L11-toggle-reduced-on' : 'C01-L11-toggle-reduced') : on ? 'C01-L11-toggle-contrast-on' : 'C01-L11-toggle-contrast';
  const describedBy = longId === undefined ? `${id}-desc` : `${id}-desc ${longId}`;
  return `<label class="sysp-pref at" data-testid="${id}" style="${at(420, top, 850, 108)}">
    <b id="${id}-label" class="sysp-pref-label">${esc(label)}</b>
    <small id="${id}-desc" class="sysp-pref-desc">${esc(desc)}</small>
    <input type="checkbox" role="switch" class="sys-switch-input" data-action="${action}" aria-labelledby="${id}-label" aria-describedby="${describedBy}"${on ? ' checked' : ''}>
    ${pageArt(skin, 'sysp-switch-face')}
    <span class="sysp-switch-fallback" aria-hidden="true"><span class="sysp-switch-knob"></span><span class="sysp-switch-word">${on ? '开' : '关'}</span></span>
    <span class="sys-switch-state" aria-hidden="true">${on ? '开' : '关'}</span></label>`;
}

/** 子项带 data-key：错误提示出现／消失时操作行保持同一元素，确认层取消后可回到“校验并导入”。 */
function importPanel(ctx: Ctx): string {
  const { error, reading } = ctx.ui.importPanel;
  return `<div class="sysp-panel sysp-import at" id="import-panel" data-testid="import-panel" role="group" aria-labelledby="import-h" style="${at(377, 250, 950, 318)}">
    <h2 id="import-h" tabindex="-1">导入存档</h2>
    <p class="sysp-small" data-key="imp-hint">先选择导出的存档文件或粘贴存档文本；只以文本框中的内容为候选，校验通过后才显示替换确认，校验失败不改动当前进度。</p>
    <label class="sysp-field" for="import-file" data-key="imp-file-label">选择存档文件（读取后填入下方文本框）</label>
    <input type="file" id="import-file" accept=".json,application/json,text/plain" data-action="import-file" data-key="imp-file">
    <label class="sysp-field" for="import-text" data-key="imp-text-label">存档文本</label>
    <textarea id="import-text" rows="2" data-keep data-key="imp-text" placeholder="粘贴导出的存档文本"></textarea>
    ${reading ? '<p class="sysp-small" role="status" data-key="imp-reading" data-testid="import-reading">正在读取文件…</p>' : ''}
    ${error === null ? '' : `<p class="reason sys-long" role="alert" data-key="imp-error" data-testid="import-error">${error.startsWith('读取文件失败') ? '' : '校验未通过，当前进度未改动：'}${esc(playerDiagnostic(error))}</p>`}
    <div class="sysp-panel-actions" data-key="imp-actions"><button type="button" class="sysp-ink primary" data-action="import-save" data-testid="import-check"${reading ? ' disabled' : ''}>校验并导入</button>
    <button type="button" class="sysp-ink" data-action="import-close">收起</button></div></div>`;
}

/** 声音设置：设计原图没有整区；作为显示区内的次级面板打开，收起后恢复原设计。只存偏好，不触发播放。 */
function audioPanel(ctx: Ctx): string {
  const p = ctx.prefs;
  const current = musicTrack(p.music);
  return `<section class="sysp-panel sysp-audio at" id="sys-audio-panel" aria-labelledby="audio-h" style="${at(377, 250, 950, 318)}"${ctx.ui.audioPanel ? '' : ' hidden'}>
    <h2 id="audio-h" tabindex="-1">声音设置</h2>
    <p class="sysp-small">此处只保存声音偏好，不会开始播放。是否提供音乐或配音，以序章内的声音说明为准；游戏右下角 ♪ 可展开切换背景音乐。</p>
    <p class="sysp-small" data-testid="audio-deferred">本轮暂缓接入新的声音内容：这里保留偏好读写与现有说明，不新增配音，也不改变序章的声音结论。</p>
    <p class="sysp-small" data-testid="settings-music-current">背景音乐：<b>${current === null ? '已关闭' : `${esc(current.title)} · ${esc(current.author)} · CC0 1.0`}</b>（四首候选均 CC0；完整署名见经营手册）</p>
    <label class="sysp-audio-row" data-testid="pref-muted">
      <span class="sysp-audio-text"><b id="pref-muted-label">静音</b><small id="pref-muted-desc">字幕与无声玩法始终可用；提供声音时，在序章内打开声音设置开启声音。</small></span>
      <input type="checkbox" role="switch" class="sys-switch-input sysp-audio-input" data-action="pref-muted" aria-labelledby="pref-muted-label" aria-describedby="pref-muted-desc"${p.muted ? ' checked' : ''}>
      <span class="sysp-audio-track" aria-hidden="true"><span class="sysp-audio-knob"></span><span class="sys-switch-state">${p.muted ? '开' : '关'}</span></span>
    </label>
    <label class="sysp-audio-vol" for="pref-volume">音量 <b class="num">${p.volume}</b></label>
    <input id="pref-volume" type="range" min="0" max="100" step="1" value="${p.volume}" data-action="pref-volume" data-testid="pref-volume">
    <div class="sysp-panel-actions"><button type="button" class="sysp-ink" data-action="audio-close" data-testid="audio-close">收起</button></div>
  </section>`;
}

export function renderSettings(ctx: Ctx): string {
  const p = ctx.prefs;
  const st = ctx.status;
  const block = replaceBlock(ctx);
  const open = ctx.ui.importPanel.open && block === null;
  const audio = ctx.ui.audioPanel;
  const panel = open || audio;
  const exportBtn =
    ctx.state !== null && st.mode !== 'migration-backup-failed'
      ? stageButton({ action: 'export-save', label: '导出存档', hit: [589, 733, 236, 59], skin: { id: 'C01-L11-button-export', rect: [580, 724, 254, 80] }, dark: true })
      : st.mode === 'migration-backup-failed' || st.mode === 'recovery' || st.mode === 'too-new' || st.mode === 'migration-paused'
        ? stageButton({ action: 'export-raw', label: '导出两槽原文', hit: [589, 733, 236, 59], skin: { id: 'C01-L11-button-export', rect: [580, 724, 254, 80] }, dark: true })
        : stageButton({ action: 'export-save', label: '导出存档', hit: [589, 733, 236, 59], skin: { id: 'C01-L11-button-export', rect: [580, 724, 254, 80] }, disabled: true, dark: true });
  const importBtn = stageButton({
    action: 'import-open',
    label: '导入存档',
    hit: [863, 733, 241, 59],
    skin: { id: 'C01-L11-button-import', rect: [854, 724, 260, 80] },
    dark: true,
    testid: 'import-open',
    disabled: block !== null,
    expanded: { value: open, controls: 'import-panel' },
  });
  const lead = st.mode === 'writer' ? '进度会自动保存。' : `当前：${modeText(st)}。`;
  return frame(
    ctx,
    'settings',
    '设置',
    `<section class="sysp-card sysp-display" aria-labelledby="disp-h" data-testid="settings-display">
      <h2 id="disp-h" class="sysp-h at" style="${at(428, 288, 400, 58)}">显示与阅读</h2>
      <div class="sysp-links at" style="${at(890, 288, 440, 44)}"${panel ? ' hidden' : ''}>
        <button type="button" class="sysp-link" data-action="audio-open" data-testid="audio-open" aria-expanded="${audio}" aria-controls="sys-audio-panel">声音设置</button>
        <button type="button" class="sysp-link" data-action="guide-replay" data-testid="guide-replay" aria-describedby="guide-note">重看新手引导</button>
      </div>
      <span class="sr-only" id="guide-note">回到店里重新显示引导；引导只读当前进度、不替你操作，所以只显示当前存档还没走到的步骤（已开过局的存档只看到最后一步；历史水果机存档没有开台准备引导）。新开档会自动从第 1 步开始。</span>
      <div class="sysp-prefs"${panel ? ' hidden' : ''}>
        ${stageSwitch('pref-reduced', 'pref-reduced', '减少动态', '仅调整显示，不改变游戏计时', p.reducedMotion, 1, 'pref-reduced-long')}
        <span class="sr-only" id="pref-reduced-long">关闭跑灯、弹出与位移动画，直接显示结果；仅调整显示，不改变结算、搜箱等待或订单计时。默认跟随系统设置。</span>
        ${stageSwitch('pref-contrast', 'pref-contrast', '高对比文字', '仅调整显示，不改变游戏计时', p.highContrast, 2)}
      </div>
      ${audioPanel(ctx)}
      ${open ? importPanel(ctx) : ''}
    </section>
    <section class="sysp-card sysp-data" aria-labelledby="data-h">
      <h2 id="data-h" class="sysp-h at" style="${at(428, 606, 360, 58)}">存档管理</h2>
      <p class="sysp-lead at" style="${at(434, 682, 560, 48)}" data-testid="settings-save-lead">${esc(lead)}</p>
      ${block === null ? '' : `<p class="reason sysp-reason at" style="${at(1005, 680, 320, 50)}" data-testid="replace-block">${esc(block)}</p>`}
      ${exportBtn}${importBtn}
      ${stageButton({ action: 'new-game', label: '开始新游戏', hit: [683, 832, 320, 57], skin: { id: 'C01-L11-button-danger', rect: [673, 822, 342, 78] }, danger: true, disabled: block !== null, describedby: 'new-game-note' })}
      <p class="sysp-hint at" style="${at(620, 897, 600, 24)}">将替换当前进度，请先备份</p>
      <span class="sr-only" id="new-game-note">需确认两次；覆盖前会尝试把当前存档备份到本地存储，失败时立即下载备份文件。</span>
    </section>`,
  );
}

/** 导入候选摘要：只读已通过校验的候选状态，不触碰当前存档。 */
export function importSummary(ctx: Ctx, s: GameState): string {
  const fruits = Object.values(s.inventory.fruits).reduce((a, b) => a + b, 0);
  const items = Object.keys(s.inventory.items).length;
  return `<p>校验已通过。候选存档：可用资金 <b class="num">${money(available(s), ctx.scale)}</b> 币 · 整果 <b class="num">${fruits}</b> 枚 · 物品 <b class="num">${items}</b> 件 · 履约中订单 <b class="num">${s.orders.active.length}</b> 张。</p>
    <p>导入会替换当前进度；替换前会尝试把当前存档备份到本地存储，失败时立即下载备份文件。取消不会改动任何存档。</p>`;
}

/** 新开两次确认的正文；未加载进度（两槽损坏）时说明不会自动清理原文。 */
export function newGameBody(ctx: Ctx, step: 1 | 2): string {
  if (step === 2) return '<p>确认后立即以新存档开始。此前不会写入任何内容。</p>';
  if (ctx.state === null)
    return '<p>两个存档槽都无法加载。新开会写入一个新存档；写入前会尝试备份两槽原文。建议先“导出两槽原文”留底。</p>';
  return '<p>新游戏会覆盖当前进度（资金、库存、订单、组件）。覆盖前会自动备份当前存档，但本页不提供撤销。</p>';
}

// ── 经营手册 ────────────────────────────────────────

const HELP_TOPICS: ReadonlyArray<{ id: HelpTopic; label: string }> = [
  { id: 'machine', label: '机台与水果' },
  { id: 'orders', label: '订单' },
  { id: 'boxes', label: '搜箱与改装' },
  { id: 'keys', label: '快捷键' },
];

export const isHelpTopic = (v: string): v is HelpTopic => HELP_TOPICS.some((t) => t.id === v);

const HELP_TITLES: Record<HelpTopic, string> = {
  machine: '从机台到水果',
  orders: '订单与履约',
  boxes: '搜箱与改装',
  keys: '快捷键',
};

/** 设计三步骤＋注记的短句（步骤块只能放两行）；完整规则在下方细则里滚动阅读。 */
const HELP_STEPS: Record<HelpTopic, { steps: ReadonlyArray<{ title: string; text: string }>; note: string }> = {
  machine: {
    steps: [
      { title: '选择图案并押分', text: '押中对应图案，才会计算奖励。' },
      { title: '结算水果', text: '查看上局水果收获与得分。' },
      { title: '查看库存', text: '整果可以出售或用于完成订单。' },
    ],
    note: '倍率不是命中概率，24 格不代表等概率。',
  },
  orders: {
    steps: [
      { title: '接单与赔偿', text: '订单只来自已入群客户，在群聊接单或拒绝；接单冻结赔偿，拒绝免罚。' },
      { title: '一次交齐', text: '交货获得报酬（已含货款）并解冻。' },
      { title: '留意履约时限', text: '超时或主动取消会罚没赔偿。' },
    ],
    note: '离线、搜箱与逐件揭晓时，履约计时暂停。',
  },
  boxes: {
    steps: [
      { title: '购买与揭晓', text: '同时搜一个箱子；购买时即定内容。' },
      { title: '整箱入库', text: '逐件揭晓；整箱揭晓后自动入库。' },
      { title: '安装组件', text: '增强件有 3 个槽，同名只装一件。' },
    ],
    note: '离线与搜箱时，收购清单暂停换轮。',
  },
  keys: {
    steps: [
      { title: 'Alt + 1 … 6', text: '水果机／手机／库存／商店／搜箱／改装。' },
      { title: 'Tab 与 Enter', text: '遍历控件；Enter 或空格激活当前项。' },
      { title: 'Esc 与 Alt + 0', text: '关闭当前层；Alt + 0 回主画面。' },
    ],
    note: '关闭确认层不取消已提交操作；? 打开帮助。',
  },
};

function stepBlock(row: 1 | 2 | 3, no: string, title: string, text: string): string {
  const y = row === 1 ? 11 : row === 2 ? 128 : 247;
  return `<li class="sys-step sysp-step at" style="${at(4, y, 676, row === 2 ? 108 : 107)}">
    ${pageArt(`C01-L11-help-step-0${row}`, 'sysp-step-face')}
    <span class="sysp-step-no num" aria-hidden="true">${no}</span>
    <b class="sysp-step-title">${esc(title)}</b>
    <p class="sysp-step-text">${esc(text)}</p></li>`;
}

function helpDetails(ctx: Ctx, topic: HelpTopic): string {
  const c = ctx.config;
  const sc = ctx.scale;
  switch (topic) {
    case 'machine': {
      const rate = ctx.state === null ? null : currentModifiers(ctx.state, c).creditRate;
      const perBet = rate === null ? money(c.machine.bet.coinMinor, sc) : exactMoney(rate, sc);
      const perScore = money(c.machine.scoreToFruit.scoreValueMinor, sc);
      const map = c.machine.symbols
        .map((s) => {
          const line = ctx.state === null ? '' : referenceTierLine(symbolTiers(c, ctx.state, s.id));
          const extra = !symbolIsPoint(c, s.id) && s.fruits.length > 1 ? `（${esc(fruitList(s.fruits))}等分）` : '';
          return `<li>${esc(symbolName(s.id))} → ${esc(symbolRewardName(c, s.id))}${extra}${line === '' ? '' : `（每押 1 分 ${esc(line)}）`}</li>`;
        })
        .join('');
      return `<h3>图案 → 奖励（当前配置）</h3><ul class="sys-map">${map}</ul>
        <h3>押分与结算细则</h3>
        <p>为 ${c.machine.symbols.length} 个图案押分（每项 0 或 ${c.machine.bet.min}—${c.machine.bet.max} 注），${c.upgrades === null ? '启动后先扣款' : '先投币换机台分（每分成本随已装组件变化），启动时只扣整数分'}，灯停在哪一格由系统决定；押中对应图案才会计算奖励。</p>
        <p>每押 1 分花 ${perBet} 币（当前每分成本），每 1 得分值 ${perScore} 币奖励价值，奖励价值 ÷ 果价 = 个数，不足一个记尾数。上面一览不计组件和旧尾数。四种水果按这个换算入库。特殊符号（${esc(c.machine.pointSymbols.map(symbolName).join('、') || '无')}）不再出水果，按同一价值直接加到机台积分，可继续押分或退币；上局水果与上局得分分开显示，不互相折算。</p>
        <p>整果可以出售或用于完成订单。不足一个的价值按同种水果留作尾数，之后同种水果的奖励会与它累计，凑够即成整果；不同水果的尾数不混算。尾数不能直接交订单，也可以单独结算成币。</p>
        <h3>规则来源</h3><p class="muted">玩法依据项目已确认需求与 S1 公开资料；概率、经济参数、箱子与组件为项目设定，随包配置${c.isSample ? '（样例）' : ''}。未核实的原厂参数保持未知。</p>`;
    }
    case 'orders':
      return `<h3>履约细则</h3>
        <p>没有群客户就没有新订单。客户入群后按经营补单节奏发来请求；只在群聊接单或拒绝，订单页查看已接订单、交付或取消。拒绝免罚；接单冻结赔偿，一次交齐获得报酬（已含货款）并解冻；超时或主动取消罚没冻结赔偿。剩余 ${ORDER_WARNING_MS / 1000} 秒提醒一次。</p>
        <p>离线、搜箱与逐件揭晓时履约计时暂停；开奖不推进经营轮次。</p>
        <h3>低资金</h3><p>资金不足时先到库存出售，或按杂货铺本轮收购清单出售物品${c.lowPriceSale === null ? '' : '、按基础价 60% 物品回收'}；可用资金 + 可回收资产低于 ${money(c.recovery.threshold, sc)} 币、且没有履约中订单与未入库箱子时，可在“存档”页申请机器校准，补足到 ${money(c.recovery.target, sc)} 币。不会自动卖货或自动补钱。</p>`;
    case 'boxes':
      return `<h3>搜箱与收购</h3>
        <p>同时只能搜一个箱子；购买时即定内容，先显示件数与占格，再逐件揭晓，整箱揭晓后自动入库。每件物品占格固定，大件会让箱子按需加高。</p>
        <p>材料、旧杂物与未安装增强件有两种卖法：杂货铺“杂货收购”按本轮清单出售，单价 = 基础价 × 本轮系数，每种收满额度即止；${c.shop === null ? '' : `清单每 ${c.shop.refreshMs / 60000} 分钟正常经营时间换一轮，离线与搜箱时暂停。`}${c.lowPriceSale === null ? '' : '“物品回收”随时按基础价 60% 成交，不看清单、不占额度，也不受回收分拣器加成。'}已安装的增强件先卸下，箱内物品整箱入库后才能卖。</p>
        <p>增强件有 ${c.components.slots.length} 个槽，同名只装一件，替换的旧件回仓库。</p>
        <h3>修理铺收入</h3><p>每个本地自然日首次进入，修理铺收入 +${DAILY_INCOME_COINS} 币；新档创建当天不发，不补过去日。新档仓库有一件绿色回收分拣器，可免费安装完成首次升级；出售后不补发，旧档不补教程件。</p>`;
    case 'keys':
      return `<h3>完整快捷键</h3><table class="keys"><tbody>
        <tr><th scope="row"><kbd>Alt</kbd>+<kbd>1</kbd>…<kbd>6</kbd></th><td>水果机／手机（街坊预定）／库存／箱子商店／搜箱／改装</td></tr>
        <tr><th scope="row"><kbd>Alt</kbd>+<kbd>0</kbd></th><td>回到主画面（场景）</td></tr>
        <tr><th scope="row"><kbd>Tab</kbd>／<kbd>Shift</kbd>+<kbd>Tab</kbd></th><td>顺序遍历控件；抽屉与确认层内循环</td></tr>
        <tr><th scope="row"><kbd>↑</kbd>／<kbd>↓</kbd></th><td>手册目录内切换章节</td></tr>
        <tr><th scope="row"><kbd>Enter</kbd>／<kbd>空格</kbd></th><td>激活当前按钮或开关（不绑定全局下注）</td></tr>
        <tr><th scope="row"><kbd>Esc</kbd></th><td>关闭抽屉回到场景；关闭确认层并回到原按钮；不取消已提交操作</td></tr>
        <tr><th scope="row"><kbd>?</kbd></th><td>打开经营手册</td></tr></tbody></table>`;
  }
}

/** 制作名单：曲目署名（CC0）不依赖音频是否打包，公开构建也能看到来源与许可。 */
function musicCredits(ctx: Ctx): string {
  const current = musicTrack(ctx.prefs.music);
  const list = MUSIC_TRACKS.map(
    (t) => `<li><b>${esc(t.title)}</b> · ${esc(t.style)} · ${esc(t.author)} · CC0 1.0</li>`,
  ).join('');
  return `<h3>背景音乐与制作名单</h3>
    <p data-testid="help-music-current">当前：${current === null ? '已关闭背景音乐' : `${esc(current.title)} · ${esc(current.author)} · CC0 1.0`}。</p>
    <ul class="music-credit-list" data-testid="help-music-credits">${list}</ul>
    <p class="muted">四首候选均以 CC0 1.0 提供，可商用与修改；完整来源记录见源码 docs/audio/game-music-credits.md。公开构建不含音频文件时，音乐控件隐藏并安静回退；机台音效仍由 Web Audio 合成。</p>`;
}

export function renderHelp(ctx: Ctx): string {
  const topic = ctx.ui.helpTopic;
  const d = HELP_STEPS[topic];
  const sel = HELP_TOPICS.findIndex((t) => t.id === topic);
  const selPlate = pageArt('C01-L11-help-directory-selected', 'sysp-toc-selected at')
    .replace('class="', `style="${at(370, 302 + Math.max(0, sel) * 83, 217, 72)}" class="`);
  const toc = HELP_TOPICS.map(
    (t, i) =>
      `<button type="button" role="tab" class="sysp-toc-item at" id="help-tab-${t.id}" data-key="help-tab-${t.id}" data-action="help-topic" data-arg="${t.id}" aria-selected="${t.id === topic}" aria-controls="help-panel" tabindex="${t.id === topic ? 0 : -1}" style="${at(377, 308 + i * 83, 207, 61)}">${esc(t.label)}</button>`,
  ).join('');
  const steps = d.steps
    .map((s, i) => {
      // 组件槽数来自当前配置，短句与细则同源，不写死设计样例数字。
      const text = topic === 'boxes' && i === 2 ? `增强件有 ${ctx.config.components.slots.length} 个槽，同名只装一件。` : s.text;
      return stepBlock((i + 1) as 1 | 2 | 3, String(i + 1).padStart(2, '0'), s.title, text);
    })
    .join('');
  return frame(
    ctx,
    'help',
    '经营手册',
    `<div class="sys-help">
      <div class="sys-toc" role="tablist" aria-orientation="vertical" aria-label="手册目录">
        ${selPlate}
        ${toc}
      </div>
      <h2 class="sysp-help-title at" style="${at(638, 292, 640, 58)}">${esc(HELP_TITLES[topic])}</h2>
      <span class="sysp-help-hint at" style="${at(1070, 312, 234, 20)}">细则可在纸内滚动 ↓</span>
      <section class="sys-help-body at" role="tabpanel" id="help-panel" aria-labelledby="help-tab-${topic}" tabindex="0" data-testid="help-panel" data-topic="${topic}" style="${at(624, 368, 690, 450)}">
        <div class="sysp-help-flow">
          <ol class="sysp-steps">${steps}</ol>
          <p class="sys-note sysp-note at" style="${at(4, 368, 676, 82)}">
            ${pageArt('C01-L11-help-note', 'sysp-note-face')}<span>${esc(d.note)}</span></p>
          <div class="sysp-help-details">${helpDetails(ctx, topic)}${musicCredits(ctx)}</div>
        </div>
      </section>
      <div class="sys-help-foot at" style="${at(866, 827, 440, 70)}">
        <div class="sys-help-replay" role="group" aria-label="重看开场">
          <button type="button" class="sys-help-cta" data-action="prologue-experience" data-testid="prologue-experience" aria-describedby="help-replay-note"><span>体验新版开场</span></button>
          <button type="button" class="sys-help-cta" data-action="prologue-replay" data-testid="prologue-replay" aria-describedby="help-replay-note"><span>重看序章</span></button>
        </div>
      </div>
      <p class="sr-only" id="help-replay-note">在当前进度体验开场，不清档、不发奖、不扣款；已完成开台准备按真实结果衔接。重看不改存档，也不发奖。</p>
    </div>`,
  );
}

/** 没有可用进度时的会话页（损坏／版本过新／加载中／核对中），显示在场景上；完整操作在“存档”页。 */
export function renderSessionPage(ctx: Ctx): string {
  const st = ctx.status;
  if (st.mode === 'starting') return '<div class="session-page"><h1 tabindex="-1">正在加载进度…</h1></div>';
  const slots = (st.slots ?? [])
    .map((d) => `<li>槽 ${d.slot}：${d.raw === null ? '空' : d.failure === null ? `有效（序号 ${d.seq ?? '?'}）` : `无法加载（${esc(playerDiagnostic(d.failure))}${d.detail ? `：${esc(playerDiagnostic(d.detail))}` : ''}）`}</li>`)
    .join('');
  if (st.mode === 'recovery') {
    const block = replaceBlock(ctx);
    return `<div class="session-page" role="alert" data-testid="session-recovery"><h1 tabindex="-1">无法读取当前进度，未覆盖原记录</h1>
      <ul>${slots}</ul>${st.corruptBackupKey ? `<p>损坏槽原文已在本地另行备份，可用导出原文保留。</p>` : ''}
      <div class="card-actions"><button type="button" class="primary" data-action="export-raw">导出两槽原文</button>
      <button type="button" data-action="import-open"${block === null ? '' : ' disabled'}>导入存档</button>
      <button type="button" class="danger" data-action="new-game"${block === null ? '' : ' disabled'}>确认后新开游戏</button></div>
      ${block === null ? '' : `<p class="reason">${esc(block)}</p>`}
      <p class="muted">不会自动清档。新开前请先导出原文，并联系测试负责人。</p></div>`;
  }
  if (st.mode === 'too-new') {
    return `<div class="session-page" role="alert" data-testid="session-too-new"><h1 tabindex="-1">存档版本高于当前游戏，未加载</h1><ul>${slots}</ul>
      <p>为避免覆盖新版存档，本页不会写入。请使用更新的游戏版本打开。</p>
      <div class="card-actions"><button type="button" data-action="export-raw">导出两槽原文</button></div></div>`;
  }
  if (st.mode === 'migration-paused') {
    return `<div class="session-page" role="alert" data-testid="session-migration-paused"><h1 tabindex="-1">旧规则存档迁移暂缓，未加载、未改动</h1><ul>${slots}</ul>
      <p>存档中有已入群客户的已知偏好是不再产出的水果；为不中断其后续预定，续接方案确定前本版本不迁移这份存档，也不改其偏好。</p>
      <p>本页不写入、不导入、不新开，也不会改用另一个较旧的槽位。请导出两槽原文保存，并联系测试负责人。</p>
      <div class="card-actions"><button type="button" class="primary" data-action="export-raw" data-testid="paused-export-raw">导出两槽原文</button></div></div>`;
  }
  if (st.mode === 'verify') {
    return `<div class="session-page" role="alert"><h1 tabindex="-1">正在核对进度…</h1><p>${esc(playerDiagnostic(st.lastError ?? ''))}</p>
      <button type="button" class="primary" data-action="save-reconcile">核对存档</button></div>`;
  }
  return `<div class="session-page"><h1 tabindex="-1">进度未加载</h1><p>${esc(playerDiagnostic(st.lastError ?? ''))}</p></div>`;
}

