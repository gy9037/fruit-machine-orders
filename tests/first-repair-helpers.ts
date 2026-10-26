import { createInitialState, firstRepairView } from '../src/domain';
import type { GameState } from '../src/domain';
import { sampleConfig, SEED } from './helpers';
import { driver } from './t4-helpers';
import { localDate } from '../src/app/local-date';

const config = sampleConfig();
export function fresh118(): GameState { return createInitialState({ sessionId: 'repair-test', seed: SEED, config, createdOn: localDate() }); }
export function repairDriver() { return driver(config, fresh118()); }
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
  if (f.mode !== 'required' || f.calibration.status !== 'pending') throw new Error('pending');
  d.ok({ type: 'CompleteCalibration', calibrationId: f.calibration.snapshot.id });
  return d;
}
