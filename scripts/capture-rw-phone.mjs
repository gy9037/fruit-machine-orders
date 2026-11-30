// #155 #171：手机订单 / 群聊的拒绝按钮，以及 390×844 任务标题和页签。
// 命中区用 getBoundingClientRect（CSS 像素）；可点性用 elementFromPoint 采样。
// 拒绝字号用计算样式，和同卡正文（气泡 font-size，设计像素）比较。
// 修前 390×844：任务手机拒绝键 19.76×10.98、字号 20 < 正文 21；
// 整页群聊拒绝键 17.7×9.84、字号同样 20 < 21。
// 「任务」被挤成 25×50；「旧版任务」页签右缘 467，越出 390 视口。
// #305：整页手机的「查看水果」入口。修前 390×844 有 R23 整板时库存板只有 72px，
// 72px 顶距把按钮推到板外，采样 0/9；公开构建 375×667、500×740 库存板只剩 10px；
// 按钮浅字浅底，对比度 1.04。现在逐个尺寸从手机正常入口点开、切到订单、收起、切回群聊。
// 有 R23 整板的布局可以在 Git 排除的 assets/plan-art/local-private/ 放占位 R23-PHONE-BOARD 后构建再跑。
// 用法：node scripts/capture-rw-phone.mjs <预览地址> <输出目录>
// 截图写到参数给出的目录，不进仓库。退出码 0 才算过。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-rw-phone.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 375, height: 667, name: '375x667' },
  { width: 390, height: 844, name: '390x844' },
  { width: 500, height: 740, name: '500x740' },
  { width: 1280, height: 720, name: '1280x720' },
  { width: 1440, height: 900, name: '1440x900' },
];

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
    const today = new Date();
    const createdOn = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    let state = domain.createInitialState({ sessionId: 'rw-phone', seed: [155, 171, 1, 1], config, createdOn });
    state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    state.inventory.items = {};
    state.counters.item = 0;
    state.flags.tutorialItemId = null;
    state.growth.legacyLifetime = true;
    state.growth.introDismissed = true;
    state.tasks.dailies.legacyOpen = true;
    state.inventory.fruits = { ...state.inventory.fruits, apple: 24, orange: 12, papaya: 0, watermelon: 0 };
    const candidate = config.customers.candidates[0];
    state.seq = Math.max(1, state.seq);
    state.counters.customer = 1;
    state.counters.visit = 1;
    const customerId = 'cu_000001';
    const visitId = 'vs_000001';
    state.customers.byId[customerId] = {
      id: customerId, candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: visitId },
      joined: { visitId, seq: 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    state.customers.visits[visitId] = {
      id: visitId, customerId, status: 'ended', remainingMs: null,
      interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true },
      endReason: 'converted',
    };
    const template = config.orders.templates.find((item) => item.id === 'small') ?? config.orders.templates[0];
    const make = (serial) => {
      const demands = template.demands.map((item) => ({ ...item }));
      const value = domain.demandValue(demands, config);
      const id = `or_${String(serial).padStart(6, '0')}`;
      state.orders.byId[id] = {
        id, templateId: template.id, status: 'offered', demands,
        sourceKind: 'customer', customerId,
        reward: domain.scaleFloor(value, template.reward),
        penalty: domain.scaleFloor(value, template.bond),
        durationMs: template.durationMs, remainingMs: null, frozenAmount: 0,
      };
      return id;
    };
    const offeredA = make(1);
    const offeredB = make(2);
    state.counters.order = 2;
    state.orders.offered = [offeredA, offeredB];
    state.orders.active = [];
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    console.log(`客户 ${candidate.name} 待接 ${offeredA} ${offeredB}`);
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'rw-phone', writerGeneration: 1 },
    });
    return {
      slot: JSON.stringify(env),
      head: JSON.stringify({ slot: 'A', seq: env.seq }),
      ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
      guide: JSON.stringify({ done: true, skipped: true }),
      settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
      offeredA,
      offeredB,
    };
  } finally {
    await server.close();
  }
}

