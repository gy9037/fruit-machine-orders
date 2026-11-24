// #297：机台页五处调整的实走截图。1280×720 和 1440×900。
// 进机台前（右上角「去机台」）、点进去之后、押分后、开奖中奖。每张截图前断言，失败退出非 0。
// 另外拍普通主停、经典送灯，以及火车停在 LUCK、行进中途、结算后。两个尺寸都拍。
// 用法：node scripts/capture-machine-297.mjs <预览地址> <输出目录> [--before]
// --before 对改前构建拍同样四张图：图名加 -before，跳过新功能断言；旧版没有的元素改走等价路径。
// 截图写到参数给出的目录，不进仓库。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const before = args.includes('--before');
const [preview, outArg] = args.filter((arg) => arg !== '--before');
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-machine-297.mjs <预览地址> <输出目录> [--before]');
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

const QUIET = { volume: 0, muted: true, reducedMotion: true };
const MOVING = { volume: 0, muted: true, reducedMotion: false };

function packSave(domain, envelope, config, state, settings) {
  const violations = domain.checkInvariants(state, config);
  if (violations.length > 0) throw new Error(violations.join('\n'));
  const env = envelope.buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: 'machine-297', writerGeneration: 1 },
  });
  const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
  if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
  return {
    slot: JSON.stringify(env),
    head: JSON.stringify({ slot: 'A', seq: env.seq }),
    ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
    guide: JSON.stringify({ done: true, skipped: true }),
    settings: JSON.stringify(settings),
  };
}

function withAppleBet(state) {
  const trial = structuredClone(state);
  trial.machine = { ...trial.machine, bets: { ...trial.machine.bets, apple: 1 } };
  return trial;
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
    let state = domain.createInitialState({ sessionId: 'machine-297', seed: [297, 11, 22, 1], config, createdOn: today });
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
    send({ type: 'SetBet', symbolId: 'apple', amount: 0 });
    send({ type: 'InsertCoins', amountMinor: 500 });
    if (!domain.guideFactsComplete(state)) throw new Error('教学事实还没完成');
    if (state.growth.introDismissed) throw new Error('新档不该已经收起成长提示');
    if (state.growth.r1Spin !== null) throw new Error('试一局已经记下，气泡不会再写去机台');
    const credit = domain.creditBalance(state, config);
    if (credit !== null && credit.whole < 1) throw new Error(`机台分只有 ${credit.whole}，气泡不会写去机台`);
    const appleIndex = config.machine.cells.findIndex((cell) => cell.id === 'apple_big_1');
    if (appleIndex < 0) throw new Error('没有 apple_big_1');
    const weights = domain.currentModifiers(state, config).weights;
    const luckCells = new Set(config.machine.cells.filter((cell) => cell.symbolId === null).map((cell) => cell.index));
    const spinApple = (base) => {
      const trial = withAppleBet(base);
      return domain.apply(trial, {
        type: 'StartSpin',
        meta: { sessionId: trial.sessionId, seq: trial.lastCommandSeq + 1 },
      }, { config, today });
    };

    let appleRng = null;
    let gift = null;
    let rng = state.rng;
    for (let i = 0; i < 100_000 && (appleRng === null || gift === null); i += 1) {
      const draw = domain.pickWeighted(rng, weights);
      if (appleRng === null && draw.value === appleIndex) appleRng = rng;
      if (gift === null && luckCells.has(draw.value)) {
        const result = spinApple({ ...state, rng });
        const pending = result.ok ? result.state.machine.pendingSpin : null;
        const lamps = pending?.luck?.lamps ?? [];
        const play = pending?.luck?.playId ?? '';
        if (play.startsWith('gift') && lamps.some((lamp) => lamp.result === 'payout') && lamps.some((lamp) => lamp.result === 'eaten')) {
          gift = {
            rng,
            payouts: lamps.filter((lamp) => lamp.result === 'payout').map((lamp) => lamp.cellIndex).sort((a, b) => a - b),
            eaten: lamps.filter((lamp) => lamp.result === 'eaten').map((lamp) => lamp.cellIndex).sort((a, b) => a - b),
            empty: lamps.filter((lamp) => lamp.result === 'empty').map((lamp) => lamp.cellIndex).sort((a, b) => a - b),
          };
        }
      }
      rng = draw.rng;
    }
    if (appleRng === null) throw new Error('找不到苹果大格的种子');
    if (gift === null) throw new Error('找不到带被吃灯的经典送灯');

    const trainRng = domain.createRng([123, 267, 3, 1]);
    const trainBase = structuredClone(state);
    trainBase.machine = {
      ...trainBase.machine,
      level: 2,
      upgradeTxnId: 'capture-297-train',
      ruleProfile: 'mixed',
    };
    trainBase.growth = { ...trainBase.growth, machineLevelPeak: 2 };
    trainBase.rng = trainRng;
    const trainResult = spinApple(trainBase);
    if (!trainResult.ok) throw new Error(`火车试开失败：${trainResult.reason ?? ''} ${trainResult.detail ?? ''}`);
    const trainPending = trainResult.state.machine.pendingSpin;
    const route = trainPending?.rule?.train?.route ?? [];
    if (trainPending?.luck?.playId !== 'train' || route.length < 3) throw new Error(`固定种子没有开出火车：${route.join(',')}`);
    const train = {
      rng: trainRng,
      stop: trainPending.stops[0],
      route,
      payouts: trainPending.luck.lamps.filter((lamp) => lamp.result === 'payout').map((lamp) => lamp.cellIndex),
      plain: trainPending.luck.lamps.filter((lamp) => lamp.result !== 'payout').map((lamp) => lamp.cellIndex),
    };
    if (train.payouts.length < 2 || train.plain.length < 1) throw new Error('这趟火车没有同时开出押中格和未中格');

    console.log(`存档机台分 ${credit === null ? '旧扣注' : credit.whole}，下一停 apple_big_1`);
    console.log(`送灯押中 ${gift.payouts.join(',')}，被吃 ${gift.eaten.join(',')}，空灯 ${gift.empty.join(',') || '无'}`);
    console.log(`火车主停 ${train.stop}，路线 ${train.route.join('→')}，押中 ${train.payouts.join(',')}，未中 ${train.plain.join(',')}`);
    return {
      apple: packSave(domain, envelope, config, { ...state, rng: appleRng }, QUIET),
      gift: { ...packSave(domain, envelope, config, { ...state, rng: gift.rng }, QUIET), ...gift },
      train: { ...packSave(domain, envelope, config, trainBase, MOVING), ...train },
    };
  } finally {
    await server.close();
  }
}

