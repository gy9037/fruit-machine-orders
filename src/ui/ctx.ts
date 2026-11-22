// 视图共用上下文：只读快照 + 由领域纯函数得到的可用性。按钮可用与否、报价与禁用原因
// 一律来自对当前状态的 apply 试算（不提交、不持久化），UI 不复写任何规则。

import { apply } from '../domain';
import type { ApplyResult, Command, DomainEvent, GameConfig, GameState, ItemId } from '../domain';
import type { CommandBody, GameStatus } from '../app/game';
import type { UiPrefs } from '../app/prefs';
import { ratioText, rejectText, symbolName } from './format';

/** UI-01：仓库不再是导航中转页；场景仓库门直达 inventory。 */
export type PageId = 'scene' | 'machine' | 'orders' | 'inventory' | 'shop' | 'search' | 'workshop' | 'visit' | 'recovery' | 'settings' | 'help';

/** 主画面（场景）是首页；水果机操作是场景里的近景抽屉。库存不是水果机视图，不参与开奖完成判定。 */
export const HOME_PAGE: PageId = 'scene';
export const isMachineView = (page: PageId): boolean => page === 'scene' || page === 'machine';

/** 杂货铺是店外独立页；home 为老板，boxes 为淘货，buyback 为本轮周期收购清单（#115），lowprice 为低价兜售（#117，物品回收渠道）。 */
export type ShopView = 'home' | 'boxes' | 'buyback' | 'lowprice';
/** 搜箱页的会话级返回目标：从杂货铺进入才显示“返回杂货铺”，其余入口只回场景。 */
export type SearchReturn = 'scene' | 'shop';

export const NAV_PAGES: ReadonlyArray<{ id: PageId; label: string; icon: string }> = [
  { id: 'machine', label: '水果机', icon: 'coin' },
  { id: 'orders', label: '手机', icon: 'order' },
  { id: 'inventory', label: '库存', icon: 'inventory' },
  { id: 'shop', label: '杂货铺', icon: 'plus' },
  { id: 'search', label: '搜箱', icon: 'info' },
  { id: 'workshop', label: '改装', icon: 'wrench' },
];

export const PAGE_TITLES: Record<PageId, string> = {
  scene: '荣记修理铺',
  machine: '水果机',
  orders: '街坊手机',
  inventory: '库存',
  shop: '杂货铺',
  search: '搜箱',
  workshop: '改装',
  visit: '接待来访',
  recovery: '恢复与存档',
  settings: '设置',
  help: '帮助',
};

export interface Dialog {
  id: string;
  title: string;
  /** 每次渲染重新计算（数量选择等随状态刷新）。 */
  body: () => string;
  confirmLabel: string | null;
  /** 返回禁用原因时确认按钮不可用。 */
  blocked?: () => string | null;
  onConfirm?: () => void;
  /** 仅显式接入的原地动作：最终重绘后依次选择可见、可用目标；取消沿原返回逻辑。 */
  focusAfterConfirm?: readonly string[];
  danger?: boolean;
  cancelLabel?: string;
  /**
   * 动作执行中：只改呈现（两端按钮禁用、aria-busy、状态行），不新增命令，也不改确认/取消语义。
   * 执行中的重复点击在 App 内还有一次同步闸门，避免同一次确认被提交两次。
   */
  pending?: boolean;
}

export interface Toast {
  id: number;
  kind: 'info' | 'warn' | 'error' | 'ok';
  text: string;
  /** A live deadline warning must not wait behind ordinary result messages. */
  urgent?: boolean;
  /** Deadline guidance is valid only for this live order in this session. */
  deadline?: { sessionId: string; orderId: string };
}

export interface SpinAnim {
  spinId: string;
  /** 当前亮起的格位序号（跑灯路径上的位置）。 */
  cell: number;
  phase: 'run' | 'land' | 'static' | 'train';
  /** 火车已经点亮的路线格，按走过的顺序。 */
  trainLit?: readonly number[];
  trainLabel?: string;
}

