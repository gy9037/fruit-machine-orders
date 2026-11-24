// @vitest-environment happy-dom
// #103 修复回归（双模型初审 P1×2、QA P2 与文案项）。证据分类：
// - [合法虚构前置档] 旧配置下真实命令／固定落点产生的进度，降为旧程序 v5／v3 格式；客户记录为构造数据，须过旧配置校验；
// - [注入] MemoryStorage 按键写入失败、MockLockManager 多标签；不代表真实浏览器配额或锁行为；
// - [happy-dom] 渲染与 CSS 规则检查，几何遮挡须由浏览器 QA 复验。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apply, checkInvariants, fruitMigrationHolds, migrateFruitRules, offerOrders } from '../src/domain';
import type { GameState, Order } from '../src/domain';
import { decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { asV3Text, asV5Text, buildLegacy, legacy, legacyDriver, legacySeed, needsRetired, seededStorage, snapshot, withCustomers } from './fruit-103-helpers';
import { bundledLegacyConfigs, newState, sampleConfig, withoutMachineMigration } from './helpers';
import { makeTab, MockLockManager, saveManager, seedStorage, settle as flush } from './t5-helpers';
import { mount } from './t6-helpers';

const config = sampleConfig();
const isBackupKey = (key: string): boolean => key.startsWith(SAVE_KEYS.backupPrefix);

/** 受影响旧档：梁叔记录失去候选身份（v3 迁入的“街坊”），已入群、已了解偏好为梨。 */
function affectedState(): GameState {
  const s = buildLegacy().state;
  const c = s.customers.byId.cu_000001!;
  const state = { ...s, customers: { ...s.customers, byId: { ...s.customers.byId, cu_000001: { ...c, candidateKey: null, name: '街坊' } } } };
  expect(checkInvariants(state, legacy)).toEqual([]);
  return state;
}

// ── P1-1 受影响旧客户档暂缓迁移 ─────────────────────────

describe('#103 修复 P1-1：已入群／已发现退役果偏好、无候选覆盖的旧客户档暂缓迁移 [合法虚构前置档]', () => {
  it('对照：订单来源允许已入群客户回退，仍不授权改写已知退役偏好或越过暂缓保护', () => {
    const s = affectedState();
    const count = (cfg: typeof config): number => {
      const made = offerOrders(s, { ...cfg, orders: { ...cfg.orders, poolCap: 200 } }, 200, s.seq + 1).state;
      return made.orders.offered.map((id) => made.orders.byId[id]!).filter((o: Order) => o.customerId === 'cu_000001').length;
    };
    expect(count(legacy)).toBeGreaterThan(0);
    expect(count(config)).toBeGreaterThan(0); // #255 falls back to joined customers; preference rewriting remains unauthorized.
    expect(fruitMigrationHolds(s, config)).toEqual([{ customerId: 'cu_000001', name: '街坊', fruitId: 'pear' }]);
    expect(migrateFruitRules(s, legacy, config)).toMatchObject({ ok: false });
  });

  it.each([
    ['v5（无候选“街坊”）', () => asV5Text(affectedState())],
    ['v3（真实 v3→v6 链补成无候选）', () => asV3Text(buildLegacy({ pending: false }).state)],
  ])('%s：旧配置下原档合法；新配置解码为 paused，不迁移、不改偏好', (_name, make) => {
    const text = make();
    expect(decodeEnvelope(text, { config: legacy })).toMatchObject({ ok: true, configMigratedFrom: null });
    const decoded = decodeEnvelope(text, { config, legacyConfigs: bundledLegacyConfigs() });
    expect(decoded).toMatchObject({ ok: false, failure: 'paused' });
    if (!decoded.ok) expect(decoded.detail).toContain('四果规则迁移暂缓');
  });

  it('未覆盖但不受影响的旧客户（未了解偏好）继续迁移，保留原偏好、不写偏好同步', () => {
    const text = asV3Text(buildLegacy({ liangDiscovered: false, pending: false }).state);
    const decoded = decodeEnvelope(text, { config, legacyConfigs: bundledLegacyConfigs() });
    if (!decoded.ok) throw new Error(`${decoded.failure} ${decoded.detail}`);
    expect(decoded.state.customers.byId.cu_000001!.preference).toEqual({ fruitId: 'pear', discovered: false, discoveredByVisitId: null });
    expect(decoded.state.flags.fruitRuleMigration!.preferenceUpdates).toEqual([]);
  });

  it('SaveManager：任一槽暂缓即整体 paused，不回落到另一槽，不写任何键、不删除', () => {
    const affected = asV5Text(affectedState(), 9);
    // 另一槽放一份较旧但可正常加载的新规则档：不得悄悄选它。
    const other = new MemoryStorage();
    seedStorage(other, newState(config));
    const olderValid = other.peek(SAVE_KEYS.slotA)!;
    const storage = seededStorage(affected, olderValid);
    const before = snapshot(storage);
    const sm = saveManager(storage);
    const loaded = sm.load();
    expect(loaded).toMatchObject({ kind: 'paused' });
    expect(sm.discardInvalidExcept('B')).toBe(false);
    expect(snapshot(storage)).toEqual(before);
  });

  it('写者与只读页：migration-paused，不认领、不写入；导入、新开被拒；导出两槽原文为原文', async () => {
    const text = asV5Text(affectedState());
    const storage = seededStorage(text);
    const before = snapshot(storage);
    const locks = new MockLockManager();
    const writer = makeTab({ storage, locks, tabId: 'pw' });
    await writer.start();
    expect(writer.status().mode).toBe('migration-paused');
    expect(writer.getState()).toBeNull();
    expect(writer.dispatch({ type: 'Noop' })).toMatchObject({ ok: false });
    expect(writer.startNewGame({ confirmed: true })).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(writer.importSave(asV5Text(buildLegacy({ pending: false }).state))).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(JSON.parse(writer.exportRaw()).slotA).toBe(text);
    const reader = makeTab({ storage, locks, tabId: 'pr' });
    await reader.start();
    expect(reader.status().mode).toBe('migration-paused');
    expect(snapshot(storage)).toEqual(before);
    expect(storage.writes).toBe(0);
  });

  it('导入分支：正常档中导入受影响旧档 → 校验即拒绝，当前两槽不变', async () => {
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'imp' });
    await game.start();
    const before = snapshot(storage);
    expect(game.previewImport(asV5Text(affectedState()))).toMatchObject({ ok: false });
    expect(game.importSave(asV5Text(affectedState()))).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(snapshot(storage)).toEqual(before);
  });

  it('界面：暂缓页说明原因、不提供新开／导入，只给导出原文 [happy-dom]', async () => {
    const h = await mount({ storage: seededStorage(asV5Text(affectedState())) });
    const page = h.text('[data-testid=session-migration-paused]');
    expect(page).toContain('旧规则存档迁移暂缓');
    expect(page).toContain('不会改用另一个较旧的槽位');
    expect(h.root.querySelector('[data-testid=session-migration-paused] [data-action=new-game]')).toBeNull();
    h.click('[data-testid=paused-export-raw]');
    expect(h.downloads.at(-1)!.name).toBe('fruit-machine-raw-slots.json');
  });
});

