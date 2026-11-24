// 扁平 config.params → 嵌套 GameConfig（docs/plan/06-tech.md §5.7）。
// 只做类型读取与单位换算：秒→毫秒、万分比→Ratio、金额保持最小单位。任一字段类型错误都记录路径并
// 让整份配置失败；读取失败时返回的占位值只用于继续收集错误，绝不进入结果。语义与引用检查在 check.ts。

import { CATALOG, purchasePoolIds } from '../catalog';
import { bpRatio, exactWeights, isRatio, reduceRatio } from '../math';
import type { Ratio } from '../math';
import { catalogUpgradeRules } from '../catalog/upgrade-adapter';
import type { LegacyPathInput } from '../catalog/upgrade-adapter';
import { CATALOG_PARAM_KEYS, COMPONENT_SOURCE_KEYS, INTEGER_PARAM_KEYS, LOW_PRICE_SALE_KEY, LUCK_AWARDS_KEY, PAUSE_CONTEXTS, POINT_REWARD_KEY, STRUCTURED_PARAM_KEYS, SYMBOL_MAP_KEYS } from './types';
import type {
  BoxTypeDef,
  BuybackFactor,
  CellDef,
  CellTier,
  LuckAwards,
  ComponentEffect,
  CustomerCandidate,
  CustomerConfig,
  Demand,
  FruitDef,
  GameConfig,
  ItemDef,
  OrderTemplate,
  PauseContext,
  QualityDef,
  ShopBuybackConfig,
  StopProfile,
  SymbolDef,
  UpgradeRules,
} from './types';

type Raw = Record<string, unknown>;

/**
 * R4 已选 A 简单校准（docs/plan/01-system.md §8.3，用户确认）：补足最低基础一注、无欠款、60 秒冷却。
 * B 方案的 RECOVERY_TARGET／COOLDOWN／WITHHOLD／BLOCK_SPENDING 保留在配置中，A 不读取。
 */
export const RECOVERY_A = {
  cooldownMs: 60_000,
  withholdBp: 0,
  blockSpending: [] as string[],
} as const;

const RECOVERY_A_SOURCE = '[已确认] R4 选 A 简单校准（01-system §8.3）；60 秒冷却为系统建议值，B 参数不读取';

/** 随包目录（#111）的标识；ITEM_CATALOG.id 只接受此值，物品与概率不从 JSON 复制。 */
export const BUNDLED_CATALOG_ID = 'catalog-111';

const COMPONENT_KEYS = new Set([
  'id',
  'label',
  'quality',
  'source',
  'cost_bp',
  'yield_bp',
  'recycle_bp',
  'order_reward_bp',
  'reveal_bp',
  'weight_symbol',
  'weight_bp',
]);

/** 旧版路径（#120 COMPONENT_UPGRADES.legacy_paths）字段；效果按每分成本 credit_cost 等读取，不接受旧每局 cost。 */
const LEGACY_PATH_KEYS = new Set(['id', 'item', 'family', 'convert_to', 'source', 'credit_cost_bp', 'yield_bp', 'recycle_bp', 'order_reward_bp', 'reveal_bp', 'weight_symbol', 'weight_bp']);

