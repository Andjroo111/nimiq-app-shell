import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { FEE_TABLE, feeBps, feeLuna, fmtFeeBps, levelForStake, MEMBER_LEVEL_LUNA } from './rule';
import { createMemberLevelReader, parseMemberStanding } from './member';
import { readNetworkYieldBps } from './yield';
import { mountFeeTable } from '../ui/fee-table';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';

const ME = 'NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF GN7Q 714B';
const NIM = 100_000;
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response;

describe('the rule', () => {
  test('the four rows match RULE.md, in its order', () => {
    expect(FEE_TABLE.map((r) => [r.kind, ...r.bps])).toEqual([
      ['pay', 0, 0, 0], ['swap', 30, 20, 10], ['win', 75, 75, 75], ['pool', 500, 500, 500], ['earn', 300, 200, 100],
    ]);
  });
  test('levels at 1M and 10M NIM', () => {
    expect(MEMBER_LEVEL_LUNA).toEqual([1_000_000 * NIM, 10_000_000 * NIM]);
    expect(levelForStake(999_999 * NIM)).toBe(0);
    expect(levelForStake(1_000_000 * NIM)).toBe(1);
    expect(levelForStake(10_000_000 * NIM)).toBe(2);
    expect(levelForStake(Number.NaN)).toBe(0);
  });
  test('fee rounds down in the payer\'s favour and is never negative', () => {
    expect(feeBps('earn', 1)).toBe(200);
    expect(feeLuna('swap', 333, 0)).toBe(0);
    expect(feeLuna('earn', 100 * NIM, 0)).toBe(3 * NIM);
    expect(feeLuna('pay', 100 * NIM, 0)).toBe(0);
    expect(feeLuna('win', -5, 0)).toBe(0);
    // past 2^53 / 300: exact, where a plain luna * bps would round
    expect(feeLuna('earn', 900_000_000 * NIM + 33_333, 0)).toBe(2_700_000_000_000 + 999);
  });
  test('percents: whole bare, the rest to two places', () => {
    expect(fmtFeeBps(300, 'en')).toBe('3%');
    expect(fmtFeeBps(30, 'en')).toBe('0.30%');
    expect(fmtFeeBps(75, 'en')).toBe('0.75%');
  });
});

describe('member level read', () => {
  const ok = { ok: true, address: ME, level: 1, minStakeLuna: 2_000_000 * NIM, windowDays: 7, thresholdsLuna: [1e11, 1e12], asOf: 1 };

  test('reads Cool once per address within the TTL, at /api/level/:address', async () => {
    const urls: string[] = [];
    const r = createMemberLevelReader({ base: 'https://cool.test/', fetchImpl: (async (u: string) => { urls.push(u); return json(ok); }) as unknown as typeof fetch });
    expect((await r.read(ME)).level).toBe(1);
    expect((await r.read(ME.replace(/ /g, ''))).level).toBe(1);
    expect(urls).toEqual(['https://cool.test/api/level/NQ53VN1CMLA8YNXD7HR1CDYKDHHFGN7Q714B']);
  });

  test('every failure is level 0, never a guess upward', async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => { throw new Error('down'); },
      async () => json(ok, false),
      async () => json({ ok: false, error: 'invalid address' }),
      async () => json({ ...ok, level: 3 }),
      async () => json({ ...ok, minStakeLuna: 'lots' }),
      async () => json(null),
    ];
    for (const f of cases) {
      const r = createMemberLevelReader({ fetchImpl: f as unknown as typeof fetch });
      expect((await r.read(ME)).level).toBe(0);
    }
    const none = createMemberLevelReader({ fetchImpl: (async () => json(ok)) as unknown as typeof fetch });
    expect((await none.read('not an address')).level).toBe(0);
  });

  test('a level the stake does not support is lowered to what the stake earns', () => {
    expect(parseMemberStanding({ ...ok, level: 2, minStakeLuna: 5 * NIM })!.level).toBe(0);
  });

  test('a body for another address, or none when one is expected, is null', () => {
    const OTHER = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
    expect(parseMemberStanding(ok, ME.replace(/ /g, '').toLowerCase(), 1)).not.toBeNull();
    expect(parseMemberStanding({ ...ok, address: OTHER }, ME, 1)).toBeNull();
    const { address: _a, ...noAddress } = ok;
    expect(parseMemberStanding(noAddress, ME, 1)).toBeNull();
    expect(parseMemberStanding(noAddress, undefined, 1)).not.toBeNull();
    expect(parseMemberStanding(ok, 0 as unknown as string, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, address: '   ' }, '', 1)).toBeNull();
  });

  test('the reader drops a reply for a different address', async () => {
    const r = createMemberLevelReader({ fetchImpl: (async () => json({ ...ok, address: 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000' })) as unknown as typeof fetch });
    expect((await r.read(ME)).level).toBe(0);
  });

  test('minStakeLuna must be a non-negative safe integer', () => {
    expect(parseMemberStanding({ ...ok, minStakeLuna: 2_000_000 * NIM + 0.5 }, ME, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, minStakeLuna: 2 ** 53 }, ME, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, minStakeLuna: -1 }, ME, 1)).toBeNull();
  });

  test('windowDays shorter than 7, fractional or not finite is null; missing is 7', () => {
    expect(parseMemberStanding({ ...ok, windowDays: 3 }, ME, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, windowDays: 7.5 }, ME, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, windowDays: Infinity }, ME, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, windowDays: '7' }, ME, 1)).toBeNull();
    expect(parseMemberStanding({ ...ok, windowDays: 30 }, ME, 1)!.windowDays).toBe(30);
    const { windowDays: _w, ...noWindow } = ok;
    expect(parseMemberStanding(noWindow, ME, 1)!.windowDays).toBe(7);
  });

  test('asOf must be a number no more than 5 minutes ahead', () => {
    const now = 1_000_000_000_000;
    expect(parseMemberStanding({ ...ok, asOf: '1' }, ME, now)).toBeNull();
    expect(parseMemberStanding({ ...ok, asOf: now + 5 * 60_000 + 1 }, ME, now)).toBeNull();
    expect(parseMemberStanding({ ...ok, asOf: now + 5 * 60_000 }, ME, now)!.asOf).toBe(now + 5 * 60_000);
    const { asOf: _t, ...noAsOf } = ok;
    expect(parseMemberStanding(noAsOf, ME, now)!.asOf).toBeNull();
    expect(parseMemberStanding({ ...ok, asOf: 9_999_999_999_999 }, ME, Number.NaN)).toBeNull();
  });
});

