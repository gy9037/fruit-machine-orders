// #209 收束：拍 R4 完成提示。1280×720 和 1440×900。
// 断言卡片在视口内、不和机台相交、正文字号不小于 14px、文字不溢出。
// 用法：node scripts/capture-growth-209-closeout.mjs <预览地址> <输出目录>
// 截图写到参数给出的目录，不进仓库。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-growth-209-closeout.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
const NARROW = [
  { width: 390, height: 844 },
  { width: 480, height: 844 },
  { width: 600, height: 900 },
  { width: 768, height: 1024 },
];
const CARD_WITH_CHIP = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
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
    let ready = domain.createInitialState({ sessionId: 'growth-209-closeout', seed: [209, 11, 20, 1], config, createdOn: today });
    ready.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    ready.flags.firstUpgradeCompleted = true;
    ready.flags.tutorialItemId = null;
    ready.inventory.items = {};
    ready.machine.slots = Object.fromEntries(Object.keys(ready.machine.slots).map((slot) => [slot, null]));
    ready.counters.item = 0;
    ready.growth.introDismissed = false;
    ready.growth.legacyLifetime = true;
    ready.tasks.guide = false;
    ready.tasks.dailies.legacyOpen = true;
    ready.growth.r1Spin = { eventId: 'spin:ready', seq: ready.seq, businessMs: 0 };
    ready.growth.r1Goal = { eventId: 'goal:ready', seq: ready.seq, businessMs: 0 };
    ready.growth.componentLevelPeak = 2;
    const hook = (body) => {
      ready = domain.applyGrowthHook(ready, body, config);
    };
    hook({ type: 'MachineLevelReached', eventId: 'machine', level: 2 });
    hook({ type: 'QualifiedLoadoutSpinSettled', eventId: 'loadout', spinId: 'sp_000099', componentIds: ['it_000001'] });
    hook({ type: 'CampaignFirstOrderPaid', eventId: 'c1', buyerId: 'a', campaignId: 'camp', purchaseOpportunityId: 'p1', amountMinor: 100 });
    hook({ type: 'CampaignFirstOrderPaid', eventId: 'c2', buyerId: 'b', campaignId: 'camp', purchaseOpportunityId: 'p2', amountMinor: 100 });
    for (let i = 0; i < 5; i += 1) hook({ type: 'CommunityPurchaseFulfilled', eventId: `buy-${i}`, memberId: `mem-${i}`, purchaseOpportunityId: `op-${i}-a`, amountMinor: 100 });
    hook({ type: 'CommunityPurchaseFulfilled', eventId: 'rep-0', memberId: 'mem-0', purchaseOpportunityId: 'op-0-b', amountMinor: 100 });
    hook({ type: 'CommunityPurchaseFulfilled', eventId: 'rep-1', memberId: 'mem-1', purchaseOpportunityId: 'op-1-b', amountMinor: 100 });
    ready.growth.businessMs = domain.GROWTH_PILOT.r4WindowActiveMs - 1;
    ready.growth.samples = [
      { kind: 'produce', valueMinor: 12_000, businessMs: 1, eventId: 'produce:ready', qtyByFruit: { apple: 480 } },
      { kind: 'sell', valueMinor: 10_000, businessMs: 1, eventId: 'sell:ready', qtyByFruit: { apple: 400 } },
    ];
    ready.wallet = { ...ready.wallet, cash: 20_000 };
    ready.ledgerOpeningCash = 20_000;
    ready.ledger = [];
    ready = domain.updateGrowth(ready, ready, [], config);
    if (ready.growth.stageR4 !== null) throw new Error('窗口还没满，不该已经达成 R4');
    const stepped = domain.advanceClock(ready, 1, true, { config });
    ready = must(stepped, '走到 R4').state;
    if (ready.growth.stageR4 === null) throw new Error('没有写入 stageR4');
    if (ready.growth.stageNoticesSeen.length !== 0) throw new Error('新达成不该已经看过提示');
    const violations = domain.checkInvariants(ready, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const env = envelope.buildEnvelope(ready, {
      seq: Math.max(1, ready.seq), savedAt: Date.now(), gameVersion: '0.0.0',
      writer: { writerId: 'growth-209-closeout', writerGeneration: 1 },
    });
    const decoded = envelope.decodeEnvelope(JSON.stringify(env), { config });
    if (!decoded.ok) throw new Error(`存档读不回：${decoded.failure} ${decoded.detail ?? ''}`);
    const notice = domain.stageNoticeFor(ready);
    if (!notice.visible) throw new Error('注入的存档不该隐藏完成提示');
    const clip = await server.ssrLoadModule('/src/ui/clip-bounds.ts');
    clipFactory = clip.createClipBounds.toString();
    console.log(`存档 ${notice.title}`);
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

function measureCard(testid) {
  const overlap = (a, b) => {
    if (!a || !b) return { w: 0, h: 0 };
    return {
      w: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
      h: Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
    };
  };
  const pageText = document.body instanceof HTMLElement ? document.body.innerText : '';
  const forbidden = ['下一步', '筹备', '后续版本开放'].filter((phrase) => pageText.includes(phrase));
  const hookNode = document.querySelector('.growth-stage-notice-hook');
  const card = document.querySelector(`[data-testid=${testid}]`);
  if (!(card instanceof HTMLElement)) return { missing: true, testid, forbidden, hookPresent: hookNode instanceof HTMLElement };
  const style = getComputedStyle(card);
  const box = card.getBoundingClientRect();
  const body = card.querySelector('.growth-stage-notice-body');
  const font = body instanceof HTMLElement ? parseFloat(getComputedStyle(body).fontSize) : 0;
  const texts = [...card.querySelectorAll('h4, p, button, label')].map((el) => {
    if (!(el instanceof HTMLElement)) return null;
    const rect = el.getBoundingClientRect();
    return {
      id: el.getAttribute('data-testid') || el.textContent,
      text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
      scrollW: el.scrollWidth,
      clientW: el.clientWidth,
      scrollH: el.scrollHeight,
      clientH: el.clientHeight,
      outside: rect.left < box.left - 1 || rect.right > box.right + 1 || rect.top < box.top - 1 || rect.bottom > box.bottom + 1,
    };
  }).filter(Boolean);
  const machineEl = document.querySelector('[data-testid=scene-machine]') ?? document.querySelector('[data-testid=machine]');
  const machine = machineEl instanceof HTMLElement ? machineEl.getBoundingClientRect() : null;
  const machineBox = machine && machine.width > 2 && machine.height > 2
    ? { left: machine.left, right: machine.right, top: machine.top, bottom: machine.bottom }
    : null;
  const wallet = document.querySelector('[data-testid=global-wallet]');
  const walletBox = wallet instanceof HTMLElement ? wallet.getBoundingClientRect() : null;
  const banner = document.querySelector('.banners');
  const bannerBox = banner instanceof HTMLElement && banner.getBoundingClientRect().height > 2 ? banner.getBoundingClientRect() : null;
  return {
    missing: false,
    testid,
    display: style.display,
    box: { x: box.x, y: box.y, r: box.right, b: box.bottom, w: box.width, h: box.height },
    vw: innerWidth,
    vh: innerHeight,
    font,
    hookPresent: hookNode instanceof HTMLElement,
    forbidden,
    scroll: card.scrollHeight,
    client: card.clientHeight,
    scrollW: card.scrollWidth,
    clientW: card.clientWidth,
    texts,
    body: body instanceof HTMLElement ? (body.textContent || '').trim() : '',
    machine: machineBox,
    machineOverlap: overlap(box, machineBox),
    walletOverlap: overlap(box, walletBox && walletBox.width > 2 ? walletBox : null),
    bannerOverlap: overlap(box, bannerBox),
  };
}

function assertCard(data, label) {
  const problems = [];
  if (data.missing || data.display === 'none') problems.push('没有卡片');
  else {
    const { box, vw, vh } = data;
    if (box.w < 2 || box.h < 2) problems.push('卡片没有尺寸');
    if (box.x < -0.5 || box.y < -0.5 || box.r > vw + 0.5 || box.b > vh + 0.5) {
      problems.push(`卡片超出视口 x${box.x.toFixed(0)}–${box.r.toFixed(0)} y${box.y.toFixed(0)}–${box.b.toFixed(0)} 视口 ${vw}×${vh}`);
    }
    if (data.machineOverlap.w > 0.5 && data.machineOverlap.h > 0.5) {
      problems.push(`卡片压到机台 ${data.machineOverlap.w.toFixed(1)}×${data.machineOverlap.h.toFixed(1)}`);
    }
    if (data.walletOverlap.w > 0.5 && data.walletOverlap.h > 0.5) problems.push('卡片挡住余额');
    if (data.bannerOverlap.w > 0.5 && data.bannerOverlap.h > 0.5) problems.push('卡片挡住存档提示');
    if (data.font < 14) problems.push(`正文字号 ${data.font}px`);
    if (data.hookPresent) problems.push('钩子元素还在');
    if (data.forbidden.length > 0) problems.push(`页面出现「${data.forbidden.join('」「')}」`);
    if (data.scroll > data.client + 1 || data.scrollW > data.clientW + 1) problems.push(`卡片内部滚动 ${data.scroll}/${data.client} ${data.scrollW}/${data.clientW}`);
    for (const text of data.texts) {
      if (text.outside) problems.push(`「${text.text.slice(0, 18)}」溢出卡片`);
      if (text.scrollW > text.clientW + 1 || text.scrollH > text.clientH + 1) problems.push(`「${text.text.slice(0, 18)}」文字溢出`);
    }
    if (/\d/.test(data.body)) problems.push('正文含有数字');
  }
  const summary = data.missing
    ? '缺失'
    : `x${Math.round(data.box.x)}–${Math.round(data.box.r)} y${Math.round(data.box.y)}–${Math.round(data.box.b)} 字号 ${data.font} 机台重叠 ${data.machineOverlap.w.toFixed(1)}×${data.machineOverlap.h.toFixed(1)}`;
  console.log(`${label} ${summary}`);
  if (!data.missing) console.log(`${label} 正文 ${data.body}`);
  const banned = data.forbidden ?? [];
  if (!data.hookPresent && banned.length === 0) {
    console.log(`${label} 页面没有「下一步」「筹备」「后续版本开放」`);
  }
  if (problems.length > 0) throw new Error(`${label}：${problems.join('；')}`);
}

let clipFactory = '';

const R4_DONE_LINES = [
  '让机器形成产出规模 已达成',
  '把水果卖出去 已达成',
  '让销路跟上产出 已达成',
  '留足继续经营的本钱 已达成',
];
const R4_DONE_CHIP = '留足继续经营的本钱等四件已达成';
const PILOT_TITLE = '试跑配置 m1-goals-proposal-1，不是正式上线配置';

function measurePlaced(arg) {
  const testid = typeof arg === 'string' ? arg : arg.testid;
  const factorySource = typeof arg === 'string' ? '' : (arg.factory || '');
  const overlap = (a, b) => {
    if (!a || !b) return { w: 0, h: 0 };
    return {
      w: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
      h: Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
    };
  };
  const el = document.querySelector(`[data-testid=${testid}]`);
  if (!(el instanceof HTMLElement)) return { missing: true, testid };
  const box = el.getBoundingClientRect();
  let machineBox = null;
  let machineSource = '';
  let placedWidth = null;
  let slotWidth = null;
  if (factorySource) {
    const clip = new Function(`return (${factorySource})`)()();
    const hit = clip.machinePageRect(document);
    if (hit) {
      machineBox = hit.rect;
      machineSource = hit.source;
    }
    const margin = 8;
    const preferred = 300;
    const minWidth = 260;
    const viewportRight = innerWidth - margin;
    const slotLeft = hit === null ? margin : Math.max(margin, hit.rect.right + margin);
    slotWidth = viewportRight - slotLeft;
    placedWidth = slotWidth >= preferred ? preferred : Math.max(minWidth, slotWidth);
  } else {
    const machineEl = document.querySelector('[data-testid=scene-machine]') ?? document.querySelector('[data-testid=machine]');
    const machine = machineEl instanceof HTMLElement ? machineEl.getBoundingClientRect() : null;
    if (machine && machine.width > 2 && machine.height > 2) {
      machineBox = { left: machine.left, right: machine.right, top: machine.top, bottom: machine.bottom };
      machineSource = machineEl.getAttribute('data-testid') || '';
    }
  }
  const list = el.querySelector('.growth-done-list');
  const listStyle = list instanceof HTMLElement ? getComputedStyle(list) : null;
  const lineHeight = listStyle ? parseFloat(listStyle.lineHeight) : 0;
  const rows = [...el.querySelectorAll('li, h4')].flatMap((node) => {
    if (!(node instanceof HTMLElement)) return [];
    const height = node.getBoundingClientRect().height;
    return [{
      text: (node.textContent || '').replace(/\s+/g, ' ').trim(),
      scrollW: node.scrollWidth,
      clientW: node.clientWidth,
      lines: lineHeight > 0 ? Math.round(height / lineHeight) : 1,
    }];
  });
  return {
    missing: false,
    testid,
    box: { x: box.x, y: box.y, r: box.right, b: box.bottom, w: box.width, h: box.height },
    vw: innerWidth,
    vh: innerHeight,
    scrollW: el.scrollWidth,
    clientW: el.clientWidth,
    scrollH: el.scrollHeight,
    clientH: el.clientHeight,
    lines: [...el.querySelectorAll('[data-testid=growth-intro-title] li')].map((node) => (node.textContent || '').replace(/\s+/g, ' ').trim()),
    text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
    title: el.getAttribute('title') || '',
    rows,
    fontPx: listStyle ? parseFloat(listStyle.fontSize) : 0,
    wrapped: rows.some((row) => row.lines > 1),
    placedWidth,
    slotWidth,
    machineSource,
    machine: machineBox,
    machineOverlap: overlap(box, machineBox),
  };
}

function assertPlaced(data, label, spec) {
  const problems = [];
  if (data.missing) problems.push('没有元素');
  else {
    const { box, vw, vh } = data;
    if (box.w < 2 || box.h < 2) problems.push('没有尺寸');
    if (box.x < -0.5 || box.y < -0.5 || box.r > vw + 0.5 || box.b > vh + 0.5) {
      problems.push(`超出视口 x${box.x.toFixed(0)}–${box.r.toFixed(0)} y${box.y.toFixed(0)}–${box.b.toFixed(0)} 视口 ${vw}×${vh}`);
    }
    // 空档装得下定位宽度时，气泡必须落在机台右侧。更窄时 placeGrowthBubble 仍用 260px 下限，矩形会压进机台。
    const fitsSlot = data.slotWidth !== null && data.placedWidth !== null && data.slotWidth + 0.5 >= data.placedWidth;
    if (data.machineOverlap.w > 0.5 && data.machineOverlap.h > 0.5 && (data.placedWidth === null || fitsSlot)) {
      problems.push(`压到机台 ${data.machineOverlap.w.toFixed(1)}×${data.machineOverlap.h.toFixed(1)}`);
    }
    if (data.scrollW > data.clientW + 1 || data.scrollH > data.clientH + 1) {
      problems.push(`溢出 ${data.scrollW}/${data.clientW} ${data.scrollH}/${data.clientH}`);
    }
    for (const row of data.rows) {
      if (row.scrollW > row.clientW + 1) problems.push(`「${row.text.slice(0, 18)}」横向溢出 ${row.scrollW}>${row.clientW}`);
    }
    if (spec.placed) {
      if (!(data.fontPx >= 14)) problems.push(`列表字号 ${data.fontPx}px`);
      if (!(data.placedWidth >= 260)) problems.push(`placeGrowthBubble 宽度 ${data.placedWidth}px`);
      if (Math.abs(data.box.w - data.placedWidth) > 1) {
        problems.push(`气泡宽 ${data.box.w.toFixed(1)}px，placeGrowthBubble 是 ${data.placedWidth}px`);
      }
    }
    if (spec.lines && data.lines.join('\n') !== spec.lines.join('\n')) {
      problems.push(`文案不符：${data.lines.join(' | ') || data.text}`);
    }
    if (spec.chip !== undefined && data.text !== spec.chip) problems.push(`小标签不符：${data.text}`);
    if (data.text.includes('1/4') || data.text.includes('生意有起色')) problems.push(`出现了进度或阶段名：${data.text}`);
    if (data.title !== PILOT_TITLE) problems.push(`title 变了：${data.title}`);
  }
  const shown = data.missing ? '缺失' : (spec.chip !== undefined ? data.text : data.lines.join(' / '));
  if (!data.missing) {
    const machine = data.machine ? `机台 x${Math.round(data.machine.left)}–${Math.round(data.machine.right)} y${Math.round(data.machine.top)}–${Math.round(data.machine.bottom)}` : '无机台';
    const wrap = data.wrapped ? '有折行' : '未折行';
    const font = data.fontPx ? ` 字号 ${data.fontPx}px ${wrap}` : '';
    const placed = data.placedWidth === null ? '' : ` 定位宽 ${data.placedWidth} 空档 ${Math.round(data.slotWidth)} ${data.machineSource}`;
    const hit = `相交 ${data.machineOverlap.w.toFixed(1)}×${data.machineOverlap.h.toFixed(1)}`;
    console.log(`${label} 框 x${Math.round(data.box.x)}–${Math.round(data.box.r)} y${Math.round(data.box.y)}–${Math.round(data.box.b)} 宽${Math.round(data.box.w)} 高${Math.round(data.box.h)} scroll ${data.scrollW}/${data.clientW}${font}${placed} ${hit} ${machine}`);
  }
  console.log(`${label} ${shown}`);
  if (problems.length > 0) throw new Error(`${label}：${problems.join('；')}`);
}

function measureChromeFit() {
  const boxOf = (el) => {
    const rect = el.getBoundingClientRect();
    return {
      x: rect.left, y: rect.top, r: rect.right, b: rect.bottom,
      w: rect.width, h: rect.height,
      cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2,
    };
  };
  const pack = (el) => {
    if (!(el instanceof HTMLElement)) return null;
    const box = boxOf(el);
    const node = document.elementFromPoint(box.cx, box.cy);
    return {
      ...box,
      hit: node instanceof Element && (node === el || el.contains(node)),
      text: (el.innerText || '').replace(/\s+/g, ''),
      scrollW: el.scrollWidth,
      clientW: el.clientWidth,
    };
  };
  const header = document.querySelector('[data-testid=global-chrome-top]');
  return {
    vw: innerWidth,
    vh: innerHeight,
    headerScroll: header instanceof HTMLElement ? header.scrollWidth : 0,
    chip: pack(document.querySelector('[data-testid=growth-chip]')),
    settings: pack(document.querySelector('[data-testid=quick-settings]')),
    help: pack(document.querySelector('[data-testid=quick-help]')),
  };
}

function chipContrast() {
  const parse = (value) => {
    const matched = String(value).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/);
    if (!matched) return null;
    return [Number(matched[1]), Number(matched[2]), Number(matched[3]), matched[4] === undefined ? 1 : Number(matched[4])];
  };
  const composite = (front, back) => {
    const alpha = front[3];
    return [front[0] * alpha + back[0] * (1 - alpha), front[1] * alpha + back[1] * (1 - alpha), front[2] * alpha + back[2] * (1 - alpha), 1];
  };
  const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (rgb) => 0.2126 * channel(rgb[0] / 255) + 0.7152 * channel(rgb[1] / 255) + 0.0722 * channel(rgb[2] / 255);
  const chip = document.querySelector('[data-testid=growth-chip]');
  if (!(chip instanceof HTMLElement)) return { missing: true };
  const style = getComputedStyle(chip);
  const fg0 = parse(style.color);
  const layers = [];
  let node = chip;
  while (node) {
    const color = parse(getComputedStyle(node).backgroundColor);
    if (color && color[3] > 0.001) layers.push(color);
    if (color && color[3] >= 0.99) break;
    node = node.parentElement;
  }
  let bg = [6, 11, 13, 1];
  for (let i = layers.length - 1; i >= 0; i -= 1) bg = composite(layers[i], bg);
  const fg = fg0 && fg0[3] < 0.99 ? composite(fg0, bg) : fg0;
  const ratio = fg ? (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05) : 0;
  const fmt = (c) => `rgb(${c.slice(0, 3).map((n) => Math.round(n)).join(', ')})`;
  return {
    missing: false,
    color: fg ? fmt(fg) : '',
    background: fmt(bg),
    ratio,
    focusVisible: chip.matches(':focus-visible'),
  };
}

