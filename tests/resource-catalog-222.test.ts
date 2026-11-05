import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identicalAssets, publicUnitResources } from '../scripts/resource-catalog';

describe('#222 确定资源边界', () => {
  it('只归并同名同字节，真正不同内容的同ID保持冲突，改文件后重新索引生效', () => {
    const root = mkdtempSync(join(tmpdir(), 'fmo-catalog-'));
    try {
      for (const dir of ['a', 'b', 'c']) mkdirSync(join(root, 'assets/plan-art', dir), { recursive: true });
      const a = join(root, 'assets/plan-art/a/icon.svg'), b = join(root, 'assets/plan-art/b/icon.svg'), c = join(root, 'assets/plan-art/c/icon.svg');
      writeFileSync(a, '<svg/>'); writeFileSync(b, '<svg/>'); writeFileSync(c, '<svg>different</svg>');
      expect([...identicalAssets(root)]).toEqual([[b, a]]);
      writeFileSync(b, '<svg>new</svg>');
      expect(identicalAssets(root).size).toBe(0);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('单元资源变体仅收窄glob，不改调用/断言，非UI源码不变', () => {
    const plugin = publicUnitResources();
    const transform = plugin.transform as (code: string, id: string) => string | undefined;
    const code = "const f = import.meta.glob(['../../assets/plan-art/**/*.svg'], { eager: true });";
    const result = transform(code, '/repo/src/ui/assets.ts')!;
    expect(result).toContain('"../../assets/plan-art/**/*.svg"');
    expect(result).toContain('"!../../assets/plan-art/local-private/**"');
    expect(result).toContain('{ eager: true }');
    expect(transform(code, '/repo/src/domain/machine.ts')).toBeUndefined();
    expect(transform('const a = 1;', '/repo/src/ui/assets.ts')).toBeUndefined();
  });
});
