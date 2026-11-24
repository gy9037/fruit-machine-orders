// 存档信封：格式、校验和、版本、配置标识、保存序号与写者身份（docs/plan/06-tech.md §8.1—§8.2、§8.6）。
// decodeEnvelope 是加载、导入与回读共用的唯一校验入口：格式 → 版本 → 校验和 → 迁移 → 配置 → 结构 → 不变量。

import { checkInvariants, createInitialState, fruitMigrationHolds, migrateCatalogRules, migrateFruitRules, migrateLuckRules, migrateMachineRules, migratePointRules, nextConfigHops } from '../domain';
import { isCalendarDate } from '../domain/daily-income';
import type {
  BoxSession,
  CustomerJoinEvidence,
  GameConfig,
  GameState,
  ItemInstance,
  LedgerReason,
  ModifierLayer,
  OrderSourceKind,
  OrderStatus,
  ProcessedCommand,
  ShopState,
  VisitEndReason,
  VisitStatus,
} from '../domain';
import { fnv1a32 } from './checksum';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS, migratePayload } from './migrations';
import type { MigrationTable } from './migrations';

export const SAVE_FORMAT = 'fmo-save';

export const SAVE_KEYS = {
  slotA: 'fmo:v1:slotA',
  slotB: 'fmo:v1:slotB',
  head: 'fmo:v1:head',
  settings: 'fmo:v1:settings',
  /** 加载失败的原始文本备份，最多保留 CORRUPT_BACKUP_CAP 份。 */
  corruptPrefix: 'fmo:v1:corrupt:',
  /** 导入前自动备份的当前档，最多保留 CORRUPT_BACKUP_CAP 份。 */
  backupPrefix: 'fmo:v1:backup:',
} as const;

export const CORRUPT_BACKUP_CAP = 3;

export type SlotName = 'A' | 'B';
export const slotKey = (slot: SlotName): string => (slot === 'A' ? SAVE_KEYS.slotA : SAVE_KEYS.slotB);

export interface WriterIdentity {
  /** 本标签页会话的写者 ID（每次页面加载随机生成）。 */
  writerId: string;
  /** 取得写者锁时 = 存档中已见最大代次 + 1；旧代次的提交被拒。 */
  writerGeneration: number;
}

export interface SaveEnvelope extends WriterIdentity {
  format: typeof SAVE_FORMAT;
  schemaVersion: number;
  gameVersion: string;
  configId: string;
  /**
   * 保存序号：每次提交 = 已见最大保存序号 + 1，严格单调。正常运行时随 state.seq 一同增长；
   * 导入或接管后的写入也保证新档胜出（项目决定，替代 06-tech §8.2 的 seq = state.seq）。
   */
  seq: number;
  /** Date.now()，仅展示。 */
  savedAt: number;
  /** payload 的 FNV-1a 32。 */
  checksum: string;
  /** JSON.stringify(GameState)。 */
  payload: string;
}

/** paused：合法旧档因规则缺口暂缓迁移（#103），不是损坏，不得删除或越过。 */
export type DecodeFailure = 'empty' | 'parse' | 'format' | 'too-new' | 'checksum' | 'migration' | 'config' | 'shape' | 'invariants' | 'paused';

export type HeaderResult = { ok: true; env: SaveEnvelope } | { ok: false; failure: DecodeFailure; detail: string };

/** 一次配置迁移步骤：fruit 四果（#103），catalog 目录收购（#115），machine 机台分账（#120），point 特殊积分（#141），luck G-LUCK。 */
export type ConfigMigrationStep = 'fruit' | 'catalog' | 'machine' | 'point' | 'luck';

export type Decoded =
  /**
   * configMigratedFrom：经配置迁移时为原配置 key，否则 null。configSteps：本次按顺序执行的配置迁移步骤，
   * 如 m1-economy-1 档为 ['fruit', 'catalog']，m1-economy-2 档为 ['catalog']。
   */
  | {
      ok: true;
      env: SaveEnvelope;
      state: GameState;
      migratedFrom: number | null;
      configMigratedFrom: string | null;
      configSteps: ConfigMigrationStep[];
    }
  | { ok: false; failure: DecodeFailure; detail: string; env: SaveEnvelope | null };

export interface DecodeContext {
  config: GameConfig;
  /** 随包旧配置；只有 config.migratesFrom 列出的才会用于迁移。 */
  legacyConfigs?: readonly GameConfig[];
  migrations?: MigrationTable;
  currentVersion?: number;
}

