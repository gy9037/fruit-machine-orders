// #269 长跑：固定种子，新档和旧档各 14 个游戏日。
// 用法：node scripts/dailies-269.mjs
//
// 起始档怎么来的：
// 不走真实阶段门槛。每个游戏日分配前，按日表把成长事实写进存档：
//   第 1–3 日不盖章，阶段列是 R1；
//   第 4–7 日写入 stageR1（以及开张试卖要的开机、售果事实），阶段列是 R2；
//   第 8–11 日再写入 stageR2，阶段列是 R3；
//   第 12–14 日再写入 stageR3，阶段列是 R4。
// 不调用领阶段奖励。当天若真的达成了更后面的阶段，次日分配前会按这张表改回来，
// 避免第一天的开机和售果把后面的日子提前送进下一阶段。这样新旧档都能见到 R1 到 R4。
//
// 每天分配前还直接补上当天命令要用的前置，不靠随机到货：
// 现金（低资金日除外）、苹果、一张可接的街坊订单、一位已入群街坊、
// 一笔已有买家的待付小篮、仓库里的闲置材料、已安装的合法插件，
// R3 起再放一笔配装产出余额。
// 当天动作本身都走命令：接单、交单、来访后交流、熟客小篮、装好插件后开机、低价卖掉闲置、卖水果。
// 第 4 日是空闲日，分配后不发这些命令。第 8 日是低资金日，分配前把现金和机台点数清零。
//
// 违规必须为空：同一天重抽、重复发奖、分配前的事件被算进新卡、
// 卡在分配那一刻按实际命令判断做不到、按分配日算的单日奖励超过阶段上限。

import { createServer } from 'vite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEED = 2690014;
const DAYS = 14;
const TEMPLATES = ['sell_any', 'fulfil', 'revisit', 'repeat_sale', 'equipped_sale', 'clear_surplus', 'independent_spin'];
const STAGES = ['R1', 'R2', 'R3', 'R4'];

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(start, offset) {
  const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
  return localDate(date);
}

function must(result, label) {
  if (result?.ok) return result;
  throw new Error(`${label} 失败：${result?.reason ?? result?.failure ?? 'unknown'} ${result?.detail ?? ''}`);
}

function apply(domain, state, config, body, today) {
  return domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today });
}

function send(domain, state, config, body, today) {
  const result = apply(domain, state, config, body, today);
  return result.ok ? result.state : null;
}

function capFor(stage) {
  return stage === 'R1' ? 3 : stage === 'R2' ? 6 : 9;
}

function stageFor(index) {
  if (index >= 11) return 'R4';
  if (index >= 7) return 'R3';
  if (index >= 3) return 'R2';
  return 'R1';
}

function fact(eventId) {
  return { eventId, seq: 1, businessMs: 0 };
}

function applesFor(config, coins) {
  const price = config.fruits.find((fruit) => fruit.id === 'apple').priceMinor;
  return (coins * config.currency.moneyScale) / price;
}

function assertClean(domain, state, config, label) {
  const broken = domain.checkInvariants(state, config);
  if (broken.length > 0) throw new Error(`${label} 不变量：\n${broken.join('\n')}`);
}

function addItem(state, config, defId, slot) {
  state.counters.item += 1;
  const id = `it_${String(state.counters.item).padStart(6, '0')}`;
  const def = config.items.find((item) => item.id === defId);
  state.inventory.items[id] = {
    id,
    defId,
    kind: def.kind,
    quality: def.qualityId,
    location: slot ? 'installed' : 'warehouse',
    slot: slot ?? null,
    source: { kind: 'box', boxId: 'bx_000000' },
    upgrade: def.kind === 'component' ? { pathId: config.upgrades.dropPath[defId], level: 1 } : null,
  };
  if (slot) state.machine.slots[slot] = id;
  return id;
}

