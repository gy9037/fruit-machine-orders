// #269：拍任务页上的阶段日任务。1280×720 和 1440×900。
// 截完对同一帧再查一次：预期文字还在，中心落在自己身上。
// 用法：node scripts/capture-growth-269.mjs <预览地址> <输出目录>
// 公开资源即可。私有资源那遍不在这里跑。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-growth-269.mjs <预览地址> <输出目录>');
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

function pack(envelope, state, id) {
  const env = envelope.buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: id, writerGeneration: 1 },
  });
  return {
    slot: JSON.stringify(env),
    head: JSON.stringify({ slot: 'A', seq: env.seq }),
    ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
    guide: JSON.stringify({ done: true, skipped: true }),
    settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: false }),
  };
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
    const price = config.fruits.find((fruit) => fruit.id === 'apple').priceMinor;
    const apples = (coins) => (coins * config.currency.moneyScale) / price;

    const base = () => {
      const state = domain.createInitialState({ sessionId: 'growth-269', seed: [269, 9, 1, 4], config, createdOn: today });
      state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
      state.flags.firstUpgradeCompleted = true;
      state.flags.tutorialItemId = null;
      state.inventory.items = {};
      state.counters.item = 0;
      state.growth.introDismissed = true;
      state.growth.legacyLifetime = false;
      state.tasks.guide = false;
      state.tasks.dailies.legacyOpen = false;
      state.wallet.cash = state.ledgerOpeningCash = 0;
      state.ledger = [];
      for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
      return state;
    };
    const open = (state) => must(domain.apply(state, {
      type: 'Noop', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
    }, { config, today }), '分配').state;
    const fact = (eventId) => ({ eventId, seq: 1, businessMs: 0 });

    const r1 = base();
    r1.inventory.fruits.apple = apples(8);
    const r1Open = open(r1);

    const r2 = base();
    r2.growth.r1Spin = fact('spin');
    r2.growth.r1Sale = fact('sale');
    r2.growth.anchorSeq = 1;
    r2.growth.stageR1 = fact('R1');
    r2.inventory.fruits.apple = apples(12);
    r2.wallet.cash = r2.ledgerOpeningCash = 5_000;
    const candidate = config.customers.candidates[0];
    r2.customers.byId.cu_000001 = {
      id: 'cu_000001', candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: false, discoveredByVisitId: null },
      joined: null, fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
    };
    r2.counters.customer = 1;
    const r2Open = open(r2);

    let ready = base();
    ready.inventory.fruits.apple = apples(2);
    ready = open(ready);
    ready = must(domain.apply(ready, {
      type: 'SellFruit', fruitId: 'apple', qty: apples(2),
      meta: { sessionId: ready.sessionId, seq: ready.lastCommandSeq + 1 },
    }, { config, today }), '卖果').state;

    let gap = base();
    gap.inventory.fruits.apple = apples(4);
    gap = open(gap);
    gap = must(domain.apply(gap, {
      type: 'SellFruit', fruitId: 'apple', qty: apples(1),
      meta: { sessionId: gap.sessionId, seq: gap.lastCommandSeq + 1 },
    }, { config, today }), '卖一半').state;
    gap.inventory.fruits.apple = 0;
    gap.growth.equippedFruit = {};
    gap.growth.excludedFruit = {};

    const empty = open(base());

    const legacy = base();
    legacy.growth.legacyLifetime = true;
    legacy.tasks.dailies.legacyOpen = false;
    legacy.tasks.lifetime.spins = 500;
    legacy.tasks.legacyDailyPending = [{ day: '2026-11-13', taskId: 'daily-spins-10', rewardCoins: 2 }];
    legacy.tasks.daily.day = today;

    const saves = { r1: r1Open, r2: r2Open, ready, gap, empty, legacy };
    const packed = {};
    for (const [name, state] of Object.entries(saves)) {
      const violations = domain.checkInvariants(state, config);
      if (violations.length > 0) throw new Error(`${name}\n${violations.join('\n')}`);
      const decoded = envelope.decodeEnvelope(JSON.stringify(envelope.buildEnvelope(state, {
        seq: Math.max(1, state.seq), savedAt: 1, gameVersion: '0.0.0',
        writer: { writerId: `growth-269-${name}`, writerGeneration: 1 },
      })), { config });
      if (!decoded.ok) throw new Error(`${name} 存档无法读回：${decoded.failure} ${decoded.detail}`);
      packed[name] = pack(envelope, state, `growth-269-${name}`);
    }
    return packed;
  } finally {
    await server.close();
  }
}

const SHOTS = [
  ['r1', 'daily', '新档 R1 的日任务。目标是这个阶段的数量，奖励 1 币。'],
  ['r2', 'daily', 'R1 已经达成、R2 还没有，所以用 R2 的任务池。'],
  ['ready', 'daily', '一张卡已经做完，领取按钮可以按，还没发钱。'],
  ['gap', 'daily', '果后来卖掉了。进度还在，旁边写着可售水果不够。'],
  ['empty', 'daily', '今天没有做得到的卡，写着今天暂无合适任务。'],
  ['legacy', 'lifetime', '旧档的旧版任务，长期目标和日切后还能领的旧奖励。'],
];