function fail(problems) {
  if (problems.length > 0) throw new Error(problems.join('；'));
}

function picture(tag, label) {
  return join(outDir, `${tag}-${label}${before ? '-before' : ''}.png`);
}

async function shot(page, file) {
  await page.screenshot({ path: file, type: 'png' });
  console.log(`截图 ${file}`);
}

async function openBoard(browser, viewport, seed) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((saved) => {
    localStorage.setItem('fmo:v1:slotA', saved.slot);
    localStorage.setItem('fmo:v1:head', saved.head);
    localStorage.setItem('fmo:v1:ui', saved.ui);
    localStorage.setItem('fmo:v1:guide', saved.guide);
    localStorage.setItem('fmo:v1:settings', saved.settings);
  }, seed);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=growth-summary]', { timeout: 20000 });
  const label = (await page.locator('[data-testid=growth-next]').innerText()).replace(/\s+/g, '');
  if (label !== '去机台') throw new Error(`进机台前按钮是「${label}」`);
  await page.locator('[data-testid=growth-next]').click();
  await page.waitForSelector('[data-testid=machine-board]', { timeout: 8000 });
  await page.locator('[data-action=bet-inc][data-arg=apple]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=bet-apple] .m35-bet-input')?.value === '1');
  return { context, page };
}