async function parkMouse(page) {
  const point = await page.evaluate(() => {
    const spots = [[12, innerHeight - 80], [28, innerHeight - 110], [16, innerHeight - 150], [48, innerHeight - 180]];
    for (const [x, y] of spots) {
      if (y < 70) continue;
      const el = document.elementFromPoint(x, y);
      if (!(el instanceof Element) || !el.closest('button, a, [role=button]')) return { x, y };
    }
    return { x: 12, y: Math.max(70, innerHeight - 80) };
  });
  await page.mouse.move(point.x, point.y);
}

async function checkChipContrast(page, tag) {
  const read = () => page.evaluate(chipContrast);
  await parkMouse(page);
  const rest = await read();
  await page.locator('[data-testid=growth-chip]').hover();
  const hovered = await read();
  await parkMouse(page);
  await page.evaluate(() => {
    const chip = document.querySelector('[data-testid=growth-chip]');
    if (chip instanceof HTMLElement) chip.focus({ focusVisible: true });
  });
  const focused = await read();
  const problems = [];
  for (const [name, row] of [['静止', rest], ['悬停', hovered], ['聚焦', focused]]) {
    if (row.missing) problems.push(`${name}没有小标签`);
    else if (row.ratio < 4.5) problems.push(`${name}对比度 ${row.ratio.toFixed(2)}（${row.color} / ${row.background}）`);
    console.log(`${tag} 小标签${name} 文字 ${row.color} 底色 ${row.background} 对比度 ${row.missing ? '无' : row.ratio.toFixed(2)}`);
  }
  if (!focused.missing && !focused.focusVisible) problems.push('键盘聚焦没有 :focus-visible');
  if (problems.length > 0) throw new Error(`${tag}：${problems.join('；')}`);
}

