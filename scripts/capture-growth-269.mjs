// #269：拍任务页上的阶段日任务。1280×720 和 1440×900。
// #279：同一窗口再查任务面板的字号、行高、文字溢出和按钮重叠。
// 截完对同一帧再查一次：预期文字还在，中心落在自己身上。
// 用法：node scripts/capture-growth-269.mjs <预览地址> <输出目录>
// 公开资源即可。私有资源那遍不在这里跑。

import { playDay, teach } from './growth-pursue-269.mjs';
import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [preview, outArg] = process.argv.slice(2);
if (!preview || !outArg) {
  console.error('用法: node scripts/capture-growth-269.mjs <预览地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];
const growthMeta = {};

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function startDay() {
  const text = process.env.START_DAY || '2026-11-14';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`START_DAY 须为 YYYY-MM-DD：${text}`);
  const [year, month, day] = text.split('-').map(Number);
  if (localDate(new Date(year, month - 1, day)) !== text) throw new Error(`START_DAY 无效：${text}`);
  return text;
}

function addDays(date, offset) {
  return localDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset));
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
    const today = startDay();
    const price = config.fruits.find((fruit) => fruit.id === 'apple').priceMinor;
    const apples = (coins) => (coins * config.currency.moneyScale) / price;

    const base = () => {
      const state = domain.createInitialState({ sessionId: 'growth-269', seed: [269, 9, 1, 4], config, createdOn: today });
      state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
      state.flags.firstUpgradeCompleted = true;
      state.flags.tutorialItemId = null;
      state.inventory.items = {};
      state.counters.item = 0;
      state.growth.introDismissed = true;
      state.growth.legacyLifetime = false;
      state.tasks.guide = false;
      state.tasks.dailies.legacyOpen = false;
      state.wallet.cash = state.ledgerOpeningCash = 0;
      state.ledger = [];
      for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
      return state;
    };
    const open = (state) => must(domain.apply(state, {
      type: 'Noop', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
    }, { config, today }), '分配').state;
    const fact = (eventId) => ({ eventId, seq: 1, businessMs: 0 });

    const r1 = base();
    r1.inventory.fruits.apple = apples(8);
    const r1Open = open(r1);

    const r2 = base();
    r2.growth.r1Spin = fact('spin');
    r2.growth.r1Sale = fact('sale');
    r2.growth.anchorSeq = 1;
    r2.growth.stageR1 = fact('R1');
    r2.inventory.fruits.apple = apples(12);
    r2.wallet.cash = r2.ledgerOpeningCash = 5_000;
    const candidate = config.customers.candidates[0];
    r2.customers.byId.cu_000001 = {
      id: 'cu_000001', candidateKey: candidate.key, name: candidate.name,
      preference: { fruitId: candidate.preferenceFruitId, discovered: false, discoveredByVisitId: null },
      joined: null, fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
    };
    r2.counters.customer = 1;
    const r2Open = open(r2);

    let ready = base();
    ready.inventory.fruits.apple = apples(2);
    ready = open(ready);
    ready = must(domain.apply(ready, {
      type: 'SellFruit', fruitId: 'apple', qty: apples(2),
      meta: { sessionId: ready.sessionId, seq: ready.lastCommandSeq + 1 },
    }, { config, today }), '卖果').state;

    let gap = base();
    gap.inventory.fruits.apple = apples(4);
    gap = open(gap);
    gap = must(domain.apply(gap, {
      type: 'SellFruit', fruitId: 'apple', qty: apples(1),
      meta: { sessionId: gap.sessionId, seq: gap.lastCommandSeq + 1 },
    }, { config, today }), '卖一半').state;
    gap.inventory.fruits.apple = 0;
    gap.growth.equippedFruit = {};
    gap.growth.excludedFruit = {};

    const empty = open(base());

    const legacy = base();
    legacy.growth.legacyLifetime = true;
    legacy.tasks.dailies.legacyOpen = false;
    legacy.tasks.lifetime.spins = 500;
    legacy.tasks.legacyDailyPending = [{ day: '2026-11-13', taskId: 'daily-spins-10', rewardCoins: 2 }];
    legacy.tasks.daily.day = today;

    const wanted = ['equipped_sale', 'repeat_sale', 'fulfil'];
    let r3 = null;
    let r3Labels = [];
    for (let n = 0; n < 40 && r3 === null; n += 1) {
      let state = domain.createInitialState({ sessionId: 'growth-269-r3', seed: [269, 9, n, 4], config, createdOn: today });
      state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
      state.flags.firstUpgradeCompleted = true;
      state.flags.tutorialItemId = null;
      state.inventory.items = {};
      state.machine.slots = Object.fromEntries(Object.keys(state.machine.slots).map((slot) => [slot, null]));
      state.counters.item = 0;
      state.growth.introDismissed = true;
      state.growth.legacyLifetime = false;
      state.growth.r1Spin = fact('spin');
      state.growth.r1Sale = fact('sale');
      state.growth.anchorSeq = 1;
      state.growth.stageR1 = fact('R1');
      state.growth.stageR2 = fact('R2');
      state.tasks.guide = false;
      state.tasks.dailies.legacyOpen = false;
      state.wallet.cash = state.ledgerOpeningCash = 20_000;
      state.ledger = [];
      state.inventory.fruits.apple = apples(16);
      state.growth.equippedFruit = { apple: apples(8) };
      state.counters.item = 1;
      const slot = config.components.slots[0];
      state.inventory.items.it_000001 = {
        id: 'it_000001', defId: 'ledger', kind: 'component', quality: config.items.find((item) => item.id === 'ledger').qualityId,
        location: 'installed', slot, source: { kind: 'box', boxId: 'bx_000000' },
        upgrade: { pathId: config.upgrades.dropPath.ledger, level: 1 },
      };
      state.machine.slots[slot] = 'it_000001';
      const person = config.customers.candidates[0];
      state.counters.customer = 1;
      state.counters.visit = 1;
      state.customers.byId.cu_000001 = {
        id: 'cu_000001', candidateKey: person.key, name: person.name,
        preference: { fruitId: 'apple', discovered: true, discoveredByVisitId: 'vs_000001' },
        joined: { visitId: 'vs_000001', seq: 0, method: 'gift' },
        fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null }, cooldownUntilMs: 0,
      };
      state.customers.visits.vs_000001 = {
        id: 'vs_000001', customerId: 'cu_000001', status: 'ended', remainingMs: null,
        interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true }, endReason: 'converted',
      };
      state.counters.order = 1;
      const template = config.orders.templates[0];
      state.orders.offered = ['or_000001'];
      state.orders.byId.or_000001 = {
        id: 'or_000001', templateId: template.id, status: 'offered', sourceKind: 'customer', customerId: 'cu_000001',
        demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
        reward: 100, penalty: 0, durationMs: template.durationMs, remainingMs: null, frozenAmount: 0,
      };
      state.community.members.cu_000001 = {
        id: 'cu_000001', kind: 'ordinary', originKind: 'fixture', campaignId: null, inviteIndex: null, name: person.name,
        inCommunity: true, paidPurchases: 1, lastOfferedAtBusinessMs: null, dissatisfaction: 0, firstDemandProtectionUsed: false,
        serviceNote: '', leftNote: '', campaignReadyAtBusinessMs: null, misses: [], coupons: [], rewards: [],
      };
      state.growth.paidOpportunities = { cu_000001: ['po_old'] };
      state.community.opportunitySerial = 1;
      state.community.opportunities.po_000001 = {
        id: 'po_000001', memberId: 'cu_000001', kind: 'ordinary', status: 'pending', orderId: null,
        visibleAtBusinessMs: 0, pendingExpiresAtBusinessMs: 43_200_000, acceptedAtBusinessMs: null, fulfillExpiresAtBusinessMs: null,
        legacy: false, serviceRecorded: false, blockedUntilBusinessMs: null,
        demands: [{ kind: 'fruit', fruitId: 'apple', qty: apples(2) }], priceMinor: 2 * config.currency.moneyScale,
        baseValueMinor: 2 * config.currency.moneyScale, couponId: null,
      };
      state.community.openIds = ['po_000001'];
      const opened = open(state);
      const hits = wanted.filter((id) => opened.tasks.dailies.cards.some((card) => card.template === id));
      if (hits.length >= 2) {
        r3 = opened;
        r3Labels = hits;
      }
    }
    if (r3 === null) throw new Error('40 个种子里没有同时出现配装售果、复购、完成订单中的两种');

    let claimed = base();
    claimed.inventory.fruits.apple = apples(2);
    claimed = open(claimed);
    const claimId = claimed.tasks.dailies.cards.find((card) => card.template === 'sell_any')?.id ?? claimed.tasks.dailies.cards[0]?.id;
    claimed = must(domain.apply(claimed, {
      type: 'SellFruit', fruitId: 'apple', qty: apples(2),
      meta: { sessionId: claimed.sessionId, seq: claimed.lastCommandSeq + 1 },
    }, { config, today }), '卖完').state;
    claimed = must(domain.apply(claimed, {
      type: 'ClaimTask', taskId: claimId,
      meta: { sessionId: claimed.sessionId, seq: claimed.lastCommandSeq + 1 },
    }, { config, today }), '领取').state;

    const [year, month, day] = today.split('-').map(Number);
    const yesterday = localDate(new Date(year, month - 1, day - 1));
    const carriedRow = {
      day: yesterday, id: `dy:${yesterday}:1`, template: 'sell_any', rewardCoins: 1, stage: 'R1',
    };
    const carriedEmpty = open(base());
    carriedEmpty.tasks.dailies.cards = [];
    carriedEmpty.tasks.dailies.day = today;
    carriedEmpty.tasks.dailies.stage = 'R1';
    carriedEmpty.tasks.dailies.seed = carriedEmpty.rng;
    carriedEmpty.tasks.daily.day = today;
    carriedEmpty.tasks.carriedDailies = [carriedRow];
    carriedEmpty.inventory.fruits.apple = 0;
    carriedEmpty.wallet.cash = carriedEmpty.ledgerOpeningCash = 0;
    carriedEmpty.ledger = [];

    const carriedWith = base();
    carriedWith.inventory.fruits.apple = apples(4);
    carriedWith.wallet.cash = carriedWith.ledgerOpeningCash = 0;
    carriedWith.ledger = [];
    carriedWith.tasks.daily.day = today;
    carriedWith.tasks.dailies.legacyOpen = false;
    carriedWith.tasks.dailies.day = today;
    carriedWith.tasks.dailies.stage = 'R1';
    carriedWith.tasks.dailies.seed = carriedWith.rng;
    carriedWith.tasks.dailies.cards = [{
      id: `dy:${today}:1`, template: 'sell_any', target: 2, rewardCoins: 1, baseline: 0,
      goal: 2 * config.currency.moneyScale,
    }];
    carriedWith.tasks.carriedDailies = [carriedRow];

    const shift = (iso, offset) => {
      const [year, month, day] = iso.split('-').map(Number);
      return localDate(new Date(year, month - 1, day + offset));
    };
    let pathToday = today;
    let path = domain.createInitialState({
      sessionId: 'growth-269-live', seed: [2690021, 1, 12, 4], config, createdOn: today,
    });
    const plan = { focus: 'goals', spins: 12, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 150, sell: 'some', claim: false };
    const kept = {};
    const keep = (key, state) => { if (!kept[key]) kept[key] = state; };
    const campaignReady = (state) => Object.values(state.community.members).some((member) => member.inCommunity && domain.publishBlockReason(state, config, member.id) === null);
    const upgradeReady = (state) => state.growth.stageR1 !== null && state.machine.level < 2 && state.growth.paidFruitBaseMinor >= 4_000 && state.wallet.cash - state.wallet.frozen >= 3_600 && state.machine.pendingSpin === null && state.boxes === null;
    const note = (state) => {
      if (domain.guideFactsComplete(state) && state.growth.stageR1 === null && !state.growth.introDismissed) keep('intro', state);
      if (state.growth.stageR1 && !state.growth.stageR2 && campaignReady(state)) keep('boardR2', state);
      if (upgradeReady(state)) keep('upgrade', state);
      if (state.growth.stageR2 && !state.growth.stageR3) keep('boardR3', state);
      if (state.growth.stageR3 && !state.growth.stageR4) keep('boardR4', state);
      if (state.growth.stageR4) keep('boardDone', state);
    };
    const act = (state, body) => {
      note(state);
      const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today: pathToday });
      if (!result.ok) return null;
      const checked = envelope.checkState(result.state, config, result.state.schemaVersion);
      if (!checked.ok) return null;
      note(result.state);
      return result.state;
    };
    path = teach(domain, path, config, pathToday, act);
    if (!kept.intro && domain.guideFactsComplete(path)) kept.intro = path;
    for (let index = 0; index < 21 && !kept.boardDone; index += 1) {
      pathToday = shift(today, index);
      path = playDay(domain, path, config, pathToday, plan, act);
    }
    for (const key of ['intro', 'boardR2', 'upgrade', 'boardR3', 'boardR4', 'boardDone']) {
      if (!kept[key]) throw new Error(`真实路径没有留下 ${key}`);
    }
    const intro = kept.intro;
    const dismissed = act(intro, { type: 'DismissGrowthIntro' });
    const boardR1 = dismissed ?? intro;
    const boardR2 = kept.boardR2;
    const boardR3 = kept.boardR3;
    const boardR4 = kept.boardR4;
    const boardDone = kept.boardDone;
    const visibleSample = (progress) => {
      const mark = '，还差 ';
      const at = String(progress).indexOf(mark);
      if (at < 0) return progress;
      const rest = progress.slice(at + 1);
      const stop = rest.indexOf('。');
      if (stop >= 0 && stop < rest.length - 1) return rest.slice(0, stop + 1);
      return rest;
    };
    const stagePhrase = (state, stageId) => {
      const stage = domain.growthBoard(state, config).find((row) => row.id === stageId);
      const line = stage.lines.find((row) => !row.done) ?? stage.lines[0];
      const sample = stage.achieved ? '已永久记下' : visibleSample(line?.progress || stage.status);
      return { title: stage.name, sample, phrases: [stage.name, sample] };
    };
    const achievedGrowth = (claimed) => {
      const state = base();
      state.growth.r1Spin = fact('spin');
      state.growth.r1Sale = fact('sale');
      state.growth.anchorSeq = 1;
      state.growth.stageR1 = fact('R1');
      state.growth.stageR2 = fact('R2');
      state.growth.stageR3 = fact('R3');
      state.growth.stageR4 = fact('R4');
      state.growth.tracked = 'R2';
      if (claimed) state.growth.claimedFamilies = ['retail-v1:R2', 'retail-v1:R3', 'retail-v1:R4'];
      return open(state);
    };
    const growthClaimable = achievedGrowth(false);
    const growthClaimed = achievedGrowth(true);
    const introView = domain.growthChrome(intro, config);
    growthMeta.intro = { title: '开张试卖', sample: introView.progress, phrases: ['开张试卖', introView.progress, '下一步：'], panel: '[data-testid=growth-summary]' };
    growthMeta.boardR1 = { ...stagePhrase(boardR1, 'R1'), panel: '[data-testid=task-list]' };
    growthMeta.boardR2 = { ...stagePhrase(boardR2, 'R2'), panel: '[data-testid=task-list]' };
    growthMeta.boardR3 = { ...stagePhrase(boardR3, 'R3'), panel: '[data-testid=task-list]' };
    growthMeta.boardR4 = { ...stagePhrase(boardR4, 'R4'), panel: '[data-testid=task-list]' };
    growthMeta.boardDone = { ...stagePhrase(boardDone, 'R4'), panel: '[data-testid=task-list]' };
    console.log('真实路径快照', Object.fromEntries(Object.entries(growthMeta).map(([key, meta]) => [key, meta.phrases.join(' / ')])));

    const saves = {
      r1: r1Open, r2: r2Open, ready, gap, empty, legacy, r3, claimed, carriedWith, carriedEmpty,
      intro, boardR1, boardR2, boardR3, boardR4, boardDone, upgrade: kept.upgrade,
      growthClaimable, growthClaimed,
    };
    const titles = { sell_any: '卖出水果', fulfil: '完成订单', revisit: '和街坊聊聊', repeat_sale: '熟客再来买', equipped_sale: '卖掉配装产出的果', clear_surplus: '整理闲置', independent_spin: '自己开机' };
    EXPECTED.r3 = r3Labels.map((id) => titles[id]);
    const packed = {};
    for (const [name, state] of Object.entries(saves)) {
      const violations = domain.checkInvariants(state, config);
      if (violations.length > 0) throw new Error(`${name}\n${violations.join('\n')}`);
      const decoded = envelope.decodeEnvelope(JSON.stringify(envelope.buildEnvelope(state, {
        seq: Math.max(1, state.seq), savedAt: 1, gameVersion: '0.0.0',
        writer: { writerId: `growth-269-${name}`, writerGeneration: 1 },
      })), { config });
      if (!decoded.ok) throw new Error(`${name} 存档无法读回：${decoded.failure} ${decoded.detail}`);
      packed[name] = pack(envelope, state, `growth-269-${name}`);
    }
    return packed;
  } finally {
    await server.close();
  }
}

