// #221 续 5：按客人拍坐姿、悬停、人物点击打开的接待、离场空凳，并做一次换人。
// 用法：node scripts/capture-guest-layers.mjs <预览地址> <输出目录> [a_fen,lao_chen,wan_li,a_hai,a_qin,xiao_man,zhou_bo]
// 续 6：node scripts/capture-guest-layers.mjs <预览地址> <输出目录> --break <客人键>:<层 id>
//   用 page.route 让这一层的图片请求失败（地址里的 #客人键不会发给服务器，匹配时先去掉）。
//   构建把相同字节合成同一个地址时，按文件名匹配，不按客人目录。
//   一种窗口。断言写到标准输出，并追加到输出目录的 shots.txt。
//   独有的层只关掉这一位，再用另一位有包客人的存档打开新页面，确认他仍是分层。
//   共用的层则让用到这张图的每位坐姿客人各开一页，并在送客后核对梁叔的空凳。
// Playwright 用 PLAYWRIGHT_MODULE 指向的路径，否则 import 'playwright'。
//
// 点击点与续 4 相同：人物层不透明、落在这位客人的 person_hit_path 内、
// elementFromPoint 落在这位客人的热区按钮上，±6 像素的 8 个邻点也都在按钮上，
// 再取离这些点重心最近的一个。点不中就失败。
//
// 换人：阿芬坐着时送客，用页面时钟快进到下一位入座（不超过冷却），
// 断言页面上不再有阿芬的 data-customer-key，也不再有阿芬自己的人物层和鞋影层。
// 凳子层的 id 和别的客人相同，换人后若下一位也用分层包，这些 id 会挂在下一位名下。

import { createHash } from 'node:crypto';
import { createServer } from 'vite';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
let breakArg = '';
const positionals = [];
for (let i = 0; i < argv.length; i += 1) {
  const item = argv[i];
  if (item === '--break') {
    breakArg = argv[i + 1] ?? '';
    i += 1;
  } else if (item.startsWith('--break=')) breakArg = item.slice('--break='.length);
  else positionals.push(item);
}
const [preview, outArg, guestArg] = positionals;
if (!preview || !outArg || (breakArg !== '' && !breakArg.includes(':'))) {
  console.error('用法: node scripts/capture-guest-layers.mjs <预览地址> <输出目录> [a_fen,lao_chen,wan_li,a_hai,a_qin,xiao_man,zhou_bo]');
  console.error('      node scripts/capture-guest-layers.mjs <预览地址> <输出目录> --break <客人键>:<层 id>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const guests = (guestArg ?? 'a_fen,lao_chen,wan_li,a_hai,a_qin,xiao_man,zhou_bo').split(',').map((item) => item.trim()).filter(Boolean);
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

function readPacks() {
  const found = [];
  const guestRoot = join(root, 'assets/plan-art/local-r25/guest-layers');
  if (existsSync(guestRoot)) {
    for (const name of readdirSync(guestRoot)) {
      const dir = join(guestRoot, name);
      const placementPath = join(dir, 'placement.json');
      if (!existsSync(placementPath)) continue;
      found.push({ key: name, dir, placement: JSON.parse(readFileSync(placementPath, 'utf8')) });
    }
  }
  const liangDir = join(root, 'assets/plan-art/local-r25/liang-layers');
  if (existsSync(join(liangDir, 'placement.json'))) {
    found.push({ key: 'liang_shu', dir: liangDir, placement: JSON.parse(readFileSync(join(liangDir, 'placement.json'), 'utf8')) });
  }
  return found;
}

function fileSha(dir, file) {
  return createHash('sha256').update(readFileSync(join(dir, file))).digest('hex');
}

function usersOf(packs, sha) {
  const users = [];
  for (const pack of packs) {
    for (const layer of pack.placement.layers ?? []) {
      if (fileSha(pack.dir, layer.file) !== sha) continue;
      users.push({ key: pack.key, layerId: layer.id, states: layer.states ?? [], file: layer.file });
    }
  }
  return users;
}

function personLayerId(pack) {
  const layer = (pack?.placement.layers ?? []).find((item) => item.states?.includes('sitting-fixed') && /visible/i.test(item.id) && !/stool|shadow|occlusion|wood|bench|reflection|patch/i.test(item.id));
  return layer?.id ?? '';
}

async function clickTest(page, testid) {
  const clicked = await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!(el instanceof HTMLElement)) return false;
    el.click();
    return true;
  }, testid);
  if (!clicked) throw new Error(`找不到 ${testid}`);
}

