// #267：拍整机升级、规则档、被拒的切换、火车演出和吃灯结果。
// 每张图检查外框、不溢出、按钮对比度不低于 4.5、面板不压场景热区、面板未被裁掉、不压机台控件（含存货）、可见文字无内部名。
// 展开那张只查未裁、对比度和内部名。减少动态的时长必须小于同一次运行里正常火车的五分之一。有一项不过就非 0 退出。
// 用法：node scripts/capture-growth-267.mjs <预览地址> <输出目录>
// 公开资源即可。私有资源那遍不在这里跑。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-growth-267.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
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
  throw new Error(`${label} 失败：${result?.reason ?? result?.failure ?? 'unknown'} ${result?.detail ?? ''}`);
}

function legacy(domain, config) {
  const state = domain.createInitialState({ sessionId: 'growth-267', seed: [267, 4, 1, 1], config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.inventory.items = {};
  state.counters.item = 0;
  state.flags.tutorialItemId = null;
  state.flags.firstUpgradeCompleted = true;
  state.growth.legacyLifetime = true;
  state.growth.introDismissed = true;
  state.tasks.guide = true;
  return state;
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
    settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: false }),
    decoded,
  };
}

function apply(domain, state, config, body) {
  const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config });
  return must(result, body.type).state;
}

function equip(domain, state, config, specs) {
  const items = { ...state.inventory.items };
  const slots = { ...state.machine.slots };
  let counter = state.counters.item;
  for (const spec of specs) {
    counter += 1;
    const id = `it_${String(counter).padStart(6, '0')}`;
    const def = config.items.find((row) => row.id === spec.defId);
    items[id] = {
      id, defId: def.id, kind: def.kind, quality: def.qualityId,
      location: 'installed', slot: spec.slot, source: { kind: 'box', boxId: 'bx_000000' },
      upgrade: spec.upgrade,
    };
    slots[spec.slot] = id;
  }
  return { ...state, inventory: { ...state.inventory, items }, machine: { ...state.machine, slots }, counters: { ...state.counters, item: counter } };
}

function until(domain, base, config, pred) {
  for (let seed = 1; seed <= 6000; seed++) {
    const rng = domain.createRng([seed, 267, 9, 1]);
    const drawn = domain.startSpin({ ...base, rng }, config);
    if (!drawn.ok || !pred(drawn.state.machine.pendingSpin)) continue;
    return apply(domain, { ...base, rng }, config, { type: 'StartSpin' });
  }
  throw new Error('没有抽到需要的火车或吃灯');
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
    const gap = legacy(domain, config);
    gap.growth.paidFruitBaseMinor = 4000;
    gap.wallet = { ...gap.wallet, cash: 1000 };
    gap.ledgerOpeningCash = 1000;
    gap.ledger = [];
    let ready = legacy(domain, config);
    ready.growth.paidFruitBaseMinor = 4000;
    ready = apply(domain, ready, config, { type: 'UpgradeMachine', txnId: 'shot-ready' });
    const refused = equip(domain, ready, config, [
      { defId: 'bar_focus', upgrade: { pathId: 'bar_focus', level: 3 }, slot: 'slot_1' },
      { defId: 'bulk', upgrade: { pathId: 'bulk', level: 3 }, slot: 'slot_2' },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 1 }, slot: 'slot_3' },
    ]);
    let armed = legacy(domain, config);
    armed.growth.paidFruitBaseMinor = 4000;
    armed.growth.machineLevelPeak = 2;
    armed = apply(domain, armed, config, { type: 'UpgradeMachine', txnId: 'shot-train' });
    armed = apply(domain, armed, config, { type: 'SetRuleProfile', profile: 'mixed' });
    armed = {
      ...armed,
      machine: { ...armed.machine, credit: { value: { num: 5_000_000, den: 1 } }, bets: { ...armed.machine.bets, apple: 1 } },
    };
    let trainReady = null;
    for (let seed = 1; seed <= 6000 && trainReady === null; seed++) {
      const rng = domain.createRng([seed, 267, 9, 1]);
      const drawn = domain.startSpin({ ...armed, rng }, config);
      if (drawn.ok && drawn.state.machine.pendingSpin?.luck?.playId === 'train') trainReady = { ...armed, rng };
    }
    if (trainReady === null) throw new Error('没有可在界面上启动的火车');
    const trainPending = apply(domain, trainReady, config, { type: 'StartSpin' });
    const trainDone = apply(domain, trainPending, config, { type: 'CompleteSpin', spinId: trainPending.machine.pendingSpin.spinId });
    const eatPending = until(domain, armed, config, (pending) => pending.luck?.playId === 'eat');
    const eatDone = apply(domain, eatPending, config, { type: 'CompleteSpin', spinId: eatPending.machine.pendingSpin.spinId });
    const saves = {
      gap: pack(envelope, gap, config, 'growth-267-gap'),
      ready: pack(envelope, ready, config, 'growth-267-ready'),
      refused: pack(envelope, refused, config, 'growth-267-refused'),
      train: pack(envelope, trainReady, config, 'growth-267-train'),
      trainDone: pack(envelope, trainDone, config, 'growth-267-train-done'),
      eat: pack(envelope, eatDone, config, 'growth-267-eat'),
    };
    for (const [name, save] of Object.entries(saves)) {
      if (!save.decoded.ok) throw new Error(`${name} 存档无法读回：${save.decoded.failure} ${save.decoded.detail}`);
      const violations = domain.checkInvariants(save.decoded.state, config);
      if (violations.length > 0) throw new Error(`${name}\n${violations.join('\n')}`);
      delete save.decoded;
    }
    return saves;
  } finally {
    await server.close();
  }
}

