// Chain history parse. The row shapes are the live node's (rpc.nimiqwatch.com,
// 2026-11-11, getTransactionsByAddress for NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF
// GN7Q 714B), trimmed of proof and size.
import { describe, expect, test } from 'bun:test';
import {
  createNimHistoryPageReader, createNimHistoryReader, decodeTxMessage, groupTxsByMonth,
  NimHistoryHttpError, parseNimTransactionPage, parseNimTransactions, parseNimTx,
  type NimHistoryPage, type ShellTx, type ShellTxAccountType,
} from './chain';
import * as rootIndex from '../index';

const ME = 'NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF GN7Q 714B';
const OTHER = 'NQ60 S8EH 3NNG K591 C4U9 CJQ4 83RD 108N BC4L';
const STAKING = 'NQ77 0000 0000 0000 0000 0000 0000 0000 0001';
const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('');

const LIVE_OUT = {
  hash: '0aca56f4c59aafa37eca2c92ff8a3020ed4b806ad9d9e45f9e17717cc8290c19', blockNumber: 65310113,
  timestamp: 1793082436000, confirmations: 1319481, from: ME, fromType: 0, to: STAKING, toType: 3,
  value: 999980394000, fee: 0, senderData: '', recipientData: '0501b22abf7d99f2f972008c9fa73a113551d7b781',
  flags: 0, validityStartHeight: 65310076, networkId: 24, executionResult: true,
};
const LIVE_IN = {
  hash: 'f84bf86b15412cd381ffa9bdc786fa75c233068f2b67fd25ecbfbf4b59badbb4', blockNumber: 65308840,
  timestamp: 1793081163000, confirmations: 1320754, from: OTHER, to: ME, value: 999983394000, fee: 300,
  senderData: '', recipientData: '', executionResult: true,
};

describe('decodeTxMessage', () => {
  test('readable UTF-8 is the message, emoji and accents included', () => {
    expect(decodeTxMessage(hex('Rent share'))).toBe('Rent share');
    expect(decodeTxMessage(hex('Danke schön 🎉'))).toBe('Danke schön 🎉');
  });

  test('binary data is not a message (the live staking payload, a cashlink)', () => {
    expect(decodeTxMessage(LIVE_OUT.recipientData)).toBeNull();
    expect(decodeTxMessage('ff00ff00')).toBeNull();
  });

  test('a control character or a newline sinks it: a memo is one line', () => {
    expect(decodeTxMessage(hex('pay\nNQ07 fake'))).toBeNull();
    expect(decodeTxMessage(hex('a\u0007b'))).toBeNull();
  });

  test('bidi overrides and zero-width characters are removed', () => {
    expect(decodeTxMessage(hex('invoice\u202Efdp.exe'))).toBe('invoicefdp.exe');
    expect(decodeTxMessage(hex('\u200B\u200B'))).toBeNull();
  });

  test('bad hex is null', () => {
    for (const bad of ['', 'abc', 'zz', null, 42, undefined]) expect(decodeTxMessage(bad)).toBeNull();
  });
});

describe('parseNimTx', () => {
  test('outgoing: counterparty is the recipient', () => {
    const tx = parseNimTx(LIVE_OUT, ME)!;
    expect(tx.direction).toBe('out');
    expect(tx.counterparty).toBe(STAKING);
    expect(tx.valueLuna).toBe(999980394000);
    expect(tx.message).toBeNull();
    expect(tx.pending).toBe(false);
    expect(tx.timestamp).toBe(1793082436000);
  });

  test('incoming: counterparty is the sender, and a compact owner still matches', () => {
    const tx = parseNimTx(LIVE_IN, ME.replace(/\s/g, '').toLowerCase())!;
    expect(tx.direction).toBe('in');
    expect(tx.counterparty).toBe(OTHER);
    expect(tx.feeLuna).toBe(300);
  });

  test('to yourself is self, with no sign', () => {
    expect(parseNimTx({ ...LIVE_IN, from: ME, to: ME }, ME)!.direction).toBe('self');
  });

  test('a row that does not move money in or out of the owner is dropped', () => {
    expect(parseNimTx({ ...LIVE_IN, from: OTHER, to: STAKING }, ME)).toBeNull();
  });

  test('the message comes from recipientData', () => {
    expect(parseNimTx({ ...LIVE_IN, recipientData: hex('Birthday money') }, ME)!.message).toBe('Birthday money');
  });

  test('no block and no confirmations is pending; executionResult false is failed', () => {
    const p = parseNimTx({ ...LIVE_IN, blockNumber: null, confirmations: 0, timestamp: null }, ME)!;
    expect(p.pending).toBe(true);
    expect(p.timestamp).toBeNull();
    expect(parseNimTx({ ...LIVE_IN, executionResult: false }, ME)!.failed).toBe(true);
  });

  test('bad data is dropped, not guessed', () => {
    expect(parseNimTx(null, ME)).toBeNull();
    expect(parseNimTx({ ...LIVE_IN, hash: 'nothex' }, ME)).toBeNull();
    expect(parseNimTx({ ...LIVE_IN, from: 'NQ00 BAD' }, ME)).toBeNull();
    expect(parseNimTx({ ...LIVE_IN, value: -1 }, ME)).toBeNull();
    expect(parseNimTx({ ...LIVE_IN, value: '5' }, ME)).toBeNull();
    expect(parseNimTx({ ...LIVE_IN, to: undefined }, ME)).toBeNull();
  });
});

