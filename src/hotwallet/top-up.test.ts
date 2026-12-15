import { describe, expect, test } from 'bun:test';
import type { StorageLike } from '../wallet/pending-tx';
import { writeHotCap, type TopUpCheck } from './cap';
import { runHotTopUp, type HotTopUpOptions } from './top-up';

function setup(cap: bigint | null, balance: bigint) {
  const data = new Map<string, string>();
  const store: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  if (cap !== null) writeHotCap('casino', 'NQ07 AA', 'NIM', cap, store);
  const state = { balance, sends: 0, seen: [] as TopUpCheck['kind'][] };
  const run = (amount: bigint, over: Partial<HotTopUpOptions> = {}) =>
    runHotTopUp({
      app: 'casino', owner: 'NQ07 AA', asset: 'NIM', amount, store,
      readBalance: async () => state.balance,
      confirm: async (c) => { state.seen.push(c.kind); return c.kind !== 'over'; },
      send: async () => { state.sends++; state.balance += amount; },
      ...over,
    });
  return { state, store, run };
}

describe('runHotTopUp', () => {
  test('within the limit: confirmed once, sent once', async () => {
    const { state, run } = setup(100n, 50n);
    expect(await run(50n)).toBe('sent');
    expect(state).toEqual({ balance: 100n, sends: 1, seen: ['within'] });
  });

  test('two at once cannot both use the same room', async () => {
    const { state, run } = setup(100n, 50n);
    expect((await Promise.all([run(50n), run(50n)])).sort()).toEqual(['busy', 'sent']);
    expect(state.balance).toBe(100n);
    expect(await run(1n)).toBe('over');
  });

  test('room used up, or a limit lowered, while the sheet is open: nothing is sent', async () => {
    const a = setup(100n, 50n);
    expect(await a.run(50n, { confirm: async () => { a.state.balance = 51n; return true; } })).toBe('over');
    const b = setup(100n, 50n);
    expect(await b.run(50n, { confirm: async () => writeHotCap('casino', 'NQ07 AA', 'NIM', 60n, b.store) })).toBe('over');
    expect(a.state.sends + b.state.sends).toBe(0);
  });

  test('over the limit is refused even if the sheet says yes; cancel and bad amounts send nothing', async () => {
    const { state, run } = setup(100n, 50n);
    expect(await run(51n, { confirm: async () => true })).toBe('over');
    expect(await run(5n, { confirm: async () => false })).toBe('cancelled');
    expect(await run(0n)).toBe('invalid');
    expect(await run(-5n)).toBe('invalid');
    expect(state.sends).toBe(0);
  });

  test('a failed send frees the lock', async () => {
    const { run } = setup(null, 0n);
    await expect(run(5n, { send: async () => { throw new Error('rejected'); } })).rejects.toThrow('rejected');
    expect(await run(5n)).toBe('sent');
  });

  test('uses the browser lock every tab shares, by app, wallet and asset', async () => {
    const names: string[] = [];
    const { run } = setup(null, 0n);
    const result = await run(5n, { locks: { request: async (name, _o, go) => { names.push(name); return go(null); } } });
    expect(result).toBe('busy');
    expect(names).toEqual(['nq-shell:hotcap:casino:NQ07AA:NIM']);
  });
});
