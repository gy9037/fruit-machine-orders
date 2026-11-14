// #268：拍社群总览、小篮、缺口、新预约 12 小时、旧单剩余时间、抱怨和离群。
// 七项检查沿用 #267：外框、不溢出、按钮对比度、热区、未裁、不压控件、可见文字无内部名。
// 不压控件的对象换成社群页上的返回、页签、卖出和库存。进手机仍点热区形状内部。
// 用法：node scripts/capture-growth-268.mjs <预览地址> <输出目录>
// 公开资源即可。私有资源那遍不在这里跑。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-growth-268.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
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

function base(domain, config) {
  const state = domain.createInitialState({ sessionId: 'growth-268', seed: [268, 4, 1, 1], config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.inventory.items = {};
  state.counters.item = 0;
  state.flags.tutorialItemId = null;
  state.flags.firstUpgradeCompleted = true;
  state.growth.legacyLifetime = true;
  state.growth.introDismissed = true;
  state.tasks.guide = true;
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 40;
  state.wallet = { ...state.wallet, cash: 50_000 };
  state.ledgerOpeningCash = 50_000;
  state.ledger = [];
  return state;
}

function joinMembers(state, config, count) {
  const next = structuredClone(state);
  for (let i = 0; i < count; i++) {
    const candidate = config.customers.candidates[i];
    const id = `cu_${String(i + 1).padStart(6, '0')}`;
    const visitId = `vs_${String(i + 1).padStart(6, '0')}`;
    next.customers.byId[id] = {
      id, candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: true, discoveredByVisitId: visitId },
      joined: { visitId, seq: i + 1, method: 'gift' },
      fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
      cooldownUntilMs: 0,
    };
    next.customers.visits[visitId] = {
      id: visitId, customerId: id, status: 'ended', remainingMs: null,
      interaction: { kind: 'gift', fruitId: candidate.preferenceFruitId, qty: 1, converted: true },
      endReason: 'converted',
    };
  }
  next.counters.customer = count;
  next.counters.visit = count;
  next.seq = Math.max(next.seq, count);
  return next;
}

function apply(domain, state, config, body) {
  const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config });
  return must(result, body.type).state;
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
    settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: false }),
  };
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
    const interval = config.orders.refillIntervalMs;

    let overview = joinMembers(base(domain, config), config, 3);
    overview = domain.fastForward(overview, config, interval * 2);
    overview.community.members.cu_000001.paidPurchases = 1;
    overview.growth.paidOpportunities = { cu_000001: ['shown-buyer'] };

    const ordinary = domain.addOrdinaryMember(base(domain, config), { kind: 'fixture', name: '街坊甲' });
    if (!ordinary.ok) throw new Error(ordinary.reason);
    const basket = domain.fastForward(ordinary.state, config, domain.COMMUNITY_PILOT.ordinaryDemandIntervalMs);
    const shortage = structuredClone(basket);
    for (const id of Object.keys(shortage.inventory.fruits)) shortage.inventory.fruits[id] = 0;

    const fresh = domain.fastForward(joinMembers(base(domain, config), config, 1), config, interval);

    let legacy = joinMembers(base(domain, config), config, 1);
    legacy = domain.offerOrders(legacy, config, 1, legacy.seq).state;
    const legacyId = legacy.orders.offered.find((id) => legacy.orders.byId[id]?.customerId === 'cu_000001');
    legacy = domain.ensureNamedMember(legacy, 'cu_000001');
    legacy = apply(domain, legacy, config, { type: 'AcceptOrder', orderId: legacyId });
    const legacyOpp = {
      id: 'po_000001', memberId: 'cu_000001', kind: 'reservation', status: 'accepted', orderId: legacyId,
      visibleAtBusinessMs: 0, pendingExpiresAtBusinessMs: 0, acceptedAtBusinessMs: 0, fulfillExpiresAtBusinessMs: null,
      legacy: true, serviceRecorded: false, blockedUntilBusinessMs: null,
      demands: legacy.orders.byId[legacyId].demands.map((demand) => ({ ...demand })),
      priceMinor: legacy.orders.byId[legacyId].reward, baseValueMinor: 0, couponId: null,
    };
    legacy.community.opportunities = { ...legacy.community.opportunities, [legacyOpp.id]: legacyOpp };
    legacy.community.openIds = [...legacy.community.openIds, legacyOpp.id];
    legacy.community.opportunitySerial = 1;

    let complaint = domain.ensureNamedMember(joinMembers(base(domain, config), config, 1), 'cu_000001');
    complaint.community.members.cu_000001.dissatisfaction = 2;
    complaint.community.members.cu_000001.firstDemandProtectionUsed = true;
    complaint.community.members.cu_000001.serviceNote = '上次没买到苹果。';

    let left = domain.ensureNamedMember(joinMembers(base(domain, config), config, 1), 'cu_000001');
    left.community.members.cu_000001.dissatisfaction = 3;
    left.community.members.cu_000001.inCommunity = false;
    left.community.members.cu_000001.firstDemandProtectionUsed = true;
    left.community.members.cu_000001.misses = [
      { fruitId: 'apple', qty: 24 },
      { fruitId: 'orange', qty: 10 },
      { fruitId: 'apple', qty: 8 },
    ];
    left.community.members.cu_000001.leftNote = '已经离开社群。已经接上的单、还没到期的券和该给的奖励会继续算。';

    let campaignEntry = domain.ensureNamedMember(joinMembers(base(domain, config), config, 1), 'cu_000001');
    campaignEntry.community.members.cu_000001.paidPurchases = 1;
    campaignEntry.wallet.cash = 50_000;
    campaignEntry.inventory.fruits.apple = 40;

    let campaignBlocked = structuredClone(campaignEntry);
    campaignBlocked.wallet.cash = campaignBlocked.ledgerOpeningCash = 100;
    campaignBlocked.ledger = [];

    const acceptingRng = () => {
      for (let seed = 1; seed < 5000; seed++) {
        const rng = domain.createRng([seed, 9, 9, 9]);
        if (domain.nextInt(rng, 10_000).value < 7000) return domain.createRng([seed, 9, 9, 9]);
      }
      throw new Error('找不到会接受的邀请序列');
    };
    const publishFrom = (source) => {
      const state = structuredClone(source);
      state.community.inviteRng = acceptingRng();
      const published = domain.apply(state, {
        type: 'PublishCampaign', referrerId: 'cu_000001',
        meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
      }, { config });
      if (!published.ok) throw new Error(published.detail ?? published.reason);
      return published.state;
    };
    const campaignLive = publishFrom(campaignEntry);
    const campaignCoupon = publishFrom(campaignEntry);
    const campaignFolded = campaignCoupon;
    const inventoryReserved = campaignLive;
    const inventoryLimit = campaignLive;
    const inventoryLarge = structuredClone(campaignLive);
    inventoryLarge.inventory.fruits.apple = 140;

    const revisitAdded = domain.addOrdinaryMember(structuredClone(campaignEntry), { kind: 'fixture', name: '街坊甲' });
    if (!revisitAdded.ok) throw new Error(revisitAdded.reason);
    let revisit = revisitAdded.state;
    revisit.community.members[revisitAdded.memberId].inCommunity = false;
    revisit.community.members[revisitAdded.memberId].dissatisfaction = 3;
    revisit.community.members[revisitAdded.memberId].leftNote = '已经离开社群。';

    const saves = { overview, basket, shortage, fresh, legacy, complaint, left, campaignEntry, campaignBlocked, campaignLive, campaignFolded, campaignCoupon, revisit, inventoryReserved, inventoryLimit, inventoryLarge };
    const packed = {};
    for (const [name, state] of Object.entries(saves)) {
      const violations = domain.checkInvariants(state, config);
      if (violations.length > 0) throw new Error(`${name}\n${violations.join('\n')}`);
      const decoded = envelope.decodeEnvelope(JSON.stringify(envelope.buildEnvelope(state, {
        seq: Math.max(1, state.seq), savedAt: 1, gameVersion: '0.0.0',
        writer: { writerId: `growth-268-${name}`, writerGeneration: 1 },
      })), { config });
      if (!decoded.ok) throw new Error(`${name} 存档无法读回：${decoded.failure} ${decoded.detail}`);
      packed[name] = pack(envelope, state, `growth-268-${name}`);
    }
    const format = await server.ssrLoadModule('/src/ui/format.ts');
    return { packed, fruitNames: Object.values(format.FRUIT_NAMES) };
  } finally {
    await server.close();
  }
}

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
  await page.mouse.click(point.x, point.y);
}