function prepare(domain, config, kind) {
  const state = domain.createInitialState({
    sessionId: `d269-${kind}`,
    seed: [SEED, kind === 'new' ? 1 : 2, 3, 4],
    config,
    createdOn: localDate(new Date()),
  });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.inventory.items = {};
  state.machine.slots = Object.fromEntries(Object.keys(state.machine.slots).map((slot) => [slot, null]));
  state.counters.item = 0;
  state.growth.introDismissed = true;
  state.growth.legacyLifetime = kind === 'old';
  state.tasks.dailies.legacyOpen = kind === 'old';
  state.tasks.guide = true;
  state.wallet.cash = state.ledgerOpeningCash = 20_000;
  state.ledger = [];
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 0;
  const candidate = config.customers.candidates[0];
  state.counters.customer = 1;
  state.counters.visit = 1;
  state.customers.byId.cu_000001 = {
    id: 'cu_000001',
    candidateKey: candidate.key,
    name: candidate.name,
    preference: { fruitId: 'apple', discovered: true, discoveredByVisitId: 'vs_000001' },
    joined: { visitId: 'vs_000001', seq: 0, method: 'gift' },
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
  state.customers.visits.vs_000001 = {
    id: 'vs_000001',
    customerId: 'cu_000001',
    status: 'ended',
    remainingMs: null,
    interaction: { kind: 'gift', fruitId: 'apple', qty: 1, converted: true },
    endReason: 'converted',
  };
  state.community.members.cu_000001 = {
    id: 'cu_000001',
    kind: 'ordinary',
    originKind: 'fixture',
    campaignId: null,
    inviteIndex: null,
    name: candidate.name,
    inCommunity: true,
    paidPurchases: 1,
    lastOfferedAtBusinessMs: null,
    dissatisfaction: 0,
    firstDemandProtectionUsed: false,
    serviceNote: '',
    leftNote: '',
    campaignReadyAtBusinessMs: null,
    misses: [],
    coupons: [],
    rewards: [],
  };
  state.growth.paidOpportunities = { cu_000001: ['po_old'] };
  addItem(state, config, 'ledger', config.components.slots[0]);
  return state;
}

function stampStage(state, stage) {
  const before = { R1: [], R2: ['R1'], R3: ['R1', 'R2'], R4: ['R1', 'R2', 'R3'] }[stage] ?? [];
  if (before.includes('R1')) {
    state.growth.r1Spin = state.growth.r1Spin ?? fact('spin');
    state.growth.r1Sale = state.growth.r1Sale ?? fact('sale');
    state.growth.anchorSeq = state.growth.anchorSeq ?? 1;
  }
  state.growth.stageR1 = before.includes('R1') ? (state.growth.stageR1 ?? fact('R1')) : null;
  state.growth.stageR2 = before.includes('R2') ? (state.growth.stageR2 ?? fact('R2')) : null;
  state.growth.stageR3 = before.includes('R3') ? (state.growth.stageR3 ?? fact('R3')) : null;
  state.growth.stageR4 = null;
}

function replenish(domain, state, config, stage, lowCash) {
  stampStage(state, stage);
  const cash = lowCash ? state.wallet.frozen : 20_000;
  state.wallet.cash = cash;
  state.ledgerOpeningCash = cash;
  state.ledger = [];
  if (state.machine.credit !== null && lowCash) state.machine.credit = { value: { num: 0, den: 1 } };
  const held = applesFor(config, stage === 'R3' || stage === 'R4' ? 24 : 16);
  state.inventory.fruits.apple = Math.max(state.inventory.fruits.apple ?? 0, held);
  state.growth.excludedFruit = {};
  if (stage === 'R3' || stage === 'R4') {
    state.growth.equippedFruit = { apple: applesFor(config, 8) };
    state.inventory.fruits.apple = Math.max(state.inventory.fruits.apple ?? 0, state.growth.equippedFruit.apple + applesFor(config, 8));
  }
  const material = config.items.find((item) => item.kind === 'material');
  while (Object.values(state.inventory.items).filter((item) => item.location === 'warehouse').length < 4 && material) {
    addItem(state, config, material.id);
  }
  const liveOrders = state.orders.offered.filter((id) => state.orders.byId[id]?.status === 'offered');
  if (liveOrders.length === 0) {
    state.counters.order += 1;
    const id = `or_${String(state.counters.order).padStart(6, '0')}`;
    const template = config.orders.templates[0];
    state.orders.byId[id] = {
      id,
      templateId: template.id,
      status: 'offered',
      sourceKind: 'customer',
      customerId: 'cu_000001',
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: 1 }],
      reward: 100,
      penalty: 0,
      durationMs: template.durationMs,
      remainingMs: null,
      frozenAmount: 0,
    };
    state.orders.offered = [...state.orders.offered, id];
  }
  const openBasket = state.community.openIds.some((id) => state.community.opportunities[id]?.status === 'pending');
  if (!openBasket) {
    state.community.opportunitySerial = (state.community.opportunitySerial ?? 0) + 1;
    const id = `po_${String(state.community.opportunitySerial).padStart(6, '0')}`;
    state.community.opportunities[id] = {
      id,
      memberId: 'cu_000001',
      kind: 'ordinary',
      status: 'pending',
      orderId: null,
      visibleAtBusinessMs: state.growth.businessMs,
      pendingExpiresAtBusinessMs: state.growth.businessMs + 43_200_000,
      acceptedAtBusinessMs: null,
      fulfillExpiresAtBusinessMs: null,
      legacy: false,
      serviceRecorded: false,
      blockedUntilBusinessMs: null,
      demands: [{ kind: 'fruit', fruitId: 'apple', qty: applesFor(config, 2) }],
      priceMinor: 2 * config.currency.moneyScale,
      baseValueMinor: 2 * config.currency.moneyScale,
      couponId: null,
    };
    state.community.openIds = [...state.community.openIds, id];
  }
  return state;
}

