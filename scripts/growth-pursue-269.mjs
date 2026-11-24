// 追当前成长目标的一天。调用方提供 act(state, command) => 新状态或 null。
// 不改规则、不补人、不补果、不改计数。预约再小也是苹果 24 加橙 10，所以按缺的果押注，凑齐再接、再交。

export function teach(domain, state, config, today, act) {
  const repair = () => domain.firstRepairView(state);
  const drive = repair().parts.find((part) => part.role === 'drive')?.repair;
  if (drive) state = act(state, drive) ?? state;
  state = act(state, { type: 'BuyFirstRepairBox' }) ?? state;
  for (let guard = 0; guard < 90 && state.boxes !== null; guard += 1) state = act(state, { type: 'Tick', deltaMs: 1000, online: true }) ?? state;
  const power = repair().parts.find((part) => part.role === 'power')?.repair;
  if (power) state = act(state, power) ?? state;
  state = act(state, { type: 'InsertCoins', amountMinor: Math.min(100, spendable(state)) }) ?? state;
  state = act(state, { type: 'SetBet', symbolId: 'apple', amount: 1 }) ?? state;
  state = act(state, { type: 'StartSpin' }) ?? state;
  if (state.machine.pendingSpin) state = act(state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId }) ?? state;
  const apples = state.inventory.fruits.apple ?? 0;
  if (apples > 0) state = act(state, { type: 'SellFruit', fruitId: 'apple', qty: Math.min(20, apples) }) ?? state;
  return state;
}

function spendable(state) {
  return Math.max(0, state.wallet.cash - state.wallet.frozen);
}

function addNeed(need, fruitId, qty, have) {
  const short = qty - have;
  if (short > 0) need.set(fruitId, (need.get(fruitId) ?? 0) + short);
}

function shortages(state, includeOffered) {
  const need = new Map();
  const take = (demands) => {
    for (const demand of demands) {
      if (demand.kind !== 'fruit') continue;
      addNeed(need, demand.fruitId, demand.qty, state.inventory.fruits[demand.fruitId] ?? 0);
    }
  };
  for (const id of state.orders.active) take(state.orders.byId[id]?.demands ?? []);
  if (includeOffered) {
    for (const id of state.orders.offered) {
      const order = state.orders.byId[id];
      if (order?.customerId) take(order.demands);
    }
  }
  for (const id of state.community.openIds) {
    const row = state.community.opportunities[id];
    if (row?.status === 'pending') take(row.demands);
  }
  return [...need.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

function spin(domain, state, config, symbols, insertCap, act) {
  if (state.machine.pendingSpin) {
    const finished = act(state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId });
    return finished ?? state;
  }
  const cleared = act(state, { type: 'ClearBets' });
  if (cleared) state = cleared;
  const bets = (symbols.length > 0 ? symbols : ['apple']).slice(0, 1);
  for (const symbolId of bets) {
    const next = act(state, { type: 'SetBet', symbolId, amount: 1 });
    if (next) state = next;
  }
  if (creditWhole(domain, state, config) < 1) {
    const room = Math.min(insertCap, spendable(state));
    if (room < 100) return state;
    const funded = act(state, { type: 'InsertCoins', amountMinor: Math.min(room, 200) });
    if (!funded) return state;
    state = funded;
  }
  const started = act(state, { type: 'StartSpin' });
  if (!started?.machine.pendingSpin) return state;
  return act(started, { type: 'CompleteSpin', spinId: started.machine.pendingSpin.spinId }) ?? state;
}

function deliverReady(state, act) {
  for (const orderId of [...state.orders.active]) {
    const order = state.orders.byId[orderId];
    if (!order) continue;
    const ready = order.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty);
    if (ready) {
      const next = act(state, { type: 'DeliverOrder', orderId });
      if (next) state = next;
    }
  }
  for (const id of [...state.community.openIds]) {
    const row = state.community.opportunities[id];
    if (row?.status !== 'pending' || row.orderId !== null) continue;
    const ready = row.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty);
    if (ready) {
      const next = act(state, { type: 'FulfillCommunityBasket', opportunityId: id });
      if (next) state = next;
    }
  }
  return state;
}