const SHOTS = [
  ['r1', 'daily', '新档 R1 的日任务。目标是这个阶段的数量，奖励 1 币。'],
  ['r2', 'daily', 'R1 已经达成、R2 还没有，所以用 R2 的任务池。'],
  ['ready', 'daily', '一张卡已经做完，领取按钮可以按，还没发钱。'],
  ['gap', 'daily', '果后来卖掉了。进度还在，旁边写着可售水果不够。'],
  ['empty', 'daily', '今天没有做得到的卡，写着今天暂无合适任务。'],
  ['legacy', 'lifetime', '旧档的旧版任务，长期目标和日切后还能领的旧奖励。'],
  ['r3', 'daily', 'R3 日常页，配装售果、复购或完成订单里至少有两种。'],
  ['claimed', 'daily', '一张卡已经领完，状态是已领取，旁边没有跳转。'],
  ['carriedWith', 'daily', '今天有卡，下面另有一组之前完成还能领。'],
  ['carriedEmpty', 'daily', '今天没有卡，仍写今天暂无合适任务，下面另有一组之前完成还能领。'],
  ['growthClaimable', 'growth', '四个阶段都已永久达成，招揽街坊的奖励可领取。'],
  ['growthClaimed', 'growth', '四个阶段都已永久达成，奖励已经领取。'],
];

