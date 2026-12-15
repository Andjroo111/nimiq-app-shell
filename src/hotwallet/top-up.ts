// One hot wallet top-up, start to finish, with the player's limit held true.
//
// A check made when the sheet opens is stale by the time the player has held the
// button: another tab, or a top-up still on its way, may have used the room. So
// the limit and the balance are read again after the confirmation, and a lock
// shared by every tab of the app is held until the money has arrived.

import type { StorageLike } from '../wallet/pending-tx';
import { checkTopUp, hotCapKey, readHotCap, type TopUpCheck } from './cap';

/** The part of navigator.locks this needs. */
export interface TopUpLocks {
  request<T>(name: string, opts: { ifAvailable: true }, run: (lock: unknown) => Promise<T>): Promise<T>;
}

export type TopUpResult = 'sent' | 'cancelled' | 'over' | 'invalid' | 'busy';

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
   *  the next top-up is answered with 'busy'. Throw when it failed. */
  send: () => Promise<void>;
  store?: StorageLike | null;
  locks?: TopUpLocks;
}

// Browsers without Web Locks: still one at a time within this page.
const open = new Set<string>();
const pageLocks: TopUpLocks = {
  async request(name, _opts, run) {
    if (open.has(name)) return run(null);
    open.add(name);
    try {
      return await run({});
    } finally {
      open.delete(name);
    }
  },
};

function defaultLocks(): TopUpLocks {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as { locks?: TopUpLocks });
  return nav?.locks ?? pageLocks;
}

export function runHotTopUp(o: HotTopUpOptions): Promise<TopUpResult> {
  const check = async (): Promise<TopUpCheck> =>
    checkTopUp(await o.readBalance(), o.amount, readHotCap(o.app, o.owner, o.asset, o.store));
  return (o.locks ?? defaultLocks()).request<TopUpResult>(
    hotCapKey(o.app, o.owner, o.asset),
    { ifAvailable: true },
    async (lock) => {
      if (!lock) return 'busy';
      const first = await check();
      if (first.kind === 'invalid') return 'invalid';
      const ok = await o.confirm(first);
      if (first.kind === 'over') return 'over';
      if (!ok) return 'cancelled';
      if ((await check()).kind === 'over') return 'over';
      await o.send();
      return 'sent';
    },
  );
}