function acceptPrepared(state, config, plan, act) {
  const paid = new Set(Object.keys(state.growth.paidOpportunities));
  const offered = [...state.orders.offered].sort((a, b) => {
    const left = state.orders.byId[a]?.customerId;
    const right = state.orders.byId[b]?.customerId;
    return Number(!(left && !paid.has(left))) - Number(!(right && !paid.has(right)));
  });
  for (const orderId of offered) {
    const order = state.orders.byId[orderId];
    if (!order) continue;
    if (plan.focus === 'campaign' && order.customerId === null) continue;
    if (plan.focus !== 'pool' && order.customerId === null) continue;
    if (state.orders.active.length >= config.orders.activeCap) break;
    const ready = order.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty);
    if (!ready && plan.focus !== 'pool') continue;
    const next = act(state, { type: 'AcceptOrder', orderId });
    if (next) state = next;
  }
  return state;
}

function greet(state, plan, act) {
  const visitId = state.customers.activeVisitId;
  if (!visitId) return state;
  const visit = state.customers.visits[visitId];
  const customer = visit ? state.customers.byId[visit.customerId] : undefined;
  state = act(state, { type: 'DiscoverPreference', visitId }) ?? state;
  const joined = customer !== undefined && customer.joined !== null;
  const short = new Set(shortages(state, true));
  const preferred = customer?.preference.fruitId;
  const fruitId = preferred !== undefined && (state.inventory.fruits[preferred] ?? 0) > 0 && !short.has(preferred)
    ? preferred
    : Object.keys(state.inventory.fruits).find((id) => (state.inventory.fruits[id] ?? 0) > 0 && !short.has(id)) ?? 'apple';
  if (!joined && !short.has(fruitId) && (state.inventory.fruits[fruitId] ?? 0) > 0 && plan.focus !== 'machine') {
    const gifted = act(state, { type: 'GiftTaste', visitId, fruitId });
    if (gifted) return gifted;
  }
  if (!short.has('apple') && (state.inventory.fruits.apple ?? 0) > 0) {
    const sold = act(state, { type: 'RecommendPurchase', visitId, fruitId: 'apple' });
    if (sold) return sold;
  }
  const recommended = act(state, { type: 'Recommend', visitId });
  if (recommended && recommended.customers.activeVisitId !== visitId) return recommended;
  return act(state, { type: 'DismissVisit', visitId }) ?? state;
}

function waitVisit(state, act, limit) {
  for (let n = 0; n < limit && state.customers.activeVisitId === null && state.orders.active.length === 0; n += 1) {
    const next = act(state, { type: 'Tick', deltaMs: 1000, online: true });
    if (!next) break;
    state = next;
  }
  return state;
}

function tick(state, seconds, act) {
  for (let n = 0; n < seconds; n += 1) {
    if (state.orders.active.some((id) => (state.orders.byId[id]?.remainingMs ?? 0) < 5_000)) break;
    const next = act(state, { type: 'Tick', deltaMs: 1000, online: true });
    if (!next) break;
    state = next;
  }
  return state;
}

function installHeld(state, act) {
  if (state.machine.pendingSpin || state.boxes !== null) return state;
  if (Object.values(state.machine.slots).some((id) => id !== null)) return state;
  const item = Object.values(state.inventory.items).find((row) => row.kind === 'component' && row.location === 'warehouse');
  const slot = Object.entries(state.machine.slots).find(([, id]) => id === null)?.[0];
  if (!item || !slot) return state;
  return act(state, { type: 'InstallComponent', itemId: item.id, slotId: slot }) ?? state;
}

