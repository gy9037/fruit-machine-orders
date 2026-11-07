import type { GameState } from '../domain';

export type PhoneChannel = 'chat' | 'orders' | 'customers';
export type PhoneMarks = Record<PhoneChannel, string>;
export interface PhoneRead { session: string; seen: PhoneMarks; latest: PhoneMarks; unread: Record<PhoneChannel, boolean> }

/** Semantic snapshots: ticking countdowns, cash and scene animation are not new messages. */
export function phoneMarks(s: GameState): PhoneMarks {
  const customers = Object.values(s.customers.byId).sort((a, b) => a.id.localeCompare(b.id));
  const orders = Object.values(s.orders.byId).sort((a, b) => a.id.localeCompare(b.id));
  return {
    chat: JSON.stringify([
      customers.filter(c => c.joined !== null).map(c => [c.id, c.joined]),
      orders.filter(o => o.customerId !== null).map(o => [o.id, o.customerId, o.status]),
      s.customers.activeVisitId,
    ]),
    orders: JSON.stringify(orders.filter(o => o.status !== 'offered' && o.status !== 'rejected').map(o => [o.id, o.status])),
    customers: JSON.stringify([customers.map(c => [c.id, c.name, c.preference, c.joined, c.fulfillment]),
      s.ledger.filter(e => {
        const id = e.reason === 'customer_purchase' ? s.customers.visits[e.refId]?.customerId : e.reason === 'order_reward' ? s.orders.byId[e.refId]?.customerId : null;
        return id != null && s.customers.byId[id] !== undefined;
      }).map(e => [e.reason, e.refId, e.delta])]),
  };
}

export function phoneUnread(s: GameState, read: PhoneRead | undefined): Record<PhoneChannel, boolean> {
  const current = phoneMarks(s);
  return Object.fromEntries((['chat', 'orders', 'customers'] as const).map(k => [k,
    read?.session === s.sessionId && (read.unread[k] || current[k] !== read.latest[k]),
  ])) as Record<PhoneChannel, boolean>;
}

/** First opening of an old save takes a baseline, rather than lighting all three tabs. */
export function readPhone(s: GameState, previous: PhoneRead | undefined, visible?: PhoneChannel): PhoneRead {
  const current = phoneMarks(s);
  const old = previous?.session === s.sessionId ? previous : undefined;
  const seen = old ? { ...old.seen } : { ...current };
  const unread = Object.fromEntries((['chat', 'orders', 'customers'] as const).map(k => [k,
    old !== undefined && (old.unread[k] || current[k] !== old.latest[k]),
  ])) as Record<PhoneChannel, boolean>;
  if (visible !== undefined) { seen[visible] = current[visible]; unread[visible] = false; }
  return { session: s.sessionId, seen, latest: current, unread };
}