async function openCommunity(browser, save, viewport) {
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
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await clickSceneHotspot(page, 'scene-order-note');
  await page.waitForSelector('[data-testid=phone-page]', { timeout: 10000 });
  await page.locator('#phone-tab-chat').click();
  await page.waitForSelector('[data-testid=community-summary]', { timeout: 10000 });
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('[data-testid=phone-page] img')];
    return imgs.every((img) => img.complete && img.naturalWidth > 0);
  }, null, { timeout: 10000 }).catch(() => undefined);
  return { context, page };
}

async function openInventory(browser, save, viewport) {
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
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  await clickSceneHotspot(page, 'hs-warehouse');
  await page.waitForFunction(() => document.body.innerText.includes('预留'), null, { timeout: 10000 });
  return { context, page };
}

async function audit(page, fruitNames) {
  return page.evaluate((names) => {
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
    const panel = document.querySelector('[data-testid=community-summary]');
    if (!panel) problems.push('没有社群总览');
    else {
      const panelBox = boxOf(panel.getBoundingClientRect());
      inside(panelBox, '社群总览');
      if (panel.scrollHeight > panel.clientHeight + 1) problems.push(`社群总览溢出 ${panel.scrollHeight} > ${panel.clientHeight}`);
      if (panel.scrollWidth > panel.clientWidth + 1) problems.push(`社群总览横向溢出 ${panel.scrollWidth} > ${panel.clientWidth}`);
      let clip = panel.parentElement;
      while (clip) {
        const style = getComputedStyle(clip);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') break;
        clip = clip.parentElement;
      }
      const range = clip === null ? { x: 0, y: 0, w: vw, h: vh } : (() => {
        const rect = clip.getBoundingClientRect();
        return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
      })();
      const fullyInside = panelBox.x >= range.x - 0.5 && panelBox.y >= range.y - 0.5 && panelBox.x + panelBox.w <= range.x + range.w + 0.5 && panelBox.y + panelBox.h <= range.y + range.h + 0.5;
      if (!fullyInside) problems.push(`社群总览被裁掉：外框 (${Math.round(panelBox.x)},${Math.round(panelBox.y)} ${Math.round(panelBox.w)}×${Math.round(panelBox.h)})`);
      const controls = [
        ['返回', '[data-testid=phone-back]'],
        ['关闭', '[data-testid=phone-close]'],
        ['群聊页签', '#phone-tab-chat'],
        ['订单页签', '#phone-tab-orders'],
        ['客户页签', '#phone-tab-customers'],
        ['价目页签', '#phone-tab-prices'],
        ['库存', '[data-testid=phone-stock]'],
      ];
      for (const [name, selector] of controls) {
        const el = document.querySelector(selector);
        if (!el) continue;
        if (intersects(panelBox, boxOf(el.getBoundingClientRect()))) problems.push(`社群总览压住${name}`);
      }
      for (const button of panel.querySelectorAll('button')) {
        const rect = button.getBoundingClientRect();
        const text = (button.textContent || '').replace(/\s+/g, ' ').trim() || '按钮';
        if (rect.width < 1 || rect.height < 1) {
          problems.push(`社群按钮「${text}」没有可点的外框`);
          continue;
        }
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (!(hit instanceof Element) || (hit !== button && !button.contains(hit))) problems.push(`社群按钮「${text}」中心没有落在自己身上`);
      }
    }
    const card = document.querySelector('.community-basket, [data-testid^=chat-request-]');
    if (card) inside(boxOf(card.getBoundingClientRect()), '需求卡');
    const internalNames = (root, label) => {
      if (!root) return;
      const text = (root.innerText || '').replaceAll('m1-growth-systems-candidate-2', ' ');
      const found = new Set();
      for (const pattern of [/[A-Z][a-z]+[A-Z][A-Za-z]*/g, /[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9]+/g]) {
        for (const match of text.matchAll(pattern)) found.add(match[0]);
      }
      for (const word of found) problems.push(`${label}露出内部名 ${word}`);
    };
    const numberIn = (text) => {
      const matched = String(text || '').match(/(\d+)/);
      return matched ? matched[1] : '';
    };
    const total = numberIn(document.querySelector('[data-testid=community-headcount]')?.textContent);
    const title = numberIn(document.querySelector('.phone-head-meta')?.textContent);
    const members = numberIn(document.querySelector('.phone-chat-people summary')?.textContent);
    const checks = [];
    if (total === '' || title === '' || members === '') problems.push(`人数读不到：总人数 ${total || '无'}，标题 ${title || '无'}，成员行 ${members || '无'}`);
    else if (total !== title || total !== members) problems.push(`人数不一致：总人数 ${total}，标题 ${title}，成员行 ${members}`);
    else checks.push(`人数一致 ${total}`);
    const reference = document.querySelector('.inline-request');
    const referenceSize = reference ? parseFloat(getComputedStyle(reference).fontSize) : 0;
    if (reference && referenceSize > 0) {
      let fontChecked = 0;
      for (const el of document.querySelectorAll('[data-testid=community-summary], [data-testid^=community-basket], .demand-time, .basket-shortage, .community-left, .community-complaint')) {
        if (!(el instanceof HTMLElement) || !el.textContent?.trim()) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        fontChecked += 1;
        if (size + 0.1 < referenceSize) problems.push(`字号 ${size}px 小于预约卡正文 ${referenceSize}px（${el.className || el.getAttribute('data-testid')}）`);
      }
      if (fontChecked > 0 && !problems.some((problem) => problem.startsWith('字号'))) checks.push(`字号不少于预约卡正文 ${referenceSize}px`);
    }
    let images = 0;
    let brokenImages = 0;
    for (const img of document.querySelectorAll('[data-testid=phone-page] img')) {
      const box = img.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      images += 1;
      if (!img.complete || img.naturalWidth === 0) {
        brokenImages += 1;
        problems.push('手机里有图片还是空的');
      }
    }
    if (images > 0 && brokenImages === 0) checks.push(`图片已加载 ${images}`);
    else if (images === 0) checks.push('手机里没有可见图片');
    const pageText = document.querySelector('[data-testid=phone-page]')?.innerText || '';
    const knownFruits = new Set(names);
    for (const word of ['苹果', '橘子', '橙子', '桔子', '木瓜', '西瓜', '梨', '葡萄', '桃', '火龙果']) {
      if (pageText.includes(word) && !knownFruits.has(word)) problems.push(`社群页水果名「${word}」不在显示名列表`);
    }
    internalNames(document.querySelector('[data-testid=phone-page]'), '社群页');
    const buttons = document.querySelectorAll('[data-testid=phone-page] button, [data-testid=community-summary] button, .community-basket button');
    for (const el of buttons) {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const fg0 = parse(getComputedStyle(el).color);
      if (!fg0) continue;
      const bg = opaque(el);
      const fg = fg0[3] >= 0.99 ? fg0 : composite(fg0, bg);
      const value = ratio(fg, bg);
      if (value < 4.5) problems.push(`按钮「${text}」对比度 ${value.toFixed(2)} < 4.5`);
    }
    return { problems, checks };
  }, fruitNames);
}

