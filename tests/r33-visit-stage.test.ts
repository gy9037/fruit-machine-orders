// @vitest-environment happy-dom
// #139/#141 R33：接待街坊左舞台按 R18/R16 接入第三批（R21）角色／道具层。
// 只断言结构、落点、层序、8 客映射、缺层回退与“不整页效果底图”；
// 像素、坐稳关系与设计并排由 .local/pc-art-139/shots-r33-visit 验收。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { readFileSync } from 'node:fs';
import { bpRatio } from '../src/domain';
import * as assets from '../src/ui/assets';
import { driver } from './t4-helpers';
import { mount } from './t6-helpers';
import { newState, sampleConfig } from './helpers';
import type { GameConfig, GameState } from '../src/domain';

const R21 = [
  'STOOL', 'STOOL-SHADOW', 'PHONE-PROP', 'QR-PLATE', 'QR-FACE', 'TABLE-FRONT', 'SCENE-FG-RIGHT',
  'ARONG-BASE', 'ARONG-APRON', 'ARONG-FACE', 'ARONG-EYES-OPEN', 'ARONG-ARMS-RECEIVE',
  'ARONG-BASE-REPAIR', 'R18-PROD-REPAIR-MOTOR-CUT', 'ARONG-ARMS-REPAIR', 'ARONG-TOOL-REPAIR',
];
const R12 = [
  'scene-counter-fanless', 'reception-empty-scene-fanless', 'reception-dialog-clean',
  'scene-door-patch', 'scene-counter-phone-clear-patch',
  'arong-reception', 'arong-repair-v2', 'stool-correct', 'payment-qr',
  'customer-lao_chen-back',
];
const GUESTS = (config: GameConfig): string[] =>
  config.customers.candidates.map((c) => `GUEST-${c.key.toUpperCase()}-BODY`)
    .concat(config.customers.candidates.map((c) => `GUEST-${c.key.toUpperCase()}-FOREARM`));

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

function visitFixture(config = sampleConfig(), tag = 'r33'): { config: GameConfig; state: GameState } {
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000),
    purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000),
  };
  const initial = newState(config, tag);
  initial.inventory.fruits = { ...initial.inventory.fruits, apple: 5, orange: 2 };
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  expect(d.s().customers.activeVisitId).not.toBeNull();
  return { config, state: d.s() };
}

async function openVisit(art: readonly string[], fixture = visitFixture()) {
  const spy = mockArt(art);
  const h = await mount({ config: fixture.config, state: fixture.state });
  h.click('[data-testid=hs-reception]');
  return { h, spy };
}

function stage(h: Awaited<ReturnType<typeof mount>>): HTMLElement {
  return h.root.querySelector<HTMLElement>('.visit-stage')!;
}

function stageSignature(root: ParentNode): string {
  return [...root.querySelectorAll(
    '.visit-scene-art, .visit-scene-left-art, .visit-door-patch, .visit-counter-patch, .visit-owner, .visit-stool, .visit-payment-qr, .visit-phone-art, .visit-table-front, .visit-guest',
  )].map((el) => [
    el.className,
    el.getAttribute('data-asset-id') ?? '',
    el.getAttribute('data-customer-key') ?? '',
    el.getAttribute('data-source') ?? '',
    el.getAttribute('style') ?? '',
  ].join('|')).join('\n');
}

