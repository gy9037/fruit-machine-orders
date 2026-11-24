import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { inspectLiangPack } from '../src/ui/liang-pack';

const PACK = join('assets', 'plan-art', 'local-r25', 'liang-layers');

/** 目录不存在时什么都不做。placement.json 在但任一层不合格时，构建直接失败。 */
export function checkLiangLayers(root: string): void {
  const dir = join(root, PACK);
  if (!existsSync(dir)) return;
  let directory: ReturnType<typeof statSync>;
  try {
    directory = statSync(dir);
  } catch {
    return;
  }
  if (!directory.isDirectory()) return;
  const placement = join(dir, 'placement.json');
  if (!existsSync(placement)) throw new Error('梁叔分层资源包不合格：placement.json 缺失');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(placement, 'utf8')) as unknown;
  } catch {
    throw new Error('梁叔分层资源包不合格：placement.json 无法解析');
  }
  const inspected = inspectLiangPack(raw);
  if (!inspected.ok) throw new Error(inspected.message);
  const body = raw as { layers: Array<{ id: string; file: string; sha256: string }> };
  for (const layer of body.layers) {
    const file = resolve(dir, layer.file);
    const inside = relative(dir, file);
    if (inside.startsWith('..') || inside === '') throw new Error(`梁叔分层资源包不合格：层 ${layer.id} 的 file 路径无效`);
    if (!existsSync(file)) throw new Error(`梁叔分层资源包不合格：层 ${layer.id} 的文件缺失（${layer.file}）`);
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (actual !== layer.sha256.toLowerCase()) throw new Error(`梁叔分层资源包不合格：层 ${layer.id} 的 sha256 与文件不符`);
  }
}

export function liangLayersSource(root: string): Plugin {
  return { name: 'liang-layers-source', buildStart() { checkLiangLayers(root); } };
}
