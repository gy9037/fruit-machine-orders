// 新游戏初始状态。种子与 sessionId 由应用层生成后传入，领域层不读随机源。
// #255：没有已入群客户的新档订单为0；首客入群后按原补单周期抽取模板。

import type { GameConfig } from './config';
import { emptyCommunity } from './community';
import { createCustomerBoard } from './customers';
import { isCalendarDate } from './daily-income';
import { offerOrders } from './orders';
import { createRng, deriveRng } from './rng';
import { createShop, SHOP_RNG_LABEL } from './shop';
import { newInstanceUpgrade } from './upgrade-rules';
import { initialFirstRepair } from './first-repair';
import { initialGrowth } from './growth';
import { initialTasks } from './tasks';
import { SCHEMA_VERSION } from './types';
import type { GameState, ItemInstance } from './types';

export interface NewGameInput {
  sessionId: string;
  seed: readonly [number, number, number, number];
  config: GameConfig;
  /** 应用层提供的创建日。领域测试可省略，领域本身不读取墙钟。 */
  createdOn?: string;
}

export const BASE_MACHINE_ID = 'base';

export function createInitialState({ sessionId, seed, config, createdOn }: NewGameInput): GameState {
  if (createdOn !== undefined && !isCalendarDate(createdOn)) throw new Error('createdOn 必须为有效日期 YYYY-MM-DD');
  const zeroBy = (ids: readonly string[]): Record<string, number> => Object.fromEntries(ids.map((id) => [id, 0]));
  const fruitIds = config.fruits.map((f) => f.id);
  const rng = createRng(seed);
  // 旧配置仅用于历史校验/迁移；当前机台分账配置的新档必须走真实首修（教学旧马达 + 单供电配件教程）。
  const required = config.upgrades !== null;
  // 教学旧马达：绑定教程的仓库旧件，只用于运转槽修理；不参与 RTP、不可转卖、不可卸下。
  const drive: ItemInstance | null = required ? { id: 'it_000002', defId: 'brushed_dc_gearmotor', kind: 'material', quality: 'gold', location: 'warehouse', slot: null, source: { kind: 'tutorial' }, upgrade: null } : null;
  const blank: GameState = {
    tasks: initialTasks(createdOn ?? null),
    growth: initialGrowth(),
    firstRepair: required ? initialFirstRepair(drive) : { mode: 'legacy', version: 1, fromSchema: 8, fromConfigId: config.key, atSeq: 0 },
    schemaVersion: SCHEMA_VERSION,
    sessionId,
    configId: config.key,
    rng,
    seq: 0,
    lastCommandSeq: 0,
    wallet: { cash: config.startingState.cash, frozen: 0, recoveryOutstanding: 0 },
    inventory: { fruits: zeroBy(fruitIds), remainders: zeroBy(fruitIds), items: {
      it_000001: { id: 'it_000001', defId: 'recycler', kind: 'component', quality: 'green', location: 'warehouse', slot: null, source: { kind: 'tutorial' }, upgrade: newInstanceUpgrade(config, 'recycler') },
      ...(drive === null ? {} : { [drive.id]: drive }),
    } },
    machine: {
      machineId: BASE_MACHINE_ID,
      bets: zeroBy(config.machine.symbols.map((s) => s.id)),
      slots: Object.fromEntries(config.components.slots.map((id) => [id, null])),
      pendingSpin: null,
      lastSpin: null,
      awardCounts: { symbols: Object.fromEntries(config.machine.symbols.map((s) => [s.id, { small: 0, big: 0 }])), luck: 0 },
      // 升级模式（#120）新档机台余额为 0；旧配置钱包扣注，无机台账。
      credit: config.upgrades === null ? null : { value: { num: 0, den: 1 } },
      level: 1,
      ruleProfile: 'classic',
      upgradeTxnId: null,
    },
    orders: { offered: [], active: [], byId: {}, history: [] },
    // v0.6 2a：客户流程由 StartCustomerFlow 启动；新档不预置客户或来访。
    customers: createCustomerBoard(rng),
    boxes: null,
    shop: null,
    timers: { refillElapsedMs: 0, visitElapsedMs: 0, boxOpenElapsedMs: 0, recoveryCooldownMs: 0, activePlayMs: 0 },
    ledgerOpeningCash: config.startingState.cash,
    ledger: [],
    processedCommands: [],
    counters: { item: drive === null ? 1 : 2, spin: 0, box: 0, order: 0, customer: 0, visit: 0 },
    stats: {
      commandsApplied: 0,
      commandsRejected: 0,
      spins: 0,
      ordersDelivered: 0,
      ordersExpired: 0,
      ordersCancelled: 0,
      ordersRejected: 0,
      boxesOpened: 0,
      itemsSold: 0,
      recoveryClaims: 0,
      recoveryGranted: 0,
    },
    flags: { debugTainted: false, dailyIncomeDate: createdOn ?? null, tutorialItemId: 'it_000001', firstUpgradeCompleted: false, fruitRuleMigration: null, catalogMigration: null, machineMigration: null, pointRuleMigration: null, luckRuleMigration: null },
    community: emptyCommunity(),
  };
  const offered = offerOrders(blank, config, Math.min(config.orders.initialCount, config.orders.poolCap), 0).state;
  // visitor 流从最终保存的主 RNG 派生（与 v3→v4 迁移同一约定），但之后不共享推进。
  // 收购流同样只派生不推进；新档一律 37 池（#115），旧品质表配置不建收购状态。
  const shop = config.shop === null ? null : createShop(deriveRng(offered.rng, SHOP_RNG_LABEL), 'active', config);
  return { ...offered, customers: createCustomerBoard(offered.rng), shop };
}
