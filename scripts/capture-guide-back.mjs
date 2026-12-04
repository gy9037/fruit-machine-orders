// #147 #148 #184：首抽结束（试启动之后）的「先回店铺」引导卡贴着真实顶部「返回店铺」。
// 断言两种窗口下卡片矩形与返回键矩形的最短距离不超过 16 CSS 像素，卡片不盖住返回键和其他真实热点，
// 返回键与跳过引导的 elementFromPoint 落在自己身上。390×844 同样断言。
// 用法：node scripts/capture-guide-back.mjs <预览地址> <输出目录>
// 截图只写到参数给出的目录，不进仓库。退出码 0 才算过。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-guide-back.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const MAX_DISTANCE = 16;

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
    const entry = typeof exp === 'string' ? exp : (exp?.import ?? exp?.default ?? pkg.module ?? pkg.main ?? 'index.mjs');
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
    const pack = (state, guide) => {
      const violations = domain.checkInvariants(state, config);
      if (violations.length > 0) throw new Error(violations.join('\n'));
      const env = envelope.buildEnvelope(state, {
        seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
        writer: { writerId: 'guide-back', writerGeneration: 1 },
      });
      return {
        slot: JSON.stringify(env),
        head: JSON.stringify({ slot: 'A', seq: env.seq }),
        ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
        settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
        guide: JSON.stringify({ session: state.sessionId, ...guide }),
      };
    };
    const fresh = domain.createInitialState({ sessionId: 'guide-back-try', seed: [184, 11, 25, 1], config, createdOn: today });
    let state = domain.createInitialState({ sessionId: 'guide-back-spin', seed: [184, 11, 25, 2], config, createdOn: today });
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
    if ((state.inventory.fruits.apple ?? 0) < 20) throw new Error('教学首抽没有落成 20 个苹果');
    return {
      trial: pack(fresh, { machineStartTried: true }),
      spin: pack(state, {}),
    };
  } finally {
    await server.close();
  }
}

function measureInPage() {
  const readFact = (el) => {
    const valued = el.matches('[data-value], [aria-label]') ? el : el.querySelector('[data-value], [aria-label]');
    const fromAttr = valued?.getAttribute('data-value') || valued?.getAttribute('aria-label') || '';
    if (fromAttr !== '') return fromAttr.replace(/\s+/g, ' ').trim();
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  };
  const edge = (a, b) => {
    const dx = Math.max(0, Math.max(a.left - (b.left + b.width), b.left - (a.left + a.width)));
    const dy = Math.max(0, Math.max(a.top - (b.top + b.height), b.top - (a.top + a.height)));
    return Math.hypot(dx, dy);
  };
  const hits = (a, b) => a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top;
  const guide = document.querySelector('[data-testid=guide]');
  const card = document.querySelector('[data-guide-card]');
  const back = document.querySelector('[data-testid=global-back]');
  if (!(guide instanceof HTMLElement) || !(card instanceof HTMLElement) || !(back instanceof HTMLElement)) {
    return { missing: true };
  }
  const c = rectOf(card);
  const b = rectOf(back);
  const samples = [];
  for (const px of [0.2, 0.5, 0.8]) {
    for (const py of [0.2, 0.5, 0.8]) {
      const x = b.left + b.width * px;
      const y = b.top + b.height * py;
      const el = document.elementFromPoint(x, y);
      samples.push(el?.closest?.('[data-testid=global-back]') === back);
    }
  }
  const skip = document.querySelector('[data-action=guide-skip]');
  const skipRect = skip instanceof HTMLElement ? rectOf(skip) : null;
  const skipHit = skipRect === null ? false : document.elementFromPoint(skipRect.left + skipRect.width / 2, skipRect.top + skipRect.height / 2)?.closest?.('[data-action=guide-skip]') === skip;
  const covered = [];
  for (const el of document.querySelectorAll('button, a[href], summary, input, select, textarea, [role="button"]')) {
    if (!(el instanceof HTMLElement) || el === back || el.closest('[data-testid=guide]')) continue;
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
    const r = rectOf(el);
    if (r.width < 2 || r.height < 2) continue;
    if (hits(c, r)) {
      covered.push(el.getAttribute('data-testid') || readFact(el).slice(0, 24));
    }
  }
  return {
    missing: false,
    step: guide.getAttribute('data-guide-step'),
    title: card.querySelector('h2')?.textContent ?? '',
    target: guide.getAttribute('data-guide-target'),
    clean: guide.getAttribute('data-guide-clean'),
    dist: edge(c, b),
    coversBack: hits(c, b),
    backSamples: samples.filter(Boolean).length,
    backSampleCount: samples.length,
    skipHit,
    skipCovered: skipRect !== null && hits(c, skipRect),
    covered,
    card: { x: c.left, y: c.top, w: c.width, h: c.height },
    back: { x: b.left, y: b.top, w: b.width, h: b.height },
  };
}