async function openGame(browser, save, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript((seed) => {
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=scene-order-note]', { timeout: 20000 });
  const dismiss = page.locator('[data-testid=growth-intro-dismiss]');
  if (await dismiss.count()) await dismiss.click();
  return { context, page };
}

function round(n) {
  return Math.round(n * 100) / 100;
}

async function readLayout(page, rootSelector) {
  return page.evaluate((rootSelector) => {
    const root = document.querySelector(rootSelector);
    const px = (value) => {
      const n = Number.parseFloat(value);
      return Number.isFinite(n) ? n : null;
    };
    const box = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const line = px(s.lineHeight) ?? px(s.fontSize) ?? r.height;
      return {
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48),
        w: r.width, h: r.height, l: r.left, t: r.top, r: r.right, b: r.bottom,
        font: px(s.fontSize),
        line,
        wrapped: r.height > line * 1.35,
        overflowX: el.scrollWidth > el.clientWidth + 1,
      };
    };
    const sample = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const r = el.getBoundingClientRect();
      const xs = [0.2, 0.5, 0.8];
      const ys = [0.2, 0.5, 0.8];
      let hits = 0;
      let total = 0;
      for (const y of ys) for (const x of xs) {
        const pxX = r.left + r.width * x;
        const pxY = r.top + r.height * y;
        if (pxX < 0 || pxY < 0 || pxX >= window.innerWidth || pxY >= window.innerHeight) continue;
        total += 1;
        const hit = document.elementFromPoint(pxX, pxY);
        if (hit === el || el.contains(hit)) hits += 1;
      }
      return { hits, total };
    };
    const buttons = root === null ? [] : [...root.querySelectorAll('[data-action=order-reject], [data-action=order-accept]')].map((el) => {
      const bubble = el.closest('.bubble');
      const card = el.closest('.order-card, .bubble, .inline-request');
      return {
        action: el.getAttribute('data-action'),
        ...box(el),
        bodyFont: bubble instanceof HTMLElement ? px(getComputedStyle(bubble).fontSize) : null,
        cardFont: card instanceof HTMLElement ? px(getComputedStyle(card).fontSize) : null,
        sample: sample(el),
      };
    });
    const titles = root === null ? [] : [...root.querySelectorAll('#quick-orders-title, .task-row > h3, .growth-line-name')]
      .filter((el) => el.closest('.task-phone-source, .phone-stage') === null)
      .map(box);
    const hiddenReason = (el) => {
      if (getComputedStyle(el).display === 'none') return 'display:none';
      for (let node = el.parentElement; node; node = node.parentElement) {
        if (getComputedStyle(node).display === 'none') return 'display:none';
      }
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return '0×0';
      return '';
    };
    const tabSets = root === null ? [] : [...root.querySelectorAll('.task-tabs, .phone-tabs, .order-tabs')].map((list) => ({
      kind: list.classList.contains('task-tabs') ? 'task' : list.classList.contains('phone-tabs') ? 'phone' : 'order',
      box: box(list),
      tabs: [...list.querySelectorAll('[role=tab], button')].map((el) => ({ ...box(el), hiddenReason: hiddenReason(el) })),
    }));
    const renderedFont = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      let scale = 1;
      for (let node = el; node instanceof Element; node = node.parentElement) {
        const transform = getComputedStyle(node).transform;
        if (!transform || transform === 'none') continue;
        const matrix = new DOMMatrixReadOnly(transform);
        scale *= Math.hypot(matrix.a, matrix.b);
      }
      const font = px(getComputedStyle(el).fontSize);
      return font === null ? null : font * scale;
    };
    const textOf = (el, kind) => {
      if (!(el instanceof HTMLElement)) return null;
      return {
        kind,
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32),
        font: renderedFont(el),
      };
    };
    const shell = root?.querySelector('.phone-shell') ?? null;
    const phone = root?.matches?.('[data-testid=task-phone]') ? root : root?.querySelector?.('[data-testid=task-phone]') ?? null;
    const stock = root?.querySelector('[data-testid=phone-stock]') ?? null;
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      scale: {
        phone: getComputedStyle(document.querySelector('.phone-stage') ?? document.querySelector('.app')).getPropertyValue('--phone-scale').trim(),
        task: phone instanceof HTMLElement ? phone.style.getPropertyValue('--task-phone-scale') : '',
      },
      shell: box(shell),
      device: box(phone),
      stock: box(stock),
      panel: box(document.querySelector('.quick-orders')),
      buttons,
      titles,
      tabSets,
      texts: [
        textOf(root?.querySelector('.community-pilot'), '群公告'),
        textOf(root?.querySelector('.message .bubble'), '订单说明'),
      ].filter(Boolean),
    };
  }, rootSelector);
}

