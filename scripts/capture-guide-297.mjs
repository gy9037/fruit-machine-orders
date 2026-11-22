// #297：从新档实走首位街坊入群引导、来客「去接待」、赠果说明和入群后的招揽街坊。
// 另用同一份更早的新档实走：点「去机台」只收起「试一局」，开一局回店后首位入群说明展开，接待赠果直到入群，再出现招揽街坊。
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

/** 下一次赠尝按当前客人的真实转化率入群。 */
function primeJoin(domain, state, config, fruitId) {
  const visit = state.customers.visits[state.customers.activeVisitId];
  const customer = state.customers.byId[visit.customerId];
  const matched = customer.preference.discovered && customer.preference.fruitId === fruitId;
  const rate = matched ? config.customers.conversion.giftMatched : config.customers.conversion.gift;
  let rng = state.customers.rng.conversion;
  for (let i = 0; i < 20000; i += 1) {
    const draw = domain.nextInt(rng, rate.den);
    if (draw.value < rate.num) {
      state.customers = { ...state.customers, rng: { ...state.customers.rng, conversion: rng } };
      return;
    }
    rng = draw.rng;
  }
  throw new Error('找不到入群的转化流');
}

/**
 * 同一份新档：教学完成、记下一次聊聊，试一局还没记。
 * 下一停是苹果大格，赠这枚苹果会入群。点「去机台」时气泡仍是「自己开机试一局」。
 */