function snapshotCards(state) {
  return state.tasks.dailies.cards.map((card) => `${card.id}:${card.template}:${card.target}:${card.goal}`).join('|');
}

function assignmentDay(state, taskId) {
  const carried = state.tasks.carriedDailies.find((row) => row.id === taskId);
  if (carried) return carried.day;
  if (taskId.startsWith('legacy-daily:')) return taskId.split(':')[1] ?? null;
  return state.tasks.dailies.day;
}

function operate(domain, state, config, today) {
  const done = [];
  const orderId = state.orders.offered.find((id) => state.orders.byId[id]?.status === 'offered');
  if (orderId) {
    const accepted = send(domain, state, config, { type: 'AcceptOrder', orderId }, today);
    done.push(accepted ? '接单' : '接单失败');
    if (accepted) {
      state = accepted;
      const delivered = send(domain, state, config, { type: 'DeliverOrder', orderId }, today);
      done.push(delivered ? '交单' : '交单失败');
      if (delivered) state = delivered;
    }
  }
  if (state.customers.started !== true) {
    const started = send(domain, state, config, { type: 'StartCustomerFlow' }, today);
    if (started) state = started;
  }
  let visits = 0;
  for (let guard = 0; guard < 180 && visits < 1; guard += 1) {
    if (state.customers.activeVisitId === null) {
      const ticked = send(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
      if (ticked === null) break;
      state = ticked;
      continue;
    }
    const visitId = state.customers.activeVisitId;
    const talked = send(domain, state, config, { type: 'DiscoverPreference', visitId }, today);
    if (talked) {
      state = talked;
      visits += 1;
      done.push('交流');
    } else done.push('交流失败');
    const left = send(domain, state, config, { type: 'DismissVisit', visitId }, today);
    if (left) state = left;
  }
  if (visits === 0) done.push('来访未到');
  const basket = state.community.openIds.find((id) => {
    const row = state.community.opportunities[id];
    return row?.status === 'pending' && row.orderId === null;
  });
  if (basket) {
    const repeat = send(domain, state, config, { type: 'FulfillCommunityBasket', opportunityId: basket }, today);
    done.push(repeat ? '复购' : '复购失败');
    if (repeat) state = repeat;
  }
  let spins = 0;
  for (let n = 0; n < 3 && spins < 3; n += 1) {
    const funded = send(domain, state, config, { type: 'InsertCoins', amountMinor: 300 }, today);
    if (funded === null) {
      done.push('开机失败');
      break;
    }
    state = funded;
    const bet = send(domain, state, config, { type: 'SetBet', symbolId: 'apple', amount: 1 }, today);
    if (bet === null) break;
    state = bet;
    const started = send(domain, state, config, { type: 'StartSpin' }, today);
    if (started === null || started.machine.pendingSpin === null) {
      done.push('开机失败');
      break;
    }
    const finished = send(domain, started, config, { type: 'CompleteSpin', spinId: started.machine.pendingSpin.spinId }, today);
    if (finished === null) break;
    state = finished;
    spins += 1;
  }
  if (spins > 0) done.push(`开机${spins}`);
  const surplus = Object.values(state.inventory.items).filter((item) => item.location === 'warehouse').slice(0, 2).map((item) => item.id);
  if (surplus.length > 0) {
    const sold = send(domain, state, config, { type: 'SellLowPrice', itemIds: surplus }, today);
    done.push(sold ? '卖闲置' : '卖闲置失败');
    if (sold) state = sold;
  }
  const qty = Math.min(state.inventory.fruits.apple ?? 0, applesFor(config, 8));
  if (qty > 0) {
    const sold = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty }, today);
    done.push(sold ? '卖果' : '卖果失败');
    if (sold) state = sold;
  }
  return { state, actions: done };
}