function outside(box, bound, slack = 0.5) {
  if (box === null || bound === null) return false;
  return box.l < bound.l - slack || box.t < bound.t - slack || box.r > bound.r + slack || box.b > bound.b + slack;
}

function viewportBox(data) {
  return { l: 0, t: 0, r: data.vw, b: data.vh };
}

function tabFlags(tab, set, data) {
  if (tab.hiddenReason) return [];
  const flags = [];
  if (outside(tab, viewportBox(data))) flags.push('越出视口');
  if (set.kind !== 'task' && data.shell && outside(tab, data.shell)) flags.push('越出屏体');
  if (set.kind === 'task' && data.panel && outside(tab, data.panel)) flags.push('越出任务框');
  return flags;
}

function report(label, data) {
  console.log(`\n== ${label} viewport ${data.vw}×${data.vh} phone-scale ${data.scale.phone || '—'} task-scale ${data.scale.task || '—'} ==`);
  if (data.device) console.log(`手机外框 ${fmt(data.device)}`);
  if (data.shell) console.log(`屏体 ${fmt(data.shell)}`);
  if (data.panel) console.log(`任务框 ${fmt(data.panel)}`);
  if (data.stock && data.stock.w > 1) console.log(`库存板 ${fmt(data.stock)}`);
  for (const text of data.texts ?? []) console.log(`${text.kind} 渲染字号 ${round(text.font)} CSS 像素 「${text.text}」`);
  for (const button of data.buttons) {
    const hit = button.sample ? `${button.sample.hits}/${button.sample.total}` : '—';
    console.log(`${button.action} 命中区 ${round(button.w)}×${round(button.h)} 字号 ${button.font} 正文 ${button.bodyFont ?? button.cardFont} 采样 ${hit} 「${button.text}」`);
  }
  for (const title of data.titles) {
    console.log(`标题 ${title.wrapped ? '折行' : '单行'} ${round(title.w)}×${round(title.h)} 「${title.text}」`);
  }
  for (const set of data.tabSets) {
    const skipped = set.tabs.filter((tab) => tab.hiddenReason);
    const visible = set.tabs.filter((tab) => !tab.hiddenReason);
    const past = visible.filter((tab) => tabFlags(tab, set, data).length > 0);
    console.log(`页签 ${set.kind} ${set.tabs.length} 个，可见 ${visible.length}，跳过不可见 ${skipped.length}${past.length ? `，越界 ${past.length}` : ''}`);
    for (const tab of skipped) console.log(`  跳过（不可见，${tab.hiddenReason}）「${tab.text}」`);
    for (const tab of visible) {
      const flags = tabFlags(tab, set, data);
      console.log(`  ${fmt(tab)} ${flags.join(' ')} 「${tab.text}」`);
    }
  }
}

function fmt(box) {
  if (!box) return '无';
  return `${round(box.w)}×${round(box.h)} @${round(box.l)},${round(box.t)}–${round(box.r)},${round(box.b)}`;
}

const DESKTOP_HIT = {
  '1280x720 任务手机': { w: 43, h: 24 },
  '1280x720 手机群聊': { w: 40, h: 22 },
  '1440x900 任务手机': { w: 54, h: 30 },
  '1440x900 手机群聊': { w: 53, h: 29 },
};

