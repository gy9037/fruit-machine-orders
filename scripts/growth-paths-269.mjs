// #269 自然路径试跑矩阵。新档、旧档各 8 种玩法，全部走真实命令。
// 不盖阶段、不补人、不补果、不改计数。上限 21 个游戏日，记下 R4 就停。
// 每日修理收入：src/domain/daily-income.ts 每个新日期发 20 币；创建日不发，漏掉的日子不补。
// 21 天因此是 0 + 20×20 = 400 币（docs/design/numbers-spec.md 次日加 20、漏日不补）。
// 经营只计新进的钱（卖果、订单、卖件等正数账）。machine_withdraw 是投进机台后又退回的本钱，单列「退回本钱」，不进经营。
//
// 每种玩法都追成长页上还差的条件：送尝入群、接预约、按缺的果押注开机、交货、发老客带新、升级、装插件。
// 差别只在偏好和约束：
// - 普通经营：来访先送尝入群，预约和社群小篮缺什么果就押什么，凑齐再接再交，付费推荐人出现就发活动，同时升整机、装插件。
// - 优先整机：同样追社群目标；整机还没升时先留 36 币，有余钱再买工坊箱升插件。
// - 优先插件：同样追社群目标；R2 之后先买工坊箱、材料够就升插件并试用，整机升级靠后。
// - 低资金：开局钱包改成 20 币，每次少投币，仍然按缺口押注、交货、升级。
// - 连续不利出奖：每次只押 1 注、少投币，开出什么都用来补缺口，不挑高倍。
// - 先做活动：优先发老客带新并交活动小篮，公开单靠后。
// - 需求池满：公开单和预约凑齐果就接到上限，再按缺的果开机、在时限内交货。
// - 跨日及跨会话：和普通经营一样，当天中午导出再读回后继续。
//
// 起始日默认 2026-11-14，不跟运行当天走。日任务按日键派生，换起始日每一步都会变。
// START_DAY=YYYY-MM-DD 只跑这一天。
// START_DAYS=2026-11-14..2026-11-20 从起始日到结束日，每种玩法各跑一遍（含两端）。
//
// 用法：node scripts/growth-paths-269.mjs

import { createServer } from 'vite';
import { playDay, teach } from './growth-pursue-269.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = 21;
const SEED = 2690021;

const STRATEGIES = {
  ordinary: { focus: 'goals', spins: 12, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 150, sell: 'some', midday: false, lowStart: false },
  machine: { focus: 'machine', spins: 16, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 120, sell: 'some', midday: false, lowStart: false },
  plugin: { focus: 'plugin', spins: 10, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 120, sell: 'some', midday: false, lowStart: false },
  lowcash: { focus: 'goals', spins: 10, insert: 200, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 120, sell: 'some', midday: false, lowStart: true },
  unlucky: { focus: 'goals', spins: 8, insert: 200, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 120, sell: 'some', midday: false, lowStart: false },
  campaign: { focus: 'campaign', spins: 12, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 180, sell: 'campaign', midday: false, lowStart: false },
  pool: { focus: 'pool', spins: 16, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 60, sell: 'some', midday: false, lowStart: false },
  session: { focus: 'goals', spins: 12, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 150, sell: 'some', midday: true, lowStart: false },
};

const NAMES = {
  ordinary: '普通经营',
  machine: '优先整机',
  plugin: '优先插件',
  lowcash: '低资金',
  unlucky: '连续不利出奖',
  campaign: '先做活动',
  pool: '需求池满',
  session: '跨日及跨会话',
};

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseDay(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw new Error(`起始日须为 YYYY-MM-DD：${text}`);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (localDate(date) !== text) throw new Error(`起始日无效：${text}`);
  return date;
}

function startDays() {
  const span = process.env.START_DAYS;
  if (span) {
    const range = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(span);
    if (!range) return span.split(',').map((item) => parseDay(item.trim()));
    const days = [];
    let cursor = parseDay(range[1]);
    for (let guard = 0; guard < 40 && localDate(cursor) <= range[2]; guard += 1) {
      days.push(new Date(cursor));
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    }
    if (days.length === 0 || localDate(days[days.length - 1]) !== range[2]) throw new Error(`起始日范围无效：${span}`);
    return days;
  }
  return [parseDay(process.env.START_DAY || '2026-11-14')];
}

function addDays(start, offset) {
  return localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset));
}

let envelope = null;
let rejections = 0;
const violations = [];

