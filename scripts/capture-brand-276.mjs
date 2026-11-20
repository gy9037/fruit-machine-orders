// #276：拍对外游戏名。1280×720 和 1440×900 各三张：加载画面、标题卡、标题卡消失后。
// 另查 1024×640 不溢出，以及 ?nobrand=1 不出现标题卡。
// 用法：node scripts/capture-brand-276.mjs <预览地址> <输出目录>
// 截图写到参数给出的目录，不进仓库。

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-brand-276.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const brandSrc = readFileSync(join(root, 'src/ui/brand.ts'), 'utf8');
const GAME_TITLE = /export const GAME_TITLE = '([^']+)'/.exec(brandSrc)?.[1];
if (!GAME_TITLE) {
  console.error('读不到游戏名');
  process.exit(2);
}
const DOCUMENT_TITLE = `${GAME_TITLE} · 试玩版`;
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];

function withParam(href, key, value) {
  const url = new URL(href);
  url.searchParams.set(key, value);
  return url.toString();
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

function bootGate() {
  const locks = navigator.locks;
  if (!locks) return;
  const orig = locks.request.bind(locks);
  locks.request = function (name, options, callback) {
    if (name !== 'fmo:writer' || window.__bootReleased) return orig(name, options, callback);
    return new Promise((resolve, reject) => {
      window.__releaseBoot = () => {
        window.__bootReleased = true;
        Promise.resolve(orig(name, options, callback)).then(resolve, reject);
      };
    });
  };
}

function measureTitle() {
  const el = document.querySelector('[data-brand-title]');
  if (!(el instanceof HTMLElement)) return { missing: true };
  const style = getComputedStyle(el);
  const fontSize = parseFloat(style.fontSize);
  const parsedLine = parseFloat(style.lineHeight);
  const lineHeight = Number.isFinite(parsedLine) ? parsedLine : fontSize * 1.2;
  const rect = el.getBoundingClientRect();
  const card = el.closest('.brand-card');
  const hides = (value) => value === 'hidden' || value === 'clip' || value === 'scroll' || value === 'auto';
  const clipped = (hides(style.overflowX) && el.scrollWidth > el.clientWidth + 1)
    || (hides(style.overflowY) && el.scrollHeight > el.clientHeight + 1);
  return {
    missing: false,
    text: (el.textContent || '').trim(),
    fontSize,
    lineHeight,
    whiteSpace: style.whiteSpace,
    height: rect.height,
    oneLine: rect.height <= lineHeight * 1.5 + 0.5,
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    vw: innerWidth,
    vh: innerHeight,
    inView: rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
    clipped,
    pointer: card instanceof HTMLElement ? getComputedStyle(card).pointerEvents : '',
    hidden: card?.getAttribute('aria-hidden') ?? '',
    role: card?.getAttribute('role'),
    modal: card?.getAttribute('aria-modal'),
    status: (document.querySelector('.brand-status')?.textContent || '').trim(),
  };
}

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, `${name}.png`), type: 'png' });
}

const results = [];
function report(ok, line) {
  results.push({ ok, line });
  console.log(`${ok ? '通过' : '失败'} ${line}`);
}

async function open(browser, viewport, { gate = false } = {}) {
  const context = await browser.newContext({ viewport });
  if (gate) await context.addInitScript(bootGate);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  return { context, page };
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });

