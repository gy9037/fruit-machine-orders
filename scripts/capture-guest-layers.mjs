// #221 续 5：按客人拍坐姿、悬停、人物点击打开的接待、离场空凳，并做一次换人。
// 用法：node scripts/capture-guest-layers.mjs <预览地址> <输出目录> [a_fen,lao_chen,wan_li]
// Playwright 用 PLAYWRIGHT_MODULE 指向的路径，否则 import 'playwright'。
//
// 点击点与续 4 相同：人物层不透明、落在这位客人的 person_hit_path 内、
// elementFromPoint 落在这位客人的热区按钮上，±6 像素的 8 个邻点也都在按钮上，
// 再取离这些点重心最近的一个。点不中就失败。
//
// 换人：阿芬坐着时送客，用页面时钟快进到下一位入座（不超过冷却），
// 断言页面上不再有阿芬的 data-customer-key，也不再有阿芬自己的人物层和鞋影层。
// 凳子层的 id 和别的客人相同，换人后若下一位也用分层包，这些 id 会挂在下一位名下。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg, guestArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-guest-layers.mjs <预览地址> <输出目录> [a_fen,lao_chen,wan_li]');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const guests = (guestArg ?? 'a_fen,lao_chen,wan_li').split(',').map((item) => item.trim()).filter(Boolean);
const SEED = [7, 7, 7, 7];
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
const STEMS = {
  a_fen: 'afen', lao_chen: 'laochen', wan_li: 'wanli',
  a_hai: 'ahai', a_qin: 'aqin', xiao_man: 'xiaoman', zhou_bo: 'zhoubo', liang_shu: 'liangshu',
};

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

async function openDomain() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  const domain = await server.ssrLoadModule('/src/domain/index.ts');
  const storeMod = await server.ssrLoadModule('/src/app/store.ts');
  const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
  const dates = await server.ssrLoadModule('/src/app/local-date.ts');
  const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
  const validated = domain.validateConfig(raw);
  if (!validated.ok) throw new Error(validated.errors.join('\n'));
  return { server, domain, storeMod, envelope, dates, config: validated.config };
}

function buildSave(modules, targetKey) {
  const { domain, storeMod, envelope, dates, config } = modules;
  const createdOn = dates.localDate();
  const initial = domain.createInitialState({ sessionId: `guest-layers-${targetKey}`, seed: SEED, config, createdOn });
  initial.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  initial.inventory.items = {};
  initial.counters.item = 0;
  initial.flags.tutorialItemId = null;
  const store = storeMod.createStore({ initial, config, assertInvariants: true, today: () => createdOn });
  const dispatch = (body) => {
    const meta = store.nextMeta();
    if (meta === null) throw new Error(`${body.type} 无法分配序号`);
    return must(store.dispatch({ ...body, meta }), body.type);
  };
  dispatch({ type: 'StartCustomerFlow' });
  const seen = [];
  let landed = null;
  for (let attempt = 0; attempt < 24 && landed === null; attempt += 1) {
    for (let tick = 0; tick < 400 && store.getState().customers.activeVisitId === null; tick += 1) {
      must(store.advance(1000, true), 'Tick');
    }
    const state = store.getState();
    const visitId = state.customers.activeVisitId;
    const visit = visitId ? state.customers.visits[visitId] : null;
    const customer = visit ? state.customers.byId[visit.customerId] : null;
    if (!customer) throw new Error('时钟推进后仍没有在座访客');
    seen.push(customer.candidateKey);
    if (customer.candidateKey === targetKey) landed = { visitId, name: customer.name, key: customer.candidateKey };
    else dispatch({ type: 'DismissVisit', visitId });
  }
  if (landed === null) throw new Error(`固定种子下 24 位访客里没有 ${targetKey}：${seen.join(',')}`);
  const state = store.getState();
  const violations = domain.checkInvariants(state, config);
  if (violations.length > 0) throw new Error(`存档不变量失败：\n${violations.join('\n')}`);
  const env = envelope.buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: `guest-layers-${targetKey}`, writerGeneration: 1 },
  });
  const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
  if (!decoded.ok) throw new Error(`存档无法被游戏读回：${decoded.failure} ${decoded.detail}`);
  const names = Object.fromEntries(config.customers.candidates.map((item) => [item.key, item.name]));
  return {
    slot: JSON.stringify(env),
    head: JSON.stringify({ slot: 'A', seq: env.seq }),
    ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
    guide: JSON.stringify({ skipped: true }),
    arrived: { name: landed.name, key: landed.key, visitId: landed.visitId, skipped: seen.slice(0, -1) },
    names,
  };
}