function openBox(state, act) {
  for (let guard = 0; guard < 400 && state.boxes !== null; guard += 1) {
    const ticked = act(state, { type: 'Tick', deltaMs: 1000, online: true });
    if (!ticked) break;
    state = ticked;
  }
  return state;
}

function pullCash(state, act) {
  if (state.machine.pendingSpin || state.boxes !== null) return state;
  return act(state, { type: 'WithdrawCoins' }) ?? state;
}

function tryUpgrade(domain, state, config, act) {
  for (const item of Object.values(state.inventory.items)) {
    if (item.kind !== 'component' || item.location === 'box' || item.upgrade === null) continue;
    const ready = domain.upgradePlan(state, config, item.id);
    if (!ready?.materialIds) continue;
    const next = act(state, { type: 'UpgradeComponent', itemId: item.id, materialIds: ready.materialIds });
    if (next) return next;
    if (item.location === 'installed' && item.slot) {
      const removed = act(state, { type: 'UninstallComponent', slotId: item.slot });
      if (!removed) continue;
      const upgraded = act(removed, { type: 'UpgradeComponent', itemId: item.id, materialIds: ready.materialIds });
      if (upgraded) return upgraded;
    }
  }
  return state;
}

function installTrial(domain, state, config, plan, act) {
  if ((state.growth.componentLevelPeak ?? 0) < 2 || state.machine.pendingSpin || state.boxes !== null) return state;
  const installed = Object.values(state.inventory.items).some((item) => item.location === 'installed' && item.kind === 'component' && (item.upgrade?.level ?? 0) >= 2);
  if (!installed) {
    const item = Object.values(state.inventory.items).find((row) => row.kind === 'component' && row.location === 'warehouse' && (row.upgrade?.level ?? 0) >= 2);
    const slot = Object.entries(state.machine.slots).find(([, id]) => id === null)?.[0];
    if (item && slot) state = act(state, { type: 'InstallComponent', itemId: item.id, slotId: slot }) ?? state;
  }
  if (state.growth.loadoutSpinIds.length < 1 && Object.values(state.inventory.items).some((item) => item.location === 'installed' && (item.upgrade?.level ?? 0) >= 2)) {
    state = spin(domain, state, config, ['apple'], plan.insert, act);
  }
  return state;
}

function pursueParts(domain, state, config, plan, act) {
  if (!state.growth.stageR2 || (!plan.plugin && !plan.boxes)) return state;
  state = pullCash(state, act);
  const reserve = state.machine.level < 2 && plan.focus !== 'plugin' ? 3600 : 0;
  for (let n = 0; n < 8 && (state.growth.componentLevelPeak ?? 0) < 2; n += 1) {
    state = tryUpgrade(domain, state, config, act);
    if ((state.growth.componentLevelPeak ?? 0) >= 2) break;
    if (state.boxes !== null) {
      state = openBox(state, act);
      continue;
    }
    if (state.machine.pendingSpin) state = act(state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId }) ?? state;
    const box = config.boxes.types.find((row) => row.id === 'workshop') ?? config.boxes.types[0];
    if (box === undefined || spendable(state) < box.priceMinor + reserve) break;
    const bought = act(state, { type: 'BuyBox', boxTypeId: box.id });
    if (!bought) break;
    state = openBox(bought, act);
  }
  return installTrial(domain, state, config, plan, act);
}

function upgradeWholeMachine(state, plan, act, today) {
  if (!plan.upgrade || state.machine.level >= 2 || state.machine.pendingSpin || state.boxes !== null) return state;
  if (plan.focus === 'plugin' && (state.growth.componentLevelPeak ?? 0) < 2) return state;
  if (!state.growth.stageR2) return act(state, { type: 'UpgradeMachine', txnId: `up-${today}` }) ?? state;
  state = pullCash(state, act);
  return act(state, { type: 'UpgradeMachine', txnId: `up-${today}` }) ?? state;
}

function creditWhole(domain, state, config) {
  return domain.creditBalance(state, config)?.whole ?? 0;
}