async function sampleHotspots(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid=community-summary]');
    if (!panel) return [];
    const box = panel.getBoundingClientRect();
    const selector = '[data-testid=phone-back], [data-testid=phone-close], .phone-tab, [data-testid=phone-stock], .community-basket button';
    const counts = new Map();
    const previous = panel.style.visibility;
    panel.style.visibility = 'hidden';
    try {
      for (let y = box.top + 4; y < box.top + box.height; y += 8) {
        for (let x = box.left + 4; x < box.left + box.width; x += 8) {
          if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
          const hit = document.elementFromPoint(x, y)?.closest(selector);
          if (!hit) continue;
          const id = hit.getAttribute('data-testid') || hit.textContent?.trim() || '控件';
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
    } finally {
      panel.style.visibility = previous;
    }
    return [...counts].map(([id, count]) => `社群总览与控件 ${id} 相交（命中 ${count} 点）`);
  });
}

const CARD_SHOTS = new Set(['basket', 'shortage', 'fresh', 'legacy', 'campaignCoupon', 'campaignFolded']);

function hitScript(selector) {
  const target = document.querySelector(selector);
  if (!(target instanceof HTMLElement)) return '找不到目标';
  const tab = document.querySelector('.phone-tab');
  const tabTop = tab instanceof HTMLElement ? tab.getBoundingClientRect().top : window.innerHeight;
  const rect = target.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (y < 0 || y >= tabTop || x < 0 || x >= window.innerWidth) return '中心不在页签栏上方';
  const hit = document.elementFromPoint(x, y);
  if (!(hit instanceof Element) || (hit !== target && !target.contains(hit))) {
    const text = hit instanceof Element ? (hit.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20) : '空';
    return `中心没有落在自己身上，点到 ${text}`;
  }
  return '';
}