async function captureGift(browser, viewport, seed) {
  const tag = `${viewport.width}x${viewport.height}`;
  const { context, page } = await openBoard(browser, viewport, seed);
  try {
    if (await page.locator('[data-testid=spin]').isDisabled()) throw new Error('启动按钮不可用，开不出送灯');
    const creditBefore = await page.locator('[data-testid=machine-credit-readout]').getAttribute('data-value');
    await page.locator('[data-testid=spin]').click();
    await page.waitForFunction((previous) => {
      const credit = document.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('data-value');
      const luck = document.querySelector('[data-testid=mc-record]')?.getAttribute('data-luck') ?? '';
      const summary = document.querySelector('[data-testid=mc-result-summary]')?.textContent ?? '';
      return credit !== previous && ['1', '2', '3'].includes(luck) && !summary.includes('开奖');
    }, creditBefore, { timeout: 8000 });
    const problems = await page.evaluate(({ payouts, eaten, empty }) => {
      const wins = [...document.querySelectorAll('.m35-lamp.is-win')].map((el) => Number(el.getAttribute('data-cell-index'))).sort((a, b) => a - b);
      const found = [];
      if (wins.join(',') !== payouts.join(',')) found.push(`送灯高亮是 ${wins.join(',') || '无'}，应得 ${payouts.join(',')}`);
      for (const index of [...eaten, ...empty]) {
        const lamp = document.querySelector(`.m35-lamp[data-cell-index="${index}"]`);
        if (lamp?.classList.contains('is-win')) found.push(`第 ${index + 1} 格不该高亮`);
      }
      if (!document.querySelector('[data-testid=machine-board]')) found.push('送灯结算后不在机台页');
      return found;
    }, { payouts: seed.payouts, eaten: seed.eaten, empty: seed.empty });
    fail(problems);
    await shot(page, picture(tag, '送灯'));
  } finally {
    await context.close();
  }
}

async function holdTimers(page) {
  await page.evaluate(() => {
    const nativeSet = window.setTimeout.bind(window);
    const nativeClear = window.clearTimeout.bind(window);
    const queue = [];
    window.__heldFrames = queue;
    window.setTimeout = (fn, _ms = 0, ...args) => {
      const id = nativeSet(() => {}, 3_600_000);
      queue.push({ fn, args, id });
      return id;
    };
    window.clearTimeout = (id) => {
      const at = queue.findIndex((item) => item.id === id);
      if (at >= 0) queue.splice(at, 1);
      nativeClear(id);
    };
  });
}

async function pump(page) {
  const status = await page.evaluate(() => new Promise((resolve) => {
    const item = window.__heldFrames.shift();
    if (!item) { resolve('empty'); return; }
    item.fn(...item.args);
    requestAnimationFrame(() => resolve('step'));
  }));
  if (status === 'empty') throw new Error('火车动画没有下一帧');
}

async function lampView(page) {
  return page.evaluate(() => ({
    banner: document.querySelector('[data-testid=luck-play-banner]')?.getAttribute('data-play') ?? '',
    skip: document.querySelector('[data-testid=spin-skip]') !== null,
    gifts: [...document.querySelectorAll('.m35-lamp[data-gift]')].map((el) => Number(el.getAttribute('data-cell-index'))).sort((a, b) => a - b),
    wins: [...document.querySelectorAll('.m35-lamp.is-win')].map((el) => Number(el.getAttribute('data-cell-index'))).sort((a, b) => a - b),
    luck: document.querySelector('[data-testid=mc-record]')?.getAttribute('data-luck') ?? '',
    summary: (document.querySelector('[data-testid=mc-result-summary]')?.textContent ?? '').replace(/\s+/g, ''),
  }));
}

