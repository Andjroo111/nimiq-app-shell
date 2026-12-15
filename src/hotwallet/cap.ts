// The player's own spending cap for an app's hot wallet (Andrew, 2026-12-14).
//
// Fleet apps (Hashmark's betting key, nimiq.casino, later nimiq.markets) let a
// player fund a key kept in this browser so play does not need a wallet
// signature for every bet. The SITE sets no limit on that balance. The player
// does, here, and the shell checks every top-up against it before the wallet is
// asked to send anything.
//
// Rules, each one a reason:
//   - the cap lives on THIS device, per app and per main-wallet address, and is
//     never sent anywhere. A server-held cap is a server-held policy over the
//     player's money; this one is only the player's own brake.
//   - amounts are integer base units (luna, sats, token units) as bigint, the
//     same unit the hot wallet's balance is read in. No floats near money.
//   - no cap set is a real state ("none"), shown as such, never read as zero
//     or as unlimited by accident: the warning sheet is still shown every time.
//   - storage can throw (private mode, a sandboxed iframe). A read that fails is
//     "none", so the warning still shows; a write that fails is reported, so
//     the sheet can say the cap was not saved instead of pretending.

import type { StorageLike } from '../wallet/pending-tx';

export const HOT_CAP_PREFIX = 'nq-shell:hotcap:';

export interface HotCap {
  /** Cap in the asset's base units. */
  units: bigint;
  /** The asset, as the app names it: 'NIM', 'USDC', 'BTC'. */
  asset: string;
  setAt: number;
}

export type TopUpCheck =
  | { kind: 'no-cap'; after: bigint }
  | { kind: 'within'; after: bigint; cap: HotCap; room: bigint }
  | { kind: 'over'; after: bigint; cap: HotCap; over: bigint };

function compact(address: string): string {
  return address.replace(/\s+/g, '').toUpperCase();
}

/** One key per app, main wallet and asset: a NIM cap says nothing about USDC. */
export function hotCapKey(app: string, owner: string, asset: string): string {
  return `${HOT_CAP_PREFIX}${app}:${compact(owner)}:${asset.toUpperCase()}`;
}

function defaultStore(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The player's cap, or null when none is set or storage cannot be read. Never throws. */
export function readHotCap(
  app: string,
  owner: string,
  asset: string,
  store: StorageLike | null = defaultStore(),
): HotCap | null {
  if (!store || !app || !owner || !asset) return null;
  try {
    const raw = store.getItem(hotCapKey(app, owner, asset));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { u?: unknown; a?: unknown; t?: unknown };
    if (typeof parsed.u !== 'string' || !/^\d+$/.test(parsed.u)) return null;
    if (typeof parsed.a !== 'string') return null;
    return { units: BigInt(parsed.u), asset: parsed.a, setAt: typeof parsed.t === 'number' ? parsed.t : 0 };
  } catch {
    return null;
  }
}

/** Save the player's cap. Returns false when it could not be stored. Never throws. */
export function writeHotCap(
  app: string,
  owner: string,
  asset: string,
  units: bigint,
  store: StorageLike | null = defaultStore(),
  now: number = Date.now(),
): boolean {
  if (!store || !app || !owner || !asset || units < 0n) return false;
  try {
    store.setItem(hotCapKey(app, owner, asset), JSON.stringify({ u: units.toString(), a: asset.toUpperCase(), t: now }));
    return readHotCap(app, owner, asset, store)?.units === units;
  } catch {
    return false;
  }
}

/** Remove the cap: back to "none", which still warns on every top-up. */
export function clearHotCap(app: string, owner: string, asset: string, store: StorageLike | null = defaultStore()): boolean {
  if (!store) return false;
  try {
    store.removeItem(hotCapKey(app, owner, asset));
    return true;
  } catch {
    return false;
  }
}

/** Would a top-up of `amount` on top of the hot wallet's `balance` stay within the cap? */
export function checkTopUp(balance: bigint, amount: bigint, cap: HotCap | null): TopUpCheck {
  const after = (balance < 0n ? 0n : balance) + (amount < 0n ? 0n : amount);
  if (!cap) return { kind: 'no-cap', after };
  if (after <= cap.units) return { kind: 'within', after, cap, room: cap.units - after };
  return { kind: 'over', after, cap, over: after - cap.units };
}

/** The most a top-up may add without passing the cap (0 when already at or over it). */
export function maxTopUp(balance: bigint, cap: HotCap | null): bigint | null {
  if (!cap) return null;
  const b = balance < 0n ? 0n : balance;
  return cap.units > b ? cap.units - b : 0n;
}
