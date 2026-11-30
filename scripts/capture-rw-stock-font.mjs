// #190（PR #303 返工）：手机「当前库存」纸板果名与数量数字用 A 稿马善政毛笔字的实机断言。
// 状态与 A 稿相同：苹果 20 个，橘子、木瓜、西瓜 0 个。桌面 1280×720、1440×900 直接看库存板；
// 窄屏 375×667、390×844 走「查看水果」展开后再看（#305 回测：可读、可点）。
// 窄屏完整可见依赖 #305 的库存条；未合入 #305 时窄屏第四行本来就被裁（改字体前约 82%），这两项会如实报 FAIL。
// 用法：node scripts/capture-rw-stock-font.mjs <预览地址> <输出目录>
// 截图只写到参数给出的目录，不进仓库。断言失败时退出码非 0，并把测到的数打到标准输出。
// Playwright 用 PLAYWRIGHT_MODULE；浏览器可用 CHROME_PATH。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-rw-stock-font.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
];
const EXPECTED = [
  ['苹果', '20'],
  ['橘子', '0'],
  ['木瓜', '0'],
  ['西瓜', '0'],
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
    const state = domain.createInitialState({ sessionId: 'rw-stock-font', seed: [190, 3, 0, 3], config, createdOn: localDate() });
    state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    state.inventory.items = {};
    state.counters.item = 0;
    state.flags.tutorialItemId = null;
    state.flags.firstUpgradeCompleted = true;
    state.growth.legacyLifetime = true;
    state.growth.introDismissed = true;
    state.tasks.guide = true;
    for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
    state.inventory.fruits.apple = 20;
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'rw-stock-font', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
    return {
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

let failed = 0;
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
  if (!ok) failed += 1;
}

async function readStock(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const panel = document.querySelector('[data-testid=phone-page] [data-testid=phone-stock]');
    const toggle = panel?.querySelector('[data-action=phone-stock]') ?? null;
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
    };
    const visibleArea = (el) => {
      // 与父级逐层裁剪后的可见矩形，越出视口或被 overflow 裁掉的部分不算。
      let r = el.getBoundingClientRect();
      let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflow === 'visible' && s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const q = p.getBoundingClientRect();
        box = { l: Math.max(box.l, q.left), t: Math.max(box.t, q.top), r: Math.min(box.r, q.right), b: Math.min(box.b, q.bottom) };
      }
      box = { l: Math.max(box.l, 0), t: Math.max(box.t, 0), r: Math.min(box.r, innerWidth), b: Math.min(box.b, innerHeight) };
      return Math.max(0, box.r - box.l) * Math.max(0, box.b - box.t) / Math.max(1, r.width * r.height);
    };
    const hits = (el, li) => {
      const r = el.getBoundingClientRect();
      let n = 0;
      for (const fx of [0.25, 0.5, 0.75]) {
        for (const fy of [0.25, 0.5, 0.75]) {
          const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (hit !== null && li.contains(hit)) n += 1;
        }
      }
      return n;
    };
    const rows = panel === null ? [] : [...panel.querySelectorAll('.phone-stock-list li')].map((li) => {
      const name = li.querySelector(':scope > b');
      const num = li.querySelector('.num');
      const nameStyle = name ? getComputedStyle(name) : null;
      const numStyle = num ? getComputedStyle(num) : null;
      return {
        name: name?.textContent?.trim() ?? '',
        num: num?.textContent?.trim() ?? '',
        text: (li.textContent || '').replace(/\s+/g, ' ').trim(),
        nameFont: nameStyle?.fontFamily ?? '',
        numFont: numStyle?.fontFamily ?? '',
        nameSize: nameStyle?.fontSize ?? '',
        numSize: numStyle?.fontSize ?? '',
        nameBox: name ? rect(name) : null,
        numBox: num ? rect(num) : null,
        nameVisible: name ? visibleArea(name) : 0,
        numVisible: num ? visibleArea(num) : 0,
        nameHits: name ? hits(name, li) : 0,
        numHits: num ? hits(num, li) : 0,
      };
    });
    const faces = [...document.fonts].filter((f) => f.family.replace(/['"]/g, '') === 'Ma Shan Zheng').map((f) => f.status);
    return {
      toggle: toggle && getComputedStyle(toggle).display !== 'none'
        ? { text: toggle.textContent?.trim(), expanded: toggle.getAttribute('aria-expanded'), box: rect(toggle) }
        : null,
      panel: panel ? rect(panel) : null,
      rows,
      faces,
      fontCheck: document.fonts.check('24px "Ma Shan Zheng"', '苹果橘子木瓜西瓜0123456789'),
    };
  });
}

