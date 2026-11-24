// #267 全有效插件组合 × 押分档 × 三套试跑权重。可重复运行：
//   node scripts/rtp-267.mjs
// 不改正式配置。玩家可切换的是基准档；保守和宽松一并列出。

import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root,
  configFile: join(root, 'vite.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});
try {
  const domain = await server.ssrLoadModule('/src/domain/index.ts');
  const audit = await server.ssrLoadModule('/src/domain/rtp-audit.ts');
  const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
  const validated = domain.validateConfig(raw);
  if (!validated.ok) throw new Error(validated.errors.join('\n'));
  const report = audit.auditSystemsRtp(validated.config);
  console.log(audit.formatAudit(report));
} finally {
  await server.close();
}
