// Astra #120 收尾增量；全部为合法合成前态／MemoryStorage 故障，不是自然获取或浏览器证据。
import { describe, expect, it } from 'vitest';
import type { Command, GameState } from '../src/domain';
import type { CommandBody } from '../src/app/game';
import { apply, checkInvariants, upgradePlan } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { newState, sampleConfig } from './helpers';
import { driver, itemId, withItems } from './t4-helpers';
import { makeTab, MockLockManager, seedStorage, settle } from './t5-helpers';

const config = sampleConfig();
const assets = (s: GameState) => ({ wallet: s.wallet, machine: s.machine, inventory: s.inventory, ledger: s.ledger, rng: s.rng });
const part = (defId: string, level: number, slot?: string) => ({ defId, upgrade: { pathId: defId, level }, ...(slot ? { slot } : {}) });

describe('#120 既有合同的具体装拆路径 [Store＋合法前置档]', () => {
  it('A：增产→节能→苹果；拒绝卸增产，原子同槽替换成功；逆序拆空保级与尾数', () => {
    const start = withItems(newState(config), config, [part('bulk', 1), part('efficiency', 2), part('apple_focus', 3), part('bulk', 2)]);
    start.machine.credit = { value: { num: 291, den: 5 } }; // 定向尾数前态，非投币来源证明。
    const d = driver(config, start);
    const total = start.wallet.cash * 5 + 291;
    for (const n of [1, 2, 3]) d.ok({ type: 'InstallComponent', itemId: itemId(n), slotId: `slot_${n}` });
    const before = assets(d.s());
    expect(d.send({ type: 'UninstallComponent', slotId: 'slot_1' })).toMatchObject({ ok: false, reason: 'E_RTP_CAP', detail: 'apple × 1' });
    expect(assets(d.s())).toEqual(before);
    d.ok({ type: 'InstallComponent', itemId: itemId(4), slotId: 'slot_1' });
    expect(d.s().inventory.items[itemId(1)]).toMatchObject({ location: 'warehouse', upgrade: { pathId: 'bulk', level: 1 } });
    // 替回原父组合，再沿合法逆序逐件拆空。
    d.ok({ type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' });
    for (const slotId of ['slot_3', 'slot_2', 'slot_1']) d.ok({ type: 'UninstallComponent', slotId });
    expect(Object.values(d.s().machine.slots)).toEqual([null, null, null]);
    expect(Object.values(d.s().inventory.items).map((i) => [i.location, i.upgrade!.level])).toEqual([['warehouse', 1], ['warehouse', 2], ['warehouse', 3], ['warehouse', 2]]);
    expect(d.s().machine.credit!.value).toEqual({ num: 1, den: 5 });
    expect(d.s().wallet.cash * 5 + 1).toBe(total);
  });

  it('B：苹果→西瓜→节能；两个导向均不能先卸，先卸节能再逆序拆空', () => {
    const d = driver(config, withItems(newState(config), config, [part('apple_focus', 3), part('watermelon_focus', 3), part('efficiency', 2)]));
    for (const n of [1, 2, 3]) d.ok({ type: 'InstallComponent', itemId: itemId(n), slotId: `slot_${n}` });
    for (const slotId of ['slot_1', 'slot_2']) {
      const before = assets(d.s());
      expect(d.send({ type: 'UninstallComponent', slotId })).toMatchObject({ ok: false, reason: 'E_RTP_CAP' });
      expect(assets(d.s())).toEqual(before);
    }
    for (const slotId of ['slot_3', 'slot_2', 'slot_1']) d.ok({ type: 'UninstallComponent', slotId });
    expect(Object.values(d.s().machine.slots)).toEqual([null, null, null]);
    expect(Object.values(d.s().inventory.items).map((i) => i.upgrade!.level)).toEqual([3, 3, 2]);
  });

  it('C：增产3＋旧节能＋西瓜3，转换与卸旧件均拒绝且资产不动；合法拆出后仓库转换', () => {
    const start = withItems(newState(config), config, [part('bulk', 3, 'slot_1'), { defId: 'efficiency', slot: 'slot_2', upgrade: { pathId: 'efficiency_legacy', level: 1 } }, part('watermelon_focus', 3, 'slot_3')]);
    const d = driver(config, start);
    d.ok({ type: 'InsertCoins', amountMinor: 333 });
    for (const body of [{ type: 'ConvertLegacyComponent', itemId: itemId(2) }, { type: 'UninstallComponent', slotId: 'slot_2' }] as const) {
      const before = assets(d.s());
      expect(d.send(body)).toMatchObject({ ok: false, reason: 'E_RTP_CAP', detail: 'watermelon × 1' });
      expect(assets(d.s())).toEqual(before);
    }
    d.ok({ type: 'UninstallComponent', slotId: 'slot_3' });
    d.ok({ type: 'UninstallComponent', slotId: 'slot_2' });
    d.ok({ type: 'ConvertLegacyComponent', itemId: itemId(2) });
    expect(d.s().inventory.items[itemId(2)]!.upgrade).toEqual({ pathId: 'efficiency', level: 1 });
  });
});

/** 小集合操作矩阵；材料取真实已批边，预期另核精确资产差而非仅 ok。 */
function fixture(kind: string): { state: GameState; body: CommandBody } {
  const legacy = kind === 'convert';
  const installed = kind !== 'insert' && kind !== 'install';
  const base = withItems(newState(config), config, [{ defId: 'efficiency', ...(installed ? { slot: 'slot_1' } : {}), upgrade: { pathId: legacy ? 'efficiency_legacy' : 'efficiency', level: 1 } }]);
  let state = base;
  if (kind === 'upgrade') {
    const recipe = config.upgrades!.edges.find((e) => e.pathId === 'efficiency' && e.from === 1)!.recipe;
    state = withItems(base, config, recipe.flatMap((r) => Array.from({ length: r.qty }, () => ({ defId: r.itemId }))));
  }
  state.machine.credit = { value: { num: 291, den: 5 } };
  const body: CommandBody = kind === 'insert' ? { type: 'InsertCoins', amountMinor: 100 }
    : kind === 'withdraw' ? { type: 'WithdrawCoins' }
    : kind === 'upgrade' ? { type: 'UpgradeComponent', itemId: itemId(1), materialIds: upgradePlan(state, config, itemId(1))!.materialIds! }
    : kind === 'convert' ? { type: 'ConvertLegacyComponent', itemId: itemId(1) }
    : kind === 'install' ? { type: 'InstallComponent', itemId: itemId(1), slotId: 'slot_1' }
    : { type: 'UninstallComponent', slotId: 'slot_1' };
  expect(checkInvariants(state, config)).toEqual([]);
  return { state, body };
}
const KINDS = ['insert', 'withdraw', 'upgrade', 'convert', 'install', 'uninstall'];
const slots = new Set<string>([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);

describe('#120 Round 1 G1 成本变化同槽替换 [Game技术命令＋MemoryStorage；非Orca]', () => {
  it.each(['fail', 'unknown-unwritten', 'unknown-written'] as const)('%s：旧节能→新版，同步换位置、退款58并留1/5；重放与刷新无半提交', async mode => {
    const state = withItems(newState(config), config, [
      { defId: 'efficiency', slot: 'slot_1', upgrade: { pathId: 'efficiency_legacy', level: 1 } },
      { defId: 'efficiency', upgrade: { pathId: 'efficiency', level: 1 } },
    ]);
    state.machine.credit = { value: { num: 291, den: 5 } };
    expect(checkInvariants(state, config)).toEqual([]);
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `replace-${mode}` });
    await a.start();
    const before = a.getState()!;
    const cmd: Command = { type: 'InstallComponent', itemId: itemId(2), slotId: 'slot_1', meta: a.nextMeta()! };
    const events: string[] = [];
    a.subscribe((_s, es) => events.push(...es.map(e => e.type)));
    const rawBefore = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    let broken = false;
    storage.onRead = key => { if (broken && slots.has(key)) throw new Error('replacement readback'); return storage.peek(key); };
    storage.onWrite = key => {
      if (!slots.has(key)) return 'ok';
      if (mode === 'fail') return 'fail';
      broken = true;
      return mode === 'unknown-written' ? 'throw-after-write' : 'throw';
    };
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: mode === 'fail' ? 'E_PERSIST_REJECTED' : 'E_PERSIST_UNKNOWN' });
    expect(a.getState()).toEqual(before);
    expect(events).toEqual([]);
    if (mode === 'fail') expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(rawBefore);
    else {
      expect(a.status().mode).toBe('verify');
      expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_VERIFYING' });
    }
    storage.onRead = null;
    storage.onWrite = null;
    if (mode !== 'fail') {
      a.reconcile();
      expect(a.status().mode).toBe('writer');
    }
    const landed = mode === 'unknown-written';
    const expectedItems = structuredClone(before.inventory.items);
    expectedItems[itemId(1)] = { ...expectedItems[itemId(1)]!, location: 'warehouse', slot: null };
    expectedItems[itemId(2)] = { ...expectedItems[itemId(2)]!, location: 'installed', slot: 'slot_1' };
    const assertNew = (s: GameState) => {
      expect(checkInvariants(s, config)).toEqual([]);
      expect(s.inventory).toEqual({ ...before.inventory, items: expectedItems });
      expect(s.machine).toEqual({ ...before.machine, slots: { ...before.machine.slots, slot_1: itemId(2) }, credit: { value: { num: 1, den: 5 } } });
      expect(s.wallet).toEqual({ ...before.wallet, cash: before.wallet.cash + 58 });
      expect(s.rng).toEqual(before.rng);
      expect(s.ledger.slice(0, -1)).toEqual(before.ledger);
      expect(s.ledger.at(-1)).toMatchObject({ delta: 58, reason: 'machine_withdraw', refId: `settle:${cmd.meta.sessionId}:${cmd.meta.seq}` });
    };
    if (landed) assertNew(a.getState()!);
    else expect(a.getState()).toEqual(before);
    a.close();
    await settle();
    const b = makeTab({ storage, locks, tabId: `replace-reload-${mode}` });
    await b.start();
    if (landed) assertNew(b.getState()!);
    else expect(assets(b.getState()!)).toEqual(assets(before));
    expect(b.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: landed });
    assertNew(b.getState()!);
    const final = b.getState();
    expect(b.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(b.getState()).toEqual(final);
    b.close();
    await settle();
    const c = makeTab({ storage, locks, tabId: `replace-final-${mode}` });
    await c.start();
    expect(c.getState()).toEqual(final);
    c.close();
  });
});

