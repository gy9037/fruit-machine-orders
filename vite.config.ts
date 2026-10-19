import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 相对路径，便于 dist/ 在任意静态托管或本地预览下运行（docs/plan/06-tech.md §2）。
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