function measureCardHits() {
  const card = document.querySelector('[data-testid=growth-stage-notice]');
  const chip = document.querySelector('[data-testid=growth-chip]');
  const boxOf = (el) => {
    if (!(el instanceof HTMLElement)) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return { x: rect.left, y: rect.top, r: rect.right, b: rect.bottom, w: rect.width, h: rect.height };
  };
  const cardBox = boxOf(card);
  const targets = [
    ['标题', 'growth-stage-notice-title'],
    ['正文', 'growth-stage-notice-body'],
    ['知道了', 'growth-stage-ack'],
    ['去领奖励', 'growth-stage-claim'],
  ];
  const hits = targets.map(([name, id]) => {
    const el = document.querySelector(`[data-testid=${id}]`);
    const box = boxOf(el);
    if (!box || !(card instanceof HTMLElement)) return { name, missing: true, points: [] };
    const inset = 1;
    const points = [
      ['左上', box.x + inset, box.y + inset],
      ['右上', box.r - inset, box.y + inset],
      ['左下', box.x + inset, box.b - inset],
      ['右下', box.r - inset, box.b - inset],
      ['中心', (box.x + box.r) / 2, (box.y + box.b) / 2],
    ];
    return {
      name,
      missing: false,
      points: points.map(([label, x, y]) => {
        const node = document.elementFromPoint(x, y);
        const inside = node instanceof Element && card.contains(node);
        return { label, inside, hit: node instanceof Element ? (node.getAttribute('data-testid') || node.tagName) : '无' };
      }),
    };
  });
  const chipBox = boxOf(chip);
  const overlap = !cardBox || !chipBox ? { w: 0, h: 0 } : {
    w: Math.max(0, Math.min(cardBox.r, chipBox.r) - Math.max(cardBox.x, chipBox.x)),
    h: Math.max(0, Math.min(cardBox.b, chipBox.b) - Math.max(cardBox.y, chipBox.y)),
  };
  const fmt = (box) => box ? `x${Math.round(box.x)}–${Math.round(box.r)} y${Math.round(box.y)}–${Math.round(box.b)}` : '不在页面';
  const pageText = document.body instanceof HTMLElement ? document.body.innerText : '';
  const forbidden = ['下一步', '筹备', '后续版本开放'].filter((phrase) => pageText.includes(phrase));
  const hookPresent = document.querySelector('.growth-stage-notice-hook') instanceof HTMLElement;
  return { card: fmt(cardBox), chip: fmt(chipBox), chipOnPage: chipBox !== null, overlap, hits, forbidden, hookPresent };
}