function seatedProbe(key) {
  const visit = document.querySelector('[data-testid=visit-page]');
  const visitBox = visit?.getBoundingClientRect();
  const onVisit = visitBox !== undefined && visitBox.width > 20 && visitBox.height > 20;
  const own = [...document.querySelectorAll(`[data-customer-key="${key}"] [data-layer-id]`)].map((node) => node.getAttribute('data-layer-id'));
  const label = document.querySelector('[data-testid=hs-visit]')?.getAttribute('aria-label') ?? '';
  const empty = document.querySelector('[data-liang-state="empty-inferred"]') !== null;
  const oldStool = document.querySelector('[data-asset-id="STOOL-REGISTERED"], [data-testid="scene-stool"], [data-testid="visit-stool"]') !== null;
  return { onVisit, own, label, empty, oldStool };
}

async function shoot(page, file) {
  await page.screenshot({ path: file, type: 'png' });
}

async function pointOnGuest(page, key) {
  const stem = STEMS[key] ?? key.replace(/_/g, '');
  const personId = `${stem}-visible`;
  await page.waitForFunction((id) => {
    const img = document.querySelector(`[data-liang-state="sitting-fixed"] [data-layer-id="${id}"]`);
    return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
  }, personId, { timeout: 8000 });
  const found = await page.evaluate(async ({ key, personId }) => {
    const img = document.querySelector(`[data-customer-key="${key}"][data-liang-state="sitting-fixed"] [data-layer-id="${personId}"]`);
    if (!(img instanceof HTMLImageElement)) return { ok: false, reason: `坐姿画面里没有 ${key} 的人物层 ${personId}` };
    const button = document.querySelector(`[data-customer-key="${key}"] [data-liang-hit] button`);
    const clip = button?.getAttribute('style') ?? '';
    const hit = clip.match(/path\(\s*evenodd\s*,\s*'([^']*)'/);
    if (hit === null) return { ok: false, reason: `${key} 的热区按钮上没有 person_hit_path` };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', hit[1]);
    svg.appendChild(path);
    document.body.appendChild(svg);
    const cols = Math.min(img.naturalWidth, 64);
    const rows = Math.min(img.naturalHeight, 64);
    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) { svg.remove(); return { ok: false, reason: '无法读取人物层像素' }; }
    ctx.drawImage(img, 0, 0, cols, rows);
    let pixels;
    try { pixels = ctx.getImageData(0, 0, cols, rows).data; }
    catch { svg.remove(); return { ok: false, reason: '人物层图片无法读取像素' }; }
    const group = img.closest('.liang-layer-group');
    if (group === null) { svg.remove(); return { ok: false, reason: '人物层不在分层组里' }; }
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    group.appendChild(probe);
    const hitsButton = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const foundButton = el?.closest('button');
      if (foundButton === null || foundButton === undefined) return false;
      return foundButton.closest(`[data-customer-key="${key}"]`) !== null
        && (foundButton.getAttribute('data-testid') === 'hs-visit' || foundButton.getAttribute('data-key') === 'hs-visit');
    };
    const around = [[-6, -6], [0, -6], [6, -6], [-6, 0], [6, 0], [-6, 6], [0, 6], [6, 6]];
    let opaque = 0;
    let inPath = 0;
    let onButton = 0;
    const interior = [];
    const seen = new Map();
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if ((pixels[(row * cols + col) * 4 + 3] ?? 0) < 16) continue;
        opaque += 1;
        const localX = img.offsetLeft + (col + 0.5) / cols * img.offsetWidth;
        const localY = img.offsetTop + (row + 0.5) / rows * img.offsetHeight;
        if (!path.isPointInFill(new DOMPoint(localX, localY))) continue;
        inPath += 1;
        probe.style.left = `${localX}px`;
        probe.style.top = `${localY}px`;
        const rect = probe.getBoundingClientRect();
        const x = rect.left;
        const y = rect.top;
        if (!hitsButton(x, y)) {
          const el = document.elementFromPoint(x, y);
          const label = el === null ? 'null' : `${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 3).join('.')}`;
          seen.set(label, (seen.get(label) ?? 0) + 1);
          continue;
        }
        onButton += 1;
        if (around.every(([dx, dy]) => hitsButton(x + dx, y + dy))) interior.push({ x, y });
      }
    }
    probe.remove();
    svg.remove();
    if (inPath === 0) {
      return { ok: false, reason: `${key} 的人物层有 ${opaque} 个不透明采样，没有一个落在 person_hit_path 里` };
    }
    if (onButton === 0) {
      const top = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => `${name}×${count}`).join('，');
      return { ok: false, reason: `${key} 的 person_hit_path 内 ${inPath} 个不透明采样都没有点中这位客人的热区按钮。落点：${top || '无'}` };
    }
    if (interior.length === 0) {
      return { ok: false, reason: `${key} 有 ${onButton} 个采样落在热区按钮上，没有一个周围 ±6 像素的 8 个点也都在按钮上` };
    }
    const cx = interior.reduce((sum, point) => sum + point.x, 0) / interior.length;
    const cy = interior.reduce((sum, point) => sum + point.y, 0) / interior.length;
    interior.sort((a, b) => ((a.x - cx) ** 2 + (a.y - cy) ** 2) - ((b.x - cx) ** 2 + (b.y - cy) ** 2));
    const chosen = interior[0];
    return { ok: true, x: chosen.x, y: chosen.y, opaque, inPath, onButton, interior: interior.length };
  }, { key, personId });
  if (!found.ok) throw new Error(found.reason);
  return { x: found.x, y: found.y };
}