function blankStats() {
  return Object.fromEntries(TEMPLATES.map((id) => [id, { issued: 0, completed: 0, coins: 0 }]));
}

function blankStages() {
  return Object.fromEntries(STAGES.map((id) => [id, { issued: 0, completed: 0, coins: 0 }]));
}

function runFile(domain, config, kind, start) {
  let state = prepare(domain, config, kind);
  const days = [];
  const violations = [];
  const seenClaims = new Set();
  const templates = blankStats();
  const stages = blankStages();
  const paidByDay = new Map();
  const stageByDay = new Map();
  for (let index = 0; index < DAYS; index += 1) {
    const today = addDays(start, index);
    const dayKind = index === 3 ? '空闲日' : index === 7 ? '低资金日' : '经营日';
    const stagePlan = stageFor(index);
    state = replenish(domain, state, config, stagePlan, dayKind === '低资金日');
    assertClean(domain, state, config, `${kind} ${today} 补给`);
    const before = structuredClone(state);
    const metrics = Object.fromEntries(TEMPLATES.map((id) => [id, domain.dailyMetric(before, id)]));
    state = must(apply(domain, state, config, { type: 'Noop' }, today), '分配').state;
    const assigned = snapshotCards(state);
    const stage = state.tasks.dailies.stage ?? (state.tasks.dailies.legacyOpen ? 'legacy' : 'none');
    if (stageByDay.has(today) === false && STAGES.includes(stage)) stageByDay.set(today, stage);
    for (const card of state.tasks.dailies.cards) {
      if ((metrics[card.template] ?? 0) > card.baseline) {
        violations.push(`${kind} ${today} 分配前的事件被算进新卡 ${card.id}`);
      }
    }
    if (state.tasks.dailies.cards.length > 0 && !domain.dailySetFits(before, config, state.tasks.dailies.cards.map((card) => ({ template: card.template, target: card.target })))) {
      violations.push(`${kind} ${today} 卡在分配那一刻按实际命令判断做不到 ${assigned}`);
    }
    let actions = [];
    if (dayKind !== '空闲日') {
      const acted = operate(domain, state, config, today);
      state = acted.state;
      actions = acted.actions;
    }
    const again = domain.rollDailies(state, today, config);
    if (snapshotCards(again) !== snapshotCards(state) || again.tasks.dailies.seed?.s?.join(',') !== state.tasks.dailies.seed?.s?.join(',')) {
      violations.push(`${kind} ${today} 同一天重抽`);
    }
    let paid = 0;
    const rewardIds = dayKind === '空闲日' ? [] : [
      ...state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.id),
      ...state.tasks.carriedDailies.map((row) => row.id),
      ...state.tasks.legacyDailyPending.map((row) => `legacy-daily:${row.day}:${row.taskId}`),
    ];
    for (const taskId of rewardIds) {
      const claim = apply(domain, state, config, { type: 'ClaimTask', taskId }, today);
      if (!claim.ok) continue;
      const key = `${kind}:${taskId}`;
      if (seenClaims.has(key)) violations.push(`${kind} ${today} 重复发奖 ${taskId}`);
      seenClaims.add(key);
      const coins = (claim.state.wallet.cash - state.wallet.cash) / config.currency.moneyScale;
      paid += coins;
      const day = assignmentDay(state, taskId) ?? today;
      paidByDay.set(day, (paidByDay.get(day) ?? 0) + coins);
      const card = state.tasks.dailies.cards.find((row) => row.id === taskId) ?? state.tasks.carriedDailies.find((row) => row.id === taskId);
      if (card && templates[card.template]) templates[card.template].coins += coins;
      if (card && stages[card.stage ?? stage]) stages[card.stage ?? stage].coins += coins;
      state = claim.state;
      const replay = apply(domain, state, config, { type: 'ClaimTask', taskId }, today);
      if (replay.ok && replay.state.wallet.cash !== state.wallet.cash) violations.push(`${kind} ${today} 重放又发了 ${taskId}`);
    }
    const cap = STAGES.includes(stage) ? capFor(stage) : null;
    const cardCap = state.tasks.dailies.cards.reduce((sum, card) => sum + card.rewardCoins, 0);
    if (cap !== null && cardCap > cap) violations.push(`${kind} ${today} 发卡奖励 ${cardCap} 超过上限 ${cap}`);
    for (const card of state.tasks.dailies.cards) {
      if (!templates[card.template] || !stages[stage]) continue;
      templates[card.template].issued += 1;
      stages[stage].issued += 1;
      if (domain.dailyMetric(state, card.template) >= card.goal) {
        templates[card.template].completed += 1;
        stages[stage].completed += 1;
      }
    }
    days.push({
      day: today,
      dayKind,
      stage,
      actions,
      cards: state.tasks.dailies.legacyOpen ? ['旧日任务'] : state.tasks.dailies.cards.map((card) => card.template),
      completed: state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.template),
      reward: paid,
    });
    assertClean(domain, state, config, `${kind} ${today}`);
  }
  for (const [day, coins] of paidByDay) {
    const stage = stageByDay.get(day);
    if (!STAGES.includes(stage)) continue;
    const cap = capFor(stage);
    if (coins > cap) violations.push(`${kind} ${day} 按分配日算的奖励 ${coins} 超过 ${stage} 上限 ${cap}`);
  }
  return { kind, days, templates, stages, violations };
}

