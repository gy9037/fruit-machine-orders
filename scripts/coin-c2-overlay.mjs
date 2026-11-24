// 把已确认的 C2 投币资产从本地设计交接包复制到构建 overlay。
// 资产只进 .local / 私有构建，不提交；公开构建缺省走旧静态回退。
// 用法：node scripts/coin-c2-overlay.mjs
// 预览：VITE_C2_COIN=1 npm run dev
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// 普通 checkout 在当前目录；git worktree 的设计交接包在主仓 .local/ 下。
const sourceCandidates = [
  join(root, '.local/design-coin-c2-handoff-20261102/assets'),
  join(root, '../../../.local/design-coin-c2-handoff-20261102/assets'),
];
const source = sourceCandidates.find((candidate) => existsSync(join(candidate, 'tray.png')));
if (source === undefined) throw new Error(`未找到 C2 设计交接包：${sourceCandidates.join(' 或 ')}`);
const target = join(root, 'assets/plan-art/local-coin-c2');
const expected = {
  'tray.png': '6fa9030260b18961553d098e34819cb164e69541a383e9b6d578d70af96ae667',
  'token.png': 'bab2f913a804d36caaf8d70874e4e529f16ed0dd18a2b499e73be958b835298b',
  'panel.png': 'e31b263052bfdb1078c9bd1d63d07d8537fe6bf2156c12afaac1820f2c71109d',
};
const names = {
  'tray.png': 'C2-COIN-TRAY.png',
  'token.png': 'C2-COIN-TOKEN.png',
  'panel.png': 'C2-COIN-PANEL.png',
};

await mkdir(target, { recursive: true });
for (const [file, id] of Object.entries(names)) {
  const bytes = await readFile(join(source, file));
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== expected[file]) throw new Error(`C2 资产校验失败：${file} ${hash}`);
  await copyFile(join(source, file), join(target, id));
  console.log(`copied ${file} → assets/plan-art/local-coin-c2/${id}`);
}
console.log('C2 overlay ready. 预览/截图请用 VITE_C2_COIN=1 npm run dev；不要提交 assets/plan-art/local-coin-c2/');
