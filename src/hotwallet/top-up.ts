// One hot wallet top-up, start to finish, with the player's limit held true.
//
// A check made when the sheet opens is stale by the time the player has held the
// button: another tab, or a top-up still on its way, may have used the room. So
// the limit and the balance are read again after the confirmation, and a lock
// shared by every tab of the app is held until the money has arrived.
//
// A lock dies with its tab, and a send can fail after the payment went out. So
// the amount is written down before the wallet is asked, and counts against the
// limit until it arrives, the wallet says it never left, or a day has passed.
// Arrival is read off the balance: if the player spends before a lost payment is
// seen, it stays counted for that day. That can refuse a top-up, never allow one.

import type { StorageLike } from '../wallet/pending-tx';
import { checkTopUp, defaultStore, hotCapKey, readHotCap, type TopUpCheck } from './cap';
import { readPending, writePending, type PendingTopUp } from './pending-top-up';

/** The part of navigator.locks this needs. */
export interface TopUpLocks {
  request<T>(name: string, opts: { ifAvailable: true }, run: (lock: unknown) => Promise<T>): Promise<T>;
}

/** 'blocked': this browser has no Web Locks, or the top-up could not be written
 *  down, so the limit cannot be kept and nothing is sent. */
export type TopUpResult = 'sent' | 'cancelled' | 'over' | 'invalid' | 'busy' | 'blocked';

/** Throw this from `send` when the payment certainly never left the wallet (the
 *  player closed the wallet window). Any other error keeps the amount counted. */
export class TopUpNotSent extends Error {
  override name = 'TopUpNotSent';
}

export interface HotTopUpOptions {
  app: string;
  /** The player's main wallet address. */
  owner: string;
  asset: string;
  /** Base units. */
  amount: bigint;
  /** The hot wallet's balance now, in base units. Called twice. */
  readBalance: () => Promise<bigint>;
  /** Show the sheet: `confirmHotTopUp` with this check. */
  confirm: (check: TopUpCheck) => Promise<boolean>;
  /** Send the top-up. Resolve only once `readBalance` includes it: until then
   *  the next top-up is answered with 'busy'. Throw `TopUpNotSent` when nothing
   *  left the wallet, any other error when that is not certain. */
  send: () => Promise<void>;
  store?: StorageLike | null;
  locks?: TopUpLocks | null;
  now?: () => number;
}

function defaultLocks(): TopUpLocks | null {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as { locks?: TopUpLocks });
  return nav?.locks ?? null;
}

export async function runHotTopUp(o: HotTopUpOptions): Promise<TopUpResult> {
  if (o.amount <= 0n) return 'invalid';
  const locks = o.locks === undefined ? defaultLocks() : o.locks;
  const store = o.store === undefined ? defaultStore() : o.store;
  const key = hotCapKey(o.app, o.owner, o.asset);
  const now = o.now ?? Date.now;
  if (!locks || !store) return 'blocked';

  // The balance plus everything sent and not yet arrived. Null: unreadable record.
  const look = async (): Promise<{ pending: PendingTopUp[]; check: TopUpCheck } | null> => {
    const balance = await o.readBalance();
    const pending = readPending(key, store, balance, now());
    if (!pending) return null;
    const held = pending.reduce((sum, p) => sum + p.amount, balance < 0n ? 0n : balance);
    return { pending, check: checkTopUp(held, o.amount, readHotCap(o.app, o.owner, o.asset, store)) };
  };

  return locks.request<TopUpResult>(key, { ifAvailable: true }, async (lock) => {
    if (!lock) return 'busy';
    const first = await look();
    if (!first) return 'blocked';
    const ok = await o.confirm(first.check);
    if (first.check.kind === 'over') return 'over';
    if (!ok) return 'cancelled';
    const last = await look();
    if (!last) return 'blocked';
    if (last.check.kind === 'over') return 'over';
    const mine: PendingTopUp = { amount: o.amount, target: last.check.after, at: now() };
    if (!writePending(key, store, [...last.pending, mine])) return 'blocked';
    try {
      await o.send();
    } catch (e) {
      if (e instanceof TopUpNotSent) writePending(key, store, last.pending);
      throw e;
    }
    // This one is in the balance now, so the ones still on their way arrive above it.
    writePending(key, store, last.pending.map((p) => ({ ...p, target: p.target + o.amount })));
    return 'sent';
  });
}
