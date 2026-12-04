// #190（PR #303 返工）：手机左侧「当前库存」纸板的果名和数量数字用已选 A 稿的马善政毛笔字（Ma Shan Zheng）。
// 字体随构建打包（离线可用），子集必须覆盖所有果名和 0–9；「个」和其余文字不在本单范围内。
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FRUIT_NAMES } from '../src/ui/format';

const CSS_PATH = 'src/ui/phone.css';
const FONT_PATH = 'src/assets/fonts/MaShanZheng-stock.woff';
const FAMILY = "'Ma Shan Zheng'";

/** 取 CSS 中选择器列表包含 selector 的所有规则体（不进 @media）。 */
function topLevelRules(css: string, selector: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      if (depth === 0) {
        const head = css.slice(start, i).replace(/\/\*[\s\S]*?\*\//g, '').trim();
        const close = css.indexOf('}', i);
        if (head.split(',').map((s) => s.trim()).includes(selector)) out.push(css.slice(i + 1, close));
      }
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) start = i + 1;
    } else if (depth === 0 && ch === ';') {
      start = i + 1;
    }
  }
  return out;
}

function fontFamilyOf(css: string, selector: string): string | undefined {
  const decls = topLevelRules(css, selector).flatMap((body) => [...body.matchAll(/font-family\s*:\s*([^;]+);/g)].map((m) => m[1]!.trim()));
  return decls.at(-1);
}

/** 读 WOFF 1.0 的 cmap（格式 4 / 12），返回有字形的码位。 */
function woffCodepoints(buf: Buffer): Set<number> {
  expect(buf.toString('latin1', 0, 4)).toBe('wOFF');
  const numTables = buf.readUInt16BE(12);
  let cmap: Buffer | null = null;
  for (let t = 0; t < numTables; t += 1) {
    const at = 44 + t * 20;
    if (buf.toString('latin1', at, at + 4) !== 'cmap') continue;
    const offset = buf.readUInt32BE(at + 4);
    const compLength = buf.readUInt32BE(at + 8);
    const origLength = buf.readUInt32BE(at + 12);
    const raw = buf.subarray(offset, offset + compLength);
    cmap = compLength < origLength ? inflateSync(raw) : Buffer.from(raw);
  }
  if (cmap === null) throw new Error('字体没有 cmap 表');
  const codes = new Set<number>();
  const records = cmap.readUInt16BE(2);
  for (let r = 0; r < records; r += 1) {
    const sub = cmap.readUInt32BE(4 + r * 8 + 4);
    const format = cmap.readUInt16BE(sub);
    if (format === 4) {
      const segX2 = cmap.readUInt16BE(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s += 1) {
        const end = cmap.readUInt16BE(ends + s * 2);
        const begin = cmap.readUInt16BE(starts + s * 2);
        const delta = cmap.readInt16BE(deltas + s * 2);
        const rangeOffset = cmap.readUInt16BE(ranges + s * 2);
        for (let c = begin; c <= end && c !== 0xffff; c += 1) {
          let glyph: number;
          if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
          else {
            const g = cmap.readUInt16BE(ranges + s * 2 + rangeOffset + (c - begin) * 2);
            glyph = g === 0 ? 0 : (g + delta) & 0xffff;
          }
          if (glyph !== 0) codes.add(c);
        }
      }
    } else if (format === 12) {
      const groups = cmap.readUInt32BE(sub + 12);
      for (let g = 0; g < groups; g += 1) {
        const at = sub + 16 + g * 12;
        const begin = cmap.readUInt32BE(at);
        const end = cmap.readUInt32BE(at + 4);
        const glyph = cmap.readUInt32BE(at + 8);
        for (let c = begin; c <= end; c += 1) if (glyph + (c - begin) !== 0) codes.add(c);
      }
    }
  }
  return codes;
}

describe('#190 手机库存纸板：果名与数量用 A 稿马善政毛笔字', () => {
  const css = readFileSync(CSS_PATH, 'utf8');

  it('@font-face 声明 Ma Shan Zheng，只引用仓库内字体文件（离线可用）', () => {
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]!);
    const face = faces.find((body) => body.includes(FAMILY));
    expect(face, 'phone.css 应有 Ma Shan Zheng 的 @font-face').toBeDefined();
    const urls = [...face!.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]!);
    expect(urls).toEqual(['../assets/fonts/MaShanZheng-stock.woff']);
    expect(face).not.toMatch(/https?:/);
    expect(face).toMatch(/font-display\s*:\s*swap/);
  });

  it('库存纸板的果名和数量数字首选 Ma Shan Zheng，宋体作回退', () => {
    for (const selector of ['.phone-stock-list li b', '.phone-stock-list li .num']) {
      const family = fontFamilyOf(css, selector);
      expect(family, `${selector} 的 font-family`).toBeDefined();
      expect(family!.startsWith(FAMILY), `${selector}: ${family}`).toBe(true);
      expect(family).toContain('Songti SC');
    }
  });

  it('打包的字体子集覆盖全部果名和 0–9，许可证随附', () => {
    expect(existsSync(FONT_PATH)).toBe(true);
    expect(existsSync('src/assets/fonts/OFL.txt')).toBe(true);
    const codes = woffCodepoints(readFileSync(FONT_PATH));
    // 「未知水果」是 fruitName() 的回退名（src/ui/format.ts），库存板也可能画出它。
    const needed = new Set([...Object.values(FRUIT_NAMES).join(''), ...'未知水果', ...'0123456789']);
    const missing = [...needed].filter((ch) => !codes.has(ch.codePointAt(0)!));
    expect(missing).toEqual([]);
  });
});
