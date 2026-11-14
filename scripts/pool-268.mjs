// #268 满池真实运行。用领域层按固定种子跑 48 小时有效经营，中间夹一段离线。
// 12 小时需求会占满共享池。不用旧的 3 分钟容量结论。
// 用法：node scripts/pool-268.mjs

import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOUR = 3_600_000;
const SEED = [268, 14, 1, 1];

function joinNamed(domain, state, config, count) {
  const next = structuredClone(state);
  for (let i = 0; i < count; i++) {
    const candidate = config.customers.candidates[i];
    const id = `cu_${String(i + 1).padStart(6, '0')}`;
    const visitId = `vs_${String(i + 1).padStart(6, '0')}`;
    next.customers.byId[id] = {
      id,
      candidateKey: candidate.key,
      name: candidate.name,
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

function poolUsed(domain, state, config) {
  return domain.poolUsed(state, config);
}

function unresolved(state, memberId, businessAt) {
  return Object.values(state.community.opportunities).filter((opp) => {
    if (opp.memberId !== memberId || opp.legacy) return false;
    if (opp.status === 'pending' || opp.status === 'accepted') return true;
    return opp.status === 'rejected' && !opp.serviceRecorded && opp.blockedUntilBusinessMs !== null && businessAt < opp.blockedUntilBusinessMs;
  }).length;
}

async function main() {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
  });
  try {
    const domain = await server.ssrLoadModule('/src/domain/index.ts');
    const raw = JSON.parse(readFileSync(join(root, 'config/m1.config.json'), 'utf8'));
    const validated = domain.validateConfig(raw);
    if (!validated.ok) throw new Error(validated.errors.join('\n'));
    const config = validated.config;
    let state = domain.createInitialState({ sessionId: 'pool-268', seed: SEED, config, createdOn: '2026-11-14' });
    state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
    for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 20;
    state = joinNamed(domain, state, config, 6);
    for (let i = 0; i < 8; i++) {
      const added = domain.addOrdinaryMember(state, { kind: 'fixture', name: `街坊${i + 1}` });
      if (!added.ok) throw new Error(added.reason);
      state = added.state;
    }
    const offers = { reservation: 0, ordinary: 0, campaign: 0, revisit: 0 };
    const seen = new Set();
    let fullMs = 0;
    let expired = 0;
    let penalized = 0;
    let waived = 0;
    const memberSnap = new Map();
    const violations = [];
    const lastOffer = new Map();
    const note = (current, stepMs, offline) => {
      for (const opp of Object.values(current.community.opportunities)) {
        if (!seen.has(opp.id)) {
          seen.add(opp.id);
          offers[opp.kind] = (offers[opp.kind] ?? 0) + 1;
          const prev = lastOffer.get(opp.memberId);
          if (!opp.legacy && prev !== undefined && opp.visibleAtBusinessMs - prev < domain.COMMUNITY_PILOT.repeatCooldownMs) {
            violations.push(`${opp.memberId} 两次机会只隔 ${opp.visibleAtBusinessMs - prev}ms`);
          }
          if (!opp.legacy) lastOffer.set(opp.memberId, opp.visibleAtBusinessMs);
        }
        if (opp.status === 'expired') expired += 0;
      }
      if (!offline && poolUsed(domain, current, config) >= config.orders.poolCap) fullMs += stepMs;
      for (const member of Object.values(current.community.members)) {
        if (unresolved(current, member.id, current.growth.businessMs) > 1) {
          violations.push(`${member.id} 同时有多个未决机会`);
        }
      }
    };
    const seenExpired = new Set();
    const countTerminals = (current) => {
      for (const opp of Object.values(current.community.opportunities)) {
        if (opp.status === 'expired' && !seenExpired.has(opp.id)) {
          seenExpired.add(opp.id);
          expired += 1;
        }
      }
    };
    const account = (current) => {
      for (const [id, member] of Object.entries(current.community.members)) {
        const before = memberSnap.get(id) ?? { points: 0, misses: 0 };
        const added = member.misses.length - before.misses;
        if (added > 0) {
          const charged = Math.max(0, member.dissatisfaction - before.points);
          penalized += Math.min(added, charged);
          waived += Math.max(0, added - charged);
        }
        memberSnap.set(id, { points: member.dissatisfaction, misses: member.misses.length });
      }
    };
    domain.recordCommunityOffers(true);
    note(state, 0, false);
    account(state);
    for (let hour = 0; hour < 48; hour++) {
      if (hour === 12) {
        const before = state.growth.businessMs;
        const pending = Object.values(state.community.opportunities).find((opp) => opp.status === 'pending');
        const leftBefore = pending ? pending.pendingExpiresAtBusinessMs - before : null;
        state = domain.fastForward(state, config, 24 * HOUR, false);
        if (state.growth.businessMs !== before) violations.push('离线推进了经营时钟');
        if (pending) {
          const leftAfter = pending.pendingExpiresAtBusinessMs - state.growth.businessMs;
          if (leftAfter !== leftBefore) violations.push('离线改变了需求剩余时间');
        }
        continue;
      }
      state = domain.fastForward(state, config, HOUR, true);
      note(state, HOUR, false);
      countTerminals(state);
      account(state);
    }
    const dist = { 0: 0, 1: 0, 2: 0, 3: 0 };
    let left = 0;
    for (const member of Object.values(state.community.members)) {
      dist[member.dissatisfaction] = (dist[member.dissatisfaction] ?? 0) + 1;
      if (!member.inCommunity) left += 1;
    }
    const sequence = domain.communityOfferMarks();
    let runKind = '';
    let run = 0;
    let prevAt = -1;
    let prevBoth = false;
    for (const mark of sequence) {
      const both = mark.reservationReady && mark.ordinaryReady;
      const line = `${String(mark.at / 1000).padStart(8, ' ')}s  ${mark.kind.padEnd(12)} ${mark.memberId}  预约预算 ${mark.reservationBudget}  普通预算 ${mark.ordinaryBudget}`;
      console.log(line);
      if (mark.kind === runKind && mark.at === prevAt) run += 1;
      else { runKind = mark.kind; run = 1; }
      const cap = mark.kind === 'reservation' ? config.orders.refillCount : 1;
      if (both && prevBoth && mark.kind === runKind && run > 1) violations.push(`两边都有预算时连续 ${run} 张 ${mark.kind}`);
      if (run > cap) violations.push(`连续 ${run} 张 ${mark.kind}，超过一个窗口的 ${cap}`);
      prevAt = mark.at;
      prevBoth = both;
    }
    const uniqueViolations = [...new Set(violations)];
    const report = {
      seed: SEED.join(','),
      businessHours: state.growth.businessMs / HOUR,
      offers,
      fullPoolHours: fullMs / HOUR,
      expired,
      penalized,
      waived,
      dissatisfaction: dist,
      left,
      members: Object.keys(state.community.members).length,
      openDemands: Object.values(state.community.opportunities).filter((opp) => opp.status === 'pending').length,
      violations: uniqueViolations,
    };
    console.log(JSON.stringify(report, null, 2));
    if (report.fullPoolHours <= 0) throw new Error('池没有被占满');
    if (report.expired <= 0) throw new Error('没有需求到期');
    if (uniqueViolations.length > 0) throw new Error(uniqueViolations.join('\n'));
    console.log(JSON.stringify(campaignScene(domain, config), null, 2));
  } finally {
    await server.close();
  }
}

function campaignScene(domain, config) {
  let state = domain.createInitialState({ sessionId: 'pool-268-campaign', seed: SEED, config, createdOn: '2026-11-14' });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = 80;
  state.wallet.cash = state.ledgerOpeningCash = 100_000;
  state.ledger = [];
  state = joinNamed(domain, state, config, 4);
  state = domain.ensureNamedMember(state, 'cu_000001');
  state.community.members.cu_000001.paidPurchases = 1;
  for (let seed = 1; seed < 5000; seed++) {
    const rng = domain.createRng([seed, 9, 9, 9]);
    if (domain.nextInt(rng, 10_000).value < 7000) {
      state.community.inviteRng = domain.createRng([seed, 9, 9, 9]);
      break;
    }
  }
  const beforeCash = state.wallet.cash;
  const beforeApple = state.inventory.fruits.apple;
  const published = domain.apply(state, { type: 'PublishCampaign', referrerId: 'cu_000001', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config });
  if (!published.ok) throw new Error(published.detail ?? published.reason);
  state = published.state;
  const fee = beforeCash - state.wallet.cash;
  state = domain.fastForward(state, config, 1000);
  state = domain.offerOrders(state, config, config.orders.poolCap, state.seq).state;
  state = domain.fastForward(state, config, 480_000);
  const offlineAt = state.growth.businessMs;
  state = domain.fastForward(state, config, 24 * HOUR, false);
  if (state.growth.businessMs !== offlineAt) throw new Error('活动场景的离线推进了经营时钟');
  state = domain.fastForward(state, config, 60_000);
  const pending = Object.values(state.community.opportunities).find((opp) => opp.kind === 'campaign' && opp.status === 'pending');
  if (pending !== undefined) {
    const sold = domain.apply(state, { type: 'FulfillCommunityBasket', opportunityId: pending.id, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config });
    if (sold.ok) state = sold.state;
  }
  const campaign = state.community.campaign;
  const accepted = Object.values(state.community.members).filter((member) => member.originKind === 'campaign').length;
  const coupons = Object.values(state.community.opportunities).filter((opp) => opp.kind === 'campaign');
  const inviteAtMs = (campaign?.sentAtBusinessMs ?? []).map((time) => time - (campaign?.startedAtBusinessMs ?? 0));
  const grid = [0, 120_000, 240_000, 360_000];
  const timing = inviteAtMs.some((time, index) => !grid.includes(time) || (index > 0 && time - inviteAtMs[index - 1] < 120_000))
    ? ['邀请时点不在 120 秒格上']
    : [];
  return {
    scene: 'campaign-while-full',
    feeMinor: fee,
    reservedAfterPublish: 6,
    inviteAtMs,
    invitesSent: campaign?.invitesSent ?? coupons.length,
    accepted,
    deferredInvites: campaign?.deferredInvites ?? 0,
    campaignStatus: campaign?.status ?? 'none',
    firstOrders: coupons.filter((opp) => opp.status === 'delivered').length,
    couponsExpired: coupons.filter((opp) => opp.status === 'expired').length,
    reservedNow: domain.reservedFruit(state, 'apple'),
    appleDelta: state.inventory.fruits.apple - beforeApple,
    cashDelta: state.wallet.cash - beforeCash,
    offlineHeldBusinessMs: true,
    violations: [...((campaign?.deferredInvites ?? 0) > 0 ? [] : ['满池时邀请没有等待']), ...timing],
  };
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