const EXPECTED = {
  r1: ['卖出水果', '0 / 2 币', '不做也不影响长期目标'],
  r2: ['0 / 4 币', '不做也不影响长期目标'],
  ready: ['可领取', '1 币'],
  gap: ['可卖的水果不够', '去库存'],
  empty: ['今天暂无合适任务', '长期目标'],
  legacy: ['旧版任务', '累计抽奖 500', '抽奖 10次'],
  claimed: ['已领取'],
  carriedWith: ['卖出水果', '之前完成、还能领'],
  carriedEmpty: ['今天暂无合适任务', '之前完成、还能领'],
  growthClaimable: ['招揽街坊', '领取', '12 币', '已永久记下'],
  growthClaimed: ['招揽街坊', '已领取', '已永久记下'],
};

function pinClock(context) {
  return context.addInitScript((iso) => {
    const [year, month, date] = iso.split('-').map(Number);
    const fixed = new Date(year, month - 1, date, 12, 0, 0).getTime();
    const Native = Date;
    function Clock(...args) {
      if (!new.target) return new Native(fixed).toString();
      if (args.length === 0) return new Native(fixed);
      return new Native(...args);
    }
    Clock.now = () => fixed;
    Clock.parse = Native.parse;
    Clock.UTC = Native.UTC;
    Clock.prototype = Native.prototype;
    Object.setPrototypeOf(Clock, Native);
    window.Date = Clock;
  }, startDay());
}