async function confirmVisible(page, tag, selector, label) {
  const problem = await page.evaluate(hitScript, selector);
  if (problem) throw new Error(`${tag} ${label} 截图后复查：${problem}`);
  console.log(`${tag}-${label} 截图后仍可见：中心落在自己身上`);
}

const SHOTS = [
  ['overview', '社群总览：总人数、买过果的人数、可接需求和服务状态，人数不等于买家。'],
  ['basket', '普通小篮需求卡，标着剩余有效时间，确认后马上交货、不收保证金。'],
  ['shortage', '库存不足时只显示缺口，不会自动接单。'],
  ['fresh', '新预约接单前写明接单后 12 小时内交货，并显示需求还剩多久。'],
  ['legacy', '旧单标注原来条款的剩余时间。'],
  ['complaint', '成员在抱怨，提示下次需求要留意。'],
  ['left', '成员离群后说明具体是哪次没买到，已接的承诺继续算。'],
  ['campaignEntry', '活动入口：扣 2 币、预留 6 个苹果、名额 3、首单九折示例。'],
  ['campaignBlocked', '钱不够，发布被拦下并写明原因。'],
  ['campaignLive', '展开后能看到推荐人和还预留几个苹果。'],
  ['campaignFolded', '活动进行中、面板收起，首单卡在第一屏。'],
  ['campaignCoupon', '首单券报价，实收和剩余时间，卡的中心没有被挡住。'],
  ['revisit', '回访按钮旁写着扣 2 币和九折券。'],
  ['inventoryReserved', '库存页写着其中预留几个苹果。'],
  ['inventoryLimit', '出售数量加到可卖上限，旁边写明预留的不能卖。'],
  ['inventoryLarge', '持有 140 个、预留 6 个，出售数量加到上限，备注三位数仍完整可见。'],
];