const EXPECTED = {
  r1: ['卖出水果', '0 / 2 币', '不做也不影响长期目标'],
  r2: ['0 / 4 币', '不做也不影响长期目标'],
  ready: ['可领取', '1 币'],
  gap: ['可卖的水果不够', '去库存'],
  empty: ['今天暂无合适任务', '长期目标'],
  legacy: ['旧版任务', '累计抽奖 500', '抽奖 10次'],
};

async function openTasks(browser, save, viewport, tab) {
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
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
  await page.locator('[data-testid=quick-order-overlay]').click();
  await page.waitForSelector('[data-testid=task-list]', { timeout: 10000 });
  await page.locator(`#task-tab-${tab}`).click();
  await page.waitForSelector(`[data-testid=task-list]`, { timeout: 5000 });
  return { context, page };
}

async function audit(page, name) {
  return page.evaluate((expected) => {
    const problems = [];
    const root = document.querySelector('[data-testid=quick-orders-dialog]');
    if (!(root instanceof HTMLElement)) {
      problems.push('没有任务弹层');
      return { problems, text: '' };
    }
    const box = root.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) problems.push('任务弹层没有外框');
    if (box.x < -1 || box.y < -1 || box.right > window.innerWidth + 1 || box.bottom > window.innerHeight + 1) {
      problems.push(`任务弹层超出视口 (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)})`);
    }
    if (root.scrollWidth > root.clientWidth + 2) problems.push('任务弹层横向溢出');
    const text = root.innerText || '';
    for (const phrase of expected) if (!text.includes(phrase)) problems.push(`缺少「${phrase}」`);
    if (/\b(sell_any|fulfil|revisit|repeat_sale|equipped_sale|clear_surplus|independent_spin|dy:|legacy-daily:)\b/.test(text)) {
      problems.push('任务页露出了内部名字');
    }
    const list = document.querySelector('[data-testid=task-list]');
    if (list instanceof HTMLElement) {
      const sample = list.querySelector('h3') ?? list;
      const rect = sample.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(rect.height / 2, 12));
      if (!(hit instanceof Element) || (hit !== sample && !sample.contains(hit) && !list.contains(hit))) {
        problems.push('任务标题的中心没有落在任务列表上');
      }
    }
    const parse = (value) => {
      const matched = String(value).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/);
      if (!matched) return null;
      return [Number(matched[1]), Number(matched[2]), Number(matched[3]), matched[4] === undefined ? 1 : Number(matched[4])];
    };
    const composite = (front, back) => {
      const alpha = front[3];
      return [front[0] * alpha + back[0] * (1 - alpha), front[1] * alpha + back[1] * (1 - alpha), front[2] * alpha + back[2] * (1 - alpha), 1];
    };
    const opaque = (el) => {
      const layers = [];
      let node = el;
      while (node) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color && color[3] > 0.001) layers.push(color);
        if (color && color[3] >= 0.99) break;
        node = node.parentElement;
      }
      let acc = [6, 11, 13, 1];
      for (let i = layers.length - 1; i >= 0; i -= 1) acc = composite(layers[i], acc);
      return acc;
    };
    const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = (rgb) => 0.2126 * channel(rgb[0] / 255) + 0.7152 * channel(rgb[1] / 255) + 0.0722 * channel(rgb[2] / 255);
    const ratio = (fg, bg) => (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    for (const button of root.querySelectorAll('button')) {
      const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label || button.disabled) continue;
      const fg0 = parse(getComputedStyle(button).color);
      if (!fg0) continue;
      const bg = opaque(button);
      const fg = fg0[3] >= 0.99 ? fg0 : composite(fg0, bg);
      const value = ratio(fg, bg);
      if (value < 4.5) problems.push(`按钮「${label}」对比度 ${value.toFixed(2)} < 4.5`);
    }
    return { problems, text };
  }, EXPECTED[name]);
}

const saves = await buildSaves();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});
mkdirSync(outDir, { recursive: true });
const notes = [];
const failures = [];
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    for (const [name, tab, note] of SHOTS) {
      const opened = await openTasks(browser, saves[name], viewport, tab);
      try {
        const first = await audit(opened.page, name);
        if (first.problems.length > 0) throw new Error(first.problems.join('；'));
        const file = join(outDir, `${tag}-${name}.png`);
        await opened.page.screenshot({ path: file, type: 'png' });
        const second = await audit(opened.page, name);
        if (second.problems.length > 0) throw new Error(`截图后复查：${second.problems.join('；')}`);
        notes.push(`${tag}-${name}.png：${note}`);
        console.log(`${tag}-${name}.png 通过：同一帧复查仍有预期文字，标题落在任务列表上`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${tag}-${name}.png：${message}`);
        failures.push(`${tag}-${name}.png：${message}`);
      } finally {
        await opened.context.close();
      }
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(outDir, 'shots.txt'), `${notes.join('\n')}\n`);
console.log(notes.join('\n'));
if (failures.length > 0) {
  console.error(`截图检查未通过，共 ${failures.length} 项`);
  process.exit(1);
}