async function poll(page, fn, arg, ready, label, steps = 40) {
  let last = null;
  for (let i = 0; i < steps; i += 1) {
    last = await page.evaluate(fn, arg);
    if (ready(last)) return last;
    await page.clock.fastForward(250);
  }
  throw new Error(`${label}：${JSON.stringify(last)}`);
}

function hasGuest(key) {
  return document.querySelector(`[data-customer-key="${key}"]`) !== null;
}

function visitOpen() {
  return document.querySelector('[data-testid=visit-page]') !== null;
}

function visitClosedGuest(key) {
  return document.querySelector('[data-testid=visit-page]') === null && document.querySelector(`[data-customer-key="${key}"]`) !== null;
}

function probeInPage({ key, layerIds }) {
  const group = document.querySelector(`[data-customer-key="${key}"][data-source="guest-layers"], [data-customer-key="${key}"][data-source="liang-layers"]`);
  const present = layerIds.filter((id) => document.querySelector(`[data-layer-id="${id}"]`) !== null);
  const guest = document.querySelector(`.stage-guest[data-customer-key="${key}"]`);
  const guestSource = guest?.getAttribute('data-source') ?? '';
  const upper = key.toUpperCase();
  const contactId = `R59-GUEST-${upper}-CONTACT`;
  const bodyId = `GUEST-${upper}-BODY`;
  let oldPerson = '';
  if (guest !== null && guestSource !== 'guest-layers' && guestSource !== 'liang-layers') {
    if (guest.querySelector(`[data-asset-id="${contactId}"]`) !== null) oldPerson = contactId;
    else if (guest.querySelector(`[data-asset-id="${bodyId}"]`) !== null) oldPerson = bodyId;
    else if (guest.classList.contains('is-back')) oldPerson = guest.querySelector('[data-asset-id]')?.getAttribute('data-asset-id') || 'is-back';
  }
  return {
    layered: group !== null,
    source: group?.getAttribute('data-source') ?? '',
    state: group?.getAttribute('data-liang-state') ?? '',
    present,
    layerCount: document.querySelectorAll('[data-layer-id]').length,
    hit: document.querySelector('[data-liang-hit]') !== null,
    stool: document.querySelector('[data-asset-id="STOOL-REGISTERED"]') !== null,
    oldPerson,
    empty: document.querySelector('[data-liang-state="empty-inferred"]') !== null,
    visit: document.querySelector('[data-testid=visit-page]') !== null,
    seated: [...new Set([...document.querySelectorAll('[data-customer-key]')].map((node) => node.getAttribute('data-customer-key')))],
  };
}

function judge(checks) {
  const lines = [];
  const bad = [];
  for (const [ok, text] of checks) {
    lines.push(`${ok ? '通过' : '失败'} ${text}`);
    if (!ok) bad.push(text);
  }
  return { lines, bad };
}

function oldChecks(name, key, probe) {
  return judge([
    [!probe.layered, `断言：没有 data-customer-key=${key} 的分层组`],
    [probe.layerCount === 0, `断言：页面上没有 ${name} 的任何 data-layer-id（实际还有 ${probe.layerCount} 个：${probe.present.join(',') || '无'}）`],
    [probe.stool, `断言：旧凳子 STOOL-REGISTERED 回来了`],
    [probe.oldPerson !== '', `断言：人物是旧画法（${probe.oldPerson || '没有找到'}）`],
    [!probe.hit, `断言：热区是旧的，没有 data-liang-hit`],
  ]);
}