function assertInBar(box, name, vw, vh) {
  const problems = [];
  if (!box) problems.push(`没有${name}`);
  else {
    if (box.x < -0.5 || box.r > vw + 0.5) problems.push(`${name} 超出视口 x${box.x.toFixed(0)}–${box.r.toFixed(0)} 视口 ${vw}`);
    if (box.y < -0.5 || box.b > vh + 0.5) problems.push(`${name} 超出视口下沿`);
    if (!box.hit) problems.push(`${name} 中心没有点到自己`);
  }
  return problems;
}

function liveVisible() {
  const card = document.querySelector('[data-testid=growth-stage-notice]');
  if (!(card instanceof HTMLElement)) return false;
  const style = getComputedStyle(card);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const box = card.getBoundingClientRect();
  return box.width > 2 && box.height > 2;
}

async function openGame(browser, save, viewport, waitForNotice) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((seed) => {
    if (localStorage.getItem('fmo-209-seeded') === '1') return;
    localStorage.setItem('fmo-209-seeded', '1');
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('PAGE', error));
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
  if (waitForNotice) await page.waitForSelector('[data-testid=growth-stage-notice]', { timeout: 20000 });
  await page.waitForTimeout(200);
  return { context, page };
}

async function walletText(page) {
  return (await page.locator('[data-testid=global-wallet] .num').innerText()).replace(/\s+/g, '');
}