function assertLayout(label, data, failures) {
  const narrow = data.vw <= 400;
  const rejects = data.buttons.filter((item) => item.action === 'order-reject');
  const accepts = data.buttons.filter((item) => item.action === 'order-accept');
  if (rejects.length === 0) failures.push(`${label} 没有拒绝按钮`);
  rejects.forEach((button, index) => {
    const body = button.bodyFont ?? button.cardFont;
    if (body !== null && button.font < body - 0.05) {
      failures.push(`${label} 拒绝字号 ${button.font} 小于同卡正文 ${body}`);
    }
    const accept = accepts[index];
    if (accept && Math.abs(button.h - accept.h) > 1) {
      failures.push(`${label} 拒绝高 ${round(button.h)} 与接单高 ${round(accept.h)} 不一致`);
    }
    if (narrow && button.sample?.total >= 5 && button.sample.hits === button.sample.total) {
      if (!accept?.sample || accept.sample.hits !== accept.sample.total || accept.sample.total < 5) {
        failures.push(`${label} 接单可点采样 ${accept?.sample?.hits ?? 0}/${accept?.sample?.total ?? 0}`);
      }
    }
    if (narrow && (button.w < 44 || button.h < 44)) {
      failures.push(`${label} 拒绝命中区 ${round(button.w)}×${round(button.h)}，小于 44×44`);
    }
  });
  if (!rejects.some((button) => button.sample && button.sample.total >= 5 && button.sample.hits === button.sample.total)) {
    failures.push(`${label} 没有完整可点的拒绝按钮`);
  }
  const floor = DESKTOP_HIT[label];
  if (floor) {
    for (const button of rejects) {
      if (button.w + 0.5 < floor.w || button.h + 0.5 < floor.h) {
        failures.push(`${label} 拒绝命中区 ${round(button.w)}×${round(button.h)} 小于修前 ${floor.w}×${floor.h}`);
      }
    }
  }
  if (label.includes('任务')) {
    if (!data.titles.some((title) => title.text === '任务')) failures.push(`${label} 没有任务标题`);
    if (narrow && !data.titles.some((title) => title.text.includes('自己开机'))) failures.push(`${label} 没有成长任务标题`);
    for (const title of data.titles) {
      if (title.wrapped) failures.push(`${label} 标题折行「${title.text}」${round(title.w)}×${round(title.h)}`);
    }
  }
  for (const set of data.tabSets) {
    for (const tab of set.tabs) {
      if (tab.hiddenReason) continue;
      const flags = tabFlags(tab, set, data);
      if (flags.length > 0) failures.push(`${label} 页签${flags.join('、')}「${tab.text}」${fmt(tab)}`);
    }
  }
  if (narrow) {
    for (const kind of ['群公告', '订单说明']) {
      const text = (data.texts ?? []).find((item) => item.kind === kind);
      if (!text || text.font === null) failures.push(`${label} 没有量到${kind}`);
      else if (text.font < 12 - 0.05) failures.push(`${label} ${kind}渲染字号 ${round(text.font)} CSS 像素，小于 12`);
    }
    if (label.includes('手机群聊') && data.shell) {
      const left = data.shell.l;
      const right = data.vw - data.shell.r;
      if (left < 8 - 0.5 || left > 16 + 0.5 || right < 8 - 0.5 || right > 16 + 0.5) {
        failures.push(`${label} 手机屏左右边距 ${round(left)}/${round(right)}，不在 8–16`);
      }
      if (data.stock && data.stock.w > 1 && data.stock.h > 1 && data.stock.t < data.shell.b - 1 && data.stock.l < data.shell.r - 1 && data.stock.r > data.shell.l + 1) {
        failures.push(`${label} 库存面板仍占手机横向空间 ${fmt(data.stock)}`);
      }
    }
  }
}