async function captureTrain(browser, viewport, seed) {
  const tag = `${viewport.width}x${viewport.height}`;
  const { context, page } = await openBoard(browser, viewport, seed);
  try {
    if (await page.locator('[data-testid=spin]').isDisabled()) throw new Error('启动按钮不可用，开不出火车');
    await holdTimers(page);
    await page.locator('[data-testid=spin]').click();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(0)))));
    const queued = await page.evaluate(() => window.__heldFrames.length);
    if (queued === 0) throw new Error('跑灯没有排进可控计时器');

    let view = await lampView(page);
    for (let i = 0; i < 90 && !(view.banner === 'train' && !view.skip && view.gifts.length === 0); i += 1) {
      await pump(page);
      view = await lampView(page);
    }
    if (!(view.banner === 'train' && !view.skip && view.gifts.length === 0)) throw new Error(`没有停在 LUCK：${JSON.stringify(view)}`);
    if (view.wins.length !== 0) throw new Error(`停在 LUCK 时不该亮 ${view.wins.join(',')}`);
    await shot(page, picture(tag, '火车停在LUCK'));

    for (let i = 0; i < 8 && view.gifts.length !== 1; i += 1) {
      await pump(page);
      view = await lampView(page);
    }
    const first = seed.route[0];
    if (view.gifts.length !== 1 || view.gifts[0] !== first) throw new Error(`行进中途不是第一格：${JSON.stringify(view)}`);
    const midWin = seed.payouts.includes(first) ? [first] : [];
    if (view.wins.join(',') !== midWin.join(',')) throw new Error(`行进中途高亮是 ${view.wins.join(',') || '无'}，应得 ${midWin.join(',') || '无'}`);
    for (const cell of seed.route.slice(1)) {
      if (view.wins.includes(cell)) throw new Error(`行进中途提前亮了第 ${cell + 1} 格`);
    }
    await shot(page, picture(tag, '火车行进'));
    const mid = view.wins;

    for (let i = 0; i < 12 && !(view.luck === 'train' && !view.summary.includes('开奖')); i += 1) {
      await pump(page);
      view = await lampView(page);
    }
    if (view.luck !== 'train' || view.summary.includes('开奖')) throw new Error(`火车没有结算：${JSON.stringify(view)}`);
    const settled = [...seed.payouts].sort((a, b) => a - b);
    if (view.wins.join(',') !== settled.join(',')) throw new Error(`结算高亮是 ${view.wins.join(',') || '无'}，应得 ${settled.join(',')}`);
    for (const cell of seed.plain) {
      if (view.wins.includes(cell)) throw new Error(`未中的第 ${cell + 1} 格结算后还亮着`);
    }
    for (const cell of mid) {
      if (!view.wins.includes(cell)) throw new Error(`已经亮过的第 ${cell + 1} 格结算后灭了`);
    }
    await shot(page, picture(tag, '火车结算'));
    console.log(`${tag} 火车三帧通过`);
  } finally {
    await context.close();
  }
}