async function proveScrollKept(browser, save) {
  const opened = await openCommunity(browser, save, WINDOWS[0]);
  try {
    await opened.page.locator('[data-testid=campaign-summary]').click();
    const before = await opened.page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-scroll-keep]')];
      const el = nodes.find((node) => node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 8);
      if (!(el instanceof HTMLElement)) return null;
      el.scrollTop = el.scrollHeight;
      return { key: el.getAttribute('data-scroll-keep'), top: el.scrollTop };
    });
    if (before === null || before.top < 20) throw new Error('手机页没有可滚动的内容');
    await opened.page.waitForTimeout(800);
    const after = await opened.page.evaluate((key) => {
      const el = document.querySelector(`[data-scroll-keep="${key}"]`);
      return el instanceof HTMLElement ? el.scrollTop : -1;
    }, before.key);
    console.log(`滚动保留：${before.key} 滚到 ${before.top}，250ms 计时重绘后 ${after}`);
    if (after !== before.top) throw new Error(`滚动被弹回：${before.top} -> ${after}`);
  } finally {
    await opened.context.close();
  }
}

const playwright = await loadPlaywright();
const { packed: saves, fruitNames } = await buildSaves();
const browser = await playwright.chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});
mkdirSync(outDir, { recursive: true });
const notes = [];
const failures = [];
try {
  await proveScrollKept(browser, saves.revisit);
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    for (const [name, note] of SHOTS) {
      const inventoryShot = name === 'inventoryReserved' || name === 'inventoryLimit' || name === 'inventoryLarge';
      const opened = inventoryShot
        ? await openInventory(browser, saves[name], viewport)
        : await openCommunity(browser, saves[name], viewport);
      try {
        if (['campaignEntry', 'campaignBlocked', 'campaignLive', 'revisit'].includes(name)) {
          await opened.page.locator('[data-testid=campaign-summary]').click();
        }
        const text = inventoryShot ? '' : await opened.page.locator('[data-testid=community-summary]').innerText();
        if (name === 'overview' && (!text.includes('总人数') || !text.includes('买过果的') || !text.includes('可接需求'))) {
          throw new Error(`${tag} 总览缺字段：${text}`);
        }
        if (name === 'basket' && !(await opened.page.locator('.community-basket').innerText()).includes('需求还剩')) {
          throw new Error(`${tag} 小篮没有剩余时间`);
        }
        if (name === 'shortage' && !(await opened.page.locator('.basket-shortage').count())) {
          throw new Error(`${tag} 没有库存缺口`);
        }
        if (name === 'fresh' && !(await opened.page.locator('[data-testid=phone-chat]').innerText()).includes('接单后 12 小时内交货')) {
          throw new Error(`${tag} 没有新预约的 12 小时说明`);
        }
        if (name === 'legacy' && !(await opened.page.locator('[data-testid=phone-chat]').innerText()).includes('旧单剩余时间')) {
          throw new Error(`${tag} 没有旧单剩余时间`);
        }
        if (name === 'complaint' && !text.includes('在抱怨')) throw new Error(`${tag} 没有抱怨提示`);
        if (name === 'left' && !text.includes('次没买到')) throw new Error(`${tag} 没有离群说明`);
        const pageText = async () => opened.page.locator('[data-testid=phone-page]').innerText();
        if (name === 'campaignEntry' && !(await pageText()).includes('发布要扣')) throw new Error(`${tag} 没有活动入口`);
        if (name === 'campaignBlocked' && !(await pageText()).includes('钱不够')) throw new Error(`${tag} 没有拦住发布`);
        if (name === 'campaignLive' && (!(await pageText()).includes('推荐人：') || !(await pageText()).includes('还预留'))) throw new Error(`${tag} 没有推荐人或预留数`);
        if (name === 'campaignFolded' && !(await opened.page.locator('[data-testid=campaign-summary]').innerText()).includes('老客带新进行中')) throw new Error(`${tag} 收起的入口没有进度`);
        if ((name === 'campaignCoupon' || name === 'campaignFolded') && !(await pageText()).includes('2.52')) throw new Error(`${tag} 没有首单实收`);
        if (name === 'revisit' && (!(await pageText()).includes('扣') || !(await pageText()).includes('九折'))) throw new Error(`${tag} 回访没有写费用`);
        if (name === 'inventoryLimit' || name === 'inventoryLarge') {
          await opened.page.evaluate(() => {
            document.querySelector('[data-testid=inv-fruit-apple]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            const plus = () => document.querySelector('[data-action=inv-qty-inc]');
            for (let i = 0; i < 400; i++) {
              const button = plus();
              if (!(button instanceof HTMLButtonElement) || button.disabled) break;
              button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            }
          });
          await opened.page.waitForSelector('[data-testid=inv-sell-limit]', { timeout: 3000 });
        }
        const file = join(outDir, `${tag}-${name}.png`);
        await opened.page.screenshot({ path: file, type: 'png' });
        notes.push(`${tag}-${name}.png：${note}`);
        if (CARD_SHOTS.has(name)) await confirmVisible(opened.page, tag, '.community-basket, [data-testid^=chat-request-]', `${name} 卡片`);
        if (name === 'revisit') await confirmVisible(opened.page, tag, '[data-testid^=revisit-]', '回访按钮');
        if (inventoryShot) {
          const count = await opened.page.evaluate(() => {
            const detail = document.querySelector('[data-testid=inventory-detail]')?.textContent || '';
            const held = Number(detail.match(/持有\s*(\d+)/)?.[1]);
            const sell = Number(detail.match(/可卖\s*(\d+)/)?.[1]);
            const reserved = Number(detail.match(/预留\s*(\d+)/)?.[1]);
            return { held, sell, reserved, ok: Number.isFinite(sell) && sell === held - reserved };
          });
          if (!count.ok) throw new Error(`${tag} 可卖 ${count.sell}，持有 ${count.held}，预留 ${count.reserved}`);
          console.log(`${tag}-${name}.png 可卖 ${count.sell} = 持有 ${count.held} - 预留 ${count.reserved}`);
          // getClientRects() 给出的是行框（含 line-height 上下留白），不是笔画。
          // 事实三行、「预计获得」和备注排得紧，行框会探出所在行容器约 1–2px，笔画之间仍有空隙。
          // 纵向允许 4px：盖住这份留白；折行的第二行会整行落在容器外（约一行高，十几像素），4px 仍然报错。
          // 横向只留 1px 给亚像素取整，字超出行宽照样报。
          const LINE_BOX_SLACK_PX = 4;
          const glyphs = await opened.page.evaluate((slack) => {
            const root = document.querySelector('[data-testid=inventory-detail]');
            if (!(root instanceof HTMLElement)) return { hits: ['没有详情'], fonts: [], notes: null, cards: [] };
            const hits = [];
            const boxOf = (el) => {
              const r = el.getBoundingClientRect();
              return { x: r.left, y: r.top, w: r.width, h: r.height };
            };
            const controlSel = '.inv-qty-label, .inv-step, .inv-qty-value, .inv-sell';
            const controls = [...root.querySelectorAll(controlSel)]
              .filter((el) => el instanceof HTMLElement)
              .map((el) => ({
                ...boxOf(el),
                name: el.classList.contains('inv-qty-label') ? '出售数量'
                  : el.classList.contains('inv-qty-value') ? '数量'
                    : el.classList.contains('inv-sell') ? '出售'
                      : (el.getAttribute('aria-label') || '数量按钮'),
              }));
            const rows = [...root.querySelectorAll('.inv-facts > div, .inv-d-est, .inv-d-notes')]
              .filter((el) => el instanceof HTMLElement)
              .map((el) => ({
                ...boxOf(el),
                name: el.classList.contains('inv-d-est') ? '预计获得'
                  : el.classList.contains('inv-d-notes') ? '备注'
                    : (el.querySelector('dt')?.textContent || '一行').trim(),
              }));
            const walk = (node) => {
              if (node.nodeType === Node.TEXT_NODE) {
                const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
                if (text === '') return;
                const range = document.createRange();
                range.selectNodeContents(node);
                const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
                const parent = node.parentElement;
                const kind = parent?.tagName === 'DT' ? '标签'
                  : (parent?.tagName === 'DD' || parent?.tagName === 'B' ? '数值' : '文字');
                const label = `${kind}「${text.slice(0, 16)}」`;
                if (rects.length > 1) hits.push(`${label}折成 ${rects.length} 行`);
                const row = parent?.closest('.inv-facts > div, .inv-d-notes p, .inv-d-notes .need, .inv-d-est');
                if (row instanceof HTMLElement) {
                  const box = row.getBoundingClientRect();
                  for (const r of rects) {
                    const left = box.left - r.left;
                    const right = r.right - box.right;
                    const top = box.top - r.top;
                    const bottom = r.bottom - box.bottom;
                    if (left > 1 || right > 1) hits.push(`${label}横向超出所在行 ${Math.ceil(Math.max(left, right))}px`);
                    const vertical = Math.max(top, bottom);
                    if (vertical > slack) hits.push(`${label}纵向超出所在行 ${Math.ceil(vertical)}px`);
                  }
                }
                return;
              }
              if (node instanceof Element && (node.matches(controlSel) || node.tagName === 'BUTTON' || node.classList.contains('inv-control-art'))) return;
              for (const child of node.childNodes) walk(child);
            };
            walk(root);
            const crosses = (a, b) => a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
            for (let i = 0; i < rows.length; i++) {
              for (let j = i + 1; j < rows.length; j++) if (crosses(rows[i], rows[j])) hits.push(`「${rows[i].name}」与「${rows[j].name}」相交`);
              for (const control of controls) if (crosses(rows[i], control)) hits.push(`「${rows[i].name}」压到「${control.name}」`);
            }
            const estimate = parseFloat(getComputedStyle(root.querySelector('.inv-d-est') ?? root).fontSize);
            const fonts = [...root.querySelectorAll('.inv-d-notes p, .inv-d-notes .need')].map((el) => {
              const size = parseFloat(getComputedStyle(el).fontSize);
              return { text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24), size, estimate };
            }).filter((row) => row.size + 0.1 < row.estimate);
            const notesEl = root.querySelector('.inv-d-notes');
            const notes = notesEl instanceof HTMLElement
              ? { scrollWidth: notesEl.scrollWidth, clientWidth: notesEl.clientWidth, scrollHeight: notesEl.scrollHeight, clientHeight: notesEl.clientHeight }
              : null;
            if (notes && (notes.scrollWidth > notes.clientWidth || notes.scrollHeight > notes.clientHeight)) {
              hits.push(`备注超出可见范围：宽 ${notes.scrollWidth}>${notes.clientWidth}，高 ${notes.scrollHeight}>${notes.clientHeight}`);
            }
            const cards = [];
            for (const card of root.ownerDocument.querySelectorAll('.inv-grid-fruits .inv-card')) {
              if (!(card instanceof HTMLElement)) continue;
              const box = card.getBoundingClientRect();
              const fruit = (card.querySelector('.inv-card-name')?.textContent || '水果').trim();
              const walkCard = (node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                  const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
                  if (text === '') return;
                  const range = document.createRange();
                  range.selectNodeContents(node);
                  for (const r of [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5)) {
                    const left = box.left - r.left;
                    const right = r.right - box.right;
                    if (left > 1 || right > 1) cards.push(`${fruit}「${text.slice(0, 16)}」横向超出格子 ${Math.ceil(Math.max(left, right))}px`);
                  }
                  return;
                }
                for (const child of node.childNodes) walkCard(child);
              };
              walkCard(card);
            }
            return { hits: [...new Set(hits)], fonts, notes, cards: [...new Set(cards)] };
          }, LINE_BOX_SLACK_PX);
          const glyphProblems = [
            ...glyphs.hits.map((line) => `${tag} 详情字形：${line}`),
            ...glyphs.fonts.map((row) => `${tag} 备注字号偏小：「${row.text}」${row.size}px < 预计获得 ${row.estimate}px`),
            ...(glyphs.cards ?? []).map((line) => `${tag} 水果格：${line}`),
          ];
          if (glyphProblems.length > 0) {
            for (const line of glyphProblems) console.error(line);
            failures.push(...glyphProblems);
          } else {
            console.log(`${tag}-${name}.png 详情每行一字，行框在自己的行里，备注字号不小于预计获得`);
            console.log(`${tag}-${name}.png 备注都在可见范围内：宽 ${glyphs.notes?.scrollWidth}<=${glyphs.notes?.clientWidth}，高 ${glyphs.notes?.scrollHeight}<=${glyphs.notes?.clientHeight}`);
            console.log(`${tag}-${name}.png 水果格每行字都在格子里`);
            console.log(`${tag}-${name}.png 通过：库存写着其中预留，文字在页面上`);
          }
          continue;
        }
        const audited = await audit(opened.page, fruitNames);
        const problems = [...audited.problems, ...await sampleHotspots(opened.page)];
        if (problems.length === 0) console.log(`${tag}-${name}.png 通过：外框、不溢出、对比度、热区、未裁、不压控件、无内部名；${audited.checks.join('，')}`);
        else {
          for (const problem of problems) console.error(`${tag}-${name}.png：${problem}`);
          failures.push(...problems.map((problem) => `${tag}-${name}.png：${problem}`));
        }
      } finally {
        await opened.context.close();
      }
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