async function openTaskChat(page) {
  await page.locator('[data-testid=quick-order-overlay]').click();
  await page.waitForSelector('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]');
  await page.locator('[data-testid=task-phone] [data-action=phone-tab][data-arg=chat]').click();
  await page.waitForSelector('[data-testid=task-phone] [data-action=order-reject]');
  await page.locator('[data-testid=quick-orders-dialog] [data-action=task-tab][data-arg=growth]').click();
  await page.locator('[data-testid=task-phone] [data-action=order-reject]').first().evaluate((el) => el.scrollIntoView({ block: 'start', inline: 'nearest' }));
}

async function openPhoneChat(page) {
  await page.locator('[data-testid=quick-orders]').click();
  await page.waitForSelector('#phone-tab-chat');
  await page.locator('#phone-tab-chat').click();
  await page.waitForSelector('#phone-panel-chat [data-action=order-reject]');
  await page.locator('#phone-panel-chat [data-action=order-reject]').first().evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
}

// 整页手机的库存入口：窄屏是「查看水果／收起水果」按钮，桌面直接摊开库存板。
// 可点按 elementFromPoint 在按钮自身矩形上取 3×3 点，越出视口或被父级裁掉的点都算没点中，
// 所以按钮被内边距挤出库存板可视区时会量到 0/9。
async function readStock(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid=phone-page] [data-testid=phone-stock]');
    const toggle = panel?.querySelector('[data-action=phone-stock]') ?? null;
    const shown = (el) => {
      if (!(el instanceof HTMLElement)) return false;
      for (let node = el; node instanceof Element; node = node.parentElement) {
        const s = getComputedStyle(node);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width >= 1 && r.height >= 1;
    };
    const hits = (el) => {
      if (!(el instanceof HTMLElement)) return { hits: 0, total: 9 };
      const r = el.getBoundingClientRect();
      let n = 0;
      for (const y of [0.2, 0.5, 0.8]) for (const x of [0.2, 0.5, 0.8]) {
        const px = r.left + r.width * x;
        const py = r.top + r.height * y;
        if (px < 0 || py < 0 || px >= window.innerWidth || py >= window.innerHeight) continue;
        const hit = document.elementFromPoint(px, py);
        if (hit === el || el.contains(hit)) n += 1;
      }
      return { hits: n, total: 9 };
    };
    const rgb = (value) => {
      const m = /rgba?\(([^)]+)\)/.exec(value);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const lum = ({ r, g, b }) => {
      const c = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
    };
    let contrast = null;
    if (toggle instanceof HTMLElement) {
      const s = getComputedStyle(toggle);
      const fg = rgb(s.color);
      const bg = rgb(s.backgroundColor);
      if (fg && bg && bg.a > 0.9) {
        const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        contrast = (hi + 0.05) / (lo + 0.05);
      }
    }
    const rect = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const rows = panel === null ? [] : [...panel.querySelectorAll('.phone-stock-list li')];
    return {
      panel: rect(panel),
      shell: rect(document.querySelector('[data-testid=phone-page] .phone-stage > .phone-shell')),
      toggle: toggle === null ? null : {
        shown: shown(toggle),
        text: (toggle.textContent || '').trim(),
        expanded: toggle.getAttribute('aria-expanded'),
        box: rect(toggle),
        sample: hits(toggle),
        contrast,
      },
      rows: rows.map((li) => ({ text: (li.textContent || '').replace(/\s+/g, ' ').trim(), shown: shown(li), sample: hits(li) })),
    };
  });
}

function fullHit(sample) {
  return sample !== undefined && sample !== null && sample.hits === sample.total;
}

function reportStock(label, stock) {
  const t = stock.toggle;
  const toggle = t === null ? '无' : t.shown
    ? `「${t.text}」${fmt(t.box)} 采样 ${t.sample.hits}/${t.sample.total} 对比度 ${t.contrast === null ? '—' : round(t.contrast)} aria-expanded=${t.expanded}`
    : '不显示';
  const rows = stock.rows.filter((row) => row.shown);
  const hitRows = rows.filter((row) => fullHit(row.sample));
  console.log(`${label} 库存板 ${fmt(stock.panel)} 入口按钮 ${toggle} 显示行 ${rows.length}/${stock.rows.length} 完整可点行 ${hitRows.length}`);
}