function apply(domain, state, config, body, today) {
  const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today });
  if (!result.ok) {
    if (process.env.DEBUG === 'fail') console.error('fail', body.type, result.reason, result.detail ?? '');
    return null;
  }
  const checked = envelope.checkState(result.state, config, result.state.schemaVersion);
  if (!checked.ok) {
    rejections += 1;
    violations.push(`提交前校验拒绝 ${body.type}：${checked.detail}`);
    return null;
  }
  for (const [id, qty] of Object.entries(result.state.inventory.fruits)) {
    if (qty < 0) violations.push(`库存变负 ${id} ${qty}`);
  }
  if (result.state.wallet.cash < 0) violations.push(`现金变负 ${result.state.wallet.cash}`);
  return result.state;
}

function send(domain, state, config, body, today) {
  return apply(domain, state, config, body, today) ?? state;
}

function applesFor(config, coins) {
  const price = config.fruits.find((fruit) => fruit.id === 'apple').priceMinor;
  return (coins * config.currency.moneyScale) / price;
}

function fruitDemand(order) {
  return order.demands.filter((demand) => demand.kind === 'fruit').reduce((sum, demand) => sum + demand.qty, 0);
}

function canDeliver(state, order) {
  return order.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty);
}

function roundTrip(state, config, label) {
  const text = JSON.stringify(envelope.buildEnvelope(state, {
    seq: Math.max(1, state.seq), savedAt: 1, gameVersion: '0.0.0',
    writer: { writerId: 'paths269', writerGeneration: 1 },
  }));
  const decoded = envelope.decodeEnvelope(text, { config });
  if (!decoded.ok) {
    violations.push(`${label} 读档失败：${decoded.failure} ${decoded.detail ?? ''}`);
    return state;
  }
  return decoded.state;
}

function stuck(domain, state, config) {
  const growth = state.growth;
  const live = growth.live ?? domain.evaluateGrowthWindow(growth, domain.availableFundsMinor(state, config));
  const money = (minor) => (minor / config.currency.moneyScale).toFixed(0);
  if (growth.stageR4) return 'R4 永久完成';
  if (growth.stageR1 === null) {
    const done = [growth.r1Spin, growth.r1Sale, growth.r1Visit, growth.r1Goal].filter(Boolean).length;
    return `卡在 R1：不同行动 ${done}/2`;
  }
  if (growth.stageR2 === null) {
    const buyers = Object.keys(growth.paidOpportunities).length;
    const repeats = Object.values(growth.paidOpportunities).filter((ids) => ids.length >= 2).length;
    const short = state.orders.active.flatMap((id) => state.orders.byId[id]?.demands ?? []).filter((demand) => demand.kind === 'fruit' && (state.inventory.fruits[demand.fruitId] ?? 0) < demand.qty).map((demand) => `${demand.fruitId} ${state.inventory.fruits[demand.fruitId] ?? 0}/${demand.qty}`).join('、');
    const tail = `付费买家 ${buyers}/5，复购 ${repeats}/2${short ? `，未交订单 ${short}` : ''}`;
    if (growth.campaignBuyerIds.length < 2) return `卡在 R2 老客带新 ${growth.campaignBuyerIds.length}/2；${tail}`;
    if (buyers < 5) return `卡在 R2 付费买家 ${buyers}/5；复购 ${repeats}/2${short ? `，未交订单 ${short}` : ''}`;
    if (repeats < 2) return `卡在 R2 复购买家 ${repeats}/2；付费买家 ${buyers}/5${short ? `，未交订单 ${short}` : ''}`;
  }
  if (growth.stageR3 === null) {
    if (growth.machineLevelPeak < 2) return `卡在 R3 整机 ${growth.machineLevelPeak}/2，营业水果 ${money(growth.paidFruitBaseMinor)}/40 币`;
    if (growth.componentLevelPeak < 2) return `卡在 R3 插件 ${growth.componentLevelPeak}/2`;
    if (growth.loadoutSpinIds.length < 1) return `卡在 R3 配装试用 ${growth.loadoutSpinIds.length}/1`;
  }
  if (!live.full) return `卡在 R4 窗口 ${Math.floor(growth.businessMs / 60000)}/20 分钟`;
  return `卡在 R4 产出 ${money(live.producedMinor)}/120、售出 ${money(live.soldMinor)}/100、销路 ${live.flowBp === null ? '无' : Math.floor(live.flowBp / 100)}/60、本钱 ${money(live.fundsMinor)}/120`;
}

