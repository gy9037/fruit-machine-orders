// #277：拍教学结束后指向「任务」的成长气泡。1280×720 和 1440×900。
// 断言气泡不压水果机、箭头对准任务按钮、正文字号不小于 16px、收起后金色描边消失。
// 用法：node scripts/capture-guide-277.mjs <预览地址> <输出目录>
// 截图写到参数给出的目录，不进仓库。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-guide-277.mjs <预览地址> <输出目录>');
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
    let state = domain.createInitialState({ sessionId: 'guide-277', seed: [277, 11, 17, 1], config, createdOn: today });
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
    if (!domain.guideFactsComplete(state)) throw new Error('教学事实还没完成');
    if (state.growth.introDismissed) throw new Error('新档不该已经收起成长提示');
    const violations = domain.checkInvariants(state, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(state, {
      seq: Math.max(1, state.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'guide-277', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
    const chrome = domain.growthChrome(state, config);
    console.log(`存档进度 ${chrome.stageName} ${chrome.progress} 下一步 ${chrome.lines.find((line) => !line.done)?.title ?? '无'}`);
    const clip = await server.ssrLoadModule('/src/ui/clip-bounds.ts');
    clipFactory = clip.createClipBounds.toString();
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

let clipFactory = '';

function measureOpen(factorySource) {
  const clip = new Function(`return (${factorySource})`)()();
  const overlap = (a, b) => {
    if (!a || !b) return { w: 0, h: 0 };
    return {
      w: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
      h: Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
    };
  };
  const bubble = document.querySelector('[data-testid=growth-summary]');
  const button = document.querySelector('[data-testid=quick-order-overlay]');
  const arrow = document.querySelector('[data-testid=growth-bubble-arrow]');
  if (!(bubble instanceof HTMLElement) || !(button instanceof HTMLElement) || !(arrow instanceof HTMLElement)) {
    return { missing: true };
  }
  const box = bubble.getBoundingClientRect();
  const task = button.getBoundingClientRect();
  const arrowBox = arrow.getBoundingClientRect();
  const center = task.left + task.width / 2;
  const tip = arrowBox.left + arrowBox.width / 2;
  const fontOf = (selector) => {
    const el = bubble.querySelector(selector);
    if (!(el instanceof HTMLElement)) return null;
    const style = getComputedStyle(el);
    return { selector, px: parseFloat(style.fontSize), text: (el.textContent || '').replace(/\s+/g, ' ').trim() };
  };
  const buttons = [...bubble.querySelectorAll('button')].map((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      id: el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.textContent,
      h: rect.height,
      w: rect.width,
      px: parseFloat(style.fontSize),
      nowrap: style.whiteSpace,
      text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
    };
  });
  const hotspots = [...document.querySelectorAll('.sc-hotspot, [data-testid=scene-coin-slot]')].flatMap((el) => {
    if (!(el instanceof HTMLElement)) return [];
    const tight = clip.hotspotPageRect(el);
    if (tight === null || tight.width < 2 || tight.height < 2) return [];
    if (tight.width > innerWidth * 0.9 && clip.readClipPath(el) === null) return [];
    const hit = overlap(box, tight);
    if (hit.w <= 0.5 || hit.h <= 0.5) return [];
    return [{ id: el.getAttribute('data-testid'), w: hit.w, h: hit.h, right: tight.right }];
  });
  const ring = getComputedStyle(button);
  const step = bubble.querySelector('.growth-next-line');
  const lines = [];
  const textNode = step?.firstChild;
  if (step instanceof HTMLElement && textNode instanceof Text) {
    const range = document.createRange();
    const chars = [...textNode.data];
    let line = '';
    let lineTop = null;
    for (let i = 0; i < chars.length; i += 1) {
      range.setStart(textNode, i);
      range.setEnd(textNode, i + 1);
      const rect = range.getClientRects()[0];
      if (!rect || rect.width < 0.1) continue;
      if (lineTop === null || Math.abs(rect.top - lineTop) < 2) {
        line += chars[i];
        lineTop = rect.top;
      } else {
        lines.push(line);
        line = chars[i];
        lineTop = rect.top;
      }
    }
    if (line) lines.push(line);
  }
  const found = clip.machinePageRect(document);
  const slotLeft = found ? found.rect.right + 8 : 8;
  const slotRight = innerWidth - 8;
  return {
    missing: false,
    vw: innerWidth,
    bubble: { x: box.x, y: box.y, r: box.right, b: box.bottom, w: box.width, h: box.height, scroll: bubble.scrollHeight, client: bubble.clientHeight },
    task: { x: task.x, cx: center, b: task.bottom },
    arrow: { x: arrowBox.x, r: arrowBox.right, cx: tip, w: arrowBox.width },
    arrowDelta: tip - center,
    arrowInside: arrowBox.left >= box.left - 0.5 && arrowBox.right <= box.right + 0.5,
    machine: found ? { source: found.source, x: found.rect.left, r: found.rect.right, y: found.rect.top, b: found.rect.bottom } : null,
    slot: { left: slotLeft, right: slotRight, w: slotRight - slotLeft },
    machineOverlap: found ? overlap(box, found.rect) : { w: 0, h: 0 },
    hotspots,
    lines,
    fonts: [fontOf('[data-testid=growth-intro-title]'), fontOf('.growth-next-line'), fontOf('[data-testid=growth-progress]')].filter(Boolean),
    buttons,
    ring: { open: button.closest('.growth-anchor')?.classList.contains('is-open') === true, width: ring.borderTopWidth, color: ring.borderTopColor },
    text: (bubble.innerText || '').replace(/\s+/g, ' ').trim(),
  };
}

function assertOpen(data, label) {
  const problems = [];
  if (data.missing) problems.push('没有气泡');
  else {
    const fitsSlot = data.slot.w + 0.5 >= data.bubble.w;
    if (fitsSlot && data.machineOverlap.w > 0.5 && data.machineOverlap.h > 0.5) {
      problems.push(`气泡压到水果机 ${data.machineOverlap.w.toFixed(1)}×${data.machineOverlap.h.toFixed(1)}`);
    }
    if (fitsSlot && data.machine && data.bubble.x + 0.5 < data.machine.r + 8) {
      problems.push(`气泡左缘 ${data.bubble.x.toFixed(1)} 小于机台右缘+8 ${(data.machine.r + 8).toFixed(1)}`);
    }
    if (data.bubble.w < 260) problems.push(`气泡宽 ${data.bubble.w.toFixed(1)}px，小于 260`);
    if (!data.arrowInside) problems.push(`箭头矩形 x${data.arrow.x.toFixed(1)}–${data.arrow.r.toFixed(1)} 不在气泡上沿 ${data.bubble.x.toFixed(1)}–${data.bubble.r.toFixed(1)} 内`);
    if (Math.abs(data.arrowDelta) > 4) problems.push(`箭头尖偏差 ${data.arrowDelta.toFixed(2)}px`);
    const lastLine = data.lines.length === 0 ? '' : data.lines[data.lines.length - 1].trim();
    if ([...lastLine].length < 3) problems.push(`正文末行「${lastLine}」不足 3 字`);
    if (data.bubble.scroll > data.bubble.client + 1) problems.push(`气泡内部滚动 ${data.bubble.scroll}>${data.bubble.client}`);
    if (!data.ring.open) problems.push('展开时任务按钮没有描边标记');
    for (const font of data.fonts) {
      if (font.px < 16) problems.push(`${font.selector} 字号 ${font.px}px`);
    }
    for (const button of data.buttons) {
      if (button.h < 32) problems.push(`${button.id} 高度 ${button.h.toFixed(1)}px`);
      if (button.nowrap !== 'nowrap') problems.push(`${button.id} 会折行`);
      if (button.px < 16) problems.push(`${button.id} 字号 ${button.px}px`);
    }
    if (fitsSlot) {
      for (const hit of data.hotspots) problems.push(`压住热点 ${hit.id} ${hit.w.toFixed(1)}×${hit.h.toFixed(1)}`);
    }
  }
  const intersects = !data.missing && data.machineOverlap.w > 0.5 && data.machineOverlap.h > 0.5;
  const machineLine = data.missing || !data.machine
    ? '机台矩形来自 无'
    : `机台矩形来自 ${data.machine.source}，右缘 ${data.machine.r.toFixed(2)}`;
  const summary = data.missing ? '缺失' : `气泡 x${Math.round(data.bubble.x)}–${Math.round(data.bubble.r)} 宽${Math.round(data.bubble.w)} 高${Math.round(data.bubble.h)} 箭头差 ${data.arrowDelta.toFixed(2)}px 箭头在气泡内 ${data.arrowInside} 空档 ${Math.round(data.slot.left)}–${Math.round(data.slot.right)} 宽${Math.round(data.slot.w)} ${machineLine} 机台重叠宽 ${data.machineOverlap.w.toFixed(2)} 高 ${data.machineOverlap.h.toFixed(2)} 相交 ${intersects} 末行「${(data.lines.at(-1) || '').trim()}」 滚动 ${data.bubble.scroll}/${data.bubble.client}`;
  console.log(`${label} ${summary}`);
  if (!data.missing) console.log(`${label} 正文 ${data.text}`);
  if (problems.length > 0) throw new Error(`${label}：${problems.join('；')}`);
}

function assertClosed(pageLabel) {
  return async (page) => {
    const data = await page.evaluate(() => {
      const bubble = document.querySelector('[data-testid=growth-summary]');
      const chip = document.querySelector('[data-testid=growth-chip]');
      const button = document.querySelector('[data-testid=quick-order-overlay]');
      const ring = button instanceof HTMLElement ? getComputedStyle(button) : null;
      const color = ring?.borderTopColor.replace(/\s/g, '') ?? '';
      return {
        bubble: bubble !== null,
        chip: chip instanceof HTMLElement ? (chip.textContent || '').replace(/\s+/g, ' ').trim() : '',
        open: button?.closest('.growth-anchor')?.classList.contains('is-open') === true,
        border: ring ? `${ring.borderTopWidth} ${color}` : '',
        gold: color === 'rgb(255,215,106)',
      };
    });
    console.log(`${pageLabel} 收起 标记「${data.chip}」描边 ${data.border} 金色 ${data.gold} 展开类 ${data.open}`);
    const problems = [];
    if (data.bubble) problems.push('收起后气泡还在');
    if (!data.chip.includes('开张试卖')) problems.push(`小标记不对：${data.chip}`);
    if (data.open || data.gold) problems.push('收起后金色描边还在');
    if (problems.length > 0) throw new Error(`${pageLabel}：${problems.join('；')}`);
  };
}

async function openGame(browser, save, viewport) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    if (sessionStorage.getItem('fmo-277-seeded') === '1') return;
    sessionStorage.setItem('fmo-277-seeded', '1');
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=growth-summary], [data-testid=growth-chip]', { timeout: 20000 });
  await page.waitForTimeout(200);
  return { context, page };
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

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, `${name}.png`), type: 'png' });
}