export function buildEnvelope(state: GameState, meta: { seq: number; savedAt: number; gameVersion: string; writer: WriterIdentity }): SaveEnvelope {
  const payload = JSON.stringify(state);
  return {
    format: SAVE_FORMAT,
    schemaVersion: state.schemaVersion,
    gameVersion: meta.gameVersion,
    configId: state.configId,
    seq: meta.seq,
    savedAt: meta.savedAt,
    checksum: fnv1a32(payload),
    writerId: meta.writer.writerId,
    writerGeneration: meta.writer.writerGeneration,
    payload,
  };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNat = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

/** 只校验信封外层（格式、版本上限、校验和）；不解析 payload。回读与写者代次检查使用。 */
export function readHeader(text: string | null, currentVersion = CURRENT_SCHEMA_VERSION): HeaderResult {
  if (text === null) return { ok: false, failure: 'empty', detail: '无存档' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, failure: 'parse', detail: 'JSON 解析失败（可能被截断）' };
  }
  if (!isObj(raw) || raw.format !== SAVE_FORMAT) return { ok: false, failure: 'format', detail: '不是 fmo-save 存档' };
  if (!isNat(raw.schemaVersion) || raw.schemaVersion < 1) return { ok: false, failure: 'format', detail: 'schemaVersion 无效' };
  if (raw.schemaVersion > currentVersion) {
    return { ok: false, failure: 'too-new', detail: `存档版本 v${raw.schemaVersion} 高于当前 v${currentVersion}，请更新游戏` };
  }
  for (const k of ['seq', 'savedAt', 'writerGeneration'] as const) {
    if (!isNat(raw[k])) return { ok: false, failure: 'format', detail: `${k} 无效` };
  }
  for (const k of ['gameVersion', 'configId', 'checksum', 'writerId', 'payload'] as const) {
    if (typeof raw[k] !== 'string') return { ok: false, failure: 'format', detail: `${k} 缺失` };
  }
  const env = raw as unknown as SaveEnvelope;
  if (fnv1a32(env.payload) !== env.checksum) return { ok: false, failure: 'checksum', detail: '校验和不符（存档损坏）' };
  return { ok: true, env };
}

/** v3 待接待来访的等候时间必须先按当前配置上限校验；迁移会把该字段改写为 null。 */
function v3WaitingTimingError(payload: unknown, waitMs: number): string | null {
  if (!isObj(payload) || !isObj(payload.customers) || !isObj(payload.customers.visits)) return null;
  for (const [id, visit] of Object.entries(payload.customers.visits)) {
    if (!isObj(visit) || visit.status !== 'waiting') continue;
    if (typeof visit.remainingMs === 'number' && visit.remainingMs > waitMs) {
      return `v3 待接待来访 ${id} 的 remainingMs 超过配置等候上限`;
    }
  }
  return null;
}

export function decodeEnvelope(text: string | null, ctx: DecodeContext): Decoded {
  const current = ctx.currentVersion ?? CURRENT_SCHEMA_VERSION;
  const header = readHeader(text, current);
  if (!header.ok) return { ...header, env: null };
  const { env } = header;
  const bad = (failure: DecodeFailure, detail: string): Decoded => ({ ok: false, failure, detail, env });

  let payload: unknown;
  try {
    payload = JSON.parse(env.payload);
  } catch {
    return bad('parse', 'payload 解析失败');
  }
  if (!isObj(payload) || payload.schemaVersion !== env.schemaVersion) return bad('format', 'payload.schemaVersion 与信封不一致');
  // v3→v4 会把 waiting.remainingMs 改写为 null；改写前用当前配置的上限拒绝旧档异常。
  if (env.schemaVersion === 3) {
    const timing = v3WaitingTimingError(payload, ctx.config.customers.waitMs);
    if (timing !== null) return bad('migration', timing);
  }
  const migrated = migratePayload(payload, env.schemaVersion, current, ctx.migrations ?? MIGRATIONS);
  if (!migrated.ok) return bad('migration', migrated.detail);
  const value = migrated.value;
  if (!isObj(value) || value.schemaVersion !== current) return bad('migration', '迁移后 schemaVersion 不是当前版本');

  if (env.configId === ctx.config.key && value.configId === ctx.config.key) {
    const checked = checkState(value, ctx.config, env.schemaVersion);
    if (!checked.ok) return bad(checked.failure, checked.detail);
    return { ok: true, env, state: checked.state, migratedFrom: migrated.steps > 0 ? env.schemaVersion : null, configMigratedFrom: null, configSteps: [] };
  }

  // 配置变化不重算旧结果。只有当前配置声明可迁移、且随包带有沿途旧配置时，才按配置链逐跳迁移：
  // 先按起点旧配置证明原档自洽，每跳迁移后按该跳目标配置复核；其余跨配置按不可加载处理并保留原档。
  const chain = configChain(env.configId, value.configId, ctx);
  if (chain === null) return bad('config', `存档配置 ${env.configId} 与当前配置 ${ctx.config.key} 不一致`);
  const start = chain[0]!;
  const before = checkState(value, start, env.schemaVersion);
  if (!before.ok) return bad(before.failure, `旧配置 ${start.key} 下原档无效：${before.detail}`);
  let state = before.state;
  const steps: ConfigMigrationStep[] = [];
  for (let i = 1; i < chain.length; i++) {
    const from = chain[i - 1]!;
    const to = chain[i]!;
    // #141 R5B：两侧都已是机台分账、仅特殊符号奖励方式改变时走积分步；否则沿用原判定（catalog／machine／fruit）。
    const pointOnly =
      from.upgrades !== null && to.upgrades !== null && JSON.stringify(from.machine.pointSymbols) !== JSON.stringify(to.machine.pointSymbols);
    const luckOnly = from.machine.specialsEnabled !== to.machine.specialsEnabled;
    const step: ConfigMigrationStep = luckOnly
      ? 'luck'
      : pointOnly
        ? 'point'
        : from.shop === null && to.shop !== null
          ? 'catalog'
          : from.upgrades === null && to.upgrades !== null
            ? 'machine'
            : 'fruit';
    const label =
      step === 'luck'
        ? 'G-LUCK 特殊奖规则迁移'
        : step === 'point'
          ? '特殊符号积分规则迁移'
          : step === 'catalog'
            ? '目录收购规则迁移'
            : step === 'machine'
              ? '机台分账与组件升级迁移'
              : '四果规则迁移';
    if (step === 'fruit') {
      // 合法但受影响的旧客户档：整档暂缓迁移，原文不动（#103 修复 P1-1）。偏好已由玩家了解，可在说明中写出。
      const holds = fruitMigrationHolds(state, to);
      if (holds.length > 0) {
        const who = holds.map((h) => `${h.name}（${h.customerId}，已知偏好 ${h.fruitId}）`).join('、');
        return bad('paused', `四果规则迁移暂缓：已入群客户 ${who} 的偏好水果不再产出，续接方案未定；原存档未改动，可导出原文`);
      }
    }
    let moved: { ok: true; state: GameState } | { ok: false; detail: string };
    try {
      moved =
        step === 'luck'
          ? migrateLuckRules(state, from, to)
          : step === 'point'
            ? migratePointRules(state, from, to)
            : step === 'catalog'
              ? migrateCatalogRules(state, from, to)
              : step === 'machine'
                ? migrateMachineRules(state, from, to)
                : migrateFruitRules(state, from, to);
    } catch (e) {
      return bad('migration', `${label}异常：${e instanceof Error ? e.message : String(e)}`);
    }
    if (!moved.ok) return bad('migration', `${label}失败：${moved.detail}`);
    const after = checkState(moved.state as unknown as Record<string, unknown>, to);
    if (!after.ok) return bad(after.failure, `${label}后无效：${after.detail}`);
    state = after.state;
    steps.push(step);
  }
  return { ok: true, env, state, migratedFrom: migrated.steps > 0 ? env.schemaVersion : null, configMigratedFrom: start.key, configSteps: steps };
}

