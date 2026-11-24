import { createInitialState, firstRepairView, initialFirstRepairV1 } from '../src/domain';
import type { GameState, ItemInstance } from '../src/domain';
import { sampleConfig, SEED } from './helpers';
import { driver } from './t4-helpers';
import { localDate } from '../src/app/local-date';

const config = sampleConfig();
/** 旧三部位+校准流程的测试档：新档已改单配件教程，v1 仅用于验证既存存档路径。 */
export function fresh118(): GameState {
  const state = createInitialState({ sessionId: 'repair-test', seed: SEED, config, createdOn: localDate() });
  const power: ItemInstance = { id: 'it_000002', defId: 'enclosed_switching_psu', kind: 'material', quality: 'blue', location: 'warehouse', slot: null, source: { kind: 'tutorial' }, upgrade: null };
  // v1 夹具沿用旧教程的供电 ID；覆盖掉新档教学旧马达，保持旧三部位语义。
  state.inventory.items[power.id] = power;
  state.counters.item = 2;
  state.firstRepair = initialFirstRepairV1(power);
  return state;
}
export function repairDriver() { return driver(config, fresh118()); }
/** R5A 新档：单供电配件教程 + 真实教学首抽。 */
export function freshV2(): GameState { return createInitialState({ sessionId: 'repair-v2', seed: SEED, config, createdOn: localDate() }); }
export function v2Driver() { return driver(config, freshV2()); }
/** R5A：已买箱、搜完、修好；尚未投币。 */
export function v2Repaired(): GameState {
  const d = v2Driver();
  d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'drive')!.repair!);
  d.ok({ type: 'BuyFirstRepairBox' });
  while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 10000 });
  d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'power')!.repair!);
  return d.s();
}
/** R5A：修好后已真实投 1 币。 */
export function v2Inserted(): GameState {
  const d = driver(config, v2Repaired());
  d.ok({ type: 'InsertCoins', amountMinor: 100 });
  return d.s();
}
export function bought118() {
  const d = repairDriver(); d.ok({ type: 'BuyFirstRepairBox' });
  while (d.s().boxes !== null) d.ok({ type: 'Tick', online: true, deltaMs: 10000 });
  return d;
}
export function ready118() {
  const d = bought118();
  for (const role of ['power', 'drive'] as const) d.ok(firstRepairView(d.s()).parts.find(p => p.role === role)!.repair!);
  d.ok({ type: 'InsertCoins', amountMinor: 100 });
  d.ok(firstRepairView(d.s()).parts.find(p => p.role === 'dispense')!.repair!);
  return d;
}
export function completed118() {
  const d = ready118(); d.ok({ type: 'StartCalibration' });
  const f = d.s().firstRepair;
  if (f.mode !== 'required' || f.version !== 1 || f.calibration.status !== 'pending') throw new Error('pending');
  d.ok({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
  return d;
}