async function buildFoldSave() {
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
    let state = domain.createInitialState({ sessionId: 'guide-297-fold', seed: [297, 11, 22, 4], config, createdOn: today });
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
    send({ type: 'SetBet', symbolId: 'apple', amount: 0 });
    send({ type: 'InsertCoins', amountMinor: 500 });
    if (state.growth.introDismissed) throw new Error('新档不该已经收起成长提示');
    if (state.growth.r1Spin !== null) throw new Error('试一局已经记下，气泡不会再写去机台');
    if (state.growth.r1Visit === null) throw new Error('聊聊还没记下，开一局到不了首位街坊入群');
    if (state.growth.stageR1 !== null) throw new Error('开张试卖已经记下');
    if (guide.showFirstJoinGuide(state)) throw new Error('还没试一局，不该出现首位街坊入群说明');
    const index = config.machine.cells.findIndex((cell) => cell.id === 'apple_big_1');
    if (index < 0) throw new Error('没有 apple_big_1');
    const weights = domain.currentModifiers(state, config).weights;
    let rng = state.rng;
    let seeded = false;
    for (let i = 0; i < 100_000; i += 1) {
      const draw = domain.pickWeighted(rng, weights);
      if (draw.value === index) {
        state = { ...state, rng };
        seeded = true;
        break;
      }
      rng = draw.rng;
    }
    if (!seeded) throw new Error('找不到苹果大格的种子');
    primeJoin(domain, state, config, 'apple');
    const name = state.customers.byId[state.customers.visits[visitId].customerId].name;
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'guide-297-fold', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
    if (decoded.state.growth.r1Spin !== null || guide.showFirstJoinGuide(decoded.state)) {
      throw new Error('存档读回后试一局提示变了');
    }
    console.log(`折叠实走新档 ${name} 在店。下一停苹果，点去机台前仍是试一局。`);
    return {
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

async function openFoldGame(browser, save, viewport) {
  const context = await browser.newContext({ viewport });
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
  await page.waitForSelector('[data-testid=growth-summary]', { timeout: 20000 });
  return { context, page, errors };
}

/** 点「去机台」收起试一局，开一局后首位入群说明展开，接待赠果直到入群，再出现招揽街坊。 */
async function walkFold(page, save, tag) {
  await expectText(page, '[data-testid=growth-summary]', '下一步：自己开机试一局', `${tag} 试一局`);
  await expectText(page, '[data-testid=growth-next]', '去机台', `${tag} 去机台`);
  if (await page.locator('[data-testid=machine-board]').count() !== 0) throw new Error(`${tag} 还没点去机台，机台已经打开`);
  await shot(page, `${tag}-fold-before`);

  await page.locator('[data-testid=growth-next]').click();
  await page.waitForSelector('[data-testid=machine-board]', { timeout: 8000 });
  if (await page.locator('[data-testid=growth-summary]').count() !== 0) throw new Error(`${tag} 到达机台后提示还在`);
  if (await page.locator('[data-testid=growth-chip]').count() === 0) throw new Error(`${tag} 到达机台后没有收成小标签`);
  const chip = await textOf(page, '[data-testid=growth-chip]');
  if (chip.includes('首位街坊')) throw new Error(`${tag} 试一局不该收成首位街坊：${chip}`);
  await shot(page, `${tag}-fold-machine`);

  await page.locator('[data-action=bet-inc][data-arg=apple]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=bet-apple] .m35-bet-input')?.value === '1');
  if (await page.locator('[data-testid=spin]').isDisabled()) throw new Error(`${tag} 启动按钮不可用`);
  await page.locator('[data-testid=spin]').click();
  await page.waitForSelector('.m35-lamp.is-win', { timeout: 8000 });
  await page.waitForSelector('[data-testid=first-join-guide]', { timeout: 8000 });
  await expectText(page, '[data-testid=first-join-guide]', '请他尝一枚整果', `${tag} 开奖后首位入群`);
  await expectAbsent(page, '[data-testid=growth-summary]', '招揽街坊', `${tag} 开奖后`);
  if (await page.locator('[data-testid=machine-board]').count() === 0) throw new Error(`${tag} 开奖后离开了机台`);
  await shot(page, `${tag}-fold-spun`);

  await page.locator('[data-testid=quick-scene]').click();
  await page.waitForSelector('[data-testid=scene]', { timeout: 5000 });
  await expectText(page, '[data-testid=first-join-guide]', '请他尝一枚整果', `${tag} 回店后首位入群`);
  await expectText(page, '[data-testid=first-join-guide]', '可能答应，也可能不答应', `${tag} 回店后首位入群`);
  await expectAbsent(page, '[data-testid=growth-summary]', '招揽街坊', `${tag} 回店后`);
  if (await page.locator('[data-testid=growth-summary]').count() === 0) throw new Error(`${tag} 回店后首位街坊入群说明没有展开`);
  await shot(page, `${tag}-fold-shop`);

  const go = page.locator('[data-testid=arrival-go]');
  await expectText(page, '[data-testid=arrival-go]', '去接待', `${tag} 去接待`);
  const visitId = await go.getAttribute('data-arg');
  if (visitId !== save.visitId) throw new Error(`${tag} 去接待指向 ${visitId}，不是在店的 ${save.visitId}`);
  await go.click();
  await page.waitForSelector(`[data-testid=visit-page][data-visit-id="${save.visitId}"]`, { timeout: 5000 });
  await expectText(page, '[data-testid=visit-page]', save.name, `${tag} 接待页`);
  await shot(page, `${tag}-fold-reception`);

  await page.locator('[data-testid=visit-open-gift]').click();
  await page.waitForSelector('[data-testid=gift-join-note]', { timeout: 5000 });
  await expectText(page, '[data-testid=gift-join-note]', '送果会邀请对方进社群，对方可能答应，也可能不答应。', `${tag} 赠果前`);
  await page.locator('[data-testid=visit-gift-btn-apple]').click();
  await expectText(page, '[data-testid=gift-join-note]', '送果会邀请对方进社群', `${tag} 选中苹果`);
  await shot(page, `${tag}-fold-gift`);

  await page.locator('[data-testid=visit-gift-confirm]').click();
  await page.locator('[data-testid=dialog-confirm]').click();
  await page.waitForSelector('[data-testid=gift-join-result]', { timeout: 5000 });
  await expectText(page, '[data-testid=gift-join-result]', `${save.name}加入了社群`, `${tag} 入群`);
  await shot(page, `${tag}-fold-joined`);

  await page.locator('[data-testid=visit-gift-result] [data-testid=visit-back]').click();
  await page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
  await expectText(page, '[data-testid=growth-summary]', '招揽街坊', `${tag} 招揽街坊`);
  await expectAbsent(page, '[data-testid=growth-summary]', '让第一位街坊进社群', `${tag} 招揽街坊`);
  await shot(page, `${tag}-fold-recruit`);
  console.log(`${tag} 折叠实走通过：试一局收起 → 开一局后 ${save.name} 的入群说明展开 → 入群后出现招揽街坊`);
}

/** 复核补测：点×，再点小标签展开，点气泡里的去机台，开一局后首位入群说明按手动展开重新出现。 */
async function walkManual(page, tag) {
  await page.locator('[data-testid=growth-intro-dismiss]').click();
  await page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
  if (await page.locator('[data-testid=growth-summary]').count() !== 0) throw new Error(`${tag} 点×后提示还在`);
  await page.locator('[data-testid=growth-chip]').click();
  await expectText(page, '[data-testid=growth-summary]', '下一步：自己开机试一局', `${tag} 小标签展开`);
  await shot(page, `${tag}-manual-reopened`);
  await page.locator('[data-testid=growth-next]').click();
  await page.waitForSelector('[data-testid=machine-board]', { timeout: 8000 });
  if (await page.locator('[data-testid=growth-summary]').count() !== 0) throw new Error(`${tag} 手动展开后点去机台，提示没收起`);
  await page.locator('[data-action=bet-inc][data-arg=apple]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=bet-apple] .m35-bet-input')?.value === '1');
  await page.locator('[data-testid=spin]').click();
  await page.waitForSelector('.m35-lamp.is-win', { timeout: 8000 });
  await page.waitForSelector('[data-testid=first-join-guide]', { timeout: 8000 });
  await expectText(page, '[data-testid=first-join-guide]', '请他尝一枚整果', `${tag} 手动展开后开一局`);
  await shot(page, `${tag}-manual-spun`);
  console.log(`${tag} 手动开合实走通过：× → 小标签展开 → 去机台收起 → 开一局后首位入群说明展开`);
}

