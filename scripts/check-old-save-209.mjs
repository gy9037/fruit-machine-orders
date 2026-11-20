// #209：已达成 R4 的 v18 存档换到新包。先在旧版地址确认能读，再把同一份键值放进新版地址。
// 用法：node scripts/check-old-save-209.mjs <旧版地址> <新版地址> <输出目录>
// 两个地址可以是同一份构建；真的旧包对照由调用方换地址。

import { createServer } from 'vite';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { playDay, teach } from './growth-pursue-269.mjs';

const [oldUrl, newUrl, outArg] = process.argv.slice(2);
if (!oldUrl || !newUrl || !outArg) {
  console.error('用法: node scripts/check-old-save-209.mjs <旧版地址> <新版地址> <输出目录>');
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(outArg);

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shift(iso, offset) {
  const [year, month, day] = iso.split('-').map(Number);
  return localDate(new Date(year, month - 1, day + offset));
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

function prefs() {
  return {
    ui: JSON.stringify({ highContrast: false, showLampMultipliers: false, prologueSeen: true, music: 'off' }),
    guide: JSON.stringify({ done: true, skipped: true }),
    settings: JSON.stringify({ volume: 0, muted: true, reducedMotion: true }),
  };
}

function toV18(envelope, state, id) {
  const copy = structuredClone(state);
  copy.schemaVersion = 18;
  delete copy.growth.stageNoticesSeen;
  const env = envelope.buildEnvelope(copy, {
    seq: Math.max(1, copy.seq),
    savedAt: Date.now(),
    gameVersion: '0.0.0',
    writer: { writerId: id, writerGeneration: 1 },
  });
  if (env.schemaVersion !== 18) throw new Error('信封不是 v18');
  const payload = JSON.parse(env.payload);
  if (payload.schemaVersion !== 18) throw new Error('payload 不是 v18');
  if (Object.hasOwn(payload.growth, 'stageNoticesSeen')) throw new Error('v18 存档不该带 stageNoticesSeen');
  if (payload.growth.stageR4 === null) throw new Error('v18 存档没有 R4');
  return {
    slot: JSON.stringify(env),
    head: JSON.stringify({ slot: 'A', seq: env.seq }),
    ...prefs(),
    claimed: copy.growth.claimedFamilies.includes('retail-v1:R4'),
    cash: copy.wallet.cash,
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
    const today = '2026-11-14';
    let path = domain.createInitialState({
      sessionId: 'growth-209-v18', seed: [2690021, 1, 12, 4], config, createdOn: today,
    });
    let pathToday = today;
    const plan = { focus: 'goals', spins: 12, insert: 800, visits: 8, boxes: true, plugin: true, upgrade: true, campaign: true, seconds: 150, sell: 'some', claim: false };
    const act = (state, body) => {
      const result = domain.apply(state, {
        ...body, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 },
      }, { config, today: pathToday });
      if (!result.ok) return null;
      const checked = envelope.checkState(result.state, config, result.state.schemaVersion);
      if (!checked.ok) return null;
      return result.state;
    };
    path = teach(domain, path, config, pathToday, act);
    for (let index = 0; index < 21 && path.growth.stageR4 === null; index += 1) {
      pathToday = shift(today, index);
      path = playDay(domain, path, config, pathToday, plan, act);
    }
    if (path.growth.stageR4 === null) throw new Error('真实命令没有走到 R4');
    if (path.growth.claimedFamilies.includes('retail-v1:R4')) throw new Error('未领档不该已经领过 R4');
    const violations = domain.checkInvariants(path, config);
    if (violations.length > 0) throw new Error(violations.join('\n'));
    const unclaimed = toV18(envelope, path, 'v18-unclaimed');
    const claimedState = act(path, { type: 'ClaimGrowthReward', stage: 'R4' });
    if (claimedState === null || !claimedState.growth.claimedFamilies.includes('retail-v1:R4')) throw new Error('R4 奖励没有领上');
    if (claimedState.wallet.cash - path.wallet.cash !== domain.GROWTH_PILOT.rewards.R4 * config.currency.moneyScale) {
      throw new Error('领奖金额不是试跑的 R4 奖励');
    }
    const claimed = toV18(envelope, claimedState, 'v18-claimed');
    console.log(`造档完成 未领钱=${unclaimed.cash} 已领钱=${claimed.cash} 奖励币=${domain.GROWTH_PILOT.rewards.R4}`);
    return { unclaimed, claimed, rewardCoins: domain.GROWTH_PILOT.rewards.R4 };
  } finally {
    await server.close();
  }
}

async function openSave(browser, url, save, label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript((seed) => {
    if (localStorage.getItem('fmo-209-old-seeded') === '1') return;
    localStorage.setItem('fmo-209-old-seeded', '1');
    localStorage.setItem('fmo:v1:slotA', seed.slot);
    localStorage.setItem('fmo:v1:head', seed.head);
    localStorage.setItem('fmo:v1:ui', seed.ui);
    localStorage.setItem('fmo:v1:guide', seed.guide);
    localStorage.setItem('fmo:v1:settings', seed.settings);
  }, save);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error(label, error));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=quick-order-overlay], [data-testid=session-too-new]', { timeout: 20000 });
  if (await page.locator('[data-testid=session-too-new]').count()) throw new Error(`${label} 拒载了这份 v18 存档`);
  await page.waitForTimeout(200);
  return { context, page };
}

