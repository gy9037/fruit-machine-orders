// 日任务累计值的读档上限。命令、资格判断和导入校验共用这一份，不再各写一个。
import type { GameConfig } from './config';
import { DAILIES_PILOT } from './growth-dailies-pilot';
import type { DailyTemplateId } from './growth-dailies-pilot';

/** 累计值的上限。留出最多 3 张、每张都按该模板最大目标相加之后仍是安全整数的余量。 */
export function dailyCounterCeiling(template: DailyTemplateId, config: GameConfig): number {
  const spec = DAILIES_PILOT.templates.find((row) => row.id === template);
  if (spec === undefined) throw new Error(`未知日任务模板 ${template}`);
  const target = Math.max(...spec.targets);
  const step = spec.unit === 'value' ? target * config.currency.moneyScale : target;
  return Number.MAX_SAFE_INTEGER - step * DAILIES_PILOT.maxCards;
}

/** 把累计值写成 next 之后，读档还认不认。不是有限数，或高过上限，都不认。 */
export function exceedsDailyCeiling(next: number, template: DailyTemplateId, config: GameConfig): boolean {
  return !Number.isFinite(next) || next > dailyCounterCeiling(template, config);
}