export interface CompletedBox {
  boxId: string;
  boxTypeId: string;
  itemIds: ItemId[];
  /** 完成时的箱内行数；取自完成前的 BoxSession，仅用于在格盘原位展示结果。 */
  layout?: { w: number; h: number };
  /** 完成时每件占格；缺快照的旧完成态不重建原格位。 */
  cells?: Array<{ x: number; y: number; w: number; h: number }>;
}

export type PhoneTab = 'chat' | 'orders' | 'customers' | 'prices';

/** UI-05：系统资料夹三页（侧签：显示／存档／帮助）。 */
export const SYSTEM_PAGES: ReadonlyArray<{ id: PageId; tab: string }> = [
  { id: 'settings', tab: '显示' },
  { id: 'recovery', tab: '存档' },
  { id: 'help', tab: '帮助' },
];
export const isSystemPage = (page: PageId): boolean => page === 'settings' || page === 'recovery' || page === 'help';

/** 经营手册目录；只属本页阅读位置，不写存档。 */
export type HelpTopic = 'machine' | 'orders' | 'boxes' | 'keys';

/** 改装夹板三栏（#139 L06）：待装零件／开台准备／教程；只属本页 UI 选择，不写存档。 */
export type WorkshopTab = 'parts' | 'repair' | 'tutorial';

/** 导入面板：只在本页有效；error 为导入前只读校验的失败原因（失败时不打开确认层、不触碰存储）。 */
export interface ImportPanel {
  open: boolean;
  error: string | null;
  /** 正在异步读取所选文件；期间不能提交校验。 */
  reading: boolean;
}

/**
 * 最近一次赠尝的真实结果（#139/#141 R25）。只在本会话的赠尝结果页使用，不写存档。
 * before/after 是赠出前后同一品种的整果库存，joined/converted 读领域真实结果；
 * 结果页只展示这次已经发生的一次动作，不提供再次提交。
 */
export interface GiftResult {
  visitId: string;
  customerId: string;
  fruitId: string;
  before: number;
  after: number;
  joined: boolean;
  converted: boolean;
}

/**
 * 最近一次推荐购买的真实结果（#139/#141 R26）。只在本会话的推荐购买结果页使用，不写存档。
 * before/after 是成交前后同一品种的整果库存；bought/priceMinor 读领域真实结果；
 * joinSkipped 只记录成交但因社群已满跳过入群，join 与否仍以 customer.joined 为准。
 * 结果页只展示这次已经发生的一次动作，不提供再次提交。
 */
export interface PurchaseResult {
  visitId: string;
  customerId: string;
  fruitId: string;
  before: number;
  after: number;
  bought: boolean;
  priceMinor: number;
  joined: boolean;
  joinSkipped: 'capacity' | null;
}

