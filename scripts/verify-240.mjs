// #240 十项复验。1280×720 与 1440×900。可公开核对的断言失败则退出码 1。
// 听感、投币私有参考图、客人贴凳观感标为「需私有资源复核」，不因此失败。
// 任务框高度落在 hud.css，与并行分支冲突，只记录测量，不改文件。
// 截图写到仓库外：VERIFY_240_OUT（默认 /tmp/verify-240）。
// 用法：node scripts/verify-240.mjs

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.env.VERIFY_240_OUT || join(tmpdir(), 'verify-240'));
const WINDOWS = [
  { tag: '1280x720', width: 1280, height: 720 },
  { tag: '1440x900', width: 1440, height: 900 },
];
/** 67fda29 上按 .dialog-body 与底栏以上视口相交量到的首屏可见像素。 */
const DETAIL_BEFORE = {
  '1280x720': { totalVis: 194181, upgrade: 35.6 },
  '1440x900': { totalVis: 348128, upgrade: 57.1 },
  '390x844': { totalVis: 31148, upgrade: 0 },
};
const REVEAL_MS = { gray: 1000, green: 1500, blue: 2000, purple: 3000, gold: 4000, red: 5000 };
const ID_RE = /\bit_\d+\b|\bbx_\d+\b|\bord_\d+\b|\bcu_\d+\b|\bsp_\d+\b|\bm\d+@|fmo:/;

mkdirSync(outDir, { recursive: true });

const report = [];
function row(item, method, result, verdict) {
  report.push({ item, method, result, verdict });
  console.log(`[${item}] ${verdict}｜${method}｜${result}`);
}

function must(result, label) {
  if (result?.ok) return result;
  throw new Error(`${label} 失败：${result?.reason ?? result?.failure ?? 'unknown'} ${result?.detail ?? ''}`);
}

async function loadDomain(server) {
  return server.ssrLoadModule('/src/domain/index.ts');
}

function applyAll(domain, state, config, today, bodies) {
  for (const body of bodies) {
    state = must(domain.apply(state, {
      ...body,
      meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
    }, { config, today }), body.type).state;
  }
  return state;
}

function tickUntil(domain, state, config, today, pred, step = 1000, cap = 400) {
  for (let i = 0; i < cap && !pred(state); i += 1) {
    state = applyAll(domain, state, config, today, [{ type: 'Tick', online: true, deltaMs: step }]);
  }
  if (!pred(state)) throw new Error('计时没有到达预期');
  return state;
}

