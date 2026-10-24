// @vitest-environment happy-dom
// #113 共享物品图示：映射表、外接框几何不裁切、无图/失败回退、recycler 排除、未知不查询、可选等级与转义。
// 资源查询全部注入 mock，URL 为虚构路径，不依赖仓库或本地私有位图。
import { describe, expect, it, vi } from 'vitest';
import { ITEM_BODY_DEF_IDS, itemBodyArt, itemBodyId } from '../src/ui/item-art';
import { BODY_FILL, bodyPlacement, itemVisual } from '../src/ui/item-visual';
import type { ItemVisual } from '../src/ui/item-visual';

const OLD_SEVEN = ['efficiency', 'bulk', 'apple_focus', 'watermelon_focus', 'ledger', 'bar_focus', 'scanner'];
const FALLBACK = '<img class="thumb" src="/fallback.svg" alt="">';

function spyLookup(found = true) {
  return vi.fn((id: string) => (found ? `/mock-art/${id}.png` : null));
}

function parse(html: string): HTMLElement {
  const box = document.createElement('div');
  box.innerHTML = html;
  return box;
}

describe('#113 物品本体图映射', () => {
  it('29 新 + 7 旧共 36 项，ID 稳定为 item-body-<defId>，recycler 与杂物不在表内', () => {
    expect(ITEM_BODY_DEF_IDS).toHaveLength(36);
    expect(new Set(ITEM_BODY_DEF_IDS).size).toBe(36);
    for (const id of OLD_SEVEN) expect(ITEM_BODY_DEF_IDS).toContain(id);
    expect(itemBodyArt('recycler')).toBeNull();
    expect(itemBodyArt('junk_gray')).toBeNull();
    expect(itemBodyArt('constructor')).toBeNull();
    expect(itemBodyId('scanner')).toBe('item-body-scanner');
  });

  it('外接框（x1/y1 开区间）都在原图像素范围内', () => {
    for (const id of ITEM_BODY_DEF_IDS) {
      const { px: [w, h], bounds: [x0, y0, x1, y1] } = itemBodyArt(id)!;
      expect(0 <= x0 && x0 < x1 && x1 <= w, id).toBe(true);
      expect(0 <= y0 && y0 < y1 && y1 <= h, id).toBe(true);
    }
  });
});

describe('#113 本体几何', () => {
  it('半开外接框的独立手算样例：efficiency 本体 1338×763 px', () => {
    // px [1536, 1024]，bounds [115, 119, 1453, 882]：宽 1453−115=1338，高 882−119=763（不 +1）。
    // k = 0.86 / 1338；中心 (115+669, 119+381.5) = (784, 500.5)。
    const p = bodyPlacement(itemBodyArt('efficiency')!);
    expect(p.width).toBeCloseTo((1536 * 86) / 1338, 9);
    expect(p.height).toBeCloseTo((1024 * 86) / 1338, 9);
    expect(p.left).toBeCloseTo(50 - (784 * 86) / 1338, 9);
    expect(p.top).toBeCloseTo(50 - (500.5 * 86) / 1338, 9);
    // 若误按含端点 +1（1339）计算，宽度会偏离上值。
    expect(p.width).not.toBeCloseTo((1536 * 86) / 1339, 6);
  });

  it('每项本体完整落在显示框内、居中，长边占 BODY_FILL', () => {
    for (const id of ITEM_BODY_DEF_IDS) {
      const art = itemBodyArt(id)!;
      const p = bodyPlacement(art);
      const sx = p.width / art.px[0];
      const sy = p.height / art.px[1];
      expect(sx).toBeCloseTo(sy, 9); // 等比
      const [x0, y0, x1, y1] = art.bounds;
      const left = p.left + x0 * sx;
      const right = p.left + x1 * sx;
      const top = p.top + y0 * sy;
      const bottom = p.top + y1 * sy;
      for (const edge of [left, right, top, bottom]) {
        expect(edge, id).toBeGreaterThanOrEqual(0);
        expect(edge, id).toBeLessThanOrEqual(100);
      }
      expect((left + right) / 2).toBeCloseTo(50, 6);
      expect((top + bottom) / 2).toBeCloseTo(50, 6);
      expect(Math.max(right - left, bottom - top)).toBeCloseTo(BODY_FILL * 100, 6);
    }
  });

  it('输出的内联样式与几何一致（取整后外接框仍不越界）', () => {
    const lookup = spyLookup();
    for (const id of ITEM_BODY_DEF_IDS) {
      const art = itemBodyArt(id)!;
      const img = parse(itemVisual({ kind: 'item', defId: id, quality: 'blue', size: 48, fallback: FALLBACK }, lookup)).querySelector<HTMLImageElement>('img.item-body')!;
      const n = (v: string): number => Number.parseFloat(v);
      const sx = n(img.style.width) / art.px[0];
      const sy = n(img.style.height) / art.px[1];
      expect(n(img.style.left) + art.bounds[0] * sx).toBeGreaterThanOrEqual(0);
      expect(n(img.style.left) + art.bounds[2] * sx).toBeLessThanOrEqual(100.01);
      expect(n(img.style.top) + art.bounds[1] * sy).toBeGreaterThanOrEqual(0);
      expect(n(img.style.top) + art.bounds[3] * sy).toBeLessThanOrEqual(100.01);
    }
  });
});