/**
 * 从存档配置到当前配置的迁移链 [起点旧配置, …, 当前配置]。只用当前配置 migrates_from 列出且随包的旧配置：
 * 下一跳是声明可从当前节点迁入的随包旧配置中的最近一跳（nextConfigHops，必须唯一），没有时直接到当前配置。找不到起点、歧义或成环返回 null。
 */
function configChain(envConfigId: string, payloadConfigId: unknown, ctx: DecodeContext): GameConfig[] | null {
  if (envConfigId !== payloadConfigId || !ctx.config.migratesFrom.includes(envConfigId)) return null;
  const bundled = (ctx.legacyConfigs ?? []).filter((c) => ctx.config.migratesFrom.includes(c.key));
  let cursor = bundled.find((c) => c.key === envConfigId);
  if (cursor === undefined) return null;
  const chain: GameConfig[] = [cursor];
  for (;;) {
    const from: GameConfig = cursor;
    const hops = nextConfigHops(bundled, from.key);
    if (hops.length > 1) return null;
    const hop = hops[0];
    if (hop === undefined) {
      chain.push(ctx.config);
      return chain;
    }
    if (chain.includes(hop)) return null;
    chain.push(hop);
    cursor = hop;
  }
}

type StateCheck = { ok: true; state: GameState } | { ok: false; failure: 'shape' | 'invariants'; detail: string };

/** 读档时判断存档是否损坏的同一套校验。提交前也直接调用它，不另写一份。 */
export function checkState(value: Record<string, unknown>, config: GameConfig, sourceSchema?: number): StateCheck {
  const shape = stateShapeErrors(value, config);
  if (shape.length > 0) return { ok: false, failure: 'shape', detail: shape.slice(0, 5).join('；') };
  const state = value as unknown as GameState;
  let violations: string[];
  try {
    violations = checkInvariants(state, config);
    // Validate the original pre-v14 pool contract before admitting the new retained archive semantics.
    if (sourceSchema !== undefined && sourceSchema < 14 && state.orders.offered.length > config.orders.poolCap) violations.push('旧版本待接订单超过 ORDER_POOL_CAP');
  } catch (e) {
    violations = [`不变量检查异常：${e instanceof Error ? e.message : String(e)}`];
  }
  if (violations.length > 0) return { ok: false, failure: 'invariants', detail: violations.slice(0, 5).join('；') };
  return { ok: true, state };
}

/** 固定字段的对象路径；动态键对象（水果、物品、订单表等）只检查类型，由不变量检查引用。 */
const FIXED_PATHS = ['', 'wallet', 'inventory', 'machine', 'orders', 'customers', 'timers', 'counters', 'stats', 'flags', 'community'] as const;
const ARRAY_PATHS = ['ledger', 'processedCommands', 'orders.offered', 'orders.active', 'orders.history'] as const;

function at(root: unknown, path: string): unknown {
  if (path === '') return root;
  return path.split('.').reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), root);
}