function reasons(reports) {
  const lines = [];
  for (const id of TEMPLATES) {
    const issued = reports.reduce((sum, report) => sum + report.templates[id].issued, 0);
    const completed = reports.reduce((sum, report) => sum + report.templates[id].completed, 0);
    if (issued === 0) lines.push(`${id} 没有发出：这 14 天的固定种子和阶段权重没有抽到，或者分配时按命令判断做不到。`);
    else if (completed === 0) lines.push(`${id} 发出 ${issued} 张但没有完成：当天命令没有把进度做到目标。`);
  }
  return lines;
}

function table(reports) {
  const lines = ['档 阶段 发出 完成 发币'];
  for (const report of reports) {
    for (const stage of STAGES) {
      const row = report.stages[stage];
      lines.push(`${report.kind} ${stage} ${row.issued} ${row.completed} ${row.coins}`);
    }
  }
  lines.push('档 模板 发出 完成 发币');
  for (const report of reports) {
    for (const id of TEMPLATES) {
      const row = report.templates[id];
      lines.push(`${report.kind} ${id} ${row.issued} ${row.completed} ${row.coins}`);
    }
  }
  lines.push('合计 模板 发出 完成 发币');
  for (const id of TEMPLATES) {
    const issued = reports.reduce((sum, report) => sum + report.templates[id].issued, 0);
    const completed = reports.reduce((sum, report) => sum + report.templates[id].completed, 0);
    const coins = reports.reduce((sum, report) => sum + report.templates[id].coins, 0);
    lines.push(`all ${id} ${issued} ${completed} ${coins}`);
  }
  return lines;
}

const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const domain = await server.ssrLoadModule('/src/domain/index.ts');
  const raw = JSON.parse(await (await import('node:fs')).promises.readFile(join(root, 'config/m1.config.json'), 'utf8'));
  const validated = domain.validateConfig(raw);
  if (!validated.ok) throw new Error(validated.errors.join('\n'));
  const start = new Date();
  const reports = ['new', 'old'].map((kind) => runFile(domain, validated.config, kind, start));
  const violations = reports.flatMap((report) => report.violations);
  const uncovered = reasons(reports);
  console.log(JSON.stringify({
    seed: SEED,
    days: reports.map((report) => ({
      kind: report.kind,
      days: report.days,
    })),
    violations,
    uncovered,
  }, null, 2));
  console.log(table(reports).join('\n'));
  if (violations.length > 0 || uncovered.length > 0) process.exit(1);
} finally {
  await server.close();
}
