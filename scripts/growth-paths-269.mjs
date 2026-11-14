// #269 自然路径试跑矩阵。新档、旧档各 8 种玩法，全部走真实命令。
// 不盖阶段、不补资源、不改计数。上限 21 个游戏日，记下 R4 就停。
//
// 策略怎么选：
// - 普通经营：来访能买就推荐购买，否则免费入群；只接水果不超过 8 个的单；每天开 3 局；卖出多出来的苹果；有钱就买最便宜的箱子并装插件；付费推荐人出现就发布老客带新；营业够了就升整机。
// - 优先整机：每天开 8 局并卖掉大部分苹果，不接单、不办活动，营业够了就升整机。
// - 优先插件：少开机，优先买箱子、装插件、材料够就升级插件。
// - 低资金：每次只投 1 币、开 1 局，卖掉能卖的果，不买箱子、不办活动、不升整机。
// - 连续不利出奖：连续押最小注开 6 局，开出什么就卖掉，不挑高倍，也不靠订单。
// - 先做活动：留着苹果，优先交社群小篮和发布老客带新。
// - 需求池满：来什么单就接，直到接满，先交货再卖剩下的。
// - 跨日及跨会话：和普通经营一样，另外在当天中午导出再读回，接着用读回的档玩。
//
// 用法：node scripts/growth-paths-269.mjs

import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = 21;
const SEED = 2690021;

const STRATEGIES = {
  ordinary: { spins: 3, insert: 300, accept: 'small', sell: 'keep4', boxes: true, campaign: true, upgrade: true, plugin: true, seconds: 90, midday: false },
  machine: { spins: 8, insert: 300, accept: 'none', sell: 'keep1', boxes: false, campaign: false, upgrade: true, plugin: false, seconds: 90, midday: false },
  plugin: { spins: 2, insert: 300, accept: 'small', sell: 'keep4', boxes: true, campaign: false, upgrade: false, plugin: true, seconds: 60, midday: false },
  lowcash: { spins: 1, insert: 100, accept: 'small', sell: 'keep0', boxes: false, campaign: false, upgrade: false, plugin: false, seconds: 60, midday: false },
  unlucky: { spins: 6, insert: 100, accept: 'none', sell: 'keep0', boxes: false, campaign: false, upgrade: false, plugin: false, seconds: 90, midday: false },
  campaign: { spins: 2, insert: 300, accept: 'baskets', sell: 'keep8', boxes: false, campaign: true, upgrade: false, plugin: false, seconds: 90, midday: false },
  pool: { spins: 2, insert: 300, accept: 'all', sell: 'after', boxes: false, campaign: true, upgrade: false, plugin: false, seconds: 60, midday: false },
  session: { spins: 3, insert: 300, accept: 'small', sell: 'keep4', boxes: true, campaign: true, upgrade: true, plugin: true, seconds: 90, midday: true },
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

function addDays(start, offset) {
  return localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset));
}

let envelope = null;
let rejections = 0;
const violations = [];

function apply(domain, state, config, body, today) {
  const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today });
  if (!result.ok) return null;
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

function teach(domain, state, config, today) {
  const view = () => domain.firstRepairView(state);
  const drive = view().parts.find((part) => part.role === 'drive')?.repair;
  if (drive) state = send(domain, state, config, drive, today);
  state = send(domain, state, config, { type: 'BuyFirstRepairBox' }, today);
  for (let guard = 0; guard < 90 && state.boxes !== null; guard += 1) state = send(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
  const power = view().parts.find((part) => part.role === 'power')?.repair;
  if (power) state = send(domain, state, config, power, today);
  state = send(domain, state, config, { type: 'InsertCoins', amountMinor: 100 }, today);
  state = send(domain, state, config, { type: 'SetBet', symbolId: 'apple', amount: 1 }, today);
  state = send(domain, state, config, { type: 'StartSpin' }, today);
  if (state.machine.pendingSpin) state = send(domain, state, config, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId }, today);
  const apples = state.inventory.fruits.apple ?? 0;
  if (apples > 0) state = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty: Math.min(20, apples) }, today);
  return state;
}

