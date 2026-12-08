// #215/#297：「请他尝果」「推荐购买」一体果盘的实机对照。
// 新档实走到街坊在店，接待页分别打开两页，在 1280×720 和 1440×900 量果盘位置并截图。
// 需要私有件 R18-WHOLE-PLATE（480×220 透明 PNG）放在 Git 排除的 assets/plan-art/local-*/ 下后启动预览；
// 缺件时页面会退回分层盘，本脚本判失败。给出原稿预览的 runtime-preview.json 时逐项比对（容差 0.5 屏幕 px）。
// 截图是私有美术，只写到参数给出的目录，不进 Git。
// 用法：node scripts/capture-plate-215.mjs <预览地址> <输出目录> [runtime-preview.json]

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg, refArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-plate-215.mjs <预览地址> <输出目录> [runtime-preview.json]');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const reference = refArg ? JSON.parse(readFileSync(resolve(refArg), 'utf8')) : null;
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
/** 原稿 PNG 透明边界（含）：x18—469，y5—206；宽 480。 */
const INK = { top: 5, bottom: 207, width: 480 };
/** 盘沿宽 419 原稿 px，与原稿预览布局数据的 newRimWidth 同一口径。 */
const RIM = 419;
const TOLERANCE = 0.5;

const PAGES = [
  { view: 'gift', open: 'visit-open-gift', hero: 'visit-gift-hero', header: '[data-testid=visit-pref]', cards: '[data-testid=visit-gifts]', select: (id) => `[data-testid=visit-gift-btn-${id}]` },
  { view: 'recommend', open: 'visit-open-recommend', hero: 'visit-purchase-hero', header: '[data-testid=visit-purchase-id]', cards: '[data-testid=visit-purchases]', select: (id) => `[data-testid=visit-purchase-btn-${id}]` },
];

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

async function loadPlaywright() {
  const spec = process.env.PLAYWRIGHT_MODULE || 'playwright';
  if (spec === 'playwright') return import('playwright');
  const abs = isAbsolute(spec) ? spec : resolve(spec);
  const dir = statSync(abs, { throwIfNoEntry: false });
  if (dir?.isDirectory()) {
    const pkg = JSON.parse(readFileSync(join(abs, 'package.json'), 'utf8'));
    const exp = pkg.exports?.['.'];
    const entry = typeof exp === 'string' ? exp : (exp?.import ?? exp?.default ?? pkg.module ?? pkg.main ?? 'index.js');
    return import(pathToFileURL(join(abs, entry)).href);
  }
  return import(pathToFileURL(abs).href);
}

function must(result, label) {
  if (result?.ok) return result;
  throw new Error(`${label} 失败：${result?.reason ?? result?.failure ?? 'unknown'} ${result?.detail ?? ''}`);
}

