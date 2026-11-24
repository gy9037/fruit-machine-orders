// #276：旧档进新版。在旧地址清档并按界面走一段进度，把 fmo: 键原样灌进新地址，
// 加载后不操作，核对键名、存档进度和界面上的钱、机台余额、苹果库存。
// 用法：node scripts/check-old-save-276.mjs <旧版地址> <新版地址> <输出目录>
// 同一份构建可以两边都用，只验证脚本能跑通。

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [oldUrl, newUrl, outArg] = process.argv.slice(2);
if (!oldUrl || !newUrl || !outArg) {
  console.error('用法: node scripts/check-old-save-276.mjs <旧版地址> <新版地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const envelopeSrc = readFileSync(join(root, 'src/persistence/envelope.ts'), 'utf8');
const brandSrc = readFileSync(join(root, 'src/ui/brand.ts'), 'utf8');

function quoted(name, source) {
  const found = new RegExp(`${name}: '([^']+)'`).exec(source);
  if (!found) throw new Error(`找不到 ${name}`);
  return found[1];
}

const SLOT_A = quoted('slotA', envelopeSrc);
const SLOT_B = quoted('slotB', envelopeSrc);
const HEAD_KEY = quoted('head', envelopeSrc);
const GAME_TITLE = /export const GAME_TITLE = '([^']+)'/.exec(brandSrc)?.[1];
if (!GAME_TITLE) throw new Error('读不到游戏名');
const DOCUMENT_TITLE = `${GAME_TITLE} · 试玩版`;
const PRIMARY = [SLOT_A, SLOT_B];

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

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function economy(raw) {
  const env = JSON.parse(raw);
  const state = JSON.parse(env.payload);
  return {
    schemaVersion: env.schemaVersion,
    cash: state.wallet?.cash ?? null,
    frozen: state.wallet?.frozen ?? null,
    fruits: state.inventory?.fruits ?? null,
    credit: state.machine?.credit ?? null,
  };
}

function pointedSlot(entries, headRaw) {
  const head = JSON.parse(headRaw);
  const key = head.slot === 'A' ? SLOT_A : head.slot === 'B' ? SLOT_B : '';
  return { head, key, raw: entries[key] };
}

function readStorage() {
  const keys = {};
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith('fmo:')) continue;
    const value = localStorage.getItem(key);
    if (value !== null) keys[key] = value;
  }
  return keys;
}

