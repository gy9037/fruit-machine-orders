// #269 长跑：固定种子，新档和旧档各 14 个游戏日。
// 用法：node scripts/dailies-269.mjs
// 违规（同一天重抽、重复发奖、不可行的卡、单日奖励超过阶段上限）必须为空。

import { createServer } from 'vite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEED = 2690014;
const DAYS = 14;

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(start, offset) {
  const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
  return localDate(date);
}

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = Math.imul(value ^ (value >>> 15), value | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function must(result, label) {
  if (result?.ok) return result;
  throw new Error(`${label} 失败：${result?.reason ?? result?.failure ?? 'unknown'} ${result?.detail ?? ''}`);
}

function send(domain, state, config, body, today) {
  const result = domain.apply(state, { ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today });
  return result.ok ? result.state : null;
}

function capFor(stage) {
  return stage === 'R1' ? 3 : stage === 'R2' ? 6 : 9;
}

function prepare(domain, config, kind) {
  const state = domain.createInitialState({ sessionId: `d269-${kind}`, seed: [SEED, kind === 'new' ? 1 : 2, 3, 4], config, createdOn: localDate(new Date()) });
  state.firstRepair = { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 };
  state.flags.firstUpgradeCompleted = true;
  state.flags.tutorialItemId = null;
  state.inventory.items = {};
  state.counters.item = 0;
  state.growth.introDismissed = true;
  state.growth.legacyLifetime = kind === 'old';
  state.tasks.dailies.legacyOpen = kind === 'old';
  state.tasks.guide = true;
  for (const id of Object.keys(state.inventory.fruits)) state.inventory.fruits[id] = kind === 'old' ? 12 : 40;
  state.wallet.cash = state.ledgerOpeningCash = 8_000;
  state.ledger = [];
  return state;
}

function snapshotCards(state) {
  return state.tasks.dailies.cards.map((card) => `${card.id}:${card.template}:${card.target}:${card.goal}`).join('|');
}

function runFile(domain, config, kind, start) {
  let state = prepare(domain, config, kind);
  const rand = mulberry32(SEED + (kind === 'old' ? 17 : 0));
  const days = [];
  const violations = [];
  const seenClaims = new Set();
  for (let index = 0; index < DAYS; index++) {
    const today = addDays(start, index);
    const idle = index === 3;
    const poor = index === 7;
    if (poor) {
      state.wallet.cash = state.wallet.frozen;
      state.ledgerOpeningCash = state.wallet.cash;
      state.ledger = [];
      if (state.machine.credit !== null) state.machine.credit = { value: { num: 0, den: 1 } };
    }
    const before = structuredClone(state);
    state = must(domain.apply(state, { type: 'Noop', meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today }), '分配').state;
    const assigned = snapshotCards(state);
    const stage = state.tasks.dailies.stage ?? (state.tasks.dailies.legacyOpen ? 'legacy' : 'none');
    if (state.tasks.dailies.cards.length > 0 && !domain.dailySetFits(before, config, state.tasks.dailies.cards.map((card) => ({ template: card.template, target: card.target })))) {
      violations.push(`${kind} ${today} 发出了当时做不到的卡 ${assigned}`);
    }
    if (!idle && !poor) {
      const spins = 1 + Math.floor(rand() * 3);
      for (let n = 0; n < spins; n++) {
        const funded = send(domain, state, config, { type: 'InsertCoins', amountMinor: 300 }, today);
        if (funded === null) break;
        state = funded;
        const bet = send(domain, state, config, { type: 'SetBet', symbolId: 'apple', amount: 1 }, today);
        if (bet === null) break;
        state = bet;
        const started = send(domain, state, config, { type: 'StartSpin' }, today);
        if (started === null || started.machine.pendingSpin === null) break;
        const spinId = started.machine.pendingSpin.spinId;
        state = send(domain, started, config, { type: 'CompleteSpin', spinId }, today) ?? started;
      }
      const apples = state.inventory.fruits.apple ?? 0;
      if (apples > 1) {
        const qty = Math.max(1, Math.min(apples - 1, 4 + Math.floor(rand() * 20)));
        state = send(domain, state, config, { type: 'SellFruit', fruitId: 'apple', qty }, today) ?? state;
      }
    }
    const again = domain.rollDailies(state, today, config);
    if (snapshotCards(again) !== snapshotCards(state) || again.tasks.dailies.seed?.s?.join(',') !== state.tasks.dailies.seed?.s?.join(',')) {
      violations.push(`${kind} ${today} 同一天重抽`);
    }
    let paid = 0;
    const rewardIds = [
      ...state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.id),
      ...state.tasks.legacyDailyPending.map((row) => `legacy-daily:${row.day}:${row.taskId}`),
    ];
    if (!idle) {
      for (const taskId of rewardIds) {
        const claim = domain.apply(state, { type: 'ClaimTask', taskId, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config, today });
        if (!claim.ok) continue;
        if (seenClaims.has(`${kind}:${taskId}:${state.tasks.dailies.day ?? today}`)) violations.push(`${kind} ${today} 重复发奖 ${taskId}`);
        seenClaims.add(`${kind}:${taskId}:${claim.state.tasks.dailies.day ?? today}`);
        const coins = (claim.state.wallet.cash - state.wallet.cash) / config.currency.moneyScale;
        paid += coins;
        state = claim.state;
        const replay = domain.apply(state, { type: 'ClaimTask', taskId, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq } }, { config, today });
        if (replay.ok && replay.state.wallet.cash !== state.wallet.cash) violations.push(`${kind} ${today} 重放又发了 ${taskId}`);
      }
    }
    const cap = stage === 'legacy' || stage === 'none' ? 68 : capFor(stage);
    if (paid > cap) violations.push(`${kind} ${today} 奖励 ${paid} 超过上限 ${cap}`);
    const cardCap = state.tasks.dailies.cards.reduce((sum, card) => sum + card.rewardCoins, 0);
    if (stage !== 'legacy' && stage !== 'none' && cardCap > cap) violations.push(`${kind} ${today} 发卡奖励 ${cardCap} 超过上限 ${cap}`);
    days.push({
      day: today,
      stage,
      cards: state.tasks.dailies.legacyOpen ? state.tasks.daily.claimed : state.tasks.dailies.cards.map((card) => card.template),
      completed: state.tasks.dailies.cards.filter((card) => domain.dailyMetric(state, card.template) >= card.goal).map((card) => card.template),
      reward: paid,
    });
    const broken = domain.checkInvariants(state, config);
    if (broken.length > 0) throw new Error(`${kind} ${today} 不变量：\n${broken.join('\n')}`);
  }
  return { kind, days, violations };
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
  console.log(JSON.stringify({ seed: SEED, reports, violations }, null, 2));
  if (violations.length > 0) process.exit(1);
} finally {
  await server.close();
}