describe('parseNimTransactions', () => {
  test('the wrapped live body, malformed rows and duplicates dropped, order kept', () => {
    const txs = parseNimTransactions({ result: { data: [LIVE_OUT, { junk: 1 }, LIVE_IN, LIVE_OUT] } }, ME);
    expect(txs.map((t) => t.direction)).toEqual(['out', 'in']);
  });

  test('an RPC error throws, so it can never read as "no transactions"', () => {
    expect(() => parseNimTransactions({ error: { message: 'Invalid params' } }, ME)).toThrow();
    expect(() => parseNimTransactions({ error: 'Method not allowed' }, ME)).toThrow();
    expect(() => parseNimTransactions({ result: { data: null } }, ME)).toThrow();
  });

  test('an empty list is an empty history', () => {
    expect(parseNimTransactions({ result: { data: [] } }, ME)).toEqual([]);
    expect(parseNimTransactions([], ME)).toEqual([]);
  });
});

describe('groupTxsByMonth', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
  const tx = (ts: number | null, n: number): ShellTx => ({
    hash: String(n).padStart(64, '0'), direction: 'in', counterparty: OTHER, sender: OTHER, recipient: ME,
    valueLuna: 1, feeLuna: 0, timestamp: ts, message: null, pending: ts === null,
  });

  test('local calendar months, newest first, pending leading', () => {
    const groups = groupTxsByMonth([tx(at(2026, 11, 10), 1), tx(null, 2), tx(at(2026, 11, 1), 3), tx(at(2026, 10, 31), 4), tx(at(2025, 11, 2), 5)]);
    expect(groups.map((g) => [g.key, g.txs.length])).toEqual([
      ['pending', 1], ['2026-11', 2], ['2026-10', 1], ['2025-11', 1],
    ]);
  });
});

