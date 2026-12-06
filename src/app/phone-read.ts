import type { GameState } from '../domain';

export type PhoneChannel = 'chat' | 'orders' | 'customers';
export type PhoneMarks = Record<PhoneChannel, string>;
export interface PhoneRead { session: string; seen: PhoneMarks; latest: PhoneMarks; unread: Record<PhoneChannel, boolean>; customerLedgerSeq?: number }

function latestCustomerIncome(s: GameState) {
  return s.ledger.slice().reverse().find(e => {
    const id = e.reason === 'customer_purchase' ? s.customers.visits[e.refId]?.customerId : e.reason === 'order_reward' ? s.orders.byId[e.refId]?.customerId : null;
    return id != null && s.customers.byId[id] !== undefined;
  });
}

/** 群聊里新出现的普通果篮。活动篮和回访篮不写进这条标记。 */
function ordinaryBasketIds(s: GameState): string[] {
  const ids: string[] = [];
  for (const id of s.community.openIds) {
    const opp = s.community.opportunities[id];
    if (opp !== undefined && opp.kind === 'ordinary' && opp.status === 'pending') ids.push(opp.id);
  }
  ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return ids;
}

function basketIds(mark: string): string[] | null {
  try {
    const rows = JSON.parse(mark) as unknown;
    if (!Array.isArray(rows) || !Array.isArray(rows[3])) return null;
    return rows[3].filter((id): id is string => typeof id === 'string');
  } catch { return null; }
}

/** 群聊其余内容照旧比较。普通果篮只在出现新编号时算未读，过期或被接走不重新点亮。 */
function chatHasUnread(current: string, latest: string): boolean {
  const nextBaskets = basketIds(current);
  const prevBaskets = basketIds(latest);
  if (nextBaskets === null || prevBaskets === null) return current !== latest;
  try {
    const next = JSON.parse(current) as unknown[];
    const prev = JSON.parse(latest) as unknown[];
    if (JSON.stringify(next.slice(0, 3)) !== JSON.stringify(prev.slice(0, 3))) return true;
  } catch { return current !== latest; }
  const seen = new Set(prevBaskets);
  return nextBaskets.some((id) => !seen.has(id));
}

/** 旧的三段群聊标记没有果篮。补上当前果篮再比较，避免升级当次把已经在的果篮当成未读。 */
function alignChatMark(previous: string, current: string): string {
  try {
    const oldRows = JSON.parse(previous) as unknown;
    const nextRows = JSON.parse(current) as unknown;
    if (Array.isArray(oldRows) && oldRows.length === 3 && Array.isArray(nextRows) && nextRows.length === 4) {
      return JSON.stringify([...oldRows, nextRows[3]]);
    }
  } catch { /* 坏标记保持原样，让差异按未读处理。 */ }
  return previous;
}

/** Semantic snapshots: ticking countdowns, cash and scene animation are not new messages. */
export function phoneMarks(s: GameState, customerLedgerSeq = 0): PhoneMarks {
  const customers = Object.values(s.customers.byId).sort((a, b) => a.id.localeCompare(b.id));
  const orders = Object.values(s.orders.byId).sort((a, b) => a.id.localeCompare(b.id));
  return {
    chat: JSON.stringify([
      customers.filter(c => c.joined !== null).map(c => [c.id, c.joined]),
      orders.filter(o => o.customerId !== null).map(o => [o.id, o.customerId, o.status]),
      s.customers.activeVisitId,
      ordinaryBasketIds(s),
    ]),
    orders: JSON.stringify(orders.filter(o => o.status !== 'offered' && o.status !== 'rejected').map(o => [o.id, o.status])),
    customers: JSON.stringify([customers.map(c => [c.id, c.name, c.preference, c.joined, c.fulfillment]),
      Math.max(customerLedgerSeq, latestCustomerIncome(s)?.seq ?? 0)]),
  };
}

export function phoneUnread(s: GameState, read: PhoneRead | undefined): Record<PhoneChannel, boolean> {
  return readPhone(s, read).unread;
}

/** First opening of an old save takes a baseline, rather than lighting all three tabs. */
export function readPhone(s: GameState, previous: PhoneRead | undefined, visible?: PhoneChannel): PhoneRead {
  // A same-session backup can rewind command sequence. Rebaseline its read state
  // so the former future watermark cannot suppress newly committed purchases.
  const old = previous?.session === s.sessionId && (previous.customerLedgerSeq ?? 0) <= s.seq ? previous : undefined;
  // A rolling ledger cannot lower an observed income watermark (UI state only).
  const customerLedgerSeq = Math.max(old?.customerLedgerSeq ?? 0, latestCustomerIncome(s)?.seq ?? 0);
  const current = phoneMarks(s, customerLedgerSeq);
  let latest = old?.latest;
  if (old && old.customerLedgerSeq === undefined) {
    // Normalize the previous full-ledger UI mark once without inventing unread.
    try {
      const [profile, ledger] = JSON.parse(old.latest.customers) as [unknown, unknown[]];
      const entry = latestCustomerIncome(s);
      const same = !entry || JSON.stringify(ledger.at(-1)) === JSON.stringify([entry.reason, entry.refId, entry.delta]);
      latest = { ...old.latest, customers: JSON.stringify([profile, same ? customerLedgerSeq : 0]) };
    } catch { latest = { ...old.latest, customers: current.customers }; }
  }
  if (latest !== undefined) latest = { ...latest, chat: alignChatMark(latest.chat, current.chat) };
  const seen = old ? { ...old.seen } : { ...current };
  const unread = Object.fromEntries((['chat', 'orders', 'customers'] as const).map(k => [k,
    old !== undefined && (old.unread[k] || (k === 'chat' ? chatHasUnread(current.chat, latest!.chat) : current[k] !== latest![k])),
  ])) as Record<PhoneChannel, boolean>;
  if (visible !== undefined) { seen[visible] = current[visible]; unread[visible] = false; }
  return { session: s.sessionId, seen, latest: current, unread, customerLedgerSeq };
}