function isObject(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class Reader {
  readonly errors: string[] = [];

  fail(path: string, message: string): void {
    this.errors.push(`${path}: ${message}`);
  }

  int(path: string, value: unknown): number {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
    this.fail(path, `必须是非负整数，实际为 ${JSON.stringify(value)}`);
    return 0;
  }

  /** 品质揭晓秒数允许小数，领域仍只接受精确到整数毫秒的时长。 */
  milliseconds(path: string, value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      const ms = value * 1000, rounded = Math.round(ms);
      if (Number.isSafeInteger(rounded) && Math.abs(ms - rounded) <= Number.EPSILON * Math.max(1, Math.abs(ms)) * 4) return rounded;
    }
    this.fail(path, '必须是非负、可换算为安全整数毫秒的秒数');
    return 0;
  }

  str(path: string, value: unknown): string {
    if (typeof value === 'string' && value !== '') return value;
    this.fail(path, `必须是非空字符串，实际为 ${JSON.stringify(value)}`);
    return '';
  }

  bool(path: string, value: unknown): boolean {
    if (typeof value === 'boolean') return value;
    this.fail(path, `必须是布尔值，实际为 ${JSON.stringify(value)}`);
    return false;
  }

  bp(path: string, value: unknown): Ratio {
    return bpRatio(this.int(path, value));
  }

  /** 十进制比例（如 0.99）→ 万分比 Ratio；超过万分位精度的值拒绝，避免浮点误差进入规则。 */
  decimalRatio(path: string, value: unknown): Ratio {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      const scaled = Math.round(value * 10000);
      if (Math.abs(value * 10000 - scaled) < 1e-6) return bpRatio(scaled);
    }
    this.fail(path, `必须是精度不超过万分位的非负小数，实际为 ${JSON.stringify(value)}`);
    return bpRatio(0);
  }

  obj(path: string, value: unknown): Raw {
    if (isObject(value)) return value;
    this.fail(path, '必须是对象');
    return {};
  }

  arr(path: string, value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    this.fail(path, '必须是数组');
    return [];
  }

  objects(path: string, value: unknown): Array<[string, Raw]> {
    return this.arr(path, value).flatMap((item, i): Array<[string, Raw]> => {
      if (isObject(item)) return [[`${path}[${i}]`, item]];
      this.fail(`${path}[${i}]`, '必须是对象');
      return [];
    });
  }

  entries(path: string, value: unknown): Array<[string, unknown]> {
    return Object.entries(this.obj(path, value));
  }

  intMap(path: string, value: unknown): Array<[string, number]> {
    return this.entries(path, value).map(([k, v]) => [k, this.int(`${path}.${k}`, v)]);
  }

  bounds(path: string, value: unknown): { min: Ratio; max: Ratio } {
    const list = this.arr(path, value);
    if (list.length !== 2) this.fail(path, '必须是 [min, max] 两项');
    return { min: this.bp(`${path}[0]`, list[0]), max: this.bp(`${path}[1]`, list[1]) };
  }

  /** [min, max] 秒 → 毫秒区间。 */
  secondsRange(path: string, value: unknown): { min: number; max: number } {
    const list = this.arr(path, value);
    if (list.length !== 2) this.fail(path, '必须是 [min, max] 两项');
    return { min: this.int(`${path}[0]`, list[0]) * 1000, max: this.int(`${path}[1]`, list[1]) * 1000 };
  }

  pauseContexts(path: string, value: unknown): PauseContext[] {
    return this.arr(path, value).map((v, i) => {
      const found = PAUSE_CONTEXTS.find((c) => c === v);
      if (found === undefined) this.fail(`${path}[${i}]`, `未知暂停上下文 ${JSON.stringify(v)}`);
      return found ?? 'offline';
    });
  }
}

export type AdaptResult = { ok: true; config: GameConfig } | { ok: false; errors: string[] };