describe('createNimHistoryReader', () => {
  test('one request, three params (the node refuses two), startAt passed through', async () => {
    const bodies: { method: string; params: unknown[] }[] = [];
    const read = createNimHistoryReader({
      rpc: 'https://a.example',
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return { ok: true, status: 200, json: async () => ({ result: { data: [LIVE_IN] } }) } as Response;
      }) as unknown as typeof fetch,
    });
    const first = await read(ME.replace(/\s/g, ''), { max: 20 });
    expect(first).toHaveLength(1);
    await read(ME, { max: 20, startAt: LIVE_OUT.hash });
    expect(bodies).toEqual([
      { jsonrpc: '2.0', id: 1, method: 'getTransactionsByAddress', params: [ME, 20, null] } as never,
      { jsonrpc: '2.0', id: 1, method: 'getTransactionsByAddress', params: [ME, 20, LIVE_OUT.hash] } as never,
    ]);
  });

  test('a cursor that is not a hash is dropped rather than sent', async () => {
    let params: unknown[] = [];
    const read = createNimHistoryReader({
      rpc: 'https://a.example',
      fetchImpl: (async (_u: string, init: RequestInit) => {
        params = JSON.parse(String(init.body)).params;
        return { ok: true, status: 200, json: async () => ({ result: { data: [] } }) } as Response;
      }) as unknown as typeof fetch,
    });
    await read(ME, { max: 5, startAt: '"; drop' });
    expect(params[2]).toBeNull();
  });

  test('fails over in order and throws when every node fails', async () => {
    const urls: string[] = [];
    const read = createNimHistoryReader({
      rpc: ['https://a.example', 'https://b.example'],
      fetchImpl: (async (url: string) => {
        urls.push(url);
        return { ok: false, status: 429, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    });
    await expect(read(ME, { max: 3 })).rejects.toThrow();
    expect(urls).toEqual(['https://a.example', 'https://b.example']);
  });
});

describe('senderType and recipientType', () => {
  test('numeric encodings 0..3 map to basic, vesting, htlc, staking', () => {
    const cases: [number, ShellTxAccountType][] = [
      [0, 'basic'], [1, 'vesting'], [2, 'htlc'], [3, 'staking'],
    ];
    for (const [code, name] of cases) {
      const tx = parseNimTx({ ...LIVE_IN, fromType: code, toType: code }, ME)!;
      expect(tx.senderType).toBe(name);
      expect(tx.recipientType).toBe(name);
    }
    const out = parseNimTx(LIVE_OUT, ME)!;
    expect(out.senderType).toBe('basic');
    expect(out.recipientType).toBe('staking');
    const incoming = parseNimTx(LIVE_IN, ME)!;
    expect(incoming.senderType).toBeUndefined();
    expect(incoming.recipientType).toBeUndefined();
    expect('senderType' in incoming).toBe(false);
    expect('recipientType' in incoming).toBe(false);
  });

  test('string encodings are accepted case-insensitively', () => {
    const cases: [string, ShellTxAccountType][] = [
      ['basic', 'basic'], ['Basic', 'basic'],
      ['vesting', 'vesting'], ['VESTING', 'vesting'],
      ['htlc', 'htlc'], ['HTLC', 'htlc'],
      ['staking', 'staking'], ['Staking', 'staking'],
    ];
    for (const [raw, expected] of cases) {
      const tx = parseNimTx({ ...LIVE_IN, fromType: raw, toType: raw }, ME)!;
      expect(tx.senderType).toBe(expected);
      expect(tx.recipientType).toBe(expected);
    }
  });

  test('unknown account types stay undefined and never drop the row', () => {
    for (const bad of [-1, 4, 1.5, Number.NaN, 'contract', '', null, undefined, {}]) {
      const tx = parseNimTx({ ...LIVE_IN, fromType: bad, toType: bad }, ME);
      expect(tx).not.toBeNull();
      expect(tx!.senderType).toBeUndefined();
      expect(tx!.recipientType).toBeUndefined();
    }
  });
});

describe('parseNimTransactionPage', () => {
  const mkHash = (n: number) => n.toString(16).padStart(64, '0');

  test('empty list returns zero counts and null lastRawHash', () => {
    expect(parseNimTransactionPage({ result: { data: [] } }, ME)).toEqual({
      rows: [], rawCount: 0, droppedCount: 0, harmlessCount: 0, lastRawHash: null,
    });
    expect(parseNimTransactionPage([], ME)).toEqual({
      rows: [], rawCount: 0, droppedCount: 0, harmlessCount: 0, lastRawHash: null,
    });
  });

  test('classifies good, duplicate, unrelated and broken rows accurately', () => {
    const unrelated = { ...LIVE_IN, hash: mkHash(99), from: OTHER, to: STAKING };
    const brokenDupHash = { hash: LIVE_OUT.hash, value: -1 };
    const page = parseNimTransactionPage(
      { result: { data: [LIVE_OUT, { junk: 1 }, LIVE_IN, LIVE_OUT, unrelated, brokenDupHash] } },
      ME,
    );
    expect(page.rawCount).toBe(6);
    expect(page.rows.map((t) => t.hash)).toEqual([LIVE_OUT.hash, LIVE_IN.hash]);
    expect(page.harmlessCount).toBe(2); // duplicate LIVE_OUT + unrelated
    expect(page.droppedCount).toBe(2); // { junk: 1 } + brokenDupHash
    expect(page.rows.length + page.harmlessCount + page.droppedCount).toBe(page.rawCount);
    expect(page.lastRawHash).toBe(LIVE_OUT.hash);
  });

  test('lastRawHash when the last row is broken', () => {
    const validUpperHash = mkHash(0xabcdef).toUpperCase();
    const brokenWithHash = { hash: `0x${validUpperHash}`, from: 'BAD', to: ME, value: 1 };
    const p1 = parseNimTransactionPage({ result: { data: [LIVE_IN, brokenWithHash] } }, ME);
    expect(p1.droppedCount).toBe(1);
    expect(p1.lastRawHash).toBe(validUpperHash.toLowerCase());

    const p2 = parseNimTransactionPage({ result: { data: [LIVE_IN, { junk: 1 }] } }, ME);
    expect(p2.droppedCount).toBe(1);
    expect(p2.lastRawHash).toBeNull();

    const p3 = parseNimTransactionPage({ result: { data: [LIVE_IN, { hash: 'not-a-hash', value: 1 }] } }, ME);
    expect(p3.droppedCount).toBe(1);
    expect(p3.lastRawHash).toBeNull();

    const p4 = parseNimTransactionPage({ result: { data: [LIVE_IN, null] } }, ME);
    expect(p4.droppedCount).toBe(1);
    expect(p4.lastRawHash).toBeNull();
  });

  test('counts always add up across 300 random mixes of good, broken, duplicate and unrelated rows', () => {
    // Seeded xorshift32 so failures are reproducible.
    let state = 0x5f3759df;
    const nextInt = (max: number) => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) % max;
    };

    for (let trial = 0; trial < 300; trial += 1) {
      const len = nextInt(36);
      const raw: unknown[] = [];
      const seenHashes: string[] = [];
      let expectedRows = 0;
      let expectedHarmless = 0;
      let expectedDropped = 0;
      let expectedLastHash: string | null = null;
      let hashSeq = trial * 100 + 1;

      for (let i = 0; i < len; i += 1) {
        const kind = nextInt(6);
        if (kind <= 1) {
          // Good row involving ME (in, out, or self)
          const h = mkHash(hashSeq++);
          const dir = nextInt(3);
          const from = dir === 0 ? OTHER : ME;
          const to = dir === 1 ? OTHER : ME;
          raw.push({ ...LIVE_IN, hash: h, from, to, value: nextInt(10000) });
          seenHashes.push(h);
          expectedRows += 1;
          expectedLastHash = h;
        } else if (kind === 2 && seenHashes.length > 0) {
          // Exact duplicate of an already-seen hash on this page
          const dup = seenHashes[nextInt(seenHashes.length)]!;
          const hashStr = nextInt(2) === 0 ? dup : dup.toUpperCase();
          raw.push({ ...LIVE_IN, hash: hashStr, from: OTHER, to: ME, value: 10 });
          expectedHarmless += 1;
          expectedLastHash = dup;
        } else if (kind === 3) {
          // Well-formed unrelated row
          const h = mkHash(hashSeq++);
          raw.push({ ...LIVE_IN, hash: h, from: OTHER, to: STAKING, value: 500 });
          expectedHarmless += 1;
          expectedLastHash = h;
        } else if (kind === 4) {
          // Broken row WITH a valid hash (including sometimes reusing a seen hash)
          const h = seenHashes.length > 0 && nextInt(2) === 0
            ? seenHashes[nextInt(seenHashes.length)]!
            : mkHash(hashSeq++);
          const variant = nextInt(3);
          if (variant === 0) raw.push({ ...LIVE_IN, hash: h.toUpperCase(), value: -5 });
          else if (variant === 1) raw.push({ ...LIVE_IN, hash: `0x${h}`, from: 'NQ00 BAD' });
          else raw.push({ hash: h, value: '123', from: OTHER, to: ME });
          expectedDropped += 1;
          expectedLastHash = h;
        } else {
          // Broken row WITHOUT a valid hash
          const variant = nextInt(4);
          if (variant === 0) raw.push(null);
          else if (variant === 1) raw.push({ junk: i });
          else if (variant === 2) raw.push({ ...LIVE_IN, hash: 'short' });
          else raw.push('not-an-object');
          expectedDropped += 1;
          expectedLastHash = null;
        }
      }

      const body = { result: { data: raw } };
      const page: NimHistoryPage = parseNimTransactionPage(body, ME);
      expect(page.rawCount).toBe(len);
      expect(page.rows.length + page.harmlessCount + page.droppedCount).toBe(page.rawCount);
      expect(page.rows.length).toBe(expectedRows);
      expect(page.harmlessCount).toBe(expectedHarmless);
      expect(page.droppedCount).toBe(expectedDropped);
      expect(page.lastRawHash).toBe(expectedLastHash);
      expect(parseNimTransactions(body, ME)).toEqual(page.rows);
    }
  });
});