// ── P1-2 迁移前备份必须先成功 ───────────────────────────

describe('#103 修复 P1-2：迁移前原档备份失败不得认领写入 [合法虚构前置档＋注入]', () => {
  it.each([
    ['有 pending', true],
    ['无 pending', false],
  ])('仅备份键写入失败、槽可写（%s）：进入 migration-backup-failed，两槽原文与 head 不变；预览不可操作', async (_name, pending) => {
    const b = buildLegacy({ pending });
    const storage = seededStorage(b.text);
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const before = snapshot(storage);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'bf' });
    await game.start();
    const st = game.status();
    expect(st.mode).toBe('migration-backup-failed');
    expect(st.fruitMigrationUnsaved).toBe(true);
    expect(st.legacyBackups).toEqual([]);
    // 预览可见但不能经营、不计时、不保存。
    const preview = game.getState()!;
    expect(preview.configId).toBe(config.key);
    expect(preview.machine.pendingSpin === null).toBe(!pending);
    expect(game.dispatch({ type: 'Noop' })).toMatchObject({ ok: false, reason: 'E_MIGRATION_HELD' });
    game.frame(1000, true);
    game.frame(5000, true);
    expect(game.flush()).toBe(false);
    expect(game.retrySave().mode).toBe('migration-backup-failed');
    expect(game.importSave(b.text)).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(game.startNewGame({ confirmed: true })).toMatchObject({ ok: false, outcome: 'not-started' });
    expect(snapshot(storage)).toEqual(before);
    expect(JSON.parse(game.exportRaw()).slotA).toBe(b.text);

    // 重试仍失败：保持原状。
    expect(game.retryMigrationBackup().mode).toBe('migration-backup-failed');
    expect(snapshot(storage)).toEqual(before);

    // 恢复后重试：先写备份，再认领；pending 只补发一次。
    storage.onWrite = null;
    expect(game.retryMigrationBackup().mode).toBe('writer');
    const backups = game.status().legacyBackups;
    expect(backups).toHaveLength(1);
    expect(JSON.parse(storage.peek(backups[0]!.key)!)).toMatchObject({ slotA: b.text, slotB: null });
    const s = game.getState()!;
    expect(s.machine.pendingSpin).toBeNull();
    expect(s.inventory.fruits.peach).toBe(pending ? 1 : 0);
    const completes = (x: GameState): number => x.processedCommands.filter((p) => p.type === 'CompleteSpin').length;
    expect(completes(s)).toBe(completes(b.state) + (pending ? 1 : 0));
    expect(game.status().fruitMigrationUnsaved).toBe(false);
  });

  it('全部写入失败：同样不越过备份；两槽都是旧档时备份包含两槽原文', async () => {
    const b = buildLegacy({ pending: false });
    const older = asV5Text(b.state, 6);
    const storage = seededStorage(older, b.text);
    storage.failWrites = true;
    const before = snapshot(storage);
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'all' });
    await game.start();
    expect(game.status().mode).toBe('migration-backup-failed');
    expect(snapshot(storage)).toEqual(before);
    storage.failWrites = false;
    expect(game.retryMigrationBackup().mode).toBe('writer');
    const key = game.status().legacyBackups[0]!.key;
    expect(JSON.parse(storage.peek(key)!)).toMatchObject({ slotA: older, slotB: b.text });
    // 认领写入覆盖的是较旧一槽；较新的旧档原文仍在另一槽，且两槽原文都在备份中。
    expect(storage.peek(SAVE_KEYS.slotB)).toBe(b.text);
  });

  it('只读页在备份失败期间：只做内存预览，明确未写入，不写任何键 [注入：MockLockManager]', async () => {
    const b = buildLegacy();
    const storage = seededStorage(b.text);
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const locks = new MockLockManager();
    const writer = makeTab({ storage, locks, tabId: 'w' });
    await writer.start();
    expect(writer.status().mode).toBe('migration-backup-failed');
    const before = snapshot(storage);
    const reader = makeTab({ storage, locks, tabId: 'r' });
    await reader.start();
    expect(reader.status()).toMatchObject({ mode: 'readonly', fruitMigrationUnsaved: true });
    expect(snapshot(storage)).toEqual(before);
    await flush();
  });

  it('导入分支：当前档备份键写入失败时，替换结果携带当前两槽原文供下载（既有保护），导入的旧档按迁移落盘', async () => {
    const storage = new MemoryStorage();
    const game = makeTab({ storage, locks: new MockLockManager(), tabId: 'ib' });
    await game.start();
    const current = { slotA: storage.peek(SAVE_KEYS.slotA), slotB: storage.peek(SAVE_KEYS.slotB) };
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const r = game.importSave(buildLegacy({ pending: false }).text);
    expect(r).toMatchObject({ ok: true, outcome: 'committed' });
    if (r.backup === null) throw new Error('应有备份文本');
    expect(r.backup.key).toBeNull();
    expect(JSON.parse(r.backup.text)).toMatchObject(current);
    expect(game.getState()!.configId).toBe(config.key);
  });

  it('界面：备份失败横幅为错误提示，可重试与导出原文；不显示“已更新” [happy-dom]', async () => {
    const storage = seededStorage(buildLegacy().text);
    storage.onWrite = (key) => (isBackupKey(key) ? 'fail' : 'ok');
    const h = await mount({ storage });
    const banner = h.text('[data-testid=banner-migration-backup-failed]');
    expect(banner).toContain('原存档未改动');
    expect(banner).toContain('预览');
    expect(h.root.querySelector('[data-testid=banner-fruit-rules]')).toBeNull();
    h.app.handle('nav', 'recovery');
    expect(h.text('[data-testid=save-fruit-migration]')).toContain('四果规则预览（尚未写入存档');
    expect(h.text('[data-testid=save-fruit-migration]')).not.toContain('已按四果规则更新');
    expect(h.text('[data-testid=legacy-backup-none]')).toContain('未找到迁移前原档备份');
    expect(h.root.querySelector('[data-action=export-save]')).toBeNull();
    storage.onWrite = null;
    h.click('[data-testid=migration-backup-retry]');
    expect(h.game.status().mode).toBe('writer');
    expect(h.text('[data-testid=save-fruit-migration]')).toContain('已按四果规则更新');
  });
});

