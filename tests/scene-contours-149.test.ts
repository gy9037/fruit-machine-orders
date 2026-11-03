// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { clippedSceneButton, sceneContour } from '../src/ui/scene-contours';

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
  it('does not expose a preview-only role as an actionable contour',()=>{
    expect(sceneContour('arong-repair')).toBeNull();
    expect(sceneContour('shopkeeper')).toBeNull();
    expect(sceneContour('guest')).toBeNull();
  });
});
