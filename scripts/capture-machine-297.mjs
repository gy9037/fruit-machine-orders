// #297：机台页五处调整的实走截图。1280×720 和 1440×900。
// 进机台前（右上角「去机台」）、点进去之后、押分后、开奖中奖。每张截图前断言，失败退出非 0。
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
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'machine-297', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
    console.log(`存档机台分 ${credit === null ? '旧扣注' : credit.whole}，下一停 apple_big_1`);
    return {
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
        await page.locator('[data-testid=spin]').click();
        await page.waitForSelector('.m35-lamp.is-win', { timeout: 8000 });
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
      console.log(`${tag} 四处画面通过`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`${tag}：${message}`);
      failures.push(`${tag}：${message}`);
      await shot(page, picture(tag, 'failed')).catch(() => {});
    } finally {
      await context.close();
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
