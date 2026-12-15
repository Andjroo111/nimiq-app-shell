// Top-ups that were handed to the wallet and have not been seen to arrive.

import type { StorageLike } from '../wallet/pending-tx';

/** After this a payment that never arrived stops counting against the limit. */
export const PENDING_TOP_UP_MS = 24 * 60 * 60 * 1000;

export interface PendingTopUp {
  amount: bigint;
  /** The balance once this top-up and all before it have arrived. */
  target: bigint;
  at: number;
}

const name = (capKey: string): string => `${capKey}:pending`;

/** What still counts, or null when the record cannot be read: then nothing may be sent. */
export function readPending(capKey: string, store: StorageLike, balance: bigint, now: number): PendingTopUp[] | null {
  try {
    const raw = store.getItem(name(capKey));
    if (raw === null) return [];
    const list = JSON.parse(raw) as { u?: unknown; b?: unknown; t?: unknown }[];
    if (!Array.isArray(list)) return null;
    const all = list.map((p) => {
      if (typeof p.u !== 'string' || !/^\d+$/.test(p.u) || typeof p.b !== 'string' || !/^\d+$/.test(p.b) || typeof p.t !== 'number') {
        throw new Error('damaged');
      }
      return { amount: BigInt(p.u), target: BigInt(p.b), at: p.t };
    });
    return all.filter((p) => balance < p.target && now - p.at < PENDING_TOP_UP_MS);
  } catch {
    return null;
  }
}

/** False when the list did not reach the store. Never throws. */
export function writePending(capKey: string, store: StorageLike, list: PendingTopUp[]): boolean {
  try {
    if (!list.length) {
      store.removeItem(name(capKey));
      return true;
    }
    const raw = JSON.stringify(list.map((p) => ({ u: p.amount.toString(), b: p.target.toString(), t: p.at })));
    store.setItem(name(capKey), raw);
    return store.getItem(name(capKey)) === raw;
  } catch {
    return false;
  }
}

/** Setting a new limit is the way out of a damaged record. A readable one stays. */
export function dropDamagedPending(capKey: string, store: StorageLike): void {
  if (readPending(capKey, store, 0n, 0) === null) writePending(capKey, store, []);
}
