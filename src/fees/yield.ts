// The ONE staking yield figure for the fleet (fee rule, 2026-12-03): nimiq.cool's
// measured network rate, `apyBps` on GET /api/pool. Before this, three sites
// showed three numbers for one chain (12%, 17%, 8.43%). Null means Cool has not
// measured it, and a site renders nothing rather than a constant.

import { COOL_API_BASE } from './member';

export async function readNetworkYieldBps(
  o: { base?: string; fetchImpl?: typeof fetch } = {},
): Promise<number | null> {
  const base = (o.base ?? COOL_API_BASE).replace(/\/+$/, '');
  const doFetch = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  try {
    const res = await doFetch(`${base}/api/pool`, { headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { apyBps?: unknown } | null;
    const bps = body?.apyBps;
    return typeof bps === 'number' && Number.isFinite(bps) && bps > 0 && bps < 10_000 ? Math.round(bps) : null;
  } catch {
    return null;
  }
}
