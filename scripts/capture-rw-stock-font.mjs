// #190（PR #303 返工）：手机「当前库存」纸板果名与数量数字用 A 稿马善政毛笔字的实机断言。
// 状态与 A 稿相同：苹果 20 个，橘子、木瓜、西瓜 0 个；另跑一份有活动预留的存档，核对「其中预留 N 个」的 N。
// 两种状态都按逐字文字区域核对果名横排、与行内其他字不重叠、不溢出果名栏、行内文字不越出本行（私图验收：有预留时桌面果名栏只剩 6–8px）。
// 另报订单便笺中心点命中谁（私图验收：1280×720 下中心点被库存入口拦截）。桌面 1280×720、1440×900 直接看库存板；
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
    const rngMod = await server.ssrLoadModule('/src/domain/rng.ts');
    const base = (sessionId) => {
      const state = domain.createInitialState({ sessionId, seed: [190, 3, 0, 3], config, createdOn: localDate() });
      state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
      state.inventory.items = {};
      state.counters.item = 0;
      state.flags.tutorialItemId = null;
      state.flags.firstUpgradeCompleted = true;
      state.growth.legacyLifetime = true;
      state.growth.introDismissed = true;
      state.tasks.guide = true;
      for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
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

    // 与 A 稿同状态：苹果 20 个，其余 0 个。
    const plain = base('rw-stock-font');
    plain.inventory.fruits.apple = 20;

    // 有活动预留（Codex 审查）：熟客发起老客带新、三人都应邀，苹果 20 个其中预留若干个。
    const reserve = base('rw-stock-reserve');
    reserve.inventory.fruits.apple = 20;
    reserve.wallet.cash = reserve.ledgerOpeningCash = 100_000;
    reserve.ledger = [];
    const candidate = config.customers.candidates[0];
    reserve.customers.byId.cu_000001 = {
      id: 'cu_000001', candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: 'vs_000001' },
      joined: { visitId: 'vs_000001', seq: 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    reserve.customers.visits.vs_000001 = {
      id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
      interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true }, endReason: 'converted',
    };
    reserve.counters.customer = Math.max(reserve.counters.customer, 1);
    reserve.counters.visit = Math.max(reserve.counters.visit, 1);
    const named = domain.ensureNamedMember(reserve, 'cu_000001');
    named.community.members.cu_000001.paidPurchases = 1;
    named.community.inviteRng = (() => {
      for (let seed = 1; seed < 8000; seed++) {
        let rng = rngMod.createRng([seed, 2, 3, 4]);
        let ok = true;
        for (let i = 0; i < 3; i += 1) {
          const draw = rngMod.nextInt(rng, 10_000);
          if (draw.value >= domain.CAMPAIGN_PILOT.joinChanceBp) { ok = false; break; }
          rng = draw.rng;
        }
        if (ok) return rngMod.createRng([seed, 2, 3, 4]);
      }
      throw new Error('找不到三人都应邀的随机序列');
    })();
    const published = domain.apply(named, {
      type: 'PublishCampaign', referrerId: 'cu_000001',
      meta: { sessionId: named.sessionId, seq: named.lastCommandSeq + 1 },
    }, { config });
    if (!published.ok) throw new Error(`PublishCampaign ${published.reason} ${published.detail ?? ''}`);
    const reservedApples = domain.reservedFruit(published.state, 'apple');
    if (reservedApples <= 0) throw new Error('预留苹果为 0');

    return {
      plain: pack(plain, 'rw-stock-font'),
      reserve: pack(published.state, 'rw-stock-reserve'),
      reservedApples,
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
    // 没命中的采样点实际落在谁身上（私图验收：375/390 普通库存西瓜数字仅 3/9，公开素材复现不出，靠这里定位）。
    const misses = (el, li) => {
      const r = el.getBoundingClientRect();
      const out = [];
      for (const fx of [0.25, 0.5, 0.75]) {
        for (const fy of [0.25, 0.5, 0.75]) {
          const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (hit !== null && li.contains(hit)) continue;
          const name = hit === null ? 'null' : `${hit.tagName.toLowerCase()}${hit.dataset?.testid ? `#${hit.dataset.testid}` : ''}${typeof hit.className === 'string' && hit.className.trim() ? `.${hit.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
          out.push(`(${fx},${fy})→${name}`);
        }
      }
      return out;
    };
    // 文字实际占的区域（逐字），而不是元素盒：盒子可以被挤到几像素宽，字却溢出去压住别的字。
    const textRects = (root) => {
      const out = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? '';
        for (let i = 0; i < text.length; i += 1) {
          if (/\s/.test(text[i])) continue;
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) out.push({ ch: text[i], l: r.left, t: r.top, r: r.right, b: r.bottom });
        }
      }
      return out;
    };
    const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const layout = (li, name) => {
      if (!name) return null;
      const glyphs = textRects(name);
      const box = name.getBoundingClientRect();
      const others = [...li.children].filter((el) => el !== name).flatMap((el) => textRects(el));
      const tops = glyphs.map((g) => g.t);
      let worst = 0;
      let against = '';
      for (const g of glyphs) for (const o of others) {
        const a = overlap(g, o);
        if (a > worst) { worst = a; against = `${g.ch}×${o.ch}`; }
      }
      return {
        chars: glyphs.length,
        textWidth: glyphs.length ? Math.max(...glyphs.map((g) => g.r)) - Math.min(...glyphs.map((g) => g.l)) : 0,
        topSpread: tops.length ? Math.max(...tops) - Math.min(...tops) : 0,
        leftToRight: glyphs.every((g, i) => i === 0 || g.l >= glyphs[i - 1].r - 0.5),
        spill: glyphs.length ? Math.max(0, Math.max(...glyphs.map((g) => g.r)) - box.right, box.left - Math.min(...glyphs.map((g) => g.l))) : 0,
        overlapArea: worst,
        overlapWith: against,
        // 行内任一字越出本行格子的最大距离（越出就会压到上下行）。
        rowSpill: (() => {
          const row = li.getBoundingClientRect();
          const all = [...glyphs, ...others];
          return all.length ? Math.max(0, ...all.map((g) => Math.max(row.top - g.t, g.b - row.bottom, row.left - g.l, g.r - row.right))) : 0;
        })(),
      };
    };
    const rows = panel === null ? [] : [...panel.querySelectorAll('.phone-stock-list li')].map((li) => {
      const name = li.querySelector(':scope > b');
      const num = li.querySelector('.num');
      const nameStyle = name ? getComputedStyle(name) : null;
      const numStyle = num ? getComputedStyle(num) : null;
      return {
        nameLayout: layout(li, name),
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
        nameMiss: name ? misses(name, li) : [],
        numMiss: num ? misses(num, li) : [],
        // 行内全部数字（库存数、预留数），各自的字体、可见比例和命中。
        nums: [...li.querySelectorAll('.num')].map((el) => ({
          text: el.textContent?.trim() ?? '',
          font: getComputedStyle(el).fontFamily,
          size: getComputedStyle(el).fontSize,
          visible: visibleArea(el),
          hits: hits(el, li),
          miss: misses(el, li),
        })),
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
    check(row.nameHits === 9 && row.numHits === 9, `${tag}「${row.text}」命中 果名 ${row.nameHits}/9，数量 ${row.numHits}/9${[...row.nameMiss, ...row.numMiss].length ? `；未命中点 ${[...row.nameMiss, ...row.numMiss].join(' ')}` : ''}`);
  }
}

/**
 * 每行果名横排、不与行内其他文字重叠、不溢出自己的栏（#190 私图验收：有预留时果名栏只剩 6–8px，两字纵排）。
 * 量的是逐字的文字区域：横排 = 各字顶边差 < 2px 且从左到右；重叠 = 果名任一字与行内其他任一字相交面积 > 0.5px²。
 */
function assertLayout(tag, stock) {
  for (const row of stock.rows) {
    const l = row.nameLayout;
    const label = `${tag}「${row.text}」果名`;
    if (l === null) { check(false, `${label} 缺少果名元素`); continue; }
    check(l.chars === [...row.name].length && l.topSpread < 2 && l.leftToRight,
      `${label} 横排：${l.chars} 字，顶边差 ${l.topSpread.toFixed(1)}px，${l.leftToRight ? '从左到右' : '顺序错乱'}，文字宽 ${l.textWidth.toFixed(1)}px`);
    check(l.overlapArea <= 0.5, `${label} 与行内其他文字重叠 ${l.overlapArea.toFixed(1)}px²${l.overlapWith ? `（${l.overlapWith}）` : ''}`);
    check(l.spill <= 0.5, `${label} 溢出自身栏 ${l.spill.toFixed(1)}px`);
    check(l.rowSpill <= 0.5, `${tag}「${row.text}」行内文字越出本行 ${l.rowSpill.toFixed(1)}px`);
  }
}

/** 有预留时：苹果行的库存数与预留数都用马善政、完整可见、可点。 */
function assertReserve(tag, stock, reservedApples) {
  const apple = stock.rows[0];
  check(apple !== undefined && apple.text.includes(`其中预留 ${reservedApples} 个`), `${tag} 预留 苹果行「${apple?.text ?? ''}」应含「其中预留 ${reservedApples} 个」`);
  const texts = (apple?.nums ?? []).map((n) => n.text);
  check(JSON.stringify(texts) === JSON.stringify(['20', String(reservedApples)]), `${tag} 预留 苹果行数字 ${JSON.stringify(texts)}（应为库存 20、预留 ${reservedApples}）`);
  for (const n of apple?.nums ?? []) {
    check(n.font.startsWith('"Ma Shan Zheng"'), `${tag} 预留 数字「${n.text}」字体 ${n.font} ${n.size}`);
    check(n.visible > 0.99 && n.hits === 9, `${tag} 预留 数字「${n.text}」可见 ${(n.visible * 100).toFixed(1)}%，命中 ${n.hits}/9${n.miss.length ? `；未命中点 ${n.miss.join(' ')}` : ''}`);
  }
}

const saves = await buildSave();
const CASES = [
  { key: 'plain', save: saves.plain },
  { key: 'reserve', save: saves.reserve },
];
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });
const origin = new URL(preview).origin;
try {
  for (const { key, save } of CASES) for (const viewport of WINDOWS) {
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
      // 私图验收：1280×720 下便笺中心点被库存入口拦截。先如实报中心点命中谁，再点击进入。
      const noteHit = await page.evaluate(() => {
        const note = document.querySelector('[data-testid=scene-order-note]');
        const r = note.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const who = hit ? `${hit.tagName.toLowerCase()}${hit.dataset?.testid ? `[data-testid=${hit.dataset.testid}]` : ''}${hit.className && typeof hit.className === 'string' ? `.${hit.className.trim().split(/\s+/).join('.')}` : ''}` : 'null';
        return { ok: hit !== null && note.contains(hit), who };
      });
      check(noteHit.ok, `${tag} 订单便笺中心点命中便笺自身（实际 ${noteHit.who}）`);
      // 实际点击行为：在便笺框中心按真实鼠标点一下，记录点到的元素和打开的页面（私图复跑时可直接回传）。
      const noteBox = await page.locator('[data-testid=scene-order-note]').boundingBox();
      await page.evaluate(() => {
        window.__lastClick = null;
        document.addEventListener('click', (e) => {
          const t = e.target;
          const b = t.closest?.('button,[data-action]');
          window.__lastClick = `${t.tagName.toLowerCase()}${t.dataset?.testid ? `#${t.dataset.testid}` : ''}${typeof t.className === 'string' && t.className.trim() ? `.${t.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}${b ? ` → ${b.dataset.testid ?? b.dataset.action ?? b.tagName.toLowerCase()}` : ''}`;
        }, { capture: true, once: true });
      });
      await page.mouse.click(noteBox.x + noteBox.width / 2, noteBox.y + noteBox.height / 2);
      const opened = await page.waitForSelector('[data-testid=phone-page] [data-testid=phone-stock]', { timeout: 5000 }).then(() => true, () => false);
      const noteClick = await page.evaluate(() => ({
        target: window.__lastClick,
        page: document.querySelector('[data-testid=phone-page]') ? '手机页（phone-page）' : (document.querySelector('[data-testid=scene]') ? '仍在店铺' : document.querySelector('[data-testid$=-page], .page')?.className ?? '未知'),
      }));
      check(opened, `${tag} 点便笺框中心 (${(noteBox.x + noteBox.width / 2).toFixed(1)},${(noteBox.y + noteBox.height / 2).toFixed(1)}) 实际点到 ${noteClick.target}，打开 ${noteClick.page}`);
      if (!opened) {
        // 中心被别的热点拦截时，改用键盘进入，继续检查库存（与私图验收的做法一致）。
        await page.goto(preview, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid=scene-order-note]', { timeout: 20000 });
        await page.locator('[data-testid=scene-order-note]').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('[data-testid=phone-page] [data-testid=phone-stock]', { timeout: 10000 });
      }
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
      // 实际点击行为：在最后一行（西瓜）库存数字中心按真实鼠标点一下，记录点到的元素；库存行本身没有动作，点完应仍在手机页、展开状态不变。
      {
        const lastNum = page.locator('[data-testid=phone-page] .phone-stock-list li:last-child .num').first();
        const nb = await lastNum.boundingBox();
        if (nb) {
          const before = await page.evaluate(() => document.querySelector('[data-testid=phone-page] [data-action=phone-stock]')?.getAttribute('aria-expanded') ?? null);
          await page.evaluate(() => {
            window.__lastClick = null;
            document.addEventListener('click', (e) => {
              const t = e.target;
              const li = t.closest?.('li');
              window.__lastClick = `${t.tagName.toLowerCase()}${t.dataset?.testid ? `#${t.dataset.testid}` : ''}${typeof t.className === 'string' && t.className.trim() ? `.${t.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}${li?.dataset.testid ? ` ⊂ ${li.dataset.testid}` : ''}`;
            }, { capture: true, once: true });
          });
          await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2);
          await page.waitForTimeout(150);
          const after = await page.evaluate(() => ({
            target: window.__lastClick,
            phone: document.querySelector('[data-testid=phone-page] [data-testid=phone-stock]') !== null,
            expanded: document.querySelector('[data-testid=phone-page] [data-action=phone-stock]')?.getAttribute('aria-expanded') ?? null,
          }));
          const lastText = stock.rows[stock.rows.length - 1]?.text ?? '';
          check(after.phone && after.expanded === before && (after.target ?? '').includes('.num'),
            `${tag}「${lastText}」点数字中心 (${(nb.x + nb.width / 2).toFixed(1)},${(nb.y + nb.height / 2).toFixed(1)}) 实际点到 ${after.target}；仍在手机页 ${after.phone}，展开 ${before}→${after.expanded}`);
        }
      }
      if (key === 'plain') assertRows(tag, stock);
      else assertReserve(tag, stock, saves.reservedApples);
      assertLayout(tag, stock);
      const external = fontRequests.filter((url) => new URL(url).origin !== origin);
      check(fontRequests.length > 0 && external.length === 0, `${tag} 字体请求 ${JSON.stringify(fontRequests)}（只能来自 ${origin}）`);
      await page.screenshot({ path: join(outDir, `${tag}-${key}-phone-stock.png`), type: 'png' });
      if (stock.panel) {
        const p = stock.panel;
        await page.screenshot({
          path: join(outDir, `${tag}-${key}-phone-stock-crop.png`), type: 'png',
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
