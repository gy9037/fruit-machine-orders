// #115 周期收购测试共用：把指定品种排进本轮清单的合法前置档（系数取配置中的指定项，单价、额度按定义），
// 其余行按池顺序补满且不重复；牌堆与轮次不变。pool 只用于含旧杂物的旧档前置（compat 41 池）。只改测试状态，不改规则。
import type { GameConfig, GameState } from '../src/domain';

export function withBuybackRows(
  state: GameState,
  config: GameConfig,
  defIds: readonly string[],
  opts: { factorIndex?: number; pool?: 'active' | 'compat' } = {},
): GameState {
  const shop = state.shop === null ? null : { ...state.shop, pool: opts.pool ?? state.shop.pool };
  const buyback = config.shop;
  if (shop === null || buyback === null) throw new Error('withBuybackRows: 没有周期收购');
  const pool = shop.pool === 'compat' ? buyback.compatPool : buyback.activePool;
  for (const id of defIds) if (!pool.includes(id)) throw new Error(`withBuybackRows: ${id} 不在收购池`);
  const ids = [...defIds, ...pool.filter((id) => !defIds.includes(id))].slice(0, buyback.rows);
  const factor = buyback.factors[opts.factorIndex ?? 0]!.ratio;
  const rows = ids.map((defId) => {
    const def = config.items.find((d) => d.id === defId)!;
    return { defId, factor: { ...factor }, unitPrice: (def.basePriceMinor * factor.num) / factor.den, quota: def.purchaseQuota!, remaining: def.purchaseQuota! };
  });
  return { ...state, shop: { ...shop, rows } };
}