function burstSpin(domain, state, config, act, insertCap) {
  if (state.boxes !== null) return state;
  if (state.machine.pendingSpin) return act(state, { type: 'CompleteSpin', spinId: state.machine.pendingSpin.spinId }) ?? state;
  const appleOnly = (state.machine.bets.apple ?? 0) === 1 && Object.entries(state.machine.bets).every(([id, qty]) => id === 'apple' || qty === 0);
  if (!appleOnly) {
    state = act(state, { type: 'ClearBets' }) ?? state;
    const bet = act(state, { type: 'SetBet', symbolId: 'apple', amount: 1 });
    if (!bet) return state;
    state = bet;
  }
  if (creditWhole(domain, state, config) < 1) {
    const room = Math.min(2000, insertCap, spendable(state));
    if (room < 100) return state;
    const funded = act(state, { type: 'InsertCoins', amountMinor: room });
    if (!funded) return state;
    state = funded;
  }
  const started = act(state, { type: 'StartSpin' });
  if (!started?.machine.pendingSpin) return state;
  return act(started, { type: 'CompleteSpin', spinId: started.machine.pendingSpin.spinId }) ?? state;
}

function sellTowardWindow(domain, state, config, act) {
  const live = domain.evaluateGrowthWindow(state.growth, domain.availableFundsMinor(state, config));
  const target = Math.max(10_000, Math.ceil(live.producedMinor * 0.6));
  let gap = target - live.soldMinor;
  if (gap <= 0) return state;
  const fruits = Object.entries(state.inventory.fruits)
    .map(([id, qty]) => ({ id, qty, price: config.fruits.find((fruit) => fruit.id === id)?.priceMinor ?? 0 }))
    .filter((row) => row.qty > 0 && row.price > 0)
    .sort((a, b) => b.price - a.price);
  for (const fruit of fruits) {
    if (gap <= 0) break;
    const qty = Math.min(fruit.qty, Math.ceil(gap / fruit.price));
    const next = act(state, { type: 'SellFruit', fruitId: fruit.id, qty });
    if (!next) continue;
    state = next;
    gap -= qty * fruit.price;
  }
  return state;
}

function pursueWindow(domain, state, config, act) {
  const missing = 1_200_000 - state.growth.businessMs;
  if (missing > 0) state = tick(state, Math.ceil(missing / 1000) + 1, act);
  const reserve = 12_000;
  for (let n = 0; n < 700; n += 1) {
    const live = domain.evaluateGrowthWindow(state.growth, domain.availableFundsMinor(state, config));
    if (live.allMet || state.growth.stageR4) return state;
    if (live.fundsMinor < reserve) {
      const funds = live.fundsMinor;
      state = sellTowardWindow(domain, state, config, act);
      const after = domain.evaluateGrowthWindow(state.growth, domain.availableFundsMinor(state, config));
      if (after.fundsMinor <= funds) return state;
      continue;
    }
    if (live.producedMinor < 12_000) {
      const spins = state.stats.spins;
      state = burstSpin(domain, state, config, act, live.fundsMinor - reserve);
      if (state.stats.spins === spins && state.machine.pendingSpin === null) break;
      continue;
    }
    const sold = live.soldMinor;
    state = sellTowardWindow(domain, state, config, act);
    const after = domain.evaluateGrowthWindow(state.growth, domain.availableFundsMinor(state, config));
    if (after.allMet || state.growth.stageR4) return state;
    if (after.soldMinor === sold) break;
  }
  return state;
}

function poolFull(state, config) {
  const offered = state.orders.offered.filter((id) => config.features.publicOrders || state.orders.byId[id]?.sourceKind !== 'public').length;
  const baskets = state.community.openIds.filter((id) => {
    const row = state.community.opportunities[id];
    return row?.status === 'pending' && row.orderId === null;
  }).length;
  return offered + baskets >= config.orders.poolCap;
}

