// #297：订单标题、时:分:秒、缺货接单确认、卖果快捷数量、返回提示。
// 1280×720 和 1440×900。每张截图前确认页面里有「第 N 号订单」和 00: 开头的计时。
// 用法：node scripts/capture-orders-297.mjs <预览地址> <输出目录> [--before]
// --before 对 94f9eaf 的旧构建拍同样的群聊、接单确认和履约中订单，文件名加 -before。
// 截图写到参数给出的目录，不进仓库。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const before = process.argv.includes('--before');
const [preview, outArg] = process.argv.slice(2).filter((arg) => arg !== '--before');
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-orders-297.mjs <预览地址> <输出目录> [--before]');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
const PAPER = '#eddfc2';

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

function channel(hex, index) {
  const n = Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

function contrast(foreground, background) {
  const lum = (hex) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
  const a = lum(foreground);
  const b = lum(background);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

function rgbHex(text) {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(text);
  if (match === null) return null;
  return `#${[match[1], match[2], match[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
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
    const today = localDate();
    let state = domain.createInitialState({ sessionId: 'orders-297', seed: [297, 11, 22, 1], config, createdOn: today });
    state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    state.inventory.items = {};
    state.counters.item = 0;
    state.flags.tutorialItemId = null;
    state.growth.legacyLifetime = true;
    state.growth.introDismissed = true;
    state.tasks.dailies.legacyOpen = true;
    state.inventory.fruits = { ...state.inventory.fruits, apple: 24, orange: 0, papaya: 0, watermelon: 0 };
    const candidate = config.customers.candidates[0];
    state.seq = Math.max(1, state.seq);
    state.counters.customer = 1;
    state.counters.visit = 1;
    const customerId = 'cu_000001';
    const visitId = 'vs_000001';
    state.customers.byId[customerId] = {
      id: customerId, candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: visitId },
      joined: { visitId, seq: 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    state.customers.visits[visitId] = {
      id: visitId, customerId, status: 'ended', remainingMs: null,
      interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true },
      endReason: 'converted',
    };
    const template = config.orders.templates.find((item) => item.id === 'small') ?? config.orders.templates[0];
    const make = (serial) => {
      const demands = template.demands.map((item) => ({ ...item }));
      const value = domain.demandValue(demands, config);
      const id = `or_${String(serial).padStart(6, '0')}`;
      state.orders.byId[id] = {
        id, templateId: template.id, status: 'offered', demands,
        sourceKind: 'customer', customerId,
        reward: domain.scaleFloor(value, template.reward),
        penalty: domain.scaleFloor(value, template.bond),
        durationMs: template.durationMs, remainingMs: null, frozenAmount: 0,
      };
      return id;
    };
    const activeId = make(1);
    const offeredId = make(2);
    state.counters.order = 2;
    state.orders.offered = [activeId, offeredId];
    state.orders.active = [];
    state = must(domain.apply(state, {
      type: 'AcceptOrder',
      orderId: activeId,
      meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
    }, { config, today }), 'AcceptOrder').state;
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const remaining = state.orders.byId[activeId].remainingMs;
    console.log(`客户 ${candidate.name} 履约 ${activeId} 剩余 ${remaining}ms 待接 ${offeredId} 苹果 ${state.inventory.fruits.apple}`);
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'orders-297', writerGeneration: 1 },
    });
    return {
      slot: JSON.stringify(env),
      head: JSON.stringify({ slot: 'A', seq: env.seq }),
      ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
      guide: JSON.stringify({ done: true, skipped: true }),
      settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
      offeredId,
      activeId,
    };
  } finally {
    await server.close();
  }
}

async function assertReadout(page, label) {
  const text = await page.evaluate(() => (document.body.textContent || '').replace(/\s+/g, ' '));
  const title = /第 \d+ 号订单（[^）]*型订单）/.exec(text);
  const clock = /(?:^|[^0-9])(00:\d{2}:\d{2})/.exec(text);
  // 卖果确认框只说订单标题，不带订单计时；真图下库存页也看不到柜台手机，所以这两张只查标题。
  const needClock = !/-sell-/.test(label);
  if (title === null || (needClock && clock === null)) {
    throw new Error(`${label} 缺少新标题或 00: 开头的计时。标题 ${title?.[0] ?? '无'} 计时 ${clock?.[1] ?? '无'}`);
  }
  console.log(`${label} 标题「${title[0]}」计时 ${clock?.[1] ?? '（本页不显示）'}`);
}

async function assertContrast(page, label) {
  const rows = await page.evaluate(() => {
    const dialog = document.querySelector('.confirm-dialog');
    const sheet = document.querySelector('[data-testid=accept-sheet]');
    if (dialog === null || sheet === null) return null;
    const bg = getComputedStyle(dialog).backgroundColor;
    const pick = (selector) => {
      const el = sheet.querySelector(selector);
      if (el === null) return null;
      const style = getComputedStyle(el);
      return { selector, color: style.color, weight: style.fontWeight };
    };
    return {
      bg,
      items: [pick('.short'), pick('.demand b'), pick('.settle dt'), pick('.settle dd')].filter(Boolean),
    };
  });
  if (rows === null) throw new Error(`${label} 没有接单确认`);
  const background = rgbHex(rows.bg) ?? PAPER;
  for (const item of rows.items) {
    const color = rgbHex(item.color);
    if (color === null) throw new Error(`${label} ${item.selector} 颜色 ${item.color} 无法换算`);
    const ratio = contrast(color, background);
    console.log(`${label} ${item.selector} ${color} on ${background} ${ratio.toFixed(2)}:1 字重 ${item.weight}`);
    if (ratio < 4.5) throw new Error(`${label} ${item.selector} 对比度 ${ratio.toFixed(2)} 低于 4.5`);
    if (Number(item.weight) < 700) throw new Error(`${label} ${item.selector} 字重 ${item.weight}`);
  }
}

async function openGame(browser, save, viewport) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  if (typeof page.clock?.install === 'function') await page.clock.install();
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=scene-order-note]', { timeout: 20000 });
  const dismiss = page.locator('[data-testid=growth-intro-dismiss]');
  if (await dismiss.count()) await dismiss.click();
  return { context, page };
}

function overlaps(a, b) {
  return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
}

async function assertSellPresets(page, label) {
  const data = await page.evaluate(() => {
    const box = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    return {
      buttons: [...document.querySelectorAll('.inv-detail .inv-qty-preset')].map((el) => ({
        text: (el.textContent || '').replace(/\s+/g, ''),
        ...box(el),
      })),
      qty: box(document.querySelector('.inv-detail .inv-qty-value')),
      est: box(document.querySelector('.inv-detail .inv-d-est')),
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  if (data.buttons.length !== 2) throw new Error(`${label} 快捷按钮应有 2 个，实际 ${data.buttons.length}`);
  if (data.qty === null || data.est === null) throw new Error(`${label} 缺少数量或预计获得`);
  const problems = [];
  for (const button of data.buttons) {
    const inside = button.left >= 0 && button.top >= 0 && button.right <= data.vw + 0.5 && button.bottom <= data.vh + 0.5 && button.width > 1 && button.height > 1;
    if (!inside) problems.push(`「${button.text}」不在视口内 ${button.left.toFixed(1)},${button.top.toFixed(1)}–${button.right.toFixed(1)},${button.bottom.toFixed(1)}`);
    if (overlaps(button, data.qty)) problems.push(`「${button.text}」压住数量`);
    if (overlaps(button, data.est)) problems.push(`「${button.text}」压住预计获得`);
  }
  console.log(`${label} 快捷按钮 ${data.buttons.map((button) => `${button.text} ${button.top.toFixed(0)}–${button.bottom.toFixed(0)}`).join('，')} 数量 ${data.qty.top.toFixed(0)}–${data.qty.bottom.toFixed(0)} 预计 ${data.est.top.toFixed(0)}–${data.est.bottom.toFixed(0)}`);
  if (problems.length > 0) throw new Error(`${label}：${problems.join('；')}`);
}

function hmsToMs(text) {
  const parts = text.split(':').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) throw new Error(`剩余时间不是时:分:秒：${text}`);
  return ((parts[0] * 60 + parts[1]) * 60 + parts[2]) * 1000;
}

async function readReturnRemaining(page) {
  const read = await page.evaluate(() => {
    const banner = document.querySelector('[data-testid=banner-offline]');
    const note = document.querySelector('[data-testid=scene-order-note]');
    const bannerText = (banner?.textContent || '').replace(/\s+/g, ' ').trim();
    const aria = note?.getAttribute('aria-label') || '';
    const button = banner?.querySelector('[data-action=offline-dismiss]')?.textContent?.replace(/\s+/g, '') ?? '';
    const bannerClock = /还剩\s*(\d{2}:\d{2}:\d{2})/.exec(bannerText)?.[1] ?? null;
    const noteClock = /剩\s*(\d{2}:\d{2}:\d{2})/.exec(aria)?.[1] ?? null;
    return { bannerText, aria, button, bannerClock, noteClock };
  });
  if (read.button !== '继续经营') throw new Error(`返回横幅按钮不是「继续经营」：${read.button || '无'}`);
  if (read.bannerClock === null) throw new Error(`返回横幅没有剩余时间：${read.bannerText}`);
  if (read.noteClock === null) throw new Error(`柜台手机没有剩余时间：${read.aria}`);
  if (read.bannerClock !== read.noteClock) {
    throw new Error(`横幅剩余 ${read.bannerClock} 和柜台手机 ${read.noteClock} 不一致`);
  }
  return { clock: read.bannerClock };
}

async function shot(page, name) {
  const file = before ? `${name}-before` : name;
  if (!before) await assertReadout(page, name);
  await page.screenshot({ path: join(outDir, `${file}.png`), type: 'png' });
}

const save = await buildSave();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
// 真图下仓库轮廓压住柜台手机中心，照 capture-growth-268 的做法点手机热区里真正露出的点。
async function clickSceneHotspot(page, testid) {
  await page.waitForSelector(`[data-testid=${testid}]`, { timeout: 20000 });
  const point = await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!(el instanceof HTMLElement)) return null;
    const box = el.getBoundingClientRect();
    const onHotspot = (x, y) => {
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
      return document.elementFromPoint(x, y)?.closest(`[data-testid="${id}"]`) != null;
    };
    const hits = [];
    for (let y = box.top + 4; y < box.bottom; y += 8) {
      for (let x = box.left + 4; x < box.right; x += 8) {
        if (!onHotspot(x, y)) continue;
        const inside = [[8, 0], [-8, 0], [0, 8], [0, -8]].every(([dx, dy]) => onHotspot(x + dx, y + dy));
        if (inside) hits.push({ x, y });
      }
    }
    if (hits.length === 0) return null;
    const cx = hits.reduce((sum, hit) => sum + hit.x, 0) / hits.length;
    const cy = hits.reduce((sum, hit) => sum + hit.y, 0) / hits.length;
    hits.sort((a, b) => ((a.x - cx) ** 2 + (a.y - cy) ** 2) - ((b.x - cx) ** 2 + (b.y - cy) ** 2));
    return hits[0];
  }, testid);
  if (!point) throw new Error(`在 ${testid} 的外框里找不到落在它形状上的点`);
  await page.mouse.click(point.x, point.y);
}

mkdirSync(outDir, { recursive: true });

try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, save, viewport);
    const { page } = opened;
    try {
      await clickSceneHotspot(page, 'scene-order-note');
      await page.locator('#phone-tab-chat').click();
      if (before) {
        console.log('旧版没有群聊订单标题，改为等待订单气泡');
        await page.waitForSelector(`[data-testid=chat-message-${save.offeredId}]`);
      } else {
        await page.waitForSelector(`[data-testid=chat-order-title-${save.offeredId}]`);
      }
      await shot(page, `${tag}-chat`);

      await page.locator(`[data-action=order-accept][data-arg="${save.offeredId}"]`).click();
      if (before) {
        console.log('旧版没有接单确认表，改为等待确认框');
        await page.waitForSelector('[data-testid=dialog]');
      } else {
        await page.waitForSelector('[data-testid=accept-sheet]');
        await assertContrast(page, `${tag}-accept`);
      }
      await shot(page, `${tag}-accept`);
      await page.locator('[data-testid=dialog-cancel]').click();

      await page.locator('#phone-tab-orders').click();
      if (before) {
        console.log('旧版没有订单卡片标题，改为等待订单卡片');
        await page.waitForSelector(`[data-testid=order-${save.activeId}]`);
      } else {
        await page.waitForSelector(`[data-testid=order-${save.activeId}] .order-card-title`);
      }
      await shot(page, `${tag}-active`);

      if (before) {
        console.log('旧版没有「10 个」和「全部」，改为跳过卖果确认');
      } else {
        await page.locator('[data-testid=quick-inventory]').click();
        await page.locator('[data-action=inv-select][data-arg=apple]').click();
        await page.waitForSelector('.inv-detail .inv-qty-preset');
        await assertSellPresets(page, `${tag}-inventory`);
        await page.locator('[data-action=sell-fruit][data-arg=apple]').click();
        await page.locator('[data-testid=sell-qty-10]').click();
        await page.waitForFunction(() => document.querySelector('[data-testid=sell-qty]')?.textContent?.trim() === '10');
        await shot(page, `${tag}-sell-10`);
        await page.locator('[data-testid=sell-qty-all]').click();
        await page.waitForFunction(() => document.querySelector('[data-testid=sell-qty]')?.textContent?.trim() === '24');
        await shot(page, `${tag}-sell-all`);
        await page.locator('[data-testid=dialog-cancel]').click();
      }

      await page.locator('[data-testid=quick-scene]').click();
      await page.waitForSelector('[data-testid=scene-order-note]');
      await page.evaluate(() => {
        const proto = Document.prototype;
        let state = 'visible';
        Object.defineProperty(proto, 'visibilityState', { configurable: true, get: () => state });
        window.__setVis = (next) => {
          state = next;
          document.dispatchEvent(new Event('visibilitychange'));
        };
      });
      await page.evaluate(() => window.__setVis('hidden'));
      if (typeof page.clock?.fastForward === 'function') await page.clock.fastForward(3 * 60 * 1000);
      else await page.waitForTimeout(2100);
      await page.evaluate(() => window.__setVis('visible'));
      await page.waitForSelector('[data-testid=banner-offline]');
      const banner = await page.locator('[data-testid=banner-offline]').innerText();
      console.log(`${tag} 返回 ${banner.replace(/\s+/g, ' ')}`);
      if (!banner.includes('欢迎回来') || !banner.includes('继续经营')) throw new Error(`${tag} 返回提示不对：${banner}`);
      if (!before) {
        if (!banner.includes('回来后已经接着计时') || banner.includes('点「继续经营」后接着计时')) {
          throw new Error(`${tag} 返回提示和实际计时不一致：${banner}`);
        }
        const dwellMs = 4_000;
        const first = await readReturnRemaining(page);
        // fastForward 把已有计时器拨到终点，每个只触发一次。经营循环是 250ms 的 setInterval，
        // 那一次只重建基点，剩余时间不会变。runFor 按间隔逐次触发，回来后才会接着往下走。
        if (typeof page.clock?.runFor === 'function') {
          await page.clock.runFor(dwellMs);
          await page.clock.runFor(32);
        } else await page.waitForTimeout(dwellMs);
        const second = await readReturnRemaining(page);
        console.log(`${tag} 回来剩余 ${first.clock}，未点继续经营、过 ${dwellMs / 1000} 秒后 ${second.clock}`);
        if (hmsToMs(second.clock) >= hmsToMs(first.clock)) {
          throw new Error(`${tag} 回来后未点按钮，剩余时间没有减少：${first.clock} -> ${second.clock}`);
        }
      }
      await shot(page, `${tag}-return`);
    } finally {
      await opened.context.close();
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  await browser.close();
  process.exit(1);
}
await browser.close();
console.log('截图脚本通过');