async function rewardState(page) {
  if (await page.locator('[data-testid=quick-orders-dialog]').count() === 0) {
    await page.locator('[data-testid=quick-order-overlay]').click();
  }
  await page.locator('[data-action=task-tab][data-arg=growth]').click();
  await page.waitForSelector('[data-testid=growth-stage][data-stage=R4]', { timeout: 5000 });
  const row = page.locator('[data-testid=growth-stage][data-stage=R4]');
  const text = (await row.innerText()).replace(/\s+/g, ' ');
  const claimable = await row.locator('[data-action=growth-claim]').count();
  await page.locator('[data-testid=quick-orders-close]').click();
  await page.waitForTimeout(150);
  return { text, claimed: text.includes('已领取'), claimable: claimable > 0 };
}

function printFacts(label, wallet, reward) {
  console.log(`${label} 钱=${wallet} R4奖励=${reward.claimed ? '已领' : reward.claimable ? '未领' : '未见领取按钮'}`);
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
    const acked = await openGame(browser, save, viewport, true);
    try {
      assertCard(await acked.page.evaluate(measureCard, 'growth-stage-notice'), `${tag} 首次出现`);
      if (await acked.page.locator('[data-testid=growth-summary]').count() !== 0) {
        throw new Error(`${tag} 完成卡还在时成长气泡不该出现`);
      }
      await shot(acked.page, `${tag}-notice`);
      console.log(`${tag} 店铺 气泡收起 完成卡在`);

      await acked.page.locator('[data-testid=quick-machine]').click();
      await acked.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
      if (await acked.page.locator('[data-testid=growth-stage-notice]').count() !== 0) {
        throw new Error(`${tag} 机台页不该还有完成卡`);
      }
      await shot(acked.page, `${tag}-machine`);
      console.log(`${tag} 机台 气泡出现 完成卡不在`);

      await acked.page.locator('[data-testid=quick-scene]').click();
      await acked.page.waitForSelector('[data-testid=growth-stage-notice]', { timeout: 5000 });
      if (await acked.page.locator('[data-testid=growth-summary]').count() !== 0) {
        throw new Error(`${tag} 回到店铺后成长气泡不该出现`);
      }
      await shot(acked.page, `${tag}-shop-again`);
      console.log(`${tag} 回到店铺 气泡收起 完成卡在`);

      const walletBefore = await walletText(acked.page);
      const rewardBefore = await rewardState(acked.page);
      printFacts(`${tag} 确认前`, walletBefore, rewardBefore);
      if (!(await acked.page.evaluate(liveVisible))) throw new Error(`${tag} 读完任务页后待确认卡没有回来`);

      await acked.page.locator('[data-testid=growth-stage-ack]').click();
      await acked.page.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice]') === null);
      await acked.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
      await shot(acked.page, `${tag}-after-ack`);
      console.log(`${tag} 点知道了后 原条件未收起，气泡出现`);
      assertPlaced(await acked.page.evaluate(measurePlaced, { testid: 'growth-summary', factory: clipFactory }), `${tag} 达成气泡展开`, { lines: R4_DONE_LINES, placed: true });
      await shot(acked.page, `${tag}-done-open`);
      await acked.page.locator('[data-testid=growth-intro-dismiss]').click();
      await acked.page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
      assertPlaced(await acked.page.evaluate(measurePlaced, 'growth-chip'), `${tag} 达成小标签`, { chip: R4_DONE_CHIP });
      await shot(acked.page, `${tag}-done-chip`);
      await checkChipContrast(acked.page, tag);
      const walletAck = await walletText(acked.page);
      printFacts(`${tag} 点知道了`, walletAck, rewardBefore);
      if (walletAck !== walletBefore) throw new Error(`${tag} 点知道了之后钱变了 ${walletBefore} → ${walletAck}`);

      await acked.page.reload({ waitUntil: 'domcontentloaded' });
      await acked.page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
      await acked.page.waitForTimeout(200);
      if (await acked.page.evaluate(liveVisible)) throw new Error(`${tag} 刷新后完成卡又出现了`);
      const walletReload = await walletText(acked.page);
      printFacts(`${tag} 刷新`, walletReload, rewardBefore);
      if (walletReload !== walletBefore) throw new Error(`${tag} 刷新后钱变了 ${walletBefore} → ${walletReload}`);

      const again = await acked.context.newPage();
      again.on('pageerror', (error) => console.error('PAGE', error));
      await again.goto(preview, { waitUntil: 'domcontentloaded' });
      await again.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
      await again.waitForTimeout(200);
      if (await again.evaluate(liveVisible)) throw new Error(`${tag} 同 origin 新页面又弹出完成卡`);
      const walletNew = await walletText(again);
      const rewardNew = await rewardState(again);
      printFacts(`${tag} 新页面`, walletNew, rewardNew);
      if (walletNew !== walletBefore || rewardNew.claimed !== rewardBefore.claimed || rewardNew.claimable !== rewardBefore.claimable) {
        throw new Error(`${tag} 新页面的钱或领奖状态变了`);
      }
      console.log(`${tag} 点击实测通过`);

      await again.locator('[data-testid=quick-order-overlay]').click();
      await again.locator('[data-action=task-tab][data-arg=growth]').click();
      const reviewWallet = await walletText(again);
      for (let round = 1; round <= 2; round += 1) {
        await again.locator('[data-testid=growth-stage-review]').click();
        await again.waitForSelector('[data-testid=growth-stage-notice-review]', { timeout: 5000 });
        const reviewText = await again.locator('[data-testid=growth-stage-notice-review]').innerText();
        if (!reviewText.includes('（回看）') || !reviewText.includes('关闭') || reviewText.includes('知道了')) {
          throw new Error(`${tag} 第 ${round} 次回看文案不对`);
        }
        const pageText = await again.locator('body').innerText();
        const banned = ['下一步', '筹备', '后续版本开放'].filter((phrase) => pageText.includes(phrase));
        if (banned.length > 0 || await again.locator('.growth-stage-notice-hook').count() > 0) {
          throw new Error(`${tag} 第 ${round} 次回看仍有钩子${banned.length > 0 ? `：页面出现「${banned.join('」「')}」` : ''}`);
        }
        console.log(`${tag} 第 ${round} 次回看页面没有「下一步」「筹备」「后续版本开放」`);
        if (round === 1) {
          assertCard(await again.evaluate(measureCard, 'growth-stage-notice-review'), `${tag} 回看`);
          await shot(again, `${tag}-review`);
        }
        await again.locator('[data-testid=growth-stage-review-close]').click();
        await again.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice-review]') === null);
      }
      const reviewWalletAfter = await walletText(again);
      const reviewReward = await rewardState(again);
      printFacts(`${tag} 回看两次后`, reviewWalletAfter, reviewReward);
      if (reviewWallet !== reviewWalletAfter || reviewReward.claimed !== rewardBefore.claimed || reviewReward.claimable !== rewardBefore.claimable) {
        throw new Error(`${tag} 回看改变了钱或领奖状态`);
      }
      console.log(`${tag} 回看实测通过`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await shot(acked.page, `${tag}-failed`).catch(() => {});
    } finally {
      await acked.context.close();
    }

    const fresh = await openGame(browser, save, viewport, true);
    try {
      await fresh.page.locator('[data-testid=quick-order-overlay]').click();
      await fresh.page.waitForSelector('[data-testid=quick-orders-dialog]', { timeout: 5000 });
      if (await fresh.page.evaluate(liveVisible)) throw new Error(`${tag} 任务页打开时待确认卡还看得见`);
      await shot(fresh.page, `${tag}-overlay-hidden`);
      await fresh.page.locator('[data-testid=quick-orders-close]').click();
      await fresh.page.waitForFunction(liveVisible);
      await shot(fresh.page, `${tag}-overlay-restored`);
      console.log(`${tag} 弹层打开时待确认卡隐藏，关闭后恢复`);

      await fresh.page.locator('[data-testid=quick-order-overlay]').click();
      await fresh.page.locator('[data-action=task-tab][data-arg=growth]').click();
      await fresh.page.locator('[data-testid=growth-open-R2]').click();
      await fresh.page.waitForSelector('[data-growth-task=r2-buyers]', { timeout: 5000 });
      await fresh.page.locator('[data-testid=task-phone] [data-action=phone-tab][data-arg=customers]').click();
      await fresh.page.waitForSelector('[data-testid=phone-regular-progress-customers]', { timeout: 5000 });
      const progress = (await fresh.page.locator('[data-testid=phone-regular-progress-customers]').innerText()).replace(/\s+/g, '');
      const buyers = await fresh.page.locator('[data-growth-task=r2-buyers]').innerText();
      if (!progress.includes('熟客') || !progress.includes('/5')) throw new Error(`${tag} 客户页没有熟客 x/5：${progress}`);
      if (!buyers.includes('买过果的客户')) throw new Error(`${tag} 任务页 R2 没有「买过果的客户」`);
      await shot(fresh.page, `${tag}-regulars-vs-r2`);
      console.log(`${tag} 客户页「${progress}」与任务页「买过果的客户」同屏`);

      await fresh.page.locator('[data-testid=growth-stage][data-stage=R4] [data-testid=growth-stage-review]').scrollIntoViewIfNeeded();
      const row = await fresh.page.locator('[data-testid=growth-stage][data-stage=R4]').innerText();
      if (!row.includes('回看')) throw new Error(`${tag} 任务页 R4 行没有回看`);
      await shot(fresh.page, `${tag}-r4-row`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await shot(fresh.page, `${tag}-failed`).catch(() => {});
    } finally {
      await fresh.context.close();
    }
  }

  for (const viewport of NARROW) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, save, viewport, true);
    try {
      await opened.page.locator('[data-testid=growth-stage-ack]').click();
      await opened.page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
      await opened.page.locator('[data-testid=growth-intro-dismiss]').click();
      await opened.page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
      const data = await opened.page.evaluate(measureChromeFit);
      const problems = [
        ...assertInBar(data.settings, '设置', data.vw, data.vh),
        ...assertInBar(data.help, '帮助', data.vw, data.vh),
        ...assertInBar(data.chip, '小标签', data.vw, data.vh),
      ];
      if (data.chip && data.chip.text !== R4_DONE_CHIP) problems.push(`小标签「${data.chip.text}」`);
      if (data.chip && data.chip.scrollW > data.chip.clientW + 1) problems.push(`小标签溢出 ${data.chip.scrollW}>${data.chip.clientW}`);
      const fmt = (box) => box ? `x${Math.round(box.x)}–${Math.round(box.r)} y${Math.round(box.y)}–${Math.round(box.b)} 宽${Math.round(box.w)} 高${Math.round(box.h)}` : '无';
      console.log(`${tag} 小标签 ${fmt(data.chip)} 设置 ${fmt(data.settings)} ? ${fmt(data.help)} 顶栏scroll ${data.headerScroll}`);
      if (problems.length > 0) throw new Error(`${tag}：${problems.join('；')}`);
      await parkMouse(opened.page);
      await shot(opened.page, `${tag}-chip`);
      await opened.page.locator('[data-testid=growth-chip]').hover();
      await shot(opened.page, `${tag}-chip-hover`);
      await checkChipContrast(opened.page, tag);
      await opened.page.locator('[data-testid=quick-settings]').click();
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=global-title]')?.textContent === '设置');
      await opened.page.locator('[data-testid=global-back]').click();
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=global-title]')?.textContent !== '设置');
      await opened.page.locator('[data-testid=quick-help]').click();
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=global-title]')?.textContent === '帮助');
      await opened.page.locator('[data-testid=global-back]').click();
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=global-title]')?.textContent !== '帮助');
      console.log(`${tag} 设置和帮助都能点开再返回`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await shot(opened.page, `${tag}-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }

  for (const viewport of CARD_WITH_CHIP) {
    const tag = `${viewport.width}x${viewport.height}`;
    const opened = await openGame(browser, save, viewport, true);
    try {
      if (!(await opened.page.evaluate(liveVisible))) throw new Error(`${tag} 店铺没有完成卡`);
      await opened.page.locator('[data-testid=quick-machine]').click();
      await opened.page.waitForSelector('[data-testid=growth-intro-dismiss]', { timeout: 5000 });
      await opened.page.locator('[data-testid=growth-intro-dismiss]').click();
      await opened.page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
      await opened.page.locator('[data-testid=quick-scene]').click();
      await opened.page.waitForFunction(liveVisible, null, { timeout: 5000 });
      await parkMouse(opened.page);
      const before = await opened.page.evaluate(measureCardHits);
      const problems = [];
      for (const row of before.hits) {
        if (row.missing) problems.push(`${row.name} 没有`);
        else {
          for (const point of row.points) {
            if (!point.inside) problems.push(`${row.name}${point.label} 命中 ${point.hit}`);
          }
        }
      }
      if (before.overlap.w > 0.5 && before.overlap.h > 0.5) {
        problems.push(`完成卡和小标签相交 ${before.overlap.w.toFixed(1)}×${before.overlap.h.toFixed(1)}`);
      }
      if (before.hookPresent) problems.push('钩子元素还在');
      if (before.forbidden.length > 0) problems.push(`页面出现「${before.forbidden.join('」「')}」`);
      const hitLine = before.hits.map((row) => `${row.name}${row.missing ? '缺失' : row.points.every((point) => point.inside) ? '通过' : '未过'}`).join(' ');
      console.log(`${tag} 确认前 小标签${before.chipOnPage ? '在页面' : '不在页面'} ${before.chip} 完成卡 ${before.card} ${hitLine}`);
      if (!before.hookPresent && before.forbidden.length === 0) {
        console.log(`${tag} 完成卡与小标签同屏时页面没有「下一步」「筹备」「后续版本开放」`);
      }
      if (problems.length > 0) throw new Error(`${tag} 确认前：${problems.join('；')}`);
      await shot(opened.page, `${tag}-card-and-chip`);
      await opened.page.locator('[data-testid=growth-stage-ack]').click();
      await opened.page.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice]') === null);
      await opened.page.waitForSelector('[data-testid=growth-chip]', { timeout: 5000 });
      if (await opened.page.locator('[data-testid=growth-summary]').count() !== 0) {
        throw new Error(`${tag} 确认后不该展开气泡`);
      }
      const chip = await opened.page.evaluate(measureChromeFit);
      const after = [];
      if (!chip.chip) after.push('没有小标签');
      else {
        if (chip.chip.text !== R4_DONE_CHIP) after.push(`小标签「${chip.chip.text}」`);
        if (chip.chip.x < -0.5 || chip.chip.r > chip.vw + 0.5 || chip.chip.y < -0.5 || chip.chip.b > chip.vh + 0.5) {
          after.push('小标签超出视口');
        }
      }
      const shown = chip.chip ? `x${Math.round(chip.chip.x)}–${Math.round(chip.chip.r)} y${Math.round(chip.chip.y)}–${Math.round(chip.chip.b)} 「${chip.chip.text}」` : '无';
      console.log(`${tag} 确认后 小标签 ${shown}`);
      if (after.length > 0) throw new Error(`${tag} 确认后：${after.join('；')}`);
      await shot(opened.page, `${tag}-chip-after-ack`);
      await opened.page.reload({ waitUntil: 'domcontentloaded' });
      await opened.page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
      await opened.page.waitForTimeout(200);
      const reloaded = await opened.page.evaluate(() => ({
        chip: (document.querySelector('[data-testid=growth-chip]')?.innerText || '').replace(/\s+/g, ''),
        bubble: document.querySelector('[data-testid=growth-summary]') !== null,
        card: document.querySelector('[data-testid=growth-stage-notice]') !== null,
      }));
      console.log(`${tag} 刷新后 小标签${reloaded.chip === R4_DONE_CHIP ? '还在' : '不对'} 完成卡${reloaded.card ? '还在' : '没有'} 展开气泡${reloaded.bubble ? '有' : '没有'}`);
      if (reloaded.card || reloaded.bubble || reloaded.chip !== R4_DONE_CHIP) {
        throw new Error(`${tag} 刷新后不是收起的小标签`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await shot(opened.page, `${tag}-card-failed`).catch(() => {});
    } finally {
      await opened.context.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('截图脚本通过');