function playDay(domain, state, config, today, plan) {
  state = send(domain, state, config, { type: 'Noop' }, today);
  state = send(domain, state, config, { type: 'GrantDailyIncome', date: today }, today);
  state = send(domain, state, config, { type: 'StartCustomerFlow' }, today);
  for (let n = 0; n < 40 && state.customers.activeVisitId === null; n += 1) {
    state = send(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
  }
  const visitId = state.customers.activeVisitId;
  if (visitId) {
    state = send(domain, state, config, { type: 'DiscoverPreference', visitId }, today);
    const keep = applesFor(config, plan.sell === 'keep8' ? 8 : 4);
    if ((state.inventory.fruits.apple ?? 0) > keep) state = send(domain, state, config, { type: 'RecommendPurchase', visitId, fruitId: 'apple' }, today);
    if (state.customers.activeVisitId === visitId) state = send(domain, state, config, { type: 'Recommend', visitId }, today);
    if (state.customers.activeVisitId === visitId) {
      const fruitId = Object.keys(state.inventory.fruits).find((id) => (state.inventory.fruits[id] ?? 0) > 0);
      if (fruitId) state = send(domain, state, config, { type: 'GiftTaste', visitId, fruitId }, today);
    }
    if (state.customers.activeVisitId === visitId) state = send(domain, state, config, { type: 'DismissVisit', visitId }, today);
  }
  if (plan.midday) state = roundTrip(state, config, `${today} 中午`);
  for (const id of [...state.community.openIds]) {
    const row = state.community.opportunities[id];
    if (row?.status === 'pending' && row.orderId === null && row.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty)) {
      state = send(domain, state, config, { type: 'FulfillCommunityBasket', opportunityId: id }, today);
    }
  }
  if (plan.accept !== 'none') {
    for (const orderId of [...state.orders.offered]) {
      const order = state.orders.byId[orderId];
      if (!order) continue;
      if (plan.accept === 'small' && fruitDemand(order) > 8) continue;
      if (plan.accept === 'baskets' && order.sourceKind !== 'customer') continue;
      if (state.orders.active.length >= config.orders.activeCap) break;
      state = send(domain, state, config, { type: 'AcceptOrder', orderId }, today);
    }
  }
  for (const orderId of [...state.orders.active]) {
    const order = state.orders.byId[orderId];
    if (order && canDeliver(state, order)) state = send(domain, state, config, { type: 'DeliverOrder', orderId }, today);
  }
  for (let n = 0; n < plan.spins; n += 1) {
    state = send(domain, state, config, { type: 'InsertCoins', amountMinor: plan.insert }, today);
    state = send(domain, state, config, { type: 'SetBet', symbolId: 'apple', amount: 1 }, today);
    const started = apply(domain, state, config, { type: 'StartSpin' }, today);
    if (started === null || started.machine.pendingSpin === null) break;
    const finished = apply(domain, started, config, { type: 'CompleteSpin', spinId: started.machine.pendingSpin.spinId }, today);
    if (finished === null) break;
    state = finished;
  }
  if (plan.sell !== 'after') {
    const keep = applesFor(config, plan.sell === 'keep8' ? 8 : plan.sell === 'keep4' ? 4 : plan.sell === 'keep1' ? 1 : 0);
    const qty = Math.max(0, (state.inventory.fruits.apple ?? 0) - keep);
    if (qty > 0) state = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty }, today);
  }
  if (plan.boxes) {
    const loose = Object.values(state.inventory.items).some((item) => item.kind === 'component' && item.location === 'warehouse');
    const slot = Object.entries(state.machine.slots).find(([, id]) => id === null)?.[0];
    if (!loose && slot) {
      const box = [...config.boxes.types].sort((a, b) => a.priceMinor - b.priceMinor)[0];
      if (box && state.wallet.cash - state.wallet.frozen >= box.priceMinor) {
        const bought = apply(domain, state, config, { type: 'BuyBox', boxTypeId: box.id }, today);
        if (bought) {
          state = bought;
          for (let guard = 0; guard < 90 && state.boxes !== null; guard += 1) {
            const session = state.boxes;
            if (session && (session.status === 'done' || session.revealIndex >= session.entries.length)) {
              const collected = apply(domain, state, config, { type: 'CollectBox', boxId: session.boxId }, today);
              if (collected) state = collected;
              break;
            }
            const ticked = apply(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
            if (ticked === null) break;
            state = ticked;
          }
        }
      }
    }
  }
  if (plan.plugin) {
    const plugin = Object.values(state.inventory.items).find((item) => item.kind === 'component' && item.location === 'warehouse');
    const openSlot = Object.entries(state.machine.slots).find(([, id]) => id === null)?.[0];
    if (plugin && openSlot) state = send(domain, state, config, { type: 'InstallComponent', itemId: plugin.id, slotId: openSlot }, today);
    const installed = Object.values(state.inventory.items).find((item) => item.location === 'installed' && item.upgrade);
    if (installed) {
      const planUpgrade = domain.upgradePlan(state, config, installed.id);
      if (planUpgrade?.materialIds) state = send(domain, state, config, { type: 'UpgradeComponent', itemId: installed.id, materialIds: planUpgrade.materialIds }, today);
    }
  }
  if (plan.upgrade && state.machine.level < 2 && state.machine.pendingSpin === null) {
    state = send(domain, state, config, { type: 'UpgradeMachine', txnId: `up-${today}` }, today);
  }
  if (plan.campaign && state.community.campaign?.status !== 'active') {
    const referrer = Object.values(state.community.members).find((member) => member.inCommunity && member.paidPurchases >= 1);
    if (referrer) state = send(domain, state, config, { type: 'PublishCampaign', referrerId: referrer.id }, today);
  }
  for (let n = 0; n < plan.seconds; n += 1) state = send(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
  if (plan.sell === 'after') {
    const qty = state.inventory.fruits.apple ?? 0;
    if (qty > 0) state = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty }, today);
  }
  for (const stage of ['R2', 'R3', 'R4']) state = send(domain, state, config, { type: 'ClaimGrowthReward', stage }, today);
  const rewardIds = [
    ...state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.id),
    ...state.tasks.carriedDailies.map((row) => row.id),
    ...state.tasks.legacyDailyPending.map((row) => `legacy-daily:${row.day}:${row.taskId}`),
    ...domain.TASKS.filter((task) => domain.taskProgress(state, task) >= task.target && !domain.taskClaimed(state, task)).map((task) => task.id),
  ];
  for (const taskId of rewardIds) state = send(domain, state, config, { type: 'ClaimTask', taskId }, today);
  return state;
}

