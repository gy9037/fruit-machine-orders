// #221：在已启动的预览上拍梁叔坐着、悬停、接待、离开后的空凳。
// 不新增依赖。Playwright 用 PLAYWRIGHT_MODULE 指向的路径，否则 import 'playwright'。
//
// 用法：node scripts/capture-liang-layers.mjs <预览地址> <输出目录>
//
// 四个状态怎么确定到达（不靠随机等待）：
// 1. 用领域代码从固定种子 [7,7,7,7] 造一档合法存档。首修改成 legacy、清空教学道具，
//    这样 StartCustomerFlow / Tick / DismissVisit 不会被教程拦住。
// 2. StartCustomerFlow 之后按 1000ms 推进时钟。来的不是梁叔就 DismissVisit，再等下一位，
//    直到当前访客的 candidateKey 是 liang_shu。种子固定，同一配置下顺序固定。
// 3. 把这档写进 localStorage（fmo:v1:slotA / head），并写上 prologueSeen 与跳过引导，
//    页面一打开就是梁叔坐在场景里。
// 4. 悬停：有分层包时用下一步找到的人物点；没有分层包时移到 hs-visit 的中心。
// 5. 人物可点：有分层包时，在人物层不透明、落在 person_hit_path 内、
//    并且 elementFromPoint 落在梁叔热区按钮上的采样里，只留周围 ±6 像素 8 个点
//    也都在按钮上的点，再取离这些点重心最近的一个。点不开直接失败并报坐标。
//    没有分层包时点 hs-visit 的中心，同样不改点别的热区。
// 6. 空凳：点 data-testid=visit-dismiss，等接待页和在座访客都消失。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-liang-layers.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const SEED = [7, 7, 7, 7];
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
  const reason = result?.reason ?? result?.failure ?? 'unknown';
  const detail = result?.detail ?? '';
  throw new Error(`${label} 失败：${reason} ${detail}`);
}

