// #280：拍水果机奖励按实际所得。1280×720 和 1440×900。
// 左侧奖品一览、押分预览上的数字必须与展示模块算出的结果一致；面板文字不小于 14 CSS px，不溢出。
// 用法：node scripts/capture-machine-280.mjs <预览地址> <输出目录>
// 截图写到参数给出的目录，不进仓库。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-machine-280.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
const AWARD_ORDER = ['bar', 'seven', 'star', 'bell', 'watermelon', 'papaya', 'orange', 'apple'];
const TODAY = '2026-11-17';
const LEGEND = '灯上数字是按现在押分命中可得，上局所得看上局收获';

function awardIds(config) {
  const rank = (id) => {
    const index = AWARD_ORDER.indexOf(id);
    return index < 0 ? AWARD_ORDER.length : index;
  };
  return config.machine.symbols.map((symbol) => symbol.id).sort((a, b) => rank(a) - rank(b));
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
    settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
  };
}

async function loadGame() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  try {
    const domain = await server.ssrLoadModule('/src/domain/index.ts');
    const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
    const previewMod = await server.ssrLoadModule('/src/ui/reward-preview.ts');
    const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
    const validated = domain.validateConfig(raw);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    return { domain, envelope, previewMod, config: validated.config };
  } finally {
    await server.close();
  }
}

function baseState(domain, config, sessionId) {
  const state = domain.createInitialState({ sessionId, seed: [280, 11, 17, 1], config, createdOn: TODAY });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.tutorialItemId = null;
  state.flags.firstUpgradeCompleted = true;
  state.inventory.items = {};
  state.counters.item = 0;
  state.growth.introDismissed = true;
  state.growth.legacyLifetime = true;
  state.tasks.guide = false;
  state.tasks.dailies.legacyOpen = false;
  return state;
}

function send(domain, config, state, body) {
  const next = domain.apply(state, {
    ...body,
    meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
  }, { config, today: TODAY });
  return must(next, body.type).state;
}

function seedStop(domain, config, state, cellId) {
  const weights = domain.currentModifiers(state, config).weights;
  const index = config.machine.cells.findIndex((cell) => cell.id === cellId);
  if (index < 0) throw new Error(`未知格位 ${cellId}`);
  let rng = state.rng;
  for (let i = 0; i < 100_000; i += 1) {
    const draw = domain.pickWeighted(rng, weights);
    if (draw.value === index) return { ...state, rng };
    rng = draw.rng;
  }
  throw new Error(`找不到 ${cellId} 的种子`);
}