export interface UiState {
  page: PageId;
  orderTab: 'offered' | 'active' | 'history';
  /** 手机社群四页签；默认“预定”兼容原有订单入口。 */
  phoneTab: PhoneTab;
  taskTab?: import('./views/tasks').TaskTab;
  /** 玩家点「×」或小标签后，本会话是否展开。未设置时看存档里的 introDismissed。点「去机台」不写也不清这里。 */
  growthOpen?: boolean;
  /**
   * 右上角气泡里点「去机台」自动收起的那一条提示，形如「阶段:下一步」。
   * 只在下一步还是这一条时收起；换成别的（例如首位街坊入群）就回到 growthOpen 或存档的开合。
   * 玩家点「×」或小标签时清掉。不写存档。
   */
  growthCollapsedStep?: string;
  /** 推广活动是否展开。只有从成长页跳进来时先打开；玩家收起后保持收起。 */
  campaignDetailsOpen?: boolean;
  /** 已永久完成的阶段，玩家点开后才展开条件。 */
  growthStageOpen?: string;
  /**
   * R4 完成提示的回看卡是否打开。只属本会话，不写存档。
   * 点击接线在 app.ts；未接线时由卡片旁的勾选框自己记住。
   */
  growthStageReview?: boolean;
  phoneStockExpanded: boolean;
  visitView: 'home' | 'gift' | 'recommend';
  selectedGift: string | null;
  /** 最近一次赠尝结果；有值时赠尝子页显示结果而不是空接待页。 */
  giftResult: GiftResult | null;
  /** 推荐购买页当前选中的水果（不写存档）；默认优先已发现偏好果，未知偏好由玩家自选。 */
  selectedPurchase: string | null;
  /** 最近一次推荐购买结果；有值时推荐购买子页显示结果而不是选择页。 */
  purchaseResult: PurchaseResult | null;
  invTab: 'fruits' | 'materials' | 'components';
  invSelected?: string;
  /** 本会话最近一次库存成交（只影响库存详情状态行，不写存档）。 */
  invSold: { fruitId: string; qty: number; amount: number } | null;
  /** 场景表现输入：阿荣坐姿／水果机姿态。只在本页有效，不写存档。 */
  rongPose: 'reception' | 'machine';
  /** 来客层开发预览；只在客户 flag 开启且没有真实来访时显示，不伪造订单或人数。 */
  customerPreview: boolean;
  /** 杂货铺子态：老板／淘货／周期收购／低价兜售；只在本会话有效，不写存档。 */
  shopView: ShopView;
  /** 收购/低价右详情当前品种；只属 UI 选择，不写存档。 */
  shopSelected: string | null;
  /** 右详情数量步进器初值；打开确认层时作为初始数量，成交后由领域再校验。 */
  shopQty: number;
  /** 搜箱返回目标；从杂货铺进入时显示“返回杂货铺”，关闭抽屉仍回场景。 */
  searchReturn: SearchReturn;
  dialog: Dialog | null;
  toasts: Toast[];
  spin: SpinAnim | null;
  /** 最近一次完成开奖的弹出动画（spinId 去重）。 */
  pop: { spinId: string; key: number } | null;
  coin: { delta: number; key: number } | null;
  /** 刚揭晓的箱内序号（播放揭晓动画）。 */
  revealed: { boxId: string; index: number; key: number } | null;
  installed: { slotId: string; key: number } | null;
  lastBox: CompletedBox | null;
  selectedComponent: ItemId | null;
  /** 改装面板当前预览的通用槽，仅属 UI 选择，不写存档。 */
  selectedSlot: string | null;
  workshopDetails: boolean;
  /** 改装夹板当前栏目；切栏不重排舞台、不改领域状态。 */
  workshopTab: WorkshopTab;
  betNote: string | null;
  /** 机台页整机面板是否展开。只属本页，不写存档。收起时只留一行。 */
  machineGrowthOpen?: boolean;
  /** 投币确认层的金额（最小单位，#120）；0 表示未填或无效。只属本页，不写存档。 */
  creditAmount: number;
  /** 手动投币区是否展开（R55）；只属本页 UI，不写存档。打开弹窗时默认收起。 */
  creditManualOpen: boolean;
  /** 离线（页面隐藏）返回摘要。 */
  offline: { hiddenMs: number; lines: string[] } | null;
  /**
   * 导入／新开后原存档备份需玩家自行保存：no-key 为备份键写入失败；unknown 为替换写入结果未知（目标槽可能已被替换）。
   * 备份文本只在此处（及已下载文件），保留下载入口直到玩家关闭，核对完成后仍在。
   */
  replaceBackup: { text: string; fileName: string; label: '导入' | '新开'; reason: 'no-key' | 'unknown' } | null;
  /** 本页已关闭四果规则迁移横幅（#103）；记录本身常驻“存档”卡，不写存档。 */
  fruitNoticeDismissed: boolean;
  /** 本页已关闭目录收购迁移横幅（#115）；与四果横幅各自关闭，记录常驻“存档”卡。 */
  catalogNoticeDismissed: boolean;
  /** 本页已关闭机台分账迁移横幅（#120）；记录常驻“存档”卡。 */
  machineNoticeDismissed: boolean;
  /** 本页已关闭特殊符号积分规则迁移横幅（#141 R5B）；记录常驻“存档”卡。 */
  pointNoticeDismissed: boolean;
  /** 数量选择（回收确认层）。 */
  qty: number;
  helpTopic: HelpTopic;
  importPanel: ImportPanel;
  /** 显示页“声音设置”次级面板；设计原图没有声音整区，打开时盖住显示卡，收起恢复原设计。 */
  audioPanel: boolean;
}

