import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { LIANG_SITTING, inspectLiangPack } from '../src/ui/liang-pack';

const ROOT = join('assets', 'plan-art', 'local-r25', 'guest-layers');

function checkOne(root: string, key: string): void {
  const dir = join(root, ROOT, key);
  const label = `客人 ${key} 的分层资源包`;
  const placement = join(dir, 'placement.json');
  if (!existsSync(placement)) throw new Error(`${label}不合格：placement.json 缺失`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(placement, 'utf8')) as unknown;
  } catch {
    throw new Error(`${label}不合格：placement.json 无法解析`);
  }
  const inspected = inspectLiangPack(raw, {
    label,
    requiredStates: [LIANG_SITTING],
    allowOmittedPose: true,
    character: key,
  });
  if (!inspected.ok) throw new Error(inspected.message);
  const body = raw as { layers: Array<{ id: string; file: string; sha256: string }> };
  for (const layer of body.layers) {
    const file = resolve(dir, layer.file);
    const inside = relative(dir, file);
    if (inside.startsWith('..') || inside === '') throw new Error(`${label}不合格：层 ${layer.id} 的 file 路径无效`);
    if (!existsSync(file)) throw new Error(`${label}不合格：层 ${layer.id} 的文件缺失（${layer.file}）`);
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (actual !== layer.sha256.toLowerCase()) throw new Error(`${label}不合格：层 ${layer.id} 的 sha256 与文件不符`);
  }
}

/** guest-layers 目录不存在时什么都不做。任一客人的包不合格，构建失败并写明是谁、哪一层。 */
export function checkGuestLayers(root: string): void {
  const dir = join(root, ROOT);
  if (!existsSync(dir)) return;
  let directory: ReturnType<typeof statSync>;
  try {
    directory = statSync(dir);
  } catch {
    return;
  }
  if (!directory.isDirectory()) return;
  for (const name of readdirSync(dir)) {
    if (name === 'liang_shu') continue;
    const guestDir = join(dir, name);
    let guestStat: ReturnType<typeof statSync>;
    try {
      guestStat = statSync(guestDir);
    } catch {
      continue;
    }
    if (!guestStat.isDirectory()) continue;
    checkOne(root, name);
  }
}

export function guestLayersSource(root: string): Plugin {
  return { name: 'guest-layers-source', buildStart() { checkGuestLayers(root); } };
}
