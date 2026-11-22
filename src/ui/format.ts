// 展示格式与中文文案（docs/plan/03-ui-ux.md §11—§12）。只做显示映射，不承载规则：
// 金额以最小单位存储，按 MONEY_SCALE 显示为“币”，最多两位小数；时长按秒向上取整；品质用文字＋形状＋序号。

import { componentEffects, pathRule } from '../domain';
import type { ComponentEffect, GameConfig, ItemDef, ItemInstance, ItemKind, Ratio, RejectReason } from '../domain';
import type { GameRejection } from '../app/game';

export function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** 资金：最小单位 → 币；整数省略小数，否则两位；≥1 万币用千分位。不四舍五入到整币。 */
export function money(minor: number, scale = 100): string {
  const sign = minor < 0 ? '−' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / scale);
  const frac = abs % scale;
  const wholeText = whole >= 10000 ? whole.toLocaleString('en-US') : String(whole);
  if (frac === 0) return `${sign}${wholeText}`;
  const digits = String(scale - 1).length;
  return `${sign}${wholeText}.${String(frac).padStart(digits, '0')}`;
}

export function signedMoney(minor: number, scale = 100): string {
  return minor > 0 ? `+${money(minor, scale)}` : money(minor, scale);
}

/** 社群需求剩余时间。满 1 小时写「11 小时 58 分」，不满 1 小时写「58 分」，不满 1 分钟写「不到 1 分钟」。 */
export function communityTime(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 60_000) return '不到 1 分钟';
  const minutes = Math.floor(safe / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours >= 1) return `${hours} 小时 ${rest} 分`;
  return `${rest} 分`;
}