async function readFacts(page) {
  const wallet = (await page.locator('[data-testid=global-wallet] .num').innerText()).replace(/\s+/g, '');
  await page.locator('[data-testid=quick-order-overlay]').click();
  await page.locator('[data-action=task-tab][data-arg=growth]').click();
  await page.waitForSelector('[data-testid=growth-stage][data-stage=R4]', { timeout: 5000 });
  const row = page.locator('[data-testid=growth-stage][data-stage=R4]');
  const text = (await row.innerText()).replace(/\s+/g, ' ');
  if (!text.includes('生意有起色') && !text.includes('已永久记下')) throw new Error(`任务页看不到 R4：${text}`);
  const claimed = text.includes('已领取');
  const claimable = await row.locator('[data-action=growth-claim]').count();
  await page.locator('[data-testid=quick-orders-close]').click();
  await page.waitForTimeout(100);
  return { wallet, claimed, claimable: claimable > 0, text };
}

function sameReward(a, b) {
  return a.wallet === b.wallet && a.claimed === b.claimed && a.claimable === b.claimable;
}

function report(line, ok) {
  console.log(`${ok ? '通过' : '失败'} ${line}`);
  if (!ok) throw new Error(line);
}

const saves = await buildSaves();
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'v18-unclaimed.json'), saves.unclaimed.slot);
writeFileSync(join(outDir, 'v18-claimed.json'), saves.claimed.slot);
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const failures = [];

try {
  for (const [name, save] of [['未领', saves.unclaimed], ['已领', saves.claimed]]) {
    const old = await openSave(browser, oldUrl, save, `${name}旧版`);
    let oldFacts;
    try {
      const first = await readFacts(old.page);
      report(`${name} 旧版读取 钱=${first.wallet} R4=${first.claimed ? '已领' : '未领'}`, first.claimed === save.claimed);
      await old.page.screenshot({ path: join(outDir, `${name}-1-old.png`), type: 'png' });
      await old.page.reload({ waitUntil: 'domcontentloaded' });
      await old.page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
      const second = await readFacts(old.page);
      report(`${name} 旧版刷新 钱=${second.wallet} R4=${second.claimed ? '已领' : '未领'}`, sameReward(first, second));
      oldFacts = second;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await old.page.screenshot({ path: join(outDir, `${name}-old-failed.png`), type: 'png' }).catch(() => {});
      await old.context.close();
      continue;
    }
    await old.context.close();

    const newer = await openSave(browser, newUrl, save, `${name}新版`);
    try {
      await newer.page.waitForSelector('[data-testid=growth-stage-notice]', { timeout: 5000 });
      const noticeTitle = (await newer.page.locator('[data-testid=growth-stage-notice-title]').innerText()).replace(/\s+/g, '');
      const noticeVisible = await newer.page.evaluate(() => {
        const card = document.querySelector('[data-testid=growth-stage-notice]');
        if (!(card instanceof HTMLElement)) return false;
        const style = getComputedStyle(card);
        const box = card.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 2 && box.height > 2;
      });
      if (!noticeVisible || noticeTitle !== '第一阶段完成·零售站稳了') {
        throw new Error(`${name} 完成卡不可见或标题不对：${noticeTitle}`);
      }
      await newer.page.screenshot({ path: join(outDir, `${name}-2-new-notice.png`), type: 'png' });
      const loaded = await readFacts(newer.page);
      report(`${name} 新版弹卡 钱=${loaded.wallet} R4=${loaded.claimed ? '已领' : '未领'}`, sameReward(loaded, oldFacts));
      if (await newer.page.locator('[data-testid=growth-stage-notice]').count() === 0) throw new Error(`${name} 读完任务页后完成卡没回来`);
      await newer.page.locator('[data-testid=growth-stage-ack]').click();
      await newer.page.waitForFunction(() => document.querySelector('[data-testid=growth-stage-notice]') === null);
      await newer.page.reload({ waitUntil: 'domcontentloaded' });
      await newer.page.waitForSelector('[data-testid=quick-order-overlay]', { timeout: 20000 });
      await newer.page.waitForTimeout(200);
      const afterAck = await newer.page.locator('[data-testid=growth-stage-notice]').count();
      const walletAfter = (await newer.page.locator('[data-testid=global-wallet] .num').innerText()).replace(/\s+/g, '');
      report(`${name} 知道了并刷新 不再弹 钱=${walletAfter}`, afterAck === 0 && walletAfter === oldFacts.wallet);
      await newer.page.screenshot({ path: join(outDir, `${name}-3-new-acked-reload.png`), type: 'png' });
      if (!save.claimed) {
        await newer.page.locator('[data-testid=quick-order-overlay]').click();
        await newer.page.locator('[data-action=task-tab][data-arg=growth]').click();
        const before = Number(walletAfter.replace(/,/g, ''));
        await newer.page.locator('[data-testid=growth-stage][data-stage=R4] [data-action=growth-claim]').click();
        await newer.page.waitForFunction(() => document.querySelector('[data-testid=growth-stage][data-stage=R4] [data-action=growth-claim]') === null);
        const walletPaid = (await newer.page.locator('[data-testid=global-wallet] .num').innerText()).replace(/\s+/g, '');
        const after = Number(walletPaid.replace(/,/g, ''));
        const row = (await newer.page.locator('[data-testid=growth-stage][data-stage=R4]').innerText()).replace(/\s+/g, ' ');
        report(`${name} 领取 R4 钱 ${walletAfter}→${walletPaid} 按钮消失`, after - before === saves.rewardCoins && row.includes('已领取'));
        await newer.page.screenshot({ path: join(outDir, `${name}-4-claimed.png`), type: 'png' });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
      await newer.page.screenshot({ path: join(outDir, `${name}-new-failed.png`), type: 'png' }).catch(() => {});
    } finally {
      await newer.context.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('旧档换包脚本通过');
