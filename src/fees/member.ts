// The member level, read from ONE endpoint served by nimiq.cool (fee rule,
// Andrew yes 2026-12-03). Cool takes the LOWEST stake over the last 7 days from
// its own log; this file only reads it. Shape agreed with cool - nimiq 12-03:
//
//   GET <base>/api/level/:address
//   200 {"ok":true,"address","level":0|1|2,"minStakeLuna","windowDays":7,
//        "thresholdsLuna":[1e11,1e12],"asOf":<ms>}
//
// FAILURE IS LEVEL 0. A down endpoint, a bad body or a level outside 0..2 reads
// as no level, which is the full fee: a read may cost a member their discount
// for a few minutes, never hand a discount to someone who has not earned it.

import { levelForStake, MEMBER_WINDOW_DAYS, type MemberLevel } from './rule';

/** nimiq.cool's public apex: Cloudflare Access bypasses /api/* there with CORS
 *  open. Not the Fly origin: nimiq-cool.fly.dev answers 403 once cool locks its
 *  origin, and every member would then read level 0. Pass `base` to point elsewhere. */
export const COOL_API_BASE = 'https://nimiq.cool';

export interface MemberStanding {
  level: MemberLevel;
  /** The lowest stake over the window, in luna. 0 when unknown. */
  minStakeLuna: number;
  windowDays: number;
  /** When Cool computed it (ms), or null when this is the failure fallback. */
  asOf: number | null;
}

export interface MemberLevelReaderOptions {
  base?: string;
  fetchImpl?: typeof fetch;
  /** Default 5 min: the level moves at most once a settlement cycle. */
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

export interface MemberLevelReader {
  read(address: string): Promise<MemberStanding>;
}

const NONE: MemberStanding = { level: 0, minStakeLuna: 0, windowDays: MEMBER_WINDOW_DAYS, asOf: null };

const compact = (a: string): string => a.replace(/\s+/g, '').toUpperCase();
const ADDRESS = /^NQ[0-9]{2}[0-9A-Z]{32}$/;

/** Cool's asOf may run ahead of this clock by this much; a reply stamped
 *  further ahead comes from a broken clock or a forged body, so it is not trusted. */
const AS_OF_SKEW_MS = 5 * 60_000;

/** Parse Cool's body. Anything off-shape is null, and the caller reads level 0.
 *  With `expectedAddress`, a body for any other address is null too. */
export function parseMemberStanding(body: unknown, expectedAddress?: string, now: number = Date.now()): MemberStanding | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.ok !== true) return null;
  if (expectedAddress !== undefined) {
    // A non-string here (e.g. an index from .map) is a caller mistake: null, not a throw.
    if (typeof expectedAddress !== 'string' || !ADDRESS.test(compact(expectedAddress))) return null;
    if (typeof b.address !== 'string' || compact(b.address) !== compact(expectedAddress)) return null;
  }
  const level = b.level;
  if (level !== 0 && level !== 1 && level !== 2) return null;
  const min = b.minStakeLuna;
  if (typeof min !== 'number' || !Number.isSafeInteger(min) || min < 0) return null;
  // The level must agree with the stake it is built on. A server that says 2
  // over a 5 NIM stake is wrong, and the lower of the two is the safe reading.
  const level2 = Math.min(level, levelForStake(min)) as MemberLevel;
  // A shorter window is a looser minimum, so it cannot earn the discount.
  let windowDays = MEMBER_WINDOW_DAYS;
  if (b.windowDays !== undefined) {
    if (typeof b.windowDays !== 'number' || !Number.isInteger(b.windowDays) || b.windowDays < MEMBER_WINDOW_DAYS) return null;
    windowDays = b.windowDays;
  }
  let asOf: number | null = null;
  if (b.asOf !== undefined) {
    if (typeof b.asOf !== 'number' || !Number.isFinite(b.asOf)) return null;
    // A broken clock cannot vouch for the stamp.
    if (!Number.isFinite(now) || b.asOf > now + AS_OF_SKEW_MS) return null;
    asOf = b.asOf;
  }
  return { level: level2, minStakeLuna: min, windowDays, asOf };
}

export function createMemberLevelReader(o: MemberLevelReaderOptions = {}): MemberLevelReader {
  const base = (o.base ?? COOL_API_BASE).replace(/\/+$/, '');
  const doFetch = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ttl = Math.max(0, o.ttlMs ?? 300_000);
  const timeoutMs = o.timeoutMs ?? 8_000;
  const now = o.now ?? Date.now;
  const cache = new Map<string, { at: number; v: MemberStanding }>();
  const inflight = new Map<string, Promise<MemberStanding>>();

  async function load(key: string): Promise<MemberStanding> {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const res = await doFetch(`${base}/api/level/${encodeURIComponent(key)}`, {
        headers: { accept: 'application/json' },
        ...(ctl ? { signal: ctl.signal } : {}),
      });
      if (!res.ok) return NONE;
      const v = parseMemberStanding(await res.json(), key, now());
      if (!v) return NONE;
      cache.set(key, { at: now(), v });
      return v;
    } catch {
      return NONE;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    read(address: string): Promise<MemberStanding> {
      const key = compact(address ?? '');
      if (!ADDRESS.test(key)) return Promise.resolve(NONE);
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttl) return Promise.resolve(hit.v);
      const running = inflight.get(key);
      if (running) return running;
      const p = load(key).finally(() => inflight.delete(key));
      inflight.set(key, p);
      return p;
    },
  };
}