async function buildSaves(server) {
  const domain = await loadDomain(server);
  const envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
  const coin = await server.ssrLoadModule('/src/ui/coin-c2.ts');
  const prologue = await server.ssrLoadModule('/src/ui/views/prologue.ts');
  const player = await server.ssrLoadModule('/src/ui/prologue-player.ts');
  const tasks = JSON.parse(readFileSync(join(root, 'src/domain/config/tasks.json'), 'utf8'));
  const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
  const validated = domain.validateConfig(raw);
  if (!validated.ok) throw new Error(validated.errors.join('\n'));
  const config = validated.config;
  const today = '2026-11-25';

  const qualities = Object.fromEntries(config.qualities.map((q) => [q.id, q.revealMs]));
  const qualityOk = Object.entries(REVEAL_MS).every(([id, ms]) => qualities[id] === ms) && config.boxes.openMs === 1000;

  let search = domain.createInitialState({ sessionId: 'verify-240-search', seed: [240, 11, 25, 1], config, createdOn: today });
  const drive = domain.firstRepairView(search).parts.find((part) => part.role === 'drive');
  search = applyAll(domain, search, config, today, [drive.repair, { type: 'BuyFirstRepairBox' }]);
  const box = search.boxes;
  const entryTimes = box.entries.map((entry) => {
    const item = search.inventory.items[entry.itemId];
    return { quality: item.quality, revealMs: entry.revealMs, expect: REVEAL_MS[item.quality] };
  });
  const before = applyAll(domain, search, config, today, [{ type: 'Tick', online: true, deltaMs: 999 }]);
  const after = applyAll(domain, before, config, today, [{ type: 'Tick', online: true, deltaMs: 1 }]);

  let played = domain.createInitialState({ sessionId: 'verify-240-play', seed: [240, 11, 25, 2], config, createdOn: today });
  const repair = (role) => {
    const part = domain.firstRepairView(played).parts.find((item) => item.role === role);
    if (part?.repair == null) throw new Error(`没有${role}的修理命令`);
    played = applyAll(domain, played, config, today, [part.repair]);
  };
  repair('drive');
  played = applyAll(domain, played, config, today, [{ type: 'BuyFirstRepairBox' }]);
  played = tickUntil(domain, played, config, today, (s) => s.boxes === null, 1000, 80);
  repair('power');
  played = applyAll(domain, played, config, today, [
    { type: 'InsertCoins', amountMinor: 100 },
    { type: 'SetBet', symbolId: 'apple', amount: 1 },
    { type: 'StartSpin' },
  ]);
  played = applyAll(domain, played, config, today, [
    { type: 'CompleteSpin', spinId: played.machine.pendingSpin.spinId },
    { type: 'SellFruit', fruitId: 'apple', qty: 20 },
  ]);
  if (!domain.tutorialFacts(played).completed) throw new Error('教学首抽卖出后仍未完成');
  played = applyAll(domain, played, config, today, [{ type: 'StartCustomerFlow' }]);
  played = tickUntil(domain, played, config, today, (s) => s.customers.activeVisitId !== null, 1000, 400);

  const counter = played.counters.item + 1;
  const ledgerId = `it_${String(counter).padStart(6, '0')}`;
  const ledgerDef = config.items.find((d) => d.id === 'ledger');
  played = {
    ...played,
    counters: { ...played.counters, item: counter, box: Math.max(played.counters.box, 1) },
    inventory: {
      ...played.inventory,
      items: {
        ...played.inventory.items,
        [ledgerId]: {
          id: ledgerId,
          defId: 'ledger',
          kind: ledgerDef.kind,
          quality: ledgerDef.qualityId,
          location: 'warehouse',
          slot: null,
          source: { kind: 'box', boxId: 'bx_000001' },
          upgrade: domain.newInstanceUpgrade(config, 'ledger'),
        },
      },
    },
  };
  const violations = domain.checkInvariants(played, config);
  if (violations.length > 0) throw new Error(violations.join('\n'));

  let fresh = domain.createInitialState({ sessionId: 'verify-240-fresh', seed: [240, 11, 25, 3], config, createdOn: today });
  const freshViolations = domain.checkInvariants(fresh, config);
  if (freshViolations.length > 0) throw new Error(freshViolations.join('\n'));
  const freshPacked = envelope.buildEnvelope(fresh, {
    seq: Math.max(1, fresh.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: 'verify-240-fresh', writerGeneration: 1 },
  });

  const packed = envelope.buildEnvelope(played, {
    seq: Math.max(1, played.seq), savedAt: Date.now(), gameVersion: '0.0.0',
    writer: { writerId: 'verify-240', writerGeneration: 1 },
  });
  const decoded = envelope.decodeEnvelope(JSON.stringify(packed), { config });
  if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);

  const waiting = [0, 1, 2, 3, 4, 5, 6, 7].map((rank) => coin.c2WaitingX(rank));
  const headWaiting = coin.c2RenderedCoinState(100, 0, 0);
  const headMoving = coin.c2RenderedCoinState(400, 0, 0);
  const queued = coin.c2RenderedCoinState(100, 1, 1);
  const queuedCurve = coin.c2CoinState(100, 1, 1);

  const story = new player.StoryPlayer('first', { now: () => 0, timer: () => {}, onChange: () => {} });
  const soundHtml = prologue.renderPrologueSound({
    status: null, error: null, notice: null, musicOnly: true, musicChoice: 'vaporware', expanded: true,
  });

  return {
    qualityOk, qualities, openMs: config.boxes.openMs, entryTimes,
    openingAt999: before.boxes?.status, revealAt1000: after.boxes?.status, revealElapsed: after.boxes?.revealElapsedMs,
    slot: JSON.stringify(packed),
    head: JSON.stringify({ slot: 'A', seq: packed.seq }),
    ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'vaporware' }),
    guide: JSON.stringify({ done: true, skipped: true, session: played.sessionId }),
    settings: JSON.stringify({ volume: 0.4, muted: false, reducedMotion: true }),
    freshSlot: JSON.stringify(freshPacked),
    freshHead: JSON.stringify({ slot: 'A', seq: freshPacked.seq }),
    ledgerId,
    beginner: tasks.tasks.filter((task) => task.category === 'beginner').map((task) => task.title),
    waiting, headWaiting, headMoving, queuedX: queued?.x, curveX: queuedCurve?.x,
    storyPlaying: story.view().playing, storyShot: story.view().shot,
    soundHasOff: soundHtml.includes('关闭音乐'),
    soundHasConfirm: soundHtml.includes('开始开场') || soundHtml.includes('关闭音乐并继续'),
  };
}

