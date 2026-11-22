// #297：从新档实走首位街坊入群引导、来客「去接待」、赠果说明和入群后的招揽街坊。
// 1280×720 和 1440×900。每步断言关键文字，失败退出非 0。截图只写到参数给出的目录。
// 用法：node scripts/capture-guide-297.mjs <预览地址> <输出目录>

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-guide-297.mjs <预览地址> <输出目录>');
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

function heldFruit(state, qty) {
  return Object.entries(state.inventory.fruits)
    .filter(([, held]) => held >= qty)
    .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** 下一次赠尝按当前客人的真实转化率拒绝，再下一次按未了解偏好的赠尝率入群。 */
function primeDeclineThenJoin(domain, state, config, fruitId) {
  const visit = state.customers.visits[state.customers.activeVisitId];
  const customer = state.customers.byId[visit.customerId];
  const matched = customer.preference.discovered && customer.preference.fruitId === fruitId;
  const firstRate = matched ? config.customers.conversion.giftMatched : config.customers.conversion.gift;
  const secondRate = config.customers.conversion.gift;
  let rng = state.customers.rng.conversion;
  for (let i = 0; i < 80000; i += 1) {
    const first = domain.nextInt(rng, firstRate.den);
    const second = domain.nextInt(first.rng, secondRate.den);
    if (first.value >= firstRate.num && second.value < secondRate.num) {
      state.customers = { ...state.customers, rng: { ...state.customers.rng, conversion: rng } };
      return;
    }
    rng = domain.nextInt(rng, firstRate.den).rng;
  }
  throw new Error('找不到先不入群、再入群的转化流');
}

async function buildSave() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  try {
    const domain = await server.ssrLoadModule('/src/domain/index.ts');
    const guide = await server.ssrLoadModule('/src/ui/community-guide.ts');
    const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
    const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
    const validated = domain.validateConfig(raw);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    const config = validated.config;
    const today = localDate();
    let state = domain.createInitialState({ sessionId: 'guide-297', seed: [297, 11, 22, 3], config, createdOn: today });
    const send = (body) => {
      state = must(domain.apply(state, {
        ...body,
        meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
      }, { config, today }), body.type).state;
    };
    const repair = (role) => {
      const part = domain.firstRepairView(state).parts.find((item) => item.role === role);
      if (part?.repair == null) throw new Error(`没有${role}的修理命令`);
      send(part.repair);
    };
    repair('drive');
    send({ type: 'BuyFirstRepairBox' });
    let guard = 0;
    while (state.boxes !== null) {
      send({ type: 'Tick', online: true, deltaMs: 1000 });
      if (++guard > 120) throw new Error('开箱没有结束');
    }
    repair('power');
    send({ type: 'InsertCoins', amountMinor: 100 });
    send({ type: 'SetBet', symbolId: 'apple', amount: 1 });
    send({ type: 'StartSpin' });
    send({ type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    send({ type: 'SellFruit', fruitId: 'apple', qty: 20 });
    if (!domain.guideFactsComplete(state)) throw new Error('教学事实还没完成');
    send({ type: 'StartCustomerFlow' });
    const wait = state.customers.nextVisitAtMs - state.timers.visitElapsedMs;
    let left = wait;
    while (left > 0) {
      const step = Math.min(left, 1000);
      send({ type: 'Tick', online: true, deltaMs: step });
      left -= step;
    }
    const visitId = state.customers.activeVisitId;
    if (visitId === null) throw new Error('新档没有迎来街坊');
    send({ type: 'DiscoverPreference', visitId });
    let fruitId = heldFruit(state, 2);
    for (let i = 0; fruitId === null && i < 40; i += 1) {
      const balance = domain.creditBalance(state, config);
      const units = Object.values(state.machine.bets).reduce((sum, bet) => sum + bet, 0);
      const need = balance === null ? 0 : domain.coinsNeeded(balance.value, balance.rate, Math.max(1, units));
      if (need > 0) send({ type: 'InsertCoins', amountMinor: need });
      if ((state.machine.bets.apple ?? 0) < 1) send({ type: 'SetBet', symbolId: 'apple', amount: 1 });
      send({ type: 'StartSpin' });
      send({ type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
      fruitId = heldFruit(state, 2);
    }
    if (fruitId === null) throw new Error(`没有攒够两枚同一种整果：${JSON.stringify(state.inventory.fruits)}`);
    if (state.growth.stageR1 === null) throw new Error('开张试卖还没记下');
    if (!guide.showFirstJoinGuide(state)) throw new Error('新档应该先显示首位街坊入群引导');
    primeDeclineThenJoin(domain, state, config, fruitId);
    const name = state.customers.byId[state.customers.visits[visitId].customerId].name;
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'guide-297', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
    if (!guide.showFirstJoinGuide(decoded.state)) throw new Error('存档读回后丢了首位入群引导');
    console.log(`新档 ${name} 在店，赠 ${fruitId} ${state.inventory.fruits[fruitId]} 枚。先入群引导，还没有招揽街坊。`);
    return {
      fruitId,
      name,
      visitId,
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

async function textOf(page, selector) {
  const locator = page.locator(selector).first();
  if (await locator.count() === 0) return '';
  return (await locator.innerText()).replace(/\s+/g, ' ').trim();
}

async function expectText(page, selector, phrase, label) {
  const text = await textOf(page, selector);
  if (!text.includes(phrase)) throw new Error(`${label} 缺少「${phrase}」。实际：${text.slice(0, 400)}`);
}

async function expectAbsent(page, selector, phrase, label) {
  const text = await textOf(page, selector);
  if (text.includes(phrase)) throw new Error(`${label} 不该出现「${phrase}」。实际：${text.slice(0, 400)}`);
}

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, `${name}.png`), type: 'png' });
}

async function openGame(browser, save, viewport) {
  const context = await browser.newContext({ viewport });
  if (context.clock?.install) await context.clock.install({ time: new Date('2026-11-22T08:00:00Z') });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=first-join-guide]', { timeout: 20000 });
  return { context, page, errors };
}

async function giftOnce(page, fruitId) {
  await page.locator(`[data-testid=visit-gift-btn-${fruitId}]`).click();
  await expectText(page, '[data-testid=gift-join-note]', '送果会邀请对方进社群，对方可能答应，也可能不答应。', '选中水果后');
  await page.locator('[data-testid=visit-gift-confirm]').click();
  await page.locator('[data-testid=dialog-confirm]').click();
  await page.waitForSelector('[data-testid=gift-join-result]', { timeout: 5000 });
}

async function nextVisitor(page) {
  // 假时钟把已有计时器一次拨到目标时刻，游戏单帧最多记 1 秒。所以按 1 秒往前拨。
  const clock = page.context().clock;
  for (let i = 0; i < 240; i += 1) {
    if (clock?.fastForward) await clock.fastForward(1_000);
    else await page.waitForTimeout(1_000);
    if (await page.locator('[data-testid=arrival-go]').count() > 0) return;
  }
  throw new Error('下一位街坊没有上门');
}

async function walk(page, save, tag) {
  await expectText(page, '[data-testid=first-join-guide]', '请他尝一枚整果', `${tag} 首位入群引导`);
  await expectText(page, '[data-testid=first-join-guide]', '可能答应，也可能不答应', `${tag} 首位入群引导`);
  await expectAbsent(page, '[data-testid=growth-summary]', '招揽街坊', `${tag} 首位入群引导`);
  await shot(page, `${tag}-first-join`);

  const go = page.locator('[data-testid=arrival-go]');
  await expectText(page, '[data-testid=scene-arrival]', '街坊来了', `${tag} 来客提醒`);
  await expectText(page, '[data-testid=arrival-go]', '去接待', `${tag} 去接待按钮`);
  if (await go.isDisabled()) throw new Error(`${tag} 客人还在，去接待却不能点`);
  const visitId = await go.getAttribute('data-arg');
  if (visitId !== save.visitId) throw new Error(`${tag} 去接待指向 ${visitId}，不是在店的 ${save.visitId}`);
  await shot(page, `${tag}-arrival`);

  await go.click();
  await page.waitForSelector(`[data-testid=visit-page][data-visit-id="${save.visitId}"]`, { timeout: 5000 });
  await expectText(page, '[data-testid=visit-page]', save.name, `${tag} 接待页`);
  await shot(page, `${tag}-reception`);

  await page.locator('[data-testid=visit-open-gift]').click();
  await page.waitForSelector('[data-testid=gift-join-note]', { timeout: 5000 });
  await expectText(page, '[data-testid=gift-join-note]', '送果会邀请对方进社群，对方可能答应，也可能不答应。', `${tag} 赠果前`);
  await page.locator(`[data-testid=visit-gift-btn-${save.fruitId}]`).click();
  await shot(page, `${tag}-gift-before`);

  await giftOnce(page, save.fruitId);
  await expectText(page, '[data-testid=gift-join-result]', `${save.name}这次没有加入`, `${tag} 未入群`);
  await expectAbsent(page, '[data-testid=growth-summary]', '招揽街坊', `${tag} 未入群后`);
  await shot(page, `${tag}-gift-declined`);

  await page.locator('[data-testid=visit-gift-result] [data-testid=visit-back]').click();
  await page.waitForSelector('[data-testid=scene]', { timeout: 5000 });
  await nextVisitor(page);
  const again = page.locator('[data-testid=arrival-go]');
  const nextVisit = await again.getAttribute('data-arg');
  if (nextVisit === save.visitId) throw new Error(`${tag} 还停在已经离开的客人`);
  await again.click();
  await page.waitForSelector(`[data-testid=visit-page][data-visit-id="${nextVisit}"]`, { timeout: 5000 });
  const guest = await textOf(page, '.visit-name');
  if (guest === '') throw new Error(`${tag} 接待页没有客人姓名`);
  await page.locator('[data-testid=visit-open-gift]').click();
  await page.waitForSelector('[data-testid=gift-join-note]', { timeout: 5000 });
  await giftOnce(page, save.fruitId);
  await expectText(page, '[data-testid=gift-join-result]', `${guest}加入了社群`, `${tag} 成功入群`);
  await shot(page, `${tag}-gift-joined`);

  await page.locator('[data-testid=visit-gift-result] [data-testid=visit-back]').click();
  await page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
  await expectText(page, '[data-testid=growth-summary]', '招揽街坊', `${tag} 入群后`);
  await expectAbsent(page, '[data-testid=growth-summary]', '让第一位街坊进社群', `${tag} 入群后`);
  await shot(page, `${tag}-recruit`);
  console.log(`${tag} 实走通过：${save.name}这次没有加入 → ${guest}加入了社群`);
}

const save = await buildSave();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });
const failures = [];
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, save, viewport);
    try {
      await walk(opened.page, save, tag);
      if (opened.errors.length > 0) throw new Error(opened.errors.join('；'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(`${tag}：${message}`);
      await shot(opened.page, `${tag}-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('截图脚本通过');
