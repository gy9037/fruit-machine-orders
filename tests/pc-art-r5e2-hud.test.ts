// @vitest-environment happy-dom
// #141 R5E2：跨页顶栏/底栏一致性契约。只验证共用外壳与钱包/返回/关闭件存在，
// 几何与颜色由 local 截图和 probe 验证，不在 happy-dom 里伪造布局。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { completed118 } from './first-repair-helpers';
import { mount, openMachine, openShop, openShopBoxes } from './t6-helpers';

describe('#141 R5E2 顶栏/底栏共用外壳', () => {
  it('共用样式含场景基准的木牌、纸钱包、主次按钮与 44px 命中变量', () => {
    const css = readFileSync('src/ui/hud.css', 'utf8');
    for (const token of ['--hud-wood', '--hud-paper', '--hud-focus', '.hud-wallet', '.hud-back', '.hud-close', '.hud-primary', '.hud-secondary']) {
      expect(css).toContain(token);
    }
    expect(css).toContain('min-height: 44px');
  });

  it('搜箱返回/关闭用显式 0,4 木牌 selector，压过 workshop.css 的未带净件回退', () => {
    const hud = readFileSync('src/ui/hud.css', 'utf8');
    // `.search-stage .search-hit-layer .search-hit.search-hit-back` 比
    // `.search-stage .search-hit:not(:has(.search-hit-img))` 多一层 class，且只命中 back/close。
    expect(hud).toContain('.search-stage .search-hit-layer .search-hit.search-hit-back');
    expect(hud).toContain('.search-stage .search-hit-layer .search-hit.search-hit-close');
    expect(hud).toContain('border: 2px solid var(--hud-wood-line)');
    const workshop = readFileSync('src/ui/workshop.css', 'utf8');
    expect(workshop).toContain('.search-stage .search-hit:not(:has(.search-hit-img))');
  });

  it('场景、水果机、库存、手机、系统、改装、杂货铺顶栏都露出同一套返回/钱包/关闭件（系统页以画外顶栏返回与设置代替画内关闭）', async () => {
    const h = await mount({ state: completed118().s() });
    expect(h.root.querySelector('[data-testid=quick-settings]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=quick-machine]')).not.toBeNull();

    if (h.root.querySelector('[data-action=prologue-skip]')) h.click('[data-action=prologue-skip]');
    openMachine(h);
    expect(h.root.querySelector('[data-testid=machine-back]')?.textContent).toContain('返回店铺');
    expect(h.text('[data-testid=machine-funds]')).toContain('💰');
    expect(h.text('[data-testid=machine-funds]')).toContain('冻结');
    expect(h.text('.mc-settings')).toContain('设置');
    h.click('[data-testid=machine-back]');

    h.click('[data-testid=scene-order-note]');
    expect(h.root.querySelector('[data-testid=phone-hud-wallet]')).not.toBeNull();
    expect(h.text('.phone-back')).toContain('返回店铺');
    h.click('[data-testid=phone-close]');

    h.click('[data-action="nav"][data-arg=inventory]');
    expect(h.root.querySelector('[data-testid=inventory-wallet]')).not.toBeNull();
    expect(h.text('[data-testid=inventory-back]')).toContain('返回店铺');
    h.click('[data-testid=inventory-close]');

    h.click('[data-testid=quick-settings]');
    expect(h.root.querySelector('[data-testid=system-wallet]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=sys-chrome-top]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=sys-gear]')).not.toBeNull();
    expect(h.text('[data-testid=sys-back]')).toContain('返回店铺');
    h.click('[data-testid=sys-back]');

    h.click('[data-testid=hs-workshop]');
    expect(h.root.querySelector('[data-testid=workshop-wallet]')).not.toBeNull();
    expect(h.text('.ws-nav-back')).toContain('返回店铺');
    h.click('.ws-nav-close');

    openShop(h);
    expect(h.text('[data-testid=shop-funds]')).toContain('💰');
    expect(h.text('[data-testid=shop-funds]')).toContain('冻结');
    expect(h.text('.shop-hit-back')).toContain('返回店铺');
    openShopBoxes(h);
    expect(h.text('[data-testid=shop-funds]')).toContain('💰');
    h.click('.shop-hit-close');
    h.game.close();
  });
});