async function openTasks(browser, save, viewport, tab) {
  const context = await browser.newContext({ viewport });
  await pinClock(context);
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
  await page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
  await page.locator('[data-testid=quick-order-overlay]').click();
  await page.waitForSelector('[data-testid=task-list]', { timeout: 10000 });
  await page.locator(`#task-tab-${tab}`).click();
  await page.waitForSelector(`[data-testid=task-list]`, { timeout: 5000 });
  return { context, page };
}

function measureTaskPanel() {
  const problems = [];
  const panel = document.querySelector('.task-panel-body');
  if (!(panel instanceof HTMLElement)) {
    problems.push('没有任务面板');
    return problems;
  }
  const phone = document.querySelector('[data-testid=task-phone]');
  if (phone instanceof HTMLElement) {
    const rect = phone.getBoundingClientRect();
    if (rect.width < 1 || rect.left < -1 || rect.right > window.innerWidth + 1 || rect.top < -1 || rect.bottom > window.innerHeight + 1) {
      problems.push(`手机超出视口 (${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}×${Math.round(rect.height)})`);
    }
  }
  const shown = (el) => {
    for (let node = el; node instanceof Element; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (node instanceof HTMLDetailsElement && !node.open && !el.closest('summary')) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 1 && rect.height >= 1;
  };
  if (panel.scrollWidth > panel.clientWidth + 3) problems.push(`任务面板横向溢出 ${panel.scrollWidth}>${panel.clientWidth}`);
  for (const el of panel.querySelectorAll('.task-list, .task-row, .growth-stage, .growth-stage-head, .growth-lines li, .task-actions, .task-help, .task-aside')) {
    if (!(el instanceof HTMLElement) || !shown(el)) continue;
    if (el.scrollWidth > el.clientWidth + 3) {
      const label = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 18);
      problems.push(`容器横向溢出 ${el.className}：「${label}」 ${el.scrollWidth}>${el.clientWidth}`);
    }
  }
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  let textNode = walker.nextNode();
  while (textNode) {
    const raw = textNode.textContent || '';
    const compact = raw.replace(/\s+/g, '');
    const parent = textNode.parentElement;
    if (compact && parent instanceof HTMLElement && shown(parent)) {
      const style = getComputedStyle(parent);
      const size = Number.parseFloat(style.fontSize);
      const inTitle = parent.closest('h2, h3, .growth-line-name') !== null;
      const min = inTitle ? 17 : 16;
      const snippet = compact.slice(0, 12);
      if (!(size >= min - 0.1)) problems.push(`字号 ${size}px < ${min}：「${snippet}」`);
      const line = style.lineHeight === 'normal' ? size * 1.2 : Number.parseFloat(style.lineHeight);
      const ratio = size > 0 ? line / size : 0;
      if (!(ratio >= 1.39)) problems.push(`行高 ${ratio.toFixed(2)} < 1.4：「${snippet}」`);
      const range = document.createRange();
      range.selectNodeContents(textNode);
      const rect = range.getBoundingClientRect();
      const box = parent.getBoundingClientRect();
      if (rect.width > 1 && (rect.right > box.right + 2 || rect.left < box.left - 2)) {
        problems.push(`文字溢出：「${snippet}」`);
      }
    }
    textNode = walker.nextNode();
  }
  const buttons = [...panel.querySelectorAll('button')].filter((button) => button instanceof HTMLElement && shown(button));
  for (const button of buttons) {
    const rect = button.getBoundingClientRect();
    const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
    if (rect.height < 31.5) problems.push(`按钮「${label}」高度 ${rect.height.toFixed(1)} < 32`);
    const tops = [];
    const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    let node = texts.nextNode();
    while (node) {
      if ((node.textContent || '').trim() !== '') {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const piece of range.getClientRects()) if (piece.width > 0 && piece.height > 0) tops.push(piece.top);
      }
      node = texts.nextNode();
    }
    if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 2) problems.push(`按钮「${label}」折成两行`);
  }
  for (let i = 0; i < buttons.length; i += 1) {
    for (let j = i + 1; j < buttons.length; j += 1) {
      const a = buttons[i].getBoundingClientRect();
      const b = buttons[j].getBoundingClientRect();
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > 1 && height > 1) {
        const left = (buttons[i].textContent || '').replace(/\s+/g, ' ').trim();
        const right = (buttons[j].textContent || '').replace(/\s+/g, ' ').trim();
        problems.push(`按钮重叠「${left}」和「${right}」`);
      }
    }
  }
  const disabledCount = panel.querySelectorAll('button:disabled').length;
  if (disabledCount > 0) problems.push(`不能点的按钮有 ${disabledCount} 个`);
  if (window.innerWidth === 1280 && window.innerHeight === 720) {
    const list = panel.querySelector('.growth-board .task-list');
    if (list instanceof HTMLElement) {
      const stages = [...list.querySelectorAll(':scope > .growth-stage')];
      const lines = stages[0]?.querySelectorAll('.growth-lines > li').length ?? 0;
      const next = lines === 3 ? stages[1] : undefined;
      const head = next?.querySelector('.growth-stage-head');
      if (head instanceof HTMLElement) {
        const listBox = list.getBoundingClientRect();
        const rect = head.getBoundingClientRect();
        if (rect.height < 1 || rect.top < listBox.top - 1 || rect.bottom > listBox.bottom + 1) {
          problems.push('三个条件的进行中阶段把下一个阶段头部挤出第一屏');
        }
      }
    }
  }
  return problems;
}

