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
// 输出里每条记录标「阶段为强制」，并列出分配前补上的资源。
// 「分配时做不到」在分配后的状态副本上按实际命令把当天的卡依次做完，共用这一份资源。
// 交流和复购若还要等来访，另外核对可重访客户数和可复购买家数，不调用 dailySetFits。
// 另有一条自然跑道：新档、同一套种子思路、不盖阶段、不补资源，只输出每天的实际阶段和发卡。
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

let envelope = null;
let commitCheckRejections = 0;
let commitChecks = 0;
const dayEndStates = [];

function apply(domain, state, config, body, today) {
  const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today });
  if (!result.ok || envelope === null) return result;
  // 长跑不建 Store，这里传入的就是 createStore 的 commitCheck：读档用的 checkState。
  const checked = envelope.checkState(result.state, config, result.state.schemaVersion);
  commitChecks += 1;
  if (!checked.ok) {
    commitCheckRejections += 1;
    return { ok: false, reason: 'E_PERSIST_REJECTED', detail: checked.detail };
  }
  return result;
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
  const second = config.customers.candidates[1] ?? candidate;
  state.counters.customer = 2;
  state.customers.byId.cu_000002 = {
    id: 'cu_000002',
    candidateKey: second.key,
    name: second.name,
    preference: { fruitId: second.preferenceFruitId, discovered: false, discoveredByVisitId: null },
    joined: null,
    fulfillment: { deliveredOrders: 0, firstDeliveredOrderId: null, lastDeliveredOrderId: null },
    cooldownUntilMs: 0,
  };
  state.community.members.cu_000002 = {
    ...state.community.members.cu_000001,
    id: 'cu_000002',
    name: second.name,
    paidPurchases: 1,
  };
  state.growth.paidOpportunities.cu_000002 = ['po_old_2'];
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
  const openBaskets = state.community.openIds.filter((id) => state.community.opportunities[id]?.status === 'pending' && state.community.opportunities[id]?.orderId === null);
  const offeredCustomers = state.orders.offered.filter((id) => state.orders.byId[id]?.sourceKind === 'customer').length;
  const secondBusy = Object.values(state.community.opportunities).some((opp) => opp.memberId === 'cu_000002' && (opp.status === 'pending' || opp.status === 'accepted'));
  if (!secondBusy && openBaskets.length < 2 && offeredCustomers + openBaskets.length < config.orders.poolCap) {
    state.community.opportunitySerial = (state.community.opportunitySerial ?? 0) + 1;
    const id = `po_${String(state.community.opportunitySerial).padStart(6, '0')}`;
    const first = state.community.opportunities[openBaskets[0]];
    state.community.opportunities[id] = {
      ...(first ?? {}),
      id,
      memberId: 'cu_000002',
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

const REPLENISHED = ['现金（低资金日改为清零）', '苹果', '可接的街坊订单', '已入群街坊', '已有买家的待付小篮', '仓库闲置', '已安装的合法插件'];

function replenishedLabels(stage, dayKind) {
  const labels = [...REPLENISHED];
  if (dayKind === '低资金日') labels[0] = '现金和机台点数清零';
  if (stage === 'R3' || stage === 'R4') labels.push('配装产出余额');
  return labels;
}

function buyersOf(state) {
  return Object.values(state.community.members).filter((member) => {
    const prior = state.growth.paidOpportunities[member.id]?.length ?? 0;
    return member.paidPurchases >= 1 || prior >= 1;
  }).length;
}

function playCard(domain, state, config, today, card) {
  const goal = () => domain.dailyMetric(state, card.template) >= card.goal;
  for (let step = 0; step < 6 && !goal(); step += 1) {
    const before = domain.dailyMetric(state, card.template);
    if (card.template === 'sell_any' || card.template === 'equipped_sale') {
      const qty = Math.min(state.inventory.fruits.apple ?? 0, applesFor(config, 2));
      if (qty <= 0) break;
      state = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty }, today) ?? state;
    } else if (card.template === 'fulfil') {
      const offered = state.orders.offered.find((id) => state.orders.byId[id]?.status === 'offered');
      const active = state.orders.active.find((id) => state.orders.byId[id]?.status === 'active');
      if (offered) {
        const accepted = send(domain, state, config, { type: 'AcceptOrder', orderId: offered }, today);
        if (accepted) state = send(domain, accepted, config, { type: 'DeliverOrder', orderId: offered }, today) ?? accepted;
      } else if (active) {
        state = send(domain, state, config, { type: 'DeliverOrder', orderId: active }, today) ?? state;
      } else break;
    } else if (card.template === 'clear_surplus') {
      const ids = Object.values(state.inventory.items).filter((item) => item.location === 'warehouse').slice(0, 1).map((item) => item.id);
      if (ids.length === 0) break;
      state = send(domain, state, config, { type: 'SellLowPrice', itemIds: ids }, today) ?? state;
    } else if (card.template === 'independent_spin') {
      const funded = send(domain, state, config, { type: 'InsertCoins', amountMinor: 300 }, today);
      if (funded === null) break;
      const bet = send(domain, funded, config, { type: 'SetBet', symbolId: 'apple', amount: 1 }, today);
      if (bet === null) break;
      const started = send(domain, bet, config, { type: 'StartSpin' }, today);
      if (started === null || started.machine.pendingSpin === null) break;
      state = send(domain, started, config, { type: 'CompleteSpin', spinId: started.machine.pendingSpin.spinId }, today) ?? started;
    } else if (card.template === 'revisit') {
      if (state.customers.started !== true) {
        const started = send(domain, state, config, { type: 'StartCustomerFlow' }, today);
        if (started) state = started;
      }
      let talked = false;
      for (let guard = 0; guard < 60 && !talked; guard += 1) {
        if (state.customers.activeVisitId === null) {
          const ticked = send(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
          if (ticked === null) break;
          state = ticked;
          continue;
        }
        const visitId = state.customers.activeVisitId;
        const next = send(domain, state, config, { type: 'DiscoverPreference', visitId }, today);
        if (next) {
          state = next;
          talked = true;
        }
        const left = send(domain, state, config, { type: 'DismissVisit', visitId }, today);
        if (left) state = left;
        break;
      }
      if (!talked) break;
    } else if (card.template === 'repeat_sale') {
      const basket = state.community.openIds.find((id) => {
        const row = state.community.opportunities[id];
        if (row?.status !== 'pending' || row.orderId !== null) return false;
        return row.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty);
      });
      if (!basket) break;
      const next = send(domain, state, config, { type: 'FulfillCommunityBasket', opportunityId: basket }, today);
      if (next === null) break;
      state = next;
    }
    if (domain.dailyMetric(state, card.template) <= before) break;
  }
  return state;
}

