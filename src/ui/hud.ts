// #141 R5E2：跨页统一顶栏／底栏的共用件。只做外壳（木牌、纸面、钱包），不改页面动作与文案。
// 场景 HUD 是基准：深色木按钮 + 米纸钱包 + 2px 深色描边 + 44px 命中；所有页面消费同一组 .hud-* 样式。
import { available } from './ctx';
import type { Ctx } from './ctx';
import { esc, money } from './format';

export interface HudWalletOptions {
  /** 设计像素坐标（缩放舞台内）；缺省时由页面 CSS 定位。 */
  style?: string;
  cls?: string;
  testid?: string;
  /** 手机屏内已有钱包时，顶栏钱包只作全局定位，不重复读屏。 */
  compact?: boolean;
  /** Stage-local wallets also show the same balance label and unit as chrome. */
  labelled?: boolean;
}

/** 统一钱包：`💰 可用` + 冻结/总；读屏与场景 HUD 同源。 */
export function hudWallet(ctx: Ctx, opts: HudWalletOptions = {}): string {
  const s = ctx.state;
  const amount = s === null ? '—' : money(available(s), ctx.scale);
  const frozen = s === null ? '—' : money(s.wallet.frozen, ctx.scale);
  const cash = s === null ? '—' : money(s.wallet.cash, ctx.scale);
  const style = opts.style === undefined ? '' : ` style="${opts.style}"`;
  const testid = opts.testid ?? 'hud-wallet';
  const cls = opts.cls === undefined ? '' : ` ${opts.cls}`;
  return `<p class="hud-wallet${cls}"${style} data-testid="${esc(testid)}" title="${esc(`钱包可用 ${amount} 币 · 冻结 ${frozen} · 总 ${cash}`)}">
    ${opts.labelled ? '<span aria-hidden="true">余额</span>' : ''}
    <b class="hud-wallet-amount" aria-label="${esc(`钱包可用 ${amount} 币`)}"><span aria-hidden="true">💰</span><span class="num">${esc(amount)}</span></b>
    ${opts.labelled ? '<span aria-hidden="true">币</span>' : ''}
    <span class="hud-wallet-sub"${opts.compact === true ? ' aria-hidden="true"' : ''}>冻结 <i>${esc(frozen)}</i> · 总 <i>${esc(cash)}</i></span>
  </p>`;
}

/** 统一顶部返回牌：图标＋文案，深木底、米字；各页只传自己的返回目标与测试标识。 */
export function hudBack(label: string, action: string, arg: string, opts: { style?: string; cls?: string; testid?: string; aria?: string } = {}): string {
  const style = opts.style === undefined ? '' : ` style="${opts.style}"`;
  const cls = opts.cls === undefined ? '' : ` ${opts.cls}`;
  const testid = opts.testid === undefined ? '' : ` data-testid="${esc(opts.testid)}"`;
  return `<button type="button" class="hud-back${cls}"${style} data-action="${esc(action)}" data-arg="${esc(arg)}"${testid} aria-label="${esc(opts.aria ?? label)}"><span aria-hidden="true">←</span><span class="hud-back-label">${esc(label)}</span></button>`;
}

/** 统一顶部关闭牌：深木底、米色 ×。 */
export function hudClose(opts: { style?: string; cls?: string; testid?: string; aria?: string } = {}): string {
  const style = opts.style === undefined ? '' : ` style="${opts.style}"`;
  const cls = opts.cls === undefined ? '' : ` ${opts.cls}`;
  const testid = opts.testid === undefined ? '' : ` data-testid="${esc(opts.testid)}"`;
  return `<button type="button" class="hud-close${cls}"${style} data-action="drawer-close"${testid} aria-label="${esc(opts.aria ?? '关闭并返回店铺')}"><span aria-hidden="true">×</span></button>`;
}
