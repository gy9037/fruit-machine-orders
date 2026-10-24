// 依赖方向：ui → app → domain，app → persistence → domain；domain 不 import 其他层（docs/plan/06-tech.md §3）。
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

const LAYERS = ['domain', 'persistence', 'app', 'ui'] as const;
type Layer = (typeof LAYERS)[number];
const ALLOWED: Record<Layer, Layer[]> = {
  domain: ['domain'],
  persistence: ['persistence', 'domain'],
  app: ['app', 'domain', 'persistence'],
  ui: ['ui', 'app', 'domain'],
};

function layerOf(path: string): Layer | null {
  const m = /src\/(domain|persistence|app|ui)\//.exec(path);
  return m ? (m[1] as Layer) : null;
}

function resolve(from: string, spec: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/') + '/';
}

describe('分层依赖方向', () => {
  it('找到全部源文件', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
  });

  it.each(Object.entries(sources))('%s 只依赖允许的层', (path, text) => {
    const from = layerOf(path);
    expect(from).not.toBeNull();
    const specs = [...text.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    for (const spec of specs) {
      if (!spec.startsWith('.')) {
        throw new Error(`${path} 引入了外部模块 ${spec}（运行时依赖为 0）`);
      }
      const target = layerOf(resolve(path, spec));
      if (target === null) {
        // 仅 app 层可以读取仓库根的 config/ 目录（当前配置与 #103 迁移用的旧配置）。
        expect(from === 'app' && /config\/(m1\.config\.json|legacy\/[\w.-]+\.config\.json)$/.test(spec)).toBe(true);
        continue;
      }
      expect(ALLOWED[from!], `${path} → ${spec}`).toContain(target);
    }
    if (from === 'domain') {
      expect(text).not.toMatch(/\b(Math\.random|Date\.now|localStorage|document|window)\b/);
    }
  });
});