/** 缺字段／多字段／类型错误：与当前版本新档的字段集合逐层比对。 */
export function stateShapeErrors(raw: unknown, config: GameConfig): string[] {
  const template = createInitialState({ sessionId: 'shape', seed: [1, 2, 3, 4], config }) as unknown;
  const errors: string[] = [];
  for (const path of FIXED_PATHS) {
    const want = at(template, path);
    const got = at(raw, path);
    const label = path === '' ? 'GameState' : path;
    if (!isObj(got)) {
      errors.push(`${label} 缺失或不是对象`);
      continue;
    }
    if (!isObj(want)) continue;
    for (const k of Object.keys(want)) {
      // 新档中为 null 的字段（pendingSpin、boxes 等）可空，其余必须非空且类型一致。
      if (!(k in got)) errors.push(`${label}.${k} 缺失`);
      else if (want[k] !== null && `${path}.${k}` !== 'flags.tutorialItemId' && (got[k] === null || typeof got[k] !== typeof want[k])) errors.push(`${label}.${k} 类型错误`);
    }
    for (const k of Object.keys(got)) if (!(k in want)) errors.push(`${label}.${k} 不是当前版本字段`);
  }
  for (const path of ARRAY_PATHS) if (!Array.isArray(at(raw, path))) errors.push(`${path} 不是数组`);
  for (const path of [
    'inventory.fruits',
    'inventory.remainders',
    'inventory.items',
    'machine.bets',
    'machine.slots',
    'orders.byId',
    'customers.byId',
    'customers.visits',
  ]) {
    if (!isObj(at(raw, path))) errors.push(`${path} 不是对象`);
  }
  if (errors.length === 0) NESTED(raw, 'GameState', errors);
  return errors;
}

// ── 嵌套结构：动态表条目、枚举与判别联合（加载、导入与回读共用；配置引用由不变量检查） ──

type Check = (x: unknown, path: string, out: string[]) => void;

const str: Check = (x, p, o) => {
  if (typeof x !== 'string') o.push(`${p} 不是字符串`);
};
const num: Check = (x, p, o) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) o.push(`${p} 不是有限数`);
};
const nat: Check = (x, p, o) => {
  if (!Number.isSafeInteger(x) || (x as number) < 0) o.push(`${p} 必须是非负整数`);
};
const posInt: Check = (x, p, o) => {
  if (!Number.isSafeInteger(x) || (x as number) <= 0) o.push(`${p} 必须是正整数`);
};
const bool: Check = (x, p, o) => {
  if (typeof x !== 'boolean') o.push(`${p} 不是布尔值`);
};
const nullable =
  (c: Check): Check =>
  (x, p, o) => {
    if (x !== null) c(x, p, o);
  };
/** 枚举：Record 保证与领域类型的取值逐一对应。 */
const oneOf =
  <T extends string>(values: Record<T, true>): Check =>
  (x, p, o) => {
    if (typeof x !== 'string' || !Object.hasOwn(values, x)) o.push(`${p} 取值 ${JSON.stringify(x)} 无效`);
  };
const arrayOf =
  (c: Check): Check =>
  (x, p, o) => {
    if (!Array.isArray(x)) o.push(`${p} 不是数组`);
    else x.forEach((v, i) => c(v, `${p}[${i}]`, o));
  };
const recordOf =
  (c: Check): Check =>
  (x, p, o) => {
    if (!isObj(x)) o.push(`${p} 不是对象`);
    else for (const [k, v] of Object.entries(x)) c(v, `${p}.${k}`, o);
  };
/** 固定字段对象：缺字段、多字段均报错。 */
const obj =
  (fields: Record<string, Check>): Check =>
  (x, p, o) => {
    if (!isObj(x)) {
      o.push(`${p} 不是对象`);
      return;
    }
    for (const [k, c] of Object.entries(fields)) {
      if (!(k in x)) o.push(`${p}.${k} 缺失`);
      else c(x[k], `${p}.${k}`, o);
    }
    for (const k of Object.keys(x)) if (!(k in fields)) o.push(`${p}.${k} 不是当前版本字段`);
  };
/** 判别联合：按 tag 字段选择分支。 */
const union =
  (tag: string, variants: Record<string, Record<string, Check>>): Check =>
  (x, p, o) => {
    const t = isObj(x) ? x[tag] : undefined;
    if (typeof t !== 'string' || !Object.hasOwn(variants, t)) {
      o.push(`${p}.${tag} 取值 ${JSON.stringify(t)} 无效`);
      return;
    }
    obj({ [tag]: str, ...variants[t] })(x, p, o);
  };
/** 部分字段：只检查列出的键（其余由上层模板比对负责）。 */
const fields =
  (spec: Record<string, Check>): Check =>
  (x, p, o) => {
    if (!isObj(x)) return;
    for (const [k, c] of Object.entries(spec)) c(x[k], `${p}.${k}`, o);
  };

