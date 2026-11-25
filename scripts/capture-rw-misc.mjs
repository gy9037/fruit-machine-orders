// #149 #188 #190 #210：1280×720 与 1440×900 的几何、焦点和数字字体断言。
// 用法：node scripts/capture-rw-misc.mjs <预览地址> <输出目录>
// 截图只写到参数给出的目录，不进仓库。断言失败时退出码非 0，并把测到的数打到标准输出。
// Playwright 用 PLAYWRIGHT_MODULE；浏览器可用 CHROME_PATH。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-rw-misc.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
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

async function buildSaves() {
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

    const apply = (state, body) => must(domain.apply(state, {
      ...body,
      meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
    }, { config, today }), body.type).state;

    const legacy = (sessionId) => {
      const state = domain.createInitialState({ sessionId, seed: [149, 188, 190, 210], config, createdOn: today });
      state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
      state.inventory.items = {};
      state.counters.item = 0;
      state.flags.tutorialItemId = null;
      state.flags.firstUpgradeCompleted = true;
      state.growth.legacyLifetime = true;
      state.growth.introDismissed = true;
      state.tasks.guide = true;
      state.wallet.cash = state.ledgerOpeningCash = 100_000;
      state.ledger = [];
      return state;
    };

    const pack = (state, id) => {
      const violations = domain.checkInvariants(state, config);
      if (violations.length > 0) throw new Error(`${id}\n${violations.join('\n')}`);
      const env = envelope.buildEnvelope(state, {
        seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
        writer: { writerId: id, writerGeneration: 1 },
      });
      const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
      if (!decoded.ok) throw new Error(`${id} 存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
      return {
        slot: JSON.stringify(env),
        head: JSON.stringify({ slot: 'A', seq: env.seq }),
        ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
        guide: JSON.stringify({ done: true, skipped: true }),
        settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
      };
    };

    const readyToSpin = (state) => {
      let next = state;
      const credit = domain.creditBalance(next, config);
      if (credit === null || credit.whole < 1) next = apply(next, { type: 'InsertCoins', amountMinor: 100 });
      if ((next.machine.bets.apple ?? 0) !== 1) next = apply(next, { type: 'SetBet', symbolId: 'apple', amount: 1 });
      for (const [id, amount] of Object.entries(next.machine.bets)) {
        if (id !== 'apple' && amount > 0) next = apply(next, { type: 'SetBet', symbolId: id, amount: 0 });
      }
      return next;
    };

    const spinUntil = (label, pred) => {
      let state = legacy(`rw-${label}`);
      for (let i = 0; i < 400; i += 1) {
        state = readyToSpin(state);
        state = apply(state, { type: 'StartSpin' });
        const spinId = state.machine.pendingSpin?.spinId;
        if (!spinId) throw new Error(`${label} 没有待结算开奖`);
        state = apply(state, { type: 'CompleteSpin', spinId });
        const last = state.machine.lastSpin;
        if (last && pred(last)) return readyToSpin(state);
      }
      throw new Error(`${label} 400 局里没有需要的开奖`);
    };

    const fruitQty = (spin, id) => spin.fruitGrant?.[id] ?? 0;
    const noWin = (spin) => (spin.base ?? []).every((hit) => hit.rawScore <= 0) && Object.values(spin.fruitGrant ?? {}).every((qty) => qty === 0);
    const apple20 = spinUntil('apple20', (spin) => fruitQty(spin, 'apple') === 20);
    const zero = spinUntil('zero', noWin);

    let visitor = legacy('rw-visit');
    visitor = apply(visitor, { type: 'StartCustomerFlow' });
    for (let i = 0; i < 400 && visitor.customers.activeVisitId === null; i += 1) {
      const wait = Math.max(1000, visitor.customers.nextVisitAtMs - visitor.timers.visitElapsedMs);
      visitor = apply(visitor, { type: 'Tick', online: true, deltaMs: Math.min(wait, 5000) });
    }
    if (visitor.customers.activeVisitId === null) throw new Error('没有迎来街坊');

    const repair = domain.createInitialState({ sessionId: 'rw-repair', seed: [210, 1, 1, 1], config, createdOn: today });
    repair.growth.introDismissed = true;
    repair.wallet.cash = repair.ledgerOpeningCash = 100_000;
    repair.ledger = [];

    const bet = readyToSpin(legacy('rw-bet'));
    if ((bet.machine.bets.apple ?? 0) !== 1) throw new Error('苹果没有押上 1 分');

    return {
      visitor: pack(visitor, 'rw-visit'),
      repair: pack(repair, 'rw-repair'),
      bet: pack(bet, 'rw-bet'),
      apple20: pack(apple20, 'rw-apple20'),
      zero: pack(zero, 'rw-zero'),
    };
  } finally {
    await server.close();
  }
}

async function openPage(browser, save, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=scene]', { timeout: 20000 });
  await page.waitForTimeout(400);
  return { context, page };
}

async function clickHotspot(page, testid) {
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
    const step = Math.max(4, Math.min(box.width, box.height) / 12);
    for (let y = box.top + 2; y < box.bottom - 1; y += step) {
      for (let x = box.left + 2; x < box.right - 1; x += step) {
        if (onHotspot(x, y)) hits.push({ x, y });
      }
    }
    if (hits.length === 0) return null;
    const cx = hits.reduce((sum, hit) => sum + hit.x, 0) / hits.length;
    const cy = hits.reduce((sum, hit) => sum + hit.y, 0) / hits.length;
    hits.sort((a, b) => ((a.x - cx) ** 2 + (a.y - cy) ** 2) - ((b.x - cx) ** 2 + (b.y - cy) ** 2));
    return hits[0];
  }, testid);
  if (!point) throw new Error(`点不到 ${testid}`);
  await page.mouse.click(point.x, point.y);
}

function fontOf(style) {
  return `${style.fontFamily} | ${style.fontSize} ${style.fontWeight}`;
}

const failures = [];
function check(ok, message) {
  console.log(`${ok ? '通过' : '失败'} ${message}`);
  if (!ok) failures.push(message);
}

async function measureDoor(page, tag) {
  await page.waitForSelector('[data-testid=scene-arrival]', { timeout: 10000 });
  await page.waitForSelector('[data-testid=hs-door]', { timeout: 10000 });
  const measured = await page.evaluate(() => {
    const door = document.querySelector('[data-testid=hs-door]');
    const plate = document.querySelector('[data-testid=scene-arrival]');
    if (!(door instanceof HTMLElement) || !(plate instanceof HTMLElement)) return { error: '缺少门或来客提示' };
    const doorBox = door.getBoundingClientRect();
    const plateBox = plate.getBoundingClientRect();
    const counts = {};
    for (const step of [1, 2, 4, 8]) {
      let covered = 0;
      let doorHits = 0;
      for (let y = doorBox.top; y < doorBox.bottom; y += step) {
        for (let x = doorBox.left; x < doorBox.right; x += step) {
          const px = Math.min(window.innerWidth - 1, Math.max(0, x + step / 2));
          const py = Math.min(window.innerHeight - 1, Math.max(0, y + step / 2));
          const el = document.elementFromPoint(px, py);
          if (el?.closest('[data-testid=scene-arrival]')) covered += 1;
          else if (el?.closest('[data-testid=hs-door]')) doorHits += 1;
        }
      }
      counts[step] = { covered, doorHits };
    }
    const gap = (a, b) => {
      const dx = a.right < b.left ? b.left - a.right : b.right < a.left ? a.left - b.right : 0;
      const dy = a.bottom < b.top ? b.top - a.bottom : b.bottom < a.top ? a.top - b.bottom : 0;
      return dx === 0 && dy === 0 ? 0 : Math.hypot(dx, dy);
    };
    return {
      counts,
      door: { x: doorBox.x, y: doorBox.y, w: doorBox.width, h: doorBox.height },
      plate: { x: plateBox.x, y: plateBox.y, w: plateBox.width, h: plateBox.height },
      separation: gap(doorBox, plateBox),
    };
  });
  console.log(`${tag} 门/提示 ${JSON.stringify(measured)}`);
  if (measured.error) {
    check(false, `${tag} ${measured.error}`);
    return;
  }
  check(measured.counts[1].covered === 0, `${tag} 来客提示盖住门热点的 1px 采样 ${measured.counts[1].covered}（目标 0）`);
  const point = await page.evaluate(() => {
    const door = document.querySelector('[data-testid=hs-door]');
    const box = door.getBoundingClientRect();
    for (let y = box.top + 8; y < box.bottom - 8; y += 12) {
      for (let x = box.left + 8; x < box.right - 8; x += 12) {
        if (document.elementFromPoint(x, y)?.closest('[data-testid=hs-door]')) return { x, y };
      }
    }
    return null;
  });
  check(point !== null, `${tag} 门热点仍有可点采样`);
  if (point) await page.mouse.click(point.x, point.y);
  else await page.locator('[data-testid=hs-door]').focus();
  if (point) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
  await page.locator('[data-testid=hs-door]').evaluate((el) => el.focus({ focusVisible: true }));
  const visible = await page.locator('[data-testid=hs-door]').evaluate((el) => el.matches(':focus-visible'));
  check(visible, `${tag} 门可以键盘聚焦`);
  await page.keyboard.press('Enter');
  const opened = await page.locator('[data-testid=door-destination-shop]').count();
  check(opened > 0, `${tag} 门上按 Enter 能出门`);
  if (opened > 0) await page.keyboard.press('Escape');
}

async function measureFocus(page, tag) {
  await clickHotspot(page, 'hs-machine');
  const plus = page.locator('[data-action="bet-inc"][data-arg="apple"]');
  await plus.waitFor({ timeout: 10000 });
  const bet = await plus.evaluate((el) => el.closest('[data-symbol], .m35-bet')?.getAttribute('data-bet') ?? el.parentElement?.className ?? '');
  console.log(`${tag} 苹果押分控件 ${bet}`);
  await plus.evaluate((el) => el.blur());
  await page.evaluate(() => document.body.focus());
  const box = await plus.boundingBox();
  if (!box) {
    check(false, `${tag} 苹果加号没有外框`);
    return;
  }
  const pad = 18;
  const clip = {
    x: Math.max(0, box.x - pad),
    y: Math.max(0, box.y - pad),
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
  const before = await page.screenshot({ clip, type: 'png' });
  await plus.evaluate((el) => el.focus({ focusVisible: true }));
  const focused = await plus.evaluate((el) => el.matches(':focus-visible'));
  const outline = await plus.evaluate((el) => {
    const style = getComputedStyle(el);
    return { outline: style.outline, offset: style.outlineOffset, shadow: style.boxShadow };
  });
  console.log(`${tag} 焦点 ${focused} ${JSON.stringify(outline)}`);
  const after = await page.screenshot({ clip, type: 'png' });
  const delta = await page.evaluate(async ({ beforeB64, afterB64, box, clip }) => {
    const load = (b64) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('截图像素读不出来'));
      img.src = `data:image/png;base64,${b64}`;
    });
    const [a, b] = await Promise.all([load(beforeB64), load(afterB64)]);
    const canvas = document.createElement('canvas');
    canvas.width = a.width;
    canvas.height = a.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(a, 0, 0);
    const A = ctx.getImageData(0, 0, a.width, a.height).data;
    ctx.clearRect(0, 0, a.width, a.height);
    ctx.drawImage(b, 0, 0);
    const B = ctx.getImageData(0, 0, b.width, b.height).data;
    const left = box.x - clip.x;
    const top = box.y - clip.y;
    const right = left + box.width;
    const bottom = top + box.height;
    const sides = { top: 0, right: 0, bottom: 0, left: 0, inside: 0 };
    let changed = 0;
    for (let y = 0; y < a.height; y += 1) {
      for (let x = 0; x < a.width; x += 1) {
        const i = (y * a.width + x) * 4;
        if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) < 40) continue;
        changed += 1;
        const ox = x < left ? left - x : x >= right ? x - right + 1 : 0;
        const oy = y < top ? top - y : y >= bottom ? y - bottom + 1 : 0;
        if (ox === 0 && oy === 0) sides.inside = Math.max(sides.inside, Math.min(x - left, right - x, y - top, bottom - y));
        else if (oy > 0 && ox === 0) sides[y < top ? 'top' : 'bottom'] = Math.max(sides[y < top ? 'top' : 'bottom'], oy);
        else if (ox > 0 && oy === 0) sides[x < left ? 'left' : 'right'] = Math.max(sides[x < left ? 'left' : 'right'], ox);
        else {
          const reach = Math.max(ox, oy);
          if (y < top) sides.top = Math.max(sides.top, reach);
          if (y >= bottom) sides.bottom = Math.max(sides.bottom, reach);
          if (x < left) sides.left = Math.max(sides.left, reach);
          if (x >= right) sides.right = Math.max(sides.right, reach);
        }
      }
    }
    return { changed, sides };
  }, { beforeB64: before.toString('base64'), afterB64: after.toString('base64'), box, clip });
  console.log(`${tag} 聚焦像素差 ${JSON.stringify(delta)}`);
  const sideValues = [delta.sides.top, delta.sides.right, delta.sides.bottom, delta.sides.left];
  const minSide = Math.min(...sideValues);
  check(focused && minSide >= 2, `${tag} 已押苹果加号的聚焦轮廓外扩 ${sideValues.join('/')} px（四边至少 2，改前常为 0～15）`);
  await page.screenshot({ path: join(outDir, `${tag}-bet-focus.png`), type: 'png' });
}

async function measureRepair(page, tag) {
  await clickHotspot(page, 'hs-machine');
  const summary = page.locator('[data-testid=first-repair] summary');
  await summary.waitFor({ timeout: 10000 });
  const text = (await summary.innerText()).replace(/\s+/g, '');
  const sampled = await summary.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const cols = 5;
    const rows = 3;
    const hits = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const x = box.left + (box.width * (col + 0.5)) / cols;
        const y = box.top + (box.height * (row + 0.5)) / rows;
        const node = document.elementFromPoint(x, y);
        const on = node?.closest('summary') === el;
        const blocker = on ? '' : (node?.closest('[data-testid]')?.getAttribute('data-testid') || node?.className || node?.tagName || '');
        hits.push(on);
        if (!on) hits.blocker = blocker;
      }
    }
    return { hit: hits.filter(Boolean).length, total: hits.length, blocker: hits.blocker ?? '', box: { w: box.width, h: box.height } };
  });
  console.log(`${tag} 修理详情 ${text} 可点 ${sampled.hit}/${sampled.total} 挡住的是 ${sampled.blocker} 外框 ${JSON.stringify(sampled.box)}`);
  check(text.includes('修理机器详情'), `${tag} 按钮文案是修理机器详情，实际「${text}」`);
  check(sampled.hit === 15 && sampled.total === 15, `${tag} 修理机器详情可点 ${sampled.hit}/${sampled.total}（目标 15/15）`);
  let reached = false;
  await page.locator('[data-testid=machine-back]').focus();
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement?.closest('[data-testid=first-repair] summary') != null
      || document.activeElement?.getAttribute('aria-label') === '查看运转旧马达、供电配件与试机记录');
    if (reached) break;
  }
  check(reached, `${tag} Tab 能走到修理机器详情`);
  if (reached) {
    await page.keyboard.press('Enter');
    const open = await page.locator('[data-testid=first-repair] details.repair-history').evaluate((el) => el.open === true);
    check(open, `${tag} Enter 能展开修理机器详情`);
  }
  await page.screenshot({ path: join(outDir, `${tag}-repair.png`), type: 'png' });
}

async function measureFonts(page, tag, saveName) {
  await clickHotspot(page, 'hs-machine');
  await page.waitForSelector('[data-testid=mc-stock-apple]', { timeout: 10000 });
  const fonts = await page.evaluate(() => {
    const family = (el) => el ? getComputedStyle(el).fontFamily : '';
    const names = [...document.querySelectorAll('.m35-stock-name')].map((el) => ({
      text: (el.textContent || '').trim(),
      font: family(el),
    }));
    const summary = document.querySelector('[data-testid=mc-result-summary]');
    const gain = document.querySelector('[data-testid=mc-result-gain]');
    const rewardNums = [...document.querySelectorAll('.m35-reward-num')].slice(0, 4).map((el) => ({
      text: (el.textContent || '').trim(),
      font: family(el),
    }));
    const phone = null;
    const qty = [...document.querySelectorAll('.m35-stock-item > b, .inv-card-sub b.num, .m35-reward-num, [data-testid=mc-result-summary], [data-testid=mc-result-gain] b')]
      .map((el) => ({ text: (el.textContent || '').replace(/\s+/g, ' ').trim(), font: family(el) }));
    return {
      names,
      summary: summary ? { text: (summary.textContent || '').replace(/\s+/g, ' ').trim(), font: family(summary) } : null,
      gain: gain ? { text: (gain.textContent || '').replace(/\s+/g, ' ').trim(), font: family(gain) } : null,
      rewardNums,
      qty,
      phone,
    };
  });
  console.log(`${tag} ${saveName} 字体 ${JSON.stringify(fonts)}`);
  const nameFont = fonts.names[0]?.font ?? '';
  const nameOk = fonts.names.length === 4 && fonts.names.every((item) => item.font === nameFont && nameFont !== '');
  check(nameOk, `${tag} ${saveName} 四个果名仍用同一字体：${fonts.names.map((item) => item.text).join('、')} / ${nameFont}`);
  const counts = await page.locator('.mc-count-num').evaluateAll((nodes) => nodes.map((el) => ({
    text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
    font: getComputedStyle(el).fontFamily,
  })));
  console.log(`${tag} ${saveName} 数量字体 ${JSON.stringify(counts)}`);
  const interesting = counts.filter((item) => /\d/.test(item.text));
  check(interesting.length > 0, `${tag} ${saveName} 读到数量 ${interesting.map((item) => item.text).join('、') || '（没有）'}`);
  for (const sample of interesting) {
    const mono = sample.font.includes('ui-monospace') && !sample.font.includes('Songti');
    check(mono, `${tag} ${saveName}「${sample.text}」字体 ${sample.font}（应与存货数字一样用等宽，不再是宋体）`);
  }
  await page.screenshot({ path: join(outDir, `${tag}-${saveName}.png`), type: 'png' });
}

const saves = await buildSaves();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const arrival = await openPage(browser, saves.visitor, viewport);
    try {
      await arrival.page.screenshot({ path: join(outDir, `${tag}-arrival.png`), type: 'png' });
      await measureDoor(arrival.page, tag);
      await arrival.page.screenshot({ path: join(outDir, `${tag}-arrival-after.png`), type: 'png' });
    } finally {
      await arrival.context.close();
    }
    const focus = await openPage(browser, saves.bet, viewport);
    try {
      await measureFocus(focus.page, tag);
    } finally {
      await focus.context.close();
    }
    const repair = await openPage(browser, saves.repair, viewport);
    try {
      await measureRepair(repair.page, tag);
    } finally {
      await repair.context.close();
    }
    for (const name of ['apple20', 'zero']) {
      const opened = await openPage(browser, saves[name], viewport);
      try {
        await measureFonts(opened.page, tag, name);
      } finally {
        await opened.context.close();
      }
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\n未通过 ${failures.length} 条`);
  for (const line of failures) console.error(`- ${line}`);
  process.exit(1);
}
console.log('全部断言通过');
