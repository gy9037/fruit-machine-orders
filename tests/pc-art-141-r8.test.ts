// @vitest-environment happy-dom
// #141 R8 机台 UI：灯格去方形 tile、结果纸只留水果个数+得分、顶部最小 HUD、操作排状态条。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from '../src/ui/assets';
import { qualityBadge, qualityText } from '../src/ui/format';
import { resetGuide } from '../src/ui/guide';
import { completed118 } from './first-repair-helpers';
import { mount, openMachine } from './t6-helpers';

type H = Awaited<ReturnType<typeof mount>>;
const skipStory = (h: H): void => {
  if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
};

describe('#141 R8 机台 UI', () => {
  beforeEach(() => resetGuide());

  it('24 灯格只画透明符号：不铺 tile，坐标与倍率档写在同一 style 属性里', async () => {
    const real = assets.assetUrl;
    const spy = vi.spyOn(assets, 'assetUrl').mockImplementation((id) => {
      if (id === 'lamp-symbol-apple') return '/lamp-apple.png';
      if (id === 'symbol-tile-apple') return '/tile-apple.png';
      return real(id);
    });
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    const lamps = [...h.root.querySelectorAll<HTMLElement>('.lamp')];
    expect(lamps).toHaveLength(24);
    const apple = lamps.find((el) => el.getAttribute('data-cell-index') === '4')!;
    expect(apple.style.getPropertyValue('--x')).not.toBe('');
    expect(apple.style.getPropertyValue('--w')).toBe('76');
    expect(apple.style.getPropertyValue('--lamp-scale')).not.toBe('');
    expect(apple.querySelector('.lamp-symbol')!.getAttribute('src')).toBe('/lamp-apple.png');
    expect(apple.querySelector('.lamp-tile')).toBeNull();
    spy.mockRestore();
    h.game.close();
  });

  it('左侧结果纸只剩水果个数与得分：无交易号/明细/扣分/已入库标签上屏，顶部不再重复', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    const rec = h.root.querySelector('[data-testid=mc-record]')!;
    expect(rec.classList.contains('is-zero')).toBe(true);
    expect(rec.querySelector('[data-testid=mc-result-fruits]')!.textContent).toBe('尚无记录');
    expect(rec.querySelector('[data-testid=mc-result-fruits] .mc-line-label')).toBeNull();
    expect(rec.querySelector('[data-testid=mc-result-points]')!.textContent).toContain('上局得分');
    expect(rec.querySelector<HTMLButtonElement>('[data-testid=machine-detail]')!.hidden).toBe(true);
    expect(rec.querySelector('[data-testid=machine-detail]')!.closest('.m35-record-side')).not.toBeNull();
    expect(rec.querySelector('[data-testid=mc-result-meta]')!.closest('.mc-legacy-copy')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=machine-last-points]')).toBeNull();
    expect(h.root.querySelector('.mc-point-strip')).toBeNull();
    // 左栏不再上屏投币/余额/扣款块（DOM 仍保留给试算与测试）。
    expect(h.root.querySelector('[data-testid=credit-panel]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=mc-feedback]')).not.toBeNull();
    h.game.close();
  });

  it('顶部只留返回/资金/设置：不叠第二块“荣记修理铺”木框，资金落在原画黑牌上', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    expect(h.root.querySelector('.mc-title')).toBeNull();
    const funds = h.root.querySelector<HTMLElement>('[data-testid=machine-funds]')!;
    expect(funds.style.getPropertyValue('--x')).toBe('1360');
    expect(funds.style.getPropertyValue('--y')).toBe('12');
    expect(funds.textContent).toContain('币');
    const settings = h.root.querySelector<HTMLElement>('.mc-settings')!;
    expect(settings.style.getPropertyValue('--x')).toBe('1524');
    expect(settings.querySelector('span')!.className).toBe('m35-gear');
    expect(settings.textContent).toBe('⚙');
    h.game.close();
  });

  it('操作排下方状态条说明本次押注/扣分，不在左栏重复投币', async () => {
    const h = await mount({ state: completed118().s() });
    skipStory(h);
    openMachine(h);
    expect(h.text('[data-testid=mc-deck-status]')).toContain('押分');
    h.click('[data-action=bet-inc][data-arg=apple]');
    // 机台分为 0 时状态条优先说明原因（比“押 1 注”更有用）；有分时显示本次扣分。
    expect(h.text('[data-testid=mc-deck-status]')).toMatch(/机台分不足：本次押 1 分|本次押 1 注/);
    h.game.close();
  });

  it('品质只显示形状徽记，不再出现 Q 序号文本', () => {
    expect(qualityBadge('gold')).toContain('quality-shape');
    expect(qualityBadge('gold')).toContain('◆');
    expect(qualityBadge('gold')).not.toContain('Q5');
    expect(qualityText('gray')).toBe('○ 灰');
    expect(qualityText('red')).toBe('★ 红');
  });
});