function incomeOf(ledger, tasks) {
  const bins = { 经营: 0, 阶段领奖: 0, 新日任务: 0, 旧lifetime: 0, 初心任务: 0, 维修补助: 0, 旧日任务: 0 };
  const taskOf = new Map(tasks.map((task) => [task.id, task.category]));
  for (const entry of ledger) {
    if (entry.delta <= 0) continue;
    if (entry.reason === 'daily_income') bins.维修补助 += entry.delta;
    else if (entry.reason === 'task_reward' && entry.refId.startsWith('growth:')) bins.阶段领奖 += entry.delta;
    else if (entry.reason === 'task_reward' && entry.refId.startsWith('task:daily:')) bins.新日任务 += entry.delta;
    else if (entry.reason === 'task_reward' && entry.refId.startsWith('task:legacy-daily:')) bins.旧日任务 += entry.delta;
    else if (entry.reason === 'task_reward' && entry.refId.startsWith('task:once:')) {
      const id = entry.refId.slice('task:once:'.length);
      const category = taskOf.get(id);
      if (category === 'beginner') bins.初心任务 += entry.delta;
      else bins.旧lifetime += entry.delta;
    } else bins.经营 += entry.delta;
  }
  return bins;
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
  if (kind === 'old') {
    state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    state.flags.firstUpgradeCompleted = true;
    state.flags.tutorialItemId = null;
    state.growth.legacyLifetime = true;
    state.tasks.dailies.legacyOpen = true;
    state.tasks.guide = true;
  }
  const plan = STRATEGIES[strategy];
  const seenStages = { R1: false, R2: false, R3: false, R4: false };
  const days = [];
  let used = 0;
  for (let index = 0; index < DAYS; index += 1) {
    const today = addDays(start, index);
    if (index === 0 && kind === 'new') state = teach(domain, state, config, today);
    const before = state.growth.stageR4;
    state = playDay(domain, state, config, today, plan);
    state = roundTrip(state, config, `${kind} ${strategy} ${today}`);
    for (const id of ['R1', 'R2', 'R3', 'R4']) {
      const mark = state.growth[`stage${id}`];
      if (seenStages[id] && mark === null) violations.push(`${kind} ${strategy} ${today} ${id} 已达成被撤销`);
      if (mark !== null) seenStages[id] = true;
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
    used += 1;
    if (before === null && state.growth.stageR4 !== null) break;
    if (state.growth.stageR4 !== null) break;
  }
  const rewardRefs = state.ledger.filter((entry) => entry.reason === 'task_reward' && entry.refId.startsWith('growth:')).map((entry) => entry.refId);
  if (new Set(rewardRefs).size !== rewardRefs.length) violations.push(`${kind} ${strategy} 阶段领奖重复`);
  const scale = config.currency.moneyScale;
  const bins = incomeOf(state.ledger, domain.TASKS);
  const coins = Object.fromEntries(Object.entries(bins).map(([key, value]) => [key, value / scale]));
  return {
    kind,
    strategy,
    name: NAMES[strategy],
    stage: state.growth.stageR4 ? 'R4' : domain.growthDailyStage(state),
    days: used,
    stuck: stuck(domain, state, config),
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
  const start = new Date();
  const reports = [];
  for (const kind of ['new', 'old']) {
    for (const strategy of Object.keys(STRATEGIES)) reports.push(runPath(domain, validated.config, kind, strategy, start));
  }
  console.log(JSON.stringify({ violations, rejections, reports }, null, 2));
  console.log('玩法 档 阶段 天数 卡住 经营 阶段领奖 新日任务 旧lifetime 初心 维修补助');
  for (const report of reports) {
    const income = report.income;
    console.log(`${report.name} ${report.kind} ${report.stage} ${report.days} ${report.stuck} ${income.经营} ${income.阶段领奖} ${income.新日任务} ${income.旧lifetime} ${income.初心任务} ${income.维修补助}`);
  }
  console.log(`被提交前校验拒绝的次数 ${rejections}`);
  if (violations.length > 0 || rejections > 0) process.exitCode = 1;
} finally {
  await server.close();
}
