import { describe, expect, test } from 'bun:test';
import type { StorageLike } from '../wallet/pending-tx';
import { writeHotCap, type TopUpCheck } from './cap';
import { PENDING_TOP_UP_MS } from './pending-top-up';
import { runHotTopUp, TopUpNotSent, type HotTopUpOptions, type TopUpLocks } from './top-up';

const PENDING = 'nq-shell:hotcap:casino:NQ07AA:NIM:pending';

function fakeLocks(): TopUpLocks {
  const open = new Set<string>();
  return {
    async request(name, _o, run) {
      if (open.has(name)) return run(null);
      open.add(name);
      try {
        return await run({});
      } finally {
        open.delete(name);
      }
    },
  };
}

function setup(cap: bigint | null, balance: bigint) {
  const data = new Map<string, string>();
  const store: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  if (cap !== null) writeHotCap('casino', 'NQ07 AA', 'NIM', cap, store);
  const state = { balance, sends: 0, seen: [] as TopUpCheck['kind'][] };
  const locks = fakeLocks();
  const run = (amount: bigint, over: Partial<HotTopUpOptions> = {}) =>
    runHotTopUp({
      app: 'casino', owner: 'NQ07 AA', asset: 'NIM', amount, store, locks,
      readBalance: async () => state.balance,
      confirm: async (c) => { state.seen.push(c.kind); return c.kind !== 'over'; },
      send: async () => { state.sends++; state.balance += amount; },
      ...over,
    });
  return { state, store, run };
}

describe('runHotTopUp', () => {
  test('within the limit: confirmed once, sent once', async () => {
    const { state, store, run } = setup(100n, 50n);
    expect(await run(50n)).toBe('sent');
    expect(state).toEqual({ balance: 100n, sends: 1, seen: ['within'] });
    expect(store.getItem(PENDING)).toBeNull();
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

  test('a send that may have gone out keeps its room; one that never left gives it back', async () => {
    const { state, store, run } = setup(100n, 50n);
    await expect(run(50n, { send: async () => { throw new TopUpNotSent('closed'); } })).rejects.toThrow('closed');
    expect(store.getItem(PENDING)).toBeNull();
    await expect(run(50n, { send: async () => { throw new Error('timeout'); } })).rejects.toThrow('timeout');
    expect(await run(1n)).toBe('over');
    state.balance = 100n; // it arrived after all: counted once, not twice
    writeHotCap('casino', 'NQ07 AA', 'NIM', 110n, store);
    expect(await run(10n)).toBe('sent');
    expect(store.getItem(PENDING)).toBeNull();
  });

  test('a new limit does not forget a payment on its way', async () => {
    const { store, run } = setup(100n, 50n);
    await expect(run(50n, { send: async () => { throw new Error('timeout'); } })).rejects.toThrow();
    writeHotCap('casino', 'NQ07 AA', 'NIM', 120n, store);
    expect(await run(21n)).toBe('over');
    expect(await run(20n)).toBe('sent');
  });

  test('a tab that dies mid-send leaves its amount counted for the next tab', async () => {
    const { state, run } = setup(100n, 50n);
    void run(50n, { send: () => new Promise(() => {}) });
    await new Promise((r) => setTimeout(r, 0));
    const nextTab = { locks: fakeLocks() };
    expect(await run(50n, nextTab)).toBe('over');
    expect(state.sends).toBe(0);
    expect(await run(50n, { ...nextTab, now: () => Date.now() + PENDING_TOP_UP_MS })).toBe('sent');
  });

  test('several waiting payments add up, and each clears as it arrives', async () => {
    const { state, run } = setup(100n, 50n);
    const lost = { send: async () => { throw new Error('timeout'); } };
    await expect(run(20n, lost)).rejects.toThrow();
    await expect(run(20n, lost)).rejects.toThrow();
    expect(await run(11n)).toBe('over');
    state.balance = 70n;
    expect(await run(11n)).toBe('over');
    expect(await run(10n)).toBe('sent');
  });

  test('a later payment that lands first does not stand in for an earlier one', async () => {
    const { state, run } = setup(200n, 50n);
    await expect(run(50n, { send: async () => { throw new Error('timeout'); } })).rejects.toThrow();
    expect(await run(50n)).toBe('sent'); // balance 100, the first 50 still on its way
    expect(await run(51n)).toBe('over');
    state.balance = 150n; // the first one lands
    expect(await run(50n)).toBe('sent');
  });

  test('no Web Locks, a full store or a damaged record: nothing is sent', async () => {
    const { state, store, run } = setup(100n, 50n);
    expect(await run(5n, { locks: null })).toBe('blocked');
    expect(await run(5n, { store: null })).toBe('blocked');
    expect(await run(5n, { store: { ...store, setItem: () => { throw new Error('quota'); } } })).toBe('blocked');
    expect(await run(5n, { store: { ...store, setItem: () => {} } })).toBe('blocked'); // says yes, keeps nothing
    for (const bad of ['{', '{}', '[null]', '[{"u":"-5","b":"1","t":1}]']) {
      store.setItem(PENDING, bad);
      expect(await run(5n)).toBe('blocked');
    }
    expect(state.sends).toBe(0);
    writeHotCap('casino', 'NQ07 AA', 'NIM', 100n, store); // the way out
    expect(await run(5n)).toBe('sent');
  });

  test('uses the browser lock every tab shares, by app, wallet and asset; blocks without it', async () => {
    const { run } = setup(null, 0n);
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const names: string[] = [];
    const stub = (locks?: TopUpLocks) => Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true });
    try {
      stub({ request: async (name, _o, go) => { names.push(name); return go(null); } });
      expect(await run(5n, { locks: undefined })).toBe('busy');
      expect(names).toEqual(['nq-shell:hotcap:casino:NQ07AA:NIM']);
      stub();
      expect(await run(5n, { locks: undefined })).toBe('blocked');
    } finally {
      if (had) Object.defineProperty(globalThis, 'navigator', had);
      else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });
});