async function waitForGuest(page, key, name) {
  try {
    await page.waitForFunction((expectKey) => {
      const hit = document.querySelector('[data-testid=hs-visit]');
      return document.querySelector(`[data-customer-key="${expectKey}"]`) !== null
        || hit?.getAttribute('aria-label')?.includes(expectKey) === true;
    }, key, { timeout: 20000 });
  } catch {
    const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400);
    throw new Error(`没有到达 ${name}（${key}）坐着的场景。页面：${text}`);
  }
}

async function captureWindow(browser, save, key, viewport, lines) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
  }, save);
  const page = await context.newPage();
  const tag = `${viewport.width}x${viewport.height}`;
  const prefix = `${key}-${tag}`;
  try {
    await page.goto(preview, { waitUntil: 'domcontentloaded' });
    await waitForGuest(page, key, save.arrived.name);
    await shoot(page, join(outDir, `${prefix}-sitting.png`));
    lines.push(`${prefix}-sitting.png  ${save.arrived.name}坐着（${tag}）`);

    const point = await pointOnGuest(page, key);
    await page.mouse.move(point.x, point.y);
    const onButton = await page.evaluate(({ x, y, key }) => {
      const button = document.elementFromPoint(x, y)?.closest('button');
      return button?.closest(`[data-customer-key="${key}"]`) !== null
        && (button?.getAttribute('data-testid') === 'hs-visit' || button?.getAttribute('data-key') === 'hs-visit');
    }, { ...point, key });
    if (!onButton) throw new Error(`${key} 悬停点 (${Math.round(point.x)}, ${Math.round(point.y)}) 没有落在这位客人的热区按钮上`);
    await shoot(page, join(outDir, `${prefix}-hover.png`));
    lines.push(`${prefix}-hover.png  悬停人物。点击点 (${Math.round(point.x)}, ${Math.round(point.y)})`);

    await page.mouse.click(point.x, point.y);
    try {
      await page.waitForSelector('[data-testid=visit-page]', { timeout: 4000 });
    } catch {
      throw new Error(`点击 ${key} 的人物 (${Math.round(point.x)}, ${Math.round(point.y)}) 没有打开接待页`);
    }
    const visitName = await page.locator('[data-testid=visit-page]').innerText();
    if (!visitName.includes(save.arrived.name)) {
      throw new Error(`点击 ${key} 的人物 (${Math.round(point.x)}, ${Math.round(point.y)}) 打开的接待页不是${save.arrived.name}`);
    }
    await shoot(page, join(outDir, `${prefix}-visit.png`));
    lines.push(`${prefix}-visit.png  点击人物打开${save.arrived.name}的接待页`);

    const dismiss = page.locator('[data-testid=visit-dismiss]');
    if (await dismiss.isDisabled()) {
      const reason = await page.locator('[data-testid=visit-dismiss-reason]').innerText().catch(() => '');
      throw new Error(`送客按钮不可用：${reason}`);
    }
    await dismiss.click();
    await page.waitForFunction((expectKey) => document.querySelector('[data-testid=scene]') !== null
      && document.querySelector('[data-testid=visit-page]') === null
      && document.querySelector(`[data-customer-key="${expectKey}"]`) === null
      && document.querySelector('[data-testid=hs-visit]') === null, key);
    const after = await page.evaluate(seatedProbe, key);
    if (after.own.length > 0) throw new Error(`${key} 离开后仍留着图层：${after.own.join(',')}`);
    if (!after.empty && !after.oldStool) throw new Error(`${key} 离开后既没有梁叔空凳，也没有旧凳子`);
    await shoot(page, join(outDir, `${prefix}-empty.png`));
    lines.push(`${prefix}-empty.png  ${save.arrived.name}离开后的空凳（${after.empty ? '梁叔 empty-inferred' : '旧凳子'}）`);
    return { x: Math.round(point.x), y: Math.round(point.y) };
  } finally {
    await context.close();
  }
}

