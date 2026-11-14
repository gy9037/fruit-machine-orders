// #209：拍开张摘要、收起、1/2、R1 达成、任务页切换追踪、旧档的旧版任务。
// 每张图检查外框、不溢出、按钮对比度不低于 4.5、摘要不压场景热区；有一项不过就非 0 退出。
// 不新增依赖。Playwright 用 PLAYWRIGHT_MODULE 指向的路径，否则 import 'playwright'。
//
// 用法：node scripts/capture-growth-209.mjs <预览地址> <输出目录>
//       node scripts/capture-growth-209.mjs --probe overlap|clear
// 热区按可点形状取样：藏起面板后，在外框里每 8 像素调用 elementFromPoint。
//
// 五个状态都用领域命令先做成合法存档，再打开页面：
// 1. 新档走完教学并点过开始经营，摘要展开“开张试卖 · 接下来可以做这些”。
// 2. 教学后再自己开一局，进度 1/2。
// 3. 再追踪一个目标，R1 永久达成。
// 4. 打开任务页，看到 R1–R4，并切换追踪。
// 5. 旧档迁移后的“旧版任务”仍按原表继续。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const probeMode = args[0] === '--probe' ? args[1] : null;
const [preview, outArg] = probeMode ? [] : args;
if (probeMode !== null && probeMode !== 'overlap' && probeMode !== 'clear') {
  console.error('用法: node scripts/capture-growth-209.mjs --probe overlap|clear');
  process.exit(2);
}
if (probeMode === null && (!preview || !outArg)) {
  console.error('用法: node scripts/capture-growth-209.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = probeMode ? '' : resolve(outArg);
const SEED = [209, 1, 2, 3];
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];

async function loadPlaywright() {
  const spec = process.env.PLAYWRIGHT_MODULE;
  if (!spec) return import('playwright');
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
  const reason = result?.reason ?? result?.failure ?? 'unknown';
  const detail = result?.detail ?? '';
  throw new Error(`${label} 失败：${reason} ${detail}`);
}

function pack(envelope, state, config, id) {
  const env = envelope.buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: id, writerGeneration: 1 },
  });
  const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
  return {
    slot: JSON.stringify(env),
    head: JSON.stringify({ slot: 'A', seq: env.seq }),
    ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
    guide: JSON.stringify({ done: true, skipped: true }),
    decoded,
  };
}

