// #276：没有进店标题卡。1280×720 和 1440×900 各验新开、刷新、续档，加载完立刻截图。
// 另查 1024×640 加载画面的游戏名不溢出。
// 用法：node scripts/capture-brand-276.mjs <预览地址> <输出目录>
// 截图写到参数给出的目录，不进仓库。

import { mkdirSync, readFileSync, statSync } from 'node:fs';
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

function withFresh(href) {
  const url = new URL(href);
  url.searchParams.set('fresh', '1');
  return url.toString();
}

function withoutFresh(href) {
  const url = new URL(href);
  url.searchParams.delete('fresh');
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

function measureBoot() {
  const el = document.querySelector('.boot-title');
  if (!(el instanceof HTMLElement)) return { missing: true };
  const style = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const hides = (value) => value === 'hidden' || value === 'clip' || value === 'scroll' || value === 'auto';
  const clipped = (hides(style.overflowX) && el.scrollWidth > el.clientWidth + 1)
    || (hides(style.overflowY) && el.scrollHeight > el.clientHeight + 1);
  return {
    missing: false,
    text: (el.textContent || '').trim(),
    fontSize: parseFloat(style.fontSize),
    whiteSpace: style.whiteSpace,
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    vw: innerWidth,
    vh: innerHeight,
    inView: rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
    clipped,
  };
}

function sampleEntry() {
  const scene = document.querySelector('[data-testid=scene]');
  const sceneStyle = scene instanceof HTMLElement ? getComputedStyle(scene) : null;
  const sceneRect = scene instanceof HTMLElement ? scene.getBoundingClientRect() : null;
  const sceneVisible = scene instanceof HTMLElement
    && sceneStyle !== null
    && sceneStyle.display !== 'none'
    && sceneStyle.visibility !== 'hidden'
    && sceneRect !== null
    && sceneRect.width > 1
    && sceneRect.height > 1;
  const card = document.querySelector('[data-testid=prologue], [data-guide-card]');
  let hit = null;
  if (card instanceof HTMLElement) {
    const rect = card.getBoundingClientRect();
    const x = Math.min(innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
    const y = Math.min(innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    // 操作引导纸卡平常不接点击，中心点会落到店景上。量这一下时让它自己能被点到，才能看出有没有别的层挡在前面。
    const prev = card.style.pointerEvents;
    if (getComputedStyle(card).pointerEvents === 'none') card.style.pointerEvents = 'auto';
    const el = document.elementFromPoint(x, y);
    card.style.pointerEvents = prev;
    hit = {
      inside: el instanceof Element && (el === card || card.contains(el)),
      id: el instanceof Element ? (el.getAttribute('data-testid') || el.getAttribute('class') || el.tagName) : '',
      kind: card.getAttribute('data-testid') || 'guide-card',
    };
  }
  return {
    brand: document.querySelectorAll('.brand-card').length,
    sceneVisible,
    guide: card instanceof HTMLElement,
    hit,
  };
}

function shownClick() {
  const shown = (el) => {
    if (!(el instanceof HTMLElement)) return false;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const clickSel = (selector) => {
    const el = [...document.querySelectorAll(selector)].find((node) => shown(node) && node.getAttribute('data-action') !== 'guide-skip');
    if (!(el instanceof HTMLElement)) return '';
    el.click();
    return el.getAttribute('data-testid') || el.getAttribute('data-action') || selector;
  };
  const guide = document.querySelector('[data-testid=guide]');
  const step = guide?.getAttribute('data-guide-step') ?? '';
  if (shown(document.querySelector('[data-testid=door-destination-shop]'))) {
    return { step, did: clickSel('[data-testid=door-destination-shop]') };
  }
  const dialog = document.querySelector('[data-testid=dialog]');
  if (dialog && shown(dialog)) {
    const coin = document.querySelector('[data-testid=credit-one]');
    const poured = document.querySelector('[data-testid=coin-guide-done]');
    if (coin && shown(coin) && !shown(poured)) return { step, did: clickSel('[data-testid=credit-one]') };
    if (shown(poured)) return { step, did: clickSel('[data-testid=dialog-cancel]') };
    const confirm = document.querySelector('[data-testid=dialog-confirm]');
    if (confirm && shown(confirm)) return { step, did: clickSel('[data-testid=dialog-confirm]') };
    return { step, did: 'dialog-wait' };
  }
  if (step === 'machine-start-try') {
    const hit = document.querySelector('[data-action=guide-try-start]');
    if (hit instanceof HTMLElement) {
      hit.click();
      return { step, did: 'guide-try-start' };
    }
  }
  if (shown(document.querySelector('[data-testid=prologue-skip]'))) return { step, did: clickSel('[data-testid=prologue-skip]') };
  if (shown(document.querySelector('[data-testid=guide-next]'))) return { step, did: clickSel('[data-testid=guide-next]') };
  if (shown(document.querySelector('[data-action=guide-try-start]'))) return { step, did: clickSel('[data-action=guide-try-start]') };
  if (shown(document.querySelector('[data-testid=spin-skip]'))) return { step, did: clickSel('[data-testid=spin-skip]') };
  if (step === 'search-box' || step === 'wait-spin') return { step, did: 'wait' };
  const target = guide?.getAttribute('data-guide-target') ?? '';
  for (const part of target.split(' || ')) {
    const selector = part.trim();
    if (selector === '') continue;
    const hit = clickSel(selector);
    if (hit) return { step, did: hit };
  }
  return { step, did: '' };
}

function progressMark() {
  const step = document.querySelector('[data-testid=guide]')?.getAttribute('data-guide-step') ?? '';
  const fruits = (document.querySelector('[data-testid=settle-fruits]')?.textContent || '').replace(/\s+/g, ' ').trim();
  const stock = (document.querySelector('[data-testid=mc-stock-apple] b')?.textContent || '').trim();
  const settled = ['go-inventory', 'pick-apples', 'sell-apples', 'choose-fruits-tab', 'finish-return', 'finish-welcome'];
  return {
    step,
    fruits,
    stock,
    done: fruits.includes('苹果') || (stock !== '' && Number(stock) > 0) || settled.includes(step),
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

async function watch(page, label) {
  await page.waitForSelector('#app [data-testid=scene]', { timeout: 20000 });
  await shot(page, label);
  const title = await page.title();
  report(title === DOCUMENT_TITLE, `${label} 标签「${title}」`);
  const stamps = [];
  const start = Date.now();
  while (Date.now() - start <= 3000) {
    stamps.push(await page.evaluate(sampleEntry));
    const left = 3000 - (Date.now() - start);
    if (left <= 0) break;
    await page.waitForTimeout(Math.min(250, left));
  }
  const brandHits = stamps.filter((item) => item.brand > 0).length;
  const sceneOk = stamps.length > 0 && stamps.every((item) => item.sceneVisible);
  const guided = stamps.filter((item) => item.guide && item.hit?.inside);
  const seen = stamps.find((item) => item.guide);
  report(brandHits === 0, `${label} 3 秒 ${stamps.length} 次检查都没有标题卡`);
  report(sceneOk, `${label} 场景可见`);
  report(guided.length > 0, `${label} 引导 ${seen?.hit?.kind ?? '无'} 中心命中 ${guided.length > 0 ? seen?.hit?.id || guided[0].hit.id : (seen?.hit?.id ?? '未出现')}`);
}

async function play(page) {
  const started = Date.now();
  let last = '';
  let stuck = 0;
  let searchSince = 0;
  for (let i = 0; i < 160; i += 1) {
    if (Date.now() - started > 180000) throw new Error('走进度超过 3 分钟');
    const mark = await page.evaluate(progressMark);
    if (mark.done) {
      console.log(`进度停在 ${mark.step || '无引导'} 结算「${mark.fruits}」库存「${mark.stock}」`);
      return;
    }
    const action = await page.evaluate(shownClick);
    const token = `${action.step}|${action.did}`;
    if (token === last && action.did !== 'wait') stuck += 1;
    else stuck = 0;
    last = token;
    if (action.step === 'search-box' || action.did === 'wait') {
      if (searchSince === 0) searchSince = Date.now();
      if (Date.now() - searchSince > 45000) throw new Error(`停在 ${action.step || action.did} 超过 45 秒`);
    } else {
      searchSince = 0;
    }
    if (stuck >= 8) throw new Error(`界面没有往下走：${token}`);
    if (i === 159) throw new Error('步数用完，苹果还没入库');
    await page.waitForTimeout(action.did === 'wait' ? 400 : 200);
  }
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
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error('PAGE', error));
    try {
      await page.goto(withFresh(preview), { waitUntil: 'domcontentloaded' });
      await page.waitForURL((url) => url.searchParams.get('fresh') !== '1', { timeout: 20000 });
      await watch(page, `${tag}-新开`);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await watch(page, `${tag}-刷新`);

      await play(page);
      await page.close();
      const resumed = await context.newPage();
      resumed.on('pageerror', (error) => console.error('PAGE', error));
      await resumed.goto(withoutFresh(preview), { waitUntil: 'domcontentloaded' });
      await watch(resumed, `${tag}-续档`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report(false, `${tag} 异常 ${message}`);
      await page.screenshot({ path: join(outDir, `${tag}-failed.png`), type: 'png' }).catch(() => {});
    } finally {
      await context.close();
    }
  }

  const narrow = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await narrow.addInitScript(bootGate);
  const narrowPage = await narrow.newPage();
  try {
    await narrowPage.goto(withoutFresh(preview), { waitUntil: 'domcontentloaded' });
    await narrowPage.waitForSelector('.boot-title', { timeout: 20000 });
    const box = await narrowPage.evaluate(measureBoot);
    const ok = !box.missing && box.text === GAME_TITLE && box.inView && !box.clipped;
    report(ok, `1024x640 加载画面「${box.text ?? ''}」视口 ${box.vw}×${box.vh} 矩形 ${box.left?.toFixed?.(0)},${box.top?.toFixed?.(0)}–${box.right?.toFixed?.(0)},${box.bottom?.toFixed?.(0)} 视口内 ${box.inView} 未裁切 ${!box.clipped} 折行 ${box.whiteSpace}`);
    await shot(narrowPage, '1024x640-loading');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    report(false, `1024x640 异常 ${message}`);
    await shot(narrowPage, '1024x640-failed').catch(() => {});
  } finally {
    await narrow.close();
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