describe('R33 接待左舞台：与主场景同源、三视图不重排', () => {
  it('home／gift／recommend 共用同一份左舞台 DOM，不用整页效果底图', async () => {
    const { h, spy } = await openVisit([...R21, ...R12, ...GUESTS(sampleConfig())]);
    try {
      const home = stage(h);
      expect(home.querySelector('.visit-scene-art')?.getAttribute('data-asset-id')).toBe('scene-counter-fanless');
      expect(home.querySelector('[data-asset-id=reception-scene-clean]')).toBeNull();
      expect(home.querySelector('.visit-scene-left-art')?.getAttribute('data-asset-id')).toBe('reception-empty-scene-fanless');
      const first = stageSignature(home);

      h.click('[data-testid=visit-open-gift]');
      expect(stage(h).getAttribute('data-view')).toBe('gift');
      expect(stageSignature(stage(h))).toBe(first);

      h.click('[data-testid=visit-back]');
      h.click('[data-testid=visit-open-recommend]');
      expect(stage(h).getAttribute('data-view')).toBe('recommend');
      expect(stageSignature(stage(h))).toBe(first);

      // 源码不再消费 R18 整页效果底图。
      const src = readFileSync('src/ui/views/visit.ts', 'utf8');
      expect(src).not.toContain('reception-scene-clean');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('阿荣五层按完整画布原位叠加；眼层统一 ARONG-EYES-OPEN，R12 整图只补缝', async () => {
    const { h, spy } = await openVisit([...R21, ...R12, ...GUESTS(sampleConfig())]);
    try {
      const owner = stage(h).querySelector<HTMLElement>('.visit-owner')!;
      expect(owner.getAttribute('data-activity')).toBe('talk');
      expect(owner.getAttribute('data-source')).toBe('ARONG-BASE+ARONG-APRON+ARONG-FACE+ARONG-EYES-OPEN+ARONG-ARMS-RECEIVE');
      expect(owner.getAttribute('data-eye-source')).toBe('ARONG-EYES-OPEN');
      expect(owner.getAttribute('data-source-underlay')).toBe('arong-reception');
      expect(inline(owner)).toBe('left:0;top:0;width:1586px;height:992px');
      expect(byId(owner, 'ARONG-EYES-OPEN')).not.toBeNull();
      expect(inline(byId(owner, 'ARONG-EYES-OPEN'))).toBe('left:0px;top:0px;width:1586px;height:992px');
      expect(inline(owner.querySelector('.stage-owner-underlay'))).toBe('left:311.3px;top:241px;width:343.4px;height:239.5px');
      // 眼层在脸之后、前臂之前。
      const order = [...owner.querySelectorAll('[data-asset-id]')].map((el) => el.getAttribute('data-asset-id'));
      expect(order).toEqual(['arong-reception', 'ARONG-BASE', 'ARONG-APRON', 'ARONG-FACE', 'ARONG-EYES-OPEN', 'ARONG-ARMS-RECEIVE']);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('凳／软影／手机／码牌／桌沿都是 1586×992 原位层，前臂不穿桌沿、不压手机码牌', async () => {
    const { h, spy } = await openVisit([...R21, ...R12, ...GUESTS(sampleConfig())]);
    try {
      const root = stage(h);
      const stool = root.querySelector<HTMLElement>('[data-testid=visit-stool]')!;
      expect(stool.getAttribute('data-asset-id')).toBe('STOOL');
      expect(inline(stool)).toBe('left:0px;top:0px;width:1586px;height:992px');
      expect(root.querySelector('[data-asset-id=STOOL-SHADOW]')).not.toBeNull();
      expect(inline(root.querySelector('.visit-table-front'))).toBe('left:0px;top:0px;width:1586px;height:992px');
      expect(root.querySelector('.visit-phone-art')?.getAttribute('data-asset-id')).toBe('PHONE-PROP');
      expect(root.querySelector('[data-testid=visit-payment-qr]')?.getAttribute('data-asset-id')).toBe('QR-PLATE');
      expect(root.querySelector('[data-asset-id=QR-FACE]')).not.toBeNull();

      const owner = root.querySelector('.visit-owner')!;
      for (const sel of ['.visit-table-front', '.visit-phone-art', '[data-testid=visit-payment-qr]']) {
        expect(owner.compareDocumentPosition(root.querySelector(sel)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      const css = readFileSync('src/ui/visit.css', 'utf8');
      expect(css).toContain('.visit-stage .visit-owner { z-index: 3; }');
      expect(css).toContain('.visit-stage .visit-table-front { z-index: 4;');
      expect(css).toContain('.visit-stage .visit-phone-art { z-index: 5;');
      expect(css).toContain('.visit-stage .visit-stool { z-index: 4; }');
      expect(css).toContain('.visit-stage .visit-guest { z-index: 6; }');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('来客用同一凳坐高：BODY／FOREARM 原位、R7 源补缝、臀线/鞋底随 manifest', async () => {
    const { h, spy } = await openVisit([...R21, ...R12, ...GUESTS(sampleConfig())]);
    try {
      const guest = stage(h).querySelector<HTMLElement>('.visit-guest')!;
      expect(guest.getAttribute('data-customer-key')).toBe('lao_chen');
      expect(guest.getAttribute('data-avatar-id')).toBe('R18-PROD-AVATAR-LAO_CHEN');
      expect(guest.getAttribute('data-source')).toBe('GUEST-LAO_CHEN-BODY+GUEST-LAO_CHEN-FOREARM');
      expect(guest.getAttribute('data-source-underlay')).toBe('customer-lao_chen-back');
      expect(inline(guest)).toBe('left:0;top:0;width:1586px;height:992px');
      // manifest transform: scale .4, translate (70,336) → 1024×1536 源补缝框 409.6×614.4。
      expect(inline(guest.querySelector('.stage-guest-underlay'))).toBe('left:70px;top:336px;width:409.6px;height:614.4px');
      const order = [...guest.querySelectorAll('[data-asset-id]')].map((el) => el.getAttribute('data-asset-id'));
      expect(order).toEqual(['customer-lao_chen-back', 'GUEST-LAO_CHEN-BODY', 'GUEST-LAO_CHEN-FOREARM']);
      // 无多余腿：来客只有一个 BODY + 一个 FOREARM，不叠第二套 R7 坐姿。
      expect(guest.querySelectorAll('.back-person')).toHaveLength(0);

      const stool = stage(h).querySelector('[data-testid=visit-stool]')!;
      expect(stool.compareDocumentPosition(guest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('8 位候选各自映射同一套 BODY／FOREARM 与 R18 头像 ID', async () => {
    const candidates = sampleConfig().customers.candidates;
    expect(candidates).toHaveLength(8);
    for (const candidate of candidates) {
      const config = sampleConfig();
      config.features.customerFlow = true;
      config.customers.candidates = [candidate];
      config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
      const initial = newState(config, `r33-${candidate.key}`);
      const d = driver(config, initial);
      d.ok({ type: 'StartCustomerFlow' });
      d.advance(1_000);
      const spy = mockArt([...R21, ...R12, ...GUESTS(config)]);
      const h = await mount({ config, state: d.s() });
      try {
        h.click('[data-testid=hs-reception]');
        const guest = stage(h).querySelector<HTMLElement>('.visit-guest')!;
        expect(guest.getAttribute('data-customer-key'), candidate.key).toBe(candidate.key);
        expect(guest.getAttribute('data-avatar-id'), candidate.key).toBe(`R18-PROD-AVATAR-${candidate.key.toUpperCase()}`);
        expect(guest.getAttribute('data-source'), candidate.key).toBe(`GUEST-${candidate.key.toUpperCase()}-BODY+GUEST-${candidate.key.toUpperCase()}-FOREARM`);
      } finally {
        spy.mockRestore();
        h.game.close();
      }
    }
  });

  it('缺 R21 层：阿荣／凳／码牌／手机／来客退回 R12 净件并在 DOM 标 ID', async () => {
    const { h, spy } = await openVisit(R12);
    try {
      const root = stage(h);
      const owner = root.querySelector<HTMLElement>('.visit-owner')!;
      expect(owner.getAttribute('data-missing')).toBe('ARONG-BASE,ARONG-APRON,ARONG-FACE,ARONG-EYES-OPEN,ARONG-ARMS-RECEIVE');
      expect(byId(owner, 'arong-reception')).not.toBeNull();

      const stool = root.querySelector<HTMLElement>('[data-testid=visit-stool]')!;
      expect(stool.getAttribute('data-missing')).toBe('STOOL');
      expect(stool.querySelector('img')?.getAttribute('data-asset-id')).toBe('stool-correct');
      expect(inline(stool)).toBe('--x:281;--y:747;--w:166;--h:221');

      const qr = root.querySelector<HTMLElement>('[data-testid=visit-payment-qr]')!;
      expect(qr.getAttribute('data-missing')).toBe('QR-PLATE');
      expect(qr.querySelector('img')?.getAttribute('data-asset-id')).toBe('payment-qr');
      expect(inline(qr)).toBe('--x:642;--y:460;--w:48.5;--h:60');

      const slot = root.querySelector<HTMLElement>('[data-testid=visit-phone-slot]')!;
      expect(slot.getAttribute('data-missing')).toBe('PHONE-PROP');
      expect(slot.querySelector('img')).toBeNull();

      const guest = root.querySelector<HTMLElement>('.visit-guest')!;
      expect(guest.getAttribute('data-missing')).toBe('GUEST-LAO_CHEN-BODY,GUEST-LAO_CHEN-FOREARM');
      expect(guest.querySelector('img')?.getAttribute('data-asset-id')).toBe('customer-lao_chen-back');
      expect(root.querySelector('.visit-table-front')).toBeNull();
      expect(root.querySelector('.visit-stool-shadow')).toBeNull();
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('空态忙修：R21 修理前臂在桌沿之下；无来客、无假人', async () => {
    const spy = mockArt([...R21, ...R12]);
    const h = await mount({ state: newState(sampleConfig(), 'r33-empty') });
    try {
      h.app.ui.page = 'visit';
      h.app.ui.visitView = 'home';
      h.app.render();
      const root = stage(h);
      expect(root.getAttribute('data-view')).toBe('empty');
      const owner = root.querySelector<HTMLElement>('.visit-owner')!;
      expect(owner.getAttribute('data-activity')).toBe('repair');
      expect(owner.getAttribute('data-source')).toBe('ARONG-BASE-REPAIR+R18-PROD-REPAIR-MOTOR-CUT+ARONG-ARMS-REPAIR+ARONG-TOOL-REPAIR');
      expect(root.querySelector('.visit-guest')).toBeNull();
      const table = root.querySelector('.visit-table-front')!;
      expect(owner.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const order = [...owner.querySelectorAll('[data-asset-id]')].map((el) => el.getAttribute('data-asset-id'));
      expect(order).toEqual(['ARONG-BASE-REPAIR', 'R18-PROD-REPAIR-MOTOR-CUT', 'ARONG-ARMS-REPAIR', 'ARONG-TOOL-REPAIR']);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});
