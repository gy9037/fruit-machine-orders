import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };
import { identicalAssetUrls, publicUnitResources } from './scripts/resource-catalog';
import { fileURLToPath } from 'node:url';
import { guestStoolSource } from './scripts/guest-stool-source';
import { liangLayersSource } from './scripts/liang-layers-source';
import { guestLayersSource } from './scripts/guest-layers-source';

export default defineConfig(({ mode }) => ({
  plugins: [identicalAssetUrls(fileURLToPath(new URL('.', import.meta.url))), guestStoolSource(fileURLToPath(new URL('.', import.meta.url))), liangLayersSource(fileURLToPath(new URL('.', import.meta.url))), guestLayersSource(fileURLToPath(new URL('.', import.meta.url))), ...(mode === 'test' ? [publicUnitResources()] : [])],
  // 默认相对路径，便于 dist/ 在任意静态托管或本地预览下运行（docs/plan/06-tech.md §2）；
  // 支持通过 VITE_BASE_PATH（如 GitHub Pages 子路径 /fruit-machine-orders/）显式覆盖。
  base: process.env.VITE_BASE_PATH || './',
  // 存档信封 gameVersion（06-tech §8.2）。
  define: { __GAME_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
  test: {
    include: mode === 'private-resources' ? ['tests/private-resources-222.test.ts'] : ['tests/**/*.test.ts'],
    exclude: mode === 'private-resources' ? [] : ['tests/private-resources-222.test.ts'],
    environment: 'node',
    // 属性测试在较慢机器上可超过默认 5s；逻辑仍由单次运行完成，不跳过断言。
    // 默认并发下 fast-check 用例会互相争抢 CPU 而偶发超时，故放宽超时并限制并发。
    testTimeout: 30000,
    maxWorkers: 2,
  },
}));