// ── 备份可发现／导出与只读文案 ──────────────────────────

describe('#103 修复：迁移备份刷新后可发现、可导出，沿三份轮换；只读页说明尚未写入', () => {
  it('刷新（不再迁移）后仍列出并可导出备份；导出包可导入得到同样迁移结果', async () => {
    const b = buildLegacy();
    const storage = seededStorage(b.text);
    const first = makeTab({ storage, locks: new MockLockManager(), tabId: 'f1' });
    await first.start();
    const migrated = first.getState()!;
    first.close();
    const again = makeTab({ storage, locks: new MockLockManager(), tabId: 'f2' });
    await again.start();
    expect(again.status().notices).not.toContain('fruit-rules-migrated');
    expect(again.status().legacyBackupKey).toBeNull();
    const [entry] = again.status().legacyBackups;
    expect(entry).toBeDefined();
    const text = again.exportLegacyBackup(entry!.key)!;
    expect(JSON.parse(text)).toMatchObject({ kind: 'fmo-backup', reason: 'fruit-rules-migration', slotA: b.text });
    const restored = saveManager(new MemoryStorage()).validateImport(text);
    expect(restored).toMatchObject({ ok: true, configMigratedFrom: 'm1@m1-economy-1' });
    if (restored.ok) expect(restored.state.flags.fruitRuleMigration).toEqual(migrated.flags.fruitRuleMigration);
    expect(again.exportLegacyBackup('fmo:v1:backup:nope')).toBeNull();
  });

  it('沿用三份轮换：之后三次导入挤掉迁移备份时不再列出，界面说明未找到', async () => {
    const storage = seededStorage(buildLegacy({ pending: false }).text);
    const h = await mount({ storage });
    expect(h.game.status().legacyBackups).toHaveLength(1);
    const exported = h.game.exportSave()!;
    for (let i = 0; i < 3; i++) expect(h.game.importSave(exported)).toMatchObject({ ok: true });
    expect(h.game.status().legacyBackups).toEqual([]);
    expect(storage.keys().filter(isBackupKey)).toHaveLength(3);
    h.app.handle('nav', 'recovery');
    expect(h.text('[data-testid=legacy-backup-none]')).toContain('已被后续备份轮换挤掉');
  });

  it('只读页的内存迁移：横幅与存档页都写“预览、尚未写入”，金额真实；未了解偏好不泄露 [happy-dom＋注入]', async () => {
    const b = buildLegacy({ liangDiscovered: false });
    const storage = seededStorage(b.text);
    const locks = new MockLockManager();
    let release!: () => void;
    void locks.request('fmo:writer', { mode: 'exclusive', ifAvailable: true }, () => new Promise<void>((r) => (release = r)));
    await flush();
    const h = await mount({ storage, locks });
    expect(h.game.status().mode).toBe('readonly');
    const banner = h.root.querySelector('[data-testid=banner-fruit-rules]')!;
    expect(banner.getAttribute('data-saved')).toBe('false');
    expect(banner.textContent).toContain('四果规则预览，尚未写入存档');
    expect(banner.textContent).toContain(`将释放冻结 ${b.retiredActive.frozenAmount / 100} 币`);
    expect(banner.textContent).not.toMatch(/木瓜|梨/);
    h.app.handle('nav', 'recovery');
    expect(h.text('[data-testid=save-fruit-migration]')).toContain('尚未写入存档');
    // mount 会把界面偏好写入同一存储；这里只核对存档槽、head 与备份键。
    expect(storage.peek(SAVE_KEYS.slotA)).toBe(b.text);
    expect(storage.peek(SAVE_KEYS.slotB)).toBeNull();
    expect(storage.keys().filter(isBackupKey)).toEqual([]);
    release();
  });
});