/** 新档：修好机台、开张、迎来第一位街坊并了解偏好，手里至少一种整果。 */
async function buildSave() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  try {
    const domain = await server.ssrLoadModule('/src/domain/index.ts');
    const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
    const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
    const validated = domain.validateConfig(raw);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    const config = validated.config;
    const today = localDate();
    let state = domain.createInitialState({ sessionId: 'plate-215', seed: [215, 297, 12, 6], config, createdOn: today });
    const send = (body) => {
      state = must(domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today }), body.type).state;
    };
    const repair = (role) => {
      const part = domain.firstRepairView(state).parts.find((item) => item.role === role);
      if (part?.repair == null) throw new Error(`没有${role}的修理命令`);
      send(part.repair);
    };
    repair('drive');
    send({ type: 'BuyFirstRepairBox' });
    for (let guard = 0; state.boxes !== null; guard += 1) {
      if (guard > 120) throw new Error('开箱没有结束');
      send({ type: 'Tick', online: true, deltaMs: 1000 });
    }
    repair('power');
    send({ type: 'InsertCoins', amountMinor: 100 });
    send({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    send({ type: 'StartSpin' });
    send({ type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    send({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    send({ type: 'StartCustomerFlow' });
    for (let left = state.customers.nextVisitAtMs - state.timers.visitElapsedMs; left > 0; left -= 1000) {
      send({ type: 'Tick', online: true, deltaMs: Math.min(left, 1000) });
    }
    const visitId = state.customers.activeVisitId;
    if (visitId === null) throw new Error('新档没有迎来街坊');
    send({ type: 'DiscoverPreference', visitId });
    const held = () => Object.entries(state.inventory.fruits).filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    for (let i = 0; held() === null && i < 40; i += 1) {
      const balance = domain.creditBalance(state, config);
      const units = Object.values(state.machine.bets).reduce((sum, bet) => sum + bet, 0);
      const need = balance === null ? 0 : domain.coinsNeeded(balance.value, balance.rate, Math.max(1, units));
      if (need > 0) send({ type: 'InsertCoins', amountMinor: need });
      if ((state.machine.bets.apple ?? 0) < 1) send({ type: 'SetBet', symbolId: 'apple', amount: 1 });
      send({ type: 'StartSpin' });
      send({ type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    }
    const fruitId = held();
    if (fruitId === null) throw new Error(`没有整果：${JSON.stringify(state.inventory.fruits)}`);
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'plate-215', writerGeneration: 1 },
    });
    if (!envelope.decodeEnvelope(JSON.stringify(env), { config }).ok) throw new Error('存档读不回');
    const name = state.customers.byId[state.customers.visits[visitId].customerId].name;
    console.log(`新档 ${name} 在店，持有 ${fruitId} ${state.inventory.fruits[fruitId]} 枚。`);
    return {
      fruitId, visitId,
      slot: JSON.stringify(env),
      head: JSON.stringify({ slot: 'A', seq: env.seq }),
      ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
      guide: JSON.stringify({ done: true, skipped: true }),
      settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
    };
  } finally {
    await server.close();
  }
}

async function measure(page, spec) {
  return page.evaluate(({ hero, header, cards, ink, rim }) => {
    const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const box = rect(`[data-testid=${hero}]`);
    const img = document.querySelector(`[data-testid=${hero}] img[data-asset-id=R18-WHOLE-PLATE]`);
    const head = rect(header);
    const card = rect(cards);
    if (!box || !img || !head || !card) return { missing: { box: !!box, img: !!img, head: !!head, card: !!card } };
    const r = img.getBoundingClientRect();
    const scale = r.width / ink.width;
    return {
      natural: [img.naturalWidth, img.naturalHeight],
      complete: img.complete,
      others: document.querySelectorAll(`[data-testid=${hero}] .fruit-plate-fruit, [data-testid=${hero}] [data-asset-id=R23-GIFT-PLATE]`).length,
      rects: {
        headerBottom: head.bottom,
        cardsTop: card.top,
        inkTop: r.top + ink.top * scale,
        inkBottom: r.top + ink.bottom * scale,
        rimCenter: r.left + r.width / 2,
        newRimWidth: rim * scale,
        heroX: box.left,
        heroWidth: box.width,
      },
    };
  }, { hero: spec.hero, header: spec.header, cards: spec.cards, ink: INK, rim: RIM });
}

function compare(label, got, ref) {
  const rows = [];
  let worst = 0;
  for (const key of ['headerBottom', 'cardsTop', 'inkTop', 'inkBottom', 'rimCenter', 'newRimWidth', 'heroX', 'heroWidth']) {
    const diff = ref === undefined ? null : got[key] - ref[key];
    if (diff !== null) worst = Math.max(worst, Math.abs(diff));
    rows.push(`${key}=${got[key].toFixed(3)}${diff === null ? '' : ` (原稿预览 ${ref[key].toFixed(3)}，差 ${diff.toFixed(3)})`}`);
  }
  console.log(`${label}: ${rows.join('; ')}`);
  return worst;
}

mkdirSync(outDir, { recursive: true });
const save = await buildSave();
const { chromium } = await loadPlaywright();
const browser = await chromium.launch();
const failures = [];
const report = [];
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    for (const spec of PAGES) {
      const context = await browser.newContext({ viewport });
      await context.addInitScript((seed) => {
        localStorage.setItem('fmo:v1:slotA', seed.slot);
        localStorage.setItem('fmo:v1:head', seed.head);
        localStorage.setItem('fmo:v1:ui', seed.ui);
        localStorage.setItem('fmo:v1:guide', seed.guide);
        localStorage.setItem('fmo:v1:settings', seed.settings);
      }, save);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await page.goto(preview, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid=arrival-go]', { timeout: 20000 });
        await page.locator('[data-testid=arrival-go]').click();
        await page.waitForSelector(`[data-testid=visit-page][data-visit-id="${save.visitId}"]`, { timeout: 5000 });
        await page.locator(`[data-testid=${spec.open}]`).click();
        await page.waitForSelector(`[data-testid=${spec.hero}]`, { timeout: 5000 });
        const pick = page.locator(spec.select(save.fruitId));
        if (await pick.count() > 0 && await pick.first().isEnabled() && await pick.first().getAttribute('aria-pressed') !== 'true') await pick.first().click();
        await page.waitForFunction((hero) => {
          const img = document.querySelector(`[data-testid=${hero}] img[data-asset-id=R18-WHOLE-PLATE]`);
          return img !== null && img.complete && img.naturalWidth > 0;
        }, spec.hero, { timeout: 5000 }).catch(() => {});
        const got = await measure(page, spec);
        if (got.missing) throw new Error(`没有一体果盘或缺测量元素：${JSON.stringify(got.missing)}`);
        if (got.natural[0] !== 480 || got.natural[1] !== 220) throw new Error(`一体果盘没有加载成 480×220：${got.natural}`);
        if (got.others !== 0) throw new Error(`一体果盘下还叠着分层盘或四果图标 ${got.others} 个`);
        const ref = reference?.renders?.find((x) => x.view === spec.view && x.width === viewport.width && x.height === viewport.height);
        const worst = compare(`${tag} ${spec.view}`, got.rects, ref?.rects);
        if (reference && !ref) throw new Error('原稿预览布局数据里没有这一档');
        if (ref && worst > TOLERANCE) throw new Error(`与原稿预览最大差 ${worst.toFixed(3)} px，超过 ${TOLERANCE}`);
        report.push({ view: spec.view, width: viewport.width, height: viewport.height, worstDiff: ref ? worst : null, rects: got.rects });
        if (errors.length > 0) throw new Error(errors.join('；'));
        await page.screenshot({ path: join(outDir, `${tag}-${spec.view}.png`), type: 'png' });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${tag} ${spec.view}: ${message}`);
        failures.push(`${tag} ${spec.view}：${message}`);
        await page.screenshot({ path: join(outDir, `${tag}-${spec.view}-failed.png`), type: 'png' }).catch(() => {});
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(outDir, 'plate-215-measure.json'), `${JSON.stringify(report, null, 2)}\n`);
if (failures.length > 0) {
  console.error(`失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('一体果盘双页双尺寸对照通过');