function stockRowsShown(label, stock, failures) {
  const rows = stock.rows.filter((row) => row.shown);
  if (stock.rows.length === 0) failures.push(`${label} 库存板没有水果行`);
  else if (rows.length !== stock.rows.length) failures.push(`${label} 库存行只显示 ${rows.length}/${stock.rows.length}`);
  else if (!fullHit(rows[0].sample)) failures.push(`${label} 第一行库存「${rows[0].text}」采样 ${rows[0].sample.hits}/${rows[0].sample.total}，看不全`);
}

function toggleUsable(label, stock, expanded, failures) {
  const t = stock.toggle;
  if (t === null || !t.shown) {
    failures.push(`${label} 看不到库存入口按钮`);
    return false;
  }
  const word = expanded ? '收起水果' : '查看水果';
  if (t.text !== word) failures.push(`${label} 入口文字「${t.text}」，应为「${word}」`);
  if (t.expanded !== String(expanded)) failures.push(`${label} aria-expanded=${t.expanded}，应为 ${expanded}`);
  if (!fullHit(t.sample)) failures.push(`${label} 库存入口「${t.text}」采样 ${t.sample.hits}/${t.sample.total}，没有完整露出可点 ${fmt(t.box)}`);
  if (t.box && (t.box.h < 44 - 0.5 || t.box.w < 44 - 0.5)) failures.push(`${label} 库存入口命中区 ${round(t.box.w)}×${round(t.box.h)}，小于 44×44`);
  if (t.contrast !== null && t.contrast < 4.5) failures.push(`${label} 库存入口文字对比度 ${round(t.contrast)}，低于 4.5`);
  return fullHit(t.sample);
}

async function clickCenter(page, box) {
  await page.mouse.click(box.l + box.w / 2, box.t + box.h / 2);
}

async function switchPhoneTab(page, tab) {
  await page.locator(`#phone-tab-${tab}`).click();
  await page.waitForSelector(`#phone-tab-${tab}[aria-selected=true]`);
}

/** 从手机正常入口实走：看到入口 → 点开 → 切页签 → 收起 → 切回群聊。桌面只核对库存板直接摊开。 */
async function assertStockEntry(page, name, failures, shotDir) {
  const label = `${name} 手机库存`;
  const start = await readStock(page);
  reportStock(label, start);
  const narrow = start.toggle !== null && start.toggle.shown;
  if (!narrow) {
    if (page.viewportSize().width <= 760) failures.push(`${label} 窄屏看不到「查看水果」入口`);
    stockRowsShown(label, start, failures);
    return;
  }
  if (!toggleUsable(`${label} 初始`, start, false, failures)) return;
  if (start.rows.some((row) => row.shown)) failures.push(`${label} 收起时库存行已经展开`);
  await clickCenter(page, start.toggle.box);
  await page.waitForSelector('[data-testid=phone-page] [data-action=phone-stock][aria-expanded=true]');
  const open = await readStock(page);
  reportStock(`${label} 展开`, open);
  await page.screenshot({ path: join(shotDir, `${name}-phone-stock-open.png`) });
  toggleUsable(`${label} 展开`, open, true, failures);
  stockRowsShown(`${label} 展开`, open, failures);
  // 展开后屏体让位，不盖住底部四签；否则下一步切页签只能点到库存板。
  if (open.shell && open.panel && open.panel.t < open.shell.b - 0.5) {
    failures.push(`${label} 展开 库存板 ${fmt(open.panel)} 盖住手机屏 ${fmt(open.shell)}`);
  }
  await switchPhoneTab(page, 'orders');
  const onOrders = await readStock(page);
  reportStock(`${label} 切到订单`, onOrders);
  if (!toggleUsable(`${label} 切到订单`, onOrders, true, failures)) return;
  await clickCenter(page, onOrders.toggle.box);
  await page.waitForSelector('[data-testid=phone-page] [data-action=phone-stock][aria-expanded=false]');
  const closed = await readStock(page);
  reportStock(`${label} 收起`, closed);
  toggleUsable(`${label} 收起`, closed, false, failures);
  if (closed.rows.some((row) => row.shown)) failures.push(`${label} 收起后库存行仍显示`);
  await switchPhoneTab(page, 'chat');
  const back = await readStock(page);
  reportStock(`${label} 切回群聊`, back);
  toggleUsable(`${label} 切回群聊`, back, false, failures);
}