describe('#113 itemVisual 渲染', () => {
  it('有图：品质底框、本体图与显示尺寸分层输出，alt 为空；不伪造等级', () => {
    const lookup = spyLookup();
    const el = parse(itemVisual({ kind: 'item', defId: 'efficiency', quality: 'green', size: 48, fallback: FALLBACK }, lookup));
    expect(lookup).toHaveBeenCalledWith('item-body-efficiency');
    const root = el.querySelector<HTMLElement>('.item-visual')!;
    expect(root.getAttribute('data-quality')).toBe('green');
    expect(root.getAttribute('style')).toContain('--iv-size:48px');
    expect([...root.children].map((c) => c.className)).toEqual(['item-frame', 'item-body']);
    const img = root.querySelector<HTMLImageElement>('img.item-body')!;
    expect(img.getAttribute('src')).toBe('/mock-art/item-body-efficiency.png');
    expect(img.getAttribute('alt')).toBe('');
    expect(el.querySelector('.thumb')).toBeNull();
    expect(el.querySelector('.item-level')).toBeNull();
    expect(el.textContent).not.toContain('Lv');
  });

  it('无资源（含 markAssetFailed 后 assetUrl 返回 null）原样输出原生回退', () => {
    const lookup = spyLookup(false);
    expect(itemVisual({ kind: 'item', defId: 'scanner', quality: 'purple', size: 48, fallback: FALLBACK }, lookup)).toBe(FALLBACK);
    expect(lookup).toHaveBeenCalledWith('item-body-scanner');
    expect(itemVisual({ kind: 'item', defId: 'scanner', quality: 'purple', size: 48, fallback: '' }, lookup)).toBe('');
  });

  it('recycler 即使有同名资源也不查询，保留原生回退；未映射杂物同理', () => {
    const lookup = spyLookup();
    expect(itemVisual({ kind: 'item', defId: 'recycler', quality: 'green', size: 48, fallback: FALLBACK }, lookup)).toBe(FALLBACK);
    expect(itemVisual({ kind: 'item', defId: 'junk_gray', quality: 'gray', size: 48, fallback: FALLBACK }, lookup)).toBe(FALLBACK);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('未知物品：不查询资源，只有中性占位，不含 defId／品质／等级', () => {
    const lookup = spyLookup();
    // 调用方误带上的身份字段也不能进入输出。
    const leaky = { kind: 'unknown', size: 40, defId: 'scanner', quality: 'purple', level: 7, fallback: FALLBACK } as unknown as ItemVisual;
    const html = itemVisual(leaky, lookup);
    expect(lookup).not.toHaveBeenCalled();
    for (const secret of ['scanner', 'purple', 'Lv', '等级', '7', 'data-quality', '<img', 'fallback']) expect(html).not.toContain(secret);
    const el = parse(html).querySelector<HTMLElement>('.item-visual.unknown')!;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.textContent).toBe('');
  });

  it('等级只显示调用方给出的正整数，作为独立字层', () => {
    const lookup = spyLookup();
    const el = parse(itemVisual({ kind: 'item', defId: 'bulk', quality: 'green', level: 3, size: 48, fallback: FALLBACK }, lookup));
    const level = el.querySelector('.item-visual > .item-level')!;
    expect(level.textContent).toBe('Lv3等级 3');
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(itemVisual({ kind: 'item', defId: 'bulk', quality: 'green', level: bad, size: 48, fallback: FALLBACK }, lookup)).not.toContain('item-level');
    }
    // 无图时等级仍可跟在原生回退后。
    expect(itemVisual({ kind: 'item', defId: 'recycler', quality: 'green', level: 2, size: 48, fallback: FALLBACK }, lookup)).toContain('Lv2');
  });

  it('属性按 esc 转义，尺寸只输出数字', () => {
    const lookup = vi.fn(() => '/x".png?a=<b>&c');
    const html = itemVisual({ kind: 'item', defId: 'ledger', quality: '"><script>x</script>', size: Number.NaN, fallback: '' }, lookup);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(html).toContain('src="/x&quot;.png?a=&lt;b&gt;&amp;c"');
    expect(html).toContain('--iv-size:0px');
  });
});
