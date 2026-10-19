// 命令联合类型。T0 只有 Noop／Debug；T1 起按 docs/plan/06-tech.md §4.3 扩展。

export interface CommandMeta {
  sessionId: string;
  /** 本 sessionId 下单调递增的序号；commandId = `${sessionId}:${seq}`。 */
  seq: number;
}

export type Command =
  | { type: 'Noop'; meta: CommandMeta }
  | { type: 'Debug'; meta: CommandMeta; note: string };

export type CommandType = Command['type'];

export function commandId(meta: CommandMeta): string {
  return `${meta.sessionId}:${meta.seq}`;
}

/** 命令类型与规范化参数的 FNV-1a 32 位摘要；同 ID 换参数时用于识别。 */
export function paramsHash(cmd: Command): string {
  const { meta: _meta, ...params } = cmd;
  const text = canonicalJson(params);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