function runPath(domain, config, kind, strategy, start) {
  let state = domain.createInitialState({
    sessionId: `p269-${kind}-${strategy}`,
    seed: [SEED, kind === 'new' ? 1 : 2, STRATEGIES[strategy].spins, 4],
    config,
    createdOn: localDate(start),
  });
  const plan = STRATEGIES[strategy];
  if (plan.lowStart) {
    state.wallet = { ...state.wallet, cash: 2_000 };
    state.ledgerOpeningCash = 2_000;
    state.ledger = [];
  }
  if (kind === 'old') {
    state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    state.flags.firstUpgradeCompleted = true;
    state.flags.tutorialItemId = null;
    state.growth.legacyLifetime = true;
    state.tasks.dailies.legacyOpen = true;
    state.tasks.guide = true;
  }
  const seenStages = { R1: false, R2: false, R3: false, R4: false };
  const reached = { R1: null, R2: null, R3: null, R4: null };
  const days = [];
  const bins = { 经营: 0, 阶段领奖: 0, 新日任务: 0, 旧lifetime: 0, 初心任务: 0, 每日修理收入: 0, 退回本钱: 0, 旧日任务: 0 };
  let seenSeq = 0;
  let used = 0;
  const limit = Number(process.env.MAX_DAYS || DAYS);
  for (let index = 0; index < limit; index += 1) {
    const today = addDays(start, index);
    const act = (current, body) => apply(domain, current, config, body, today);
    if (index === 0 && kind === 'new') state = teach(domain, state, config, today, act);
    if (plan.midday) {
      state = playDay(domain, state, config, today, { ...plan, visits: 2, spins: 6, seconds: 20 }, act);
      state = roundTrip(state, config, `${kind} ${strategy} ${today} 中午`);
    }
    const before = state.growth.stageR4;
    state = playDay(domain, state, config, today, plan, act);
    if (process.env.TRACE) {
      const live = domain.evaluateGrowthWindow(state.growth, domain.availableFundsMinor(state, config));
      const scale = config.currency.moneyScale;
      console.error(localDate(start), today, 'day', index + 1, 'machine', state.machine.level, 'part', state.growth.componentLevelPeak, 'trial', state.growth.loadoutSpinIds.length, 'funds', (live.fundsMinor / scale).toFixed(0), 'cash', (state.wallet.cash / scale).toFixed(0), 'stage', state.growth.stageR4 ? 'R4' : state.growth.stageR3 ? 'R3' : state.growth.stageR2 ? 'R2' : 'R1');
    }
    if (process.env.DEBUG) {
      const members = Object.values(state.community.members);
      const brief = (id) => {
        const order = state.orders.byId[id];
        if (!order) return id;
        const fruit = order.demands.filter((demand) => demand.kind === 'fruit').map((demand) => `${demand.fruitId}${demand.qty}`).join('+');
        return `${order.customerId ?? 'public'}:${fruit}`;
      };
      console.error(today, 'buyers', Object.keys(state.growth.paidOpportunities).length, 'unpaid', members.filter((member) => member.paidPurchases < 1).length, 'active', state.orders.active.map(brief).join('|') || '-', 'offered', state.orders.offered.map(brief).join('|') || '-');
    }
    state = roundTrip(state, config, `${kind} ${strategy} ${today}`);
    for (const id of ['R1', 'R2', 'R3', 'R4']) {
      const mark = state.growth[`stage${id}`];
      if (seenStages[id] && mark === null) violations.push(`${kind} ${strategy} ${today} ${id} 已达成被撤销`);
      if (mark !== null) {
        if (!seenStages[id]) reached[id] = index + 1;
        seenStages[id] = true;
      }
    }
    const stage = domain.growthDailyStage(state);
    const cap = stage === 'R1' ? 3 : stage === 'R2' ? 6 : 9;
    const issued = state.tasks.dailies.cards.reduce((sum, card) => sum + card.rewardCoins, 0);
    if (!state.tasks.dailies.legacyOpen && issued > cap) violations.push(`${kind} ${strategy} ${today} 日任务奖励 ${issued} 超过 ${cap}`);
    const completed = state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).length;
    days.push({
      day: today,
      stage: state.growth.stageR4 ? 'R4' : state.growth.stageR3 && state.growth.stageR2 && state.growth.stageR1 ? 'R3' : domain.growthDailyStage(state),
      cards: state.tasks.dailies.cards.length,
      completed,
    });
    for (const entry of state.ledger) {
      if (entry.seq <= seenSeq || entry.delta <= 0) continue;
      if (entry.reason === 'machine_withdraw') bins.退回本钱 += entry.delta;
      else if (entry.reason === 'daily_income') bins.每日修理收入 += entry.delta;
      else if (entry.reason === 'task_reward' && entry.refId.startsWith('growth:')) bins.阶段领奖 += entry.delta;
      else if (entry.reason === 'task_reward' && entry.refId.startsWith('task:daily:')) bins.新日任务 += entry.delta;
      else if (entry.reason === 'task_reward' && entry.refId.startsWith('task:legacy-daily:')) bins.旧日任务 += entry.delta;
      else if (entry.reason === 'task_reward' && entry.refId.startsWith('task:once:')) {
        const id = entry.refId.slice('task:once:'.length);
        const category = domain.TASKS.find((task) => task.id === id)?.category;
        if (category === 'beginner') bins.初心任务 += entry.delta;
        else bins.旧lifetime += entry.delta;
      } else bins.经营 += entry.delta;
      if (entry.seq > seenSeq) seenSeq = entry.seq;
    }
    used += 1;
    if (before === null && state.growth.stageR4 !== null) break;
    if (state.growth.stageR4 !== null) break;
  }
  const rewardRefs = state.ledger.filter((entry) => entry.reason === 'task_reward' && entry.refId.startsWith('growth:')).map((entry) => entry.refId);
  if (new Set(rewardRefs).size !== rewardRefs.length) violations.push(`${kind} ${strategy} 阶段领奖重复`);
  const scale = config.currency.moneyScale;
  const coins = Object.fromEntries(Object.entries(bins).map(([key, value]) => [key, value / scale]));
  return {
    start: localDate(start),
    kind,
    strategy,
    name: NAMES[strategy],
    stage: state.growth.stageR4 ? 'R4' : domain.growthDailyStage(state),
    days: used,
    reached,
    businessMin: Math.floor(state.growth.businessMs / 60000),
    stuck: state.growth.stageR4 ? 'R4 永久完成' : stuck(domain, state, config),
    income: coins,
    dailyCards: days.reduce((sum, day) => sum + day.cards, 0),
    dailyDone: days.reduce((sum, day) => sum + day.completed, 0),
  };
}