function cardsUnplayable(domain, state, config, today) {
  let copy = structuredClone(state);
  const stuck = [];
  for (const card of state.tasks.dailies.cards) {
    copy = playCard(domain, copy, config, today, card);
    if (domain.dailyMetric(copy, card.template) >= card.goal) continue;
    if (card.template === 'revisit') {
      const need = card.goal - domain.dailyMetric(copy, 'revisit');
      if (Object.keys(copy.customers.byId).length >= need) continue;
    }
    if (card.template === 'repeat_sale') {
      const need = card.goal - domain.dailyMetric(copy, 'repeat_sale');
      if (buyersOf(copy) >= need) continue;
    }
    stuck.push(`${card.id}:${card.template}`);
  }
  return stuck;
}

function operate(domain, state, config, today, style = 'forced') {
  const done = [];
  // 自然跑道先交已经接下的单。只盯新订单的话，第一次没交成的单会一直占着，付费买家始终是 0。
  if (style === 'natural') {
    for (const orderId of [...state.orders.active]) {
      const delivered = send(domain, state, config, { type: 'DeliverOrder', orderId }, today);
      done.push(delivered ? '交已接的单' : '交已接的单失败');
      if (delivered) state = delivered;
    }
  }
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
      if (style === 'natural') {
        // 接待：DiscoverPreference 已经了解偏好。
        // 苹果多于留给售果卡的 4 币时，RecommendPurchase 推荐买一枚，成交才扣果。
        // 否则 Recommend 免费推荐入群，不扣果。来访由这条命令自己结束，不必再送客。
        const keep = applesFor(config, 4);
        let received = false;
        if ((state.inventory.fruits.apple ?? 0) > keep) {
          const sold = send(domain, state, config, { type: 'RecommendPurchase', visitId, fruitId: 'apple' }, today);
          if (sold) {
            state = sold;
            received = true;
            done.push('推荐购买');
          }
        }
        if (!received && state.customers.activeVisitId === visitId) {
          const joined = send(domain, state, config, { type: 'Recommend', visitId }, today);
          if (joined) {
            state = joined;
            received = true;
            done.push('推荐入群');
          }
        }
        if (!received && state.customers.activeVisitId === visitId) {
          const fruitId = Object.keys(state.inventory.fruits).find((id) => (state.inventory.fruits[id] ?? 0) > 0);
          if (fruitId !== undefined) {
            const gifted = send(domain, state, config, { type: 'GiftTaste', visitId, fruitId }, today);
            if (gifted) {
              state = gifted;
              done.push('赠果');
            }
          }
        }
      }
    } else done.push('交流失败');
    if (style !== 'natural' || state.customers.activeVisitId === visitId) {
      const left = send(domain, state, config, { type: 'DismissVisit', visitId }, today);
      if (left) state = left;
    }
  }
  if (visits === 0) done.push('来访未到');
  const basket = state.community.openIds.find((id) => {
    const row = state.community.opportunities[id];
    if (row?.status !== 'pending' || row.orderId !== null) return false;
    return row.demands.every((demand) => demand.kind !== 'fruit' || (state.inventory.fruits[demand.fruitId] ?? 0) >= demand.qty);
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
  if (style === 'natural' && state.orders.active.length > 0) {
    const wanted = new Set();
    for (const id of state.orders.active) {
      for (const demand of state.orders.byId[id]?.demands ?? []) {
        if (demand.kind === 'fruit' && (state.inventory.fruits[demand.fruitId] ?? 0) < demand.qty) wanted.add(demand.fruitId);
      }
    }
    let extra = 0;
    for (let n = 0; n < 8 && wanted.size > 0; n += 1) {
      const funded = send(domain, state, config, { type: 'InsertCoins', amountMinor: 500 }, today);
      if (funded === null) break;
      state = funded;
      let betOk = false;
      for (const symbolId of wanted) {
        const bet = send(domain, state, config, { type: 'SetBet', symbolId, amount: 1 }, today);
        if (bet) {
          state = bet;
          betOk = true;
        }
      }
      if (!betOk) break;
      const started = send(domain, state, config, { type: 'StartSpin' }, today);
      if (started === null || started.machine.pendingSpin === null) break;
      const finished = send(domain, started, config, { type: 'CompleteSpin', spinId: started.machine.pendingSpin.spinId }, today);
      if (finished === null) break;
      state = finished;
      extra += 1;
      for (const symbolId of [...wanted]) {
        const stillShort = state.orders.active.some((id) => (state.orders.byId[id]?.demands ?? []).some((demand) => demand.kind === 'fruit' && demand.fruitId === symbolId && (state.inventory.fruits[symbolId] ?? 0) < demand.qty));
        if (!stillShort) wanted.delete(symbolId);
      }
    }
    if (extra > 0) done.push(`为订单开机${extra}`);
    for (const orderId of [...state.orders.active]) {
      const delivered = send(domain, state, config, { type: 'DeliverOrder', orderId }, today);
      if (delivered) {
        state = delivered;
        done.push('补交已接的单');
      }
    }
  }
  const surplus = Object.values(state.inventory.items).filter((item) => item.location === 'warehouse' && (style !== 'natural' || item.kind !== 'component')).slice(0, 2).map((item) => item.id);
  if (surplus.length > 0) {
    const sold = send(domain, state, config, { type: 'SellLowPrice', itemIds: surplus }, today);
    done.push(sold ? '卖闲置' : '卖闲置失败');
    if (sold) state = sold;
  }
  const have = state.inventory.fruits.apple ?? 0;
  const keep = style === 'natural' ? applesFor(config, 4) : 0;
  const qty = style === 'natural' ? Math.max(0, have - keep) : Math.min(have, applesFor(config, 8));
  if (qty > 0) {
    const sold = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty }, today);
    done.push(sold ? '卖果' : '卖果失败');
    if (sold) state = sold;
  }
  if (style === 'natural') {
    const loose = Object.values(state.inventory.items).find((item) => item.kind === 'component' && item.location === 'warehouse');
    const slot = Object.entries(state.machine.slots).find(([, id]) => id === null)?.[0];
    if (loose === undefined && slot !== undefined) {
      const box = [...config.boxes.types].sort((a, b) => a.priceMinor - b.priceMinor)[0];
      if (box !== undefined && state.wallet.cash - state.wallet.frozen >= box.priceMinor) {
        const bought = send(domain, state, config, { type: 'BuyBox', boxTypeId: box.id }, today);
        if (bought) {
          state = bought;
          for (let guard = 0; guard < 90 && state.boxes !== null; guard += 1) {
            const session = state.boxes;
            if (session !== null && (session.status === 'done' || session.revealIndex >= session.entries.length)) {
              const collected = send(domain, state, config, { type: 'CollectBox', boxId: session.boxId }, today);
              if (collected) {
                state = collected;
                done.push('开箱');
              }
              break;
            }
            const ticked = send(domain, state, config, { type: 'Tick', deltaMs: 1000, online: true }, today);
            if (ticked === null) break;
            state = ticked;
          }
        }
      }
    }
    const plugin = Object.values(state.inventory.items).find((item) => item.kind === 'component' && item.location === 'warehouse');
    const openSlot = Object.entries(state.machine.slots).find(([, id]) => id === null)?.[0];
    if (plugin !== undefined && openSlot !== undefined) {
      const installed = send(domain, state, config, { type: 'InstallComponent', itemId: plugin.id, slotId: openSlot }, today);
      if (installed) {
        state = installed;
        done.push('装插件');
      }
    }
    if (state.community.campaign?.status !== 'active') {
      const referrer = Object.values(state.community.members).find((member) => member.inCommunity && member.paidPurchases >= 1);
      if (referrer !== undefined) {
        const published = send(domain, state, config, { type: 'PublishCampaign', referrerId: referrer.id }, today);
        if (published) {
          state = published;
          done.push('老客带新');
        }
      }
    }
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
    const stage = state.tasks.dailies.stage ?? (state.tasks.dailies.legacyOpen ? 'legacy' : 'none');
    if (stageByDay.has(today) === false && STAGES.includes(stage)) stageByDay.set(today, stage);
    for (const card of state.tasks.dailies.cards) {
      if ((metrics[card.template] ?? 0) > card.baseline) {
        violations.push(`${kind} ${today} 分配前的事件被算进新卡 ${card.id}`);
      }
    }
    const stuck = cardsUnplayable(domain, state, config, today);
    if (stuck.length > 0) violations.push(`${kind} ${today} 卡在分配那一刻按实际命令判断做不到 ${stuck.join(',')}`);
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
      stageMode: '阶段为强制',
      stage,
      replenished: replenishedLabels(stagePlan, dayKind),
      actions,
      cards: state.tasks.dailies.legacyOpen ? ['旧日任务'] : state.tasks.dailies.cards.map((card) => card.template),
      completed: state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.template),
      reward: paid,
    });
    assertClean(domain, state, config, `${kind} ${today}`);
    dayEndStates.push(state);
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

