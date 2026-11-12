// @vitest-environment happy-dom
// #141 R12：门框/桌面净位补片、修理动作 v2、QR/手机右移、接待忙修 owner、凳子层序与坐高、
// 机台顶沿 v2 与原生返回按钮。只断言结构、坐标与层序；像素/alpha 与视觉由 .local 截图验收。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiangPackForTests, setLiangPackForTests } from '../src/ui/liang-layers';
import { readFileSync } from 'node:fs';
import { bpRatio } from '../src/domain';
import * as assets from '../src/ui/assets';
import { BACK_PLACE, SCENE_PROP, backFigureRect } from '../src/ui/page-art';
import { renderVisit } from '../src/ui/views/visit';
import { driver } from './t4-helpers';
import { mount, openMachine } from './t6-helpers';
import { newState, sampleConfig } from './helpers';
import { completed118 } from './first-repair-helpers';

const R12_ART = new Set([
  'R18-PROD-SCENE-BG', 'R18-PROD-REPAIR-MOTOR-CUT', 'scene-counter-phone-clear-patch',
  'arong-repair-v2', 'arong-reception', 'stool-correct', 'payment-qr',
  'reception-scene-clean', 'reception-empty-scene-fanless', 'reception-dialog-clean',
  'reception-counter-phone-clear-patch', 'customer-lao_chen-back',
]);
const R38_ART = new Set([
  'R18-PROD-SCENE-BG', 'R18-PROD-REPAIR-MOTOR-CUT',
  'ARONG-BASE-REPAIR', 'ARONG-ARMS-REPAIR', 'ARONG-TOOL-REPAIR',
  'STOOL', 'STOOL-SHADOW', 'PHONE-PROP', 'QR-PLATE', 'QR-FACE', 'TABLE-FRONT',
]);

beforeEach(() => setLiangPackForTests(null));
afterEach(() => resetLiangPackForTests());

function mockR12() {
  const real = assets.assetUrl;
  return vi.spyOn(assets, 'assetUrl').mockImplementation((id) =>
    R12_ART.has(id) || id === 'machine-clean' || id === 'machine-top-left-patch-v2' || id === 'R18-PROD-MACHINE-FRAME-CLEAN'
      ? `/mock/${id}.png`
      : real(id),
  );
}
function mockR38() {
  const real = assets.assetUrl;
  return vi.spyOn(assets, 'assetUrl').mockImplementation((id) =>
    R38_ART.has(id) || id.includes('R18-PROD-SYMBOL-') || id.includes('R18-PROD-BET-') || id === 'R18-PROD-LAMP-FACE'
      ? `/mock/${id}.png`
      : real(id),
  );
}

function withVisit() {
  const config = sampleConfig();
  config.features.customerFlow = true;
  config.customers.candidates = [config.customers.candidates[0]!];
  config.customers.firstVisitMs = { min: 1_000, max: 1_000 };
  config.customers.conversion = {
    gift: bpRatio(10_000), giftMatched: bpRatio(10_000), recommend: bpRatio(10_000),
    purchase: bpRatio(10_000), purchaseMatched: bpRatio(10_000),
  };
  const initial = newState(config, 'pc-art-141-r12');
  initial.inventory.fruits.apple = 5;
  const d = driver(config, initial);
  d.ok({ type: 'StartCustomerFlow' });
  d.advance(1_000);
  expect(d.s().customers.activeVisitId).not.toBeNull();
  return { config, state: d.s() };
}

const inline = (el: Element | null): string => el?.getAttribute('style') ?? '';
const assetId = (el: Element | null): string | null => el?.getAttribute('data-asset-id') ?? null;

