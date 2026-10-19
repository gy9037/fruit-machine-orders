// 配置校验骨架：key 存在、金额／权重为非负安全整数。校验失败时游戏不启动，不用默认值兜底。
// T1 补齐类型、范围、引用完整性与 provenance 覆盖检查（docs/plan/06-tech.md §5.7）。

import { INTEGER_PARAM_KEYS, STRUCTURED_PARAM_KEYS } from './types';
import type { ConfigLoadResult, ConfigParams } from './types';

type Raw = Record<string, unknown>;

function isObject(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

class Checker {
  readonly errors: string[] = [];

  int(path: string, value: unknown): void {
    if (!isNonNegativeInt(value)) this.errors.push(`${path}: 必须是非负整数，实际为 ${JSON.stringify(value)}`);
  }

  intValues(path: string, value: unknown): void {
    if (!isObject(value)) {
      this.errors.push(`${path}: 必须是对象`);
      return;
    }
    for (const [k, v] of Object.entries(value)) this.int(`${path}.${k}`, v);
  }

  intArray(path: string, value: unknown): void {
    if (!Array.isArray(value)) {
      this.errors.push(`${path}: 必须是数组`);
      return;
    }
    value.forEach((v, i) => this.int(`${path}[${i}]`, v));
  }

  objectList(path: string, value: unknown, each: (p: string, item: Raw) => void): void {
    if (!Array.isArray(value)) {
      this.errors.push(`${path}: 必须是数组`);
      return;
    }
    value.forEach((item, i) => {
      if (isObject(item)) each(`${path}[${i}]`, item);
      else this.errors.push(`${path}[${i}]: 必须是对象`);
    });
  }

  objectMap(path: string, value: unknown, each: (p: string, item: Raw) => void): void {
    if (!isObject(value)) {
      this.errors.push(`${path}: 必须是对象`);
      return;
    }
    for (const [k, item] of Object.entries(value)) {
      if (isObject(item)) each(`${path}.${k}`, item);
      else this.errors.push(`${path}.${k}: 必须是对象`);
    }
  }
}

export function validateConfig(raw: unknown): ConfigLoadResult {
  if (!isObject(raw)) return { ok: false, errors: ['配置根必须是对象'] };
  const c = new Checker();

  if (typeof raw.schema_version !== 'string' || raw.schema_version === '') {
    c.errors.push('schema_version: 缺失或不是字符串');
  }
  const params = raw.params;
  if (!isObject(params)) return { ok: false, errors: [...c.errors, 'params: 缺失或不是对象'] };

  for (const key of [...INTEGER_PARAM_KEYS, ...STRUCTURED_PARAM_KEYS]) {
    if (!(key in params)) c.errors.push(`params.${key}: 缺失`);
  }
  for (const key of INTEGER_PARAM_KEYS) {
    if (key in params) c.int(`params.${key}`, params[key]);
  }

  const p = (key: string): unknown => params[key];
  if ('FRUIT_PRICES' in params) c.intValues('params.FRUIT_PRICES', p('FRUIT_PRICES'));
  if ('SLOT_TABLE' in params) {
    c.objectList('params.SLOT_TABLE', p('SLOT_TABLE'), (path, slot) => c.int(`${path}.multiplier`, slot.multiplier));
  }
  if ('PROFILE_TABLE' in params) {
    c.objectMap('params.PROFILE_TABLE', p('PROFILE_TABLE'), (path, profile) =>
      c.intArray(`${path}.slot_weights`, profile.slot_weights),
    );
  }
  if ('ORDER_TIERS' in params) {
    c.objectList('params.ORDER_TIERS', p('ORDER_TIERS'), (path, tier) => {
      for (const k of ['weight', 'reward_bp', 'bond_bp', 'deadline_seconds']) c.int(`${path}.${k}`, tier[k]);
      c.intValues(`${path}.needs`, tier.needs);
    });
  }
  if ('BOX_TYPES' in params) {
    c.objectList('params.BOX_TYPES', p('BOX_TYPES'), (path, box) => {
      c.int(`${path}.price`, box.price);
      c.int(`${path}.grid_cells`, box.grid_cells);
      c.intValues(`${path}.counts`, box.counts);
      c.intValues(`${path}.quality_weights`, box.quality_weights);
      c.intValues(`${path}.component_bp`, box.component_bp);
    });
  }
  if ('QUALITY_TABLE' in params) {
    c.objectMap('params.QUALITY_TABLE', p('QUALITY_TABLE'), (path, q) => {
      for (const k of ['cells', 'reveal_seconds', 'junk_price', 'component_price']) c.int(`${path}.${k}`, q[k]);
    });
  }
  for (const key of ['COMPONENT_COST_BP_BOUNDS', 'COMPONENT_YIELD_BP_BOUNDS']) {
    if (key in params) c.intArray(`params.${key}`, p(key));
  }
  if ('WAREHOUSE_CAP' in params && p('WAREHOUSE_CAP') !== null) c.int('params.WAREHOUSE_CAP', p('WAREHOUSE_CAP'));

  if (c.errors.length > 0) return { ok: false, errors: c.errors };
  return {
    ok: true,
    config: {
      id: `m1@${raw.schema_version as string}`,
      isSample: typeof raw.sample_notice === 'string',
      params: params as ConfigParams,
    },
  };
}