function assertNear(data, label) {
  const problems = [];
  if (data.missing) problems.push('没有引导卡或返回键');
  else {
    if (data.dist > MAX_DISTANCE) problems.push(`最短距离 ${data.dist.toFixed(2)}px，超过 ${MAX_DISTANCE}`);
    if (data.coversBack) problems.push('引导卡盖住返回键');
    if (data.backSamples !== data.backSampleCount) problems.push(`返回键采样 ${data.backSamples}/${data.backSampleCount} 没有落在键上`);
    if (!data.skipHit) problems.push('跳过引导的中心点没有落在跳过键上');
    if (data.skipCovered) problems.push('引导卡盖住跳过引导');
    if (data.covered.length > 0) problems.push(`盖住其他热点：${data.covered.join('、')}`);
    if (data.clean !== 'true') problems.push('引导卡被藏起来了');
  }
  const line = data.missing
    ? '缺失'
    : `步骤 ${data.step}「${data.title}」距离 ${data.dist.toFixed(2)}px 卡 ${data.card.x.toFixed(1)},${data.card.y.toFixed(1)} ${data.card.w.toFixed(1)}×${data.card.h.toFixed(1)} 键 ${data.back.x.toFixed(1)},${data.back.y.toFixed(1)} ${data.back.w.toFixed(1)}×${data.back.h.toFixed(1)} 采样 ${data.backSamples}/${data.backSampleCount}`;
  console.log(`${label} ${line}`);
  if (problems.length > 0) throw new Error(`${label}：${problems.join('；')}`);
}

/**
 * 私有美术下热点外框是整张场景，clip-path 才是可点形状，外框中心会落到别的 .scene-contour-target 上。
 * 在外框里取样，只点 elementFromPoint 确实落在该热点上、且四周也在形状内的点。
 */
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
  const still = await page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.closest(`[data-testid="${p.id}"]`) != null, { ...point, id: testid });
  if (!still) throw new Error(`点 (${Math.round(point.x)}, ${Math.round(point.y)}) 在点击前已经不在 ${testid} 上`);
  console.log(`点 ${testid} 于 ${point.x.toFixed(1)},${point.y.toFixed(1)}`);
  await page.mouse.click(point.x, point.y);
}

async function openMachine(browser, save, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error.message));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=quick-machine]', { timeout: 20000 });
  await page.evaluate(() => document.fonts?.ready);
  await page.locator('[data-testid=quick-machine]').click();
  await page.waitForSelector('[data-testid=machine-board]', { timeout: 10000 });
  await page.waitForTimeout(400);
  return { context, page };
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
  for (const [name, expectStep, expectTitle] of [
    ['spin', 'go-inventory', '先回店铺'],
    ['trial', 'machine-needs-open', '还有些问题，需要再拆开看看'],
  ]) {
    for (const viewport of WINDOWS) {
      const label = `${name} ${viewport.width}×${viewport.height}`;
      const opened = await openMachine(browser, saves[name], viewport);
      try {
        const data = await opened.page.evaluate(measureInPage);
        if (!data.missing && data.step !== expectStep) throw new Error(`${label}：步骤是 ${data.step}，期望 ${expectStep}`);
        if (!data.missing && data.title !== expectTitle) throw new Error(`${label}：标题是 ${data.title}，期望 ${expectTitle}`);
        if (!data.missing && data.target !== '[data-testid=global-back]') throw new Error(`${label}：目标是 ${data.target}`);
        assertNear(data, label);
        const file = join(outDir, `${name}-${viewport.width}x${viewport.height}.png`);
        await opened.page.screenshot({ path: file });
        console.log(`${label} 截图 ${file}`);
        if (name === 'spin' && viewport.width === 1280) {
          await opened.page.locator('[data-testid=global-back]').click();
          await opened.page.waitForSelector('[data-testid=page-scene]', { timeout: 10000 });
          const backHome = await opened.page.evaluate(() => {
            const guide = document.querySelector('[data-testid=guide]');
            return {
              step: guide?.getAttribute('data-guide-step') ?? '',
              target: guide?.getAttribute('data-guide-target') ?? '',
            };
          });
          console.log(`${label} 点返回店铺后 步骤 ${backHome.step} 目标 ${backHome.target}`);
          if (backHome.step !== 'go-inventory' || !backHome.target.includes('hs-warehouse')) {
            throw new Error(`${label}：返回店铺后引导变成 ${backHome.step} ${backHome.target}`);
          }
        }
        if (name === 'trial' && viewport.width === 1280) {
          await opened.page.locator('[data-testid=global-back]').click();
          await opened.page.waitForFunction(() => document.querySelector('[data-testid=guide]')?.getAttribute('data-guide-step') === 'open-workshop');
          await clickSceneHotspot(opened.page, 'hs-workshop');
          await opened.page.waitForSelector('[data-testid=page-workshop]', { timeout: 10000 });
          const workshop = await opened.page.evaluate(() => document.querySelector('[data-testid=guide]')?.getAttribute('data-guide-step') ?? '');
          console.log(`${label} 重入工作台后步骤 ${workshop}`);
          if (!workshop.startsWith('drive-')) throw new Error(`${label}：重入工作台后步骤是 ${workshop}`);
        }
        if (name === 'spin' && viewport.width === 1440) {
          await opened.page.locator('[data-action=guide-skip]').click();
          await opened.page.waitForTimeout(200);
          const gone = await opened.page.evaluate(() => document.querySelector('[data-testid=guide]') === null);
          console.log(`${label} 跳过引导后引导层消失 ${gone}`);
          if (!gone) throw new Error(`${label}：跳过引导后引导层还在`);
        }
      } finally {
        await opened.context.close();
      }
    }
  }
} finally {
  await browser.close();
}