/** 剩余时长 m:ss（向上取整到秒，避免“0:00 仍未到期”）。搜箱等非订单计时继续用这个。 */
export function duration(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 订单时长与剩余时间：时:分:秒，三段都补足两位。向上取整到秒，与 duration 相同。 */
export function hms(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** 离开多久：给返回横幅用。不满 1 分钟写「不到 1 分钟」，否则按整分钟向下取。 */
export function awayLength(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 60_000) return '不到 1 分钟';
  const minutes = Math.floor(safe / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${minutes} 分钟`;
  if (rest === 0) return `${hours} 小时`;
  return `${hours} 小时 ${rest} 分钟`;
}

export function seconds(ms: number): string {
  const s = ms / 1000;
  return Number.isInteger(s) ? `${s} 秒` : `${s.toFixed(1)} 秒`;
}

export function clock(epochMs: number): string {
  const d = new Date(epochMs);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 精确金币价值（#120 机台分账）：value 为最小单位的有理数，显示为币的十进制；有限小数原样写出（如 0.582、0.002），
 * 无限小数截到 6 位并标“≈”。BigInt 长除，不经浮点。
 */
export function exactMoney(value: Ratio, scale = 100): string {
  const den = BigInt(value.den) * BigInt(scale);
  let num = BigInt(value.num);
  const sign = num < 0n ? '−' : '';
  if (num < 0n) num = -num;
  const whole = num / den;
  let rem = num % den;
  const wholeText = whole >= 10000n ? Number(whole).toLocaleString('en-US') : String(whole);
  let digits = '';
  while (rem !== 0n && digits.length < 6) {
    rem *= 10n;
    digits += String(rem / den);
    rem %= den;
  }
  if (digits === '') return `${sign}${wholeText}`;
  // 两位以内补足到分位，与 money() 一致。
  const shown = digits.length < 2 ? digits.padEnd(2, '0') : digits;
  return `${rem === 0n ? '' : '≈'}${sign}${wholeText}.${shown}`;
}

/** 玩家输入的币金额（如 “11.64”）→ 最小单位；只接受非负十进制且小数位不超过 MONEY_SCALE 精度，否则 null。不经浮点乘法。 */
export function parseMoney(text: string, scale = 100): number | null {
  const digits = String(scale - 1).length;
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${digits}}))?$`).exec(text.trim());
  if (m === null) return null;
  const value = Number(m[1]) * scale + Number((m[2] ?? '').padEnd(digits, '0') || '0');
  return Number.isSafeInteger(value) ? value : null;
}

/** 分数文字（如 290/291）；整数省略分母。 */
export function fractionText(r: { num: number | string; den: number | string }): string {
  return r.den === 1 || r.den === '1' ? String(r.num) : `${r.num}/${r.den}`;
}

export function ratioText(r: { num: number; den: number }): string {
  const v = r.num / r.den;
  return `×${Number.isInteger(v) ? v : v.toFixed(4).replace(/0+$/, '')}`;
}

// ── 名称 ────────────────────────────────────────────

/** 图案显示名（S1 图案类别）。 */
export const SYMBOL_NAMES: Record<string, string> = {
  apple: '苹果',
  orange: '橘子',
  papaya: '木瓜',
  bell: '铃铛',
  watermelon: '西瓜',
  star: '双子星',
  seven: '双七',
  bar: 'BAR',
};

export const FRUIT_NAMES: Record<string, string> = {
  apple: '苹果',
  orange: '橘子',
  papaya: '木瓜',
  pear: '梨',
  watermelon: '西瓜',
  grape: '葡萄',
  peach: '桃',
  dragonfruit: '火龙果',
};

export const symbolName = (id: string): string => SYMBOL_NAMES[id] ?? '未知图案';
export const fruitName = (id: string): string => FRUIT_NAMES[id] ?? '未知水果';

/**
 * 品质显示（首批美术无品质徽记，见 04-art.md §4.1）：序号＋中文＋形状；边框统一中性色，颜色不承载唯一信息。
 * 形状与序号是 UI 回退表达，不代表品质层级之外的规则。
 */
export const QUALITY_LABELS: Record<string, { order: number; name: string; shape: string }> = {
  gray: { order: 1, name: '灰', shape: '○' },
  green: { order: 2, name: '绿', shape: '△' },
  blue: { order: 3, name: '蓝', shape: '◇' },
  purple: { order: 4, name: '紫', shape: '☆' },
  gold: { order: 5, name: '金', shape: '◆' },
  red: { order: 6, name: '红', shape: '★' },
};

/** 品质区间文字：只写品质名，不写 “Q1” 序号（R8 玩家可见文案）。 */
export function qualityText(id: string): string {
  const q = QUALITY_LABELS[id];
  return q ? `${q.shape} ${q.name}` : '？ 未知品质';
}

/** R8：品质不再写成 “Q3 蓝” 文本标签；只留品质色形状徽记，颜色与名称另行承担识别。 */
export function qualityBadge(id: string): string {
  const q = QUALITY_LABELS[id];
  const shape = q ? q.shape : '◇';
  const label = q ? `${q.order} ${q.name}` : '未知品质';
  return `<span class="quality" data-quality="${esc(id)}" title="品质 ${esc(label)}"><span class="quality-shape" aria-hidden="true">${esc(shape)}</span><span class="sr">品质 ${esc(label)}</span></span>`;
}

export function itemDef(config: GameConfig, defId: string): ItemDef | undefined {
  return config.items.find((d) => d.id === defId);
}

/** 物品名：材料与组件用配置 label；旧杂物按品质命名（旧配置 label 内含英文 ID，不直接显示）。 */
export function itemName(config: GameConfig, defId: string): string {
  const def = itemDef(config, defId);
  if (def === undefined) return '未知物品';
  if (def.kind === 'junk') {
    const q = QUALITY_LABELS[def.qualityId];
    return `旧杂物（${q ? q.name : '未知品质'}）`;
  }
  return def.label;
}

/** 物品种类显示名（#115 库存页签：水果／材料（含旧杂物）／增强件）。 */
export function kindName(kind: ItemKind): string {
  return kind === 'component' ? '增强件' : kind === 'material' ? '材料' : '旧杂物';
}

export function instanceName(config: GameConfig, item: ItemInstance): string {
  return itemName(config, item.defId);
}

/** 强化等级标签（#120）：新版为“Lv2”等，旧版路径为“旧版”；非组件或旧配置为空串。 */
export function upgradeLabel(config: GameConfig, item: ItemInstance): string {
  if (item.upgrade === null) return '';
  return pathRule(config, item.upgrade.pathId)?.legacy === true ? '旧版' : `Lv${item.upgrade.level}`;
}

/** 名称＋等级，如“节能电路 Lv2”“节能电路（旧版）”。 */
export function instanceLabel(config: GameConfig, item: ItemInstance): string {
  const tag = upgradeLabel(config, item);
  const name = itemName(config, item.defId);
  return tag === '' ? name : tag === '旧版' ? `${name}（旧版）` : `${name} ${tag}`;
}

/** 实例当前生效效果文字：升级模式按路径／等级，旧配置按定义。 */
export function instanceEffectText(config: GameConfig, item: ItemInstance): string[] {
  return effectsText(componentEffects(config, item));
}

export function effectText(config: GameConfig, def: ItemDef): string[] {
  return effectsText(def.effects);
}

export function effectsText(effects: readonly ComponentEffect[]): string[] {
  return effects.map((e) => {
    switch (e.kind) {
      case 'cost':
        return `下注费用 ${ratioText(e.ratio)}`;
      case 'credit_cost':
        return `每分成本 ${ratioText(e.ratio)}（投币换分时生效）`;
      case 'yield':
        return `奖励价值 ${ratioText(e.ratio)}`;
      case 'recycle':
        return `水果／尾数回收 ${ratioText(e.ratio)}`;
      case 'order_reward':
        return `接单报酬 ${ratioText(e.ratio)}`;
      case 'reveal':
        return `揭晓耗时 ${ratioText(e.ratio)}（购买时锁定）`;
      case 'weight':
        return `${symbolName(e.symbolId)}落点权重 ${ratioText(e.ratio)}（项目组件修正，非原机概率）`;
    }
  });
}

export const SLOT_NAMES = (config: GameConfig): Record<string, string> =>
  Object.fromEntries(config.components.slots.map((id, i) => [id, `槽 ${i + 1}`]));

// ── 拒绝原因 ─────────────────────────────────────────

const REJECT_TEXT: Record<RejectReason | GameRejection | 'E_PERSIST_REJECTED' | 'E_PERSIST_UNKNOWN' | 'E_RESULT_UNKNOWN', string> = {
  E_FIRST_REPAIR_REQUIRED: '请先完成修理任务：装好配件并完成首次试机',
  E_REPAIR_UNAVAILABLE: '修理机器条件不符或这一步已完成，请查看原件位置与修理顺序',
  E_REPAIR_RECEIPT_CHANGED: '原件取回凭据已变化，请按当前实收价重新确认',
  E_PENDING_CALIBRATION: '首次校准已扣费，等待20苹果结算；请完成结算或核对保存',
  E_WRONG_SESSION: '命令属于其他存档会话',
  E_INVALID_SEQ: '命令序号无效',
  E_EXPIRED_COMMAND: '命令已过期，请重新操作',
  E_COMMAND_ID_CONFLICT: '同一命令参数已变化，请重新操作',
  E_UNKNOWN_COMMAND: '未知操作',
  E_COUNTER_EXHAUSTED: '存档计数已达上限：当前操作无法提交，可导出原档',
  E_INVALID_PARAMS: '参数无效',
  E_TASK_NOT_READY: '任务尚未完成',
  E_TASK_ALREADY_CLAIMED: '奖励已领取',
  E_TASK_DATE_ROLLBACK: '本机日期早于任务记录日，日常任务暂停，日期恢复后继续',
  E_DAILY_INCOME_ALREADY_GRANTED: '当天修理铺收入已处理，不能重复领取',
  E_DAILY_INCOME_DATE_PASSED: '该日期早于已处理日期，不能补领修理铺收入',
  E_NOT_IMPLEMENTED: '该玩法尚未开放',
  E_PENDING_SPIN: '本局正在开奖，结果入库后再操作',
  E_NO_PENDING_SPIN: '没有待完成的开奖',
  E_SPIN_MISMATCH: '开奖编号不一致，正在核对',
  E_INVALID_BET: '押分超出允许范围',
  E_NO_BET: '先为至少一个图案押分',
  E_INSUFFICIENT_FUNDS: '可用资金不足',
  E_INSUFFICIENT_FRUIT: '水果数量不足',
  E_NO_REMAINDER: '没有可回收的尾数',
  E_RECYCLE_DISABLED: '普通回收未开放',
  E_CONFIG_MISMATCH: '存档与当前配置不一致',
  E_BOX_ACTIVE: '正在搜箱，整箱入库后再操作',
  E_ORDER_NOT_FOUND: '订单已失效，请刷新列表',
  E_ORDER_NOT_OFFERED: '订单已不在待接列表',
  E_ORDER_NOT_ACTIVE: '订单已不在履约中（可能已超时）',
  E_ORDER_ACTIVE_CAP: '履约中订单已达上限',
  E_ORDER_INSUFFICIENT: '库存不足，不能一次交齐',
  E_NO_BOX: '没有对应的搜箱任务',
  E_BOX_LAYOUT: '箱子内容无法排列（配置错误），未扣款',
  E_ITEM_NOT_FOUND: '物品不存在',
  E_ITEM_IN_BOX: '物品仍在箱内，整箱入库后才能使用',
  E_ITEM_INSTALLED: '组件已安装，需先卸下',
  E_NOT_COMPONENT: '这不是组件',
  E_INVALID_SLOT: '槽位无效',
  E_SLOT_EMPTY: '该槽为空',
  E_COMPONENT_DUPLICATE: '已安装同名组件，只能替换原槽',
  E_COMPONENT_BOUNDS: '组合后的费用／奖励系数超出允许范围',
  E_RTP_CAP: '组件组合回收率超过上限，请到改装工作台卸下或调整组件',
  E_INSUFFICIENT_CREDITS: '机台分不足本次押分，请先投币',
  E_CREDIT_EMPTY: '水果机没有可退的整分币（不足 0.01 币的尾数留在水果机）',
  E_COMPONENT_FAMILY: '同族组件只能装一件（旧版与新版节能电路互斥）',
  E_UPGRADE_UNAVAILABLE: '没有下一级可升（已到最高级，或旧版只能转换）',
  E_UPGRADE_MATERIALS: '材料与配方不符（种类、数量须恰好一致，且在仓库中）',
  E_NOT_LEGACY: '这件不是可转换的旧版组件',
  E_ITEM_CHANNEL_CLOSED: '旧的原价常驻出售已关闭，请用杂货铺本轮收购清单或物品回收',
  E_BUYBACK_ROUND_CHANGED: '收购清单已换新一轮，请按新报价重新确认',
  E_BUYBACK_NOT_LISTED: '本轮收购清单没有这种物品',
  E_BUYBACK_QUOTA: '超过本轮剩余收购额度',
  E_RECOVERY_BLOCKED: '有履约中订单或冻结资金，先交付、取消或等待结束',
  E_RECOVERY_COOLDOWN: '校准冷却中',
  E_RECOVERY_NOT_NEEDED: '可用资金与可回收资产已足够，先回收或继续经营',
  E_CUSTOMER_FLOW_DISABLED: '客户来访尚未开放',
  E_NO_VISIT: '门前没有正在等候的街坊',
  E_VISIT_ENDED: '这位街坊已经离开',
  E_INSUFFICIENT_STOCK: '整果库存不足；尾数不能用来品尝或出售',
  E_CUSTOMER_CAP: '社群客户已满，不能再请他尝果或邀请入群；仍可推荐购买',
  E_READ_ONLY: '当前是只读副本，不能操作',
  E_SAVE_FAILED: '进度尚未保存，重试保存后再操作',
  E_VERIFYING: '正在核对存档，完成前不能操作',
  E_NO_GAME: '没有已加载的进度',
  E_MIGRATION_HELD: '原档备份尚未确认，两个存档槽未改动；请重试备份或导出两槽原文',
  E_PERSIST_REJECTED: '保存失败，本次操作未生效',
  E_PERSIST_UNKNOWN: '保存结果未知，正在核对',
  E_RESULT_UNKNOWN: '上次结果未知，正在核对',
};

export function rejectText(reason: string): string {
  return (REJECT_TEXT as Record<string, string>)[reason] ?? '当前无法执行，请查看操作条件';
}

/** Only player-facing diagnostics; raw persistence records and exported evidence stay intact. */
export function playerDiagnostic(text: string): string {
  return text
    .replace(/\b(?:m\d+@|fmo:)[A-Za-z0-9_.:@/-]+/g, '本地记录')
    .replace(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g, '内部记录')
    .replace(/\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){2,}\b/g, '资源')
    .replace(/(?:\.\/|assets\/|resource-tree\/)[A-Za-z0-9_./-]+/g, '本地资源');
}