/**
 * 插画舞台的热区是盖满舞台的透明按钮，clip-path 才是可点形状。
 * 外框中心会落到别的轮廓里；缩放后贴着外框的点又会差一像素点到父级。
 * 在外框里按网格取样，只留自身和四周都落在该热区上的点，再点最靠近这团点中心的一个。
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
  await page.mouse.click(point.x, point.y);
}

async function open(browser, save, viewport, settings) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, { ...save, settings: settings ?? save.settings });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await clickSceneHotspot(page, 'hs-machine');
  try {
    await page.waitForSelector('[data-testid=machine-growth]', { timeout: 10000 });
  } catch (error) {
    const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400);
    throw new Error(`点开机台后没有进入机台页。页面：${text}`, { cause: error });
  }
  return { context, page };
}

async function audit(page) {
  return page.evaluate(() => {
    const problems = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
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
    const boxOf = (rect) => ({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
    const inside = (box, name) => {
      if (box.w < 1 || box.h < 1) {
        problems.push(`${name} 没有外框`);
        return;
      }
      if (box.x < -1 || box.y < -1 || box.x + box.w > vw + 1 || box.y + box.h > vh + 1) {
        problems.push(`${name} 外框超出视口 (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.w)}×${Math.round(box.h)}，视口 ${vw}×${vh})`);
      }
    };
    const intersects = (a, b) => a.w > 1 && b.w > 1 && a.h > 1 && b.h > 1 && a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
    const panel = document.querySelector('[data-testid=machine-growth]');
    if (!panel) problems.push('没有整机面板');
    else {
      const panelBox = boxOf(panel.getBoundingClientRect());
      inside(panelBox, '整机面板');
      if (panel.scrollHeight > panel.clientHeight + 1) problems.push(`整机面板溢出 ${panel.scrollHeight} > ${panel.clientHeight}`);
      if (panel.scrollWidth > panel.clientWidth + 1) problems.push(`整机面板横向溢出 ${panel.scrollWidth} > ${panel.clientWidth}`);
      for (const button of panel.querySelectorAll('button')) {
        const text = (button.textContent || '').replace(/\s+/g, ' ').trim() || '按钮';
        const rect = button.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) {
          problems.push(`整机按钮「${text}」没有可点的外框`);
          continue;
        }
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (!(hit instanceof Element) || (hit !== button && !button.contains(hit))) {
          const cover = hit instanceof Element ? (hit.closest('[data-testid]')?.getAttribute('data-testid') || hit.tagName) : '空白';
          problems.push(`整机按钮「${text}」中心没有落在自己身上（点到 ${cover}）`);
        }
      }
      let clip = panel.parentElement;
      while (clip) {
        const style = getComputedStyle(clip);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') break;
        clip = clip.parentElement;
      }
      const range = clip === null ? { x: 0, y: 0, w: vw, h: vh } : (() => {
        const rect = clip.getBoundingClientRect();
        const style = getComputedStyle(clip);
        const left = parseFloat(style.borderLeftWidth) || 0;
        const top = parseFloat(style.borderTopWidth) || 0;
        const right = parseFloat(style.borderRightWidth) || 0;
        const bottom = parseFloat(style.borderBottomWidth) || 0;
        return { x: rect.left + left, y: rect.top + top, w: Math.max(0, rect.width - left - right), h: Math.max(0, rect.height - top - bottom) };
      })();
      const fullyInside = panelBox.x >= range.x - 0.5 && panelBox.y >= range.y - 0.5 && panelBox.x + panelBox.w <= range.x + range.w + 0.5 && panelBox.y + panelBox.h <= range.y + range.h + 0.5;
      if (!fullyInside) {
        problems.push(`整机面板被裁掉：外框 (${Math.round(panelBox.x)},${Math.round(panelBox.y)} ${Math.round(panelBox.w)}×${Math.round(panelBox.h)}) 超出 ${clip?.className || '视口'} 可见范围 (${Math.round(range.x)},${Math.round(range.y)} ${Math.round(range.w)}×${Math.round(range.h)})`);
      }
      const controls = [
        ['赔率表', '[data-testid=mc-rewards]'],
        ['启动', '[data-testid=spin]'],
        ['清空', '[data-testid=bets-clear]'],
        ['上局收获', '[data-testid=machine-harvest-readout]'],
        ['中奖次数', '[data-testid=mc-win-counts]'],
        ['存货', '.m35-stock'],
      ];
      for (const [name, selector] of controls) {
        const el = document.querySelector(selector);
        if (!el) continue;
        if (intersects(panelBox, boxOf(el.getBoundingClientRect()))) problems.push(`整机面板压住${name}`);
      }
      for (const el of document.querySelectorAll('[data-testid^="bet-"]')) {
        if (intersects(panelBox, boxOf(el.getBoundingClientRect()))) {
          problems.push(`整机面板压住押分按钮 ${el.getAttribute('data-testid')}`);
          break;
        }
      }
    }
    const banner = document.querySelector('[data-testid=luck-play-banner]');
    if (banner) inside(boxOf(banner.getBoundingClientRect()), 'LUCK 演出');
    const internalNames = (root, label) => {
      if (!root) return;
      const text = (root.innerText || '').replaceAll('m1-growth-systems-candidate-2', ' ');
      const found = new Set();
      for (const pattern of [/[A-Z][a-z]+[A-Z][A-Za-z]*/g, /[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9]+/g]) {
        for (const match of text.matchAll(pattern)) found.add(match[0]);
      }
      for (const word of found) problems.push(`${label}露出内部名 ${word}`);
    };
    internalNames(panel, '整机面板');
    internalNames(document.querySelector('[data-testid=mc-record]'), '结果区');
    internalNames(banner, '火车演出');
    const controls = [];
    for (const scope of [panel, banner]) if (scope) controls.push(...scope.querySelectorAll('button, a'));
    for (const el of controls) {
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
      if (value < 4.5) problems.push(`按钮「${text}」对比度 ${value.toFixed(2)} < 4.5`);
    }
    return problems;
  });
}