async function captureSwap(browser, save) {
  const key = 'a_fen';
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.clock.install({ time: Date.now() });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
  }, save);
  const page = await context.newPage();
  try {
    await page.goto(preview, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let step = 0; step < 20 && !ready; step += 1) {
      ready = await page.evaluate((expectKey) => document.querySelector(`[data-customer-key="${expectKey}"]`) !== null, key);
      if (!ready) await page.clock.fastForward(250);
    }
    if (!ready) throw new Error('换人步骤没有看到阿芬入座');
    const before = await page.evaluate((expectKey) => [...document.querySelectorAll(`[data-customer-key="${expectKey}"] [data-layer-id]`)].map((node) => node.getAttribute('data-layer-id')), key);
    const point = await pointOnGuest(page, key);
    await page.mouse.click(point.x, point.y);
    await page.waitForSelector('[data-testid=visit-page]', { timeout: 4000 });
    await page.locator('[data-testid=visit-dismiss]').click();
    let nextKey = '';
    // 一帧最多推进 1 秒。fastForward 每次只让定时器响一次，所以按 1 秒一跳，跳到复访间隔之后、冷却之前。
    for (let step = 0; step < 220 && nextKey === ''; step += 1) {
      await page.clock.fastForward(1000);
      nextKey = await page.evaluate((names) => {
        const node = document.querySelector('[data-customer-key]');
        const found = node?.getAttribute('data-customer-key') ?? '';
        if (found !== '' && found !== 'a_fen') return found;
        const label = `${document.querySelector('[data-testid=hs-visit]')?.getAttribute('aria-label') ?? ''} ${document.querySelector('[data-testid=hs-reception]')?.getAttribute('aria-label') ?? ''}`;
        const hit = Object.entries(names).find(([candidate, name]) => candidate !== 'a_fen' && label.includes(name));
        return hit?.[0] ?? '';
      }, save.names);
    }
    if (nextKey === '') {
      const diag = await page.evaluate(() => ({
        visit: document.querySelector('[data-testid=visit-page]') !== null,
        scene: document.querySelector('[data-testid=scene]') !== null,
        keys: [...document.querySelectorAll('[data-customer-key]')].map((node) => node.getAttribute('data-customer-key')),
        label: document.querySelector('[data-testid=hs-visit]')?.getAttribute('aria-label') ?? '',
        reception: document.querySelector('[data-testid=hs-reception]')?.getAttribute('aria-label') ?? '',
        text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 240),
      }));
      throw new Error(`阿芬离开后 220 秒内没有下一位客人入座 ${JSON.stringify(diag)}`);
    }
    const left = await page.evaluate(() => ({
      customer: document.querySelector('[data-customer-key="a_fen"]') !== null,
      person: document.querySelector('[data-layer-id="afen-visible"]') !== null,
      shoe: document.querySelector('[data-layer-id="afen-contact-shadow-estimated"]') !== null,
      layers: [...document.querySelectorAll('[data-layer-id]')].map((node) => `${node.closest('[data-customer-key]')?.getAttribute('data-customer-key') ?? '-'}:${node.getAttribute('data-layer-id')}`),
    }));
    if (left.customer || left.person || left.shoe) {
      throw new Error(`换人后仍留着阿芬的层：${JSON.stringify(left)}`);
    }
    await shoot(page, join(outDir, 'swap-a_fen-to-next.png'));
    return { nextKey, nextName: save.names[nextKey] ?? nextKey, before, layers: left.layers };
  } finally {
    await context.close();
  }
}