describe('#120 新事务逐格故障、重放与持锁 [Game＋MemoryStorage 注入]', () => {
  it.each(KINDS)('%s：明确保存失败不发布资产，刷新回旧档；同 ID 成功重放及异参冲突', async (kind) => {
    const { state, body } = fixture(kind);
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `fail-${kind}` });
    await a.start();
    const before = a.getState()!;
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    storage.onWrite = (key) => slots.has(key) ? 'fail' : 'ok';
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_PERSIST_REJECTED' });
    expect(assets(a.getState()!)).toEqual(assets(before));
    expect(a.status().mode).toBe('save-failed');
    a.close();
    await settle();
    storage.onWrite = null;
    const b = makeTab({ storage, locks, tabId: `retry-${kind}` });
    await b.start();
    expect(assets(b.getState()!)).toEqual(assets(before));
    expect(b.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: false });
    const after = assets(b.getState()!);
    expect(b.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(assets(b.getState()!)).toEqual(after);
    expect(b.dispatchCommand({ type: 'InsertCoins', amountMinor: 101, meta: cmd.meta })).toMatchObject({ ok: false, reason: 'E_COMMAND_ID_CONFLICT' });
    b.close();
  });

  it.each(KINDS.flatMap((kind) => [false, true].map((written) => ({ kind, written }))))('$kind unknown written=$written：核对采纳全旧或全新，重放不重复退款／扣料，刷新保持', async ({ kind, written }) => {
    const { state, body } = fixture(kind);
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `unknown-${kind}-${written}` });
    await a.start();
    const before = a.getState()!;
    const cmd = { ...body, meta: a.nextMeta()! } as Command;
    const expected = apply(before, cmd, { config });
    expect(expected.ok).toBe(true);
    if (!expected.ok) throw new Error(expected.reason);
    // 非业务预期独立核对：投币 −100；其他五种退58并保留1/5最小单位。
    expect(expected.state.wallet.cash).toBe(before.wallet.cash + (kind === 'insert' ? -100 : 58));
    expect(expected.state.machine.credit!.value).toEqual(kind === 'insert' ? { num: 791, den: 5 } : { num: 1, den: 5 });
    let broken = false;
    storage.onRead = (key, text) => { if (broken && slots.has(key)) throw new Error('target readback'); return text; };
    storage.onWrite = (key) => {
      if (!slots.has(key)) return 'ok';
      broken = true;
      return written ? 'throw-after-write' : 'throw';
    };
    const events: string[] = [];
    a.subscribe((_s, es) => events.push(...es.map((e) => e.type)));
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_PERSIST_UNKNOWN' });
    expect(a.status().mode).toBe('verify');
    expect(assets(a.getState()!)).toEqual(assets(before));
    expect(events).toEqual([]);
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: false, reason: 'E_VERIFYING' });
    storage.onRead = null;
    storage.onWrite = null;
    a.reconcile();
    expect(a.status().mode).toBe('writer');
    expect(assets(a.getState()!)).toEqual(assets(written ? expected.state : before));
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: written });
    expect(a.dispatchCommand(cmd)).toMatchObject({ ok: true, replayed: true });
    expect(assets(a.getState()!)).toEqual(assets(expected.state));
    a.close();
    await settle();
    const b = makeTab({ storage, locks, tabId: `reload-${kind}-${written}` });
    await b.start();
    expect(assets(b.getState()!)).toEqual(assets(expected.state));
    b.close();
  });

  it.each(KINDS)('%s：未持锁只读页不写槽、不改变资产', async (kind) => {
    const { state, body } = fixture(kind);
    const storage = new MemoryStorage();
    seedStorage(storage, state);
    const locks = new MockLockManager();
    const a = makeTab({ storage, locks, tabId: `owner-${kind}` });
    const b = makeTab({ storage, locks, tabId: `reader-${kind}` });
    await a.start();
    await b.start();
    const raw = [storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)];
    expect(b.dispatch(body)).toMatchObject({ ok: false, reason: 'E_READ_ONLY' });
    expect([storage.peek(SAVE_KEYS.slotA), storage.peek(SAVE_KEYS.slotB)]).toEqual(raw);
    expect(assets(b.getState()!)).toEqual(assets(a.getState()!));
    b.close();
    a.close();
  });
});