export function adaptConfig(raw: unknown): AdaptResult {
  if (!isObject(raw)) return { ok: false, errors: ['配置根必须是对象'] };
  const r = new Reader();

  const id = r.str('id', raw.id);
  const version = r.str('version', raw.version);
  const schemaVersion = r.str('schema_version', raw.schema_version);
  if (!isObject(raw.params)) return { ok: false, errors: [...r.errors, 'params: 缺失或不是对象'] };
  const params = raw.params;

  const required = new Set<string>([...INTEGER_PARAM_KEYS, ...STRUCTURED_PARAM_KEYS]);
  for (const key of required) if (!(key in params)) r.fail(`params.${key}`, '缺失');
  const known = new Set<string>([...required, ...SYMBOL_MAP_KEYS, ...CATALOG_PARAM_KEYS, ...COMPONENT_SOURCE_KEYS, LOW_PRICE_SALE_KEY, POINT_REWARD_KEY, LUCK_AWARDS_KEY, 'PUBLIC_ORDERS_ENABLED']);
  for (const key of Object.keys(params)) if (!known.has(key)) r.fail(`params.${key}`, '未知参数');
  // 目录版：ITEM_CATALOG 与 SHOP_BUYBACK 同时出现；同时缺省为旧品质表配置。
  const catalogKeys = CATALOG_PARAM_KEYS.filter((key) => key in params);
  if (catalogKeys.length === 1) r.fail(`params.${CATALOG_PARAM_KEYS.find((k) => !(k in params))}`, `与 ${catalogKeys[0]} 必须同时出现`);
  const catalogMode = catalogKeys.length === CATALOG_PARAM_KEYS.length;
  // 组件效果来源恰好其一；升级模式只在目录版出现（物品与路径都来自目录）。
  const componentSources = COMPONENT_SOURCE_KEYS.filter((key) => key in params);
  if (componentSources.length !== 1) r.fail('params.COMPONENTS', `必须恰好提供 ${COMPONENT_SOURCE_KEYS.join(' 或 ')} 之一`);
  const upgradeMode = componentSources[0] === 'COMPONENT_UPGRADES';
  if (upgradeMode && !catalogMode) r.fail('params.COMPONENT_UPGRADES', '升级模式只能与目录版同时启用');
  const symbolMaps = SYMBOL_MAP_KEYS.filter((key) => key in params);
  if (symbolMaps.length !== 1) r.fail('params.SYMBOL_REWARD_MAP', `必须恰好提供 ${SYMBOL_MAP_KEYS.join(' 或 ')} 之一`);
  const ints = Object.fromEntries(INTEGER_PARAM_KEYS.map((k) => [k, k in params ? r.int(`params.${k}`, params[k]) : 0]));
  const n = (key: (typeof INTEGER_PARAM_KEYS)[number]): number => ints[key] ?? 0;
  const p = (key: string): unknown => params[key];
  const provenance: Record<string, string> = {};

  // 来源策略：source_policy 的每条进入 provenance；default_numeric 覆盖无逐项 source 的表。
  for (const [k, v] of r.entries('source_policy', raw.source_policy)) {
    provenance[`source_policy.${k}`] = r.str(`source_policy.${k}`, v);
  }
  const defaultSource = provenance['source_policy.default_numeric'] ?? '';

  const fruits: FruitDef[] = r.intMap('params.FRUIT_PRICES', p('FRUIT_PRICES')).map(([fid, price]) => ({
    id: fid,
    priceMinor: price,
  }));
  const fruitIds = new Set(fruits.map((f) => f.id));

  // 旧单果映射读成一项列表；新映射保留配置中的顺序（余数分配顺序）。
  const symbols: SymbolDef[] =
    symbolMaps[0] === 'SYMBOL_FRUIT_MAP'
      ? r.entries('params.SYMBOL_FRUIT_MAP', p('SYMBOL_FRUIT_MAP')).map(([sid, fid]) => ({
          id: sid,
          fruits: [r.str(`params.SYMBOL_FRUIT_MAP.${sid}`, fid)],
        }))
      : r.entries('params.SYMBOL_REWARD_MAP', p('SYMBOL_REWARD_MAP')).map(([sid, list]) => ({
          id: sid,
          fruits: r.arr(`params.SYMBOL_REWARD_MAP.${sid}`, list).map((fid, i) => r.str(`params.SYMBOL_REWARD_MAP.${sid}[${i}]`, fid)),
        }));

  const migratesFrom =
    raw.migrates_from === undefined
      ? []
      : r.arr('migrates_from', raw.migrates_from).map((key, i) => r.str(`migrates_from[${i}]`, key));

  // #141 R5B：可选的特殊符号直接积分清单；缺省为空（旧规则）。逐项读成字符串，引用由 checkGameConfig 校验。
  const pointSymbols =
    POINT_REWARD_KEY in params
      ? r.arr(`params.${POINT_REWARD_KEY}`, p(POINT_REWARD_KEY)).map((sid, i) => r.str(`params.${POINT_REWARD_KEY}[${i}]`, sid))
      : [];

  const cellTier = (path: string, raw: unknown, symbolId: string | null, multiplier: number): CellTier => {
    if (symbolId === null) return 'luck';
    if (raw !== undefined) {
      const found = ['big', 'small', 'bar60', 'bar120'].find((t) => t === raw);
      if (found === undefined) r.fail(`${path}.tier`, `未知档位 ${JSON.stringify(raw)}`);
      return (found ?? 'big') as CellTier;
    }
    // 旧配置未写 tier：沿用现行图标档口径（2—3 为小，其余为大）；BAR 的 25／50／100 不再细分为 60／120。
    return multiplier <= 3 ? 'small' : 'big';
  };

  const cells: CellDef[] = r.objects('params.SLOT_TABLE', p('SLOT_TABLE')).map(([path, cell], index) => {
    const cellId = r.str(`${path}.id`, cell.id);
    provenance[`machine.cells.${cellId}.multiplier`] = r.str(`${path}.source`, cell.source);
    // LUCK 格：显式 luck:true，无 symbol、无倍率；其余格仍要求 symbol 与正整数倍率。
    if (cell.luck !== undefined) {
      if (r.bool(`${path}.luck`, cell.luck) !== true) r.fail(`${path}.luck`, '必须为 true');
      if (cell.symbol !== undefined) r.fail(`${path}.symbol`, 'LUCK 格不得有图案');
      if (cell.multiplier !== undefined) r.fail(`${path}.multiplier`, 'LUCK 格不得有倍率');
      return { index, id: cellId, tier: 'luck' as const, symbolId: null, multiplier: 0 };
    }
    const symbolId = r.str(`${path}.symbol`, cell.symbol);
    const multiplier = r.int(`${path}.multiplier`, cell.multiplier);
    return { index, id: cellId, tier: cellTier(path, cell.tier, symbolId, multiplier), symbolId, multiplier };
  });

  // G-LUCK 赠送表（可选）：只有 specialsEnabled=true 的新配置才提供；旧配置缺省为 null。
  let luck: LuckAwards | null = null;
  if (LUCK_AWARDS_KEY in params) {
    const path = `params.${LUCK_AWARDS_KEY}`;
    const rawLuck = r.obj(path, p(LUCK_AWARDS_KEY));
    for (const key of Object.keys(rawLuck)) {
      if (!['gift_count_weights', 'gift_weights', 'profile', 'source'].includes(key)) r.fail(`${path}.${key}`, '未知特殊奖参数');
    }
    provenance['machine.luck.giftWeights'] = r.str(`${path}.source`, rawLuck.source);
    const giftCounts = r.intMap(`${path}.gift_count_weights`, rawLuck.gift_count_weights)
      .map(([lamps, weight]) => {
        const parsed = Number(lamps);
        if (!Number.isSafeInteger(parsed) || String(parsed) !== lamps) r.fail(`${path}.gift_count_weights.${lamps}`, '灯数键必须是整数');
        return { lamps: parsed, weight };
      })
      .sort((a, b) => a.lamps - b.lamps);
    const giftWeights: Record<string, number[]> = {};
    for (const [pid, list] of r.entries(`${path}.gift_weights`, rawLuck.gift_weights)) {
      giftWeights[pid] = r.arr(`${path}.gift_weights.${pid}`, list).map((w, i) => r.int(`${path}.gift_weights.${pid}[${i}]`, w));
    }
    luck = { giftCounts, giftWeights, profileId: r.str(`${path}.profile`, rawLuck.profile) };
  }

  const profiles: Record<string, StopProfile> = {};
  for (const [pid, value] of r.entries('params.PROFILE_TABLE', p('PROFILE_TABLE'))) {
    const path = `params.PROFILE_TABLE.${pid}`;
    const profile = r.obj(path, value);
    profiles[pid] = {
      id: pid,
      label: r.str(`${path}.label`, profile.label),
      targetRtp: r.decimalRatio(`${path}.target_rtp`, profile.target_rtp),
      weights: r.arr(`${path}.slot_weights`, profile.slot_weights).map((w, i) => r.int(`${path}.slot_weights[${i}]`, w)),
    };
    provenance[`machine.profiles.${pid}.weights`] = r.str(`${path}.source`, profile.source);
  }
  const defaultProfile = r.str('params.DEFAULT_PROFILE', p('DEFAULT_PROFILE'));
  const active = profiles[defaultProfile];
  if (active === undefined && defaultProfile !== '') r.fail('params.DEFAULT_PROFILE', `引用了不存在的 profile ${defaultProfile}`);

  const remainderPolicy = p('REWARD_REMAINDER_POLICY');
  if (remainderPolicy !== 'per_fruit_minor_carry_redeemable') {
    r.fail('params.REWARD_REMAINDER_POLICY', `不支持的尾数策略 ${JSON.stringify(remainderPolicy)}`);
  }

  // 品质表：旧配置读占格与杂物／组件回收价；目录版只读揭晓秒数，价格与占格按目录物品，多余字段拒绝。
  const qualities: QualityDef[] = r.entries('params.QUALITY_TABLE', p('QUALITY_TABLE')).map(([qid, value]) => {
    const path = `params.QUALITY_TABLE.${qid}`;
    const q = r.obj(path, value);
    const revealMs = r.milliseconds(`${path}.reveal_seconds`, q.reveal_seconds);
    if (catalogMode) {
      for (const key of Object.keys(q)) if (key !== 'reveal_seconds') r.fail(`${path}.${key}`, '目录版品质表只含 reveal_seconds');
      return { id: qid, revealMs, legacy: null };
    }
    return {
      id: qid,
      revealMs,
      legacy: {
        cells: r.int(`${path}.cells`, q.cells),
        junkPriceMinor: r.int(`${path}.junk_price`, q.junk_price),
        componentPriceMinor: r.int(`${path}.component_price`, q.component_price),
      },
    };
  });
  const qualityById = new Map(qualities.map((q) => [q.id, q]));

  // 旧配置组件效果沿 COMPONENTS（每局 cost 折扣）；升级模式不读此表，效果按实例路径取自目录（#120）。
  const componentEntries: Array<[string, Raw]> = upgradeMode ? [] : r.objects('params.COMPONENTS', p('COMPONENTS'));
  const components = componentEntries.map(([path, c]) => {
    for (const key of Object.keys(c)) if (!COMPONENT_KEYS.has(key)) r.fail(`${path}.${key}`, '未知组件字段');
    const cid = r.str(`${path}.id`, c.id);
    const effects: ComponentEffect[] = [];
    if ('cost_bp' in c) effects.push({ kind: 'cost', ratio: r.bp(`${path}.cost_bp`, c.cost_bp) });
    if ('yield_bp' in c) effects.push({ kind: 'yield', ratio: r.bp(`${path}.yield_bp`, c.yield_bp) });
    if ('recycle_bp' in c) effects.push({ kind: 'recycle', ratio: r.bp(`${path}.recycle_bp`, c.recycle_bp) });
    if ('order_reward_bp' in c) {
      effects.push({ kind: 'order_reward', ratio: r.bp(`${path}.order_reward_bp`, c.order_reward_bp) });
    }
    if ('reveal_bp' in c) effects.push({ kind: 'reveal', ratio: r.bp(`${path}.reveal_bp`, c.reveal_bp) });
    if ('weight_symbol' in c || 'weight_bp' in c) {
      effects.push({
        kind: 'weight',
        symbolId: r.str(`${path}.weight_symbol`, c.weight_symbol),
        ratio: r.bp(`${path}.weight_bp`, c.weight_bp),
      });
    }
    if (effects.length === 0) r.fail(path, '组件没有任何效果字段');
    provenance[`items.${cid}`] = r.str(`${path}.source`, c.source);
    return { path, id: cid, label: r.str(`${path}.label`, c.label), qualityId: r.str(`${path}.quality`, c.quality), effects };
  });

  // 升级模式（#120）：目录三级效果／配方显式适配为路径与边，外加配置声明的旧版路径。
  let upgrades: UpgradeRules | null = null;
  let upgradeSource = '';
  if (upgradeMode) {
    const path = 'params.COMPONENT_UPGRADES';
    const raw = r.obj(path, p('COMPONENT_UPGRADES'));
    for (const key of Object.keys(raw)) if (!['catalog', 'source', 'legacy_paths'].includes(key)) r.fail(`${path}.${key}`, '未知升级参数');
    const upgradeCatalog = r.str(`${path}.catalog`, raw.catalog);
    if (upgradeCatalog !== '' && upgradeCatalog !== BUNDLED_CATALOG_ID) r.fail(`${path}.catalog`, `只支持随包目录 ${BUNDLED_CATALOG_ID}`);
    upgradeSource = r.str(`${path}.source`, raw.source);
    provenance['components.upgrades'] = upgradeSource;
    const legacyPaths: LegacyPathInput[] = r.objects(`${path}.legacy_paths`, raw.legacy_paths).map(([lpath, l]) => {
      for (const key of Object.keys(l)) if (!LEGACY_PATH_KEYS.has(key)) r.fail(`${lpath}.${key}`, '未知旧版路径字段');
      const effects: ComponentEffect[] = [];
      if ('credit_cost_bp' in l) effects.push({ kind: 'credit_cost', ratio: r.bp(`${lpath}.credit_cost_bp`, l.credit_cost_bp) });
      if ('yield_bp' in l) effects.push({ kind: 'yield', ratio: r.bp(`${lpath}.yield_bp`, l.yield_bp) });
      if ('recycle_bp' in l) effects.push({ kind: 'recycle', ratio: r.bp(`${lpath}.recycle_bp`, l.recycle_bp) });
      if ('order_reward_bp' in l) effects.push({ kind: 'order_reward', ratio: r.bp(`${lpath}.order_reward_bp`, l.order_reward_bp) });
      if ('reveal_bp' in l) effects.push({ kind: 'reveal', ratio: r.bp(`${lpath}.reveal_bp`, l.reveal_bp) });
      if ('weight_symbol' in l || 'weight_bp' in l) {
        effects.push({ kind: 'weight', symbolId: r.str(`${lpath}.weight_symbol`, l.weight_symbol), ratio: r.bp(`${lpath}.weight_bp`, l.weight_bp) });
      }
      if (effects.length === 0) r.fail(lpath, '旧版路径没有任何效果字段');
      const id = r.str(`${lpath}.id`, l.id);
      provenance[`components.upgrades.${id}`] = r.str(`${lpath}.source`, l.source);
      return {
        id,
        itemDefId: r.str(`${lpath}.item`, l.item),
        familyId: r.str(`${lpath}.family`, l.family),
        convertTo: l.convert_to === null ? null : r.str(`${lpath}.convert_to`, l.convert_to),
        effects,
      };
    });
    upgrades = catalogUpgradeRules(CATALOG, upgradeCatalog, legacyPaths);
  }

  let items: ItemDef[];
  let catalogId: string | null = null;
  if (catalogMode) {
    const catalogRaw = r.obj('params.ITEM_CATALOG', p('ITEM_CATALOG'));
    catalogId = r.str('params.ITEM_CATALOG.id', catalogRaw.id);
    if (catalogId !== '' && catalogId !== BUNDLED_CATALOG_ID) r.fail('params.ITEM_CATALOG.id', `只支持随包目录 ${BUNDLED_CATALOG_ID}`);
    const catalogSource = r.str('params.ITEM_CATALOG.source', catalogRaw.source);
    // 目录物品：29 项真实物品为材料，8 种增强件沿用现行组件 ID 与效果，旧四杂物只作兼容定义（不进掉落）。
    const byComponentId = new Map(components.map((c) => [c.id, c]));
    items = CATALOG.items.map((entry): ItemDef => {
      const base = {
        id: entry.id,
        label: entry.label,
        qualityId: entry.qualityId,
        basePriceMinor: entry.basePriceMinor,
        footprint: { w: entry.footprint.w, h: entry.footprint.h },
        purchaseQuota: entry.purchaseQuota,
      };
      if (entry.origin === 'real_item') {
        provenance[`items.${entry.id}`] = catalogSource;
        return { ...base, kind: 'material', effects: [] };
      }
      if (upgradeMode) {
        // 升级模式：增强件只是本体定义，效果按实例路径／等级查 upgrades，不在定义上挂效果。
        provenance[`items.${entry.id}`] = upgradeSource;
        return { ...base, kind: 'component', effects: [] };
      }
      const component = byComponentId.get(entry.id);
      if (component === undefined) {
        r.fail('params.COMPONENTS', `缺目录增强件 ${entry.id} 的现行效果`);
        return { ...base, kind: 'component', effects: [] };
      }
      if (component.qualityId !== entry.qualityId) r.fail(`${component.path}.quality`, `与目录品质 ${entry.qualityId} 不一致`);
      if (component.label !== entry.label) r.fail(`${component.path}.label`, `与目录名称 ${entry.label} 不一致`);
      return { ...base, kind: 'component', effects: component.effects };
    });
    for (const c of components) {
      if (!CATALOG.items.some((entry) => entry.id === c.id && entry.origin === 'enhancement')) r.fail(`${c.path}.id`, `不是目录增强件 ${c.id}`);
    }
    for (const junk of CATALOG.legacyJunk) {
      provenance[`items.${junk.id}`] = catalogSource;
      items.push({
        id: junk.id,
        kind: 'junk',
        label: junk.label,
        qualityId: junk.qualityId,
        basePriceMinor: junk.basePriceMinor,
        effects: [],
        footprint: null,
        purchaseQuota: junk.purchaseQuota,
      });
    }
  } else {
    // 订单中的 junk_<quality> 映射为 kind:'junk' 物品定义，不另造货币（§5.7）。
    const junkItems: ItemDef[] = qualities.map((q) => ({
      id: `junk_${q.id}`,
      kind: 'junk',
      label: `杂物（${q.id}）`,
      qualityId: q.id,
      basePriceMinor: q.legacy?.junkPriceMinor ?? 0,
      effects: [],
      footprint: null,
      purchaseQuota: null,
    }));
    for (const item of junkItems) provenance[`items.${item.id}`] = defaultSource;
    const componentItems: ItemDef[] = components.map((c) => ({
      id: c.id,
      kind: 'component',
      label: c.label,
      qualityId: c.qualityId,
      basePriceMinor: qualityById.get(c.qualityId)?.legacy?.componentPriceMinor ?? 0,
      effects: c.effects,
      footprint: null,
      purchaseQuota: null,
    }));
    items = [...junkItems, ...componentItems];
  }

  const templates: OrderTemplate[] = r.objects('params.ORDER_TIERS', p('ORDER_TIERS')).map(([path, tier]) => {
    const tid = r.str(`${path}.id`, tier.id);
    const demands: Demand[] = r.intMap(`${path}.needs`, tier.needs).map(([key, qty]) =>
      fruitIds.has(key) ? { kind: 'fruit', fruitId: key, qty } : { kind: 'item', defId: key, qty },
    );
    provenance[`orders.templates.${tid}`] = defaultSource;
    return {
      id: tid,
      weight: r.int(`${path}.weight`, tier.weight),
      demands,
      reward: r.bp(`${path}.reward_bp`, tier.reward_bp),
      bond: r.bp(`${path}.bond_bp`, tier.bond_bp),
      durationMs: r.int(`${path}.deadline_seconds`, tier.deadline_seconds) * 1000,
    };
  });

  const boxTypes: BoxTypeDef[] = r.objects('params.BOX_TYPES', p('BOX_TYPES')).map(([path, box]) => {
    const bid = r.str(`${path}.id`, box.id);
    provenance[`boxes.types.${bid}`] = defaultSource;
    const countWeights = r.intMap(`${path}.counts`, box.counts).map(([count, weight]) => {
      const parsed = Number(count);
      if (!Number.isSafeInteger(parsed) || String(parsed) !== count) r.fail(`${path}.counts.${count}`, '件数键必须是整数');
      return { count: parsed, weight };
    });
    const head = { id: bid, label: r.str(`${path}.label`, box.label), priceMinor: r.int(`${path}.price`, box.price), countWeights };
    if (catalogMode) {
      for (const key of ['grid_cells', 'quality_weights', 'component_bp']) if (key in box) r.fail(`${path}.${key}`, '目录版箱子按目录概率掉落，不读旧品质表字段');
      const catalogBox = CATALOG.boxes.find((b) => b === bid);
      if (catalogBox === undefined) r.fail(`${path}.id`, `不是目录箱型 ${bid}`);
      // 目录逐品种精确分数通分为整数权重（不经显示百分比）；37 活跃品种按目录顺序。
      const weights = catalogBox === undefined ? [] : exactWeights(CATALOG.items.map((entry) => entry.drop[catalogBox]));
      return {
        ...head,
        drop: {
          kind: 'catalog',
          minRows: r.int(`${path}.min_rows`, box.min_rows),
          weights: CATALOG.items.map((entry, i) => ({ defId: entry.id, weight: weights[i] ?? 0 })),
        },
      };
    }
    const componentChance: Record<string, Ratio> = {};
    for (const [qid, bp] of r.intMap(`${path}.component_bp`, box.component_bp)) componentChance[qid] = bpRatio(bp);
    return {
      ...head,
      drop: {
        kind: 'quality',
        gridCells: r.int(`${path}.grid_cells`, box.grid_cells),
        qualityWeights: r.intMap(`${path}.quality_weights`, box.quality_weights).map(([qualityId, weight]) => ({
          qualityId,
          weight,
        })),
        componentChance,
      },
    };
  });

  // 周期收购（#115）：系数为精确分数并约分，不假设万分比分母；品种池来自目录。
  let shop: ShopBuybackConfig | null = null;
  if (catalogMode) {
    const path = 'params.SHOP_BUYBACK';
    const buyback = r.obj(path, p('SHOP_BUYBACK'));
    for (const key of Object.keys(buyback)) if (!['refresh_seconds', 'rows', 'factors', 'source'].includes(key)) r.fail(`${path}.${key}`, '未知收购参数');
    provenance['shop.buyback'] = r.str(`${path}.source`, buyback.source);
    const factors: BuybackFactor[] = r.objects(`${path}.factors`, buyback.factors).map(([fpath, f]) => {
      for (const key of Object.keys(f)) if (!['num', 'den', 'weight'].includes(key)) r.fail(`${fpath}.${key}`, '未知系数字段');
      const ratio = { num: r.int(`${fpath}.num`, f.num), den: r.int(`${fpath}.den`, f.den) };
      if (!isRatio(ratio)) r.fail(fpath, '系数分母必须为正');
      return { ratio: isRatio(ratio) ? reduceRatio(ratio) : { num: 0, den: 1 }, weight: r.int(`${fpath}.weight`, f.weight) };
    });
    shop = {
      refreshMs: r.int(`${path}.refresh_seconds`, buyback.refresh_seconds) * 1000,
      rows: r.int(`${path}.rows`, buyback.rows),
      factors,
      activePool: [...purchasePoolIds(false)],
      compatPool: [...purchasePoolIds(true)],
    };
  }

  // 低价兜售（#117）：精确分数并约分；是否必须出现、是否等于 3/5 与整除由 check 校验。
  let lowPriceSale: GameConfig['lowPriceSale'] = null;
  if (LOW_PRICE_SALE_KEY in params) {
    const path = `params.${LOW_PRICE_SALE_KEY}`;
    const sale = r.obj(path, p(LOW_PRICE_SALE_KEY));
    for (const key of Object.keys(sale)) if (!['num', 'den', 'source'].includes(key)) r.fail(`${path}.${key}`, '未知回收参数');
    provenance['shop.lowPriceSale'] = r.str(`${path}.source`, sale.source);
    const ratio = { num: r.int(`${path}.num`, sale.num), den: r.int(`${path}.den`, sale.den) };
    if (!isRatio(ratio)) r.fail(path, '比例分母必须为正');
    lowPriceSale = { ratio: isRatio(ratio) ? reduceRatio(ratio) : { num: 0, den: 1 } };
  }

  // 客户域参数：NS §2.5 的项目默认候选；2a 读取来访调度、等候、冷却与候选偏好。
  const customerFlow = r.bool('params.CUSTOMER_FLOW_ENABLED', p('CUSTOMER_FLOW_ENABLED'));
  const customerRaw = r.obj('params.CUSTOMERS', p('CUSTOMERS'));
  const customerWeights = r.obj('params.CUSTOMERS.attribution_weights', customerRaw.attribution_weights);
  const candidates: CustomerCandidate[] = r.objects('params.CUSTOMERS.candidates', customerRaw.candidates).map(([path, candidate]) => ({
    key: r.str(`${path}.key`, candidate.key),
    name: r.str(`${path}.name`, candidate.name),
    preferenceFruitId: r.str(`${path}.preference_fruit_id`, candidate.preference_fruit_id),
  }));
  const customers: CustomerConfig = {
    capacity: r.int('params.CUSTOMERS.capacity', customerRaw.capacity),
    candidates,
    firstVisitMs: r.secondsRange('params.CUSTOMERS.first_visit_seconds', customerRaw.first_visit_seconds),
    repeatVisitMs: r.secondsRange('params.CUSTOMERS.repeat_visit_seconds', customerRaw.repeat_visit_seconds),
    waitMs: r.int('params.CUSTOMERS.wait_seconds', customerRaw.wait_seconds) * 1000,
    revisitCooldownMs: r.int('params.CUSTOMERS.revisit_cooldown_seconds', customerRaw.revisit_cooldown_seconds) * 1000,
    conversion: {
      recommend: r.bp('params.CUSTOMERS.recommend_bp', customerRaw.recommend_bp),
      // #141：随包旧配置（economy-1..3）没有购买参数，沿用项目默认 60%／匹配 80%，保证旧档重放仍可加载。
      purchase: r.bp('params.CUSTOMERS.purchase_bp', customerRaw.purchase_bp ?? 6000),
      purchaseMatched: r.bp('params.CUSTOMERS.purchase_matched_bp', customerRaw.purchase_matched_bp ?? 8000),
      gift: r.bp('params.CUSTOMERS.gift_bp', customerRaw.gift_bp),
      giftMatched: r.bp('params.CUSTOMERS.gift_matched_bp', customerRaw.gift_matched_bp),
    },
    attributionWeights: {
      public: r.int('params.CUSTOMERS.attribution_weights.public', customerWeights.public),
      joined: r.int('params.CUSTOMERS.attribution_weights.joined', customerWeights.joined),
      regular: r.int('params.CUSTOMERS.attribution_weights.regular', customerWeights.regular),
    },
  };
  provenance['customers.params'] = r.str('params.CUSTOMERS.source', customerRaw.source);

  const slotCount = n('COMPONENT_SLOTS');
  const normalRecycle = r.bool('params.NORMAL_RECYCLE_ENABLED', p('NORMAL_RECYCLE_ENABLED'));
  const warehouseCap = p('WAREHOUSE_CAP') === null ? null : r.int('params.WAREHOUSE_CAP', p('WAREHOUSE_CAP'));

  // B 方案参数：只检查存在与类型（保持与经济模拟同一份契约），A 不读取其值。
  r.arr('params.RECOVERY_BLOCK_SPENDING', p('RECOVERY_BLOCK_SPENDING'));
  for (const key of ['recovery.mode', 'recovery.target', 'recovery.cooldownMs', 'recovery.withholdBp', 'recovery.blockSpending']) {
    provenance[key] = RECOVERY_A_SOURCE;
  }

  const config: GameConfig = {
    id,
    version,
    key: `${id}@${version}`,
    schemaVersion,
    migratesFrom,
    isSample: typeof raw.sample_notice === 'string',
    currency: { moneyScale: n('MONEY_SCALE') },
    machine: {
      symbols,
      cells,
      bet: { min: n('MIN_BET'), max: n('MAX_BET_PER_SYMBOL'), coinMinor: n('BET_COIN_MINOR') },
      profiles,
      stopWeights: { profileId: defaultProfile, weights: [...(active?.weights ?? [])] },
      specialsEnabled: r.bool('params.SPECIAL_AWARDS_ENABLED', p('SPECIAL_AWARDS_ENABLED')),
      luck,
      scoreToFruit: { scoreValueMinor: n('SCORE_VALUE_MINOR'), remainderPolicy: 'per_fruit_minor_carry_redeemable' },
      pointSymbols,
    },
    fruits,
    orders: {
      poolCap: n('ORDER_POOL_CAP'),
      initialCount: n('ORDER_INITIAL_COUNT'),
      refillIntervalMs: n('ORDER_REFILL_SECONDS') * 1000,
      refillCount: n('ORDER_REFILL_COUNT'),
      activeCap: n('ORDER_ACTIVE_CAP'),
      offlineRefillCap: n('ORDER_OFFLINE_REFILL_CAP'),
      cancelForfeit: bpRatio(n('ORDER_CANCEL_FORFEIT_BP')),
      acceptReserveMinor: n('ORDER_ACCEPT_RESERVE'),
      templates,
    },
    boxes: { openMs: n('BOX_OPEN_SECONDS') * 1000, types: boxTypes },
    qualities,
    items,
    catalogId,
    shop,
    lowPriceSale,
    upgrades,
    components: {
      slots: Array.from({ length: slotCount }, (_, i) => `slot_${i + 1}`),
      stacking: r.bool('params.COMPONENT_DUPLICATE_STACK', p('COMPONENT_DUPLICATE_STACK')) ? 'stack' : 'unique_by_def',
      installFeeMinor: n('COMPONENT_INSTALL_FEE'),
      rtpCap: r.decimalRatio('params.COMPONENT_RTP_CAP', p('COMPONENT_RTP_CAP')),
      costBounds: r.bounds('params.COMPONENT_COST_BP_BOUNDS', p('COMPONENT_COST_BP_BOUNDS')),
      yieldBounds: r.bounds('params.COMPONENT_YIELD_BP_BOUNDS', p('COMPONENT_YIELD_BP_BOUNDS')),
    },
    customers,
    timerPolicy: {
      activeOrdersPausedIn: r.pauseContexts('params.ORDER_TIMER_PAUSE_CONTEXTS', p('ORDER_TIMER_PAUSE_CONTEXTS')),
      refillPausedIn: r.pauseContexts('params.REFILL_TIMER_PAUSE_CONTEXTS', p('REFILL_TIMER_PAUSE_CONTEXTS')),
    },
    features: {
      normalRecycle,
      // 目录版不设 100% 常驻道具收购：物品经周期收购（#115）或低价兜售（DR-012）出售。
      sellItemChannel: normalRecycle && !catalogMode,
      warehouseCap,
      customerFlow,
      publicOrders: params.PUBLIC_ORDERS_ENABLED === undefined ? false : r.bool('params.PUBLIC_ORDERS_ENABLED', params.PUBLIC_ORDERS_ENABLED),
    },
    recovery: {
      mode: 'A',
      threshold: n('RECOVERY_THRESHOLD'),
      target: n('MIN_BET') * n('BET_COIN_MINOR'),
      cooldownMs: RECOVERY_A.cooldownMs,
      withholdBp: RECOVERY_A.withholdBp,
      blockSpending: [...RECOVERY_A.blockSpending],
      includeInstalled: r.bool('params.RECOVERY_INCLUDE_INSTALLED', p('RECOVERY_INCLUDE_INSTALLED')),
    },
    startingState: { cash: n('START_CASH') },
    provenance,
  };

  return r.errors.length > 0 ? { ok: false, errors: r.errors } : { ok: true, config };
}