/** 复核补测：从日常、成长任务列表点去机台，右上角提示不收起。 */
async function walkList(page, tab, tag) {
  await page.locator('[data-testid=quick-order-overlay]').click();
  await page.locator(`[data-action=task-tab][data-arg=${tab}]`).click();
  // 日常可能同时有「自己开机」和「自己开机（第 2 张）」两张卡，各带一个去机台；点第一个。
  const jumps = page.locator(tab === 'daily' ? '#task-list [data-action=growth-go][data-arg=machine]' : '[data-testid=growth-go-r1-spin]');
  if (await jumps.count() === 0) throw new Error(`${tag} ${tab} 列表没有去机台`);
  await jumps.first().click();
  await page.waitForSelector('[data-testid=machine-board]', { timeout: 8000 });
  await expectText(page, '[data-testid=growth-summary]', '下一步：自己开机试一局', `${tag} 从${tab}列表去机台`);
  if (await page.locator('[data-testid=growth-chip]').count() !== 0) throw new Error(`${tag} 从${tab}列表去机台后提示被收起`);
  await shot(page, `${tag}-list-${tab}`);
  console.log(`${tag} 从${tab}列表去机台，右上角提示仍展开`);
}

const save = await buildSave();
const foldSave = await buildFoldSave();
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
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openFoldGame(browser, foldSave, viewport);
    try {
      await walkFold(opened.page, foldSave, tag);
      if (opened.errors.length > 0) throw new Error(opened.errors.join('；'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(`${tag} 折叠：${message}`);
      await shot(opened.page, `${tag}-fold-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    for (const run of [(page) => walkManual(page, tag), (page) => walkList(page, 'daily', tag), (page) => walkList(page, 'growth', tag)]) {
      const opened = await openFoldGame(browser, foldSave, viewport);
      try {
        await run(opened.page);
        if (opened.errors.length > 0) throw new Error(opened.errors.join('；'));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(message);
        failures.push(`${tag} 复核补测：${message}`);
        await shot(opened.page, `${tag}-review-failed`).catch(() => {});
      } finally {
        await opened.context.close();
      }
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