const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const domain = await server.ssrLoadModule('/src/domain/index.ts');
  envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
  const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
  const validated = domain.validateConfig(raw);
  if (!validated.ok) throw new Error(validated.errors.join('\n'));
  const starts = startDays();
  const reports = [];
  const only = process.env.ONLY;
  const jobs = [];
  for (const kind of ['new', 'old']) {
    for (const strategy of Object.keys(STRATEGIES)) {
      if (only && !only.split(',').includes(`${kind}:${strategy}`) && !only.split(',').includes(strategy)) continue;
      jobs.push([kind, strategy]);
    }
  }
  for (const start of starts) {
    for (const [kind, strategy] of jobs) reports.push(runPath(domain, validated.config, kind, strategy, start));
  }
  console.log(JSON.stringify({ violations, rejections, starts: starts.map(localDate), reports }, null, 2));
  console.log('玩法 档 阶段 天数 R1 R2 R3 R4 有效经营分 卡住 经营 退回本钱 阶段领奖 新日任务 旧lifetime 初心 每日修理收入');
  for (const report of reports) {
    const income = report.income;
    const at = report.reached;
    console.log(`${starts.length > 1 ? report.start + ' ' : ''}${report.name} ${report.kind} ${report.stage} ${report.days} ${at.R1 ?? '-'} ${at.R2 ?? '-'} ${at.R3 ?? '-'} ${at.R4 ?? '-'} ${report.businessMin} ${report.stuck} ${income.经营} ${income.退回本钱} ${income.阶段领奖} ${income.新日任务} ${income.旧lifetime} ${income.初心任务} ${income.每日修理收入}`);
  }
  if (starts.length > 1) {
    console.log('起始日汇总：玩法 档 到R4次数 最少天 中位天 最多天');
    const groups = new Map();
    for (const report of reports) {
      const key = `${report.name} ${report.kind}`;
      const group = groups.get(key) ?? [];
      group.push(report);
      groups.set(key, group);
    }
    const mid = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      const index = (sorted.length - 1) / 2;
      return (sorted[Math.floor(index)] + sorted[Math.ceil(index)]) / 2;
    };
    for (const [key, group] of groups) {
      const done = group.filter((report) => report.reached.R4 !== null).map((report) => report.reached.R4);
      const span = done.length === 0 ? '- - -' : `${Math.min(...done)} ${mid(done)} ${Math.max(...done)}`;
      console.log(`${key} ${done.length}/${group.length} ${span}`);
    }
    console.log('没到 R4：');
    for (const report of reports) {
      if (report.reached.R4 !== null) continue;
      console.log(`${report.start} ${report.name} ${report.kind} R3第${report.reached.R3 ?? '-'}天 ${report.stuck}`);
    }
  }
  console.log(`被提交前校验拒绝的次数 ${rejections}`);
  if (violations.length > 0 || rejections > 0) process.exitCode = 1;
} finally {
  await server.close();
}