function pursueCampaign(domain, state, config, plan, act) {
  if (plan.campaign === false || state.growth.stageR2 || state.growth.campaignBuyerIds.length >= 2) return state;
  if (state.community.campaign?.status !== 'active') {
    const referrers = Object.values(state.community.members).filter((member) => member.inCommunity && member.paidPurchases >= 1);
    if (referrers.length === 0) return state;
    if (poolFull(state, config) && state.orders.active.length < config.orders.activeCap) {
      const orderId = state.orders.offered.find((id) => state.orders.byId[id]?.customerId);
      if (orderId) state = act(state, { type: 'AcceptOrder', orderId }) ?? state;
      let spun = 0;
      while (state.orders.active.length > 0 && spun < 80) {
        state = spin(domain, state, config, shortages(state, false).length > 0 ? shortages(state, false) : ['apple'], plan.insert, act);
        state = deliverReady(state, act);
        spun += 1;
      }
    }
    for (let n = 0; (state.inventory.fruits.apple ?? 0) < 6 && n < 24; n += 1) {
      if (spendable(state) < 100 && creditWhole(domain, state, config) < 1) break;
      state = spin(domain, state, config, ['apple'], plan.insert, act);
    }
    if (spendable(state) < 200) state = pullCash(state, act);
    for (const member of referrers) {
      const published = act(state, { type: 'PublishCampaign', referrerId: member.id });
      if (published) {
        state = published;
        break;
      }
    }
  }
  let left = 480;
  while (left > 0 && state.community.campaign?.status === 'active' && state.growth.campaignBuyerIds.length < 2) {
    state = tick(state, 30, act);
    left -= 30;
    state = chaseFruit(domain, state, config, plan, act, Math.min(plan.spins, 8));
    state = acceptPrepared(state, config, plan, act);
    state = deliverReady(state, act);
  }
  return state;
}

function chaseFruit(domain, state, config, plan, act, spins) {
  for (let n = 0; n < spins; n += 1) {
    const symbols = shortages(state, true);
    if (symbols.length === 0 && state.orders.active.length === 0 && state.community.openIds.length === 0) break;
    state = spin(domain, state, config, symbols, plan.insert, act);
    state = deliverReady(state, act);
  }
  return state;
}

function claimReady(domain, state, plan, act) {
  if (plan.claim !== false) {
    for (const stage of ['R2', 'R3', 'R4']) state = act(state, { type: 'ClaimGrowthReward', stage }) ?? state;
  }
  const rewardIds = [
    ...state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.id),
    ...state.tasks.carriedDailies.map((row) => row.id),
    ...state.tasks.legacyDailyPending.map((row) => `legacy-daily:${row.day}:${row.taskId}`),
    ...domain.TASKS.filter((task) => domain.taskProgress(state, task) >= task.target && !domain.taskClaimed(state, task)).map((task) => task.id),
  ];
  for (const taskId of rewardIds) state = act(state, { type: 'ClaimTask', taskId }) ?? state;
  return state;
}

