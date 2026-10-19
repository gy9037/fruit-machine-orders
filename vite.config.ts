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
    // 属性测试在较慢机器上可超过默认 5s；逻辑仍由单次运行完成，不跳过断言。
    testTimeout: 15000,
  },
});
