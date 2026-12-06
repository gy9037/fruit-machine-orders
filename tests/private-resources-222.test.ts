// @vitest-environment happy-dom
import { guestStoolOcclusion } from '../src/ui/guest-stool-occlusion';
// 不mock资源；只有此模式消费实际私包。无私包时明确验证公开缺件变体，不跳过测试。
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assetUrl } from '../src/ui/assets';
import { buildAssetIndex } from '../src/ui/asset-index';
import { gameMusicAssets } from '../src/ui/game-music-assets';
import { openingCandidate } from '../src/ui/opening-candidate';
import { createPrefs } from '../src/app/prefs';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { mount, newState, openMachine, key } from './t6-helpers';
import { sampleConfig } from './helpers';
import { withItems, driver } from './t4-helpers';
import { withBuybackRows } from './shop-115-helpers';
import { rgbaPngAlpha } from './private-png-alpha';
import { guestContactMatrix } from '../src/ui/guest-contact-placement';
import { activeGuestPack } from '../src/ui/guest-layers';
import { activeLiangPack } from '../src/ui/liang-layers';

const hasArt = existsSync('assets/plan-art/local-private');
const hasMusic = existsSync('.local/audio-r5');
const files = import.meta.glob(['../assets/plan-art/**/*.svg', '../assets/plan-art/**/*.png', '../assets/plan-art/**/*.webp'], { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const toggle = '[data-testid=lamp-multipliers-toggle]';

describe(hasArt || hasMusic ? '#222 实际私有资源集成' : '#222 公开缺件集成（没有私包）', () => {
  it('阿琴近侧横撑真实前景覆盖后裤腿像素；无私包只验证明确回退', () => {
    if (!hasArt) { expect(assetUrl('R59-GUEST-A_QIN-CONTACT')).toBeNull(); return; }
    const image = rgbaPngAlpha(readFileSync('assets/plan-art/local-private/R59-GUEST-A_QIN-CONTACT.png'));
    const pack = JSON.parse(readFileSync('assets/plan-art/local-r25/h5/guest-stool-occlusion.json', 'utf8')) as { entries: Array<{ customerKey: string; foregroundD: string }> };
    const entry = pack.entries.find(e => e.customerKey === 'a_qin')!;
    const matrix = guestContactMatrix('a_qin').match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    let covered = 0;
    for (const rect of entry.foregroundD.matchAll(/M(\d+) (\d+)H(\d+)V(\d+)H\d+Z/g)) {
      const [left, top, right, bottom] = rect.slice(1).map(Number) as [number, number, number, number];
      for (let y = Math.max(top, 850); y < Math.min(bottom, 915); y++) for (let x = left; x < right; x++) {
        const ix = Math.floor((x + .5 - matrix[4]!) / matrix[0]!);
        const iy = Math.floor((y + .5 - matrix[5]!) / matrix[3]!);
        if (ix >= 0 && ix < image.width && iy >= 0 && iy < image.height && image.alpha[iy * image.width + ix]! > 200) covered++;
      }
    }
    expect(covered).toBeGreaterThan(20);
  });
  it.each(['lao_chen', 'liang_shu', 'xiao_man', 'wan_li', 'a_fen', 'a_qin', 'zhou_bo', 'a_hai'])('当前客人 %s 的主景/接待图、独立影和原生命中同步；送客清除', async guest => {
    const cfg = sampleConfig(); cfg.features.customerFlow = true;
    cfg.customers.candidates = cfg.customers.candidates.filter(c => c.key === guest);
    expect(cfg.customers.candidates).toHaveLength(1);
    cfg.customers.firstVisitMs = { min: 1000, max: 1000 }; // Test-only deterministic arrival.
    const d = driver(cfg, newState(cfg, `contact-${guest}`));
    d.ok({ type: 'StartCustomerFlow' }); d.advance(1000);
    const h = await mount({ config: cfg, state: d.s() }); const before = structuredClone(h.state());
    const illustrated = h.root.querySelector('[data-layout=main-approved-art]') !== null;
    const layeredLiang = illustrated && guest === 'liang_shu' && activeLiangPack() !== null;
    const layeredGuest = illustrated && guest !== 'liang_shu' && activeGuestPack(guest) !== null;
    const layered = layeredLiang || layeredGuest;
    if (layered) {
      expect(h.root.querySelector('[data-liang-state=sitting-fixed]')).not.toBeNull();
      expect(h.root.querySelector('[data-liang-state=empty-inferred]')).toBeNull();
      expect(h.root.querySelector('[data-asset-id=STOOL-REGISTERED]')).toBeNull();
      expect(h.root.querySelector('.stage-guest-stool-front')).toBeNull();
      expect(h.root.querySelector('[data-asset-id="R59-GUEST-LIANG_SHU-CONTACT"], [data-asset-id="R59-GUEST-LIANG_SHU-SHADOW"]')).toBeNull();
      h.click('.scene-guest-target button');
    } else if (hasArt) {
      const matrices: Record<string,string> = { lao_chen:'matrix(1.045,0,0,1.045,-18,-23)', liang_shu:'matrix(1.005,0,0,1.005,-8,2)', xiao_man:'matrix(1,0,0,1,-3,4)', wan_li:'matrix(0.99,0,0,0.99,1,7)', a_fen:'matrix(1,0,0,1,-5,6)', a_qin:'matrix(1.015,0,0,1.015,-6,-7)', zhou_bo:'matrix(1,0,0,1,-3,1)', a_hai:'matrix(1.01,0,0,1.01,-6,-5)' };
      const matrix = matrices[guest]!;
      const occlusion = guestStoolOcclusion(guest); expect(occlusion).not.toBeNull();
      const visible = h.root.querySelector<HTMLElement>('.stage-guest-visible')!;
      const front = h.root.querySelector<HTMLElement>('.stage-guest-stool-front')!;
      expect(visible.style.clipPath).toContain('evenodd'); expect(front.style.clipPath).toContain('path(');
      expect(h.root.querySelector<HTMLElement>('.stage-stool-back')!.style.clipPath).toBe(visible.style.clipPath);
      expect(h.root.querySelector<HTMLElement>('.scene-guest-outline')!.style.clipPath).toBe(visible.style.clipPath);
      expect(front.querySelector('[data-source=STOOL-REGISTERED]')).not.toBeNull();
      expect(front.querySelector('.stage-guest,.stage-guest-contact-shadow')).toBeNull();
      const body = h.root.querySelector<HTMLElement>('.scene-customer-art.is-contact')!;
      expect(body).not.toBeNull(); expect(body.dataset.customerKey).toBe(guest);
      expect(body.querySelector('img')?.getAttribute('data-asset-id')).toBe(`R59-GUEST-${guest.toUpperCase()}-CONTACT`);
      expect(body.style.transform).toBe(matrix); expect(body.style.transformOrigin).toBe('0 0');
      const shadow = h.root.querySelector<HTMLElement>('.stage-guest-contact-shadow')!;
      expect(shadow.style.transform).toBe(matrix);
      expect(shadow.querySelector('img')?.getAttribute('data-asset-id')).toBe(`R59-GUEST-${guest.toUpperCase()}-SHADOW`);
      const hit = h.root.querySelector<HTMLElement>('.scene-guest-hit-placement')!;
      expect(hit.style.transform).toBe(matrix);
      expect(hit.parentElement!.style.clipPath).toBe(visible.style.clipPath);
      expect(hit.querySelectorAll('button')).toHaveLength(1);
      expect(hit.querySelector('button')?.style.clipPath).toContain('path(evenodd,');
      expect(h.root.querySelectorAll('.scene-guest-target button')).toHaveLength(1);
      h.click('.scene-guest-hit-placement button');
    } else {
      expect(h.root.querySelector('[data-contact-transform]')).toBeNull();
      h.click('[data-testid=quick-reception]');
    }
    expect(h.text('[data-testid=page-visit]')).toContain(cfg.customers.candidates[0]!.name);
    if (layered) {
      expect(h.root.querySelector('[data-testid=page-visit] [data-liang-state=sitting-fixed]')).not.toBeNull();
      expect(h.root.querySelector('[data-testid=visit-guest-stool-front]')).toBeNull();
      expect(h.root.querySelector('[data-testid=page-visit] [data-liang-state=empty-inferred]')).toBeNull();
    } else if (hasArt) {
      const stage = h.root.querySelector<HTMLElement>('.stage-guest.is-contact')!;
      expect(stage.dataset.customerKey).toBe(guest);
      expect(h.root.querySelector('[data-testid=visit-guest-stool-front]')).not.toBeNull();
      expect(h.root.querySelector<HTMLElement>('[data-testid=page-visit] .stage-stool-back')!.style.clipPath).toBe(h.root.querySelector<HTMLElement>('[data-testid=page-visit] .stage-guest-visible')!.style.clipPath);
      expect(stage.style.transform).toBe(h.root.querySelector<HTMLElement>('.stage-guest-contact-shadow')!.style.transform);
    }
    expect(h.state()).toEqual(before); // Presentation and entry never settle or create a visitor.
    h.click('[data-testid=visit-dismiss]');
    expect(h.state().customers.activeVisitId).toBeNull();
    expect(h.root.querySelector('.stage-guest.is-contact,.stage-guest-contact-shadow,.scene-guest-hit-placement')).toBeNull();
    if (layeredLiang) {
      expect(h.root.querySelector('[data-liang-state=sitting-fixed]')).toBeNull();
      expect(h.root.querySelector('[data-liang-state=empty-inferred]')).not.toBeNull();
    } else if (layeredGuest) {
      expect(h.root.querySelector(`[data-customer-key="${guest}"]`)).toBeNull();
      expect(h.root.querySelector('[data-liang-state=sitting-fixed]')).toBeNull();
      if (activeLiangPack() !== null) expect(h.root.querySelector('[data-liang-state=empty-inferred]')).not.toBeNull();
    }
    h.game.close();
  });

  it('实际glob同名同字节URL无歧义，各URL能解析；不同内容冲突由索引单测保留', () => {
    expect(buildAssetIndex(files).ambiguous.size).toBe(0);
    for (const url of Object.values(files)) expect(existsSync(resolve(decodeURIComponent(url.replace(/^\//, '').split('?')[0]!)))).toBe(true);
    expect(assetUrl('crate-wood')).not.toBeNull();
    expect(assetUrl('icon-coin')).not.toBeNull();
    if (hasArt) {
      for (const id of ['STOOL-REGISTERED', 'R59-TALK-COUNTER-OVERLAY', 'R59-REPAIR-COUNTER-OVERLAY', 'R23-GIFT-PLATE', 'ARONG-RECEIVE-WHOLE']) expect(assetUrl(id), id).not.toBeNull();
      for (const guest of ['A_HAI', 'A_QIN', 'A_FEN', 'LAO_CHEN', 'LIANG_SHU', 'XIAO_MAN', 'WAN_LI', 'ZHOU_BO']) expect(assetUrl(`R59-GUEST-${guest}-CONTACT`)).not.toBeNull();
    } else expect(assetUrl('STOOL-REGISTERED')).toBeNull();
  });

  it('实际经营四曲/开场索引与公开缺件分开验证，不以源路径相等要求代替媒体事实', () => {
    const tracks = gameMusicAssets();
    expect(tracks.map(x => x.id)).toEqual(hasMusic ? ['vaporware', 'head-in-the-sand', 'happy-vibes', 'jrpg-piano'] : []);
    for (const track of tracks) expect(existsSync(resolve(track.url.replace(/^\//, '').split('?')[0]!))).toBe(true);
    const opening = openingCandidate();
    expect(opening !== null).toBe(hasMusic);
    if (opening) {
      expect(opening.assets[0]!.url).toBe(tracks.find(t => t.id === 'vaporware')!.url);
      expect(opening.assets[0]!.url).not.toContain('/assets/opening-music/');
      expect(opening.cues.map(c => c.shot)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
      expect(opening.cues.every(c => c.layer === 'mus')).toBe(true);
    }
  });

  it('真实图皮开关只写显示偏好，数字图/灯状态和实际结算不丢失', async () => {
    const h = await mount({ state: newState() }); openMachine(h);
    const before = structuredClone(h.state());
    const save = [SAVE_KEYS.slotA, SAVE_KEYS.slotB].map(k => h.storage.peek(k));
    expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(0);
    h.click(toggle);
    expect(h.root.querySelectorAll('.m35-lamp-mult')).toHaveLength(15);
    for(const lamp of h.root.querySelectorAll('.m35-lamp.icon-sm:not(.m35-luck)')) {
      expect(lamp.querySelector('.m35-lamp-inner-mult')?.textContent).toBe('×3');
      expect(lamp.querySelector('.m35-lamp-mult')).toBeNull();
    }
    expect(h.state()).toEqual(before);
    expect([SAVE_KEYS.slotA, SAVE_KEYS.slotB].map(k => h.storage.peek(k))).toEqual(save);
    expect(createPrefs(h.storage, false).get().showLampMultipliers).toBe(true);
    h.click('[data-testid=machine-coin-slot]'); h.click('[data-testid=credit-one]'); h.click('[data-testid=dialog-cancel]');
    expect(h.state().wallet.cash).toBe(before.wallet.cash - 100);
    expect(h.root.querySelector('[data-testid=machine-credit-readout]')!.getAttribute('aria-label')).toContain('1 分');
    h.click('[data-action=bet-inc][data-arg=apple]'); h.click('[data-testid=spin]');
    const pending = structuredClone(h.state().machine.pendingSpin)!;
    expect(h.root.querySelector('.lamp.running')).not.toBeNull();
    h.click(toggle);
    expect(h.state().machine.pendingSpin).toEqual(pending);
    h.runTimers();
    expect(h.state().machine.lastSpin?.fruitGrant).toEqual(pending.fruitGrant);
    expect(h.state().machine.lastSpin?.pointGrant).toBe(pending.pointGrant);
    expect(h.root.querySelector('.lamp.is-hit')).not.toBeNull();
  });

  it('实际全局设置入口返回保留焦点，回库存不依赖旧灰盒selector', async () => {
    const h = await mount({ state: newState() });
    const button = h.root.querySelector<HTMLButtonElement>('[data-testid=quick-settings]')!;
    button.focus(); button.click();
    expect(h.app.ui.page).toBe('settings');
    key({ key: 'Escape' });
    expect(h.app.ui.page).toBe('scene');
    expect(document.activeElement).toBe(button);
    h.click('[data-testid=quick-inventory]');
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
  });

  it('真实皮肤保存失败仍有可访问全局警告/恢复入口，资产不因浏览和显示偏好变化', async () => {
    const h = await mount({ state: newState() });
    h.storage.failWrites = true;
    h.advance(1000); h.game.flush();
    expect(h.game.status().mode).toBe('save-failed');
    const before = structuredClone(h.state());
    const banner = h.root.querySelector('[data-testid=banner-save-failed]')!;
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('进度尚未保存');
    expect(banner.querySelector('[data-action=save-retry]')).not.toBeNull();
    h.click('[data-testid=quick-inventory]');
    expect(h.root.querySelector('[data-testid=page-inventory]')).not.toBeNull();
    expect(h.root.querySelector('[data-testid=banner-save-failed]')).not.toBeNull();
    expect(h.state()).toEqual(before);
  });

  it('所有柜体候选加载失败后真实卸装节点/焦点与钱包保持', async () => {
    const cfg = sampleConfig();
    const s = withItems(newState(cfg), cfg, [{ defId: 'efficiency', slot: 'slot_1' }]);
    const h = await mount({ state: s, config: cfg }); h.app.navigate('workshop');
    const button = h.root.querySelector<HTMLButtonElement>('[data-action=ws-uninstall][data-arg=slot_1]')!;
    button.focus();
    const seen = new Set<string>();
    for (let n = 0; n < 8; n++) {
      const image = h.root.querySelector<HTMLImageElement>('.ws-art-base');
      if (!image) break;
      expect(seen.has(image.src)).toBe(false); seen.add(image.src);
      image.dispatchEvent(new Event('error'));
      expect(h.root.querySelector('[data-action=ws-uninstall][data-arg=slot_1]')).toBe(button);
      expect(document.activeElement).toBe(button);
    }
    expect(h.root.querySelector('.ws-art-missing')).not.toBeNull();
    const cash = h.state().wallet.cash;
    button.click();
    expect(h.state().machine.slots.slot_1).toBeNull();
    expect(h.state().wallet.cash).toBe(cash);
    expect(document.activeElement?.getAttribute('data-arg')).toBe('slot_1');
  });

  it('实际皮肤收购确认跨刷新边界禁用/说明/无交易，使用短周期合成配置独立验证', async () => {
    const cfg = structuredClone(sampleConfig());
    cfg.shop!.refreshMs = 1000; // 测试输入，只缩短收购边界，产品配置/搜箱时长不改。
    const s = withBuybackRows(withItems(newState(cfg), cfg, [{ defId: 'ledger' }]), cfg, ['ledger']);
    const h = await mount({ config: cfg, state: s });
    h.app.navigate('shop'); h.click('[data-testid=shop-buyback]'); h.click('[data-testid=buyback-ledger] [data-action=buyback-sell]');
    const cash = h.state().wallet.cash;
    h.advance(cfg.shop!.refreshMs);
    const before = structuredClone(h.state());
    const confirm = h.root.querySelector<HTMLButtonElement>('[data-testid=dialog-confirm]')!;
    expect(confirm.disabled).toBe(true);
    expect(h.root.querySelector('.dialog.confirm-dialog')!.getAttribute('data-state')).toBe('blocked');
    expect(h.root.querySelector('.dialog .reason')!.textContent!.trim()).not.toBe('');
    confirm.click();
    expect(h.state()).toEqual(before);
    expect(h.state().wallet.cash).toBe(cash);
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
  });
});

// #215：R18 一体果盘只在 private-resources 模式能被真实 assetUrl 看到（默认模式由 publicUnitResources 去掉私件）。
// 工作树带 Git 排除的 R18-WHOLE-PLATE 时出一体盘并按原稿预览摆放；没有时与公开构建一样退回分层盘 + 四果。
const wholeDir = (dir: string): boolean => readdirSync(dir, { withFileTypes: true }).some((e) =>
  e.isDirectory() ? wholeDir(join(dir, e.name)) : /^R18-WHOLE-PLATE\.(?:svg|png|webp)$/.test(e.name));
const hasWhole = wholeDir('assets/plan-art');
describe(hasWhole ? '#215 实际私件：一体果盘' : '#215 无一体果盘私件', () => {
  const px = (style: string, prop: string): number => Number(new RegExp(`(?:^|;)${prop}:(-?[\\d.]+)px`).exec(style)?.[1]);
  it.each([
    { open: 'visit-open-gift', hero: 'visit-gift-hero', frameY: 336, inkTop: 332 + 24 / 11, inkBottom: 520 - 24 / 11 },
    { open: 'visit-open-recommend', hero: 'visit-purchase-hero', frameY: 352, inkTop: 336 + 20 / 9, inkBottom: 520 - 20 / 9 },
  ])('$hero 按真实资源选分支', async (page) => {
    expect(assetUrl('R18-WHOLE-PLATE') !== null).toBe(hasWhole);
    const cfg = sampleConfig(); cfg.features.customerFlow = true;
    cfg.customers.candidates = [cfg.customers.candidates[0]!];
    cfg.customers.firstVisitMs = { min: 1000, max: 1000 };
    const initial = newState(cfg, 'whole-plate-215-private');
    initial.inventory.fruits = { ...initial.inventory.fruits, apple: 2 };
    const d = driver(cfg, initial);
    d.ok({ type: 'StartCustomerFlow' }); d.advance(1000);
    const h = await mount({ config: cfg, state: d.s() });
    h.click('[data-testid=hs-reception]');
    h.click(`[data-testid=${page.open}]`);
    const hero = h.root.querySelector(`[data-testid=${page.hero}]`)!;
    expect(hero.classList.contains('is-whole')).toBe(hasWhole);
    if (!hasWhole) { expect(hero.querySelectorAll('.fruit-plate-fruit')).toHaveLength(4); return; }
    expect(hero.querySelectorAll('img')).toHaveLength(1);
    expect(hero.querySelector('.fruit-plate-fruit')).toBeNull();
    const style = hero.querySelector('img[data-asset-id=R18-WHOLE-PLATE]')!.getAttribute('style') ?? '';
    const scale = px(style, 'width') / 480;
    expect(px(style, 'left') + px(style, 'width') / 2).toBeCloseTo(257, 2);
    expect(page.frameY + px(style, 'top') + 5 * scale).toBeCloseTo(page.inkTop, 2);
    expect(page.frameY + px(style, 'top') + 207 * scale).toBeCloseTo(page.inkBottom, 2);
  });
});
