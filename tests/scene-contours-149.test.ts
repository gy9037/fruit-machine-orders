// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clippedSceneButton, sceneContour, sceneContourMarkup } from '../src/ui/scene-contours';

describe('#149 contour input without public private geometry', () => {
  it('preserves native keyboard/action semantics and intersects separate occluder complements', () => {
    const shape='M0 0H100V100H0Z';
    const groups=[['M10 10H60V60H10Z','M20 20H30V30H20Z'],['M40 40H80V80H40Z']];
    const root=document.createElement('div');
    root.innerHTML=clippedSceneButton('<button data-action="scene-visit" data-arg="vs_1" aria-label="接待" disabled style="left:10px">接待</button>',shape,groups,'reception');
    const b=root.querySelector('button')!;
    expect(b.disabled).toBe(true);
    expect(b.dataset.action).toBe('scene-visit');expect(b.dataset.arg).toBe('vs_1');
    expect(b.getAttribute('aria-label')).toBe('接待');expect(b.textContent).toBe('接待');
    expect(root.querySelectorAll('.scene-contour-clip')).toHaveLength(2);
    const inner=b.parentElement!,outer=inner.parentElement!;
    expect(inner.getAttribute('style')).toContain(groups[0]!.join(' '));
    expect(inner.getAttribute('style')).not.toContain(groups[1]![0]);
    expect(outer.getAttribute('style')).toContain(groups[1]![0]);
    expect(b.getAttribute('style')).toContain(shape);
    expect(b.getAttribute('style')).not.toContain('left:10px');
  });
  it('#221 removes only the stool glow and keeps native hit/keyboard/action semantics', () => {
    const t = {id:'reception',assetId:'private-stool-outline',d:'M0 0H100V100H0Z',anchor:[50,50] as [number,number]};
    const button = '<button data-action="reception-empty" data-testid="hs-reception" aria-label="接待区：现在没有街坊在等"><span>接待区</span></button>';
    const root = document.createElement('div'); root.innerHTML = sceneContourMarkup(t,button,'/ignored-private.svg');
    expect(root.querySelector('.scene-contour-outline')).toBeNull();
    expect(root.querySelector('.scene-reception-focus')?.textContent).toBe('接待区');
    expect(root.querySelector('button')?.dataset.action).toBe('reception-empty');
    expect(root.querySelector('button')?.getAttribute('aria-label')).toContain('现在没有街坊在等');
    // #190：路径裁切从按钮挪到外层 .scene-contour-clip，按钮只占外接框；命中形状不变。
    expect(root.querySelector('button')?.parentElement?.getAttribute('style')).toContain(t.d);
    expect(root.querySelector('button')?.parentElement?.classList.contains('scene-contour-clip')).toBe(true);
    root.innerHTML = sceneContourMarkup({...t,id:'machine'},button,'/ignored-private.svg');
    expect(root.querySelector('.scene-contour-outline')?.getAttribute('src')).toBe('/ignored-private.svg');
    expect(root.querySelector('.scene-reception-focus')).toBeNull();
  });
  it('does not expose a preview-only role as an actionable contour',()=>{
    expect(sceneContour('arong-repair')).toBeNull();
    expect(sceneContour('shopkeeper')).toBeNull();
    expect(sceneContour('guest')).toBeNull();
  });
});

// #190 私图验收：H5 轮廓按钮整块铺满 1586×992 再按路径裁切，DOM 框就是整张场景，
// 「便笺中心」= 场景中心，落在仓库热点上（四种窗口 19×19 采样仅 1/361 命中便笺）。
// 场景热点改为：轮廓裁切放在不接点击的外层，按钮本身只占路径外接框。
describe('#190 场景轮廓按钮只占自身路径外接框', () => {
  const phone = { id: 'phone', assetId: 'private-phone-outline', d: 'M602 456L652 456L652 524L602 524Z', hitD: 'M596 450 L658 450 L658 532 L596 532 Z', anchor: [627, 490] as [number, number] };
  const button = '<button type="button" class="sc-hotspot art-phone" style="left:1px;top:2px;width:3px;height:4px" data-action="nav" data-arg="orders" data-testid="scene-order-note" aria-label="手机">手机</button>';

  it('按钮框等于命中路径的外接框，裁切在外层', () => {
    const root = document.createElement('div');
    root.innerHTML = sceneContourMarkup(phone, button, '/ignored-private.svg');
    const b = root.querySelector<HTMLButtonElement>('[data-testid=scene-order-note]')!;
    const style = b.getAttribute('style') ?? '';
    expect(style).toContain('left:596px');
    expect(style).toContain('top:450px');
    expect(style).toContain('width:62px');
    expect(style).toContain('height:82px');
    expect(style).not.toContain('1586px');
    expect(style).not.toContain('clip-path');
    const clip = b.parentElement!;
    expect(clip.classList.contains('scene-contour-clip')).toBe(true);
    expect(clip.getAttribute('style')).toContain(phone.hitD);
    expect(b.dataset.sceneContour).toBe('phone');
    expect(b.dataset.action).toBe('nav');
  });

  it('外接框覆盖相对命令、三次曲线和圆弧的整条路径', async () => {
    const { pathBounds } = await import('../src/ui/scene-contours');
    expect(pathBounds('M10 20 h30 v40 h-30 z')).toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(pathBounds('M0 0 C 10 -10, 20 30, 40 0 Z')).toEqual({ x: 0, y: -10, w: 40, h: 40 });
    // 圆弧：从 (100,100) 到 (140,100) 的半个椭圆（rx 20、ry 10），外接框至少覆盖 x 100–140 与弧所在的一侧。
    const arc = pathBounds('M100,100 a20,10 0 0 1 40,0')!;
    expect(arc.x).toBeLessThanOrEqual(100.01);
    expect(arc.x + arc.w).toBeGreaterThanOrEqual(139.99);
    expect(arc.h).toBeGreaterThanOrEqual(9.9);
    expect(arc.w).toBeLessThan(41);
    expect(arc.h).toBeLessThan(11);
    expect(pathBounds('not a path')).toBeNull();
  });

  it('裁切层的参考盒是场景原点 1586×992（场景绝对坐标的路径才对得上）', () => {
    const css = readFileSync('src/ui/stage.css', 'utf8');
    const rule = css.match(/\.scene-contour-target,\s*\.scene-contour-clip\s*\{([^}]*)\}/);
    expect(rule, 'stage.css 应有 .scene-contour-target, .scene-contour-clip 规则').not.toBeNull();
    const body = rule![1]!.replace(/\s+/g, '');
    expect(body).toContain('position:absolute');
    expect(body).toContain('inset:0');
    expect(body).toContain('width:1586px');
    expect(body).toContain('height:992px');
    expect(body).toContain('pointer-events:none');
  });
});