describe('yield', () => {
  test('apyBps from Cool, null when unmeasured or off-shape', async () => {
    const at = (body: unknown) => readNetworkYieldBps({ fetchImpl: (async () => json(body)) as unknown as typeof fetch });
    expect(await at({ apyBps: 843 })).toBe(843);
    expect(await at({ apyBps: null })).toBeNull();
    expect(await at({ apyBps: 1_700_000 })).toBeNull();
    expect(await readNetworkYieldBps({ fetchImpl: (async () => { throw new Error('x'); }) as unknown as typeof fetch })).toBeNull();
  });
});

describe('fee table', () => {
  let saved: Record<string, unknown> = {};
  const KEYS = ['window', 'document', 'HTMLElement'] as const;
  beforeEach(() => {
    const w = new Window();
    for (const k of KEYS) { saved[k] = (globalThis as Record<string, unknown>)[k]; (globalThis as Record<string, unknown>)[k] = (w as unknown as Record<string, unknown>)[k]; }
  });
  afterEach(() => { for (const k of KEYS) (globalThis as Record<string, unknown>)[k] = saved[k]; saved = {}; });

  test('renders the four rows with their bases, and marks the member column', () => {
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', storageKey: 'x' });
    i18n.setLanguage('en');
    const host = document.createElement('div');
    const h = mountFeeTable(host, { i18n, level: 1, injectStyles: false });
    const rows = [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(rows).toEqual([
      ['Paying or sending NIM', '0', '0', '0'],
      ['Swapping', '0.30%of the amount', '0.20%', '0.10%'],
      ['Winning a bet or match', '0.75%of winnings', 'same', 'same'],
      ['Staking in the Cool pool', '5%of rewards', '5%', '5%'],
      ['Earning or selling', '3%of what you receive', '2%', '1%'],
    ]);
    const mine = [...host.querySelectorAll('[data-mine]')].map((c) => c.textContent);
    expect(mine[0]).toBe('Staking 1M NIM on Cool');
    expect(host.querySelector('.nq-fees-notice')!.textContent).toBe('Fees only go up after 30 days notice.');
    h.setLevel(undefined);
    expect(host.querySelectorAll('[data-mine]').length).toBe(0);
    h.destroy();
    expect(host.children.length).toBe(0);
  });
});

describe('cool API default base', () => {
  test('level and pool reads go to the nimiq.cool apex, never the Fly origin', async () => {
    // The Fly origin answers 403 once cool locks it; a member would then read level 0.
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return json({}); }) as unknown as typeof fetch;
    await createMemberLevelReader({ fetchImpl: f }).read(ME);
    await readNetworkYieldBps({ fetchImpl: f });
    expect(urls).toEqual([
      `https://nimiq.cool/api/level/${ME.replace(/\s+/g, '')}`,
      'https://nimiq.cool/api/pool',
    ]);
  });
});
