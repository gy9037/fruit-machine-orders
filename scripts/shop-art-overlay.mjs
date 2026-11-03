// 把 05/08 的私有设计资产复制到构建 overlay：回收分拣器净件与 R29 改装整页净底。
// 资产只进 .local / 私有构建，不提交；公开构建缺省走原生分拣器剪影与旧 workshop-clean 回退。
// 用法：npm run art:shop && VITE_SHOP_ART=1 npm run dev
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// 普通 checkout 在当前目录；git worktree 的设计交接包在主仓 .local/ 下。
const local = existsSync(join(root, '.local')) ? join(root, '.local') : join(root, '../../../.local');
const assets = [
  {
    src: join(local, 'art-remaining-production-20261023/assets/component-recycler.png'),
    id: 'component-recycler.png',
    sha: '03248b33473e1b9d0bc5eb4f90e98294da602458a96b7c3e975140ac4ac427e5',
  },
  {
    src: join(local, 'design-production-r23-workshop/assets/workshop-clean-r29.png'),
    id: 'workshop-clean-r29.png',
    sha: 'be48b3a203ec4e5171ebe1c7f92fb3f2bc91f4a320e60add2f186cf362a09ccc',
  },
];
for (const asset of assets) {
  if (!existsSync(asset.src)) throw new Error(`未找到商店/改装设计资产：${asset.src}`);
}
const target = join(root, 'assets/plan-art/local-shop');
await mkdir(target, { recursive: true });
for (const asset of assets) {
  const bytes = await readFile(asset.src);
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== asset.sha) throw new Error(`资产校验失败：${asset.id} ${hash}`);
  await copyFile(asset.src, join(target, asset.id));
  console.log(`copied ${asset.src} → assets/plan-art/local-shop/${asset.id}`);
}
console.log('商店/改装 overlay ready。预览/截图请用 VITE_SHOP_ART=1 npm run dev；不要提交 assets/plan-art/local-shop/');