describe('createNimHistoryPageReader', () => {
  test('first page may fail over, then cursor pages stay on the winning node and throw if it fails', async () => {
    const calls: { url: string; startAt: unknown }[] = [];
    let failNodeB = false;

    const readPage = createNimHistoryPageReader({
      rpc: ['https://a.example', 'https://b.example', 'https://c.example'],
      fetchImpl: (async (url: string, init: RequestInit) => {
        const params = JSON.parse(String(init.body)).params as [string, number, string | null];
        calls.push({ url, startAt: params[2] });
        if (url === 'https://a.example') {
          return { ok: false, status: 503, json: async () => ({}) } as Response;
        }
        if (url === 'https://b.example') {
          if (failNodeB) return { ok: false, status: 500, json: async () => ({}) } as Response;
          const rows = params[2] === null ? [LIVE_OUT] : [LIVE_IN];
          return { ok: true, status: 200, json: async () => ({ result: { data: rows } }) } as Response;
        }
        return { ok: true, status: 200, json: async () => ({ result: { data: [] } }) } as Response;
      }) as unknown as typeof fetch,
    });

    // Page 1: fails over from a -> b
    const page1 = await readPage(ME, { max: 20 });
    expect(page1.rawCount).toBe(1);
    expect(page1.rows).toHaveLength(1);
    expect(page1.lastRawHash).toBe(LIVE_OUT.hash);

    // Page 2 with compact lowercase address still sticks to node b (no request to a)
    const page2 = await readPage(ME.replace(/\s+/g, '').toLowerCase(), { max: 20, startAt: page1.lastRawHash });
    expect(page2.rows.map((r) => r.hash)).toEqual([LIVE_IN.hash]);

    // Page 3: node b fails -> must throw, must NOT fall over to a or c
    failNodeB = true;
    await expect(readPage(ME, { max: 20, startAt: page2.lastRawHash })).rejects.toThrow(/500/);

    expect(calls).toEqual([
      { url: 'https://a.example', startAt: null },
      { url: 'https://b.example', startAt: null },
      { url: 'https://b.example', startAt: LIVE_OUT.hash },
      { url: 'https://b.example', startAt: LIVE_IN.hash },
    ]);
  });

  test('tracks pinned nodes independently per address and allows failover again on a new first page', async () => {
    const calls: { url: string; address: string; startAt: unknown }[] = [];
    let aFailsForMe = true;

    const readPage = createNimHistoryPageReader({
      rpc: ['https://a.example', 'https://b.example'],
      fetchImpl: (async (url: string, init: RequestInit) => {
        const [address, , startAt] = JSON.parse(String(init.body)).params as [string, number, string | null];
        calls.push({ url, address, startAt });
        if (url === 'https://a.example' && address === ME && aFailsForMe) {
          return { ok: false, status: 502, json: async () => ({}) } as Response;
        }
        const row = address === ME ? LIVE_IN : { ...LIVE_IN, from: ME, to: OTHER };
        return { ok: true, status: 200, json: async () => ({ result: { data: [row] } }) } as Response;
      }) as unknown as typeof fetch,
    });

    await readPage(ME, { max: 5 }); // ME -> pinned to b
    await readPage(OTHER, { max: 5 }); // OTHER -> pinned to a
    await readPage(ME, { max: 5, startAt: LIVE_IN.hash }); // ME cursor -> b
    await readPage(OTHER, { max: 5, startAt: LIVE_IN.hash }); // OTHER cursor -> a

    // New first page for ME when node a is healthy again re-pins ME to a
    aFailsForMe = false;
    await readPage(ME, { max: 5 });
    await readPage(ME, { max: 5, startAt: LIVE_IN.hash });

    expect(calls).toEqual([
      { url: 'https://a.example', address: ME, startAt: null },
      { url: 'https://b.example', address: ME, startAt: null },
      { url: 'https://a.example', address: OTHER, startAt: null },
      { url: 'https://b.example', address: ME, startAt: LIVE_IN.hash },
      { url: 'https://a.example', address: OTHER, startAt: LIVE_IN.hash },
      { url: 'https://a.example', address: ME, startAt: null },
      { url: 'https://a.example', address: ME, startAt: LIVE_IN.hash },
    ]);
  });

  test('cold cursor call tries only the first node and does not fail over', async () => {
    const urls: string[] = [];
    const readPage = createNimHistoryPageReader({
      rpc: ['https://a.example', 'https://b.example'],
      fetchImpl: (async (url: string) => {
        urls.push(url);
        return { ok: false, status: 503, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    });
    await expect(readPage(ME, { max: 5, startAt: LIVE_OUT.hash })).rejects.toThrow(/503/);
    expect(urls).toEqual(['https://a.example']);
  });

  test('HTTP 429 throws an Error with "429" in message and numeric status 429', async () => {
    const readFirst = createNimHistoryPageReader({
      rpc: ['https://a.example', 'https://b.example'],
      fetchImpl: (async () => ({ ok: false, status: 429, json: async () => ({}) }) as Response) as unknown as typeof fetch,
    });
    let err: unknown;
    try {
      await readFirst(ME, { max: 5 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(NimHistoryHttpError);
    expect((err as Error).message).toContain('429');
    expect((err as { status?: unknown }).status).toBe(429);

    // Also on a cursor page without failing over to the second node
    const urls: string[] = [];
    let pageNum = 0;
    const readCursor = createNimHistoryPageReader({
      rpc: ['https://a.example', 'https://b.example'],
      fetchImpl: (async (url: string) => {
        urls.push(url);
        pageNum += 1;
        if (pageNum === 1) {
          return { ok: true, status: 200, json: async () => ({ result: { data: [LIVE_OUT] } }) } as Response;
        }
        return { ok: false, status: 429, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    });
    const p1 = await readCursor(ME, { max: 5 });
    let cursorErr: unknown;
    try {
      await readCursor(ME, { max: 5, startAt: p1.lastRawHash });
    } catch (e) {
      cursorErr = e;
    }
    expect(cursorErr).toBeInstanceOf(Error);
    expect((cursorErr as Error).message).toContain('429');
    expect((cursorErr as { status?: unknown }).status).toBe(429);
    expect(urls).toEqual(['https://a.example', 'https://a.example']);
  });
});

describe('createNimHistoryReader backwards compatibility and exports', () => {
  test('output is unchanged for existing fixtures', async () => {
    const payloads = [
      { result: { data: [LIVE_IN] } },
      { result: { data: [LIVE_OUT, { junk: 1 }, LIVE_IN, LIVE_OUT] } },
      { result: { data: [] } },
    ];
    let i = 0;
    const read = createNimHistoryReader({
      rpc: 'https://a.example',
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => payloads[i++],
      }) as Response) as unknown as typeof fetch,
    });

    const first = await read(ME, { max: 20 });
    expect(first).toEqual([{
      hash: LIVE_IN.hash,
      direction: 'in',
      counterparty: OTHER,
      sender: OTHER,
      recipient: ME,
      valueLuna: 999983394000,
      feeLuna: 300,
      timestamp: 1793081163000,
      message: null,
      pending: false,
      blockNumber: 65308840,
      confirmations: 1320754,
    }]);

    const mixed = await read(ME, { max: 20 });
    expect(mixed).toEqual(parseNimTransactions(payloads[1], ME));
    expect(mixed.map((t) => t.direction)).toEqual(['out', 'in']);

    const empty = await read(ME, { max: 20 });
    expect(empty).toEqual([]);
  });

  test('createNimHistoryReader exposes numeric status 429 on HTTP 429', async () => {
    const read = createNimHistoryReader({
      rpc: 'https://a.example',
      fetchImpl: (async () => ({ ok: false, status: 429, json: async () => ({}) }) as Response) as unknown as typeof fetch,
    });
    let err: unknown;
    try {
      await read(ME, { max: 5 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('429');
    expect((err as { status?: unknown }).status).toBe(429);
  });

  test('new history exports are re-exported from src/index.ts', () => {
    expect(rootIndex.parseNimTransactionPage).toBe(parseNimTransactionPage);
    expect(rootIndex.createNimHistoryPageReader).toBe(createNimHistoryPageReader);
    expect(rootIndex.NimHistoryHttpError).toBe(NimHistoryHttpError);
  });
});

test('page reader: a damaged cursor throws, it never reads the first page again', async () => {
  let calls = 0;
  const read = createNimHistoryPageReader({
    rpc: 'https://one.test',
    fetchImpl: (async () => {
      calls += 1;
      return new Response(JSON.stringify({ result: { data: [] } }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const owner = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
  await expect(read(owner, { max: 10, startAt: 'ab12' })).rejects.toThrow(/startAt/);
  expect(calls).toBe(0);
  expect((await read(owner, { max: 10 })).rawCount).toBe(0);
});
