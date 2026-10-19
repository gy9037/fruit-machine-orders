// 扫描 dist/ 中的 http(s):// 外部引用（docs/plan/08-implementation.md T0）。
// 白名单只含 SVG 的 XML 命名空间标识（xmlns 属性值，浏览器不会请求它）；其他任何 http(s) 地址都视为外部引用。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ALLOWLIST = ['http://www.w3.org/2000/svg'];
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

const pattern = /https?:\/\/[^\s"'`)<>]+/g;
const hits = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(pattern)) {
    if (!ALLOWLIST.includes(match[0])) hits.push(`${file}: ${match[0]}`);
  }
}

if (hits.length > 0) {
  console.error(`check-dist: 发现 ${hits.length} 处外部引用：\n${hits.join('\n')}`);
  process.exit(1);
}
console.log(`check-dist: ${files.length} 个文件，无外部引用`);