try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, save, viewport);
    try {
      await opened.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
      assertOpen(await opened.page.evaluate(measureOpen, clipFactory), `${tag} 首次出现`);
      await shot(opened.page, `${tag}-intro`);

      await opened.page.locator('[data-testid=growth-intro-dismiss]').click();
      await opened.page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
      await assertClosed(`${tag} 点×`)(opened.page);
      await shot(opened.page, `${tag}-dismissed`);

      await opened.page.locator('[data-testid=growth-chip]').click();
      await opened.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
      assertOpen(await opened.page.evaluate(measureOpen, clipFactory), `${tag} 重开`);
      await shot(opened.page, `${tag}-reopened`);

      await opened.page.locator('[data-testid=quick-machine]').click();
      await opened.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
      await opened.page.waitForTimeout(150);
      assertOpen(await opened.page.evaluate(measureOpen, clipFactory), `${tag} 机台页`);
      await shot(opened.page, `${tag}-machine`);

      await opened.page.reload({ waitUntil: 'domcontentloaded' });
      await opened.page.waitForSelector('[data-testid=growth-chip]', { timeout: 20000 });
      await assertClosed(`${tag} 刷新`)(opened.page);
      await shot(opened.page, `${tag}-reload`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await shot(opened.page, `${tag}-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  const resized = await openGame(browser, save, { width: 1440, height: 900 });
  try {
    await resized.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
    await resized.page.setViewportSize({ width: 1280, height: 720 });
    await resized.page.waitForTimeout(250);
    assertOpen(await resized.page.evaluate(measureOpen, clipFactory), '1440改到1280');
    await shot(resized.page, 'resized-1440-to-1280');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    failures.push(message);
    await shot(resized.page, 'resized-failed').catch(() => {});
  } finally {
    await resized.context.close();
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('截图脚本通过');