const DETAIL_METRICS = `(() => {
  const dialog = document.querySelector('.part-detail-dialog');
  const body = dialog?.querySelector('.dialog-body');
  const bar = document.querySelector('.global-chrome-bottom');
  const sections = [...document.querySelectorAll('.part-detail-section')];
  if (!dialog || !body) return { missing: true };
  body.scrollTop = 0;
  const edge = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      top: r.top + parseFloat(cs.borderTopWidth || 0),
      left: r.left + parseFloat(cs.borderLeftWidth || 0),
      right: r.right - parseFloat(cs.borderRightWidth || 0),
      bottom: r.bottom - parseFloat(cs.borderBottomWidth || 0),
    };
  };
  const bodyClip = edge(body);
  const barTop = bar ? bar.getBoundingClientRect().top : window.innerHeight;
  const view = { top: 0, left: 0, right: window.innerWidth, bottom: Math.min(window.innerHeight, barTop) };
  const shownOf = (el) => {
    const r = el.getBoundingClientRect();
    let top = r.top, left = r.left, right = r.right, bottom = r.bottom;
    for (const c of [bodyClip, view]) {
      top = Math.max(top, c.top); left = Math.max(left, c.left);
      right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom);
    }
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    const vis = Math.max(0, right - left) * Math.max(0, bottom - top);
    return { area: Math.round(area), vis: Math.round(vis), ratio: area > 0 ? Math.round(vis / area * 1000) / 10 : 0 };
  };
  const rows = sections.map((section) => ({ label: section.getAttribute('aria-label'), border: getComputedStyle(section).borderTopWidth, ...shownOf(section) }));
  const d = dialog.getBoundingClientRect();
  const totalArea = rows.reduce((sum, row) => sum + row.area, 0);
  const totalVis = rows.reduce((sum, row) => sum + row.vis, 0);
  return {
    bodyH: Math.round(body.clientHeight), scrollH: body.scrollHeight,
    dialog: { top: Math.round(d.top * 10) / 10, bottom: Math.round(d.bottom * 10) / 10, left: Math.round(d.left * 10) / 10, right: Math.round(d.right * 10) / 10, h: Math.round(d.height), w: Math.round(d.width) },
    barTop: Math.round(barTop * 10) / 10, vw: window.innerWidth, vh: window.innerHeight,
    coversBar: d.bottom > barTop + 1,
    offscreen: d.top < -1 || d.left < -1 || d.right > window.innerWidth + 1 || d.bottom > window.innerHeight + 1,
    rows, totalArea, totalVis,
    totalRatio: totalArea > 0 ? Math.round(totalVis / totalArea * 1000) / 10 : 0,
  };
})()`;

