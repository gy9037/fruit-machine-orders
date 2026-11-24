// T4 测试共用：Store 驱动（含不变量断言、快照持久化与重载）、固定箱型、预置物品。
// 固定内容只改配置副本中的权重／概率，不改 RNG 实现；configId 不变。
import { createStore } from '../src/app/store';
import type { DispatchResult, Store } from '../src/app/store';
import { coinsNeeded, creditBalance, MAX_TICK_MS, newInstanceUpgrade } from '../src/domain';
import type { Command, DomainEvent, GameConfig, GameState, ItemInstance } from '../src/domain';
import { readSnapshot, snapshotPersister } from '../src/persistence/snapshot';
import { MemoryStorage } from '../src/persistence/storage';
import { newState } from './helpers';

export type Body = Command extends infer C ? (C extends Command ? Omit<C, 'meta'> : never) : never;

const KEY = 'fmo:t4';

/**
 * 只保留一种件数与一种品质的目录箱型副本（#115 目录掉落）。
 * componentBp：抽到该品质增强件的万分比（0 全为材料，10000 全为增强件），在同品质同类品种间等分；
 * defId：直接只掉指定品种（覆盖 quality／componentBp）。只改配置副本中的权重，不改 RNG 实现；configId 不变。
 */
export function fixedBox(base: GameConfig, boxId: string, opts: { count: number; quality?: string; componentBp?: number; defId?: string }): GameConfig {
  const cfg = structuredClone(base);
  const box = cfg.boxes.types.find((b) => b.id === boxId);
  if (box === undefined) throw new Error(`未知箱型 ${boxId}`);
  if (box.drop.kind !== 'catalog') throw new Error(`${boxId} 不是目录掉落`);
  box.countWeights = [{ count: opts.count, weight: 1 }];
  const bp = opts.componentBp ?? 0;
  const kindOf = (defId: string): string | undefined => cfg.items.find((d) => d.id === defId)?.kind;
  const qualityOf = (defId: string): string | undefined => cfg.items.find((d) => d.id === defId)?.qualityId;
  const pool = box.drop.weights.filter((w) => opts.defId === undefined && qualityOf(w.defId) === opts.quality);
  const comps = pool.filter((w) => kindOf(w.defId) === 'component').length;
  const mats = pool.length - comps;
  box.drop.weights = box.drop.weights.map((w) => {
    if (opts.defId !== undefined) return { ...w, weight: w.defId === opts.defId ? 1 : 0 };
    if (qualityOf(w.defId) !== opts.quality) return { ...w, weight: 0 };
    return { ...w, weight: kindOf(w.defId) === 'component' ? bp * Math.max(1, mats) : (10000 - bp) * Math.max(1, comps) };
  });
  if (box.drop.weights.every((w) => w.weight === 0)) throw new Error(`fixedBox: ${JSON.stringify(opts)} 没有可掉落品种`);
  return cfg;
}

/** 预置仓库／已装物品（同步计数器、槽引用与期初现金，保持不变量）。 */
export function withItems(
  state: GameState,
  cfg: GameConfig,
  specs: Array<{ defId: string; slot?: string; upgrade?: ItemInstance['upgrade'] }>,
  opts: { cash?: number } = {},
): GameState {
  const items: Record<string, ItemInstance> = { ...state.inventory.items };
  const slots = { ...state.machine.slots };
  let counter = state.counters.item;
  for (const spec of specs) {
    const def = cfg.items.find((d) => d.id === spec.defId);
    if (def === undefined) throw new Error(spec.defId);
    counter += 1;
    const id = `it_${String(counter).padStart(6, '0')}`;
    const installed = spec.slot !== undefined;
    items[id] = {
      id,
      defId: def.id,
      kind: def.kind,
      quality: def.qualityId,
      location: installed ? 'installed' : 'warehouse',
      slot: spec.slot ?? null,
      source: { kind: 'box', boxId: 'bx_000000' },
      // 升级模式（#120）组件默认同名新版一级；可指定路径／等级（如旧版节能 efficiency_legacy）。
      upgrade: spec.upgrade !== undefined ? spec.upgrade : newInstanceUpgrade(cfg, def.id),
    };
    if (spec.slot !== undefined) slots[spec.slot] = id;
  }
  const cash = opts.cash ?? state.wallet.cash;
  return {
    ...state,
    wallet: { ...state.wallet, cash },
    ledgerOpeningCash: cash,
    ledger: [],
    inventory: { ...state.inventory, items },
    machine: { ...state.machine, slots },
    counters: { ...state.counters, item: counter },
  };
}

export const itemId = (n: number): string => `it_${String(n).padStart(6, '0')}`;

export function driver(cfg: GameConfig, initial?: GameState) {
  const storage = new MemoryStorage();
  const persist = snapshotPersister(storage, KEY);
  const start = initial ?? newState(cfg);
  persist(start);
  let store: Store = createStore({ initial: start, config: cfg, persist, assertInvariants: true });
  const d = {
    get store(): Store {
      return store;
    },
    s: (): GameState => store.getState(),
    send: (body: Body): DispatchResult => store.dispatch({ ...body, meta: store.nextMeta()! } as Command),
    ok(body: Body): DomainEvent[] {
      const r = d.send(body);
      if (!r.ok) throw new Error(`${body.type} 被拒：${r.reason} ${r.detail ?? ''}`);
      return r.events;
    },
    /**
     * 机台分账（#120）测试便利：按当前押分把水果机补到恰好够开一局（真实 InsertCoins 命令，投入差额整分币），
     * 再 StartSpin。旧配置不投币。只用于“需要一局开奖”的既有用例；分账本身见 credit-120.test.ts。
     */
    fundAndSpin(): DomainEvent[] {
      d.fund();
      return d.ok({ type: 'StartSpin' });
    },
    /** 只补币不开奖；返回投入的最小单位（不需要时为 0）。 */
    fund(): number {
      const bal = creditBalance(d.s(), cfg);
      if (bal === null) return 0;
      const units = Object.values(d.s().machine.bets).reduce((a, b) => a + b, 0);
      const need = coinsNeeded(bal.value, bal.rate, units);
      if (need > 0) d.ok({ type: 'InsertCoins', amountMinor: need });
      return need;
    },
    tick: (deltaMs: number, online = true) => d.send({ type: 'Tick', deltaMs, online }),
    /** 按 MAX_TICK_MS 分段推进，返回全部事件。 */
    advance(ms: number, online = true): DomainEvent[] {
      const events: DomainEvent[] = [];
      for (let left = ms; left > 0; left -= MAX_TICK_MS) events.push(...d.ok({ type: 'Tick', deltaMs: Math.min(left, MAX_TICK_MS), online }));
      return events;
    },
    /** 从持久化快照重建 Store（模拟刷新）。 */
    reload() {
      store = createStore({ initial: readSnapshot(storage, KEY) as GameState, config: cfg, persist, assertInvariants: true });
    },
  };
  return d;
}

export const types = (events: DomainEvent[]): string[] => events.map((e) => e.type);
export const available = (s: GameState): number => s.wallet.cash - s.wallet.frozen;

/** Historical public-contract setup for existing money/freeze/replay regressions.
 * Current hidden/default policy tests must use driver(), not this explicit opt-in. */
export function publicOrderDriver(cfg: GameConfig, initial?: GameState) {
  return driver({ ...cfg, features: { ...cfg.features, publicOrders: true } }, initial);
}