const ORDER_STATUS: Record<OrderStatus, true> = { offered: true, active: true, delivered: true, expired: true, rejected: true, cancelled: true };
const ORDER_SOURCE_KIND: Record<OrderSourceKind, true> = { public: true, customer: true };
const VISIT_STATUS: Record<VisitStatus, true> = { waiting: true, ended: true };
const VISIT_END_REASON: Record<VisitEndReason, true> = { converted: true, declined: true, dismissed: true, expired: true };
const JOIN_METHOD: Record<CustomerJoinEvidence['method'], true> = { gift: true, recommend: true, purchase: true };
const BOX_STATUS: Record<BoxSession['status'], true> = { opening: true, revealing: true, done: true };
const ITEM_KIND: Record<ItemInstance['kind'], true> = { junk: true, component: true, material: true };
const SHOP_POOL: Record<ShopState['pool'], true> = { active: true, compat: true };
const ITEM_LOCATION: Record<ItemInstance['location'], true> = { warehouse: true, installed: true, box: true };
const RESULT_CODE: Record<ProcessedCommand['resultCode'], true> = { ok: true, rejected: true, unknown: true };
const MODIFIER_LAYER: Record<ModifierLayer, true> = { cost: true, credit_cost: true, weight: true, yield: true, recycle: true, order_reward: true, reveal: true };
const LEDGER_REASON: Record<LedgerReason, true> = {
  repair_reclaim: true,
  bet: true,
  sell_fruit: true,
  sell_remainder: true,
  sell_item: true,
  shop_buyback: true,
  order_reward: true,
  order_penalty: true,
  freeze: true,
  unfreeze: true,
  box_purchase: true,
  recovery: true,
  daily_income: true,
  task_reward: true,
  machine_insert: true,
  machine_withdraw: true,
  customer_purchase: true,
  community_sale: true,
  campaign_fee: true,
  machine_upgrade: true,
  debug: true,
};

const SPIN_FIELDS: Record<string, Check> = {
  spinId: str,
  cost: num,
  credit: nullable(obj({ bet: num, rate: obj({ num: num, den: num }) })),
  betSnapshot: recordOf(num),
  configId: str,
  componentSnapshot: arrayOf(str),
  stops: arrayOf(num),
  luck: nullable(
    obj({
      triggered: bool,
      giftCount: num,
      ateMain: bool,
      lamps: arrayOf(obj({ cellIndex: num, result: oneOf({ payout: true, empty: true, eaten: true }) })),
      playId: oneOf({ eat: true, gift1: true, gift2: true, gift3: true, train: true }),
    }),
  ),
  base: arrayOf(obj({ cellIndex: num, symbolId: str, bet: num, multiplier: num, rawScore: num })),
  valueAfterModifiers: recordOf(num),
  fruitGrant: recordOf(num),
  newRemainders: recordOf(num),
  pointGrant: num,
  modifiersApplied: arrayOf(obj({ itemId: str, defId: str, layer: oneOf(MODIFIER_LAYER), ratio: obj({ num: num, den: num }), symbolId: nullable(str) })),
  weights: nullable(obj({ base: arrayOf(num), effective: arrayOf(num) })),
  rule: obj({
    ruleVersion: str,
    profile: oneOf({ classic: true, mixed: true }),
    pilot: bool,
    weightProfileId: str,
    mainOutcome: oneOf({ normal: true, luck: true }),
    mainWeights: arrayOf(num),
    luckWeights: nullable(obj({ eat: num, gift1: num, gift2: num, gift3: num, train: num })),
    giftWeights: nullable(arrayOf(num)),
    trainStartWeights: nullable(arrayOf(num)),
    train: nullable(obj({ start: num, route: arrayOf(num) })),
    settlementId: str,
  }),
};

const ORDER: Check = obj({
  id: str,
  templateId: str,
  status: oneOf(ORDER_STATUS),
  sourceKind: oneOf(ORDER_SOURCE_KIND),
  customerId: nullable(str),
  demands: arrayOf(union('kind', { fruit: { fruitId: str, qty: num }, item: { defId: str, qty: num } })),
  reward: num,
  penalty: num,
  durationMs: num,
  remainingMs: nullable(num),
  frozenAmount: num,
});

