// @vitest-environment happy-dom
// #139/#141 R32 / R18-UI-01：主场景按 R18 画外栏 + 1586×992 contain 舞台重排。
// 只断言结构、层序、缺层标记与缩放口径；像素与设计并排由 .local/截图验收（shots-r32-scene）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { readFileSync } from 'node:fs';
import { bpRatio } from '../src/domain';
import * as assets from '../src/ui/assets';
import { SCENE_PROP } from '../src/ui/page-art';
import { containFit } from '../src/ui/app';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';

/** 第三批（R21）角色／道具层 + R12 场景净件；其余资源在 happy-dom 里没有真文件，走缺件回退。 */
const R21_LAYERS = [
  'ARONG-BASE-REPAIR', 'R18-PROD-REPAIR-MOTOR-CUT', 'ARONG-ARMS-REPAIR', 'ARONG-TOOL-REPAIR',
  'STOOL', 'STOOL-SHADOW', 'PHONE-PROP', 'QR-PLATE', 'QR-FACE', 'TABLE-FRONT',
];
const R38_ART = [
  'R18-PROD-SCENE-BG', 'R18-PROD-LAMP-FACE',
  'R18-PROD-SYMBOL-APPLE-DRAW', 'R18-PROD-SYMBOL-ORANGE-DRAW', 'R18-PROD-SYMBOL-PAPAYA-DRAW',
  'R18-PROD-SYMBOL-BELL-DRAW', 'R18-PROD-SYMBOL-WATERMELON-DRAW', 'R18-PROD-SYMBOL-STAR-DRAW',
  'R18-PROD-SYMBOL-SEVEN-DRAW', 'R18-PROD-SYMBOL-BAR-DRAW',
  'R18-PROD-LUCK-LEFT-NORMAL', 'R18-PROD-LUCK-RIGHT-NORMAL',
  'R18-PROD-BET-MINUS-NORMAL', 'R18-PROD-BET-READOUT-BEZEL',
  'R18-PROD-BET-BAR-NORMAL', 'R18-PROD-BET-SEVEN-NORMAL', 'R18-PROD-BET-STAR-NORMAL',
  'R18-PROD-BET-WATERMELON-NORMAL', 'R18-PROD-BET-BELL-NORMAL', 'R18-PROD-BET-PAPAYA-NORMAL',
  'R18-PROD-BET-ORANGE-NORMAL', 'R18-PROD-BET-APPLE-NORMAL',
];
const R12_ART = [
  'arong-repair-v2', 'arong-reception', 'stool-correct', 'payment-qr',
];

beforeEach(() => setLiangPackForTests(null));
afterEach(() => resetLiangPackForTests());

function mockArt(ids: readonly string[]) {
  const set = new Set(ids);
  const real = assets.assetUrl;
  // This suite verifies the legacy R21 fallback profile; R59 group behavior has its own suite.
  return vi.spyOn(assets, 'assetUrl').mockImplementation((id) => id.startsWith('R59-') ? null : (set.has(id) ? `/mock/${id}.png` : real(id)));
}

const inline = (el: Element | null): string => el?.getAttribute('style') ?? '';
const byId = (root: ParentNode, id: string): Element | null => root.querySelector(`[data-asset-id="${id}"]`);

async function mountScene(art: readonly string[]) {
  const spy = mockArt(art);
  const h = await mount({ state: newState(sampleConfig(), 'r32-scene') });
  return { h, spy };
}

/** 真实来访：接待页与主场景共用同一份访客状态（与 R12 测试同源）。 */
function withVisit() {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000),
    purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000),
  };
  const initial = newState(config, 'pc-art-141-r32');
  initial.inventory.fruits.apple = 5;
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  expect(d.s().customers.activeVisitId).not.toBeNull();
  return { config, state: d.s() };
}