function runNatural(domain, config, start) {
  let state = domain.createInitialState({
    sessionId: 'd269-natural',
    seed: [SEED, 9, 3, 4],
    config,
    createdOn: localDate(start),
  });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.growth.introDismissed = true;
  state.tasks.guide = true;
  const days = [];
  for (let index = 0; index < DAYS; index += 1) {
    const today = addDays(start, index);
    state = must(apply(domain, state, config, { type: 'Noop' }, today), '自然分配').state;
    const issued = state.tasks.dailies.cards.map((card) => card.template);
    const acted = operate(domain, state, config, today, 'natural');
    state = acted.state;
    assertClean(domain, state, config, `自然 ${today}`);
    dayEndStates.push(state);
    const completed = state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).length;
    days.push({
      day: today,
      stageMode: '自然',
      stage: state.tasks.dailies.stage ?? (state.tasks.dailies.legacyOpen ? 'legacy' : 'none'),
      cards: issued,
      completed,
      issued: issued.length,
    });
  }
  const growth = state.growth;
  const paidBuyers = Object.keys(growth.paidOpportunities).length;
  const repeatBuyers = Object.values(growth.paidOpportunities).filter((ids) => ids.length >= 2).length;
  let stuck = '14 天里阶段列没有再往前。';
  if (growth.stageR1 === null) stuck = '卡在 R1：开机、卖果、交流、选定目标这几件里，不同的行动还不到 2 种。';
  else if (growth.stageR2 === null) {
    const sample = state.orders.active.map((id) => state.orders.byId[id]).find((order) => order !== undefined);
    const short = (sample?.demands ?? []).filter((demand) => demand.kind === 'fruit' && (state.inventory.fruits[demand.fruitId] ?? 0) < demand.qty).map((demand) => `${demand.fruitId} ${state.inventory.fruits[demand.fruitId] ?? 0}/${demand.qty}`).join('、');
    stuck = `卡在 R2：老客带新 ${growth.campaignBuyerIds.length}/2 已够，复购买家 ${repeatBuyers}/2 已够，付费买家 ${paidBuyers}/5 还差 ${Math.max(0, 5 - paidBuyers)} 位。已接订单每天都交过，库存不够，例如 ${short || '没有缺口'}。日任务阶段因此停在 R2。`;
  }
  else if (growth.stageR3 === null) stuck = `卡在 R3：把整机升到二级（现在 ${growth.machineLevelPeak} 级）、升级一件增强插件到 2 级（现在 ${growth.componentLevelPeak} 级）、试用自己的配装 1 局（现在 ${growth.loadoutSpinIds.length} 局）。这三条要同时达到，日任务阶段才离开 R3。`;
  else if (growth.stageR4 === null) stuck = '卡在 R4：滚动窗口里的产出、售出、销路或本钱还没同时达到。';
  else stuck = '14 天里 R4 已经记下。';
  days.conclusion = stuck;
  return days;
}