const REPAIR_REF = obj({ commandId: str, ref: str, seq: num });
const ITEM_SOURCE = union('kind', { box: { boxId: str }, tutorial: {} });
const REPAIR_ITEM = obj({ id: str, defId: str, kind: oneOf(ITEM_KIND), quality: str, location: oneOf(ITEM_LOCATION), slot: nullable(str), source: ITEM_SOURCE, upgrade: nullable(obj({ pathId: str, level: num })) });
const REPAIR_PART = obj({
  origin: nullable(obj({ itemId: str, defId: str, quality: str, source: ITEM_SOURCE })),
  holding: union('status', { unissued: {}, owned: {}, consumed: { repair: REPAIR_REF }, custody: { receipt: obj({ item: REPAIR_ITEM, sale: REPAIR_REF, channel: oneOf({ lowprice: true, buyback: true }), round: nullable(num), receivedMinor: num, cycle: num }) } }),
  sales: num, reclaims: num, soldMinor: num, reclaimedMinor: num, lastReclaim: nullable(REPAIR_REF),
});
const CALIBRATION_SNAPSHOT = obj({ id: str, start: REPAIR_REF, paidValue: obj({ num, den: num }), bet: num, rate: obj({ num, den: num }), grant: obj({ fruitId: str, qty: num }) });
const TUTORIAL_SPIN = obj({ start: REPAIR_REF, spinId: str, bet: num, rate: obj({ num, den: num }), grant: obj({ fruitId: str, qty: num }), complete: nullable(REPAIR_REF) });
const TUTORIAL_SALE = obj({ sale: REPAIR_REF, fruitId: str, qty: num, amountMinor: num });
const REPAIR_BOX = nullable(obj({ boxId: str, purchase: REPAIR_REF, paidMinor: num, itemIds: arrayOf(str), completedSeq: nullable(num) }));
const TEACHING_INSERT = nullable(obj({ transaction: REPAIR_REF, amountMinor: num }));
/** v1（旧三部位+校准）与 v2（R5A 单配件+真实首抽）分别严格校验字段；旧档读取路径保留。 */
const FIRST_REPAIR: Check = (x, p, o) => {
  if (!isObj(x)) {
    o.push(`${p} 不是对象`);
    return;
  }
  if (x.mode === 'legacy') {
    obj({ mode: oneOf({ legacy: true }), version: num, fromSchema: num, fromConfigId: str, atSeq: num })(x, p, o);
    return;
  }
  if (x.mode !== 'required') {
    o.push(`${p}.mode 取值 ${JSON.stringify(x.mode)} 无效`);
    return;
  }
  const parts = obj({ power: REPAIR_PART, drive: REPAIR_PART, dispense: REPAIR_PART });
  if (x.version === 1) {
    obj({ mode: oneOf({ required: true }), version: num, parts, box: REPAIR_BOX, teachingInsert: TEACHING_INSERT,
      calibration: union('status', { 'not-started': {}, pending: { snapshot: CALIBRATION_SNAPSHOT }, completed: { snapshot: CALIBRATION_SNAPSHOT, complete: REPAIR_REF } }),
      selfTaste: oneOf({ 'not-enabled': true }) })(x, p, o);
    return;
  }
  if (x.version === 2) {
    obj({ mode: oneOf({ required: true }), version: num, parts, box: REPAIR_BOX, teachingInsert: TEACHING_INSERT,
      teachingSpin: nullable(TUTORIAL_SPIN), teachingSale: nullable(TUTORIAL_SALE), selfTaste: oneOf({ 'not-enabled': true }) })(x, p, o);
    return;
  }
  o.push(`${p}.version 取值 ${JSON.stringify(x.version)} 无效`);
};
const TASK_COUNTERS = obj({ spins: num, fruits: num, fruitSpins: num, orders: num, boxes: num, workshop: num, reception: num });
const GROWTH_FACT = nullable(obj({ eventId: str, seq: num, businessMs: num }));
const GROWTH_EVAL = nullable(obj({
  businessMs: num, full: bool, producedMinor: num, soldMinor: num, flowBp: nullable(num), fundsMinor: num,
  produceMet: bool, sellMet: bool, flowMet: bool, fundsMet: bool, allMet: bool,
}));
const GROWTH_STAGE = oneOf({ R1: true, R2: true, R3: true, R4: true });
const GROWTH_STATE: Check = obj({
  ruleVersion: oneOf({ 'retail-v1': true }),
  pilotConfigId: oneOf({ 'm1-goals-proposal-1': true }),
  pilot: bool,
  anchorSeq: nullable(num),
  r1Spin: GROWTH_FACT,
  r1Sale: GROWTH_FACT,
  r1Visit: GROWTH_FACT,
  r1Goal: GROWTH_FACT,
  stageR1: GROWTH_FACT,
  stageR2: GROWTH_FACT,
  stageR3: GROWTH_FACT,
  stageR4: GROWTH_FACT,
  claimedFamilies: arrayOf(str),
  tracked: nullable(GROWTH_STAGE),
  introDismissed: bool,
  stageNoticesSeen: arrayOf(oneOf({ R4: true })),
  legacyLifetime: bool,
  excludedFruit: recordOf(num),
  businessMs: num,
  samples: arrayOf(obj({ kind: oneOf({ produce: true, sell: true }), valueMinor: num, businessMs: num, eventId: str, qtyByFruit: recordOf(num) })),
  live: GROWTH_EVAL,
  best: GROWTH_EVAL,
  visitConversations: arrayOf(str),
  machineLevelPeak: num,
  componentLevelPeak: num,
  loadoutSpinIds: arrayOf(str),
  campaignBuyerIds: arrayOf(str),
  paidOpportunities: recordOf(arrayOf(str)),
  campaignPaymentReservedMinor: num,
  seenHookIds: arrayOf(str),
  paidFruitBaseMinor: num,
  equippedFruit: recordOf(nat),
  paidOrderCount: nat,
  existingBuyerPurchases: nat,
  equippedSaleMinor: nat,
  surplusSoldQty: nat,
  nonTeachingSpins: nat,
});
const DAILY_TEMPLATE = oneOf({
  sell_any: true, fulfil: true, revisit: true, repeat_sale: true, equipped_sale: true, clear_surplus: true, independent_spin: true,
});
const DAILY_SEED: Check = (x, p, o) => {
  if (x === null) return;
  const bad = !isObj(x) || x.algo !== 'sfc32' || !Array.isArray(x.s) || x.s.length !== 4
    || x.s.some((n) => !Number.isSafeInteger(n) || (n as number) < 0 || (n as number) > 0xffff_ffff);
  if (bad) o.push(`${p} 随机状态无效`);
};
const NESTED: Check = fields({
  tasks: obj({
    lifetime: TASK_COUNTERS,
    daily: obj({ day: nullable(str), counters: TASK_COUNTERS, claimed: arrayOf(str) }),
    claimed: arrayOf(str),
    guide: bool,
    peaks: obj({ joined: num, level: num, slots: num }),
    dailies: obj({
      ruleVersion: oneOf({ 'dailies-v1': true }),
      day: nullable(str),
      stage: nullable(GROWTH_STAGE),
      seed: DAILY_SEED,
      cards: arrayOf(obj({
        id: str,
        template: DAILY_TEMPLATE,
        target: posInt,
        rewardCoins: nat,
        baseline: nat,
        goal: nat,
      })),
      recentDays: arrayOf(obj({ day: str, templates: arrayOf(DAILY_TEMPLATE) })),
      legacyOpen: bool,
      claimed: arrayOf(str),
    }),
    legacyDailyPending: arrayOf(obj({ day: str, taskId: str, rewardCoins: nat })),
    legacyDailyClaimed: arrayOf(str),
    carriedDailies: arrayOf(obj({
      day: str,
      id: str,
      template: DAILY_TEMPLATE,
      rewardCoins: nat,
      stage: GROWTH_STAGE,
    })),
    carriedClaimed: arrayOf(str),
  }),
  growth: GROWTH_STATE,
  community: obj({
    pilotConfigId: oneOf({ 'm1-growth-systems-candidate-2': true }),
    pilot: bool,
    members: recordOf(obj({
      id: str,
      kind: oneOf({ named: true, ordinary: true }),
      originKind: oneOf({ named: true, campaign: true, revisit: true, fixture: true }),
      campaignId: nullable(str),
      inviteIndex: nullable(num),
      name: str,
      inCommunity: bool,
      paidPurchases: num,
      lastOfferedAtBusinessMs: nullable(num),
      dissatisfaction: num,
      firstDemandProtectionUsed: bool,
      serviceNote: str,
      leftNote: str,
      campaignReadyAtBusinessMs: nullable(num),
      misses: arrayOf(obj({ fruitId: str, qty: posInt })),
      coupons: arrayOf(obj({
        id: str,
        kind: oneOf({ 'first-order': true, revisit: true }),
        campaignId: str,
        discountBp: nat,
        expiresAtBusinessMs: nat,
        status: oneOf({ open: true, locked: true, used: true, expired: true }),
        opportunityId: nullable(str),
      })),
      rewards: arrayOf(obj({
        id: str,
        campaignId: str,
        fruitId: str,
        qty: posInt,
        status: oneOf({ reserved: true, payable: true, released: true, paid: true }),
      })),
    })),
    opportunities: recordOf(obj({
      id: str,
      memberId: str,
      kind: oneOf({ reservation: true, ordinary: true, campaign: true, revisit: true }),
      status: oneOf({ pending: true, accepted: true, delivered: true, failed: true, cancelled: true, expired: true, rejected: true }),
      orderId: nullable(str),
      visibleAtBusinessMs: nat,
      pendingExpiresAtBusinessMs: nat,
      acceptedAtBusinessMs: nullable(nat),
      fulfillExpiresAtBusinessMs: nullable(nat),
      legacy: bool,
      serviceRecorded: bool,
      blockedUntilBusinessMs: nullable(nat),
      demands: arrayOf(union('kind', { fruit: { fruitId: str, qty: posInt }, item: { defId: str, qty: posInt } })),
      priceMinor: nat,
      baseValueMinor: nat,
      couponId: nullable(str),
    })),
    openIds: arrayOf(str),
    ordinaryElapsedMs: nat,
    reservationBudget: nat,
    ordinaryBudget: nat,
    turn: oneOf({ reservation: true, ordinary: true }),
    campaign: nullable(obj({
      id: str,
      kind: oneOf({ 'bring-new': true, revisit: true }),
      referrerId: str,
      targetMemberId: nullable(str),
      startedAtBusinessMs: nat,
      endsAtBusinessMs: nat,
      nextInviteAtBusinessMs: nat,
      invitesSent: nat,
      slots: posInt,
      reservedApples: nat,
      deferredInvites: nat,
      sentAtBusinessMs: arrayOf(nat),
      status: oneOf({ active: true, stopped: true, ended: true }),
    })),
    inviteRng: (x, p, o) => {
      if (x === null) return;
      const bad = !isObj(x) || x.algo !== 'sfc32' || !Array.isArray(x.s) || x.s.length !== 4
        || x.s.some((n) => !Number.isSafeInteger(n) || (n as number) < 0 || (n as number) > 0xffff_ffff);
      if (bad) o.push(`${p} 随机状态无效`);
    },
    opportunitySerial: num,
    ordinarySerial: num,
  }),
  firstRepair: FIRST_REPAIR,
  inventory: fields({
    fruits: recordOf(num),
    remainders: recordOf(num),
    items: recordOf(
      obj({
        id: str,
        defId: str,
        kind: oneOf(ITEM_KIND),
        quality: str,
        location: oneOf(ITEM_LOCATION),
        slot: nullable(str),
        source: union('kind', { box: { boxId: str }, tutorial: {} }),
        upgrade: nullable(obj({ pathId: str, level: num })),
      }),
    ),
  }),
  machine: fields({
    bets: recordOf(num),
    slots: recordOf(nullable(str)),
    pendingSpin: nullable(obj(SPIN_FIELDS)),
    lastSpin: nullable(obj({ ...SPIN_FIELDS, completedSeq: num })),
    awardCounts: obj({
      symbols: recordOf(obj({ small: num, big: num })),
      luck: num,
    }),
    credit: nullable(obj({ value: obj({ num: num, den: num }) })),
    level: num,
    ruleProfile: oneOf({ classic: true, mixed: true }),
    upgradeTxnId: nullable(str),
  }),
  orders: fields({
    offered: arrayOf(str),
    active: arrayOf(str),
    history: arrayOf(str),
    byId: recordOf(ORDER),
  }),
  customers: fields({
    started: bool,
    rng: obj({
      visitor: obj({ algo: str, s: arrayOf(num) }),
      conversion: obj({ algo: str, s: arrayOf(num) }),
    }),
    nextVisitAtMs: num,
    byId: recordOf(
      obj({
        id: str,
        candidateKey: nullable(str),
        name: str,
        cooldownUntilMs: num,
        preference: obj({ fruitId: str, discovered: bool, discoveredByVisitId: nullable(str) }),
        joined: nullable(obj({ visitId: str, seq: num, method: oneOf(JOIN_METHOD) })),
        fulfillment: obj({
          deliveredOrders: num,
          firstDeliveredOrderId: nullable(str),
          lastDeliveredOrderId: nullable(str),
        }),
      }),
    ),
    visits: recordOf(
      obj({
        id: str,
        customerId: str,
        status: oneOf(VISIT_STATUS),
        remainingMs: nullable(num),
        interaction: nullable(
          union('kind', {
            gift: { fruitId: str, qty: num, converted: bool },
            recommend: { converted: bool },
            purchase: { fruitId: str, qty: num, bought: bool, priceMinor: num, converted: bool },
          }),
        ),
        endReason: nullable(oneOf(VISIT_END_REASON)),
      }),
    ),
    activeVisitId: nullable(str),
  }),
  boxes: nullable(
    obj({
      boxId: str,
      boxTypeId: str,
      pricePaid: num,
      layout: obj({ w: num, h: num }),
      entries: arrayOf(obj({ itemId: str, cells: obj({ x: num, y: num, w: num, h: num }), revealMs: num })),
      revealIndex: num,
      revealElapsedMs: num,
      status: oneOf(BOX_STATUS),
    }),
  ),
  shop: nullable(
    obj({
      pool: oneOf(SHOP_POOL),
      rng: obj({ algo: str, s: arrayOf(num) }),
      deck: arrayOf(str),
      round: num,
      rows: arrayOf(obj({ defId: str, factor: obj({ num: num, den: num }), unitPrice: num, quota: num, remaining: num })),
      elapsedMs: num,
    }),
  ),
  ledger: arrayOf(obj({ seq: num, delta: num, reason: oneOf(LEDGER_REASON), refId: str })),
  processedCommands: arrayOf(
    obj({
      commandId: str,
      type: str,
      seq: num,
      paramsHash: str,
      resultCode: oneOf(RESULT_CODE),
      resultRef: nullable(str),
      rejectReason: nullable(str),
    }),
  ),
  flags: fields({
    debugTainted: bool,
    dailyIncomeDate: nullable((x, p, o) => { if (!isCalendarDate(x)) o.push(`${p} 不是有效日期 YYYY-MM-DD`); }),
    tutorialItemId: nullable(str),
    firstUpgradeCompleted: bool,
    fruitRuleMigration: nullable(
      obj({
        fromConfigId: str,
        toConfigId: str,
        atSeq: num,
        releasedFrozen: num,
        withdrawnOrders: arrayOf(ORDER),
        preferenceUpdates: arrayOf(obj({ customerId: str, candidateKey: str, from: str, to: str, discovered: bool })),
      }),
    ),
    catalogMigration: nullable(
      obj({
        fromConfigId: str,
        toConfigId: str,
        atSeq: num,
        pool: oneOf(SHOP_POOL),
        legacyJunkItems: num,
        legacyJunkOrders: num,
      }),
    ),
    pointRuleMigration: nullable(
      obj({ fromConfigId: str, toConfigId: str, atSeq: num, fromPointSymbols: arrayOf(str), toPointSymbols: arrayOf(str) }),
    ),
    machineMigration: nullable(
      obj({
        fromConfigId: str,
        toConfigId: str,
        atSeq: num,
        components: num,
        legacyComponents: num,
      }),
    ),
  }),
});