async function audit(page, name) {
  const readable = await page.evaluate(measureTaskPanel);
  const result = await page.evaluate((expected) => {
    const problems = [];
    const root = document.querySelector('[data-testid=quick-orders-dialog]');
    if (!(root instanceof HTMLElement)) {
      problems.push('没有任务弹层');
      return { problems, text: '' };
    }
    const box = root.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) problems.push('任务弹层没有外框');
    if (box.x < -1 || box.y < -1 || box.right > window.innerWidth + 1 || box.bottom > window.innerHeight + 1) {
      problems.push(`任务弹层超出视口 (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)})`);
    }
    if (root.scrollWidth > root.clientWidth + 2) problems.push('任务弹层横向溢出');
    const text = root.innerText || '';
    for (const phrase of expected) if (!text.includes(phrase)) problems.push(`缺少「${phrase}」`);
    if (/\b(sell_any|fulfil|revisit|repeat_sale|equipped_sale|clear_surplus|independent_spin|dy:|legacy-daily:)\b/.test(text)) {
      problems.push('任务页露出了内部名字');
    }
    const list = document.querySelector('[data-testid=task-list]');
    if (list instanceof HTMLElement) {
      const cards = [...list.querySelectorAll('[data-testid=daily-card], [data-testid=carried-daily]')];
      if (cards.length > 0 && list.scrollHeight > list.clientHeight + 1) problems.push('日常列表需要滚动才看全');
      const listBox = list.getBoundingClientRect();
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (rect.top < listBox.top - 1 || rect.bottom > listBox.bottom + 1) problems.push('有一张卡不在日常列表的可视区域内');
        for (const button of card.querySelectorAll('button')) {
          const buttonBox = button.getBoundingClientRect();
          const label = (button.textContent || '').replace(/\s+/g, '');
          if (buttonBox.width < 1 || buttonBox.height < 1) problems.push(`按钮「${label}」没有尺寸`);
          if (buttonBox.top < listBox.top - 1 || buttonBox.bottom > listBox.bottom + 1 || buttonBox.left < listBox.left - 1 || buttonBox.right > listBox.right + 1) {
            problems.push(`按钮「${label}」不在日常列表的可视区域内`);
          }
        }
      }
      for (const card of list.querySelectorAll('[data-testid=daily-card].is-claimed, [data-testid=daily-card].is-ready, [data-testid=carried-daily]')) {
        const jump = [...card.querySelectorAll('button')].find((button) => (button.textContent || '').includes('去'));
        if (jump) problems.push('待领或已领的卡还显示跳转');
      }
      const sample = list.querySelector('h3') ?? list;
      const rect = sample.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(rect.height / 2, 12));
      if (!(hit instanceof Element) || (hit !== sample && !sample.contains(hit) && !list.contains(hit))) {
        problems.push('任务标题的中心没有落在任务列表上');
      }
    }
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
    for (const button of root.querySelectorAll('button')) {
      const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label || button.disabled) continue;
      const fg0 = parse(getComputedStyle(button).color);
      if (!fg0) continue;
      const bg = opaque(button);
      const fg = fg0[3] >= 0.99 ? fg0 : composite(fg0, bg);
      const value = ratio(fg, bg);
      if (value < 4.5) problems.push(`按钮「${label}」对比度 ${value.toFixed(2)} < 4.5`);
    }
    return { problems, text };
  }, EXPECTED[name]);
  result.problems.push(...readable);
  return result;
}

