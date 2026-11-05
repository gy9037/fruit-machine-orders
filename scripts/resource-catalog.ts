import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { Plugin } from 'vite';

/** Vite build按内容归并URL；dev也只归并同名、同字节资源，不掩盖真正的ID冲突。 */
export function identicalAssets(root: string): Map<string, string> {
  const groups = new Map<string, string[]>();
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (/\.(svg|png|webp)$/.test(e.name)) {
        const paths = groups.get(basename(path)) ?? [];
        paths.push(path); groups.set(basename(path), paths);
      }
    }
  };
  walk(join(root, 'assets/plan-art'));
  const aliases = new Map<string, string>();
  for (const paths of groups.values()) {
    if (paths.length < 2) continue;
    const byHash = new Map<string, string>();
    const privatePath = (path: string): number => /\/local-[^/]+\//.test(path) ? 1 : 0;
    for (const path of paths.sort((a, b) => privatePath(a) - privatePath(b) || a.localeCompare(b))) {
      const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
      const canonical = byHash.get(hash);
      if (canonical) aliases.set(path, canonical);
      else byHash.set(hash, path);
    }
  }
  return aliases;
}

export function identicalAssetUrls(root: string): Plugin {
  let aliases = identicalAssets(root);
  let stale = false;
  const changed = (path: string): void => {
    if (path.startsWith(join(root, 'assets/plan-art')) && /\.(svg|png|webp)$/.test(path)) stale = true;
  };
  return {
    name: 'identical-asset-dev-urls', apply: 'serve', enforce: 'pre',
    configureServer(server) {
      for (const event of ['add', 'change', 'unlink'] as const) server.watcher.on(event, changed);
    },
    load(id) {
      if (!id.endsWith('?url')) return;
      if (stale) { aliases = identicalAssets(root); stale = false; }
      const path = id.slice(0, -4), canonical = aliases.get(path);
      if (!canonical) return;
      this.addWatchFile(canonical); this.addWatchFile(path);
      // HMR期间文件可能已变，不能继续把不同内容静默当成相同资源。
      if (!existsSync(path) || !existsSync(canonical) || !readFileSync(path).equals(readFileSync(canonical))) return;
      return `export default ${JSON.stringify('/' + relative(root, canonical).split('\\').join('/'))};`;
    },
  };
}

const PRIVATE_GLOBS = [
  '!../../assets/plan-art/local-*/**',
  '!../../assets/opening-candidate/**', '!../../assets/opening-music/**', '!../../.local/audio-r5/**',
];

/** 旧单元合同显式使用公开资源边界；另一个模式原样跑真实私有资源集成。只在test模式安装。 */
export function publicUnitResources(): Plugin {
  return {
    name: 'public-unit-resource-catalog', enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/ui\/[^/]+\.ts$/.test(id) || !code.includes('import.meta.glob(')) return;
      return code.replace(/import\.meta\.glob\(\s*(\[[^\]]+\]|'[^']+'|"[^"]+")/g, (_, patterns: string) => {
        const positive = [...patterns.matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]!);
        return 'import.meta.glob(' + JSON.stringify([...positive, ...PRIVATE_GLOBS]);
      });
    },
  };
}