async function buildSaves() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  try {
    const domain = await server.ssrLoadModule('/src/domain/index.ts');
    const storeMod = await server.ssrLoadModule('/src/app/store.ts');
    const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
    const dates = await server.ssrLoadModule('/src/app/local-date.ts');
    const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
    const validated = domain.validateConfig(raw);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    const config = validated.config;
    const createdOn = dates.localDate();
    const play = (initial, id) => {
      const store = storeMod.createStore({ initial, config, assertInvariants: true, today: () => createdOn });
      const dispatch = (body) => {
        const meta = store.nextMeta();
        if (meta === null) throw new Error(`${body.type} 无法分配序号`);
        return must(store.dispatch({ ...body, meta }), body.type);
      };
      return { store, dispatch, id };
    };
    const fresh = () => domain.createInitialState({ sessionId: 'growth-209', seed: SEED, config, createdOn });
    const finish = (run) => {
      const repair = domain.firstRepairView(run.store.getState()).parts.find((part) => part.role === 'drive').repair;
      run.dispatch(repair);
      run.dispatch({ type: 'BuyFirstRepairBox' });
      while (run.store.getState().boxes !== null) run.dispatch({ type: 'Tick', online: true, deltaMs: 1000 });
      const power = domain.firstRepairView(run.store.getState()).parts.find((part) => part.role === 'power').repair;
      run.dispatch(power);
      run.dispatch({ type: 'InsertCoins', amountMinor: 100 });
      run.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
      run.dispatch({ type: 'StartSpin' });
      run.dispatch({ type: 'CompleteSpin', spinId: run.store.getState().machine.pendingSpin.spinId });
      run.dispatch({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
      run.dispatch({ type: 'CompleteGuide' });
    };
    const spin = (run) => {
      const state = run.store.getState();
      const balance = domain.creditBalance(state, config);
      const units = Object.values(state.machine.bets).reduce((sum, value) => sum + value, 0);
      const need = domain.coinsNeeded(balance.value, balance.rate, Math.max(1, units));
      if (need > 0) run.dispatch({ type: 'InsertCoins', amountMinor: need });
      if ((state.machine.bets.apple ?? 0) !== 1) run.dispatch({ type: 'SetBet', symbolId: 'apple', amount: 1 });
      run.dispatch({ type: 'StartSpin' });
      run.dispatch({ type: 'CompleteSpin', spinId: run.store.getState().machine.pendingSpin.spinId });
    };
    const introRun = play(fresh(), 'growth-209-intro');
    finish(introRun);
    const halfRun = play(structuredClone(introRun.store.getState()), 'growth-209-half');
    spin(halfRun);
    const doneRun = play(structuredClone(halfRun.store.getState()), 'growth-209-done');
    doneRun.dispatch({ type: 'TrackGrowthStage', stage: 'R3' });
    doneRun.dispatch({ type: 'TrackGrowthStage', stage: 'R1' });
    const legacy = fresh();
    legacy.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    legacy.inventory.items = {};
    legacy.counters.item = 0;
    legacy.flags.tutorialItemId = null;
    legacy.flags.firstUpgradeCompleted = true;
    legacy.tasks.guide = true;
    legacy.growth.legacyLifetime = true;
    legacy.growth.introDismissed = true;
    legacy.growth.anchorSeq = legacy.seq;
    const saves = {
      intro: pack(envelope, introRun.store.getState(), config, 'growth-209-intro'),
      half: pack(envelope, halfRun.store.getState(), config, 'growth-209-half'),
      done: pack(envelope, doneRun.store.getState(), config, 'growth-209-done'),
      legacy: pack(envelope, legacy, config, 'growth-209-legacy'),
    };
    for (const [name, save] of Object.entries(saves)) {
      if (!save.decoded.ok) throw new Error(`${name} 存档无法读回：${save.decoded.failure} ${save.decoded.detail}`);
      save.state = null;
      delete save.decoded;
    }
    const violations = domain.checkInvariants(doneRun.store.getState(), config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    if (doneRun.store.getState().growth.stageR1 === null) throw new Error('截图存档没有达成 R1');
    return saves;
  } finally {
    await server.close();
  }
}

async function shot(page, file) {
  await page.screenshot({ path: file, type: 'png' });
}

async function audit(page) {
  return page.evaluate(() => {
    const problems = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const parse = (value) => {
      const m = String(value).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };
    const composite = (front, back) => {
      const a = front[3];
      return [front[0] * a + back[0] * (1 - a), front[1] * a + back[1] * (1 - a), front[2] * a + back[2] * (1 - a), 1];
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
    const boxOf = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
    const inside = (box, name) => {
      if (box.w < 1 || box.h < 1) {
        problems.push(`${name} 没有外框`);
        return;
      }
      if (box.x < -1 || box.y < -1 || box.x + box.w > vw + 1 || box.y + box.h > vh + 1) {
        problems.push(`${name} 外框超出视口 (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.w)}×${Math.round(box.h)}，视口 ${vw}×${vh})`);
      }
    };
    const overflow = (el, name) => {
      if (!el) return;
      if (el.scrollHeight > el.clientHeight + 1) problems.push(`${name} 溢出 scrollHeight ${el.scrollHeight} > clientHeight ${el.clientHeight}`);
      if (el.scrollWidth > el.clientWidth + 1) problems.push(`${name} 横向溢出 scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
    };
    const hits = (a, b) => {
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      return w > 1 && h > 1;
    };
    const summary = document.querySelector('[data-testid=growth-summary]');
    const chip = document.querySelector('[data-testid=growth-chip]');
    const dialog = document.querySelector('[data-testid=quick-orders-dialog]');
    const panel = document.querySelector('.task-panel-body');
    const board = document.querySelector('[data-testid=growth-board]');
    if (summary) {
      const box = boxOf(summary.getBoundingClientRect());
      inside(box, '摘要面板');
      overflow(summary, '摘要面板');
      const dismiss = summary.querySelector('[data-testid=growth-intro-dismiss]');
      if (!dismiss) problems.push('摘要面板没有收起');
      else {
        const d = dismiss.getBoundingClientRect();
        const s = summary.getBoundingClientRect();
        if (d.top < s.top - 1 || d.left < s.left - 1 || d.bottom > s.bottom + 1 || d.right > s.right + 1) problems.push('收起不在摘要面板可见范围内');
        inside(boxOf(d), '收起');
      }
    } else if (!chip) problems.push('没有摘要面板，也没有收起后的提示');
    if (chip) inside(boxOf(chip.getBoundingClientRect()), '收起提示');
    if (dialog) {
      inside(boxOf(dialog.getBoundingClientRect()), '成长页');
      overflow(panel, '成长页');
      if (board) overflow(board, '成长页内容');
      const best = board?.querySelector('[data-testid=growth-best]');
      if (best) {
        const bestBox = boxOf(best.getBoundingClientRect());
        for (const button of board.querySelectorAll('button')) {
          if (hits(bestBox, boxOf(button.getBoundingClientRect()))) problems.push('成长页「历史最好」压住按钮');
        }
      }
    }
    const controls = [];
    if (chip?.matches('button, a')) controls.push(chip);
    for (const scope of [summary, board]) {
      if (!scope) continue;
      controls.push(...scope.querySelectorAll('button, a'));
    }
    const seen = new Set();
    for (const el of controls) {
      if (seen.has(el)) continue;
      seen.add(el);
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const fg0 = parse(getComputedStyle(el).color);
      if (!fg0) {
        problems.push(`按钮「${text}」读不到前景色`);
        continue;
      }
      const bg = opaque(el);
      const fg = fg0[3] >= 0.99 ? fg0 : composite(fg0, bg);
      const value = ratio(fg, bg);
      if (value < 4.5) {
        const fmt = (c) => `rgb(${c.slice(0, 3).map((n) => Math.round(n)).join(',')})`;
        problems.push(`按钮「${text}」对比度 ${value.toFixed(2)} < 4.5（${fmt(fg)} / ${fmt(bg)}）`);
      }
    }
    return problems;
  });
}

const HOTSPOT_SELECTOR = '[data-testid^="hs-"], [data-testid="scene-coin-slot"], [data-testid="scene-order-note"]';

/** 藏起面板后，在它的外框里每 8 像素取一点。elementFromPoint 只认 clip-path 留下的可点形状。 */
async function sampleHotspots(page) {
  return page.evaluate((selector) => {
    const summary = document.querySelector('[data-testid=growth-summary]');
    if (!summary) return [];
    const box = summary.getBoundingClientRect();
    const counts = new Map();
    const previous = summary.style.visibility;
    summary.style.visibility = 'hidden';
    try {
      const x1 = box.left + box.width;
      const y1 = box.top + box.height;
      for (let y = box.top + 4; y < y1; y += 8) {
        for (let x = box.left + 4; x < x1; x += 8) {
          if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
          const hit = document.elementFromPoint(x, y)?.closest(selector);
          if (!hit) continue;
          const id = hit.getAttribute('data-testid') || '热区';
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
    } finally {
      summary.style.visibility = previous;
    }
    return [...counts].map(([id, count]) => `摘要面板与热区 ${id} 相交（命中 ${count} 点）`);
  }, HOTSPOT_SELECTOR);
}

async function open(browser, save, viewport) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=growth-summary], [data-testid=growth-chip]', { timeout: 20000 });
  return { context, page };
}

async function checkShot(page, file) {
  const problems = [...await audit(page), ...await sampleHotspots(page)];
  const name = file.split('/').pop();
  if (problems.length === 0) {
    console.log(`${name} 通过：外框、不溢出、对比度、热区`);
    return [];
  }
  for (const problem of problems) console.error(`${name}：${problem}`);
  return problems.map((problem) => `${name}：${problem}`);
}

async function runProbe(mode) {
  const playwright = await loadPlaywright();
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const clip = mode === 'overlap'
      ? "path('M100 50 H280 V90 H100 Z')"
      : "path('M500 400 H700 V520 H500 Z')";
    await page.setContent(`<!doctype html>
      <meta charset="utf-8">
      <style>
        html, body { margin: 0; width: 800px; height: 600px; background: #14322c; }
        [data-testid="growth-summary"] { position: fixed; left: 80px; top: 40px; width: 240px; height: 72px; background: #f6e2b8; color: #1a1208; z-index: 2; }
        [data-testid="hs-workshop"] { position: fixed; left: 0; top: 0; width: 800px; height: 600px; padding: 0; border: 0; background: transparent; clip-path: ${clip}; }
      </style>
      <button type="button" data-testid="hs-workshop">改装</button>
      <aside data-testid="growth-summary">摘要</aside>`);
    const problems = await sampleHotspots(page);
    const name = mode === 'overlap' ? 'probe-overlap' : 'probe-clear';
    if (problems.length === 0) console.log(`${name} 通过：热区`);
    else for (const problem of problems) console.error(`${name}：${problem}`);
    return problems.length === 0 ? 0 : 1;
  } finally {
    await browser.close();
  }
}

if (probeMode) {
  process.exit(await runProbe(probeMode));
}

const playwright = await loadPlaywright();
const saves = await buildSaves();
const browser = await playwright.chromium.launch({ headless: true });
mkdirSync(outDir, { recursive: true });
const notes = [];
const failures = [];
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const intro = await open(browser, saves.intro, viewport);
    const introText = await intro.page.locator('[data-testid=growth-summary]').innerText();
    if (!introText.includes('开张试卖')) throw new Error(`${tag} 摘要没有开张试卖`);
    if (await intro.page.locator('.guide-dim').count()) throw new Error(`${tag} 出现了引导暗屏`);
    const introFile = join(outDir, `${tag}-intro.png`);
    await shot(intro.page, introFile);
    notes.push(`${tag}-intro.png：新档开始经营后，摘要展开当前目标。`);
    failures.push(...await checkShot(intro.page, introFile));
    const dismiss = intro.page.locator('[data-testid=growth-intro-dismiss]');
    const dismissBox = await dismiss.boundingBox();
    const dismissSeen = dismissBox !== null
      && dismissBox.y >= -1 && dismissBox.x >= -1
      && dismissBox.y + dismissBox.height <= viewport.height + 1
      && dismissBox.x + dismissBox.width <= viewport.width + 1;
    if (!dismissSeen) {
      const problem = `${tag}-collapsed.png：收起不在视口内，无法收起`;
      console.error(problem);
      failures.push(problem);
    } else {
      await dismiss.click();
      await intro.page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
      const collapsedFile = join(outDir, `${tag}-collapsed.png`);
      await shot(intro.page, collapsedFile);
      notes.push(`${tag}-collapsed.png：收起后，任务入口旁只剩进度提示。`);
      failures.push(...await checkShot(intro.page, collapsedFile));
    }
    await intro.context.close();

    const half = await open(browser, saves.half, viewport);
    const halfText = await half.page.locator('[data-testid=growth-progress]').innerText();
    if (!halfText.includes('1/2')) throw new Error(`${tag} 没有显示 1/2：${halfText}`);
    const halfFile = join(outDir, `${tag}-one-action.png`);
    await shot(half.page, halfFile);
    notes.push(`${tag}-one-action.png：教学后再开一局，进度 1/2。`);
    failures.push(...await checkShot(half.page, halfFile));
    await half.context.close();

    const done = await open(browser, saves.done, viewport);
    const doneText = await done.page.locator('[data-testid=growth-summary]').innerText();
    if (!doneText.includes('已达成')) throw new Error(`${tag} 没有显示 R1 达成：${doneText}`);
    if (await done.page.locator('[data-testid=growth-intro]').count()) {
      const problem = `${tag}-r1-done.png：R1 达成后仍展开四项列表`;
      console.error(problem);
      failures.push(problem);
    }
    const doneFile = join(outDir, `${tag}-r1-done.png`);
    await shot(done.page, doneFile);
    notes.push(`${tag}-r1-done.png：R1 达成后显示已达成和下一阶段，不再展开四项列表。`);
    failures.push(...await checkShot(done.page, doneFile));
    await done.page.locator('[data-testid=quick-order-overlay]').click();
    await done.page.locator('[data-action=task-tab][data-arg=growth]').click();
    await done.page.locator('[data-testid=growth-track-R2]').click();
    try {
      await done.page.waitForFunction(() => document.querySelector('[data-testid=growth-track-R2]')?.textContent?.includes('追踪中'), null, { timeout: 5000 });
    } catch (error) {
      const text = await done.page.locator('[data-testid=quick-orders-dialog]').innerText();
      throw new Error(`${tag} 没有切到追踪招揽街坊。对话框：${text.replace(/\s+/g, ' ').slice(0, 500)}`, { cause: error });
    }
    const stages = await done.page.locator('[data-testid=growth-stage]').count();
    if (stages !== 4) throw new Error(`${tag} 任务页阶段数是 ${stages}`);
    const tasksFile = join(outDir, `${tag}-tasks.png`);
    await shot(done.page, tasksFile);
    notes.push(`${tag}-tasks.png：任务页看到 R1–R4，并切到追踪招揽街坊。`);
    failures.push(...await checkShot(done.page, tasksFile));
    await done.context.close();

    const legacy = await open(browser, saves.legacy, viewport);
    await legacy.page.locator('[data-testid=quick-order-overlay]').click();
    await legacy.page.locator('[data-action=task-tab][data-arg=lifetime]').click();
    const legacyText = await legacy.page.locator('[data-testid=quick-orders-dialog]').innerText();
    if (!legacyText.includes('旧版任务') || !legacyText.includes('累计抽奖 500')) throw new Error(`${tag} 旧版任务没有原来的长期表`);
    const legacyFile = join(outDir, `${tag}-legacy.png`);
    await shot(legacy.page, legacyFile);
    notes.push(`${tag}-legacy.png：旧档迁移后，“旧版任务”里仍是原来的长期任务。`);
    failures.push(...await checkShot(legacy.page, legacyFile));
    await legacy.context.close();
  }
} finally {
  await browser.close();
}
writeFileSync(join(outDir, 'shots.txt'), `${notes.join('\n')}\n`);
console.log(notes.join('\n'));
console.log(`已写入 ${outDir}`);
if (failures.length > 0) {
  console.error(`布局检查未通过，共 ${failures.length} 项`);
  process.exit(1);
}