function startChrome(port, userDir) {
  const chromeBin = process.env.CHROME_PATH || '/usr/bin/google-chrome';
  const chrome = spawn(chromeBin, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  return chrome;
}

async function waitJson(port) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch { /* chrome 还没听端口 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Chrome 调试端口没有起来');
}

class Page {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const page = new Page(ws);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      const slot = page.pending.get(msg.id);
      if (!slot) return;
      page.pending.delete(msg.id);
      if (msg.error) slot.reject(new Error(msg.error.message));
      else slot.resolve(msg.result);
    });
    return page;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(detail);
    }
    return result.result.value;
  }
  close() { this.ws.close(); }
}

async function openPage(port, browser, url, viewport, seed) {
  const { browserContextId } = await browser.send('Target.createBrowserContext');
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const listed = await fetch(`http://127.0.0.1:${port}/json/list`).then((res) => res.json());
  const target = listed.find((item) => item.id === targetId);
  if (!target?.webSocketDebuggerUrl) throw new Error('没有拿到隔离窗口');
  const page = await Page.connect(target.webSocketDebuggerUrl);
  page.targetId = targetId;
  page.browserContextId = browserContextId;
  page.browser = browser;
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false,
  });
  await page.send('Page.navigate', { url });
  await page.eval(`new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (location.origin === ${JSON.stringify(new URL(url).origin)} && document.body) resolve(true);
      else if (Date.now() - started > 20000) resolve(false);
      else setTimeout(tick, 50);
    };
    tick();
  })`);
  if (seed) {
    await page.eval(`(() => {
      ${seed}
      localStorage.setItem('fmo:verify-marker','set');
      const block = () => {};
      Storage.prototype.setItem = block;
      Storage.prototype.removeItem = block;
      Storage.prototype.clear = block;
      location.reload();
    })()`);
  }
  const ready = await page.eval(`new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const ui = document.querySelector('[data-testid=prologue], [data-testid=scene], [data-testid=global-chrome-top]');
      const marked = ${seed ? `localStorage.getItem('fmo:verify-marker') === 'set'` : 'true'};
      if (ui && marked) resolve(true);
      else if (Date.now() - started > 20000) resolve(false);
      else setTimeout(tick, 100);
    };
    tick();
  })`);
  if (!ready) {
    const info = await page.eval(`({ href: location.href, marker: localStorage.getItem('fmo:verify-marker'), text: (document.body?.innerText || '').slice(0, 180) })`);
    throw new Error(`页面没有按初始化脚本起来 ${JSON.stringify(info)}`);
  }
  return page;
}

async function closePage(page) {
  page.close();
  if (page.browserContextId) await page.browser.send('Target.disposeBrowserContext', { browserContextId: page.browserContextId }).catch(() => {});
}

async function shot(page, name) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  const file = join(outDir, `${name}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

const visibleProbe = `(() => {
  const bits = [];
  const root = document.body;
  const walk = (el) => {
    if (!(el instanceof Element)) return;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    for (const attr of ['title', 'aria-label', 'alt']) {
      const value = el.getAttribute(attr);
      if (value) bits.push(value);
    }
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) bits.push(node.nodeValue || '');
    }
    for (const child of el.children) walk(child);
  };
  walk(root);
  return bits.join('\\n');
})()`;

async function main() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4178, strictPort: true },
    logLevel: 'error',
  });
  await server.listen();
  const origin = 'http://127.0.0.1:4178/';
  const port = 9334;
  const userDir = join(tmpdir(), `verify-240-chrome-${process.pid}`);
  const chrome = startChrome(port, userDir);
  let failed = false;
  try {
    const saves = await buildSaves(server);
    await waitJson(port);
    const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((res) => res.json());
    const browser = await Page.connect(version.webSocketDebuggerUrl);

    const qualityText = saves.entryTimes.map((e) => `${e.quality}:${e.revealMs}`).join(' ');
    const timingOk = saves.qualityOk
      && saves.entryTimes.every((e) => e.revealMs === e.expect)
      && saves.openingAt999 === 'opening'
      && saves.revealAt1000 === 'revealing'
      && saves.revealElapsed === 0;
    row(3, '配置 + 教学箱入场 999/1000ms 与逐件 revealMs',
      `openMs=${saves.openMs} 品质=${JSON.stringify(saves.qualities)} 箱内=${qualityText} 999ms=${saves.openingAt999} 1000ms=${saves.revealAt1000}/${saves.revealElapsed}`,
      timingOk ? '通过' : '不通过');
    if (!timingOk) failed = true;

    const gaps = saves.waiting.slice(1).map((x, i) => Math.round((x - saves.waiting[i]) * 10) / 10);
    const waitingSeparated = saves.queuedX !== saves.curveX && saves.headMoving && Math.abs(saves.headMoving.x - (saves.headWaiting?.x ?? 0)) > 50;
    row(2, '公开函数 c2WaitingX / c2RenderedCoinState',
      `已核：等待币 x=${saves.waiting.map((n) => Math.round(n)).join(',')}，间距=${gaps.join('/')}，与投入曲线分离=${waitingSeparated}，队首推进 x=${Math.round(saves.headMoving?.x ?? -1)}。跳过：没有私有硬币图，未断言槽内并排像素是否符合参考图。`,
      waitingSeparated ? '需私有资源复核' : '不通过');
    if (!waitingSeparated) failed = true;

    row(1, 'StoryPlayer 构造即播放；音乐面板源码含「关闭音乐」、不含开场确认',
      `playing=${saves.storyPlaying} shot=${saves.storyShot} 关闭音乐=${saves.soundHasOff} 确认文案=${saves.soundHasConfirm} 公开构建无 .local/audio-r5`,
      saves.storyPlaying && saves.storyShot === 0 && saves.soundHasOff && !saves.soundHasConfirm ? '需私有资源复核' : '不通过');
    if (!(saves.storyPlaying && saves.soundHasOff && !saves.soundHasConfirm)) failed = true;

    const freshSeed = `localStorage.clear();`;
    for (const viewport of WINDOWS) {
      const fresh = await openPage(port, browser, origin, viewport, freshSeed);
      try {
        const opening = await fresh.eval(`(() => {
          const prologue = document.querySelector('[data-testid=prologue]');
          const text = document.body.innerText || '';
          return {
            phase: prologue?.getAttribute('data-phase') || '',
            playing: prologue?.getAttribute('data-playing') || '',
            shot: prologue?.getAttribute('data-shot') || '',
            progress: document.querySelector('[data-testid=prologue-progress]')?.textContent || '',
            confirm: text.includes('开始开场') || text.includes('关闭音乐并继续'),
            topRight: !!document.querySelector('[data-action=prologue-sound-settings]'),
            musicLabel: document.querySelector('[data-action=prologue-sound-settings] span')?.textContent || '',
          };
        })()`);
        await shot(fresh, `${viewport.tag}-prologue`);
        await fresh.eval(`new Promise((resolve) => setTimeout(resolve, 5200))`);
        const later = await fresh.eval(`document.querySelector('[data-testid=prologue-progress]')?.textContent || ''`);
        const advanced = later !== opening.progress && opening.playing === 'true' && !opening.confirm && opening.topRight;
        row(1, `${viewport.tag} 开场 DOM`,
          `shot=${opening.shot} playing=${opening.playing} 进度「${opening.progress.trim()}」→「${later.trim()}」 确认框=${opening.confirm} 右上角声音=${opening.topRight} 标签=${opening.musicLabel}`,
          advanced ? '通过' : '不通过');
        if (!advanced) failed = true;
      } finally {
        await closePage(fresh);
      }
    }

    const seed = `localStorage.setItem('fmo:v1:slotA', ${JSON.stringify(saves.slot)});
      localStorage.setItem('fmo:v1:head', ${JSON.stringify(saves.head)});
      localStorage.setItem('fmo:v1:ui', ${JSON.stringify(saves.ui)});
      localStorage.setItem('fmo:v1:guide', ${JSON.stringify(saves.guide)});
      localStorage.setItem('fmo:v1:settings', ${JSON.stringify(saves.settings)});`;

    for (const viewport of WINDOWS) {
        const emptySeed = `localStorage.setItem('fmo:v1:slotA', ${JSON.stringify(saves.freshSlot)});
          localStorage.setItem('fmo:v1:head', ${JSON.stringify(saves.freshHead)});
          localStorage.setItem('fmo:v1:ui', ${JSON.stringify(saves.ui)});
          localStorage.setItem('fmo:v1:guide', ${JSON.stringify({ done: true, skipped: true })});
          localStorage.setItem('fmo:v1:settings', ${JSON.stringify(saves.settings)});`;
        const blank = await openPage(port, browser, origin, viewport, emptySeed);
        let emptyHarvest = { harvest: '', harvestValue: '', harvestAria: '', session: '' };
        try {
          emptyHarvest.session = await blank.eval(`(() => { try { return JSON.parse(localStorage.getItem('fmo:v1:slotA') || '{}').state?.sessionId || ''; } catch { return 'bad'; } })()`);
          await blank.eval(`document.querySelector('[data-testid=quick-machine]')?.click()`);
          await blank.eval(`new Promise((resolve) => {
            const started = Date.now();
            const tick = () => document.querySelector('[data-testid=machine-harvest-readout]') || Date.now() - started > 8000 ? resolve(true) : setTimeout(tick, 50);
            tick();
          })`);
          const read = await blank.eval(`(() => {
            const harvest = document.querySelector('[data-testid=machine-harvest-readout]');
            return {
              harvest: (harvest?.textContent || '').replace(/\\s+/g, ''),
              harvestValue: harvest?.getAttribute('data-value') || '',
              harvestAria: harvest?.getAttribute('aria-label') || '',
            };
          })()`);
          emptyHarvest = { ...emptyHarvest, ...read };
          await shot(blank, `${viewport.tag}-harvest-empty`);
        } finally {
          await closePage(blank);
        }

        const page = await openPage(port, browser, origin, viewport, seed);
        try {
          await page.eval(`document.querySelector('[data-testid=quick-machine]')?.click()`);
        await page.eval(`new Promise((resolve) => {
          const tick = () => document.querySelector('[data-testid=machine-harvest-readout]') ? resolve(true) : setTimeout(tick, 50);
          tick();
        })`);
        const machine = await page.eval(`(() => {
          const harvest = document.querySelector('[data-testid=machine-harvest-readout]');
          const small = [...document.querySelectorAll('.m35-lamp.icon-sm:not(.m35-luck)')];
          const repair = [...document.querySelectorAll('summary, h2, .repair-goal')].map((el) => el.textContent || '').join(' | ');
          return {
            harvest: (harvest?.textContent || '').replace(/\\s+/g, ''),
            harvestValue: harvest?.getAttribute('data-value') || '',
            harvestAria: harvest?.getAttribute('aria-label') || '',
            small: small.length,
            inner: small.map((el) => el.querySelector('.m35-lamp-inner-mult')?.textContent || ''),
            outerOnSmall: small.filter((el) => el.querySelector('.m35-lamp-mult')).length,
            outer: document.querySelectorAll('.m35-lamp-mult').length,
            pressed: document.querySelector('[data-testid=lamp-multipliers-toggle]')?.getAttribute('aria-pressed') || '',
            repair,
          };
        })()`);
        await shot(page, `${viewport.tag}-machine`);
        await page.eval(`document.querySelector('[data-testid=lamp-multipliers-toggle]')?.click()`);
        const toggled = await page.eval(`(() => {
          const small = [...document.querySelectorAll('.m35-lamp.icon-sm:not(.m35-luck)')];
          return {
            pressed: document.querySelector('[data-testid=lamp-multipliers-toggle]')?.getAttribute('aria-pressed') || '',
            inner: small.every((el) => el.querySelector('.m35-lamp-inner-mult')?.textContent === '×3'),
            outerOnSmall: small.filter((el) => el.querySelector('.m35-lamp-mult')).length,
            outer: document.querySelectorAll('.m35-lamp-mult').length,
          };
        })()`);
        const lampsOk = machine.small > 0 && machine.inner.every((text) => text === '×3') && machine.outer === 0
          && machine.pressed === 'false' && toggled.pressed === 'true' && toggled.inner && toggled.outerOnSmall === 0 && toggled.outer > 0;
        row(4, `${viewport.tag} 灯盘内标与外围开关`,
          `小图标 ${machine.small} 内标 ${machine.inner[0] || '无'} 关时外围 ${machine.outer} 开时外围 ${toggled.outer} 小图标外围 ${toggled.outerOnSmall}`,
          lampsOk ? '通过' : '不通过');
        if (!lampsOk) failed = true;
        const textAgrees = (text, value) => text === '' || text === value;
        const harvestOk = emptyHarvest.harvestValue === '0000'
          && emptyHarvest.harvestAria === '尚无收获记录'
          && textAgrees(emptyHarvest.harvest, '0000')
          && machine.harvestValue === '0020'
          && machine.harvestAria === '本局收获 · 苹果 20'
          && textAgrees(machine.harvest, '0020');
        row(5, `${viewport.tag} 本局收获读数`,
          `空档 data-value=${emptyHarvest.harvestValue} aria=${emptyHarvest.harvestAria} text=${emptyHarvest.harvest || '（图片数字，无文本）'}；教学后 data-value=${machine.harvestValue} aria=${machine.harvestAria} text=${machine.harvest || '（图片数字，无文本）'}`,
          harvestOk ? '通过' : '不通过');
        if (!harvestOk) failed = true;
        const repairSlot = await page.eval(`(() => {
          const slot = document.querySelector('.mc-board > .first-repair, .mc-board > .repair-history, .machine-page > .first-repair');
          const button = document.querySelector('[data-testid=machine-calibration]');
          return { dropdown: slot ? (slot.querySelector('summary')?.textContent || slot.textContent || '').slice(0, 80) : '', hasButton: !!button };
        })()`);
        if (repairSlot.hasButton) {
          await page.eval(`document.querySelector('[data-testid=machine-calibration]')?.click()`);
          await page.eval(`new Promise((resolve) => {
            const started = Date.now();
            const tick = () => document.querySelector('[data-key="dlg-repair-history"]') || Date.now() - started > 3000 ? resolve(true) : setTimeout(tick, 40);
            tick();
          })`);
        }
        const repairOpen = await page.eval(`(() => {
          const dialog = document.querySelector('[data-key="dlg-repair-history"]');
          const slot = document.querySelector('.mc-board > .first-repair, .mc-board > .repair-history, .machine-page > .first-repair');
          return {
            title: dialog?.querySelector('h2')?.textContent || '',
            dropdown: slot ? (slot.querySelector('summary')?.textContent || '').slice(0, 80) : '',
          };
        })()`);
        await page.eval(`document.querySelector('[data-key="dlg-repair-history"] [data-testid=dialog-cancel]')?.click()`);
        const repairOk = repairSlot.dropdown === '' && repairSlot.hasButton && repairOpen.title === '修理与开台记录' && repairOpen.dropdown === '';
        row(10, `${viewport.tag} 打开机台修理记录位置`,
          `顶栏下拉=${repairSlot.dropdown || '无'} 查看修理记录=${repairSlot.hasButton} 点开后标题=${repairOpen.title || '无'} 点开后下拉=${repairOpen.dropdown || '无'}`,
          repairOk ? '通过' : '不通过');
        if (!repairOk) failed = true;

        await page.eval(`document.querySelector('[data-testid=quick-order-overlay]')?.click()`);
        await page.eval(`new Promise((resolve) => {
          const started = Date.now();
          const tick = () => {
            const panel = document.querySelector('[data-testid=quick-orders-dialog]');
            if (panel && panel.getBoundingClientRect().width > 100) resolve(true);
            else if (Date.now() - started > 5000) resolve(false);
            else setTimeout(tick, 50);
          };
          tick();
        })`);
        const tasks = await page.eval(`(() => {
          const button = document.querySelector('[data-testid=quick-order-overlay]');
          const panel = document.querySelector('[data-testid=quick-orders-dialog]');
          const phone = document.querySelector('[data-testid=task-phone]');
          const rect = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { width: r.width, height: r.height, top: r.top, right: r.right, bottom: r.bottom, left: r.left };
          };
          const originalH = window.innerHeight - 144;
          return {
            button: (button?.textContent || '').replace(/\\s+/g, ''),
            title: document.querySelector('#quick-orders-title')?.textContent || '',
            rows: [...document.querySelectorAll('[data-testid=task-row] h3')].map((el) => el.textContent || ''),
            panel: rect(panel),
            phone: rect(phone),
            vw: window.innerWidth,
            vh: window.innerHeight,
            originalH,
            tabs: [...document.querySelectorAll('[data-testid=task-phone] .phone-tab-label')].map((el) => el.textContent || ''),
          };
        })()`);
        await shot(page, `${viewport.tag}-tasks`);
        const expectedW = Math.min(860, tasks.vw - 32) * 2 / 3;
        const widthOk = tasks.panel && Math.abs(tasks.panel.width - expectedW) < 3;
        const onRight = tasks.panel && Math.abs(tasks.vw - tasks.panel.right - 16) < 3;
        const phoneLeft = tasks.phone && tasks.panel && tasks.phone.right <= tasks.panel.left + 2;
        const heightRatio = tasks.panel ? tasks.panel.height / tasks.originalH : 0;
        const titlesOk = saves.beginner.every((title) => tasks.rows.some((rowText) => rowText.includes(title)));
        const phoneTabs = tasks.tabs.includes('群聊') && tasks.tabs.includes('订单');
        await page.eval(`document.querySelector('[data-testid=task-phone] [data-action=phone-tab][data-arg=orders]')?.click()`);
        const ordersOpen = await page.eval(`document.querySelector('[data-testid=task-phone] [data-action=phone-tab][data-arg=orders]')?.getAttribute('aria-selected') === 'true'`);
        await page.eval(`document.querySelector('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]')?.click()`);
        const chatOpen = await page.eval(`document.querySelector('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]')?.getAttribute('aria-selected') === 'true'`);
        const taskOk = tasks.button === '任务' && tasks.title === '任务' && titlesOk && widthOk && onRight && phoneLeft && phoneTabs && ordersOpen && chatOpen;
        row(6, `${viewport.tag} 任务按钮、表、手机`,
          `按钮=${tasks.button} 标题=${tasks.title} 新手=${tasks.rows.join('、')} 宽=${Math.round(tasks.panel?.width || 0)}/${Math.round(expectedW)} 右距=${Math.round((tasks.vw - (tasks.panel?.right || 0)) * 10) / 10} 高=${Math.round(tasks.panel?.height || 0)} 相对原高 ${Math.round(heightRatio * 1000) / 10}%（2/3≈66.7%，高度是否再缩正在问用户，本次不改 hud.css） 手机在左=${phoneLeft} 页签=${tasks.tabs.join('/')} 订单可开=${ordersOpen} 群聊可开=${chatOpen}`,
          taskOk ? '待用户确认' : '不通过');
        if (!taskOk) failed = true;
        await page.eval(`document.querySelector('[data-testid=quick-orders-close]')?.click()`);

        await page.eval(`document.querySelector('[data-testid=quick-workshop]')?.click()`);
        await page.eval(`new Promise((resolve) => {
          const tick = () => document.querySelector('[data-action=ws-part-info]') ? resolve(true) : setTimeout(tick, 50);
          tick();
        })`);
        await page.eval(`document.querySelector('[data-action=ws-part-info][data-arg=${JSON.stringify(saves.ledgerId)}]')?.click()`);
        await page.eval(`new Promise((resolve) => {
          const tick = () => document.querySelector('[data-testid=ws-part-detail]') ? resolve(true) : setTimeout(tick, 50);
          tick();
        })`);
        const detail = await page.eval(DETAIL_METRICS);
        const detailText = await page.eval(`document.querySelector('[data-testid=ws-part-detail]')?.innerText || ''`);
        await shot(page, `${viewport.tag}-part-detail`);
        const before = DETAIL_BEFORE[viewport.tag];
        const upgrade = detail.rows?.find((section) => section.label === '升级条件');
        const bordered = (detail.rows || []).every((section) => parseFloat(section.border) >= 1);
        const detailOk = !detail.missing && detail.rows?.length >= 4 && bordered
          && upgrade && upgrade.ratio >= 99.5 && detail.totalVis > before.totalVis
          && !detail.coversBar && !detail.offscreen;
        row(7, `${viewport.tag} 零件详情正文区`,
          `修前可见 ${before.totalVis}px（升级条件 ${before.upgrade}%） 修后可见 ${detail.totalVis}px（${detail.totalRatio}%） 升级条件 ${upgrade?.ratio ?? '无'}% 正文高 ${detail.bodyH}/${detail.scrollH} 框底 ${detail.dialog?.bottom}/底栏 ${detail.barTop} 越界=${detail.offscreen} 盖底栏=${detail.coversBar} 分区 ${detail.rows?.map((section) => `${section.label}:${section.ratio}%`).join(' ')}`,
          detailOk ? '通过' : '不通过');
        if (!detailOk) failed = true;
        const detailIds = ID_RE.test(detailText);
        await page.eval(`document.querySelector('[data-testid=dialog-cancel]')?.click()`);

        const pages = ['scene', 'machine', 'inventory', 'shop', 'search', 'workshop'];
        const leaks = [];
        for (const name of pages) {
          await page.eval(`document.querySelector('[data-testid=quick-${name}]')?.click()`);
          await page.eval(`new Promise((r) => setTimeout(r, 80))`);
          const text = await page.eval(visibleProbe);
          if (ID_RE.test(text)) leaks.push(`${name}:${text.match(ID_RE)?.[0]}`);
        }
        if (detailIds) leaks.push('part-detail');
        row(8, `${viewport.tag} 可见文字/title/aria-label/alt`,
          leaks.length === 0 ? '机台、库存、旧货铺、搜箱、改装、零件详情都没有道具或资源编号' : leaks.join(' '),
          leaks.length === 0 ? '通过' : '不通过');
        if (leaks.length > 0) failed = true;

        await page.eval(`document.querySelector('[data-testid=quick-scene]')?.click()`);
        const stool = await page.eval(`(() => {
          const nodes = [...document.querySelectorAll('[data-testid=scene-stool], .scene-stool, .scene-stool-art, [data-testid=visit-stool]')];
          const guest = document.querySelector('[data-testid=hs-visit], .stage-guest');
          const describe = (el) => {
            if (!el) return null;
            const style = getComputedStyle(el);
            const img = el.matches('img') ? el : el.querySelector('img');
            return {
              testid: el.getAttribute('data-testid') || el.className,
              filter: style.filter,
              shadow: style.boxShadow,
              loaded: img ? img.naturalWidth > 0 : null,
            };
          };
          return { stools: nodes.map(describe), guest: describe(guest), illustrated: !!document.querySelector('.scene-illustrated') };
        })()`);
        await shot(page, `${viewport.tag}-scene`);
        const glow = stool.stools.some((item) => (item.filter && item.filter !== 'none') || (item.shadow && item.shadow !== 'none'));
        row(9, `${viewport.tag} 凳子光效与客人贴合`,
          `已核：插画场景=${stool.illustrated}，凳子节点=${stool.stools.length}，节点光效=${glow}。跳过：公开构建没有客人与凳子图层，未断言臀线贴凳面，也未断言凳子像素上没有光晕。`,
          glow ? '不通过' : '需私有资源复核');
        if (glow) failed = true;
      } finally {
        await closePage(page);
      }
    }

    const narrow = { tag: '390x844', width: 390, height: 844 };
    const narrowSeed = `localStorage.setItem('fmo:v1:slotA', ${JSON.stringify(saves.slot)});
      localStorage.setItem('fmo:v1:head', ${JSON.stringify(saves.head)});
      localStorage.setItem('fmo:v1:ui', ${JSON.stringify(saves.ui)});
      localStorage.setItem('fmo:v1:guide', ${JSON.stringify(saves.guide)});
      localStorage.setItem('fmo:v1:settings', ${JSON.stringify(saves.settings)});`;
    const narrowPage = await openPage(port, browser, origin, narrow, narrowSeed);
    try {
      await narrowPage.eval(`document.querySelector('[data-testid=quick-workshop]')?.click()`);
      await narrowPage.eval(`new Promise((resolve) => {
        const tick = () => document.querySelector('[data-action=ws-part-info]') ? resolve(true) : setTimeout(tick, 50);
        tick();
      })`);
      await narrowPage.eval(`document.querySelector('[data-action=ws-part-info][data-arg=${JSON.stringify(saves.ledgerId)}]')?.click()`);
      await narrowPage.eval(`new Promise((resolve) => {
        const tick = () => document.querySelector('[data-testid=ws-part-detail]') ? resolve(true) : setTimeout(tick, 50);
        tick();
      })`);
      const detail = await narrowPage.eval(DETAIL_METRICS);
      await shot(narrowPage, `${narrow.tag}-part-detail`);
      const before = DETAIL_BEFORE[narrow.tag];
      const upgrade = detail.rows?.find((section) => section.label === '升级条件');
      const narrowOk = !detail.missing && !detail.coversBar && !detail.offscreen && detail.totalVis > before.totalVis;
      row(7, `${narrow.tag} 零件详情不越界`,
        `修前可见 ${before.totalVis}px（升级条件 ${before.upgrade}%） 修后可见 ${detail.totalVis}px（升级条件 ${upgrade?.ratio ?? '无'}%） 框 ${detail.dialog?.left},${detail.dialog?.top}–${detail.dialog?.right},${detail.dialog?.bottom} 视口 ${detail.vw}×${detail.vh} 底栏 ${detail.barTop} 越界=${detail.offscreen} 盖底栏=${detail.coversBar}`,
        narrowOk ? '通过' : '不通过');
      if (!narrowOk) failed = true;
    } finally {
      await closePage(narrowPage);
    }
  } finally {
    chrome.kill('SIGKILL');
    await server.close();
  }

  console.log('---');
  console.log(`截图目录 ${outDir}`);
  const pending = report.filter((item) => item.verdict === '待用户确认');
  if (pending.length > 0) {
    console.log('待用户确认（不算通过，也不因此失败）：');
    for (const item of pending) console.log(`  [${item.item}] ${item.method}｜${item.result}`);
  }
  console.log(failed ? 'verify-240: 有公开断言未通过' : 'verify-240: 其余公开断言通过');
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