const saves = await buildSaves();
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
    const context = await browser.newContext({ viewport });
    await context.addInitScript((seed) => {
      localStorage.setItem('fmo:v1:slotA', seed.slot);
      localStorage.setItem('fmo:v1:head', seed.head);
      localStorage.setItem('fmo:v1:ui', seed.ui);
      localStorage.setItem('fmo:v1:guide', seed.guide);
      localStorage.setItem('fmo:v1:settings', seed.settings);
    }, saves.apple);
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error('PAGE', error));
    try {
      await page.goto(preview, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid=growth-summary]', { timeout: 20000 });
      const beforeEnter = await page.evaluate(() => {
        const problems = [];
        const bubble = document.querySelector('[data-testid=growth-summary]');
        const next = document.querySelector('[data-testid=growth-next]');
        const label = (next?.textContent ?? '').replace(/\s+/g, '');
        if (!(bubble instanceof HTMLElement)) problems.push('进机台前没有右上角提示');
        if (label !== '去机台') problems.push(`进机台前按钮是「${label}」`);
        if (document.querySelector('[data-testid=machine-board]')) problems.push('还没点去机台，机台页已经打开');
        return problems;
      });
      fail(beforeEnter);
      await shot(page, picture(tag, '进机台前'));

      await page.locator('[data-testid=growth-next]').click();
      await page.waitForSelector('[data-testid=machine-board]', { timeout: 8000 });
      if (!before) {
        const arrived = await page.evaluate(() => {
          const problems = [];
          if (!document.querySelector('[data-testid=machine-board]')) problems.push('点去机台后没有机台页');
          if (document.querySelector('[data-testid=growth-summary]')) problems.push('到达机台后右上角提示还在');
          if (document.querySelector('[data-testid=growth-next]')) problems.push('到达机台后去机台按钮还在');
          if (document.querySelector('[data-testid=bet-reward-preview]')) problems.push('奖盘中央信息框还在');
          const info = document.querySelector('[data-testid=machine-info]');
          const level = info?.querySelector('[data-testid=machine-level]')?.textContent ?? '';
          if (!info?.textContent?.includes('水果机台')) problems.push('机台信息里没有水果机台');
          if (!level.includes('整机') || !level.includes('一级')) problems.push(`整机标识是「${level}」`);
          const stock = document.querySelector('.m35-stock');
          if (stock?.querySelector('[data-testid=machine-level]')) problems.push('整机标识还在存货旁边');
          return problems;
        });
        fail(arrived);
      }
      await shot(page, picture(tag, '进机台后'));

      await page.locator('[data-action=bet-inc][data-arg=apple]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid=bet-apple] .m35-bet-input')?.value === '1');
      if (!before) {
        const bet = await page.evaluate(() => {
          const problems = [];
          if (document.querySelector('.m35-lamp.is-bet')) problems.push('已押分格子还有特效框');
          const input = document.querySelector('[data-testid=bet-apple] .m35-bet-input');
          const value = input instanceof HTMLInputElement ? input.value : '';
          if (value !== '1') problems.push(`苹果押分是「${value}」`);
          const style = input instanceof HTMLElement ? getComputedStyle(input) : null;
          if (!style || style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.fontSize) < 8) {
            problems.push('押分数量看不见');
          }
          return problems;
        });
        fail(bet);
      }
      await shot(page, picture(tag, '押分后'));

      const spinDisabled = await page.locator('[data-testid=spin]').isDisabled();
      if (spinDisabled) throw new Error('启动按钮不可用，开不出中奖');
      if (before) {
        console.log('旧版没有 .m35-lamp.is-win，改为等待机台分变化后的落点灯 .m35-lamp.is-hit');
        const creditBefore = await page.locator('[data-testid=machine-credit-readout]').getAttribute('data-value');
        await page.locator('[data-testid=spin]').click();
        await page.waitForFunction((previous) => {
          const credit = document.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('data-value');
          return credit !== previous && document.querySelector('.m35-lamp.is-hit') instanceof HTMLElement;
        }, creditBefore, { timeout: 8000 });
        const landed = await page.evaluate(() => {
          const hit = document.querySelector('.m35-lamp.is-hit');
          if (!(hit instanceof HTMLElement)) return ['开奖后没有落点灯'];
          if (!(hit.getAttribute('aria-label') ?? '').includes('苹果')) return ['落点不是苹果，没有到中奖画面'];
          if (!document.querySelector('[data-testid=machine-board]')) return ['开奖后不在机台页'];
          return [];
        });
        fail(landed);
      } else {
        const creditBefore = await page.locator('[data-testid=machine-credit-readout]').getAttribute('data-value');
        await page.locator('[data-testid=spin]').click();
        await page.waitForFunction((previous) => {
          const credit = document.querySelector('[data-testid=machine-credit-readout]')?.getAttribute('data-value');
          const summary = document.querySelector('[data-testid=mc-result-summary]')?.textContent ?? '';
          const apple = [...document.querySelectorAll('.m35-lamp.is-win')].some((el) => (el.getAttribute('aria-label') ?? '').includes('苹果'));
          return credit !== previous && !summary.includes('开奖') && apple;
        }, creditBefore, { timeout: 8000 });
        const won = await page.evaluate(() => {
          const problems = [];
          const lamps = [...document.querySelectorAll('.m35-lamp.is-win')];
          if (lamps.length === 0) problems.push('中奖格没有高亮');
          if (document.querySelector('.m35-lamp.is-bet')) problems.push('开奖后已押分格子又出现特效框');
          const apple = document.querySelector('[data-testid=bet-apple] .m35-bet-input');
          if (!(apple instanceof HTMLInputElement) || apple.value !== '1') problems.push('开奖后押分数量不在');
          const hit = lamps.some((el) => (el.getAttribute('aria-label') ?? '').includes('苹果'));
          if (!hit) problems.push(`中奖格不是苹果：${lamps.map((el) => el.getAttribute('aria-label')).join(' | ')}`);
          return problems;
        });
        fail(won);
      }
      await shot(page, picture(tag, '开奖中奖'));
      if (!before) await shot(page, picture(tag, '普通主停'));
      console.log(`${tag} 四处画面通过`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`${tag}：${message}`);
      failures.push(`${tag}：${message}`);
      await shot(page, picture(tag, 'failed')).catch(() => {});
    } finally {
      await context.close();
    }
    if (!before) {
      try {
        await captureGift(browser, viewport, saves.gift);
        await captureTrain(browser, viewport, saves.train);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${tag} 揭晓画面：${message}`);
        failures.push(`${tag} 揭晓画面：${message}`);
      }
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`截图目录 ${outDir}`);