// ── P2 横幅避让 ─────────────────────────────────────────

describe('#103 修复 P2 → #139：抽屉从横幅下沿开始，手机舞台按横幅以下视口等比缩放 [源码/规则检查，几何由 1280/1440 截图复验]', () => {
  it('所有抽屉 top 取 --banner-h；手机舞台缩放读取扣横幅后的视口；App 实测横幅高度写入变量', async () => {
    const style = readFileSync(join(process.cwd(), 'src/ui/style.css'), 'utf8');
    expect(style).toMatch(/\.drawer \{\s*position: fixed;\s*top: var\(--banner-h, 0px\);/);
    // #139：手机改为固定 1586×992 舞台，外壳高度不再由 CSS 100dvh 计算；
    // 横幅避让由 app.ts 的 --phone-scale 读取「innerHeight − 横幅高度」保证。
    const app = readFileSync(join(process.cwd(), 'src/ui/app.ts'), 'utf8');
    expect(app).toContain('- this.regions.banner.offsetHeight');
    expect(app).toContain("el.style.setProperty('--phone-scale'");
    const phone = readFileSync(join(process.cwd(), 'src/ui/phone.css'), 'utf8');
    expect(phone).toContain('scale(var(--phone-scale, 1))');
    const h = await mount({ storage: seededStorage(buildLegacy().text) });
    h.click('[data-testid=scene-order-note]');
    expect(h.root.querySelector('[data-testid=banner-fruit-rules]')).not.toBeNull();
    expect(h.root.querySelector('.app')!.getAttribute('style') ?? '').toContain('--banner-h');
    // 页签仍在抽屉内且可点击切换（真实遮挡几何由浏览器复验）。
    h.app.handle('phone-tab', 'customers');
    expect(h.root.querySelector('[data-testid=phone-customers]')).not.toBeNull();
  });
});

// ── 真实非空历史权益保护 ────────────────────────────────

describe('#103 修复：真实已完成订单／客户履约历史在迁移中原样保留 [合法虚构前置档：真实命令]', () => {
  it('旧规则下真实交付公开单与梁叔客户单、拒绝、取消、到期后迁移：历史、履约摘要、统计、账本逐项不变', () => {
    const d = legacyDriver(legacySeed());
    const publicSmall = d.s().orders.offered.map(id => d.s().orders.byId[id]!).find(o => o.templateId === 'small')!;
    expect(publicSmall.sourceKind).toBe('public');
    d.spin('apple', 'apple_1', true, 5); d.spin('orange', 'orange_2');
    d.send({ type: 'AcceptOrder', orderId: publicSmall.id }); d.send({ type: 'DeliverOrder', orderId: publicSmall.id });
    d.replace(withCustomers(d.s(), true));
    // 有具名成员后，逐成员调度不再按偏好权重刷中单。这里仍用原来的归属补单造出梁叔的中单，
    // 之后的接单、交付、取消、到期和迁移都走真实命令。
    let state = d.s();
    let customerOrder: Order | undefined;
    for (let i = 0; i < 40 && customerOrder === undefined; i++) {
      const offered = state.orders.offered.map((id) => state.orders.byId[id]!);
      customerOrder = offered.find((o) => o.customerId === 'cu_000001' && o.templateId === 'medium');
      if (customerOrder !== undefined) break;
      for (const o of offered) {
        const rejected = apply(state, { type: 'RejectOrder', orderId: o.id, meta: { sessionId: state.sessionId, seq: state.lastCommandSeq + 1 } }, { config: legacy });
        if (!rejected.ok) throw new Error(`${rejected.reason} ${rejected.detail ?? ''}`);
        state = rejected.state;
      }
      state = offerOrders(state, legacy, legacy.orders.poolCap, state.seq + 1).state;
    }
    if (customerOrder === undefined) throw new Error('未生成梁叔客户单');
    d.replace(state);
    const small = d.s().orders.offered.map((id) => d.s().orders.byId[id]!).find((o) => o.templateId === 'small');
    // 备货：梨 25、西瓜 20、苹果 100、橘子 25（固定落点、真实开奖）。
    d.spin('bell', 'bell_2');
    d.spin('watermelon', 'watermelon_2');
    d.spin('apple', 'apple_1', true, 5);
    d.spin('orange', 'orange_2');
    d.send({ type: 'AcceptOrder', orderId: customerOrder.id });
    d.send({ type: 'DeliverOrder', orderId: customerOrder.id });
    expect(d.s().orders.byId[publicSmall.id]!.status).toBe('delivered');
    // 取消一张、让一张到期（真实计时）。
    const next = (): Order => d.s().orders.byId[d.s().orders.offered[0]!]!;
    if (d.s().orders.offered.length === 0) d.tick(90_000);
    const toCancel = next();
    d.send({ type: 'AcceptOrder', orderId: toCancel.id });
    d.send({ type: 'CancelOrder', orderId: toCancel.id });
    if (d.s().orders.offered.length === 0) d.tick(90_000);
    const toExpire = next();
    d.send({ type: 'AcceptOrder', orderId: toExpire.id });
    d.tick(toExpire.durationMs + 1000);

    const before = d.s();
    expect(before.orders.byId[customerOrder.id]).toMatchObject({ status: 'delivered', sourceKind: 'customer', customerId: 'cu_000001' });
    expect(before.orders.byId[customerOrder.id]!.demands.some((x) => x.kind === 'fruit' && x.fruitId === 'pear')).toBe(true);
    expect(before.customers.byId.cu_000001!.fulfillment).toEqual({ deliveredOrders: 1, firstDeliveredOrderId: customerOrder.id, lastDeliveredOrderId: customerOrder.id });
    const statuses = new Set(before.orders.history.map((id) => before.orders.byId[id]!.status));
    for (const s of ['delivered', 'rejected', 'cancelled', 'expired']) expect(statuses).toContain(s);
    expect(before.stats.ordersDelivered).toBeGreaterThanOrEqual(1);

    const decoded = decodeEnvelope(asV5Text(before), { config, legacyConfigs: bundledLegacyConfigs() });
    if (!decoded.ok) throw new Error(`${decoded.failure} ${decoded.detail}`);
    const after = decoded.state;
    expect(checkInvariants(after, config)).toEqual([]);
    expect(after.orders.history).toEqual(before.orders.history);
    for (const id of before.orders.history) expect(after.orders.byId[id]).toEqual(before.orders.byId[id]);
    expect(after.customers.byId.cu_000001!.fulfillment).toEqual(before.customers.byId.cu_000001!.fulfillment);
    expect(after.customers.byId.cu_000001!.joined).toEqual(before.customers.byId.cu_000001!.joined);
    expect(after.customers.byId.cu_000001!.preference.fruitId).toBe('papaya');
    expect(after.customers.visits).toEqual(before.customers.visits);
    expect(after.stats).toEqual(before.stats);
    expect(after.wallet.cash).toBe(before.wallet.cash);
    expect(withoutMachineMigration(after).inventory).toEqual(withoutMachineMigration(before).inventory);
    expect(after.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
    const withdrawn = after.flags.fruitRuleMigration!.withdrawnOrders.map((o) => o.id);
    for (const id of withdrawn) expect(needsRetired(before.orders.byId[id]!)).toBe(true);
  });
});