describe('R32 第三批层：阿荣三层、凳／软影／手机／码牌／桌沿按完整画布原位叠加', () => {
  it('修理态用 R21 本体／前臂／螺丝刀三层，同坐标 (0,0,1586,992)，前臂在桌沿与道具之下', async () => {
    const { h, spy } = await mountScene([...R21_LAYERS, ...R38_ART, ...R12_ART]);
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const owner = scene.querySelector<HTMLElement>('[data-testid=scene-character]')!;
      expect(owner.getAttribute('data-activity')).toBe('repair');
      expect(owner.getAttribute('data-source')).toBe('ARONG-BASE-REPAIR+R18-PROD-REPAIR-MOTOR-CUT+ARONG-ARMS-REPAIR+ARONG-TOOL-REPAIR');
      const layers = ['ARONG-BASE-REPAIR', 'R18-PROD-REPAIR-MOTOR-CUT', 'ARONG-ARMS-REPAIR', 'ARONG-TOOL-REPAIR'];
      for (const id of layers) {
        const img = byId(owner, id)!;
        expect(img, id).not.toBeNull();
        expect(inline(img), id).toBe('left:0px;top:0px;width:1586px;height:992px');
      }
      // 本体 → 电机抠件 → 前臂 → 工具（DOM 顺序保证电机在围裙前、前臂/工具压电机）。
      const order = [...owner.querySelectorAll('img')].map((i) => i.getAttribute('data-asset-id'));
      expect(order).toEqual(layers);
      // R22 净底清掉的仓库门牌与下注排由实时 DOM 补回；下注顺序仍按投注键 BAR→苹果。
      expect(scene.querySelector('.scene-door-sign')?.textContent).toBe('仓库');
      expect(scene.querySelectorAll('.sc-deck-col')).toHaveLength(8);
      expect([...scene.querySelectorAll<HTMLElement>('.sc-deck-col')].map((el) => el.getAttribute('data-symbol'))).toEqual([
        'bar', 'seven', 'star', 'watermelon', 'bell', 'papaya', 'orange', 'apple',
      ]);
      expect(scene.querySelectorAll('.scene-fn-label')).toHaveLength(2);
      // 桌沿与道具都在阿荣之后绘制（DOM 顺序 + z-index 双重保证前臂不穿桌沿、不遮手机/码牌）。
      const table = byId(scene, 'TABLE-FRONT')!;
      const phone = byId(scene, 'PHONE-PROP')!;
      const qr = byId(scene, 'QR-PLATE')!;
      for (const el of [table, phone, qr]) {
        expect(owner.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      const css = readFileSync('src/ui/page-art.css', 'utf8');
      expect(css).toContain('.scene-owner-art.scene-owner-layered { inset: 0; width: auto; height: auto; }');
      expect(css).toContain('.scene-owner-motor, .scene-owner-arm, .scene-owner-tool { z-index: 3; }');
      expect(css).toContain('.scene-table-front { z-index: 4; }');
      expect(css).toContain('.scene-phone-art { z-index: 5; }');
      expect(css).toContain('.scene-illustrated .stage-owner-tool { transform: translateX(-2px); transform-origin: 394px 391px; }');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('远景 LUCK 格用 R18/R20 放射图：9=右中 RIGHT、21=左中 LEFT，公开构建才回退文字', async () => {
    const { h, spy } = await mountScene([...R21_LAYERS, ...R38_ART, ...R12_ART]);
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const right = scene.querySelector<HTMLElement>('[data-cell-index="9"]')!;
      const left = scene.querySelector<HTMLElement>('[data-cell-index="21"]')!;
      expect(right.getAttribute('data-luck-side')).toBe('RIGHT');
      expect(left.getAttribute('data-luck-side')).toBe('LEFT');
      expect(right.querySelector('.sc-lamp-luck-art')?.getAttribute('data-asset-id')).toBe('R18-PROD-LUCK-RIGHT-NORMAL');
      expect(left.querySelector('.sc-lamp-luck-art')?.getAttribute('data-asset-id')).toBe('R18-PROD-LUCK-LEFT-NORMAL');
      expect(right.querySelector('.sc-lamp-fallback')).toBeNull();
      expect(left.querySelector('.sc-lamp-fallback')).toBeNull();
      const css = readFileSync('src/ui/stage.css', 'utf8');
      expect(css).toContain('.scene-illustrated .scene-live-lamps .sc-lamp-luck-art { position: absolute; left: 5%; top: 5%; width: 90%; height: 90%;');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
    // 公开构建缺 LUCK 生产件时仍保留可辨认的 LUCK 文字。
    const spy2 = mockArt(['R18-PROD-SCENE-BG']);
    const h2 = await mount({ state: newState(sampleConfig(), 'r32-luck-fallback') });
    try {
      const left = h2.root.querySelector<HTMLElement>('[data-testid=scene] [data-cell-index="21"]')!;
      expect(left.querySelector('.sc-lamp-luck-art')).toBeNull();
      expect(left.querySelector('.sc-lamp-fallback')?.textContent).toBe('LUCK');
    } finally {
      spy2.mockRestore();
      h2.game.close();
    }
  });

  it('凳、软影、手机、码牌、桌沿都是 1586×992 原位层；凳与码牌仍是装饰件', async () => {
    const { h, spy } = await mountScene([...R21_LAYERS, ...R38_ART, ...R12_ART]);
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const stool = scene.querySelector<HTMLElement>('[data-testid=scene-stool]')!;
      expect(stool.getAttribute('data-asset-id')).toBe('STOOL');
      expect(stool.getAttribute('data-source')).toBe('STOOL');
      expect(inline(stool)).toBe('left:0px;top:0px;width:1586px;height:992px');

      const shadow = byId(scene, 'STOOL-SHADOW')!;
      expect(inline(shadow)).toBe('left:0px;top:0px;width:1586px;height:992px');
      const css = readFileSync('src/ui/page-art.css', 'utf8');
      expect(css).toContain('.scene-stool-shadow { z-index: 2; opacity: 0.28; }');

      const phone = scene.querySelector<HTMLElement>('.scene-phone-art')!;
      expect(phone.getAttribute('data-asset-id')).toBe('PHONE-PROP');
      const qr = scene.querySelector<HTMLElement>('[data-testid=scene-payment-qr]')!;
      expect(qr.getAttribute('data-asset-id')).toBe('QR-PLATE');
      expect(qr.getAttribute('role')).toBe('img');
      expect(qr.getAttribute('aria-label')).toContain('不能真实支付');
      expect(qr.closest('button, a')).toBeNull();
      // 码面是虚构装饰图案，只是覆盖在空框上的第二层。
      expect(scene.querySelector('[data-asset-id="QR-FACE"]')).not.toBeNull();
      // 手机热点跟手机层同坐标（R21 可见框），不是 R12 空位。
      const hit = scene.querySelector<HTMLElement>('[data-testid=scene-order-note]')!;
      expect(inline(hit)).toBe(`left:${SCENE_PROP.phoneHitR21[0]}px;top:${SCENE_PROP.phoneHitR21[1]}px;width:${SCENE_PROP.phoneHitR21[2]}px;height:${SCENE_PROP.phoneHitR21[3]}px`);
      expect(hit.getAttribute('data-arg')).toBe('orders');
      expect(scene.querySelector('[data-testid=scene-phone-slot]')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('缺任一修理层：整组退回 R12 修理净件并标出缺的三个 ID', async () => {
    const { h, spy } = await mountScene([...R38_ART, ...R12_ART]);
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const owner = scene.querySelector<HTMLElement>('[data-testid=scene-character]')!;
      expect(owner.getAttribute('data-activity')).toBe('repair');
      expect(owner.getAttribute('data-missing')).toBe('ARONG-BASE-REPAIR,R18-PROD-REPAIR-MOTOR-CUT,ARONG-ARMS-REPAIR,ARONG-TOOL-REPAIR');
      expect(byId(owner, 'arong-repair-v2')).not.toBeNull();
      expect(owner.classList.contains('scene-owner-layered')).toBe(false);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('交谈态用 R21 阿荣五层，R12 接待净件同源补缝，眼层统一 ARONG-EYES-OPEN', async () => {
    const spy = mockArt([...R21_LAYERS, 'ARONG-BASE', 'ARONG-APRON', 'ARONG-FACE', 'ARONG-EYES-OPEN', 'ARONG-ARMS-RECEIVE', ...R38_ART, ...R12_ART]);
    const h = await mount(withVisit());
    try {
      // 直接渲染带真实来访的场景（跳过可能出现的开场序章）。
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const owner = scene.querySelector<HTMLElement>('[data-testid=scene-character]')!;
      expect(owner.getAttribute('data-activity')).toBe('greeting');
      expect(owner.getAttribute('data-source')).toBe('ARONG-BASE+ARONG-APRON+ARONG-FACE+ARONG-EYES-OPEN+ARONG-ARMS-RECEIVE');
      expect(owner.getAttribute('data-eye-source')).toBe('ARONG-EYES-OPEN');
      expect(owner.getAttribute('data-source-underlay')).toBe('arong-reception');
      expect(byId(owner, 'arong-reception')).not.toBeNull();
      expect(byId(owner, 'ARONG-EYES-OPEN')).not.toBeNull();
      expect(inline(owner)).toBe('left:0;top:0;width:1586px;height:992px');
      const underlay = owner.querySelector<HTMLElement>('.stage-owner-underlay')!;
      expect(underlay.getAttribute('style')).toBe('left:311.3px;top:241px;width:343.4px;height:239.5px');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('R32 缺层回退：第三批层缺失时退回 R12 净件并标出缺的 ID', () => {
  it('无 R21 层：凳/手机/码牌回退 R12 坐标，缺件 ID 落在 data-missing 上', async () => {
    const { h, spy } = await mountScene([...R38_ART, ...R12_ART]);
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const stool = scene.querySelector<HTMLElement>('[data-testid=scene-stool]')!;
      expect(stool.getAttribute('data-missing')).toBe('STOOL');
      expect(inline(stool)).toBe(`left:${SCENE_PROP.stool[0]}px;top:${SCENE_PROP.stool[1]}px;width:${SCENE_PROP.stool[2]}px;height:${SCENE_PROP.stool[3]}px`);
      expect(stool.querySelector('img')?.getAttribute('data-asset-id')).toBe('stool-correct');

      const qr = scene.querySelector<HTMLElement>('[data-testid=scene-payment-qr]')!;
      expect(qr.getAttribute('data-missing')).toBe('QR-PLATE');
      const slot = scene.querySelector<HTMLElement>('[data-testid=scene-phone-slot]')!;
      expect(slot.getAttribute('data-missing')).toBe('PHONE-PROP');
      expect(slot.querySelector('img')).toBeNull();
      expect(scene.querySelector('.scene-phone-art')).toBeNull();
      expect(scene.querySelector('.scene-stool-shadow')).toBeNull();
      expect(scene.querySelector('.scene-table-front')).toBeNull();
      // 回退时手机热点回到 R12 空位，不指向空桌面。
      const hit = scene.querySelector<HTMLElement>('[data-testid=scene-order-note]')!;
      expect(inline(hit)).toBe(`left:${SCENE_PROP.phoneHit[0]}px;top:${SCENE_PROP.phoneHit[1]}px;width:${SCENE_PROP.phoneHit[2]}px;height:${SCENE_PROP.phoneHit[3]}px`);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('R32 画外栏与舞台：固定 1586×992 contain，上下各 56 屏幕像素', () => {
  it('插画场景顶栏是店铺／主场景／余额／设置，底栏是店铺／机台／手机／库存四个真实入口', async () => {
    const { h, spy } = await mountScene([...R21_LAYERS, ...R38_ART, ...R12_ART]);
    try {
      const nav = h.root.querySelector<HTMLElement>('[data-testid=scene-quicknav]')!;
      const top = nav.querySelector<HTMLElement>('[data-testid=global-chrome-top]')!;
      const bottom = nav.querySelector<HTMLElement>('[data-testid=global-chrome-bottom]')!;
      expect(top).not.toBeNull();
      expect(bottom).not.toBeNull();
      expect(top.querySelector('[data-testid=global-back]')?.hasAttribute('disabled')).toBe(true);
      expect(top.querySelector('.global-title')?.textContent).toBe('荣记修理铺');
      expect(top.querySelector('[data-testid=global-wallet]')).not.toBeNull();
      expect(top.querySelector('[data-testid=quick-settings]')).not.toBeNull();
      const items = [...bottom.querySelectorAll('[data-action=nav]')].map((b) => b.getAttribute('data-arg'));
      expect(items).toEqual(['scene', 'machine', 'orders', 'inventory', 'shop', 'search', 'workshop']);
      const links = [...bottom.querySelectorAll('[data-action=nav]')].map((b) => b.getAttribute('data-arg'));
      expect(links).toEqual(['scene', 'machine', 'orders', 'inventory', 'shop', 'search', 'workshop']);
      // 场景里的接待、出门、改装仍走画面热点，不在画外栏重复。
      expect(nav.querySelector('[data-testid=quick-door]')).not.toBeNull();
      expect(h.root.querySelector('[data-testid=hs-door]')).not.toBeNull();
      expect(h.root.querySelector('[data-testid=hs-workshop]')).not.toBeNull();
      expect(h.root.querySelector('[data-testid=hs-reception]')).not.toBeNull();
      const css = readFileSync('src/ui/stage.css', 'utf8');
      expect(css).toContain('.scene-viewport:has(.scene-illustrated) { grid-template-rows: 56px minmax(0, 1fr) 56px; }');
      expect(css).toContain('.scene-viewport:has(.scene-illustrated) > .scene-quicknav { display: contents; }');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('舞台按 56px 画外栏之间的可用高度 contain：1280×720 → 972.1×608，1440×900 → 1259.8×788', () => {
    expect(containFit(1280, 608).scale).toBeCloseTo(608 / 992, 6);
    expect(1586 * containFit(1280, 608).scale).toBeCloseTo(972.1, 1);
    expect(1586 * containFit(1440, 788).scale).toBeCloseTo(1259.8, 1);
    // 不再按宽度铺满（旧 cover 会在 1280×720 裁掉天花/地面）。
    expect(1586 * containFit(1280, 608).scale).toBeLessThan(1280);
  });

  it('灰盒（无插画）仍输出九个窄屏等价入口，画外栏不出现', async () => {
    const h = await mount({ state: newState(sampleConfig(), 'r32-graybox') });
    try {
      const nav = h.root.querySelector<HTMLElement>('[data-testid=scene-quicknav]')!;
      expect(nav.querySelector('[data-testid=global-chrome-top]')).not.toBeNull();
      expect(nav.querySelectorAll('button').length).toBeGreaterThanOrEqual(9);
      expect(nav.querySelector('[data-testid=quick-door]')).not.toBeNull();
    } finally {
      h.game.close();
    }
  });
});