export interface Ctx {
  today?: string;
  config: GameConfig;
  state: GameState | null;
  status: GameStatus;
  ui: UiState;
  prefs: UiPrefs;
  /** 会话层阻止写操作的原因（只读、保存失败、核对中）；null 表示可写。 */
  block: string | null;
  unsaved: boolean;
  /** 本页写者锁能力／持有（只读）；两槽损坏但未持锁时据此提前说明不能替换。 */
  lock: { supported: boolean; held: boolean };
  scale: number;
}

export type Trial = { ok: true; state: GameState; events: DomainEvent[] } | { ok: false; reason: string; code: string; detail?: string };

/** 会话模式 → 写操作阻止原因。 */
export function modeBlock(status: GameStatus, hasState: boolean): string | null {
  switch (status.mode) {
    case 'writer':
      return hasState ? null : rejectText('E_NO_GAME');
    case 'readonly':
      return '只读副本：另一页面正在经营，本页不能操作';
    case 'save-failed':
      return rejectText('E_SAVE_FAILED');
    case 'verify':
      return rejectText('E_VERIFYING');
    case 'migration-backup-failed':
      return rejectText('E_MIGRATION_HELD');
    case 'starting':
      return '正在加载进度…';
    default:
      return rejectText('E_NO_GAME');
  }
}

/** 试算命令：apply 是纯函数，结果不提交。会话不可写时直接返回会话原因。 */
export function trial(ctx: Ctx, body: CommandBody): Trial {
  const { state } = ctx;
  if (ctx.block !== null || state === null) return { ok: false, reason: ctx.block ?? rejectText('E_NO_GAME'), code: 'E_SESSION' };
  return dryRun(state, ctx.config, body, ctx.today);
}

export function dryRun(state: GameState, config: GameConfig, body: CommandBody, today?: string): Trial {
  // 下一身份已越出安全整数：真实提交也拿不到身份（#121），直接给容量提示，不让合成的非法序号进入领域身份校验。
  const seq = state.lastCommandSeq + 1;
  if (!Number.isSafeInteger(seq)) return { ok: false, reason: rejectText('E_COUNTER_EXHAUSTED'), code: 'E_COUNTER_EXHAUSTED' };
  let result: ApplyResult;
  try {
    result = apply(state, { ...body, meta: { sessionId: state.sessionId, seq } } as Command, { config, ...(today === undefined ? {} : { today }) });
  } catch (e) {
    return { ok: false, reason: `无法试算：${e instanceof Error ? e.message : String(e)}`, code: 'E_THROW' };
  }
  if (result.ok) return { ok: true, state: result.state, events: result.events };
  if (body.type === 'UpgradeMachine' || body.type === 'SetRuleProfile') {
    const text = result.detail ?? rejectText(result.reason);
    return { ok: false, reason: text, code: result.reason, ...(result.detail === undefined ? {} : { detail: result.detail }) };
  }
  if (result.reason === 'E_RTP_CAP') {
    if (body.type === 'StartSpin') return { ok: false, reason: `不能启动：组件组合回收率超过配置上限 ${ratioText(config.components.rtpCap).replace(/^×/, '')}，请到改装工作台卸下或调整组件；原装配与资产保留。`, code: result.reason };
    const operation = body.type === 'UninstallComponent' ? '卸下'
      : body.type === 'UpgradeComponent' ? '升级'
      : body.type === 'ConvertLegacyComponent' ? '转换'
      : body.type === 'InstallComponent' && state.machine.slots[body.slotId] ? '替换' : '安装';
    const hit = result.detail?.match(/^(\S+) × (\d+)$/);
    const detail = hit ? `${symbolName(hit[1]!)}押 ${hit[2]} 分` : result.detail;
    const reason = `不能${operation}：最终组合回收率超过配置上限 ${ratioText(config.components.rtpCap).replace(/^×/, '')}${detail ? `（触发：${detail}）` : ''}；原装配与资产保留。`;
    return { ok: false, reason, code: result.reason, ...(result.detail === undefined ? {} : { detail: result.detail }) };
  }
  return result.detail === undefined
    ? { ok: false, reason: rejectText(result.reason), code: result.reason }
    : { ok: false, reason: rejectText(result.reason), code: result.reason, detail: result.detail };
}

export const available = (s: GameState): number => s.wallet.cash - s.wallet.frozen;