const playwright = await loadPlaywright();
const modules = await openDomain();
const saves = {};
try {
  for (const key of guests) saves[key] = buildSave(modules, key);
} finally {
  await modules.server.close();
}
const browser = await playwright.chromium.launch({ headless: true });
const lines = [];
const clicks = {};
mkdirSync(outDir, { recursive: true });
try {
  for (const key of guests) {
    clicks[key] = {};
    lines.push(`# ${saves[key].arrived.name}（${key}）`);
    for (const viewport of WINDOWS) {
      const point = await captureWindow(browser, saves[key], key, viewport, lines);
      clicks[key][`${viewport.width}x${viewport.height}`] = point;
      console.log(`${key} ${viewport.width}×${viewport.height} 点击点 (${point.x}, ${point.y})`);
    }
  }
  if (saves.a_fen) {
    const swap = await captureSwap(browser, saves.a_fen);
    lines.push('# 换人');
    lines.push(`swap-a_fen-to-next.png  阿芬离开后 ${swap.nextName}（${swap.nextKey}）入座`);
    lines.push(`换人前阿芬的 data-layer-id：${swap.before.join(', ')}`);
    lines.push('换人后没有 data-customer-key=a_fen，也没有 afen-visible / afen-contact-shadow-estimated');
    lines.push('凳子层 id 多位客人相同。下一位也用分层包时，这些 id 挂在下一位名下，不再属于阿芬。');
    lines.push(`换人后页面上的层：${swap.layers.join(', ') || '（没有分层）'}`);
    console.log(`换人：a_fen → ${swap.nextKey}，阿芬的人物层和鞋影已不在页面上`);
  }
} finally {
  await browser.close();
}
const shotText = [
  '客人分层截图',
  ...guests.flatMap((key) => WINDOWS.map((viewport) => {
    const point = clicks[key][`${viewport.width}x${viewport.height}`];
    return `${key} ${viewport.width}×${viewport.height} 点击点 (${point.x}, ${point.y})`;
  })),
  '',
  ...lines,
  '',
].join('\n');
writeFileSync(join(outDir, 'shots.txt'), shotText);
writeFileSync(join(outDir, 'shots.json'), `${JSON.stringify({ preview, seed: SEED, clicks, lines }, null, 2)}\n`);
console.log(`已写入 ${outDir}`);
console.log(shotText);
