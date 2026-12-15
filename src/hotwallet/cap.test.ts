import { describe, expect, test } from 'bun:test';
import { checkTopUp, clearHotCap, hotCapKey, maxTopUp, readHotCap, writeHotCap } from './cap';
import type { StorageLike } from '../wallet/pending-tx';

function mem(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const throwing: StorageLike = {
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('quota'); },
  removeItem() { throw new Error('denied'); },
};
const A = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';

describe('hot wallet cap store', () => {
  test('round trips per app, owner and asset, as base units', () => {
    const s = mem();
    expect(writeHotCap('casino', A, 'NIM', 5_000_000n, s, 1)).toBe(true);
    expect(readHotCap('casino', A, 'NIM', s)).toEqual({ units: 5_000_000n, asset: 'NIM', setAt: 1 });
    // another app, another asset, another wallet: no cap
    expect(readHotCap('hashmark', A, 'NIM', s)).toBeNull();
    expect(readHotCap('casino', A, 'USDC', s)).toBeNull();
    expect(readHotCap('casino', 'NQ99 1111', 'NIM', s)).toBeNull();
  });

  test('address spelling does not split one wallet into two', () => {
    const s = mem();
    writeHotCap('casino', A.toLowerCase(), 'nim', 7n, s);
    expect(readHotCap('casino', A.replace(/\s/g, ''), 'NIM', s)?.units).toBe(7n);
    expect(hotCapKey('casino', 'nq07 aa', 'nim')).toBe('nq-shell:hotcap:casino:NQ07AA:NIM');
  });

  test('a damaged record locks the wallet at 0, never reads as no limit', () => {
    const s = mem();
    for (const bad of ['{', '{"u":-5,"a":"NIM"}', '{"u":"1e9","a":"NIM"}', '{"u":"12"}', '{"u":100,"a":"NIM"}', '"x"', 'null', '']) {
      s.setItem(hotCapKey('casino', A, 'NIM'), bad);
      expect(readHotCap('casino', A, 'NIM', s)?.units).toBe(0n);
      expect(checkTopUp(0n, 1n, readHotCap('casino', A, 'NIM', s)).kind).toBe('over');
    }
  });

  test('storage that throws: read is a 0 limit, write reports failure, nothing throws', () => {
    expect(readHotCap('casino', A, 'NIM', throwing)?.units).toBe(0n);
    expect(readHotCap('casino', A, 'NIM', null)?.units).toBe(0n);
    expect(writeHotCap('casino', A, 'NIM', 1n, throwing)).toBe(false);
    expect(clearHotCap('casino', A, 'NIM', throwing)).toBe(false);
    expect(writeHotCap('casino', A, 'NIM', 1n, null)).toBe(false);
  });

  test('negative caps are refused; clear goes back to none', () => {
    const s = mem();
    expect(writeHotCap('casino', A, 'NIM', -1n, s)).toBe(false);
    writeHotCap('casino', A, 'NIM', 3n, s);
    expect(clearHotCap('casino', A, 'NIM', s)).toBe(true);
    expect(readHotCap('casino', A, 'NIM', s)).toBeNull();
  });
});

describe('top-up check', () => {
  const cap = { units: 100n, asset: 'NIM', setAt: 0 };
  test('no cap is its own state, not zero and not silently unlimited', () => {
    expect(checkTopUp(10n, 5n, null)).toEqual({ kind: 'no-cap', after: 15n });
    expect(maxTopUp(10n, null)).toBeNull();
  });
  test('exactly at the cap is within; one unit past is over', () => {
    expect(checkTopUp(60n, 40n, cap)).toEqual({ kind: 'within', after: 100n, cap, room: 0n });
    expect(checkTopUp(60n, 41n, cap)).toEqual({ kind: 'over', after: 101n, cap, over: 1n });
  });
  test('max top-up is the room left, zero when already over', () => {
    expect(maxTopUp(30n, cap)).toBe(70n);
    expect(maxTopUp(150n, cap)).toBe(0n);
  });
  test('zero and negative amounts are invalid, capped or not', () => {
    for (const amount of [0n, -1n]) for (const c of [cap, null]) expect(checkTopUp(10n, amount, c)).toEqual({ kind: 'invalid', after: 10n });
  });
  test('a negative balance cannot open room under the cap', () => {
    expect(checkTopUp(-500n, 120n, cap).kind).toBe('over');
  });
});