function readUi() {
  const textOf = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const shown = (el) => {
    if (!(el instanceof HTMLElement)) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const first = (selector) => {
    const all = [...document.querySelectorAll(selector)];
    return all.find(shown) || all[0] || null;
  };
  const wallet = first('[data-testid=global-wallet] .hud-wallet-amount, [data-testid=scene-wallet] .hud-wallet-amount, [data-testid=available]');
  let money = null;
  if (wallet instanceof HTMLElement) {
    const label = wallet.getAttribute('aria-label') || '';
    const match = label.match(/钱包可用\s*([0-9,.\-−]+)\s*币/);
    money = match ? match[1] : textOf(wallet).replace(/[^\d.−-]/g, '') || null;
  }
  let credit = null;
  let creditSource = null;
  const creditEl = first('[data-testid=scene-funds-readout], [data-testid=machine-credit-readout]');
  if (creditEl instanceof HTMLElement) {
    const label = creditEl.getAttribute('aria-label') || '';
    const match = label.match(/(\d+)\s*分/);
    if (match) {
      credit = match[1];
      creditSource = creditEl.getAttribute('data-testid');
    } else if (creditEl.hasAttribute('data-value')) {
      credit = String(parseInt(creditEl.getAttribute('data-value') || '0', 10));
      creditSource = 'data-value';
    }
  }
  if (credit === null) {
    const face = document.querySelector('.scene-machine-face')?.getAttribute('aria-label') || '';
    const match = face.match(/机台积分\s*(\d+)\s*分/);
    if (match) {
      credit = match[1];
      creditSource = 'scene-face';
    }
  }
  let apple = null;
  let appleSource = null;
  const stock = first('[data-testid=mc-stock-apple] b');
  if (stock && textOf(stock) !== '') {
    apple = textOf(stock);
    appleSource = 'mc-stock-apple';
  }
  if (apple === null) {
    const held = textOf(first('[data-testid=inv-fruit-apple]')).match(/持有\s*(\d+)/);
    if (held) {
      apple = held[1];
      appleSource = 'inv-fruit-apple';
    }
  }
  if (apple === null) {
    const current = (document.body.innerText || '').match(/当前\s*苹果\s*(\d+)\s*个/);
    if (current) {
      apple = current[1];
      appleSource = 'settle-current';
    }
  }
  if (apple === null) {
    const display = textOf(first('[data-testid=scene-display]')).match(/苹果\s*\+\s*(\d+)/);
    if (display) {
      apple = display[1];
      appleSource = 'scene-display';
    }
  }
  if (apple === null) {
    const face = document.querySelector('.scene-machine-face')?.getAttribute('aria-label') || '';
    const match = face.match(/苹果\s*\+\s*(\d+)/);
    if (match) {
      apple = match[1];
      appleSource = 'scene-face';
    }
  }
  if (apple === null) {
    const line = textOf(first('[data-testid=monologue]')).match(/今天收了\s*(\d+)\s*个水果/);
    if (line) {
      apple = line[1];
      appleSource = 'monologue';
    }
  }
  return {
    money,
    credit,
    creditSource,
    apple,
    appleSource,
    title: document.title,
    page: textOf(document.querySelector('[data-testid=global-title]')),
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

function norm(value) {
  if (value === null || value === undefined) return null;
  return String(value).replace(/,/g, '').replace('−', '-').trim();
}

function pack(origin, entries, ui) {
  const keys = {};
  for (const key of Object.keys(entries).sort()) {
    keys[key] = { sha256: sha256(entries[key]), value: entries[key] };
  }
  return { origin, title: ui.title, ui, keys };
}

const results = [];
function report(ok, line) {
  results.push({ ok, line });
  console.log(`${ok ? '通过' : '失败'} ${line}`);
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });

try {
  const oldContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const oldPage = await oldContext.newPage();
  oldPage.on('pageerror', (error) => console.error('OLD', error));
  await oldPage.goto(withFresh(oldUrl), { waitUntil: 'domcontentloaded' });
  await oldPage.waitForURL((url) => url.searchParams.get('fresh') !== '1', { timeout: 20000 });
  await oldPage.waitForSelector('[data-testid=prologue-skip], [data-testid=scene], [data-testid=guide]', { timeout: 20000 });

  const started = Date.now();
  let last = '';
  let stuck = 0;
  let searchSince = 0;
  for (let i = 0; i < 160; i += 1) {
    if (Date.now() - started > 180000) throw new Error('走进度超过 3 分钟');
    const mark = await oldPage.evaluate(progressMark);
    if (mark.done) {
      console.log(`进度停在 ${mark.step || '无引导'} 结算「${mark.fruits}」库存「${mark.stock}」`);
      break;
    }
    const action = await oldPage.evaluate(shownClick);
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
    console.log(`步骤 ${i} ${action.step || '—'} → ${action.did || '无目标'}`);
    if (stuck >= 8) {
      await oldPage.screenshot({ path: join(outDir, 'old-stuck.png'), type: 'png' });
      throw new Error(`界面没有往下走：${token}`);
    }
    if (i === 159) throw new Error('步数用完，苹果还没入库');
    await oldPage.waitForTimeout(action.did === 'wait' ? 400 : 200);
  }

  const backEnabled = await oldPage.locator('[data-testid=global-back]').isEnabled().catch(() => false);
  if (backEnabled) {
    await oldPage.locator('[data-testid=global-back]').evaluate((el) => el.click());
    await oldPage.waitForFunction(() => (document.querySelector('[data-testid=global-title]')?.textContent || '').includes('荣记'), { timeout: 10000 });
  }
  await oldPage.waitForTimeout(300);
  const oldUi = await oldPage.evaluate(readUi);
  const oldEntries = await oldPage.evaluate(readStorage);
  const oldRecord = pack(oldPage.url(), oldEntries, oldUi);
  writeFileSync(join(outDir, 'old.json'), JSON.stringify(oldRecord, null, 2));
  await oldPage.screenshot({ path: join(outDir, 'old-scene.png'), type: 'png' });
  console.log(`旧档键 ${Object.keys(oldEntries).sort().join(' ')}`);
  console.log(`旧界面 钱 ${oldUi.money} 机台 ${oldUi.credit ?? '未显示'}(${oldUi.creditSource ?? ''}) 苹果 ${oldUi.apple ?? '未显示'}(${oldUi.appleSource ?? ''}) 页「${oldUi.page}」`);
  await oldContext.close();

  const seeded = Object.entries(oldEntries);
  const newContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await newContext.addInitScript((pairs) => {
    for (const [key, value] of pairs) localStorage.setItem(key, value);
  }, seeded);
  const newPage = await newContext.newPage();
  newPage.on('pageerror', (error) => console.error('NEW', error));
  await newPage.goto(withoutFresh(newUrl), { waitUntil: 'domcontentloaded' });
  await newPage.waitForSelector('[data-testid=scene], [data-testid=global-title]', { timeout: 20000 });
  await newPage.waitForFunction(() => document.querySelector('.boot-screen') === null, { timeout: 20000 });
  const newUi = await newPage.evaluate(readUi);
  const newEntries = await newPage.evaluate(readStorage);
  const newRecord = pack(newPage.url(), newEntries, newUi);
  writeFileSync(join(outDir, 'new.json'), JSON.stringify(newRecord, null, 2));
  await newPage.screenshot({ path: join(outDir, 'new-scene.png'), type: 'png' });
  console.log(`新档键 ${Object.keys(newEntries).sort().join(' ')}`);
  console.log(`新界面 钱 ${newUi.money} 机台 ${newUi.credit ?? '未显示'}(${newUi.creditSource ?? ''}) 苹果 ${newUi.apple ?? '未显示'}(${newUi.appleSource ?? ''}) 页「${newUi.page}」标签「${newUi.title}」`);
  await newContext.close();

  const oldNames = Object.keys(oldEntries).sort();
  const newNames = Object.keys(newEntries).sort();
  report(oldNames.join('\n') === newNames.join('\n'), `键名集合 ${oldNames.length} 个${oldNames.join('\n') === newNames.join('\n') ? '' : ` 旧多 ${oldNames.filter((key) => !newNames.includes(key)).join(',') || '无'} 新多 ${newNames.filter((key) => !oldNames.includes(key)).join(',') || '无'}`}`);

  const oldHead = oldEntries[HEAD_KEY];
  const newHead = newEntries[HEAD_KEY];
  if (!oldHead || !newHead) {
    report(false, `缺少存档指针 ${HEAD_KEY}`);
  } else {
    const oldPoint = pointedSlot(oldEntries, oldHead);
    const newPoint = pointedSlot(newEntries, newHead);
    const baseline = economy(oldPoint.raw);
    report(oldHead === newHead || stable(baseline) === stable(economy(newPoint.raw)), `存档指针 ${oldHead === newHead ? '字节相同' : `${oldPoint.head.slot}#${oldPoint.head.seq} → ${newPoint.head.slot}#${newPoint.head.seq}，当前进度仍一致`}`);
    for (const key of PRIMARY) {
      const before = oldEntries[key];
      const after = newEntries[key];
      if (before === undefined && after === undefined) {
        report(true, `${key} 两边都没有`);
        continue;
      }
      if (before === after) {
        report(true, `${key} 字节相同`);
        continue;
      }
      if (before === undefined || after === undefined) {
        report(false, `${key} 只有一边存在`);
        continue;
      }
      const same = stable(economy(after)) === stable(baseline);
      report(same, `${key} 加载时重写，schema/钱/库存/机台余额 ${same ? '与旧档当前进度相同' : `不同 旧当前 ${stable(baseline)} 新槽 ${stable(economy(after))}`}`);
    }
  }

  report(norm(oldUi.money) !== null && norm(oldUi.money) === norm(newUi.money), `界面钱 旧 ${oldUi.money} 新 ${newUi.money}`);
  if (oldUi.credit === null && newUi.credit === null) {
    report(true, '界面机台余额 两边当前画面都没有单独数字，改由存档机台余额对照');
  } else {
    report(norm(oldUi.credit) === norm(newUi.credit), `界面机台余额 旧 ${oldUi.credit} 新 ${newUi.credit}`);
  }
  report(norm(oldUi.apple) !== null && norm(oldUi.apple) === norm(newUi.apple), `界面苹果库存 旧 ${oldUi.apple}(${oldUi.appleSource}) 新 ${newUi.apple}(${newUi.appleSource})`);
  report(newUi.title === DOCUMENT_TITLE, `新版标签「${newUi.title}」`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  report(false, `脚本异常 ${message}`);
} finally {
  await browser.close();
}

const failed = results.filter((item) => !item.ok);
if (failed.length > 0) {
  console.error(`失败 ${failed.length} 项`);
  process.exit(1);
}
console.log('旧档读取脚本通过');
