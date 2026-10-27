// 美术资源 ID 索引（纯函数，#96）。ID 取文件名去掉 .svg / .png / .webp 扩展名。
// 同一 ID 对应多个不同 URL（如同名 SVG 与 WebP、跨目录同名）时不按枚举顺序或扩展名择一：
// 该 ID 不进入可用表，由调用方走文字／色块原生回退，等待消费者显式映射；其余 ID 不受影响。
// 指向同一 URL 的重复条目视为同一资源，不算歧义。
// 扩展名列表必须与 assets.ts 的 import.meta.glob 同步：只改一处会让该格式被静默丢弃。

const ASSET_FILE = /([^/]+)\.(?:svg|png|webp)$/;

export interface AssetIndex {
  /** 无歧义的 ID → URL。 */
  readonly urls: ReadonlyMap<string, string>;
  /** 有歧义的 ID → 候选数（只供开发诊断，不含路径）。 */
  readonly ambiguous: ReadonlyMap<string, number>;
}

/** files：模块路径 → 构建产出 URL（import.meta.glob 结果）。结果与条目顺序无关。 */
export function buildAssetIndex(files: Record<string, string>): AssetIndex {
  const candidates = new Map<string, Set<string>>();
  for (const [path, url] of Object.entries(files)) {
    const id = ASSET_FILE.exec(path)?.[1];
    if (!id) continue;
    let set = candidates.get(id);
    if (!set) candidates.set(id, (set = new Set()));
    set.add(url);
  }
  const urls = new Map<string, string>();
  const ambiguous = new Map<string, number>();
  for (const [id, set] of candidates) {
    if (set.size === 1) urls.set(id, [...set][0]!);
    else ambiguous.set(id, set.size);
  }
  return { urls, ambiguous };
}
