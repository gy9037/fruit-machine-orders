// #209：拍开张摘要、1/2、R1 达成、任务页切换追踪、旧档的旧版任务。
// 不新增依赖。Playwright 用 PLAYWRIGHT_MODULE 指向的路径，否则 import 'playwright'。
//
// 用法：node scripts/capture-growth-209.mjs <预览地址> <输出目录>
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

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-growth-209.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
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
  await page.waitForSelector('[data-testid=growth-summary]', { timeout: 20000 });
  return { context, page };
}

const playwright = await loadPlaywright();
const saves = await buildSaves();
const browser = await playwright.chromium.launch({ headless: true });
mkdirSync(outDir, { recursive: true });
const notes = [];
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const intro = await open(browser, saves.intro, viewport);
    const introText = await intro.page.locator('[data-testid=growth-intro]').innerText();
    if (!introText.includes('开张试卖') || !introText.includes('接下来可以做这些')) throw new Error(`${tag} 摘要没有展开开张试卖`);
    if (await intro.page.locator('.guide-dim').count()) throw new Error(`${tag} 出现了引导暗屏`);
    await shot(intro.page, join(outDir, `${tag}-intro.png`));
    notes.push(`${tag}-intro.png：新档开始经营后，任务入口旁展开“开张试卖 · 接下来可以做这些”。`);
    await intro.context.close();

    const half = await open(browser, saves.half, viewport);
    const halfText = await half.page.locator('[data-testid=growth-progress]').innerText();
    if (!halfText.includes('1/2')) throw new Error(`${tag} 没有显示 1/2：${halfText}`);
    await shot(half.page, join(outDir, `${tag}-one-action.png`));
    notes.push(`${tag}-one-action.png：教学后再开一局，进度 1/2。`);
    await half.context.close();

    const done = await open(browser, saves.done, viewport);
    const doneText = await done.page.locator('[data-testid=growth-progress]').innerText();
    if (!doneText.includes('已达成')) throw new Error(`${tag} 没有显示 R1 达成：${doneText}`);
    await shot(done.page, join(outDir, `${tag}-r1-done.png`));
    notes.push(`${tag}-r1-done.png：再追踪一个目标后，R1 永久达成。`);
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
    await shot(done.page, join(outDir, `${tag}-tasks.png`));
    notes.push(`${tag}-tasks.png：任务页看到 R1–R4，并切到追踪招揽街坊。`);
    await done.context.close();

    const legacy = await open(browser, saves.legacy, viewport);
    await legacy.page.locator('[data-testid=quick-order-overlay]').click();
    await legacy.page.locator('[data-action=task-tab][data-arg=lifetime]').click();
    const legacyText = await legacy.page.locator('[data-testid=quick-orders-dialog]').innerText();
    if (!legacyText.includes('旧版任务') || !legacyText.includes('累计抽奖 500')) throw new Error(`${tag} 旧版任务没有原来的长期表`);
    await shot(legacy.page, join(outDir, `${tag}-legacy.png`));
    notes.push(`${tag}-legacy.png：旧档迁移后，“旧版任务”里仍是原来的长期任务。`);
    await legacy.context.close();
  }
} finally {
  await browser.close();
}
writeFileSync(join(outDir, 'shots.txt'), `${notes.join('\n')}\n`);
console.log(notes.join('\n'));
console.log(`已写入 ${outDir}`);