async function sampleHotspots(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid=machine-growth]');
    if (!panel) return [];
    const box = panel.getBoundingClientRect();
    const selector = '[data-testid^="hs-"], [data-testid="scene-coin-slot"], [data-testid="scene-order-note"]';
    const counts = new Map();
    const previous = panel.style.visibility;
    panel.style.visibility = 'hidden';
    try {
      for (let y = box.top + 4; y < box.top + box.height; y += 8) {
        for (let x = box.left + 4; x < box.left + box.width; x += 8) {
          if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
          const hit = document.elementFromPoint(x, y)?.closest(selector);
          if (!hit) continue;
          const id = hit.getAttribute('data-testid') || '热区';
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
    } finally {
      panel.style.visibility = previous;
    }
    return [...counts].map(([id, count]) => `整机面板与热区 ${id} 相交（命中 ${count} 点）`);
  });
}

async function assertOfficialCopy(page, label) {
  const text = await page.locator('body').innerText();
  if (text.includes('候选') || text.includes('试跑规则档')) {
    throw new Error(`${label} 页面文字含有「候选」或「试跑规则档」`);
  }
}

async function checkShot(page, file, mode = 'full') {
  const problems = [...await audit(page), ...(mode === 'expand' ? [] : await sampleHotspots(page))];
  const kept = mode === 'expand'
    ? problems.filter((problem) => /被裁掉|对比度|中心没有|露出内部名|没有可点/.test(problem))
    : problems;
  const name = file.split('/').pop();
  if (kept.length === 0) {
    console.log(`${name} 通过：${mode === 'expand' ? '未裁、对比度、无内部名' : '外框、不溢出、对比度、热区、未裁、不压控件、无内部名'}`);
    return [];
  }
  for (const problem of kept) console.error(`${name}：${problem}`);
  return kept.map((problem) => `${name}：${problem}`);
}