export function playDay(domain, state, config, today, plan, act) {
  state = act(state, { type: 'Noop' }) ?? state;
  state = act(state, { type: 'GrantDailyIncome', date: today }) ?? state;
  if (state.growth.stageR1 && state.growth.stageR2 && state.growth.stageR3 && !state.growth.stageR4) {
    state = pursueWindow(domain, state, config, act);
    return claimReady(domain, state, plan, act);
  }
  state = act(state, { type: 'StartCustomerFlow' }) ?? state;
  if (state.growth.stageR1 === null && state.growth.r1Goal === null) state = act(state, { type: 'TrackGrowthStage', stage: 'R2' }) ?? state;
  if ((state.inventory.fruits.apple ?? 0) < 2) {
    for (let n = 0; n < 8; n += 1) state = spin(domain, state, config, ['apple'], plan.insert, act);
  }
  state = deliverReady(state, act);
  state = acceptPrepared(state, config, plan, act);
  state = deliverReady(state, act);
  state = chaseFruit(domain, state, config, plan, act, plan.spins);
  for (let n = 0; n < plan.visits; n += 1) {
    if (state.customers.activeVisitId === null) state = waitVisit(state, act, 120);
    if (state.customers.activeVisitId === null) break;
    state = greet(state, plan, act);
  }
  let spun = 0;
  while (shortages(state, true).length > 0 && spun < 100) {
    if (spendable(state) < 100 && creditWhole(domain, state, config) < 1) {
      const needed = new Set(shortages(state, true));
      let sold = false;
      for (const [fruitId, qty] of Object.entries(state.inventory.fruits)) {
        if (needed.has(fruitId) || qty <= 0) continue;
        const next = act(state, { type: 'SellFruit', fruitId, qty });
        if (next) {
          state = next;
          sold = true;
        }
      }
      if (!sold) break;
    }
    state = spin(domain, state, config, shortages(state, true), plan.insert, act);
    state = acceptPrepared(state, config, plan, act);
    state = deliverReady(state, act);
    spun += 1;
  }
  state = acceptPrepared(state, config, plan, act);
  state = deliverReady(state, act);
  if (plan.campaign !== false && state.community.campaign?.status !== 'active') {
    const referrer = Object.values(state.community.members).find((member) => member.inCommunity && member.paidPurchases >= 1);
    if (referrer) {
      const published = act(state, { type: 'PublishCampaign', referrerId: referrer.id });
      if (published) state = published;
    }
  }
  state = tick(state, Math.min(plan.seconds, 30), act);
  state = chaseFruit(domain, state, config, plan, act, plan.spins);
  state = acceptPrepared(state, config, plan, act);
  state = deliverReady(state, act);
  state = installHeld(state, act);
  if (plan.focus !== 'plugin') state = upgradeWholeMachine(state, plan, act, today);
  if (state.growth.stageR1 && !state.growth.stageR2 && state.growth.campaignBuyerIds.length < 2) {
    state = tick(state, 180, act);
    state = chaseFruit(domain, state, config, plan, act, plan.spins);
    state = acceptPrepared(state, config, plan, act);
    state = deliverReady(state, act);
  }
  state = acceptPrepared(state, config, plan, act);
  state = deliverReady(state, act);
  state = pursueCampaign(domain, state, config, plan, act);
  const windowChase = state.growth.stageR1 && state.growth.stageR2 && state.growth.stageR3 && !state.growth.stageR4;
  if (!windowChase) state = tick(state, plan.seconds, act);
  if (!windowChase && plan.sell !== 'hold') {
    const reserved = new Map();
    const hold = (demands) => {
      for (const demand of demands) {
        if (demand.kind === 'fruit') reserved.set(demand.fruitId, Math.max(reserved.get(demand.fruitId) ?? 0, demand.qty));
      }
    };
    for (const id of [...state.orders.offered, ...state.orders.active]) hold(state.orders.byId[id]?.demands ?? []);
    for (const id of state.community.openIds) hold(state.community.opportunities[id]?.demands ?? []);
    for (const [fruitId, have] of Object.entries(state.inventory.fruits)) {
      const campaignHold = !state.growth.stageR2 && state.growth.campaignBuyerIds.length < 2 && fruitId === 'apple' ? 6 : 0;
      const keep = Math.max(plan.sell === 'campaign' ? 8 : 0, campaignHold, reserved.get(fruitId) ?? 0);
      const qty = have - keep;
      if (qty > 0) state = act(state, { type: 'SellFruit', fruitId, qty }) ?? state;
    }
  }
  if (state.growth.stageR2) {
    state = pursueParts(domain, state, config, plan, act);
    state = upgradeWholeMachine(state, plan, act, today);
  }
  if (state.growth.stageR1 && state.growth.stageR2 && state.growth.stageR3 && !state.growth.stageR4) {
    state = pursueWindow(domain, state, config, act);
  }
  return claimReady(domain, state, plan, act);
}
