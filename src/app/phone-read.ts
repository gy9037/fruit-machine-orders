import type { GameState } from '../domain';

export type PhoneChannel = 'chat' | 'orders' | 'customers';
export type PhoneMarks = Record<PhoneChannel, string>;
export interface PhoneRead { session: string; seen: PhoneMarks }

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
    customers: JSON.stringify(customers.map(c => [c.id, c.name, c.preference, c.joined, c.fulfillment])),
  };
}

export function phoneUnread(s: GameState, read: PhoneRead | undefined): Record<PhoneChannel, boolean> {
  const current = phoneMarks(s);
  return Object.fromEntries((['chat', 'orders', 'customers'] as const).map(k => [k,
    read?.session === s.sessionId && current[k] !== read.seen[k],
  ])) as Record<PhoneChannel, boolean>;
}

/** First opening of an old save takes a baseline, rather than lighting all three tabs. */
export function readPhone(s: GameState, previous: PhoneRead | undefined, visible?: PhoneChannel): PhoneRead {
  const current = phoneMarks(s);
  const seen = previous?.session === s.sessionId ? { ...previous.seen } : current;
  if (visible !== undefined) seen[visible] = current[visible];
  return { session: s.sessionId, seen };
}