const playwright = await loadPlaywright();
const saves = await buildSaves();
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
    const shot = async (save, name, note, check, settings, mode) => {
      const opened = await open(browser, save, viewport, settings);
      try {
        if (check) await check(opened.page);
        await assertOfficialCopy(opened.page, `${tag}-${name}`);
        const file = join(outDir, `${tag}-${name}.png`);
        await opened.page.screenshot({ path: file, type: 'png' });
        notes.push(`${tag}-${name}.png：${note}`);
        failures.push(...await checkShot(opened.page, file, mode));
      } finally {
        await opened.context.close();
      }
    };
    let normalMs = 0;
    await shot(saves.gap, 'gap', '升级前，营业水果已够 40 币，钱包还差升级的 36 币。', async (page) => {
      const text = await page.locator('[data-testid=machine-growth]').innerText();
      if (!text.includes('还差')) throw new Error(`${tag} 没有显示缺口：${text}`);
    });
    await shot(saves.ready, 'rule', '升到二级后仍是经典档，点开才能换到二级档。', async (page) => {
      const text = await page.locator('[data-testid=machine-growth]').innerText();
      if (!text.includes('二级') || !text.includes('经典')) throw new Error(`${tag} 没有收起的档位：${text}`);
    });
    await shot(saves.refused, 'refused', '收起时仍是经典档，不挡存货。', async (page) => {
      const text = await page.locator('[data-testid=machine-growth]').innerText();
      if (!text.includes('经典')) throw new Error(`${tag} 收起条没有档位：${text}`);
    });
    const expanded = await open(browser, saves.refused, viewport);
    try {
      await expanded.page.locator('[data-testid=machine-growth-toggle]').click();
      await assertOfficialCopy(expanded.page, `${tag}-expanded`);
      const text = await expanded.page.locator('[data-testid=machine-rule]').innerText();
      if (!text.includes('期望')) throw new Error(`${tag} 展开后没有拒绝说明：${text}`);
      const file = join(outDir, `${tag}-expanded.png`);
      await expanded.page.screenshot({ path: file, type: 'png' });
      notes.push(`${tag}-expanded.png：展开后写明期望和原档位，可以暂时盖住存货。`);
      failures.push(...await checkShot(expanded.page, file, 'expand'));
    } finally {
      await expanded.context.close();
    }
    const train = await open(browser, saves.train, viewport);
    try {
      const spin = train.page.locator('[data-testid=spin]');
      if (await spin.isDisabled()) {
        const status = await train.page.locator('[data-testid=mc-deck-status]').innerText();
        throw new Error(`${tag} 启动不可用：${status}`);
      }
      const started = Date.now();
      await spin.click();
      await train.page.waitForSelector('[data-testid=luck-play-banner]', { timeout: 15000 });
      await assertOfficialCopy(train.page, `${tag}-train-mid`);
      const file = join(outDir, `${tag}-train-mid.png`);
      const shotStarted = Date.now();
      await train.page.screenshot({ path: file, type: 'png' });
      const shotCost = Date.now() - shotStarted;
      notes.push(`${tag}-train-mid.png：火车演出中途，车头沿盘点亮路线。`);
      failures.push(...await checkShot(train.page, file));
      await train.page.waitForFunction(() => (document.querySelector('[data-testid=mc-result-luck]')?.textContent || '').includes('火车'), null, { timeout: 30000 });
      normalMs = Date.now() - started - shotCost;
      console.log(`${tag} 正常火车从开奖到出结果 ${normalMs}ms`);
    } finally {
      await train.context.close();
    }
    await shot(saves.trainDone, 'train-result', '火车结算后只写三盏灯和押没押中，不写格位编号。', async (page) => {
      const text = await page.locator('[data-testid=mc-result-luck]').innerText();
      if (!text.includes('火车') || !text.includes('未押')) throw new Error(`${tag} 没有火车结果：${text}`);
      if (/第\d+格/.test(text)) throw new Error(`${tag} 火车结果写了格位编号：${text}`);
    });
    await shot(saves.gap, 'level1-panel', '一级机台展开后说明可以换到二级档。', async (page) => {
      await page.locator('[data-testid=machine-growth-toggle]').click();
      const text = await page.locator('[data-testid=machine-rule]').innerText();
      if (!text.includes('二级档')) throw new Error(`${tag} 一级面板没有二级档说明：${text}`);
    }, undefined, 'expand');
    await shot(saves.ready, 'classic-panel', '二级后经典档展开，可以换到二级档。', async (page) => {
      await page.locator('[data-testid=machine-growth-toggle]').click();
      const text = await page.locator('[data-testid=machine-growth]').innerText();
      if (!text.includes('经典') || !text.includes('换到二级档')) throw new Error(`${tag} 经典档面板：${text}`);
    }, undefined, 'expand');
    await shot(saves.trainDone, 'mixed-panel', '换到二级档后的面板和一次开奖记录。', async (page) => {
      await page.locator('[data-testid=machine-growth-toggle]').click();
      const panel = await page.locator('[data-testid=machine-growth]').innerText();
      const record = await page.locator('[data-testid=mc-result-luck]').innerText();
      if (!panel.includes('二级档') || !record.includes('二级档')) throw new Error(`${tag} 二级档面板或记录：${panel} / ${record}`);
    }, undefined, 'expand');
    await shot(saves.eat, 'eat', '吃灯结果，没有把 LUCK 画成火车。', async (page) => {
      const text = await page.locator('[data-testid=mc-result-luck]').innerText();
      if (!text.includes('吃灯')) throw new Error(`${tag} 没有吃灯结果：${text}`);
    });
    const limit = normalMs / 5;
    const reduced = await open(browser, saves.train, viewport, JSON.stringify({ volume: 0, muted: true, reducedMotion: true }));
    try {
      await reduced.page.evaluate((limit) => {
        window.__reduced = { elapsed: null, text: '', walks: [] };
        const note = () => {
          const banner = document.querySelector('[data-testid=luck-play-banner]');
          const skip = document.querySelector('[data-testid=spin-skip]');
          const running = document.querySelector('.lamp.running');
          if (banner || skip || running) window.__reduced.walks.push(banner?.getAttribute('data-play') || (skip ? 'skip' : 'running'));
        };
        new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-play'] });
        document.addEventListener('click', (event) => {
          if (!(event.target instanceof Element) || !event.target.closest('[data-testid=spin]')) return;
          const t0 = performance.now();
          const tick = () => {
            note();
            const text = (document.querySelector('[data-testid=mc-result-luck]')?.textContent || '').replace(/\s+/g, ' ');
            const elapsed = performance.now() - t0;
            if (text.includes('火车') || elapsed >= limit) {
              window.__reduced.elapsed = Math.round(elapsed);
              window.__reduced.text = text;
              return;
            }
            setTimeout(tick, 0);
          };
          setTimeout(tick, 0);
        }, true);
      }, Math.max(1, limit));
      const spin = reduced.page.locator('[data-testid=spin]');
      if (await spin.isDisabled()) throw new Error(`${tag} 减少动态时启动不可用`);
      await spin.click();
      await reduced.page.waitForFunction(() => window.__reduced.elapsed !== null, null, { timeout: 5000 });
      const report = await reduced.page.evaluate(() => window.__reduced);
      const shown = report.text.includes('火车') && report.elapsed < limit;
      console.log(`${tag} 减少动态：正常火车 ${normalMs}ms，本次 ${Math.round(report.elapsed)}ms，须小于 ${Math.round(limit)}ms（正常时长的五分之一）${shown ? '，已显示' : '，未达标'}（${report.text.slice(0, 48) || '空'}）`);
      console.log(`${tag} 减少动态：过程中${report.walks.length === 0 ? '没有' : '出现了'}车头或走车元素（观察到 ${report.walks.length} 次）`);
      if (!shown) throw new Error(`${tag} 减少动态没有短于正常火车的五分之一：${Math.round(report.elapsed)}ms / ${Math.round(limit)}ms ${report.text}`);
      if (report.walks.length > 0) throw new Error(`${tag} 减少动态出现了走车元素：${report.walks.join('、')}`);
      await assertOfficialCopy(reduced.page, `${tag}-reduced`);
      const file = join(outDir, `${tag}-reduced.png`);
      await reduced.page.screenshot({ path: file, type: 'png' });
      notes.push(`${tag}-reduced.png：减少动态效果时直接显示三格和结果，不再走车。`);
      failures.push(...await checkShot(reduced.page, file));
    } finally {
      await reduced.context.close();
    }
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
