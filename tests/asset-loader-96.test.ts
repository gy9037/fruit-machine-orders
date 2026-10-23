// #96 资源加载器：SVG 与 PNG 按 ID 查询；同 ID 不同资源（SVG/PNG 同名、跨目录同名）
// 无论枚举顺序都回退为 null，不影响其他 ID。夹具均为合成纯色图，不含项目美术。
import { describe, expect, it } from 'vitest';
import { buildAssetIndex } from '../src/ui/asset-index';
import { assetUrl, markAssetFailed } from '../src/ui/assets';

type Lookup = (id: string) => string | null;
type Loader = (files: Record<string, string>) => Lookup;

const current: Loader = (files) => {
  const { urls } = buildAssetIndex(files);
  return (id) => urls.get(id) ?? null;
};

// 负对照：基线 b68a475 的 SVG-only 循环。
const legacySvgOnly: Loader = (files) => {
  const byId = new Map<string, string>();
  for (const [path, url] of Object.entries(files)) {
    const id = /([^/]+)\.svg$/.exec(path)?.[1];
    if (id) byId.set(id, url);
  }
  return (id) => byId.get(id) ?? null;
};

// 负对照：只把 glob/正则扩到 PNG，后写覆盖前写。
const naiveExtended: Loader = (files) => {
  const byId = new Map<string, string>();
  for (const [path, url] of Object.entries(files)) {
    const id = /([^/]+)\.(?:svg|png)$/.exec(path)?.[1];
    if (id) byId.set(id, url);
  }
  return (id) => byId.get(id) ?? null;
};

const FILES: Record<string, string> = {
  '../../assets/plan-art/symbols/symbol-apple.svg': '/assets/symbol-apple-a1.svg',
  '../../assets/plan-art/characters/hero.png': '/assets/hero-b2.png',
  '../../assets/plan-art/characters/shop-boss.svg': '/assets/shop-boss-c3.svg',
  '../../assets/plan-art/characters/shop-boss.png': '/assets/shop-boss-d4.png',
  '../../assets/plan-art/ui/badge.svg': '/assets/badge-e5.svg',
  '../../assets/plan-art/icons/badge.svg': '/assets/badge-f6.svg',
  '../../assets/plan-art/manifest.json': '/assets/manifest.json',
};

const reversed = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).reverse());

/** 验收断言；对 current 必须通过，对两个负对照必须失败。 */
function acceptance(load: Loader, files: Record<string, string>): void {
  for (const order of [files, reversed(files)]) {
    const get = load(order);
    expect(get('symbol-apple')).toBe('/assets/symbol-apple-a1.svg');
    expect(get('hero')).toBe('/assets/hero-b2.png');
    expect(get('shop-boss')).toBeNull();
    expect(get('badge')).toBeNull();
    expect(get('manifest')).toBeNull();
    expect(get('missing')).toBeNull();
  }
}

describe('#96 资源索引', () => {
  it('SVG 保留原 URL、PNG 可查、未知与非图片为 null；正反顺序一致', () => {
    acceptance(current, FILES);
  });

  it('旧 SVG-only 与简单扩 glob 的实现不满足同一验收', () => {
    expect(() => acceptance(legacySvgOnly, FILES)).toThrow();
    expect(() => acceptance(naiveExtended, FILES)).toThrow();
    // 简单扩 glob 时选中哪张图取决于枚举顺序。
    expect(naiveExtended(FILES)('shop-boss')).not.toBe(naiveExtended(reversed(FILES))('shop-boss'));
  });

  it('冲突结果与任意条目顺序无关', () => {
    const entries = Object.entries(FILES);
    const expected = buildAssetIndex(FILES);
    for (let shift = 0; shift < entries.length; shift++) {
      const rotated = Object.fromEntries([...entries.slice(shift), ...entries.slice(0, shift)]);
      for (const order of [rotated, reversed(rotated)]) {
        const index = buildAssetIndex(order);
        expect(new Map(index.urls)).toEqual(new Map(expected.urls));
        expect(new Map(index.ambiguous)).toEqual(new Map([['shop-boss', 2], ['badge', 2]]));
      }
    }
  });

  it('指向同一 URL 的重复条目不算歧义', () => {
    const { urls, ambiguous } = buildAssetIndex({
      'a/same.svg': '/assets/same-x.svg',
      'b/same.svg': '/assets/same-x.svg',
    });
    expect(urls.get('same')).toBe('/assets/same-x.svg');
    expect(ambiguous.size).toBe(0);
  });
});

describe('#96 Vite 真实收集合成夹具', () => {
  const files = import.meta.glob(['./fixtures/assets-96/**/*.svg', './fixtures/assets-96/**/*.png'], {
    query: '?url',
    import: 'default',
    eager: true,
  }) as Record<string, string>;

  it('夹具 SVG/PNG 均被收集，冲突 ID 回退', () => {
    expect(Object.keys(files)).toHaveLength(6);
    const get = current(files);
    expect(get('probe-svg')).toMatch(/probe-svg\.svg/);
    expect(get('probe-png')).toMatch(/probe-png\.png/);
    expect(get('dup-format')).toBeNull();
    expect(get('cross-dir')).toBeNull();
    expect(() => acceptanceOnFixtures(legacySvgOnly, files)).toThrow();
    expect(() => acceptanceOnFixtures(naiveExtended, files)).toThrow();
  });

  function acceptanceOnFixtures(load: Loader, f: Record<string, string>): void {
    for (const order of [f, reversed(f)]) {
      const get = load(order);
      expect(get('probe-png')).not.toBeNull();
      expect(get('dup-format')).toBeNull();
      expect(get('cross-dir')).toBeNull();
    }
  }
});

describe('#96 正式资源表', () => {
  it('现有 SVG ID 仍可查，失败后屏蔽', () => {
    const url = assetUrl('crate-wood');
    expect(url).toMatch(/crate-wood.*\.svg/);
    expect(assetUrl('icon-coin')).not.toBeNull();
    expect(assetUrl('no-such-asset')).toBeNull();
    markAssetFailed(url!);
    expect(assetUrl('crate-wood')).toBeNull();
    expect(assetUrl('icon-coin')).not.toBeNull();
  });
});