const saves = await buildSaves();
const playwright = await loadPlaywright();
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
    for (const [name, tab, note] of SHOTS) {
      const opened = await openTasks(browser, saves[name], viewport, tab);
      try {
        const first = await audit(opened.page, name);
        if (first.problems.length > 0) throw new Error(first.problems.join('；'));
        const file = join(outDir, `${tag}-${name}.png`);
        await opened.page.screenshot({ path: file, type: 'png' });
        const second = await audit(opened.page, name);
        if (second.problems.length > 0) throw new Error(`截图后复查：${second.problems.join('；')}`);
        notes.push(`${tag}-${name}.png：${note}`);
        console.log(`${tag}-${name}.png 通过：同一帧复查仍有预期文字，标题落在任务列表上`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${tag}-${name}.png：${message}`);
        failures.push(`${tag}-${name}.png：${message}`);
      } finally {
        await opened.context.close();
      }
    }
  }
  const GROWTH = [
    ['intro', 'scene', '教学刚完成回店，任务旁第一次展开开张试卖，可以收起。'],
    ['boardR1', 'growth', 'R1 进行中，当前目标的差额在成长页里。'],
    ['boardR2', 'growth', '真实路径走到招揽街坊进行中。'],
    ['boardR2', 'campaign', '点「去老客带新」之后落在群聊里已经展开的推广活动。'],
    ['boardR3', 'growth', '真实路径走到机台初成进行中。'],
    ['upgrade', 'machine', '真实路径里整机升级可以点的那一刻，落到机台上的升级按钮。'],
    ['boardR4', 'growth', '真实路径走到生意有起色的窗口。'],
    ['boardDone', 'growth', '真实路径永久完成，已记下的阶段收成一行。'],
  ];
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    for (const [name, mode, note] of GROWTH) {
      const meta = growthMeta[name] ?? growthMeta.boardR2;
      const phrases = mode === 'campaign' ? ['推广活动', '老客带新'] : mode === 'machine' ? ['升到二级'] : meta.phrases;
      const fileName = mode === 'scene' || mode === 'growth' ? `${tag}-growth-${name}` : `${tag}-growth-${mode}`;
      const context = await browser.newContext({ viewport });
      try {
        await pinClock(context);
        await context.addInitScript((seed) => {
          localStorage.setItem('fmo:v1:slotA', seed.slot);
          localStorage.setItem('fmo:v1:head', seed.head);
          localStorage.setItem('fmo:v1:ui', seed.ui);
          localStorage.setItem('fmo:v1:guide', seed.guide);
          localStorage.setItem('fmo:v1:settings', seed.settings);
        }, saves[name]);
        const page = await context.newPage();
        page.on('pageerror', (error) => console.error('PAGE', error));
        await page.goto(preview, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
        const coveredBySummary = () => page.evaluate(() => {
          const summary = document.querySelector('[data-testid=growth-summary]');
          if (!(summary instanceof HTMLElement)) return [];
          const candidates = [...document.querySelectorAll('button, a, [role=button]')].filter((el) => {
            if (!(el instanceof HTMLElement) || summary.contains(el) || el.disabled) return false;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const rect = el.getBoundingClientRect();
            return rect.width >= 8 && rect.height >= 8 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
          });
          summary.style.visibility = 'hidden';
          const samples = [];
          for (const el of candidates) {
            const rect = el.getBoundingClientRect();
            let point = null;
            for (let ix = 1; ix <= 4 && point === null; ix += 1) {
              for (let iy = 1; iy <= 4 && point === null; iy += 1) {
                const x = rect.left + (rect.width * ix) / 5;
                const y = rect.top + (rect.height * iy) / 5;
                if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
                const hit = document.elementFromPoint(x, y);
                if (hit instanceof Element && (hit === el || el.contains(hit))) point = [x, y];
              }
            }
            if (point !== null) {
              const label = (el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
              samples.push({ el, x: point[0], y: point[1], label, rect });
            }
          }
          summary.style.visibility = '';
          const cover = summary.getBoundingClientRect();
          const problems = [];
          for (const sample of samples) {
            const hit = document.elementFromPoint(sample.x, sample.y);
            if (hit instanceof Element && (hit === sample.el || sample.el.contains(hit))) continue;
            const overlapW = Math.max(0, Math.min(sample.rect.right, cover.right) - Math.max(sample.rect.left, cover.left));
            const overlapH = Math.max(0, Math.min(sample.rect.bottom, cover.bottom) - Math.max(sample.rect.top, cover.top));
            problems.push(`${sample.label} 被盖住约 ${Math.round(overlapW)}×${Math.round(overlapH)} 像素`);
          }
          return problems;
        });
        if (mode !== 'scene') {
          await page.locator('[data-testid=quick-order-overlay]').click();
          await page.locator('#task-tab-growth').click();
          await page.waitForSelector('[data-testid=growth-board]', { timeout: 5000 });
        } else {
          await page.waitForSelector('[data-testid=growth-intro-title]', { timeout: 5000 });
          const pages = [
            ['店铺', ''],
            ['机台', '[data-testid=quick-machine]'],
            ['手机', '[data-testid=quick-orders]'],
            ['库存', '[data-testid=quick-inventory]'],
            ['旧货铺', '[data-testid=quick-shop]'],
            ['搜箱', '[data-testid=quick-search]'],
            ['改装', '[data-testid=quick-workshop]'],
          ];
          for (const [label, selector] of pages) {
            if (selector) await page.locator(selector).click();
            await page.waitForSelector('[data-testid=growth-summary]', { timeout: 5000 });
            const covered = await coveredBySummary();
            if (covered.length > 0) throw new Error(`${label}热点被摘要盖住：${covered.join('；')}`);
            if (label === '店铺') {
              const fit = await page.evaluate(() => {
                const box = document.querySelector('[data-testid=growth-summary]');
                const title = box?.querySelector('[data-testid=growth-intro-title]');
                const button = box?.querySelector('[data-testid=growth-next]');
                if (!(box instanceof HTMLElement) || !(title instanceof HTMLElement) || !(button instanceof HTMLElement)) return ['气泡缺了标题或下一步'];
                const problems = [];
                if (box.scrollHeight > box.clientHeight + 1) problems.push(`气泡要内部滚动 ${box.scrollHeight}>${box.clientHeight}`);
                const view = box.getBoundingClientRect();
                for (const el of [title, button]) {
                  const rect = el.getBoundingClientRect();
                  if (rect.height < 1 || rect.top < view.top - 1 || rect.bottom > view.bottom + 1 || rect.left < view.left - 1 || rect.right > view.right + 1) {
                    problems.push(`${el.getAttribute('data-testid')} 不在气泡可视区域内`);
                  }
                }
                return problems;
              });
              if (fit.length > 0) throw new Error(fit.join('；'));
              const box = await page.evaluate(() => {
                const el = document.querySelector('[data-testid=growth-summary]');
                if (!(el instanceof HTMLElement)) return '';
                const rect = el.getBoundingClientRect();
                return `x${Math.round(rect.x)}–${Math.round(rect.right)} y${Math.round(rect.y)}–${Math.round(rect.bottom)} 高${Math.round(rect.height)} scroll ${el.scrollHeight}/${el.clientHeight}`;
              });
              console.log(`${tag} 店铺展开框 ${box}`);
              const hadArt = await page.evaluate(() => document.querySelector('.scene-illustrated') !== null);
              if (!hadArt) {
                await page.evaluate(() => document.querySelector('[data-testid=scene]')?.classList.add('scene-illustrated'));
                await page.evaluate(() => window.dispatchEvent(new Event('resize')));
                await page.waitForTimeout(50);
                const forced = await page.evaluate(() => {
                  const el = document.querySelector('[data-testid=growth-summary]');
                  const title = el?.querySelector('[data-testid=growth-intro-title]');
                  const button = el?.querySelector('[data-testid=growth-next]');
                  if (!(el instanceof HTMLElement) || !(title instanceof HTMLElement) || !(button instanceof HTMLElement)) return { problems: ['插画气泡缺了标题或下一步'] };
                  const problems = [];
                  if (el.scrollHeight > el.clientHeight + 1) problems.push(`插画气泡要内部滚动 ${el.scrollHeight}>${el.clientHeight}`);
                  const view = el.getBoundingClientRect();
                  for (const node of [title, button]) {
                    const rect = node.getBoundingClientRect();
                    if (rect.height < 1 || rect.top < view.top - 1 || rect.bottom > view.bottom + 1 || rect.left < view.left - 1 || rect.right > view.right + 1) problems.push('插画气泡内容不在框里');
                  }
                  const machine = document.querySelector('[data-testid=scene-machine]')?.getBoundingClientRect();
                  if (machine && machine.width > 1) {
                    const width = Math.max(0, Math.min(view.right, machine.right) - Math.max(view.left, machine.left));
                    const height = Math.max(0, Math.min(view.bottom, machine.bottom) - Math.max(view.top, machine.top));
                    if (width > 0.5 && height > 0.5) problems.push(`插画气泡压到水果机 ${Math.round(width)}×${Math.round(height)}`);
                  }
                  return {
                    problems,
                    box: `x${Math.round(view.x)}–${Math.round(view.right)} y${Math.round(view.y)}–${Math.round(view.bottom)} 高${Math.round(view.height)} scroll ${el.scrollHeight}/${el.clientHeight}`,
                  };
                });
                await page.evaluate(() => document.querySelector('[data-testid=scene]')?.classList.remove('scene-illustrated'));
                await page.evaluate(() => window.dispatchEvent(new Event('resize')));
                console.log(`${tag} 插画展开框 ${forced.box}`);
                if (forced.problems.length > 0) throw new Error(forced.problems.join('；'));
              }
            }
            const bodies = await page.evaluate((which) => {
              const summary = document.querySelector('[data-testid=growth-summary]');
              const chrome = document.querySelector('[data-testid=global-chrome-top]');
              if (!(summary instanceof HTMLElement) || !(chrome instanceof HTMLElement)) return ['没有摘要或顶栏'];
              const box = summary.getBoundingClientRect();
              const bar = chrome.getBoundingClientRect();
              const problems = [];
              if (box.top < bar.bottom - 1) {
                problems.push(`气泡没有挂在顶栏下方 (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)})`);
              }
              const selectors = which === '机台'
                ? ['[data-testid=mc-record]', '[data-testid=machine-growth]', '.mc-cabinet']
                : which === '手机'
                  ? ['[data-testid=phone-shell]']
                  : [];
              for (const selector of selectors) {
                const el = document.querySelector(selector);
                if (!(el instanceof HTMLElement)) continue;
                const rect = el.getBoundingClientRect();
                const width = Math.max(0, Math.min(box.right, rect.right) - Math.max(box.left, rect.left));
                const height = Math.max(0, Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top));
                if (width > 1 && height > 1) problems.push(`${selector} 被压住 ${Math.round(width)}×${Math.round(height)}`);
              }
              return problems;
            }, label);
            if (bodies.length > 0) throw new Error(`${label}：${bodies.join('；')}`);
            const placed = await page.evaluate(() => {
              const box = document.querySelector('[data-testid=growth-summary]')?.getBoundingClientRect();
              return box ? `x${Math.round(box.x)}–${Math.round(box.right)} y${Math.round(box.y)}–${Math.round(box.bottom)}` : '无';
            });
            console.log(`${tag} ${label}摘要 ${placed}`);
          }
          await page.locator('[data-testid=quick-scene]').click();
          await page.waitForSelector('[data-testid=growth-intro-title]', { timeout: 5000 });
        }
        if (mode === 'campaign') {
          await page.locator('[data-testid=growth-go-r2-referral]').click();
          await page.waitForSelector('[data-testid=campaign-entry][open]', { timeout: 5000 });
        }
        if (mode === 'machine') {
          await page.locator('[data-testid=growth-go-r3-machine]').click();
          await page.waitForSelector('[data-testid=upgrade-machine]', { timeout: 5000 });
        }
        const problems = await page.evaluate((expected) => {
          const text = document.body.innerText || '';
          return expected.filter((phrase) => !text.includes(phrase)).map((phrase) => `缺少「${phrase}」`);
        }, phrases);
        if (problems.length > 0) throw new Error(problems.join('；'));
        if (mode === 'growth') {
          const readable = await page.evaluate(measureTaskPanel);
          if (readable.length > 0) throw new Error(readable.join('；'));
        }
        if (mode === 'scene' || mode === 'growth') {
          const seen = await page.evaluate(({ title, sample, panel }) => {
            const root = document.querySelector(panel);
            if (!root) return { title: false, sample: false };
            const bounds = root.getBoundingClientRect();
            const limit = {
              top: Math.max(bounds.top, 0), left: Math.max(bounds.left, 0),
              right: Math.min(bounds.right, window.innerWidth), bottom: Math.min(bounds.bottom, window.innerHeight),
            };
            const inside = (node) => {
              const rect = node.getBoundingClientRect();
              return rect.height > 0 && rect.top >= limit.top - 1 && rect.bottom <= limit.bottom + 1 && rect.left >= limit.left - 1 && rect.right <= limit.right + 1;
            };
            const nodes = [...root.querySelectorAll('h3, p, li, span, button')];
            return {
              title: nodes.some((node) => node.textContent.includes(title) && inside(node)),
              sample: nodes.some((node) => node.textContent.includes(sample) && inside(node)),
            };
          }, { title: meta.title, sample: meta.sample, panel: meta.panel });
          if (!seen.title || !seen.sample) throw new Error(`「${meta.title}」或「${meta.sample}」不在面板可视区域内`);
        }
        const file = join(outDir, `${fileName}.png`);
        await page.screenshot({ path: file, type: 'png' });
        const again = await page.evaluate((expected) => {
          const text = document.body.innerText || '';
          return expected.filter((phrase) => !text.includes(phrase)).map((phrase) => `缺少「${phrase}」`);
        }, phrases);
        if (again.length > 0) throw new Error(`截图后复查：${again.join('；')}`);
        if (mode === 'growth') {
          const readable = await page.evaluate(measureTaskPanel);
          if (readable.length > 0) throw new Error(`截图后复查：${readable.join('；')}`);
        }
        notes.push(`${fileName}.png：${note}`);
        console.log(`${fileName}.png 通过`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${fileName}.png：${message}`);
        failures.push(`${fileName}.png：${message}`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(outDir, 'shots.txt'), `${notes.join('\n')}\n`);
console.log(notes.join('\n'));
if (failures.length > 0) {
  console.error(`截图检查未通过，共 ${failures.length} 项`);
  process.exit(1);
}