describe('#141 R12 主场景补片与人物', () => {
  it('R38 净底整幅铺开，旧门框/桌面补片退出；凳→本体→电机→前臂→工具→桌沿/手机/码牌', async () => {
    const spy = mockR38();
    const h = await mount({ state: newState(sampleConfig(), 'r12-scene') });
    try {
      const scene = h.root.querySelector<HTMLElement>('[data-testid=scene]')!;
      const backdrop = scene.querySelector('.scene-backdrop')!;
      expect(assetId(backdrop)).toBe('R18-PROD-SCENE-BG');
      expect(inline(backdrop)).toBe('');
      expect(scene.querySelector('.scene-door-patch')).toBeNull();
      expect(scene.querySelector('.scene-counter-patch')).toBeNull();
      expect(scene.querySelector('[data-asset-id=scene-counter-fanless]')).toBeNull();
      const seat = scene.querySelector('[data-testid=scene-stool]')!;
      const owner = scene.querySelector('.scene-owner-art')!;
      const table = scene.querySelector('.scene-table-front')!;
      const phone = scene.querySelector('.scene-phone-art')!;
      const qr = scene.querySelector('[data-testid=scene-payment-qr]')!;
      expect(assetId(seat)).toBe('STOOL');
      expect(owner.getAttribute('data-source')).toBe('ARONG-BASE-REPAIR+R18-PROD-REPAIR-MOTOR-CUT+ARONG-ARMS-REPAIR+ARONG-TOOL-REPAIR');
      for (const [a, b] of [[backdrop, seat], [seat, owner], [owner, table], [table, phone], [phone, qr]] as const) {
        expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      const css = readFileSync('src/ui/page-art.css', 'utf8');
      expect(css).toContain('.scene-illustrated .scene-stool-art { z-index: 2; }');
      expect(css).toContain('.scene-owner-motor, .scene-owner-arm, .scene-owner-tool { z-index: 3; }');
      expect(css).toContain('.scene-table-front { z-index: 4; }');
      expect(css).toContain('.scene-phone-art { z-index: 5; }');
      expect(css).not.toContain('clip-path: inset(488px 856px 412px 181px)');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('缺 R21 修理层退回 arong-repair-v2；有来客仍用 arong-reception 补缝并标缺层', async () => {
    const spy = mockR12();
    const h = await mount({ state: newState(sampleConfig(), 'r12-owner') });
    try {
      const owner = () => h.root.querySelector<HTMLElement>('[data-testid=scene-character]')!;
      expect(owner().getAttribute('data-activity')).toBe('repair');
      expect(owner().getAttribute('data-missing')).toBe('ARONG-BASE-REPAIR,R18-PROD-REPAIR-MOTOR-CUT,ARONG-ARMS-REPAIR,ARONG-TOOL-REPAIR');
      expect(assetId(owner().querySelector('img'))).toBe('arong-repair-v2');
      expect(owner().querySelector('img')?.getAttribute('src')).toBe('/mock/arong-repair-v2.png');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
    const spy2 = mockR12();
    const h2 = await mount(withVisit());
    try {
      if (h2.root.querySelector('[data-action=prologue-skip]') !== null) h2.click('[data-action=prologue-skip]');
      const owner = h2.root.querySelector<HTMLElement>('[data-testid=scene-character]')!;
      expect(owner.getAttribute('data-activity')).toBe('greeting');
      expect(owner.getAttribute('data-missing')).toBe('ARONG-BASE,ARONG-APRON,ARONG-FACE,ARONG-EYES-OPEN,ARONG-ARMS-RECEIVE');
      expect(assetId(owner.querySelector('img'))).toBe('arong-reception');
      expect(owner.classList.contains('is-greeting')).toBe(true);
    } finally {
      spy2.mockRestore();
      h2.game.close();
    }
  });

  it('QR 右移到 [642,460,48.5,60]，手机空位 [695,460,30,62] 只列缺不铺含背景裁片', async () => {
    const spy = mockR12();
    const h = await mount({ state: newState(sampleConfig(), 'r12-qr') });
    try {
      const qr = h.root.querySelector('[data-testid=scene-payment-qr]')!;
      expect(inline(qr)).toBe('left:642px;top:460px;width:48.5px;height:60px');
      const slot = h.root.querySelector('[data-testid=scene-phone-slot]')!;
      expect(inline(slot)).toBe('left:695px;top:460px;width:30px;height:62px');
      // R32：缺件标记改成第三批图层 ID；没有手机层时仍只留空位，不铺含背景裁片。
      expect(slot.getAttribute('data-missing')).toBe('PHONE-PROP');
      expect(slot.querySelector('img')).toBeNull();
      const hit = h.root.querySelector<HTMLElement>('[data-testid=scene-order-note]')!;
      expect(inline(hit)).toBe('left:691px;top:456px;width:44px;height:70px');
      expect(hit.getAttribute('aria-label')).toContain('柜台手机');
      // 手机热点仍打开街坊预定，不含支付动作。
      expect(hit.getAttribute('data-arg')).toBe('orders');
      expect(hit.getAttribute('data-action')).toBe('nav');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('#141 R12 凳子层序与坐高', () => {
  it('凳在来客后层，座面 772 压臀线，凳心对齐臀心，脚底不出 975 安全区', () => {
    expect(SCENE_PROP.stool).toEqual([281, 747, 166, 221]);
    expect(SCENE_PROP.paymentQr).toEqual([642, 460, 48.5, 60]);
    expect(BACK_PLACE.scene.seatY).toBe(772);
    expect(BACK_PLACE.visit.seatY).toBe(772);
    // 凳心 x=281+83=364，与老陈臀心（bounds 0..943、back 133、scale 630/1422）一致。
    const rect = backFigureRect('lao_chen', 'scene')!;
    const scale = 630 / (1475 - 53);
    const hipX = BACK_PLACE.scene.stoolBack + 13 + (583 - 133) * scale;
    expect(SCENE_PROP.stool[0] + SCENE_PROP.stool[2] / 2).toBeCloseTo(hipX, 0);
    // 来客最低点（臀线 - 臀到脚 = 630 高框底）与凳脚可见底同层：脚落地，不悬空。
    expect(rect[1] + rect[3]).toBeCloseTo(772 - (1038 - 53) * scale + 630, 0);
    expect(SCENE_PROP.stool[1] + SCENE_PROP.stool[3] * 1391 / 1448).toBeLessThan(975);
    const css = readFileSync('src/ui/page-art.css', 'utf8');
    expect(css).toContain('.scene-stool-art { z-index: 4; }');
    expect(css).toContain('.scene-payment-qr { z-index: 5; }');
    expect(css).toContain('.scene-phone-slot { z-index: 5; }');
    expect(css).toContain('z-index: 6;');
  });
});

describe('#141 R12 接待补片与忙修 owner', () => {
  it('有客接待：手机/笔筒补片 [578,420,144,125]、QR 右移、交谈表情与来客在凳后', async () => {
    const spy = mockR12();
    const h = await mount(withVisit());
    try {
      h.click('[data-testid=hs-reception]');
      const stage = h.root.querySelector<HTMLElement>('.visit-stage')!;
      const patch = stage.querySelector('.visit-counter-patch')!;
      expect(assetId(patch)).toBe('scene-counter-phone-clear-patch');
      expect(inline(patch)).toBe('left:578px;top:419px;width:142px;height:125px');
      // 补片在左景之后、人物/道具之前。
      const left = stage.querySelector('.visit-scene-left')!;
      expect(left.compareDocumentPosition(patch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(patch.compareDocumentPosition(stage.querySelector('.visit-owner')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const qr = stage.querySelector('.visit-payment-qr')!;
      expect(inline(qr)).toBe('--x:642;--y:460;--w:48.5;--h:60');
      const slot = stage.querySelector('.visit-phone-slot')!;
      expect(inline(slot)).toBe('--x:695;--y:460;--w:30;--h:62');
      expect(slot.getAttribute('data-missing')).toBe('PHONE-PROP');
      expect(stage.querySelector('.visit-owner')?.getAttribute('data-activity')).toBe('talk');
      expect(assetId(stage.querySelector('.visit-owner img'))).toBe('arong-reception');
      const guest = stage.querySelector('.visit-guest')!;
      const all = [...stage.querySelectorAll('.visit-stool, .visit-payment-qr, .visit-owner, .visit-guest')];
      expect(all.indexOf(guest)).toBeGreaterThan(all.indexOf(stage.querySelector('.visit-stool')!));
      expect(all.indexOf(guest)).toBeGreaterThan(all.indexOf(stage.querySelector('.visit-owner')!));
      const css = readFileSync('src/ui/visit.css', 'utf8');
      expect(css).toContain('.visit-stage .visit-stool { z-index: 4; }');
      expect(css).toContain('.visit-stage .visit-guest { z-index: 6; }');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });

  it('无来客空态：同一舞台改用 arong-repair-v2（忙修状态），不出现假客人', async () => {
    const spy = mockR12();
    const h = await mount(withVisit());
    try {
      const base = h.ctx();
      const html = renderVisit({
        ...base,
        state: { ...base.state!, customers: { ...base.state!.customers, activeVisitId: null } },
      });
      expect(html).toContain('data-view="empty"');
      expect(html).toContain('visit-owner visit-owner-repair');
      expect(html).toContain('data-activity="repair"');
      expect(html).toContain('/mock/arong-repair-v2.png');
      expect(html).not.toContain('visit-guest');
      expect(html).not.toContain('arong-reception');
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});

describe('#141 R12 机台顶沿 v2', () => {
  it('R35A 整框 1586×992 替换顶沿补片，原生返回按钮仍在 [15,10,180,56] 且可见', async () => {
    const spy = mockR12();
    const h = await mount({ state: completed118().s() });
    try {
      if (h.root.querySelector('[data-action=prologue-skip]') !== null) h.click('[data-action=prologue-skip]');
      openMachine(h);
      const board = h.root.querySelector<HTMLElement>('[data-testid=machine-board]')!;
      const frame = board.querySelector<HTMLElement>('.m35-frame')!;
      expect(assetId(frame)).toBe('R18-PROD-MACHINE-FRAME-CLEAN');
      expect(inline(frame)).toBe('--x:0;--y:0;--w:1586;--h:992');
      expect(board.querySelector('.mc-top-patch')).toBeNull();
      const back = board.querySelector<HTMLElement>('[data-testid=machine-back]')!;
      expect(inline(back)).toBe('--x:15;--y:10;--w:180;--h:56');
      expect(back.textContent).toContain('返回店铺');
      const css = readFileSync('src/ui/hud.css', 'utf8');
      expect(css).toMatch(/\.mc-board\.has-backdrop \.mc-back \{[^}]*color: #ffe9c3/);
      expect(css).toMatch(/\.mc-board\.has-backdrop \.mc-back \{[^}]*background: linear-gradient\(180deg, #2b241bdd, #17130edd\)/);
      expect(css).toMatch(/\.mc-board\.has-backdrop \.mc-back > span \{[^}]*position: static/);
    } finally {
      spy.mockRestore();
      h.game.close();
    }
  });
});