try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await open(browser, viewport, { gate: true });
    const { page } = opened;
    try {
      await page.goto(preview, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.boot-title', { timeout: 20000 });
      await page.waitForFunction(() => typeof window.__releaseBoot === 'function', { timeout: 5000 });
      const loading = await page.locator('.boot-title').innerText();
      const loadingLine = await page.locator('.boot').innerText();
      report(loading.trim() === GAME_TITLE && loadingLine.trim() === '正在加载进度…', `${tag} 加载画面 「${loading.trim()}」/「${loadingLine.trim()}」`);
      await shot(page, `${tag}-loading`);
      const titleAtLoad = await page.title();
      report(titleAtLoad === DOCUMENT_TITLE, `${tag} 标签「${titleAtLoad}」`);

      await page.evaluate(() => window.__releaseBoot());
      await page.waitForSelector('.brand-card', { timeout: 20000 });
      const cardAt = Date.now();
      const together = await page.evaluate(() => ({
        card: document.querySelector('.brand-card') !== null,
        prologue: document.querySelector('[data-testid=prologue]') !== null,
      }));
      report(together.card && together.prologue, `${tag} 标题卡叠在开场上 card=${together.card} prologue=${together.prologue}`);
      const box = await page.evaluate(measureTitle);
      const wideOk = !box.missing && box.text === GAME_TITLE && box.inView && box.oneLine && !box.clipped && box.fontSize >= 28 && box.pointer === 'none' && box.hidden === 'true' && box.role === null && box.modal === null && box.status === GAME_TITLE;
      report(wideOk, `${tag} 标题卡 字号 ${box.fontSize}px 高 ${box.height?.toFixed?.(1) ?? box.height} 行高 ${box.lineHeight} 一行 ${box.oneLine} 视口内 ${box.inView} 未裁切 ${!box.clipped} 点击穿透样式 ${box.pointer} 读屏 ${box.status}`);
      writeFileSync(join(outDir, `${tag}-measure.json`), JSON.stringify(box, null, 2));
      await shot(page, `${tag}-card`);

      if (await page.locator('[data-testid=prologue-skip]').count()) {
        await page.locator('[data-testid=prologue-skip]').evaluate((el) => el.click());
      }
      await page.waitForSelector('[data-testid=hs-machine]', { timeout: 10000 });
      const still = await page.locator('.brand-card').count();
      report(still === 1, `${tag} 点击前标题卡仍在 ${still}`);
      await page.locator('[data-testid=hs-machine]').evaluate((el) => el.click());
      await page.waitForSelector('[data-testid=spin]', { timeout: 10000 });
      const onMachine = (await page.locator('[data-testid=global-title]').innerText()).includes('水果机');
      report(onMachine, `${tag} 标题卡显示时点击场景按钮仍打开水果机`);

      const remain = Math.max(0, cardAt + 3500 - Date.now());
      if (remain > 0) await page.waitForTimeout(remain);
      const gone = await page.locator('.brand-card').count();
      const statusGone = await page.locator('.brand-status').count();
      report(gone === 0 && statusGone === 0, `${tag} 3.5 秒后标题卡数量 ${gone} 读屏状态 ${statusGone}`);
      await shot(page, `${tag}-after`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report(false, `${tag} 异常 ${message}`);
      await shot(page, `${tag}-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  const narrow = await open(browser, { width: 1024, height: 640 });
  try {
    await narrow.page.goto(preview, { waitUntil: 'domcontentloaded' });
    await narrow.page.waitForSelector('.brand-card', { timeout: 20000 });
    const box = await narrow.page.evaluate(measureTitle);
    const ok = !box.missing && box.text === GAME_TITLE && box.inView && !box.clipped && box.fontSize >= 28;
    report(ok, `1024x640 游戏名 视口 ${box.vw}×${box.vh} 矩形 ${box.left?.toFixed?.(0)},${box.top?.toFixed?.(0)}–${box.right?.toFixed?.(0)},${box.bottom?.toFixed?.(0)} 视口内 ${box.inView} 未裁切 ${!box.clipped} 字号 ${box.fontSize} 折行 ${box.whiteSpace}`);
    await shot(narrow.page, '1024x640-card');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    report(false, `1024x640 异常 ${message}`);
    await shot(narrow.page, '1024x640-failed').catch(() => {});
  } finally {
    await narrow.context.close();
  }

  const quiet = await open(browser, { width: 1280, height: 720 });
  try {
    await quiet.page.goto(withParam(preview, 'nobrand', '1'), { waitUntil: 'domcontentloaded' });
    await quiet.page.waitForSelector('[data-testid=prologue], [data-testid=scene]', { timeout: 20000 });
    await quiet.page.waitForTimeout(600);
    const count = await quiet.page.locator('.brand-card').count();
    const title = await quiet.page.title();
    report(count === 0 && title === DOCUMENT_TITLE, `nobrand=1 标题卡数量 ${count} 标签「${title}」`);
    await shot(quiet.page, 'nobrand');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    report(false, `nobrand 异常 ${message}`);
    await shot(quiet.page, 'nobrand-failed').catch(() => {});
  } finally {
    await quiet.context.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((item) => !item.ok);
if (failed.length > 0) {
  console.error(`失败 ${failed.length} 项`);
  process.exit(1);
}
console.log('截图脚本通过');