function assertRows(tag, stock) {
  check(stock.faces.includes('loaded') && stock.fontCheck, `${tag} Ma Shan Zheng 已从本地构建加载：${JSON.stringify(stock.faces)} check=${stock.fontCheck}`);
  const got = stock.rows.map((row) => [row.name, row.num]);
  check(JSON.stringify(got) === JSON.stringify(EXPECTED), `${tag} 库存行 ${JSON.stringify(got)}（应为苹果 20、其余 0）`);
  for (const row of stock.rows) {
    check(row.nameFont.startsWith('"Ma Shan Zheng"') && row.numFont.startsWith('"Ma Shan Zheng"'),
      `${tag}「${row.text}」果名 ${row.nameFont} ${row.nameSize}；数量 ${row.numFont} ${row.numSize}`);
    check(row.nameVisible > 0.99 && row.numVisible > 0.99,
      `${tag}「${row.text}」果名可见 ${(row.nameVisible * 100).toFixed(1)}%，数量可见 ${(row.numVisible * 100).toFixed(1)}%`);
    check(row.nameHits === 9 && row.numHits === 9, `${tag}「${row.text}」命中 果名 ${row.nameHits}/9，数量 ${row.numHits}/9`);
  }
}

const save = await buildSave();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });
const origin = new URL(preview).origin;
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await context.addInitScript((seed) => {
      localStorage.setItem('fmo:v1:slotA', seed.slot);
      localStorage.setItem('fmo:v1:head', seed.head);
      localStorage.setItem('fmo:v1:ui', seed.ui);
      localStorage.setItem('fmo:v1:guide', seed.guide);
      localStorage.setItem('fmo:v1:settings', seed.settings);
    }, save);
    const page = await context.newPage();
    const fontRequests = [];
    page.on('request', (req) => {
      if (req.resourceType() === 'font') fontRequests.push(req.url());
    });
    page.on('pageerror', (error) => console.error('PAGE', error));
    try {
      await page.goto(preview, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid=scene-order-note]', { timeout: 20000 });
      const dismiss = page.locator('[data-testid=growth-intro-dismiss]');
      if (await dismiss.count()) await dismiss.click();
      await page.locator('[data-testid=scene-order-note]').click();
      await page.waitForSelector('[data-testid=phone-page] [data-testid=phone-stock]', { timeout: 10000 });
      let stock = await readStock(page);
      if (stock.toggle !== null) {
        console.log(`${tag} 窄屏入口 ${JSON.stringify(stock.toggle)}`);
        await page.locator('[data-testid=phone-page] [data-action=phone-stock]').click();
        await page.waitForSelector('[data-testid=phone-page] [data-action=phone-stock][aria-expanded=true]');
        await page.waitForTimeout(200);
        stock = await readStock(page);
      } else {
        check(viewport.width > 760, `${tag} 桌面不出现「查看水果」按钮`);
      }
      await page.waitForTimeout(200);
      console.log(`${tag} ${JSON.stringify(stock)}`);
      assertRows(tag, stock);
      const external = fontRequests.filter((url) => new URL(url).origin !== origin);
      check(fontRequests.length > 0 && external.length === 0, `${tag} 字体请求 ${JSON.stringify(fontRequests)}（只能来自 ${origin}）`);
      await page.screenshot({ path: join(outDir, `${tag}-phone-stock.png`), type: 'png' });
      if (stock.panel) {
        const p = stock.panel;
        await page.screenshot({
          path: join(outDir, `${tag}-phone-stock-crop.png`), type: 'png',
          clip: { x: Math.max(0, p.l), y: Math.max(0, p.t), width: Math.min(p.w, viewport.width - Math.max(0, p.l)), height: Math.min(p.h, viewport.height - Math.max(0, p.t)) },
        });
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
if (failed > 0) {
  console.log(`共 ${failed} 项断言失败`);
  process.exit(1);
}
console.log('全部断言通过');
