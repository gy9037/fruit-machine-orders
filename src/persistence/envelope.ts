// 存档信封：格式、校验和、版本、配置标识、保存序号与写者身份（docs/plan/06-tech.md §8.1—§8.2、§8.6）。
// decodeEnvelope 是加载、导入与回读共用的唯一校验入口：格式 → 版本 → 校验和 → 迁移 → 配置 → 结构 → 不变量。

import { checkInvariants, createInitialState } from '../domain';
import type { GameConfig, GameState } from '../domain';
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

export type DecodeFailure = 'empty' | 'parse' | 'format' | 'too-new' | 'checksum' | 'migration' | 'config' | 'shape' | 'invariants';

export type HeaderResult = { ok: true; env: SaveEnvelope } | { ok: false; failure: DecodeFailure; detail: string };

export type Decoded =
  | { ok: true; env: SaveEnvelope; state: GameState; migratedFrom: number | null }
  | { ok: false; failure: DecodeFailure; detail: string; env: SaveEnvelope | null };

export interface DecodeContext {
  config: GameConfig;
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
  const migrated = migratePayload(payload, env.schemaVersion, current, ctx.migrations ?? MIGRATIONS);
  if (!migrated.ok) return bad('migration', migrated.detail);
  const value = migrated.value;
  if (!isObj(value) || value.schemaVersion !== current) return bad('migration', '迁移后 schemaVersion 不是当前版本');

  // 配置变化不重算旧结果；M1 未批准跨配置迁移，按不可加载处理并保留原档。
  if (env.configId !== ctx.config.key || value.configId !== ctx.config.key) {
    return bad('config', `存档配置 ${env.configId} 与当前配置 ${ctx.config.key} 不一致`);
  }
  const shape = stateShapeErrors(value, ctx.config);
  if (shape.length > 0) return bad('shape', shape.slice(0, 5).join('；'));
  const state = value as unknown as GameState;
  let violations: string[];
  try {
    violations = checkInvariants(state, ctx.config);
  } catch (e) {
    violations = [`不变量检查异常：${e instanceof Error ? e.message : String(e)}`];
  }
  if (violations.length > 0) return bad('invariants', violations.slice(0, 5).join('；'));
  return { ok: true, env, state, migratedFrom: migrated.steps > 0 ? env.schemaVersion : null };
}

/** 固定字段的对象路径；动态键对象（水果、物品、订单表等）只检查类型，由不变量检查引用。 */
const FIXED_PATHS = ['', 'wallet', 'inventory', 'machine', 'orders', 'timers', 'counters', 'stats', 'flags'] as const;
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
      else if (want[k] !== null && (got[k] === null || typeof got[k] !== typeof want[k])) errors.push(`${label}.${k} 类型错误`);
    }
    for (const k of Object.keys(got)) if (!(k in want)) errors.push(`${label}.${k} 不是当前版本字段`);
  }
  for (const path of ARRAY_PATHS) if (!Array.isArray(at(raw, path))) errors.push(`${path} 不是数组`);
  for (const path of ['inventory.fruits', 'inventory.remainders', 'inventory.items', 'machine.bets', 'machine.slots', 'orders.byId']) {
    if (!isObj(at(raw, path))) errors.push(`${path} 不是对象`);
  }
  return errors;
}