async function buildSave() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  try {
    const domain = await server.ssrLoadModule('/src/domain/index.ts');
    const storeMod = await server.ssrLoadModule('/src/app/store.ts');
    const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
    const dates = await server.ssrLoadModule('/src/app/local-date.ts');
    const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
    const validated = domain.validateConfig(raw);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    const config = validated.config;
    const createdOn = dates.localDate();
    const initial = domain.createInitialState({ sessionId: 'liang-layers-221', seed: SEED, config, createdOn });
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
      if (customer.candidateKey === 'liang_shu') landed = { visitId, name: customer.name };
      else dispatch({ type: 'DismissVisit', visitId });
    }
    if (landed === null) throw new Error(`固定种子下 24 位访客里没有梁叔：${seen.join(',')}`);
    const state = store.getState();
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(`存档不变量失败：\n${violations.join('\n')}`);
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'liang-layers-221', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档无法被游戏读回：${decoded.failure} ${decoded.detail}`);
    return {
      slot: JSON.stringify(env),
      head: JSON.stringify({ slot: 'A', seq: env.seq }),
      ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
      guide: JSON.stringify({ skipped: true }),
      arrived: { name: landed.name, visitId: landed.visitId, skipped: seen.slice(0, -1) },
    };
  } finally {
    await server.close();
  }
}

function liangProbe() {
  const visit = document.querySelector('[data-testid=visit-page]');
  const visitBox = visit?.getBoundingClientRect();
  const onVisit = visitBox !== undefined && visitBox.width > 20 && visitBox.height > 20;
  const scope = onVisit && visit ? visit : document;
  const stageEl = onVisit && visit ? visit : (document.querySelector('.scene-scale') ?? document.querySelector('[data-testid=scene]'));
  const stage = stageEl?.getBoundingClientRect() ?? null;
  const group = scope.querySelector('[data-customer-key="liang_shu"], [data-liang-state], [data-testid=visit-guest], [data-testid=hs-visit]') ?? (onVisit ? visit : null);
  const data = {};
  if (group) for (const [key, value] of Object.entries(group.dataset)) data[key] = value;
  const layers = [...scope.querySelectorAll('[data-liang-state] [data-layer-id]')].map((node) => node.getAttribute('data-layer-id'));
  return {
    stage: stage ? { x: stage.x, y: stage.y, width: stage.width, height: stage.height } : null,
    liang: group ? { present: true, selector: group.getAttribute('data-testid') ?? group.className, data } : { present: false, data: {} },
    layers,
  };
}

function stoolClip() {
  const stageEl = document.querySelector('.scene-scale') ?? document.querySelector('[data-testid=scene]');
  if (!stageEl) return null;
  const stage = stageEl.getBoundingClientRect();
  const pieces = [...document.querySelectorAll('[data-liang-state] .liang-layer, [data-testid=hs-visit], .sc-visitor, [data-testid=hs-reception]')];
  let top = null;
  for (const el of pieces) {
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    if (box.width > stage.width * 0.95 && box.height > stage.height * 0.95) continue;
    top = top === null ? box.top : Math.min(top, box.top);
  }
  const y = top === null ? stage.top + stage.height * 0.55 : Math.max(stage.top, top);
  return { x: stage.left, y, width: stage.width, height: Math.max(1, stage.bottom - y) };
}

function clampClip(box, viewport) {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const right = Math.min(viewport.width, Math.ceil(box.x + box.width));
  const bottom = Math.min(viewport.height, Math.ceil(box.y + box.height));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

async function shoot(page, file) {
  await page.screenshot({ path: file, type: 'png' });
}

async function scaleShot(page, png, file) {
  const scaled = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width * 3;
    canvas.height = img.height * 3;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法放大凳子近照');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
  }, png.toString('base64'));
  writeFileSync(file, Buffer.from(scaled, 'base64'));
}

async function pointOnLiang(page) {
  const layered = await page.locator('[data-liang-state="sitting-fixed"]').count();
  if (layered === 0) {
    const hit = page.locator('[data-testid=hs-visit]').first();
    const box = await hit.boundingBox();
    if (!box) throw new Error('没有分层包，也找不到 hs-visit');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, layered: false };
  }
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-liang-state="sitting-fixed"] [data-layer-id="liangshu-visible"]');
    return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 5000 });
  const found = await page.evaluate(async () => {
    const img = document.querySelector('[data-liang-state="sitting-fixed"] [data-layer-id="liangshu-visible"]');
    if (!(img instanceof HTMLImageElement)) return { ok: false, reason: '坐姿画面里没有人物层 liangshu-visible' };
    const button = document.querySelector('[data-liang-hit] button');
    const clip = button?.getAttribute('style') ?? '';
    const hit = clip.match(/path\(\s*evenodd\s*,\s*'([^']*)'/);
    if (hit === null) return { ok: false, reason: '梁叔热区按钮上没有 person_hit_path' };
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
      return foundButton?.getAttribute('data-testid') === 'hs-visit' || foundButton?.getAttribute('data-key') === 'hs-visit';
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
      return { ok: false, reason: `人物层有 ${opaque} 个不透明采样，没有一个落在 person_hit_path 里` };
    }
    if (onButton === 0) {
      const top = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => `${name}×${count}`).join('，');
      return { ok: false, reason: `person_hit_path 内 ${inPath} 个不透明采样都没有点中梁叔热区按钮。落点：${top || '无'}` };
    }
    if (interior.length === 0) {
      return { ok: false, reason: `${onButton} 个采样落在梁叔热区按钮上，没有一个周围 ±6 像素的 8 个点也都在按钮上` };
    }
    const cx = interior.reduce((sum, point) => sum + point.x, 0) / interior.length;
    const cy = interior.reduce((sum, point) => sum + point.y, 0) / interior.length;
    interior.sort((a, b) => ((a.x - cx) ** 2 + (a.y - cy) ** 2) - ((b.x - cx) ** 2 + (b.y - cy) ** 2));
    const chosen = interior[0];
    return { ok: true, x: chosen.x, y: chosen.y, opaque, inPath, onButton, interior: interior.length };
  });
  if (!found.ok) throw new Error(found.reason);
  return { x: found.x, y: found.y, layered: true };
}

async function captureWindow(browser, save, viewport, shots) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
  }, save);
  const page = await context.newPage();
  const tag = `${viewport.width}x${viewport.height}`;
  const record = async (step, extra = {}) => {
    const probe = await page.evaluate(liangProbe);
    shots.push({ file: `${tag}-${step}.png`, window: viewport, step, ...probe, ...extra });
  };
  try {
    await page.goto(preview, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForFunction(() => {
        const hit = document.querySelector('[data-testid=hs-visit]');
        return hit?.getAttribute('aria-label')?.includes('梁叔') === true || document.querySelector('[data-customer-key="liang_shu"]') !== null;
      }, null, { timeout: 20000 });
    } catch {
      const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600);
      throw new Error(`没有到达梁叔坐着的场景。页面：${text}`);
    }
    await shoot(page, join(outDir, `${tag}-sitting.png`));
    await record('sitting');

    const clip = clampClip(await page.evaluate(stoolClip), viewport);
    const raw = await page.screenshot({ clip, type: 'png' });
    await scaleShot(page, raw, join(outDir, `${tag}-stool-closeup.png`));
    await record('stool-closeup', { crop: clip, scale: 3 });

    const point = await pointOnLiang(page);
    await page.mouse.move(point.x, point.y);
    if (point.layered) {
      const onButton = await page.evaluate((p) => {
        const button = document.elementFromPoint(p.x, p.y)?.closest('button');
        return button?.getAttribute('data-testid') === 'hs-visit' || button?.getAttribute('data-key') === 'hs-visit';
      }, point);
      if (!onButton) throw new Error(`悬停点 (${Math.round(point.x)}, ${Math.round(point.y)}) 没有落在接待热区按钮上`);
    } else {
      await page.waitForFunction((p) => {
        const el = document.elementFromPoint(p.x, p.y);
        return el?.closest('[data-testid=hs-visit], [data-liang-hit], .scene-guest-target') !== null;
      }, point);
    }
    await shoot(page, join(outDir, `${tag}-hover.png`));
    await record('hover', { pointer: point });

    await page.mouse.click(point.x, point.y);
    try {
      await page.waitForSelector('[data-testid=visit-page]', { timeout: 4000 });
    } catch {
      throw new Error(`点击人物 (${Math.round(point.x)}, ${Math.round(point.y)}) 没有打开接待页`);
    }
    const visitName = await page.locator('[data-testid=visit-page]').innerText();
    if (!visitName.includes('梁叔')) {
      throw new Error(`点击人物 (${Math.round(point.x)}, ${Math.round(point.y)}) 打开的接待页不是梁叔`);
    }
    await shoot(page, join(outDir, `${tag}-visit.png`));
    await record('visit');

    const dismiss = page.locator('[data-testid=visit-dismiss]');
    if (await dismiss.isDisabled()) {
      const reason = await page.locator('[data-testid=visit-dismiss-reason]').innerText().catch(() => '');
      throw new Error(`送客按钮不可用：${reason}`);
    }
    await dismiss.click();
    await page.waitForFunction(() => document.querySelector('[data-testid=scene]') !== null
      && document.querySelector('[data-testid=visit-page]') === null
      && document.querySelector('[data-testid=hs-visit]') === null
      && document.querySelector('[data-customer-key="liang_shu"]') === null);
    await shoot(page, join(outDir, `${tag}-empty.png`));
    await record('empty');
  } finally {
    await context.close();
  }
}

const playwright = await loadPlaywright();
const save = await buildSave();
const browser = await playwright.chromium.launch({ headless: true });
const shots = [];
mkdirSync(outDir, { recursive: true });
try {
  for (const viewport of WINDOWS) await captureWindow(browser, save, viewport, shots);
} finally {
  await browser.close();
}
const report = { preview, seed: SEED, arrived: save.arrived, shots };
writeFileSync(join(outDir, 'shots.json'), `${JSON.stringify(report, null, 2)}\n`);
const steps = [...new Set(shots.map((shot) => shot.step))].join(',');
console.log(`已写入 ${outDir}（${shots.length} 张，步骤 ${steps}）`);
for (const shot of shots) {
  if (shot.step === 'hover' && shot.pointer) {
    console.log(`${shot.window.width}×${shot.window.height} 点击点 (${Math.round(shot.pointer.x)}, ${Math.round(shot.pointer.y)})`);
  }
}
console.log(`梁叔由固定种子到达，跳过的访客：${save.arrived.skipped.join(' → ') || '（第一位就是梁叔）'}`);