const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const domain = await server.ssrLoadModule('/src/domain/index.ts');
  envelope = await server.ssrLoadModule('/src/persistence/envelope.ts');
  const raw = JSON.parse(await (await import('node:fs')).promises.readFile(join(root, 'config/m1.config.json'), 'utf8'));
  const validated = domain.validateConfig(raw);
  if (!validated.ok) throw new Error(validated.errors.join('\n'));
  const start = new Date();
  const startedAt = performance.now();
  const reports = ['new', 'old'].map((kind) => runFile(domain, validated.config, kind, start));
  const natural = runNatural(domain, validated.config, start);
  const elapsedMs = performance.now() - startedAt;
  const violations = reports.flatMap((report) => report.violations);
  if (commitCheckRejections > 0) violations.push(`被提交前校验拒绝的次数 ${commitCheckRejections}`);
  const uncovered = reasons(reports);
  console.log(JSON.stringify({
    seed: SEED,
    stageMode: '阶段为强制',
    replenishedBeforeAssignment: [...REPLENISHED, 'R3 和 R4 另补配装产出余额', '第二位街坊和第二笔待付小篮，用来核对复购和再访人数'],
    days: reports.map((report) => ({
      kind: report.kind,
      days: report.days,
    })),
    violations,
    commitCheckRejections,
    uncovered,
    natural,
  }, null, 2));
  console.log(table(reports).join('\n'));
  let largest = dayEndStates[0];
  let largestBytes = 0;
  for (const state of dayEndStates) {
    const bytes = JSON.stringify(state).length;
    if (bytes > largestBytes) {
      largest = state;
      largestBytes = bytes;
    }
  }
  envelope.checkState(largest, validated.config, largest.schemaVersion);
  const samples = [];
  for (let i = 0; i < 101; i += 1) {
    const t0 = performance.now();
    envelope.checkState(largest, validated.config, largest.schemaVersion);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  console.log(`被提交前校验拒绝的次数 ${commitCheckRejections}`);
  console.log(`commit-check checks ${commitChecks} largest_bytes ${largestBytes} median_ms ${samples[50].toFixed(3)} max_ms ${samples[100].toFixed(3)} long_run_ms ${elapsedMs.toFixed(0)}`);
  console.log('自然跑道');
  for (const day of natural) console.log(`${day.day} ${day.stage} ${day.cards.join(',') || '无卡'} 完成 ${day.completed}/${day.issued}`);
  console.log(natural.conclusion);
  if (violations.length > 0 || uncovered.length > 0) process.exit(1);
} finally {
  await server.close();
}
