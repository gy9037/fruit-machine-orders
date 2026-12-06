// 返工组 D：任务页 / 成长页（#209 #255 #269 #279）。
// 1280×720、1440×900、390×844 截图，并核对回看卡片不越界、日常卡标题和进度不断行、
// 回看不换掉任务手机、关闭后焦点回到「回看」。
// 纯键盘走一遍回看，并读 Chromium 可访问性树（CDP）和 aria 快照：回看卡在「任务」对话框里，正文和「关闭」读得到。
// 「卖出水果」日常卡的存档日是 2026-11-25，浏览器时钟固定在当天，跨日运行结果不变。
// 用法：node scripts/capture-rework-d.mjs <预览地址> <输出目录>
// 环境变量：PLAYWRIGHT_MODULE（playwright 包目录，默认 import 'playwright'），CHROME_PATH（浏览器可执行文件）。
// 截图写到参数给出的目录，不进仓库。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-rework-d.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const SHOTS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const FOUR = [
  { width: 390, height: 844 },
  { width: 480, height: 844 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
const REVIEW_VIEWPORTS = [
  ...SHOTS,
  { width: 480, height: 844 },
  { width: 501, height: 844 },
  { width: 520, height: 844 },
  { width: 600, height: 900 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
];
const ACTION_WIDTHS = new Set([390, 480, 501, 520, 600, 768, 1280, 1440]);
const KEYBOARD_VIEWPORTS = [...SHOTS, { width: 480, height: 844 }];
// 「卖出水果」存档写的是 2026-11-25。浏览器时钟固定在当天本地中午，任何一天运行都读到同一个游戏日。
const DAILY_CLOCK = new Date(2026, 10, 25, 12, 0, 0);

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
    const fact = (eventId) => ({ eventId, seq: 1, businessMs: 0 });
    const base = (sessionId, createdOn = today) => {
      const state = domain.createInitialState({ sessionId, seed: [209, 255, 269, 279], config, createdOn });
      state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
      state.flags.firstUpgradeCompleted = true;
      state.flags.tutorialItemId = null;
      state.inventory.items = {};
      state.counters.item = 0;
      state.growth.legacyLifetime = false;
      state.growth.introDismissed = true;
      state.tasks.guide = false;
      return state;
    };
    const pack = (state, writerId, savedAt = Date.now()) => {
      const violations = domain.checkInvariants(state, config);
      if (violations.length > 0) throw new Error(`${writerId}\n${violations.join('\n')}`);
      const env = envelope.buildEnvelope(state, {
        seq: Math.max(1, state.seq), savedAt, gameVersion: '0.0.0',
        writer: { writerId, writerGeneration: 1 },
      });
      const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
      if (!decoded.ok) throw new Error(`${writerId} 存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
      return {
        slot: JSON.stringify(env),
        head: JSON.stringify({ slot: 'A', seq: env.seq }),
        ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
        guide: JSON.stringify({ done: true, skipped: true }),
        settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
      };
    };

    const review = base('rw-d-review');
    review.growth.r1Spin = fact('spin');
    review.growth.r1Goal = fact('goal');
    review.growth.stageR1 = fact('R1');
    review.growth.stageR2 = fact('R2');
    review.growth.stageR3 = fact('R3');
    review.growth.stageR4 = fact('R4');
    review.growth.stageNoticesSeen = ['R4'];
    review.tasks.dailies.legacyOpen = true;

    const spin = base('rw-d-spin');
    spin.growth.r1Spin = fact('spin');

    const daily = base('rw-d-daily', '2026-11-25');
    daily.tasks.guide = true;
    daily.tasks.daily.day = '2026-11-25';
    const scale = config.currency.moneyScale;
    daily.tasks.dailies = {
      ruleVersion: 'dailies-v1',
      day: '2026-11-25',
      stage: 'R1',
      seed: daily.rng,
      cards: [{
        id: 'dy:2026-11-25:1',
        template: 'sell_any',
        target: 2,
        rewardCoins: 1,
        baseline: 0,
        goal: 2 * scale,
      }],
      recentDays: [],
      legacyOpen: false,
      claimed: [],
    };

    const longDaily = structuredClone(daily);
    longDaily.growth.r1Spin = fact('spin');
    longDaily.growth.r1Goal = fact('goal');
    longDaily.growth.stageR1 = fact('R1');
    longDaily.growth.stageR2 = fact('R2');
    longDaily.tasks.dailies.stage = 'R3';
    longDaily.tasks.dailies.cards = [0, 1].map((index) => ({
      id: `dy:2026-11-25:${index + 1}`, template: 'equipped_sale',
      target: 4, rewardCoins: 3, baseline: index * 4 * scale, goal: (index + 1) * 4 * scale,
    }));

    const legacy = base('rw-d-legacy', '2026-11-14');
    legacy.tasks.dailies.legacyOpen = true;
    legacy.tasks.daily.counters.spins = 10;
    const rolled = domain.apply(legacy, {
      type: 'Noop',
      meta: { sessionId: legacy.sessionId, seq: legacy.lastCommandSeq + 1 },
    }, { config, today: '2026-11-15' });
    const legacyState = must(rolled, '日切旧日常').state;

    return {
      review: pack(review, 'rw-d-review'),
      spin: pack(spin, 'rw-d-spin'),
      daily: pack(daily, 'rw-d-daily', DAILY_CLOCK.getTime()),
      longDaily: pack(longDaily, 'rw-d-long-daily', DAILY_CLOCK.getTime()),
      legacy: pack(legacyState, 'rw-d-legacy'),
    };
  } finally {
    await server.close();
  }
}

function measureReview() {
  const card = document.querySelector('[data-testid=growth-stage-notice-review]');
  const phone = document.querySelector('[data-testid=task-phone]');
  const close = document.querySelector('[data-testid=growth-stage-review-close]');
  const title = document.querySelector('[data-testid=growth-stage][data-stage=R4] h3');
  if (!(card instanceof HTMLElement)) return { missing: true };
  const box = card.getBoundingClientRect();
  let closeHit = '无按钮';
  if (close instanceof HTMLElement) {
    const hitBox = close.getBoundingClientRect();
    const node = document.elementFromPoint(hitBox.left + hitBox.width / 2, hitBox.top + hitBox.height / 2);
    closeHit = node instanceof Element && (node === close || close.contains(node))
      ? '点得到'
      : `点到 ${node instanceof Element ? (node.getAttribute('data-testid') || node.tagName) : '无'}`;
  }
  // 回看卡不能压在任务手机上：两块矩形不相交，手机可见区域按 9×9 网格取点，elementFromPoint 都要落在手机里。
  let phoneOverlap = 0;
  let phoneBlocked = 0;
  let phoneSamples = 0;
  let phoneBlocker = '';
  if (phone instanceof HTMLElement) {
    const p = phone.getBoundingClientRect();
    phoneOverlap = Math.max(0, Math.min(box.right, p.right) - Math.max(box.left, p.left)) * Math.max(0, Math.min(box.bottom, p.bottom) - Math.max(box.top, p.top));
    const left = Math.max(0, p.left);
    const right = Math.min(innerWidth, p.right);
    const top = Math.max(0, p.top);
    const bottom = Math.min(innerHeight, p.bottom);
    for (let i = 1; i <= 9; i += 1) {
      for (let j = 1; j <= 9; j += 1) {
        const x = left + (right - left) * i / 10;
        const y = top + (bottom - top) * j / 10;
        const node = document.elementFromPoint(x, y);
        phoneSamples += 1;
        if (!(node instanceof Element) || !phone.contains(node)) {
          phoneBlocked += 1;
          if (!phoneBlocker) phoneBlocker = node instanceof Element ? (node.closest('[data-testid]')?.getAttribute('data-testid') || node.tagName) : '无';
        }
      }
    }
  }
  // 回看卡不藏时，任务板右上「关闭任务与手机」的中心点打到谁。卡留在手机左侧时必须是关闭键自己。
  const boardClose = document.querySelector('[data-testid=quick-orders-close]');
  let boardCloseHit = '无按钮';
  if (boardClose instanceof HTMLElement) {
    const b = boardClose.getBoundingClientRect();
    const node = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    boardCloseHit = node instanceof Element && (node === boardClose || boardClose.contains(node))
      ? '点得到'
      : `点到 ${node instanceof Element ? (node.closest('[data-testid]')?.getAttribute('data-testid') || node.tagName) : '无'}`;
  }
  // 阶段名这项查的是点「回看」后这一行有没有被横着滚走、裁掉。窄屏回看卡按设计压在任务板上，取点时先把卡藏起来。
  const cardVisibility = card.style.visibility;
  card.style.visibility = 'hidden';
  let stage = '无标题';
  if (title instanceof HTMLElement) {
    const text = (title.textContent || '').replace(/\s+/g, '');
    const range = document.createRange();
    range.selectNodeContents(title);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5);
    const inside = rects.length > 0 && rects.every((rect) => rect.left >= -0.5 && rect.right <= innerWidth + 0.5 && rect.top >= -0.5 && rect.bottom <= innerHeight + 0.5);
    const sample = rects[0];
    const node = sample ? document.elementFromPoint(Math.min(innerWidth - 2, Math.max(1, sample.left + 4)), sample.top + sample.height / 2) : null;
    const covered = !(node instanceof Element) || !(node === title || title.contains(node));
    const panel = document.querySelector('.quick-orders');
    const panelBox = panel instanceof HTMLElement ? panel.getBoundingClientRect() : null;
    stage = `${text} ${inside ? '在视口内' : '超出视口'}${card.classList.contains('is-over-board') ? '' : covered ? ' 被挡住' : ' 点得到'} 字${sample ? sample.left.toFixed(0) + '-' + sample.right.toFixed(0) : '无'} 板${panelBox ? panelBox.left.toFixed(0) + '-' + panelBox.right.toFixed(0) : '无'} 命中${node instanceof Element ? (node.getAttribute('data-testid') || node.tagName) : '无'}`;
  }
  card.style.visibility = cardVisibility;
  const placement = card.classList.contains('is-over-board') ? '压在任务板上' : '手机左侧';
  return {
    missing: false,
    vw: innerWidth,
    vh: innerHeight,
    right: box.right,
    left: box.left,
    top: box.top,
    bottom: box.bottom,
    width: box.width,
    overflowRight: box.right - innerWidth,
    overflowLeft: -box.left,
    phoneKeep: phone instanceof HTMLElement && phone === window.__taskPhone ? 'phone' : '',
    closeHit,
    stage,
    phoneOverlap,
    phoneBlocked,
    phoneSamples,
    phoneBlocker,
    placement,
    boardCloseHit,
  };
}

function measureStageActions() {
  const wanted = ['领取', '展开', '回看'];
  const list = document.querySelector('[data-testid=task-list]');
  const cards = [...document.querySelectorAll('[data-testid=growth-stage]')].filter((card) => card.classList.contains('is-ready') || card.classList.contains('is-claimable'));
  const saved = list instanceof HTMLElement ? list.scrollTop : 0;
  const rows = cards.map((card) => {
    if (!(card instanceof HTMLElement)) return null;
    if (list instanceof HTMLElement) list.scrollTop = card.offsetTop - list.offsetTop;
    const cardBox = card.getBoundingClientRect();
    const buttons = [...card.querySelectorAll('.growth-stage-head .task-actions button')];
    const actions = wanted.flatMap((label) => {
      const button = buttons.find((el) => (el.textContent || '').replace(/\s+/g, '') === label);
      if (!(button instanceof HTMLElement)) return [];
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const self = hit instanceof Element && (hit === button || button.contains(hit));
      const overflowRight = box.right - cardBox.right;
      const overflowLeft = cardBox.left - box.left;
      const inside = overflowLeft <= 0.5 && overflowRight <= 0.5 && box.top >= cardBox.top - 0.5 && box.bottom <= cardBox.bottom + 0.5;
      return [{
        label,
        inside,
        self,
        overflowRight,
        overflowLeft,
        marginRight: cardBox.right - box.right,
        hit: hit instanceof Element ? ((hit.textContent || '').replace(/\s+/g, '').slice(0, 6) || hit.tagName) : '无',
      }];
    });
    return {
      stage: card.getAttribute('data-stage') || '',
      ready: card.classList.contains('is-ready'),
      claimable: card.classList.contains('is-claimable'),
      actions,
    };
  }).filter(Boolean);
  if (list instanceof HTMLElement) list.scrollTop = saved;
  return rows;
}

function measurePanelText() {
  const panel = document.querySelector('.task-panel-body');
  const help = document.querySelector('[data-testid=task-help]');
  const tab = document.querySelector('#task-tab-lifetime');
  if (!(panel instanceof HTMLElement) || !(help instanceof HTMLElement)) return { missing: true };
  const panelBox = panel.getBoundingClientRect();
  const helpBox = help.getBoundingClientRect();
  const tabBox = tab instanceof HTMLElement ? tab.getBoundingClientRect() : null;
  return {
    missing: false,
    scrollLeft: panel.scrollLeft,
    listScroll: document.querySelector('[data-testid=task-list]')?.scrollLeft ?? 0,
    helpLeft: helpBox.left,
    helpRight: helpBox.right,
    panelLeft: panelBox.left,
    panelRight: panelBox.right,
    tabText: (tab?.textContent || '').replace(/\s+/g, ''),
    tabLeft: tabBox ? tabBox.left : null,
    tabRight: tabBox ? tabBox.right : null,
  };
}

function measureDaily() {
  const linesOf = (el) => {
    if (!(el instanceof HTMLElement)) return 0;
    const node = [...el.childNodes].find((child) => child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim() !== '');
    const range = document.createRange();
    if (node) range.selectNodeContents(node);
    else range.selectNodeContents(el);
    const tops = new Set();
    for (const rect of range.getClientRects()) {
      if (rect.width > 0.5 && rect.height > 0.5) tops.add(Math.round(rect.top));
    }
    return tops.size || (el.getClientRects().length > 0 ? 1 : 0);
  };
  const card = [...document.querySelectorAll('[data-testid=daily-card]')].find((el) => el.querySelector('h3')?.textContent?.includes('卖出水果'));
  if (!(card instanceof HTMLElement)) return { missing: true };
  const title = card.querySelector('h3');
  const progress = card.querySelector('[data-testid=task-progress]');
  const titleBox = title instanceof HTMLElement ? title.getBoundingClientRect() : null;
  const progressBox = progress instanceof HTMLElement ? progress.getBoundingClientRect() : null;
  return {
    missing: false,
    vw: innerWidth,
    title: title instanceof HTMLElement ? (title.textContent || '').replace(/\s+/g, '') : '',
    progress: progress instanceof HTMLElement ? (progress.textContent || '').replace(/\s+/g, ' ').trim() : '',
    titleLines: linesOf(title),
    progressLines: linesOf(progress),
    titleW: titleBox ? titleBox.width : 0,
    progressW: progressBox ? progressBox.width : 0,
  };
}

async function openGame(browser, save, viewport, fixedTime = null) {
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
  // 只固定 Date，计时器照常走。
  if (fixedTime !== null) await page.clock.setFixedTime(fixedTime);
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
  await page.waitForTimeout(200);
  return { context, page };
}

const activeName = (page) => page.evaluate(() => {
  const el = document.activeElement;
  return el?.getAttribute('data-testid') || el?.id || el?.tagName || '无';
});

/** 只按 Tab（或 Shift+Tab）走到目标，返回按了几次；走不到返回 -1。 */
async function tabTo(page, target, max = 80) {
  for (let n = 0; n <= max; n += 1) {
    if (await activeName(page) === target) return n;
    if (n < max) await page.keyboard.press('Tab');
  }
  return -1;
}

/** Chromium 自己的可访问性树（CDP），不是 Playwright 推算的。按 DOM 节点找回看卡各部分，读角色、名字、是否被忽略和祖先对话框。 */
async function axReview(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('Accessibility.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const backend = async (selector) => {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) return null;
      return (await cdp.send('DOM.describeNode', { nodeId })).node.backendNodeId;
    };
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const byId = new Map(nodes.map((node) => [node.nodeId, node]));
    const value = (node, key) => node?.[key]?.value ?? '';
    const describe = (node) => {
      if (!node) return { found: false };
      const reasons = (node.ignoredReasons || []).map((r) => r.name);
      let dialog = '';
      for (let up = byId.get(node.parentId); up; up = byId.get(up.parentId)) {
        if (value(up, 'role') === 'dialog') { dialog = String(value(up, 'name')); break; }
      }
      const text = node.childIds?.map((id) => byId.get(id)).filter((child) => value(child, 'role') === 'StaticText' && !child.ignored).map((child) => value(child, 'name')).join('') ?? '';
      const focused = node.properties?.some((p) => p.name === 'focused' && p.value?.value === true) === true;
      return { found: true, role: value(node, 'role'), name: String(value(node, 'name')), ignored: node.ignored === true, reasons, dialog, text, focused };
    };
    const at = async (selector) => {
      const id = await backend(selector);
      return describe(id === null ? null : nodes.find((node) => node.backendDOMNodeId === id));
    };
    return {
      card: await at('[data-testid=growth-stage-notice-review]'),
      title: await at('[data-testid=growth-stage-notice-review-title]'),
      body: await at('[data-testid=growth-stage-notice-review-body]'),
      close: await at('[data-testid=growth-stage-review-close]'),
    };
  } finally {
    await cdp.detach();
  }
}

function axLine(label, node) {
  if (!node.found) return `${label} 无节点`;
  return `${label} ${node.role}「${node.name}」${node.ignored ? `被忽略(${node.reasons.join(',')})` : '可读'} 对话框「${node.dialog || '无'}」${node.focused ? ' 有焦点' : ''}${node.text ? ` 文本「${node.text.slice(0, 24)}」` : ''}`;
}

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, `${name}.png`), type: 'png' });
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

function fail(message) {
  console.error(message);
  failures.push(message);
}

try {
  for (const viewport of REVIEW_VIEWPORTS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, saves.review, viewport);
    try {
      await opened.page.locator('[data-testid=quick-order-overlay]').click();
      await opened.page.locator('[data-action=task-tab][data-arg=growth]').click();
      if (ACTION_WIDTHS.has(viewport.width)) {
        const rows = await opened.page.evaluate(measureStageActions);
        const bits = rows.flatMap((row) => row.actions.map((action) => {
          const place = action.self ? '中' : `命中${action.hit}`;
          return `${row.stage}${action.label}余量${action.marginRight.toFixed(1)} ${place}`;
        }));
        console.log(`${tag} 操作键 ${bits.join(' ') || '无'}`);
        const problems = rows.flatMap((row) => row.actions.filter((action) => !action.inside || !action.self).map((action) => `${row.stage}「${action.label}」右出${action.overflowRight.toFixed(1)}px 命中${action.hit}`));
        for (const row of rows) {
          if (row.ready && !row.actions.some((action) => action.label === '展开')) problems.push(`${row.stage} 没有展开`);
          if (row.claimable && !row.actions.some((action) => action.label === '领取')) problems.push(`${row.stage} 可领取但没有领取`);
        }
        if (!rows.some((row) => row.stage === 'R4' && row.actions.some((action) => action.label === '回看'))) problems.push('R4 没有回看');
        if (problems.length > 0) fail(`${tag} 操作键越出卡片：${problems.join('；')}`);
      }
      await opened.page.locator('[data-testid=growth-stage-review]').scrollIntoViewIfNeeded();
      await opened.page.evaluate(() => {
        window.__taskPhone = document.querySelector('[data-testid=task-phone]');
      });
      await opened.page.locator('[data-testid=growth-stage-review]').click();
      await opened.page.waitForSelector('[data-testid=growth-stage-notice-review]', { timeout: 5000 });
      const data = await opened.page.evaluate(measureReview);
      const overflow = data.missing ? null : data.overflowRight;
      console.log(`${tag} 回看 右缘超出 ${data.missing ? '无卡片' : overflow.toFixed(2)}px 左 ${data.missing ? '' : data.left.toFixed(2)} 右 ${data.missing ? '' : data.right.toFixed(2)} 宽 ${data.missing ? '' : data.width.toFixed(2)} 视口 ${data.vw} 关闭 ${data.closeHit || '无'} 阶段 ${data.stage || '无'} 手机身份 ${data.phoneKeep || '丢失'} 位置 ${data.placement || ''} 任务板关闭 ${data.boardCloseHit || ''} 手机相交 ${data.missing ? '' : data.phoneOverlap.toFixed(0)}px² 手机取点被挡 ${data.missing ? '' : `${data.phoneBlocked}/${data.phoneSamples}`}`);
      if (data.missing) fail(`${tag} 没有回看卡`);
      else {
        if (data.overflowRight > 0.5 || data.overflowLeft > 0.5 || data.bottom > data.vh + 0.5 || data.top < -0.5) {
          fail(`${tag} 回看卡越界 右缘 +${data.overflowRight.toFixed(2)}px 左 ${data.left.toFixed(2)} 下 ${data.bottom.toFixed(2)} 视口 ${data.vw}×${data.vh}`);
        }
        if (data.closeHit !== '点得到') fail(`${tag} 关闭按钮不可点（${data.closeHit}）`);
        if (data.phoneKeep !== 'phone') fail(`${tag} 打开回看重建了任务手机`);
        if (data.vw >= 1280 && data.placement !== '手机左侧') fail(`${tag} 桌面宽度下回看卡压到了任务板上（${data.placement}）`);
        if (data.placement === '手机左侧' && data.boardCloseHit !== '点得到') fail(`${tag} 回看卡留在手机左侧，任务板「关闭任务与手机」却被挡（${data.boardCloseHit}）`);
        if (data.phoneOverlap > 0.5 || data.phoneBlocked > 0) {
          fail(`${tag} 回看卡压住任务手机：相交 ${data.phoneOverlap.toFixed(0)}px²，手机取点 ${data.phoneBlocked}/${data.phoneSamples} 被挡（${data.phoneBlocker || '无'}）`);
        }
        if (!String(data.stage).includes('生意有起色') || String(data.stage).includes('超出') || String(data.stage).includes('被挡住')) {
          fail(`${tag} 成长页阶段名被裁：${data.stage}`);
        }
      }
      if (SHOTS.some((item) => item.width === viewport.width && item.height === viewport.height)) {
        await shot(opened.page, `${tag}-review`);
      }
      if (viewport.width === 1280) {
        await opened.page.locator('[data-testid=quick-orders-close]').focus();
        await opened.page.setViewportSize({ width: 390, height: 844 });
        await opened.page.waitForSelector('.task-panel-body[inert]');
        if (await activeName(opened.page) !== 'growth-stage-notice-review-title') fail('缩窄时焦点没有离开被遮挡的任务板');
        await opened.page.setViewportSize(viewport);
        await opened.page.waitForSelector('.task-panel-body:not([inert])');
        await opened.page.locator('[data-testid=quick-orders-close]').focus();
        if (await activeName(opened.page) !== 'quick-orders-close') fail('放宽后任务板无法重新聚焦');
      }
      await opened.page.locator('[data-testid=growth-stage-review-close]').click();
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice-review]') === null);
      const active = await opened.page.evaluate(() => document.activeElement?.getAttribute('data-testid') || document.activeElement?.tagName || '无');
      console.log(`${tag} 关闭后焦点 ${active}`);
      if (active !== 'growth-stage-review') fail(`${tag} 关闭后焦点在 ${active}`);
      const stageVisible = await opened.page.locator('[data-testid=growth-stage][data-stage=R4] h3').evaluate((heading) => {
        const range = document.createRange();
        range.selectNodeContents(heading);
        const rect = range.getBoundingClientRect();
        return heading.contains(document.elementFromPoint(rect.left + 4, rect.top + rect.height / 2));
      });
      if (!stageVisible) fail(`${tag} 关闭回看后阶段标题仍不可见`);
      const phoneStill = await opened.page.evaluate(() => document.querySelector('[data-testid=task-phone]') === window.__taskPhone ? 'phone' : '');
      if (phoneStill !== 'phone') fail(`${tag} 关闭回看后任务手机被换掉`);
      await opened.page.locator('[data-testid=growth-stage-review]').click();
      await opened.page.waitForSelector('[data-testid=growth-stage-notice-review]', { timeout: 5000 });
      await opened.page.keyboard.press('Escape');
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice-review]') === null && document.querySelector('[data-testid=quick-orders-dialog]') === null);
      if (await activeName(opened.page) !== 'quick-order-overlay') fail(`${tag} Esc 后焦点没有回到任务入口`);
      await opened.page.keyboard.press('Enter');
      await opened.page.waitForSelector('[data-testid=quick-orders-dialog]');
      if (await activeName(opened.page) !== 'quick-orders-title' || await opened.page.locator('.growth-stage-notice.is-review').count()) {
        fail(`${tag} Esc 后重开任务板时回看或焦点未复位`);
      }
      console.log(`${tag} Esc 关闭后回到入口；重开任务板后焦点在标题`);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      await shot(opened.page, `${tag}-review-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  // PR #306 复核：纯键盘走一遍回看，并读 Chromium 可访问性树。回看卡要在 aria-modal 任务对话框里，
  // 打开时焦点进卡片标题，正文和「关闭」不被模态范围忽略；关闭后焦点回到「回看」。
  for (const viewport of KEYBOARD_VIEWPORTS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, saves.review, viewport);
    const { page } = opened;
    try {
      const toEntry = await tabTo(page, 'quick-order-overlay');
      if (toEntry < 0) throw new Error(`${tag} 键盘 Tab 走不到任务入口`);
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-testid=quick-orders-dialog]', { timeout: 5000 });
      const opening = await activeName(page);
      const toTabs = await tabTo(page, 'task-tab-beginner');
      if (toTabs < 0) throw new Error(`${tag} 键盘 Tab 走不到任务页签`);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('#task-tab-growth[aria-selected=true]', { timeout: 5000 });
      const toReview = await tabTo(page, 'growth-stage-review');
      if (toReview < 0) throw new Error(`${tag} 键盘 Tab 走不到「回看」`);
      const layout = await page.evaluate(() => {
        const box = (sel) => {
          const el = document.querySelector(sel);
          if (!(el instanceof HTMLElement)) return '无';
          const r = el.getBoundingClientRect();
          return `${r.left.toFixed(1)},${r.top.toFixed(1)} ${r.width.toFixed(1)}×${r.height.toFixed(1)}`;
        };
        return `任务板 ${box('.quick-orders')} 手机 ${box('[data-testid=task-phone]')}`;
      });
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-testid=growth-stage-notice-review]', { timeout: 5000 });
      const afterOpen = await activeName(page);
      const ax = await axReview(page);
      const snapshot = await page.getByRole('dialog', { name: '任务' }).ariaSnapshot();
      const regionLines = snapshot.split('\n');
      const start = regionLines.findIndex((line) => line.includes('region') && line.includes('（回看）'));
      const regionSnap = start < 0 ? '（对话框快照里没有回看区域）' : regionLines.slice(start, start + 6).join('\n');
      console.log(`${tag} 键盘 Tab×${toEntry} 到任务入口，Enter 后焦点 ${opening}；Tab×${toTabs} 到页签，→→ 到成长；Tab×${toReview} 到回看；${layout}`);
      console.log(`${tag} 可访问性树 ${axLine('卡片', ax.card)}；${axLine('标题', ax.title)}；${axLine('正文', ax.body)}；${axLine('关闭', ax.close)}`);
      console.log(`${tag} aria 快照（任务对话框内）\n${regionSnap}`);
      if (await page.locator('.growth-stage-notice.is-over-board').count()) {
        for (const [key, region] of [['Shift+Tab', '.task-phone'], ['Tab', '.is-review'], ['Tab', '.task-phone'], ['Shift+Tab', '.is-review']]) {
          await page.keyboard.press(key);
          const focused = await page.evaluate((expectedRegion) => {
            const el = document.activeElement;
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return { name: el.dataset.testid || el.id || el.tagName, visible: el.contains(hit) && el.closest(expectedRegion) !== null };
          }, region);
          console.log(`${tag} ${key} 焦点 ${focused.name} 可见 ${focused.visible}`);
          if (!focused.visible) fail(`${tag} ${key} 焦点被遮挡：${focused.name}`);
        }
        // 通过真实关闭和重开恢复初始标题焦点，再验原来的正向路径。
        await page.locator('[data-testid=growth-stage-review-close]').press('Enter');
        await page.locator('[data-testid=growth-stage-review]').press('Enter');
      }
      await page.keyboard.press('Tab');
      const afterTab = await activeName(page);
      const cardBox = await page.evaluate(measureReview);
      let afterClose = '未关闭';
      let dialogStill = 1;
      if (afterTab === 'growth-stage-review-close') {
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice-review]') === null, null, { timeout: 5000 });
        afterClose = await activeName(page);
        dialogStill = await page.locator('[data-testid=quick-orders-dialog]').count();
      }
      console.log(`${tag} 键盘 Enter 打开回看后焦点 ${afterOpen}；Tab 到 ${afterTab}；Enter 关闭后焦点 ${afterClose}，任务对话框 ${dialogStill ? '仍开着' : '已关'}；回看卡 左 ${cardBox.missing ? '无' : cardBox.left.toFixed(1)} 宽 ${cardBox.missing ? '' : cardBox.width.toFixed(1)}`);
      if (opening !== 'quick-orders-title') fail(`${tag} 打开任务板后焦点在 ${opening}`);
      if (afterOpen !== 'growth-stage-notice-review-title') fail(`${tag} 打开回看后焦点在 ${afterOpen}，不在回看卡标题`);
      if (afterTab !== 'growth-stage-review-close') fail(`${tag} 回看卡标题后 Tab 到 ${afterTab}，不是「关闭」`);
      if (afterClose !== 'growth-stage-review') fail(`${tag} 关闭回看后焦点在 ${afterClose}`);
      if (dialogStill !== 1) fail(`${tag} 关闭回看时把任务对话框也关了`);
      for (const [label, node] of [['卡片', ax.card], ['标题', ax.title], ['正文', ax.body], ['关闭', ax.close]]) {
        if (!node.found || node.ignored) fail(`${tag} 读屏够不到回看${label}：${axLine(label, node)}`);
        else if (node.dialog !== '任务') fail(`${tag} 回看${label}不在「任务」对话框里：${axLine(label, node)}`);
      }
      if (ax.card.found && (ax.card.role !== 'region' || !ax.card.name.includes('（回看）'))) fail(`${tag} 回看卡不是带名字的区域：${axLine('卡片', ax.card)}`);
      if (ax.body.found && ax.body.text.trim() === '') fail(`${tag} 回看正文没有可读文本`);
      if (ax.close.found && (ax.close.role !== 'button' || ax.close.name !== '关闭')) fail(`${tag} 关闭键名字不对：${axLine('关闭', ax.close)}`);
      if (!ax.title.found || !ax.title.focused) fail(`${tag} 可访问性树里回看标题没有焦点：${axLine('标题', ax.title)}`);
      if (start < 0 || !regionSnap.includes('button "关闭"')) fail(`${tag} aria 快照里回看区域缺正文或关闭键`);
      if (cardBox.missing || cardBox.overflowLeft > 0.5 || cardBox.overflowRight > 0.5 || cardBox.top < -0.5 || cardBox.bottom > cardBox.vh + 0.5) fail(`${tag} 键盘打开的回看卡越界`);
      if (afterClose === 'growth-stage-review' && SHOTS.some((item) => item.width === viewport.width && item.height === viewport.height)) {
        await page.keyboard.press('Enter');
        await page.waitForSelector('[data-testid=growth-stage-notice-review]', { timeout: 5000 });
        await shot(page, `${tag}-review-keyboard`);
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      await shot(page, `${tag}-review-keyboard-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  const longGame = await openGame(browser, saves.longDaily, { width: 390, height: 844 }, DAILY_CLOCK);
  try {
    await longGame.page.locator('[data-testid=quick-order-overlay]').click();
    await longGame.page.locator('[data-action=task-tab][data-arg=daily]').click();
    const title = longGame.page.getByRole('heading', { name: '卖掉配装产出的果（第 2 张）', exact: true });
    const row = longGame.page.locator('[data-testid=daily-card]').filter({ has: title });
    const progress = row.getByText('第 1 张完成后开始算', { exact: true });
    await row.scrollIntoViewIfNeeded();
    const visibleLines = (element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => {
        const y = rect.top + rect.height / 2;
        const visible = [rect.left + 1, rect.right - 1].every((x) => element.contains(document.elementFromPoint(x, y)));
        return { left: rect.left, right: rect.right, visible };
      });
    };
    for (const text of [title, progress]) {
      const lines = await text.evaluate(visibleLines);
      const label = await text.innerText();
      console.log('390x844', label, JSON.stringify(lines));
      if (!lines.length || lines.some((line) => !line.visible)) fail(`390x844「${label}」有文字被裁`);
    }
    await shot(longGame.page, '390x844-long-daily');
  } finally {
    await longGame.context.close();
  }

  for (const viewport of SHOTS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, saves.daily, viewport, DAILY_CLOCK);
    try {
      const today = await opened.page.evaluate(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      });
      console.log(`${tag} 日常卡 浏览器日期 ${today}`);
      if (today !== '2026-11-25') fail(`${tag} 固定时钟没生效，浏览器日期 ${today}`);
      await opened.page.locator('[data-testid=quick-order-overlay]').click();
      await opened.page.locator('[data-action=task-tab][data-arg=daily]').click();
      await opened.page.waitForSelector('[data-testid=daily-card]', { timeout: 5000 });
      const data = await opened.page.evaluate(measureDaily);
      console.log(`${tag} 日常卡 「${data.title || '无'}」 ${data.titleLines ?? 0} 行；「${data.progress || '无'}」 ${data.progressLines ?? 0} 行`);
      if (data.missing) fail(`${tag} 没有卖出水果日常卡`);
      else {
        if (data.title !== '卖出水果') fail(`${tag} 标题是「${data.title}」`);
        if (data.progress !== '0 / 2 币') fail(`${tag} 进度是「${data.progress}」`);
        if (data.titleLines !== 1) fail(`${tag} 「卖出水果」断成 ${data.titleLines} 行`);
        if (data.progressLines !== 1) fail(`${tag} 「0 / 2 币」断成 ${data.progressLines} 行`);
      }
      await shot(opened.page, `${tag}-daily`);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      await shot(opened.page, `${tag}-daily-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  for (const viewport of FOUR) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, saves.spin, viewport);
    try {
      await opened.page.locator('[data-testid=quick-order-overlay]').click();
      await opened.page.locator('[data-action=task-tab][data-arg=growth]').click();
      await opened.page.waitForSelector('[data-growth-task=r1-spin]', { timeout: 5000 });
      const text = (await opened.page.locator('[data-growth-task=r1-spin]').innerText()).replace(/\s+/g, ' ');
      const keptLines = await opened.page.locator('[data-growth-task=r1-spin]').evaluate((el, phrase) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const value = node.textContent || '';
          const at = value.indexOf(phrase);
          if (at >= 0) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + phrase.length);
            const tops = new Set();
            for (const rect of range.getClientRects()) {
              if (rect.width > 0.5 && rect.height > 0.5) tops.add(Math.round(rect.top));
            }
            return tops.size;
          }
          node = walker.nextNode();
        }
        return 0;
      }, '已记下');
      console.log(`${tag} 开机条件 ${text} 「已记下」${keptLines} 行`);
      if (!text.includes('1/1局') || !text.includes('已记下')) fail(`${tag} 没有「1/1局 · 已记下」：${text}`);
      if (text.includes('已记下一局')) fail(`${tag} 仍显示「已记下一局」：${text}`);
      if (keptLines !== 1) fail(`${tag} 「已记下」跨了 ${keptLines} 行`);
      await shot(opened.page, `${tag}-spin`);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      await shot(opened.page, `${tag}-spin-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  for (const viewport of FOUR) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, saves.legacy, viewport);
    try {
      await opened.page.locator('[data-testid=quick-order-overlay]').click();
      await opened.page.locator('#task-tab-lifetime').click();
      const selected = await opened.page.locator('#task-tab-lifetime').getAttribute('aria-selected');
      const claim = opened.page.locator('[data-testid=legacy-daily] [data-action=task-claim]');
      const count = await claim.count();
      let hit = '无按钮';
      if (count > 0) {
        hit = await claim.first().evaluate((el) => {
          const box = el.getBoundingClientRect();
          const node = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return node instanceof Element && (node === el || el.contains(node)) ? '点得到' : `点到 ${node instanceof Element ? (node.getAttribute('data-testid') || node.tagName) : '无'}`;
        });
      }
      const fit = await opened.page.evaluate(measurePanelText);
      const helpInside = !fit.missing && fit.helpLeft >= fit.panelLeft - 1 && fit.helpRight <= fit.panelRight + 1;
      const tabInside = fit.tabLeft !== null && fit.tabLeft >= fit.panelLeft - 1 && fit.tabRight <= fit.panelRight + 1;
      console.log(`${tag} 旧版任务选中 ${selected} 领取按钮 ${count} ${hit} 正文 scroll ${fit.missing ? '无' : fit.scrollLeft.toFixed(1)}/${fit.listScroll.toFixed(1)} 说明 ${fit.missing ? '' : fit.helpLeft.toFixed(0) + '-' + fit.helpRight.toFixed(0)} 板 ${fit.missing ? '' : fit.panelLeft.toFixed(0) + '-' + fit.panelRight.toFixed(0)} 页签 ${fit.tabText}`);
      if (selected !== 'true') fail(`${tag} 旧版任务没有被选中`);
      if (count < 1 || hit !== '点得到') fail(`${tag} 旧日常领取按钮不可达（${hit}）`);
      if (fit.missing || fit.scrollLeft > 1 || fit.listScroll > 1 || !helpInside) {
        fail(`${tag} 任务板正文被横向滚动：scroll ${fit.scrollLeft} 说明 ${fit.helpLeft}-${fit.helpRight} 板 ${fit.panelLeft}-${fit.panelRight}`);
      }
      if (!tabInside || !fit.tabText.includes('旧版任务')) fail(`${tag} 「旧版任务」页签不在板内`);
      await shot(opened.page, `${tag}-legacy`);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      await shot(opened.page, `${tag}-legacy-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`失败 ${failures.length} 项`);
  for (const message of failures) console.error(`- ${message}`);
  process.exit(1);
}
console.log('截图脚本通过');