function finish(domain, envelope, config, state, id) {
  const text = JSON.stringify(envelope.buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: id, writerGeneration: 1 },
  }));
  const decoded = envelope.decodeEnvelope(text, { config });
  if (!decoded.ok) throw new Error(`${id} 存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
  return { save: pack(envelope, state, id), state: decoded.state ?? state };
}

/** 灯面应写的数字：每盏已押灯按当前押分、组件和旧尾数的单灯命中可得（与 UI 紧凑写法相同，只有单一数量时才写）。 */
function lampTexts(previewMod, config, state) {
  const out = {};
  for (const cell of config.machine.cells) {
    if (cell.symbolId === null || (state.machine.bets[cell.symbolId] ?? 0) <= 0) continue;
    const live = previewMod.cellReward(config, state, cell.index).live.filter((amount) => amount.qty > 0);
    if (live.length === 1) out[String(cell.index)] = `${live[0].qty}${live[0].unit}`;
  }
  return out;
}

function withBet(state, symbolId, delta) {
  const next = structuredClone(state);
  next.machine.bets = { ...next.machine.bets, [symbolId]: Math.max(0, (next.machine.bets[symbolId] ?? 0) + delta) };
  return next;
}

function expectLines(previewMod, config, state) {
  const panel = Object.fromEntries(awardIds(config).map((id) => [
    id,
    previewMod.referenceTierLine(previewMod.symbolTiers(config, state, id)),
  ]));
  const preview = previewMod.betHitLines(config, state, awardIds(config)).map((line) => line.text);
  return { panel, preview, luck: previewMod.LUCK_TOTAL_NOTE };
}

async function buildSaves() {
  const { domain, envelope, previewMod, config } = await loadGame();
  const bet = (sessionId) => {
    let state = baseState(domain, config, sessionId);
    state = send(domain, config, state, { type: 'SetBet', symbolId: 'apple', amount: 1 });
    state = send(domain, config, state, { type: 'SetBet', symbolId: 'bell', amount: 2 });
    state = send(domain, config, state, { type: 'InsertCoins', amountMinor: 500 });
    return state;
  };
  const settle = (sessionId, cellId) => {
    let state = seedStop(domain, config, bet(sessionId), cellId);
    state = send(domain, config, state, { type: 'StartSpin' });
    state = send(domain, config, state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    return state;
  };
  const settleSymbol = (sessionId, symbolId, amount, cellId, insert) => {
    let state = baseState(domain, config, sessionId);
    state = send(domain, config, state, { type: 'SetBet', symbolId, amount });
    state = seedStop(domain, config, state, cellId);
    state = send(domain, config, state, { type: 'InsertCoins', amountMinor: insert });
    state = send(domain, config, state, { type: 'StartSpin' });
    state = send(domain, config, state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    return state;
  };
  const mixedTrain = () => {
    let state = baseState(domain, config, 'm280-train');
    state.machine = {
      ...state.machine,
      level: 2,
      upgradeTxnId: 'train-mixed-280',
      ruleProfile: 'mixed',
      bets: { ...state.machine.bets, apple: 1, papaya: 1 },
    };
    state.growth = { ...state.growth, machineLevelPeak: 2 };
    state = send(domain, config, state, { type: 'InsertCoins', amountMinor: 500 });
    state.rng = domain.createRng([123, 267, 3, 1]);
    state = send(domain, config, state, { type: 'StartSpin' });
    const grant = state.machine.pendingSpin.fruitGrant;
    if (grant.apple !== 32 || grant.papaya !== 30) throw new Error(`混合火车入库不是苹果 32、木瓜 30：${JSON.stringify(grant)}`);
    if (JSON.stringify(state.machine.pendingSpin.rule?.train?.route) !== JSON.stringify([4, 5, 6])) {
      throw new Error(`混合火车路线不是 [4,5,6]：${JSON.stringify(state.machine.pendingSpin.rule?.train?.route)}`);
    }
    state = send(domain, config, state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    return state;
  };
  const carriedOrange = () => {
    let state = baseState(domain, config, 'm280-carry');
    state.inventory.remainders = { ...state.inventory.remainders, orange: 20 };
    state = send(domain, config, state, { type: 'SetBet', symbolId: 'orange', amount: 1 });
    state = seedStop(domain, config, state, 'orange_small');
    state = send(domain, config, state, { type: 'InsertCoins', amountMinor: 100 });
    state = send(domain, config, state, { type: 'StartSpin' });
    state = send(domain, config, state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    return state;
  };
  const residue = () => {
    let state = baseState(domain, config, 'm280-residue');
    const def = config.items.find((item) => item.id === 'efficiency');
    const id = 'it_000001';
    state.inventory.items[id] = {
      id, defId: 'efficiency', kind: def.kind, quality: def.qualityId,
      location: 'installed', slot: 'slot_1',
      source: { kind: 'box', boxId: 'bx_000000' },
      upgrade: { pathId: 'efficiency', level: 3 },
    };
    state.machine.slots.slot_1 = id;
    state.counters.item = 1;
    state = send(domain, config, state, { type: 'SetBet', symbolId: 'bell', amount: 1 });
    state = seedStop(domain, config, state, 'bell_big_1');
    state = send(domain, config, state, { type: 'InsertCoins', amountMinor: 185 });
    state = send(domain, config, state, { type: 'StartSpin' });
    state = send(domain, config, state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    return state;
  };
  const scenes = {
    unset: baseState(domain, config, 'm280-unset'),
    bet: bet('m280-bet'),
    apple: settle('m280-apple', 'apple_big_1'),
    points: settle('m280-points', 'bell_big_1'),
    orange: settleSymbol('m280-orange', 'orange', 1, 'orange_small', 100),
    carry: carriedOrange(),
    train: mixedTrain(),
    residue: residue(),
  };
  const packed = {};
  const expected = {};
  for (const [name, state] of Object.entries(scenes)) {
    const done = finish(domain, envelope, config, state, name);
    packed[name] = done.save;
    expected[name] = { ...expectLines(previewMod, config, done.state), lamps: lampTexts(previewMod, config, done.state) };
  }
  // #311：改押、调回原值、再减押时，每一步灯面应写的数字都按当时押分重算，不读上局快照。
  expected.adjust = {};
  for (const [name, symbolId] of [['orange', 'orange'], ['train', 'apple'], ['residue', 'bell']]) {
    const state = finish(domain, envelope, config, scenes[name], name).state;
    expected.adjust[name] = {
      settled: lampTexts(previewMod, config, state),
      raised: lampTexts(previewMod, config, withBet(state, symbolId, 1)),
      lowered: lampTexts(previewMod, config, withBet(state, symbolId, -1)),
    };
  }
  const appleCell = config.machine.cells.find((cell) => cell.symbolId === 'apple' && cell.multiplier === 5);
  const ruleView = previewMod.cellReward(config, scenes.bet, appleCell.index);
  expected.rule = {
    ...expected.bet,
    dialog: `押 1 分停在 ×${appleCell.multiplier} 格 → ${previewMod.rewardJoin(ruleView.reference)}`,
    live: `下一局押 1 分停在 ×${appleCell.multiplier} 格 → ${previewMod.rewardJoin(ruleView.live)}`,
  };
  return { packed, expected };
}

function measureScript(expected) {
  const problems = [];
  const fold = (value) => (value ?? '').replace(/\s+/g, '');
  const panel = document.querySelector('[data-testid=mc-rewards]');
  const preview = document.querySelector('[data-testid=bet-reward-preview]');
  if (!(panel instanceof HTMLElement)) {
    problems.push('奖品一览不在页面上');
    return problems;
  }
  for (const [id, line] of Object.entries(expected.panel)) {
    const cell = panel.querySelector(`[data-award="${id}"]`);
    const text = fold(cell?.textContent);
    if (!text.includes(fold(line))) problems.push(`奖品一览 ${id} 不是「${line}」，页面是「${cell?.textContent?.trim() ?? '缺'}」`);
  }
  // #297 去掉了灯环中央的押分预览框。框还在时仍核对原文案；不在时跳过。
  if (preview instanceof HTMLElement) {
    const shown = [...preview.querySelectorAll('[data-symbol]')].map((el) => el.textContent?.trim() ?? '');
    if (expected.preview.length === 0) {
      if (!preview.textContent?.includes('尚未押分')) problems.push('未押时预览没有写尚未押分');
      if (shown.length !== 0) problems.push(`未押仍列出 ${shown.join('、')}`);
    } else if (shown.join('\n') !== expected.preview.join('\n')) {
      problems.push(`押分预览不一致\n页面：${shown.join(' | ')}\n模块：${expected.preview.join(' | ')}`);
    }
    if (!preview.textContent?.includes(expected.luck)) problems.push('预览缺少 LUCK 合计说明');
  }
  if (!panel.textContent?.includes('每押 1 分 · 不含组件和尾数')) problems.push(`奖品一览板头是「${panel.querySelector('.m35-panel-head')?.textContent?.trim() ?? ''}」`);
  const titleSize = Number.parseFloat(getComputedStyle(panel.querySelector('.m35-panel-head h2')).fontSize);
  const noteSize = Number.parseFloat(getComputedStyle(panel.querySelector('.m35-reward-note, .m35-panel-head > span')).fontSize);
  const main = panel.querySelector('.m35-reward-main');
  const unit = panel.querySelector('.m35-reward-unit, .m35-reward-main em');
  const mainSize = main instanceof HTMLElement ? Number.parseFloat(getComputedStyle(main).fontSize) : 0;
  const unitSize = unit instanceof HTMLElement ? Number.parseFloat(getComputedStyle(unit).fontSize) : 0;
  if (!(titleSize > mainSize && mainSize > unitSize && unitSize + 0.1 >= noteSize - 0.1 && noteSize < titleSize)) {
    problems.push(`奖品一览字号不是标题 ${titleSize} > 数字 ${mainSize} > 单位 ${unitSize}，说明 ${noteSize}`);
  }
  const hits = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  if (preview instanceof HTMLElement) {
    const previewBox = preview.getBoundingClientRect();
    const cabinet = document.querySelector('[data-testid=machine]');
    if (cabinet instanceof HTMLElement) {
      const cab = cabinet.getBoundingClientRect();
      if (previewBox.left < cab.left - 1 || previewBox.right > cab.right + 1 || previewBox.top < cab.top - 1 || previewBox.bottom > cab.bottom + 1) {
        problems.push('押分预览超出机台框');
      }
    }
    for (const el of document.querySelectorAll('.m35-bet, [data-testid=machine-harvest-readout], [data-testid=machine-credit-readout]')) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      if (hits(previewBox, rect)) problems.push(`押分预览压到 ${el.getAttribute('data-testid') || el.className}`);
    }
    for (const panelEl of document.querySelectorAll('.m35-panel')) {
      const outer = panelEl.getBoundingClientRect();
      const style = getComputedStyle(panelEl);
      const top = Number.parseFloat(style.borderTopWidth) || 0;
      const right = Number.parseFloat(style.borderRightWidth) || 0;
      const bottom = Number.parseFloat(style.borderBottomWidth) || 0;
      const left = Number.parseFloat(style.borderLeftWidth) || 0;
      const inner = { left: outer.left + left, top: outer.top + top, right: outer.right - right, bottom: outer.bottom - bottom };
      const overlaps = hits(previewBox, outer);
      const inside = previewBox.left >= inner.left - 0.5 && previewBox.top >= inner.top - 0.5 && previewBox.right <= inner.right + 0.5 && previewBox.bottom <= inner.bottom + 0.5;
      if (overlaps && !inside) problems.push(`押分预览压到${panelEl.className}的边框`);
    }
  }
  for (const root of [panel, preview].filter((el) => el instanceof HTMLElement)) {
    const box = root.getBoundingClientRect();
    if (box.width < 8 || box.height < 8) problems.push(`${root.getAttribute('data-testid')} 没有可见盒子`);
    if (root.scrollWidth > root.clientWidth + 1 || root.scrollHeight > root.clientHeight + 1) {
      problems.push(`${root.getAttribute('data-testid')} 溢出 ${root.scrollWidth}×${root.scrollHeight} > ${root.clientWidth}×${root.clientHeight}`);
    }
    const nodes = [...root.querySelectorAll('*')];
    for (const el of nodes) {
      if (!(el instanceof HTMLElement)) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const hasText = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (!hasText) continue;
      const size = Number.parseFloat(style.fontSize);
      if (root === preview && size < 14) problems.push(`${el.tagName}.${el.className} ${size}px「${el.textContent?.trim().slice(0, 24)}」`);
    }
  }
  const rewardBox = panel.getBoundingClientRect();
  const rewardStyle = getComputedStyle(panel);
  const rewardInner = {
    left: rewardBox.left + (Number.parseFloat(rewardStyle.borderLeftWidth) || 0),
    top: rewardBox.top + (Number.parseFloat(rewardStyle.borderTopWidth) || 0),
    right: rewardBox.right - (Number.parseFloat(rewardStyle.borderRightWidth) || 0),
    bottom: rewardBox.bottom - (Number.parseFloat(rewardStyle.borderBottomWidth) || 0),
  };
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width < 1 || rect.height < 1) continue;
      if (rect.left < rewardInner.left - 0.5 || rect.right > rewardInner.right + 0.5 || rect.top < rewardInner.top - 0.5 || rect.bottom > rewardInner.bottom + 0.5) {
        problems.push(`奖品一览文字「${node.textContent.trim().slice(0, 16)}」超出板子内容区`);
      }
    }
  }
  const gainValue = document.querySelector('[data-testid=mc-result-gain] b');
  if (gainValue instanceof HTMLElement) {
    const rows = [...gainValue.querySelectorAll('span')];
    const targets = rows.length > 0 ? rows : [gainValue];
    for (const el of targets) {
      if (!(el instanceof HTMLElement)) continue;
      const gainStyle = getComputedStyle(el);
      const line = Number.parseFloat(gainStyle.lineHeight);
      const gainHeight = el.getBoundingClientRect().height;
      if (Number.isFinite(line) && line > 0 && gainHeight > line * 1.25) {
        problems.push(`本局所得栏折成多行 ${Math.round(gainHeight)}px > ${Math.round(line)}px「${el.textContent?.trim() ?? ''}」`);
      }
    }
  }
  return problems;
}

async function openMachine(page) {
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=quick-machine], [data-testid=hs-machine]', { timeout: 20000 });
  const quick = page.locator('[data-testid=quick-machine]').first();
  if (await quick.count()) await quick.click();
  else await page.locator('[data-testid=hs-machine]').first().click();
  await page.waitForSelector('[data-testid=mc-rewards]', { timeout: 10000 });
  await page.waitForTimeout(250);
}

async function shoot(page, file, expected) {
  const problems = await page.evaluate(measureScript, expected);
  await page.screenshot({ path: file });
  return problems;
}

const { packed, expected } = await buildSaves();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
mkdirSync(outDir, { recursive: true });
const shots = [
  ['unset', '未押'],
  ['bet', '押苹果1铃铛2'],
  ['apple', '结算苹果'],
  ['points', '结算积分'],
  ['orange', '结算橘子'],
  ['carry', '尾数橘子8个'],
  ['train', '混合火车'],
  ['residue', '节能三级积分'],
];
const ownFailures = [];
const priorFailures = [];
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    for (const [name, label] of shots) {
      const context = await browser.newContext({ viewport });
      await context.addInitScript((seed) => {
        localStorage.setItem('fmo:v1:slotA', seed.slot);
        localStorage.setItem('fmo:v1:head', seed.head);
        localStorage.setItem('fmo:v1:ui', seed.ui);
        localStorage.setItem('fmo:v1:guide', seed.guide);
        localStorage.setItem('fmo:v1:settings', seed.settings);
      }, packed[name]);
      const page = await context.newPage();
      page.on('pageerror', (error) => console.error('PAGE', error));
      try {
        await openMachine(page);
        const file = join(outDir, `${tag}-${label}.png`);
        const problems = await shoot(page, file, expected[name]);
        if (name === 'apple') {
          const text = await page.locator('[data-testid=mc-result-summary]').textContent();
          if (!text?.includes('苹果 +20 个')) problems.push(`苹果结算文案是「${text}」`);
        }
        if (name === 'points') {
          const text = await page.locator('[data-testid=mc-result-point-value]').textContent();
          const summary = await page.locator('[data-testid=mc-result-summary]').textContent();
          if (text?.trim() !== '机台积分 +40 分') problems.push(`积分结算文案是「${text}」`);
          if (!summary?.includes('机台积分 +')) problems.push(`积分局大字是「${summary}」`);
        }
        if (name === 'carry') {
          const shown = await page.evaluate(() => {
            const lamp = [...document.querySelectorAll('.m35-lamp')].find((el) => {
              const text = el.getAttribute('aria-label') ?? '';
              return text.includes('本局落点') && text.includes('橘子');
            });
            return {
              yield: lamp?.querySelector('.m35-lamp-yield')?.textContent ?? '',
              mult: lamp?.querySelector('.m35-lamp-inner-mult')?.textContent ?? '',
              label: lamp?.getAttribute('aria-label') ?? '',
            };
          });
          const gain = await page.locator('[data-testid=mc-result-gain]').textContent();
          const digits = await page.locator('[data-testid=machine-harvest-readout]').getAttribute('data-value');
          if (shown.mult !== '×3') problems.push(`小橘子倍率标是「${shown.mult}」`);
          const carryCell = await page.evaluate(() => [...document.querySelectorAll('.m35-lamp')].find((el) => (el.getAttribute('aria-label') ?? '').includes('本局落点'))?.getAttribute('data-cell-index') ?? '');
          const want = expected.carry.lamps[carryCell] ?? '';
          if (shown.yield !== want || want === '8个') problems.push(`小橘子灯上可见数字是「${shown.yield}」，应为下一次命中可得「${want}」，不是上局 8个`);
          if (!shown.label.includes('上局得橘子 8 个')) problems.push(`尾数橘子落点提示是「${shown.label}」`);
          if (!gain?.includes('橘子 +8 个')) problems.push(`尾数橘子所得栏是「${gain}」`);
          if (digits !== '0008') problems.push(`尾数橘子数码 data-value 是「${digits}」`);
        }
        if (name === 'orange') {
          const label = await page.evaluate(() => [...document.querySelectorAll('.m35-lamp')].map((el) => el.getAttribute('aria-label') ?? '').find((text) => text.includes('本局落点') && text.includes('橘子')) ?? '');
          if (!label.includes('上局得橘子 7 个')) problems.push(`橘子落点提示是「${label}」`);
          if (label.includes('上局得橘子 8 个') || label.includes('本局押 1 分得橘子 8 个')) problems.push('橘子落点把下一局的 8 个写成了上局');
          const gain = await page.locator('[data-testid=mc-result-gain]').textContent();
          if (!gain?.includes('橘子 +7 个')) problems.push(`橘子所得栏是「${gain}」`);
          const digits = await page.locator('[data-testid=machine-harvest-readout]').getAttribute('data-value');
          if (digits !== '0007') problems.push(`橘子数码 data-value 是「${digits}」`);
        }
        if (name === 'residue') {
          const label = await page.evaluate(() => [...document.querySelectorAll('.m35-lamp')].map((el) => el.getAttribute('aria-label') ?? '').find((text) => text.includes('本局落点') && text.includes('铃铛')) ?? '');
          const gain = await page.locator('[data-testid=mc-result-gain]').textContent();
          const digits = await page.locator('[data-testid=machine-harvest-readout]').getAttribute('data-value');
          const credit = await page.locator('[data-testid=machine-credit-readout]').getAttribute('data-value');
          const head = await page.locator('[data-testid=mc-rewards] .m35-panel-head').textContent();
          const summary = await page.locator('[data-testid=mc-result-summary]').textContent();
          if (!summary?.includes('机台积分 +')) problems.push(`积分局大字是「${summary}」`);
          if (!label.includes('上局得机台积分 21 分')) problems.push(`零头积分落点提示是「${label}」`);
          if (!label.includes('另有零头 0.05 币存进机台')) problems.push(`零头积分落点没有零头句：「${label}」`);
          if (label.includes('上局得机台积分 22 分')) problems.push('零头积分仍把整分差 22 写成上局积分');
          const residue = await page.locator('[data-testid=mc-result-residue]').textContent();
          const ledNote = await page.locator('[data-testid=harvest-residue]').textContent();
          if (!gain?.includes('机台积分 +21 分')) problems.push(`零头积分所得栏是「${gain}」`);
          if (residue?.trim() !== '另有零头 0.05 币存进机台') problems.push(`收获卡零头句是「${residue}」`);
          if (ledNote?.trim() !== '另有零头 0.05 币存进机台') problems.push(`数码屏零头句是「${ledNote}」`);
          if (digits !== '0021') problems.push(`零头积分数码 data-value 是「${digits}」`);
          if (credit !== '0022') problems.push(`可用机台分 data-value 是「${credit}」`);
          if (head?.includes('押分预览')) problems.push(`奖表仍指向押分预览：「${head}」`);
          if (!head?.includes(LEGEND)) problems.push(`奖表图例是「${head}」`);
          const bellYield = await page.evaluate(() => {
            const lamp = [...document.querySelectorAll('.m35-lamp')].find((el) => {
              const text = el.getAttribute('aria-label') ?? '';
              return text.includes('本局落点') && text.includes('铃铛');
            });
            return { text: lamp?.querySelector('.m35-lamp-yield')?.textContent ?? '', index: lamp?.getAttribute('data-cell-index') ?? '' };
          });
          if (bellYield.text !== expected.residue.lamps[bellYield.index]) problems.push(`铃铛灯上可见数字是「${bellYield.text}」，应为下一次命中可得「${expected.residue.lamps[bellYield.index]}」`);
        }
        const fit = await page.evaluate(() => {
          const problems = [];
          const shown = {};
          for (const lamp of document.querySelectorAll('.m35-lamp')) {
            const index = lamp.getAttribute('data-cell-index') ?? '';
            const yieldEl = lamp.querySelector('.m35-lamp-yield');
            const text = yieldEl?.textContent ?? '';
            shown[index] = text;
            if (!(yieldEl instanceof HTMLElement) || !text.trim()) continue;
            const box = lamp.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(yieldEl);
            for (const rect of range.getClientRects()) {
              if (rect.width < 1 || rect.height < 1) continue;
              const left = box.left - rect.left;
              const right = rect.right - box.right;
              const top = box.top - rect.top;
              const bottom = rect.bottom - box.bottom;
              if (left > 0.5 || right > 0.5 || top > 0.5 || bottom > 0.5) {
                problems.push(`灯 ${index}「${text}」越出灯格 左${left.toFixed(1)} 右${right.toFixed(1)} 上${top.toFixed(1)} 下${bottom.toFixed(1)}，灯格 ${box.width.toFixed(1)}×${box.height.toFixed(1)}`);
              }
            }
          }
          return { problems, shown };
        });
        if (fit.problems.length > 0) ownFailures.push(`${tag} ${label} 灯格几何：${fit.problems.join('；')}`);
        if (name === 'train') {
          const trainProblems = [];
          for (const index of ['4', '5', '6']) {
            if (fit.shown[index] !== expected.train.lamps[index]) trainProblems.push(`灯 ${index} 可见数字是「${fit.shown[index] ?? ''}」，应为单灯命中可得「${expected.train.lamps[index] ?? ''}」`);
          }
          if (fit.shown['4'] !== '20个') trainProblems.push(`苹果 ×5 灯押 1 分命中可得应为 20个，页面是「${fit.shown['4'] ?? ''}」`);
          const whole = Object.entries(fit.shown).filter(([, text]) => text === '32个' || text.includes('、'));
          if (whole.length > 0) trainProblems.push(`整局合计或多果出现在灯上：${whole.map(([index, text]) => `${index}「${text}」`).join('、')}`);
          if (trainProblems.length > 0) ownFailures.push(`${tag} ${label} 逐灯所得：${trainProblems.join('；')}`);
        }
        if (problems.length > 0) priorFailures.push(`${tag} ${label}：${problems.join('；')}`);
        if (problems.length === 0 && fit.problems.length === 0 && !(name === 'train' && ownFailures.some((line) => line.startsWith(`${tag} ${label}`)))) console.log(`通过 ${tag} ${label} → ${file}`);
      } finally {
        await context.close();
      }
    }
    const context = await browser.newContext({ viewport });
    await context.addInitScript((seed) => {
      localStorage.setItem('fmo:v1:slotA', seed.slot);
      localStorage.setItem('fmo:v1:head', seed.head);
      localStorage.setItem('fmo:v1:ui', seed.ui);
      localStorage.setItem('fmo:v1:guide', seed.guide);
      localStorage.setItem('fmo:v1:settings', seed.settings);
    }, packed.bet);
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error('PAGE', error));
    try {
      await openMachine(page);
      await page.locator('.m35-reward-cell[data-arg=apple]').click();
      await page.waitForSelector('[data-testid=dialog]', { timeout: 5000 });
      const dialog = await page.locator('[data-testid=dialog]').innerText();
      const problems = [];
      if (!dialog.includes(expected.rule.dialog)) problems.push(`规则弹窗没有「${expected.rule.dialog}」`);
      if (!dialog.includes(expected.rule.live)) problems.push(`规则弹窗没有「${expected.rule.live}」`);
      if (!dialog.includes('每押 1 分花')) problems.push('规则弹窗没有每押 1 分花多少币');
      if (!dialog.includes('奖励价值 ÷ 果价 = 个数')) problems.push('规则弹窗没有果价换算句');
      if (dialog.includes('币机台积分')) problems.push('规则弹窗仍写币机台积分');
      const file = join(outDir, `${tag}-规则弹窗.png`);
      await page.screenshot({ path: file });
      if (problems.length > 0) priorFailures.push(`${tag} 规则弹窗：${problems.join('；')}`);
      else console.log(`通过 ${tag} 规则弹窗 → ${file}`);
    } finally {
      await context.close();
    }
    // #304 / #311：上局入库后从正常入口加押、调回原值、减押、清押。每一步灯面都只写当时押分的命中可得，与模块重算逐灯相同。
    const lampsNow = (page) => page.evaluate(() => {
      const out = {};
      const problems = [];
      for (const lamp of document.querySelectorAll('.m35-lamp')) {
        const index = lamp.getAttribute('data-cell-index') ?? '';
        const el = lamp.querySelector('.m35-lamp-yield');
        out[index] = { text: el?.textContent ?? '', kind: el?.getAttribute('data-yield-kind') ?? '', label: lamp.getAttribute('aria-label') ?? '' };
        if (!(el instanceof HTMLElement) || !(el.textContent ?? '').trim()) continue;
        const box = lamp.getBoundingClientRect();
        const own = el.getBoundingClientRect();
        if (own.left < box.left - 0.5 || own.right > box.right + 0.5 || own.top < box.top - 0.5 || own.bottom > box.bottom + 0.5) problems.push(`灯 ${index}「${el.textContent}」越出灯格`);
        if (el.scrollWidth > el.clientWidth + 1) problems.push(`灯 ${index}「${el.textContent}」被截断`);
      }
      return { lamps: out, problems, head: document.querySelector('[data-testid=mc-rewards] .m35-panel-head')?.textContent ?? '', gain: document.querySelector('[data-testid=mc-result-gain]')?.textContent ?? '' };
    });
    /** 页面灯面与模块重算逐灯比对；有数字就要有图例，没有就不出图例；不能出现 settled。 */
    const compare = (step, seen, want, problems) => {
      const shown = Object.fromEntries(Object.entries(seen.lamps).filter(([, lamp]) => lamp.text).map(([index, lamp]) => [index, lamp.text]));
      if (JSON.stringify(shown) !== JSON.stringify(want)) problems.push(`${step}：灯面 ${JSON.stringify(shown)}，应为 ${JSON.stringify(want)}`);
      const odd = Object.entries(seen.lamps).filter(([, lamp]) => lamp.text && lamp.kind !== 'preview');
      if (odd.length > 0) problems.push(`${step}：有非当前命中可得的灯 ${odd.map(([index, lamp]) => `${index}(${lamp.kind})`).join('、')}`);
      const legend = seen.head.includes(LEGEND);
      if (legend !== Object.keys(want).length > 0) problems.push(`${step}：奖表图例「${seen.head}」`);
      problems.push(...seen.problems.map((line) => `${step}：${line}`));
    };
    const adjustScenes = [
      { name: 'orange', label: '橘子', cell: '11', settled: '7个', pastLabel: '上局得橘子 7 个', gain: '橘子 +7 个', symbol: 'orange' },
      { name: 'train', label: '混合火车', cell: '4', settled: '32个', pastLabel: '上局整局得', gain: '苹果 +32 个', symbol: 'apple' },
      { name: 'residue', label: '节能三级积分', cell: '1', settled: '21分', pastLabel: '上局得机台积分 21 分', gain: '机台积分 +21 分', symbol: 'bell' },
    ];
    for (const scene of adjustScenes) {
      const want = expected.adjust[scene.name];
      const adjust = await browser.newContext({ viewport });
      await adjust.addInitScript((seed) => {
        localStorage.setItem('fmo:v1:slotA', seed.slot);
        localStorage.setItem('fmo:v1:head', seed.head);
        localStorage.setItem('fmo:v1:ui', seed.ui);
        localStorage.setItem('fmo:v1:guide', seed.guide);
        localStorage.setItem('fmo:v1:settings', seed.settings);
      }, packed[scene.name]);
      const page = await adjust.newPage();
      page.on('pageerror', (error) => console.error('PAGE', error));
      const problems = [];
      const checkLabel = (step, seen) => {
        const label = seen.lamps[scene.cell]?.label ?? '';
        if (!label.includes(scene.pastLabel) || label.includes('本局得') || label.includes('本局整局得')) problems.push(`${step}：中奖格读屏「${label}」`);
        if (!seen.gain.includes(scene.gain)) problems.push(`${step}：结果卡「${seen.gain}」`);
      };
      try {
        await openMachine(page);
        const before = await lampsNow(page);
        compare('上局入库', before, want.settled, problems);
        checkLabel('上局入库', before);
        await page.screenshot({ path: join(outDir, `${tag}-304-${scene.label}-1上局入库.png`) });

        await page.locator(`[data-action=bet-inc][data-arg=${scene.symbol}]`).click();
        await page.waitForTimeout(120);
        const raised = await lampsNow(page);
        compare('加押后', raised, want.raised, problems);
        checkLabel('加押后', raised);
        await page.screenshot({ path: join(outDir, `${tag}-304-${scene.label}-2加押预览.png`) });

        await page.locator(`[data-action=bet-dec][data-arg=${scene.symbol}]`).click();
        await page.waitForTimeout(120);
        const back = await lampsNow(page);
        compare('调回原值', back, want.settled, problems);
        checkLabel('调回原值', back);
        if (back.lamps[scene.cell]?.text === scene.settled && want.settled[scene.cell] !== scene.settled) problems.push(`调回原值：中奖格切回上局「${scene.settled}」`);
        await page.screenshot({ path: join(outDir, `${tag}-304-${scene.label}-3调回原值.png`) });

        await page.locator(`[data-action=bet-dec][data-arg=${scene.symbol}]`).click();
        await page.waitForTimeout(120);
        const lowered = await lampsNow(page);
        compare('减押后', lowered, want.lowered, problems);
        checkLabel('减押后', lowered);
        await page.screenshot({ path: join(outDir, `${tag}-304-${scene.label}-4减押预览.png`) });

        // 单押一种时减押已到 0，「清空」键会变回「上次」。先加回上局押分，再用清空键清押。
        await page.locator(`[data-action=bet-inc][data-arg=${scene.symbol}]`).click();
        await page.waitForTimeout(120);
        await page.locator('[data-testid=bets-clear]').click();
        await page.waitForTimeout(120);
        const cleared = await lampsNow(page);
        compare('清押后', cleared, {}, problems);
        if (cleared.lamps[scene.cell]?.label.includes('下一局')) problems.push(`清押后：中奖格读屏「${cleared.lamps[scene.cell]?.label}」`);
        checkLabel('清押后', cleared);
        await page.screenshot({ path: join(outDir, `${tag}-304-${scene.label}-5清押.png`) });
        const at = (seen) => seen.lamps[scene.cell]?.text || '空';
        console.log(`#304 ${tag} ${scene.label}：上局入库（结果卡 ${scene.gain}）中奖格 ${at(before)} → 加押 ${at(raised)} → 调回原值 ${at(back)} → 减押 ${at(lowered)} → 清押 灯上 ${Object.values(cleared.lamps).filter((lamp) => lamp.text).length} 个数字`);
      } finally {
        await adjust.close();
      }
      if (problems.length > 0) ownFailures.push(`${tag} #304 ${scene.label}：${problems.join('；')}`);
      else console.log(`通过 ${tag} #304 ${scene.label} 改押与调回`);
    }
  }
} finally {
  await browser.close();
}

writeFileSync(join(outDir, 'expected.json'), `${JSON.stringify(expected, null, 2)}\n`);
console.log(ownFailures.length > 0 ? `本单断言失败：\n${ownFailures.join('\n')}` : '本单断言：通过');
console.log(priorFailures.length > 0 ? `既有检查失败：\n${priorFailures.join('\n')}` : '既有检查：通过');
if (ownFailures.length > 0 || priorFailures.length > 0) process.exit(1);
console.log(`截图目录 ${outDir}`);