function layeredChecks(name, key, probe, personId) {
  return judge([
    [probe.layered && probe.state === 'sitting-fixed', `断言：${name}（${key}）照常是坐姿分层`],
    [probe.present.includes(personId), `断言：${name} 的人物层 ${personId} 还在`],
    [probe.oldPerson === '', probe.oldPerson === '' ? `断言：${name} 没有退回旧画法` : `断言：${name} 没有退回旧画法（实际是 ${probe.oldPerson}）`],
    [probe.hit, `断言：${name} 的热区仍是分层热区 data-liang-hit`],
  ]);
}

async function runBreak(spec) {
  const splitAt = spec.indexOf(':');
  const breakKey = spec.slice(0, splitAt);
  const breakLayer = spec.slice(splitAt + 1);
  const packs = readPacks();
  const pack = packs.find((item) => item.key === breakKey);
  if (pack === undefined) throw new Error(`找不到 ${breakKey} 的 placement.json`);
  const layer = (pack.placement.layers ?? []).find((item) => item.id === breakLayer);
  if (layer === undefined) throw new Error(`${breakKey} 的包里没有层 ${breakLayer}`);
  const sha = fileSha(pack.dir, layer.file);
  const users = usersOf(packs, sha);
  const keysUsing = [...new Set(users.map((item) => item.key))];
  const shared = keysUsing.length > 1;
  const stem = basename(layer.file, '.png');
  const layerIds = (pack.placement.layers ?? []).map((item) => item.id);
  const lines = [];
  const say = (text) => { lines.push(text); console.log(text); };
  mkdirSync(outDir, { recursive: true });
  say(`--break ${breakKey}:${breakLayer}`);
  say(`文件 ${layer.file}  sha256 ${sha}`);
  say(shared
    ? `这张图被这些包共用：${users.map((item) => `${item.key}:${item.layerId}[${item.states.join('+')}]`).join('，')}`
    : `这张图只在 ${breakKey} 的 ${breakLayer}`);
  const sittingOthers = keysUsing.filter((key) => key !== breakKey && users.some((item) => item.key === key && item.states.includes('sitting-fixed')));
  const otherPackKey = packs.map((item) => item.key).find((key) => key !== breakKey && key !== 'liang_shu')
    ?? packs.map((item) => item.key).find((key) => key !== breakKey)
    ?? '';
  const playwright = await loadPlaywright();
  const modules = await openDomain();
  const saves = {};
  try {
    saves[breakKey] = buildSave(modules, breakKey);
    if (shared) for (const key of sittingOthers) saves[key] = buildSave(modules, key);
    else if (otherPackKey !== '') saves[otherPackKey] = buildSave(modules, otherPackKey);
  } finally { await modules.server.close(); }
  const save = saves[breakKey];
  const browser = await playwright.chromium.launch({ headless: true });
  const intercepted = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.clock.install({ time: Date.now() });
    const failBrokenLayer = async (route) => {
      const raw = route.request().url();
      const bare = raw.split('#')[0];
      const type = route.request().resourceType();
      const image = type === 'image' || type === 'other' || type === 'fetch' || type === 'xhr';
      const named = bare.includes(`/${stem}.png`) || bare.includes(`/${stem}-`) || bare.includes(`/${stem}.`);
      if (image && named) {
        intercepted.push(raw);
        await route.abort('failed');
        return;
      }
      await route.continue();
    };
    await context.route('**/*', failBrokenLayer);
    const openSeated = async (seatedSave, key) => {
      const seated = await context.newPage();
      await seated.goto(preview, { waitUntil: 'domcontentloaded' });
      await seated.evaluate((seed) => {
        localStorage.setItem('fmo:v1:slotA', seed.slot);
        localStorage.setItem('fmo:v1:head', seed.head);
        localStorage.setItem('fmo:v1:ui', seed.ui);
        localStorage.setItem('fmo:v1:guide', seed.guide);
      }, seatedSave);
      await seated.reload({ waitUntil: 'domcontentloaded' });
      try {
        await poll(seated, hasGuest, key, (ok) => ok === true, `没有看到 ${seatedSave.arrived.name} 入座`);
      } catch (err) {
        const text = (await seated.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 180);
        throw new Error(`${err instanceof Error ? err.message : String(err)} 页面：${text}`);
      }
      return seated;
    };
    const page = await openSeated(save, breakKey);
    const guestArg = { key: breakKey, layerIds };
    await poll(page, hasGuest, breakKey, (ok) => ok === true, `没有看到 ${save.arrived.name} 入座`);
    let probe = await poll(page, probeInPage, guestArg, (item) => !item.layered && item.layerCount === 0 && item.stool && item.oldPerson !== '' && !item.hit, `${save.arrived.name} 没有退回旧画法`);
    if (intercepted.length === 0) throw new Error('没有拦截到这层图片的请求。地址可能被内联成 data URL，坏图没有发生。');
    const urls = [...new Set(intercepted.map((url) => url.split('#')[0]))];
    say(`拦截到 ${intercepted.length} 次图片请求，去掉 # 后的地址：`);
    for (const url of urls) say(`  ${url}`);
    say(`其中请求原文带 # 的次数：${intercepted.filter((url) => url.includes('#')).length}`);
    const first = oldChecks(save.arrived.name, breakKey, probe);
    for (const line of first.lines) say(line);
    if (first.bad.length > 0) throw new Error(first.bad.join('；'));
    await clickTest(page, 'hs-reception');
    await poll(page, visitOpen, null, (ok) => ok === true, '没有打开接待页');
    probe = await poll(page, probeInPage, guestArg, (item) => !item.layered && item.layerCount === 0 && item.oldPerson !== '' && !item.hit, '打开接待页后又画出了分层');
    say('打开接待页后再看：');
    const opened = oldChecks(save.arrived.name, breakKey, probe);
    for (const line of opened.lines) say(line);
    if (opened.bad.length > 0) throw new Error(opened.bad.join('；'));
    await clickTest(page, 'visit-back-shop');
    await poll(page, visitClosedGuest, breakKey, (ok) => ok === true, '关掉接待页后客人不在了');
    probe = await poll(page, probeInPage, guestArg, (item) => !item.layered && item.layerCount === 0 && item.stool && item.oldPerson !== '' && !item.hit, '关掉接待页后又画出了分层');
    say('关掉接待页、客人仍坐着，再看：');
    const closed = oldChecks(save.arrived.name, breakKey, probe);
    for (const line of closed.lines) say(line);
    if (closed.bad.length > 0) throw new Error(closed.bad.join('；'));
    const shot = `break-${breakKey}-${breakLayer}.png`;
    await shoot(page, join(outDir, shot));
    say(`截图：${shot}`);
    if (!shared) {
      if (otherPackKey === '') throw new Error('没有另一位有包的客人可以对照');
      const extra = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await extra.clock.install({ time: Date.now() });
      await extra.route('**/*', failBrokenLayer);
      await extra.addInitScript((seed) => {
        localStorage.setItem('fmo:v1:slotA', seed.slot);
        localStorage.setItem('fmo:v1:head', seed.head);
        localStorage.setItem('fmo:v1:ui', seed.ui);
        localStorage.setItem('fmo:v1:guide', seed.guide);
      }, saves[otherPackKey]);
      const otherPage = await extra.newPage();
      await otherPage.goto(preview, { waitUntil: 'domcontentloaded' });
      await poll(otherPage, hasGuest, otherPackKey, (ok) => ok === true, `没有看到 ${saves[otherPackKey].arrived.name} 入座`);
      const otherPack = packs.find((item) => item.key === otherPackKey);
      const personId = personLayerId(otherPack);
      const otherIds = (otherPack.placement.layers ?? []).filter((item) => item.states?.includes('sitting-fixed')).map((item) => item.id);
      const otherProbe = await poll(
        otherPage,
        probeInPage,
        { key: otherPackKey, layerIds: otherIds },
        (item) => item.seated.length === 1 && item.seated[0] === otherPackKey && item.layered,
        `${saves[otherPackKey].arrived.name} 没有坐成分层`,
      );
      say(`另一位有包的客人 ${saves[otherPackKey].arrived.name}（${otherPackKey}）入座，这张图没有拦到他：`);
      const kept = layeredChecks(saves[otherPackKey].arrived.name, otherPackKey, otherProbe, personId);
      for (const line of kept.lines) say(line);
      if (kept.bad.length > 0) throw new Error(kept.bad.join('；'));
      await extra.close();
    } else {
      say('共用图：用到这张图的包都要退回旧画法。请求保持失败，下一位画出这张图时会再触发 error。');
      const liangUsesEmpty = users.some((item) => item.key === 'liang_shu' && item.states.includes('empty-inferred'));
      if (liangUsesEmpty) {
        await clickTest(page, 'hs-reception');
        await poll(page, visitOpen, null, (ok) => ok === true, '看空凳前没有打开接待页');
        await clickTest(page, 'visit-dismiss');
        const emptyProbe = await poll(
          page,
          probeInPage,
          { key: 'liang_shu', layerIds: users.filter((item) => item.key === 'liang_shu').map((item) => item.layerId) },
          (item) => item.seated.length === 0 && !item.empty && item.layerCount === 0 && item.stool,
          '梁叔的空凳没有退回旧凳子',
        );
        say('客人离开后的空凳：');
        const emptyJudge = judge([
          [!emptyProbe.empty && emptyProbe.layerCount === 0, '断言：梁叔的 empty-inferred 没有留下，页面上没有分层图'],
          [emptyProbe.stool, '断言：空凳是旧凳子 STOOL-REGISTERED'],
        ]);
        for (const line of emptyJudge.lines) say(line);
        if (emptyJudge.bad.length > 0) throw new Error(emptyJudge.bad.join('；'));
      }
      await page.close();
      const seen = [];
      for (const next of sittingOthers) {
        const extra = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        await extra.clock.install({ time: Date.now() });
        await extra.route('**/*', failBrokenLayer);
        await extra.addInitScript((seed) => {
          localStorage.setItem('fmo:v1:slotA', seed.slot);
          localStorage.setItem('fmo:v1:head', seed.head);
          localStorage.setItem('fmo:v1:ui', seed.ui);
          localStorage.setItem('fmo:v1:guide', seed.guide);
        }, saves[next]);
        const nextPage = await extra.newPage();
        await nextPage.goto(preview, { waitUntil: 'domcontentloaded' });
        try {
          await poll(nextPage, hasGuest, next, (ok) => ok === true, `没有看到 ${saves[next].arrived.name} 入座`);
        } catch (err) {
          const text = (await nextPage.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 180);
          throw new Error(`${err instanceof Error ? err.message : String(err)} 页面：${text}`);
        }
        const ids = (packs.find((item) => item.key === next).placement.layers ?? []).map((item) => item.id);
        const nextProbe = await poll(
          nextPage,
          probeInPage,
          { key: next, layerIds: ids },
          (item) => item.seated.includes(next) && !item.layered && item.layerCount === 0 && item.stool && item.oldPerson !== '' && !item.hit,
          `${saves[next].arrived.name} 没有退回旧画法`,
        );
        say(`${saves[next].arrived.name}（${next}）入座，同一地址的请求仍然失败：`);
        const result = oldChecks(saves[next].arrived.name, next, nextProbe);
        for (const line of result.lines) say(line);
        if (result.bad.length > 0) throw new Error(result.bad.join('；'));
        await extra.close();
        seen.push(next);
      }
      const urls = [...new Set(intercepted.map((url) => url.split('#')[0]))];
      say(`一共拦截 ${intercepted.length} 次，去掉 # 后的不同地址 ${urls.length} 个：`);
      for (const url of urls) say(`  ${url}`);
      say(urls.length === 1
        ? `这些包请求的是同一个地址。这个地址失败后，用到它的坐姿包${liangUsesEmpty ? '和梁叔空凳' : ''}都回到旧画法。`
        : '这些包的地址没有合成同一个。各自的请求失败后，对应的包回到旧画法。');
      say(`已退回旧画法的包：${breakKey}，${seen.join('，')}${liangUsesEmpty ? '，梁叔空凳' : ''}`);
    }
  } finally {
    await browser.close();
  }
  mkdirSync(outDir, { recursive: true });
  appendFileSync(join(outDir, 'shots.txt'), `${lines.join('\n')}\n\n`);
  say(`已写入 ${join(outDir, 'shots.txt')}`);
}

if (breakArg !== '') {
  await runBreak(breakArg);
} else {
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
}
