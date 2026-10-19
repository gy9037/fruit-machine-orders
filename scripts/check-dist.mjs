// 扫描 dist/ 中的 http(s):// 外部引用（docs/plan/08-implementation.md T0）。
// 只放行 SVG／HTML 中的 xmlns 命名空间声明属性（见 check-dist-lib.mjs）；其他任何 http(s) 地址都视为外部引用。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { externalRefs } from './check-dist-lib.mjs';

const DIST = 'dist';

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

let files;
try {
  files = walk(DIST);
} catch {
  console.error(`check-dist: ${DIST}/ 不存在，请先运行 npm run build`);
  process.exit(1);
}
if (!files.some((f) => f.endsWith('index.html'))) {
  console.error('check-dist: dist/index.html 缺失');
  process.exit(1);
}

const hits = [];
for (const file of files) {
  for (const url of externalRefs(file, readFileSync(file, 'utf8'))) hits.push(`${file}: ${url}`);
}

if (hits.length > 0) {
  console.error(`check-dist: 发现 ${hits.length} 处外部引用：\n${hits.join('\n')}`);
  process.exit(1);
}
console.log(`check-dist: ${files.length} 个文件，无外部引用`);