async function walletText(page) {
  return page.locator('[data-testid=global-wallet]').innerText();
}

async function assertBehavior(page, save) {
  const failures = [];
  await openPhoneChat(page);
  const before = await walletText(page);
  const reject = page.locator(`#phone-panel-chat [data-action=order-reject][data-arg=${save.offeredA}]`);
  await reject.click();
  await page.locator('[data-testid=dialog-cancel]').click();
  if (await reject.count() !== 1) failures.push('取消后待接拒绝按钮不见了');
  const declined = page.locator(`[data-testid=chat-reply-declined-${save.offeredA}]`);
  if (await declined.count() !== 0) failures.push('取消后已经写入婉拒');
  if (await walletText(page) !== before) failures.push(`取消后账目变化 ${before} → ${await walletText(page)}`);
  await reject.click();
  await page.locator('[data-testid=dialog-confirm]').click();
  await page.waitForSelector(`[data-testid=chat-reply-declined-${save.offeredA}]`);
  if (await reject.count() !== 0) failures.push('确认后拒绝按钮还在');
  const kept = await page.locator(`[data-testid=chat-message-${save.offeredA}]`).innerText();
  if (!kept.includes('已婉拒')) failures.push(`确认后历史没有保留婉拒：${kept}`);
  const other = page.locator(`#phone-panel-chat [data-action=order-reject][data-arg=${save.offeredB}]`);
  if (await other.count() !== 1) failures.push('确认后另一张待接单不见了');
  if (await walletText(page) !== before) failures.push(`确认后账目变化 ${before} → ${await walletText(page)}`);
  await page.locator('[data-testid=global-back]').click();
  await page.waitForSelector('[data-testid=scene-order-note]');
  if (await page.locator('[data-testid=phone-shell]').count()) failures.push('回店后手机层还在');
  return failures;
}

mkdirSync(outDir, { recursive: true });
const save = await buildSave();
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const failures = [];
try {
  for (const viewport of WINDOWS) {
    const { context, page } = await openGame(browser, save, viewport);
    try {
      await openTaskChat(page);
      const task = await readLayout(page, '[data-testid=quick-orders-dialog]');
      report(`${viewport.name} 任务手机`, task);
      assertLayout(`${viewport.name} 任务手机`, task, failures);
      await page.screenshot({ path: join(outDir, `${viewport.name}-task-chat.png`) });
      await page.locator('[data-testid=quick-orders-close]').click();
      await openPhoneChat(page);
      const phone = await readLayout(page, '[data-testid=phone-page]');
      report(`${viewport.name} 手机群聊`, phone);
      assertLayout(`${viewport.name} 手机群聊`, phone, failures);
      await page.screenshot({ path: join(outDir, `${viewport.name}-phone-chat.png`) });
      await assertStockEntry(page, viewport.name, failures, outDir);
      if (viewport.name === '1280x720') {
        await page.locator('[data-testid=global-back]').click();
        await page.waitForSelector('[data-testid=scene-order-note]');
        failures.push(...(await assertBehavior(page, save)).map((item) => `行为 ${item}`));
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.log(`\n失败 ${failures.length} 条`);
  for (const failure of failures) console.log(`FAIL ${failure}`);
  process.exit(1);
}
console.log('\n通过');
